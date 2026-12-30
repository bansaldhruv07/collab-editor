# Feature: durable edits and version history

Read [`realtime-sync.md`](realtime-sync.md) first. This document is about what happens to an edit *after* the server accepts it.

## What it is (plain English)
Every edit the server accepts is written to a small log within a fraction of a second. The document itself is saved as a snapshot every
few seconds. If the server dies between two snapshots, the next load takes the snapshot and replays the log on top of it, so the
document comes back with everything that had been acknowledged more than about 200 ms before the crash.

You can also keep named versions ("Sent to Sam"), see exactly what changed since any version, restore one (owner only), and undo your
own typing without removing anyone else's.

## Why we need it (what breaks without it)
Before: a crash lost up to ten seconds of everyone's typing; two REST routes could write the document while a live session held a
different copy; every save was a "version", so fifty versions covered a few minutes and a named restore point could be pushed out;
Ctrl+Z could remove a collaborator's words.

## How it works

```mermaid
sequenceDiagram
    participant C as Editor
    participant S as Server session
    participant L as OpLog collection
    participant D as Document (snapshot)
    C->>S: sync:op
    S->>S: engine accepts it, gives it seq N
    S-->>C: sync:ops (acknowledged)
    S->>L: append seq N (batched, within 200 ms)
    Note over S,D: 2 s after the last edit (10 s at most)
    S->>D: save content and snapshotSeq = N in one update
    S->>L: delete rows with seq up to N
    Note over S: crash here, or any time earlier
    S->>D: next load: read snapshot
    S->>L: read rows after snapshotSeq, replay them
```

**Rules that keep it correct**
- `content` and `snapshotSeq` are written in one update, so a snapshot always says exactly which edits it contains.
- Replay stops at a gap or at an edit that no longer fits, and the damaged rest is deleted (and logged), never applied to the wrong text.
- Nothing but the session writes content. `PUT /content`, version restore and "duplicate" read or change the *live* text through the session.
- Retention: automatic version at most every 5 minutes while typing, always one on an explicit save; 50 automatic versions kept, named ones preferred (up to 200).

## Where in the code
| Concern | File |
|---|---|
| The log (append, flush, replay read, compact) | `server/src/oplog.ts`, model `server/models/OpLog.js` |
| Recovery on load | `server/src/sync/sessions.ts` (`recoverContent`) |
| Replaying edits | `packages/sync-engine/src/delta.ts` (`applyDeltas`) |
| Snapshot save, compaction, versions | `server/src/persistence.ts`, `server/src/versionPolicy.ts` |
| Writing content from REST | `server/src/sync/events.ts` (`applyServerEdit`, `readLiveContent`) |
| Version routes | `server/routes/documents.js` (`/versions`, `/restore`) |
| Version panel and diff | `client/.../components/VersionHistoryPanel.jsx`, `utils/versionDiff.js` |
| Undo | `client/.../components/Editor.jsx` (Quill `history.userOnly`) |

## Why this design, and what we rejected
See ADR 0008. In short: a log write per edit *before* acknowledging would be the strongest guarantee but puts a database round trip
in every keystroke; batching every 200 ms keeps typing fast and states the exposure honestly.

## Trade-offs and limits
- **An edit accepted in the last ~200 ms before a hard crash can be lost.** A graceful stop (SIGTERM) loses nothing.
- The log is in the same database as the document: it protects against a crashed process, not a lost database (that is backups).
- The diff shows text only; a formatting-only change looks like "no change".
- Sessions are still in one process; running two server instances needs routing per document (M6).
- Any collaborator can name or rename a version; only the owner can restore. Real roles arrive in M5.

## How I can test it myself
```bash
npm test -w server -- oplog crash namedVersions versionPolicy   # log, kill -9 of the real server, named versions
npm test -w collab-editor                                       # diff and the version panel
npm run e2e                                                     # includes undo with two people typing
```
By hand: open a document, type, and within a second kill the server process (`taskkill /F` on Windows); restart it and reopen the document.
