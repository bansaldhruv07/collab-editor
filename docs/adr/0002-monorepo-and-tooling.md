# ADR 0002: npm workspaces, shared tooling, and what we deliberately did not add

**Status:** accepted · **Date:** 2026-11-22

## Context
The repo had two unrelated installs (server, client) and no shared code. The sync engine must be used by both
the CommonJS server and the Vite client, and everything needs one lint/format/test standard.

## Decision
- **npm workspaces** (`packages/*`, `server`, `client/collab-editor`) with one root lockfile.
  Rejected: pnpm/yarn (extra tool to install for a reviewer), Turborepo/Nx (overkill for three packages),
  copying the engine into both apps (guaranteed drift, the exact bug class we are fixing).
- **Vitest** for tests (TypeScript and ESM work out of the box, same runner for fast-check property tests and
  server integration tests). Rejected: Jest (needs transforms for TS/ESM), `node --test` (weaker watch/coverage).
- **One root ESLint flat config + Prettier**, `.gitattributes` forcing LF so Windows and CI agree.
- **TypeScript strict** for all new server code and the engine. Old JS is migrated only when touched
  (`allowJs`, `checkJs: false`).
- **React Compiler lint rules are warnings, not errors.** The compiler is not enabled in this app, and
  `EditorPage` is rewritten in M3/M9. They stay visible (38 warnings at M0) but do not block.
- **Tailwind and Radix are NOT added.** The UI already uses CSS variables as design tokens. Adding Tailwind means
  rewriting every component for no user-visible gain. Radix may be added in M9 for dialog/menu accessibility if a
  hand-rolled version proves worse.

## Consequences
- Deployment: Vercel must install from the repo root (workspaces). Root directory settings are the owner's to verify.
- `npm run verify` is the single gate: format, lint, typecheck, test, build.
