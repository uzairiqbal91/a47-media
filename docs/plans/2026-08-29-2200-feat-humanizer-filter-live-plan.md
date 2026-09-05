---
title: Humanizer Filter Live - Plan
type: feat
date: 2026-08-29
topic: humanizer-filter-live
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Humanizer Filter Live - Plan

## Goal Capsule

- **Objective.** Every reader-facing piece this platform generates ships without the documented signs of AI writing — no em dashes, no emojis, no Title Case headings, no rule-of-three, no filler vocabulary — while still reading in the client's own voice. The operator can watch the tell rate fall on Mission Control.
- **Means.** A distinct live filter configuration behind a new fail-closed platform switch (KTD1, KTD2); the Enforcement loop generalised to carry catalogue tells on article pieces and the filter's structural stage on everything else (KTD3, KTD4); two new rules and a Mission Control tile (KTD6, KTD7, KTD10).
- **Product Contract preservation.** changed: R18 and AE7 — research showed the five unrecorded video runs are self-serve AI Video media pointers carrying no text, and that pipeline video narration lives in the storyboard's beats; both now say so. Every other R, A, F and AE is unchanged.
- **Product authority.** This Product Contract owns product behaviour. `docs/plans/2026-08-03-003-feat-anti-slop-output-filter-plan.md` is the mechanism's original contract; where this document changes one of its decisions (the corpus precondition, the em-dash rate, emoji scope) this document wins. The closed ENG-126 epic (`docs/plans/2026-07-26-003-feat-eng126-no-ai-slop-epic-plan.md`) is context only.
- **Stop conditions.**
  - Stop if the claim-check re-measurement (R20) moves off its calibrated figures. That is a regression in a shipped fact gate, not a tuning question.
  - Stop if the post-switch voice test (R16) lands outside the IMPROVING band. The switch is reverted for the article surface until the cause is found.
  - Stop if any transform is observed inventing or dropping a number, date, name, quotation, link, or citation in shipped output (R21).
- **Open blockers.** None. Every open item is `Deferred to Planning`.
- **Execution profile.** Top priority, no client waiting. Ships behind the two existing fail-closed switches so it can be turned off in one action.
- **Tail ownership.** Standard: branch, tests, tsc, Vercel preview, PR. No migration is expected; if planning finds one, it is hand-run per repo convention.

---

## Product Contract

### Summary

Turn the existing AI-tell filter from "record only" to "fix" on every output type, at full strength, for every workspace. Simple swaps run everywhere; sentence-shaped tells are repaired by the whole-piece loop on articles and one sentence at a time on short pieces. Two rules are added (no emoji anywhere, no em dash at all) and a Mission Control tile shows AI tells per 1,000 words so the operator can see the rate fall.

### Problem Frame

The platform already scans every article, carousel, graphic caption and script against a 31-pattern catalogue of AI tells. It has done so since 2026-08-04 and has changed nothing: every pattern sits in the filter's detect-only list because the false-positive control it was to be scored against (40 human-written pieces from 5 client sites) never existed, and the one corpus that was built turned out to contain the platform's own output.

In the 30 days to 2026-08-29 the filter recorded tells on 235 of 239 article runs, 92 of 97 graphic storyboards and 61 of 66 carousels. The most common: rule-of-three (218 articles, 698 instances), Title Case headings (174 articles), empty adverbs (164), colon reveals (138), em dashes (93 articles, 622 dashes), banned vocabulary (51). 164 of 378 stored outputs contain at least one emoji, which the catalogue only notices inside a heading. Five completed video runs wrote no filter record at all.

Meanwhile the four house measuring rules (sentence length, paragraph length, questions, exclamations) have edited real client articles since 2026-08-08 through a separate whole-piece repair loop, and the only voice measurement taken since (ENG-272, 2026-08-29) found the edited pieces judged closer to the client's own writing in 30 of 34 pairs. Post-generation editing has been shown to be voice-safe on this platform; the AI-tell rules simply never got the switch.

The operator's read is that the output "sounds very AI". The tells above are the checkable half of that complaint. The uncheckable half — hollow insight, flat rhythm — was measured in August to have no reproducible ground truth and is not this plan's target.

### Key Decisions

- **Everything on now, with no human-reference corpus as a precondition; loosen per client on complaint.** (session-settled: user-directed — chosen over "switch on only the swaps that cannot be anyone's voice and keep waiting for the proof" and over "build the proof from the 35 onboarding writing samples first": speed over voice-safety, accepting that the voice guarantee helps only clients who notice and speak up.) Governs R3, R15.
- **Two repair mechanisms, split by piece length.** Articles go through the Enforcement loop; short pieces go through the filter's sentence rewrite. (session-settled: user-directed — chosen over the filter's sentence rewrite everywhere, which has never edited live text and cannot see a tell spanning a paragraph, and over the loop everywhere, which is wired at one seam today.) Governs R10, R11.
- **Simple swaps plus sentence rewrite, never a whole-piece humanizer pass.** (session-settled: user-directed — chosen over swaps only, which leaves the most common tells in place, and over running the humanizer skill over whole drafts, which was measured on 2026-08-03 to cut approved drafts 20.7% with no detectable reader improvement.) Governs R9, R10, R11.
- **Every em dash goes, not only clusters.** (session-settled: user-directed — chosen over the shipped rule, which flags nothing below 4 per 1,000 words and 3 per piece.) Governs R7.
- **No emoji anywhere unless the workspace declares emoji as house style.** (session-settled: user-directed — chosen over "none in articles, client decides on social" and over a per-post cap.) Governs R6.
- **Title Case headings become sentence case everywhere.** (session-settled: user-directed — chosen over leaving headings alone as a style choice.) Governs R8.
- **The operator sees nothing; the record is the trace.** (session-settled: user-directed — chosen over a short "6 tells fixed" note and over an inline before/after diff.) Governs R19.
- **Nobody declares house style for now.** The existing per-workspace declaration stays the mechanism and no screen is built for it. (session-settled: user-directed — chosen over staff ticking exceptions per client from the brand book and over auto-detecting exceptions from client samples.) Governs R15.
- **A tell that cannot be removed safely ships as-is and is recorded.** (session-settled: user-directed — chosen over holding the piece for human review and over a second model attempt.) Governs R12.
- **"Done" is named tells at zero, measured, on a Mission Control tile.** (session-settled: user-directed — chosen over a "can a reader tell?" judge, which the 2026-08-03 measurement found unmeasurable at this quality level, and over a weekly Slack message.) Governs R17, Success Criteria.
- **Voice is checked two ways: declared house style is respected, and the blind forced-choice judge must not get worse.** (session-settled: user-directed — chosen over either check alone and over "trust my eye".) Governs R15, R16.
- **Only pieces generated after the switch; no backfill.** (session-settled: user-directed — chosen over a one-time pass over drafts still in review.) Governs R5.
- **Non-English pieces are recorded, not edited.** (session-settled: user-directed — chosen over applying English rules regardless of language.) Governs R14.
- **Surface form only; no "personality and soul".** The filter may change how a sentence is punctuated, cased and worded; never what it says, means, or whose voice it is in. The humanizer reference's prescription to add opinions and first person is excluded. (session-settled: user-directed, carried from the 2026-08-03 plan — chosen over adopting the humanizer skill wholesale: injecting opinion into a client publisher's copy is the voice change the platform exists to prevent.) Governs R9, R21.
- **A dropped figure refuses a rewrite, not only an invented one.** (session-settled: user-directed, carried from the 2026-08-03 plan — chosen over the operator-rewrite policy that blocks invented figures and only reports dropped ones: an automatic transform has no reader watching the sentence.) Governs R21.
- **The claim-check re-measurement stays a gate.** The rewrite runs upstream of a calibrated fact gate, so the gate is re-measured once on filtered text before the switch flips. Agent inference the operator accepted at synthesis: one day of work, no ongoing delay. Governs R20.
- **Two off switches, no code change.** The existing per-workspace kill switch (no deploy) and a platform-wide switch mirroring the Enforcement loop's (an environment change plus a redeploy). Agent inference: "loosen on complaint" needs a one-action answer before anyone has to know which rule caused the complaint. Governs R4.

```mermaid
flowchart TB
  G[Generated piece] --> L{English?}
  L -->|no| REC[Record only]
  L -->|yes| S[Simple swaps: em dash, quotes, casing, emoji, word swaps]
  S --> LEN{Article-length?}
  LEN -->|yes| LOOP[Enforcement loop: annotate whole piece, one rewrite, re-check]
  LEN -->|no| SENT[Sentence rewrite: one flagged sentence at a time]
  LOOP --> GATE{Fact and furniture guards pass?}
  SENT --> GATE
  GATE -->|yes| SHIP[Ship repaired text]
  GATE -->|no| KEEP[Ship original span, record why]
  SHIP --> REC2[Record every tell fixed or left]
  KEEP --> REC2
  REC --> TILE[Mission Control tile: tells per 1,000 words]
  REC2 --> TILE
```

### Requirements

**Switch-on and coverage**

- R1. Every reader-facing output the platform generates has its documented AI tells removed after generation and before the piece is stored for review: articles and newsletters, social post text, carousel slide text and captions, graphic storyboard copy, video and audio narration, podcast scripts.
- R2. The tells are the 27 catalogue patterns plus emoji anywhere (R6) and every em dash (R7). The four house measuring rules keep their existing mechanism and are unchanged by this plan.
- R3. Fixing switches on for every workspace at once. No human-reference corpus is a precondition.
- R4. An operator can exclude one workspace in one action with no deploy, and can turn the feature off platform-wide with one environment change plus a redeploy of the current build, no code change. The platform switch fails closed: unset means off.
- R5. Only pieces generated after the switch are affected. Nothing already stored is rewritten.

**The two new rules**

- R6. No emoji survives in any output — heading, body, slide, caption, social post or narration line — unless the workspace's live editorial guideline declares emoji as house style. Removing an emoji never changes a word.
- R7. Every em dash is removed. One with a safe punctuation substitute is swapped; any other is sent to the piece's sentence repair (R10 or R11); one that cannot be repaired within the guards is left and recorded per R12.
- R8. A Title Case heading becomes sentence case. Proper nouns keep their capitals. A heading the rule cannot settle safely is sent to the piece's sentence repair; if that also fails the guards, it is left and recorded per R12.

**Repair mechanism**

- R9. Simple swaps — punctuation, casing, emoji removal, and vocabulary with a context-free replacement — apply on every surface where the tell can reach the audience, and change nothing outside the matched span.
- R10. On article-length pieces, sentence-shaped tells are repaired by the Enforcement loop: every tell annotated, one constrained whole-piece rewrite, a re-check, and the best candidate that holds Furniture parity and strictly reduces the tell count ships; otherwise the original ships.
- R11. On short pieces, sentence-shaped tells are repaired one flagged sentence at a time by the filter's sentence rewrite under its existing guards: fact preservation, length floors, a per-piece cap, and the seam's time budget.
- R12. When a tell cannot be removed within the guards, the piece ships with that tell in place and the record names the tell and the reason. Nothing is held for review.
- R13. Spoken outputs receive only the tells a listener can hear, plus R6. A rule a listener cannot hear is absent from the spoken set, not present and skipped.
- R14. A non-English output is recorded and never edited.

**Voice**

- R15. A pattern the workspace's live editorial guideline declares as house style is never edited for that workspace. No declaration screen is built; the existing guideline payload is the only control.
- R16. Within two weeks of the switch, the blind forced-choice voice test (the ENG-272 instrument: judge picks which of two versions reads more like the client's own writing, both presentation orders, anchor and agreement gates) is run once on the first 30 or more article pairs generated after the switch. Each pair is the writer's original text against the shipped text, so every swap and every loop edit is inside the comparison. The result must land in the IMPROVING band the pre-switch run established. Outside it is a stop condition.

**Observability**

- R17. Mission Control shows a tile: AI tells per 1,000 words in output stored for review over the trailing 7 days, split by output type, with a separate count of tells left in because they were unsafe to fix. Live clients only, matching the existing tiles.
- R18. Every seam writes a filter record for every piece it produces. A pipeline video piece's narration and on-screen text are read and filtered like any other spoken and written text. A piece whose payload carries no reader-facing text (a media pointer) writes an explicit no-text record. A completed run with no record of either kind is a defect.
- R19. The piece review surface shows nothing about the filter's edits. The per-run record is the only trace, and it is what staff read when a client complains.

**Safety gates**

- R20. Before the switch flips, the claim check is re-measured on filtered text with the existing re-measurement script: the false-flag rate may not exceed the same-run unfiltered rate by more than 6 points, and detection may not fall. A miss is a stop condition.
- R21. No transform invents or drops a number, quantity, date, name, quotation, link, or citation. A rewrite that would is refused and the original stands.

### Actors

- A1. **Operator** — A47 staff who review pieces, watch the Mission Control tile, and answer a client complaint by flipping a workspace switch or reading the record.
- A2. **Client publisher** — the masthead whose voice the output carries. Reads the shipped piece; can complain; can, through staff, have a pattern declared as house style.
- A3. **The generation pipeline** — the writer agents and every seam that produces reader-facing text. Runs the filter and the loop; writes the record.

### Key Flows

- F1. Article generated
  - **Trigger:** A3 finishes an article-length text piece for a live workspace.
  - **Steps:** language check (R14) → simple swaps (R9) → Enforcement loop over the annotated tells (R10) → guards (R21) → record written (R18) → piece stored for review with no operator-facing note (R19).
  - **Outcome:** the stored piece carries no swap-class tell and as few sentence-shaped tells as the loop could remove; every remaining one is in the record.
  - **Covers R1, R5, R9, R10, R12, R18, R19, R21.**
- F2. Short piece generated
  - **Trigger:** A3 finishes a carousel, caption, social post, storyboard field or narration line.
  - **Steps:** language check → simple swaps (spoken set for narration, R13) → sentence rewrite per flagged sentence up to the cap (R11) → guards → record.
  - **Outcome:** as F1, on the short surface.
  - **Covers R1, R6, R11, R12, R13, R18.**
- F3. Client complains about an edit
  - **Trigger:** A2 tells A1 a piece no longer sounds like them.
  - **Steps:** A1 reads the run's record to see what moved → flips the workspace kill switch (R4), effective next generation → optionally declares the offending pattern as house style through the guideline (R15).
  - **Outcome:** the workspace is untouched from the next piece on; no deploy, no approval cycle. Turning the whole feature off instead is one environment change plus a redeploy.
  - **Covers R4, R15, R19.**
- F4. Operator checks progress
  - **Trigger:** A1 opens Mission Control.
  - **Steps:** reads the tells-per-1,000-words tile by output type and the "left in, unsafe to fix" count (R17).
  - **Outcome:** A1 can say whether the number is falling toward zero without running a script.
  - **Covers R17.**

### Acceptance Examples

- AE1. **Covers R7, R9.** Given an article sentence `The regulator moved first — a rare step.`, when the piece is filtered, then the dash is replaced by a comma and every other character in the sentence is unchanged.
- AE2. **Covers R7, R10, R12.** Given an article sentence `Talks collapsed — the company withdrew.`, when filtered, then the dash is not swapped mechanically (a comma splice is a grammar change); the sentence goes to the loop; if the loop's candidate fails Furniture parity, the sentence ships with the dash and the record lists `em-dash` with the guard's reason.
- AE3. **Covers R8.** Given the heading `Why This Transmission Channel Matters`, when filtered, then it becomes `Why this transmission channel matters`. Given `Bank Negara Raises Rates`, then `Bank Negara` keeps its capitals and `Raises Rates` is down-cased.
- AE4. **Covers R6.** Given a LinkedIn post body containing `🚀 Big news:` for a workspace with no declaration, when filtered, then the emoji and its trailing space are removed and the words are unchanged.
- AE5. **Covers R6, R15.** Given the same post for a workspace whose live guideline declares `emoji-in-heading` and the emoji-anywhere rule as house style, when filtered, then the emoji stays and the record shows the pattern as declared.
- AE6. **Covers R14.** Given an output stored with a non-English language, when filtered, then the record shows every tell found and the text is byte-identical to the writer's.
- AE7. **Covers R18.** Given a completed pipeline video run whose storyboard carries beats with narration and on-screen text, when the run finishes, then a filter record exists covering both fields. Given a completed run whose stored content is only a pointer to a generated media file, then the record says no reader-facing text was present. A completed run with neither record fails the coverage test.
- AE8. **Covers R12, R17.** Given a piece whose rule-of-three sentence hits the per-piece rewrite cap, when stored, then the piece ships with that sentence unchanged and the tile's "left in, unsafe to fix" count includes it.
- AE9. **Covers R4.** Given the platform-wide switch is unset, when any piece is generated, then the filter records and edits nothing, exactly as today.
- AE10. **Covers R13.** Given a narration line `The market — finally — turned.`, when filtered on the spoken surface, then the em dashes are not touched (a listener cannot hear them) and any banned vocabulary in the line is.
- AE11. **Covers R21.** Given a sentence rewrite that returns the text without the figure `RM2.5 billion`, when guarded, then the rewrite is refused, the original sentence stands, and the refusal is recorded.

### Success Criteria

- Within two weeks of the switch, the Mission Control tile shows swap-class tells (em dash, emoji, Title Case heading, curly quotes, banned vocabulary with a swap) at zero per 1,000 words on every output type, and total named tells at or below 1 per 1,000 words, in both cases excluding the "left in, unsafe to fix" count.
- The "left in, unsafe to fix" count is visible and falling, not hidden inside the headline number.
- R16's voice test lands in the IMPROVING band.
- R20's claim-check re-measurement holds.
- No client complaint traces to a fact, figure, quote or link that moved.

### Scope Boundaries

- Not the subjective "does this read as AI" verdict. The August measurement found no reproducible ground truth for it; the bar here is pattern presence, which a second reader confirms every time.
- No opinions, first person, or "soul" injected into client copy.
- No screen for declaring house-style exceptions; the guideline payload is the control until a client complaint shows one is needed.
- No pass over drafts already stored for review.
- No change to the writer prompts. The prohibition list was measured a coin flip on 2026-08-03 and the cure runs after generation.
- No rebuilding of the human-reference corpus. It stops being a precondition; it may still be built later to tune individual rules.
- Retired surfaces (Story Studio, Reels, Avatars) get no work; their existing detect-only records are untouched.
- The four house measuring rules and their thresholds are out of scope; they keep running as they do today.

### Dependencies and Assumptions

- All 378 outputs stored in the last 30 days are English; R14 is a safety rule, not a live path today.
- The filter is wired at six seams and the Enforcement loop at one; both carry per-seam time budgets (45 s residual on the four pipeline seams). Adding rules to the loop must fit that budget or the loop ships the original, which is R12's behaviour, not a failure.
- The loop's 86% repair rate and the ENG-272 voice result were measured with four counting rules. Its behaviour with twenty-plus annotated tells is unmeasured; R16 is the measurement.
- Only the `appositive` em-dash kind has a mechanical swap today; the other seven kinds reach zero only through sentence repair, so the tile's "left in" floor will be mostly em dashes at first.
- The video gap has two shapes. The five unrecorded runs are self-serve AI Video generations whose stored content is a media pointer with no text. Pipeline video runs write narration and on-screen text under the storyboard's acts and beats, a path no field reader covers today. KTD9 handles both.
- The claim check is Opus 5 with a 60 s timeout; R20's re-measurement runs offline with the existing script and does not touch production calls.

### Outstanding Questions

**Resolve Before Planning**

- None.

**Deferred to Implementation**

- Whether the bracket-citation splitter gap (`[7]`, `[^7]`, tracked as ENG-386) shows up in the first live client's articles; if it does, the affected sentences read as one long violation and the loop spends a rewrite on correct prose. Measure on the first day's records before tuning.
- The exact annotation wording that gets the F3 rewriter to remove a rule-of-three without flattening the sentence. Tune against the parity harness, not in production.

### Sources

- Live measurement, 30 days to 2026-08-29, from `runs.metadata.slop_filter_record`: 340 runs with a record; tells by seam and pattern; 5 video runs with none; 164 of 378 stored outputs contain an emoji.
- `src/lib/content/slop/config.ts` — the detect-only list and the per-seam edit licence.
- `src/lib/content/slop/filter.ts`, `rewrite-span.ts`, `guards.ts` — stage order, the sentence rewrite's model and cap, the length floors.
- `src/lib/content/slop/enforce-constraints.ts` — the Enforcement loop and its outcomes.
- `src/lib/content/slop/em-dash.ts`, `rules.ts`, `catalogue.ts` — em-dash kinds and threshold, the heading-only emoji rule, the entity-safe heading down-case.
- `src/lib/content/slop/lens-exemptions.ts` — the per-workspace kill switch and declaration.
- `src/lib/content/slop/seam-ceilings.ts` — per-seam time budgets.
- `src/lib/mission-control/launchpad.ts`, `src/components/mission-control/launchpad/ByTheNumbers.tsx` — the existing tile pattern.
- `scripts/eng270-claim-check-remeasure.ts` — the R20 instrument. `scripts/eng272-voice-fidelity-delta.ts` — the R16 instrument.
- `docs/analysis/2026-08-29-voice-fidelity-postenforcement-result.md` — the IMPROVING band and gates R16 reuses.
- `docs/plans/2026-08-03-003-feat-anti-slop-output-filter-plan.md` — the filter's original contract; `docs/solutions/code-quality/anti-slop-filter-stop-conditions-fired.md` and `slop-baseline-2026-08.md` — why it shipped detect-only.
- `CONCEPTS.md` — Anti-slop filter, Enforcement loop, Furniture parity, Detect-only, Seam.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **A distinct `live` filter configuration; the shipped one is never edited.** `SHIPPED_SLOP_CONFIG` stays detect-only for all 31 patterns because two independent test files pin it by name and one of them (`claim-check-parity.test.ts`) frames that pin as the boundary of its own validity argument. `LIVE_SLOP_CONFIG` has `detectOnly` = the four lens ids only, so the 27 catalogue patterns edit and the four counting rules keep their existing route (R2). It is a hand-set literal, not a re-run of the R28 derivation, which stays honest and still returns everything. Governs R2, R3, R9, R11.
- KTD2. **One platform switch, a fail-closed conjunction, default off, mirroring the Enforcement loop's resolver.** `SLOP_FILTER_LIVE_ENABLED === 'true'` AND `SLOP_FILTER_LIVE_WORKSPACES` naming the workspace (`*` alone, or ids; `*` mixed with ids refused loudly). The switch selects the live config at every seam and widens the loop's licence (KTD4); off means today's behaviour byte for byte. Default off is the edit-guarding polarity: an editor's absence removes only a change. Prod sets `*` as deployed config, never a code default. Governs R3, R4.
- KTD3. **The article split is the existing article predicate, not a word count.** `isArticleTextRequest` already decides which text runs the loop edits; a piece it accepts goes to the loop and the filter runs its deterministic stage only on it; a piece it declines (tweet threads, LinkedIn posts, captions) gets the filter's structural stage. (session-settled: user-directed, inherited from the hybrid Key Decision — chosen over the filter's sentence rewrite on articles too: the loop is the mechanism measured voice-improving, and both safety instruments read its record.) Governs R10, R11.
- KTD4. **The Enforcement loop learns catalogue tells through a second violation type, not by stretching the lens one.** `LensViolation` is typed to the four lens ids and carries measured/limit numbers the annotation renders. A `CatalogueViolation` carries the pattern id, span and the catalogue's repair note; the loop scans the masked copy with the catalogue rules for the ids its licence names, annotates each by quoting the span and the note, and re-scans the union after each pass. The best-candidate rule, Furniture parity, the closing-block byte-identity gate, the two-pass cap and the 20 s per-call timeout are unchanged. `CONSTRAINT_ENFORCEMENT_VERSION` bumps and the parity-recheck script's fingerprints are re-pinned. Governs R10, R12.
- KTD5. **At the article seam the order is swaps, then loop, then one merged record, under one deadline computed once at seam entry.** Today the loop runs first and the filter after, each with its own 45 s clock. Running the deterministic swaps first hands the loop a piece whose punctuation, casing and emoji are already clean, and one shared deadline keeps the seam inside its documented residual instead of doubling it. Governs R9, R10, R12.
- KTD6. **Instances with no safe mechanical swap become structural candidates instead of ambiguous records.** Non-appositive em dashes and Title Case headings the body cannot settle carry `disposition: 'structural'`, so the sentence or heading routes to sentence repair on its own (today a span needs a second structural flag to route). The whole-piece em-dash rate gate (3 dashes and 0.004 density) is deleted, so a lone dash is reported. A numeric-range dash (`2019—2021`) is mechanical: it becomes an en dash. Governs R7, R8.
- KTD7. **`emoji-anywhere` is a new catalogue pattern, mechanical and audience-agnostic, and a declared `emoji-in-heading` implies it.** A voice engine reads an emoji aloud or garbles it, so it reaches a listener; classing it audience-agnostic keeps the two-axis catalogue intact with no per-pattern surface override. A workspace whose live guideline already declares `emoji-in-heading` has said "we use emoji"; the loader treats that as declaring both ids, so the split does not silently withdraw an exemption. Governs R6, R13, R15.
- KTD8. **Language is resolved before the seam and threaded through the seam context; unknown fails closed.** `resolveRunLanguage(run)` is a pure function of the run row already loaded; it moves above the filter block and its value rides `SeamContext`. Anything other than `en`, including null, records and never edits. Governs R14.
- KTD9. **Two video shapes, two records.** A new field reader covers `video_structure.acts[].beats[].narration` (spoken rule set) and `beats[].on_screen_text` (written rule set), mirroring the audio script reader. A payload whose content is a media pointer (`kind`, `modality`, `source_generation_id`) is created by the agent media bridge and never reaches the pipeline's seam block, so the bridge writes an explicit `no-reader-facing-text` record at the run insert, per the repo's a-correct-skip-must-record rule. Governs R18.
- KTD10. **The tile aggregates filter records in the launchpad loader; the record carries its word count.** Mission Control's one query reads a pre-aggregated stats table and nothing reads `runs.metadata` today. The tile loader reads the trailing 7 days of runs for live workspaces, keeps only records whose config name is `live` (post-flip by construction, which is the partition the repo's straddling-window lesson demands), and computes tells per 1,000 words with the existing `flagsPerThousandWords` over the record's `shippedFired`: a count taken by re-scanning the final text after every edit, because the pre-edit `fired` count measures the writer's draft and a post-generation filter never lowers it. At the article seam the loop's post-scan of the shipped text is the article's `shippedFired`. "Left in, unsafe to fix" is the subset of `shippedFired` whose pattern carries a recorded reason (filter unfiltered or refused, loop residual), keyed by pattern id so a sentence both stages saw is counted once. The record gains optional `words` and `shippedFired` fields; its version does not change. The loader returns a failure flag and the tile renders a distinct "couldn't load" state, mirroring the dashboard's existing failed-clients card, so an outage never reads as zero tells. Governs R17.
- KTD11. **R20 gets a second instrument for the filter path.** The existing re-measurement script pairs on the loop's record and imports only the loop, so it cannot see catalogue edits made through `filterText`. A sibling script reconstructs the live output over `original-kept` and `clean` runs by running the live config and the widened loop offline, then re-runs the claim check for three trials. Both scripts must hold before the flip. Governs R20.
- KTD12. **Rollback is unsetting the platform switch and redeploying the current build.** Everything this plan adds sits behind KTD2; the four-rule loop that has been live since 2026-08-08 is untouched by the switch. R16's stop condition reverts this plan, not the pre-existing loop. Governs R4.

### High-Level Technical Design

```mermaid
sequenceDiagram
  participant P as pipeline.ts (article seam)
  participant S as live switch (KTD2)
  participant F as filterText (deterministic stage)
  participant L as enforceConstraints (loop)
  participant R as runs.metadata
  P->>S: live for workspace?
  alt off
    P->>F: SHIPPED config (records only)
    P->>L: 4 lens ids (as today)
  else on
    P->>P: deadline = seam residual, once
    P->>F: LIVE config, deterministic only
    F-->>P: swapped text + swaps record
    P->>L: swapped text, licence = 4 lens + catalogue ids, shared deadline
    L-->>P: best gate-clean candidate or original + loop record
  end
  P->>R: merged slop_filter_record + constraint_enforcement
```

Short-piece seams (carousel, graphic storyboard, agent video script, podcast script) call `filterFieldsAtSeam` with the live config and both stages, exactly as built; no loop. Non-article text (tweet threads, LinkedIn posts, captions) shares the article seam's single call site: the loop is invoked unconditionally there and declines internally via the `articleText` flag, and the filter's structural stage then runs (KTD3).

### Assumptions

- Every completed run in the last 30 days had a client workspace, so the null-language path (KTD8) is a safety rule with no live traffic today.
- The loop's 86% repair rate and the ENG-272 result were measured with four annotated rules; its behaviour with a dozen more annotated tells per piece is unmeasured until R16 runs.
- The catalogue was never checked for fairness to Malaysian or Gulf English (the human-reference corpus that would have done so does not exist). "Loosen on complaint" is the accepted mitigation.

### Sequencing

Three phases. A: foundations, no behaviour change while the switch is off (U1–U6). B: the two gates and the tile (U7, U8). C: flip and measure (U9). U1 and U2 have no dependencies, but U2's catalogue count change touches the pinned tests U1 owns, so whichever lands second updates those pins; U5 depends on U1 and U2; U6 depends on U1–U5; U7 depends on U5 and U6; U9 depends on everything.

---

## Implementation Units

### U1. Live configuration and the platform switch

- **Goal:** the live config exists, the switch resolves fail-closed, every seam selects its config through the switch, and the pinned tests say why they moved.
- **Requirements:** R2, R3, R4, R5, R9. Covers AE9.
- **Dependencies:** none.
- **Files:** `src/lib/content/slop/config.ts`, `src/lib/content/slop/live-switch.ts` (new), `src/lib/content/slop/seam.ts`, `src/lib/content/slop/record.ts`, `src/lib/content/slop/config.test.ts` (new), `src/lib/content/slop/live-switch.test.ts` (new), `src/lib/content/slop/human-corpus.test.ts`, `src/lib/content/slop/claim-check-parity.test.ts`.
- **Approach:**
  1. Add `LIVE_SLOP_CONFIG` next to `SHIPPED_SLOP_CONFIG` per KTD1; leave `SHIPPED_SLOP_CONFIG` and `detectOnlyPatterns` untouched.
  2. Add the switch resolver per KTD2, copying the shape of `isConstraintEnforcementEnabledForWorkspace` including the loud refusal of `*` mixed with ids.
  3. `filterAtSeam` and `filterFieldsAtSeam` resolve the config once at entry from the switch and the workspace id (a call with no workspace id gets the shipped config) and pass `config.name` into every fallback record they build: the three `emptyRecord` calls in the seam module and the F14 merge fallback in the pipeline, so a failure under the live switch is never stamped `shipped`.
  4. Add `words` and `shippedFired` to `SlopChangeRecord` as optional fields: `filterText` sets `words` from the final text's word count and `shippedFired` (per pattern id, instance count) from a scan of the final text with the same resolved rule set; `mergeRecords` sums `words` and merges `shippedFired` across a multi-field artifact; `emptyRecord` fills both. Keep `SLOP_RECORD_VERSION` unchanged so pre-flip records stay readable.
  5. Update the two pinned tests: the shipped pin stays; add a pin that the live config's `detectOnly` is exactly the four lens ids; the claim-check-parity header comment points at U7's re-measurement doc.
- **Patterns to follow:** `enforce-constraints.ts` env resolver and its `describe('the kill switch … DEFAULT OFF')` tests; `claim-check-config.ts` named-config shape.
- **Test scenarios:**
  - Switch unset, `'false'`, or `'True'` resolves off; `'true'` with the workspace listed resolves on; `'true'` with `*` resolves on for any workspace; `'true'` with `*,abc` resolves off and logs the refusal.
  - A seam call for a listed workspace uses the live config; for an unlisted one, the shipped config; with a null workspace, the shipped config.
  - Live config `detectOnly` equals exactly `LENS_CONSTRAINT_PATTERN_IDS`; shipped config `detectOnly` still equals every id in `PATTERN_IDS` (32 once U2 lands).
  - A record written under the live config carries `configName: 'live'`, `words` equal to the piece's word count, and `shippedFired` reflecting the final text (a swapped em dash is absent from it; a tell left in is present).
  - A declaration-load failure for a listed workspace records `configName: 'live'` with the `declaration-load-failed` refusal, not `shipped`.
  - A three-field artifact's merged record carries the total word count across fields and the union of their `shippedFired` counts.
  - Covers AE9. With the switch unset, `filterText` on a piece with three em dashes and a Title Case heading returns the input byte-identical.
  - Toggling the switch never reads or rewrites an already-stored record or body: the filter is invoked only from the generation-time seam call, and a stored piece's metadata and content are byte-identical before and after a flip (R5).
- **Verification:** slop suite green; the two previously pinning tests pass with the new pins; a grep shows no production call site passing `FULL_AGGRESSION_CONFIG`.

### U2. The catalogue changes: emoji anywhere, every em dash, sentence-case headings

- **Goal:** the three rules behave as R6, R7 and R8 state when the live config is in force.
- **Requirements:** R6, R7, R8, R9, R13. Covers AE1, AE3, AE4, AE10.
- **Dependencies:** none (U1 supplies the config that exposes the behaviour).
- **Files:** `src/lib/content/slop/rules.ts`, `src/lib/content/slop/catalogue.ts`, `src/lib/content/slop/em-dash.ts`, `src/lib/content/slop/filter.ts`, `src/lib/content/slop/rules.test.ts`, `src/lib/content/slop/catalogue.test.ts`, `src/lib/content/slop/filter.test.ts`, `src/lib/content/slop/em-dash.test.ts` (new if absent), `src/lib/content/slop/human-corpus.test.ts` and `src/lib/content/slop/claim-check-parity.test.ts` (the two catalogue-count pins).
- **Approach:**
  1. Add the `emoji-anywhere` pattern per KTD7: same emoji regex as the heading rule, applied to every line; `repair: 'mechanical'`, `audience: 'audience_agnostic'`, repair note "delete the run and its trailing space". `PATTERN_IDS` grows to 32 and the catalogue invariant tests move with it.
  2. Delete `emDashRuleFires` and its two constants per KTD6; every dash classifies. Add `numeric-range` to the mechanical subclasses with an en-dash replacement. Give every other non-appositive subclass `disposition: 'structural'`.
  3. Give an unsettled `title-case-heading` flag `disposition: 'structural'` so the heading span routes on its own; keep the body-evidence down-casing for the mechanical case and the proper-noun guard.
  4. In `filter.ts`, confirm the structural-candidate test admits a span whose only flag is one of these; no other routing change.
- **Execution note:** the existing "does not fire below the pilot's rate gate" test and the three-dash fixtures assert the gate; rewrite them to assert the new behaviour rather than deleting them, so the change is visible in the diff.
- **Patterns to follow:** the existing `emojiInHeading` rule and `eachLine` helper; `MECHANICAL_EM_DASH_SUBCLASSES`.
- **Test scenarios:**
  - Covers AE4. A LinkedIn body with `🚀 Big news:` loses the emoji and its trailing space; every other character is unchanged.
  - An emoji inside a markdown link label or a code span is protected and recorded, not removed.
  - The spoken rule set includes `emoji-anywhere`; it still excludes `em-dash` and `title-case-heading`.
  - Covers AE1. A single appositive dash in a piece with one dash total is swapped to a comma (the old gate would have reported nothing).
  - `2019—2021` becomes `2019–2021`; `RM2.5bn—RM3bn` likewise.
  - Covers AE10. An independent-clause dash carries `disposition: 'structural'` and the sentence becomes a structural candidate with no second flag present.
  - Covers AE3. `Why This Transmission Channel Matters` is down-cased mechanically when the body uses those words lowercase; `Bank Negara Raises Rates` keeps `Bank Negara` and routes the heading to the structural stage.
  - Under the shipped config all of the above are recorded and nothing changes (U1's AE9 holds after U2).
- **Verification:** `rules.test.ts`, `catalogue.test.ts`, `filter.test.ts` green with the rewritten fixtures; catalogue count invariant updated in one place.

### U3. Language gate and declaration mirroring

- **Goal:** non-English and unknown-language pieces are recorded, never edited; a workspace that declared emoji in headings keeps its emoji everywhere.
- **Requirements:** R14, R15. Covers AE5, AE6.
- **Dependencies:** U2 (the `emoji-anywhere` id).
- **Files:** `src/lib/content/slop/seam.ts`, `src/lib/content/slop/filter.ts`, `src/lib/content/slop/lens-exemptions.ts`, `src/lib/automation/pipeline.ts`, `src/lib/content/slop/seam.test.ts`, `src/lib/content/slop/lens-exemptions.test.ts`, `src/lib/automation/__tests__/pipeline-slop-filter.test.ts`.
- **Approach:**
  1. Per KTD8, add an optional `language` to `SeamContext`; `filterText` treats anything but `en` (null included) as record-only, writing the reason on the record.
  2. In `pipeline.ts`, call `resolveRunLanguage(run)` once above the filter block and reuse the value at the later `content_outputs` insert.
  3. Per KTD7, `parseDeclaration` treats a declared `emoji-in-heading` as also declaring `emoji-anywhere`; the record's `declaredPatterns` lists both.
- **Patterns to follow:** the `declarationLoadFailed` fail-closed input in `enforce-constraints.ts`; `parseDeclaration`'s existing id validation.
- **Test scenarios:**
  - Covers AE6. A seam call with `language: 'ms'` on a piece with two em dashes returns it byte-identical and records both instances with reason `non-english`.
  - `language: null` behaves the same; `language: 'en'` edits.
  - Covers AE5. A workspace whose payload declares `['emoji-in-heading']` keeps `🚀` in a post body and the record lists both emoji ids as declared.
  - A payload declaring only `emoji-anywhere` exempts body emoji and heading emoji alike.
  - Integration: the value the seam receives equals the value later stored in `content_outputs.language` for the same run.
- **Verification:** seam and exemption suites green; the pipeline test asserts the hoisted call precedes the first seam call by position in the source, as the existing ordering tests do.

### U4. Video coverage: the storyboard reader and the no-text record

- **Goal:** pipeline video narration and on-screen text reach the filter; media-pointer payloads write an explicit no-text record.
- **Requirements:** R13, R18. Covers AE7.
- **Dependencies:** U1 (record shape).
- **Files:** `src/lib/content/slop/seam-fields.ts`, `src/lib/content/slop/record.ts`, `src/lib/automation/pipeline.ts`, `src/lib/agent/media-bridge.ts`, `src/lib/content/slop/seam-fields.test.ts`, `src/lib/automation/__tests__/pipeline-slop-filter.test.ts`, `src/lib/agent/__tests__/media-bridge.test.ts`.
- **Approach:**
  1. Per KTD9, add `readVideoStructureFields(parsed)` returning narration fields tagged spoken and on-screen-text fields tagged written, with write-back paths, mirroring `readSpokenScriptFields` and `STORYBOARD_READER_FACING_PATHS`.
  2. In the video branch of the seam block, filter narration under the spoken surface and on-screen text under the written surface, in one `filterFieldsAtSeam` call per surface sharing the seam budget.
  3. Add a `no-reader-facing-text` record reason and write it where media-pointer runs are created: the agent media bridge's run insert (the link path that sets `metadata.agent_media`) and its reconciler leg, via the record-only merge helper on the run's metadata at insert time. Those runs never pass through the pipeline's seam block, so the record is a property of the payload, not of a later status flip. In the pipeline, a payload with neither shape and no pointer keys still writes a `no-recognised-shape` record.
- **Execution note:** build the fixtures from the real shapes: the `VideoStructure` type in `src/types/database.ts` and a media-pointer row (`kind`, `title`, `modality`, `source_table`, `source_generation_id`). Assert the seam is entered with those fixtures, not that a source string is present.
- **Patterns to follow:** `readSpokenScriptFields` / `writeSpokenScriptField`; the storyboard allowlist and its "untouched by construction" comment.
- **Test scenarios:**
  - Covers AE7. A storyboard with two acts and three beats yields three narration fields and two on-screen-text fields; after filtering, the narration lost a banned word and kept its dashes, the on-screen text lost an emoji, and the record covers both.
  - A beat with an empty narration produces no field and no error.
  - A media-pointer run created through the media bridge carries a record with reason `no-reader-facing-text` and zero fired patterns at insert time; the test drives the bridge, not the pipeline seam.
  - A payload with neither shape and no pointer keys still writes a record (reason `no-recognised-shape`) rather than nothing.
  - Integration: the filtered narration is what the later audio or render stage reads, not the pre-filter text.
- **Verification:** every completed run in a local pipeline run of a video spec writes a record; the pipeline test's video case is a fixture-driven behavioural test.

### U5. Generalise the Enforcement loop to catalogue tells

- **Goal:** on article pieces the loop annotates and repairs the licensed catalogue tells alongside the four lens rules, under the same gates.
- **Requirements:** R10, R12, R21. Covers AE2, AE8, AE11.
- **Dependencies:** U1 (switch), U2 (dispositions).
- **Files:** `src/lib/content/slop/enforce-constraints.ts`, `src/lib/content/slop/lens-constraints-rules.ts`, `src/lib/content/slop/config.ts`, `scripts/enforcement-parity-recheck.ts`, `src/lib/content/slop/enforce-constraints.test.ts`, `src/lib/content/slop/claim-check-parity.test.ts`.
- **Approach:**
  1. Per KTD4, add `CatalogueViolation` and a scan that runs the catalogue rules over the masked copy for the licensed ids, excluding declared patterns and protected ranges.
  2. Extend the annotation block: a lens violation renders measured/limit as today; a catalogue violation renders the quoted span, the pattern title and its repair note.
  3. Re-scan after each pass counts the union; the strictly-reduces rule and best-candidate selection are unchanged; the closing-block byte-identity gate stays.
  4. `enforceableIdsAt(seam)` returns the four lens ids when the switch is off and, when on, the four plus every `repair: 'structural'` catalogue id plus `em-dash` and `title-case-heading` (the two mechanical patterns whose instances can carry `disposition: 'structural'` after KTD6); the loop annotates only instances whose flag is non-mechanical, since mechanical ones were swapped upstream (`SEAM_EDITABLE_PATTERN_IDS` becomes a function of the switch, still a reviewed literal).
  5. Bump `CONSTRAINT_ENFORCEMENT_VERSION`; re-pin `f3PromptFingerprint` and `LOOP_FINGERPRINT_PIN` in the parity-recheck script and run its selftest.
- **Execution note:** run the parity harness on the 29-article evidence corpus before and after; a drop below the 86% repaired figure is a finding to record, not a reason to widen the gate.
- **Patterns to follow:** `annotationBlock` / `targetedAnnotationBlock`; the ENG-270 `onRejected` observer for diagnosing refusals.
- **Test scenarios:**
  - Covers AE2. An article with `Talks collapsed — the company withdrew.` and no other tell: the loop's candidate replaces the dash with a full stop and passes parity; with a planted parity failure the original ships and the record names `em-dash` and the guard.
  - A rule-of-three sentence and a colon-reveal heading in one piece are both annotated; a candidate fixing one and not the other ships as `improved` with the remaining tell recorded.
  - Covers AE8. A piece whose candidates never reduce the count ships `original-kept` with every tell listed.
  - Covers AE11. A candidate that drops `RM2.5 billion` fails Furniture parity and is refused.
  - With the switch off, the licence is exactly the four lens ids and a planted rule-of-three is not annotated.
  - Under the live switch, an article with a lone independent-clause dash and nothing else is annotated for `em-dash`; an unsettled Title Case heading is annotated for `title-case-heading`.
  - A declared pattern is excluded from the scan for that workspace.
  - The version register changed and the parity-recheck selftest passes with the new pins.
- **Verification:** `enforce-constraints.test.ts` green including the existing pass-shape and time-budget cases; parity harness report written to `docs/analysis/`.

### U6. Article seam order and the shared deadline

- **Goal:** at the article seam the swaps run first, the loop second, both under one clock, and one merged record is written; short pieces get the full filter.
- **Requirements:** R9, R10, R11, R12, R13, R21. Covers AE8, AE11.
- **Dependencies:** U1–U5.
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/content/slop/seam.ts`, `src/lib/content/slop/seam-ceilings.ts`, `src/lib/content/slop/filter.ts`, `src/lib/automation/__tests__/pipeline-slop-filter.test.ts`, `src/lib/content/slop/seam-ceilings.test.ts`, `src/lib/content/slop/seam.test.ts`.
- **Approach:**
  1. Per KTD5, compute the seam deadline once at entry and pass it to both `filterAtSeam` and `enforceConstraints`; the loop's own deadline derivation becomes a fallback for callers that pass none.
  2. Add a per-call `stages` option to `filterText` (`deterministic` | `both`); the article branch passes `deterministic` when `isArticleTextRequest` holds (KTD3), `both` otherwise.
  3. Reorder the article branch: filter (deterministic) → loop on the swapped text → merge the two records under their existing keys.
  4. Every other seam call passes the live config through the switch and keeps `both`.
- **Patterns to follow:** `filterFieldsAtSeam`'s single shared budget across a multi-field artifact; the F14 record-merge note in the spoken branch.
- **Test scenarios:**
  - An article piece under the live switch: the loop receives text with its em dashes already swapped and its heading already sentence-cased; the merged metadata carries both records.
  - A tweet-thread piece at the same seam: the loop declines `not-article-text`, the filter's structural stage runs, and the record shows a rewrite attempted.
  - A loop that consumes the whole shared deadline leaves the filter no time: the filter records `cappedOut` rather than starting a rewrite past the deadline.
  - Covers AE8. A short piece hitting the five-rewrite cap ships with the sixth flagged sentence unchanged and recorded.
  - Covers AE11. A short-piece sentence rewrite that returns the text without `RM2.5 billion` is refused by the fact guard, the original sentence ships, and the refusal is recorded (R21).
  - With the switch off, order and behaviour match today's pipeline test expectations.
- **Verification:** the pipeline slop test drives the seam with fixture payloads for article, thread, carousel and video and asserts records, not source strings; seam-ceilings test proves the residual is spent once.

### U7. The filter-path claim-check re-measurement

- **Goal:** R20's gate holds for both repair paths before the switch flips.
- **Requirements:** R20.
- **Dependencies:** U5, U6.
- **Files:** `scripts/slop-live-claim-check-remeasure.ts` (new), `scripts/eng270-claim-check-remeasure.ts`, `docs/analysis/<date>-slop-live-claim-check-remeasure.md` (new, dated when written), `src/lib/content/slop/claim-check-parity.test.ts`.
- **Approach:**
  1. Per KTD11, reconstruct the live output for each `original-kept` / `clean` run in the pairing set by running the live config and the widened loop offline, with the same corpus and trial count the existing script uses.
  2. Run the claim check on original and reconstructed bodies for three trials; report false-flag and detection per trial and pooled.
  3. Write the analysis doc; point the claim-check-parity test's header comment at it.
- **Execution note:** this unit produces a measurement, not a feature. The stop condition is evaluated here: a false-flag rate more than 6 points above the un-filtered arm, or any detection miss, stops the flip.
- **Patterns to follow:** `reconstructPreEnforcementBody`; `scripts/lib/claim-check-measure.ts`.
- **Test scenarios:**
  - `Test expectation: none -- offline measurement script; its selftest asserts the reconstruction reproduces a known run's stored body when the live config is replaced by the shipped one.`
- **Verification:** the analysis doc exists with per-trial figures and a pass/fail line against R20; the parity test comment names it.

### U8. The Mission Control tile

- **Goal:** the operator sees AI tells per 1,000 words for the trailing 7 days, by output type, with the unsafe-to-fix count beside it.
- **Requirements:** R17, R19.
- **Dependencies:** U1 (record `words`, config name).
- **Files:** `src/lib/mission-control/slop-tells.ts` (new), `src/lib/mission-control/launchpad.ts`, `src/app/mission-control/page.tsx`, `src/components/mission-control/launchpad/SlopTellsTile.tsx` (new), `src/components/mission-control/MissionControlDashboard.tsx`, `src/lib/mission-control/slop-tells.test.ts` (new), `src/components/mission-control/launchpad/SlopTellsTile.test.tsx` (new).
- **Approach:**
  1. Per KTD10, a loader queries runs of live workspaces created in the last 7 days and reads `slop_filter_record` and `constraint_enforcement` from metadata; only live-config records count. The loader returns `{ totals, failed }`; a query error sets `failed` rather than returning zeros.
  2. Aggregate per output type: words, `shippedFired` instances, left-in instances (the `shippedFired` subset with a recorded reason: filter unfiltered or refusals, loop residual), de-duplicated by pattern id per piece; compute per-1,000 with `flagsPerThousandWords`. The pre-edit `fired` count is not used.
  3. Render a tile in the ByTheNumbers shape with the headline rate, a per-type breakdown, the left-in count and a "since <flip date>" label; nothing about individual pieces. When `failed` is set, render a "couldn't load" card in the shape of the dashboard's existing failed-clients card. Placement: the tile joins the by-the-numbers strip at the bottom of the dashboard, not above the client grid, because the dashboard's documented order exists so an account manager reaches the client list without scrolling past stat cards; F4's check is one scroll to the strip.
- **Patterns to follow:** `computeTotals` over live clients only; `ByTheNumbers.tsx` column markup and tokens (`tabular-nums`, `text-muted-foreground`).
- **Test scenarios:**
  - Three runs with live records (two articles, one carousel) produce the expected per-type rates and a pooled rate from `shippedFired`, not `fired`; a fourth run with a shipped-config record is excluded.
  - A record whose `fired` lists three em dashes and whose `shippedFired` lists none contributes zero to the rate.
  - A loader query error renders the "couldn't load" card, never a zero rate.
  - A piece with the same pattern id in both records counts once toward left-in.
  - Zero live records renders the tile with a "no live pieces yet" state, not NaN.
  - A test or onboarding workspace's runs are excluded exactly as the other tiles exclude them.
  - Component: renders rate, breakdown and left-in count with the design tokens; no piece-level detail is rendered (R19).
- **Verification:** tile visible on Mission Control for staff; numbers match a hand query over the same 7 days.

### U9. Flip, measure voice, and hold the rollback

- **Goal:** the switch is on for every workspace in production, the voice test confirms IMPROVING, and rollback is one action.
- **Requirements:** R3, R4, R16.
- **Dependencies:** U1–U8; U7 must have passed.
- **Files:** `scripts/eng272-voice-fidelity-delta.ts`, `docs/analysis/<date>-slop-live-voice-fidelity.md` (new, dated when written), `docs/CONSTRAINT-ENFORCEMENT.md`, `CLAUDE.md` (the "do NOT narrow detectOnly" line gains the live-config exception).
- **Approach:**
  1. Set `SLOP_FILTER_LIVE_ENABLED=true` and `SLOP_FILTER_LIVE_WORKSPACES=*` on production with the Vercel CLI (`printf '%s'`, never `echo`), then redeploy; confirm with one live-workspace run whose record reads `configName: 'live'`.
  2. Change the instrument's `pull` phase so the PRE arm is the writer's original on every post-flip pair: reverse-apply the filter record's recorded swaps (`edits[]`, with offsets and before/after text) onto the loop's stored `originalText` when present, else onto the shipped body. Under KTD5 the loop's `originalText` is already-swapped text, so without this the judge never sees an em-dash, emoji, heading or vocabulary swap, and a swaps-only run yields no pair at all. Add a selftest that a swaps-only run yields a pair whose PRE arm contains the original dash.
  3. When at least 30 post-flip article pairs exist, run the instrument per its runbook (both orders, two rounds, anchor) and write the result doc.
  4. If the branch is not IMPROVING, unset both variables and redeploy (KTD12); record the reading either way.
  5. Update the two docs so the next reader learns the live config exists and how it is switched.
- **Test scenarios:**
  - The instrument's selftest: a run whose record shows two swaps and a loop outcome of `original-kept` yields one pair whose PRE arm is the pre-swap text and whose POST arm is the shipped text.
  - Otherwise operational: proof is the production record and the analysis doc.
- **Verification:** a production run's metadata shows `configName: 'live'` and a merged loop record; the voice-fidelity doc reports q with both rounds; the tile shows a falling rate.

---

## Verification Contract

| Check | Command | Applies to | Done signal |
|---|---|---|---|
| Slop module suite | `npx vitest run src/lib/content/slop` | U1–U6 | green; catalogue count invariant updated once |
| Pipeline seam behaviour | `npx vitest run src/lib/automation/__tests__/pipeline-slop-filter.test.ts` | U3, U4, U6 | fixture-driven cases for article, thread, carousel, video pass |
| Mission Control | `npx vitest run src/lib/mission-control src/components/mission-control` | U8 | green |
| Full suite | `npm run test:run -- --maxWorkers=4` | all | 0 failed (never pipe to `tail`; the exit code is the signal) |
| Types and build | `npx tsc --noEmit && npm run build` | all | clean; build type-checks `scripts/` too |
| Parity recheck selftest | `npx tsx scripts/enforcement-parity-recheck.ts --selftest` | U5 | passes with re-pinned fingerprints |
| Claim-check gate | `npx tsx scripts/eng270-claim-check-remeasure.ts --trials 3 --ceiling 20` and the U7 sibling | U7 | false flags within 6 points, detection unchanged, doc written |
| Voice gate | `npx tsx scripts/eng272-voice-fidelity-delta.ts` phases per runbook | U9 | q ≤ 0.30, anchor caught, kappa ≥ 0.20 |

---

## Definition of Done

- Every unit's verification signal is met and the full suite, types and build are green on the branch.
- With the switch off, a byte-identity test proves every seam's output equals today's; with it on, AE1–AE11 hold in tests.
- U7's re-measurement doc reports the gate held; U9's voice doc reports IMPROVING or the switch was reverted and the reading recorded.
- The Mission Control tile is live for staff and matches a hand query.
- `docs/CONSTRAINT-ENFORCEMENT.md` and `CLAUDE.md` describe the live config and its switch; `CONCEPTS.md`'s Detect-only entry says the filter edits under the live config.
- No abandoned experiment code remains: dead fixtures, unused config variants and commented-out gates are removed before the PR is opened.

---

## Deferred / Open Questions

### From 2026-08-29 review

- **The tile's "since flip date" label has no defined data source** — U8 (the Mission Control tile) (P2, design-lens, confidence 75)

  The label's date is invented by the implementer, because the flip stores no date anywhere the loader can read. A workspace switched off after a complaint and later re-enabled would see a different "since" value depending on whether the date is computed from the earliest live-config record in view (jumps forward on re-enable) or held as a fixed platform constant (does not). Decide which before U8 renders the label.
