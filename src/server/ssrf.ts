// Purpose: outbound HTTP to user-supplied URLs (webhooks) without reaching private or internal networks (rules.md).
import 'server-only'
import { BlockList, isIP } from 'node:net'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { request } from 'node:https'
import { AppError } from '@/server/api/errors'

const blocked = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blocked.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [
  ['::', 96], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2001:db8::', 32],
  ['2002::', 16], ['2001::', 32], ['100::', 64], ['fec0::', 10],
] as const) blocked.addSubnet(net, prefix, 'ipv6')

/**
 * The IPv4 address inside an IPv4-mapped IPv6 address in any spelling (::ffff:127.0.0.1, ::ffff:7f00:1,
 * 0:0:0:0:0:ffff:7f00:1, upper case), else null. Mapped addresses must be judged by the IPv4 ranges: a /96 IPv6
 * rule in Node's BlockList also matches every plain IPv4 address, so it cannot be used here.
 */
function mappedIpv4(address: string): string | null {
  if (isIP(address) !== 6) return null
  // The URL parser canonicalises IPv6 (compressed, lower case, mapped tail in hex), so one pattern covers every spelling.
  const host = new URL(`http://[${address}]/`).hostname
  const hex = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/.exec(host)
  if (!hex) return null
  const high = parseInt(hex[1], 16)
  const low = parseInt(hex[2], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

/** True for loopback, private, link-local, CGNAT, metadata, multicast and documentation ranges. */
export function isBlockedAddress(address: string): boolean {
  // A zone id (fe80::1%eth0) names a local interface, not part of the address; the ranges apply to what precedes it.
  const bare = address.split('%')[0]
  try {
    const mapped = mappedIpv4(bare)
    if (mapped) return blocked.check(mapped, 'ipv4')
    const family = isIP(bare)
    if (family === 0) return true
    return blocked.check(bare, family === 4 ? 'ipv4' : 'ipv6')
  } catch {
    // Fail closed: this runs inside the DNS lookup callback, where a throw would crash instead of refusing.
    return true
  }
}

/** Static checks done when a webhook is saved; the IP check repeats at connect time. */
export function assertSafeUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new AppError('VALIDATION', 'Webhook URL is not a valid URL')
  }
  if (url.protocol !== 'https:') throw new AppError('UNPROCESSABLE', 'Webhook URL must use HTTPS')
  if (url.username || url.password) throw new AppError('UNPROCESSABLE', 'Webhook URL must not contain credentials')
  if (url.port && url.port !== '443') throw new AppError('UNPROCESSABLE', 'Webhook URL must use port 443')
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) && isBlockedAddress(url.hostname.replace(/^\[|\]$/g, ''))) {
    throw new AppError('UNPROCESSABLE', 'Webhook URL points to a private address')
  }
  return url
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

// DNS lookup used by the socket itself, so a hostname that re-resolves to a private IP is refused (no rebinding gap).
function safeLookup(hostname: string, options: object, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, [])
    const list = addresses as LookupAddress[] // all:true returns the array form
    const bad = list.find((a) => isBlockedAddress(a.address))
    if (bad || list.length === 0) {
      const error: NodeJS.ErrnoException = new Error(`Refusing to connect to private address for ${hostname}`)
      error.code = 'EBLOCKED'
      return callback(error, [])
    }
    const wantsAll = (options as { all?: boolean }).all === true
    if (wantsAll) return callback(null, list)
    callback(null, list[0].address, list[0].family)
  })
}

export type SafePostResult = { status: number; body: string }

/** POST JSON to a public HTTPS URL: no redirects, 10 s timeout, response body capped at 4 KB. */
export function safePost(rawUrl: string, body: string, headers: Record<string, string>, timeoutMs = 10_000): Promise<SafePostResult> {
  const url = assertSafeUrl(rawUrl)
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        lookup: safeLookup,
        timeout: timeoutMs,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body).toString(), 'user-agent': 'OpenDrive-Webhooks/1.0', ...headers },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          if (text.length < 4096) text += chunk
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text.slice(0, 4096) }))
      },
    )
    req.on('timeout', () => req.destroy(new Error('Webhook request timed out')))
    // socket timeout is idle-based; this is the hard total deadline (a slow drip cannot hold the worker).
    const deadline = setTimeout(() => req.destroy(new Error('Webhook request exceeded the total time limit')), timeoutMs)
    req.on('close', () => clearTimeout(deadline))
    req.on('error', reject)
    req.end(body)
  })
}
