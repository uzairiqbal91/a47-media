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

## Third reviewer follow-up

The third review closes the child-checkpoint and handler-authority gaps:

- Every registered operation now has a strict, bounded checkpoint contract
  keyed exactly and in the same order as `operationKeys`. Registration fails
  closed if those inventories diverge. Tests exercise the exact contract for
  every operation and the complete Task 6 pipeline shapes, including
  `prepare: { runId }`; provider fields and final-output envelopes are rejected.
- Non-final replay and fresh completion render only the child operation's
  registered checkpoint. The final tool output contract is used only when the
  command is the final planned operation and the parent effect is durably
  `succeeded`.
- A succeeded final child with a still-claimed parent is now reconciliation
  required on both replay and post-handler observation. The handler must call
  explicit parent finalization after settling the final child.
- Handler context no longer exposes the raw ledger, either claim token, or
  generic result projectors. It exposes tokenless current-effect/current-child
  metadata plus a frozen, operation-scoped facade for submission begin,
  submitted, succeeded, failed, cancelled, and final parent completion. The
  facade captures only the current child IDs and fences in its closure.
- The same facade exposes a prefix-scoped checkpoint reader for later planned
  operations. It can read only already-planned predecessors, reclaims them
  through the same canonical command identity, and returns only the
  predecessor's validated/rendered checkpoint. Current, future, and unplanned
  keys fail before ledger I/O, so Task 6 can safely carry `runId` forward and
  Task 7 can carry canonical resource IDs from submit to observe.
- Child success and parent finalization accept `unknown`, validate through the
  operation checkpoint or final output contract, render through the registered
  safe projector, revalidate, and pass the bounded projection to the private
  ledger. Raw `{ id, status, output, usage }` provider objects are rejected
  before the corresponding RPC.
- Operation CAS now permits `claimed -> succeeded` for local, pre-contact
  checkpoints required by Task 6. SQL allows it only while
  `submission_started_at IS NULL`; after provider contact the same transition
  remains rejected as indeterminate-risk. Parent transitions are unchanged.

### Third follow-up RED evidence

Before the fixes, the focused run had ten executor failures plus two registry
failures. Child `safe_result` values were parsed as final tool output, the
handler still received the raw ledger and tokens, strict provider payloads
could not be rejected at a typed facade boundary, and final-child completion
without parent finalization produced the wrong error.

### Third follow-up GREEN evidence

```text
Focused registry, executor, and ledger unit regressions
Test Files  4 passed (4)
Tests       244 passed (244)

Full unit suite
Test Files  269 passed | 7 skipped
Tests       2550 passed | 186 todo

Real-Postgres effect-ledger integration
Test Files  1 passed (1)
Tests       27 passed (27)

Full integration suite
Test Files  5 passed (5)
Tests       150 passed (150)

Production build with local public Supabase placeholders
Result      success

RPC guard
Result      success
```

The real-Postgres suite now covers the pre-contact-only local checkpoint
transition as part of exact TypeScript/SQL transition parity and separately
proves that a begun provider submission cannot jump directly from claimed to
succeeded.

A fresh completion review found that removing raw ledger access also removed
the only prior-checkpoint handoff. The added RED regressions failed on the
missing facade method and proved that no safe `prepare -> generate-angles`
handoff existed. The GREEN tests now cover validated predecessor reading plus
pre-I/O rejection of current, future, and unplanned operation keys. The
reviewer's separate concern about the privileged domain client is intentionally
not changed here: handlers need the service client for canonical domain helpers,
and this repository's documented executor boundary requires those helpers to
bind workspace and actor filters on every call. The effect ledger, private
schema, and all claim tokens remain unavailable through that client context;
the concrete cross-workspace tests belong with each Task 6–8 domain handler.

`npx tsc --noEmit --pretty false` continues to report only the same eight
pre-existing test-fixture errors and no changed-file error. The repository has
no general `lint` script; `npm run lint:rpc-guard` passes. `git diff --check` is
clean, `experimentalServices` remains absent, and the build-time private
manifest fetch fell back to the committed snapshot before the successful
production build.

## Fourth/final reviewer follow-up

The final review closes the remaining privileged-client and durable-output
boundaries:

- `AgentEffectHandlerContext` no longer exposes any Supabase client. A handler
  receives only immutable command metadata and the frozen, operation-scoped
  effects facade. It cannot call `.rpc`, `.from`, or `.schema`, reach private
  ledger RPCs, switch schemas, or inspect either claim token. Compile-time and
  runtime exact-key tests pin both the context and facade inventories.
- Every tool registration now has an explicit final-result contract with two
  layers: a recursive projection strips fields outside the allowlist, and a
  recursively strict schema validates the durable/HTTP representation. Nested
  objects are strict too; provider additions cannot silently become durable
  state or workflow output.
- Fresh handler results still pass their operational output contract first,
  then the explicit safe projection and strict schema. Persisted final replays
  and HTTP responses validate against the strict safe schema directly instead
  of the broader operational contract.
- All 17 tools have exhaustive projection tests that recursively inject
  unknown fields at every object level. External and asynchronous tools have
  adversarial provider-payload coverage. `generate_video` cannot retain the
  generic provider `{ id, status, output, usage }` envelope, and research
  sources retain only the intended citation fields.
- `resolve_partial_video` explicitly allows both action outcomes:
  accept-partial stitch counts/indexes and retry-failed submitted/remaining
  counts. This preserves the public tool contract without admitting unknown
  fields.

### Fourth follow-up RED evidence

Before implementation, seven focused tests failed: three registrations lacked
safe schemas, nested research provider data survived, a nested unsafe HTTP
result was accepted, handler context exposed the service client, and an unsafe
persisted final replay was accepted. Two compile-time assertions also failed:
the handler-context key inventory was not exact and registrations had no
`safeOutputSchema`.

### Fourth follow-up GREEN evidence

```text
Targeted final-boundary regressions
Test Files  4 passed (4)
Tests       99 passed (99)

Focused Task 3–5 durable/effect/tool surface
Test Files  15 passed (15)
Tests       365 passed (365)

Real-Postgres effect-ledger integration
Test Files  1 passed (1)
Tests       27 passed (27)

Full unit suite
Test Files  269 passed | 7 skipped
Tests       2558 passed | 186 todo

Full integration suite
Test Files  5 passed (5)
Tests       150 passed (150)

Production build with local public Supabase placeholders
Result      success

RPC guard
Result      success
```

`npx tsc --noEmit --pretty false` reports only the same eight documented
pre-existing test-fixture errors and no changed-file error. `git diff --check`
is clean, `experimentalServices` remains absent, and the expected unauthenticated
private-manifest 404 fell back to the committed snapshot before the successful
production build.

The independent completion review found one remaining Important issue and no
Critical issues: handler failure and cancellation values still crossed the
generic bounded JSON projector, so arbitrary non-sensitive provider fields
could reach `safe_error`. The confirmed issue was fixed before commit.
`markFailed` and `markCancelled` now accept only the strict bounded
`{ code, message?, errorId?, retryable? }` envelope; provider payloads fail
before ledger I/O. Three RED/GREEN regressions cover adversarial failure and
cancellation objects plus exact persistence of the allowed envelope. The
post-review focused run passed 376/376 tests, followed by the full unit,
integration, RPC-guard, typecheck-baseline, and production-build reruns above.

## Final compatibility follow-up

Formal compatibility review found that the strict `generate_video` projection
closed provider-payload leaks but also removed the legitimate avatar polling
handoff. The live agent tool returns avatar
`{ route: 'avatar', id, status }`; the original shared optional-field safe
object recognized only `generationId`, so both `id` and `status` disappeared
before the model could call `get_avatar_status`.

The safe contract is now route-discriminated:

- avatar input `{ route: 'avatar', id, status }` normalizes to canonical
  `{ route: 'avatar', generationId: id, status }`;
- status is restricted to the database avatar states `pending`, `processing`,
  `downloading`, `completed`, `failed`, and `cancelled`;
- single-scene output retains only `{ route, generationId }`; and
- multi-scene output retains only `{ route, needsReview, contentOutputId,
  sceneCount, reason, message }`.

Unknown `id`, `status`, `output`, and `usage` fields on single- and multi-scene
results are still stripped recursively. The tool descriptions now tell the
model to pass an avatar-route `generationId` as `avatar_id` to
`get_avatar_status`.

### Compatibility RED/GREEN evidence

Before the fix, both new route-contract tests failed because the avatar result
rendered as only `{ route: 'avatar' }`. A separate handoff-description test
also failed because neither tool documented the `generationId → avatar_id`
mapping.

```text
Focused registry
Test Files  1 passed (1)
Tests       18 passed (18)

Focused registry, executor, client, and agent tools
Test Files  4 passed (4)
Tests       114 passed (114)

Broader agent surface
Test Files  37 passed (37)
Tests       597 passed (597)

Full unit suite
Test Files  269 passed | 7 skipped
Tests       2561 passed | 186 todo

Full integration suite
Test Files  5 passed (5)
Tests       150 passed (150)

Production build with local public Supabase placeholders
Result      success

RPC guard
Result      success
```

`npx tsc --noEmit --pretty false` continues to report only the same eight
documented pre-existing test-fixture errors and no changed-file error. The
expected unauthenticated private-manifest 404 fell back to the committed
snapshot before the successful production build.

The independent completion review reported no Critical or Important findings.
Its sole Minor suggestion was an additional end-to-end persisted-avatar replay
assertion; the route-specific projection, strict schema, and generic
executor/client replay boundaries are already covered, so no out-of-scope
change was made.
