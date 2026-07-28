# Task 2 — production contracts and server-owned persistence

## Status

Completed and committed after the final staged diff check.

## Delivered

- Locked WorkflowAgent contracts in `src/lib/agent/durable/contracts.ts`, while retaining the
  request-bound spike parser as an explicitly deprecated compatibility export until Task 10 removes
  the spike.
- Server-owned task RPC wrappers in `task-store.ts`; compute capacity remains entirely in the
  Task 1 RPCs.
- Replay-safe message/event writes keyed by `(task_id, event_key)`, with bounded role/content/
  metadata validation.
- Approval and user-input persistence guards, DB-first decision/input writes, and separately
  retryable resume metadata updates.
- HMAC wait tokens derived only from `AGENT_WAIT_TOKEN_SECRET`, with approval/user-input domain
  separation and no token stored or returned from persistence APIs.

## Task 1 dependency omission resolved

The approved Task 1 migration/types exposed no terminal task transition RPC despite Task 2 requiring
`markTaskTerminal` to wrap a server-owned RPC. Direct table mutation would have violated that
boundary. With explicit authorization, this task added `public.mark_agent_task_terminal` to the
existing production migration. It:

- permits only `completed`, `failed`, or `cancelled`;
- locks workspace then task, CASes only a nonterminal WorkflowAgent task, and returns `false` on a
  terminal replay;
- clears wait state, sets `finished_at`, bounds output/safe-error fields, and releases the compute
  slot atomically;
- is executable only by `service_role`.

The scratch integration database was rebuilt by the integration suite and public types were
regenerated through the Postgres Meta procedure documented in `task-1-report.md`. The generated
public type includes `mark_agent_task_terminal`; `agent_runtime` remains absent.

## RED evidence

```text
npm run test:integration -- __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts
# 3 failures: terminal RPC did not exist (42883), invalid-status expectation could not receive 22023,
# and grant assertion found zero terminal RPCs.

npm run test:run -- src/lib/agent/durable/__tests__/task-store.test.ts src/lib/agent/durable/__tests__/message-store.test.ts src/lib/agent/durable/__tests__/wait-tokens.test.ts src/lib/agent/durable/__tests__/contracts.test.ts
# 4 failed suites: the three production stores/tokens were unresolved and parseCreateAgentTurnInput
# did not yet exist.

npm run test:run -- src/lib/agent/durable/__tests__/approval-store.test.ts
# Failed: decideApproval was not a function.
```

## GREEN evidence

```text
npm run test:run -- src/lib/agent/durable/__tests__/approval-store.test.ts src/lib/agent/durable/__tests__/task-store.test.ts src/lib/agent/durable/__tests__/message-store.test.ts src/lib/agent/durable/__tests__/wait-tokens.test.ts src/lib/agent/durable/__tests__/contracts.test.ts
# Test Files  5 passed (5)
# Tests       15 passed (15)

npm run test:integration -- __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts
# Test Files  2 passed (2)
# Tests       20 passed (20)

npm run test:run
# completed successfully; existing jsdom scrollTo/navigation and Browserslist age notices only.

git diff --check
# exit 0
```

## Self-review

- Verified every task lifecycle transition is routed through a service-role RPC, including the
  new terminal CAS; no TypeScript capacity counting exists.
- Verified binding losers read the persisted winning external run, while winners retain their
  candidate run ID.
- Verified duplicate message/event keys return the pre-existing row and never overwrite it.
- Verified approval decisions validate workspace, pending status, expiry, and exact action hash
  before their DB update; input rows validate the current `user_input` wait sequence first.
- Verified wait tokens are deterministic and domain-separated, and no token appears in database
  inputs/outputs or public database types.

## Concerns

- The task intentionally leaves hook invocation to Task 9. The Task 2 stores persist decisions and
  retry metadata first, so hook failures can be retried independently rather than rolled back.
- `npx tsc --noEmit` continues to report pre-existing test typing defects outside this task,
  including integration `PoolClient.processID`, research-topic, and X access-token test fixtures.

## Review-finding fixes (2026-07-22)

### Findings and fixes

1. `CreateAgentTurnInput.conversationId` was typed optional but rejected by the store. The
   `create_agent_turn` RPC now accepts SQL `NULL`, creates an actor-attributed conversation inside
   the same transaction as the task/message/event, and returns `conversation_id`. Request replay is
   keyed by workspace + actor + client request before creating a conversation; a provided
   conversation is still locked, checked, and never has `started_by` rewritten. Reusing the same
   request ID for another conversation is a determinism error.
2. Approval decisions used a read/check/update sequence with application time. The service-only
   `decide_agent_approval` RPC now locks workspace, task, and approval; verifies workspace/task/tool
   identity, action hash, pending state, the task's approval wait, and `expires_at > now()`; and
   commits the decision, decider, database timestamp, and comment atomically. Only an exactly
   compatible committed decision can replay.
3. User input used a read/check/insert sequence and its uniqueness included the request ID. The
   service-only `record_agent_task_input` RPC now locks workspace then task, verifies the current
   `user_input` wait and sequence plus `agent_conversations.started_by`, and owns insert/replay.
   `UNIQUE(task_id, wait_sequence)` enforces one authoritative input; same-request/same-content
   replay returns the row and any competing request or changed content fails.
4. Resume bookkeeping accepted caller counters and could clear `hook_resumed_at`. Two narrow
   service-only RPCs now increment `resume_attempts` in PostgreSQL, preserve an unspecified prior
   error, set success time from database time, and return a completed row unchanged on late replay.
   Store callers pass only `{ succeeded, lastResumeError? }`.
5. Message/event metadata previously accepted arbitrary keys up to a byte ceiling, and approval
   resource versions were unbounded. Strict Zod schemas now allow only named browser-safe fields,
   bound every scalar/list/nested source/result, reject unknown keys, and retain the 16 KiB envelope.
   Approval inputs have strict ID/text/credit bounds; resource-version keys, values, count (50), and
   serialized size (8 KiB) are all bounded. User input is strictly `{ message }` with the 10,000
   character limit. All validation runs before the service client is used.
6. Added wrapper coverage for stable `toolCallId` propagation through messages, events, approval
   creation and decision; zero database calls for oversized/unknown payloads; and exact
   acquire/release/cancel arguments plus surfaced RPC errors.

### RED evidence

Before the store/migration changes:

```text
npm run test:run -- src/lib/agent/durable/__tests__/task-store.test.ts src/lib/agent/durable/__tests__/message-store.test.ts src/lib/agent/durable/__tests__/approval-store.test.ts src/lib/agent/durable/__tests__/wait-tokens.test.ts src/lib/agent/durable/__tests__/contracts.test.ts
# Test Files  3 failed | 2 passed (5)
# Tests       11 failed | 20 passed (31)

npm run test:integration -- __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts
# Test Files  2 failed (2)
# Tests       8 failed | 19 passed (27)
```

The failures were the intended missing behavior: omitted conversations were rejected, unknown
metadata reached `.from()`, approval/input code attempted table reads instead of RPCs, resume
counters were caller-controlled, and all four service RPC/grant assertions were absent.

### GREEN evidence

```text
npm run test:run -- src/lib/agent/durable/__tests__
# Test Files  10 passed (10)
# Tests       47 passed (47)

npm run test:integration -- __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts
# Test Files  2 passed (2)
# Tests       27 passed (27)

npm run test:run
# Test Files  261 passed | 7 skipped (268)
# Tests       2238 passed | 186 todo (2424)

git diff --check
# exit 0
```

The scratch database was rebuilt by the focused integration suite. Public types were regenerated
from that database with `public.ecr.aws/supabase/postgres-meta:v0.96.6` on Docker Desktop's
`host.docker.internal` bridge. The generated public type contains the four new RPCs and the resolved
`conversation_id` return field; `rg -n 'agent_runtime' src/types/database.ts` has no matches. The
temporary `task2-postgres-meta` container was removed.

`npx tsc --noEmit --pretty false` reports only the previously documented unrelated test errors:
three integration `PoolClient.processID` properties, two research-topic fixture errors, and three X
access-token fixture errors. No Task 2 production/store/type error was reported.

### Self-review

- Confirmed the optional-conversation path performs no insert before workspace authorization and
  creates conversation, task, initial message, and created event in one RPC transaction.
- Confirmed provided conversations retain the original starter check before idempotent replay, and
  omitted-conversation replay cannot create a second conversation.
- Exercised competing approval decisions on separate PostgreSQL connections: exactly one commits;
  the loser receives `40001`; the compatible winner replay returns the committed row.
- Confirmed approval expiry uses PostgreSQL `now()`, action hash is checked against the locked row,
  and no wrapper performs an approval read or writes `decided_at` itself.
- Confirmed the input RPC locks workspace then task, checks the conversation starter, and that both
  the RPC behavior and unique index reject a second request for the consumed wait.
- Confirmed resume attempts increment only in SQL, unspecified errors survive failed retries, and a
  successful `hook_resumed_at`/attempt count cannot be cleared or incremented by late failures.
- Enumerated every new function in revoke/grant/owner assertions: anon/authenticated have no
  execute privilege, service_role does, and the owner is `postgres`.
- Confirmed metadata/resource validation precedes `createServiceClient()`/`.from()`/`.rpc()` and
  stable tool-call IDs are written unchanged to every required persistence boundary.

### Remaining concern

The browser-readable metadata allowlists are intentionally narrow. Tasks 9–10 must extend these
schemas explicitly when they introduce a new safe UI field; arbitrary tool results/private args are
deliberately rejected rather than silently exposed through RLS-readable JSON.
