import Dialog from "./ui/Dialog";
import { EDITOR_SHORTCUTS } from "../editor/shortcuts";

const SHORTCUTS = [
  {
    category: "Anywhere",
    items: [
      { keys: ["Ctrl", "K"], description: "Open the command palette" },
      { keys: ["?"], description: "Show keyboard shortcuts" },
      { keys: ["/"], description: "Search documents (on the dashboard)" },
    ],
  },
  {
    category: "In a document",
    items: [
      { keys: ["/"], description: "Insert a block: heading, list, divider, ..." },
      { keys: ["Ctrl", "Z"], description: "Undo" },
      { keys: ["Ctrl", "Shift", "Z"], description: "Redo" },
      { keys: ["Ctrl", "Shift", "F"], description: "Focus mode" },
      { keys: ["Ctrl", "S"], description: "Nothing to do: changes save by themselves" },
    ],
  },
  {
    category: "Formatting",
    // The same list the editor binds, so this cannot drift from what the keys do.
    items: EDITOR_SHORTCUTS.map(({ keys, action }) => ({ keys, description: action })),
  },
];

function KeyboardShortcutsModal({ onClose }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      {SHORTCUTS.map((section) => (
        <section key={section.category} className="cv-section">
          <h3 className="cv-label">{section.category}</h3>
          <ul className="cv-rows cv-keys">
            {section.items.map((shortcut) => (
              <li key={shortcut.description}>
                <span>{shortcut.description}</span>
                <span>
                  {shortcut.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Dialog>
  );
}
export default KeyboardShortcutsModal;
