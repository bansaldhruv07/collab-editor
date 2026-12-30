import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { throttle } from "./throttle";

describe("throttle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs the first call immediately", () => {
    const fn = vi.fn();
    throttle(fn, 100)("a");
    expect(fn).toHaveBeenCalledWith("a");
  });

  it("collapses a burst into the first call plus one trailing call with the LAST arguments", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 100);
    for (const value of ["a", "b", "c", "d"]) throttled(value);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith("d"); // the newest position, not an outdated one
  });

  it("allows a new immediate call once the window has passed", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 100);
    throttled("a");
    vi.advanceTimersByTime(150);
    throttled("b");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith("b");
  });

  it("does not run the trailing call after cancel", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 100);
    throttled("a");
    throttled("b");
    throttled.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("keeps the rate at or below one call per window under constant calling", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 100);
    for (let elapsed = 0; elapsed < 1000; elapsed += 10) {
      throttled(elapsed);
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(100);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(11);
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(9);
  });
});
