# ENG-220 Platform Learning Capture and Isolation Design

## Goal

Capture abstracted platform-quality signals from the existing ENG-39 rejection flow while preserving its workspace learning behavior and proving that the platform store cannot influence any workspace prompt, Editorial Guideline, brand identity, or applied rule.

## Scope

ENG-220 adds one rejection capture hook, environment documentation, isolation guards, and the sequencing-document correction. It does not change the ENG-219 schema, sanitizer, writer, or public API. It does not add an approval signal, a platform-learning reader, or any quality consumer.

## Capture Boundary

The hook belongs in `recordRejectionLearning`, not in each review entry point. Both the content-feed review route and the agent `review_content` tool already dispatch this function after their authorized content-status update succeeds. Centralizing the hook therefore covers both production rejection paths without duplicating platform-learning policy or allowing the two paths to drift.

The existing caller contract remains unchanged and fire-and-forget: review actions invoke `void recordRejectionLearning(...)`. Inside that background workflow, the order is:

1. Trim and validate the rejection reason.
2. Distill the rejection into the ENG-39 proposed rule and stable `failure_signature`.
3. Attempt the existing workspace-scoped rule insertion.
4. Call `recordPlatformLearningSignal` with abstract metadata only.

The platform signal contains:

```ts
{
  signalType: 'content_rejection',
  failureSignature: proposed.failure_signature,
  sourceWorkspaceId: workspaceId,
  contentOutputId,
}
```

The hook deliberately omits the raw content, rejection reason, distilled rule text, House Lens, brand-kit data, Editorial Guideline, prompts, and `abstractedNote`. Provenance IDs are audit metadata only. The ENG-219 writer owns kill-switch evaluation, sanitization, idempotency, and persistence.

## Failure Isolation

Platform capture is best-effort and runs only after the existing workspace learning operations have returned. Its promise is awaited inside the already-backgrounded `recordRejectionLearning` task so failures cannot become unhandled rejections.

An unexpected platform-writer failure is caught and logged with a platform-capture-specific prefix. It never propagates to the review route, the agent tool, or the workspace rule flow. The writer's expected `recorded`, `duplicate`, `disabled`, and `rejected` results are terminal non-error outcomes and require no retry at this hook.

The hook does not add its own environment check. `recordPlatformLearningSignal` remains the single source of truth for `PLATFORM_LEARNING_STORE_ENABLED`, preventing call-site and writer behavior from diverging. `.env.example` will document that setting the variable to `false` disables writes and that the current default is enabled when unset.

## Isolation Guards

Two complementary tests enforce the no-leak contract.

### Import and Read-Path Guard

A Vitest structural test resolves the local TypeScript import graph from the workspace context, prompt builders, brand-identity loader, and Editorial Guideline generation/load paths. It fails if any protected root can reach `src/lib/platform-learning` or if a protected source file directly references the `platform_learning_signals` table.

This guards both ways a future generation path could bypass isolation: importing the writer/module indirectly or querying the table directly. The capture module itself and the ENG-39 write path are outside the protected read-path roots.

### Cross-Workspace Behavioral Guard

A prompt-level Vitest test builds workspace B's agent context from workspace-scoped brand data, content history, and applied ENG-39 rules. It then adds a platform signal whose provenance belongs to workspace A and rebuilds workspace B's context. The two prompts must remain identical, and workspace B's applied-rule block must contain only B's approved rules.

The test exercises the real `buildAgentSystemPrompt`, `loadAppliedLearningRules`, and prompt formatting. Only authorization/brand identity and the database boundary use controlled doubles. The fake database includes platform rows so a future read-path addition changes observable behavior or triggers the guard.

## Documentation Update

`docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md` will replace the superseded 2026-07-26 "one shared pool" decision with the 2026-08-02 store-first decision:

- L3 is an A47-wide, staff-only platform signal store.
- Only abstract craft metadata crosses into that store.
- No platform signal is injected into workspace prompts, guidelines, Master Lens, or generation.
- ENG-39 remains the only workspace learning source and stays workspace-scoped and operator-approved.
- Any future platform consumer requires a separate ticket and must not become a workspace read path.

The dependency graph will label L3 as the platform signal store rather than a cross-workspace pool.

## Testing Strategy

Implementation follows red-green-refactor:

1. Add rejection-capture tests that fail because `recordRejectionLearning` does not call the platform writer.
2. Add a failure-isolation test that fails because the new behavior is absent, then implement the minimal best-effort hook.
3. Add the import/read-path guard and verify it passes against the intentionally isolated current graph.
4. Add the cross-workspace prompt test and verify workspace A platform data cannot affect workspace B.
5. Run focused platform-learning, ENG-39 learning, isolation, and agent-context tests; then run the repository test suite and TypeScript checks, separating pre-existing failures from ENG-220 regressions.

## Explicit Non-Goals

- No platform signal for approvals or edits.
- No raw rejection text, generated content, client voice, or proprietary material in platform signals.
- No schema, migration, sanitizer, or writer changes.
- No platform-learning reads from generation, review, scoring, prompts, guidelines, or brand loaders.
- No automatic prompt-kit, evaluator, scorer, or reviewer updates.
- No change to the operator-approval lifecycle of `workspace_learning_rules`.
