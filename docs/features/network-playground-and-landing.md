# Feature: network playground and landing page

## What it is (plain English)

`/playground` shows two editors, Alice and Bob, editing one document. You can make the network slow, lossy, duplicating or reordering, and take either person offline. A banner tells you whether both editors hold exactly the same text, and a log lists every message and what the server did with it ("accepted as revision 7, after transforming it past 1 edit it had not seen").

`/` is a public landing page: the pitch, a diagram, what the product does and a table of results copied from real runs.

## Why we need it (what breaks without it)

The convergence guarantee is the point of the project, but it normally lives in test output. Without this page nobody can see it, and the explanation of how it works is a document instead of something you can poke.

## How it works

```mermaid
flowchart LR
    A[Alice's Quill editor] <--> SA[SyncSession<br/>real browser code]
    B[Bob's Quill editor] <--> SB[SyncSession<br/>real browser code]
    SA <--> PS1[PlaygroundSocket]
    SB <--> PS2[PlaygroundSocket]
    PS1 <-->|SimulatedNetwork<br/>delay, loss, duplicate, reorder| SRV[PlaygroundServer<br/>ServerDocument from the engine]
    PS2 <-->|SimulatedNetwork| SRV
```

- Typing in an editor calls `SyncSession.edit`, which hands the edit to the engine's `SyncClient` and sends `sync:op` on the socket.
- The socket passes the message to `SimulatedNetwork.send`, which decides: lose it, deliver it twice, and how late (delay + jitter + an extra random delay when overtaking is on).
- `PlaygroundServer` runs the real `ServerDocument`, then sends the accepted edit to both people, through the same network.
- Taking someone offline disconnects their socket: messages in flight on the old connection are lost, the session keeps typed edits, and on reconnect it catches up and resends.

**Rules that keep it honest**

- Real engine, real `SyncSession`; only the transport is replaced.
- The verdict is computed from the engine's content, not the screen: converged only when nothing is on the wire, everyone is online, synced and at the server's revision, and the contents are identical. Otherwise settling, offline, or diverged.

## Where in the code

| Concern                                        | File                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| The network model                              | `client/collab-editor/src/playground/simulatedNetwork.js`                                                     |
| Socket, in-browser server, simulation, verdict | `client/collab-editor/src/playground/simulation.js`                                                           |
| The page and controls                          | `pages/PlaygroundPage.jsx`, `playground/PlaygroundEditor.jsx`, `styles/playground.css`                        |
| Landing page                                   | `pages/LandingPage.jsx`, `styles/landing.css`                                                                 |
| Sample document for new users                  | `data/sampleDocument.js`, button on the empty dashboard                                                       |
| Tests                                          | `playground/simulation.test.js`, `pages/LandingPage.test.jsx`, `data/sampleDocument.test.js`, `e2e/playground.spec.ts` |

## Why this design, and what we rejected

See [ADR 0010](../adr/0010-network-playground.md).

## Trade-offs and limits

- Harsher than a real WebSocket on purpose (loss, duplication, overtaking). It does not model bandwidth, the real server's limits, persistence or permissions.
- It runs in real time; at 45% loss it can take several seconds to settle.
- The landing page's demo GIF is a placeholder: recording one needs a human with a screen recorder.
- The numbers on the landing page are copied by hand from `docs/BENCHMARKS.md`; a test checks the key strings, but if the benchmark changes the page must be updated.

## How I can test it myself

```bash
npm test -w collab-editor -- playground LandingPage sampleDocument   # simulation incl. 25 chaos seeds
npm run e2e                                                          # the playground in a real browser
npm run dev   # then open http://localhost:5173/playground
```

By hand: press "Chaos", then "Type at the same instant" three times, then "Perfect" and watch the banner turn green.
