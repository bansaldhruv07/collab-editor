import { useState, useEffect } from "react";
import documentService from "../services/documentService";
import Button from "./ui/Button";
import { useConfirm } from "./ui/Confirm";
import { ListSkeleton } from "./ui/Skeleton";
import Spinner from "./ui/Spinner";
import { EmptyState } from "./ui/States";
import { useToast } from "./ui/Toast";
import { IconChevronDown, IconHistory } from "./Icons";
import { sanitizeHtml } from "../utils/sanitizeHtml";
import { toPortableHtml } from "../utils/exportFormats";
import { showAssetsIn } from "../editor/showAsset";
import { diffSegments, summarize, versionText } from "../utils/versionDiff";

/** The rendered preview of a version, or its plain text when none was stored. */
function previewProps({ htmlContent, content }) {
  const html = sanitizeHtml(htmlContent);
  if (html) {
    const box = document.createElement("div");
    box.innerHTML = html;
    // The stored HTML is the editor's own markup, where every list is numbered until it is rebuilt.
    return { dangerouslySetInnerHTML: { __html: toPortableHtml(box) } };
  }
  const text = versionText(content ?? "");
  return { children: text ? text.slice(0, 500) : <em>No preview available</em> };
}

/** The text changes between a saved version and the document as it is now. */
function VersionDiff({ versionContent, currentContent }) {
  const segments = diffSegments(versionContent, currentContent);
  const { added, removed } = summarize(segments);
  if (added === 0 && removed === 0) {
    return <p className="cv-note">Same text as now.</p>;
  }
  return (
    <div>
      <p className="cv-note">
        Since this version: <strong className="cv-added">+{added}</strong>{" "}
        <strong className="cv-removed">-{removed}</strong> characters
      </p>
      <div className="cv-diff" data-testid="version-diff">
        {segments.map((segment, i) => (
          <span key={i} className={`cv-diff-${segment.type}`}>
            {segment.text}
          </span>
        ))}
      </div>
    </div>
  );
}
function VersionHistoryPanel({
  documentId,
  isOwner,
  canEdit = true,
  onRestore,
  onClose,
  getCurrentContent,
}) {
  const [newName, setNewName] = useState("");
  const [naming, setNaming] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [renameText, setRenameText] = useState(null);
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewVersion, setPreviewVersion] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { addToast } = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    fetchVersions();
  }, [documentId]);

  const fetchVersions = async () => {
    try {
      setLoading(true);
      const data = await documentService.getVersions(documentId);
      setVersions(data.versions);
    } catch {
      addToast("Failed to load version history", "error");
    } finally {
      setLoading(false);
    }
  };
  const handleNameVersion = async (event) => {
    event.preventDefault();
    const label = newName.trim();
    if (!label) return;
    try {
      setNaming(true);
      await documentService.createNamedVersion(documentId, label);
      setNewName("");
      addToast(`Saved the version "${label}"`, "success");
      await fetchVersions();
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to save the version", "error");
    } finally {
      setNaming(false);
    }
  };
  const handleRename = async (versionId) => {
    const label = (renameText ?? "").trim();
    try {
      await documentService.renameVersion(documentId, versionId, label);
      setRenameText(null);
      await fetchVersions();
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to rename the version", "error");
    }
  };
  const handlePreview = async (version) => {
    setShowDiff(false);
    setRenameText(null);
    if (previewVersion?._id === version._id) {
      setPreviewVersion(null);
      return;
    }
    try {
      setPreviewLoading(true);
      const data = await documentService.getVersion(documentId, version._id);
      setPreviewVersion(data);
    } catch {
      addToast("Failed to load version", "error");
    } finally {
      setPreviewLoading(false);
    }
  };
  const handleRestore = async (versionId) => {
    const sure = await confirm({
      title: "Restore this version?",
      message: "The text as it is now is saved as a new version first, so nothing is lost.",
      confirmLabel: "Restore",
    });
    if (!sure) return;
    try {
      setRestoring(true);
      const data = await documentService.restoreVersion(documentId, versionId);
      addToast("Version restored successfully", "success");
      onRestore(data.content);
      onClose?.();
    } catch (err) {
      addToast(err.response?.data?.message || "Failed to restore version", "error");
    } finally {
      setRestoring(false);
    }
  };
  const timeAgo = (dateString) => {
    const now = new Date();
    const date = new Date(dateString);
    const seconds = Math.floor((now - date) / 1000);
    if (seconds < 60) return "Just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };
  const formatFullDate = (dateString) => {
    return new Date(dateString).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };
  return (
    <div className="cv-panel-section">
      <p className="cv-note">
        {versions.length} saved version{versions.length !== 1 ? "s" : ""}
      </p>
      {canEdit && (
        <form onSubmit={handleNameVersion} className="cv-inline-form">
          <input
            className="cv-input"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={100}
            placeholder="Name the current text"
            aria-label="Name for a new version"
          />
          <Button type="submit" size="sm" loading={naming} disabled={newName.trim() === ""}>
            Save
          </Button>
        </form>
      )}
      {loading && versions.length === 0 && <ListSkeleton label="Loading versions" />}
      {!loading && versions.length === 0 && (
        <EmptyState compact icon={<IconHistory />} title="No versions yet">
          One is saved automatically every few minutes while you type.
          {canEdit && " Name the current text above to keep it."}
        </EmptyState>
      )}
      <ul className="cv-versions">
        {versions.map((version, index) => {
          const open = previewVersion?._id === version._id;
          return (
            <li key={version._id} className={`cv-version${open ? " cv-open" : ""}`}>
              <button
                type="button"
                className="cv-version-head"
                aria-expanded={open}
                onClick={() => handlePreview(version)}
              >
                <span>
                  <span className="cv-version-title">
                    {version.label || `Version ${versions.length - index}`}
                    {index === 0 && <span className="cv-chip cv-chip-accent">Latest</span>}
                  </span>
                  <span className="cv-note">
                    {version.savedBy?.name || "Unknown"} · {timeAgo(version.savedAt)}
                  </span>
                </span>
                <IconChevronDown width={16} height={16} />
              </button>
              {open && (
                <div className="cv-version-body">
                  {previewLoading ? (
                    <Spinner label="Loading the version" />
                  ) : (
                    <>
                      <p className="cv-label">Preview</p>
                      <div
                        className="cv-preview"
                        ref={showAssetsIn}
                        {...previewProps(previewVersion)}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        fullWidth
                        onClick={() => setShowDiff((shown) => !shown)}
                      >
                        {showDiff ? "Hide changes" : "Show changes since this version"}
                      </Button>
                      {showDiff && (
                        <VersionDiff
                          versionContent={previewVersion.content}
                          currentContent={getCurrentContent ? getCurrentContent() : ""}
                        />
                      )}
                      {!canEdit ? null : renameText === null ? (
                        <button
                          type="button"
                          className="cv-link"
                          onClick={() => setRenameText(version.label || "")}
                        >
                          {version.label ? "Rename" : "Give this version a name"}
                        </button>
                      ) : (
                        <div className="cv-inline-form">
                          <input
                            className="cv-input"
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            maxLength={100}
                            aria-label="Version name"
                          />
                          <Button size="sm" onClick={() => handleRename(version._id)}>
                            Save
                          </Button>
                        </div>
                      )}
                      <p className="cv-note">Saved {formatFullDate(version.savedAt)}</p>
                      {isOwner ? (
                        <Button
                          size="sm"
                          fullWidth
                          loading={restoring}
                          onClick={() => handleRestore(version._id)}
                        >
                          Restore this version
                        </Button>
                      ) : (
                        <p className="cv-note">Only the owner can restore versions</p>
                      )}
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
export default VersionHistoryPanel;
