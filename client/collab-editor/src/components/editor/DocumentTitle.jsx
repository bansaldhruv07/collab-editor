import { useRef, useState } from "react";

/** The document's name. The owner can rename it in place: Enter or leaving the field saves, Escape cancels. */
function DocumentTitle({ title, canRename, onRename }) {
  const [draft, setDraft] = useState(null); // null while not editing
  const doneRef = useRef(false);

  const finish = (save) => {
    if (doneRef.current) return; // Enter is followed by a blur
    doneRef.current = true;
    const next = draft?.trim();
    setDraft(null);
    if (save && next && next !== title) onRename(next);
  };

  if (draft !== null) {
    return (
      <input
        autoFocus
        className="cv-title-input"
        aria-label="Document title"
        value={draft}
        maxLength={100}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(true);
          if (e.key === "Escape") finish(false);
        }}
      />
    );
  }
  return (
    <h1 className="cv-title">
      {canRename ? (
        <button
          type="button"
          title="Rename"
          onClick={() => {
            doneRef.current = false;
            setDraft(title);
          }}
        >
          {title}
        </button>
      ) : (
        <span>{title}</span>
      )}
    </h1>
  );
}

export default DocumentTitle;
