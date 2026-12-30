import { memo, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { colorForId } from "../utils/docColor";
import { timeAgo } from "../utils/relativeTime";
import { IconCopy, IconDots, IconOpen, IconPencil, IconStar, IconTrash } from "./Icons";

// Widths of the pretend text lines on the paper thumbnail, chosen from the id so each document looks a little different.
function lineWidths(id) {
  let seed = 7;
  for (const ch of String(id)) seed = (seed * 33 + ch.charCodeAt(0)) >>> 0;
  return Array.from({ length: 5 }, (_, i) => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return i === 0 ? 46 + (seed % 20) : 52 + (seed % 44);
  });
}

const DocumentCard = memo(function DocumentCard({
  document,
  onDelete,
  onRename,
  onDuplicate,
  currentUserId,
  starred = false,
  onToggleStar,
  index = 0,
}) {
  const navigate = useNavigate();
  const owner = document.owner;
  const ownerId = owner?._id ?? owner;
  const isOwner = ownerId === currentUserId;
  const ownerName = owner?.name || "You";
  const color = colorForId(document._id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(document.title);
  const ref = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setMenuOpen(false);
    };
    window.document.addEventListener("mousedown", onDown);
    return () => window.document.removeEventListener("mousedown", onDown);
  }, []);

  const open = () => {
    if (!renaming && !menuOpen) navigate(`/document/${document._id}`);
  };
  const submitRename = (e) => {
    e.preventDefault();
    const next = title.trim();
    if (next && next !== document.title) onRename(document._id, next);
    setRenaming(false);
    setMenuOpen(false);
  };

  return (
    <article
      ref={ref}
      className="cv-card"
      tabIndex={0}
      aria-label={`${document.title}, updated ${timeAgo(document.updatedAt)}`}
      style={{
        "--i": index,
        "--doc-paper": color.paper,
        "--doc-ink": color.ink,
        "--doc-line": color.line,
        animation: "rise var(--dur-slow) var(--ease-out) both",
        animationDelay: `${String(Math.min(index, 12) * 45)}ms`,
      }}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
    >
      <div className="cv-thumb" aria-hidden="true">
        {lineWidths(document._id).map((w, i) => (
          <i key={i} style={{ width: `${String(w)}%` }} />
        ))}
      </div>
      <button
        type="button"
        className="cv-star"
        aria-pressed={starred}
        aria-label={starred ? `Remove ${document.title} from starred` : `Star ${document.title}`}
        onClick={(e) => {
          e.stopPropagation();
          onToggleStar?.(document._id);
        }}
      >
        <IconStar width={16} height={16} />
      </button>
      <button
        type="button"
        className="cv-dots"
        aria-label={`Options for ${document.title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((v) => !v);
        }}
      >
        <IconDots width={16} height={16} />
      </button>

      {menuOpen && (
        <div className="cv-popover" role="menu" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            role="menuitem"
            onClick={() => navigate(`/document/${document._id}`)}
          >
            <IconOpen width={16} height={16} /> Open
          </button>
          {isOwner && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setRenaming(true);
                setMenuOpen(false);
              }}
            >
              <IconPencil width={16} height={16} /> Rename
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onDuplicate(document._id);
            }}
          >
            <IconCopy width={16} height={16} /> Make a copy
          </button>
          {isOwner && (
            <button
              type="button"
              role="menuitem"
              className="cv-danger"
              onClick={() => {
                setMenuOpen(false);
                onDelete(document._id);
              }}
            >
              <IconTrash width={16} height={16} /> Move to bin
            </button>
          )}
        </div>
      )}

      <div className="cv-card-body">
        {renaming ? (
          <form onSubmit={submitRename} onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              value={title}
              aria-label="Document title"
              onChange={(e) => setTitle(e.target.value)}
              onBlur={submitRename}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setTitle(document.title);
                  setRenaming(false);
                }
              }}
              style={{
                width: "100%",
                padding: "6px 8px",
                border: "1.5px solid var(--accent-primary)",
                borderRadius: 8,
                background: "var(--bg-primary)",
                color: "var(--text-primary)",
                fontFamily: "var(--font-display)",
                fontSize: 16,
              }}
            />
          </form>
        ) : (
          <h3>{document.title}</h3>
        )}
        <div className="cv-meta">
          <span className="cv-avatar" aria-hidden="true">
            {ownerName.charAt(0).toUpperCase()}
          </span>
          <span>{timeAgo(document.updatedAt)}</span>
          {!isOwner && <span className="cv-badge">Shared</span>}
        </div>
      </div>
    </article>
  );
});

export default DocumentCard;
