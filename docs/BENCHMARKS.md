# Benchmarks

Every number here comes from a real run; raw output is in [`benchmarks/results/`](../benchmarks/results/). Anything not
measured says **NOT MEASURED** and gives the command to produce it. Numbers are for the machine below and will differ on yours.

**Machine** (`benchmarks/results/machine.txt`): Windows 11 Home, 12th Gen Intel Core i5-12450H (8 cores / 12 threads), 7.6 GB RAM, Node v26.13.0.

---

## 1. Convergence: before vs after the sync engine

### Before (starting point of this project)

Measured in Phase 0 against the **real server**, with two real socket clients:

| Probe | Result |
|---|---|
| Start `Hello`; Alice appends ` Alice`, Bob prepends `Bob says: ` | Alice sees `Bob says: Hello Alice`, Bob sees `Bob s Aliceays: Hello` (diverged) |
| 300 random concurrent single-operation trials | **299 / 300 diverged** with the old raw relay; **0 / 300** when each side transformed first |

> **How to read this honestly.** Every one of those 300 trials *forces* both edits to happen at the same instant, which is the worst case.
> It shows the old algorithm is wrong, **not** how often real users would have hit it. Once copies diverge they stay different,
> and the next autosave stores one wrong copy.

A second, broader "before" model runs on every test pass: `packages/sync-engine/test/naive-baseline.test.ts` replays the old behavior
(apply the raw remote edit, no ordering, no transform) over random interleavings of 2 clients and 12 steps
(`benchmarks/results/naive-and-chaos-coverage.txt`):

| Model | Scenarios | Diverged |
|---|---|---|
| Naive broadcast (old behavior) | 300 | **240 (80.0%)** |

### After (sync engine, milestone M2)

The real `ServerDocument` and `SyncClient` run through a simulated network. A scenario passes only if, after every message is
delivered, **all clients and the server hold identical documents, every client is back to `synced`, and every client is at the
server's revision.** Documents contain formatted text, line breaks, headings and an image embed; edits are inserts (plain, formatted,
line breaks, embeds), deletes and format changes, 1 to 3 steps each.

| Run | What the network does | Scenarios | Clients | Steps | Diverged | Wall time | Raw output |
|---|---|---|---|---|---|---|---|
| Fuzz: reliable network | any delivery order | 20,000 | 2 to 5 | 1 to 80 | **0** | 60 s for the 3 fuzz tests together | `sync-engine-fuzz-20000.txt` |
| Fuzz: chaos network | also duplicates, reorders, drops (reconnect), history window of 2, 4, 12 or 1000 edits | 20,000 | 2 to 4 | 1 to 80 | **0** | (same run) | same file |
| Deterministic sweep | any delivery order | 40,000 | 2 to 5 | 1 to 80 | **0** | 135 s; slowest single scenario 234 ms | `sync-engine-sweep-40000.txt` |

**Is the chaos test really exercising the hard paths?** A separate check counts it: over 400 scenarios with a 3-edit history window and 4 clients,
the recovery code ran **742 rebases** (an edit resent against a fresh base) and **429 reloads** (a client fell off the end of history and
restarted from a snapshot), so the "converges anyway" result is not vacuous. (`naive-and-chaos-coverage.txt`)

**Is the test strong enough to trust?** `node benchmarks/mutants.mjs` applies one deliberate bug at a time and reruns the suite
(`benchmarks/results/mutants.txt`). **11 of 11 mutants were killed**, each by a named test:

| Deliberate bug | Killed by |
|---|---|
| Server tie-break flipped | convergence fuzz |
| Client does not adjust its buffer for remote edits | convergence fuzz |
| Rebase keeps the old base revision | chaos fuzz |
| History boundary off by one | chaos fuzz (and a deterministic boundary test) |
| Duplicate-seq check removed | unit test |
| Client table evicts oldest-seen instead of least-recently-active | unit test |
| Embed counted as length 0 in the fit check | unit test |
| `retain`/`delete` accept non-integers | unit test |
| Attributes allowed on a delete step | unit test |
| `__proto__` allowed in attributes | unit test |
| Server returns its stored edits without copying | unit test |

An independent review found that five of these would have **survived** the first version of the suite, along with a real bug
(`__proto__` in attributes made clients disagree). Both were fixed; see ADR 0006.

**What this does and does not show**
- Shows: ordering, transform, the client state machine, duplicate/reorder/loss recovery and history-window recovery converge for the edit types above.
- Does **not** show: other block formats (lists, tables, indents on specific lines), very large documents, real sockets or browsers,
  multi-process behavior, or that **no user text is lost** after a reload (a client that falls behind the history window drops its unsent edits).

### Method notes
- Timings are wall-clock on the machine above. **Do not trust a timing taken while the laptop slept**: two runs earlier in this project
  (17 and 55 minutes) were exactly the machine's Modern Standby windows (Windows event log, Kernel-Power events 506/507). The final runs were
  made with a keep-awake request and the log was checked afterwards.
- The deterministic sweep got slower than my first measurement (58 s) after the generator gained embeds, line breaks and larger documents.

### Reproduce
```bash
npm test -w @converge/sync-engine                          # 300 scenarios + unit + intention tests (a few seconds)
npm run fuzz -w @converge/sync-engine -- 20000             # large fuzz run
npm run sweep -w @converge/sync-engine -- ./sweep.log      # deterministic 40,000-scenario sweep
node benchmarks/mutants.mjs                                # mutation check: every deliberate bug must be caught
```
A failing fuzz run prints `seed=... clients=... steps=...`; replay it with `runScenario(seed, clients, steps)` from `packages/sync-engine/test/helpers.ts`.

---

## 2. Chaos over the real transport (milestone M3, S5)

Three users, each running the **browser client's real `SyncSession`** on a real `socket.io` connection to the **real server and MongoDB**, with a hostile network between them: random delay (which also reorders messages), duplication, message loss and connection cuts. A lost message is always paired with a cut connection, because TCP only loses data when the connection dies, and a message in flight when its connection dies is lost with it. Raw output: `benchmarks/results/chaos-real-transport.txt`. Test: `server/test/chaos.test.mts`.

| Scenario | Seed | Sync messages perturbed | Dropped (+cut) | Duplicated | Connection cuts | Result |
|---|---|---|---|---|---|---|
| 90 inserts, 3 users | 11 | 185 | 8 | 15 | 12 | converged, 90/90 inserts present exactly once |
| 90 inserts, 3 users | 22 | 208 | 8 | 26 | 14 | converged, 90/90 |
| 90 inserts, 3 users | 33 | 256 | 10 | 31 | 14 | converged, 90/90 |
| 90 inserts and deletes, 3 users | 44 | 241 | 7 | 28 | 10 | converged |
| 90 inserts and deletes, 3 users | 55 | 224 | 6 | 21 | 11 | converged |

"Passed" means all of: every editor and the server hold identical text; every inserted character appears exactly once; the database holds it; no editor was told its unsent edits were discarded; no editor was told to reload; and the chaos demonstrably fired (the test fails if there were no cuts or duplicates).

**Is it a strong test?** Disabling the client's "resend after reconnect" makes **all 6** chaos tests fail. Setting the server's session grace period to zero makes the lone-editor test fail. And it found two real bugs on its first runs (see below).

**What it does not show**
- The seed fixes the chaos *decisions*; real timing is not replayable exactly. A failure prints its seed and the chaos statistics, but may not reproduce identically.
- It does not cover a server restart, an outage longer than the 60 s session grace period, a client falling behind the history window, very large documents, or slow consumers.
- Three users and about 90 edits per run is a correctness check, not a capacity test.

**Bugs the chaos work found (both fixed, both with deterministic regression tests)**
1. When the last person left a document the server dropped the live session at once, so a *lone* editor whose connection blipped came back to a new session and their client had to discard every unsent edit. Sessions now stay in memory for 60 s after the last member leaves.
2. (From the browser tests, S4) Events buffered while offline were refused on reconnect and the page treated that as fatal.
3. A late duplicate of an already-acknowledged edit makes the server answer `stale`, and the client treated every rejection other than `resync-required` as fatal: it reloaded and discarded whatever the user had typed since. It now ignores `stale`. This surfaced as one intermittent failure in a chaos run; the deterministic unit test proves the bug and the fix, but I did not capture that single failing run's details, so I cannot prove it was the cause of that exact flake. Five consecutive clean runs (30 of 30 test passes) followed.

---

## 3. Latency, throughput, capacity

| Metric | Value |
|---|---|
| Operation propagation p50 / p95 / p99 | **NOT MEASURED** (milestone M6 load test) |
| Concurrent users per instance, bottleneck | **NOT MEASURED** (M6) |
| Memory per open document | **NOT MEASURED** (M6) |
| AI edit latency and cost | **NOT MEASURED** (M7, needs `GEMINI_API_KEY`) |

No performance claim should be made until a row here is filled with a real run.
