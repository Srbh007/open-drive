// Purpose: Upstash rate limiters for public routes and per-API-key budgets.
import 'server-only'
import { Ratelimit } from '@upstash/ratelimit'
import { redis } from '@/server/redis'

// Separate budgets per kind of public traffic. Image links are embedded in product pages,
// so they get a much larger budget than link pages and uploads.
export const linkPageLimit = new Ratelimit({
  redis,
  prefix: 'rl:link-page',
  limiter: Ratelimit.slidingWindow(60, '1 m'),
})

export const imageLimit = new Ratelimit({
  redis,
  prefix: 'rl:image',
  limiter: Ratelimit.slidingWindow(300, '1 m'),
})

export const uploadLimit = new Ratelimit({
  redis,
  prefix: 'rl:upload',
  limiter: Ratelimit.slidingWindow(30, '1 m'),
})

export const unlockLimit = new Ratelimit({
  redis,
  prefix: 'rl:unlock',
  limiter: Ratelimit.slidingWindow(10, '10 m'),
})

// One limiter per distinct per-minute budget, shared across keys with that budget.
const keyLimiters = new Map<number, Ratelimit>()

export function apiKeyLimiter(perMinute: number): Ratelimit {
  let limiter = keyLimiters.get(perMinute)
  if (!limiter) {
    limiter = new Ratelimit({ redis, prefix: `rl:key:${perMinute}`, limiter: Ratelimit.slidingWindow(perMinute, '1 m') })
    keyLimiters.set(perMinute, limiter)
  }
  return limiter
}

// Public raw links (/r) are pasted into other tools and pages, so they get a generous budget per IP.
export const rawLinkLimit = new Ratelimit({
  redis,
  prefix: 'rl:raw',
  limiter: Ratelimit.slidingWindow(300, '1 m'),
})
