import { useState, useEffect, useCallback } from "react";
import documentService from "../services/documentService";
import { joinUrl, describeExpiry } from "../utils/shareLink";
import { describeAudit } from "../utils/auditText";
import Alert from "./ui/Alert";
import Avatar from "./ui/Avatar";
import Button from "./ui/Button";
import { useConfirm } from "./ui/Confirm";
import Dialog from "./ui/Dialog";
import IconButton from "./ui/IconButton";
import Select from "./ui/Select";
import { ListSkeleton } from "./ui/Skeleton";
import { IconClose } from "./Icons";
import { colorForId } from "../utils/docColor";

const ROLE_LABEL = { editor: "Can edit", viewer: "Can view" };
const EXPIRY_CHOICES = [
  { hours: 24, label: "1 day" },
  { hours: 24 * 7, label: "7 days" },
  { hours: 24 * 30, label: "30 days" },
];

const ROLE_OPTIONS = [
  { value: "editor", label: ROLE_LABEL.editor },
  { value: "viewer", label: ROLE_LABEL.viewer },
];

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
  const confirm = useConfirm();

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
    const sure = await confirm({
      title: `Remove ${person.name}?`,
      message: "They lose access to this document right away.",
      confirmLabel: "Remove access",
      danger: true,
    });
    if (!sure) return;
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

  const nobodyElse = editors.length === 0 && viewers.length === 0;

  return (
    <Dialog
      title="Share document"
      description="Choose who can edit and who can only read"
      closeLabel="Close share dialog"
      onClose={onClose}
    >
      {isOwner && (
        <form onSubmit={handleAdd} className="cv-formfield">
          <label htmlFor="invite-email">Invite by email</label>
          <div className="cv-row-form">
            <input
              id="invite-email"
              className="cv-input"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError("");
              }}
              placeholder="colleague@example.com"
            />
            <Select
              aria-label="Role for the invited person"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
              options={ROLE_OPTIONS}
            />
            <Button type="submit" loading={adding} disabled={!email.trim()}>
              Invite
            </Button>
          </div>
        </form>
      )}
      <Alert type="success" message={success} />
      <Alert message={error} />

      <section className="cv-section">
        <h3>People with access</h3>
        {loading ? (
          <ListSkeleton rows={3} label="Loading who has access" />
        ) : (
          <ul className="cv-people">
            {owner && <PersonRow person={owner} badge="Owner" />}
            {[
              ...editors.map((p) => ({ person: p, role: "editor" })),
              ...viewers.map((p) => ({ person: p, role: "viewer" })),
            ].map(({ person, role }) => (
              <PersonRow
                key={person._id}
                person={person}
                badge={role === "editor" ? "Editor" : "Viewer"}
                role={isOwner ? role : undefined}
                onRoleChange={(next) => handleRoleChange(person, next)}
                onRemove={isOwner ? () => handleRemove(person) : undefined}
              />
            ))}
          </ul>
        )}
        {!loading && nobodyElse && <p className="cv-note">Nobody else has access yet.</p>}
      </section>

      {isOwner && !loading && (
        <section className="cv-section cv-box">
          <h3>Invite link</h3>
          <p className="cv-note">
            Anyone signed in who opens the link gets the role you pick, until it expires or you
            revoke it.
          </p>
          <div className="cv-row-form cv-section">
            <Select
              aria-label="Role the link gives"
              value={linkRole}
              onChange={(e) => setLinkRole(e.target.value)}
              options={[ROLE_OPTIONS[1], ROLE_OPTIONS[0]]}
            />
            <Select
              aria-label="How long the link works"
              value={linkHours}
              onChange={(e) => setLinkHours(Number(e.target.value))}
              options={EXPIRY_CHOICES.map((c) => ({
                value: c.hours,
                label: `Expires in ${c.label}`,
              }))}
            />
            <Button onClick={handleCreateLink} loading={creatingLink}>
              Create link
            </Button>
          </div>
          <Alert message={linkError} />
          {freshLink && (
            <div className="cv-section">
              <div className="cv-row-form">
                <input
                  className="cv-input"
                  readOnly
                  aria-label="New invite link"
                  value={freshLink.url}
                  onFocus={(e) => e.target.select()}
                />
                <Button variant="secondary" onClick={handleCopy}>
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              <p className="cv-note">
                This is the only time the link is shown. Anyone who has it can{" "}
                {freshLink.role === "editor" ? "edit" : "read"} this document.
              </p>
            </div>
          )}
          {links.length > 0 && (
            <ul className="cv-rows cv-section">
              {links.map((link) => (
                <li key={link._id}>
                  <span>
                    {ROLE_LABEL[link.role]} · {describeExpiry(link.expiresAt, Date.now())} ·{" "}
                    {link.uses} {link.uses === 1 ? "use" : "uses"}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRevoke(link)}
                    aria-label={`Revoke the ${ROLE_LABEL[link.role].toLowerCase()} link`}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {isOwner && !loading && (
        <div className="cv-section">
          {history === null ? (
            <button type="button" className="cv-link" onClick={handleShowHistory}>
              Show access history
            </button>
          ) : (
            <section aria-label="Access history">
              <h3 className="cv-label">Access history</h3>
              {history.length === 0 ? (
                <p className="cv-note">Nothing yet.</p>
              ) : (
                <ul className="cv-rows">
                  {history.map((entry) => (
                    <li key={entry._id}>
                      <span>{describeAudit(entry)}</span>
                      <span className="cv-muted">{new Date(entry.at).toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          <Alert message={historyError} />
        </div>
      )}
    </Dialog>
  );
}

function PersonRow({ person, badge, role, onRoleChange, onRemove }) {
  const { name, email } = person;
  return (
    <li className="cv-person">
      <Avatar name={name} color={colorForId(person._id).ink} size={36} />
      <div className="cv-person-text">
        <p>{name}</p>
        <p>{email}</p>
      </div>
      {role ? (
        <Select
          size="sm"
          aria-label={`Role of ${name}`}
          value={role}
          onChange={(e) => onRoleChange(e.target.value)}
          options={ROLE_OPTIONS}
        />
      ) : (
        <span className={`cv-chip ${badge === "Owner" ? "cv-chip-accent" : "cv-chip-success"}`}>
          {badge}
        </span>
      )}
      {onRemove && (
        <IconButton label={`Remove ${name}`} variant="ghost" tipAlign="end" onClick={onRemove}>
          <IconClose width={16} height={16} />
        </IconButton>
      )}
    </li>
  );
}
export default ShareModal;
