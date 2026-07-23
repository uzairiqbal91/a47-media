# Task 5 — isolated effect executor and Vercel OIDC boundary

## Delivered

- Installed the reviewed versions `@vercel/oidc@3.8.0` and `jose@6.2.4` with
  exact, non-range package declarations.
- Added a strict, versioned and size-bounded command/response protocol. The
  command accepts no actor or workspace identity from the caller.
- Added a control-plane client which:
  - requests a custom-audience Vercel OIDC token;
  - sends the same token in `Authorization` and
    `x-vercel-trusted-oidc-idp-token`;
  - accepts only an HTTPS origin-only executor URL and rejects credentials,
    redirects, IP literals, single-label hosts, private suffixes, paths,
    queries, and fragments;
  - uses the registered tool timeout unless a bounded explicit override is
    supplied;
  - bounds and schema-validates JSON responses without exposing token,
    request, or executor details in errors.
- Added strict executor OIDC verification using Vercel's global JWKS, RS256,
  exact team issuer, custom audience, exact control-plane subject, project ID,
  environment, required timestamps/claims, and the
  `agent-effect-executor` deployment role. Duplicate/coalesced or mismatched
  authentication headers fail closed.
- Added the executor command path which derives actor/workspace from the
  persisted task, requires the task to remain running and uncancelled,
  reauthorizes the human actor with onboarding required, reapplies the
  registry tool policy, validates tool/version/class/operation/input, enforces
  approval identity/hash/expiry/credit limits, recomputes the canonical
  argument hash, and claims the durable effect ledger before handler dispatch.
  Existing active claims return `EFFECT_BUSY`; the executor never performs a
  blind reclaim.
- Added authenticated command and health routes. The health response contains
  only deployment role, protocol version, and build identifier.
- Kept the implementation as a second Next.js deployment boundary and did not
  add `experimentalServices`.

## RED evidence

The initial focused run failed before the boundary modules existed:

```text
Test Files  3 failed (3)
Tests       no tests executed because the new imports could not resolve
```

Subsequent review tests were also written red before their fixes:

- canonical argument-hash tampering initially resolved instead of rejecting;
- a currently claimed ledger row initially surfaced
  `LEDGER_UNAVAILABLE` instead of the stable `EFFECT_BUSY` response;
- the client initially used a hard-coded 15-second timeout instead of the
  registry timeout;
- a misleading `text/application/jsonfake` content type was initially
  accepted.

## GREEN evidence

Final focused verification after the last production edit:

```text
npm run test:run -- \
  src/lib/agent/effects/__tests__/oidc.test.ts \
  src/lib/agent/effects/__tests__/client.test.ts \
  src/app/api/internal/agent-effects/__tests__/route.test.ts

Test Files  3 passed (3)
Tests       57 passed (57)
```

The suite covers malformed and oversized commands, unsupported protocol/tool
versions, forged actor/workspace fields, missing/malformed/duplicate OIDC
headers, expired and incorrect claims, wrong deployment roles, unsafe
executor URLs and redirects, bounded timeouts/responses, disabled tools,
cancelled tasks, authorization/onboarding failures, stale or mismatched
approvals, overspend, hash mismatch, database/ledger failures, active claims,
successful dispatch/replay, health output, and error redaction.

## Repository verification

Completed before the final two client regression tests:

```text
npm run test:run -- src/lib/agent __tests__/lib/agent \
  src/app/api/internal/agent-effects
Test Files  37 passed (37)
Tests       536 passed (536)

npm run test:run
Test Files  269 passed | 7 skipped
Tests       2500 passed | 186 todo

npm run test:integration
Test Files  5 passed (5)
Tests       138 passed (138)

NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=local-build-placeholder npm run build
Result: success; both internal effect routes are present in the route manifest.

npm ls @vercel/oidc jose --depth=0
@vercel/oidc@3.8.0
jose@6.2.4
```

`npx tsc --noEmit --pretty false` reports only the eight documented
pre-existing test errors: three `PoolClient.processID` properties, two
research-topic mock tuples, and three X access-token fixtures. It reports no
Task 5 production or test error.

The first build attempt reached page-data collection and failed only because
the local shell lacked `NEXT_PUBLIC_SUPABASE_URL`; the build with explicit
local placeholders succeeded. Prebuild also emitted the repository's expected
local manifest-fetch fallback warnings without `GITHUB_TOKEN`.

## Integration note

The executor now uses the service-role-only
`claim_agent_effect_operation_command` RPC for the parent effect and each
child operation. The RPC locks task, parent, and child in one order; keeps a
stable owner across commands; rotates tokens only during an eligible
operation handoff; returns no control-plane token while observing active,
submitted, or terminal work; rejects cancellation and stale tokens; and
marks expired post-contact work indeterminate. The parent reaches `succeeded`
only through `finalize_agent_effect_command`, after every required operation
is durably succeeded.

Task 6 handlers must persist every operation transition through the fenced
ledger APIs and explicitly finalize the parent. The executor treats handler
return values as untrusted and builds its response only from the
post-dispatch database observation.

## Reviewer follow-up

The review-fix commit binds every authorization and success decision to
durable state:

- The executor re-observes the operation ledger after handler dispatch.
  Missing transitions, inconsistent states, hashes, or provider external IDs
  return `EFFECT_RECONCILIATION_REQUIRED`; handler-returned state and results
  cannot manufacture success.
- Approval-gated commands require a current-action resolver. The executor
  reloads `decided_by`, action type, canonical resource versions, platform,
  account, action payload, and current quote; enforces separation of duties;
  and compares the canonical action hash and every bound field exactly. Until
  Tasks 7/8 register production resolvers, approval-required tools fail
  closed with `APPROVAL_ACTION_UNAVAILABLE`.
- Initial claims, reclaims, submission begins, and child begins require a
  running, uncancelled task. Observing already-submitted or terminal work
  remains safe during cancellation.
- OIDC verification now requires `nbf` while honoring the token's actual
  `exp`; the former independent ten-minute age cap is gone.
- Non-2xx executor responses must be bounded, versioned, schema-valid error
  envelopes. The client raises a typed safe error carrying the stable code,
  status, error ID, and retry semantics.
- Nonblank tool-call IDs retain their exact bytes. Executor host checks
  normalize trailing dots and require either an explicit exact allowlist
  entry or a trusted Vercel hostname. Disabled tools remain a 403 while
  malformed or unavailable policy state returns 503.
- Database types were regenerated from the migrated schema through Postgres
  Meta. The checked-in type diff contains only the two new service RPCs and
  exposes no private runtime schema.

### Follow-up RED evidence

Reviewer regressions were first observed failing for:

- missing `nbf`, an unexpired 11-minute-old OIDC token, exact tool-call ID
  preservation, trailing-dot/private executor hosts, unapproved public hosts,
  typed protocol errors, and policy error classification;
- absent handler transitions, forged handler results, missing current-action
  resolvers, self-approval, and changed approval-bound action state;
- missing atomic command-claim and explicit parent-finalization adapters; and
- submitted observations without a provider external ID.

### Follow-up GREEN evidence

```text
Focused Task 3–5 unit regressions
Test Files  5 passed (5)
Tests       260 passed (260)

Agent and internal-effect unit surface
Test Files  37 passed (37)
Tests       564 passed (564)

Real-Postgres effect-ledger integration
Tests       24 passed (24)

Full integration suite
Test Files  5 passed (5)
Tests       147 passed (147)

Full unit suite
Test Files  269 passed | 7 skipped
Tests       2528 passed | 186 todo

Production build with local public Supabase placeholders
Result      success
```

The real-Postgres cases cover nine sequential operations plus explicit parent
finalization, duplicate claim observation without token disclosure, stale
parent and child fences, cancellation before and after partial work,
Stop-vs-claim and Stop-vs-child-begin races, safe submitted observation during
cancellation, and expired post-contact indeterminate recovery.

`npx tsc --noEmit --pretty false` still exits with only the same eight
documented pre-existing test errors: three `PoolClient.processID` properties,
two research-topic mock tuples, and three X access-token fixtures. There are
no changed-file TypeScript errors. `git diff --check` is clean, and
`experimentalServices` is absent.

## Second reviewer follow-up

The second review closes the remaining persistence and completion-control
gaps:

- `safe_result` writes now cross one durable projection boundary before any
  RPC. The projection accepts only plain finite JSON objects, bounds depth,
  collection sizes, keys, strings, and the final UTF-8 representation, rejects
  secret-bearing key names and non-JSON values, and deep-copies accepted data.
  It is applied to parent transitions, child transitions, and explicit parent
  finalization. SQL independently rejects parent and child `safe_result`
  values over 32 KiB.
- Handler context exposes separate operation and final-result projectors. The
  final projector first validates the registered output contract, rejects an
  unsafe/oversized value, applies `renderSafeResult`, validates the rendered
  value again, and returns the durable projection. The production Postgres
  ledger also projects every result itself, so a handler cannot bypass the
  boundary by passing raw provider output to a ledger method.
- The exact ordered registry operation plan is persisted in the private
  `agent_runtime.effects.operation_plan` column by the first atomic command
  claim. Every later claim compares the full plan and reports a durable
  determinism violation on mismatch. The caller-supplied predecessor list
  must be the exact prefix of that plan.
- `finalize_agent_effect_command` no longer accepts operation keys. It locks
  task, parent, then children; reads the stored plan; and succeeds only when
  every planned child exists and is succeeded and no unplanned child exists.
  The executor also treats a succeeded parent observed on a non-final
  operation command as reconciliation-required.
- Approval creation and decision now preserve exact nonblank tool-call ID
  bytes and share the command contract's 256-character maximum.

The operation plan stays in the private schema and is removed from every RPC
response. Public database types were regenerated from the freshly migrated
integration database through a temporary Postgres Meta instance. Only the
public RPC signatures changed: command claim gained required
`p_operation_plan`, and finalization lost caller-controlled
`p_required_operation_keys`.

### Second follow-up RED evidence

Before the fixes, the focused run had six failures:

- secret-bearing, non-JSON, and oversized operation results reached database
  I/O;
- parent finalization still required caller-supplied operation keys;
- approval IDs were trimmed and capped at 200; and
- a succeeded nine-operation parent was accepted from the first `prepare`
  command.

The real-Postgres run had two failures: a single succeeded `prepare` child
could finalize a nine-operation parent by passing `['prepare']`, and a 33-KiB
child result was persisted.

### Second follow-up GREEN evidence

```text
Focused Task 3–5 unit regressions
Test Files  6 passed (6)
Tests       279 passed (279)

Agent and internal-effect unit surface
Test Files  37 passed (37)
Tests       574 passed (574)

Real-Postgres effect-ledger integration
Test Files  1 passed (1)
Tests       27 passed (27)

Full integration suite
Test Files  5 passed (5)
Tests       150 passed (150)

Full unit suite
Test Files  269 passed | 7 skipped
Tests       2538 passed | 186 todo

Production build with local public Supabase placeholders
Result      success
```

The real-Postgres suite now proves that a partial plan cannot finalize, a
changed ordered plan is a determinism failure, the exact complete nine-step
plan can finalize, oversized parent and child results fail in SQL, and all
previous fencing, cancellation, race, and indeterminate-outcome guarantees
remain intact.

`npx tsc --noEmit --pretty false` again reports only the same eight documented
pre-existing test errors and no changed-file error. `git diff --check` is
clean, `agent_runtime` remains absent from generated public types, and
`experimentalServices` remains absent.
