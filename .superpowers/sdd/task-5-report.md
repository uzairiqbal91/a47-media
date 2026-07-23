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

Task 3 intentionally does not return an existing claim token for
`observe_claimed`, and Task 5 therefore correctly returns `EFFECT_BUSY`
without reclaiming it. Task 6's planned multi-command child-operation flow
must preserve a dispatchable ledger state between commands (or introduce an
explicit fenced transition) rather than attempting to reuse or steal an
active claim.
