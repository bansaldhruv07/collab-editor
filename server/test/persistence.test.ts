import type { Server } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushAll,
  flushSave,
  scheduleSave,
  type Persist,
  type SaveRequest,
} from "../src/persistence.js";

// Pure timing and failure logic: the database write is replaced by a fake, and time is faked.
const io = {} as unknown as Server;
const saver = { userId: "u1", name: "Una" };
const request = (documentId: string, content: string): SaveRequest => ({ documentId, content });

describe("save scheduling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    vi.useRealTimers();
    // Anything still pending belongs to a finished test; clear it so tests stay independent.
    await flushAll().catch(() => 0);
  });

  it("saves 2 seconds after the last edit, once, with the newest content", async () => {
    const persist = vi.fn<Persist>().mockResolvedValue(undefined);
    scheduleSave(io, saver, "doc-a", () => request("doc-a", "one"), persist);
    await vi.advanceTimersByTimeAsync(1500);
    scheduleSave(io, saver, "doc-a", () => request("doc-a", "two"), persist);
    await vi.advanceTimersByTimeAsync(1500);
    expect(persist).not.toHaveBeenCalled(); // the second edit pushed the save back
    await vi.advanceTimersByTimeAsync(600);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0]?.[2].content).toBe("two");
  });

  it("still saves while someone types without ever pausing (the 10 s ceiling)", async () => {
    const persist = vi.fn<Persist>().mockResolvedValue(undefined);
    for (let second = 0; second < 25; second++) {
      scheduleSave(io, saver, "doc-b", () => request("doc-b", String(second)), persist);
      await vi.advanceTimersByTimeAsync(1000); // never a 2 s gap, so a pure debounce would never fire
    }
    expect(persist.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(persist.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("keeps a failed save and retries it, instead of forgetting it", async () => {
    const persist = vi
      .fn<Persist>()
      .mockRejectedValueOnce(new Error("database down"))
      .mockResolvedValue(undefined);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    scheduleSave(io, saver, "doc-c", () => request("doc-c", "precious"), persist);
    await vi.advanceTimersByTimeAsync(2100); // first attempt fails
    expect(persist).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5100); // the retry succeeds
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist.mock.calls[1]?.[2].content).toBe("precious");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(persist).toHaveBeenCalledTimes(2); // and then it stops: nothing left to save
    errors.mockRestore();
  });

  it("flushSave reports a failure and keeps the save, so the next flush can succeed", async () => {
    const persist = vi
      .fn<Persist>()
      .mockRejectedValueOnce(new Error("database down"))
      .mockResolvedValue(undefined);
    scheduleSave(io, saver, "doc-d", () => request("doc-d", "keep me"), persist);
    await expect(flushSave("doc-d")).rejects.toThrow("database down");
    await expect(flushSave("doc-d")).resolves.toBeUndefined();
    expect(persist).toHaveBeenCalledTimes(2);
    await flushSave("doc-d"); // nothing pending any more
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it("flushAll writes every waiting document and counts failures", async () => {
    const good = vi.fn<Persist>().mockResolvedValue(undefined);
    const bad = vi.fn<Persist>().mockRejectedValue(new Error("nope"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    scheduleSave(io, saver, "doc-e", () => request("doc-e", "x"), good);
    scheduleSave(io, saver, "doc-f", () => request("doc-f", "y"), bad);
    expect(await flushAll()).toBe(1);
    expect(good).toHaveBeenCalledTimes(1);
    errors.mockRestore();
    await vi.advanceTimersByTimeAsync(0);
  });
});
