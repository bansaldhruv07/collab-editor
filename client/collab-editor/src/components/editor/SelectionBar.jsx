import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Quill from "quill";
import { toggleInline, toggleLink } from "../../editor/commands";
import { shortcutHint } from "../../editor/shortcuts";
import { useOverlay } from "./useOverlay";

const ACTIONS = [
  ["bold", "Bold", "bold", (quill) => toggleInline(quill, "bold")],
  ["italic", "Italic", "italic", (quill) => toggleInline(quill, "italic")],
  ["underline", "Underline", "underline", (quill) => toggleInline(quill, "underline")],
  ["strike", "Strikethrough", "strike", (quill) => toggleInline(quill, "strike")],
  ["code", "Inline code", "code", (quill) => toggleInline(quill, "code")],
  ["link", "Link", "link", toggleLink],
];
const BAR_WIDTH = 220;

/** The formatting buttons that appear next to selected text. */
function SelectionBar({ quill }) {
  const host = useOverlay(quill);
  const [bar, setBar] = useState(null);

  useEffect(() => {
    let pressing = false;
    let timer = 0;
    const place = () => {
      const range = quill.hasFocus() ? quill.getSelection() : null;
      if (pressing || !range?.length || !quill.isEnabled()) return setBar(null);
      // Nothing to format in a selection that is only a picture or a divider (a picture has its own panel).
      if (!quill.getText(range.index, range.length).trim()) return setBar(null);
      const bounds = quill.getBounds(range.index, range.length);
      if (!bounds) return setBar(null);
      const middle = bounds.left + bounds.width / 2 - BAR_WIDTH / 2;
      const left = Math.max(8, Math.min(middle, quill.container.clientWidth - BAR_WIDTH - 8));
      // Above the selection, or below it when there is no room above.
      const top = bounds.top > 44 ? bounds.top - 42 : bounds.bottom + 8;
      return setBar({ left, top, formats: quill.getFormat(range) });
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(place, 0);
    };
    // While the mouse is still dragging out a selection, a bar under it would be in the way.
    const down = () => {
      pressing = true;
      setBar(null);
    };
    const up = () => {
      if (!pressing) return;
      pressing = false;
      later();
    };
    const escape = (event) => {
      if (event.key === "Escape") setBar(null);
    };
    quill.on("editor-change", later);
    quill.root.addEventListener("mousedown", down);
    window.addEventListener("mouseup", up);
    quill.root.addEventListener("keydown", escape);
    return () => {
      window.clearTimeout(timer);
      quill.off("editor-change", later);
      quill.root.removeEventListener("mousedown", down);
      window.removeEventListener("mouseup", up);
      quill.root.removeEventListener("keydown", escape);
    };
  }, [quill]);

  if (!bar) return null;
  const icons = Quill.import("ui/icons");
  return createPortal(
    <div
      className="cv-selectionbar anim-fade"
      role="toolbar"
      aria-label="Selection formatting"
      style={{ left: bar.left, top: bar.top }}
    >
      {ACTIONS.map(([id, label, icon, run]) => (
        <button
          key={id}
          type="button"
          className={bar.formats[id] ? "ql-active" : undefined}
          aria-label={label}
          aria-pressed={Boolean(bar.formats[id])}
          title={shortcutHint(id) ? `${label} (${shortcutHint(id)})` : label}
          // Pressing must not take the focus, which would lose the selection.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(quill)}
          dangerouslySetInnerHTML={{ __html: icons[icon] }}
        />
      ))}
    </div>,
    host,
  );
}

export default SelectionBar;
