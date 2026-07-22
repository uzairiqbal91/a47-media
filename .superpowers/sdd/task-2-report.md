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
