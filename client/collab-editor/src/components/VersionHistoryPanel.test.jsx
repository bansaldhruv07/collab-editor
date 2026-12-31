import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  getVersions: vi.fn(),
  getVersion: vi.fn(),
  createNamedVersion: vi.fn(),
  renameVersion: vi.fn(),
  restoreVersion: vi.fn(),
}));
vi.mock("../services/documentService", () => ({ default: service }));
vi.mock("./ui/Toast", () => ({ useToast: () => ({ addToast: vi.fn() }) }));

import VersionHistoryPanel from "./VersionHistoryPanel";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stored = (text) => JSON.stringify({ ops: [{ insert: text }] });
const flush = () => act(async () => {});

describe("VersionHistoryPanel", () => {
  let container;
  let root;

  const mount = async (props = {}) => {
    await act(async () => {
      root.render(
        <VersionHistoryPanel
          documentId="doc1"
          isOwner={true}
          onRestore={vi.fn()}
          onClose={vi.fn()}
          showVersionHistory={true}
          getCurrentContent={() => stored("Hello brave world\n")}
          {...props}
        />,
      );
    });
    await flush();
  };
  const click = async (element) => {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
  };
  const buttonWithText = (text) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent.includes(text));

  // Clicking the title bubbles up to the row, which opens the version.
  const rowTitled = (title) =>
    [...container.querySelectorAll("p")].find((p) => p.textContent.includes(title));

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    service.getVersions.mockResolvedValue({
      versions: [
        {
          _id: "v2",
          label: "Sent to Sam",
          savedAt: new Date().toISOString(),
          savedBy: { name: "Una" },
        },
        { _id: "v1", label: "", savedAt: new Date().toISOString(), savedBy: { name: "Una" } },
      ],
    });
    service.getVersion.mockResolvedValue({
      _id: "v2",
      content: stored("Hello world\n"),
      htmlContent: "<p>Hello world</p>",
    });
    service.createNamedVersion.mockResolvedValue({ _id: "v3", label: "Draft" });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it("lists versions with their names", async () => {
    await mount();
    expect(container.textContent).toContain("Sent to Sam");
    expect(container.textContent).toContain("Version 1");
  });

  it("saves a named version from the text box and reloads the list", async () => {
    await mount();
    const input = container.querySelector('input[aria-label="Name for a new version"]');
    const save = buttonWithText("Save");
    expect(save.disabled).toBe(true); // nothing typed yet
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "  Draft  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(buttonWithText("Save"));
    expect(service.createNamedVersion).toHaveBeenCalledWith("doc1", "Draft");
    expect(service.getVersions).toHaveBeenCalledTimes(2);
  });

  it("shows what changed since a version when asked", async () => {
    await mount();
    await click(rowTitled("Sent to Sam"));
    expect(container.querySelector("[data-testid='version-diff']")).toBeNull(); // hidden until asked
    await click(buttonWithText("Show changes since this version"));
    const diff = container.querySelector("[data-testid='version-diff']");
    expect(diff.textContent).toBe("Hello brave world\n");
    expect(container.textContent).toContain("+6");
  });

  it("offers restore to the owner only", async () => {
    await mount({ isOwner: false });
    await click(rowTitled("Sent to Sam"));
    expect(buttonWithText("Restore this version")).toBeUndefined();
    expect(container.textContent).toContain("Only the owner can restore versions");
  });

  it("shows a viewer the versions and the changes, but no way to name or rename them", async () => {
    await mount({ isOwner: false, canEdit: false });
    expect(container.querySelector('input[aria-label="Name for a new version"]')).toBeNull();
    await click(rowTitled("Sent to Sam"));
    expect(buttonWithText("Rename")).toBeUndefined();
    expect(buttonWithText("Show changes since this version")).toBeDefined();
  });
});
