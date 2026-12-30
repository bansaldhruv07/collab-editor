# Feature: who can do what (roles, share links, audit log)

Read [`realtime-sync.md`](realtime-sync.md) first; the live channel enforces the same rules as the REST API.

## What it is (plain English)
Every document has one owner and any number of editors and viewers.

| | read, copy | type, name versions | restore, rename, trash | share, see the access history |
|---|---|---|---|---|
| **Viewer** | yes | no | no | no |
| **Editor** | yes | yes | no | no |
| **Owner** | yes | yes | yes | yes |

The owner can invite by email with a role, change a role later (it takes effect in the person's open tab immediately), remove
someone, or create an **invite link**: a link for one role that expires (1 hour to 30 days), can be limited to a number of uses and
can be revoked. Whoever opens it while signed in gets that role. The owner can read a history of every access change.

## Why we need it (what breaks without it)
Before: no read-only role, "Share link" only copied the page address, and a new route could silently skip the ownership check
because every route repeated it by hand.

## How it works

```mermaid
flowchart LR
    R[REST route] -->|authorize doc, user, action| A[access.ts<br/>role + permission table]
    S[Socket event] -->|guarded rule: member / writer / owner| A
    A --> D{allowed?}
    D -->|yes| H[handler]
    D -->|no| X[403 / doc-error forbidden]
```

**Share link redemption**

```mermaid
sequenceDiagram
    participant O as Owner
    participant S as Server
    participant G as Guest (signed in)
    O->>S: POST /documents/:id/share-links {role, expiry}
    S-->>O: token (once). Server keeps only sha256(token)
    O->>G: /join#token   (the part after # is never sent to any server)
    G->>S: POST /share-links/redeem {token}
    S->>S: hash, look up, check revoked / expired / uses, count the use atomically
    S->>S: add to editors or viewers (never lowers an existing role)
    S-->>G: {documentId, role}
    S-->>G: role-changed (to the guest's other open tabs)
```

**Rules that keep it correct**
- One table decides (`server/src/access.ts`). A test spells it out, and another lists every route and fails if one has no decision.
- A person is in exactly one role per document. Changing a role moves them; inviting someone who already has a role is refused.
- A role change or removal reaches the person's open sockets immediately (`updateLiveRole`, `evictUser`).
- The page reflects the role (read-only editor, no toolbar, no naming or share controls) but the server never trusts the page.
- Failed redemptions all look the same, and the check for expiry is in code, not in the database's cleanup job.

## Where in the code
| Concern | File |
|---|---|
| Roles and the permission table | `server/src/access.ts` |
| REST checks | `server/routes/documents.js` (`authorize`), `server/routes/shareLinks.js` |
| Socket checks | `server/src/socketGuard.ts` (`guarded`), `server/src/socket.ts` (`updateLiveRole`) |
| Link tokens, terms, validity | `server/src/shareLinks.ts`, model `server/models/ShareLink.js` |
| Rate limits | `server/middleware/rateLimiter.js` |
| Audit log | `server/utils/audit.js`, model `server/models/AuditLog.js` |
| Dialog, join page, read-only editor | `client/.../components/ShareModal.jsx`, `pages/JoinPage.jsx`, `pages/EditorPage.jsx` |

## Why this design, and what we rejected
See [ADR 0009](../adr/0009-roles-share-links-audit.md).

## Trade-offs and limits
- Removing a person does **not** revoke the invite links they used; they could come back through the same link. Revoke the link too.
- Everyone who joins has an account; there is no anonymous "anyone with the link" access.
- The audit write is best effort and the log is kept as long as the document.
- Behind a reverse proxy the per-IP limits need `trust proxy` configured (deployment work).
- No commenting role: there is no commenting feature.

## How I can test it myself
```bash
npm test -w server -- roles shareLinks audit access rate-limit-sharing
npm test -w collab-editor                 # dialog, join page, read-only panel
npm run e2e                               # invite link -> read-only in a real browser; live role change; sign in then join
```
By hand: share a document as a viewer with a second account (or a second browser profile), open it there and try to type.
