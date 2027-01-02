# ADR 0007: Real-time protocol and session lifecycle

**Status:** accepted, amended 2027-01-03 (see the end) · **Date:** 2026-11-23 · **Builds on:** ADR 0003, 0005, 0006

## Context
The sync engine (ADR 0006) is pure: it decides how edits merge but knows nothing about sockets or databases. This decision is
how it is wired into the server and the browser, and what happens when networks and processes misbehave.

## Decisions

1. **One live session per open document, in server memory.** A `ServerDocument` is loaded from MongoDB when the first person joins and
   is saved and dropped later. Revision numbers only exist inside a session.
2. **Every session has a random `sessionId`, minted at load time.** Messages carry it. A client holding a revision from an older session
   is told to start over, because revision 5 of an old session means nothing in a new one. (Without this a server restart could make
   two different documents look identical at "revision 5" and silently diverge.)
3. **Events** (all go through the single `guarded` wrapper: validate, be in the room, have the role, and a per-connection rate limit):

   | Event | Direction | Meaning |
   |---|---|---|
   | `join-document` | client to server | Join. The server replies `sync:state` |
   | `sync:state` | server to client | Snapshot `{sessionId, revision, content, reason}`. `reason` is `join` (rejoined the live session: keep pending edits and catch up) or `stale-session` / `too-old` (start over) |
   | `sync:op` | client to server | One edit (the engine's `ClientOp`) |
   | `sync:ops` | server to **everyone in the room, sender included** | Accepted edits in revision order. The sender recognises its own edit as the acknowledgement |
   | `sync:catch-up` | client to server | "Send me everything after revision N" |
   | `sync:reject` | server to client | The edit was refused (`resync-required`, `malformed`, `gap`, ...) or ignorable (`stale`) |
   | `sync:html` | client to server | Rendered HTML for the version preview, accepted only for the exact current revision |

4. **No separate "ack" message** (repeats ADR 0006 decision 3): a lost acknowledgement is healed by the same catch-up path as any other missed edit.
5. **A session outlives its last member by 60 seconds.** Empty sessions are saved immediately (so nothing is lost if the process dies) but
   kept in memory, so someone whose connection blips returns to the *same* session and keeps their unsent edits. Found by the chaos tests:
   with immediate dropping, a lone editor on a flaky connection lost everything typed since the last acknowledgement.
6. **Reconnect flow:** the client re-joins; if the server answers `reason: "join"` with the same `sessionId`, the client keeps its pending edit,
   asks for missed edits, applies them, then resends its pending edit (or its rebased copy after `resync-required`).
   If the session is new, the client starts over from the snapshot and tells the user their unsent edits could not be kept.
7. **A version restore is an ordinary edit.** The server diffs the live text against the restored content and applies the difference through
   the session (`applyServerEdit`), so every connected editor sees it and the session's next save cannot undo it.
8. **Backpressure and limits.** A socket with more than 200 queued outgoing packets is disconnected rather than buffered without bound.
   Each connection gets a token-bucket rate limit (burst 100, 60/s; disconnected after 300 refused events). Messages over 1 MB close the connection.
9. **Awareness (cursors, typing) is best-effort.** It is throttled (one message per 60 ms per kind) and sent as Socket.IO *volatile* events, which
   are dropped while offline instead of queued. Queued ones were refused on reconnect and, because the page treated any refusal as fatal,
   replaced the editor with an error screen.
10. **Only `forbidden`, `not-found` and `unavailable` end an editing session.** `not-joined` and `invalid` are transient races; the sync session re-joins by itself.
11. **A `stale` rejection is ignored by the client.** It means the server saw an old edit of ours again (a late duplicate), which says nothing about the current one.
12. **A client id belongs to the user who first used it** (found by the independent review). The engine trusts `clientId`, so without this any
    member could send edits under someone else's id (corrupting that person's sequence numbers, replaying their acknowledgement) or under the
    server's own id. The server records the first user per id for the life of the session and answers anyone else with `sync:reject: forbidden-client`.
    The id `server` is reserved for restores.
13. **Joining is verified twice.** Access is checked, then the socket joins the session and the room, then access is checked again before any content is sent.
    Without the second check, someone revoked while the document was loading still received it. Each join has a ticket, so a `leave-document` that arrives
    while the join is still loading cancels it (otherwise the socket became a ghost member of a session).
14. **Presence is per socket.** Closing one of a user's two tabs no longer removes them from the list; trashing a document evicts every socket in the room.
15. **Saving.** Debounce 2 s, but never more than 10 s after the first unsaved edit (continuous typing used to postpone saving forever). A failed save keeps
    the request and retries after 5 s. SIGTERM/SIGINT flush every pending save before exiting. Saving does not re-check the last editor's role: the content
    is the session's, every edit in it was authorised when accepted, and the check used to throw away everyone's work if the last editor had just been removed.
16. **Lost messages without a dropped connection.** If an edit is not acknowledged within 8 s, the client fetches what it missed and sends the edit again
    (the server ignores a duplicate it already applied). If the server answers `not-joined` (it forgot the socket), the client re-joins, at most once a second.
17. **Size.** The engine caps the whole document (`maxDocumentLength`, default 5 million) and rejects growth past it with `too-large`. A *document* may have as many runs
    and as long a run as that cap (the per-edit limits of 10,000 ops and 1 million characters apply to edits only; before this, a stored document with more
    than 10,000 formatting runs was silently loaded as raw JSON text). A catch-up whose edits would exceed about 1 MB is answered with a snapshot instead.
18. **A refused connection is retried.** Socket.IO does not reconnect after the server's connection middleware refuses it. `Server unavailable` (database down)
    is temporary, so the client retries after 2 s; `Invalid token` is not retried.

## Rejected
- **Edits over REST (one HTTP request per edit):** loses ordering guarantees and adds latency; the socket already gives ordered delivery per connection.
- **A separate server-to-client ack:** one message type, one code path.
- **A session per socket:** a second tab or a reconnect would mean a second copy of the document and no shared revision order.
- **Dropping the session immediately when empty:** see decision 5.
- **A persistent operation log now:** that is milestone M4. Today a session is rebuilt from the last saved text, which is why a server restart discards unsent client edits.

## Consequences
- A server restart or a gap longer than 60 s gives a new session, and clients with unsent edits lose them (they are told). Fixing that needs the client to store its pending edit locally. *Done: see the amendment.*
- Sessions are per process. Two server instances cannot share a document; M6 introduces one-sequencer-per-document routing.
- While a session is idle, a REST content write goes to MongoDB but the next joiner is served the in-memory session. M4 must route or remove that REST route.
- A document over the size cap (possible only through that REST route, up to 10 MB) cannot be opened for editing; joiners see "unavailable".

## Amendment: keeping unsent work (2027-01-03)

Replaces the last sentence of decision 6, and the first consequence above.

19. **Unacknowledged work is copied to the device** (IndexedDB), with the document as the server had it. The copy is removed once the server has everything in it, and dropped after 30 days.
20. **A new session merges it.** The client first sends `sync:recover` with its old client id. The server answers with the number of the last edit it took from that id and retires the id, so a message still on its way cannot add the same text twice. The client transforms only the rest past what others did. If part of a large paste arrived, most of a long document was deleted, or the person can no longer edit, the work is offered as a copy instead of merged.
21. **The server remembers what each tab got in.** The operation log carries the client's sequence number, and the document stores the last one for its 200 most recent tabs (`appliedSeqs`, never sent to anyone). It is an added field: old documents need no migration.
22. **"Saved" means in the database.** `sync:state` carries `savedRevision`, `sync:saved` moves it forward, `sync:save-failed` reports a write that failed, and `sync:flush` asks for another attempt.

| Event | Direction | Meaning |
|---|---|---|
| `sync:saved` | server to room | Edits up to `revision` are in the database |
| `sync:save-failed` | server to room | Writing failed; it will be retried |
| `sync:flush` | client to server | "Write now" (writers only) |
| `sync:recover` | both ways | How far did this old client id get? (writers only) |

The section-lock events were removed: nothing acted on them.
