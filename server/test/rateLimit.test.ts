import { describe, expect, it } from "vitest";
import { TokenBucket } from "../src/rateLimit.js";

// Pure logic with an injected clock, so no sleeping and no flakiness.
describe("TokenBucket", () => {
  const makeClock = (start = 0) => {
    let now = start;
    return { now: () => now, advance: (ms: number) => (now += ms) };
  };

  it("allows a burst up to its capacity, then refuses", () => {
    const clock = makeClock();
    const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 1, now: clock.now });
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it("refills over time at the configured rate", () => {
    const clock = makeClock();
    const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 2, now: clock.now });
    bucket.take();
    bucket.take();
    expect(bucket.take()).toBe(false);
    clock.advance(500); // 0.5 s at 2 per second is one token
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  it("never holds more than its capacity, however long it sits idle", () => {
    const clock = makeClock();
    const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 10, now: clock.now });
    clock.advance(60_000);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
  });

  it("charges more for expensive events", () => {
    const clock = makeClock();
    const bucket = new TokenBucket({ capacity: 5, refillPerSecond: 1, now: clock.now });
    expect(bucket.take(4)).toBe(true);
    expect(bucket.take(2)).toBe(false); // only 1 left
    expect(bucket.take(1)).toBe(true);
  });

  it("does not let a refused request drain tokens", () => {
    const clock = makeClock();
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 1, now: clock.now });
    bucket.take();
    for (let i = 0; i < 50; i++) bucket.take(); // a flood while empty
    clock.advance(1000);
    expect(bucket.take()).toBe(true); // exactly one second later we can act again
  });

  it("rejects nonsensical settings", () => {
    expect(() => new TokenBucket({ capacity: 0, refillPerSecond: 1, now: () => 0 })).toThrow(
      RangeError,
    );
    expect(() => new TokenBucket({ capacity: 1, refillPerSecond: -1, now: () => 0 })).toThrow(
      RangeError,
    );
  });
});
