# ENG-220 Platform Learning Capture and Isolation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record abstracted rejection signals in the ENG-219 platform store without changing the ENG-39 workspace loop or allowing platform data to affect any workspace generation context.

**Architecture:** Extend the shared `recordRejectionLearning` background workflow so both production rejection entry points capture one sanitized platform signal after the workspace rule operation. Enforce the one-way write boundary with a source import/read-path guard and a prompt-level cross-workspace behavioral test.

**Tech Stack:** Next.js 16 server modules, TypeScript, Supabase client contracts, Vitest 4, Node filesystem APIs used only in tests.

## Global Constraints

- Capture rejections only; approvals and edits remain out of scope.
- Do not modify ENG-219 production files under `src/lib/platform-learning/**`, its migration, sanitizer, writer, or public API; ENG-220 may add isolation tests beside that module.
- Send only `signalType`, distilled `failureSignature`, `sourceWorkspaceId`, and `contentOutputId` to the platform writer.
- Never send raw content, rejection text, rule text, House/Master Lens, brand-kit data, guidelines, prompts, or source material.
- Platform persistence is best-effort and must never fail the review action or ENG-39 workspace rule flow.
- `recordPlatformLearningSignal` remains the only interpreter of `PLATFORM_LEARNING_STORE_ENABLED`.
- No generation, prompt, workspace-context, brand-identity, or Editorial Guideline path may read or import platform learning.
- Preserve the user's pre-existing unstaged `package-lock.json` change.

---

### Task 1: Capture a platform signal from the shared rejection workflow

**Files:**
- Create: `src/lib/learning/record-rejection.test.ts`
- Modify: `src/lib/learning/record-rejection.ts`

**Interfaces:**
- Consumes: `recordPlatformLearningSignal(input)` from `@/lib/platform-learning` and the existing `ProposedRuleResult.failure_signature`.
- Preserves: `recordRejectionLearning(params: RecordRejectionParams): Promise<void>` and both existing fire-and-forget callers.
- Produces: a `content_rejection` signal with only failure signature and UUID provenance.

- [ ] **Step 1: Write the failing capture-order test**

Create a Vitest test that imports the real `recordRejectionLearning` while replacing only the external AI/workspace-write functions and platform writer. Use valid UUID fixtures and execution markers:

```ts
const order: string[] = []
mocks.distillRejectionToRule.mockImplementation(async () => {
  order.push('distill')
  return { rule_text: 'Lead with the verified number.', failure_signature: 'buried_lead_number' }
})
mocks.insertProposedRuleIfNew.mockImplementation(async () => {
  order.push('workspace')
  return 'rule-1'
})
mocks.recordPlatformLearningSignal.mockImplementation(async () => {
  order.push('platform')
  return { status: 'recorded', id: 'signal-1' }
})

await recordRejectionLearning(baseParams)

expect(order).toEqual(['distill', 'workspace', 'platform'])
expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledWith({
  signalType: 'content_rejection',
  failureSignature: 'buried_lead_number',
  sourceWorkspaceId: WORKSPACE_ID,
  contentOutputId: CONTENT_OUTPUT_ID,
})
```

Do not assert raw rejection content through the mock. The exact four-key literal proves that no client material crosses the boundary.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm run test:run -- src/lib/learning/record-rejection.test.ts`

Expected: FAIL because the platform writer is never called and the execution order ends at `workspace`.

- [ ] **Step 3: Write the failing platform-failure isolation test**

Make the platform writer reject with `new Error('platform unavailable')`, spy on `console.error`, and assert:

```ts
await expect(recordRejectionLearning(baseParams)).resolves.toBeUndefined()
expect(mocks.insertProposedRuleIfNew).toHaveBeenCalledOnce()
expect(consoleError).toHaveBeenCalledWith(
  '[platform-learning/capture-rejection] write failed:',
  'platform unavailable',
)
```

- [ ] **Step 4: Implement the minimal capture hook**

Import the barrel API, keep the existing workspace operations unchanged, and add after `insertProposedRuleIfNew`:

```ts
try {
  await recordPlatformLearningSignal({
    signalType: 'content_rejection',
    failureSignature: proposed.failure_signature,
    sourceWorkspaceId: workspaceId,
    contentOutputId,
  })
} catch (err) {
  console.error(
    '[platform-learning/capture-rejection] write failed:',
    err instanceof Error ? err.message : err,
  )
}
```

Keep the outer ENG-39 catch so distillation and workspace-rule failures preserve their current behavior. Do not inspect the environment or retry here.

- [ ] **Step 5: Run the capture tests and verify GREEN**

Run: `npm run test:run -- src/lib/learning/record-rejection.test.ts`

Expected: all capture/order/failure-isolation tests pass with no unhandled rejection.

- [ ] **Step 6: Commit the capture unit**

```bash
git add src/lib/learning/record-rejection.ts src/lib/learning/record-rejection.test.ts
git commit -m "feat(ENG-220): capture platform rejection signals"
```

### Task 2: Add the module-graph and direct-read isolation guard

**Files:**
- Create: `src/lib/platform-learning/__tests__/read-path-isolation.test.ts`

**Interfaces:**
- Consumes: repository TypeScript files through Node `fs` and `path` in the test process.
- Produces: a regression guard that fails when protected generation roots reach `src/lib/platform-learning` or directly name `platform_learning_signals`.

- [ ] **Step 1: Implement and prove the graph checker against a synthetic violation**

Keep graph helpers inside the test file. Parse static imports, re-exports, and dynamic imports with this matcher:

```ts
const IMPORT_PATTERN = /(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g
```

Resolve `@/` specifiers from `src/` and relative specifiers from the importing file, trying `.ts`, `.tsx`, `/index.ts`, and `/index.tsx`. Ignore packages and unresolved assets. Unit-test the traversal with a synthetic graph `workspace-context -> helper -> platform-learning` and assert the exact offending path is returned. This mutation-style proof ensures the guard itself can catch an indirect import.

- [ ] **Step 2: Add the real protected-root assertion**

Collect these roots from tracked source files:

- `src/lib/agent/workspace-context.ts`
- `src/lib/brand/brand-identity.ts`
- `src/lib/learning/rule-actions.ts`
- TypeScript files whose basename contains `prompt`
- TypeScript files below a path segment containing `editorial-guideline`

Assert the known three fixed roots are present so a broken file scan cannot pass vacuously. Traverse every root and fail with the import chain if it reaches `src/lib/platform-learning`. Also scan each reachable protected file for the exact table identifier `platform_learning_signals` and report the root plus file path.

- [ ] **Step 3: Run the isolation guard**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/read-path-isolation.test.ts`

Expected: the synthetic violation is detected and the real repository graph is clean.

- [ ] **Step 4: Commit the structural guard**

```bash
git add src/lib/platform-learning/__tests__/read-path-isolation.test.ts
git commit -m "test(ENG-220): guard platform learning read paths"
```

### Task 3: Prove workspace A signals cannot change workspace B context

**Files:**
- Create: `src/lib/agent/workspace-context.learning-isolation.test.ts`

**Interfaces:**
- Consumes: the real `buildAgentSystemPrompt`, `loadAppliedLearningRules`, and `formatAppliedRulesForPrompt` behavior.
- Replaces: authorization, brand-identity loading, avatar-feature detection, and database I/O only.
- Produces: a behavioral guarantee that platform rows do not affect another workspace's prompt or applied rules.

- [ ] **Step 1: Build a stateful Supabase boundary double**

Create state with one applied ENG-39 rule for workspace B and a mutable `platformSignals` array. The query builder records `.eq()` filters and returns:

```ts
{
  compliance_workspace_config: null,
  workspace_learning_rules: state.workspaceRules.filter(
    (row) => row.client_workspace_id === filters.client_workspace_id && row.status === filters.status,
  ),
  content_outputs: [],
  platform_learning_signals: state.platformSignals,
}
```

Support the exact production chain methods `select`, `eq`, `order`, `limit`, and `maybeSingle`. Return complete `{ data, error: null }` results. Mock `resolveWorkspaceActor` to return workspace B, mock `loadBrandIdentity` with a complete brand object containing no optional prompt sections, and make avatar support false.

- [ ] **Step 2: Add the prompt-isolation behavior test**

Build workspace B's prompt, append this workspace A row, and build B's prompt again:

```ts
state.platformSignals.push({
  signal_type: 'content_rejection',
  failure_signature: 'workspace_a_private_cadence',
  source_workspace_id: WORKSPACE_A_ID,
})

expect(after).toBe(before)
expect(after).toContain('Lead with the verified number. (buried_lead_number)')
expect(after).not.toContain('workspace_a_private_cadence')
```

Also assert every `workspace_learning_rules` query included `client_workspace_id = WORKSPACE_B_ID`; this is the database-boundary contract that keeps ENG-39 applied rules workspace-scoped.

- [ ] **Step 3: Run the prompt-isolation test**

Run: `npm run test:run -- src/lib/agent/workspace-context.learning-isolation.test.ts`

Expected: PASS; adding workspace A platform state changes neither workspace B's prompt nor its learned-rules section.

- [ ] **Step 4: Commit the behavioral guard**

```bash
git add src/lib/agent/workspace-context.learning-isolation.test.ts
git commit -m "test(ENG-220): prove cross-workspace learning isolation"
```

### Task 4: Document the kill switch and superseding no-leak decision

**Files:**
- Modify: `.env.example`
- Modify: `docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md`

**Interfaces:**
- Consumes: ENG-187's 2026-08-02 decision and ENG-219's existing default-on writer semantics.
- Produces: deployment guidance and the corrected Memory L3 sequencing record.

- [ ] **Step 1: Document the environment flag**

Add beside shared application/database settings:

```dotenv
# Platform-wide abstract craft-signal capture. Defaults on when unset; set false for the kill switch.
PLATFORM_LEARNING_STORE_ENABLED=true
```

- [ ] **Step 2: Rewrite Memory L3 and section 4**

Replace "Cross-workspace — one shared pool" with "Platform-wide store — abstract craft signals, staff-only, no workspace read path." Replace the superseded 2026-07-26 risk section with the 2026-08-02 decision and its consequences: store-first capture, no raw client material, no workspace injection, ENG-39 isolation preserved, and all consumers deferred to a follow-up.

Update the Mermaid L3 label from `cross-workspace pool` to `platform signal store`. Preserve the rest of the sequencing document.

- [ ] **Step 3: Check documentation formatting and forbidden stale wording**

Run:

```bash
rg -n "one shared pool|cross-workspace pool|2026-07-26, user-directed" docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md
git diff --check -- .env.example docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md
```

Expected: `rg` returns no stale decision text and `git diff --check` exits zero.

- [ ] **Step 4: Commit the documentation unit**

```bash
git add .env.example docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md
git commit -m "docs(ENG-220): record platform store isolation decision"
```

### Task 5: Verify ENG-220 and hand off the issue

**Files:**
- Modify only if verification finds an ENG-220 defect.

**Interfaces:**
- Consumes: Tasks 1-4 plus the unchanged ENG-219 foundation.
- Produces: fresh verification evidence, acceptance-criteria mapping, and Linear status/comment updates.

- [ ] **Step 1: Run focused ENG-219 and ENG-220 tests together**

```bash
npm run test:run -- \
  src/lib/platform-learning/__tests__/sanitize.test.ts \
  src/lib/platform-learning/__tests__/record-signal.test.ts \
  src/lib/platform-learning/__tests__/read-path-isolation.test.ts \
  src/lib/learning/record-rejection.test.ts \
  src/lib/agent/workspace-context.learning-isolation.test.ts
```

- [ ] **Step 2: Run TypeScript validation**

Run: `npx tsc --noEmit`

Record any known pre-existing errors separately and investigate every error in an ENG-220 file.

- [ ] **Step 3: Run the full unit suite**

Run: `npm run test:run`

Compare failures with the ENG-219 baseline: 4,168 passing and nine known failures in unchanged graphic queue, infographic encoding, tool registry, and agent-effects files. Investigate any new or changed failure.

- [ ] **Step 4: Review the complete branch diff**

Run:

```bash
git diff main...HEAD --check
git diff main...HEAD --stat
git status --short
```

Confirm the pre-existing `package-lock.json` remains unstaged and that no ENG-220 production read of `platform_learning_signals` exists.

- [ ] **Step 5: Update Linear**

Move ENG-220 to In Progress when execution begins. After verification, add a comment listing the capture path, data shape, kill-switch behavior, isolation guards, and exact test/typecheck outcomes. Mark Complete only when all acceptance criteria are met; otherwise leave In Progress and name the blocker.
