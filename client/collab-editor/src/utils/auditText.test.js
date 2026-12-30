import { describe, expect, it } from "vitest";
import { describeAudit } from "./auditText";

const entry = (action, extra = {}) => ({
  action,
  actorName: "Olive",
  targetName: "Vera",
  ...extra,
});

describe("describeAudit", () => {
  it("says who did what to whom", () => {
    expect(describeAudit(entry("collaborator.added", { detail: { role: "viewer" } }))).toBe(
      "Olive added Vera as a viewer",
    );
    expect(describeAudit(entry("collaborator.removed"))).toBe("Olive removed Vera");
    expect(
      describeAudit(
        entry("collaborator.role-changed", { detail: { from: "viewer", to: "editor" } }),
      ),
    ).toBe("Olive changed Vera from a viewer to an editor");
    expect(describeAudit(entry("share-link.redeemed", { detail: { role: "editor" } }))).toBe(
      "Olive joined as an editor with an invite link",
    );
  });

  it("covers every action the server records, and survives one it does not know", () => {
    const known = [
      "collaborator.added",
      "collaborator.removed",
      "collaborator.role-changed",
      "share-link.created",
      "share-link.revoked",
      "share-link.redeemed",
      "version.restored",
      "document.trashed",
      "document.restored",
    ];
    for (const action of known) expect(describeAudit(entry(action))).not.toContain("did something");
    expect(describeAudit({ action: "x.y" })).toBe("Someone did something (x.y)");
  });

  it("leaves markup in names as plain text", () => {
    const text = describeAudit(
      entry("collaborator.removed", { targetName: "<img src=x onerror=alert(1)>" }),
    );
    expect(text).toBe("Olive removed <img src=x onerror=alert(1)>");
  });
});
