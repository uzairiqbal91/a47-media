---
title: Guideline Verdict Coverage Diagnosis - Plan
type: chore
date: 2026-08-20
topic: eng368-guideline-verdict-coverage
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Guideline Verdict Coverage Diagnosis - Plan

## Goal Capsule

- **Objective:** Every content output in the ENG-368 measurement window that carries no guideline verdict is attributed to a named, evidence-backed cause; the §15 coverage and violation rates are restated over populations that can actually be judged; and the fixes that emerge are routed as follow-up tickets so ENG-313 can decide on enforcement from trustworthy numbers.
- **Means:** A committed read-only investigation script over production rows, plus a findings report and Linear routing (KTD1, KTD7).
- **Product authority:** Linear ENG-368 (including its two do-nots) plus the brainstorm dialogue. Fixing any cause found, and the ENG-313 go/no-go itself, are not active scope.
- **Stop conditions:** Stop and surface — rather than widening into log forensics, fixes, or backfills — if bucket sums cannot reconcile to the re-derived total, or if evidence shows attribution from stored row data is impossible for a material share of rows.
- **Open blockers:** None.

---

## Product Contract

### Summary

A read-only diagnosis that sorts each of the ~193 unverdicted content outputs into a named cause bucket, publishes corrected §15 coverage numbers whose populations are stated explicitly, and files follow-up tickets for whatever fixes the buckets reveal.

### Problem Frame

Measured 2026-08-20 across live workspaces (last 14 days): 193 of 209 content outputs (92.3%) carry no `guideline_verdict` at all, so the §15 compliance check — the gate that judges a piece against the client's own standing editorial rules — sees fewer than 1 in 12 articles. Of the 16 it did judge, 7 came back `violated`, but that 44% figure sits on a sample too small and possibly too biased to act on. The ENG-313 decision on switching on publish blocking is parked until the coverage collapse is explained.

Code verification (2026-08-20, commit `685a3950`) showed the ticket's candidate list is incomplete and partly aimed at the wrong system: the verdict column and its writing code shipped together on 2026-08-17 — mid-measurement-window; a workspace with no rules writes `not_applicable` rather than nothing, yet `not_applicable` is absent from the measured table; and the `HOUSE_DEFAULT_CONSTRAINTS` / `CONSTRAINT_ENFORCEMENT_*` machinery the ticket cites belongs to the separate constraint-enforcement loop, not to this check.

### Key Decisions

- **Diagnose and route, not fix.** The candidate causes need materially different fixes, so nothing is built until the attribution lands; each needed fix becomes its own ticket. Chosen in dialogue over diagnose-and-fix and diagnose-plus-ENG-313-verdict. Governs R8, R10, R11.
- **Full accounting over dominant-cause-only.** A biased judged sample makes the 44% violation rate untrustworthy; only attributing every unverdicted row repairs the denominator. Governs R1, R6.
- **The §15 guideline check and the constraint-enforcement loop are treated as distinct systems throughout.** Different modules, differently named switches with opposite defaults; the ticket conflates them and the report corrects that. Governs R12.
- **Pre-ship rows are split out before any cause analysis.** The verdict column shipped inside the measurement window, so rows predating it would otherwise pollute every bucket. Governs R3.

### Requirements

**Attribution**

- R1. Every output in the measurement population lacking a guideline verdict is assigned to exactly one cause bucket, with the assignment derivable from recorded evidence (row fields, timestamps, logs) rather than inference. Rows no bucket explains land in an explicit `unexplained` bucket that is sized and reported, never absorbed.
- R2. The starting bucket set is: (1) row created before the verdict feature shipped; (2) output is not article-format text, which never enters the check by design; (3) article body unresolved at check time, a structural skip; (4) output created on a path that never reaches the pipeline check (agent media bridge); (5) workspace's §15 enforcement switch off; (6) judge failure not recorded. New buckets may be added when evidence demands them.
- R3. The population is partitioned by creation date against the verdict feature's actual ship date before any other breakdown runs.
- R4. The diagnosis positively establishes whether judge failures are being silently swallowed — either `judge_failed` genuinely never occurred in the window, or it occurred and was not recorded; one of the two is demonstrated.
- R5. The original ENG-368 measurement is re-derived and reconciled, including whether `not_applicable` verdicts were counted as "never judged".

```mermaid
flowchart TB
  A[Unverdicted output] --> B{Created before verdict feature shipped?}
  B -->|yes| B1[Bucket 1: pre-ship row]
  B -->|no| C{Article-format text?}
  C -->|no| C1[Bucket 2: format never enters the check]
  C -->|yes| D{Reached the pipeline check at all?}
  D -->|no| D1[Bucket 4: separate creation path]
  D -->|yes| E{Workspace switch on?}
  E -->|no| E1[Bucket 5: switch off]
  E -->|yes| F{Article body resolved?}
  F -->|no| F1[Bucket 3: body unresolved skip]
  F -->|yes| G[Bucket 6 or unexplained: evidence decides]
```

**Corrected numbers**

- R6. A corrected coverage rate is published over the judgeable population — outputs that can, by design, receive a verdict — and every rate in the report names its numerator and denominator populations explicitly.
- R7. The violation-rate estimate is restated with its population and sample-size caveat, or replaced by a corrected figure.

**Routing**

- R8. The diagnosis lands on ENG-368 as a written report with per-bucket counts and the evidence behind each, and a follow-up ticket is filed for each cause that needs a fix, linked back to ENG-368.
- R9. ENG-313 receives the corrected numbers so its enforcement decision can proceed; this work does not make that decision.
- R10. ENG-371 receives a same-root-cause verdict — whether the `article_requirements_status` NULL collapse shares a cause with this one, yes or no with a one-line reason — and nothing more.

**Method constraints**

- R11. The diagnosis is read-only: no schema changes, no behavior changes, no backfills of historical rows.
- R12. All analysis and reporting keep the §15 guideline check and the constraint-enforcement loop distinct, naming which system each finding belongs to.

### Acceptance Examples

- AE1. **Covers R1, R2, R3.** Given an output with a NULL verdict created before the verdict feature shipped, it lands in the pre-ship bucket and no other, regardless of its format or workspace.
- AE2. **Covers R1.** Given a NULL-verdict article created after ship on the pipeline path with the workspace switch on and a resolved body, and no recorded evidence explains the absence, the report sizes it under `unexplained` rather than force-fitting a bucket.
- AE3. **Covers R5, R6.** If some of the 193 turn out to hold `not_applicable` verdicts, the report restates the original table and states that the original measurement lumped a written verdict into "never judged".
- AE4. **Covers R6.** Every published rate reads with its population attached — e.g. "of article-format outputs created after the ship date on the pipeline path" — and a rate with an unnamed denominator fails the report's own review.

### Success Criteria

- Bucket counts sum to the re-derived unverdicted total, with any residual explicitly sized as `unexplained`.
- The ENG-313 enforcement decision can be argued from the report's numbers alone, without re-querying production.

### Scope Boundaries

- No fix for any cause found — each needed fix is routed as its own ticket.
- No ENG-313 go/no-go verdict.
- No raising coverage by loosening what counts as a violation (carried from the ticket's do-nots).
- No ENG-371 fix; that ticket only gets the same-cause verdict (R10).
- No backfill of NULL verdicts on historical rows.
- No log forensics beyond spot-checks (KTD2); server logs do not reliably span the window.

### Dependencies / Assumptions

- Production row access via the repo's investigation-script pattern: `.env.local` supplies `NEXT_PUBLIC_SUPABASE_URL` and the service-role key, read by a `scripts/` tsx script (KTD1).
- Linear access for the routing steps (report comment, corrected numbers, follow-up tickets).
- The ship boundary starts from commit `6f0583d6` (2026-08-17T15:12:10+08:00, PR #585) but is confirmed empirically per KTD4, because the migration was applied to prod by hand and may not be atomic with the code deploy.
- Code evidence is current as of commit `685a3950` (2026-08-20); the wiring map in Sources is re-checked if the pipeline changes before execution.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the diagnosis only. The surrounding work, as currently understood — not a committed roadmap:

- ENG-313 (enforcement go/no-go) — **Depends on** this diagnosis; decided separately once the corrected numbers land. Note for that decision: publish-blocking (PR #586) is still unshipped, so §15 runs check-only in production today.
- Follow-up fix tickets — **Enabled by** this diagnosis; one per cause that needs fixing, scoped after attribution.
- ENG-371 (`article_requirements_status` NULL collapse) — **Shares** a suspected root-cause shape; this plan delivers only the same-cause verdict (R10). **Still to decide:** whether its fix merges with any follow-up ticket here.
- ENG-327 / PR #586 (recording §15 length violations) — **Can proceed independently of** this work.

### Sources / Research

Verified against the codebase 2026-08-20 (commit `685a3950`); pointers are the diagnosis's starting map:

- Check wiring: `src/lib/automation/pipeline.ts:1951` (article-only gate `isArticleTextFormat && !articleRequirementsBodyUnresolved`), `:1953` (workspace switch), `:2188-2195` (verdict written only when set — otherwise the column stays NULL).
- Silent skip routes: non-article format; unresolved article body (`pipeline.ts:1799`, comment at `:1940-1944` — "saved carrying `unchecked` and a NULL verdict, which publishes"); switch off (logged as a `console.warn` only, `:1954-1962`).
- Verdict storage: `content_outputs.guideline_verdict` / `guideline_verdict_body_hash` / `guideline_check`, added by `supabase/migrations/20260817_content_output_guideline_verdict.sql`; server-managed, `service_role`-only writes. Migration header requires by-hand prod application before the code deploy.
- Verdict values: `src/lib/content/guideline-verdict.ts:30-36` — five values, including `not_applicable` and `stale_after_violation`, both absent from the ticket's table. Only `violated` / `stale_after_violation` block at publish; NULL always publishes.
- Judge: `src/lib/content/red-line-check.ts:332` (`checkGuidelineCompliance` never throws; every internal failure returns `judge_failed`); pass wrapper `src/lib/content/guideline-check-pass.ts:102`; the pipeline's catch also writes `judge_failed` (`pipeline.ts:2028-2046`).
- This check's switch: `src/lib/content/guideline-enforcement-flag.ts` — `GUIDELINE_ENFORCEMENT_ENABLED` / `GUIDELINE_ENFORCEMENT_WORKSPACES`, default ON.
- The distinct system: `src/lib/content/slop/enforce-constraints.ts` — `CONSTRAINT_ENFORCEMENT_*` (default OFF) and the `HOUSE_DEFAULT_CONSTRAINTS` fallback (`src/lib/lens/writer-constraints.ts:733`); the ticket's candidate list borrows this system's vocabulary.
- Path that bypasses the check entirely: `src/lib/agent/media-bridge.ts` — two `content_outputs` insert sites (~lines 297-298, 409-410) whose payloads never mention `guideline_verdict`; their rows carry an agent media/storyboard marker in `content->>'kind'`.
- Format reconstruction: no stored format column on `content_outputs`; article-ness is derivable via `runs.format_spec_id → format_specs.spec_name/format` (join shape at `pipeline.ts:717-736`) plus `runs.metadata` format intent (`src/lib/content/format-intent.ts:234`), replicating `isArticleTextRequest` (`src/lib/automation/article-text-format.ts:25-32`).
- Skip-cause discrimination: `article_requirements_check->>'failureReason'` — `'the writer output had no resolvable article body'` (`pipeline.ts:1804`, gates off §15) vs the `'the requirements arm threw:'` prefix (`pipeline.ts:1924`, does not gate off §15). `article_requirements_status = 'unchecked'` alone is ambiguous (`pipeline.ts:856-857`).
- Ship history: CHECK = PR #585, commit `6f0583d6` (2026-08-17T15:12:10+08:00, migration + verdict write in one commit); HASH FIX = PR #587; BLOCK = PR #586, unshipped as of 2026-08-20 (`src/lib/content/publish-guideline-gate.ts` absent from `main`).
- Investigation precedents: `scripts/eng271-null-content-probe.ts`, `scripts/eng276-verify-live.ts` (read-only prod script pattern); `docs/analysis/2026-08-18-eng287-attribution-investigation.md` and `docs/plans/2026-08-18-1407-chore-eng287-attribution-investigation-plan.md` (report and plan shape).
- Institutional learnings: `docs/solutions/conventions/a-repair-layer-is-a-liability-on-a-judge.md` (denominator = `compliant` + `violated` only), `a-correct-skip-must-record-that-it-skipped.md`, `a-trailing-window-alarm-first-fires-on-the-days-its-own-fix-repaired.md` (per-cohort rates), `a-registered-rule-is-not-a-rule-that-can-act.md` (verify the switch against data), `a-hash-that-binds-two-seams-must-be-tested-across-both.md` (CHECK/BLOCK split).
- Tickets: ENG-368 (numbers, candidates, do-nots), ENG-313, ENG-327, ENG-263, ENG-251, ENG-371, ENG-370.

---

## Planning Contract

Product Contract preservation: unchanged in meaning; both Outstanding Questions (Deferred to Planning) were resolved during planning and now live as KTD7 and KTD8; the Dependencies / Assumptions ship-date entry was refined with the pinned commit evidence. No R/AE changes.

### Key Technical Decisions

- KTD1. **Diagnosis vehicle: a committed read-only script, `scripts/eng368-verdict-coverage.ts`, run with `npx tsx`.** Follows the ENG-271/276 investigation pattern — self-loads `.env.local`, service-role supabase-js client with `persistSession: false`, header declaring it read-only. Chosen over ad-hoc SQL: the script is committable, re-runnable evidence. Raw `SUPABASE_DB_URL` + `pg` stays reserved for schema comparisons, per repo convention.
- KTD2. **Attribution from stored row data only; logs are at most a spot-check.** (session-settled: user-approved — chosen over log forensics: the switch-off skip is a `console.warn` on serverless with short retention, so logs cannot span the 14-day window; unattributable rows land in the sized `unexplained` bucket.) Cites R1, R2.
- KTD3. **Article-ness reconstructed via the runs join, replicating `isArticleTextRequest`.** True when `format_specs.spec_name` is `Blog Post Long` / `Blog Post Short`, or the run's stored format intent is modality `text` with `textKind` `article`; automation/cron runs reduce to the spec-name check alone. Media-bridge rows sub-label bucket 2 by their `content->>'kind'` marker so the report can show creation path without breaking the one-bucket rule. Cites R2.
- KTD4. **Ship boundary pinned empirically, starting from commit `6f0583d6`.** Migration and verdict-write code shipped in one commit (2026-08-17T15:12:10+08:00, PR #585, auto-deploy on push), but the migration was hand-applied — so the effective boundary is confirmed against the earliest verdict-bearing row before R3's partition is drawn. Governs R3.
- KTD5. **Switch-off bucket judged against the switch's current production value.** (session-settled: user-approved — chosen over assuming default-ON: no history of past env values exists, so if the value changed mid-window the report carries that caveat rather than certainty.) Existence via `vercel env ls production`; the value via the Vercel dashboard or observed runtime behavior — never `vercel env pull`, which returns empty strings for Sensitive vars. Cites R2, R6.
- KTD6. **Rate convention: judged means verdict in {`compliant`, `violated`}; every rate is cohort-split by the ship boundary.** `not_applicable` and `judge_failed` are reported as their own rows, never inside the judged-rate denominator (repo convention per `a-repair-layer-is-a-liability-on-a-judge.md`); pre-ship and post-ship cohorts are never blended into one lifetime figure (per the trailing-window learning). Governs R5, R6, R7.
- KTD7. **Report artifact: `docs/analysis/<date>-eng368-verdict-coverage.md`, ENG-287 header convention.** `**Date:** … · **Issue:** ENG-368 · **Plan:** [link]` plus `**Method:** … at head <sha>`; the ENG-368 Linear comment links it. Resolves the report-location question the brainstorm deferred. Cites R8.
- KTD8. **Skip-cause discrimination via `article_requirements_check->>'failureReason'`.** The no-resolvable-body value marks the true §15 gate-off (bucket 3); the `the requirements arm threw:` prefix marks a row where §15 still ran — such a row with a NULL verdict is evidence for bucket 6 / `unexplained`, not bucket 3. `article_requirements_status` alone cannot make this cut. Resolves the skip-discrimination question the brainstorm deferred. Cites R2, R4.

### High-Level Technical Design

Evidence map — which stored field decides each bucket (classification order is the R2 decision tree in the Product Contract):

| Bucket | Deciding evidence | Source |
|---|---|---|
| 1 pre-ship | `created_at` before the pinned boundary | `content_outputs.created_at` vs KTD4 instant |
| 2 non-article format | fails the `isArticleTextRequest` reconstruction | `runs.format_spec_id → format_specs.spec_name`; `runs.metadata` intent (KTD3) |
| 4 separate path | agent media/storyboard marker (sub-labels bucket 2; standalone only for article-shaped rows off-pipeline) | `content_outputs.content->>'kind'` |
| 5 switch off | workspace absent from the switch's current value | `client_workspace_id` vs `GUIDELINE_ENFORCEMENT_WORKSPACES` (KTD5) |
| 3 body unresolved | no-resolvable-body failure reason | `article_requirements_check->>'failureReason'` (KTD8) |
| 6 / unexplained | residual after all above | sized and reported per R1; the residual is itself the evidence R4 weighs |

### Sequencing

U1 → U2 → U3 → U4; strictly linear — each unit consumes the previous unit's outputs.

---

## Implementation Units

### U1. Pin the boundary and re-derive the measurement

- **Goal:** Reproduce the ticket's 209/193/9/7 table over an explicitly stated window and population, and pin the verdict feature's effective ship instant.
- **Requirements:** R3, R5. Covers AE3.
- **Dependencies:** None.
- **Files:** `scripts/eng368-verdict-coverage.ts` (new).
- **Approach:**
  1. Record the git boundary: commit `6f0583d6` and its timestamp (KTD4).
  2. Query the earliest `content_outputs` row carrying any non-NULL `guideline_verdict`; the later of the two instants is the working boundary, printed with both pieces of evidence.
  3. Re-derive the ticket's table — last 14 days from 2026-08-20, live workspaces — printing the exact filters used, with `not_applicable` and `stale_after_violation` counted as their own rows. State "live workspaces" as an explicit queryable predicate; if ENG-368 does not record the original measurement's filters, print the predicate the script chose and attribute any unreconciled delta to the population definition.
  4. Reconcile against the ticket's numbers; print and explain any delta.
- **Test scenarios:** Test expectation: none — read-only investigation script; correctness is proven by the reconciliation outputs in Verification.
- **Verification:** The script prints the boundary instant with its evidence, and either matches the ticket's table or explains the delta; no table row is silently dropped.

### U2. Bucket attribution

- **Goal:** Assign every unverdicted row in the window to exactly one bucket per the R2 decision tree.
- **Requirements:** R1, R2, R3, R4; KTD2, KTD3, KTD5, KTD8. Covers AE1, AE2.
- **Dependencies:** U1 (boundary and population).
- **Files:** `scripts/eng368-verdict-coverage.ts`.
- **Approach:**
  1. Classify in the R2 decision-tree order: pre-ship → article-format (KTD3) → creation path (`content->>'kind'`) → switch (KTD5) → body-unresolved (KTD8) → residual.
  2. Sub-label bucket 2 rows by creation-path marker so the report can show how much of the format bucket is agent media.
  3. For R4: count `judge_failed` verdicts in the window, and treat post-boundary, article-format, switch-on, body-resolved rows with NULL verdicts — the residual — as the candidate evidence of unrecorded failures; state which of R4's two outcomes the data demonstrates.
  4. Print each bucket's defining predicate beside its count; assert bucket counts sum to the unverdicted total. Also count rows matching more than one bucket predicate (for example switch-off and body-unresolved together) and report the overlap, so the classification order cannot silently misstate a cause.
- **Test scenarios:** Test expectation: none — read-only investigation script; the sum assertion in the script is the correctness check.
- **Verification:** Bucket counts sum exactly to the re-derived unverdicted total; every bucket prints its predicate; the residual is sized, never absorbed.

### U3. Corrected rates and the ENG-371 same-cause check

- **Goal:** Publish coverage and violation rates with explicit populations, and decide whether ENG-371's NULL collapse shares this diagnosis's cause.
- **Requirements:** R6, R7, R10; KTD6. Covers AE4.
- **Dependencies:** U2.
- **Files:** `scripts/eng368-verdict-coverage.ts`.
- **Approach:**
  1. Define the judgeable population: post-boundary, pipeline-path, article-format, switch-on rows.
  2. Print coverage (share of judgeable rows carrying any verdict) and the judged rate per KTD6's denominator, each with numerator and denominator named; violation rate over `compliant` + `violated` with its n.
  3. ENG-371 check: `article_requirements_status` is written only when the format is scalar-article text and the workspace's lens configures article requirements (`pipeline.ts:1772`) — count its NULLs against that gating and state, yes or no with one line, whether the 1,739/1,740 collapse is the same structural-skip shape as this diagnosis.
- **Test scenarios:** Test expectation: none — read-only investigation script; AE4's named-denominator rule is enforced in U4's report review.
- **Verification:** Every printed rate names both populations; the ENG-371 answer is a yes/no plus one line of reason.

### U4. Findings report and Linear routing

- **Goal:** Land the durable report and complete all routing.
- **Requirements:** R8, R9, R10, R12. Covers AE4.
- **Dependencies:** U1–U3.
- **Files:** `docs/analysis/<date>-eng368-verdict-coverage.md` (new; date at write).
- **Approach:**
  1. Write the report per KTD7's header convention: per-bucket counts with evidence, cohort-split rates per KTD6, and an explicit measurement-artifact vs live-gap verdict per bucket.
  2. State plainly that §15 is check-only in production (BLOCK PR #586 unshipped) and keep the §15 check and the constraint-enforcement loop named as distinct systems (R12).
  3. Route on Linear: comment the report on ENG-368; post the corrected numbers to ENG-313 without an enforcement recommendation; post the same-cause verdict to ENG-371; file one follow-up ticket per cause needing a fix, each linked to ENG-368.
- **Test scenarios:** Test expectation: none — documentation and ticket routing; verified by the checks below.
- **Verification:** Report exists in `docs/analysis/` with the convention header; no rate in it has an unnamed denominator (AE4); the report lists the URLs of every Linear comment and follow-up ticket it created.

---

## Verification Contract

| Check | Command / method | Proves |
|---|---|---|
| Read-only diff | `git status --porcelain` | Every changed path starts with `docs/` or `scripts/`; nothing under `src/` or `supabase/` changed (R11) |
| Script runs clean | `npx tsx scripts/eng368-verdict-coverage.ts` | All queries are reads; the built-in sum assertion passes (R1) |
| Reconciliation | script output | Bucket counts sum to the unverdicted total; the original table is matched or its delta explained (R5) |
| Rate hygiene | report review | Every rate names numerator and denominator populations (R6, AE4) |
| Routing complete | Linear | ENG-368 report comment, ENG-313 numbers comment, ENG-371 verdict comment, and follow-up tickets exist and interlink (R8–R10) |

No Vitest run is required: the diagnosis changes no `src/` code and adds no tests.

---

## Definition of Done

- Every unverdicted row in the window is in exactly one bucket, or in the sized `unexplained` residual (R1).
- R4's question is answered with a demonstrated outcome, not a guess.
- Corrected coverage and violation rates are published with explicit, cohort-split populations (R6, R7, KTD6).
- The report lives in `docs/analysis/` and is linked from ENG-368; ENG-313 and ENG-371 have their comments; one follow-up ticket exists per fixable cause (R8–R10).
- The working tree touches only `docs/` and `scripts/`; no schema, behavior, or data changes shipped (R11).
- Exploratory query variants that did not make the final script are removed, not left in the diff.
