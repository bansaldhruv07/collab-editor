import { toMarkdown, toPlainText, toPortableHtml } from "../utils/exportFormats";
import { assetIds, withImageSources } from "../editor/assetRefs";
import { assetDataUrl } from "./assetService";

/** The stored pictures of a document written out in full, so the file works without this app. */
async function imageSources(ops) {
  const ids = assetIds(ops);
  const urls = await Promise.all(ids.map((id) => assetDataUrl(id).catch(() => "")));
  return new Map(ids.map((id, i) => [id, urls[i]]));
}

const exportAsText = (title, quill) => {
  if (!quill) return;
  const text = toPlainText(quill.getContents().ops);
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  downloadBlob(blob, `${sanitizeFilename(title)}.txt`);
};
const exportAsHTML = async (title, quill) => {
  if (!quill) return;
  const sources = await imageSources(quill.getContents().ops);
  const html = toPortableHtml(quill.root, sources);
  const fullHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      max-width: 800px;
      margin: 60px auto;
      padding: 0 24px;
      line-height: 1.8;
      color: #1a1a1a;
      font-size: 16px;
    }
    h1 { font-size: 2em; margin-bottom: 0.5em; }
    h2 { font-size: 1.5em; margin-bottom: 0.4em; }
    h3 { font-size: 1.25em; }
    blockquote {
      border-left: 4px solid #4F46E5;
      margin: 0;
      padding-left: 16px;
      color: #6B7280;
      font-style: italic;
    }
    pre {
      background: #1e1e1e;
      color: #d4d4d4;
      padding: 16px;
      border-radius: 8px;
      overflow-x: auto;
    }
    pre code { font-family: ui-monospace, Consolas, monospace; font-size: 14px; }
    :not(pre) > code {
      font-family: ui-monospace, Consolas, monospace;
      background: #f3f4f6;
      padding: 0 4px;
      border-radius: 4px;
    }
    p { margin: 0 0 0.6em; }
    ul, ol { padding-left: 24px; }
    ul.checklist { list-style: none; padding-left: 4px; }
    hr { border: 0; border-top: 1px solid #d1d5db; margin: 2em 0; }
    img { max-width: 100%; height: auto; }
    table { border-collapse: collapse; width: 100%; table-layout: fixed; margin: 1em 0; }
    td { border: 1px solid #d1d5db; padding: 4px 8px; vertical-align: top; }
    a { color: #4F46E5; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  ${html}
</body>
</html>`;
  const blob = new Blob([fullHtml], { type: "text/html;charset=utf-8" });
  downloadBlob(blob, `${sanitizeFilename(title)}.html`);
};
const exportAsMarkdown = async (title, quill) => {
  if (!quill) return;
  await downloadMarkdown(title, quill.getContents().ops);
};
/** For content that is not in an editor, such as work that could not be added to its document. */
const downloadMarkdown = async (title, ops) => {
  const markdown = toMarkdown(withImageSources(ops, await imageSources(ops)), title);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  downloadBlob(blob, `${sanitizeFilename(title)}.md`);
};
const exportAsJSON = async (title, quill) => {
  if (!quill) return;
  const { ops } = quill.getContents();
  const data = {
    title,
    content: { ops: withImageSources(ops, await imageSources(ops)) },
    exportedAt: new Date().toISOString(),
    format: "quill-delta-v1",
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  downloadBlob(blob, `${sanitizeFilename(title)}.json`);
};
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function sanitizeFilename(name) {
  return name
    .replace(/[^a-zA-Z0-9\s-_]/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 100);
}
function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
const exportService = {
  exportAsText,
  exportAsHTML,
  exportAsMarkdown,
  exportAsJSON,
  downloadMarkdown,
};
export default exportService;
