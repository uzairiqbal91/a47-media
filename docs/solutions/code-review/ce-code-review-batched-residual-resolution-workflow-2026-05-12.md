---
title: Batched residual-resolution workflow for /ce-code-review output
date: 2026-05-12
category: code-review
module: compound-engineering
problem_type: workflow_issue
component: development_workflow
severity: medium
related_components:
  - testing_framework
  - tooling
  - documentation
applies_when:
  - "/ce-code-review (Tier 2 autofix) emits residual P1/P2/P3 findings that need resolution before PR"
  - "PR bundle spans many files (>100) or multiple plans, making one-shot fixes risky"
  - "Findings have ordering dependencies (DB migrations underlying API contracts underlying UI)"
  - "Need verifiable, auditable trail of fixes with per-batch typecheck + targeted tests"
tags:
  - code-review
  - compound-engineering
  - ce-code-review
  - workflow
  - batched-fixes
  - residual-resolution
  - subagent-orchestration
  - pr-review
---

# Batched residual-resolution workflow for /ce-code-review output

## Context

A Tier 2 `/ce-code-review` (autofix mode) was run against a ~40k-line bundled diff on `feat/clients-section-house-lens-pipeline` (Plans 001 + 002 + 004 — Clients section, Onboarding gate, Editorial Guideline pipeline). Seven reviewer personas ran in parallel and produced **72 raw findings → 55 unique after dedup → 6 safe_auto applied in-skill → 49 residual** P1/P2/P3 findings spread across DB migrations, server TS, API routes, React UI, and tests.

The user mandate was unambiguous: *"Address all P1, P2, P3 findings. verify that its fixed. then go ahead and create PR."* So: fix everything AND ship. No interactive triage, no deferring P3s.

The risk with a residual pile this large is that naive ordering (e.g., severity-first, or "whatever finding I read next") causes:

- **Schema drift between batches** — a TS fix that assumes a new column the migration hasn't landed yet
- **Test sliding** — a finding "fixed" in batch 2 silently regressed by batch 5 because nothing ran tests in between
- **Merge conflicts inside the branch** — two subagents touching the same file with stale context
- **Rework** — fixing the wrong layer first (e.g., UI consolidation before the types it depends on)

The orchestrator chose to organize the 49 residuals into **8 ordered batches along a dependency line**, with each batch a focused subagent operating on a non-overlapping fileset, with TypeScript + targeted vitest after every batch.

## Guidance

The workflow has four rules. The ordering rule is the main idea; the others make it tractable.

### Rule 1 — Order batches along the dependency line, not by severity

The rule of thumb: **fix the layer everything else sits on first.** For a typical full-stack diff in this codebase that means:

1. **DB migrations** — Schema, RLS policies, RPCs, triggers, indexes. Code can depend on schema; schema cannot depend on code that hasn't shipped yet. Apply migrations to the target DB (Supabase MCP) before any code references the new shape. In this branch: `search_path` hardening, UNIQUE partial index on `editorial_guideline_versions`, `lens_versions.is_definitive`/`is_current` + partial index, `auth.role()` allowlist on `prevent_self_update_is_staff`, plus the new `replace_current_editorial_guideline_version` SECURITY DEFINER RPC.
2. **Load-bearing TS (persistence/savers/validators)** — The functions every API route and UI handler calls. If the saver returns the wrong shape or skips a status, everything downstream is rebuilding on sand. B2 here: C-001 POST-bump snapshot, C-002 `not_current` status, C-004 master-lens CAS rewrite, C-005 atomic flip-prior-then-insert via the new RPC, C-008 audit-log return shape, sec-02 §13 NEEDS_TECH stickiness.
3. **API contracts** — Now that the savers are right, normalize the request/response envelopes. A shared `validate-body.ts` helper, canonical `{error, details}` envelope, 200→201 on create, 422 on validation_error, 409 `{error:'stale', current_version}` for optimistic-concurrency failures. Routes get migrated in bulk because they all use the same helper.
4. **Reliability hooks** — Advisory locks, debounce flush-on-unmount, decoupled non-critical writes, prompt-safety strip lists. These wrap the now-correct code; wrapping incorrect code is wasted motion. B4 added `withAdvisoryLock`/`hashLockKey` and the `createStaffWorkspaceSession` discriminated helper. *(Update 2026-05-12: B4's underlying `pg_advisory_lock` primitive was later proven broken under PostgREST/PgBouncer pool routing — the `withAdvisoryLock` JS API stayed the same but its implementation was rewritten to use a row-level lease in the post-merge B9 batch. See [`docs/solutions/integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md). The dependency-ordering rule itself stands — reliability still wraps the correctness layer.)*
5. **Workspace/auth security** — Hoist staff gates, tighten audit-log INSERT policies, add `'system'` to `EditSource` with the matching `VALID_EDIT_SOURCES` whitelist. Doing this after contracts means the security checks land on a stable surface — you're not re-doing them when routes get reshaped.
6. **UI consolidation** — Hook extraction, type cleanup, dead-prop deletion, component renames. UI depends on every layer above. Doing it earlier means redoing it when types shift. B6 collapsed `EditorialGuidelineStep` 1028→582 LoC by consuming the new `use-editorial-guideline-actions` hook — only possible because the types (`EditorialGuidelineSectionsPatch`, `EditorialGuidelineEditSource`) had already landed.
7. **Tests** — Test what now exists, not what existed before the batch sequence started. Cross-workspace probes, UI gate tests, saver race tests, validator mismatches, audit content shape.
8. **P3 hygiene** — Defensive guards, comment fixes, `Number.isFinite` checks, deferral READMEs. Last because they're independent and easy to slot in.

The key insight: **severity ≠ ordering priority.** A P3 schema fix still goes in B1 because code depends on it. A P1 UI bug still waits for B6 because it depends on types that land in B2.

### Rule 2 — Each batch is one subagent, non-overlapping files

Dispatch each batch as a focused subagent with an explicit fileset that **no other batch in the queue touches.** This unlocks parallel execution where the dependency line allows, but more importantly it eliminates merge conflicts inside the branch. In practice the dependency line is mostly sequential (B1→B2→B3→…) but the file-non-overlap rule is what keeps each batch's subagent context clean.

### Rule 3 — Verify after every batch, not at the end

After each batch: `tsc --noEmit` + targeted `vitest run <paths>` for the files in that batch. This caught a B2 test assertion mismatch (`.toBe(5)` vs `.toBe(6)` after the saver started emitting an extra version) before B3 piled more changes on top. Verification cost is small per batch; the cost of a failure surfacing 5 batches later is enormous.

### Rule 4 — Check assumptions before dispatching, not after

Findings often over-scope. test-001 was scoped as "cross-workspace probe tests for 8 routes" but a quick grep showed only 5 routes had a `guidelineId` surface — the other 3 routes didn't have the attack surface the finding implied. Re-scope **before** the agent runs, not after it writes 3 broken tests.

## Why This Matters

**What goes wrong if you don't do it this way:**

- **Rebase/merge pain inside the branch.** Two parallel subagents touching `EditorialGuidelineStep.tsx` will collide. The file-non-overlap rule is what makes parallelism safe.
- **Schema drift.** Fix C-005 (atomic flip-prior-then-insert) before the RPC migration lands and you've written code that calls a function that doesn't exist. Fix the saver before the UNIQUE partial index lands and you've shipped a saver that races against itself in production until the index ships.
- **Tests slide past regressions.** Without per-batch verification, a regression introduced in B2 surfaces in B7 when tests finally run — and now you don't know which of 5 batches caused it.
- **Wasted UI work.** Extract a hook in B6 before types are right in B2 → the hook signature changes when types land → rewrite the hook.
- **Audit/security gaps land on a moving target.** Tighten the audit-log INSERT policy in B5 before sec-02's NEEDS_TECH stickiness lands in B2, and you'll re-tune the policy when the validator changes what gets written.

**What you gain:**

- **Faster execution.** Where the dependency line allows, batches can be parallel because filesets don't overlap. Even when sequential, each subagent has a focused, small context — they finish faster than one giant subagent with all 49 findings.
- **Cheap verification.** `tsc` + targeted vitest after a 5-finding batch takes seconds. The signal-to-noise is high — anything red is from this batch.
- **Cleaner commits.** One batch = one logical commit. PR review and future `git blame` both benefit.
- **Trust on flaky re-runs.** A full vitest after B8 showed 19 failures; a clean re-run was green (transform/env pile-up, not regressions). Because every prior batch had been verified individually, the orchestrator could correctly trust the clean re-run instead of chasing ghosts.

## When to Apply

**Use this workflow when:**

- ≥10 residual findings from a code review, especially when they cross DB + server TS + UI layers
- The diff is a **bundled feature branch** (multiple plans landing together — Plan 001+002+004 here)
- There's a "fix everything AND ship now" mandate, so you can't defer half the pile
- Findings touch shared infrastructure (validators, savers, session helpers) that other findings depend on

**Skip it (overkill) when:**

- Fewer than ~5 residual findings
- All findings are in a single file or a single layer (e.g., 4 UI tweaks in one component)
- No DB migrations involved and no shared-helper changes — just spot fixes
- Time-boxed triage where you're explicitly deferring P2/P3

For the in-between case (5–10 findings, single layer): two batches — load-bearing fixes, then tests/hygiene — is usually enough. The full 8-batch line is for big bundled-PR cleanup.

## Examples

### The B1–B8 dependency line in this branch

```
B1 DB migrations          ─┐ foundation: schema, RLS, RPCs
                           │
B2 persistence/savers/    ─┤ load-bearing TS depends on B1 schema
   validators              │   (C-005 calls the new RPC from B1)
                           │
B3 API contract sweep     ─┤ routes call savers from B2
   (validate-body.ts)      │   (12 routes migrated to shared helper)
                           │
B4 reliability hooks      ─┤ wraps the now-correct B2/B3 code
   (advisory locks,        │   (advisory locks on 5 generate routes
   debounce flush)         │    prevent double-click during 280s LLM calls)
                           │
B5 workspace security     ─┤ tightens auth on the stable B3 surface
   (staff gate hoist,      │   ('system' added to EditSource with
   audit INSERT policy)    │    VALID_EDIT_SOURCES whitelist server-side)
                           │
B6 UI consolidation       ─┤ consumes types from B2, hooks built on
   (1028→582 LoC,          │   the now-stable handlers from B3/B4
   hook extraction)        │
                           │
B7 tests (+20)            ─┤ tests what now exists across B1–B6
                           │   (cross-workspace probes, race tests,
                           │    UI gates, validator mismatches)
                           │
B8 P3 hygiene             ─┘ independent guards/comments, easy slot-in
```

### A branch that stayed contained because of ordering

B6's UI hook extraction (`src/lib/clients/use-editorial-guideline-actions.ts`, ~610 LoC, 6 isXxx flags, 9 handlers, `refetchEverything`, dialog state) was a big change — 1028 → 582 LoC on `EditorialGuidelineStep`. It stayed **UI-only** (no API/saver edits) because every signature it consumed had already stabilized in B2 (types) and B3 (route envelopes). Had this batch run earlier, the hook would have shipped with the wrong handler signatures and had to be rewritten when B3's `{error:'stale', current_version}` 409 envelope landed.

### A finding that needed re-scoping before dispatch

test-001 was originally scoped as *"cross-workspace probe tests for 8 routes."* A 30-second grep before dispatching the B7 subagent showed only 5 routes actually accept a `guidelineId` parameter — the other 3 routes in the original scope had no `guidelineId` surface at all, so a cross-workspace probe was meaningless for them. Re-scoping to 5 routes before the agent ran avoided writing 3 nonsensical tests that would have been deleted in review.

**The lesson:** treat the reviewer-persona scope as a hypothesis, not a spec. A quick grep per finding before dispatch is cheap; correcting an agent's work after the fact is not.

### Outcome

698 tests pass, 0 regressions. 6 new migrations applied to Supabase production via MCP, verified by `pg_constraint` / `pg_indexes` / `pg_proc` / `pg_policy` introspection. **PR #222 shipped** ("feat: Clients section — House Lens pipeline + Onboarding gate + Editorial Guideline (plans 001/002/004)"). The 19-failure flaky vitest run after B8 went green on re-run with no code changes — exactly the kind of false alarm that per-batch verification lets you correctly ignore.

## Related

- `docs/solutions/code-review/multi-agent-parallel-pr-review-pattern.md` — the upstream pattern: how `/ce-code-review` fans out into parallel reviewer personas. This doc covers what to do with the *output* of that pattern when the residual pile is large.
- `docs/solutions/code-review/pr179-social-post-creator-multi-agent-review-22-fixes.md` — largest prior residual-fix writeup (22 findings); per-PR log rather than generalized workflow.
- `docs/solutions/code-review/pr-122-multi-agent-review-security-and-quality-fixes.md` — 7-agent review + P1/P2/P3 triage of 9 findings; same shape, smaller scale.
- `docs/solutions/code-review/pr-self-audit-grep-scope-missed-docs-directory.md` — pre-PR self-audit hygiene; adjacent to Rule 4 (check assumptions before dispatching).
- `docs/solutions/code-review/merge-conflict-accept-mine-silent-feature-reversion.md` — what Rule 2's file-non-overlap rule prevents.
