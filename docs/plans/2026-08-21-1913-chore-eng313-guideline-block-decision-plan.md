---
title: Guideline Publish-Block Go/No-Go - Plan
type: chore
date: 2026-08-21
topic: eng313-guideline-block-decision
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Guideline Publish-Block Go/No-Go - Plan

## Goal Capsule

- **Objective:** Staff can decide, on recorded evidence, whether guideline violations should start blocking publication — and a "go" lands safely: every workspace at once, with a named watch plan and a known off-switch.
- **Means:** Pull the compliance data with read-only scripts (KTD1, KTD2), hand-check the refusing verdicts, verify the held block branch still lands (KTD5), and record the call on ENG-313.
- **Product authority:** ENG-313 (the decision bars and the week-long window); docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md (stop conditions, U6–U8 = the block).
- **Stop conditions:** No merge before the watch window closes 2026-08-24. No merge while the deployed grandfather boundary disagrees with the pinned ship instant (R16). A no-go verdict ends the run at the memo — nothing merges.
- **Open blockers:** The watch window closes 2026-08-24 — the binding go/no-go cannot land earlier. A preview pull before then is in scope; the merge is not.

---

## Product Contract

Product Contract preservation: extended, no scope change to R1–R11 — R12–R17, AE4–AE5, and two Key Decisions added from planning research and the confirmed scoping synthesis.

### Summary

A decision package for enabling the §15 publish block: read the guideline verdicts the live detect-only check has been recording, hand-check the violations in plain English, verify the held block PR (#586) is still landable, and deliver a go/no-go against the ticket's bars — with a day-one watch plan attached to any "go".

### Problem Frame

The guideline check has run detect-only since 2026-08-17, judging every finished piece against the client's own §15 rules and recording a verdict that blocks nothing. Turning the same verdict into a publish refusal is one merge away — and refusing a client's paid article on an uncalibrated judge is a mistake this product has made before and had to withdraw.

ENG-313 exists to make that call on data: it names the bars and the window. Since it was written, three facts moved. The coverage bug that hid most verdicts was fixed (#623, live 2026-08-20), so the numbers are finally trustworthy. The blocked-piece explanation panel shipped (ENG-370, #634), so a refusal now explains itself to the operator. And PR #586 — the block itself — is **closed** on GitHub, not "held open" as the ticket says, so a "go" must also resurrect that PR.

### Key Decisions

- **Measure first, touch nothing.** The package changes no checker, judge, or repair code. (session-settled: user-directed — chosen over merge-prep or mute-threshold work: judge the gate on recorded data before anyone touches it.) Governs R1–R5.
- **All workspaces at once on "go".** (session-settled: user-directed — chosen over a staged or dogfood-first rollout: the report already watches each workspace separately, and one lever keeps the rollout legible.) Governs R10, R11.
- **The ticket's bars and week-long window stand.** The binding call waits for the window closing 2026-08-24; an earlier pull is a preview. (session-settled: user-approved — clean early data does not shortcut the window.) Governs R8.
- **The hand-check is pre-screened.** The agent summarizes each violated verdict in plain English; the operator confirms summaries rather than reading raw articles. (session-settled: user-approved.) Governs R4, R5.
- **The hand-check informs the call; it does not gate it.** No invented numeric false-positive bar — the memo states the counted estimate and the operator weighs it. Governs R5, R8.
- **The pre-merge backlog sweep is in scope.** Pieces already carrying refusing verdicts must not hit surprise refusals on deploy day. (session-settled: user-approved — surfaced in the scoping synthesis and confirmed.) Governs R15.
- **The ENG-370 panel-copy correction is a fast-follow, not part of this package.** The panel's "approve it as OK" line will not clear the block once live; fixing it is product code, so it is filed as a follow-up at "go" and documented in the runbook meanwhile. (session-settled: user-approved — surfaced with the option to fold it into "go"; deferred to keep this package free of product-code changes.)

### Requirements

**Evidence pull**

- R1. The package reports, per workspace and per rule: block rate, judge-failure share, gate-disabled share, repair figures, and operator dispositions — over two windows: since the pinned ship instant (2026-08-17T07:38:11.886Z) and since the coverage fix (2026-08-20).
- R2. Coverage renders beside block rate: the share of current outputs carrying any verdict at all, with ENG-372 and ENG-373 named as the known gaps, so a clean block rate on partial coverage cannot read as safety.
- R3. Judge liveness is a first-class figure: a window with near-zero judge activity reads as an instrument outage, never as "no violations".
- R12. Block rate is split by arm — judge violations vs length-band blocks (a `violated` verdict with an empty violations list) — and test workspaces are never blended into production workspaces' rates.

**Hand-check**

- R4. Every production-workspace `violated` verdict in the window is pre-screened into a plain-English summary — the rule, the offending text, and whether the verdict looks right — and the operator confirms or disputes each summary; past ~40 rows, test-workspace verdicts may be a stated sample, never the production ones.
- R5. The memo states a counted false-positive estimate (verdicts judged wrong / verdicts checked) with its sample size.
- R13. `stale_after_violation` rows are screened separately, labeled edited-since-violation, and excluded from the false-positive denominator.
- R14. `judge_failed` rows are sampled via their stored raw response to split parser artifacts from true judge failures before reading the 2% bar.

**Merge readiness**

- R6. The closed block PR (#586, branch `feat/eng-section-15-publish-block`) is verified to rebase onto current main with its tests green locally — verified and reported only; nothing merges before the decision.
- R7. The PostgREST schema-cache concern from the ticket is confirmed resolved — direct REST reads see the verdict columns — before any "go" executes.

**The decision**

- R8. The recommendation reads each bar explicitly — block rate at or under 1-in-3 on every measured production workspace, judge-failure share under 2% — and gives one overall go/no-go; thin or outage-shaped data yields a no-go with a dated re-check, never a default go.
- R9. The decision and its evidence land on ENG-313 in plain English, glossing every figure for a non-technical reader.

**Go guardrails**

- R10. A "go" ships with a day-one watch plan: who reads the report, at what cadence, for the first week — and the exact off-switch lever named where staff can find it, including its real semantics (a redeploy, not an instant).
- R11. A "go" enables blocking on all workspaces at once through the existing single enforcement lever; no staged subset.
- R15. Before the merge deploys, unpublished pieces already carrying a refusing verdict are inventoried per workspace and their owners notified (or the pieces pre-cleared).
- R16. The deployed grandfather boundary (`GUIDELINE_VERDICT_MIGRATION_TS`) is verified equal to the pinned ship instant before merge; a mismatch blocks the merge.
- R17. The report is re-pulled immediately before merge; refusing verdicts recorded since the decision snapshot are screened before deploy.

### Key Flows

- F1. The decision run
  - **Trigger:** The watch window closes (2026-08-24), or the operator asks for a preview pull.
  - **Steps:** Pull the report over both windows → pre-screen refusing verdicts and confirm summaries with the operator → verify the branch rebase, the boundary env value, and the PostgREST check → write the bar-by-bar memo → operator decides.
  - **Outcome:** On go: run the backlog sweep and final delta pull, merge the rebased block PR, confirm all workspaces covered, start the day-one watch. On no-go: record the failing bar and a dated re-check on ENG-313.
  - **Covers:** R1–R17.

```mermaid
flowchart TB
  A[Report pull + hand-check] --> B{Judge alive and coverage sane?}
  B -->|no| C[No-go: instrument outage, dated re-check]
  B -->|yes| D{Every bar clears?}
  D -->|no| C2[No-go: name the failing bar, dated re-check]
  D -->|yes| E[Go: backlog sweep, final delta pull,\nmerge rebased block, day-one watch]
```

### Acceptance Examples

- AE1. **Covers R8, R10.** Given the window closed with every production workspace's block rate under 1-in-3, judge-failure share under 2%, and a hand-check finding no wrong verdicts — then the memo recommends "go" and includes the watch plan and off-switch, and only then does the block PR move.
- AE2. **Covers R3, R8.** Given zero violations recorded but judge activity near zero for the window — then the recommendation is "no-go: instrument outage", not "go", even though every rate bar technically reads clean.
- AE3. **Covers R8.** Given a workspace with only two measured verdicts — then the memo marks that workspace unmeasurable and the overall call is a no-go with a dated re-check, not a go by default.
- AE4. **Covers R15.** Given three unpublished pieces carrying `violated` at go time — then the go step lists them per workspace and notice reaches their owners before the deploy, not after refusals appear.
- AE5. **Covers R16.** Given the deployed `GUIDELINE_VERDICT_MIGRATION_TS` differs from the pinned ship instant — then the merge holds until the value is corrected, and the memo records the delta.

### Scope Boundaries

- Setting `GUIDELINE_RULE_MUTE_THRESHOLD` is out — the week-three measurement owns that number; shipping a guess would mute rules on no evidence.
- Fixing ENG-372 (a NULL verdict indistinguishable from a refused check) and ENG-373 (pre-insert failures invisible to coverage) is out — they are named caveats in the memo, not work items here.
- No changes to the check, judge, repair, or report code; the package consumes the existing report logic as-is.

**Deferred to Follow-Up Work**

- ENG-370 panel copy: replace "approve it as OK" with language that names the staff clearance path — filed as a ticket at "go" (see Key Decisions).
- Mute-threshold calibration, after the block decision and week-three data.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the go/no-go decision package only. The surrounding §15 work, as currently understood:

- ENG-372 and ENG-373 — sharpen the same coverage numbers; can proceed independently; this plan only cites them as caveats.
- Mute-threshold calibration — depends on the same recorded data continuing to accrue; still to decide, after the block decision.
- ENG-370 (shipped, #634) — enables this plan: a blocked piece now explains itself; its copy correction is deferred follow-up work here.

### Dependencies / Assumptions

- ENG-370's explanation panel is live on production (merged 2026-08-21), and ENG-368's coverage fix has been live since 2026-08-20 — data from that date forward is the trustworthy denominator.
- PR #586 was verified CLOSED and its branch textually MERGEABLE on 2026-08-21 — but the branch sits ~67 commits behind main (merge-base `edaa4f77`), and four of its files were independently edited on main since; "mergeable" is not "rebases with green tests" (R6, U3).
- Three values of the grandfather boundary are in play: the branch's code default (2026-08-17T00:00:00.000Z), a recorded Vercel value (2026-08-17T07:14:00.000Z, per `scripts/eng368-verdict-coverage.ts`), and the ENG-368-pinned ship instant (2026-08-17T07:38:11.886Z, `GUIDELINE_GATE_SHIP_BOUNDARY_TS` in `src/lib/content/guideline-verdict.ts`). U4 resolves which is live; R16 gates the merge on alignment.
- The operator (Andre) passes the `is_staff` predicate; production env values are readable and changeable through the Vercel dashboard.
- Known data shape: as of 2026-08-21, 18 rows carry refusing verdicts and 7 of them have an empty violations list (length-band blocks); corrected coverage since the ship instant is 16/16, but 13 of those 16 are test-workspace rows.

### Outstanding Questions

- **Deferred to Planning-time execution:** whether backlog pieces (R15) get owner notice or staff pre-clearance is decided with the operator at go time, piece by piece.

### Sources / Research

- docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md — the enforcement build plan; U6–U8 are the block, with the stop conditions this package applies.
- docs/plans/2026-08-20-2137-chore-eng368-guideline-verdict-coverage-plan.md — why pre-2026-08-20 coverage numbers understate; the ship-instant pinning method.
- docs/solutions/conventions/a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md — window-partition and test-vs-production discipline for R1/R12.
- docs/solutions/conventions/a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md — the length-band `violated`-with-empty-violations shape behind R12.
- docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md — the fleet-wide-refusal near-miss; the `guidelineBodyHash` check U3 must re-run.
- docs/solutions/conventions/a-repair-layer-is-a-liability-on-a-judge.md — why `judge_failed` can be a parser artifact (R14, `rawSample`).
- docs/solutions/conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md and docs/solutions/workflow-issues/fork-pr-read-only-no-ff-merge-landing.md — the REST round-trip probe and `NOTIFY pgrst, 'reload schema'` remedy (R7, U4).
- src/lib/content/guideline-compliance-report.ts (`buildGuidelineReport`, block rate over `compliant + violated` only) and src/app/api/compliance/guideline-report/route.ts — metric definitions.
- src/lib/content/guideline-enforcement-flag.ts — the single lever; defaults ON with all workspaces when unset.
- src/lib/content/guideline-verdict.ts — verdict values, the two refusing verdicts, dispositions, `GUIDELINE_GATE_SHIP_BOUNDARY_TS`.
- src/components/workspace/ContentDetailPanel.tsx (`buildAttentionLines`, ~1036–1091) and src/app/api/content-feed/[id]/detail/route.ts (~257–260) — the vetted plain-English violation extraction U2 mirrors.
- scripts/eng368-verdict-coverage.ts — the script pattern U1/U2 copy (env loading, service client, `page<T>()` pagination, READ-ONLY header).
- PR #586 (closed; branch `feat/eng-section-15-publish-block`) — the gate, `gate-override.ts`, eight gated surfaces, and the deploy note about the boundary env var. All code claims verified against the checkout on 2026-08-21.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Pull data by direct service-role database reads, reusing `buildGuidelineReport()` as a pure function** — not by authenticating to the staff HTTP route. No script-to-staff-route pattern exists in the repo, and the route returns aggregates only. Governs U1, U2.
- KTD2. **New scripts copy `scripts/eng368-verdict-coverage.ts` exactly**: hand-parsed `.env.local`, service client with `persistSession: false`, `page<T>()` pagination for the 1000-row PostgREST cap, a READ-ONLY header comment — and they must pass `npm run build`, because `next build` type-checks `scripts/` (PR #623 went red on exactly this).
- KTD3. **Hand-check summaries reuse the panel's extraction shape** — `guideline_check.final.violations[].{redLine, reason}` as `buildAttentionLines` reads it — so the operator reviews the same plain-English form production shows.
- KTD4. **Rate windows partition on the pinned ship instant, and naive and corrected rates publish side by side** with their populations named — per the ENG-368 lesson that a straddling window measures the denominator.
- KTD5. **"Go" merges a rebased branch through a fresh PR**, never the stale branch as-is: rebase onto current main in a worktree, resolve conflicts (expect `pipeline.ts`, `agent-tools.ts`, the content-feed text-edit route, and `guideline-verdict.ts` — the four files edited on both sides; `guideline-compliance-report.ts` is branch-only and cannot conflict), confirm the gate still hashes with `guidelineBodyHash` (the normalized wrapper, not raw `gateBodyHash`), re-run the `gate-body-hash` regression, then full build + test suite. GitHub's MERGEABLE label is not trusted.
- KTD6. **The watch runbook follows `docs/runbooks/preview-smoke-test.md`'s shape**: numbered daily procedure, a "what this cannot catch" table, an off-switch section with real semantics, a named on-call staff clearer.
- KTD7. **Production env changes go through the Vercel dashboard**, not the CLI — the repo's only CLI precedent is preview-scoped and warns against CLI for shared production values.

### High-Level Technical Design

Unit pipeline — U1/U2 (evidence) and U3/U4 (readiness) run independently; U6 needs all four; U7 fires only on an operator "go":

```mermaid
flowchart TB
  U1[U1 report pull script] --> U6[U6 decision memo on ENG-313]
  U2[U2 violated-verdict hand-check] --> U6
  U3[U3 branch rebase verification] --> U6
  U4[U4 prod readiness probes] --> U6
  U5[U5 day-one watch runbook] --> U7[U7 go execution - gated on operator go]
  U3 --> U7
  U4 --> U7
  U6 --> U7
```

### Assumptions

- The window closes 2026-08-24; U1–U6 may run earlier as a preview, with the memo marked preview until then.
- Volumes stay small enough (tens of rows) that "every violated verdict" needs no sampling cap; if the pull returns more than ~40, screen all production-workspace rows and a stated sample of test-workspace rows.

---

## Implementation Units

### U1. Evidence-pull script

- **Goal:** One read-only script prints the per-workspace, per-rule compliance table for both windows, split by arm, with coverage and judge-liveness beside the rates.
- **Requirements:** R1, R2, R3, R12.
- **Dependencies:** None.
- **Files:** `scripts/eng313-guideline-report-pull.ts` (new).
- **Approach:**
  1. Copy the eng368 script skeleton (KTD2); read `content_outputs` (verdict columns + `guideline_check`, filtered to `is_current = true` — the population the report route counts) and `client_workspace_audit_log` clearances via `page<T>()`.
  2. Feed rows to `buildGuidelineReport()` (KTD1) for the aggregate table — it already returns R1's full metric list (block rate, judge-failure share, gate-disabled share, and the repaired / repair-truncated figures), so no report-code change is needed; compute the arm split (R12) from `final.violations` length.
  3. Coverage per R2: also page `runs` with their format specs for the outputs' run ids and reuse the eng368 skeleton's judgeable-article filter (`isArticleTextRequest`, format intent, agent-path exclusion), so coverage is computed over the judgeable denominator with the naive all-current-outputs share beside it; compute judge-activity counts per R3.
  4. Partition per KTD4: windows at 2026-08-17T07:38:11.886Z and 2026-08-20; label every workspace from a pinned `TEST_WORKSPACE_IDS` list sourced from the ENG-368 report and confirmed by the operator before the first pull — an unlisted workspace defaults to production, the conservative direction for a refusal bar — and never merge the two groups into one rate.
- **Execution note:** Read-only; prove it with `npm run build` plus a cross-check of totals, not unit tests.
- **Patterns to follow:** `scripts/eng368-verdict-coverage.ts` (env, client, pagination, READ-ONLY header, `unknown`-typed select casts).
- **Test scenarios:** Test expectation: none — read-only ops script; correctness proven by verification below.
- **Verification:** `npm run build` passes; in a parity mode the script recomputes its totals over the exact now-relative window the report route's response echoes and matches `GET /api/compliance/guideline-report` opened as staff; the arm split sums to the total violated count.

### U2. Violated-verdict hand-check pack

- **Goal:** Every refusing verdict in the window becomes a plain-English card — rule, offending text, verdict-looks-right — ready for the operator to confirm or dispute.
- **Requirements:** R4, R5, R13, R14.
- **Dependencies:** None (shares the U1 skeleton).
- **Files:** `scripts/eng313-violated-verdicts.ts` (new).
- **Approach:**
  1. Pull rows with `guideline_verdict IN ('violated','stale_after_violation')` plus a sample of `judge_failed` rows; no row-level surface exists, so this is a direct query (KTD1).
  2. Extract `final.violations[].{redLine, reason}` per KTD3; rows with an empty violations list are labeled length-band blocks, not judge calls (R12 shape).
  3. `stale_after_violation` rows render separately, labeled edited-since-violation, excluded from the false-positive denominator (R13).
  4. For `judge_failed` rows, print the stored `rawSample` so parser artifacts are distinguishable from true failures (R14).
  5. The agent drafts one plain-English summary per card; the operator confirms or disputes each; the counted estimate and sample size go to U6.
- **Execution note:** Read-only; same proof posture as U1.
- **Patterns to follow:** `src/components/workspace/ContentDetailPanel.tsx` `buildAttentionLines` extraction; `src/app/api/content-feed/[id]/detail/route.ts` violations mapping.
- **Test scenarios:** Test expectation: none — read-only ops script; the known live shape (7 of 18 rows with empty violations as of 2026-08-21) acts as the fixture check in verification.
- **Verification:** `npm run build` passes; the script reproduces the known 18-row/7-empty split (or documents how the live table moved); every card carries rule + reason or an explicit length-band/stale label.

### U3. Block-branch rebase verification

- **Goal:** Prove (or disprove) that `feat/eng-section-15-publish-block` still lands on current main with green tests — reported, not merged.
- **Requirements:** R6.
- **Dependencies:** None.
- **Files:** No repo files change; work happens in a disposable git worktree; findings go to U6's memo.
- **Approach:**
  1. Create a worktree from current main; rebase the branch onto it; expect conflicts in the four files edited on both sides — `src/lib/automation/pipeline.ts`, `src/lib/agent/agent-tools.ts`, `src/app/api/content-feed/[id]/edit-text/route.ts`, and `src/lib/content/guideline-verdict.ts` (`guideline-compliance-report.ts` is branch-only and cannot conflict). Review the `pipeline.ts` and `agent-tools.ts` resolutions with extra care — the verdict-writing and tool-executor seams are where a mis-resolved hunk recreates the fleet-wide-refusal hazard.
  2. Confirm the rebased gate still imports `guidelineBodyHash` and `isGuidelineEnforcementEnabledForWorkspace` (single lever, R11) — per KTD5.
  3. Run the branch's own tests (`src/lib/content/__tests__/publish-guideline-gate.test.ts`, the `gate-body-hash` regression at its stamp-vs-verify seam), then full `npm run test:run` and `npm run build`.
  4. Keep the rebased result on a fresh branch, unpushed, ready to become the "go" PR.
- **Execution note:** GitHub Actions billing is blocked; local runs are the gate. Copy `node_modules` with `cp -al` and copy `.env.local` into the worktree.
- **Patterns to follow:** docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md — the regression is only meaningful if stamp and verify values come from different real functions.
- **Test scenarios:**
  - The gate test suite passes on the rebased branch.
  - The `gate-body-hash` regression (Sources-footnote drift case) passes.
  - `npm run build` passes on the rebased branch.
- **Verification:** A written readiness verdict in the memo: rebase clean or conflicts listed, tests green or failures named, hash wrapper confirmed.

### U4. Production readiness probes

- **Goal:** The two deploy-time hazards are settled facts before the decision: PostgREST sees the verdict columns, and the grandfather boundary value is known and aligned.
- **Requirements:** R7, R16.
- **Dependencies:** None.
- **Files:** No repo files; probe results go to U6's memo.
- **Approach:**
  1. REST round-trip: `curl` `content_outputs?select=id,guideline_verdict,guideline_verdict_body_hash,guideline_check&limit=1` with the service key, reading the status code only — 200 settles R7; 400 means `NOTIFY pgrst, 'reload schema'`, wait, re-probe.
  2. Read the live `GUIDELINE_VERDICT_MIGRATION_TS` and `GUIDELINE_ENFORCEMENT_*` values from the Vercel dashboard (KTD7); compare the boundary against the pinned 2026-08-17T07:38:11.886Z; a mismatch is a named pre-merge fix (R16), applied via dashboard + redeploy at go time.
- **Test scenarios:** Test expectation: none — external probes; outcomes recorded in the memo.
- **Verification:** Memo lines: probe status code, live env values, aligned-or-delta verdict for the boundary.

### U5. Day-one watch runbook

- **Goal:** Whoever staffs the first week can run the watch from one page: what to read, when, what "bad" looks like, and exactly how to pull the lever.
- **Requirements:** R10 (and R3's outage read, carried into day one).
- **Dependencies:** None (content finalizes after U6's numbers exist).
- **Files:** `docs/runbooks/guideline-block-day-one-watch.md` (new).
- **Approach:** Follow KTD6's shape. Required content:
  1. Daily procedure: read the compliance report per workspace; block rate and judge-failure share both first-class — near-zero judge activity is an outage, not calm (per R3).
  2. Off-switch section: `GUIDELINE_ENFORCEMENT_ENABLED` / `GUIDELINE_ENFORCEMENT_WORKSPACES`, changed in the Vercel dashboard, takes effect on the next deploy — not instant; state a detection-to-mitigation target (flag flip + redeploy within a stated number of minutes of a confirmed false-positive spike).
  3. The flag-off hazard, verbatim risk: pieces generated while the flag is off get no verdict and come back refused as `guideline_unjudged`, which staff cannot clear — recovery is regeneration or moving the boundary env forward. The lever also stops the judge, so a rollback stops measurement too.
  4. Escalation: the named on-call staff clearer (someone passing `is_staff`) for piece-level false positives, and the clearance dialog's three dispositions.
  5. Known support gap: the ENG-370 panel says "approve it as OK", which does not clear the block — link the fast-follow ticket.
  6. "What this cannot catch" table (ENG-372/373 blind spots).
- **Test scenarios:** Test expectation: none — documentation unit.
- **Verification:** Runbook exists, names a real person as day-one clearer, and states the off-switch's redeploy semantics and the unjudged-cohort hazard in plain English.

### U6. Decision memo on ENG-313

- **Goal:** One plain-English comment on ENG-313 that a non-technical reader can act on: every bar read, every caveat named, one recommendation.
- **Requirements:** R8, R9 (consumes R1–R7, R12–R14, R16 outputs).
- **Dependencies:** U1, U2, U3, U4.
- **Files:** No repo files; the memo posts to Linear ENG-313.
- **Approach:**
  1. Bar-by-bar: block rate per production workspace (≤ 1-in-3), judge-failure share (< 2%, parser artifacts separated per R14), coverage beside rates, arm split named.
  2. Hand-check result: counted false-positive estimate with sample size; stale rows reported separately.
  3. Readiness facts from U3/U4; the backlog inventory size (feeds R15 at go).
  4. Recommendation: go / no-go / no-go-with-dated-re-check; thin or outage-shaped data never defaults to go (R8); before 2026-08-24 the memo is marked preview.
- **Test scenarios:** Test expectation: none — analysis and writing unit; AE1–AE3 are its acceptance shape.
- **Verification:** Memo posted on ENG-313; every figure glossed in plain English; the operator can decide without asking a follow-up question.

### U7. Go execution (gated on the operator's "go")

- **Goal:** A "go" lands the block safely: no surprise refusals, boundary aligned, watch running.
- **Requirements:** R11, R15, R16, R17.
- **Dependencies:** U3 (rebased branch), U4 (probes), U5 (runbook), U6 (go verdict), and the operator's explicit go after 2026-08-24.
- **Files:** The rebased branch becomes a fresh PR; `docs/runbooks/guideline-block-day-one-watch.md` finalized; env change via Vercel dashboard if R16 found a delta.
- **Approach:**
  1. Backlog sweep (R15): re-run U2 filtered to unpublished pieces; list per workspace; with the operator, choose notice or staff pre-clearance per piece before deploy.
  2. Final delta pull (R17): re-run U1; any refusing verdicts new since the memo snapshot get screened before merging.
  3. Align the boundary env if needed (R16), push the rebased branch, open the fresh PR citing #586, merge, confirm deploy.
  4. Confirm the lever covers all workspaces (R11: `GUIDELINE_ENFORCEMENT_WORKSPACES` unset or `*`); start the runbook watch; file the ENG-370 panel-copy fast-follow ticket; post the completion note on ENG-313.
- **Execution note:** Merge on local verification (Actions billing blocked). If the operator says no-go, this unit does not run — U6's dated re-check is the terminal state.
- **Test scenarios:**
  - Covers AE4. Unpublished refusing-verdict pieces are listed and handled before the merge, not discovered after.
  - Covers AE5. A boundary mismatch holds the merge until corrected.
  - Post-deploy smoke: one piece with a `compliant` verdict publishes; the report route still answers.
- **Verification:** Block live on production for all workspaces; day-one watch started with a named clearer; fast-follow ticket exists; ENG-313 updated.

---

## Verification Contract

| Gate | Command / check | Applies to |
|---|---|---|
| Build type-check (includes `scripts/`) | `npm run build` | U1, U2, U3 |
| Gate test suite on the rebased branch | `npx vitest run src/lib/content/__tests__/publish-guideline-gate.test.ts` and the `gate-body-hash` regression, then `npm run test:run` | U3 |
| Aggregate cross-check | Script totals match `GET /api/compliance/guideline-report` for the same window | U1 |
| Schema-cache probe | REST `curl` on the verdict columns returns HTTP 200 | U4 |
| Live-shape check | U2 reproduces or explains the known 18-row / 7-empty-violations split | U2 |
| Post-go smoke | A `compliant` piece publishes; a refusing piece is refused with the panel reason visible | U7 |

## Definition of Done

- The memo is posted on ENG-313 with every bar read, the false-positive estimate with sample size, coverage caveats (ENG-372/373), and one recommendation — in plain English.
- On go: the rebased block PR is merged and deployed; the boundary env verified aligned; the backlog sweep completed before deploy; the runbook live with a named day-one clearer; the panel-copy fast-follow ticket filed.
- On no-go: the failing bar and a dated re-check are recorded on ENG-313; nothing merged.
- Both scripts pass `npm run build`; no experimental or dead-end code remains on any branch this work created; the disposable worktree is removed after the decision lands.
