import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocumentCard from "./DocumentCard";
import OutlinePanel from "./OutlinePanel";
import StatusBar from "./StatusBar";
import importBrowserStars from "../utils/importBrowserStars";
import documentService from "../services/documentService";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mount(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}
const click = (el) => act(() => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));

describe("DocumentCard", () => {
  let view;
  afterEach(() => view?.unmount());

  const doc = {
    _id: "d1",
    title: "Launch plan",
    updatedAt: new Date().toISOString(),
    owner: { _id: "me", name: "Maya" },
  };
  const render = (props = {}) => {
    const handlers = {
      onDelete: vi.fn(),
      onRename: vi.fn(),
      onDuplicate: vi.fn(),
      onMove: vi.fn(),
      onArchive: vi.fn(),
      onToggleStar: vi.fn(),
    };
    view = mount(
      <MemoryRouter>
        <DocumentCard document={doc} currentUserId="me" {...handlers} {...props} />
      </MemoryRouter>,
    );
    return handlers;
  };
  const labelled = (text) => view.container.querySelector(`[aria-label^="${text}"]`);

  it("shows the title and how long ago it changed", () => {
    render();
    expect(view.container.textContent).toContain("Launch plan");
    expect(view.container.textContent).toContain("just now");
  });

  it("stars and unstars without opening the document", () => {
    const { onToggleStar } = render();
    click(labelled("Star"));
    expect(onToggleStar).toHaveBeenCalledWith("d1", true);
  });

  it("reflects the starred state for assistive technology", () => {
    render({ starred: true });
    expect(labelled("Remove Launch plan from starred").getAttribute("aria-pressed")).toBe("true");
  });

  it("lets the owner rename and move to the bin, and offers a copy to everyone", () => {
    const { onDuplicate } = render();
    click(labelled("Options for"));
    const items = [...view.container.querySelectorAll("[role=menuitem]")].map((i) =>
      i.textContent.trim(),
    );
    expect(items).toEqual([
      "Open",
      "Rename",
      "Make a copy",
      "Move to folder",
      "Archive",
      "Move to bin",
    ]);
    click([...view.container.querySelectorAll("[role=menuitem]")][2]);
    expect(onDuplicate).toHaveBeenCalledWith("d1");
  });

  it("brings an archived document back, and shows where a search found it", () => {
    const { onArchive } = render({
      document: { ...doc, archived: true, snippet: "…the launch is in May…" },
    });
    expect(view.container.textContent).toContain("Archived");
    expect(view.container.textContent).toContain("the launch is in May");
    click(labelled("Options for"));
    click(
      [...view.container.querySelectorAll("[role=menuitem]")].find(
        (i) => i.textContent.trim() === "Unarchive",
      ),
    );
    expect(onArchive).toHaveBeenCalledWith("d1", false);
  });

  it("marks documents shared with you, and does not offer rename or delete", () => {
    render({ currentUserId: "someone-else" });
    expect(view.container.textContent).toContain("Shared");
    click(labelled("Options for"));
    const items = [...view.container.querySelectorAll("[role=menuitem]")].map((i) =>
      i.textContent.trim(),
    );
    expect(items).toEqual(["Open", "Make a copy"]);
  });
});

describe("OutlinePanel", () => {
  let view;
  afterEach(() => view?.unmount());

  function fakeQuill(ops) {
    const listeners = new Set();
    return {
      ops,
      getContents() {
        return { ops: this.ops };
      },
      on: (event, fn) => listeners.add(fn),
      off: (event, fn) => listeners.delete(fn),
      setSelection: vi.fn(),
      scrollSelectionIntoView: vi.fn(),
      getBounds: () => ({ top: 0 }),
      container: { getBoundingClientRect: () => ({ top: 0 }) },
      fire() {
        listeners.forEach((fn) => fn());
      },
    };
  }
  const heading = (text, level) => [
    { insert: text },
    { insert: "\n", attributes: { header: level } },
  ];

  it("lists headings, and an empty document explains how to get some", () => {
    window.scrollTo = vi.fn();
    const quill = fakeQuill([
      ...heading("Intro", 1),
      { insert: "body\n" },
      ...heading("Details", 2),
    ]);
    view = mount(<OutlinePanel quill={quill} onClose={() => {}} />);
    const labels = [...view.container.querySelectorAll("li button")].map((b) => b.textContent);
    expect(labels).toEqual(["Intro", "Details"]);
    view.unmount();
    view = mount(
      <OutlinePanel quill={fakeQuill([{ insert: "no headings\n" }])} onClose={() => {}} />,
    );
    expect(view.container.textContent).toContain("Add a heading");
  });

  it("moves the caret to a heading when it is clicked", () => {
    window.scrollTo = vi.fn();
    const quill = fakeQuill([
      ...heading("Intro", 1),
      { insert: "body\n" },
      ...heading("Details", 2),
    ]);
    view = mount(<OutlinePanel quill={quill} onClose={() => {}} />);
    click(view.container.querySelectorAll("li button")[1]);
    expect(quill.setSelection).toHaveBeenCalledWith(11, 0, "user");
  });

  it("follows edits as they happen", () => {
    vi.useFakeTimers();
    const quill = fakeQuill([...heading("Intro", 1)]);
    view = mount(<OutlinePanel quill={quill} onClose={() => {}} />);
    quill.ops = [...heading("Intro", 1), ...heading("Added later", 2)];
    act(() => {
      quill.fire();
      vi.advanceTimersByTime(300);
    });
    expect([...view.container.querySelectorAll("li button")].map((b) => b.textContent)).toEqual([
      "Intro",
      "Added later",
    ]);
    vi.useRealTimers();
  });
});

describe("StatusBar", () => {
  it("reports length, reading time and other people", () => {
    const view = mount(<StatusBar stats={{ words: 1, characters: 5, minutes: 1 }} peers={2} />);
    const text = view.container.textContent;
    expect(text).toContain("1 word");
    expect(text).toContain("1 min read");
    expect(text).toContain("2 other people here");
    view.unmount();
  });
});

describe("stars kept in the browser", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("go to the account once, and stay in the browser if that fails", async () => {
    const send = vi.spyOn(documentService, "importStars").mockRejectedValueOnce(new Error("down"));
    localStorage.setItem("converge.starred.u1", JSON.stringify(["doc-1"]));

    await expect(importBrowserStars("u1")).rejects.toThrow("down");
    expect(localStorage.getItem("converge.starred.u1")).not.toBeNull();

    send.mockResolvedValue({ imported: 1 });
    await expect(importBrowserStars("u1")).resolves.toBe(true);
    expect(send).toHaveBeenLastCalledWith(["doc-1"]);
    expect(localStorage.getItem("converge.starred.u1")).toBeNull();
    await expect(importBrowserStars("u1")).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
