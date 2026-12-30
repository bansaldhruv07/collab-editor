# ADR 0003: Keep Quill, build server-authoritative OT on Quill Deltas

**Status:** accepted · **Date:** 2026-11-22

## Context
The audit found no sync algorithm: raw edits are relayed and documents diverge. The original brief described a
Monaco code editor, but the product is a Quill rich-text editor. The requirement is OT on `quill-delta`.

## Decision
Keep Quill. Implement **server-authoritative Operational Transformation** (OT) over Quill's `Delta` type, using
`quill-delta`'s `transform`/`compose`. The server assigns one total order (a revision number) per document;
clients keep an "in-flight" and a "buffered" operation (the classic 3-state client).

Rejected:
- **Monaco pivot**: a rewrite of the editor layer plus a code-execution attack surface, for a different product.
- **CRDT (Yjs/Automerge)**: excellent, but the interesting engineering here is explaining and proving the algorithm;
  Yjs would hide it behind a library. A CRDT comparison may be a stretch ADR later.
- **Peer-to-peer OT** (no central server): much harder to get right; we already have a server.

## Consequences
- Convergence is *testable*: property tests with N random clients must end byte-identical.
- Needs a single sequencer per document: shapes the multi-instance design in M6.
