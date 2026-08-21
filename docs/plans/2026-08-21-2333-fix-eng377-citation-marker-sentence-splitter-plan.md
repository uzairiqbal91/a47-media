---
title: Citation-Marker Sentence Boundaries - Plan
type: fix
date: 2026-08-21
topic: eng377-citation-marker-sentence-splitter
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Citation-Marker Sentence Boundaries - Plan

## Goal Capsule

- **Objective:** Sentence-based writing-rule measurement and live constraint enforcement judge client prose by its real sentences — a client-required citation marker never turns compliant sentences into recorded violations or triggers rewrites of prose that was already compliant.
- **Means:** Extend the shared splitter's boundary consumption with the superscript marker run (KTD1, KTD2), gated behind a counted production-wide before/after (KTD3–KTD5) and the KD4 deployment review.
- **Product authority:** This plan's Product Contract; Linear ENG-377 carries the original diagnosis and evidence; ENG-371 and ENG-270 are context.
- **Stop conditions:** The measured projection shows a spike of newly surfaced enforcement-triggering violations (KD4) — stop before merge and escalate to a human. The measurement's "before" arm fails validation against the ENG-371 counter's stored check rows (KTD7) — stop and diagnose the harness before trusting any delta.
- **Product Contract preservation:** changed — R6 tightened with measurement mechanics, R9–R11 and KD4 added, the Outstanding Question resolved into KTD3; all confirmed in the 2026-08-21 scoping synthesis. R1–R5, R7–R8 meaning unchanged.
- **Open blockers:** None.

---

## Product Contract

### Summary

Teach `splitSentences` that a run of superscript citation-marker characters sitting between a sentence terminator (or its closing quote/bracket) and the following whitespace still ends the sentence. The fix folds the marker set into the splitter's closing-delimiter consumption; a dedicated read-only script records the before/after through both production read paths, and deployment is gated on that recorded projection — because the live enforcement loop that rewrites client articles reads the same boundaries.

### Problem Frame

Daman Markets' confirmed editorial guideline requires a superscript citation marker after every factual claim, so their prose reads `…in August 2026.⁽⁷⁾ The platform's busiest day…`. The splitter ends a sentence only when whitespace directly follows the terminator (plus any closing quotes/brackets), so the marker between the full stop and the space blocks the split: three compliant sentences of 17, 9, and 8 words read as one 34-word violation of Daman's confirmed 20-word cap.

The first production record under the ENG-371 counter was 2-for-2 wrong for exactly this reason — re-counting the same stored body with markers treated as sentence ends leaves zero breaches. The second breach needed the quote variant (`…to detect."⁽¹²⁾ `), so the marker can sit after a closing quote, not only directly after the stop.

This is not only a counting error. Constraint enforcement is live on every workspace, shares the splitter, and on that same article counted 9 sentence violations, ran 3 model passes, and shipped an edited body — an unknown share of those 9 never existed. Live since 2026-08-08: model calls spent shortening sentences that were already short, editing a client's published copy to do it.

Scale is narrow but concentrated where it matters most: of 1,755 current production outputs, 39 carry superscript markers, and a naive marker normalisation removes 1 of 62 recorded sentence breaches — the effect lands almost entirely on Daman, the only production workspace with both writing rules confirmed and the client this line of work was filed about. The splitter also has six consumers, not two: every anti-slop rule that thinks in sentences moves when its boundaries move.

### Key Decisions

- KD1. **Measure before change.** (session-settled: user-approved — chosen over a one-line regex fix: the live rewriter shares the splitter, so the phantom rate is counted across production before the boundary rule moves.) Governs R5, R6.
- KD2. **Forward-only fix.** (session-settled: user-approved — chosen over retroactively correcting stored breach records or the already-edited Daman article: history stays as written; the report is restated instead.) Governs R7.
- KD3. **Superscript marker runs only.** (session-settled: user-approved — chosen over covering other footnote styles: production text shows only the superscript style today.) Governs R2.
- KD4. **Deployment gated on the measured projection.** (session-settled: user-approved — chosen over shipping unconditionally once measured: splitting merged sentences raises paragraph sentence-counts, so the live rewriter would begin editing newly surfaced paragraph-length flags on day one.) Governs R9.

The blast radius behind KD1 — one boundary definition feeding every sentence-shaped judgment:

```mermaid
flowchart TB
  S[splitSentences] --> M[measureLensViolations]
  M --> C[ENG-371 breach counter]
  M --> E[enforceConstraints — live rewriter, every workspace]
  S --> F[anti-slop filter]
  S --> D[em-dash classification]
  S --> R[slop rule scans]
  S --> P[enforcement parity audit script]
```

### Requirements

**Splitter boundary rule**

- R1. A sentence ends at a terminator (`.` `!` `?`), followed by an optional run of closing quotes/brackets and superscript citation-marker characters in any interleaving, then whitespace or end of text — so both production variants split: marker directly after the stop (`.⁽⁷⁾ `) and marker after a closing quote (`."⁽¹²⁾ `).
- R2. The marker character set is the Unicode superscript run the writer produces — superscript digits and superscript parentheses; per KD3, no other footnote styles.
- R3. Existing boundary behaviour — abbreviations, initials, decimals, ordered-list markers, closing delimiters, blank-line and block boundaries — is unchanged.
- R4. Automated tests cover both marker variants; no such coverage exists today.

**Before/after measurement, before the change ships**

- R5. A counted — not estimated — before/after across all current production outputs is recorded before the splitter change ships: how many recorded sentence-length breaches disappear, and how many enforcement passes would not have run (shape per KTD5).
- R6. The measurement reports impact for every rule that consumes the splitter's boundaries, in both directions — violations that disappear and violations newly surfaced — and through both production read paths: the counter's raw read and the enforcement loop's masked read, as separate columns (mechanics per KTD4).

**Restated reporting and production acceptance**

- R7. The ENG-371 breach report (`scripts/eng371-writing-rule-breach-report.ts`) is re-run with the fixed splitter and its sentence-length rate restated.
- R8. Daman's next production generation records only genuine sentence-length breaches, verified against the stored body rather than assumed.

**Deployment and record hygiene**

- R9. The splitter change merges only after the recorded projection is reviewed against KD4's gate; a spike of newly surfaced enforcement-triggering violations escalates to a human before deploy.
- R10. Enforcement records written after the fix are distinguishable from pre-fix records, and the counter's cutover moment is pinned in the recorded measurement (mechanics per KTD6).
- R11. Repo docs and code comments that describe this bug as open, or carry counts produced by the pre-fix splitter without saying so, are corrected in the same change.

### Acceptance Examples

- AE1. **Marker after the stop.** **Covers R1.** Given Daman's stored prose `…in August 2026.⁽⁷⁾ The platform's busiest day generated $26.3 million in volume.⁽⁸⁾ Novig sued five states…`, when split, then three sentences result (17 / 9 / 8 words) and zero breaches remain against the 20-word cap — not one 34-word sentence.
- AE2. **Marker after a closing quote.** **Covers R1.** Given prose ending `…to detect."⁽¹²⁾ ` followed by a new sentence, when split, then the boundary falls after the marker run — the closing quote plus marker does not glue the sentences together.
- AE3. **Existing boundaries hold.** **Covers R3.** Given `Dr. Tan raised 3.5 percent.` and an ordered-list Sources footnote, when split, then the abbreviation, the decimal, and the list markers still do not end sentences.
- AE4. **Quote variant under the enforcement read.** **Covers R6.** Given a body whose sentence ends `…to detect."⁽¹²⁾ ` inside a paired quotation, when the enforcement path scans its masked copy, then the quotation stays masked and that path's sentence count is unchanged — while the counter's raw read splits; the measurement reports the two paths separately rather than pooling them.

### Scope Boundaries

- No retroactive patching of stored data: recorded breach rows, `runs` enforcement metadata, and already-shipped article bodies — including the Daman article the loop edited partly on phantom violations — stay as written.
- No changes to the ENG-371 counter or the enforcement loop beyond what the shared splitter's boundaries change.
- No compensation accounting for the enforcement model passes spent on phantom violations.
- No re-running of the model-calling enforcement loop to recover exact counterfactual pass counts (KTD5's informational bucket stands in for it).

#### Deferred to Follow-Up Work

- Bracket-style citations (`[7]`, `[^7]`) after a terminator reproduce this bug for any future client that mandates them; consuming `[` collides with markdown link syntax, making it a genuinely different, riskier change. File a named follow-up ticket with a corpus grep; do not fold it in.
- A spaced marker (`2026. ⁽⁷⁾ Next`) still fails the lookahead — out of scope unless the measurement corpus shows it exists in production.
- `citationMarkers()` in `src/lib/content/slop/furniture-parity.ts` keeps its narrower digits-only regex; harmonizing the two charsets is not this change (KTD2).

### Dependencies / Assumptions

- Superscript markers reach the splitter unstripped — verified: no code normalises superscript characters before `splitSentences`; the only superscript-aware code (`citationMarkers()` in `src/lib/content/slop/furniture-parity.ts`) detects them for rewrite comparison and sits outside the splitter path.
- The 39 current production outputs carrying superscript characters bound the affected population; the R5 measurement confirms rather than assumes this.
- Stored `content_outputs` bodies include the Sources footnote appended after both live scans ran, so before/after deltas on the same stored string are valid while absolute counts are not "what the live loop saw" (KNOWN GAP 2 in `src/lib/content/slop/lens-constraints-rules.ts`).
- Per-row measurement constraints come from each workspace's confirmed values (`resolveWriterConstraints`), never house defaults — only the marker-mandating workspace has both caps confirmed, so a defaults-based sweep would dilute the entire effect.

### Sources / Research

- Splitter: `src/lib/content/slop/sentences.ts` (`splitSentences`) — the split requires whitespace immediately after the terminator-plus-closing-delimiters run, which is exactly where a marker blocks it. Its header comment (lines 8–11) understates the risk and is corrected by U1.
- All six consumers (verified): `src/lib/content/slop/lens-constraints-rules.ts` (`measureLensViolations`, feeding both the ENG-371 counter and `enforceConstraints` in `src/lib/content/slop/enforce-constraints.ts`), `src/lib/content/slop/filter.ts`, `src/lib/content/slop/em-dash.ts`, `src/lib/content/slop/rules.ts`, and the audit script `scripts/enforcement-parity-recheck.ts`. An unrelated local `splitSentences` in `src/lib/ai/reel/estimate-beats.ts` shares the name only.
- Word counting is whitespace-token-based everywhere (`wordCount` at `src/lib/content/slop/lens-constraints-rules.ts:236`, plus the counters in `rules.ts` and `enforce-constraints.ts`), so a marker glued to a word never changes a correctly-split sentence's count — the defect is merged spans, not inflated words.
- Quotation masking: `src/lib/content/slop/protected-ranges.ts:154-155` masks paired quotations whole, terminator included — the reason AE4's two read paths legitimately disagree.
- Enforcement record shape: `ConstraintEnforcementRecord` in `src/lib/content/slop/enforce-constraints.ts` — `violationsBefore`, `enforceableBefore`, `passes[]`, `outcome`, and `originalText` (stored when the shipped text was edited); `CONSTRAINT_ENFORCEMENT_VERSION` at line ~172 exists precisely to keep rows from different instruments from pooling.
- Measurement template: `scripts/eng371-writing-rule-breach-report.ts` — read-only, `.env.local` hand-parse (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`), `page()` pagination around PostgREST's 1000-row cap, `resolveArticleBody` + `stripPipelineAdditions`, pinned `WINDOW_END`; support modules `src/lib/content/writing-rule-report.ts` and `src/lib/content/writing-rule-count.ts`.
- Existing boundary tests: `src/lib/content/slop/lens-constraints-rules.test.ts`, describe block `'sentence boundaries come from the canonical splitter'` — covers decimals, honorifics, and closing delimiters; nothing covers superscript markers. No `sentences.test.ts` exists; boundary tests conventionally live in this consumer file.
- Topology, the deliberate hold, and the prescribed measured treatment: `docs/solutions/conventions/an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md`. ENG-270 measurement precedent: `docs/solutions/logic-errors/a-gate-that-refuses-the-repair-it-licenses.md` and `docs/solutions/logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`.
- Stale text corrected by this change (R11): the `sentences.ts` header comment; the ENG-377 comment in `src/lib/content/slop/config.ts` (~lines 82–92); the pre-fix-instrument counts in `docs/analysis/2026-08-07-enforcement-parity-recheck.md`; the "deliberately not fixed" line in the convention doc above; the "(Linear ENG-377, open)" line in `docs/solutions/conventions/a-registered-rule-is-not-a-rule-that-can-act.md`.
- Evidence article: `content_outputs.3d560f06-1675-42a9-9920-565b5df1e9ec`, run `0700000a-4d16-4822-bcee-cba062ae26ec`; Daman's marker requirement: `editorial_guideline_versions` §15 `things_we_always_do`, workspace `c662e7ca-c1d5-466a-b71a-d4bf0dcb1aab`.
- Linear: ENG-377 (this work), ENG-371 (the counter that exposed it), ENG-270 (the measured-treatment precedent).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The marker run joins the boundary consumption, inside the span.** Extend the closing-delimiter run after the terminator to also consume marker characters in any interleaving (`."⁽¹²⁾`, `.⁽⁷⁾"`, `.⁽⁷⁾⁽⁸⁾`), and keep the sentence span's end after the consumed run so markers land inside the ending sentence. In-span is required by three consumers: the filter's flag-containment lookup, the fragmentation rule's whitespace-only-gap adjacency test, and the furniture gate's demand that markers survive a rewrite. The abbreviation/initial/list-marker guards read text left of the terminator and are unaffected; the `nextStartsSentence` lookahead is unchanged. Implements R1.
- KTD2. **Charset: superscript digits plus superscript parentheses** (`⁰¹²³⁴⁵⁶⁷⁸⁹` and U+207D `⁽` / U+207E `⁾`) — deliberately wider than `citationMarkers()`'s digits-only class in `furniture-parity.ts`. Do not "harmonize" either regex toward the other in this change; superscript letters stay excluded, consistent with both modules. Implements R2.
- KTD3. **A dedicated read-only measurement script, not the parity harness.** (session-settled: user-approved — chosen over reusing `scripts/enforcement-parity-recheck.ts`: the harness generates fresh model output under a spend ceiling, while this comparison is pure re-measurement of stored text needing zero model calls.) Model the script on `scripts/eng371-writing-rule-breach-report.ts`: same env conventions, pagination, body resolution, pinned window, and READ-ONLY header declaration. The "before" arm runs frozen redirected copies of the pre-fix `sentences.ts` and its counting module under `scripts/eng377-frozen/` — imports pointed at the frozen splitter, unchanged dependencies imported from `src` — because the production counting code hardwires its splitter import, so a copy of only the boundary logic cannot drive the real read paths; the module-private enforceable partition is re-derived once in-script and shared by both arms. The "after" arm imports the fixed `splitSentences`. Implements R5, R6.
- KTD4. **Measure through both production read paths, per workspace-confirmed constraints.** The raw arm mirrors the counter (`countWritingRuleViolations` on the resolved body); the masked arm mirrors enforcement in full — protected-range masking, the enforceable partition with the closing carve-out, and the same declaration gating the live scan applies: fetch each row's workspace declaration record and exclude declared house-style patterns before counting, so the reported count is what the live loop would actually act on. Each row uses its workspace's confirmed constraints. Report per rule, both directions, the two arms as separate columns, per workspace. Implements R6.
- KTD5. **The pass counterfactual is two numbers, not one.** Exact: rows where the fixed splitter takes the enforceable count to zero — every recorded pass on those rows provably would not have run; recover the pre-enforcement text from the record's `originalText` when the outcome shipped an edit, else the persisted body. Informational: rows whose enforceable count shrinks but stays nonzero — phantom-inflated, with no exact pass claim, since re-running the model loop is out of scope. Implements R5.
- KTD6. **Cutover marking: version bump plus pinned timestamp.** Bump `CONSTRAINT_ENFORCEMENT_VERSION` by one so post-fix enforcement records never pool with pre-fix rows in a future measurement. The ENG-371 counter record has no version field; pin the deploy timestamp in the recorded measurement as its cutover instead of adding a schema field. Implements R10.
- KTD7. **One validation independent of the shared splitter.** Post-fix agreement among the six consumers is one witness quoted six times. Two independent checks: a fixture probe table executed against both the old and the new boundary logic (both directions — new splits appear, and no previously found boundary disappears), and the measurement's "before" arm validated against the ENG-371 counter's stored check rows — rows written after the counter's 2026-08-21 deploy on caps-confirmed workspaces, with U2's pinned window chosen to include them — before any delta is trusted. Comparisons against enforcement's stored counts are informational only, outside any abort: those were measured on pre-repair text an exact match cannot reproduce. Implements R5; guards R3.

### High-Level Technical Design

Boundary consumption after the fix (directional guidance, not implementation specification):

```
terminator run (.!?)+
  → one combined run of closing delimiters ( " ' ” ’ ) ] ) and marker chars (superscript digits, ⁽ ⁾), any interleaving
  → boundary check: whitespace or end of text   ← previously failed here when a marker intervened
  → guards unchanged: abbreviation / initial / list-marker (all read text left of the terminator)
  → nextStartsSentence lookahead unchanged
  → span ends after the consumed run (markers ride inside the ending sentence)
```

Measurement data flow (KTD3–KTD5):

```mermaid
flowchart TB
  A[content_outputs — is_current, pinned window] --> B[resolveArticleBody + stripPipelineAdditions]
  B --> C[raw arm: counter-path counts, old vs new splitter]
  B --> D[masked arm: protected ranges + enforceable partition, old vs new splitter]
  E[runs.metadata.constraint_enforcement] --> F[pass counterfactual: exact zero-out / informational shrink]
  C --> G[report: per rule, both directions, two columns, per workspace + KD4 projection]
  D --> G
  F --> G
```

---

## Implementation Units

### U1. Splitter boundary fix and tests

- **Goal:** `splitSentences` ends sentences through marker runs without disturbing any existing boundary.
- **Requirements:** R1, R2, R3, R4 (AE1–AE4). KTD1, KTD2, KTD7.
- **Dependencies:** none.
- **Files:** `src/lib/content/slop/sentences.ts`; `src/lib/content/slop/lens-constraints-rules.test.ts`.
- **Approach:**
  1. Build the probe table first: fixture strings run against the current boundary logic, recording today's spans (the "old" column of KTD7's evidence).
  2. Apply KTD1/KTD2 to the boundary consumption in `splitSentences`.
  3. Rewrite the file's header comment (lines 8–11): a mis-split sentence feeds a live rewriter, not just a refused flag (part of R11).
  4. Add the marker cases to the existing `'sentence boundaries come from the canonical splitter'` describe block — a standalone `sentences.test.ts` would be off-convention for this module cluster.
- **Test scenarios:**
  - Covers AE1. Daman's marker-after-stop prose splits into three sentences (17/9/8 words); no flag at a 20-word cap.
  - Covers AE2. `…to detect."⁽¹²⁾ ` splits after the marker run.
  - `.⁽⁷⁾⁽⁸⁾ ` consecutive markers split once, after the full run.
  - `.⁽⁷⁾"` marker before a closing quote splits (interleaving).
  - Marker at end of text closes the final span.
  - Marker followed by a soft-wrap newline then a capital splits.
  - Covers AE3. `Dr.`, `3.5 percent`, and an ordered-list Sources footnote still do not split.
  - Covers AE4. A paired-quote body: the masked scan's sentence count is unchanged while the raw scan splits (place beside the existing masking tests).
  - Probe table re-run under the new logic: every old boundary survives; only the marker fixtures gain boundaries (KTD7).
  - Mutation check: reverting the boundary change makes the marker fixtures fail — the tests are not behaviorally inert.
- **Execution note:** Pin the probe table before touching the boundary logic — it is the both-directions evidence KTD7 requires.
- **Verification:** `npx vitest run src/lib/content/slop/lens-constraints-rules.test.ts` green; full `npm run test:run` green. Do not merge — U3 gates the merge.

### U2. Before/after measurement script and recorded results

- **Goal:** The R5/R6 numbers exist as counted records, with the KD4 projection a human can review.
- **Requirements:** R5, R6. KTD3, KTD4, KTD5, KTD7.
- **Dependencies:** U1.
- **Files:** `scripts/eng377-splitter-before-after.ts` (new); `docs/analysis/2026-08-DD-eng377-splitter-before-after.md` (new, the recorded results).
- **Approach:**
  1. Freeze the redirected pre-fix copies under `scripts/eng377-frozen/` per KTD3 (the "before" arm); import the fixed `splitSentences` for the "after" arm.
  2. Fetch rows per the breach-report conventions: pinned window, pagination, `resolveArticleBody` + `stripPipelineAdditions`, per-workspace confirmed constraints.
  3. Run both arms through both read paths per KTD4; compute the pass counterfactual per KTD5 from `runs.metadata.constraint_enforcement`.
  4. Validate the "before" arm against the ENG-371 counter's stored check rows (KTD7); hard-abort with a diff on mismatch — enforcement-count comparisons are informational, outside the abort.
  5. Write the report into the analysis doc: per rule, both directions, two columns, per workspace, the two counterfactual numbers, and the KD4 projection (newly surfaced enforcement-triggering violations, by workspace) — leaving a cutover-timestamp field for U3.
- **Execution note:** READ-ONLY against production — declare it in the script header like the breach report does; zero model calls; run with `npx tsx`.
- **Test scenarios:** Test expectation: none — one-off read-only reporting script; its correctness gate is the KTD7 validation hard-abort, and `npm run build` type-checks `scripts/`.
- **Verification:** The analysis doc records counted numbers, not estimates; the before-arm validation passed.

### U3. Gate review, cutover marking, and merge

- **Goal:** The change deploys only through KD4's gate, with pre-fix and post-fix records distinguishable forever after.
- **Requirements:** R9, R10. KD4, KTD6.
- **Dependencies:** U2, U4, U5.
- **Files:** `src/lib/content/slop/enforce-constraints.ts` (version constant); `docs/analysis/2026-08-DD-eng377-splitter-before-after.md` (gate decision + cutover timestamp).
- **Approach:**
  1. Review the KD4 projection: small and spot-checked genuine → record the decision in the analysis doc and proceed in the same PR; a spike → stop and escalate to a human before enabling (the per-workspace `CONSTRAINT_ENFORCEMENT_WORKSPACES` switch is the staged-rollout lever if a partial enable is chosen).
  2. Bump `CONSTRAINT_ENFORCEMENT_VERSION` by one; update any test that pins the constant deliberately, not mechanically.
  3. On deploy, pin the timestamp in the analysis doc as the ENG-371 counter's cutover (KTD6).
- **Test scenarios:** Test expectation: none — gate review and a version-constant bump; the constant's test updates are covered by the full suite run.
- **Verification:** Gate decision and cutover timestamp recorded in the analysis doc; full `npm run test:run` and `npm run build` green on the final branch.

### U4. Doc and comment corrections

- **Goal:** Nothing in the repo still describes this bug as open, and no pre-fix-instrument count reads as current.
- **Requirements:** R11.
- **Dependencies:** U1 (can run in parallel with U2).
- **Files:** `src/lib/content/slop/config.ts` (the ENG-377 comment, ~lines 82–92); `docs/analysis/2026-08-07-enforcement-parity-recheck.md` (annotate its violation counts as pre-fix-instrument); `docs/solutions/conventions/an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md` (update the "deliberately not fixed" line to point at the fix and its measurement); `docs/solutions/conventions/a-registered-rule-is-not-a-rule-that-can-act.md` (its "(Linear ENG-377, open)" line, plus its `config.ts` line-number pointer that U1's comment rewrite may shift).
- **Approach:** Correct each in place — no strikethrough strata; state what instrument produced the old numbers where they must remain for history.
- **Test scenarios:** Test expectation: none — documentation corrections.
- **Verification:** A grep for "ENG-377" in `src/` and `docs/` finds no text describing the bug as open or unfixed.

### U5. Re-run the ENG-371 breach report and restate the rate

- **Goal:** The headline sentence-length breach rate is restated with the fixed instrument, comparably.
- **Requirements:** R7.
- **Dependencies:** U1.
- **Files:** `scripts/eng371-writing-rule-breach-report.ts` (run, not modified); `docs/analysis/2026-08-DD-eng377-splitter-before-after.md` (restated rate).
- **Approach:** Re-run the report with the fixed splitter in the working tree, keeping its pinned `WINDOW_END` for comparability with the original run; record the restated per-rule and overall rates next to the originals in the analysis doc, named as "same stored bodies, fixed instrument".
- **Test scenarios:** Test expectation: none — read-only report re-run.
- **Verification:** The analysis doc shows the original and restated sentence-length rates side by side.

---

## Verification Contract

| Gate | Command / check | Proves |
|---|---|---|
| Boundary tests | `npx vitest run src/lib/content/slop/lens-constraints-rules.test.ts` | U1's marker cases and regression guards (R1–R4, AE1–AE4) |
| Full suite | `npm run test:run` | No consumer of the splitter regressed — focused runs have missed count assertions in this repo before |
| Build | `npm run build` | The new script type-checks — the build type-checks `scripts/`, and a red script kills the deploy |
| Measurement | `npx tsx scripts/eng377-splitter-before-after.ts` | R5/R6 recorded; KTD7's before-arm validation passed (hard-abort otherwise) |
| Deployment gate | KD4 review recorded in the analysis doc | R9 — no merge on an unreviewed projection |

---

## Definition of Done

- R1–R11 hold; AE1–AE4 exist as passing tests.
- The analysis doc records: per-rule, per-direction, per-arm deltas across all current production outputs; the two-number pass counterfactual; the KD4 projection and gate decision; the pinned cutover timestamp; the restated ENG-371 sentence-length rate beside the original.
- After deploy, Daman's next production generation is spot-checked against its stored body: only genuine sentence-length breaches recorded (R8).
- The bracket-citation follow-up ticket is filed (Deferred to Follow-Up Work).
- No repo text still describes ENG-377 as open (R11); no dead-end or experimental code from abandoned approaches remains in the diff.

---

## Deferred / Open Questions

### From 2026-08-22 review

- **R8 (the post-deploy Daman spot-check) has no owning implementation unit** — Implementation Units (P2, scope-guardian, confidence 75)

  The check that Daman's next generation records only genuine sentence-length breaches lives only in the Definition of Done, so nobody is tasked to perform it once the next article ships — it risks being treated as done by inference, the exact "assumed rather than verified" failure it exists to prevent. Non-blocking for implementation start; settle the owner during execution (fold into U3, add a small follow-on unit, or keep it a Definition-of-Done check).
