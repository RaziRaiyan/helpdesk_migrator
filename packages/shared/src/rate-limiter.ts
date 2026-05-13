const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Token-bucket rate limiter.
 *
 * Handles both proactive throttling (acquire before each request) and
 * reactive back-off (call onRateLimited when a 429 is received).
 */
export class RateLimiter {
  private tokens: number
  private lastRefill: number

  constructor(
    /** Max burst size (tokens in the bucket). */
    private readonly maxTokens: number,
    /** Sustained rate in tokens per second. */
    private readonly refillRatePerSecond: number,
  ) {
    this.tokens = maxTokens
    this.lastRefill = Date.now()
  }

  /** Wait until a token is available, then consume one. */
  async acquire(): Promise<void> {
    this.refill()

    if (this.tokens >= 1) {
      this.tokens -= 1
      return
    }

    const waitMs = Math.ceil(((1 - this.tokens) / this.refillRatePerSecond) * 1000)
    await sleep(waitMs)
    this.refill()
    this.tokens = Math.max(0, this.tokens - 1)
  }

  /**
   * Call when a 429 response is received.
   * Respects Retry-After header if provided, otherwise uses exponential backoff.
   */
  async onRateLimited(retryAfterSeconds?: number): Promise<void> {
    this.tokens = 0
    const waitMs = retryAfterSeconds != null
      ? retryAfterSeconds * 1000
      : 60_000
    await sleep(waitMs)
  }

  private refill(): void {
    const now = Date.now()
    const elapsedSeconds = (now - this.lastRefill) / 1000
    this.tokens = Math.min(
      this.maxTokens,
      this.tokens + elapsedSeconds * this.refillRatePerSecond,
    )
    this.lastRefill = now
  }
}
