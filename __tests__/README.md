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

### test-009 — real-Supabase integration tests

We have ZERO end-to-end tests that talk to an actual Postgres instance.
Every "Supabase client" in this suite is a `vi.fn()` chain. That means:

- RLS policies and DB triggers are NOT exercised here. RLS is verified via
  manual probes and SQL inspection during migration review (see commits
  `4147ed56` / `fcec377a` for the B1/B5 hardening passes).
- The CAS predicates in `editorial-guideline-saver` / `-approve` are
  verified at the SQL builder level (we assert `.eq('version', X).eq('is_current', true)`
  is the predicate that gets emitted) but not against a real concurrent
  writer.
- The `client_workspaces` version-bump trigger column-list (see
  `supabase/migrations/20260512_skip_version_bump_on_sample_inputs_only.sql`)
  is tested by reading the migration file, NOT by exercising it.

When to invest: once we get burned by a regression that a mocked test
couldn't have caught (a trigger change, an RLS policy drift, a real PG-side
constraint violation), spin up either `supabase start` in CI or a
testcontainers-backed integration job. Until then the deferral is
deliberate — the cost of seeded fixtures + a real-DB CI lane is
non-trivial for the current bug-find ratio.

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
