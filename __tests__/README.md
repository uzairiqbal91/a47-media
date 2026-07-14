# `__tests__/` — testing notes

Vitest-driven unit + component tests. Run with `npm test` (or `npx vitest`).

## What's here

- `lib/` — pure-helper tests (validators, schema parsers, mark/transition tables,
  saver/approve logic with mocked `SupabaseClient`s).
- `components/clients/` — RTL component tests against the editorial-guideline
  editor and supporting UI.
- `api/` — route-handler tests using mocked Supabase + service clients to
  cover authn/authz envelopes, status discriminators, and audit-row writes.

The mocked-Supabase pattern is the dominant style throughout. Most tests
construct a small `vi.fn()` chain that mirrors PostgREST builder semantics
(`.eq().eq().maybeSingle()` etc.) and asserts on the recorded calls.

## Deferred coverage — known gaps

These were called out during the B7 review (residuals `test-009`,
`test-010`). They are NOT bugs; they are conscious deferrals so we don't
front-load infrastructure work that the project hasn't yet outgrown.

### ~~test-009 — real-Supabase integration tests~~ — **CLOSED, July 2026**

There is now a real-Postgres suite: **`npm run test:integration`**
(`vitest.integration.config.ts` + `__tests__/integration/`). It builds a
scratch database from `supabase/baseline/` — a verified `pg_dump` of
production — on every run, and connects as `anon`, `authenticated` and
`service_role` the way PostgREST does, setting the same
`request.jwt.claims` GUC that `auth.uid()` reads.

It exists because a mock will happily prove a broken CAS correct. This repo
shipped `SET status='processing' WHERE status='processing'` — both racers
matched, and the mock said it was fine.

Two things it deliberately proves about *itself*, so it cannot become
theatre:

- **A no-op CAS claims twice.** The suite runs the broken predicate and
  asserts both racers win. If that test ever goes green, the concurrency
  test above it means nothing.
- **`REVOKE EXECUTE … FROM PUBLIC` does not lock a function down on this
  project.** The dump's `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` grants
  `EXECUTE` to `anon`/`authenticated` at `CREATE FUNCTION` time, so the
  harness *connects as `postgres`* — otherwise those grants never attach, the
  security tests all pass, and they are lying: in production the functions
  stay open. There is a standing assertion that all 19 production
  `SECURITY DEFINER` functions are un-executable as `anon`/`authenticated`.

Verified red-on-break: adding a permissive `USING (true)` policy to
`content_outputs` turns the cross-tenant test red.

What it has already caught that no mock could: `runs.status` has **no CHECK
constraint** (a typo'd status persists silently), `workspace_cost_ledger`
denies `anon` at the *grant* rather than the policy, and `runs` requires
`lens_version_id` + `format_spec_id` that every mocked test omits.

Still true: DB triggers are not yet exercised (e.g. the `client_workspaces`
version-bump column-list). That is now a small addition to an existing lane
rather than a new lane.

### test-010 — shared fixtures duplicated across files

Several test files build similar mock-row objects (a "current draft
editorial-guideline version", a "staff user", a "non-staff user"). They
are intentionally copy-pasted today rather than extracted into a shared
fixtures module:

- Reading the test file should be self-contained — no jumping to a
  fixtures file to understand the test's setup.
- The fixtures are SMALL (5-15 lines each). The duplication tax is
  measured at "find/replace across 8 files when a column is added" —
  which has not yet been a hot path.

When to extract: when a column rename or shape change forces a sweep of
>3 fixture sites, or when a new contributor reports the duplication is
making the suite harder to learn. Keep the fixtures-module scope narrow
(one shared types-and-builders file, NOT a fixture factory framework).
