# Task 3 report — safely reap interrupted clone registrations

## Status

Complete. The stranded-task cron now claims stale clone registrations atomically, moves them to a fenced failed lease before external cleanup, and preserves a consumer-visible terminal row.

## What changed

- Added `claim_stale_voice_clone_reaps`, a service-role-only PostgreSQL RPC using `FOR UPDATE SKIP LOCKED`, bounded oldest-first pages, expired-lease reclamation, and a unique per-claim fence token.
- Kept provider-attempt-without-ID rows out of the reaper; the existing provider-reconciliation alert claim remains their only automated path.
- Added idempotent DashScope/storage cleanup with provider/storage absence treated as success, strict publisher-prefix validation, and durable cleanup alerts for auth/config/storage failures.
- Refunds call `refundCloneCredits` only for a positive stored charge with an exact matching debit proven by the claim RPC. Zero and unconfirmed charges do not enter the paid-recovery claim, so their state and sample coordinates are left untouched for a separate non-financial abandonment policy.
- Confirmed refund failures retain the failed lease marker for retry. Successful cleanup/refund finalizes as `failed` / `timeout` without deleting the clone row.
- The clone sweep runs after the existing AI Voice refund sweep and processes its bounded page concurrently so provider latency does not starve established cron work.

## Safety details

- A `ready` row cannot satisfy the atomic claim. A real lock-race test proves a registration that becomes ready while the reaper waits remains ready.
- External cleanup starts only after the RPC has committed `status = 'failed'`.
- Finalization uses a unique claim token, not `updated_at`: `refund_clone_credits` legitimately updates the clone timestamp, and the token both survives that side effect and fences an expired worker after lease reclamation.
- Provider IDs and sample paths are cleared only after cleanup succeeds. Provider/storage absence is accepted as an idempotent retry result.

## TDD evidence

### RED

- `npm run test:run -- src/app/api/cron/reap-stranded-tasks/route.test.ts`
  - 11 expected failures: no clone claim, cleanup, refund, retry, pagination, or response counters existed.
- `npm run test:integration -- __tests__/integration/voice-clone-credits.test.ts`
  - 3 expected failures: `claim_stale_voice_clone_reaps` did not exist or have service-role grants.
- A focused refund-side-effect test then failed against the timestamp fence, proving a successful refund would invalidate finalization before the unique token fix.

### GREEN

- `npm run test:run -- src/app/api/cron/reap-stranded-tasks/route.test.ts src/lib/credits/__tests__/refund-clone-credits.test.ts` — 69 passed.
- `npm run test:integration -- __tests__/integration/voice-clone-credits.test.ts` — 19 passed.
- `npm run test:run` — 596 files passed, 5 skipped; 7,366 tests passed, 1 skipped, 180 todo.
- `npm run lint:rpc-guard` — passed, no new unsafe RPC try/catch sites.
- `git diff --check` — passed.

## Concern

`npx tsc --noEmit --pretty false` still reports one unchanged pre-existing fixture error at `src/workflows/__tests__/agent-turn.test.ts:316`; the file is not modified by this task. No Task 3 TypeScript errors remain.

## Fix round 1 — reviewer findings

### Changes

- Tightened `claim_stale_voice_clone_reaps` so a stale row is claimed and moved to `failed` only when `credits_charged > 0` and the exact publisher/clone/amount deduction exists. The route retains a defensive proof check before any external effect.
- Restricted provider absence to DashScope's structured HTTP 400 `BadRequest.VoiceNotFound` response. A generic 404, auth/config response, bad route, or gateway response remains fatal and retryable.
- Replaced the uncancellable storage SDK call with the Storage REST deletion endpoint and a shared per-item `AbortSignal`. Only an exact `NoSuchKey` object response for the requested owner-prefixed path is accepted as absence; missing bucket, gateway 404, and non-404 failures remain fatal.
- Added a 15-second per-item cleanup deadline bounded by the cron deadline with 10 seconds reserved for refund/finalization. Both provider and storage calls share the signal, and timeout leaves the failed claim lease retryable.
- Changed `refundCloneCredits` to a discriminated outcome. An RPC `-1` now reloads the server-owned row: `credits_refunded = true` is benign concurrent success, while an ineligible/unresolved sentinel emits the durable refund alert and remains retryable.
- Preserved the existing provider-uncertainty alert claim and AI Voice generation sweep. The concurrent integration case now explicitly proves `SKIP LOCKED` by holding the oldest row lock under a short `lock_timeout` and observing the second transaction claim the next row without waiting.

### RED evidence

- `npm run test:run -- src/lib/ai/__tests__/dashscope-voice-clone.test.ts src/lib/credits/__tests__/refund-clone-credits.test.ts` — 9 expected failures for structured absence, generic-404 fatality, signal threading, and refund race outcomes.
- `npm run test:run -- src/app/api/cron/reap-stranded-tasks/route.test.ts` — 11 expected failures for proof gating, exact storage absence, fatal bucket/gateway/non-404 errors, provider/storage timeouts, and refund race handling.
- `npm run test:integration -- __tests__/integration/voice-clone-credits.test.ts` — 1 expected failure proving the original RPC claimed and mutated zero/unproven-debit rows.

### GREEN evidence

- `npm run test:run -- src/app/api/cron/reap-stranded-tasks/route.test.ts src/lib/ai/__tests__/dashscope-voice-clone.test.ts src/lib/credits/__tests__/refund-clone-credits.test.ts src/app/api/voices/__tests__/route.test.ts` — 4 files, 113 tests passed.
- `npm run test:integration -- __tests__/integration/voice-clone-credits.test.ts` — 1 file, 19 real-Postgres tests passed.
- `npm run lint:rpc-guard` — passed; 0 new unsafe RPC try/catch sites across 1,150 files.
- `npm run test:run` — 596 files passed, 5 skipped; 7,375 tests passed, 1 skipped, 180 todo.
- `git diff --check` — passed.
- `npx tsc --noEmit` — the only error remains the unchanged pre-existing `src/workflows/__tests__/agent-turn.test.ts:316` fixture error described above.
