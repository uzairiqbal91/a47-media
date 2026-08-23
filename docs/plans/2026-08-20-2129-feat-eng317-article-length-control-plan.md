---
title: Article Length Operator Control - Plan
type: feat
date: 2026-08-20
topic: eng317-article-length-control
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Article Length Operator Control - Plan

## Goal Capsule

- **Objective:** Every live client workspace can carry an article-length rule an operator set or confirmed on screen — a target the writer aims at, and a min/max band the checker judges against — instead of 8 of 9 clients having nothing for the length chain to act on.
- **Means:** Target input + provenance label + suggested-band prefill on the writer-constraints card (KTD2–KTD4), with the writer instructed the band it is judged against (KTD5) and the target carried across lens versions (KTD6).
- **Product authority:** Linear ENG-317 and Andre's 2026-08-20 sprint comment, plus the two adjacent fixes approved at the plan scoping checkpoint. Ticket sections 2 (overshoot) and 3 (trigger guard) and the parked ENG-327 report code are not active scope.
- **Stop conditions:** Stop and surface rather than guess if implementation finds the confirmation write path cannot carry the target without attribution (contradicts KTD1), or if carrying the target forward on lens save would also drag any attributed column with it (contradicts R9).
- **Open blockers:** none.

---

## Product Contract

### Summary

The writer-constraints card gains an article-length target input with a provenance label, and a suggested band (target ±15%, rounded to the nearest 25 words) the operator applies and confirms inside the card's existing single confirm action. Two adjacent fixes ride along: the writer's length instruction uses the confirmed band when one exists, and the stored target survives lens regeneration.

### Problem Frame

`writer_target_article_words` is stored, seeded from each client's own onboarding samples, honoured by the writer and storyboard prompts, and accepted by the save route — but the card has no input for it, so an operator cannot change it by clicking.

The starvation is worse one level down: the length check judges only the min/max band, never the target, and 8 of 9 live client lenses have no band at all. So a length violation can only ever occur on one workspace, every downstream length measurement (check, record, repair, report) has nothing to act on, and the writer's measured overshoot (+7% to +23% over target, never under) is invisible everywhere except the one hand-configured client. ENG-327 was cancelled because its report would have measured a single client; its blocker is this.

Research added two aggravating facts. The writer is today instructed a target ±25% range while a confirmed band would judge it on ±15% — so a band would hold back pieces that obeyed their own instructions. And any lens edit creates a fresh version carrying none of the `writer_*` columns, so the seeded target silently dies on the first regeneration and the pre-ENG-310 "storyboard invents a number" behaviour returns after promotion.

### Key Decisions

- **Suggested band prefill, not manual-only entry and not a check fallback** (session-settled: user-directed — chosen over "operator sets bands by hand" and "check falls back to target ± tolerance": makes clients-have-caps the ticket's outcome while never enforcing a rule no client confirmed). Governs R4, R5, R6.
- **Band formula is target ±15%, rounded to the nearest 25 words** (session-settled: user-approved — chosen over a wider band: the one real client band, Daman's 600–800 around a 700 target, is ±14%). Governs R5.
- **The provenance label goes silent after a manual edit** (session-settled: user-approved — chosen over storing edit attribution: the target deliberately carries no attribution columns, and a wrong label is worse than none). Governs R3.
- **Confirming a band is presented as arming a publish gate, not as bookkeeping** (session-settled: user-approved — a violated band holds the piece back from publishing once the check runs, and the writer currently overshoots 10–23%, so day-one hold-backs are expected, not a surprise). Governs R7.
- **The client's §15-stated limits outrank the derived suggestion** (session-settled: user-approved at the scoping checkpoint — the client writing their own rule in their own document beats a number derived from an average, matching the card's existing stated-limits precedence). Governs R4.
- **The writer is instructed the band it is judged against** (session-settled: user-approved at the scoping checkpoint — chosen over keeping the ±25% prompt phrase: two different derivations of the same length manufacture violations the writer was never asked to avoid). Governs R8.
- **The target is a durable lens fact; the band is a per-version attestation** (session-settled: user-approved at the scoping checkpoint — the target claims nothing about approval so it may travel across versions; the band puts a name on a rule and must be re-confirmed per version). Governs R9.
- **Sprint scope is the control surface plus the two approved adjacent fixes** (session-settled: user-directed, per the 2026-08-20 ticket comment and the scoping checkpoint). Exclusions are enumerated in Scope Boundaries.

### Requirements

**Target control**

- R1. The writer-constraints card shows the stored article-length target as an editable number input inside the edit form; it saves through the card's single confirm action, and clearing the field stores no target.
- R2. Target values outside the plausibility bounds (80–3,000 words) are rejected at entry with the bounds stated, rather than failing silently on save.
- R3. While the stored target still equals the seed recomputed from the current sample lens payload, a provenance line renders naming the derivation with the real stored numbers ("derived from N onboarding samples, avg X words"); when the stored value and the recomputed seed differ for any reason, the line is omitted.

**Suggested band**

- R4. The derived suggested band renders only when the band fields carry no saved values, no §15-stated prefill, and no operator edits this session; it is visually distinct from a saved value and never overwrites a value the operator typed.
- R5. The suggested band is target ±15%, each bound rounded to the nearest 25 words and clamped to the band fields' own validity bounds; a workspace with no target gets no suggestion.
- R6. One click applies the suggestion into the band fields (editable afterwards); nothing is written until the card's confirm action runs, and an unapplied suggestion is never posted.

**Operator awareness**

- R7. At the moment of confirming a band where none was saved, the operator is told what confirming arms — a violating piece is saved but held from publishing once the length check runs (named as pending work) — and the card's existing "nothing is blocked from publishing" claim is corrected in the same change so the two claims never render together.
**Instruction alignment**

- R8. When a workspace's resolved constraints carry a confirmed band, the writer and storyboard length instruction states that band; the target-derived phrasing applies only when no band exists.

**Durability across versions**

- R9. Saving a new master-lens version carries the stored target forward from the version it replaces; confirmation-attributed columns (the band and the voice rules) are not carried.

**Cross-checks**

- R10. The card warns, without blocking the save, when the target lies outside the typed band — the two numbers contradict each other, and whichever the operator meant, the other is stale.

### Key Flows

- F1. **Edit the target**
  - **Trigger:** Operator opens a client's writer-constraints card in mission-control onboarding and enters edit mode.
  - **Steps:** Card shows the target with its provenance line → operator types a new value → the single confirm action saves it (per KTD1, alongside whatever else the form holds) → next generation's prompts carry the new number → provenance line no longer renders.
  - **Covers:** R1, R2, R3.
- F2. **Confirm a suggested band**
  - **Trigger:** Operator enters edit mode on a workspace with no saved band, no §15-stated limits, and a target.
  - **Steps:** Card shows the greyed-in suggestion (a workspace with no stored target shows none until the operator types one — the target-coverage baseline sizes how often that happens) → operator clicks apply, optionally adjusts the bounds → the band-arming notice states the R7 consequence → operator acknowledges and confirms → band is saved under the existing confirmation attribution → the length check has real bounds to judge on that workspace.
  - **Covers:** R4, R5, R6, R7.

### Acceptance Examples

- AE1. **Covers R3.** Given a client seeded at 198 words from 6 samples, when the card renders, the label reads "derived from 6 onboarding samples, avg 198 words". When the operator saves 250, the label no longer renders.
- AE2. **Covers R4, R5.** Given a target of 700 and no saved band, no stated limits, and untouched fields, the suggested band is 600–800 (700 ±15% = 595–805, rounded to the nearest 25).
- AE3. **Covers R4.** Given a workspace with a saved max of 800 and no min, no suggestion renders; the saved values display as-is.
- AE4. **Covers R6.** Given a rendered suggestion the operator never applies, confirming the form writes no band and the checker's band inputs for that workspace stay empty.
- AE5. **Covers R5.** Given a workspace whose seed was skipped (sample average outside 80–3,000, or no samples), the target input is empty and no suggestion renders.
- AE6. **Covers R8.** Given a confirmed band of 600–800, the writer's length instruction states 600–800 — not the target-derived "about 525–875".
- AE7. **Covers R9.** Given a master lens regenerated from a version holding target 700 and a confirmed band, the new version carries target 700 and no band, no confirmation attribution.
- AE8. **Covers R4.** Given §15-stated limits prefilled into the band fields and no saved band, the derived suggestion does not render; the stated prefill stands.
- AE9. **Covers R10.** Given target 700 typed beside a 200–400 band, a warning names the conflict; the save is still allowed.

### Success Criteria

- After ship plus one operator sweep of the 9 live clients (~30 minutes), all 9 workspaces hold a confirmed band — the length check has something to judge everywhere, not on one workspace.
- Wherever a band exists, the writer's instruction and the judged band agree, so a future hold means the writer missed its instruction, not that two formulas disagreed.
- "Is this client's word cap too tight?" (the question that killed ENG-327) becomes answerable across workspaces once ENG-371 makes the check run.

### Scope Boundaries

- The overshoot itself (ticket section 2) — watch, don't act; re-measure once bands exist across workspaces.
- Trigger-guard placement of the target column (ticket section 3) — accepted risk, documented in its migration; revisit only if the column gains attribution.
- The parked ENG-327 report code (`lengthViolations` on the check record, the four report fields; preserved at `refs/backup/eng-586-closed-for-replan`, commit `a01a465a`) — pick up after caps exist, and fix the known `lengthBlocked` overcount and stale docstring when doing so.
- Making the length check actually run (ENG-371) and making the repair able to locate its paragraph (ENG-337) — the next chain links, separately ticketed. No publish gate is built here; R7's copy names the hold as pending.
- Band carry-forward on regeneration — deliberately out (per the durability Key Decision): an attestation is re-confirmed per version, never copied.
- A target-only save path — out (per KTD1); target edits ride the card's single confirm action.
- Raising any client's own stated cap — never the lever; the cap is their rule.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the length **control surface** — the numbers existing, being operator-editable, surviving regeneration, and agreeing with the writer's instructions. The chain around it, as currently understood:

- Enables ENG-371 (the check must actually run — `article_requirements_status` is empty on 1,739 of 1,740 outputs), which
  - Enables ENG-337 (the repair must be able to find the paragraph it is told to fix).
- Enables the parked ENG-327 reporting work — violation counts are only meaningful once more than one workspace can violate.
- Can proceed independently of both: nothing here waits on them.
- Still to decide (later, with data): whether the writer's 7–23% overshoot needs a harder length signal, or targets simply come down.

### Dependencies / Assumptions

- Seeded targets exist wherever a client's sample average fell inside 80–3,000 **and the lens has not been regenerated since 2026-08-16** — the seed migration wrote definitive versions only, and nothing copies the column forward until R9 lands. A workspace in that state starts empty (AE5's surface behaviour).
- Per-sample word counts are not stored — only `sample_count` and `avg_words_per_sample` — so the band can only derive from the average, not the samples' real spread. Verified.
- A violated band never destroys an article: the check saves the piece either way (the ENG-326 record-not-throw design). Today nothing reads the verdict at publish; the hold becomes real when ENG-371's chain lands. Verified — which is why R7's copy is conditional.

### Sources / Research

- `src/components/clients/WriterConstraintsCard.tsx` — single confirm flow (`handleSubmit` ~:406–464), band inputs ~:674–689, `numberField` helper ~:466–493 (needs a helper-text slot), consequence panel ~:749–764 (carries the claim R7 corrects), arming checkbox ~:773–787, null-lens early return ~:305, current-vs-definitive narration `writerStatus` ~:545–554.
- `src/lib/clients/lens-writer-constraints.ts` — `recordConfirmedConstraints` (~:475–493) already writes the target outside `buildConfirmationPatch`; `COLUMNS_NOT_WRITTEN_BY_CONFIRMATION` (~:256) with a guard test pinning patch keys (`__tests__/lib/clients/lens-writer-constraints.test.ts` ~:609–622); `confirmingWouldArmRequirements` (~:183–187) keys on structure coverage only — the band needs its own predicate; `prefillFromExtraction` fills §15-stated limits into the suggestion state; `readConfirmationFromRow` drops the target (no echo in the save response).
- `src/lib/lens/writer-constraints.ts` — `articleWordBand` (±25%, ~:96–99) feeds `articleLengthPhrase`; the new ±15% helper sits beside it; `HOUSE_RESOLVED_CONSTRAINTS.targetArticleWords === null` is a pinned invariant.
- `src/lib/automation/pipeline.ts` — length phrase call sites ~:476 and ~:1288; resolved band reaches the checker as `articleBand` ~:1977.
- `src/lib/content/guideline-check-pass.ts` (~:88–99, :121, :197) — band violation → `verdict: 'violated'`; nothing reads the verdict at publish today.
- `src/lib/clients/master-lens-saver.ts` (~:213–227) — new version rows carry no `writer_*` columns; R9's insertion point.
- `src/app/mission-control/onboard/[workspaceId]/page.tsx` — loads the current master version, the approved resolution, the sample lens (~:93), and confirmed constraints (~:306); the target is fetched but dropped before reaching the card.
- `supabase/migrations/20260816_lens_target_article_words.sql` — seed backfill hit `is_definitive = true` rows only; CHECK 80–3,000 pinned equal to the code bound by test.
- Suggestion styling precedent: `src/components/clients/EditorialGuidelineFieldControl.tsx` ~:275 (dashed amber block).
- Test landmines: `src/app/mission-control/onboard/__tests__/guideline-approval-banner.test.tsx` ~:34–61 mocks module exports explicitly (new page imports break it); `__tests__/components/mission-control/OnboardingFlow.test.tsx` ~:154–176 holds the `writerConstraints` fixture; new card props must be optional or ~993 lines of card tests break; two exact-body pins in the card suite (posted-body `toEqual` ~:419, sorted key list ~:978) go red the moment the POST gains a field; the route's `target_article_words` branch has zero coverage today; two test trees (`src/**/__tests__` and top-level `__tests__/`).
- Institutional learnings: `docs/solutions/conventions/a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md` (this card, ENG-326 — count armed rows, disclose what a confirm arms), `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md` (a signal nothing can clear must never refuse), `docs/solutions/conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md` (import the provenance-label constant into tests; negative assertions rot silently).
- Linear ENG-317 (measurements: +7–23% overshoot; 8 of 9 clients bandless) and its 2026-08-20 sprint-scope comment; ENG-371 (check almost never runs live).

### Deferred / Open Questions

#### From 2026-08-20 review

- **Target activation timing conflicts across flows** — F1 (edit the target) vs the card's status narration (P1, cross-model whole-doc sweep, confidence 75)

  Implementers can read two true statements as contradicting: the edit flow says a saved target reaches the next generation's prompts, while the narration says a draft version's value is in force only after promotion. Both hold — for different workspaces — but the flow sentence needs a qualifier naming which case it describes.

- **Two arming acknowledgments can render together with no combined-state design** — U3 (card UI), the band-arming and structure-arming warnings (P2, design-lens, confidence 75)

  An implementer has to guess the layout when both warnings fire in the same sitting — likely for exactly the clients the operator sweep targets. Undecided: merged panel with two ticks, or two stacked blocks, and whether both must be ticked before confirm.

- **The target's narration sentence is not mapped to a status branch** — U3 (card UI), the current-vs-definitive narration (P2, design-lens, confidence 75)

  The plan gives one example sentence for the target's promotion state but not which branch of the two-branch status narration renders it — the block whose history is new cases taught to only one branch. Decide the branch mapping (or a dedicated copy entry) before implementation.

---

## Planning Contract

**Product Contract preservation:** restructured and extended, no settled decision weakened — R4 and R7 gained qualifiers (§15 precedence; conditional honesty), R8–R10 added, three Key Decisions added; all approved at the 2026-08-20 scoping checkpoint. The original R1–R7 intents are unchanged except R1's save path is now named (the single confirm action) and R4's trigger is narrowed as the §15-precedence decision requires.

### Key Technical Decisions

- KTD1. **Target edits ride the card's single confirm action; no target-only write path.** (session-settled: user-approved — chosen over a dedicated light save route: the sweep confirms bands anyway, the existing acknowledgment gates the arming case, and a second write path doubles the validated surface.) The target field lives inside the edit form; the POST body gains `target_article_words`, which the route already writes outside the attributed patch. Cites R1.
- KTD2. **The suggestion lives in its own state, applied to the draft only by an explicit click.** Chosen over prefilling the draft: the form posts the band fields unconditionally, so a prefilled suggestion would be written by any unrelated confirm — a band nobody chose. Cites R4, R6.
- KTD3. **Seed and provenance are computed server-side and passed down as optional props; the band suggestion is derived in the card from the target in the draft field, via the one exported formula U1 owns.** The client-side derivation is a deliberate, narrow carve-out from the card's standing "nothing derived client-side" rule: importing the single shared formula is reuse, not browser policy, and it is what lets a freshly typed target produce a live suggestion in one sitting instead of a save-reload-re-enter loop. The provenance label renders only when the stored target equals the recomputed seed — a deliberate heuristic, not proof of derivation (an operator who re-types the exact seeded value sees the derived label; accepted), covering operator edits and sample re-extraction alike. Cites R3, R5.
- KTD4. **A second arming predicate ("no saved band, and a band is about to be written") drives the R7 acknowledgment**, alongside — never widening — the existing requirements-arming predicate. It reads the promoted (in-force) version's band, the same version whose state the existing predicate describes, so the warning matches what generation would actually judge; the applied-constraints struct is extended in U2 to carry that band. Shown only when the behaviour is not already armed, re-checked in the submit handler, reset per sitting, mirroring the existing acknowledgment's discipline. Cites R7.
- KTD5. **The length phrase prefers the resolved confirmed band; the target-derived ±25% phrase is the band-less fallback.** (session-settled: user-approved, instantiating the instruction-alignment Key Decision; governs R8.) The existing ±25% helper and its client-data test pin stay untouched.
- KTD6. **Both master-version producers copy `writer_target_article_words` forward; nothing else travels.** (session-settled: user-approved, instantiating the durability Key Decision; governs R9.) The saver and the generator each carry the target from the version being replaced; when that version holds none, they fall back to the in-force version's value, so a null draft cannot launder away a live target through promotion. A test proves the band and attribution columns are not copied — that omission is the decision, not an accident.
- KTD7. **The target's client-side validation is a second small validator, not an extension of `validateWriterConstraintValues`.** The existing validator's value shape is pinned by the confirmation-patch guard test; adding the target there would either break the guard or route the target into attribution. The target-outside-band warning (R10) lives in this validator as a non-blocking notice. Cites R2, R10.

### High-Level Technical Design

Data flow after this plan — who computes, who stores, who reads which number:

```mermaid
flowchart TB
  SL[Sample lens payload<br/>sample_count, avg_words_per_sample] -->|recompute seed| PAGE[onboard page - server]
  PAGE -->|"target, seed, suggestion, provenance (props)"| CARD[WriterConstraintsCard]
  CARD -->|"POST: constraints + target_article_words"| ROUTE[writer-constraints route]
  ROUTE -->|attributed patch| BAND[(band + voice rules<br/>+ confirmation columns)]
  ROUTE -->|plain column write| TGT[(writer_target_article_words)]
  TGT -->|no band: about-N phrasing| PROMPT[writer / storyboard prompt]
  BAND -->|band exists: exact band phrasing| PROMPT
  BAND -->|judged against| CHECK[guideline length check<br/>runs per ENG-371]
  TGT -->|copied forward on save| NEXTV[(next lens version)]
```

The two write paths inside one POST are the load-bearing shape: the band rides the attributed confirmation patch, the target rides beside it unattributed. The prompt and the check both read the band once one exists, which is what keeps instruction and judgment aligned.

---

## Implementation Units

### U1. Band derivation helper and instruction alignment

- **Goal:** One exported derivation for the suggested band, and a length instruction that states the confirmed band when one exists.
- **Requirements:** R5, R8 (KTD5).
- **Dependencies:** none.
- **Files:** `src/lib/lens/writer-constraints.ts`, `src/lib/lens/__tests__/target-article-words.test.ts`, `src/lib/automation/pipeline.ts`.
- **Approach:**
  1. Add a suggested-band helper beside `articleWordBand`: ±15%, each bound rounded to the nearest 25, clamped to the band's validity bounds, null for a null target. A comment names why two derivations coexist (prompt fallback vs checker suggestion).
  2. Let the length phrase accept the resolved band and prefer it, naming whichever bounds exist — a full band as a range, min-only as an at-least phrasing, max-only as a no-more-than phrasing; the target-derived fallback applies only when both bounds are null. Both pipeline call sites pass the resolved constraints' band.
- **Patterns to follow:** the existing `articleWordBand` + `articleLengthPhrase` pair and their test pins.
- **Test scenarios:**
  - Covers AE2. 700 → 600–800.
  - Rounding edges: 595 → 600, 805 → 800; a bound landing exactly between multiples.
  - Clamp: a tiny target (80) never suggests a bound below the band's validity floor.
  - Null target → null suggestion.
  - Covers AE6. Phrase with band 600–800 states 600–800; phrase without a band keeps the existing target-derived output byte-identical (the ±25% client-data pin stays green).
  - Min-only and max-only resolved bands produce at-least / no-more-than phrasings; neither routes back to the target-derived fallback.
  - Pipeline-level: one test per call site (writer prompt, storyboard prompt) proving a confirmed 600–800 band reaches that instruction — the shared helper passing is not proof either caller passes it the band.
- **Verification:** `npx vitest run src/lib/lens/__tests__/target-article-words.test.ts` green; existing pins untouched.

### U2. Thread target, seed, and suggestion to the card

- **Goal:** The page computes everything server-side and hands the card optional props; nothing derived in the browser.
- **Requirements:** R1 (read side), R3, R5 (KTD3).
- **Dependencies:** U1.
- **Files:** `src/lib/clients/lens-writer-constraints.ts`, `src/app/mission-control/onboard/[workspaceId]/page.tsx`, `src/components/mission-control/OnboardingFlow.tsx`, `src/app/mission-control/onboard/__tests__/guideline-approval-banner.test.tsx`, `__tests__/components/mission-control/OnboardingFlow.test.tsx`.
- **Approach:**
  1. Surface the current version's stored target from the constraints load (all arms of the result type, optional field — the select already fetches the column and drops it).
  2. On the page: recompute the seed from the already-loaded current sample lens payload (null-safe — the mock factory returns null for non-master lenses), build `{ storedTarget, seed: { sampleCount, avgWords } | null }`, pass through `OnboardingFlow` as optional props. No suggestion prop: the card derives the band suggestion from the draft target per KTD3.
  3. Provenance visibility is the equality `storedTarget === round(avgWords)` computed on the page, per KTD3.
  4. Extend the applied-constraints read — the struct the arming predicates consume — to carry the promoted version's band, so KTD4's predicate reads the in-force state rather than the current draft's.
- **Patterns to follow:** the existing optional `statedLimits` prop precedent on the card's state type.
- **Test scenarios:**
  - Covers AE1 (data side): seed present and equal → provenance props populated; stored 250 ≠ seed 198 → no provenance.
  - Covers AE5. No sample payload, or average outside 80–3,000 → no seed props; suggestion visibility keys on the target, not the sample payload, so a workspace with neither renders nothing.
  - Mock-factory test updated for any new export; OnboardingFlow fixture extended without breaking existing assertions.
- **Verification:** both named test files green; page renders for a workspace with no sample lens.

### U3. Card UI — target input, provenance, suggestion, arming copy

- **Goal:** The operator-facing surface: everything R1–R7 and R10 describe, inside the existing edit form.
- **Requirements:** R1, R2, R3, R4, R6, R7, R10 (KTD1, KTD2, KTD4, KTD7).
- **Dependencies:** U1, U2.
- **Files:** `src/components/clients/WriterConstraintsCard.tsx`, `__tests__/components/clients/WriterConstraintsCard.test.tsx`.
- **Approach:**
  1. Target number input inside `editing`, mirroring the band inputs; empty box for null, never a house number. Extend the `numberField` helper with an optional helper-text slot for the provenance line. When the stored target is empty and a seed exists, offer the seed as the target input's own prefill suggestion — visually distinct, applied by the operator, never auto-saved — so a regenerated workspace has an authoritative number one click away.
  2. Second validator for the target (KTD7): integer, 80–3,000, message shape matching the existing "X must be between MIN and MAX"; merged into the single form-error line. The R10 target-outside-band warning is a non-blocking notice.
  3. Suggestion block per KTD2/KTD3: derived live from the draft target with the shared U1 formula, rendered only when band draft fields are empty of saved values, §15 prefill, and session edits (R4); dashed-border style per the editorial-guideline precedent; one Apply action copies bounds into the draft.
  4. Band-arming acknowledgment per KTD4, with consequence copy naming the pending hold (R7); rewrite the existing "nothing is blocked from publishing" bullet in the same edit. Export the provenance-label and consequence-copy strings as constants so tests import them (negative assertions must not re-spell them).
  5. Extend the current-vs-definitive narration to cover the target ("saved on the draft version; in force after promotion").
  6. POST body includes `target_article_words` only when the target prop was supplied to the card — a mis-threaded prop must never post null and wipe a seeded value; with the prop present, an empty box posts null. The two exact-body test pins in the card suite (the posted-body equality assertion and the sorted-key-list assertion) are updated in the same change.
  7. Post-save refresh contract: after a successful confirm the page recomputes target, seed, and provenance (the save response cannot echo the target back), and the card must not settle out of edit mode showing values the refresh has not delivered — the operator never sees a stale number or a wrong provenance line between save and refresh.
- **Test scenarios:**
  - Covers AE1. Provenance line renders from the imported constant when props say equal; absent otherwise (assert via the imported constant, not a re-spelled string).
  - Covers AE2 / F2. Suggestion renders for the bandless-with-target state; Apply copies 600–800 into the inputs; confirm posts them.
  - Live re-derivation: typing target 1,000 updates the rendered suggestion to 850–1,150 before any save.
  - Seed prefill: empty stored target with seed 198 → the target input offers 198 as a prefill suggestion; nothing is saved until the operator applies and confirms.
  - Post-save: after confirming a changed target, the refreshed render shows the new value, and the provenance line's visibility matches it — no stale label between save and refresh.
  - Covers AE3. Saved max present → no suggestion.
  - Covers AE4. Suggestion rendered but never applied → posted body carries null band values.
  - Covers AE8. Stated-limits prefill present → no derived suggestion.
  - Covers AE9. Target 700 beside band 200–400 → warning visible, submit not disabled by it.
  - Target validation: fractional → refused naming "whole number"; 79 and 3,001 → refused naming bounds; empty → posts null.
  - Band-arming acknowledgment: appears only when the promoted version holds no saved band and the draft band is present; submit blocked until ticked; not shown when the promoted version already has a band.
  - Existing tests stay green (new props optional).
- **Verification:** `npx vitest run __tests__/components/clients/WriterConstraintsCard.test.tsx` green; manual smoke on `/mission-control/onboard/<id>` for a bandless client.

### U4. Route and write-path coverage

- **Goal:** The untested target branch of the save path is pinned, including the distinction that keeps confirmations from wiping a seeded target.
- **Requirements:** R1 (write side), R2 (KTD1).
- **Dependencies:** none (parallel with U3).
- **Files:** `__tests__/api/clients/master-lens/writer-constraints.test.ts`, `__tests__/lib/clients/lens-writer-constraints.test.ts`.
- **Approach:** No production route change expected — the branch exists. Add tests mirroring the existing `body validation` describe blocks.
- **Test scenarios:**
  - Absent `target_article_words` → update omits the column (a plain confirm never wipes a seeded target).
  - `null` → column written null; integer in bounds → written; 79 / 3,001 / fractional / string → 400 naming the constraint.
  - `recordConfirmedConstraints` places the target outside the attributed patch (the column-guard test still passes untouched).
- **Verification:** both files green via `npx vitest run`.

### U5. Target survives lens regeneration

- **Goal:** A new master-lens version inherits the stored target on **both** creation paths; attestations do not travel.
- **Requirements:** R9 (KTD6).
- **Dependencies:** none.
- **Files:** `src/lib/clients/master-lens-saver.ts`, `src/lib/clients/master-lens-generator.ts`, plus their existing test files (create one beside a producer if none covers its insert).
- **Approach:**
  1. Saver path (markdown edit): on insert of a new master version, read `writer_target_article_words` from the version being replaced and carry it onto the new row.
  2. Generator path (regenerate): before the generator's insert, read the same column from the current master version being superseded and pass it onto the new row; the shared insert helper stays generic — sample and Q&A lenses have no such column.
  3. When the replaced version holds no target, fall back to the value on the version the approved-lens resolver reports as in force, per KTD6.
  4. A comment states why only this column travels (non-attributed lens fact — the omission of band and confirmation columns is the decision).
- **Test scenarios:**
  - Covers AE7. Prior version target 700 + confirmed band → new version target 700, band columns null, confirmation columns null — asserted on the saver path AND the generator path.
  - Replaced version target null while the in-force version holds 700 → new version target 700 (the fallback).
  - Prior and in-force versions both null → new version target null (no invention).
- **Verification:** both producers' tests green; regenerating a lens in dev — through the generate route, not only a markdown save — keeps the card's target populated.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Unit/DOM suites (both test trees) | `npm run test:run` | U1–U5 scenarios; the two-tree gap can't hide a red (`vitest run src/...` alone skips the top-level `__tests__/` guards) |
| Single-file loop during work | `npx vitest run <file>` | The touched file's scenarios |
| Integration (optional, real Postgres) | `npm run test:integration` | `lens-writer-constraints` against a live schema |
| Build | `npm run build` | No route/type regressions (prebuild fetches the manifest) |
| Manual smoke | dev server → `/mission-control/onboard/<workspaceId>` | F1 and F2 end-to-end on a bandless client |
| Armed-workspaces baseline | count distinct live workspaces whose in-force (definitive) lens version holds a non-null band, before ship and after the operator sweep; record which workspaces are missing | "Clients have caps" is measured from the rows generation actually reads — a band on a retired draft version counts for nothing (the ENG-326 lesson) |
| Target-coverage baseline | count live workspaces whose current master version holds a non-null `writer_target_article_words`, pre-ship | Sizes the sweep honestly: a workspace with no target renders no suggestion until the operator types one |

---

## Definition of Done

- All nine acceptance examples pass as written tests or verified manual checks; both test trees green via `npm run test:run`.
- The card's consequence panel nowhere claims "nothing is blocked from publishing" while the band-arming copy names the pending hold.
- A confirm posted with no target field leaves a seeded target untouched (U4's first scenario) — verified, not assumed.
- Regenerating a lens in dev preserves the target and drops the band (AE7 observed).
- Both baseline counts — armed workspaces (in-force versions) and target coverage (current versions) — are recorded before ship (they go in the PR description).
- No abandoned or experimental code from dead-end approaches remains in the diff.
