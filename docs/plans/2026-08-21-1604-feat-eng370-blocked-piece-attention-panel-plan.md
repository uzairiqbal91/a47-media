---
title: Blocked-Piece Attention Panel - Plan
type: feat
date: 2026-08-21
topic: eng370-blocked-piece-attention-panel
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Blocked-Piece Attention Panel - Plan

## Goal Capsule

- **Objective:** Anyone looking at a held-back piece can see, in plain English, which rule it breaks, the exact text that broke it, and the one action that resolves it — and a piece whose checks never completed reads as "not checked", never as "passed".
- **Means:** Extend the detail view's data feed with the stored diagnostic columns and render an attention panel beside the article, reusing the in-file carousel guidance-map pattern (KTD1, KTD2); a feed chip fires on an eligibility predicate, not a bare empty column (KTD4).
- **Product authority:** Linear ENG-370, the 2026-08-21 scoping dialogue with Andre, the sketch choices, and the plan-synthesis confirmations. The counting work (ENG-371) is a companion plan being built concurrently in a separate session.
- **Stop conditions:** Stop and surface to the user if the work would add any diagnostic column to a publish-gate select, build a new clearance verb, run the claim-check judge outside the publish flow, or touch ENG-371's files (`src/lib/automation/pipeline.ts`, the writing-rule modules).
- **Open blockers:** None.

---

## Product Contract

Product Contract preservation: two user-approved changes at plan synthesis — R3 no longer lists adverse claim checks (no stored verdict exists; the publish-time dialog remains the claim-check surface) and R6 gained the eligibility qualifier (a bare empty-column test would tag ~94% of legacy rows). All other requirements, IDs, and decisions unchanged.

### Summary

Add a plain-English attention panel to the opened-article view that lists every unmet stored check with its rule, the offending text, and one existing action — and make "never checked" visibly distinct from "passed" with a dashed chip on eligible feed cards plus a note in the detail view.

### Problem Frame

When a piece is blocked, the judge's verdict is stored in readable English — the rule broken, the offending sentence quoted, the reason in one line — and the screen throws all of it away. The feed card shows a fixed hover tooltip ("A member of the A47 team has to clear it…"), and the opened-article view shows none of the diagnostic data at all. Yet the same detail view already contains exactly the needed pattern for carousels: a warning panel with a guidance map that translates machine reason codes into operator sentences.

"Awaiting clearance" also flattens several different situations — a house-rule violation, a piece edited after a block, a length-cap breach, missing sources, a pending review, an uncheckable carousel — each needing a different person to do a different thing. A badge that says "fetch a staff member" cannot tell someone the fix is deleting one sentence.

One correction to the ticket: its "162 of 178 never judged" figure was a counting artifact (ENG-368's denominator bug; corrected in-window coverage was 16/16). The unchecked state is a quiet corner case, not the common case — but a silent skip still cannot be told from a pass (ENG-372), which is why it gets a visible state at all.

### Key Decisions

- **The panel lives in the opened-article view; feed cards keep today's badges.** (session-settled: user-directed — chosen over a card summary line or a full on-card panel after a visual sketch comparison: cleanest feed, accepting the "why" sits one click away.) Governs R1, R5.
- **"Not checked yet" renders as a dashed hollow chip on the card plus a note in the detail view.** (session-settled: user-approved — chosen over a solid grey chip or a detail-view-only note: a dashed outline reads as "unknown" rather than another status, and it is visible in both places.) Governs R6.
- **Reuse the carousel warning pattern** — a guidance map from machine codes to operator sentences and an auto-opening panel — rather than inventing a new component family. Governs R2.
- **Display-only: the panel never widens who can clear what.** (session-settled: user-directed — the ticket's standing rule: claim-check acknowledgement stays a completed-adverse-verdict-only, server-hash-verified flow, and the piece is never auto-rejected; the human decides, per the ENG-326 precedent.) Governs R4, R7.
- **The panel shows no proactive claim-check line.** (session-settled: user-approved — chosen over storing claim verdicts or running the judge on panel open: no claim-check result is stored anywhere; the check runs live at publish time and its existing dialog already carries the reason and the guarded acknowledge flow.) Governs R3, R4.

### Actors

- A1. Workspace user (client or operator) — reads the panel, edits the piece or uses an existing clearance action they already hold.
- A2. A47 staff — existing review authority where a check requires staff; the panel changes nothing about who that is.

### Requirements

**The panel**

- R1. Opening a piece with any unmet stored check shows one attention panel listing each unmet check as one line carrying the rule in plain English, the offending text verbatim where one exists, and exactly one resolving action.
- R2. Wording is translated from the stored records through a guidance map (the carousel pattern) — never internal vocabulary such as "lens", "§15", "verdict", "gate", or "predicate".
- R3. The panel covers the stored checks: house-rule violations (including a piece edited after a block), length-rule breaches (read from the ENG-371 counter's records when they exist — absent records simply produce no line), missing or insufficient sources, pending review, and a carousel whose QA could not decide — the carousel case is covered by the existing carousel details panel in the same view; the new panel mounts for text pieces only and never duplicates it. Claim checks are not listed — they have no stored verdict and surface in the existing publish-time dialog.
- R4. The panel offers only existing actions — edit, and the approve/reject review flow the viewer already holds. Claim-check acknowledgement stays in its existing publish-time dialog; the panel adds no new clearance authority and nothing it shows auto-rejects a piece.

**The card**

- R5. Feed cards keep today's badge set except the R6 chip; no new summary line or expanded panel appears on the card.
- R6. A piece that was eligible for the house-rules check — an article-text piece generated after the check shipped — and has no completed verdict shows a dashed hollow "Not checked yet" chip on the card and a matching note in the detail view; a clean pass, an ineligible piece, and a pre-ship piece show nothing new — silence means "passed" only where a check was expected.

**Data honesty**

- R7. A check that errored or never ran is presented as "not checked", never as a pass and never as a violation; the panel displays stored verdicts, invents none, and quotes offending text only when the record confirms it describes the currently shipping body.

### Key Flows

- F1. Reviewing a blocked piece
  - **Trigger:** A1 opens a piece whose card shows "Awaiting clearance".
  - **Steps:** The panel lists each unmet stored check per R1–R3; A1 edits the offending sentence or approves/rejects through the existing review flow, now reachable from the panel.
  - **Outcome:** The decision is made by a human who saw the reason, not a generic instruction to fetch staff. Covers R1–R4.
- F2. Meeting an unchecked piece
  - **Trigger:** A1 sees a card with the dashed "Not checked yet" chip.
  - **Steps:** Opening it shows the not-checked note; nothing implies a pass or a violation.
  - **Outcome:** A1 treats the piece as unreviewed and decides accordingly. Covers R6, R7.

### Acceptance Examples

- AE1. **Covers R1–R3.** Given the live blocked article whose stored verdict quotes "Think of it like a reference number everyone agrees to look at" against the no-analogies rule, when it is opened, then the panel shows that rule, that quoted sentence, and "edit that sentence, or approve it as OK" — with no internal vocabulary.
- AE2. **Covers R3, R4.** Given a piece whose publish attempt returns an adverse claim check, then the existing publish dialog carries the reason and the acknowledge flow, and the panel neither duplicates nor pre-empts it.
- AE3. **Covers R6, R7.** Given an article-text piece generated after the check shipped whose house-rules verdict is empty or errored, the card shows the dashed chip and the detail view the note; given a compliant verdict, a carousel, or a pre-ship article, no chip and no note appear.
- AE4. **Covers R4.** Given a piece with unmet checks, its review state does not change until a human acts — nothing in the panel's rendering rejects or clears anything by itself.

### Success Criteria

- An operator or client can tell from the screen alone why a piece is held and what fixes it — without asking engineering or reading the database.
- The fixed tooltip sentence stops being the only explanation anywhere in the product.

### Scope Boundaries

- No change to any gate, judge, store, or clearance authority — this is a display layer over existing records; no diagnostic column ever joins a publish-gate select.
- No claim-check storage and no judge invocation outside the existing publish flow.
- Disambiguating an empty verdict from a refused check in storage is ENG-372; mis-aimed repair is ENG-337 — both out.
- The staff-only aggregate compliance report is untouched.
- No feed-card redesign beyond the R6 chip.
- ENG-371's files are untouched (`src/lib/automation/pipeline.ts`, the writing-rule pipeline modules) — that plan is building concurrently; this plan only reads its columns.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns ENG-370 only. The surrounding breakdown is the current understanding, not a committed roadmap.

- ENG-371 counter (`docs/plans/2026-08-21-1537-fix-eng371-requirements-check-never-runs-plan.md`, building concurrently) — **shares** the breach-record seam: its `writing_rule_check` records carry rule + measured + limit + offending text, which R3's length line displays; **can proceed independently** (absent columns render no line; the detail route tolerates their absence). Its reader allowlist must gain this plan's detail route as a declared reader when both land.
- ENG-372 (empty verdict vs refused check) — **enables** a sharper R6 later; independent.
- ENG-326 save-always disposition — the standing precedent R4 extends to the screen.

### Dependencies / Assumptions

- The stored records are display-ready: house-rule violations carry the client's own rule text, a one-line reason, and the offending quote; the sources gate returns human-readable reason strings.
- No §15 clearance mechanism exists anywhere today (`isRefusingGuidelineVerdict` has zero publish call sites; the blocking is parked) — the panel's "clear" action is the existing review-approve, and building a real §15 clearance verb is future work outside this plan.
- The review-state set has five values including `pending_review` (the four-value type comment is stale — trust the runtime set).
- ENG-371's columns may not exist yet in any given environment — every read tolerates their absence.

### Outstanding Questions

- **Deferred to implementation:** final guidance-map copy per check type — with one fixed constraint: approving clears the review hold, not the stored verdict, so the "Awaiting clearance" badge remains; the copy must never promise the badge disappears; panel ordering when many checks are unmet. (The ship-boundary source is settled: an exported constant per U3 step 3.)
- **Resolve Before Planning:** none.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The panel's data rides the existing detail route.** Extend the select and response of `src/app/api/content-feed/[id]/detail/route.ts` (today it returns none of the diagnostic fields) with `guideline_verdict`, `guideline_check`, `article_requirements_status`, `article_requirements_check`, `writing_rule_status`, `writing_rule_check`, `content_class`, `sources`, and `created_at` — `created_at` is load-bearing twice: the sources-gate grandfather branch fails CLOSED without it (a legacy row would show a fabricated "cannot be published" line, breaking R7), and the R6 note's created-after-boundary clause reads it. The response also carries a server-computed `regulated` boolean (the same `isRegulatedWorkspace` helper the review route calls), because the review route 403s regulated workspaces and the panel must know before it renders an action. A display-only route, never the gate-read selects (`src/lib/social/verify-ownership.ts`, the publish routes). The two `writing_rule_*` columns use the conditional-select + missing-column fallback pattern the feed route already uses, and this route is added to the advisory-column allowlist as a declared reader. Governs R1, R3, R7.
- KTD2. **Panel components live inline in `ContentDetailPanel.tsx`, following the file's own carousel pattern.** Module-level components beside `CarouselQaDetails`; a `RULE_GUIDANCE`-style map translating machine codes to operator sentences (the `QA_REASON_GUIDANCE` analog); a `<details>` block that auto-opens when any unmet check exists (the line-1101 pattern); injected in the `DetailBody` text branch — for carousels the existing `CarouselQaDetails` panel IS the R3 coverage; no second panel mounts. Governs R1, R2.
- KTD3. **Actions are existing verbs only.** Edit routes to the existing edit surface; "approve as OK" / reject call the existing `POST /api/content-feed/[id]/review` (authorization: `resolveWorkspaceActor`, created-by-or-staff), newly reachable from the panel — the same route the card buttons use, no new endpoint. On a regulated workspace the panel mirrors the card's existing guard: edit only, never approve/reject (the review route 403s there by design — the compliance gate decides). No §15 clearance verb is built (none exists; KD display-only). Governs R4.
- KTD4. **The chip fires on an eligibility predicate computed server-side in the feed route.** Dashed chip only when: article-text format, created after the §15 ship boundary, and no completed verdict (`guideline_verdict` NULL or `judge_failed`). (session-settled: user-approved — chosen over rendering on a bare NULL, which would tag ~94% of rows: legacy pieces and formats the check never enters, the ENG-368 denominator trap.) Pattern to follow: the eligibility classification in `src/lib/content/guideline-compliance-report.ts`. New optional `FeedItem` field mapped in `src/app/api/content-feed/route.ts`. Governs R6, R7.
- KTD5. **Quoted text is honesty-gated by the record's own discriminator.** A violation quote renders only when its record confirms it describes the shipping body (`describesBody` on the requirements/writing-rule records; the §15 record's `final` arm vs `stale_after_violation`); otherwise the line shows the rule and measure with "the text has changed since this was checked". Governs R7.
- KTD6. **Guidance copy keeps the three length systems distinct.** `article_requirements_check` (structure: paragraphs/summary), the ENG-317 word-count band (inside the §15 record), and ENG-371's `writing_rule_check` (sentence/paragraph caps + source minimum) get separate guidance-map entries — one system's wording never describes another's record. Governs R2, R3.

### High-Level Technical Design

Data flow (display-only — no writes except the existing review action):

```mermaid
flowchart TB
  DB[(content_outputs row<br/>verdicts + check records)] --> DR["detail route<br/>api/content-feed/id/detail<br/>extended select KTD1"]
  DB --> FR["feed route<br/>api/content-feed<br/>eligibility predicate KTD4"]
  DR --> DP["ContentDetailPanel DetailBody<br/>AttentionPanel + guidance map KTD2"]
  FR --> FC["ContentFeedItem card<br/>dashed Not-checked chip"]
  DP --> RV["existing review route<br/>approve / reject KTD3"]
  DP --> ED["existing edit surface"]
```

### Assumptions

- Inserting the panel into `DetailBody` must respect the file's flex layout — a prior UI bug in fixed-height panels (growing textarea stealing a sibling's scroll region) names `ContentDetailPanel.tsx` as un-audited; the implementer smoke-checks the layout with a long article body.
- The whole file is a client component fetching via `useEffect` — no hydration-guard concern applies.

---

## Implementation Units

### U1. Detail route carries the diagnostic fields

- **Goal:** The opened-article payload contains everything the panel renders.
- **Requirements:** R1, R3, R7 (per KTD1).
- **Dependencies:** none.
- **Files:** `src/app/api/content-feed/[id]/detail/route.ts`; new `src/app/api/content-feed/[id]/detail/route.test.ts` (reuse the `regulated-caption.test.ts` mock shape); the advisory-column allowlist test entry.
- **Approach:**
  1. Extend the select with the KTD1 columns; `writing_rule_*` via a conditional select string with the missing-column fallback (the feed route's `feedSelect` pattern).
  2. Map response fields: the §15 record's final violations (`redLine`, `reason`, `category`) and verdict; requirements status/check; writing-rule status/check; `sourcesGateReason` computed server-side from `content_class` + `sources` (the existing `publish-sources.ts` helper); `review_status` already present.
  3. Declare this route in the advisory-column allowlist; never touch the gate-read selects.
- **Patterns to follow:** `src/app/api/content-feed/route.ts:136-145` (conditional select + fallback); `src/lib/content/publish-sources.ts:269-276`.
- **Test scenarios:**
  - Payload carries the §15 violation entries verbatim for a `violated` row.
  - `writing_rule_*` columns absent in the database → response still succeeds with those fields null (no 500 in the pre-migration window).
  - `sourcesGateReason` present for a research-derived row with empty sources; null for a clean row.
  - A legacy row with NULL `content_class` and a pre-classification `created_at` yields no sources-gate line (the grandfather branch has its timestamp; no fabricated violation).
  - Allowlist test names this route as a declared reader.
- **Verification:** route test green; allowlist green.

### U2. The attention panel in the detail view

- **Goal:** A held-back piece explains itself and offers its existing actions. Covers AE1, AE2, AE4.
- **Requirements:** R1, R2, R3, R4, R7 (per KTD2, KTD3, KTD5, KTD6).
- **Dependencies:** U1.
- **Files:** `src/components/workspace/ContentDetailPanel.tsx`; `src/components/workspace/ContentDetailPanel.test.tsx`; `src/components/workspace/ContentFeed.tsx` (thread the review-changed callback into the panel mount).
- **Approach:**
  1. Add module-level `AttentionPanel` + `RULE_GUIDANCE` map beside the carousel components; inject in the `DetailBody` text branch; `<details>` auto-opens when any unmet check exists.
  2. One line per unmet check per R3, each with plain-English rule, honesty-gated quote (KTD5), and one action; guidance copy per KTD6.
  3. Wire "approve as OK"/reject buttons to the existing review route (KTD3); thread an `onReviewChanged(id, newStatus)`-style callback through the panel mount in `ContentFeed.tsx` so panel actions reuse the card buttons' existing state update — one state path, no stale badge on close. Hide approve/reject entirely when the payload's `regulated` flag is set (KTD3's guard); "edit" routes to the existing edit surface.
  4. The "not checked" note renders from the same eligibility inputs the chip uses (format + verdict state from the payload).
  5. Smoke-check the flex layout with a long body (the growing-textarea sibling-squeeze lesson names this file).
- **Patterns to follow:** `CarouselStyleContractNotice` / `QA_REASON_GUIDANCE` / `CarouselQaDetails` in the same file (`ContentDetailPanel.tsx:852-1209`).
- **Test scenarios:**
  - Covers AE1: a `violated` payload renders the rule, the quoted sentence, and the edit/approve actions; no internal vocabulary appears in the rendered text.
  - Covers AE2: no claim-check line renders for any payload.
  - Covers AE4: rendering the panel fires no mutation; approve fires exactly the existing review endpoint and updates the feed through the threaded callback.
  - A `regulated: true` payload renders no approve/reject buttons — edit only.
  - A `stale_after_violation` verdict renders the edited-after-block line without quoting stale text (KTD5).
  - A writing-rule record with `describesBody` mismatching renders rule + measure with the changed-since-checked wording.
  - A clean payload renders no panel at all.
- **Verification:** `npx vitest run src/components/workspace/ContentDetailPanel.test.tsx` green; manual open of the live blocked Daman piece shows the analogy line.

### U3. The "Not checked yet" chip

- **Goal:** Silence means "passed" only where a check was expected. Covers AE3.
- **Requirements:** R5, R6, R7 (per KTD4).
- **Dependencies:** none (parallel to U1/U2).
- **Files:** `src/app/api/content-feed/route.ts`; `src/components/workspace/ContentFeedItem.tsx`; extend the R20 describe block in `src/app/api/content-feed/route.test.ts`; new `src/components/workspace/ContentFeedItem.test.tsx` (none exists today — chip behavior gets the file's first component test).
- **Approach:**
  1. Compute the KTD4 eligibility predicate server-side in the feed route's mapping block; expose a new optional `FeedItem` boolean.
  2. Render the dashed hollow chip in `ItemFooterMeta` following the existing pill conventions, visually distinct from the amber/red badges; tooltip states plainly that the rules check has not run.
  3. Extract the §15 ship boundary into an exported constant (e.g. `GUIDELINE_GATE_SHIP_BOUNDARY_TS` in `src/lib/content/guideline-verdict.ts`, value = the working boundary the ENG-368 analysis pinned); the chip predicate and the U2 detail note both read it. Do NOT import from `scripts/eng368-verdict-coverage.ts` — its constants are un-exported and the module self-executes a live database query on import; the script keeps its own copy.
- **Patterns to follow:** `ContentFeedItem.tsx:239-274` badge row; `guideline-compliance-report.ts` eligibility classification.
- **Test scenarios:**
  - Covers AE3: eligible article with NULL verdict → chip; `judge_failed` → chip; `compliant` → none; carousel → none; pre-boundary article → none.
  - Route mapping sets the flag only when all predicate clauses hold.
- **Verification:** both test files green.

---

## Verification Contract

| Check | Command | Proves |
| -- | -- | -- |
| Unit + route suites, both test trees | `npm run test:run` | U1–U3 behavior incl. the top-level `__tests__/` tree |
| Single-file iteration | `npx vitest run <path>` | per-unit red/green |
| Build | `npm run build` | route/type integrity |
| Advisory allowlist | (inside `npm run test:run`) | the detail route is a declared reader; no gate-read select gained a diagnostic column |
| Live proof | open the blocked Daman article on staging/prod | AE1: the analogy rule, quoted sentence, and actions render |

---

## Definition of Done

- U1–U3 complete; no migration (display-only).
- The live blocked Daman piece explains itself per AE1; a compliant piece shows no panel and no chip.
- Gate-read selects and publish predicates untouched (diff-verified); the allowlist names the detail route.
- The generic tooltip is no longer the only explanation anywhere in the product.
- No overlap with ENG-371's files; the length line renders from its columns when present and silently absents otherwise.
- No dead-end or experimental code remains in the diff.

---

### Sources / Research

Verified against the codebase 2026-08-21 (grounding dossier + verification pass + plan-time research):

- Detail route today: select at `src/app/api/content-feed/[id]/detail/route.ts:42-47` (no diagnostic columns), response mapping 157-198; fetched by `ContentDetailPanel.tsx:109-130`.
- No §15 clearance exists: `isRefusingGuidelineVerdict` (`src/lib/content/guideline-verdict.ts:45-47`) has zero publish call sites; `blockedByApprovalGate` (`src/lib/social/verify-ownership.ts:62-73`) reads only `review_status`.
- Review flow: `POST /api/content-feed/[id]/review` with `resolveWorkspaceActor` (route lines 66-67); buttons today only in `ContentFeedItem.tsx:277-337`.
- Claim check is unstored: computed inline at publish (`content-feed/[id]/publish/route.ts:169-215`), surfaced via `PublishDialog.tsx` → `ClaimCheckOverrideDialog`.
- Card badges + chip seam: `ContentFeedItem.tsx:8-77` (FeedItem), 239-274 (pill conventions); feed route conditional select `route.ts:136-145`, fallback 254-265.
- Panel conventions: single client component, inline helpers, `CarouselQaDetails` at `ContentDetailPanel.tsx:1087-1209`, auto-open 1099-1101, guidance map at 933; injection point `DetailBody` 164-306.
- NULL semantics: `GUIDELINE_VERDICT_VALUES` (`guideline-verdict.ts:30-36`), "NULL = never judged" (`guideline-verdict.ts:26`), gate-disabled classification (`guideline-compliance-report.ts:234-241`); non-gating precedent comment `pipeline.ts:2212-2218`.
- Record shapes: `RedLineViolation` (`src/lib/content/red-line-check.ts:118-135`); `sourcesGateReason` (`publish-sources.ts:141-148,269-276`); ENG-371 seam `writing_rule_status`/`writing_rule_check` per its plan.
- Tests: `ContentDetailPanel.test.tsx` (RTL + fetch mock); `regulated-caption.test.ts` mock shape; feed `route.test.ts` R20 block at line 457; ContentFeedItem has no test file today.
- Binding lessons: `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md` (allowlist + describesBody), `.../a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md` (NULL ambiguity), `docs/solutions/security-issues/approval-void-wrong-column-legacy-review-status.md` (read the column the gate reads), `docs/solutions/ui-bugs/growing-textarea-in-fixed-height-panel-steals-the-sibling-scroll-region.md` (names this file).
