# ADR 0004: Test strategy and safety

**Status:** accepted · **Date:** 2026-11-22

## Decision
- **Characterization tests first.** Before changing behavior, tests lock in what works today (32 tests at M0:
  auth, documents, trash, versions, notifications, socket relay/presence/save). Bugs found by the audit are **not**
  locked in; each gets a failing regression test in M1.
- **Throwaway database only.** Tests start `mongodb-memory-server`; `test/setup.ts` refuses any URI that is not
  `127.0.0.1`. The real `.env` is never read by tests (`.env.test` holds throwaway values).
- **Native `require` for server code in tests.** The server is CommonJS; loading it through Vite while helpers
  `import` models creates two copies and Mongoose throws `OverwriteModelError`.
- **Rate limits are env-configurable** (`RATE_LIMIT_API_MAX`, `RATE_LIMIT_AUTH_MAX`) with unchanged defaults
  (100 and 10 per 15 min) so tests can create many users. A test proves the override works.
- Pure engine tests (M2) use a seeded RNG and print the seed on failure.

## Consequences
First run downloads a ~100 MB `mongod` binary (cached afterwards). CI must allow that download.
