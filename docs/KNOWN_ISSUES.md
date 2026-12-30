# Known issues and limitations

Kept honest on purpose. Updated at every milestone; finalized in M10.

| Area | Issue | Impact | Planned |
|---|---|---|---|
| Sync | The editor uses the OT engine and 5 real-browser tests pass, but formatting races, version restore, the reload safety net and long outages have no browser test yet | Unknown UI-level bugs | M9 (more e2e) |
| Sync engine | The fuzz now covers newlines, headings, embeds, duplicate/reordered/dropped messages and tiny history windows, but not: lists/tables/indent attributes on specific lines, very large documents, or real sockets/browsers | Coverage gap | M3 (Playwright), M6 (load test) |
| Sync engine | A client that falls behind the history window must reload and its **unsent edits are lost** | Possible user-visible loss after a long offline period | M3 decides the offline UX (queue, diff-and-reapply, or warn) |
| Tooling (laptop) | Long test runs can report absurd durations (a 20,000-scenario fuzz showed 17 and 55 minutes) because **the dev laptop entered Modern Standby mid-run**; the Windows event log (Kernel-Power events 506/507) shows the sleep windows matching the slow runs. Not an engine problem. | Wall-clock timings and test timeouts are meaningless across a sleep | Keep the machine awake for benchmark runs and check the standby log afterwards (see BENCHMARKS.md, method) |
| Server | Single process: presence, save timers and rate-limit counters live in memory | Cannot run two instances | M6 |
| Server | After a hard crash (`kill -9`, power cut) edits accepted in the last ~200 ms are lost; a graceful stop (SIGTERM) loses nothing. The log lives in the same database as the documents | Up to ~200 ms of typing; a lost database needs backups | design choice, see ADR 0008; revisit with M6 numbers |
| Server | `.env` is still read by `dotenv` even in tests (variables set by the test harness win, so nothing leaks in) | None in practice | M6 (central config) |
| Client | Unload save uses `fetch keepalive`, which browsers cap at ~64 KB | Very large documents may not save on tab close | M4 |
| Client | 38 React-Compiler advisory lint warnings (state set in effects, etc.) | Style/perf, not bugs | M3/M9 as pages are rewritten |
| Dependencies | `quill` advisory "XSS via HTML export" (low). The app never calls Quill's HTML-export API | Not reachable here | Revisit on Quill update |
| Auth | JWT lives 7 days in `localStorage`, no refresh/revocation | Stolen token stays valid | M10 (M5 added roles and rate limits, not token revocation) |
| Version restore | After a restore, the open editor may not refresh (unverified in a browser) | Possible stale text | M4 |
| Platform | Docker and Redis are not installed on the dev machine: `docker-compose.yml` is UNVERIFIED | | run yourself |
| Client | After a reconnect following a half-open network, the first retry can take up to the 8 s connect timeout before the next attempt, so "back online" may take ~10 s | Slower recovery on bad networks | tune with real-world data |
| Client | Closing or reloading the tab while offline loses the unsent edits (a warning is shown, but nothing is stored locally) | Possible data loss | store the pending edit in IndexedDB (M4/M9) |
| Client | The `doc-error` codes `not-joined` and `invalid` are now ignored by the page (the sync session re-joins), so a persistent join failure would show as "Connecting..." rather than an error | Confusing state | add a retry limit and message |
| Server | An empty session is kept 60 s, then dropped; a client returning after that (or after a server restart) gets a new session and its unsent edits are discarded, with a notice | Possible loss of edits typed during a long outage | store the pending edit client-side (IndexedDB), M4/M9 |
| Tests | The real-transport chaos test is timing-dependent: a seed fixes the chaos decisions, not the real scheduling, so a failure may not reproduce exactly | Possible flakiness | keep the stats in the failure message; rerun with the printed seed |
| Server | The first `sync:state` is not backpressure-checked (only live broadcasts are) | A very slow client could receive a large snapshot into a long buffer | M6 |
| Client | The 8 s acknowledgement timer assumes the server answers within 8 s even when busy; a slow server causes a duplicate send (harmless: the server drops it) and an extra catch-up | Extra traffic under overload | tune with load numbers (M6) |
| Client | After the server refuses the connection with `Server unavailable` the client retries once per 2 s, forever, without backoff | Mild load during a long database outage | add backoff (M6) |
| Tests | The chaos test perturbs edits, acknowledgements and catch-up but never the join and snapshot messages, and uses a no-op `onRemote` | Join-time races are only covered by targeted tests | M6 |
| Tests | `transportLimits` checks the 1 MB message cap with ASCII only; the limit is in bytes, so multi-byte text hits it sooner | Gap in a boundary test | M6 |
| Server | A document over the size cap (5 million) or with unusable stored content cannot be written through `PUT /content` (refused) and, if it exists already, cannot be opened for editing | Very large pasted-in documents | M6 |
| Server | A session still in its 60 s grace period can flush a few more log rows after the document was permanently deleted | A few orphan log rows | add a "deleted" check when flushing (M6) |
| Server | Several instances would each hold their own session and numbering for a document; the log's unique `(documentId, seq)` index makes the clash visible but does not solve it | Single process only | M6 |
| Client | Version history has component tests (mocked service) but no browser test; restore from the panel is not exercised in a real browser | UI-level bugs possible | M9 |
| Client | The diff compares text only; a formatting-only change shows as no change, and only version-vs-current is supported | Limited comparison | M9 |
| Server | Removing a person does not revoke the invite links they used; they can come back through the same link | Access can return after removal | owner revokes the link (dialog lists active links); consider recording who used which link (M9) |
| Server | Share links always need an account: no anonymous "anyone with the link" access, no commenter role | Product scope | decide in M9 |
| Server | The audit write is best effort (a failed write is logged, the action still happens) and the log has no retention limit besides the document's life | A rare gap in the log | M10 |
| Server | Per-IP limits (login, redeem, API) count the proxy's address when run behind a reverse proxy, until `trust proxy` is configured | Shared budget in production | M10 (deployment) |
| Tests | The real-browser undo test failed once in a full e2e run while the machine was busy with other work, and passed alone and in the final full run; likely load-sensitive (Quill merges typing within 1 s) | Possible flake | rerun; watch it in CI |
| Server | A viewer's edit already past the guard when the owner downgrades them in the same instant could still be applied (the check runs when the event arrives) | Microsecond window | accepted; the next edit is refused |
| Client | Dashboard views (Mine, Shared with me, Starred) and sort filter only the documents on the loaded page (up to 60); with more than that, matches on other pages do not show | Incomplete filtered views for large libraries | server-side filters (M10 or later) |
| Client | Starred documents are remembered per browser (localStorage), not per account | Stars do not follow you to another device | store on the server (later) |
| Client | Mobile Lighthouse performance is 69 (landing) and 71 (playground): total blocking time 1,120 and 730 ms under the default throttle. The dashboard and editor pages (login required) were NOT MEASURED | Slow first load on weak phones | split the app shell and defer the API and socket code (M10) |
| Client | No screen-reader or full keyboard-only test of the dashboard, editor and share dialog (the new components have labels and roles; public pages score 100 in Lighthouse accessibility) | Possible accessibility gaps | M10 |
| Client | No PDF export (Markdown, HTML, text and JSON exist) and no anchored comment threads | M9 items not built | decide in M10 |
| Client | Landing page results are copied by hand from `docs/BENCHMARKS.md`; a test checks the key strings but a changed benchmark needs a manual update | Possible stale numbers | M10 |
