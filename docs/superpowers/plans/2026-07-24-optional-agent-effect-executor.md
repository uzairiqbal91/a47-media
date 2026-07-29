# Optional Agent Effect Executor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the separate agent-effect executor deployment optional by running the same validated executor in-process when no executor URL is configured.

**Architecture:** Add one shared default-executor composition function used by both the internal HTTP route and the embedded client path. `sendAgentEffectCommand()` selects embedded execution only when the URL is absent; any configured URL continues through the existing HTTPS and Vercel OIDC transport.

**Tech Stack:** Next.js 16, TypeScript, WorkflowAgent, Vitest, Vercel OIDC, Supabase

## Global Constraints

- Preserve task lookup, per-call actor reauthorization, workspace tool policy, approvals, spend limits, cancellation fencing, durable idempotency, and safe-result projection in both modes.
- Missing `AGENT_EFFECT_EXECUTOR_URL` selects embedded execution.
- Any present but invalid remote configuration fails closed.
- `A47_DEPLOYMENT_ROLE=agent-effect-executor` cannot use the embedded path.
- A configured remote executor retains the current HTTPS, host validation, OIDC, timeout, bounded response, and schema-validation behavior.
- Do not add a localhost HTTP exception or a new shared-secret authentication scheme.

---

### Task 1: Shared default effect execution

**Files:**
- Create: `src/lib/agent/effects/default-executor.ts`
- Modify: `src/app/api/internal/agent-effects/route.ts`
- Test: `src/app/api/internal/agent-effects/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `executeAgentEffectCommand(input, dependencies)`, `DEFAULT_AGENT_EFFECT_HANDLERS`, and `resolveAgentEffectApprovalAction`.
- Produces: `executeDefaultAgentEffectCommand(input: unknown): Promise<AgentEffectSuccessResponse>`.

- [ ] **Step 1: Add a failing route composition test**

Mock `executeDefaultAgentEffectCommand`, invoke `handleAgentEffectRequest()` with a verified request, and assert the parsed command reaches the shared function when no `execute` dependency override is supplied.

- [ ] **Step 2: Run the route test and verify red**

Run:

```bash
npm run test:run -- src/app/api/internal/agent-effects/__tests__/route.test.ts
```

Expected: FAIL because `default-executor.ts` does not exist and the route still composes dependencies inline.

- [ ] **Step 3: Add the shared composition function**

```ts
import { resolveAgentEffectApprovalAction } from './approval-actions'
import type { AgentEffectSuccessResponse } from './command-contracts'
import {
  executeAgentEffectCommand,
} from './executor'
import { DEFAULT_AGENT_EFFECT_HANDLERS } from './handlers/default'

export async function executeDefaultAgentEffectCommand(
  input: unknown,
): Promise<AgentEffectSuccessResponse> {
  return executeAgentEffectCommand(input, {
    handlers: DEFAULT_AGENT_EFFECT_HANDLERS,
    resolveCurrentApprovalAction: resolveAgentEffectApprovalAction,
  })
}
```

Use this function as the route's default `execute` dependency. Preserve route-level OIDC verification and error shaping.

- [ ] **Step 4: Run the route test and verify green**

Run:

```bash
npm run test:run -- src/app/api/internal/agent-effects/__tests__/route.test.ts
```

Expected: PASS.

### Task 2: Embedded client transport

**Files:**
- Modify: `src/lib/agent/effects/client.ts`
- Test: `src/lib/agent/effects/__tests__/client.test.ts`

**Interfaces:**
- Consumes: `executeDefaultAgentEffectCommand(input)`.
- Produces: `sendAgentEffectCommand(input, { localExecute? })`, with embedded execution selected only when `AGENT_EFFECT_EXECUTOR_URL` is blank or absent.

- [ ] **Step 1: Add failing embedded-mode tests**

Add tests that call `sendAgentEffectCommand()` with an empty environment and an injected `localExecute` function. Assert the result is returned, `localExecute` receives the parsed command, and neither OIDC nor fetch is called. Repeat with `A47_DEPLOYMENT_ROLE=control-plane`.

Add tests asserting:

```ts
await expect(sendAgentEffectCommand(command, {
  env: { A47_DEPLOYMENT_ROLE: 'agent-effect-executor' },
  localExecute,
})).rejects.toMatchObject({ code: 'CLIENT_MISCONFIGURED' })
```

and that a configured URL without an audience fails without invoking `localExecute`.

- [ ] **Step 2: Run the client test and verify red**

Run:

```bash
npm run test:run -- src/lib/agent/effects/__tests__/client.test.ts
```

Expected: FAIL because `localExecute` is not accepted and missing remote configuration still throws `CLIENT_MISCONFIGURED`.

- [ ] **Step 3: Implement explicit transport selection**

Before remote configuration parsing:

```ts
const env = options.env ?? process.env
const rawUrl = env.AGENT_EFFECT_EXECUTOR_URL?.trim()
if (!rawUrl) {
  if (
    env.A47_DEPLOYMENT_ROLE
    && env.A47_DEPLOYMENT_ROLE !== 'control-plane'
  ) {
    throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  }
  const execute = options.localExecute
    ?? (await import('./default-executor')).executeDefaultAgentEffectCommand
  return validateSuccessResponse(
    registration,
    await execute(command.data),
  )
}
```

Extract the existing success response and safe-output parsing into `validateSuccessResponse()`, and use it for remote and embedded results. Translate `AgentEffectExecutorError` to `AgentEffectClientError` while preserving status, error ID, and `status === 429 || status >= 500 || code === 'EFFECT_BUSY'` retryability. Convert unknown embedded errors to a generic non-retryable `EXECUTOR_REJECTED`.

- [ ] **Step 4: Add and pass embedded-error translation tests**

Inject a local executor that throws an `AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)` and assert the client error keeps its code, status, and retryability without exposing the original error body.

Run:

```bash
npm run test:run -- src/lib/agent/effects/__tests__/client.test.ts
```

Expected: PASS.

### Task 3: Boundary and operator documentation

**Files:**
- Modify: `scripts/verify-agent-runtime-boundaries.mjs`
- Modify: `.env.example`
- Modify: `docs/runbooks/agent-workflow-runtime.md`
- Modify: `docs/AGENT-ARCHITECTURE.md`

**Interfaces:**
- Consumes: the embedded and isolated transport behavior from Tasks 1 and 2.
- Produces: accurate deployment instructions and a boundary check that permits only the audited default-executor gateway.

- [ ] **Step 1: Update the boundary verifier**

Keep direct handler and Postgres-ledger imports forbidden in workflow files and `client.ts`. Document `default-executor.ts` as the sole allowed composition root for embedded provider handlers. Do not weaken public-agent-route restrictions.

- [ ] **Step 2: Update configuration and runbook text**

Mark `AGENT_EFFECT_EXECUTOR_URL`, its allowlist, audience, and executor OIDC variables as optional isolated-mode settings. Document that provider keys live on the main project in embedded mode and on the executor project in isolated mode.

- [ ] **Step 3: Update the architecture description**

Describe one command/executor implementation with two transports:

```text
embedded: WorkflowAgent -> executeDefaultAgentEffectCommand()
isolated: WorkflowAgent -> OIDC HTTPS -> internal route -> executeDefaultAgentEffectCommand()
```

- [ ] **Step 4: Verify documentation and boundaries**

Run:

```bash
node scripts/verify-agent-runtime-boundaries.mjs
git diff --check
```

Expected: both commands exit 0.

### Task 4: Regression verification

**Files:**
- Verify all files changed in Tasks 1–3.

**Interfaces:**
- Consumes: completed optional-executor implementation.
- Produces: fresh evidence that both transports and workflow integration remain valid.

- [ ] **Step 1: Run focused tests**

```bash
npm run test:run -- \
  src/lib/agent/effects/__tests__/client.test.ts \
  src/app/api/internal/agent-effects/__tests__/route.test.ts \
  src/workflows/__tests__/agent-turn.test.ts \
  src/workflows/__tests__/agent-turn-production-runtime.test.ts
```

Expected: PASS with zero failures.

- [ ] **Step 2: Run static verification**

```bash
node scripts/verify-agent-runtime-boundaries.mjs
npx tsc --noEmit --pretty false
npm run lint
```

Expected: the boundary and lint commands pass. TypeScript has no new errors in the changed files; if the documented unrelated test typing errors remain, record them exactly.

- [ ] **Step 3: Run the production build**

```bash
CI=true npm run build
```

Expected: exit 0.

- [ ] **Step 4: Review the final diff**

```bash
git status --short
git diff --check
git diff --stat HEAD~1
```

Expected: only the optional-executor implementation, tests, boundary rules, and documentation are changed.
