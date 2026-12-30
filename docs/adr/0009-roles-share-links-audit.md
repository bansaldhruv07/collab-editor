# ADR 0009: Roles, share links, rate limits and the audit log

**Status:** accepted · **Date:** 2026-11-24 · **Builds on:** ADR 0007 (socket guard), ADR 0008

## Context
Until now a document had an owner and "collaborators", and a collaborator could do almost everything except rename, restore and
delete. There was no read-only role, the only way to share was typing an email address, "Share link" in the dialog just copied the
page's own address, and nothing recorded who had changed who could see what. Authorization checks were repeated by hand in every
route (`owner === user || collaborators.some(...)`), which is how a route ends up forgetting one.

## Decisions

1. **Three roles: owner, editor, viewer.** A person has exactly one role per document. Stored as `owner`, `collaborators` (the
   editors; the name is kept so existing data and API clients keep working) and a new `viewers` list. Inviting someone who already has
   a role is refused; changing a role moves them between the lists.
2. **One permission table, in one place.** `server/src/access.ts` maps each role to the actions it may do (`read`, `edit`, `restore`,
   `rename`, `share`, `delete`, `audit`). Every REST route calls `authorize(res, document, user, action)` and every socket event
   declares a rule (`member`, `writer`, `owner`) that goes through the same table. A unit test spells the whole table out, so
   widening a role is a visible edit in a test as well as in the code.
3. **A viewer reads and nothing else.** That includes the live channel: a viewer joins, receives the text and other people's edits and
   shows a cursor, but `sync:op`, `sync:html`, typing indicators and section markers are refused at the guard. Viewers may make a
   private copy (it becomes their own document); that is a read.
4. **Role changes reach open tabs at once.** `updateLiveRole` changes the role on the person's live sockets and sends `role-changed`,
   so a downgrade stops the very next edit, and the page switches between read-only and editable without a reload. Removing a person
   still evicts them (unchanged).
5. **Share links are scoped, expiring and revocable.** An owner creates a link for a role (`viewer` or `editor`), an expiry (1 hour to
   30 days, default 7 days) and optionally a maximum number of uses. The token is 256 random bits; only its SHA-256 hash is stored, the
   token itself is returned once at creation and cannot be recovered. A signed-in person who redeems it gets that role.
   - Redeeming can only **add** access: someone who already has the same or a stronger role (including the owner) is left alone and no
     use is counted.
   - A use is counted with one atomic update that re-checks revocation, expiry and the use limit, so two people racing for the last use
     cannot both get in.
   - Every failure (unknown, expired, revoked, used up, document trashed) gives the same answer, so a stranger learns nothing about
     which tokens once existed. Expiry is checked by the code, never left to the database's cleanup job.
   - At most 20 active links per document.
6. **The secret never travels in a URL path or query.** The link is `/join#<token>`. Browsers do not send the fragment to servers or
   in `Referer`, so it stays out of access logs. The join page reads it, removes it from the address bar, and sends it in a POST body.
   If the person is signed out, it waits in `sessionStorage` (this tab only) while they sign in or register.
7. **Rate limits, by who is asking.** Redeeming a link has its own limit per IP (default 20 per 15 minutes) that applies before the
   token is looked at. Changing access (invite, re-role, remove, create or revoke a link) is limited per signed-in person (default 60 per
   15 minutes), not per IP, so a shared office network does not share a budget. Both are overridable by environment variable. The
   existing per-IP limit on all of `/api`, the login limit and the per-socket token bucket are unchanged.
8. **Audit log.** An `AuditLog` collection records access changes (invited, removed, role changed), share links (created, revoked,
   redeemed), version restores and trash/untrash, with who did it, to whom and the details. The owner reads it with
   `GET /documents/:id/audit` (newest first, `before` and `limit` to page). It is separate from the capped, everyone-can-read activity
   feed. Writing it is best effort: a failed audit write is logged and does not undo the action. It is deleted with the document.
9. **Refusals are uniform.** A person with no access gets `403 Access denied` on every route. A person with access but not enough gets
   a specific message (for example "You have view-only access to this document"). This replaces the old behavior where a stranger
   trying an owner-only action was told "Only the owner can...", which confirmed the document existed and what roles there were.
10. **A route cannot be added without deciding who may use it.** A test lists every route of the documents and sharing routers and
    fails if one is neither in the table of refused attempts nor on a short list of routes that are open to any signed-in person on
    purpose.

## Rejected
- **A role per share link visitor without an account.** Anonymous access would need a separate identity for cursors, rate limits and
  the audit log. Left for later; every person who joins has an account.
- **Putting the token in the path** (`/join/<token>`): simpler, but it lands in server logs, proxies and `Referer` headers.
- **Renaming `collaborators` to `editors`:** a data migration and an API break for no behavior change.
- **A `commenter` role:** there is no commenting feature to give it meaning.
- **Making the audit write part of the action's transaction:** the database setup has no transactions (single node), and an outage of
  the audit write should not block the owner from removing someone.

## Consequences
- **Removing a person does not revoke the links they used.** They could open the same link again and come back. The owner should revoke
  the link; the dialog lists active links with uses so it is visible. (Recorded in KNOWN_ISSUES.)
- Behind a reverse proxy the per-IP limits count the proxy's address unless `trust proxy` is configured (deployment, M10).
- A person with several tabs open gets `role-changed` in each.
- The audit log has no retention limit other than the document's lifetime.
