import { describe, expect, it } from "vitest";
import {
  AUTO_VERSION_INTERVAL_MS,
  MAX_AUTO_VERSIONS,
  MAX_NAMED_VERSIONS,
  shouldAddAutoVersion,
  trimVersions,
} from "../src/versionPolicy.js";

const at = (ms: number) => new Date(ms);
const v = (id: number, label = "") => ({ id, label, savedAt: at(id * 1000) });

describe("when typing adds an automatic version", () => {
  const now = at(10_000_000);
  it("adds the first one", () => {
    expect(shouldAddAutoVersion([], now)).toBe(true);
  });
  it("waits until the last automatic version is old enough", () => {
    const recent = [{ savedAt: at(now.getTime() - (AUTO_VERSION_INTERVAL_MS - 1)) }];
    const old = [{ savedAt: at(now.getTime() - AUTO_VERSION_INTERVAL_MS) }];
    expect(shouldAddAutoVersion(recent, now)).toBe(false);
    expect(shouldAddAutoVersion(old, now)).toBe(true);
  });
  it("is not held back by a named version made a moment ago", () => {
    const list = [
      { savedAt: at(now.getTime() - 3 * AUTO_VERSION_INTERVAL_MS) },
      { savedAt: at(now.getTime() - 1000), label: "Draft sent to Sam" },
    ];
    expect(shouldAddAutoVersion(list, now)).toBe(true);
  });
});

describe("which versions are kept", () => {
  it("keeps everything under the limits, in order", () => {
    const list = [v(1), v(2, "named"), v(3)];
    expect(trimVersions(list)).toEqual(list);
  });
  it("drops the oldest automatic versions first and never a named one because of them", () => {
    const named = v(0, "Before restore to yesterday");
    const autos = Array.from({ length: MAX_AUTO_VERSIONS + 5 }, (_, i) => v(i + 1));
    const kept = trimVersions([named, ...autos]);
    expect(kept).toContain(named);
    expect(kept).toHaveLength(MAX_AUTO_VERSIONS + 1);
    expect(kept.find((x) => x.label === "")?.id).toBe(6); // the 5 oldest automatic ones are gone
  });
  it("has a limit on named versions too, dropping the oldest", () => {
    const list = Array.from({ length: MAX_NAMED_VERSIONS + 2 }, (_, i) => v(i, `v${String(i)}`));
    const kept = trimVersions(list);
    expect(kept).toHaveLength(MAX_NAMED_VERSIONS);
    expect(kept[0]?.id).toBe(2);
  });
});
