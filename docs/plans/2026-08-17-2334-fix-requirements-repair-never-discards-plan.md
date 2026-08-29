---
title: Requirements Repair Never Discards - Plan
type: fix
date: 2026-08-17
topic: requirements-repair-never-discards
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Requirements Repair Never Discards - Plan

## Goal Capsule

- **Objective:** ENG-326. The article-requirements checker (paragraph cap, opening-summary rules, bullet caps) stops destroying articles when its repair fails — every outcome saves the piece; a failed repair marks it for a human look. The Confirm-constraints card states what confirming will start enforcing and takes explicit consent before newly arming the checker.
- **Product authority:** Andre (staff/operator). Scope settled in the 2026-08-17 brainstorm dialogue; the sibling ENG-314 plan is separate work, not active scope here.
- **Open blockers:** none for planning. Deployment is blocked on two human steps that stay with Andre: merging the PR and hand-applying the migration to production. The §15 watch-week protocol — do not click "Confirm constraints" on any client — stays in force until both are done.
- **Stop conditions:** any change that would touch the §15 arm's behaviour, the publish gates, or `SHIPPED_SLOP_CONFIG` is out of bounds — surface it instead of making it. Never apply the migration.
- **Execution profile:** own worktree, own branch, own PR; Andre merges. Tests via `npm run test:run`.

---

## Product Contract

### Summary

Give the article-requirements arm the same disposition its §15 neighbour already has: one repair attempt, then keep the original body, save the piece, and flag it — never throw, never discard. Store the flag as a new server-managed field on the saved piece, surface it as a content-feed badge with a filter, and make the Confirm-constraints card disclose and separately consent to the fact that confirming switches the checker on.

### Problem Frame

Live incident, 2026-08-17 07:20–07:33 UTC. Clicking "Confirm constraints" for Daman Markets wrote the five migrated constraint fields at once, which armed a structure checker that had never run for that client. Their existing style exceeds the new paragraph cap, so every generation entered the repair loop; the repair rewrites prose, the fidelity check demands byte-identical prose, and the mismatch throws — run failed, no saved output. Three articles were destroyed in thirteen minutes. The failure signature (`skip_reason` = "Article could not be generated to the approved requirements without changing verified claims") had zero prior occurrences.

The trap remains armed in principle for eight other confirmed clients whose migrated fields are NULL: one click re-creates the incident. The §15 work made that click *more* likely — the card now pre-fills the client's own stated numbers and shows an amber notice when the stored value disagrees, a direct nudge toward the button. Mitigation to date is operational only: Daman's five fields were reverted to NULL and a "do not click" protocol covers the watch week. The repo's own `CONCEPTS.md` "Capability switch" entry, written from this incident, names the deeper defect: consent to a *value* was silently taken as consent to a *behaviour*.

### Key Decisions

- KD1. **Universal save-and-flag: every requirements-arm failure keeps the original body and saves the piece.** (session-settled: user-directed — chosen over a paragraph-rule-only fix and over making the checker advisory: the other rules share the same throwing arm, and the repair loop's value is kept.) Governs R1–R5.
- KD2. **The flag is a new server-managed field on the saved piece, not a value in the §15 verdict field.** The §15 verdict's publish gate (#586) is designed to refuse any value it does not recognise once it lands — a "have a look" flag must not become a publish block then. Governs R6, R8.
- KD3. **The flag asks for a look; it does not block anything.** (session-settled: user-approved — surfaced in the scoping synthesis: a flagged piece can still be published; Andre confirmed.) Governs R7, R9.
- KD4. **The card gets a plain-language enforcement notice plus a separate tick-box consent, shown when confirming would newly arm the checker.** (session-settled: user-directed — chosen over notice-only and over splitting the confirmation into two actions: `CONCEPTS.md`'s Capability-switch entry prescribes own-consent for a field whose presence selects a code path.) Governs R10–R13.
- KD5. **The switch is the five-field migrated group, not one field.** The checker arms only when the whole group is present and well-typed; the card's disclosure describes the group. (Corrects the ticket's own single-field framing; verified in code.) Governs R10, R11.
- KD6. **The migration is written by this work and hand-applied by Andre.** (session-settled: user-directed.) Governs R14, R15.
- KD7. **The mixed-group corruption throw is untouched.** A half-set migrated group is data corruption, not a repair failure; refusing to run on corrupt configuration is correct and out of this plan's discard scope.

### Requirements

**Never discard**

- R1. When the requirements repair fails for any reason — remaining violations, prose-fidelity mismatch, a repair that carries an unverified Sources block, or a truncated repair response — the pipeline keeps the original article body, saves the piece, and records the failure on it. No requirements-arm outcome ends the run.
- R2. This disposition covers every rule the arm checks: the paragraph word cap, opening-summary presence, bullet count, and per-bullet word cap.
- R3. A repair that succeeds and passes fidelity behaves exactly as today: the repaired body is saved with no flag.
- R4. When the checker is armed but the article body cannot be resolved from the writer's output, the piece is saved unchecked and flagged as unchecked rather than the run failing.
- R5. The saved record distinguishes at minimum: passed, repaired, repair-failed (original kept), and unchecked — with the violated rules named where known.

**Flag storage and visibility**

- R6. The flag lives in a new field on the saved piece, server-managed the same way the §15 verdict fields are: only the pipeline can write it, and the existing write-guard covers it on both insert and update.
- R7. The content feed shows a visible badge on a flagged piece, alongside the existing "Awaiting clearance" badge pattern, with hover text a non-technical operator understands.
- R8. The flag never feeds any publish gate, current or planned.
- R9. Operators can filter the content feed to flagged pieces, following the existing filter pattern.
- R16. A service-side edit that changes a flagged piece's body clears the flag — the badge always describes the body the operator is looking at, and the flagged queue drains as pieces are fixed.

**Card consent**

- R10. The Confirm-constraints card states in plain language, before submission, which structure rules confirming will start enforcing on every future article for this client.
- R11. When confirming would newly arm the checker — the client's stored migrated group is not currently complete — the confirm button stays disabled until the operator ticks an explicit acknowledgment. Re-confirming an already-armed client does not require the tick-box.
- R12. The disclosure describes the enforced behaviour ("these rules will be checked on every article; a piece that cannot be repaired is saved and flagged"), not internal mechanics.
- R13. The existing amber §15-disagreement notice is unchanged; the new notice is additive.

**Rollout**

- R14. The database change ships as a migration file in the PR, documented for hand-application, and is never applied by the implementing agent. Code that reads or writes the new field tolerates its absence until the migration is applied — in either deploy/apply order.
- R15. The PR's handoff notes state the recommended order plainly — apply the migration FIRST, probe it, then merge (matching the sibling §15 migration's own apply-before-deploy header) — then verify, then (outside this plan's scope) re-confirm Daman. The KTD4 tolerance seams are the belt for the accidental merge-first window, not a licence for it.

### Key Flows

- F1. Repair failure, saved and flagged
  - **Trigger:** An armed client's generation produces a body violating a requirement; the one repair attempt fails validation.
  - **Steps:** Checker fires → repair runs once → fidelity or violation check rejects the repair → original body is kept → piece saves with the flag and the named rules → feed shows the badge.
  - **Outcome:** The operator sees a finished, flagged article instead of a failed run. Covers R1, R2, R5, R7.
- F2. Newly arming a client
  - **Trigger:** Staff opens the writer-constraints card for a client whose migrated group is not complete and clicks toward confirmation.
  - **Steps:** Card shows the enforcement notice → confirm stays disabled → staff ticks the acknowledgment → confirm submits all fields as today → the client is armed.
  - **Outcome:** Arming the checker is a separately consented act. Covers R10, R11, R12.

### Acceptance Examples

- AE1. **Covers R1, R5, R7.** Given Daman re-armed with their original values (48-word paragraphs) and an article whose paragraphs exceed the cap, when the repair fails fidelity, then the original article is saved, flagged repair-failed naming `paragraph_words`, the badge shows in the feed, and the run completes successfully.
- AE2. **Covers R3.** Given a violation the repair fixes without changing reader-facing claims, then the repaired body is saved with no flag beyond `passed`/`repaired` status — never surfaced as needing a look.
- AE3. **Covers R4.** Given an armed client whose writer output yields no resolvable article body, then the piece is saved flagged as unchecked and the run completes.
- AE4. **Covers R8.** Given a flagged piece, when the operator publishes it, then no gate refuses on account of the flag.
- AE5. **Covers R11.** Given a client already armed, when staff re-confirms updated numbers, then no tick-box is required; given a legacy client (group not complete), the confirm button is disabled until the acknowledgment is ticked.
- AE6. **Covers R14.** Given the code deployed but the migration not yet applied, then generation for armed clients still completes and saves (flag write degrades safely), and the content feed still loads — rather than erroring on the missing columns.
- AE7. **Covers KD7.** Given a client row with a half-set migrated group, then behaviour is unchanged from today (the corruption guard still refuses).
- AE8. **Covers R16.** Given a flagged piece whose body an operator then edits through the edit route, then both flag fields are cleared and the badge no longer shows.
- AE9. **Covers R1, R3.** Given a piece the requirements arm stamped `passed` whose body the §15 repair then rewrites over the paragraph cap, then the re-count downgrades the stamp and the badge shows — a `passed` stamp never describes prose that is not shipping.

### Success Criteria

- The incident's `skip_reason` string can no longer be produced by any requirements-arm path — the throw sites are gone, not rerouted.
- After merge + migration, re-confirming Daman (Andre's follow-up) yields generations that complete and save, flagged where repair fails, with zero failed runs attributable to the requirements arm.
- The watch-week "do not click Confirm constraints" protocol can be retired.

### Scope Boundaries

- Re-confirming Daman's values (48 para words · summary off · 3 bullets · 28 bullet words · evergreen posture) is Andre's manual step after merge and migration — not this work.
- No publish blocking for requirements flags, and no change to the §15 verdict machinery, its arm, or the held #586 block.
- Article length stays on its own §15-path check (per the §15 plan's KTD9); it does not join the requirements arm.
- The mixed-group corruption throw stays (KD7).
- No backfill of historical runs; the three destroyed Daman generations are gone and are not reconstructed.
- The flag surfaces in the content feed only in this iteration; the piece detail view is deferred to follow-up work.

### Dependencies / Assumptions

- The §15 arm's save-always disposition and its per-piece verdict fields are on `main` and prod-migrated (shipped via #585/#587) — the pattern being copied is live.
- The server-managed column guard (`content_outputs_block_sources_writes`) is the extension point for the new fields, including its re-applied REVOKE/GRANT footer convention.
- Baseline taken 2026-08-17: all nine confirmed clients have the migrated group NULL — no client is armed while this ships.

### Sources / Research

- Linear: [ENG-326](https://linear.app/a47-media/issue/ENG-326) (incident, evidence runs `218aab5f`, `f17cd33c`, `80d8cd52`; baseline table; watch-week protocol) · related ENG-241, ENG-313, ENG-317.
- Incident postmortem with the split-repair finding: `docs/solutions/conventions/a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md` — a pure paragraph split passes the fidelity gate (`residualReaderFacingClaims` joins blocks before comparing); the repair prompt never asks for one. Sibling shape: `docs/solutions/logic-errors/a-gate-that-refuses-the-repair-it-licenses.md` — store the refused candidate, or opposite diagnoses stay equally consistent.
- Throw sites and arm: `src/lib/automation/pipeline.ts:1704-1806` (gate `:1704`, throws at `:1713`, `:1744-1755`, `:1790-1803`); repair prompt `articleRequirementsRepairPrompt` at `:194-220`. §15 contract to copy: `:1818-1821`; verdict variable pattern `:807` → `:2004-2014`.
- Fidelity gate: `src/lib/content/article-requirements.ts:234-237` (`readerFacingProseIsPreserved`); the split-permitting join is documented at `:232`.
- Save-always precedent: `src/lib/content/guideline-check-pass.ts:175-190`; `src/lib/content/guideline-repair.ts:1-15`.
- Arming group: `src/lib/clients/lens-writer-constraints.ts:756-782` (all-or-nothing read; mixed set throws), `:609-612` (coverage gate), `:243-263` (`buildConfirmationPatch`).
- Card: `src/components/clients/WriterConstraintsCard.tsx:85-102` (props — `state.confirmed` and `applied.confirmationCoverage` both arrive), `:385-409` (submit), `:674-692` (amber notice), `:724-727` (button). Parent sourcing: `src/app/mission-control/onboard/[workspaceId]/page.tsx:255-`, `:397-401`.
- Feed seams: `src/app/api/content-feed/route.ts:72-93` (select), `:123-127` (filter branch), `:327-329` (computed booleans); `src/components/workspace/ContentFeedItem.tsx:8-60` (`FeedItem`, badge precedent `:48-59`, badge render `:211-218`); `src/components/workspace/ContentFeedFilters.tsx:28`.
- Missing-column tolerance pattern: `src/lib/agent/video/stitch.ts:157-165` (`isMissingStitchColumn`, codes `42703`/`PGRST204`); why a select naming an absent column fails wholesale: `docs/solutions/conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`.
- Guard migration pattern: `supabase/migrations/20260817_content_output_guideline_verdict.sql` (columns, trigger arms, REVOKE/GRANT footer, hand-apply header).
- Tests to flip: `__tests__/lib/automation/pipeline-freeform-guards.test.ts` — the "rejects …" cases at `:1335`, `:1390`, `:1441`, `:1527`, `:1558`, `:1584`, `:1617` pair `.rejects.toThrow` with `expect(contentInserts).toHaveLength(0)`.
- Vocabulary: `CONCEPTS.md` — "Confirmed writer constraints", "Capability switch", "Save-always disposition".
- §15 plan (KTD9–KTD13 lineage): `docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md`.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the ENG-326 fix only. The breakdown below is the current understanding, not a committed roadmap.

- Sibling: `docs/plans/2026-08-17-2334-fix-agent-article-honesty-plan.md` (ENG-314) — can proceed independently; separate worktree, branch, and PR; disjoint files.
- Shares: both PRs are merged by Andre only, during the §15 watch week; nothing auto-deploys on the implementing agent's action.
- Enables: retiring the watch-week card protocol, then Daman's re-confirmation (manual, out of scope).

---

## Planning Contract

**Product Contract preservation.** Restructured, no scope removed: R11/AE5/F2's arming predicate corrected from "group is empty" to "group is not complete" (a legacy confirmation is non-null yet unarmed — KTD6); AE2 clarified that `passed`/`repaired` statuses are recorded but never surfaced as needing a look; R14 widened to cover both deploy/apply orders; the former Outstanding Questions (field shape, badge wording, detail-view surfacing) are resolved into KTD2, U4, and a new Scope Boundaries line. The review round added R16 + AE8 (a body edit clears the flag, so the queue drains) and AE9 (the stamp tracks the shipping body) — scope growth recorded here rather than absorbed silently. KD IDs and existing R/F/AE IDs unchanged.

### Key Technical Decisions

- KTD1. **The flag travels exactly like the §15 verdict.** One `let` outcome variable declared beside `guidelineVerdict` (`src/lib/automation/pipeline.ts:807`), assigned where the arm's throws are today, joined to `insertPayload` in the same block as `guideline_verdict` (`:2004-2014`). Unarmed/legacy runs never set it — the key stays absent, the column stays NULL, matching the §15 arm's absent-verdict semantics (no sentinel value). Governs R1, R5.
- KTD2. **Two columns, mirroring the §15 pair: `article_requirements_status` text + `article_requirements_check` jsonb.** Status is one of `passed | repaired | repair_failed | unchecked` — text with NO CHECK constraint (an unknown future value must degrade to "not flagged", never 500 the generation write), nullable, no default. The jsonb detail carries: initial and remaining violations (rule codes with counts), which acceptance arms refused the repair (fidelity, sources-marker, generic/residual regressions, truncation), the repair's finish reason, and the **refused candidate text** — without the rejected text, "the gate over-fires" and "the writer genuinely violates" are indistinguishable on disk (postmortem rule). Governs R5, R6.
- KTD3. **Non-gating by construction, marked as deliberate.** The new columns join the content-feed select only — NOT `verify-ownership.ts`'s two gate-read lists, NOT the publish route's select, NOT the live gate-read structural pin (`src/lib/automation/__tests__/pipeline-content-class.test.ts`, its `gateReadFiles` list; note `verify-ownership.ts:14` still cites a `gate-read-select-coverage.test.ts` that does not exist). A comment at the column definition, at the feed select, and beside that `gateReadFiles` array states this is deliberate so a future "add it to BOTH lists" sweep does not promote the flag into a publish gate. Governs R8.
- KTD4. **Both seams tolerate the missing columns, so merge order cannot break anything — and both feed attempts share ONE builder.** Write seam: on insert failure with code `42703` or `PGRST204`, retry once without the two new fields and log loudly (pattern: `isMissingStitchColumn`, `src/lib/agent/video/stitch.ts:157-165`). Read seam: the content-feed select retries without the new column on the same codes — because a select naming an absent column fails the whole query, not just the field. The primary and fallback selects are built by one `buildFeedQuery(selectList)` helper so the fallback structurally inherits the workspace filter, cursor, conversation/automation filters, and limit: the route runs service-role with RLS bypassed, so its `client_workspace_id` predicate is the ONLY tenant boundary and must never be rebuilt by hand. In the missing-column window the `requirements_flagged` filter is dropped entirely (full feed, every item unflagged) rather than silently matching nothing. Governs R14; covers AE6.
- KTD5. **The repair prompt asks for a split first.** (session-settled: user-approved — surfaced as a plan call-out; chosen over leaving the prompt untouched: the fidelity gate joins reader-facing blocks before comparing, so a pure paragraph split — same words, one more break — passes the gate AND clears the cap; the incident's 0-for-3 repair record exists because the prompt only ever elicited rewording.) `articleRequirementsRepairPrompt` gains an explicit instruction: for paragraph-length violations, split the paragraph without changing any word; reword only where a split cannot satisfy the rule (summary bullets). One test per direction: a split repair survives the arm; a reworded repair is refused and flagged. Governs R1, R3.
- KTD6. **The card's arming predicate is `confirmationCoverage !== 'complete'`, read from the `applied` prop.** `state.confirmed === null` is the wrong test — a legacy confirmation (Daman today) is non-null yet unarmed. The card already receives `applied.confirmationCoverage` (`WriterConstraintsCard.tsx:85-102`; built at `page.tsx:397-401`); extract the predicate as a pure helper in `lens-writer-constraints.ts` so it is unit-testable. Governs R11.
- KTD7. **Every former throw maps to a status, and the §15 judge stays downstream of the arm judging the body that ships.** Unresolvable body → `unchecked` (piece saved as parsed); truncated repair → `repair_failed`; sources-marker repair → `repair_failed`; violation/fidelity failure → `repair_failed`; all keep the original body. The §15 judge (`:1823+`) already runs after this arm, so on a refused repair it judges the original body — which is now the shipping body, keeping the §15 hash-over-shipping-body invariant (its KTD12/KTD13) intact. On the `unchecked` path the §15 judge is SKIPPED: `resolveArticleBody` yielded nothing, and letting the judge hash an empty string would mint a verdict the future publish gate (#586) refuses unclearably. Governs R1, R4.
- KTD8. **An accepted §15 repair re-runs the requirements count on the shipping body.** (session-settled: user-approved — surfaced by review: the §15 arm's accepted repair replaces the body AFTER this arm stamps its status, so a `passed` stamp could describe prose that no longer ships, and a §15 rewrite could newly break the paragraph cap with no badge.) When the §15 arm accepts a repair, `validateArticleRequirements` runs once more on the repaired body — deterministic, no model call — and the status downgrades to `repair_failed` (violations named, no second repair) if the rewrite broke a rule; the check record notes which body the status describes. Governs R1, R5.
- KTD9. **A service-side body edit clears both flag fields — the flag always describes the current body.** (session-settled: user-approved — surfaced by review: two reviewers independently found the flag had no exit; the write-guard forbids every non-service clear, so the "Missed writing rules" queue would only grow until the badge is noise.) The edit-text route's service-role update nulls `article_requirements_status` and `article_requirements_check` whenever it changes the body. A staff acknowledge/clearance action stays deferred with the piece detail view. Governs R16.

### High-Level Technical Design

```mermaid
flowchart TB
  A[armed client: validate body] -->|no resolvable body| U[status: unchecked<br/>save parsed output]
  A -->|no violations| P[status: passed]
  A -->|violations| R[one repair attempt]
  R -->|truncated| F[status: repair_failed<br/>KEEP ORIGINAL BODY<br/>store refused candidate]
  R -->|repaired body| V{re-validate + fidelity<br/>+ sources marker<br/>+ regressions}
  V -->|all pass| C[status: repaired<br/>ship repaired body]
  V -->|any fail| F
  P --> S[§15 judge on shipping body<br/>→ insert content_outputs<br/>+ status + check jsonb]
  C --> S
  F --> S
  U --> S
  S --> B[feed badge + filter<br/>only for repair_failed / unchecked]
```

Today's code replaces every path into `F` and `U` with a `throw` that destroys the run. This plan replaces the throws with assignments; nothing else in the pipeline's ordering moves.

---

## Implementation Units

### U1. Flip the requirements arm to save-and-flag, and teach the repair to split

**Goal.** No requirements-arm path throws; every outcome assigns a status and the piece saves; paragraph repairs are asked to split before rewording; the stamp always describes the shipping body.

**Requirements.** R1, R2, R3, R4, R5 (KD1); KTD1, KTD5, KTD7, KTD8.

**Dependencies.** None — this unit is self-contained and mergeable before the migration exists because U3 makes the write degrade-safe.

**Files.** `src/lib/automation/pipeline.ts`; `src/lib/content/article-requirements.ts` (outcome type + refused-record shape); `__tests__/lib/automation/pipeline-freeform-guards.test.ts`; `src/lib/automation/__tests__/pipeline-guideline-seam.test.ts`.

**Approach.**
1. Declare an outcome variable beside `guidelineVerdict` (`pipeline.ts:807`); define its type and the check-record shape in `article-requirements.ts` (KTD2's jsonb fields).
2. Replace the three throw sites (`:1713`, `:1744-1755`, `:1790-1803`) with status assignments per KTD7, keeping the original body (do not assign `parsed = repairedContent` on refusal — that line already only runs on success).
3. On the `unchecked` path, skip the §15 judge entirely (KTD7) — no verdict or hash is minted over an empty body.
4. After an accepted §15 repair replaces the body, re-run `validateArticleRequirements` on the repaired body and downgrade the status per KTD8, noting in the check record which body the status describes.
5. Join the two fields to `insertPayload` in the `guidelineVerdict` block (`:2004-2014`), keyed on the variable being set.
6. Extend `articleRequirementsRepairPrompt` (`:194-220`) with the split-first instruction (KTD5).
7. Keep `persistWriterDiagnostics` writes as today — `runs.metadata.writer_diagnostics` remains the run-side diagnostic; the new fields are the piece-side record.

**Execution note.** Flip the seven "rejects …" tests first (they are the characterization suite): each `.rejects.toThrow` + `contentInserts).toHaveLength(0)` pair becomes "resolves + one insert carrying `article_requirements_status`/`_check`" — then make them green. The harness's `content_outputs` insert stub returns fixed success; extend it with error-sequencing support while here (U3's retry scenarios need it).

**Test scenarios.**
- Covers AE1: fidelity-refused paragraph repair → saved, `repair_failed`, `paragraph_words` named, refused candidate stored, run resolves, run status not `failed`.
- Covers AE2: successful repair → `repaired`, repaired body shipped, no `repair_failed`.
- No violations → `passed`.
- Covers AE3: unresolvable body → `unchecked`, piece saved, and NO `guideline_verdict`/hash is written (§15 skipped).
- Covers AE9: `passed` body then rewritten over the cap by an accepted §15 repair → status downgraded to `repair_failed`, record notes the shipping body.
- Truncated repair (finishReason ≠ stop) → `repair_failed`, original body, finish reason recorded.
- Sources-marker repair → `repair_failed`, original body (never the marker-carrying candidate).
- Split-survives (KTD5, one test per direction): a repair that only splits an over-cap paragraph is ACCEPTED (`repaired`); a repair that rewords is refused (`repair_failed`). Include one fixture with bold text adjacent to the split point (the emphasis-parity arm counts `[^*\n]` spans and could refuse a split inside an emphasis run).
- §15 ordering: on a refused repair, the §15 judge and `guideline_verdict_body_hash` are computed over the ORIGINAL (shipping) body.
- Legacy/unarmed run → neither new field appears in the insert payload.
- The exact incident `skip_reason` string no longer exists anywhere in `src/` (structural grep assertion).

**Verification.** `npx vitest run __tests__/lib/automation/pipeline-freeform-guards.test.ts src/lib/automation/__tests__/pipeline-guideline-seam.test.ts src/lib/content/article-requirements.test.ts` green; repo-wide grep finds no requirements-arm `throw`.

### U2. Migration: two columns, extended guard trigger, hand-apply header

**Goal.** `content_outputs.article_requirements_status` + `article_requirements_check` exist as server-managed columns, forgeable by nobody but the pipeline.

**Requirements.** R6, R14 (KD2, KD6); KTD2, KTD3.

**Dependencies.** None (file-only; applied by Andre post-merge).

**Files.** `supabase/migrations/20260818_content_output_article_requirements_flag.sql`; `src/types/content-output.ts`; `__tests__/integration/rls-smoke.test.ts`.

**Approach.**
1. `ADD COLUMN IF NOT EXISTS` both columns, nullable, no default, with `COMMENT ON COLUMN` stating the four statuses, the non-gating rule (KTD3), and NULL-for-legacy semantics.
2. `CREATE OR REPLACE` `content_outputs_block_sources_writes()` adding both columns to the INSERT arm (reject non-NULL) and the UPDATE arm (`IS DISTINCT FROM OLD`), then re-apply the `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` / `GRANT … TO service_role` footer — `CREATE OR REPLACE` silently restores default grants (pattern: `20260817_content_output_guideline_verdict.sql`).
3. Header: prerequisites (the 20260817 guideline migration must already be applied — the function body carries its arms), APPLY BY HAND note, idempotence note, and the `md5(prosrc)` probe query.
4. Extend `src/types/content-output.ts` with both fields (optional), mirroring the `content_class` docstring style but stating the KTD3 non-gating rule.

**Test scenarios.**
- Integration (local Postgres): non-service INSERT with either field non-NULL → 42501; non-service UPDATE changing or nulling either → 42501; service role writes freely; re-running the migration is a no-op; after `CREATE OR REPLACE`, `authenticated` still cannot execute the function.
- Test expectation for the type file: covered by `tsc` via the build.

**Verification.** `npx vitest run __tests__/integration/rls-smoke.test.ts` green against local Postgres; migration file lints as idempotent (re-run in the harness).

### U4. Feed badge, filter, and clear-on-edit

*(Presented before U3 — U3 wraps this unit's read seam, so this builds first. U-IDs are stable; only the order moved.)*

**Goal.** A flagged piece is visible at a glance and filterable, exactly like the §15 clearance badge — and the flag clears when the body is edited, so the queue drains.

**Requirements.** R7, R9, R16 (KD3); KTD3, KTD9. Covers AE1 (badge leg), AE4, AE8.

**Dependencies.** U1 (field written).

**Files.** `src/app/api/content-feed/route.ts`; `src/components/workspace/ContentFeedItem.tsx`; `src/components/workspace/ContentFeedFilters.tsx`; `src/app/api/content-feed/[id]/edit-text/route.ts`; `__tests__/api/content-feed/requirements-flag.test.ts` (new).

**Approach.**
1. Route: extract the query construction into a `buildFeedQuery(selectList)` helper (KTD4 — U3 reuses it), add `article_requirements_status` to the select (`:72-93`); compute `requirementsFlagged: status === 'repair_failed' || status === 'unchecked'` beside `awaitingGuidelineClearance` (`:327-329`); add a filter branch `status === 'requirements_flagged'` → `.in('article_requirements_status', ['repair_failed','unchecked'])` (`:123-127`). Extract the computation and the filter mapping as pure exported helpers so both are testable without a full route harness.
2. `FeedItem`: add `requirementsFlagged?: boolean` with a doc comment mirroring `:48-59`'s.
3. Badge beside "Awaiting clearance" (`:211-218`), visually distinct (this one is advisory, not blocking). Hover text branches on status: `repair_failed` → "This piece missed one of its confirmed writing rules and the automatic fix couldn't repair it without changing facts. Have a look before publishing."; `unchecked` → "This piece's writing rules could not be checked — the article body could not be read. Have a look before publishing." Add `flex-wrap` to the badge row's container (precedent: `GraphicRenderState`'s `flex items-start gap-2 flex-wrap`) so two co-occurring badges wrap instead of overflowing.
4. Filter option `{ value: 'requirements_flagged', label: 'Missed writing rules' }` in `ContentFeedFilters.tsx:28`'s list.
5. Edit-text route: when its service-role update changes the body, null both flag fields in the same update (KTD9).

**Test scenarios.**
- Filter value maps to the `.in(...)` predicate (pure-helper test in the new file).
- `repair_failed` and `unchecked` compute `requirementsFlagged: true`; `passed`, `repaired`, and NULL compute false.
- Covers AE8: an edit-text body change nulls both flag fields; an edit that does not change the body leaves them.
- A flagged piece publishes with no gate refusing (AE4 — assert the publish route reads no requirements field).

**Verification.** `npx vitest run __tests__/api/content-feed/requirements-flag.test.ts` green; manual smoke deferred to Andre post-migration (feed shows the badge on a seeded flagged row).

### U3. Missing-column tolerance on both seams

**Goal.** Merge-before-apply and apply-before-merge are both safe: the pipeline insert and the content-feed read each survive the columns not existing.

**Requirements.** R14 (KD6); KTD4. Covers AE6.

**Dependencies.** U1 (the write exists), U4 (the read exists and `buildFeedQuery` is extracted) — land in the same PR.

**Files.** `src/lib/automation/pipeline.ts`; `src/app/api/content-feed/route.ts`; `__tests__/api/content-feed/requirements-flag.test.ts`.

**Approach.**
1. Wrap the `content_outputs` insert: on error code `42703`/`PGRST204`, delete the two new keys from the payload, retry once, and `console.warn` naming the missing column (pattern: `isMissingStitchColumn`, `stitch.ts:157-165`). Any other error rethrows exactly as today.
2. Feed route: attempt `buildFeedQuery` with the full select; on the same codes, retry `buildFeedQuery` with the legacy select — the shared builder guarantees the fallback carries the identical workspace filter, cursor, and limit (KTD4). Flag fields are absent from the response and the `requirements_flagged` filter is dropped entirely in that state (full feed, every item unflagged).

**Test scenarios.**
- Insert returns PGRST204 once → retried without the two fields → run completes, piece saved, warning logged.
- Insert returns an unrelated error → still throws `Failed to save content` (no behaviour change).
- Feed select returns 42703 → legacy select served via the SAME builder, items carry no flag fields, no 500.
- Cross-tenant: in the degraded state, a `content_outputs` row belonging to another workspace is NOT in the response (the tenant filter survived the fallback).
- Both columns present → single query, no retry.

**Verification.** The five scenarios above green; no retry loop (exactly one fallback attempt per request).

### U5. Card enforcement notice and arming consent

**Goal.** Confirming discloses what it enforces, and newly arming a client requires its own tick.

**Requirements.** R10, R11, R12, R13 (KD4, KD5); KTD6. Covers AE5.

**Dependencies.** None (UI-only; independent of the migration).

**Files.** `src/components/clients/WriterConstraintsCard.tsx`; `src/lib/clients/lens-writer-constraints.ts` (predicate helper + test); `__tests__/lib/clients/lens-writer-constraints.test.ts`; `__tests__/components/clients/WriterConstraintsCard.test.tsx` (existing render suite — MUST be updated).

**Approach.**
1. Add `confirmingWouldArmRequirements(applied)` to `lens-writer-constraints.ts`: true when `applied?.confirmationCoverage !== 'complete'` (KTD6).
2. Card: a standing notice above the button listing, in plain language, the four structure rules the migrated group enforces and the save-and-flag consequence (R12) — shown always; plus, when the predicate is true, an acknowledgment checkbox ("I understand these rules will start being checked on every article for this client") that gates the confirm button alongside `parsed.ok`.
3. Checkbox lifecycle: reset to unchecked wherever `editing`/`justConfirmed` reset — on entering edit mode, on Cancel, and on version change — and disable it while `isSubmitting`, matching every other field. A tick from an earlier edit session must never arm a client without fresh consent.
4. Leave the amber §15-disagreement notice untouched (R13).
5. Update the EXISTING render suite: its shared `renderCard()` helper defaults `applied` to `{ confirmationCoverage: null }`, which now trips the predicate — the two click-through cases that assert the confirm `fetch` payload must either pass `confirmationCoverage: 'complete'` or tick the acknowledgment first. Add render cases asserting the disabled button for `legacy` and `null` coverage.

**Test scenarios.**
- Predicate: `complete` coverage → false; `legacy` → true; `applied` null/undefined → true (fail toward asking consent).
- Existing click-through cases green again with the coverage/tick adjustment; new cases: button disabled until ticked for `legacy` and `null` coverage; ticked state resets on Cancel/edit re-entry.
- Route/lib behaviour unchanged: `buildConfirmationPatch` output identical (structural assertion — the card change adds no request fields).

**Verification.** `npx vitest run __tests__/lib/clients/lens-writer-constraints.test.ts __tests__/components/clients/WriterConstraintsCard.test.tsx` green; `npm run build` clean; visual smoke by Andre on a staging client.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Full suite | `npm run test:run` | No regression across the repo |
| Arm disposition | `npx vitest run __tests__/lib/automation/pipeline-freeform-guards.test.ts` | Every former throw now saves-and-flags; split repair survives |
| Seam ordering | `npx vitest run src/lib/automation/__tests__/pipeline-guideline-seam.test.ts` | §15 judge still runs after the arm, on the shipping body |
| Guard trigger | `npx vitest run __tests__/integration/rls-smoke.test.ts` (local Postgres) | New columns are server-managed on every write verb. NOTE: without a local `TEST_DATABASE_URL` this suite skips silently — a green run without the harness proves nothing; confirm the tests actually executed |
| Feed seams | `npx vitest run __tests__/api/content-feed/requirements-flag.test.ts` | Filter mapping, computed flag, clear-on-edit, cross-tenant fallback |
| Build | `npm run build` | Types + card compile; no route regressions |

Recommended rollout order (R15): Andre applies the migration in the Supabase SQL editor FIRST, runs the `md5(prosrc)` probe, then merges. After both: seed or wait for one flagged piece, confirm the badge and filter, then re-confirm Daman (outside this plan). The tolerance seams cover an accidental merge-first window; they are not the intended path.

## Definition of Done

- All five units land on one branch, one PR; Andre merges.
- Every Verification Contract gate green locally; the Trigger.dev deployment check on the PR is known-environmental and non-blocking.
- The incident `skip_reason` string is unproducible (U1's structural assertion green).
- Migration file present, idempotent, hand-apply documented; **not applied** by the implementer.
- PR body carries the ordered post-merge steps (R15) and names the watch-week protocol as retirable only after migration + smoke.
- No dead code from abandoned approaches left in the diff; no change to §15 machinery, publish gates, or `SHIPPED_SLOP_CONFIG`.
