import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSocket } from "../context/SocketContext";
import notificationService from "../services/notificationService";
import IconButton from "./ui/IconButton";
import { ListSkeleton } from "./ui/Skeleton";
import { EmptyState } from "./ui/States";
import { IconBell, IconClose, IconComment, IconHistory, IconMail, IconUsers } from "./Icons";

const ICONS = {
  document_shared: IconMail,
  collaborator_added: IconUsers,
  document_restored: IconHistory,
  mention: IconComment,
};

const timeAgo = (dateString) => {
  const seconds = Math.floor((Date.now() - new Date(dateString)) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
};

function NotificationBell() {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showPanel, setShowPanel] = useState(false);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef(null);
  const { socket } = useSocket();
  const navigate = useNavigate();

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setShowPanel(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    fetchNotifications();
  }, []);

  useEffect(() => {
    if (!socket) return undefined;
    socket.on("new-notification", (notification) => {
      setNotifications((prev) => [notification, ...prev]);
      setUnreadCount((prev) => prev + 1);
    });
    return () => socket.off("new-notification");
  }, [socket]);

  const fetchNotifications = async () => {
    try {
      setLoading(true);
      const data = await notificationService.getNotifications({ limit: 10 });
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      console.error("Failed to load notifications");
    } finally {
      setLoading(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationService.markAllAsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {
      console.error("Failed to mark all read");
    }
  };

  const handleOpen = async (notification) => {
    if (!notification.read) {
      try {
        await notificationService.markAsRead(notification._id);
        setNotifications((prev) =>
          prev.map((n) => (n._id === notification._id ? { ...n, read: true } : n)),
        );
        setUnreadCount((prev) => Math.max(0, prev - 1));
      } catch {
        // Marking as read is best-effort; the navigation below must still happen.
      }
    }
    if (notification.link) {
      navigate(notification.link);
      setShowPanel(false);
    }
  };

  const handleDelete = async (notification) => {
    try {
      await notificationService.deleteNotification(notification._id);
      setNotifications((prev) => prev.filter((n) => n._id !== notification._id));
      if (!notification.read) setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      console.error("Failed to delete notification");
    }
  };

  return (
    <div
      className="cv-bell"
      ref={rootRef}
      onKeyDown={(e) => {
        if (e.key === "Escape") setShowPanel(false);
      }}
    >
      <IconButton
        label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
        tipAlign="end"
        aria-expanded={showPanel}
        aria-haspopup="dialog"
        onClick={() => setShowPanel((prev) => !prev)}
      >
        <IconBell width={17} height={17} />
        {unreadCount > 0 && (
          <span className="cv-bell-count" aria-hidden="true">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </IconButton>

      {showPanel && (
        <div className="cv-bell-panel" role="dialog" aria-label="Notifications">
          <header>
            <h2>
              Notifications
              {unreadCount > 0 && <span className="cv-chip cv-chip-accent">{unreadCount} new</span>}
            </h2>
            {unreadCount > 0 && (
              <button type="button" className="cv-link" onClick={handleMarkAllRead}>
                Mark all read
              </button>
            )}
          </header>
          <div className="cv-bell-list">
            {loading && notifications.length === 0 && (
              <ListSkeleton rows={3} label="Loading notifications" />
            )}
            {!loading && notifications.length === 0 && (
              <EmptyState compact icon={<IconBell />} title="No notifications yet" />
            )}
            <ul>
              {notifications.map((notification) => {
                const Icon = ICONS[notification.type] ?? IconBell;
                return (
                  <li key={notification._id} className={notification.read ? "" : "cv-unread"}>
                    <button
                      type="button"
                      className="cv-bell-item"
                      onClick={() => handleOpen(notification)}
                    >
                      <span className="cv-feed-icon">
                        <Icon width={15} height={15} />
                      </span>
                      <span>
                        <span className="cv-bell-message">{notification.message}</span>
                        <span className="cv-note">{timeAgo(notification.createdAt)}</span>
                      </span>
                    </button>
                    <IconButton
                      label="Delete notification"
                      variant="ghost"
                      tipAlign="end"
                      onClick={() => handleDelete(notification)}
                    >
                      <IconClose width={14} height={14} />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
