import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  getCollaborators: vi.fn(),
  addCollaborator: vi.fn(),
  changeRole: vi.fn(),
  removeCollaborator: vi.fn(),
  getShareLinks: vi.fn(),
  getAuditLog: vi.fn(),
  createShareLink: vi.fn(),
  revokeShareLink: vi.fn(),
}));
vi.mock("../services/documentService", () => ({ default: service }));

import ShareModal from "./ShareModal";
import { ConfirmProvider } from "./ui/Confirm";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = "T".repeat(43);
const person = (id, name) => ({ _id: id, name, email: `${name.toLowerCase()}@test.local` });
const flush = () => act(async () => {});

describe("ShareModal", () => {
  let container;
  let root;

  const mount = async (props = {}) => {
    await act(async () => {
      root.render(
        <ConfirmProvider>
          <ShareModal documentId="doc1" isOwner={true} onClose={vi.fn()} {...props} />
        </ConfirmProvider>,
      );
    });
    await flush();
  };
  const change = async (element, value) => {
    await act(async () => {
      const proto = element.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(element, value);
      element.dispatchEvent(
        new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }),
      );
    });
  };
  const click = async (element) => {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
  };
  const byLabel = (label) => document.body.querySelector(`[aria-label="${label}"]`);
  const buttonWithText = (text) =>
    [...document.body.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    service.getCollaborators.mockResolvedValue({
      owner: person("o", "Olive"),
      collaborators: [person("e", "Edith")],
      viewers: [person("v", "Vera")],
    });
    service.getShareLinks.mockResolvedValue({ links: [] });
    service.addCollaborator.mockResolvedValue({
      owner: person("o", "Olive"),
      collaborators: [person("e", "Edith")],
      viewers: [person("v", "Vera"), person("n", "Nina")],
    });
    service.changeRole.mockResolvedValue({
      owner: person("o", "Olive"),
      collaborators: [person("e", "Edith"), person("v", "Vera")],
      viewers: [],
    });
    service.createShareLink.mockResolvedValue({
      _id: "l1",
      token: TOKEN,
      role: "viewer",
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      uses: 0,
    });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it("lists the owner, editors and viewers with their roles", async () => {
    await mount();
    const text = document.body.textContent;
    expect(text).toContain("Olive");
    expect(text).toContain("Owner");
    expect(byLabel("Role of Edith").value).toBe("editor");
    expect(byLabel("Role of Vera").value).toBe("viewer");
  });

  it("invites someone as a viewer", async () => {
    await mount();
    await change(document.body.querySelector("#invite-email"), "nina@test.local");
    await change(byLabel("Role for the invited person"), "viewer");
    await click(buttonWithText("Invite"));
    expect(service.addCollaborator).toHaveBeenCalledWith("doc1", "nina@test.local", "viewer");
    expect(document.body.textContent).toContain("Nina");
  });

  it("changes someone's role from their row", async () => {
    await mount();
    await change(byLabel("Role of Vera"), "editor");
    expect(service.changeRole).toHaveBeenCalledWith("doc1", "v", "editor");
    expect(byLabel("Role of Vera").value).toBe("editor");
  });

  it("creates an invite link, shows it once with the secret after the #, and lists it without the secret", async () => {
    await mount();
    await click(buttonWithText("Create link"));
    expect(service.createShareLink).toHaveBeenCalledWith("doc1", {
      role: "viewer",
      expiresInHours: 168,
    });
    const shown = byLabel("New invite link");
    expect(shown.value).toBe(`${window.location.origin}/join#${TOKEN}`);
    expect(document.body.textContent).toContain("only time the link is shown");
    const listed = document.body.querySelector("ul.cv-rows").textContent;
    expect(listed).toContain("Can view");
    expect(listed).not.toContain(TOKEN);
  });

  it("revokes a link", async () => {
    service.getShareLinks.mockResolvedValue({
      links: [
        {
          _id: "l9",
          role: "editor",
          uses: 2,
          expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        },
      ],
    });
    service.revokeShareLink.mockResolvedValue({ message: "Link revoked" });
    await mount();
    expect(document.body.textContent).toContain("2 uses");
    await click(byLabel("Revoke the can edit link"));
    expect(service.revokeShareLink).toHaveBeenCalledWith("doc1", "l9");
    expect(document.body.querySelector("ul.cv-rows")).toBeNull();
  });

  it("shows people but no controls to anyone who is not the owner", async () => {
    await mount({ isOwner: false });
    expect(document.body.textContent).toContain("Edith");
    expect(document.body.querySelector("#invite-email")).toBeNull();
    expect(byLabel("Role of Edith")).toBeNull();
    expect(buttonWithText("Create link")).toBeUndefined();
    expect(service.getShareLinks).not.toHaveBeenCalled();
  });

  it("shows the access history only when the owner asks for it", async () => {
    service.getAuditLog.mockResolvedValue({
      entries: [
        {
          _id: "a1",
          action: "collaborator.added",
          actorName: "Olive",
          targetName: "Vera",
          detail: { role: "viewer" },
          at: new Date().toISOString(),
        },
      ],
    });
    await mount();
    expect(service.getAuditLog).not.toHaveBeenCalled();
    await click(buttonWithText("Show access history"));
    expect(service.getAuditLog).toHaveBeenCalledWith("doc1", { limit: 30 });
    expect(
      document.body.querySelector("section[aria-label='Access history']").textContent,
    ).toContain("Olive added Vera as a viewer");
  });

  it("does not offer the history to anyone who is not the owner", async () => {
    await mount({ isOwner: false });
    expect(buttonWithText("Show access history")).toBeUndefined();
  });

  it("removes someone only after the owner confirms", async () => {
    service.removeCollaborator.mockResolvedValue({ message: "Removed" });
    await mount();
    const inPrompt = (text) =>
      [...document.querySelectorAll('[role="alertdialog"] button')].find(
        (b) => b.textContent === text,
      );
    await click(byLabel("Remove Vera"));
    await click(inPrompt("Cancel"));
    expect(service.removeCollaborator).not.toHaveBeenCalled();
    await click(byLabel("Remove Vera"));
    await click(inPrompt("Remove access"));
    expect(service.removeCollaborator).toHaveBeenCalledWith("doc1", "v");
    expect(byLabel("Role of Vera")).toBeNull();
  });
});
