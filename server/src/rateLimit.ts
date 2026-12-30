export interface TokenBucketOptions {
  /** Largest burst allowed, and the amount the bucket starts with. */
  capacity: number;
  refillPerSecond: number;
  /** Injected so tests control time. Production passes `Date.now`. */
  now: () => number;
}

/**
 * Classic token bucket: every action costs tokens, tokens refill steadily, and the bucket never holds more
 * than `capacity`. Short bursts (fast typing) pass; sustained floods are refused.
 */
export class TokenBucket {
  readonly #capacity: number;
  readonly #refillPerMs: number;
  readonly #now: () => number;
  #tokens: number;
  #lastRefill: number;

  constructor(options: TokenBucketOptions) {
    if (!(options.capacity > 0)) throw new RangeError("capacity must be positive");
    if (!(options.refillPerSecond >= 0))
      throw new RangeError("refillPerSecond must not be negative");
    this.#capacity = options.capacity;
    this.#refillPerMs = options.refillPerSecond / 1000;
    this.#now = options.now;
    this.#tokens = options.capacity;
    this.#lastRefill = options.now();
  }

  /** Returns true and spends `cost` tokens if available; otherwise returns false and spends nothing. */
  take(cost = 1): boolean {
    this.#refill();
    if (this.#tokens < cost) return false;
    this.#tokens -= cost;
    return true;
  }

  #refill(): void {
    const now = this.#now();
    const earned = (now - this.#lastRefill) * this.#refillPerMs;
    this.#tokens = Math.min(this.#capacity, this.#tokens + earned);
    this.#lastRefill = now;
  }
}
