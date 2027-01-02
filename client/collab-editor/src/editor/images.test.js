import { describe, it, expect, afterEach, vi } from "vitest";
import Quill from "quill";
import { twoEditors } from "../test/twoEditors";
import { assetIds, withImageSources } from "./assetRefs";
import { addImages, connectImages } from "./images";
import { toMarkdown, toPortableHtml } from "../utils/exportFormats";

vi.mock("../services/assetService", () => ({
  IMAGE_TYPES: ["image/png"],
  assetUrl: (id) => Promise.resolve(`blob:shown-${id}`),
}));

const ONE = "1".repeat(24);
const TWO = "2".repeat(24);
const START = {
  ops: [{ insert: "before " }, { insert: { image: `asset:${ONE}` } }, { insert: " after\n" }],
};

describe("images in a document", () => {
  let pair;
  let host;
  afterEach(() => {
    pair?.destroy();
    host?.remove();
    pair = host = undefined;
  });

  it("are kept as references while the screen shows what was fetched", async () => {
    pair = twoEditors(START);
    const img = pair.a.root.querySelector("img");
    await vi.waitFor(() => expect(img.getAttribute("src")).toBe(`blob:shown-${ONE}`));
    pair.a.update("user");
    expect(pair.a.getContents().ops[1]).toEqual({ insert: { image: `asset:${ONE}` } });
    // A picture with a web address is left as it is.
    pair.a.insertEmbed(0, "image", "https://example.com/x.png", "user");
    expect(pair.a.getContents().ops[0]).toEqual({ insert: { image: "https://example.com/x.png" } });
  });

  it("converge when one person resizes, the other describes it and types around it", () => {
    for (const first of ["a", "b"]) {
      pair = twoEditors(START);
      pair.a.formatText(7, 1, "width", "50%", "user");
      pair.b.formatText(7, 1, "alt", "A chart", "user");
      pair.b.insertText(0, "typed ", "user");
      pair.settle(first);
      expect(pair.agreed()[1]).toEqual({
        insert: { image: `asset:${ONE}` },
        attributes: { width: "50%", alt: "A chart" },
      });
      pair.destroy();
    }
  });

  it("stay deleted when someone else was changing them", () => {
    pair = twoEditors(START);
    pair.a.deleteText(7, 1, "user");
    pair.b.formatText(7, 1, "width", "25%", "user");
    pair.settle("b");
    expect(assetIds(pair.agreed())).toEqual([]);
  });

  it("keep their reference, size and description through copy and paste", () => {
    pair = twoEditors(START);
    pair.a.formatText(7, 1, "width", "25%", "user");
    pair.a.formatText(7, 1, "alt", "A chart", "user");
    const pasted = pair.a.clipboard.convert({ html: pair.a.root.innerHTML });
    expect(pasted.ops.find((op) => op.insert.image)).toEqual({
      insert: { image: `asset:${ONE}` },
      attributes: { width: "25%", alt: "A chart" },
    });
  });

  it("are placed where they were asked for even though the text moved during the upload", async () => {
    host = document.body.appendChild(document.createElement("div"));
    const quill = new Quill(host, { modules: { toolbar: false } });
    quill.setText("hello world\n");
    let finish;
    connectImages(quill, {
      upload: () => new Promise((resolve) => (finish = resolve)),
      onError: () => {},
    });
    const adding = addImages(quill, [{}], { index: 6, length: 0 });
    quill.insertText(0, ">> ", "api"); // someone else types while it uploads
    finish(TWO);
    await adding;
    expect(quill.getContents().ops).toEqual([
      { insert: ">> hello " },
      { insert: { image: `asset:${TWO}` } },
      { insert: "world\n" },
    ]);
  });

  it("report a failed upload and change nothing", async () => {
    host = document.body.appendChild(document.createElement("div"));
    const quill = new Quill(host, { modules: { toolbar: false } });
    quill.setText("text\n");
    const errors = [];
    connectImages(quill, {
      upload: () => Promise.reject(new Error("That image is too large. The limit is 5 MB.")),
      onError: (message) => errors.push(message),
    });
    await addImages(quill, [{}], { index: 0, length: 0 });
    expect(errors).toEqual(["That image is too large. The limit is 5 MB."]);
    expect(quill.getText()).toBe("text\n");
  });

  it("are written out in full when exported", () => {
    const ops = [
      { insert: { image: `asset:${ONE}` }, attributes: { alt: "A chart" } },
      { insert: "\n" },
    ];
    const sources = new Map([[ONE, "data:image/png;base64,AAAA"]]);
    expect(toMarkdown(withImageSources(ops, sources), "T")).toContain(
      "![A chart](data:image/png;base64,AAAA)",
    );
    const root = document.createElement("div");
    root.innerHTML = `<p><img data-asset="${ONE}" src="blob:gone" alt="A chart" width="50%"></p>`;
    expect(toPortableHtml(root, sources)).toBe(
      '<p><img src="data:image/png;base64,AAAA" alt="A chart" width="50%"></p>',
    );
  });
});
