// Every format added in this phase: two people using it at once end with the same document, and it can be exported.
import { describe, it, expect, afterEach } from "vitest";
import { twoEditors } from "../test/twoEditors";
import { changeIndent, insertDivider, toggleInline, toggleList } from "./commands";
import { toMarkdown, toPlainText, toPortableHtml } from "../utils/exportFormats";
import { versionText } from "../utils/versionDiff";
import { outlineFromOps } from "../utils/outline";

const START = { ops: [{ insert: "first line\nsecond line\n" }] };

let pair;
afterEach(() => pair?.destroy());

/** Runs the two edits concurrently, in both server orders, and returns what everyone agreed on each time. */
function concurrently(editA, editB, start = START) {
  return ["a", "b"].map((first) => {
    pair = twoEditors(start);
    editA(pair.a);
    editB(pair.b);
    pair.settle(first);
    const ops = pair.agreed();
    const html = toPortableHtml(pair.a.root);
    pair.destroy();
    return { ops, html, markdown: toMarkdown(ops, "T"), text: toPlainText(ops) };
  });
}

const at = (quill, index, length = 0) => quill.setSelection(index, length, "silent");
const typeAtStart = (quill) => quill.insertText(0, "new ", "user");

describe("inline code", () => {
  it("converges with typing and exports", () => {
    const results = concurrently((a) => {
      at(a, 0, 5);
      toggleInline(a, "code");
    }, typeAtStart);
    for (const { markdown, html, text } of results) {
      expect(markdown).toContain("new `first` line");
      expect(html).toContain("<code>first</code>");
      expect(text).toBe("new first line\nsecond line\n");
    }
  });
});

describe("checklist", () => {
  it("converges when one person makes it and another ticks a different line", () => {
    const start = {
      ops: [
        { insert: "one" },
        { insert: "\n", attributes: { list: "unchecked" } },
        { insert: "two\n" },
      ],
    };
    const results = concurrently(
      (a) => a.formatLine(0, 1, "list", "checked", "user"),
      (b) => {
        at(b, 4);
        toggleList(b, "check");
      },
      start,
    );
    for (const { markdown, html, text } of results) {
      expect(markdown).toContain("- [x] one\n- [ ] two");
      expect(text).toBe("[x] one\n[ ] two\n");
      expect(html).toContain('<ul class="checklist">');
      expect(html.match(/type="checkbox"/g)).toHaveLength(2);
      expect(html.match(/checked=""/g)).toHaveLength(1);
      expect(html).not.toContain("<ol>");
    }
  });
});

describe("indent and alignment", () => {
  it("converge when both change the same line", () => {
    const start = {
      ops: [
        { insert: "one" },
        { insert: "\n", attributes: { list: "bullet" } },
        { insert: "two" },
        { insert: "\n", attributes: { list: "bullet" } },
      ],
    };
    const results = concurrently(
      (a) => {
        at(a, 4);
        changeIndent(a, 1);
      },
      (b) => b.formatLine(4, 1, "align", "center", "user"),
      start,
    );
    for (const { markdown, html, text } of results) {
      expect(markdown).toContain("- one\n    - two");
      expect(text).toBe("• one\n  • two\n");
      // A real nested list, not a class only Quill's stylesheet understands.
      expect(html).toMatch(
        /<ul><li>one<ul><li style="text-align: center;">two<\/li><\/ul><\/li><\/ul>/,
      );
    }
  });
});

describe("divider", () => {
  it("converges with typing either side of it, and exports", () => {
    const results = concurrently((a) => {
      at(a, 10);
      insertDivider(a);
    }, typeAtStart);
    for (const { ops, markdown, html, text } of results) {
      expect(ops).toContainEqual({ insert: { divider: true } });
      expect(markdown).toContain("new first line\n\n---\n\nsecond line");
      expect(html).toContain("<hr>");
      expect(text).toBe("new first line\n----------\nsecond line\n");
      expect(versionText(JSON.stringify({ ops }))).toContain("[divider]");
    }
  });

  it("can be added by both people at the same place", () => {
    const add = (quill) => {
      at(quill, 10);
      insertDivider(quill);
    };
    for (const { ops } of concurrently(add, add)) {
      expect(ops.filter((op) => op.insert?.divider)).toHaveLength(2);
    }
  });

  it("keeps the format of a heading it is put after, and the outline still finds the next one", () => {
    pair = twoEditors({
      ops: [
        { insert: "Title" },
        { insert: "\n", attributes: { header: 1 } },
        { insert: "Next" },
        { insert: "\n", attributes: { header: 2 } },
      ],
    });
    at(pair.a, 5);
    insertDivider(pair.a);
    pair.settle();
    const ops = pair.agreed();
    expect(ops[1]).toEqual({ insert: "\n", attributes: { header: 1 } });
    const next = outlineFromOps(ops).find((heading) => heading.text === "Next");
    expect(pair.a.getText(next.index, 4)).toBe("Next");
  });
});
