---
title: Fact-Preservation Check for Text-Transforming Features - Plan
type: feat
date: 2026-08-03
topic: eng227-fact-preservation-check
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Fact-Preservation Check for Text-Transforming Features - Plan

## Goal Capsule

- **Objective:** Ship one shared fact-diff helper for text transforms, gate the selection-rewrite route on invented numbers, and retire the prior art's private copy of the same logic.
- **Authority:** The Product Contract owns product behavior; a KTD owns implementation mechanism within its cited requirements. ENG-227 is the origin issue. `CONCEPTS.md` "Fact diff" is committed vocabulary written ahead of this code — do not contradict it.
- **Stop conditions:** Stop and ask if the work would gate a second surface, weaken the publish-time claim check, or make the acknowledgement reachable from an agent dispatcher.
- **Execution profile:** Test-first on the helper's normalization table. The rest follows repo patterns.
- **Tail ownership:** One PR. All four units land together — the route gate is unusable without the editor state, and the script retrofit prevents a second copy of the logic surviving the change.

---

## Product Contract

**Product Contract preservation:** Added R15 (markdown structural markers are not numbers), R16 (English-only normalization coverage), and AE11–AE20, after planning research and review found the gate would refuse ordinary list reformatting, digit/word conversions above twelve, and currency respellings. R2, R3, R9, R10, R11, and R12 were tightened in place — each states more precisely what it already required; none was weakened or rescoped. The Problem Frame's prior-art evidence sentence was corrected twice: first to stop citing an invalidated number, then to restore the measurement that does stand.

### Summary

A shared helper diffs a text transform's input against its output and reports invented numbers, dropped numbers, entity drift, and length delta. The selection-rewrite route refuses a rewrite that introduces a figure the passage did not contain, names the figure, and gives the operator one explicit way past the refusal.

### Problem Frame

We ship features that rewrite already-published or about-to-be-published text. Each one can move a figure or a name, and the piece still reads fine — it reads like an improvement. Two downstream gates assume the facts are the ones we verified: the ENG-90 source-verification class and the ENG-171 claim check. A transform that alters a number breaks both.

Nothing between generation and publish notices. Today the check is a human reading both versions, which does not scale and is exactly the judgement ENG-126's measurements showed a human is unreliable at.

The one measurement we have is small and favourable. `docs/solutions/conventions/eng126-measurement-appendix.md` records **0 numbers dropped, 0 invented, 0 entities introduced** across eight full-draft humanizer rewrites, and states those mechanical numbers stand. It does not settle the case for this gate: n=8 bounds nothing, and it measured a whole-draft rewrite rather than a selection rewrite whose prompt already says never to invent figures. Both extractor bugs behind it over-report, so a zero-invented result reads conservative rather than void.

The mechanic already exists in one place. `scripts/slop-humanize-test.ts` diffs numbers and entities before and after a rewrite, and building it cost two false positives that took real time to disprove: a position-dependent entity matcher that reported `PRU15` as invented when it appeared once in each text, and `2025.` reading as a dropped `2025`. Both are still live in that script, and its entity matcher misses sentence-initial capitals entirely.

### Key Decisions

- **Only invented numbers gate.** Dropped numbers, entity drift, and length are reported and never enforced. (session-settled: user-directed — chosen over gating entity drift: most "lost entities" turn out to be Title Case headings normalised to sentence case.) Governs R5, R6, R7, R8, R11.
- **Numbers compare by magnitude and unit, not by literal string.** Rewriting reformats figures constantly, so a literal diff refuses good work. (session-settled: user-directed — chosen over punctuation-and-separator-only normalization.) Governs R2, R3, R16.
- **The gate ships without a calibration corpus.** It is a deterministic diff with no sampling variance, unlike the model judge ENG-171 measured across 218 trials; the tests are the guarantee. (session-settled: user-directed.) Governs R13.
- **The override re-runs the transform instead of releasing the judged text.** The route stays stateless, so the operator's second call means "run it again without gating me", not "insert that exact text". (session-settled: user-directed — chosen over caching the flagged text behind a server-issued handle.) Governs R10, R12.
- **One wiring in this plan.** The selection-rewrite route only; the human save path keeps the citation guard alone, because a person changing a figure is a deliberate edit rather than a fault. (session-settled: user-directed.)
- **This layer is early warning, not the guarantee.** The publish-time claim check stays the enforcing gate against sources. (session-settled: user-directed.)

The three layers a body passes through, and what each one actually promises:

```mermaid
flowchart TB
  A[Selection rewrite] -->|fact diff: deterministic, instant, overridable| B[Save]
  B -->|citation guard: source URLs must survive| C[Publish]
  C -->|claim check: judges body against sources, fails closed| D[Published]
```

### Requirements

**The shared helper**

- R1. The helper takes a before text and an after text and returns a report. It decides nothing about what a caller should do with that report.
- R2. Numbers compare by normalized magnitude and unit. Separators, scale words and abbreviations, percent spellings, ordinal forms, and currency forms all fold to one key: `50` / `50%` / `50 per cent` compare equal, `3 billion` / `3bn` / `3,000,000,000` compare equal, `RM3.06 billion` / `3.06 billion ringgit` compare equal, `third quarter` / `Q3` compare equal. `RM3.06bn` and `RM3.1bn` do not.
- R3. Word-form cardinals through ninety-nine, and scale words, normalize to their numeric value before comparison.
- R16. Normalization covers English forms only in this version. Non-English scale words — `juta`, `ribu`, `lakh`, `crore` — are a known false-positive class an operator will meet on Malaysia and Gulf copy.
- R4. Matching is position-independent and ignores trailing sentence punctuation. A token appearing once in each text is never reported, wherever it sits in its sentence.
- R15. Markdown structural markers are not numbers. The excluded set is CommonMark ordered-list markers — optional leading indentation, digits, then `.` or `)` — and heading markers, on both sides of the diff, so reformatting prose into a numbered list or renumbering a list that began mid-sequence reports nothing. Exclusion is decided by list membership, not by line position: a figure that merely begins a line is still a number.
- R5. The report lists numbers present only in the after text (invented) separately from numbers present only in the before text (dropped).
- R6. The report lists entities added and entities dropped.
- R7. The report carries word count before, word count after, and the percentage delta.

**Selection-rewrite behavior**

- R8. When a rewrite invents a number and the request carries no acknowledgement, the route refuses and withholds the rewritten text.
- R9. A refusal names every offending figure so a false positive is diagnosable rather than mysterious.
- R10. A request carrying no acknowledgement key, `null`, or `false` is treated as absent and behaves as it does today. A strictly-`true` acknowledgement returns the rewrite regardless of the fact report, together with any warning the report produced. Any other present value is malformed and is its own loud refusal, never silently treated as absent.
- R11. Every call that reaches the diff records both halves of the outcome: the gating decision — the invented figures, whether the call refused, whether an acknowledgement was present — and the non-gating signals, dropped numbers, entity-drift counts, and length delta. Entity names are never written to the log.
- R12. The editor surfaces a refusal with every named figure and offers two actions: retry, and retry without the check. After an acknowledged retry it renders any returned warning, with its figures, alongside the inserted text.

**Guarantees**

- R13. Test coverage includes a mutation test proving the check goes red when a number changes.
- R14. The prior-art script consumes the shared helper instead of its own inline copy.

### Key Flows

- F1. Clean rewrite
  - **Trigger:** Operator selects a passage, submits an instruction.
  - **Steps:** The transform runs; the helper finds no invented number; the route returns the rewrite and records the outcome.
  - **Outcome:** The editor swaps the passage. The operator sees nothing new.
  - **Covered by:** R1, R11
- F2. Invented figure, operator retries
  - **Trigger:** The transform introduces a figure absent from the passage.
  - **Steps:** The route refuses without the text and names the figure; the editor shows the message with both actions; the operator retries plainly.
  - **Outcome:** A second attempt that preserves every figure is swapped in. The retry is an attempt, not a guarantee — a model miss can be deterministic, so a repeated refusal leaves the override as the intended path.
  - **Covered by:** R8, R9, R12
- F3. Invented figure, operator overrides
  - **Trigger:** As F2, but the operator judges the flag wrong.
  - **Steps:** The operator chooses retry without the check; the request carries the acknowledgement; the transform re-runs and the route returns whatever it produces, with any warning attached.
  - **Outcome:** The passage is swapped with the re-run rewrite and any remaining warning is shown alongside it — the operator judges the text in place rather than approving an insertion.
  - **Covered by:** R10, R12

### Acceptance Examples

- AE1. **Covers R2.** Given a passage reading `50 per cent of respondents`, when the rewrite renders it `50% of respondents`, then nothing is reported as invented or dropped.
- AE2. **Covers R2.** Given `RM3.06 billion`, when the rewrite renders it `RM3.06bn`, then nothing is reported.
- AE13. **Covers R2.** Given `RM3.06 billion`, when the rewrite renders it `3.06 billion ringgit`, then nothing is reported.
- AE14. **Covers R2.** Given `third quarter`, when the rewrite renders it `Q3`, then nothing is reported.
- AE3. **Covers R3.** Given `three sources`, when the rewrite renders it `3 sources`, then nothing is reported.
- AE15. **Covers R3.** Given `twenty-five per cent`, when the rewrite renders it `25%`, then nothing is reported.
- AE4. **Covers R2, R8.** Given `RM3.06bn`, when the rewrite renders it `RM3.1bn`, then the magnitude change is reported as invented and the route refuses.
- AE5. **Covers R4.** Given a passage ending `… in 2025.`, when the rewrite carries `2025` mid-sentence, then nothing is reported as dropped.
- AE6. **Covers R4.** Given `PRU15` appearing once in each text at different sentence positions, then nothing is reported.
- AE11. **Covers R15.** Given three prose sentences, when the instruction is "turn this into a numbered list" and the rewrite returns `1.` / `2.` / `3.` items, then nothing is reported as invented and the route returns the rewrite.
- AE12. **Covers R15.** Given a selection beginning at list item `3.`, when the rewrite renumbers it from `1.`, then nothing is reported as invented or dropped.
- AE16. **Covers R15.** Given the same reformatting rendered as a `1)`-delimited list, or as a two-level nested list, then nothing is reported.
- AE17. **Covers R15.** Given `2025. A record year for takaful.` present only in the after text, then `2025` is still reported as invented — a figure at line start is not a list marker.
- AE7. **Covers R8.** When the route refuses, then the response carries no rewritten text.
- AE19. **Covers R9, R12.** Given a refusal carrying three invented figures, then all three are named in the response and rendered in the editor.
- AE20. **Covers R10.** Given a request carrying `false`, then a clean rewrite returns 200 and an invented figure produces the ordinary refusal; given a non-boolean value, the route refuses as malformed instead.
- AE8. **Covers R10.** Given an acknowledged request whose transform still invents a figure, then the route returns the rewrite along with the warning rather than refusing.
- AE18. **Covers R12.** Given that acknowledged result, then the editor renders the warning with its figures alongside the inserted text.
- AE9. **Covers R6, R11.** Given a rewrite that drops an entity and preserves every number, then the route returns the rewrite and records the entity drift as a count.
- AE10. **Covers R13.** Given the helper's number comparison mutated so a changed magnitude compares equal, then at least one test fails.

### Scope Boundaries

- The human save path is unchanged and keeps only the citation guard.
- No other transform surface is wired. The story-studio script routes and the prompt enhance/refine routes transform prompts, not reader-facing published text.
- Nothing gates on entity drift or length delta — they are recorded under R11 and rendered by the prior-art script, never enforced.
- Non-English scale words are out of coverage this version (R16). The refusals they cause are a declared limit, not a defect to fix here.
- No calibration corpus run precedes the gate going live.
- The publish-time claim check is untouched by this plan.

### Dependencies and Assumptions

- The acknowledgement is a bare request flag, and a client could in principle send it on a first call. It grants the caller nothing it does not already have: the same authenticated, workspace-authorized operator can type the figure straight into the editor and save through the human path, which by design enforces only the citation guard. That capability-equivalence argument holds only while every caller is a human at the keyboard — which is what the Goal Capsule's stop condition and U2's caller guard exist to keep true.
- The acknowledged call re-runs a non-deterministic transform, so the text it returns is not the text that was judged. R12's wording carries this; an "insert anyway" affordance would misdescribe it.
- Both sides of the diff are markdown: the client sends `serializeSelectionMarkdown` output and re-parses the response with `parseMarkdownToNodes`.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The helper returns a report on every call, not null-on-clean.** The route records non-gating signals whether or not it refuses, so a null-on-clean shape would have nothing to record. Follows `ClaimCheckResult`, not `citationDropError`. Governs R1, R5, R6, R7, R11.
- KTD2. **The refusal is 422 with `code: 'fact_invented'`; a malformed acknowledgement is 400.** This repo reserves 409 for stale-or-conflict states and uses 422 for a standing block. The parse is three-way — missing, `null`, and `false` are absent; strict `=== true` is valid; anything else is malformed — mirroring `parseAcknowledgement`'s `present`/`valid` split, because a client that believes it sent a valid acknowledgement and receives the generic refusal retries forever. Governs R8, R9, R10.
- KTD3. **The acknowledgement is a bare flag.** (session-settled: user-directed — chosen over a server-issued handle binding the judged text: the route is stateless and re-running the transform leaves no artifact to bind a hash to.) The nearest precedent names a bare boolean as the bypass shape it exists to refuse, so the reason this route differs is written at the parse site: the flag grants no capability the operator lacks, per the Dependencies argument, and that reasoning names its own boundary — every caller a human. Governs R10.
- KTD4. **Markdown structure is stripped before extraction, by list membership rather than line position.** Resolve ordered-list markers through the markdown parser (`marked` is already a direct dependency) rather than a line-leading regex. A regex keyed on position is fail-open in the direction that matters: `2025. A record year` looks exactly like a list item, so the strip would remove the figure the gate exists to catch. Governs R15.
- KTD5. **The helper lives in `src/lib/content/`, not beside the route.** Next 16 fails the build on any non-handler export from a `route.ts`, and `tsc` does not catch it. This also puts the logic under the vitest include set, which `scripts/**` is outside — the reason the prior art has never been tested. Governs R1, R13, R14.
- KTD6. **Normalization is asserted against independent literals, one mutation per behavior.** `expect(norm('3bn')).toBe(norm('3,000,000,000'))` compares two outputs of the same function and stays green whether or not either is right. Assert `toBe(3_000_000_000)`. Governs R13.
- KTD7. **The client parses the coded refusal in exactly one exported function.** Mirrors `asOverridableRefusal`, whose stated reason is stopping two client copies from drifting. Anything missing a required field degrades to the plain error path. Governs R12.
- KTD8. **The caller guard asserts on the route's URL path, not on its module graph.** Nothing in production imports a `route.ts` — Next invokes handlers through the router and the only caller reaches it by fetching a URL string — so an import walk is true by construction and would stay green on the day an agent tool started calling the route. Governs R10.

### High-Level Technical Design

The route's decision order. The acknowledgement is parsed before the model call so a malformed one fails without spending tokens, and the fact diff runs on the model's raw output before any response is shaped.

```mermaid
flowchart TB
  A[POST rewrite-selection] --> B{auth + validation + workspace actor}
  B -->|fail| Z[401 / 400 / 403 / 404]
  B -->|pass| C{acknowledgement}
  C -->|present, malformed| M[400 loud refusal]
  C -->|absent or strictly true| D[call the model]
  D --> E[factDiff before, after]
  E --> F[record gating outcome + non-gating signals]
  F --> G{invented numbers?}
  G -->|no| H[200 rewritten]
  G -->|yes, absent| I[422 code=fact_invented, invented_numbers, NO text]
  G -->|yes, acknowledged| J[200 rewritten + factWarning]
```

### Assumptions

- Tiptap's markdown round-trip does not alter numeric tokens. The helper judges the raw model output while the editor inserts a re-parsed version, so a round-trip that rewrote figures would put the gate's evidence out of step with the text the operator receives. U3 asserts inserted-matches-returned on the **clean** path, where the verdict is load-bearing, and again on the overridden path. The fixture set includes a GFM table, since the editor mounts `TableKit` and a table is where figures cluster.
- `maxDuration = 60` on the route stays as-is. The diff is CPU-only and adds no meaningful time to a single ~45s model attempt.

### Sequencing

U1 first — everything else consumes it. U2 and U4 both depend only on U1 and can proceed in either order. U3 depends on U2's wire shape. Land as one PR.

---

## Implementation Units

### U1. The fact-diff helper

- **Goal:** A pure module that reports invented and dropped numbers, entity drift, and length delta between two texts.
- **Requirements:** R1, R2, R3, R16, R4, R15, R5, R6, R7, R13
- **Dependencies:** none
- **Files:**
  - `src/lib/content/fact-diff.ts` (new)
  - `src/lib/content/fact-diff.test.ts` (new)
- **Approach:**
  1. Resolve ordered-list and heading markers through the markdown parser and exclude them by list membership, never by line position (KTD4).
  2. Extract number tokens, then normalize each to a `{ magnitude, unit }` pair: strip thousands separators, resolve scale words and abbreviations to a multiplier, resolve word-form cardinals through ninety-nine, fold percent spellings, ordinal forms, and currency symbol/code/word forms each to one unit key, drop trailing sentence punctuation.
  3. Extract entities position-independently — the prior art's lookbehind matched only mid-sentence capitals and is not carried over.
  4. Diff both sets in each direction with `Array.from(new Set())`, never spread (repo TypeScript rule).
  5. Count words before and after and derive the percentage delta. Guard an empty before-text so the delta is not `Infinity` or `NaN`.
  6. Keep the policy tables (scale words, cardinals, currency forms, stop words) module-private. Tests assert normalized output against independent numeric literals per KTD6, never against the tables, so mutating a table value reddens a test.
- **Execution note:** Write the normalization table test-first — the equality cases are the specification, and the module is pure, so there is nothing to stub.
- **Patterns to follow:** `src/lib/content/citation-guard.ts` for file shape and the why-this-exists header comment. `src/lib/content/claim-check.ts` for the always-a-report result type. `src/lib/ai/ai-voice-models.ts` `countWords` for word counting and its documented caveat that whitespace splitting understates CJK.
- **Test scenarios:**
  - Covers AE1. `50 per cent` vs `50%` — nothing reported in either direction.
  - Covers AE2. `RM3.06 billion` vs `RM3.06bn` — nothing reported.
  - Covers AE13. `RM3.06 billion` vs `3.06 billion ringgit` — nothing reported.
  - Covers AE14. `third quarter` vs `Q3` — nothing reported.
  - Covers AE3. `three sources` vs `3 sources` — nothing reported.
  - Covers AE15. `twenty-five per cent` vs `25%` — nothing reported.
  - Covers AE4. `RM3.06bn` vs `RM3.1bn` — reported as invented and dropped, not silently equal.
  - Covers AE5. `2025.` at sentence end vs `2025` mid-sentence — nothing reported.
  - Covers AE6. `PRU15` sentence-initial in one text, mid-sentence in the other — nothing reported, for numbers and entities both.
  - Covers AE11. Three prose sentences vs the same content as `1.` / `2.` / `3.` list items — nothing reported.
  - Covers AE12. A list starting at `3.` vs the same list renumbered from `1.` — nothing reported.
  - Covers AE16. The same reformatting as a `1)`-delimited list, and as a two-level nested list — nothing reported.
  - Covers AE17. `2025. A record year for takaful.` present only in the after text — `2025` still reported as invented. This is the fail-open control for step 1.
  - Normalization asserted against independent literals: `3bn`, `3 billion`, `3,000,000,000`, and `three billion` each normalize to `3_000_000_000` (KTD6).
  - A real figure adjacent to a period that is not a list marker (`Revenue was 1.5bn.`) still extracts as `1.5bn`.
  - A number the after text drops is reported as dropped and not as invented.
  - An entity added and an entity dropped are reported on their own lists.
  - Word counts and percentage delta for a shortened and a lengthened rewrite; an empty before-text yields a defined delta rather than `Infinity` or `NaN`.
  - Empty after text, and identical before/after, both return an empty report without throwing.
- **Verification:** `npx vitest run src/lib/content/fact-diff.test.ts` green, and the mutation probe in the Verification Contract reddens one test per behavior.

### U2. Gate the selection-rewrite route

- **Goal:** Refuse a rewrite that invents a number, withhold its text, and honor an explicit acknowledgement.
- **Requirements:** R8, R9, R10, R11
- **Dependencies:** U1
- **Files:**
  - `src/app/api/content-feed/[id]/rewrite-selection/route.ts`
  - `src/app/api/content-feed/[id]/rewrite-selection/route.test.ts`
- **Approach:**
  1. Parse the acknowledgement from the payload before the model call, three-way per KTD2: missing / `null` / `false` are absent, strict `true` is valid, anything else is malformed and returns 400 without spending a model call.
  2. Run `factDiff` on the submitted selection and the model's returned text, inside its own try/catch under a distinct `[fact-diff]` log prefix. A helper throw returns the rewrite with a warning that the check did not run, rather than surfacing as the model-call failure the existing catch names.
  3. Record the outcome on every call that reaches the diff (R11): the gating decision — invented figures, refused or not, acknowledgement present or not — plus dropped numbers, entity-drift counts, and length delta. Numeric token values are needed to diagnose the R16 locale gap; entity names are never written. Comment the deliberate departure from the `[claim-check] blocked` metadata-only discipline at the log site.
  4. When numbers were invented and no acknowledgement is present, return 422 with `code: 'fact_invented'`, every named figure, a human-readable `error` string, and no `rewritten` field.
  5. When a valid acknowledgement is present, return 200 with the rewrite and the warning — never re-gate (R10).
  6. Add the caller guard per KTD8: scan for the literal route path segment `rewrite-selection` and assert the set of files containing it equals a pinned allowlist (the route, its test, the editor, the editor's test). Pair it with a positive control — a fixture containing the path — proving the scan reddens.
- **Patterns to follow:** `src/app/api/content-feed/[id]/edit-text/route.ts` for the guard-then-refuse shape and the `code` field convention. `src/app/api/content-feed/[id]/publish/route.ts` for the 422 refusal carrying override metadata. `src/lib/content/claim-check-override.ts` `parseAcknowledgement` for the `present`/`valid` split and its comment style. The existing `route.test.ts` mocking style — module-level mutable state, `vi.mock` factories, route imported after the mocks.
- **Test scenarios:**
  - Covers AE7. An invented figure with no acknowledgement returns 422, `code: 'fact_invented'`, the figure named, and no `rewritten` field in the body.
  - Covers AE4. A `RM3.06bn` → `RM3.1bn` rewrite with no acknowledgement returns 422 with the magnitude named.
  - Covers AE19. A refusal carrying three invented figures names all three.
  - Covers AE8. The same request with a valid acknowledgement returns 200 carrying both the rewrite and the warning.
  - Covers AE20. A request carrying `false` returns 200 on a clean rewrite and the ordinary 422 on an invented figure; a non-boolean value returns 400 with its own message and spends no model call.
  - Covers AE9. A rewrite that drops an entity and preserves numbers returns 200 and records the drift as a count.
  - The recorded outcome contains no entity name.
  - A `factDiff` throw returns the rewrite with a check-did-not-run warning, logged under its own prefix, not as a model-call failure.
  - The existing 400/403/404/502 paths still behave as before.
  - No file outside the pinned allowlist references the route path; the positive control reddens the scan.
- **Verification:** `npx vitest run "src/app/api/content-feed/[id]/rewrite-selection/route.test.ts"` green; the pre-existing tests in that file unchanged.

### U3. Editor flagged state

- **Goal:** Surface a refusal with every named figure, offer retry and retry-without-check, and render any warning that survives an override.
- **Requirements:** R12
- **Dependencies:** U2
- **Files:**
  - `src/components/content-display/TextArticleEditor.tsx`
  - `src/components/content-display/TextArticleEditor.test.tsx`
- **Approach:**
  1. Add an exported pure parser for the coded refusal beside the component (KTD7); anything missing a required field degrades to the plain error path.
  2. Branch on the coded refusal **before** the existing `if (!res.ok) throw` in `submit`, which currently discards `code` and every detail field. Mirror how `handleSave` branches on the citation-dropped 409.
  3. Add a `flagged` phase alongside `input | loading | error`, carrying every named figure. Render it as a two-line block — a wrapping message line naming the figures comma-joined, then the action row — following the outer citation banner's block shape rather than the single-line truncating error row, which cannot fit a figure beside two buttons in a 288px popover. The row carries `role="alert"`, matching the blocking arm of the `saveError` discriminant.
  4. Store the instruction actually submitted in a ref at the top of `submit`, and have both retry actions replay it. Presets pass their instruction positionally and never call `setInstruction`, so without this the override is unreachable from the preset entry point.
  5. Send the acknowledgement only from the explicit retry-without-check action. Every other call site — form submit, Enter, presets, plain Retry — sends it absent, so a preset click can never become a silent bypass. Hide the presets row in the flagged phase as it is during loading.
  6. Pin the button copy: the plain action is `Retry`, the override action is `Rewrite again, unchecked` — a label that says the model runs again rather than leaving the operator to infer it.
  7. On an acknowledged 200 carrying a warning, render the warning with its figures alongside the swapped text.
  8. Move Escape-to-dismiss from the instruction input to the popover's `role="dialog"` container so it fires regardless of focus, move focus to the first action when the flagged phase renders, and reset the phase in the selection-update effect alongside the other resets.
- **Patterns to follow:** `asOverridableRefusal` in `src/components/workspace/ClaimCheckOverrideDialog.tsx` for the single-parse-site rule. The `saveError` `kind` discriminant in `src/components/content-display/TextArticleEditor.tsx` for marking a failure as a block rather than a retryable error. `src/components/workspace/PublishDialog.tsx` for offering the confirmation on a first refusal only.
- **Test scenarios:**
  - A 422 `fact_invented` response renders the figure string in the output and both labelled actions, and inserts nothing into the document.
  - Covers AE19. A refusal carrying three invented figures renders all three.
  - The flagged row carries `role="alert"`; the plain 502 error row does not.
  - Rewrite-again-unchecked re-submits carrying the acknowledgement, and the returned text is inserted.
  - Covers AE18. An acknowledged result that still carries a warning renders it with its figures alongside the inserted text.
  - The inserted text matches the text the route returned, on the clean path and on the overridden path. Fixtures include a GFM table; plain prose for the equality assertion, since bare URLs and rule blocks do not round-trip losslessly.
  - A preset-initiated rewrite that is flagged can be overridden, and the override replays the preset's instruction.
  - A preset submitted after a refusal carries no acknowledgement.
  - Escape from the flagged state after a preset-initiated rewrite closes the popover and leaves the passage untouched.
  - A plain 502 still renders the existing single-action error row.
  - A new selection clears the flagged state.
  - A response missing `code` falls through to the plain error path.
- **Verification:** `npx vitest run src/components/content-display/TextArticleEditor.test.tsx` green, including the pre-existing rewrite and citation-dropped tests.

### U4. Point the prior-art script at the helper

- **Goal:** Delete the script's inline copy of the diff so one implementation exists.
- **Requirements:** R14
- **Dependencies:** U1
- **Files:**
  - `scripts/slop-humanize-test.ts`
- **Approach:**
  1. Import the helper through the `@/` alias, which `scripts/**` already uses under `tsx`.
  2. Delete `numbersIn`, `entitiesIn`, `missing`, the local stop-word set, the inline `w` word counter, and the local percentage-delta expression — the last two duplicate R7.
  3. Write the field mapping into this unit as a table naming which helper report field feeds each of `numsDropped`, `numsInvented`, `entDropped`, `entInvented`, `wordsOrig`, `wordsEdit`, and `pct`, so the direction of each diff is reviewable by reading. A direction-swapped mapping type-checks perfectly.
  4. Leave the reporting output and the blind-sheet generation unchanged.
- **Test expectation:** none — `scripts/**` is outside the vitest include set, and U1's tests cover the logic this unit stops duplicating.
- **Verification:** The script type-checks under `npm run build`. Its runtime is **not** a gate: the script reads `eng126-ab-sheet.md`, which was never committed, and two files under `/tmp` that no longer exist, so the fidelity report cannot be rendered in this working copy. The field-mapping table in step 3 is what makes the retrofit reviewable.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit tests | `npx vitest run src/lib/content/fact-diff.test.ts` | U1 |
| Route tests | `npx vitest run "src/app/api/content-feed/[id]/rewrite-selection/route.test.ts"` | U2 |
| Component tests | `npx vitest run src/components/content-display/TextArticleEditor.test.tsx` | U3 |
| Full suite | `npm run test:run` | all |
| Type-check | `npm run build` | all — this repo has no general lint or typecheck script |
| RPC guard | `npm run lint:rpc-guard` | all |

**Mutation probe, both directions.** Test-first: mutate one behavior at a time — magnitude equality, unit equality, currency folding, ordinal folding, word-form cardinals, trailing punctuation, position independence, list-marker exclusion — and confirm a *predicted* test reddens for each, one at a time. A mutation that reddens several tests at once proves only that those tests touch the code. Diff-first: enumerate every defensive line this PR adds and name the test that covers it; a line with no test is the vacuity the test-first direction cannot see.

Note: `npm run build` runs a `prebuild` that fetches a manifest from GitHub. It falls back locally but exits non-zero in CI without a valid token — an external dependency this change does not introduce.

---

## Definition of Done

- Every requirement R1–R16 is implemented and named by at least one passing test in the Verification Contract's suites.
- The full suite and `npm run build` are green.
- The mutation probe passes in both directions, with one mutation per behavior.
- The refusal carries no `rewritten` field. Asserted, not assumed.
- A refusal renders every named figure with both labelled actions, inserts nothing, and the overridden insert matches the text the route returned.
- The acknowledgement's absent / valid / malformed three-way split is enforced and tested, and no call site other than the explicit override action sends it.
- The recorded outcome carries the gating decision and no entity name.
- The caller guard asserts on the route path and its positive control reddens.
- The rationale for accepting a bare-flag acknowledgement is written at the parse site, naming capability-equivalence and its human-caller boundary.
- `scripts/slop-humanize-test.ts` has no local number, entity, or word-count extraction left.
- No abandoned or experimental code from approaches that did not pan out remains in the diff.

---

## Risks and Open Items

- **The gate's own false-positive rate is unmeasured until it ships.** R11 now records the gating decision, so refusal rate and override rate are derivable from day one — but the first real number arrives only after operators have been refused. No threshold is set at which the gate would be loosened or pulled.
- **Non-English scale words will refuse correct copy (R16).** The newsroom publishes Malaysia and Gulf copy, and `3 juta` against a rewritten `3 million` reads as one invented figure. Declared as a product limit rather than deferred silently; R11's logging is the detector.
- **A deterministic check can be precise and still measure the wrong thing.** ENG-126 closed with zero production code after its deterministic scanner turned out to be approximately an em-dash counter. Determinism bounds variance, not accuracy — R11's logging is the hedge, not the proof.
- **Resolving list markers through `marked` couples extraction to a parser version.** A parser upgrade could change what counts as a structural marker and move the gate's behavior with no change in the helper.

---

## Deferred / Open Questions

### From 2026-08-03 review

- **Should the operator see dropped figures and entity drift, not just the log?** The helper computes both, R11 records them, and nothing surfaces them to the person editing the piece — who, in a product premised on no editors in the loop, is the last human. Enforcement and visibility are separable; the settled "reported and never enforced" decision does not settle whether the operator sees the report. The repo has precedent for a staff-visible channel (`ops_alerts`) where silence would otherwise hide a dropped artifact.
- **Should the post-override path confirm before inserting?** The applied resolution takes the minimal reading — swap the re-run text in and show any warning alongside it, matching R12 and the settled re-run shape. The richer alternative holds the popover open with the returned text and an explicit insert action, so an operator who overrode one figure is not handed un-judged text containing a second. It edges toward the "insert anyway" affordance the brainstorm rejected, which is why it is a question rather than an edit.

---

## Sources and Research

- `scripts/slop-humanize-test.ts` — prior art; still carries the position-dependent entity matcher R4 and R15 exist to replace.
- `docs/solutions/conventions/eng126-measurement-appendix.md` — the standing 0-invented-across-8 fidelity measurement.
- `src/lib/content/citation-guard.ts` — the precedent guard: integrity over marker presence, enforced at a single write path.
- `src/lib/content/claim-check-override.ts` — `parseAcknowledgement`'s `present`/`valid` split, and the comment naming a bare boolean as the bypass shape to refuse.
- `src/app/api/content-feed/[id]/publish/route.ts` — the 422 refusal shape carrying override metadata.
- `src/components/workspace/ClaimCheckOverrideDialog.tsx` — `asOverridableRefusal`, the single-parse-site rule for a coded refusal.
- `src/components/content-display/TextArticleEditor.tsx` — the route's only caller; `submit` currently collapses every non-OK response into one thrown error.
- `docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md` — the both-directions mutation probe, and why KTD8 does not use an import walk.
- `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` — why a normalizer asserted against itself is a tautology.
- `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` — the rule R15 was found by.
- `CONCEPTS.md` "Fact diff" — committed vocabulary written ahead of this code.
- ENG-90 (source verification), ENG-171 (claim-check calibration), ENG-126 (the canceled epic this was salvaged from).
