import { describe, it, expect } from "vitest";
import Quill from "quill";
import { labelToolbar } from "./toolbarLabels";

describe("labelToolbar", () => {
  it("gives every picker and every option in it a name", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const quill = new Quill(host, {
      theme: "snow",
      modules: { toolbar: [[{ header: [1, 2, false] }], [{ color: [] }, { background: [] }]] },
    });
    const toolbar = quill.getModule("toolbar").container;

    labelToolbar(toolbar);

    const names = [...toolbar.querySelectorAll(".ql-picker-label")].map((label) =>
      label.getAttribute("aria-label"),
    );
    expect(names).toEqual(["Paragraph style", "Text color", "Highlight color"]);
    const unnamed = [...toolbar.querySelectorAll(".ql-picker-item")].filter(
      (item) => !item.getAttribute("aria-label"),
    );
    expect(unnamed).toEqual([]);
    expect(toolbar.querySelector(".ql-header .ql-picker-item").getAttribute("aria-label")).toBe(
      "Heading 1",
    );
    toolbar.remove();
    host.remove();
  });
});
