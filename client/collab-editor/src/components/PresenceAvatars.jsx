import Avatar from "./ui/Avatar";

const MAX_VISIBLE = 3;

/** Who else has this document open. */
function PresenceAvatars({ users, currentUserId }) {
  if (!users || users.length === 0) return null;
  const others = users.filter((u) => u.userId !== currentUserId);
  if (others.length === 0) return <span className="cv-presence cv-presence-alone">Only you</span>;
  const overflow = others.length - MAX_VISIBLE;
  return (
    <div className="cv-presence">
      <span className="cv-presence-count">{users.length} editing</span>
      <span className="cv-avatar-stack">
        {others.slice(0, MAX_VISIBLE).map((user) => (
          <Avatar
            key={user.socketId}
            name={user.name}
            color={user.color}
            title={user.name}
            size={28}
          />
        ))}
        {overflow > 0 && (
          <span className="cv-avatar cv-avatar-more" title={`${overflow} more`}>
            +{overflow}
          </span>
        )}
      </span>
    </div>
  );
}
export default PresenceAvatars;
