import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("./api", () => ({ default: api }));

import cache from "./cache";
import documentService from "./documentService";

/** An answer from the server that arrives when the test says so. */
const later = () => {
  let answer;
  const promise = new Promise((resolve) => (answer = (data) => resolve({ data })));
  return { promise, answer };
};

describe("remembered lists", () => {
  beforeEach(() => {
    cache.clear();
    api.get.mockReset();
    api.post.mockReset().mockResolvedValue({ data: {} });
  });

  it("does not remember an answer that was overtaken by a change", async () => {
    const slow = later();
    api.get.mockReturnValueOnce(slow.promise).mockResolvedValue({ data: "with the star" });
    const first = documentService.getHome();
    await documentService.importStars(["a"]);
    slow.answer("before the star");
    await first;

    expect(await documentService.getHome()).toBe("with the star");
  });

  it("does not remember an answer that arrives after signing out", async () => {
    const slow = later();
    api.get.mockReturnValueOnce(slow.promise).mockResolvedValue({ data: "second account" });
    const first = documentService.getHome();
    cache.clear();
    slow.answer("first account");
    await first;

    expect(await documentService.getHome()).toBe("second account");
  });

  it("still remembers an ordinary answer", async () => {
    api.get.mockResolvedValue({ data: "home" });
    await documentService.getHome();
    await documentService.getHome();

    expect(api.get).toHaveBeenCalledTimes(1);
  });
});
