---
title: Tag deferred-reactivation contracts inline; verify plan promises with static smoke tests
date: 2026-05-13
category: conventions
module: clients-section
problem_type: convention
component: development_workflow
severity: high
related_components:
  - documentation
  - testing_framework
tags:
  - reactivation-contract
  - deferred-features
  - code-review-false-positives
  - auto-fix-safety
  - static-smoke-test
  - intentionally-unused-code
  - pipeline-stepper
  - plan-promise-verification
applies_when:
  - "A plan promises that a hidden/deferred step or feature can be re-enabled by toggling a single switch (array entry, feature flag, route registration)"
  - "Code review or auto-fix flags props, imports, fields, or branches as dead or unused but they exist to preserve a deferred-reactivation contract"
  - "A multi-finding auto-fix pass is about to apply maintainability suggestions across components that participate in a deferred workflow"
  - "PR review surfaces a 'looks wrong, but is intentional' false positive in code adjacent to a reactivation switch"
related_features:
  - clients-house-lens-workflow
  - pipeline-stepper
  - editorial-guideline-step
  - qa-lens-step
---

# Tag deferred-reactivation contracts inline; verify plan promises with static smoke tests

## Context

PR #229 streamlined the Clients-section House Lens pipeline from 5 visible steps down to 3, hiding the Q&A Lens and Editorial Guideline steps. The plan included an explicit reactivation contract — labeled **R29** in the plan body:

> "Q&A Lens and Editorial Guideline pipeline steps are hidden but their code, routes, validators, and tables are preserved unchanged — reactivation is just adding entries back to `PIPELINE_STEPS`."

That promise was institutional value: the team chose not to delete a complex pipeline because product direction might pull it back within weeks.

During the same PR's multi-agent code review, a maintainability auto-fix flagged 7 props on `PipelineStepperProps` as "dead — declared but never read in the component body." The finding was technically true under the streamlined 3-step flow. The fixer removed:

- 7 props from `PipelineStepperProps` and the matching passthrough in `ClientDetailLayoutProps` / `<ClientDetailLayout>`
- Upstream computations in `src/app/dashboard/clients/[workspaceId]/page.tsx`: the `loadCurrentEditorialGuideline` import, the `editorialGuidelineState` element of `Promise.all`, the `masterLensDefinitive{Set,At}` lookup block, the `sampleInputsUpdatedAt` derivation, and the `currentUserDisplayName` lookup

The props were not dead. They fed `EditorialGuidelineStep` — currently hidden but preserved per R29. Removing them silently broke the plan's reactivation guarantee. Anyone later re-adding `editorial_guideline` to `PIPELINE_STEPS` would render the step with no data and a wall of TypeScript errors. The violation was caught by a *static smoke test* before the post-merge UI walkthrough; the revert + comment-tag landed as commit `17fcd484`, squashed into `d327bec8` on `main` (2026-05-13).

## Guidance

When a plan promises that hidden/deferred code will be reactivated later, **encode that promise inline at the code site** — not just in the PR body. Two practices, used together:

### 1. Tag reactivation reservations with an explicit comment block

Name the contract (e.g. `R29`), name the consumer surface, and state what would break if the code were removed. Place the comment directly above the props, fields, exports, or routes being preserved:

```typescript
export interface PipelineStepperProps {
  workspaceId: string
  workspaceName: string
  // ... active props ...
  initialSampleInputs: string[]
  // R29 reactivation reservations — these props feed `EditorialGuidelineStep`
  // (currently hidden) when its entry is re-added to `PIPELINE_STEPS`. They
  // look unused under the streamlined 3-step flow but are NOT dead code:
  // removing them silently breaks the plan's reactivation guarantee. Do not
  // delete without coordinating with the Editorial Guideline reactivation
  // plan.
  currentGuidelineVersion: EditorialGuidelineVersion | null
  guidelineVersions: EditorialGuidelineVersion[]
  masterLensDefinitiveSet: boolean
  masterLensDefinitiveAt: string | null
  sampleInputsUpdatedAt: string | null
  currentUserId: string
  currentUserDisplayName: string
}
```

The format is deliberate:

- **Contract identifier first** (`R29 reactivation reservations`) so future readers can grep the plan for context
- **Named consumer surface** (`feed EditorialGuidelineStep when its entry is re-added to PIPELINE_STEPS`) so the reactivation path is explicit
- **Explicit "NOT dead code" assertion** so an automated reviewer cannot read this as ambiguous
- **A directive about coordination** (do not delete without coordinating with the reactivation plan) to push the decision back to a human

A precedent already exists in this codebase: `src/components/clients/QaLensStep.tsx` carries an `R24` reactivation reservation. Use the same `R<NN>` naming for new reservations so they are greppable as a class.

### 2. Verify the contract with a static smoke test before merging

Run this before any PR that touches the deferred surface or its feeders:

```text
1. Read the hidden component's prop signature (what it needs).
2. Temporarily wire it up at the entry point:
   - re-add its entry(ies) to PIPELINE_STEPS (or analogous registry)
   - re-add its renderContent branch(es) (or analogous mount point)
   - re-import the hidden component
3. Run `npx tsc --noEmit` and the targeted tests for the affected files.
4. TypeScript errors reveal contract breaks (missing props, renamed
   identifiers, broken imports). Test failures (other than intentional
   locked-shape assertions like "exactly 3 steps") reveal behavioral drift.
5. Revert the temporary wiring.
```

This catches reactivation-contract breaks in ~5 minutes vs. a 45-minute UI walkthrough, and it covers drift that a UI walkthrough cannot see (the hidden surface is not rendered).

## Why This Matters

Automated reviewers and auto-fix tooling operate on **what the code says, not what an external PR description says**. `CLAUDE.md`'s sub-agent guidance already warns reviewers to "check comments, commit messages, PR description, or surrounding code for evidence of intent before flagging." In practice, reviewers reliably see comments and surrounding code; they unreliably see PR bodies, which live in a different tool surface and a different agent session. **A free-floating PR-body promise rots.** The next contributor — human or agent — has no inline signal that the code is intentionally preserved.

Without the inline tag, the failure mode is silent:

- A maintainability auto-fix removes the "dead" props.
- TypeScript still compiles (the props are gone from the type, the component never reads them).
- Reactivation later requires a forensic git-archeology pass to reconstruct the deleted feeders.
- The plan's reactivation guarantee silently degrades from "add one line to `PIPELINE_STEPS`" to "rewrite the wiring."

The static smoke test matters because **contract verification at merge time is cheaper than contract recovery at reactivation time** — and TypeScript can verify the contract in seconds.

## When to Apply

- A plan or PR explicitly promises that hidden, gated, or deferred code will be reactivated by a known small change (flag flip, config entry, route re-add, array entry).
- Code is being hidden behind a feature flag or removed from a router/registry but preserved in the tree for near-term reactivation.
- Tables, routes, validators, props, or exports look "unused" but are intentionally retained for an upcoming product direction.
- An auto-fix or reviewer is about to remove "dead" surface area in a file touched by a recent hide/streamline PR — check for reactivation reservations before accepting.
- You are about to merge a PR that streamlines a multi-step pipeline, multi-tab UI, or multi-route surface and the plan says hidden surfaces will return.

## Examples

**The catch (PR #229, May 2026):** During post-review, the orchestrator was about to run a UI smoke test. Before that, it looked up `EditorialGuidelineStep`'s prop signature to wire a static smoke test (temporarily re-add `qa` + `editorial_guideline` to `PIPELINE_STEPS`, run `npx tsc --noEmit`). `EditorialGuidelineStep` needs all 7 props the auto-fix had just removed. TypeScript would have failed immediately on reactivation. Reverted the auto-fix, restored the 7 props and their upstream feeders, and added the `// R29 reactivation reservations` comment block shown in the Guidance section above (commit `17fcd484`).

**The contrast — why the inline comment is load-bearing:** The `CLAUDE.md` sub-agent guidance ("check comments... for evidence of intent before flagging") was already in place, but the maintainability reviewer fired its finding anyway because there was no inline comment to check — only the PR body, which lived outside the reviewer's context window. The lesson is to rely on **inline code signals**, not external docs, to convey intent to future automated review passes.

**Generalization beyond this specific case:** The same pattern applies to (a) DB columns intentionally kept after a feature flag turns off writes, (b) API routes left mounted but unreachable from the UI pending a re-enable, (c) validators retained for a payload variant that's temporarily disabled, (d) exports preserved for downstream consumers behind a flag, (e) optional fields on TypeScript types that are deferred-feature reservations. In each case, an inline `// <ContractID> reservation — required by <consumer> when <condition>` comment plus a static smoke test on the consumer surface protects the contract.

## Related

- [QaLensStep useState prop mount-capture stale display](../ui-bugs/qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md) — same component family, demonstrates the `RXX` reactivation-reservation convention already in use (`R24`)
- [ce-code-review batched residual resolution workflow](../code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md) — workflow lens on the multi-agent review process that produced this finding
- [Removing dead dashboard routes](../best-practices/removing-dead-dashboard-routes.md) — contrasting pattern: when removal is right (deprecation), vs. when reservation is right (planned reactivation)
- [Multi-agent parallel PR review pattern](../code-review/multi-agent-parallel-pr-review-pattern.md) — names the maintainability reviewer agent that flags "dead code"; the inline-comment convention is what teaches that agent to skip reservation surfaces
- PR #229 (squash-merged as commit `d327bec8` on `main`, 2026-05-13)
- Revert commit `17fcd484` — restored the 7 props with the `R29 reactivation reservations` comment block
- Original plan: `docs/plans/2026-05-13-001-feat-clients-house-lens-workflow-streamline-plan.md` — R29 promise
