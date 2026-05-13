import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RateLimiter } from './rate-limiter.js'

describe('RateLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('allows immediate acquisition when tokens are available', async () => {
    const limiter = new RateLimiter(10, 10)
    const start = Date.now()
    await limiter.acquire()
    // Should resolve without any timer advancement
    expect(Date.now() - start).toBe(0)
  })

  it('waits when the bucket is empty', async () => {
    // 1 max token, 1 token/s: after consuming the first, next takes ~1s
    const limiter = new RateLimiter(1, 1)
    await limiter.acquire() // consumes the 1 token

    let resolved = false
    const acquiring = limiter.acquire().then(() => { resolved = true })

    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1100)
    await acquiring
    expect(resolved).toBe(true)
  })

  it('caps refill at maxTokens', async () => {
    const limiter = new RateLimiter(5, 10) // max 5, refill 10/s
    // Let a long time pass — should not exceed 5 tokens
    await vi.advanceTimersByTimeAsync(10_000)
    // Should be able to acquire 5 times without waiting
    for (let i = 0; i < 5; i++) {
      await limiter.acquire()
    }
    // 6th should need to wait
    let resolved = false
    const p = limiter.acquire().then(() => { resolved = true })
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await p
    expect(resolved).toBe(true)
  })

  describe('onRateLimited', () => {
    it('waits the specified Retry-After duration', async () => {
      const limiter = new RateLimiter(10, 10)
      let resolved = false

      const p = limiter.onRateLimited(2).then(() => { resolved = true })

      expect(resolved).toBe(false)
      await vi.advanceTimersByTimeAsync(1500)
      expect(resolved).toBe(false)
      await vi.advanceTimersByTimeAsync(600)
      await p
      expect(resolved).toBe(true)
    })

    it('defaults to 60s when no Retry-After is provided', async () => {
      const limiter = new RateLimiter(10, 10)
      let resolved = false

      const p = limiter.onRateLimited().then(() => { resolved = true })

      await vi.advanceTimersByTimeAsync(59_000)
      expect(resolved).toBe(false)
      await vi.advanceTimersByTimeAsync(1100)
      await p
      expect(resolved).toBe(true)
    })

    it('drains the token bucket to force waiting after a 429', async () => {
      const limiter = new RateLimiter(10, 10)
      // Drain via onRateLimited (sets tokens to 0)
      const drain = limiter.onRateLimited(0)
      await vi.advanceTimersByTimeAsync(50)
      await drain

      // Next acquire should wait for token refill
      let resolved = false
      const p = limiter.acquire().then(() => { resolved = true })
      expect(resolved).toBe(false)
      await vi.advanceTimersByTimeAsync(200)
      await p
      expect(resolved).toBe(true)
    })
  })
})
