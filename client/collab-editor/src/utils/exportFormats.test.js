import { describe, it, expect } from "vitest";
import { toMarkdown, toPlainText, toPortableHtml } from "./exportFormats";

describe("toMarkdown", () => {
  it("writes headings, paragraphs, lists, quotes and one fence for a whole code block", () => {
    const ops = [
      { insert: "Plan" },
      { insert: "\n", attributes: { header: 2 } },
      { insert: "Some " },
      { insert: "bold ", attributes: { bold: true } },
      { insert: "and a " },
      { insert: "link", attributes: { link: "https://example.com" } },
      { insert: "\nAnother paragraph\none" },
      { insert: "\n", attributes: { list: "ordered" } },
      { insert: "two" },
      { insert: "\n", attributes: { list: "ordered" } },
      { insert: "const a = 1;" },
      { insert: "\n", attributes: { "code-block": "plain" } },
      { insert: "a++;" },
      { insert: "\n", attributes: { "code-block": "plain" } },
      { insert: "said" },
      { insert: "\n", attributes: { blockquote: true } },
    ];
    expect(toMarkdown(ops, "Notes")).toBe(
      [
        "# Notes",
        "## Plan",
        "Some **bold** and a [link](https://example.com)",
        "Another paragraph",
        "1. one\n2. two",
        "```\nconst a = 1;\na++;\n```",
        "> said",
      ].join("\n\n") + "\n",
    );
  });

  it("uses a longer fence than any in the code", () => {
    const ops = [{ insert: "```js" }, { insert: "\n", attributes: { "code-block": "plain" } }];
    expect(toMarkdown(ops, "T")).toContain("````\n```js\n````");
  });
});

describe("toPlainText", () => {
  it("numbers each depth of a list separately and starts again after a paragraph", () => {
    const item = (text, indent) => [
      { insert: text },
      { insert: "\n", attributes: { list: "ordered", ...(indent ? { indent } : {}) } },
    ];
    const ops = [
      ...item("a"),
      ...item("a1", 1),
      ...item("a2", 1),
      ...item("b"),
      ...item("b1", 1),
      { insert: "text\n" },
      ...item("c"),
    ];
    expect(toPlainText(ops)).toBe("1. a\n  1. a1\n  2. a2\n2. b\n  1. b1\ntext\n1. c\n");
  });
});

describe("toPortableHtml", () => {
  it("rebuilds lists and code blocks from the editor's markup", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<ol><li data-list="bullet"><span class="ql-ui" contenteditable="false"></span>a</li>' +
      '<li data-list="ordered" class="ql-indent-1">b</li><li data-list="bullet">c</li></ol>' +
      '<div class="ql-code-block-container"><div class="ql-code-block">x &lt; y</div><div class="ql-code-block">z</div></div>' +
      '<p class="ql-align-right ql-indent-2">p</p>';
    expect(toPortableHtml(root)).toBe(
      "<ul><li>a<ol><li>b</li></ol></li><li>c</li></ul><pre><code>x &lt; y\nz</code></pre>" +
        '<p style="text-align: right; padding-left: 6em;">p</p>',
    );
    // The editor itself is left alone.
    expect(root.querySelector("ol")).not.toBeNull();
  });
});
