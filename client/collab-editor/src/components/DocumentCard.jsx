import { memo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { colorForId } from "../utils/docColor";
import { timeAgo } from "../utils/relativeTime";
import Avatar from "./ui/Avatar";
import Menu from "./ui/Menu";
import {
  IconArchive,
  IconCopy,
  IconDots,
  IconFolder,
  IconOpen,
  IconPencil,
  IconStar,
  IconTrash,
} from "./Icons";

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
  onMove,
  onArchive,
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
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(document.title);

  const open = () => {
    if (!renaming) navigate(`/document/${document._id}`);
  };
  const submitRename = (e) => {
    e.preventDefault();
    const next = title.trim();
    if (next && next !== document.title) onRename(document._id, next);
    setRenaming(false);
  };

  return (
    <article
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
          onToggleStar?.(document._id, !starred);
        }}
      >
        <IconStar width={16} height={16} />
      </button>
      <Menu
        className="cv-card-menu"
        label={`Options for ${document.title}`}
        items={[
          {
            label: "Open",
            icon: <IconOpen width={16} height={16} />,
            onSelect: () => navigate(`/document/${document._id}`),
          },
          isOwner && {
            label: "Rename",
            icon: <IconPencil width={16} height={16} />,
            onSelect: () => {
              setTitle(document.title);
              setRenaming(true);
            },
          },
          {
            label: "Make a copy",
            icon: <IconCopy width={16} height={16} />,
            onSelect: () => onDuplicate(document._id),
          },
          isOwner && {
            label: "Move to folder",
            icon: <IconFolder width={16} height={16} />,
            onSelect: () => onMove(document),
          },
          isOwner && {
            label: document.archived ? "Unarchive" : "Archive",
            icon: <IconArchive width={16} height={16} />,
            onSelect: () => onArchive(document._id, !document.archived),
          },
          isOwner && {
            label: "Move to bin",
            icon: <IconTrash width={16} height={16} />,
            onSelect: () => onDelete(document._id),
            danger: true,
          },
        ]}
        trigger={(props) => (
          <button {...props} className="cv-dots" aria-label={`Options for ${document.title}`}>
            <IconDots width={16} height={16} />
          </button>
        )}
      />

      <div className="cv-card-body">
        {renaming ? (
          <form onSubmit={submitRename} onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              className="cv-input cv-card-rename"
              value={title}
              maxLength={100}
              aria-label="Document title"
              onChange={(e) => setTitle(e.target.value)}
              onBlur={submitRename}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setTitle(document.title);
                  setRenaming(false);
                }
              }}
            />
          </form>
        ) : (
          <h3>{document.title}</h3>
        )}
        {document.snippet && <p className="cv-snippet">{document.snippet}</p>}
        <div className="cv-meta">
          <Avatar name={ownerName} size={22} />
          <span>{timeAgo(document.updatedAt)}</span>
          {!isOwner && <span className="cv-badge">Shared</span>}
          {document.archived && <span className="cv-badge">Archived</span>}
        </div>
      </div>
    </article>
  );
});

export default DocumentCard;
