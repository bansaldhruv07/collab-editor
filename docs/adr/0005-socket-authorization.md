# ADR 0005: Socket authorization model

**Status:** accepted · **Date:** 2026-11-22 · **Fixes:** audit S1 (critical)

## Context
Socket events trusted any client-supplied `documentId`. Any registered user could join any document room, read
live edits, inject edits, overwrite the stored document, or even join `user:<id>` rooms and read someone's private
notifications. The REST API correctly returned 403 for the same actions.

## Decision
1. **Authenticate on connect** (unchanged: JWT, user must exist).
2. **Authorize on join.** `join-document` validates the id (24 hex characters only, which also blocks `user:*` room
   names), loads the document, and computes a role. Trashed documents count as "not found".
   Failures emit `doc-error { code, documentId }`.
3. **Every other event goes through one wrapper (`guarded` in `src/socket.ts`)** that (a) validates the payload with a zod
   schema, (b) requires the socket to currently be in that document's room, and (c) checks the role (`member`, `writer`, `owner`).
   Handlers cannot skip the check because it is not inside them.
4. **Membership is the cheap per-event proof; revocation removes it.** Checking the database on every keystroke event would
   be wasteful, so the room membership established at join is the proof, and permission changes **evict**:
   removing a collaborator (`evictUser`) or trashing a document (`evictEveryone`) removes sockets from the room immediately.
5. **Writes re-check the database.** The debounced save runs 2 s later, so it re-verifies the role when it fires.

## Rejected
- Query the database for every event: correct but multiplies load by the typing rate.
- Signed per-document tokens: more moving parts than eviction, and revocation would still need a deny-list.

## Consequences
- Roles are an enum in `src/access.ts`; M5 adds `viewer` by extending `Role` and `WRITE_ROLES`.
- Known limitation: two rapid `join-document` calls for different documents can resolve out of order. The M3 protocol
  replaces fire-and-forget joins with acknowledged ones.
