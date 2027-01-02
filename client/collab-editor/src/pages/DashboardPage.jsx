import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import useDebounce from "../hooks/useDebounce";
import useHome from "../hooks/useHome";
import useLibrary from "../hooks/useLibrary";
import importBrowserStars from "../utils/importBrowserStars";
import { greetingFor } from "../utils/relativeTime";
import { useAuth } from "../context/AuthContext";
import { useFolders } from "../context/FoldersContext";
import documentService from "../services/documentService";
import DocumentCard from "../components/DocumentCard";
import CountUp from "../components/CountUp";
import FolderHeader from "../components/dashboard/FolderHeader";
import HomePanels from "../components/dashboard/HomePanels";
import MoveDialog from "../components/folders/MoveDialog";
import Alert from "../components/ui/Alert";
import Button from "../components/ui/Button";
import { useConfirm } from "../components/ui/Confirm";
import Select from "../components/ui/Select";
import { EmptyState } from "../components/ui/States";
import Tabs from "../components/ui/Tabs";
import {
  IconArchive,
  IconDocs,
  IconFlask,
  IconFolder,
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
  { id: "recent", label: "Recent" },
  { id: "starred", label: "Starred" },
  { id: "mine", label: "Mine" },
  { id: "shared", label: "Shared with me" },
  { id: "archived", label: "Archived" },
];
const SORTS = [
  { value: "updatedAt", label: "Last edited" },
  { value: "createdAt", label: "Newest" },
  { value: "title", label: "Title A to Z" },
];
const emptyCopy = {
  all: ["Nothing here yet", "Start a document, or open the sample to see what Converge can do."],
  recent: ["Nothing opened yet", "The documents you open are listed here, latest first."],
  starred: ["No starred documents", "Hover a document and press the star to keep it close."],
  mine: ["You have not created anything yet", "Documents you own show up here."],
  shared: [
    "Nothing has been shared with you",
    "When someone invites you, or you open an invite link, their document appears here.",
  ],
  archived: ["Nothing archived", "Archive a document to keep it without having it in your way."],
  folder: ["This folder is empty", "Make a document here, or move one in from its options menu."],
};

function DashboardPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [moving, setMoving] = useState(null);
  const [sort, setSort] = useState("updatedAt");
  const [paging, setPaging] = useState({ list: "", page: 1 });
  const [layout, setLayout] = useState(() => {
    try {
      return localStorage.getItem("converge.layout") === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const searchRef = useRef(null);
  const [params, setParams] = useSearchParams();
  const folderId = params.get("folder");
  const view =
    !folderId && VIEWS.some((v) => v.id === params.get("view")) ? params.get("view") : "all";
  const { addToast } = useToast();
  const confirm = useConfirm();
  const search = useDebounce(searchQuery, 400).trim();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { folders, status: foldersStatus, reload: reloadFolders } = useFolders();

  // A different list starts at its first page.
  const list = JSON.stringify([view, folderId, sort, search]);
  const page = paging.list === list ? paging.page : 1;
  const goToPage = (next) => setPaging({ list, page: next });

  const {
    documents,
    pagination,
    loading,
    error,
    reload: reloadList,
    setDocuments,
  } = useLibrary({
    view,
    folder: folderId,
    // "Recent" has its own order: latest opened first.
    sort: view === "recent" ? "updatedAt" : sort,
    search,
    page,
  });
  const home = useHome(!folderId);
  const folder = folders.find((f) => f._id === folderId);
  const missingFolder = Boolean(folderId) && foldersStatus === "ready" && !folder;

  const reloadHome = home.reload;
  const refresh = useCallback(() => {
    reloadList();
    reloadHome();
    reloadFolders();
  }, [reloadList, reloadHome, reloadFolders]);

  useEffect(() => setSearchQuery(""), [folderId]);

  // Stars kept by an earlier release in this browser move to the account.
  useEffect(() => {
    importBrowserStars(user?._id)
      .then((moved) => moved && refresh())
      .catch(() => {
        // Kept in the browser, and tried again next time.
      });
  }, [user?._id, refresh]);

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

  const setView = (next) => setParams(next === "all" ? {} : { view: next });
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
      const newDoc = await documentService.createDocument(title, folderId);
      if (template.content && template.id !== "blank") {
        await documentService.saveContent(newDoc._id, template.content, template.htmlContent);
      }
      setShowTemplatePicker(false);
      navigate(`/document/${newDoc._id}`);
    } catch {
      addToast("Failed to create document", "error");
    }
  };

  /** Does something to a document, says how it went, and brings every list up to date. */
  const change = useCallback(
    async (work, done, failed) => {
      try {
        await work();
        if (done) addToast(done, "success");
      } catch {
        addToast(failed, "error");
      }
      refresh();
    },
    [addToast, refresh],
  );

  const handleDelete = useCallback(
    async (id) => {
      const sure = await confirm({
        title: "Move to the recycle bin?",
        message: "You can restore it from the recycle bin for 30 days.",
        confirmLabel: "Move to bin",
        danger: true,
      });
      if (!sure) return;
      await change(
        () => documentService.deleteDocument(id),
        "Moved to the recycle bin",
        "Failed to delete document",
      );
    },
    [change, confirm],
  );
  const handleRename = useCallback(
    (id, title) => {
      // Optimistic: show the new name at once; the reload puts the old one back if the server says no.
      setDocuments((prev) => prev.map((d) => (d._id === id ? { ...d, title } : d)));
      return change(
        () => documentService.updateTitle(id, title),
        "Document renamed",
        "Failed to rename document",
      );
    },
    [change, setDocuments],
  );
  const handleDuplicate = useCallback(
    (id) =>
      change(
        () => documentService.duplicateDocument(id),
        "Made a copy",
        "Failed to duplicate document",
      ),
    [change],
  );
  const handleStar = useCallback(
    (id, starred) => {
      setDocuments((prev) => prev.map((d) => (d._id === id ? { ...d, starred } : d)));
      return change(() => documentService.setStar(id, starred), "", "Could not save the star");
    },
    [change, setDocuments],
  );
  const handleArchive = useCallback(
    (id, archived) =>
      change(
        () => documentService.organize(id, { archived }),
        archived ? "Archived" : "Back in your documents",
        archived ? "Could not archive it" : "Could not bring it back",
      ),
    [change],
  );

  const firstName = (user?.name || "there").split(" ")[0];
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const summary = home.data?.summary;
  const kind = folderId ? "folder" : view;
  const showPanels = kind === "all" && !searchQuery && page === 1;
  const canCreate = ["all", "mine", "folder"].includes(kind);

  if (missingFolder) {
    return (
      <div className="cv-page">
        <EmptyState
          icon={<IconFolder />}
          title="That folder does not exist"
          actions={<Button onClick={() => navigate("/dashboard")}>All documents</Button>}
        >
          It may have been deleted. Its documents are still in your library.
        </EmptyState>
      </div>
    );
  }

  return (
    <>
      <ProgressBar loading={loading} />
      <div className="cv-page">
        {folderId ? (
          <FolderHeader folderId={folderId} onNewDocument={() => setShowTemplatePicker(true)} />
        ) : (
          <>
            <header className="cv-hero">
              <div>
                <span className="cv-eyebrow">{today}</span>
                <h1>
                  {greetingFor(new Date().getHours())}, <em>{firstName}</em>
                </h1>
                <p>
                  {summary &&
                    (summary.all === 0
                      ? "A blank desk. Make something, or open the sample to look around."
                      : `${String(summary.editedToday)} edited in the last day. Pick up where you left off.`)}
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
                  <CountUp value={summary?.all ?? 0} />
                </b>
                <span>documents</span>
              </div>
              <div className="cv-stat" style={{ "--i": 1, "--stat-tint": "var(--teal-subtle)" }}>
                <b>
                  <CountUp value={summary?.shared ?? 0} />
                </b>
                <span>shared with you</span>
              </div>
              <div className="cv-stat" style={{ "--i": 2, "--stat-tint": "var(--warning-bg)" }}>
                <b>
                  <CountUp value={summary?.starred ?? 0} />
                </b>
                <span>starred</span>
              </div>
            </section>
          </>
        )}

        <div className="cv-toolbar">
          {!folderId && (
            <Tabs label="Which documents to show" tabs={VIEWS} value={view} onChange={setView} />
          )}
          <label className="cv-field">
            <IconSearch width={16} height={16} />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={folderId ? "Search this folder" : "Search titles and text"}
              aria-label="Search documents"
              maxLength={200}
            />
            <span className="cv-kbd" aria-hidden="true">
              /
            </span>
          </label>
          <span className="cv-spacer" />
          {view !== "recent" && (
            <Select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort documents"
              options={SORTS}
            />
          )}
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

        {showPanels && (
          <HomePanels
            data={home.data}
            failed={home.failed}
            userId={user?._id}
            onRetry={home.reload}
          />
        )}

        <Alert message={error}>
          {error && (
            <Button variant="ghost" size="sm" onClick={reloadList}>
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

        {!loading && documents.length === 0 && !error && (
          <EmptyState
            icon={
              search ? (
                <IconSearch />
              ) : kind === "folder" ? (
                <IconFolder />
              ) : kind === "archived" ? (
                <IconArchive />
              ) : (
                <IconDocs />
              )
            }
            title={search ? "No matches" : emptyCopy[kind][0]}
            actions={
              !search &&
              canCreate && (
                <>
                  <Button onClick={() => setShowTemplatePicker(true)}>
                    <IconPlus width={16} height={16} /> Create a document
                  </Button>
                  {kind !== "folder" && (
                    <Button variant="secondary" onClick={() => handleCreate(sampleDocument)}>
                      <IconStar width={16} height={16} /> Try a sample document
                    </Button>
                  )}
                </>
              )
            }
          >
            {search ? `No documents match "${search}".` : emptyCopy[kind][1]}
          </EmptyState>
        )}

        {!loading && documents.length > 0 && (
          <>
            {showPanels && <h2 className="cv-label cv-listlabel">All documents</h2>}
            <div
              className={layout === "list" ? "cv-list" : "cv-grid"}
              key={`${kind}-${layout}-${sort}`}
            >
              {documents.map((doc, index) => (
                <DocumentCard
                  key={doc._id}
                  index={index}
                  document={doc}
                  onDelete={handleDelete}
                  onRename={handleRename}
                  onDuplicate={handleDuplicate}
                  onMove={setMoving}
                  onArchive={handleArchive}
                  currentUserId={user?._id}
                  starred={doc.starred}
                  onToggleStar={handleStar}
                />
              ))}
            </div>
          </>
        )}

        {pagination && pagination.pages > 1 && (
          <nav className="cv-actions cv-pager" aria-label="Pages">
            <Button variant="secondary" disabled={page === 1} onClick={() => goToPage(page - 1)}>
              Previous
            </Button>
            <span>
              Page {page} of {pagination.pages}
            </span>
            <Button
              variant="secondary"
              disabled={page >= pagination.pages}
              onClick={() => goToPage(page + 1)}
            >
              Next
            </Button>
          </nav>
        )}
      </div>
      {showTemplatePicker && (
        <TemplatePicker onClose={() => setShowTemplatePicker(false)} onSelect={handleCreate} />
      )}
      {moving && (
        <MoveDialog
          name={moving.title}
          current={moving.folderId}
          onClose={() => setMoving(null)}
          onMove={async (target) => {
            await documentService.organize(moving._id, { folderId: target });
            addToast("Moved", "success");
            refresh();
          }}
        />
      )}
      {showOnboarding && <Onboarding onComplete={() => setShowOnboarding(false)} />}
    </>
  );
}

export default DashboardPage;
