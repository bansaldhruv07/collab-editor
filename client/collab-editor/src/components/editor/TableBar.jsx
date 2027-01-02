import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import * as table from "../../editor/tables";
import { useOverlay } from "./useOverlay";

const ACTIONS = [
  ["Row above", (ops, index) => table.insertRow(ops, index, false)],
  ["Row below", (ops, index) => table.insertRow(ops, index, true)],
  ["Column left", (ops, index) => table.insertColumn(ops, index, false)],
  ["Column right", (ops, index) => table.insertColumn(ops, index, true)],
  ["Delete row", table.deleteRow],
  ["Delete column", table.deleteColumn],
  ["Delete table", table.deleteTable],
];

/** Row and column buttons, under the table the caret is in. */
function TableBar({ quill }) {
  const host = useOverlay(quill);
  const [place, setPlace] = useState(null); // { left, top }

  useEffect(() => {
    let timer = 0;
    const update = () => {
      // Without a selection, focus is elsewhere, perhaps on one of these buttons: stay as we are.
      const range = quill.hasFocus() ? quill.getSelection() : null;
      if (!range) return undefined;
      const [line] = quill.getLine(range.index);
      const element = quill.isEnabled() ? line?.domNode.closest("table") : null;
      if (!element) return setPlace(null);
      const container = quill.container.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return setPlace({ left: box.left - container.left, top: box.bottom - container.top + 6 });
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 0);
    };
    quill.on("editor-change", later);
    return () => {
      window.clearTimeout(timer);
      quill.off("editor-change", later);
    };
  }, [quill]);

  if (!place) return null;

  const run = (action) => {
    const range = quill.getSelection(true);
    const result = action(quill.getContents().ops, range.index);
    if (!result) return;
    quill.updateContents(result.change, "user");
    quill.setSelection(Math.min(result.caret, quill.getLength() - 1), 0, "user");
  };

  return createPortal(
    <div className="cv-tablebar anim-fade" role="toolbar" aria-label="Table" style={place}>
      {ACTIONS.map(([label, action]) => (
        <button
          key={label}
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(action)}
        >
          {label}
        </button>
      ))}
    </div>,
    host,
  );
}

export default TableBar;
