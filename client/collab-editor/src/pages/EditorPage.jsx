import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { throttle } from "../utils/throttle";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import documentService from "../services/documentService";
import cache from "../services/cache";
import { SyncSession } from "../services/syncSession";
import Editor from "../components/Editor";
import { EditorSkeleton } from "../components/ui/Skeleton";
import Button from "../components/ui/Button";
import ShareModal from "../components/ShareModal";
import { useSocket } from "../context/SocketContext";
import PresenceAvatars from "../components/PresenceAvatars";
import useKeyboardShortcut from "../hooks/useKeyboardShortcut";
import { useToast } from "../components/ui/Toast";
import VersionHistoryPanel from "../components/VersionHistoryPanel";
import DocumentStats from "../components/DocumentStats";
import useDebouncedCallback from "../hooks/useDebouncedCallback";
import ProgressBar from "../components/ProgressBar";
import TypingIndicator from "../components/TypingIndicator";
import CollaboratorAlert from "../components/CollaboratorAlert";
import ActivityFeedPanel from "../components/ActivityFeedPanel";
import SectionLockWarning from "../components/SectionLockWarning";
import ExportModal from "../components/ExportModal";
import OutlinePanel from "../components/OutlinePanel";
import StatusBar from "../components/StatusBar";
import { IconFocus, IconOutline, IconWidth } from "../components/Icons";
import { textStats } from "../utils/outline";
import "../styles/app.css";
import { useTheme } from "../context/ThemeContext";

const CURSOR_THROTTLE_MS = 60;

function EditorPage() {
  const { id } = useParams();
  const { user, logout } = useAuth();
  // The live session depends on who the user is, not on the user object (which changes when they edit their profile).
  const userId = user?._id;
  const navigate = useNavigate();
  const [showStats, setShowStats] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // "connecting" | "saved" | "saving" | "offline": what the sync session reports (see services/syncSession.js)
  const [saveStatus, setSaveStatus] = useState("connecting");
  const sessionRef = useRef(null);
  const lastStatusRef = useRef("connecting");
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState("");
  const [showShareModal, setShowShareModal] = useState(false);
  // "owner" | "editor" | "viewer". The server decides and enforces this; the page only reflects it (read-only editor, no
  // naming or sharing controls). It changes live when the owner changes someone's role (the "role-changed" event).
  const [role, setRole] = useState("viewer");
  const isOwner = role === "owner";
  const canEdit = role !== "viewer";
  const canEditRef = useRef(false);
  canEditRef.current = canEdit;
  const titleInputRef = useRef(null);
  const [headerHeight, setHeaderHeight] = useState(56);
  const headerRef = useCallback((node) => {
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => setHeaderHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const editorRef = useRef(null);
  const [activeUsers, setActiveUsers] = useState([]);
  const { socket, signedOut } = useSocket();
  const { addToast } = useToast();
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  // Writing aids. All of them are views of the same document: nothing here is sent to anyone else.
  const [quillInstance, setQuillInstance] = useState(null);
  const [stats, setStats] = useState({ words: 0, characters: 0, minutes: 0 });
  const [showOutline, setShowOutline] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [pageWidth, setPageWidth] = useState(() => {
    try {
      return localStorage.getItem("converge.pageWidth") || "normal";
    } catch {
      return "normal";
    }
  });
  const [sectionLocks, setSectionLocks] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);
  const [collabAlerts, setCollabAlerts] = useState([]);
  const previousUsersRef = useRef([]);
  const typingTimerRef = useRef(null);
  useEffect(() => {
    fetchDocument();
  }, [id]);
  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [isEditingTitle]);
  useEffect(() => {
    // Edits the server has received are saved within seconds (and on shutdown), so only edits that have not reached
    // it yet are at risk when the tab closes. The warning covers exactly that case.
    const handleBeforeUnload = (e) => {
      if (saveStatus === "saving" || saveStatus === "offline") {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [saveStatus]);
  const fetchDocument = useCallback(async () => {
    try {
      setLoading(true);
      const data = await documentService.getDocument(id);
      setDocument(data);
      setTitleValue(data.title);
      setRole(data.role || "viewer");
    } catch (err) {
      if (err.response?.status === 403) {
        setError("You do not have access to this document.");
      } else if (err.response?.status === 404) {
        setError("Document not found.");
      } else {
        setError("Failed to load document.");
      }
    } finally {
      setLoading(false);
    }
  }, [id, user._id]);
  useEffect(() => {
    // Wait for the editor to be on screen (not loading, not errored): the session writes straight into it.
    if (!socket || !id || loading || error) return;
    const session = new SyncSession({
      socket,
      documentId: id,
      clientId: crypto.randomUUID(),
      callbacks: {
        onReset: (content, { discardedEdits }) => {
          editorRef.current?.setContent(JSON.stringify(content));
          editorRef.current?.enable(canEditRef.current);
          if (discardedEdits) {
            addToast("Some edits made while you were offline could not be kept.", "error");
          }
        },
        onRemote: (delta) => {
          editorRef.current?.applyDelta(delta);
          // Safety net: the editor must show exactly what the sync engine holds. If not, reload from the server.
          const quill = editorRef.current?.getQuill();
          if (quill && !session.matches(quill.getContents().ops)) {
            session.requestReload("The editor got out of step, so the document was reloaded.");
          }
        },
        onStatus: (status) => {
          const labels = {
            synced: "saved",
            saving: "saving",
            offline: "offline",
            connecting: "connecting",
          };
          if (lastStatusRef.current === "offline" && status !== "offline") {
            addToast("Reconnected", "success");
          }
          lastStatusRef.current = status;
          setSaveStatus(labels[status]);
          editorRef.current?.enable(status !== "connecting" && canEditRef.current);
        },
        onProblem: (message) => addToast(message, "error"),
      },
    });
    sessionRef.current = session;
    session.start();
    // Losing the right to edit: anything typed but not yet accepted can never be accepted, so reload the document as the
    // server has it (the session tells the person) instead of leaving text on screen that nobody else will ever see.
    const applyRole = (next) => {
      const lostEditing = next === "viewer" && canEditRef.current;
      setRole(next);
      if (lostEditing) {
        session.requestReload(
          "You can now only view this document. Edits that were not yet saved were not kept.",
        );
      }
      return lostEditing;
    };
    socket.on("presence-update", (users) => {
      setTimeout(() => {
        const currentUserId = userId?.toString();
        const newUsers = users.filter(
          (u) =>
            u.userId !== currentUserId &&
            !previousUsersRef.current.some((p) => p.userId === u.userId),
        );
        const leftUsers = previousUsersRef.current.filter(
          (p) => p.userId !== currentUserId && !users.some((u) => u.userId === p.userId),
        );
        newUsers.forEach((u) => {
          const alertId = `${u.userId}-${Date.now()}`;
          setCollabAlerts((prev) => [
            ...prev,
            { id: alertId, type: "join", name: u.name, color: u.color },
          ]);
        });
        leftUsers.forEach((u) => {
          const alertId = `${u.userId}-${Date.now()}`;
          setCollabAlerts((prev) => [
            ...prev,
            { id: alertId, type: "leave", name: u.name, color: u.color },
          ]);
          setTypingUsers((prev) => prev.filter((t) => t.userId !== u.userId));
          if (editorRef.current) {
            editorRef.current.setCursor(u.userId, null, u.color, u.name);
            editorRef.current.setSelection(u.userId, null, u.color, u.name);
          }
        });
        previousUsersRef.current = users;
        setActiveUsers(users);
      }, 100);
    });
    socket.on("cursor-update", ({ userId, name, color, range }) => {
      if (editorRef.current) {
        editorRef.current.setCursor(userId, range, color, name);
      }
    });
    socket.on("remote-selection", ({ userId, name, color, range }) => {
      if (editorRef.current) {
        editorRef.current.setSelection(userId, range, color, name);
      }
    });
    socket.on("user-typing", ({ userId, name, color }) => {
      setTypingUsers((prev) => {
        if (prev.some((u) => u.userId === userId)) return prev;
        return [...prev, { userId, name, color }];
      });
    });
    socket.on("user-stopped-typing", ({ userId }) => {
      setTypingUsers((prev) => prev.filter((u) => u.userId !== userId));
    });
    socket.on("document-saved", ({ savedAt }) => {
      setDocument((prev) => (prev ? { ...prev, updatedAt: savedAt } : prev));
    });
    socket.on("doc-error", ({ code, documentId }) => {
      if (documentId !== id) return;
      // Only these end the session. "not-joined" and "invalid" are transient (for example an awareness event that
      // raced a reconnect), and the sync session re-joins by itself, so they must not wipe out the editor.
      const fatal = {
        forbidden: "You no longer have access to this document.",
        "not-found": "This document no longer exists.",
        unavailable: "Live editing is unavailable for this document.",
      };
      if (code === "forbidden") {
        // Either access is gone, or only the ability to edit is (an edit sent just as the owner made you a viewer).
        // Ask the server which, rather than closing the document on someone who can still read it.
        cache.invalidate(`document:${id}`);
        documentService
          .getDocument(id)
          .then((fresh) => applyRole(fresh.role || "viewer"))
          .catch(() => setError(fatal.forbidden));
        return;
      }
      if (fatal[code]) setError(fatal[code]);
    });
    socket.on("role-changed", ({ documentId, role: next }) => {
      if (documentId !== id) return;
      cache.invalidate(`document:${id}`);
      if (!applyRole(next) && next !== "viewer")
        addToast("You can now edit this document.", "info");
    });
    // The restored text itself arrives as an ordinary edit through the sync session.
    socket.on("version-restored", ({ restoredBy }) => {
      addToast(`Document restored by ${restoredBy}`, "info");
    });
    socket.on("activity-update", () => {});
    socket.on("section-locked", ({ userId, name, color, lineIndex, lineText }) => {
      setSectionLocks((prev) => {
        const filtered = prev.filter((l) => l.userId !== userId);
        return [...filtered, { userId, name, color, lineIndex, lineText }];
      });
      setTimeout(() => {
        setSectionLocks((prev) => prev.filter((l) => l.userId !== userId));
      }, 5000);
    });
    socket.on("section-unlocked", ({ userId }) => {
      setSectionLocks((prev) => prev.filter((l) => l.userId !== userId));
    });
    return () => {
      session.stop();
      sessionRef.current = null;
      socket.emit("leave-document", id);
      socket.off("presence-update");
      socket.off("cursor-update");
      socket.off("remote-selection");
      socket.off("user-typing");
      socket.off("user-stopped-typing");
      socket.off("document-saved");
      socket.off("version-restored");
      socket.off("doc-error");
      socket.off("role-changed");
      socket.off("activity-update");
      socket.off("section-locked");
      socket.off("section-unlocked");
      if (typingTimerRef.current) {
        clearTimeout(typingTimerRef.current);
      }
    };
  }, [socket, id, userId, loading, error, addToast]);
  // Dragging a selection fires dozens of events per second. Others only need the latest position, a few times a second.
  const awareness = useMemo(() => {
    const sender = (event) =>
      throttle((range) => {
        // volatile: dropped while offline instead of queued, so stale positions are never replayed on reconnect
        if (socket && id) socket.volatile.emit(event, { documentId: id, range });
      }, CURSOR_THROTTLE_MS);
    return { cursor: sender("cursor-move"), selection: sender("selection-change") };
  }, [socket, id]);
  useEffect(
    () => () => {
      awareness.cursor.cancel();
      awareness.selection.cancel();
    },
    [awareness],
  );
  const handleCursorMove = awareness.cursor;
  const handleSelectionChange = awareness.selection;
  const handleAlertDismiss = useCallback((alertId) => {
    setCollabAlerts((prev) => prev.filter((a) => a.id !== alertId));
  }, []);
  // The server now stores every edit it receives. The page only sends the rendered HTML (for version previews),
  // and only once everything typed so far has been acknowledged.
  const sendHtml = useCallback(() => {
    const html = editorRef.current?.getContent().html;
    if (html !== undefined) sessionRef.current?.sendHtml(html);
  }, []);
  const debouncedSendHtml = useDebouncedCallback(sendHtml, 2000);
  // Nothing typed now could ever be saved. Read-only still lets the person select and copy.
  useEffect(() => {
    if (signedOut) editorRef.current?.enable(false);
  }, [signedOut]);
  useKeyboardShortcut("s", () => {
    sendHtml();
    addToast("Changes are saved automatically", "success");
  });
  const handleChange = useCallback(
    (delta) => {
      sessionRef.current?.edit({ ops: delta.ops });
      if (socket && id) {
        socket.volatile.emit("typing-start", { documentId: id });
        if (typingTimerRef.current) {
          clearTimeout(typingTimerRef.current);
        }
        typingTimerRef.current = setTimeout(() => {
          socket.volatile.emit("typing-stop", { documentId: id });
        }, 2000);
      }
      debouncedSendHtml();
    },
    [socket, id, debouncedSendHtml],
  );
  // Live statistics for the status bar, for every change (yours, other people's, and the first load).
  useEffect(() => {
    if (loading || error) return undefined;
    const quill = editorRef.current?.getQuill();
    if (!quill) return undefined;
    setQuillInstance(quill);
    let timer = 0;
    const update = () => setStats(textStats(quill.getText()));
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 150);
    };
    update();
    quill.on("text-change", schedule);
    return () => {
      window.clearTimeout(timer);
      quill.off("text-change", schedule);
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
    const order = ["narrow", "normal", "wide"];
    const next = order[(order.indexOf(pageWidth) + 1) % order.length];
    setPageWidth(next);
    try {
      localStorage.setItem("converge.pageWidth", next);
    } catch {
      // not remembered, still works
    }
  };
  // A role change from the owner switches the editor between read-only and editable without reloading the page.
  useEffect(() => {
    editorRef.current?.enable(canEdit && lastStatusRef.current !== "connecting");
  }, [canEdit]);
  const handleTitleSave = async () => {
    if (!titleValue.trim()) {
      setTitleValue(document.title);
      setIsEditingTitle(false);
      return;
    }
    if (titleValue === document.title) {
      setIsEditingTitle(false);
      return;
    }
    try {
      await documentService.updateTitle(id, titleValue.trim());
      setDocument((prev) => ({ ...prev, title: titleValue.trim() }));
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to rename the document", "error");
      setTitleValue(document.title);
    }
    setIsEditingTitle(false);
  };
  const handleTitleKeyDown = (e) => {
    if (e.key === "Enter") handleTitleSave();
    if (e.key === "Escape") {
      setTitleValue(document.title);
      setIsEditingTitle(false);
    }
  };
  const { resolvedTheme, toggleTheme } = useTheme();

  const saveIndicator = {
    saved: {
      text: "Saved",
      icon: "✓",
      color: "var(--success-text)",
      bg: "var(--success-bg)",
      border: "var(--success-border)",
    },
    saving: {
      text: "Saving...",
      icon: "⟳",
      color: "var(--text-muted)",
      bg: "var(--bg-secondary)",
      border: "var(--border-color)",
    },
    offline: {
      text: "Offline, edits kept",
      icon: "●",
      color: "var(--warning-text)",
      bg: "var(--warning-bg)",
      border: "var(--warning-border)",
    },
    signedOut: {
      text: "Signed out",
      icon: "!",
      color: "var(--danger-text)",
      bg: "var(--danger-bg)",
      border: "var(--danger-border)",
    },
    connecting: {
      text: "Connecting...",
      icon: "⟳",
      color: "var(--text-muted)",
      bg: "var(--bg-secondary)",
      border: "var(--border-color)",
    },
  };
  const indicator = saveIndicator[signedOut ? "signedOut" : saveStatus];
  const signInAgain = () => {
    logout();
    navigate("/login");
  };
  const handleRestore = useCallback(() => {
    // The server applied the restore through the live session, so every open editor (this one too) already has it.
    if (socket && id) socket.emit("restore-version", { documentId: id });
    addToast("Document restored to previous version", "success");
  }, [socket, id, addToast]);
  if (loading) {
    return (
      <>
        <ProgressBar loading={loading} />
        <div style={{ minHeight: "100vh", background: "var(--bg-secondary)" }}>
          <div
            style={{
              height: "var(--nav-height, 56px)",
              background: "var(--bg-surface)",
              borderBottom: "1px solid var(--border-color)",
              display: "flex",
              alignItems: "center",
              padding: "0 24px",
              gap: "16px",
            }}
          >
            <div
              style={{
                width: "28px",
                height: "28px",
                background: "var(--bg-hover)",
                borderRadius: "6px",
              }}
            />
            <div
              style={{
                width: "180px",
                height: "18px",
                background: "var(--bg-hover)",
                borderRadius: "4px",
              }}
            />
          </div>
          <EditorSkeleton />
        </div>
      </>
    );
  }
  if (error) {
    return (
      <>
        <ProgressBar loading={loading} />
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "16px",
            background: "var(--bg-secondary)",
          }}
        >
          <div style={{ fontSize: "40px" }}>⚠️</div>
          <h2 style={{ fontSize: "18px", fontWeight: "600", color: "var(--text-primary)" }}>
            {error}
          </h2>
          <Button onClick={() => navigate("/dashboard")} variant="secondary">
            Back to Dashboard
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <ProgressBar loading={loading} />
      <div
        className={`${focusMode ? "cv-focus" : ""} cv-width-${pageWidth}`}
        style={{
          minHeight: "100vh",
          background: "var(--editor-canvas-bg)",
          display: "flex",
          flexDirection: "column",
          "--nav-height": `${headerHeight}px`,
        }}
      >
        {/* Sleek, Non-AI Studio Header */}
        <nav ref={headerRef} className="cv-edheader cv-focus-hide">
          {/* Left: Breadcrumbs & Document Title */}
          <div className="cv-edheader-left">
            <button
              onClick={() => navigate("/dashboard")}
              aria-label="Back to dashboard"
              title="Back to documents"
              style={{
                background: "none",
                border: "none",
                color: "var(--text-secondary)",
                padding: "6px 8px",
                borderRadius: "6px",
                display: "flex",
                alignItems: "center",
                cursor: "pointer",
                transition: "background 0.15s ease",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
            </button>

            <span
              className="cv-wide-only"
              style={{
                fontSize: "13px",
                color: "var(--text-muted)",
                display: "flex",
                alignItems: "center",
              }}
            >
              Documents <span style={{ margin: "0 6px" }}>/</span>
            </span>

            <div
              style={{ position: "relative", minWidth: "120px", maxWidth: "340px", flexShrink: 1 }}
            >
              {isEditingTitle ? (
                <input
                  ref={titleInputRef}
                  value={titleValue}
                  maxLength={100}
                  onChange={(e) => setTitleValue(e.target.value)}
                  onBlur={handleTitleSave}
                  onKeyDown={handleTitleKeyDown}
                  style={{
                    fontSize: "14px",
                    fontWeight: "600",
                    border: "none",
                    borderBottom: "2px solid var(--accent-primary)",
                    outline: "none",
                    padding: "2px 4px",
                    background: "transparent",
                    width: "100%",
                    color: "var(--text-primary)",
                  }}
                />
              ) : (
                <span
                  onClick={() => isOwner && setIsEditingTitle(true)}
                  title={isOwner ? "Click to rename" : undefined}
                  style={{
                    fontSize: "14px",
                    fontWeight: "600",
                    color: "var(--text-primary)",
                    cursor: isOwner ? "text" : "default",
                    padding: "3px 8px",
                    borderRadius: "6px",
                    display: "inline-block",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    maxWidth: "100%",
                    transition: "background 0.15s ease",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  {document?.title}
                </span>
              )}
            </div>

            {/* Autosave status pill */}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                padding: "2px 8px",
                borderRadius: "12px",
                fontSize: "11px",
                fontWeight: "600",
                color: indicator.color,
                background: indicator.bg,
                border: `1px solid ${indicator.border}`,
                whiteSpace: "nowrap",
                marginLeft: "4px",
              }}
            >
              <span>{indicator.icon}</span>
              <span>{indicator.text}</span>
            </div>

            {!canEdit && (
              <span
                title="The owner shared this document with you to read only"
                style={{
                  fontSize: "11px",
                  fontWeight: "600",
                  padding: "2px 8px",
                  borderRadius: "12px",
                  marginLeft: "4px",
                  whiteSpace: "nowrap",
                  color: "var(--text-secondary)",
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border-color)",
                }}
              >
                View only
              </span>
            )}

            {/* Word count pill */}
            <span
              className="cv-wide-only"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                whiteSpace: "nowrap",
                marginLeft: "6px",
              }}
            >
              {stats.words} words
            </span>
          </div>

          {/* Right Tools Cluster */}
          <div className="cv-edheader-tools">
            <PresenceAvatars users={activeUsers} currentUserId={user?._id} />

            <button
              type="button"
              className="cv-iconbtn"
              aria-pressed={showOutline}
              aria-label="Outline"
              title="Outline of headings"
              onClick={() => setShowOutline((v) => !v)}
              style={
                showOutline
                  ? { color: "var(--accent-text)", borderColor: "var(--accent-border)" }
                  : undefined
              }
            >
              <IconOutline width={16} height={16} />
            </button>
            <button
              type="button"
              className="cv-iconbtn cv-wide-only"
              aria-label={`Page width: ${pageWidth}. Click to change`}
              title={`Page width: ${pageWidth}`}
              onClick={cyclePageWidth}
            >
              <IconWidth width={16} height={16} />
            </button>
            <button
              type="button"
              className="cv-iconbtn cv-wide-only"
              aria-label="Focus mode"
              title="Focus mode (Ctrl+Shift+F)"
              onClick={() => setFocusMode(true)}
            >
              <IconFocus width={16} height={16} />
            </button>

            {/* Theme Quick Toggle */}
            <button
              onClick={toggleTheme}
              aria-label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
              style={{
                background: "none",
                border: "1px solid var(--border-color)",
                borderRadius: "8px",
                padding: "6px 9px",
                cursor: "pointer",
                fontSize: "14px",
                color: "var(--text-secondary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transition: "all 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--accent-primary)";
                e.currentTarget.style.color = "var(--text-primary)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--border-color)";
                e.currentTarget.style.color = "var(--text-secondary)";
              }}
            >
              {resolvedTheme === "dark" ? (
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="5"></circle>
                  <line x1="12" y1="1" x2="12" y2="3"></line>
                  <line x1="12" y1="21" x2="12" y2="23"></line>
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
                  <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                  <line x1="1" y1="12" x2="3" y2="12"></line>
                  <line x1="21" y1="12" x2="23" y2="12"></line>
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
                  <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
                </svg>
              ) : (
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
                </svg>
              )}
            </button>

            {/* Action cluster buttons */}
            <button
              className="cv-edbtn"
              onClick={() => {
                setShowVersionHistory((prev) => !prev);
                setShowStats(false);
                setShowActivity(false);
              }}
              style={{
                padding: "6px 12px",
                background: showVersionHistory ? "var(--accent-subtle)" : "transparent",
                color: showVersionHistory ? "var(--accent-primary)" : "var(--text-secondary)",
                border: "1px solid",
                borderColor: showVersionHistory ? "var(--accent-border)" : "var(--border-color)",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "550",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "5px",
                transition: "all 0.15s ease",
              }}
            >
              <span>History</span>
            </button>

            <button
              className="cv-edbtn"
              onClick={() => {
                setShowStats((prev) => !prev);
                setShowVersionHistory(false);
                setShowActivity(false);
              }}
              style={{
                padding: "6px 12px",
                background: showStats ? "var(--accent-subtle)" : "transparent",
                color: showStats ? "var(--accent-primary)" : "var(--text-secondary)",
                border: "1px solid",
                borderColor: showStats ? "var(--accent-border)" : "var(--border-color)",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "550",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "5px",
                transition: "all 0.15s ease",
              }}
            >
              <span>Stats</span>
            </button>

            <button
              className="cv-edbtn"
              onClick={() => {
                setShowActivity((prev) => !prev);
                setShowVersionHistory(false);
                setShowStats(false);
              }}
              style={{
                padding: "6px 12px",
                background: showActivity ? "var(--accent-subtle)" : "transparent",
                color: showActivity ? "var(--accent-primary)" : "var(--text-secondary)",
                border: "1px solid",
                borderColor: showActivity ? "var(--accent-border)" : "var(--border-color)",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "550",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "5px",
                transition: "all 0.15s ease",
              }}
            >
              <span>Activity</span>
            </button>

            <button
              className="cv-edbtn"
              onClick={() => setShowExportModal(true)}
              style={{
                padding: "6px 12px",
                background: "transparent",
                color: "var(--text-secondary)",
                border: "1px solid var(--border-color)",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "550",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "5px",
                transition: "all 0.15s ease",
              }}
            >
              <span>Export</span>
            </button>

            <button
              className="cv-edbtn"
              onClick={() => setShowShareModal(true)}
              style={{
                padding: "6px 14px",
                background: "var(--accent-primary)",
                color: "#ffffff",
                border: "none",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "600",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "6px",
                boxShadow: "var(--shadow-sm)",
                transition: "all 0.15s ease",
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path>
                <polyline points="16 6 12 2 8 6"></polyline>
                <line x1="12" y1="2" x2="12" y2="15"></line>
              </svg>
              <span>Share</span>
            </button>

            <div
              className="cv-wide-only"
              style={{
                width: "30px",
                height: "30px",
                borderRadius: "50%",
                background: "var(--accent-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "12px",
                fontWeight: "650",
                color: "var(--accent-primary)",
                border: "1px solid var(--accent-border)",
              }}
            >
              {user?.name?.charAt(0).toUpperCase()}
            </div>
          </div>
        </nav>

        {signedOut && (
          <div className="cv-signedout" role="alert">
            <span>
              Your sign-in has ended, so changes are no longer being saved. Copy anything you still
              need before signing in again.
            </span>
            <Button onClick={signInAgain}>Sign in again</Button>
          </div>
        )}

        {/* Elevated Document Canvas Studio */}
        <div
          className={`editor-workspace${canEdit ? "" : " is-view-only"}`}
          style={{
            marginRight:
              showVersionHistory || showStats || showActivity
                ? window.innerWidth < 768
                  ? "0"
                  : "310px"
                : "0",
            transition: "margin-right 0.25s ease",
          }}
        >
          <Editor
            ref={editorRef}
            onChange={handleChange}
            onCursorMove={handleCursorMove}
            onSelectionChange={handleSelectionChange}
            onRejected={(message) => addToast(message, "error")}
          />
        </div>

        {showOutline && !focusMode && (
          <OutlinePanel quill={quillInstance} onClose={() => setShowOutline(false)} />
        )}
        {focusMode && (
          <button
            type="button"
            className="cv-btn anim-fade"
            onClick={() => setFocusMode(false)}
            style={{ position: "fixed", top: 14, right: 14, zIndex: 60 }}
          >
            Exit focus <span className="cv-kbd">Esc</span>
          </button>
        )}
        <StatusBar stats={stats} peers={activeUsers.filter((u) => u.userId !== user?._id).length} />
        <TypingIndicator typingUsers={typingUsers} />
        <SectionLockWarning locks={sectionLocks} />
        <CollaboratorAlert alerts={collabAlerts} onDismiss={handleAlertDismiss} />
        {showShareModal && (
          <ShareModal documentId={id} isOwner={isOwner} onClose={() => setShowShareModal(false)} />
        )}
        {showVersionHistory && (
          <VersionHistoryPanel
            documentId={id}
            isOwner={isOwner}
            canEdit={canEdit}
            onRestore={handleRestore}
            getCurrentContent={() =>
              JSON.stringify({ ops: editorRef.current?.getQuill()?.getContents().ops ?? [] })
            }
            onClose={() => setShowVersionHistory(false)}
            showVersionHistory={showVersionHistory}
          />
        )}
        {showStats && (
          <DocumentStats
            quill={editorRef.current?.getQuill()}
            createdAt={document?.createdAt}
            updatedAt={document?.updatedAt}
            onClose={() => setShowStats(false)}
          />
        )}
        {showActivity && (
          <ActivityFeedPanel documentId={id} onClose={() => setShowActivity(false)} />
        )}
        {showExportModal && (
          <ExportModal
            title={document?.title || "Untitled"}
            quill={editorRef.current?.getQuill()}
            onClose={() => setShowExportModal(false)}
          />
        )}
      </div>
    </>
  );
}
export default EditorPage;
