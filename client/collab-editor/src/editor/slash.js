// The "/" menu: when it is open, what it offers, and what choosing does.
import { addTable, insertDivider } from "./commands";
import { chooseImages } from "./images";

const line = (formats) => (quill) => {
  const { index } = quill.getSelection(true);
  quill.formatLine(index, 1, formats, "user");
};

export const BLOCKS = [
  {
    id: "text",
    label: "Text",
    keywords: "paragraph normal plain",
    run: line({ header: false, list: false, blockquote: false, "code-block": false }),
  },
  { id: "h1", label: "Heading 1", keywords: "title big", run: line({ header: 1 }) },
  { id: "h2", label: "Heading 2", keywords: "subtitle section", run: line({ header: 2 }) },
  { id: "h3", label: "Heading 3", keywords: "subsection small", run: line({ header: 3 }) },
  {
    id: "bullet",
    label: "Bulleted list",
    keywords: "unordered points",
    run: line({ list: "bullet" }),
  },
  {
    id: "ordered",
    label: "Numbered list",
    keywords: "ordered steps",
    run: line({ list: "ordered" }),
  },
  { id: "check", label: "Checklist", keywords: "todo task tick", run: line({ list: "unchecked" }) },
  { id: "quote", label: "Quote", keywords: "blockquote citation", run: line({ blockquote: true }) },
  { id: "code", label: "Code block", keywords: "snippet pre", run: line({ "code-block": true }) },
  {
    id: "divider",
    label: "Divider",
    keywords: "horizontal rule line separator",
    run: insertDivider,
  },
  { id: "table", label: "Table", keywords: "grid rows columns", run: addTable },
  {
    id: "image",
    label: "Image",
    keywords: "picture photo upload",
    run: chooseImages,
    inCell: true,
  },
];

/** In a table cell only what keeps it a cell can be added. */
export const blocksFor = (formats) =>
  formats.table ? BLOCKS.filter((block) => block.inCell) : BLOCKS;

/**
 * The words typed after a "/" that should open the menu, or null. The slash has to start the line or follow a space, so
 * that "and/or" and addresses do not open it.
 */
export function slashQuery(textBeforeCaret) {
  const match = /(?:^|\s)\/([\p{L}\p{N}][\p{L}\p{N} ]{0,23}|)$/u.exec(textBeforeCaret);
  return match ? match[1] : null;
}

export function matchBlocks(query, blocks = BLOCKS) {
  const words = query.toLowerCase().split(" ").filter(Boolean);
  return blocks.filter((block) => {
    const text = `${block.label} ${block.keywords}`.toLowerCase();
    return words.every((word) => text.split(" ").some((part) => part.startsWith(word)));
  });
}

/** Where the "/" was put by an edit the user just made, or null if the edit did not type one. */
export function typedSlashAt(delta) {
  let index = 0;
  for (const op of delta.ops) {
    if (op.retain) index += op.retain;
    else if (op.insert === "/") return index;
    else if (op.insert !== undefined) return null;
  }
  return null;
}

/** Removes the "/query" and applies the chosen block. */
export function chooseBlock(quill, block, start, query) {
  quill.deleteText(start, query.length + 1, "user");
  quill.setSelection(start, 0, "silent");
  block.run(quill);
}
