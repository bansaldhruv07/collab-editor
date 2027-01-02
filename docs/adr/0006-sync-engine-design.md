# ADR 0006: Sync engine design decisions

**Status:** accepted · **Date:** 2026-11-22 · **Builds on:** ADR 0003

## Decisions

1. **Pure package, `packages/sync-engine`.** No socket, database, clock or randomness imports. Identifiers (`clientId`) are
   passed in, so tests are deterministic. The only dependency is `quill-delta`.
2. **One edit in flight per client, plus a buffer** (three client states). Rejected: sending every keystroke as its own
   edit (the server would have to handle long chains of dependent edits and acks) and full pipelining (more states, same guarantees).
3. **The server broadcasts every accepted edit to every client, including the sender.** The sender recognises its own `clientId + seq`
   and treats it as the acknowledgement. Rejected: a separate "ack" message. One message type means a lost ack is healed by the
   same catch-up path as any other missed edit, and there is no second code path to get wrong.
4. **Deduplication by `clientId + seq`** with only the *latest* seq remembered per client (a client has at most one edit in flight, so
   older ones cannot legitimately repeat). The table is bounded; the *least recently active* clients are forgotten first (a test pins this).
   Trade-off: if a client is forgotten, a very late replay of its last edit would be applied again.
   Mitigation: the table holds 10,000 clients by default, and a returning client uses a new `clientId` per page load.
5. **Bounded history window** (default 1,000 edits). A client based on an older revision gets `resync-required` and reloads the
   document. Rejected: unbounded history (memory grows forever); persistent history is M4's job.
6. **Two rules for ties, both applied identically on server and client** (`ties.ts`). *Formatting* the same characters: the
   edit the server ordered first wins. *Inserting* at the same spot: the id that sorts first goes first, for ids that start
   with `~`; any other pair keeps the server's order. Server order alone (the first design) interleaved the letters of two
   people typing at one spot, because one person's second letter could lose to the other's first. The mark keeps a tab
   still running the earlier release, which knows only server order, in agreement with everyone else. A mutation sweep
   (`benchmarks/mutants.mjs`) checks that the suite notices when the two sides use different rules.
7. **Resend repeats the original bytes.** The client keeps what it first sent (`sent`) separately from the version adjusted for
   remote edits (`adjusted`). Sending the adjusted one with the old `baseRevision` double-transforms it. Found while reviewing the
   design against the spec, before any test existed, and locked in with a regression test.
8. **Document equality is canonical** (`fingerprint` sorts object keys). Delta `attributes` may be serialised in different key
   orders by different code paths; comparing raw JSON produced a false divergence in the very first fuzz run.
9. **Build with `tsup`** (esbuild) into ESM and CJS: the Vite client imports ESM, the CommonJS server requires CJS.
   Rejected: plain `tsc` twice (two configs to keep in sync), shipping `.ts` source (the server would need a loader in production).

10. **Never throw on network input.** `ServerDocument.receive(unknown)` validates shape, limits and fit, and answers with a
    typed rejection (`malformed`, `gap`, `invalid-base`, `invalid-delta`, `resync-required`). Added after an independent review proved
    that `__proto__` keys in attributes made clients disagree, that a 3,000-deep embed overflowed the stack, and that `receive(null)` threw.
11. **`rebase()`** for a client whose in-flight edit's base fell out of the history window (the review's proof showed the original
    resend would be refused forever). Safe because the server checks for duplicates before it checks the base revision.
12. **Copy on every boundary.** `quill-delta` keeps the array it is given, so inbound and outbound deltas are deep-copied; callers
    cannot mutate engine state afterwards.

## What is deliberately not here yet
Cursor transformation (M3), persistence and compaction of history (M4), undo/redo (M4 decides), multi-instance sequencing (M6).
