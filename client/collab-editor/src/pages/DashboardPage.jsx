import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import useDebounce from "../hooks/useDebounce";
import useStarred from "../hooks/useStarred";
import retryWithBackoff from "../utils/retry";
import { greetingFor } from "../utils/relativeTime";
import { useAuth } from "../context/AuthContext";
import documentService from "../services/documentService";
import DocumentCard from "../components/DocumentCard";
import CountUp from "../components/CountUp";
import Alert from "../components/ui/Alert";
import Button from "../components/ui/Button";
import { useConfirm } from "../components/ui/Confirm";
import Select from "../components/ui/Select";
import { EmptyState } from "../components/ui/States";
import Tabs from "../components/ui/Tabs";
import {
  IconDocs,
  IconFlask,
  IconGrid,
  IconList,
  IconPlus,
  IconSearch,
  IconStar,
} from "../components/Icons";
import { useToast } from "../components/ui/Toast";
import TemplatePicker from "../components/TemplatePicker";
import ProgressBar from "../components/ProgressBar";
import Onboarding from "../components/Onboarding";
import sampleDocument from "../data/sampleDocument";
import "../styles/app.css";

const VIEWS = [
  { id: "all", label: "All" },
  { id: "mine", label: "Mine" },
  { id: "shared", label: "Shared with me" },
  { id: "starred", label: "Starred" },
];
const SORTS = {
  updated: {
    label: "Last edited",
    compare: (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt),
  },
  created: { label: "Newest", compare: (a, b) => new Date(b.createdAt) - new Date(a.createdAt) },
  title: { label: "Title A to Z", compare: (a, b) => a.title.localeCompare(b.title) },
};

const emptyCopy = {
  all: ["Nothing here yet", "Start a document, or open the sample to see what Converge can do."],
  mine: ["You have not created anything yet", "Documents you own show up here."],
  shared: [
    "Nothing has been shared with you",
    "When someone invites you, or you open an invite link, their document appears here.",
  ],
  starred: ["No starred documents", "Hover a document and press the star to keep it close."],
};

function DashboardPage() {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [pagination, setPagination] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [sort, setSort] = useState("updated");
  const [layout, setLayout] = useState(() => {
    try {
      return localStorage.getItem("converge.layout") === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const searchRef = useRef(null);
  const [params, setParams] = useSearchParams();
  const view = VIEWS.some((v) => v.id === params.get("view")) ? params.get("view") : "all";
  const { addToast } = useToast();
  const confirm = useConfirm();
  const debouncedSearch = useDebounce(searchQuery, 400);
  const { user } = useAuth();
  const navigate = useNavigate();
  const { starred, toggle: toggleStar } = useStarred(user?._id);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  const fetchDocuments = useCallback(
    async (forceRefresh = false) => {
      try {
        setLoading(true);
        setError("");
        const data = await retryWithBackoff(
          () =>
            documentService.getDocuments({
              search: debouncedSearch || undefined,
              page: currentPage,
              limit: 60,
              forceRefresh,
            }),
          {
            maxAttempts: 3,
            retryOn: (e) => {
              const status = e.response?.status;
              return !status || status >= 500;
            },
            onRetry: (attempt) => setError(`Connection issue. Retrying... (${attempt}/3)`),
          },
        );
        setDocuments(data.documents);
        setPagination(data.pagination);
        setError("");
      } catch {
        setError(
          navigator.onLine
            ? "Failed to load documents. Please refresh the page."
            : "You are offline. Your documents will load when you reconnect.",
        );
      } finally {
        setLoading(false);
      }
    },
    [debouncedSearch, currentPage],
  );

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  useEffect(() => {
    if (localStorage.getItem("showOnboarding") === "true") {
      setShowOnboarding(true);
      localStorage.removeItem("showOnboarding");
    }
  }, []);

  // "New document" in the sidebar sends people here with ?new=1.
  useEffect(() => {
    if (params.get("new") === "1") {
      setShowTemplatePicker(true);
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  // "/" jumps to the search box, like most tools people already know.
  useEffect(() => {
    const onKey = (e) => {
      const typing =
        ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable;
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setView = (next) => {
    const p = new URLSearchParams(params);
    if (next === "all") p.delete("view");
    else p.set("view", next);
    setParams(p);
  };
  const chooseLayout = (next) => {
    setLayout(next);
    try {
      localStorage.setItem("converge.layout", next);
    } catch {
      // not remembered, still works
    }
  };

  const handleCreate = async (template) => {
    try {
      const title = template.id === "blank" ? "Untitled Document" : template.name;
      const newDoc = await documentService.createDocument(title);
      if (template.content && template.id !== "blank") {
        await documentService.saveContent(newDoc._id, template.content, template.htmlContent);
      }
      setShowTemplatePicker(false);
      navigate(`/document/${newDoc._id}`);
    } catch {
      addToast("Failed to create document", "error");
    }
  };
  const handleDelete = useCallback(
    async (id) => {
      const sure = await confirm({
        title: "Move to the recycle bin?",
        message: "You can restore it from the recycle bin for 30 days.",
        confirmLabel: "Move to bin",
        danger: true,
      });
      if (!sure) return;
      try {
        await documentService.deleteDocument(id);
        setDocuments((prev) => prev.filter((doc) => doc._id !== id));
        addToast("Moved to the recycle bin", "success");
      } catch {
        addToast("Failed to delete document", "error");
      }
    },
    [addToast, confirm],
  );
  const handleRename = useCallback(
    async (id, title) => {
      // Optimistic: show the new name at once, put the old one back if the server says no.
      const before = documents.find((d) => d._id === id)?.title;
      setDocuments((prev) => prev.map((d) => (d._id === id ? { ...d, title } : d)));
      try {
        await documentService.updateTitle(id, title);
        addToast("Document renamed", "success");
      } catch {
        setDocuments((prev) => prev.map((d) => (d._id === id ? { ...d, title: before } : d)));
        addToast("Failed to rename document", "error");
      }
    },
    [addToast, documents],
  );
  const handleDuplicate = useCallback(
    async (id) => {
      try {
        const copy = await documentService.duplicateDocument(id);
        setDocuments((prev) => [{ ...copy, owner: user }, ...prev]);
        addToast("Made a copy", "success");
      } catch {
        addToast("Failed to duplicate document", "error");
      }
    },
    [addToast, user],
  );

  const ownerOf = (doc) => doc.owner?._id ?? doc.owner;
  const counts = useMemo(() => {
    const mine = documents.filter((d) => ownerOf(d) === user?._id).length;
    return {
      all: documents.length,
      mine,
      shared: documents.length - mine,
      starred: documents.filter((d) => starred.has(d._id)).length,
    };
  }, [documents, starred, user?._id]);

  const visible = useMemo(() => {
    const filtered = documents.filter((d) => {
      if (view === "mine") return ownerOf(d) === user?._id;
      if (view === "shared") return ownerOf(d) !== user?._id;
      if (view === "starred") return starred.has(d._id);
      return true;
    });
    return filtered.sort(SORTS[sort].compare);
  }, [documents, view, sort, starred, user?._id]);

  const firstName = (user?.name || "there").split(" ")[0];
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const editedToday = documents.filter(
    (d) => Date.now() - new Date(d.updatedAt).getTime() < 86_400_000,
  ).length;

  return (
    <>
      <ProgressBar loading={loading} />
      <div className="cv-page">
        <header className="cv-hero">
          <div>
            <span className="cv-eyebrow">{today}</span>
            <h1>
              {greetingFor(new Date().getHours())}, <em>{firstName}</em>
            </h1>
            <p>
              {documents.length === 0 && !loading
                ? "A blank desk. Make something, or open the sample to look around."
                : `${String(editedToday)} edited in the last day. Pick up where you left off.`}
            </p>
          </div>
          <div className="cv-actions cv-hero-actions">
            <Button onClick={() => setShowTemplatePicker(true)}>
              <IconPlus width={16} height={16} /> New document
            </Button>
            <Button variant="secondary" onClick={() => navigate("/playground")}>
              <IconFlask width={16} height={16} /> Try the playground
            </Button>
          </div>
        </header>

        <section className="cv-stats stagger" aria-label="Your library at a glance">
          <div className="cv-stat" style={{ "--i": 0 }}>
            <b>
              <CountUp value={pagination?.total ?? counts.all} />
            </b>
            <span>documents</span>
          </div>
          <div className="cv-stat" style={{ "--i": 1, "--stat-tint": "var(--teal-subtle)" }}>
            <b>
              <CountUp value={counts.shared} />
            </b>
            <span>shared with you</span>
          </div>
          <div className="cv-stat" style={{ "--i": 2, "--stat-tint": "var(--warning-bg)" }}>
            <b>
              <CountUp value={counts.starred} />
            </b>
            <span>starred</span>
          </div>
        </section>

        <div className="cv-toolbar">
          <Tabs label="Which documents to show" tabs={VIEWS} value={view} onChange={setView} />
          <label className="cv-field">
            <IconSearch width={16} height={16} />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles and text"
              aria-label="Search documents"
            />
            <span className="cv-kbd" aria-hidden="true">
              /
            </span>
          </label>
          <span className="cv-spacer" />
          <Select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort documents"
            options={Object.entries(SORTS).map(([value, { label }]) => ({ value, label }))}
          />
          <div className="cv-segment" role="group" aria-label="Layout">
            <button
              type="button"
              aria-pressed={layout === "grid"}
              aria-label="Grid"
              onClick={() => chooseLayout("grid")}
            >
              <IconGrid width={16} height={16} />
            </button>
            <button
              type="button"
              aria-pressed={layout === "list"}
              aria-label="List"
              onClick={() => chooseLayout("list")}
            >
              <IconList width={16} height={16} />
            </button>
          </div>
        </div>

        <Alert message={error}>
          {error && (
            <Button variant="ghost" size="sm" onClick={() => fetchDocuments(true)}>
              Try again
            </Button>
          )}
        </Alert>

        {loading && (
          <div className="cv-grid" aria-busy="true" aria-label="Loading documents">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="cv-skel" style={{ animationDelay: `${String(i * 80)}ms` }} />
            ))}
          </div>
        )}

        {!loading && visible.length === 0 && !error && (
          <EmptyState
            icon={searchQuery ? <IconSearch /> : <IconDocs />}
            title={emptyCopy[searchQuery ? "all" : view][0]}
            actions={
              !searchQuery &&
              view !== "shared" && (
                <>
                  <Button onClick={() => setShowTemplatePicker(true)}>
                    <IconPlus width={16} height={16} /> Create a document
                  </Button>
                  <Button variant="secondary" onClick={() => handleCreate(sampleDocument)}>
                    <IconStar width={16} height={16} /> Try a sample document
                  </Button>
                </>
              )
            }
          >
            {searchQuery ? `No documents match "${searchQuery}".` : emptyCopy[view][1]}
          </EmptyState>
        )}

        {!loading && visible.length > 0 && (
          <div
            className={layout === "list" ? "cv-list" : "cv-grid"}
            key={`${view}-${layout}-${sort}`}
          >
            {visible.map((doc, index) => (
              <DocumentCard
                key={doc._id}
                index={index}
                document={doc}
                onDelete={handleDelete}
                onRename={handleRename}
                onDuplicate={handleDuplicate}
                currentUserId={user?._id}
                starred={starred.has(doc._id)}
                onToggleStar={toggleStar}
              />
            ))}
          </div>
        )}

        {pagination && pagination.pages > 1 && (
          <nav className="cv-actions cv-pager" aria-label="Pages">
            <Button
              variant="secondary"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span>
              Page {currentPage} of {pagination.pages}
            </span>
            <Button
              variant="secondary"
              disabled={currentPage === pagination.pages}
              onClick={() => setCurrentPage((p) => Math.min(pagination.pages, p + 1))}
            >
              Next
            </Button>
          </nav>
        )}
      </div>
      {showTemplatePicker && (
        <TemplatePicker onClose={() => setShowTemplatePicker(false)} onSelect={handleCreate} />
      )}
      {showOnboarding && <Onboarding onComplete={() => setShowOnboarding(false)} />}
    </>
  );
}

export default DashboardPage;
