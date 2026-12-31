import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import documentService from "../services/documentService";
import Button from "../components/ui/Button";
import { useConfirm } from "../components/ui/Confirm";
import { ListSkeleton } from "../components/ui/Skeleton";
import { EmptyState, ErrorState } from "../components/ui/States";
import { useToast } from "../components/ui/Toast";
import { IconDocs, IconTrash } from "../components/Icons";

const formatDeletedDate = (dateString) =>
  new Date(dateString).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

function TrashPage() {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [emptying, setEmptying] = useState(false);
  const { addToast } = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();

  const fetchTrash = useCallback(async () => {
    try {
      setLoading(true);
      setFailed(false);
      const data = await documentService.getTrash();
      setDocuments(data.documents);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTrash();
  }, [fetchTrash]);

  const handleRestore = async (id) => {
    try {
      await documentService.restoreDocument(id);
      setDocuments((prev) => prev.filter((d) => d._id !== id));
      addToast("Document restored", "success");
    } catch {
      addToast("Failed to restore document", "error");
    }
  };

  const handlePermanentDelete = async (id, title) => {
    const sure = await confirm({
      title: `Delete "${title}" forever?`,
      message: "The document and its history are removed. This cannot be undone.",
      confirmLabel: "Delete forever",
      danger: true,
    });
    if (!sure) return;
    try {
      await documentService.permanentDelete(id);
      setDocuments((prev) => prev.filter((d) => d._id !== id));
      addToast("Document permanently deleted", "success");
    } catch {
      addToast("Failed to delete document", "error");
    }
  };

  const handleEmptyTrash = async () => {
    const sure = await confirm({
      title: "Empty the recycle bin?",
      message: `All ${documents.length} documents in it are deleted forever. This cannot be undone.`,
      confirmLabel: "Delete everything",
      danger: true,
    });
    if (!sure) return;
    try {
      setEmptying(true);
      await Promise.all(documents.map((doc) => documentService.permanentDelete(doc._id)));
      setDocuments([]);
      addToast("Trash emptied", "success");
    } catch {
      addToast("Failed to empty trash", "error");
      // Some may have gone and some not: show what is really there.
      await fetchTrash();
    } finally {
      setEmptying(false);
    }
  };

  return (
    <div className="cv-page cv-page-narrow">
      <header className="cv-pagehead">
        <div>
          <h1>Recycle bin</h1>
          <p>Documents are permanently deleted after 30 days</p>
        </div>
        {documents.length > 0 && (
          <Button variant="danger" loading={emptying} onClick={handleEmptyTrash}>
            Empty trash
          </Button>
        )}
      </header>

      {loading && <ListSkeleton label="Loading the recycle bin" />}

      {!loading && failed && (
        <ErrorState title="Could not load the recycle bin" onRetry={fetchTrash} />
      )}

      {!loading && !failed && documents.length === 0 && (
        <EmptyState
          icon={<IconTrash />}
          title="Trash is empty"
          actions={
            <Button variant="secondary" onClick={() => navigate("/dashboard")}>
              Back to dashboard
            </Button>
          }
        >
          Deleted documents appear here for 30 days
        </EmptyState>
      )}

      {!loading && !failed && documents.length > 0 && (
        <ul className="cv-trash">
          {documents.map((doc) => (
            <li key={doc._id} className="cv-card-panel">
              <IconDocs />
              <div className="cv-trash-text">
                <p>{doc.title}</p>
                <span className="cv-note">
                  Deleted {formatDeletedDate(doc.deletedAt)} ·{" "}
                  <span className={doc.daysRemaining <= 3 ? "cv-urgent" : undefined}>
                    {doc.daysRemaining} day{doc.daysRemaining !== 1 ? "s" : ""} until permanent
                    deletion
                  </span>
                </span>
              </div>
              <div className="cv-trash-actions">
                <Button variant="secondary" size="sm" onClick={() => handleRestore(doc._id)}>
                  Restore
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="cv-danger-text"
                  onClick={() => handlePermanentDelete(doc._id, doc.title)}
                >
                  Delete forever
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default TrashPage;
