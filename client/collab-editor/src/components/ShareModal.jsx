import { useState, useEffect, useCallback } from "react";
import documentService from "../services/documentService";
import { joinUrl, describeExpiry } from "../utils/shareLink";
import { describeAudit } from "../utils/auditText";
import Button from "./ui/Button";
import Spinner from "./ui/Spinner";

const ROLE_LABEL = { editor: "Can edit", viewer: "Can view" };
const EXPIRY_CHOICES = [
  { hours: 24, label: "1 day" },
  { hours: 24 * 7, label: "7 days" },
  { hours: 24 * 30, label: "30 days" },
];

const fieldStyle = {
  padding: "10px 12px",
  border: "1.5px solid var(--border-color)",
  borderRadius: "8px",
  fontSize: "14px",
  background: "var(--bg-secondary)",
  color: "var(--text-primary)",
  outline: "none",
};

function ShareModal({ documentId, onClose, isOwner }) {
  const [owner, setOwner] = useState(null);
  const [editors, setEditors] = useState([]);
  const [viewers, setViewers] = useState([]);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("editor");
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [links, setLinks] = useState([]);
  const [linkRole, setLinkRole] = useState("viewer");
  const [linkHours, setLinkHours] = useState(24 * 7);
  const [creatingLink, setCreatingLink] = useState(false);
  // The token exists only in the response that creates a link, so it is shown once and then forgotten.
  const [freshLink, setFreshLink] = useState(null);
  const [copied, setCopied] = useState(false);
  const [linkError, setLinkError] = useState("");
  // null = not asked for yet; the history is only fetched when the owner opens it.
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");

  const applyPeople = useCallback((data) => {
    setOwner(data.owner);
    setEditors(data.collaborators || []);
    setViewers(data.viewers || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const data = await documentService.getCollaborators(documentId);
        if (!cancelled) applyPeople(data);
        if (isOwner) {
          const active = await documentService.getShareLinks(documentId);
          if (!cancelled) setLinks(active.links);
        }
      } catch {
        if (!cancelled) setError("Failed to load who has access");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, isOwner, applyPeople]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    try {
      setAdding(true);
      setError("");
      setSuccess("");
      applyPeople(await documentService.addCollaborator(documentId, email.trim(), inviteRole));
      setEmail("");
      setSuccess("Invitation sent");
      setTimeout(() => setSuccess(""), 3000);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to add collaborator");
    } finally {
      setAdding(false);
    }
  };

  const handleRoleChange = async (person, role) => {
    try {
      setError("");
      applyPeople(await documentService.changeRole(documentId, person._id, role));
    } catch (err) {
      setError(err.response?.data?.message || "Failed to change role");
    }
  };

  const handleRemove = async (person) => {
    if (!window.confirm(`Remove ${person.name} from this document?`)) return;
    try {
      setError("");
      await documentService.removeCollaborator(documentId, person._id);
      setEditors((prev) => prev.filter((c) => c._id !== person._id));
      setViewers((prev) => prev.filter((c) => c._id !== person._id));
    } catch (err) {
      setError(err.response?.data?.message || "Failed to remove collaborator");
    }
  };

  const handleCreateLink = async () => {
    try {
      setCreatingLink(true);
      setLinkError("");
      setCopied(false);
      const created = await documentService.createShareLink(documentId, {
        role: linkRole,
        expiresInHours: linkHours,
      });
      setFreshLink({ url: joinUrl(window.location.origin, created.token), role: created.role });
      setLinks((prev) => [{ ...created, token: undefined }, ...prev]);
    } catch (err) {
      setLinkError(err.response?.data?.message || "Could not create the link");
    } finally {
      setCreatingLink(false);
    }
  };

  const handleRevoke = async (link) => {
    try {
      setLinkError("");
      await documentService.revokeShareLink(documentId, link._id);
      setLinks((prev) => prev.filter((l) => l._id !== link._id));
    } catch (err) {
      setLinkError(err.response?.data?.message || "Could not revoke the link");
    }
  };

  const handleShowHistory = async () => {
    try {
      setHistoryError("");
      const data = await documentService.getAuditLog(documentId, { limit: 30 });
      setHistory(data.entries);
    } catch {
      setHistoryError("Could not load the access history");
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(freshLink.url);
      setCopied(true);
    } catch {
      setLinkError("Copy failed. Select the link and copy it by hand.");
    }
  };

  const getInitials = (name) =>
    name
      .split(" ")
      .map((word) => word[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  const avatarColors = ["#4F46E5", "#0891B2", "#059669", "#D97706", "#DC2626", "#7C3AED"];
  const getAvatarColor = (name) => avatarColors[name.charCodeAt(0) % avatarColors.length];
  const handleOverlayClick = (e) => {
    if (e.target === e.currentTarget) onClose();
  };
  const nobodyElse = editors.length === 0 && viewers.length === 0;

  return (
    <div
      onClick={handleOverlayClick}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 100,
      }}
    >
      <div
        role="dialog"
        aria-label="Share document"
        style={{
          background: "var(--bg-surface)",
          borderRadius: window.innerWidth < 640 ? "16px 16px 0 0" : "16px",
          padding: "32px",
          width: "100%",
          maxWidth: window.innerWidth < 640 ? "100%" : "520px",
          maxHeight: "90vh",
          overflowY: "auto",
          position: window.innerWidth < 640 ? "fixed" : "relative",
          bottom: window.innerWidth < 640 ? 0 : "auto",
          border: "1px solid var(--border-color)",
          boxShadow: "var(--shadow-xl)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "24px",
          }}
        >
          <div>
            <h2
              style={{
                fontSize: "20px",
                fontWeight: "700",
                color: "var(--text-primary)",
                letterSpacing: "-0.02em",
              }}
            >
              Share document
            </h2>
            <p style={{ fontSize: "13px", color: "var(--text-muted)", marginTop: "2px" }}>
              Choose who can edit and who can only read
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close share dialog"
            style={{
              background: "none",
              border: "none",
              fontSize: "18px",
              cursor: "pointer",
              color: "var(--text-muted)",
              padding: "4px",
            }}
          >
            ✕
          </button>
        </div>

        {isOwner && (
          <form onSubmit={handleAdd} style={{ marginBottom: "24px" }}>
            <label
              htmlFor="invite-email"
              style={{
                display: "block",
                fontSize: "13px",
                fontWeight: "500",
                color: "var(--text-secondary)",
                marginBottom: "8px",
              }}
            >
              Invite by email
            </label>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <input
                id="invite-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError("");
                }}
                placeholder="colleague@example.com"
                style={{ ...fieldStyle, flex: "1 1 180px", minWidth: 0 }}
              />
              <select
                aria-label="Role for the invited person"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                style={fieldStyle}
              >
                <option value="editor">{ROLE_LABEL.editor}</option>
                <option value="viewer">{ROLE_LABEL.viewer}</option>
              </select>
              <Button type="submit" loading={adding} disabled={!email.trim()}>
                Invite
              </Button>
            </div>
            {success && (
              <p style={{ color: "#16A34A", fontSize: "13px", marginTop: "8px" }}>✓ {success}</p>
            )}
          </form>
        )}
        {error && (
          <p role="alert" style={{ color: "#DC2626", fontSize: "13px", marginBottom: "12px" }}>
            ⚠️ {error}
          </p>
        )}

        <div style={{ borderTop: "1px solid var(--border-color)", marginBottom: "20px" }} />
        <h3
          style={{
            fontSize: "14px",
            fontWeight: "600",
            color: "var(--text-secondary)",
            marginBottom: "16px",
          }}
        >
          People with access
        </h3>
        {loading ? (
          <Spinner size={28} />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {owner && (
              <PersonRow
                name={owner.name}
                email={owner.email}
                badge="Owner"
                initials={getInitials(owner.name)}
                color={getAvatarColor(owner.name)}
              />
            )}
            {nobodyElse && (
              <p
                style={{
                  fontSize: "14px",
                  color: "var(--text-muted)",
                  textAlign: "center",
                  padding: "16px 0",
                }}
              >
                Nobody else has access yet.
              </p>
            )}
            {[
              ...editors.map((p) => ({ person: p, role: "editor" })),
              ...viewers.map((p) => ({ person: p, role: "viewer" })),
            ].map(({ person, role }) => (
              <PersonRow
                key={person._id}
                name={person.name}
                email={person.email}
                badge={role === "editor" ? "Editor" : "Viewer"}
                initials={getInitials(person.name)}
                color={getAvatarColor(person.name)}
                role={isOwner ? role : undefined}
                onRoleChange={(next) => handleRoleChange(person, next)}
                onRemove={isOwner ? () => handleRemove(person) : undefined}
              />
            ))}
          </div>
        )}

        {isOwner && !loading && (
          <div
            style={{
              marginTop: "24px",
              padding: "16px",
              background: "var(--bg-secondary)",
              borderRadius: "10px",
              border: "1px solid var(--border-color)",
            }}
          >
            <p
              style={{
                fontSize: "13px",
                fontWeight: "600",
                color: "var(--text-secondary)",
                marginBottom: "4px",
              }}
            >
              Invite link
            </p>
            <p style={{ fontSize: "12px", color: "var(--text-muted)", marginBottom: "10px" }}>
              Anyone signed in who opens the link gets the role you pick, until it expires or you
              revoke it.
            </p>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <select
                aria-label="Role the link gives"
                value={linkRole}
                onChange={(e) => setLinkRole(e.target.value)}
                style={fieldStyle}
              >
                <option value="viewer">{ROLE_LABEL.viewer}</option>
                <option value="editor">{ROLE_LABEL.editor}</option>
              </select>
              <select
                aria-label="How long the link works"
                value={linkHours}
                onChange={(e) => setLinkHours(Number(e.target.value))}
                style={fieldStyle}
              >
                {EXPIRY_CHOICES.map((c) => (
                  <option key={c.hours} value={c.hours}>
                    Expires in {c.label}
                  </option>
                ))}
              </select>
              <Button type="button" onClick={handleCreateLink} loading={creatingLink}>
                Create link
              </Button>
            </div>
            {linkError && (
              <p role="alert" style={{ color: "#DC2626", fontSize: "13px", marginTop: "8px" }}>
                ⚠️ {linkError}
              </p>
            )}
            {freshLink && (
              <div style={{ marginTop: "12px" }}>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    readOnly
                    aria-label="New invite link"
                    value={freshLink.url}
                    onFocus={(e) => e.target.select()}
                    style={{ ...fieldStyle, flex: 1, minWidth: 0, fontSize: "12px" }}
                  />
                  <Button type="button" onClick={handleCopy}>
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
                <p style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "6px" }}>
                  This is the only time the link is shown. Anyone who has it can{" "}
                  {freshLink.role === "editor" ? "edit" : "read"} this document.
                </p>
              </div>
            )}
            {links.length > 0 && (
              <ul style={{ listStyle: "none", margin: "14px 0 0", padding: 0 }}>
                {links.map((link) => (
                  <li
                    key={link._id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "8px",
                      padding: "6px 0",
                      fontSize: "13px",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span>
                      {ROLE_LABEL[link.role]} · {describeExpiry(link.expiresAt, Date.now())} ·{" "}
                      {link.uses} {link.uses === 1 ? "use" : "uses"}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRevoke(link)}
                      aria-label={`Revoke the ${ROLE_LABEL[link.role].toLowerCase()} link`}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#DC2626",
                        cursor: "pointer",
                        fontSize: "13px",
                      }}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {isOwner && !loading && (
          <div style={{ marginTop: "20px" }}>
            {history === null ? (
              <button
                type="button"
                onClick={handleShowHistory}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  color: "var(--accent-primary)",
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                Show access history
              </button>
            ) : (
              <section aria-label="Access history">
                <h3
                  style={{ fontSize: "14px", color: "var(--text-secondary)", marginBottom: "8px" }}
                >
                  Access history
                </h3>
                {history.length === 0 ? (
                  <p style={{ fontSize: "13px", color: "var(--text-muted)" }}>Nothing yet.</p>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {history.map((entry) => (
                      <li
                        key={entry._id}
                        style={{
                          fontSize: "13px",
                          color: "var(--text-secondary)",
                          padding: "4px 0",
                        }}
                      >
                        {describeAudit(entry)}
                        <span style={{ color: "var(--text-muted)" }}>
                          {" "}
                          · {new Date(entry.at).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            {historyError && (
              <p role="alert" style={{ color: "#DC2626", fontSize: "13px" }}>
                {historyError}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PersonRow({ name, email, badge, initials, color, role, onRoleChange, onRemove }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 0" }}>
      <div
        style={{
          width: "36px",
          height: "36px",
          borderRadius: "50%",
          background: color,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: "13px",
          fontWeight: "600",
          color: "#fff",
          flexShrink: 0,
        }}
      >
        {initials}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p
          style={{
            fontSize: "14px",
            fontWeight: "600",
            color: "var(--text-primary)",
            marginBottom: "1px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {name}
        </p>
        <p
          style={{
            fontSize: "12px",
            color: "var(--text-muted)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {email}
        </p>
      </div>
      {role ? (
        <select
          aria-label={`Role of ${name}`}
          value={role}
          onChange={(e) => onRoleChange(e.target.value)}
          style={{ ...fieldStyle, padding: "4px 8px", fontSize: "12px" }}
        >
          <option value="editor">{ROLE_LABEL.editor}</option>
          <option value="viewer">{ROLE_LABEL.viewer}</option>
        </select>
      ) : (
        <span
          style={{
            fontSize: "12px",
            padding: "3px 10px",
            borderRadius: "20px",
            background: badge === "Owner" ? "var(--accent-subtle)" : "var(--success-bg)",
            color: badge === "Owner" ? "var(--accent-primary)" : "var(--success-text)",
            fontWeight: "600",
            whiteSpace: "nowrap",
          }}
        >
          {badge}
        </span>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          title="Remove access"
          style={{
            background: "none",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            fontSize: "16px",
            padding: "4px",
            borderRadius: "4px",
            lineHeight: 1,
          }}
        >
          ✕
        </button>
      )}
    </div>
  );
}
export default ShareModal;
