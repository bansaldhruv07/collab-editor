import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ value: { user: { _id: "u1" }, loading: false } }));
const service = vi.hoisted(() => ({ redeemShareLink: vi.fn() }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => auth.value }));
vi.mock("../services/documentService", () => ({ default: service }));

import JoinPage from "./JoinPage";
import { PENDING_JOIN_KEY } from "../utils/shareLink";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const TOKEN = "J".repeat(43);

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

describe("JoinPage", () => {
  let container;
  let root;

  const mount = async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/join"]}>
          <Routes>
            <Route path="/join" element={<JoinPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    await act(async () => {});
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    auth.value = { user: { _id: "u1" }, loading: false };
    sessionStorage.removeItem(PENDING_JOIN_KEY);
    window.location.hash = "";
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
    window.location.hash = "";
  });

  it("redeems the token from the address and opens the document, then removes the token from the address", async () => {
    service.redeemShareLink.mockResolvedValue({ documentId: "abc123", role: "viewer" });
    window.location.hash = `#${TOKEN}`;
    await mount();
    expect(service.redeemShareLink).toHaveBeenCalledWith(TOKEN);
    expect(container.querySelector("[data-testid=where]").textContent).toBe("/document/abc123");
    expect(window.location.hash).toBe("");
  });

  it("explains a link that does not work", async () => {
    service.redeemShareLink.mockRejectedValue({
      response: { data: { message: "This link is not valid any more." } },
    });
    window.location.hash = `#${TOKEN}`;
    await mount();
    expect(container.textContent).toContain("This link did not work");
    expect(container.textContent).toContain("not valid any more");
  });

  it("keeps the invite while a signed-out person signs in", async () => {
    auth.value = { user: null, loading: false };
    window.location.hash = `#${TOKEN}`;
    await mount();
    expect(sessionStorage.getItem(PENDING_JOIN_KEY)).toBe(TOKEN);
    expect(container.querySelector("[data-testid=where]").textContent).toBe("/login");
    expect(service.redeemShareLink).not.toHaveBeenCalled();
  });

  it("uses the invite that was kept, once they are signed in", async () => {
    service.redeemShareLink.mockResolvedValue({ documentId: "def456", role: "editor" });
    sessionStorage.setItem(PENDING_JOIN_KEY, TOKEN);
    await mount();
    expect(service.redeemShareLink).toHaveBeenCalledWith(TOKEN);
    expect(sessionStorage.getItem(PENDING_JOIN_KEY)).toBeNull();
  });

  it("does not call the server when there is no token", async () => {
    await mount();
    expect(service.redeemShareLink).not.toHaveBeenCalled();
    expect(container.textContent).toContain("not complete");
  });
});
