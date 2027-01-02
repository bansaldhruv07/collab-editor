import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import documentService from "../services/documentService";
import Dialog from "./ui/Dialog";
import Spinner from "./ui/Spinner";
import {
  IconArchive,
  IconClock,
  IconDocs,
  IconFlask,
  IconGear,
  IconHome,
  IconPlus,
  IconSearch,
  IconStar,
  IconUser,
} from "./Icons";

const COMMANDS = [
  {
    id: "new-doc",
    label: "New document",
    Icon: IconPlus,
    to: "/dashboard?new=1",
    category: "Actions",
  },
  {
    id: "go-dashboard",
    label: "Go to Dashboard",
    Icon: IconHome,
    to: "/dashboard",
    category: "Navigation",
  },
  {
    id: "go-recent",
    label: "Show recent documents",
    Icon: IconClock,
    to: "/dashboard?view=recent",
    category: "Navigation",
  },
  {
    id: "go-starred",
    label: "Show starred documents",
    Icon: IconStar,
    to: "/dashboard?view=starred",
    category: "Navigation",
  },
  {
    id: "go-archive",
    label: "Show the archive",
    Icon: IconArchive,
    to: "/dashboard?view=archived",
    category: "Navigation",
  },
  {
    id: "go-profile",
    label: "Go to Profile",
    Icon: IconUser,
    to: "/profile",
    category: "Navigation",
  },
  {
    id: "go-playground",
    label: "Open the network playground",
    Icon: IconFlask,
    to: "/playground",
    category: "Navigation",
  },
  {
    id: "go-settings",
    label: "Go to Settings",
    Icon: IconGear,
    to: "/settings",
    category: "Navigation",
  },
];

const lastEdited = (doc) =>
  `Last edited ${new Date(doc.updatedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })}`;

/** Jump to a document or a page from anywhere (Ctrl+K). With nothing typed it offers what you opened last. */
function CommandPalette({ onClose }) {
  const [query, setQuery] = useState("");
  // `searched` says whether these answer typed words or are the recently opened ones.
  const [answer, setAnswer] = useState({ searched: false, documents: [] });
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    const words = query.trim();
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(
      async () => {
        try {
          const data = await documentService.getDocuments(
            words ? { search: words, limit: 6 } : { view: "recent", limit: 5 },
          );
          if (cancelled) return;
          setAnswer({ searched: Boolean(words), documents: data.documents });
        } catch {
          if (!cancelled) setAnswer({ searched: Boolean(words), documents: [] });
        } finally {
          if (!cancelled) setLoading(false);
        }
      },
      words ? 200 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const results = useMemo(() => {
    const commands = COMMANDS.filter((c) =>
      c.label.toLowerCase().includes(query.trim().toLowerCase()),
    );
    // Recently opened documents must not pose as results while a search is on its way, nor the other way round.
    const documents = answer.searched === Boolean(query.trim()) ? answer.documents : [];
    const found = documents.map((doc) => ({
      id: doc._id,
      label: doc.title,
      Icon: IconDocs,
      subtitle: `${doc.archived ? "Archived · " : ""}${doc.snippet || lastEdited(doc)}`,
      to: `/document/${doc._id}`,
      category: query.trim() ? "Documents" : "Recent",
    }));
    return [...found, ...commands];
  }, [answer, query]);

  useEffect(() => setSelected(0), [results]);

  const run = (item) => {
    onClose();
    navigate(item.to);
  };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setSelected((index) => Math.min(Math.max(index + step, 0), results.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (results[selected]) run(results[selected]);
    }
  };

  const groups = [...new Set(results.map((r) => r.category))];

  return (
    <Dialog bare title="Command palette" onClose={onClose}>
      <div className="cv-palette-search">
        <IconSearch />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search documents or type a command..."
          role="combobox"
          aria-label="Search documents or type a command"
          aria-expanded={results.length > 0}
          aria-controls="cv-palette-list"
          aria-activedescendant={results[selected] ? `cv-cmd-${results[selected].id}` : undefined}
        />
        {loading && <Spinner size={16} label="Searching" />}
        <span className="cv-kbd" aria-hidden="true">
          Esc
        </span>
      </div>
      <div className="cv-palette-list" id="cv-palette-list" role="listbox" aria-label="Results">
        {groups.map((category) => (
          <div key={category} role="group" aria-label={category}>
            <h3 className="cv-label" aria-hidden="true">
              {category}
            </h3>
            {results.map((item, index) =>
              item.category === category ? (
                <div
                  key={item.id}
                  id={`cv-cmd-${item.id}`}
                  role="option"
                  aria-selected={index === selected}
                  onMouseMove={() => setSelected(index)}
                  onClick={() => run(item)}
                >
                  <item.Icon width={16} height={16} />
                  <span className="cv-palette-label">
                    {item.label}
                    {item.subtitle && <small>{item.subtitle}</small>}
                  </span>
                </div>
              ) : null,
            )}
          </div>
        ))}
      </div>
      {results.length === 0 && !loading && (
        <p className="cv-palette-empty" role="status">
          No results for &quot;{query}&quot;
        </p>
      )}
      <div className="cv-palette-foot" aria-hidden="true">
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>Esc close</span>
      </div>
    </Dialog>
  );
}
export default CommandPalette;
