import { useCallback, useEffect, useState } from "react";
import documentService from "../services/documentService";
import { useSocket } from "../context/SocketContext";
import Button from "./ui/Button";
import { ListSkeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";
import {
  IconActivity,
  IconEye,
  IconHistory,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconUserMinus,
  IconUserPlus,
} from "./Icons";

const ACTIVITY_LABELS = {
  document_created: "created this document",
  document_edited: "edited the document",
  document_saved: "edited the document",
  title_changed: (meta) => `renamed to "${meta?.newTitle}"`,
  collaborator_added: (meta) => `added ${meta?.collaboratorName} as collaborator`,
  collaborator_removed: (meta) => `removed ${meta?.collaboratorName}`,
  version_restored: "restored a previous version",
  version_named: (meta) => `saved a version called "${meta?.label}"`,
  collaborator_role_changed: (meta) =>
    `made ${meta?.collaboratorName ?? "someone"} ${meta?.role === "viewer" ? "a viewer" : "an editor"}`,
  joined_by_link: "joined with a share link",
  document_viewed: "viewed the document",
};
const ACTIVITY_ICONS = {
  document_created: IconPlus,
  document_edited: IconPencil,
  document_saved: IconPencil,
  title_changed: IconPencil,
  collaborator_added: IconUserPlus,
  collaborator_removed: IconUserMinus,
  version_restored: IconHistory,
  version_named: IconHistory,
  collaborator_role_changed: IconUserPlus,
  joined_by_link: IconUserPlus,
  document_viewed: IconEye,
};

const getLabel = (activity) => {
  const label = ACTIVITY_LABELS[activity.type];
  if (typeof label === "function") return label(activity.metadata);
  return label || activity.type;
};
const timeAgo = (dateString) => {
  const seconds = Math.floor((Date.now() - new Date(dateString)) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return new Date(dateString).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

/** What has happened to this document, newest first, grouped by day. */
function ActivityFeedPanel({ documentId }) {
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { socket } = useSocket();

  const fetchActivity = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await documentService.getActivity(documentId);
      setActivities(data.activity);
    } catch {
      setError("Failed to load activity");
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    fetchActivity();
  }, [fetchActivity]);

  // New entries appear while the panel is open, without the loading state of a first read.
  useEffect(() => {
    if (!socket) return undefined;
    const refresh = async (message) => {
      if (message?.documentId !== documentId) return;
      try {
        const data = await documentService.getActivity(documentId);
        setActivities(data.activity);
        setError("");
      } catch {
        // what is on screen stays; Refresh is there
      }
    };
    socket.on("activity-update", refresh);
    return () => socket.off("activity-update", refresh);
  }, [socket, documentId]);

  const days = activities.reduce((groups, activity) => {
    const date = new Date(activity.timestamp).toLocaleDateString("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
    });
    (groups[date] ??= []).push(activity);
    return groups;
  }, {});

  return (
    <div className="cv-panel-section">
      <div className="cv-panel-row">
        <p className="cv-note">What has happened to this document</p>
        <Button variant="ghost" size="sm" onClick={fetchActivity} loading={loading}>
          {!loading && <IconRefresh width={14} height={14} />}
          Refresh
        </Button>
      </div>
      {loading && activities.length === 0 && <ListSkeleton label="Loading activity" />}
      {error && <ErrorState compact title={error} onRetry={fetchActivity} />}
      {!loading && !error && activities.length === 0 && (
        <EmptyState compact icon={<IconActivity />} title="No activity yet" />
      )}
      {Object.entries(days).map(([date, items]) => (
        <section key={date}>
          <h3 className="cv-label">{date}</h3>
          <ul className="cv-feed">
            {items.map((activity, index) => {
              const Icon = ACTIVITY_ICONS[activity.type] ?? IconActivity;
              return (
                <li key={activity._id || index}>
                  <span className="cv-feed-icon">
                    <Icon width={14} height={14} />
                  </span>
                  <div>
                    <p>
                      <strong>{activity.userName}</strong> {getLabel(activity)}
                    </p>
                    <p className="cv-note">{timeAgo(activity.timestamp)}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
export default ActivityFeedPanel;
