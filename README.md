# Converge

A real-time collaborative document editor. Several people type in the same document at once and everyone ends up with the same text, including after working offline.

Built with React, Quill, Node, Express, Socket.IO and MongoDB, with its own operational-transform sync engine written in TypeScript.

> Design decisions and their reasons are in [docs/adr](docs/adr).

## What it does

**Writing together**

- Live editing with other people's cursors and selections, presence avatars and typing indicators.
- Every edit is sent as you type. The header says **Saved** only once it is written to the database, and offers **Retry** if writing fails.
- Typing that has not reached the server is kept on your device. It survives a reload, a closed tab, a restart or an expired sign-in, and is merged when you next open the document. If it cannot be merged (you lost edit access, or most of the text was deleted meanwhile), you can save your version as a new document or download it. The app itself still needs the network to load.
- That copy holds the document's text, and stays on the device until it is sent, discarded or 30 days old, **even after you sign out**.
- People typing at the same spot get their words side by side, not mixed letter by letter.
- Undo takes back only your own changes.

**Formatting**

- Headings, lists, checklists, quotes, code blocks, inline code, links, alignment, indent and dividers.
- Type `/` to insert a block; select text for a small formatting bar. Focus mode can go full screen.
- Pictures: drop, paste or pick a PNG, JPEG, GIF or WebP file of up to 5 MB, then resize it and describe it for screen readers. Only people who can open the document can load its pictures.
- Tables, with rows and columns added and removed from a bar under the table. If two people change the shape at once, the server squares the table up for everyone. A cell holds one line of text or a picture.

**Documents**

- Templates, recycle bin (emptied after 30 days).
- Folders up to five levels deep, stars, recently opened and an archive. Folders and the archive organise your own documents; they change nothing for the people you share with.
- Search titles and text, matching parts of words, from the dashboard or from anywhere with the command palette.
- Outline of headings, focus mode, three page widths, word count and reading time.
- Export as plain text, Markdown, HTML or Quill Delta JSON.

**History**

- Automatic versions while you type (at most one every 5 minutes), named versions, a text comparison with the current document, and restore that keeps the replaced text.
- A live activity feed for each document: who edited it, named or restored a version, and added or changed people.

**Sharing**

- Owner, editor and viewer roles, enforced by the server on every request and socket message.
- Share links that expire and can be limited to a number of uses, plus an audit log for the owner.

**Try the sync engine without an account:** the public `/playground` page runs several editors over a simulated network with delay, loss, duplication and reordering.

## Architecture

```mermaid
graph LR
    subgraph Browser
        UI[React app] --> Quill
        Quill <--> Session[Sync client]
    end
    subgraph Server
        REST[Express REST API]
        WS[Socket.IO]
        Engine[Sync engine: one live session per open document]
    end
    DB[(MongoDB: documents, operation log, versions)]
    UI --> REST
    Session <--> WS
    WS --> Engine
    REST --> Engine
    Engine --> DB
    REST --> DB
```

Every change to a document's text goes through its live session, whether it comes from typing, a REST save or a restore. Accepted edits are written to an operation log first and folded into the document a couple of seconds later, so a server crash does not lose them. The reasoning is in [docs/adr](docs/adr).

## Layout

| Folder | Contents |
| --- | --- |
| `packages/sync-engine` | The operational-transform client and server, with no framework dependencies |
| `server` | Express and Socket.IO server; routes, models, and TypeScript sync code under `src/` |
| `client/collab-editor` | React app built with Vite |
| `e2e` | Playwright tests that drive real browsers against the whole stack |
| `docs` | Design decisions and notes |

## Running it

Needs Node.js 20 or later and a MongoDB (a local install, `docker compose up -d mongo`, or Atlas).

```bash
git clone https://github.com/bansaldhruv07/collab-editor.git && cd collab-editor
npm install
cp server/.env.example server/.env             # set JWT_SECRET and check MONGODB_URI
cp client/collab-editor/.env.example client/collab-editor/.env
npm run dev -w server                          # terminal 1: API and WebSocket on port 5000
npm run dev -w collab-editor                   # terminal 2: app on http://localhost:5173
```

| File | Variable | Purpose |
| --- | --- | --- |
| `server/.env` | `MONGODB_URI` | Database connection string |
| `server/.env` | `JWT_SECRET` | Signs sign-in tokens. Use a random 48-byte value and never commit it |
| `server/.env` | `CLIENT_URL` | The one browser origin allowed to call the server |
| `server/.env` | `PORT`, `NODE_ENV` | Port (default 5000) and mode |
| `server/.env` | `RATE_LIMIT_API_MAX` | API requests allowed per address in 15 minutes (default 600) |
| `server/.env` | `RATE_LIMIT_ASSET_MAX` | Picture downloads allowed per address in 15 minutes (default 3000), counted separately |
| `client/collab-editor/.env` | `VITE_API_URL` | REST base URL, ending in `/api` |
| `client/collab-editor/.env` | `VITE_SOCKET_URL` | WebSocket server URL |

### Upgrading an existing database

Versions used to be stored inside each document and now have their own collection. The server moves them when it starts, before accepting requests, and removes the old copy only after finding every version in the new place. **Back up the database before the first start.** A release from before this change will not show the moved versions.

Search now reads a plain-text copy of each document. The server fills it in at start-up for documents that do not have it, without changing when they were edited.

Uploaded pictures are stored in MongoDB, up to 200 MB per account, so the database grows with them and its backups include them. A picture is deleted when no document that used it is left; taking it out of the text does not free its space. Releases from before this change cannot show uploaded pictures, tables or dividers.

## Checks

```bash
npm run verify    # formatting, lint, types, unit and integration tests, build
npm run e2e       # browser tests (install once with: npx playwright install chromium)
```

Tests use a throwaway in-memory MongoDB and never touch your database.

## API

All routes except register and login need `Authorization: Bearer <token>`.

| Route | Purpose |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login` | Create an account, sign in |
| `GET`, `PUT`, `DELETE /api/users/me`; `PUT /api/users/me/password` | Your account |
| `GET /api/documents` (`view`, `folder`, `search`, `sort`, `page`, `limit` up to 100), `POST /api/documents` (`title`, `folderId`) | List, create |
| `GET /api/documents/home` | Dashboard counts, short lists and recent activity |
| `PUT`, `DELETE .../star`; `PATCH .../organize` (`folderId`, `archived`); `POST /api/documents/stars/import` | Stars, folder, archive |
| `GET`, `POST /api/folders`; `PATCH`, `DELETE /api/folders/:id` | Your folders |
| `GET /api/documents/:id`; `PATCH .../title`; `PUT .../content`; `POST .../duplicate` | One document |
| `DELETE /api/documents/:id`; `GET /api/documents/trash`; `POST .../restore`; `DELETE .../permanent` | Recycle bin |
| `POST /api/documents/:id/assets`; `PUT .../assets/:assetId`; `GET /api/assets/:assetId` | Upload a picture, use one in another document, load one |
| `GET`, `POST .../versions`; `GET`, `PATCH .../versions/:versionId`; `POST .../versions/:versionId/restore` | History |
| `GET`, `POST .../collaborators`; `PATCH`, `DELETE .../collaborators/:userId` | People |
| `GET`, `POST .../share-links`; `DELETE .../share-links/:linkId`; `POST /api/share-links/redeem` | Share links |
| `GET .../activity`, `GET .../audit` | What happened |
| `GET /api/notifications` and related | Notifications |

## Keyboard shortcuts

| Keys | Where | Action |
| --- | --- | --- |
| `Ctrl + K` | Anywhere | Command palette |
| `?` | Outside text fields | List of shortcuts |
| `/` | Dashboard | Search |
| `Ctrl + Shift + F` | Editor | Focus mode |
| `Ctrl + S` | Editor | Confirm that changes are saved |
| `Ctrl + B`, `Ctrl + I`, `Ctrl + U`, `Ctrl + Z`, `Ctrl + Shift + Z` | Editor | Bold, italic, underline, undo, redo |
| `Ctrl + Shift + X`, `Ctrl + E`, `Ctrl + Shift + K` | Editor | Strikethrough, inline code, link |
| `Ctrl + Alt + 0` to `3` | Editor | Normal text, heading 1 to 3 |
| `Ctrl + Shift + 7`, `8`, `9` | Editor | Numbered list, bulleted list, checklist |
| `Ctrl + [`, `Ctrl + ]` | Editor | Decrease or increase indent |
| `Ctrl + Shift + .`, `Ctrl + Alt + C` | Editor | Quote, code block |
| `/` | Editor, in the text | Insert a block |
| `Tab`, `Shift + Tab` | Editor, in a table | Next or previous cell |

On macOS, `Ctrl` is `Command`.
