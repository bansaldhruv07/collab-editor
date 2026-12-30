import { useEffect, useState } from "react";
import { outlineFromOps } from "../utils/outline";

/**
 * A live table of contents: the headings of the document you are writing, as they change (including other people's edits).
 * Clicking one moves the caret there and scrolls it into view.
 */
function OutlinePanel({ quill, onClose }) {
  const [headings, setHeadings] = useState([]);

  useEffect(() => {
    if (!quill) return undefined;
    let timer = 0;
    const update = () => setHeadings(outlineFromOps(quill.getContents().ops));
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 200);
    };
    update();
    quill.on("text-change", schedule);
    return () => {
      window.clearTimeout(timer);
      quill.off("text-change", schedule);
    };
  }, [quill]);

  const jump = (index) => {
    if (!quill) return;
    quill.setSelection(index, 0, "user");
    quill.scrollSelectionIntoView();
    const bounds = quill.getBounds(index);
    const top = quill.container.getBoundingClientRect().top + window.scrollY + bounds.top - 120;
    window.scrollTo({ top, behavior: "smooth" });
  };

  return (
    <aside className="cv-outline" aria-label="Document outline">
      <h2>Outline</h2>
      {headings.length === 0 ? (
        <p>Add a heading (the formatting toolbar, or type it in) and it appears here.</p>
      ) : (
        <ul style={{ listStyle: "none" }}>
          {headings.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                className={h.level === 2 ? "cv-l2" : h.level >= 3 ? "cv-l3" : undefined}
                onClick={() => jump(h.index)}
                title={h.text}
              >
                {h.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={onClose} style={{ marginTop: 8, color: "var(--text-muted)" }}>
        Hide outline
      </button>
    </aside>
  );
}

export default OutlinePanel;
