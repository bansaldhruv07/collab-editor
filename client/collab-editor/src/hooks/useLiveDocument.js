import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useSocket } from "../context/SocketContext";
import documentService from "../services/documentService";
import cache from "../services/cache";
import { draftStore } from "../services/draftStore";
import { SyncSession } from "../services/syncSession";
import { useToast } from "../components/ui/Toast";
import useDebouncedCallback from "./useDebouncedCallback";
import useKeyboardShortcut from "./useKeyboardShortcut";
import { throttle } from "../utils/throttle";

const CURSOR_THROTTLE_MS = 60;

/** What the page calls each state of the sync session. */
const STATUS_LABELS = {
  synced: "saved",
  saving: "saving",
  failed: "failed",
  offline: "offline",
  connecting: "connecting",
  recovering: "recovering",
};
/** While in one of these the editor is read-only: what is typed could not be placed yet. */
const NOT_READY = ["connecting", "recovering"];
const NO_ITEMS = [];

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/**
 * Everything that keeps the open document alive: loading it, the sync session, what other people are doing, the
 * person's role, and what to tell the server while they type. The page only draws what this returns.
 * `editorRef` is the <Editor> the session writes into.
 */
export default function useLiveDocument(id, editorRef) {
  const { user } = useAuth();
  // The live session depends on who the user is, not on the user object (which changes when they edit their profile).
  const userId = user?._id;
  const { socket, signedOut } = useSocket();
  const { addToast } = useToast();
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // One of STATUS_LABELS: what the sync session reports (see services/syncSession.js)
  const [saveStatus, setSaveStatus] = useState("connecting");
  const online = useOnline();
  // Work that could not be added to the document, kept with the document it belongs to.
  const [unsent, setUnsent] = useState({ id: null, items: NO_ITEMS });
  const sessionRef = useRef(null);
  const lastStatusRef = useRef("connecting");
  // "owner" | "editor" | "viewer". The server decides and enforces this; the page only reflects it (read-only editor, no
  // naming or sharing controls). It changes live when the owner changes someone's role (the "role-changed" event).
  const [role, setRole] = useState("viewer");
  const isOwner = role === "owner";
  const canEdit = role !== "viewer";
  const canEditRef = useRef(false);
  canEditRef.current = canEdit;
  const [activeUsers, setActiveUsers] = useState([]);
  const [sectionLocks, setSectionLocks] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);
  const [collabAlerts, setCollabAlerts] = useState([]);
  const previousUsersRef = useRef([]);
  const typingTimerRef = useRef(null);
  useEffect(() => {
    // Edits the server has received are saved within seconds (and on shutdown), so only edits that have not reached
    // it yet are at risk when the tab closes. The warning covers exactly that case.
    const handleBeforeUnload = (e) => {
      if (["saving", "failed", "offline", "recovering"].includes(saveStatus)) {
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
  }, [id]);
  useEffect(() => {
    fetchDocument();
  }, [fetchDocument]);
  useEffect(() => {
    // Wait for the editor to be on screen (not loading, not errored): the session writes straight into it.
    if (!socket || !id || loading || error) return;
    const session = new SyncSession({
      socket,
      documentId: id,
      clientId: crypto.randomUUID(),
      userId,
      drafts: draftStore,
      canWrite: () => canEditRef.current,
      callbacks: {
        onReset: (content) => {
          editorRef.current?.setContent(JSON.stringify(content));
          editorRef.current?.enable(canEditRef.current);
        },
        onRecovered: () => addToast("Changes you made earlier were added.", "success"),
        onUnsent: (items) => setUnsent({ id, items }),
        onRemote: (delta) => {
          editorRef.current?.applyDelta(delta);
          // Safety net: the editor must show exactly what the sync engine holds. If not, reload from the server.
          const quill = editorRef.current?.getQuill();
          if (quill && !session.matches(quill.getContents().ops)) {
            session.requestReload("The editor got out of step, so the document was reloaded.");
          }
        },
        onStatus: (status) => {
          if (lastStatusRef.current === "offline" && status !== "offline") {
            addToast("Reconnected", "success");
          }
          lastStatusRef.current = status;
          setSaveStatus(STATUS_LABELS[status]);
          editorRef.current?.enable(!NOT_READY.includes(status) && canEditRef.current);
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
        session.requestReload("You can now only view this document.", "read-only");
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
  // A role change from the owner switches the editor between read-only and editable without reloading the page.
  useEffect(() => {
    editorRef.current?.enable(canEdit && !NOT_READY.includes(lastStatusRef.current));
  }, [canEdit, editorRef]);
  const renameDocument = useCallback(
    async (title) => {
      try {
        await documentService.updateTitle(id, title);
        setDocument((prev) => ({ ...prev, title }));
      } catch (err) {
        addToast(err.response?.data?.message || "Failed to rename the document", "error");
      }
    },
    [id, addToast],
  );
  const announceRestore = useCallback(() => {
    // The server applied the restore through the live session, so every open editor (this one too) already has it.
    if (socket && id) socket.emit("restore-version", { documentId: id });
    addToast("Document restored to previous version", "success");
  }, [socket, id, addToast]);
  const onRejected = useCallback((message) => addToast(message, "error"), [addToast]);
  const retrySave = useCallback(() => sessionRef.current?.retry(), []);

  // A document that cannot be opened any more (deleted, access removed) may still have work of ours that never got in.
  useEffect(() => {
    if (!error || !userId) return undefined;
    let current = true;
    draftStore.list(userId, id).then((found) => {
      if (!current || found.length === 0) return;
      const items = found.map((d) => ({ key: d.key, content: d.mine, reason: d.held ?? "closed" }));
      setUnsent({ id, items });
    });
    return () => {
      current = false;
    };
  }, [error, id, userId]);
  const discardUnsent = useCallback((key) => {
    sessionRef.current?.discardUnsent(key);
    draftStore.remove(key);
    setUnsent((s) => ({ ...s, items: s.items.filter((item) => item.key !== key) }));
  }, []);

  const connection = saveStatus === "offline" && online ? "reconnecting" : saveStatus;

  return {
    document,
    loading,
    error,
    isOwner,
    canEdit,
    status: signedOut ? "signedOut" : connection,
    retrySave,
    unsent: unsent.id === id ? unsent.items : NO_ITEMS,
    discardUnsent,
    activeUsers,
    typingUsers,
    sectionLocks,
    collabAlerts,
    dismissAlert: handleAlertDismiss,
    onChange: handleChange,
    onCursorMove: handleCursorMove,
    onSelectionChange: handleSelectionChange,
    onRejected,
    renameDocument,
    announceRestore,
  };
}
