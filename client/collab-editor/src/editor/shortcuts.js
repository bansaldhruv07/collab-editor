// The editor's keyboard shortcuts, in one place: what is bound, what the help dialog lists and what tooltips say.
import {
  changeIndent,
  setHeading,
  toggleBlock,
  toggleInline,
  toggleLink,
  toggleList,
} from "./commands";

/**
 * `code` is the physical key, so that Ctrl+Shift+7 works although Shift turns "7" into "&". Entries without `run` are
 * built into Quill.
 */
export const EDITOR_SHORTCUTS = [
  { id: "bold", keys: ["Ctrl", "B"], action: "Bold" },
  { id: "italic", keys: ["Ctrl", "I"], action: "Italic" },
  { id: "underline", keys: ["Ctrl", "U"], action: "Underline" },
  {
    id: "strike",
    keys: ["Ctrl", "Shift", "X"],
    code: "KeyX",
    action: "Strikethrough",
    run: (quill) => toggleInline(quill, "strike"),
  },
  {
    id: "code",
    keys: ["Ctrl", "E"],
    code: "KeyE",
    action: "Inline code",
    run: (quill) => toggleInline(quill, "code"),
  },
  {
    id: "link",
    keys: ["Ctrl", "Shift", "K"],
    code: "KeyK",
    action: "Link the selected text",
    run: toggleLink,
  },
  {
    id: "normal",
    keys: ["Ctrl", "Alt", "0"],
    code: "Digit0",
    action: "Normal text",
    run: (quill) => setHeading(quill, 0),
  },
  ...[1, 2, 3].map((level) => ({
    id: `heading${level}`,
    keys: ["Ctrl", "Alt", String(level)],
    code: `Digit${level}`,
    action: `Heading ${level}`,
    run: (quill) => setHeading(quill, level),
  })),
  {
    id: "ordered",
    keys: ["Ctrl", "Shift", "7"],
    code: "Digit7",
    action: "Numbered list",
    run: (quill) => toggleList(quill, "ordered"),
  },
  {
    id: "bullet",
    keys: ["Ctrl", "Shift", "8"],
    code: "Digit8",
    action: "Bulleted list",
    run: (quill) => toggleList(quill, "bullet"),
  },
  {
    id: "check",
    keys: ["Ctrl", "Shift", "9"],
    code: "Digit9",
    action: "Checklist",
    run: (quill) => toggleList(quill, "check"),
  },
  {
    id: "outdent",
    keys: ["Ctrl", "["],
    code: "BracketLeft",
    action: "Decrease indent",
    run: (quill) => changeIndent(quill, -1),
  },
  {
    id: "indent",
    keys: ["Ctrl", "]"],
    code: "BracketRight",
    action: "Increase indent",
    run: (quill) => changeIndent(quill, 1),
  },
  {
    id: "quote",
    keys: ["Ctrl", "Shift", "."],
    code: "Period",
    action: "Quote",
    run: (quill) => toggleBlock(quill, "blockquote"),
  },
  {
    id: "codeBlock",
    keys: ["Ctrl", "Alt", "C"],
    code: "KeyC",
    action: "Code block",
    run: (quill) => toggleBlock(quill, "code-block"),
  },
];

export function shortcutHint(id) {
  return EDITOR_SHORTCUTS.find((shortcut) => shortcut.id === id)?.keys.join("+") ?? "";
}

/** The shortcut a key press asks for, if any. Ctrl and Command are the same. */
export function shortcutFor(event) {
  if (!(event.ctrlKey || event.metaKey)) return null;
  // AltGr arrives as Ctrl+Alt, and types characters on many keyboards.
  if (event.getModifierState?.("AltGraph")) return null;
  return (
    EDITOR_SHORTCUTS.find(
      (shortcut) =>
        shortcut.run &&
        shortcut.code === event.code &&
        shortcut.keys.includes("Shift") === event.shiftKey &&
        shortcut.keys.includes("Alt") === event.altKey,
    ) ?? null
  );
}

export function bindShortcuts(quill) {
  quill.root.addEventListener("keydown", (event) => {
    const shortcut = shortcutFor(event);
    if (!shortcut || !quill.isEnabled()) return;
    event.preventDefault();
    event.stopPropagation(); // Ctrl+Shift+K must not also open the command palette (Ctrl+K)
    shortcut.run(quill);
  });
}
