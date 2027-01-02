// A document turned into Markdown, plain text or HTML that stands on its own. Pure: no downloads here.
import { documentLines } from "./documentLines";

const LIST_INDENT = "    ";

/** Wraps the words in a marker, leaving surrounding spaces outside it: "**bold **" is not Markdown. */
function wrap(text, open, close = open) {
  const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  return core ? `${before}${open}${core}${close}${after}` : text;
}

function markdownRun(run) {
  if (run.embed) {
    return run.embed.image ? `![${run.attributes.alt ?? ""}](${run.embed.image})` : "";
  }
  const { bold, italic, underline, strike, code, link } = run.attributes;
  let text = run.text;
  if (code) text = wrap(text, "`");
  if (strike) text = wrap(text, "~~");
  if (italic) text = wrap(text, "*");
  if (bold) text = wrap(text, "**");
  if (underline) text = wrap(text, "<u>", "</u>");
  if (link) text = wrap(text, "[", `](${link})`);
  return text;
}

const rawText = (line) => line.runs.map((run) => run.text ?? "").join("");

/** The rows of the table starting at line `from`, each a list of its cell lines, and how many lines that was. */
function tableRows(lines, from) {
  const rows = [];
  let id = null;
  let i = from;
  for (; lines[i]?.attributes.table; i += 1) {
    if (lines[i].attributes.table !== id) rows.push([]);
    id = lines[i].attributes.table;
    rows[rows.length - 1].push(lines[i]);
  }
  return { rows, count: i - from };
}

/** A Markdown table needs a heading row, so the first row serves as one. */
function markdownTable(rows) {
  const width = Math.max(...rows.map((row) => row.length));
  const write = (cells) => `| ${cells.join(" | ")} |`;
  const text = rows.map((row) =>
    Array.from({ length: width }, (_, i) =>
      (row[i]?.runs.map(markdownRun).join("") ?? "").replaceAll("|", "\\|"),
    ),
  );
  return [write(text[0]), write(Array(width).fill("---")), ...text.slice(1).map(write)].join("\n");
}

/** The number each numbered item gets, counting separately at each depth. */
function listCounter() {
  let counts = [];
  return (attributes) => {
    const level = attributes.indent ?? 0;
    if (!attributes.list) {
      counts = [];
      return 0;
    }
    counts.length = Math.min(counts.length, level + 1);
    counts[level] = attributes.list === "ordered" ? (counts[level] ?? 0) + 1 : 0;
    return counts[level];
  };
}

const LIST_MARKERS = {
  markdown: { bullet: "- ", checked: "- [x] ", unchecked: "- [ ] " },
  text: { bullet: "• ", checked: "[x] ", unchecked: "[ ] " },
};

export function toMarkdown(ops, title) {
  const blocks = []; // [kind, text]: lines of the same "joining" kind sit together, others get a blank line between
  const lines = documentLines(ops);
  const number = listCounter();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const { attributes } = line;
    const count = number(attributes);
    if (attributes.table) {
      const { rows, count: taken } = tableRows(lines, i);
      blocks.push(["table", markdownTable(rows)]);
      i += taken - 1;
    } else if (line.divider) {
      blocks.push(["divider", "---"]);
    } else if (attributes["code-block"]) {
      const code = [];
      while (lines[i]?.attributes["code-block"]) code.push(rawText(lines[i++]));
      i -= 1;
      const longest = Math.max(2, ...(code.join("\n").match(/`+/g) ?? []).map((m) => m.length));
      const fence = "`".repeat(longest + 1);
      blocks.push(["code", [fence, ...code, fence].join("\n")]);
    } else {
      const text = line.runs.map(markdownRun).join("");
      if (attributes.list) {
        const marker = LIST_MARKERS.markdown[attributes.list] ?? `${count}. `;
        blocks.push(["list", LIST_INDENT.repeat(attributes.indent ?? 0) + marker + text]);
      } else if (attributes.header) {
        blocks.push(["header", `${"#".repeat(attributes.header)} ${text}`]);
      } else if (attributes.blockquote) {
        blocks.push(["quote", `> ${text}`]);
      } else if (text.trim()) {
        blocks.push(["paragraph", text]);
      }
    }
  }
  let markdown = `# ${title}`;
  let previous = null;
  for (const [kind, text] of blocks) {
    const joined = kind === previous && (kind === "list" || kind === "quote");
    markdown += (joined ? "\n" : "\n\n") + text;
    previous = kind;
  }
  return `${markdown}\n`;
}

const plainRuns = (line) =>
  line.runs
    .map((run) => run.text ?? (run.attributes.alt ? `[image: ${run.attributes.alt}]` : ""))
    .join("");

export function toPlainText(ops) {
  const number = listCounter();
  const lines = documentLines(ops);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const count = number(line.attributes);
    const { list, table, indent = 0 } = line.attributes;
    if (table) {
      // Tabs between cells, so that it pastes into a spreadsheet as it was.
      const { rows, count: taken } = tableRows(lines, i);
      out.push(...rows.map((row) => row.map(plainRuns).join("\t")));
      i += taken - 1;
    } else if (line.divider) out.push("----------");
    else if (!list) out.push(plainRuns(line));
    else
      out.push("  ".repeat(indent) + (LIST_MARKERS.text[list] ?? `${count}. `) + plainRuns(line));
  }
  return `${out.join("\n")}\n`;
}

const indentOf = (node) => Number(/\bql-indent-(\d)\b/.exec(node.className)?.[1] ?? 0);

/** Quill draws every list as one flat <ol> with a data-list on each item. Rebuild real, nested lists. */
function rebuildList(ol) {
  const page = ol.ownerDocument;
  const result = page.createDocumentFragment();
  const open = []; // the list currently open at each depth
  for (const item of [...ol.children]) {
    const kind = item.getAttribute("data-list");
    const level = indentOf(item);
    const tag = kind === "ordered" ? "OL" : "UL";
    const checklist = kind === "checked" || kind === "unchecked";
    open.length = Math.min(open.length, level + 1);
    const current = open[level];
    if (
      !current ||
      current.tagName !== tag ||
      current.classList.contains("checklist") !== checklist
    ) {
      open.length = Math.min(open.length, level);
      while (open.length <= level) {
        const list = page.createElement(tag);
        if (checklist) list.className = "checklist";
        const parent = open[open.length - 1];
        if (!parent) result.append(list);
        else (parent.lastElementChild ?? parent.appendChild(page.createElement("li"))).append(list);
        open.push(list);
      }
    }
    const li = page.createElement("li");
    li.className = item.className;
    li.classList.remove(`ql-indent-${level}`);
    if (checklist) {
      const box = page.createElement("input");
      box.type = "checkbox";
      box.setAttribute("disabled", "");
      if (kind === "checked") box.setAttribute("checked", "");
      li.append(box, " ");
    }
    li.append(...item.childNodes);
    open[level].append(li);
  }
  ol.replaceWith(result);
}

/**
 * The editor's DOM as ordinary HTML that looks right without Quill's stylesheet. Does not touch the editor. `sources`
 * gives what to show for each stored picture; without it they are left for the caller to fill in.
 */
export function toPortableHtml(root, sources) {
  const copy = root.cloneNode(true);
  for (const node of copy.querySelectorAll(".ql-ui, .ql-cursor")) node.remove();
  for (const img of sources ? copy.querySelectorAll("img[data-asset]") : []) {
    const source = sources.get(img.getAttribute("data-asset"));
    if (source) img.setAttribute("src", source);
    else img.removeAttribute("src");
    img.removeAttribute("data-asset");
    img.removeAttribute("data-missing");
  }
  for (const ol of copy.querySelectorAll("ol")) rebuildList(ol);
  for (const block of copy.querySelectorAll(".ql-code-block-container")) {
    const pre = copy.ownerDocument.createElement("pre");
    const code = copy.ownerDocument.createElement("code");
    code.textContent = [...block.children].map((line) => line.textContent).join("\n");
    pre.append(code);
    block.replaceWith(pre);
  }
  for (const node of copy.querySelectorAll("[class]")) {
    const align = /\bql-align-(center|right|justify)\b/.exec(node.className)?.[1];
    if (align) node.style.textAlign = align;
    const indent = indentOf(node);
    if (indent) node.style.paddingLeft = `${indent * 3}em`;
    for (const name of [...node.classList]) {
      if (name.startsWith("ql-align-") || name.startsWith("ql-indent-"))
        node.classList.remove(name);
    }
    if (node.classList.length === 0) node.removeAttribute("class");
  }
  return copy.innerHTML;
}
