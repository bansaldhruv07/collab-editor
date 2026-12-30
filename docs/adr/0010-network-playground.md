# ADR 0010: The network playground runs the real client and engine over a simulated transport

**Status:** accepted · **Date:** 2026-11-24 · **Builds on:** ADR 0006 (sync engine), ADR 0007 (protocol)

## Context

The sync engine's strongest claim is that editors converge whatever the network does. That claim lives in fuzz tests that a reader of the project never sees. A visitor should be able to break the network themselves and watch it hold, and the page should double as an explanation of what the engine is doing.

## Decisions

1. **Run the real code, simulate only the transport.** The playground uses the engine's `ServerDocument` and `SyncClient`, and the browser's real `SyncSession` (the class the real editor page uses). A `PlaygroundSocket` has the same shape as a Socket.IO socket (`on`, `off`, `emit`, `connected`), so `SyncSession` cannot tell the difference. A show-and-tell that used a separate toy implementation would prove nothing about the product.
2. **One in-browser server, no backend.** `PlaygroundServer` speaks the same protocol messages as the real server (`join-document`, `sync:op`, `sync:catch-up`, `sync:state`, `sync:ops`, `sync:reject`), on `ServerDocument`. The page therefore works on the public landing site without an account or a running API.
3. **Injectable time and randomness.** `SimulatedNetwork` takes `random`, `schedule` and `cancel`. Tests drive it with fake timers and a seeded random generator (25 seeds of loss, duplication and reordering all converge), and a failing seed can be replayed.
4. **The conditions are harsher than a browser gives you, and the page says so.** A real WebSocket keeps order and does not silently drop messages. Loss, duplication and overtaking are shown because they are what the engine is designed to survive, not because a browser WebSocket does them.
5. **The debug view is the log plus three numbers per person.** Each message is logged with its delay or its fate (lost, twice, lost because the connection was cut). The server logs "accepted as revision N, after transforming it past K edits it had not seen" (K is the revision gap, which is exactly the number of concurrent edits). Each editor shows the revision it has seen and the engine's state. A banner says converged, settling, offline or **diverged**; if the editors ever differ once everything is quiet, the page says so instead of hiding it. A test corrupts the server's copy on purpose to prove the banner can say it.
6. **`SyncSession` got two small additions** for this: an optional `ackTimeoutMs` (the playground waits 2.5 s, not 8 s, before resending) and a read-only `debug` getter (revision and engine state). Behavior for the real page is unchanged.

## Rejected

- **A server-backed playground** (two real sockets to the real server): more realistic, but needs an account, a database and a running server for a public demo, and cannot cause loss or reordering without proxying the socket.
- **A hand-written animation:** looks good, proves nothing.
- **Virtual time in the page** (fast-forward): useful for tests, confusing for a person watching; the page uses real time.

## Consequences

- The playground is only as honest as its transport model: it does not model bandwidth, TCP, or the real server's per-socket rate limits, persistence or roles. It shows ordering, transform and recovery, nothing else.
- Chaos at 45% loss can take several seconds to settle (resend after 2.5 s, repeated); the page shows "on the wire" counts so a viewer can see it working rather than stuck.
