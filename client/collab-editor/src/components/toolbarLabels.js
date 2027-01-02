// Quill does not name its drop-down pickers, which a screen reader then reads as empty buttons, and names its buttons
// after its internal formats ("list: check"). Both get ordinary names here, with the shortcut in the tooltip.
import { shortcutHint } from "../editor/shortcuts";

const BUTTONS = [
  [".ql-bold", "Bold", "bold"],
  [".ql-italic", "Italic", "italic"],
  [".ql-underline", "Underline", "underline"],
  [".ql-strike", "Strikethrough", "strike"],
  [".ql-code", "Inline code", "code"],
  ['.ql-list[value="ordered"]', "Numbered list", "ordered"],
  ['.ql-list[value="bullet"]', "Bulleted list", "bullet"],
  ['.ql-list[value="check"]', "Checklist", "check"],
  ['.ql-indent[value="-1"]', "Decrease indent", "outdent"],
  ['.ql-indent[value="+1"]', "Increase indent", "indent"],
  [".ql-blockquote", "Quote", "quote"],
  [".ql-code-block", "Code block", "codeBlock"],
  [".ql-divider", "Divider", null],
  [".ql-table", "Table", null],
  [".ql-link", "Link", "link"],
  [".ql-image", "Image", null],
  [".ql-clean", "Clear formatting", null],
];

const PICKERS = {
  "ql-header": {
    name: "Paragraph style",
    option: (value) => (value ? `Heading ${value}` : "Normal text"),
  },
  "ql-color": {
    name: "Text color",
    option: (value) => (value ? `Text color ${value}` : "Default text color"),
  },
  "ql-background": {
    name: "Highlight color",
    option: (value) => (value ? `Highlight color ${value}` : "No highlight"),
  },
  "ql-align": {
    name: "Text alignment",
    option: (value) => (value ? `Align ${value}` : "Align left"),
  },
};

export function labelToolbar(toolbar) {
  for (const [selector, name, shortcut] of BUTTONS) {
    const button = toolbar.querySelector(`button${selector}`);
    if (!button) continue;
    button.setAttribute("aria-label", name);
    button.setAttribute(
      "title",
      shortcutHint(shortcut) ? `${name} (${shortcutHint(shortcut)})` : name,
    );
  }
  for (const [className, { name, option }] of Object.entries(PICKERS)) {
    const picker = toolbar.querySelector(`.ql-picker.${className}`);
    if (!picker) continue;
    picker.querySelector(".ql-picker-label")?.setAttribute("aria-label", name);
    for (const item of picker.querySelectorAll(".ql-picker-item")) {
      item.setAttribute("aria-label", option(item.getAttribute("data-value")));
    }
  }
}
