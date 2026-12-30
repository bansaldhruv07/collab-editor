# ADR 0008: Operation log, snapshots and version history

**Status:** accepted · **Date:** 2026-11-23 · **Builds on:** ADR 0007

## Context
Until now a document was saved as one text blob, 2 to 10 seconds after typing (ADR 0007). A server crash lost everything typed since the
last save, and every save became a "version", so the 50-version history covered a few minutes. Two REST routes could also write the
blob while a live session held a different copy, and the session overwrote them later.

## Decisions

1. **Snapshot plus operation log.** Every edit the server accepts gets a document-wide number (`seq`, which continues across restarts,
   unlike a session's revision) and is appended to the `OpLog` collection. `Document.content` stays a snapshot, and
   `Document.snapshotSeq` says which edits it already contains. Both are written in one document update, so they cannot disagree.
2. **Recovery.** Loading a document reads the snapshot, then replays the log after `snapshotSeq` on top of it (`applyDeltas` in the engine).
   The replay stops at the first missing number or the first edit that no longer fits (it would apply to the wrong text), keeps the good
   beginning, deletes the rest so new edits can reuse those numbers, and logs it.
3. **Batched appends, not one write per edit before the acknowledgement.** Edits are flushed every 200 ms (and when a session closes, and on
   SIGTERM). Waiting for the database inside the edit path would add a round trip to every keystroke. The cost is stated plainly: **an edit
   accepted in the last ~200 ms before a crash can be lost** (a graceful stop loses nothing). Retrying a batch that partly landed is safe:
   duplicate-key errors are ignored.
4. **Compaction.** After a snapshot is saved with `seq = N`, log rows `<= N` are deleted. The log therefore only ever holds the edits since
   the last snapshot (seconds of typing), not the document's whole history.
5. **Nothing else may write content.** `PUT /content` and a version restore now go through `applyServerEdit`: load the session if
   nobody has the document open, apply the difference as an ordinary edit (so it is logged and shown to everyone), and save before
   responding. A direct database write would leave logged edits that replay onto the wrong text after a crash, and it used to be
   silently overwritten by an idle session. Writes to a trashed document are refused.
6. **Versions are now a retention policy** (`versionPolicy.ts`): typing creates an automatic version at most every 5 minutes; an explicit
   save always does; at most 50 automatic versions are kept, and named versions (people's names, and the "before restore" copies) are kept
   in preference (up to 200). This fixes the old 50-version cap evicting a restore point.
7. **Named versions:** `POST /documents/:id/versions {label}` captures the *live* text (including unsaved edits); `PATCH` renames it, and an
   empty name turns it back into an automatic one. Any collaborator may name or rename; only the owner may restore (roles are M5).
8. **Diff is computed in the browser** (`utils/versionDiff.js`, Quill's Delta `diff`): the panel fetches the version, compares it with
   the editor's current contents and shows insertions and deletions. Text only: a formatting-only change shows as no change.
9. **Undo and redo are per person.** Quill's history is set to `userOnly`, so Ctrl+Z removes only what *you* typed and Quill shifts the
   undo stack past other people's edits. A freshly loaded document starts with an empty history. A browser test (two people, interleaved
   typing, undo, redo) covers it.

## Rejected
- **A write per edit, awaited before acknowledging:** strongest durability, but latency and database load per keystroke. Revisit if the
  200 ms window is not acceptable.
- **Keeping the whole history in the log** (event sourcing): unbounded growth, and the version list would have to be rebuilt by replay.
- **Server-side diff endpoint:** the browser already holds both texts; a server route would only add a round trip.
- **Removing `PUT /content`:** the characterization tests and API users rely on it; routing it through the session was the smaller change.

## Consequences
- Stored content is always canonical Delta JSON ending in a newline, whatever form it was written in (plain text is converted on the way in).
- A document larger than the size cap (ADR 0007, decision 17) cannot be written through `PUT /content`: it is refused.
- The log lives in the same database as the documents, so it protects against a process crash, not against losing the database.
- Sessions are still per process (M6).
