const ROLE_NAME = { editor: "an editor", viewer: "a viewer", owner: "the owner" };
const roleName = (role) => ROLE_NAME[role] || "a collaborator";

/** One line of plain text for an audit entry. Names are returned as text; the page never renders them as HTML. */
export function describeAudit(entry) {
  const who = entry.actorName || "Someone";
  const target = entry.targetName || "someone";
  const detail = entry.detail || {};
  switch (entry.action) {
    case "collaborator.added":
      return `${who} added ${target} as ${roleName(detail.role)}`;
    case "collaborator.removed":
      return `${who} removed ${target}`;
    case "collaborator.role-changed":
      return `${who} changed ${target} from ${roleName(detail.from)} to ${roleName(detail.to)}`;
    case "share-link.created":
      return `${who} created an invite link for ${roleName(detail.role)}`;
    case "share-link.revoked":
      return `${who} revoked an invite link for ${roleName(detail.role)}`;
    case "share-link.redeemed":
      return `${who} joined as ${roleName(detail.role)} with an invite link`;
    case "version.restored":
      return `${who} restored an earlier version`;
    case "document.trashed":
      return `${who} moved the document to the trash`;
    case "document.restored":
      return `${who} took the document out of the trash`;
    default:
      return `${who} did something (${String(entry.action)})`;
  }
}
