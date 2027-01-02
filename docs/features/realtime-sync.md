# Feature: real-time sync (the engine, wired into the app)

Read [`sync-engine.md`](sync-engine.md) first: it explains the algorithm. This document is about everything *around* the algorithm:
sockets, sessions, reconnecting, saving, and what the browser does.

## What it is (plain English)
When you type, your editor shows the change instantly and sends it to the server. The server puts it in one agreed order, tells everybody,
and saves the document. If your connection drops, you keep typing; when it comes back, your editor fetches what you missed, sends what you
typed, and everyone ends with the same text. What the server has not taken yet is also kept on your device, so closing the tab does not lose it.

## Why we need it (what breaks without it)
Before this milestone the server just forwarded raw edits. Two people typing at once corrupted the document, a missed message was never
recovered, any logged-in user could read or overwrite anyone's document through the socket (fixed in M1), and a closed laptop lost edits.

## How it works

```mermaid
sequenceDiagram
    participant A as Alice's browser
    participant S as Server session
    participant B as Bob's browser
    participant DB as MongoDB
    A->>S: join-document
    S->>DB: load document if nobody has it open
    S-->>A: sync:state with sessionId, revision, text
    B->>S: join-document
    S-->>B: sync:state
    A->>S: sync:op, one edit based on revision 7
    B->>S: sync:op, one edit also based on revision 7
    Note over S: Alice arrived first so she becomes revision 8, Bob's edit is transformed then becomes revision 9
    S-->>A: sync:ops 8 then 9, her own edit 8 is her acknowledgement
    S-->>B: sync:ops 8 then 9, his own edit 9 is his acknowledgement
    S->>DB: save 2 seconds after the last edit (never more than 10 s after the first unsaved one)
    S-->>A: sync:saved up to revision 9
    Note over A: the connection drops
    A->>A: keeps typing, edits wait in the buffer
    A->>S: join-document again
    S-->>A: sync:state with the same sessionId
    A->>S: sync:catch-up after revision 9
    S-->>A: sync:ops for anything missed
    A->>S: sync:op, the edit typed while offline
```

**The pieces**
- **`SyncSession`** (browser): owns the engine's per-user state machine and everything around it: join, acknowledgements, catch-up on a
  gap, reconnect, rebase after `resync-required`, starting over on a new session.
- **Draft store** (browser, IndexedDB): the unacknowledged work of each tab, written 300 ms after typing and removed once the server has it.
- **Offline merge** (browser): when the old session is gone, asks the server how far that tab's edits got (`sync:recover`, which also
  retires the tab's client id so nothing is applied twice), then transforms the rest past what others did. Where that would not be
  trustworthy it keeps the work aside and offers it as a new document or a download.
- **`SessionStore`** (server): one live document per open document, with a 60-second grace period after the last person leaves.
- **`guarded` + rate limit** (server): every event is validated, must come from someone in the room with enough permission, and is counted
  against a per-connection budget.
- **Remote cursors**: drawn in a layer *beside* the editable area and moved with every edit using the same position-shifting operation the engine uses.
- **Who may use which client id:** the first user to send an id owns it for the session; anyone else gets `forbidden-client`.
- **Safety net:** after applying someone else's edit, the page checks that what the editor shows is identical to what the engine holds; if not it reloads rather than guess.

## Where in the code
| Concern | File and function |
|---|---|
| Live sessions, grace period | `server/src/sync/sessions.ts` (`SessionStore.join`, `leave`, `#startGrace`, `parseStoredContent`) |
| The protocol events | `server/src/sync/events.ts` (`handleOp`, `fanOut`, `applyServerEdit`) |
| Join, leave, eviction | `server/src/socket.ts` (`joinDocument`, `leaveCurrentRoom`, `evictUser`) |
| Guard, rate limit | `server/src/socketGuard.ts` (`guarded`, `admit`), `server/src/rateLimit.ts` (`TokenBucket`) |
| Saving | `server/src/persistence.ts` (`scheduleSave`, `flushSave`, `flushAll` on shutdown) |
| Client ids, size caps | `server/src/sync/sessions.ts` (`claimClient`), `packages/sync-engine/src/server.ts` (`maxDocumentLength`) |
| Lost-message recovery | `syncSession.js` (the 8 s acknowledgement timer, `#onDocError`) |
| Browser client | `client/collab-editor/src/services/syncSession.js` |
| Unsent work | `services/draftStore.js`, `services/offlineMerge.js`, `components/editor/UnsentNotice.jsx` |
| Editor and cursors | `client/.../components/Editor.jsx`, `remoteCursors.js` |
| Wiring | `client/.../hooks/useLiveDocument.js`, `pages/EditorPage.jsx` |

## Why this tool, and what we rejected
See ADR 0007. In short: Socket.IO rooms and its ordered delivery are enough, so edits stay off REST; one session per document gives one referee;
echoing the edit back as the acknowledgement keeps one code path; a grace period beats keeping state in the client alone.

## Trade-offs and limits
- Sessions live in one process (multi-instance is M6). After a server restart or an outage over 60 s, a returning client starts from a fresh snapshot and merges its unsent work into it.
- The device copy holds document text and outlives signing out, for up to 30 days. The app shows it only to the same account, but it is not encrypted.
- The app has no service worker: a tab that is closed while offline cannot be reopened until the network is back.
- The server remembers the last edit of the 200 most recent tabs of a document. A tab that returns after more than that is treated as new.
- A tab learns it is still alive through the Web Locks API, which browsers offer only on HTTPS and localhost. Without it, a second tab may take over the first tab's unsent work.
- The document is saved 2 s after the last edit (at most 10 s after the first unsaved one), immediately when the last person leaves, with a retry every 5 s after a failure and a flush on SIGTERM/SIGINT. Accepted edits reach an operation log sooner (see [persistence-and-history.md](persistence-and-history.md)).
- A whole document is capped at 5 million characters; an edit that would exceed it is refused and the user is told. The cap is not enforced on the REST content route.
- A client that missed more than about 1 MB of edits is sent a fresh snapshot rather than the edits, and merges its unsent work into that.
- `PUT /api/documents/:id/content` can still write the database while a session is live and is overwritten at the next save (M4).

## How I can test it myself
```bash
npm test -w server                    # includes sync, authorization, limits, restore and the chaos tests (real sockets)
npm test -w collab-editor             # SyncSession against a fake server built on the real engine
npm run e2e                           # real browsers: simultaneous typing, offline, cursors, persistence
```
Try it by hand: run both servers, open the same document in two browser windows, type in both at once; then use the browser's network
tab to set "Offline" for one window, keep typing, and set it back to "No throttling".
