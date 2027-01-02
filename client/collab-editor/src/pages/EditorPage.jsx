import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import useLiveDocument from "../hooks/useLiveDocument";
import { useFullscreen } from "../hooks/useFullscreen";
import { linkImage, uploadImage } from "../services/assetService";
import Editor from "../components/Editor";
import ActivityFeedPanel from "../components/ActivityFeedPanel";
import CollaboratorAlert from "../components/CollaboratorAlert";
import DocumentStats from "../components/DocumentStats";
import ExportModal from "../components/ExportModal";
import OutlinePanel from "../components/OutlinePanel";
import ProgressBar from "../components/ProgressBar";
import ShareModal from "../components/ShareModal";
import StatusBar from "../components/StatusBar";
import VersionHistoryPanel from "../components/VersionHistoryPanel";
import EditorHeader from "../components/editor/EditorHeader";
import SidePanel from "../components/editor/SidePanel";
import UnsentNotice from "../components/editor/UnsentNotice";
import Button from "../components/ui/Button";
import { EditorSkeleton } from "../components/ui/Skeleton";
import { ErrorState } from "../components/ui/States";
import { textStats } from "../utils/outline";
import "../styles/app.css";

const PAGE_WIDTHS = ["narrow", "normal", "wide"];

function EditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const editorRef = useRef(null);
  const live = useLiveDocument(id, editorRef);
  const { document, loading, error, canEdit, isOwner, activeUsers } = live;

  const [panel, setPanel] = useState(null); // "history" | "activity" | "details"
  const [dialog, setDialog] = useState(null); // "share" | "export"
  // Writing aids. All of them are views of the same document: nothing here is sent to anyone else.
  const [quill, setQuill] = useState(null);
  const [stats, setStats] = useState({ words: 0, characters: 0, minutes: 0 });
  const [showOutline, setShowOutline] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const fullscreen = useFullscreen(focusMode);
  const [pageWidth, setPageWidth] = useState(() => {
    try {
      return localStorage.getItem("converge.pageWidth") || "normal";
    } catch {
      return "normal";
    }
  });
  const [topHeight, setTopHeight] = useState(56);
  const topRef = useCallback((node) => {
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => setTopHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Live statistics for the status bar, for every change (yours, other people's, and the first load).
  useEffect(() => {
    if (loading || error) return undefined;
    const instance = editorRef.current?.getQuill();
    if (!instance) return undefined;
    setQuill(instance);
    let timer = 0;
    const update = () => setStats(textStats(instance.getText()));
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 150);
    };
    update();
    instance.on("text-change", schedule);
    return () => {
      window.clearTimeout(timer);
      instance.off("text-change", schedule);
    };
  }, [loading, error]);

  // Focus mode: Ctrl/Cmd+Shift+F toggles it, Escape leaves it.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFocusMode((on) => !on);
      } else if (e.key === "Escape") {
        setFocusMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cyclePageWidth = () => {
    const next = PAGE_WIDTHS[(PAGE_WIDTHS.indexOf(pageWidth) + 1) % PAGE_WIDTHS.length];
    setPageWidth(next);
    try {
      localStorage.setItem("converge.pageWidth", next);
    } catch {
      // not remembered, still works
    }
  };
  const togglePanel = (next) => setPanel((current) => (current === next ? null : next));
  const closeDialog = () => setDialog(null);
  const signInAgain = () => {
    logout();
    navigate("/login");
  };
  const currentContent = () =>
    JSON.stringify({ ops: editorRef.current?.getQuill()?.getContents().ops ?? [] });

  if (loading) {
    return (
      <>
        <ProgressBar loading={loading} />
        <div className="cv-editorpage">
          <div className="cv-edheader" aria-hidden="true" />
          <EditorSkeleton />
        </div>
      </>
    );
  }
  if (error) {
    return (
      <div className="cv-editorpage cv-editorpage-error">
        <UnsentNotice items={live.unsent} onDiscard={live.discardUnsent} />
        <ErrorState
          title={error}
          actions={
            <Button variant="secondary" onClick={() => navigate("/dashboard")}>
              Back to dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const classes = [
    "cv-editorpage",
    focusMode && "cv-focus",
    `cv-width-${pageWidth}`,
    panel && "has-panel",
  ];
  return (
    <>
      <ProgressBar loading={loading} />
      <div
        className={classes.filter(Boolean).join(" ")}
        style={{ "--nav-height": `${topHeight}px` }}
      >
        {/* One block that stays put while the page scrolls: a warning nobody sees is no warning. */}
        <div ref={topRef} className="cv-edtop">
          <EditorHeader
            title={document?.title ?? ""}
            canRename={isOwner}
            onRename={live.renameDocument}
            status={live.status}
            onRetry={live.retrySave}
            canEdit={canEdit}
            words={stats.words}
            people={activeUsers}
            panel={panel}
            onTogglePanel={togglePanel}
            showOutline={showOutline}
            onToggleOutline={() => setShowOutline((on) => !on)}
            pageWidth={pageWidth}
            onCyclePageWidth={cyclePageWidth}
            onFocusMode={() => setFocusMode(true)}
            onExport={() => setDialog("export")}
            onShare={() => setDialog("share")}
          />
          <div className="cv-notices">
            {live.status === "signedOut" && (
              <div className="cv-signedout" role="alert">
                <span>
                  Your sign-in has ended, so changes are no longer being saved. Copy anything you
                  still need before signing in again.
                </span>
                <Button size="sm" onClick={signInAgain}>
                  Sign in again
                </Button>
              </div>
            )}

            <UnsentNotice
              items={live.unsent}
              title={document?.title}
              onDiscard={live.discardUnsent}
            />
          </div>
        </div>

        <div className={`editor-workspace${canEdit ? "" : " is-view-only"}`}>
          <Editor
            ref={editorRef}
            onChange={live.onChange}
            onCursorMove={live.onCursorMove}
            onSelectionChange={live.onSelectionChange}
            onRejected={live.onRejected}
            images={{
              upload: (file) => uploadImage(id, file),
              link: (assetId) => linkImage(id, assetId),
            }}
          />
        </div>

        {showOutline && !focusMode && (
          <OutlinePanel quill={quill} onClose={() => setShowOutline(false)} />
        )}
        {focusMode && (
          <div className="cv-exit-focus anim-fade">
            {fullscreen.supported && (
              <Button variant="secondary" onClick={fullscreen.toggle}>
                {fullscreen.active ? "Leave full screen" : "Full screen"}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setFocusMode(false)}>
              Exit focus <span className="cv-kbd">Esc</span>
            </Button>
          </div>
        )}
        <StatusBar
          stats={stats}
          peers={activeUsers.filter((u) => u.userId !== user?._id).length}
          typing={live.typingUsers}
        />
        <CollaboratorAlert alerts={live.collabAlerts} onDismiss={live.dismissAlert} />

        {panel && (
          <SidePanel panel={panel} onChange={setPanel} onClose={() => setPanel(null)}>
            {panel === "history" && (
              <VersionHistoryPanel
                documentId={id}
                isOwner={isOwner}
                canEdit={canEdit}
                onRestore={live.announceRestore}
                onClose={() => setPanel(null)}
                getCurrentContent={currentContent}
              />
            )}
            {panel === "activity" && <ActivityFeedPanel documentId={id} />}
            {panel === "details" && (
              <DocumentStats
                quill={quill}
                createdAt={document?.createdAt}
                updatedAt={document?.updatedAt}
              />
            )}
          </SidePanel>
        )}
        {dialog === "share" && (
          <ShareModal documentId={id} isOwner={isOwner} onClose={closeDialog} />
        )}
        {dialog === "export" && (
          <ExportModal title={document?.title || "Untitled"} quill={quill} onClose={closeDialog} />
        )}
      </div>
    </>
  );
}
export default EditorPage;
