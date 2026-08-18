# Task 3 report — safely reap interrupted clone registrations

## Status

Complete. The stranded-task cron now claims stale clone registrations atomically, moves them to a fenced failed lease before external cleanup, and preserves a consumer-visible terminal row.

## What changed

- Added `claim_stale_voice_clone_reaps`, a service-role-only PostgreSQL RPC using `FOR UPDATE SKIP LOCKED`, bounded oldest-first pages, expired-lease reclamation, and a unique per-claim fence token.
- Kept provider-attempt-without-ID rows out of the reaper; the existing provider-reconciliation alert claim remains their only automated path.
- Added idempotent DashScope/storage cleanup with provider/storage absence treated as success, strict publisher-prefix validation, and durable cleanup alerts for auth/config/storage failures.
- Refunds call `refundCloneCredits` only for a positive stored charge with an exact matching debit proven by the claim RPC. Zero and unconfirmed charges are not refunded; unconfirmed positive charges close as `credit_indeterminate` after a durable operations alert.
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
