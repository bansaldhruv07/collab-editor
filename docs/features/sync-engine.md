# Feature: the sync engine

The engine is a small, pure TypeScript library, `packages/sync-engine`. It decides how everyone's edits are
merged so that **all copies of the document end up identical**. It has no sockets, no database and no clock, so it can
be tested on its own with thousands of random scenarios.

---

## 1. What it is (plain English)

When two people type in the same document at the same moment, each person's screen changes immediately, and the
other person's change arrives a moment later. The sync engine is the set of rules for merging those changes so that
nobody's text is lost and everyone finally sees exactly the same document.

## 2. Why we need it: what breaks without it

Today's app (before this milestone) just forwards each person's change to the others. Here is a real result from the
Phase 0 audit, run against the real server. Both users start with `Hello`. Alice types ` Alice` at the end. Bob
types `Bob says: ` at the start, at the same instant:

```
Alice's screen: "Bob says: Hello Alice"
Bob's screen:   "Bob s Aliceays: Hello"      <- corrupted, and different from Alice's
```

Why? Alice's change means "insert ` Alice` **at position 5**". That is correct on *her* copy. On Bob's copy, `Bob says: `
has already been typed in front, so position 5 is now in the middle of `Bob s|ays:`. The change is applied at the wrong
place. Applied blindly to a different version of the text, a position stops meaning what its author meant.

> **Honest scope of that number.** The audit forced both edits to be simultaneous in 300 trials and 299 diverged. That is
> a worst case, not what typical users see. But once two copies diverge they stay different, and the next autosave writes
> one wrong copy over the database, so the failure is permanent and silent.

## 3. The core idea: operations and transformation

**Operation.** Instead of sending the whole text, send the *edit*. We use Quill's `Delta` format, a list of steps
read left to right:

| Step | Meaning | Example |
|---|---|---|
| `retain n` | keep the next `n` characters | `retain 5` |
| `insert "x"` | put text here | `insert " Alice"` |
| `delete n` | remove the next `n` characters | `delete 3` |

Alice's edit is `[retain 5, insert " Alice"]`. Bob's is `[insert "Bob says: "]`.

**Transformation (the "T" in OT).** When two edits were made *at the same time* against the same starting text, we
rewrite one of them so that it still means the same thing **after** the other has happened. Bob's edit adds 10
characters at the front, so Alice's `retain 5` must become `retain 15`.

```mermaid
flowchart TB
    S["Start: Hello"]
    A["Alice applies her edit<br/>Hello Alice"]
    B["Bob applies his edit<br/>Bob says: Hello"]
    F["Both converge:<br/>Bob says: Hello Alice"]
    S -->|"Alice: retain 5, insert ' Alice'"| A
    S -->|"Bob: insert 'Bob says: '"| B
    A -->|"Bob's edit rewritten for Alice:<br/>insert 'Bob says: ' (unchanged, it is at 0)"| F
    B -->|"Alice's edit rewritten for Bob:<br/>retain 15, insert ' Alice'"| F
```

That square is **one transform step**. Both routes reach the same text. Whenever two concurrent edits are
transformed against each other, the result must satisfy this "square closes" property. It is the rule the tests check.

**Ties.** What if both insert at exactly the same spot? Someone must go first, otherwise the two copies pick
different orders. The rule is fixed: **the person whose id sorts first goes first.** Going by arrival order instead
would be just as consistent, but when two people type at one spot their letters would mix, because each letter could
win or lose on its own. (A tab running an earlier release has no marked id, and with it the server's order decides.)
Where two people format the same characters, the edit the server received first wins.

## 4. Why a server decides the order (the sequencer)

Without a referee, every pair of users must transform against each other, and with N users the combinations explode
(this is the famous hard part of peer-to-peer OT). With one server we get a single timeline instead:

- The server numbers every accepted edit: **revision 1, 2, 3, ...**. The document "is at revision 7" means seven edits
  have been applied, in that order.
- A client sends each edit with the **revision it was based on** ("I made this when I had seen up to revision 4").
- The server transforms the edit against revisions 5, 6, 7 (everything the client had not seen), applies it as revision 8,
  and tells everyone.

So all the server ever does is transform one incoming edit against a straight list of already-ordered edits.

```mermaid
sequenceDiagram
    participant A as Alice (revision 0)
    participant S as Server
    participant B as Bob (revision 0)
    A->>S: op 1, based on revision 0: retain 5, insert " Alice"
    B->>S: op 1, based on revision 0: insert "Bob says: "
    Note over S: Alice arrived first, so she becomes revision 1
    S-->>A: revision 1 is yours (acknowledged)
    S-->>B: revision 1: retain 5, insert " Alice"
    Note over S: Bob's edit is based on revision 0 but the server is at 1.<br/>Transform Bob's edit against revision 1, then it becomes revision 2.
    S-->>B: revision 2 is yours (acknowledged)
    S-->>A: revision 2: insert "Bob says: " (the transformed version)
```

## 5. The client: three states

A client may only have **one edit in flight** at a time (sent, not yet acknowledged). While it waits, more typing
is collected in a **buffer**, merged into a single edit. This keeps the server's job simple and makes duplicates easy to spot.

```mermaid
stateDiagram-v2
    [*] --> Synced
    Synced --> AwaitingAck: user types, send the edit
    AwaitingAck --> AwaitingAckWithBuffer: user types again, put it in the buffer
    AwaitingAckWithBuffer --> AwaitingAckWithBuffer: user types again, merge into buffer
    AwaitingAckWithBuffer --> AwaitingAck: ack arrives, send the buffer
    AwaitingAck --> Synced: ack arrives
```

When someone else's edit arrives while we are waiting, the client transforms it past its own in-flight edit and its buffer
(the server already ordered the other person *first*), applies the result to the screen, and also rewrites its own pending
edits so they still make sense. The client's own edit comes back from the server as a normal revision; recognizing its own
`clientId + seq` is how it knows that it is an acknowledgement.

## 6. The rules, written down (the spec the tests enforce)

1. **Documents** are insert-only Deltas. **Edits** are Deltas made of `retain`, `insert`, `delete` (with optional formatting attributes).
2. **Revision.** The server's document has a revision `r` (the count of applied edits). `ServerOp = { revision, clientId, seq, delta }`.
3. **Client edit** = `{ clientId, seq, baseRevision, delta }`. `seq` starts at 1 and goes up by 1 per edit from one client.
4. **Server receive** (in this order). Anything that is not a well-formed edit message is answered with `malformed`; `receive` never throws.
   0. Size and safety limits (see "Hostile input" below).
   1. `seq` equals the last accepted seq of that client: **duplicate**, nothing is applied, report the original revision so it can be re-sent.
   2. `seq` below that: **stale**, ignored.
   3. `seq` above the next expected value: **gap**, rejected (the client lost an earlier edit and must resync).
   4. `baseRevision` greater than the server revision or negative: **invalid**.
   5. `baseRevision` older than the retained history window: **resync required** (send the full document).
   6. Transform the delta against every `ServerOp` after `baseRevision`, in order, where the already-ordered op wins formatting clashes and `goesFirst` orders inserts at the same spot.
   7. If the transformed edit does not fit the document (retains or deletes past its end): **invalid**.
   8. Otherwise apply it, add it to history as revision `r+1`, and report it.
5. **Client receive** of a server op with revision `n`:
   - `n` is not the next revision: if lower, ignore (duplicate); if higher, report a **gap** (catch up from the server).
   - Op carries our own `clientId` and the `seq` of our in-flight edit: it is our **ack**. Move to the next state, and send the buffer if there is one.
   - Otherwise transform it past in-flight and buffer, apply to the screen, advance the revision.
6. **Catch-up.** After a disconnect a client asks for all server ops after its revision. Because its own acknowledged
   edit is among them, a lost ack heals itself, **as long as the client is still inside the server's history window**.
   If it has fallen behind the window, it must reload the document from a snapshot; its unsent edits cannot be
   replayed and are lost (the product decision of what to tell the user is made in M3).
   If only its in-flight edit's *base* fell out of the window (the client is caught up, the server answered `resync-required`),
   `client.rebase()` resends the same edit (same `seq`) rewritten for the current revision. Whichever copy the server
   sees first is applied; the other is a duplicate.
7. **Memory bounds.** The server keeps only a window of recent history and a bounded table of per-client sequence numbers.

### Hostile input

Everything from the network is untrusted. Edits are rejected unless: object keys named `__proto__`, `constructor` or `prototype`
appear nowhere in attributes or embeds (they can change an object's prototype and made clients disagree in a reviewer's proof);
attribute values are simple (string, finite number, boolean, null); embeds are plain JSON no deeper than 8 levels;
an edit has at most 10,000 steps and 1,000,000 inserted characters; `retain`/`delete` are positive safe integers;
`clientId` is a string of 1 to 128 characters; `seq` and `baseRevision` are safe integers.
These limits are in `DEFAULT_LIMITS` and can be changed per server. The transport adds its own byte limit (M3).

### What "correct" means (the invariants)

- **Convergence:** once every message has been delivered, every client's document equals the server's document, byte for byte.
- **Idempotence:** delivering any message twice changes nothing. *(Tested: duplicate cases in unit tests and in the chaos fuzz.)*
- **No lost edits:** every accepted edit appears in the final text, except text another user deleted. *(Checked only by the hand-written intention cases; the fuzz asserts convergence, not preservation of every character.)*
- **Intention preservation** (checked with hand-written cases): an insert stays inside the word where it was typed;
  two overlapping deletes remove each character once; bold applied to a range stays on that range even if text is inserted inside it.

## 7. Where it is in the code

| Piece | File |
|---|---|
| Server side (history, dedupe, transform, apply) | `packages/sync-engine/src/server.ts` (`ServerDocument.receive`) |
| Client state machine | `packages/sync-engine/src/client.ts` (`SyncClient`) |
| Delta validation | `packages/sync-engine/src/delta.ts` |
| Shared message types | `packages/sync-engine/src/types.ts` |
| Invariant and fuzz tests | `packages/sync-engine/test/` |

## 8. Why this tool, and what we rejected

- **OT on `quill-delta`.** Quill already speaks Delta, and `quill-delta` ships a correct `transform` and `compose` for rich text with
  formatting. We do not invent the hard part; we add the *protocol* (ordering, revisions, dedupe, state machine) and prove it with tests.
- **CRDT (e.g. Yjs).** A CRDT merges edits without a central order by giving every character a unique id. It is excellent, and
  works offline and peer to peer. We rejected it as the primary approach because it would hide the algorithm behind a library and
  change the editor binding and storage. (ADR 0003.)
- **OT vs CRDT in simple terms.** OT *rewrites the edit* to fit the text. A CRDT *rewrites the text* so that edits always fit. OT needs one
  referee but keeps documents small; CRDTs need no referee but carry extra data for every character.

## 9. Trade-offs and limits

- One server is the single referee for a document. Scaling out requires routing each document to one sequencer (M6).
- One edit in flight per client means a slow link delays acks. Correctness holds as long as the client stays inside the
  history window; beyond it the client reloads and loses unsent edits (see catch-up above).
- A `clientId` must never be reused: a new client that reuses an old id restarts at `seq 1` and the server answers `stale`
  forever. Generate a fresh random id per page load. The transport should treat `stale` for an in-flight edit as an error.
- History is windowed: a client offline for longer than the window gets the whole document instead of a diff.
- Cursor and selection positions are *not* part of this engine yet; M3 transforms them with the same function.
- Undo and redo are not implemented. A correct per-user undo needs inverse operations transformed over later edits (decided in M4).

## 10. How I can test it myself

```bash
npm test -w @converge/sync-engine           # unit, intention-preservation and fuzz tests
npm run fuzz -w @converge/sync-engine       # large fuzz run (set FUZZ_RUNS to change the size)
```
Every fuzz failure prints its seed; to replay it, pass the seed to the test (see the test file header).
