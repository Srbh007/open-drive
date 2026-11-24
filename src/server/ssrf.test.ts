// @vitest-environment node
// Purpose: IPv4-mapped IPv6 forms of loopback are blocked; a public IPv6 address is not (OD-136 B9).
import { describe, expect, it } from 'vitest'
import { isBlockedAddress } from './ssrf'

describe('isBlockedAddress', () => {
  it.each(['::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::FFFF:7F00:1', '::ffff:127.0.0.1', '127.0.0.1', '::1', '10.0.0.5', 'not-an-ip', 'fe80::1%eth0', '::ffff:7f00:1%1'])('blocks %s', (a) => {
    expect(isBlockedAddress(a)).toBe(true)
  })
  it.each(['2606:4700::1', '8.8.8.8', '::ffff:8.8.8.8'])('allows %s', (a) => {
    expect(isBlockedAddress(a)).toBe(false)
  })
})
