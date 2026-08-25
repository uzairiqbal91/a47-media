---
title: Anti-Slop Output Filter - Plan
type: feat
date: 2026-08-03
topic: anti-slop-output-filter
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Anti-Slop Output Filter - Plan

## Goal Capsule

- **Objective.** Strip the mechanical signs of AI writing from every reader-facing output this platform generates, changing surface form only — never content, meaning, voice, or tone.
- **Authority hierarchy.** The Product Contract owns product behavior. A Key Technical Decision owns implementation mechanism within its cited requirements. This plan is a deliberate re-cut of the closed [ENG-126](https://linear.app/a47-media/issue/ENG-126) epic, not a revival: ENG-126 asked whether output *reads as human-written*, a judgement with no reproducible ground truth. This plan asks whether named, documented patterns are *absent*, which a second reader confirms every time.
- **Stop conditions.** Four, and the last two are pre-registered against U1's own measurement — they exist so this plan can be told it failed.
  - Stop if wiring a seam moves the claim check off its calibrated 6% false-flag / 100% detection figures. That is a regression in a shipped gate.
  - Stop if the filter is observed altering a fact, number, quotation, or citation in shipped output. That is a correctness failure, not a tuning question.
  - **Stop if any rule's flags per 1,000 words on the human reference corpus exceeds its flags per 1,000 words on the reader-facing generated cohort (R28).** Length-normalized and per rule, because a per-piece rate saturates — generated text already flags 81.3% of text pieces and 100% of newsletters, a ceiling human copy cannot exceed, so a per-piece comparison could never fire. A rule that fires harder on human writing than on ours is measuring register, not machine authorship, and no tuning fixes an instrument pointed at the wrong thing.
  - **Stop before building U3 if fewer than half of the classified flag *instances* on the reader-facing text cohort are mechanical (R3, R25).** Instances, not patterns: em dashes are 48% of flags and their repair class is per-instance, so a single pattern-level label on that one rule would decide the gate by itself. U1 classifies em dash instances for this reason.
- **Execution profile.** Measurement first, and the measurement is built to be able to fail. U1 produces both the before-figure and the false-positive arm before any transform code is written, and two stop conditions are pre-registered against it. ENG-126 closed because a threshold was agreed in advance; this plan carries the same artifact.
- **Tail ownership.** Three PRs — see Sequencing. Migrations in this repo are hand-run, and this plan needs **one**: a jsonb column on `story_scenes` for the R17 marker, plus a `CREATE OR REPLACE` of the story-block client-write trigger to enumerate it. Every other seam has an existing jsonb column to write into.

**Product Contract preservation:** changed — R7, R8, R9, R14, R15, R17, R18, R20, R21, R24 qualified or restated against research and review findings; R23, R25, R26, R27, R28 added. Every change narrows a requirement to what a mechanism can deliver or adds a bound the review found missing; none weakens a product constraint.

R14's seam list gained the storyboard seam (user-directed) and the runs-pipeline audio branch (review finding — that branch shares U5's insertion point and would otherwise receive the written ruleset). **The volume figure originally given for the storyboard decision was wrong and is corrected here:** the pilot's 562-piece `graphic` cohort decomposes into Carousel 5 (267), Carousel 7 (176), Carousel 10 (101), Quote Card (16), and Single-page carousel (2) — all carousel-spec output the carousel seam already reaches. The by-spec table carries no Infographic row, so the format whose copy is born in the storyboard contributes zero pieces to the frozen sample. The storyboard seam is justified as coverage of a surface the sample never measured, not as a share of measured volume.

---

## Product Contract

### Summary

A post-generation pass over every reader-facing output — pipeline text, carousel slides and captions, graphic storyboard copy, video scripts, and audio/VO scripts — that removes documented mechanical AI tells and nothing else. A deterministic stage edits only the spans its rules matched; a span-scoped rewrite handles one flagged sentence at a time for the rest, guarded so no fact, number, quotation, link, or source footnote can move. It runs where the operator can see and edit the result, and it is measured by two numbers: how many flags survive, and how often the catalogue fires on human-written copy.

### Problem Frame

Today the only defense against AI slop is prompt text. `WRITING_QUALITY_RULES` in `src/lib/ai/text-prompts.ts`, duplicated in `src/lib/ai/audio-prompts.ts`, asks the model not to write it. A paired A/B run 2026-08-03 sliced that block out of the live prompt string and found preference split 6-4 between the arms — a coin flip. Asking does not work.

No style pass runs after generation. Two body-mutating passes do exist at the text seam — an inline-image-placeholder strip, then the Sources footnote append — but nothing inspects the prose itself.

The measured tell rate is 40.2% across 914 pieces, and it varies by an order of magnitude by cohort: carousel and graphic output 15.3%, pipeline text 81.3%, Newsletter 100%, Blog Post Long 100%. That number is a floor rather than a rate, because the scanner that produced it implements 12 patterns against 27 documented ones. Three patterns named as objectionable — rhetorical and trope openers, faux-insight setups, and rule-of-three — are among the ones it has never looked for.

The reason this work is scoped the way it is, rather than the way ENG-126 was, is that ENG-126's own measurements closed it. The deterministic scanner cannot separate publishable output from unpublishable: the best achievable threshold on 20 hand-marked pieces scores 15/20 against 14/20 for always guessing "not publishable," and one piece marked as flawed scored zero flags. Human labels do not reproduce either — byte-identical drafts reshuffled and re-read agreed 6/10 with kappa 0.20, and every disagreement followed reading position. Applying both published editing skills verbatim to eight drafts produced no detectable reader improvement while cutting approved drafts 20.7% against 6.4% for rejected ones, pushing half of them under the format floor.

None of that says the mechanical tells are absent. It says a subjective quality verdict cannot be measured here, and that a whole-draft rewrite damages good writing more than bad. This plan takes the checkable half and discards the unmeasurable one.

### Key Decisions

- **Surface form only.** The filter may change how text is spelled, punctuated, and formatted, and may restate a sentence whose structure is itself the tell. It may not change what the piece says, what it means, or whose voice it is in. (session-settled: user-directed — chosen over any rewrite that could alter how something is said: the House Lens voice is what makes each client unique.) Governs R4, R5, R7, R8, R9.
- **Span-scoped rewrite, never whole-draft.** The structural stage receives one flagged sentence and returns one sentence. (session-settled: user-directed — chosen over a whole-draft humanizer pass: the measured 20.7% over-trim came from rewriting all 350 words at once, and blast radius is the untested variable.) Governs R5, R6, R9.
- **Separate rule sets for written and spoken surfaces.** (session-settled: user-directed — chosen over one ruleset everywhere: em dashes, title case, curly quotes, and boldface reach a reader and not a listener, while vocabulary tells run hottest in the audio cohort.) Governs R15, R16.
- **Runs at generation, visible and editable.** (session-settled: user-directed — chosen over an invisible publish-time pass: what the operator reviews must be what ships, and a publish-time transform would run after the claim check has already graded the body.) Governs R17, R18.
- **Declared house style overrides the ban.** A pattern a House Lens declares as its own is exempt; everything else is stripped. (session-settled: user-directed — chosen over an unconditional ban and over a rate cap: preserves the voice guarantee without a per-client tuning exercise.) Governs R11, R12, R13.
- **The high-legitimate-use patterns are auto-fixed, not merely flagged.** Rule-of-three, often-empty adverbs, and hedging are treated like any other tell, declarable as house style like any other — except hedging inside a compliance disclaimer, which no declaration reaches. (session-settled: user-directed — chosen over detect-and-flag-only: matches the intent to remove the obvious signs rather than report them.) Governs R2, R6, R10, R13.
- **Ship at full aggression; loosen on complaint.** No lens declaration is seeded from client material before launch. (session-settled: user-directed — chosen over deriving each lens's declaration from that client's own human-written reference copy: reveals who genuinely cares, accepting that the voice guarantee helps only clients who notice and speak up.) Governs R12, R27.
- **A dropped figure refuses the rewrite, not only an invented one.** (session-settled: user-directed — chosen over matching the ENG-227 helper's shipped gating policy, which blocks invented numbers and reports dropped ones: a rewrite that quietly loses a figure still passes the claim check, because the surviving text is all the excerpt is asked to support.) Governs R8.
- **The bar is residual flag count, never a reader's preference — and a false-positive rate stands beside it.** (session-settled: user-approved — the residual half was chosen over a human or judge verdict, because pattern presence is a fact a second reader confirms. The false-positive half was added on review: a residual measured with the filter's own catalogue can only confirm the filter's coverage, so a second arm that can come back against the plan is what makes the measurement real.) Governs R20, R21, R28.
- **Adopt the humanizer reference's taxonomy, reject its rewrite philosophy.** Its "personality and soul" prescription — have opinions, use the first person, let some mess in — is excluded outright. (session-settled: user-approved — chosen over adopting the skill wholesale: injecting opinion into a client publisher's copy is precisely the voice change the surface-form-only decision forbids. petergyang/no-ai-slop's minimum-effective-edit discipline supplies the editing posture instead.) Governs R1, R5.
- **The graphic storyboard is a filtered seam, field-targeted.** (session-settled: user-directed — chosen over scoping graphics out and over staging them to a later phase: the reader-facing prose the operator named lives in the storyboard, and no other seam reaches it.) Governs R14, R23.

### Requirements

**Detection catalogue**

- R1. Detection covers the documented catalogue of mechanical AI tells assembled from Wikipedia's "Signs of AI writing", `petergyang/no-ai-slop`, and `blader/humanizer` — 27 patterns, against the 12 the current scanner implements.
- R2. The catalogue includes, at minimum, the 15 patterns the current scanner has never implemented: rhetorical and trope openers, faux-insight setups, colon reveals, dramatic fragmentation, fake-profound kickers, rule-of-three, often-empty adverbs, false ranges, inline-header vertical lists, synonym cycling, excessive hedging, sycophantic tone, chatbot correspondence artifacts, knowledge-cutoff disclaimers, and formulaic "challenges and future prospects" sections.
- R3. Each pattern carries two independent classifications. **Repair class** is `mechanical` (a deterministic edit removes it while preserving meaning) or `structural` (removal requires restating the sentence). **Audience class** is `reader_only` (the tell cannot reach a listener) or `audience_agnostic`. The two axes are orthogonal and neither may be derived from the other.
- R25. A pattern instance whose safe replacement is ambiguous is never guessed at. **It routes to the structural stage when the surrounding sentence is itself flagged, and is otherwise left in place and recorded** — the choice is not the implementer's, because it decides whether 48% of flags cost a model call each or none. Em dashes are the governing case: only a single dash introducing an appositive or fragment has an unambiguous mechanical replacement. Banned vocabulary is classified per word, not per rule — a word is mechanical only when the catalogue carries a context-free replacement for it.

**Transform behavior**

- R4. The deterministic stage edits only the spans its rules matched. Every character outside a matched span is identical before and after.
- R5. The structural stage receives one flagged sentence and its immediate context, and returns one sentence. It never receives or returns the whole piece.
- R6. A structural rewrite replaces the original sentence only when it passes every guard in R7 through R10. On any guard failure the original sentence stands unchanged and the failure is recorded.
- R26. Structural rewrites per piece are capped at a named constant, and the cap multiplied by the per-call timeout fits inside the **smallest residual budget** across every seam in R14 — the seam's wall-clock ceiling *minus the pre-filter work already spent on that path*, because the filter runs after a generation call that has itself consumed most of the ceiling. One cap serves all six, sized by the tightest residual. Ceilings are owned by entry routes, not by the library modules the filter edits; a seam whose path declares none — the agent-video runtime, and the podcast route's detached continuation — carries an explicit in-filter deadline instead. Flagged sentences beyond the cap or past the deadline are left unchanged and recorded exactly as a guard refusal is.

**Safety guarantees**

- R7. Neither stage edits a protected region: verbatim quotations, block quotes, source and outlet names, URLs and link targets, code blocks and inline code, SSML and production markup, the Sources footnote, and compliance disclaimers.
- R8. A transform's output invents no number, quantity, or date the input did not carry, drops none that it did, and introduces no URL, bare domain, or link target absent from the input. Proper-noun and citation drift is recorded, not gated — the available entity matcher misses sentence-initial capitals, which is exactly what a re-opened sentence produces.
- R9. The length floor is three-part, and the third part is what bounds composition. A deterministic edit may shorten a piece only by the characters its matched spans occupied. A structural rewrite may not return a sentence below **0.7 of the original sentence's characters**. On a surface with a hard character cap the same guard runs in the other direction: a rewrite that would push a capped field past its ceiling is refused rather than lengthened into a truncation. And after every rewrite has run, the piece may not be below **0.9 of the pre-filter body's characters** — without this a piece at the R26 cap can lose cap-many sentence fragments with every per-sentence guard green, which is the composed version of the shrinkage this plan exists to prevent. The deterministic allowance never applies to a structural rewrite, whose match spans the whole sentence by definition.
- R10. Hedging is never removed from inside a compliance disclaimer. This exemption is unconditional and is not a House Lens setting.
- R24. A guard refusal is final: **no input to any filter function can change a guard's verdict on a given span.** This is behavioral, not lexical — a rule forbidding a parameter *named* like an override is satisfied by one named `relaxFloor` or `trustedCaller`, which is the vacuous-guard shape this repo has shipped before. The refused span keeps its original text.

**House Lens interaction**

- R11. A House Lens may declare a pattern as its own house style, recorded on that workspace's approved editorial guideline version rather than on the lens payload (KTD7). A declared pattern is exempt from both stages for that client's output.
- R12. A House Lens that declares nothing receives the full ruleset at full strength.
- R13. Every pattern in the catalogue is declarable, except those governed by R10.
- R27. An operator can disable the filter entirely for one workspace, taking effect on the next generation and requiring no approval cycle. The per-pattern declaration in R11 is the durable follow-up, not the first response.

**Surface coverage**

- R14. The filter applies at six generation seams: the runs pipeline text branch, the runs pipeline audio branch, the carousel branch, the graphic storyboard, Story Studio and agent-video scripts, and reels voiceover plus podcast scripts.
- R15. Written surfaces receive every pattern. Spoken surfaces receive only patterns whose audience class is `audience_agnostic`.
- R16. A rule whose tell cannot reach the audience of a given surface is absent from that surface's rule set, not present-and-skipped.
- R23. At the storyboard seam the filter reads only reader-facing fields — the graphic caption, and each slide or section's headline and body text. Editorial and production direction in the same artifact is never read and never written.

**Placement and operator experience**

- R17. The filter runs after the model returns and before the output is persisted, and before every gate that judges the body. It refuses to run on anything it has already filtered, proved by a filtered-at marker the filter itself writes onto the persisted artifact at every seam. The marker is the mechanism; the structural Sources marker is an additional text-seam-only check, and is not the proof — the footnote is appended on the text path alone, so five of the six seams would otherwise have no re-entry evidence at all.
- R18. The operator sees the filtered text, and any edit they make afterwards survives because nothing runs after them. Podcast scripts are the exception: that path runs unattended to speech synthesis, so the filter applies there with no review step.
- R19. Each piece carries a record of what the filter changed: which patterns fired, which spans moved, which rewrites a guard refused, and which flagged sentences the R26 cap left unfiltered. The record is advisory telemetry and is never read as evidence by a gate, a guard, or the R17 precondition.

**Measurement**

- R20. The expanded catalogue re-runs against the frozen 914-piece sample from `docs/solutions/code-quality/slop-pilot-2026-08.md` before any seam is wired, producing the before-figure **and each rule's flags per 1,000 words on the reader-facing generated cohort** — the generated-side comparator the first stop condition needs, which a per-piece tell rate cannot supply.
- R21. The residual figure is produced by applying the shipped filter module to each frozen-sample body offline and re-scoring it, not by re-scanning unfiltered rows. It is reported per reader-facing cohort, never as one blended absolute, and reported alongside R28's false-positive rate.
- R22. Wiring a seam must not move the claim check off its calibrated 6% false-flag / 100% detection figures.
- R28. A false-positive arm runs the same catalogue over a human-written client reference corpus and records each rule's flags per 1,000 words. **A rule firing above 8 flags per 1,000 words on that corpus ships detect-and-record only, never auto-fix.** The corpus is **client-published articles** fetched from each workspace's connected WordPress site or verified website URL, dated before that workspace's first generated piece, with a floor of 40 pieces across at least 5 workspaces. It is not the brand-kit or visual-system evidence: that store holds images, colours and fonts, and its only prose is scraped social copy its own migration marks untrusted. Below the floor the arm reports no rate and every rule ships detect-and-record only.

### Key Flows

- F1. Written piece through the pipeline
  - **Trigger:** The model returns a newsletter, blog post, LinkedIn post, tweet thread, carousel slide set, or caption.
  - **Steps:** Scan against the full written ruleset, minus anything this client's guideline declares. Apply deterministic edits to matched spans. Rewrite each structurally-flagged sentence individually, up to the R26 cap. Run guards on every change. Persist the result with its change record.
  - **Outcome:** The operator opens a piece already clean, and reviews the exact text that will ship.
  - **Covered by:** R4, R5, R14, R15, R17, R18, R19, R26

- F2. Spoken script
  - **Trigger:** The model returns a video script, reels voiceover, podcast script, or audio short.
  - **Steps:** Build the rule set from `audience_agnostic` patterns only, so no reader-only rule is present to fire. Apply as for written surfaces.
  - **Outcome:** Nothing a listener would notice is changed by a rule aimed at a reader, and the markup those scripts carry is not mistaken for prose.
  - **Covered by:** R7, R15, R16

- F3. Graphic storyboard
  - **Trigger:** The model returns a storyboard whose graphic structure carries the caption and on-image copy.
  - **Steps:** Read only the reader-facing fields, before the storyboard artifact is persisted. Filter each as written prose. Write each back to its own field. Leave every direction field untouched and unread.
  - **Outcome:** The Instagram caption and the words rendered onto the graphic are both filtered, because both derive from the persisted artifact.
  - **Covered by:** R14, R23

- F4. A guard refuses a rewrite
  - **Trigger:** A structural rewrite invents or drops a figure, introduces a link, crosses into a protected region, or comes back below the R9 fraction.
  - **Steps:** Discard the rewrite. Leave the original sentence in place. Record the refusal against the piece.
  - **Outcome:** The tell survives in the output, visibly, rather than a fact or a voice being altered to remove it.
  - **Covered by:** R6, R7, R8, R9, R19, R24

- F5. A masthead reacts
  - **Trigger:** A client says their output no longer sounds like them.
  - **Steps:** The operator disables the filter for that workspace immediately (R27). Diagnosis against the change record and a durable per-pattern declaration on the approved guideline follow (R11).
  - **Outcome:** The voice complaint is answered in one action, not after an approval cycle.
  - **Covered by:** R11, R13, R27

### Acceptance Examples

- AE1. **Covers R7.** Given a newsletter quoting a minister verbatim, and the quotation contains an em dash, when the filter runs, then the em dash inside the quotation is unchanged and em dashes in the surrounding prose are handled per R25.
- AE2. **Covers R8, R6.** Given a sentence reading "It's not just a RM10bn cut, it's a signal," when the structural stage returns a rewrite containing "RM15bn," then the rewrite is discarded, the original sentence stands, and the refusal is recorded.
- AE3. **Covers R9.** Given an approved 340-word draft, when the deterministic stage runs, then the output is not shorter, in characters, than the input less the characters the matched spans occupied.
- AE4. **Covers R10, R13.** Given a regulated workspace's piece whose compliance disclaimer reads "past performance may not be indicative of future results," when the hedging rule fires, then the disclaimer is untouched — and it stays untouched even if that client's guideline declares nothing.
- AE5. **Covers R7, R16.** Given an audio script containing SSML markup and a Title Case production heading, when the filter runs, then the title-case rule is absent from the spoken rule set entirely and the markup is inside a protected range.
- AE6. **Covers R11, R12.** Given two clients, one whose approved guideline declares em dashes as house style and one whose declares nothing, when both receive the same generated piece, then the first keeps its em dashes and the second has only those R25 left standing.
- AE7. **Covers R18.** Given an operator who types an em dash into a filtered draft, when the piece publishes, then the em dash is present in the published output.
- AE8. **Covers R4.** Given a piece with one banned vocabulary word carrying a context-free replacement and no other tells, when the filter runs, then exactly that word's span differs between input and output and every other byte is identical.
- AE9. **Covers R25.** Given the sentence "The budget passed — the clinics had already closed," where the dash joins two independent clauses **and the sentence is itself flagged**, when the em dash rule fires, then no comma is substituted and the instance routes to the structural stage.
- AE18. **Covers R25.** Given the same dash in a sentence carrying **no other flag**, when the em dash rule fires, then the instance is left in place and recorded, and no model call is made.
- AE10. **Covers R23.** Given a storyboard whose pacing notes contain the word "delve" and whose slide headline also contains it, when the filter runs, then the headline is edited and the pacing notes are byte-identical.
- AE11. **Covers R24.** Given a span that fails a guard, when the guard is called with every combination of every option its signature accepts, then it refuses in all of them.
- AE12. **Covers R17.** Given a persisted artifact at any of the six seams already carrying a filtered-at marker, when the filter is invoked on it a second time, then it refuses to run and the body is byte-identical — including at the carousel, storyboard and script seams, which never receive a Sources footnote.
- AE13. **Covers R26.** Given a piece with more flagged sentences than the cap, when the filter runs, then exactly cap-many model calls are issued and every sentence beyond the cap is unchanged and recorded.
- AE14. **Covers R9.** Given a structural rewrite that returns a sentence below 0.7 of the original's characters, when the guard runs, then the rewrite is refused even though the matched span covered the whole sentence.
- AE17. **Covers R9.** Given a piece at the R26 cap where every individual rewrite clears 0.7, when their combined effect would take the body below 0.9 of its pre-filter characters, then the rewrites that breach the piece floor are refused and recorded.
- AE15. **Covers R27.** Given a workspace with the filter disabled, when a piece generates, then no rule fires and the piece is byte-identical to the model's output.
- AE16. **Covers R28.** Given a rule whose flag rate on human-written client copy exceeds the pre-registered threshold, when the filter ships, then that rule records instances and edits nothing.

### Success Criteria

- Two numbers, reported together. **Residual flag count** per reader-facing cohort, produced per R21 by filtering the frozen sample offline. **False-positive rate** per rule on human-written client copy, produced per R28. Neither alone is the bar: the residual measures the filter's coverage of its own catalogue and cannot come back against the plan; the false-positive arm can.
- Zero guard violations in the shipped path: no altered number, no injected link, no edited quotation, no piece below its floor.
- The claim check's calibrated figures are unchanged after each seam is wired (R22).
- No success criterion is a human or model judgement about whether output reads as AI-written. That instrument was measured and does not reproduce.

### Scope Boundaries

**Deferred**

- Seeding each House Lens's style declaration from that client's own human-written reference copy. R28's false-positive arm reads that corpus to measure the catalogue, but does not write declarations from it.
- Any publish-time detection pass. The filter runs once, at generation.
- The lens payload type mismatch. All three lens-loading generation functions in `src/lib/automation/pipeline.ts` pass a nested lens payload to a renderer typed for a flat six-string shape, and the column's loose type hides it. If it is live, every lens section renders as undefined and the House Lens never reaches the writer. U1 records whether it is live; fixing it is not this plan's diff.

**Outside this work's identity**

- The "subtle" defect — hollow insight, flat rhythm, absent point of view. ENG-126 established there is no reproducible instrument for it at the quality level this platform's output occupies. Shipping this plan will not improve it, and no requirement here claims otherwise. What ships is "documented tells are absent," not "output is better."
- Adding voice, personality, opinion, or first-person perspective to generated copy. This is the half of the `blader/humanizer` reference the taxonomy-not-philosophy decision rejects.
- Changing the generation prompts. The A/B established the prohibition list in `WRITING_QUALITY_RULES` does not affect output; this plan neither relies on it nor removes it.
- Any human-in-the-loop approval step for the filter itself. It is automatic and its refusals are recorded, not queued.

### Outstanding Questions

Nothing blocks implementation. All open items resolve during the work.

**Deferred to implementation**

- OQ1. The repair and audience class of each of the 27 patterns (R3), and the per-word split within banned vocabulary (R25). U1 produces both; the second stop condition is pre-registered against the first.
- OQ3. Whether the guideline-payload key for a style declaration names a rate or only names the pattern. Em dashes need a rate; most patterns are present-or-absent.
- OQ5. Which model serves the span rewriter, and the value of the R26 cap. U3 sets both together — the cap is a function of the model's per-call latency and the smallest residual budget across R14's six seams.
- OQ7. Whether carousel slide copy and its caption are filtered as one unit or separately.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **No new dependency: compose `marked`'s lexer with the compliance scanner's flag shape.** `marked@^17.0.6` is already a production dependency and ENG-227's fact diff already uses its lexer. `src/lib/compliance/check.ts` already defines `ComplianceFlag` carrying `start`/`end` offsets and a scan loop with a zero-width-match guard. Together these supply everything the deterministic stage needs. (Chosen over `textlint`, which fits the requirements well but configures per linter instance — and R11 makes the rule set differ per client, so every call would construct a linter.) Covers R1, R4.
- KTD2. **One shared transform module, consumed by every seam and by the measurement harness.** No seam gets its own copy of a rule, a threshold, or a literal. (The repo has a worked failure of the opposite: an identical regex, threshold, and literal copied to three call sites.) This makes the residual figure a coverage measurement rather than an outcome measurement, which is why R28's independent arm exists. Covers R14, R20, R21.
- KTD3. **Mask, then scan, then splice — with two invariants stated, because the safety argument rests on them.** Lex the markdown once, compute the character ranges of every protected region, mask those ranges, run the offset-carrying rules over the masked string, and splice accepted edits back into the *original* string by offset. **Masking is length-preserving** — a shorter placeholder shifts every downstream offset and writes edits into the wrong characters. **The fill is a character no catalogue rule can match, and any match whose range intersects a protected range is discarded rather than spliced** — otherwise masking fuses two prose fragments into a false match whose splice overwrites the protected text. (Chosen over per-rule parent-type checks, which every rule must then remember to do. Block quotes are the trap: their text nodes look exactly like prose.) Covers R4, R7.
- KTD4. **The em dash rule classifies before it replaces, and refuses the ambiguous cases.** Only a single dash introducing an appositive or fragment gets a mechanical comma. A dash joining two independent clauses, a paired dash whose enclosed span already contains a comma, and a dash standing in for a colon all route to the structural stage or stay put. (There is no published programmatic heuristic; the editorial rules are convergent and a naive comma substitution produces a comma splice, which is a grammar change, not a surface change.) Covers R25.
- KTD5. **Insert at the text seam between the existing placeholder strip and the Sources footnote append, gated on format.** Both passes already run there and the ordering comment between them documents why. Filtering before the footnote exists means R7's footnote clause has nothing to protect at that seam. **The insertion point sits after the format fork, so audio-branch bodies flow through it too** — the insert is gated so the text branch gets the written rule set and the audio branch gets the spoken one. Covers R7, R14, R15, R17.
- KTD6. **Both the change record and the R17 marker are located per seam, and neither is trusted on read.** `runs.metadata` for the pipeline text, audio, carousel, and storyboard seams, **and for agent-video, which does write a `runs` row**; `podcast_episodes.script_json` and the reel row for two of the remaining script seams; a new jsonb column on `story_scenes` for the third, which has none — that is this plan's one migration. **The marker is no more trustworthy than the record**: `content_outputs` and `runs` are both client-writable under their `*_update_own` policies, so a forged marker's only effect is a skipped filter pass. That is an accepted degradation, not a trusted control — the marker bounds *our* re-entry, not an adversary's. Covers R17, R19. **`runs.metadata` is client-writable under the `runs_update_own` RLS policy** — the pipeline already clamps everything it reads back from that column — so the record is advisory telemetry that no gate, guard, or R17 precondition may read as evidence. Covers R19.
- KTD7. **The style declaration lives on the editorial guideline version payload, and U4 brings its own loader.** That surface already carries an approval workflow, which makes declaring a house style an approved act rather than a config edit. **No generation seam reads the guideline today**, and the one existing loader selects rendered markdown only and cannot carry a structured declaration — so U4 adds a payload-reading loader and each seam gains a query. Covers R11, R12, R13.
- KTD8. **Gate on dropped numbers by policy, not by changing the helper.** `factDiff` already returns dropped and invented separately. This caller enforces both; the selection-rewrite route continues to enforce invented only. The `CONCEPTS.md` **Fact diff** entry is now committed on main and asserts only the invented direction is worth blocking on — amend it in this change to scope that claim to operator-initiated transforms, with the reason recorded, rather than diverging from committed vocabulary in silence. (session-settled: user-directed — inherits the dropped-figure Key Decision, which governs R8.) Covers R8.
- KTD9. **No override, and the ENG-227 override rationale does not transfer.** That route's escape hatch is justified on the grounds that every caller is a human at the keyboard. This filter runs inside generation with nobody watching the sentence. Because the filter is a library and not a route, R24 is enforced at the type boundary — no exported signature accepts an override, no result type carries one — not by inspecting a request. Covers R24.
- KTD10. **The span rewriter uses a nonce-suffixed tag built at the call site, and registers its base tag in the strip list.** `src/lib/ai/prompt-safety.ts` exports `sanitizeForPrompt` and `wrapUserContent`; the nonce itself is built at the call site, as `grounded-judge.ts` does with `randomBytes`. That module's own documentation requires both halves — the nonce, and the base tag name registered in `STRIPPED_TAG_NAMES` — because either alone fails when the other drifts. The flagged sentence is model-authored and, on the pasted-URL path, externally influenced. Covers R5, R7.
- KTD11. **The rule set and the R26 cap are injectable configuration, shaped like the claim-check config.** A named config object where each variant is reproducible from its recorded name; production passes nothing and gets the shipped set. A sweep whose configurations come from hand-editing the module is unrepeatable. Covers R1, R15, R20, R26.
- KTD12. **The guards compare the original span, never the sanitised copy.** `wrapUserContent` calls `sanitizeForPrompt`, which truncates, strips tags, collapses whitespace, and trims — so the string the model sees is not the string the splice replaces. The fact diff and the length floor run against the original. A span whose sanitised form differs from the original is refused and recorded rather than spliced. This is the operand-parity rule ENG-170 established for the writer and the claim check. Covers R8, R9.
- KTD13. **Every guard gets a negative control that deletes exactly one thing.** These guards exist to do nothing most of the time, which is the population a normal test pass cannot see. Two sweeps: delete the guarded behavior and confirm red; then walk the diff's defensive lines and name the test covering each. A prior control in this repo deleted a gate *and* its now-unused import — the test went red, the guard looked proven, and the real bypass was live. Covers R7, R8, R9, R24, R26.
- KTD14. **The length floor is proved by response, not by its own formula.** Assert that a 4× input buys roughly a 4× floor by passing the input as an argument, and assert the external bound against an independently named constant. Asserting the floor equals the formula that computed it is the tautology this repo has already shipped once. Covers R9.

### High-Level Technical Design

Stage composition and the guard fallback:

```mermaid
flowchart TB
  A[Model returns draft] --> A2{Already filtered?<br/>filtered-at marker}
  A2 -->|yes| A3[Refuse to run]
  A2 -->|no| B[Lex markdown, compute protected ranges]
  B --> C[Mask, length-preserving, unmatchable fill]
  C --> D[Run offset-carrying rules over masked text]
  D --> E{Repair class}
  E -->|mechanical, unambiguous| F[Deterministic span edit]
  E -->|mechanical, ambiguous| G[Route to structural, or leave and record]
  E -->|structural| H{Under R26 cap?}
  G --> H
  H -->|no| K2[Leave and record]
  H -->|yes| I[Rewrite one flagged sentence]
  F --> J[Guards vs ORIGINAL span:<br/>protected-range intersect, fact diff,<br/>link check, three-part floor]
  I --> J
  J -->|pass| L[Splice into original by offset]
  J -->|fail| K[Keep original span, record refusal]
  L --> M[Persist + change record]
  K --> M
  K2 --> M
  M --> N[Operator reviews] --> O[Claim check] --> P[Publish]
```

Why masking rather than AST visiting — the protected set is computed once and no rule can forget it:

```mermaid
flowchart LR
  A["original markdown<br/>(authoritative string)"] --> B[lexer]
  B --> C["protected ranges:<br/>code, blockquote, link targets,<br/>quotations, outlet names,<br/>SSML, footnote, disclaimer"]
  A --> D["masked copy<br/>same length, unmatchable fill"]
  C --> D
  D --> E["rules see prose only<br/>→ offsets"]
  E --> F["discard any match<br/>intersecting a protected range"]
  F --> G["splice by offset<br/>into ORIGINAL"]
  A --> G
  G --> H[filtered markdown]
```

Unit sequencing across three PRs — the baseline and its stop conditions land before any transform ships, and nothing in PR 1 depends on an external PR:

```mermaid
flowchart TB
  subgraph PR1["PR 1 — measurement, no external dependency"]
    U1[U1 catalogue + classification + baseline]
    U10[U10 human corpus + false-positive arm]
    U4[U4 style declaration + loader]
    U1 --> U10
    U1 --> U4
  end
  subgraph PR2["PR 2 — transforms, gated on PR 1's stop conditions"]
    U2[U2 deterministic stage + guards]
    U3[U3 structural stage + rewrite cap]
    U2 --> U3
  end
  subgraph PR3["PR 3 — seams"]
    U5[U5 text + audio seams]
    U9[U9 change record]
    U6[U6 carousel seam]
    U7[U7 storyboard seam]
    U8[U8 script seams]
    U5 --> U9
    U5 --> U6
    U5 --> U7
    U5 --> U8
  end
  U1 --> U2
  U4 --> U5
  U3 --> U5
```

### Assumptions

- The fact diff fails in **both** directions on this platform's copy, and only one of them is safe. Unfolded non-English scale words (`juta`, `lakh`, `crore`) produce a false *refusal*, which keeps the original sentence — fail-safe. Non-Latin numerals produce a false *negative*: Arabic-Indic digits are invisible to an ASCII extractor, so a figure written in them can change with the guard silent. That direction is not fail-safe and cannot be fixed here. U3 measures the refusal rate; the miss has no measurement, which is why R8 is documented as an early warning rather than a guarantee.
- A fact-diff **outage** is not a fact-diff **refusal**. The helper degrades a lexer failure to raw-text extraction rather than throwing, and its own callers wrap it. This filter treats a throw the same way it treats a refusal — keep the original span, record it — because refusing to filter is always available and silently filtering unchecked is not.
- The before-text this filter hands the diff is the model's own output, held in memory by the filter itself. The helper's documented caveat that the before-text is the caller's claim — which bounds the selection-rewrite route, where an operator supplies it — does not apply here. This caller controls both sides of the comparison.
- The eight-draft humanizer trial reported zero numbers dropped, zero invented, and zero entities introduced. Only the number columns are usable evidence here. The entity matcher behind that row misses sentence-initial capitals entirely, which is why R8 records rather than gates proper nouns. n=8 bounds nothing, and it measured whole-draft rewrites.
- The compliance disclaimer is injected at submit, not at generation, so R7's disclaimer clause guards nothing at the seams this plan wires. It is kept because for graphics the disclaimer is composed inline into the caption string, where a post-submit re-run would break the publish check outright. It is **not** R17's re-entry proof — it cannot be, since it is absent at generation; the filtered-at marker is.
- `enforceTextLimits` does not exist in this codebase despite being named in the project instructions. R9's floor has no existing mechanism to build on.
- Prod currently has zero regulated workspaces, so AE4 is not smoke-testable by clicking. It must be proved by test.
- A rewrite that keeps every figure, stays inside its floor, and touches no protected region can still swap a specific clause for a flat equivalent. It passes every guard and lowers the residual count. Nothing in this plan detects that, and the R28 arm does not reach it either. It is an accepted exposure, named here because the guard set otherwise reads as complete.
- U1's baseline needs `SUPABASE_SERVICE_ROLE_KEY` against production to resolve the frozen id list, which stores ids and no text. `scripts/slop-pilot.ts` already does this, so the pattern is repo-normal.

### Risks and Dependencies

- **The residual number cannot come back against the plan.** The harness imports the module the filter runs, so it measures coverage of the filter's own catalogue. R28's false-positive arm and the two pre-registered stop conditions exist because of this; without them the measurement would be decorative. Treat the residual as a completeness check and the false-positive rate as the finding.
- **The fact diff's misses are documented, and two of them land on this platform's copy.** `factDiff` is on main and exposes dropped and invented numbers separately, as R8 needs. But its header enumerates known false-negative classes, and one is fatal-shaped here: **non-Latin numerals are invisible to extraction entirely** — the extractor is ASCII `\d`, and the Gulf copy this newsroom publishes can carry Arabic-Indic digits. A figure written in them can change with the guard reporting nothing. Word forms above ninety-nine parse as two figures rather than one, which produces false positives in the invented direction. Neither is fixable in this plan; both are reasons R8 is an early warning and the publish-time claim check remains the gate that judges a body against its sources.
- **The false-positive rate on Malay and Gulf copy is unknown and structurally likely.** The catalogue is built from English-Wikipedia editing norms and two US-authored skills — the same class of instrument Liang et al. measured at a 61.3% false-positive rate on non-native English writers. Here a flag produces an edit, not a report, and no declaration is seeded before launch. R28 measures this before any rule auto-fixes.
- **The em dash reclassification moves cost that has not been sized.** Em dashes are 48% of all flags, and R25 sends an unknown share of them to a model call. The second stop condition is pre-registered against U1's classification for exactly this reason.
- **The filter runs upstream of a calibrated gate.** Any seam that changes the body changes the distribution the claim check was calibrated against. R22 makes re-measurement a per-seam gate.
- **Six seams, one rule module, and no compile-time link between them.** Nothing stops a seventh generation path being added later without the filter. U5's module-graph test bounds which modules may import the filter; it does not catch a new seam that imports nothing.

### Sequencing

Three PRs.

**PR 1 — U1, U4, U10.** The catalogue and its classification, the two-mode baseline script, the human reference corpus and its false-positive arm, and the style-declaration surface. **This is the only genuinely dependency-free work**, and it is where the two pre-registered stop conditions are evaluated: if either fires, the work ends here having cost one PR.

**PR 2 — U2, U3.** Both transform stages, the rewrite cap, and the `CONCEPTS.md` amendment. Both stages need the fact-diff guard — the deterministic stage too, because the false-ranges rule edits numeric text — and it is on main as of PR #498. This PR stays separate from PR 1 because the stop conditions must be evaluated before either stage is built, not because of an external dependency.

**PR 3 — U5 through U9.** The six seams and the change record, plus the one hand-run migration. U9's record module and its pipeline-seam pairings land with U5, and its four script-seam pairings with U8, so no seam ships without a record of what it changed.

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Catalogue, classification, baseline script | `src/lib/content/slop/`, `scripts/slop-baseline.ts` | — |
| U10 | Human reference corpus and false-positive arm | `scripts/corpus/`, `scripts/slop-baseline.ts` | U1 |
| U4 | Style declaration and loader | `src/lib/content/slop/`, guideline payload | U1 |
| U2 | Deterministic stage, masking, guards | `src/lib/content/slop/` | U1 |
| U3 | Structural stage, rewrite cap | `src/lib/content/slop/`, `CONCEPTS.md` | U2 |
| U5 | Text and audio seams, re-entry marker | `src/lib/automation/pipeline.ts` | U3, U4 |
| U6 | Carousel seam | `src/lib/automation/pipeline.ts` | U5 |
| U7 | Storyboard seam | `src/lib/automation/pipeline.ts` | U5 |
| U8 | Script seams | Story Studio, agent-video, reels, podcasts | U5 |
| U9 | Change record | per-seam rows | U5, U8 |

### U1. Catalogue, classification, and the baseline script

- **Goal:** Express all 27 patterns as offset-carrying rules in one module, classify each on both axes, and produce the before-figure and the residual.
- **Requirements:** R1, R2, R3, R20, R21, R25; KTD1, KTD2, KTD11. Resolves OQ1.
- **Dependencies:** none.
- **Files:** `src/lib/content/slop/rules.ts`, `src/lib/content/slop/rules.test.ts`, `src/lib/content/slop/catalogue.ts`, `src/lib/content/slop/catalogue.test.ts`, `src/lib/content/slop/__fixtures__/classification.json`, `scripts/slop-baseline.ts`, `scripts/slop-pilot.ts`.
- **Approach:**
  1. **Move**, not copy, the 12 existing rules out of `scripts/slop-pilot.ts` into the shared module, converting them to the offset-carrying flag shape and keeping the zero-width-match guard. Re-point that script at the module and delete its inline rule table, so KTD2 holds from the first commit rather than being violated by the port.
  2. Add the 15 uncovered patterns from R2. Classify every entry on both axes per R3, split banned vocabulary per word per R25, and **classify em dash instances over the frozen sample** — the second stop condition is evaluated against instance counts, and em dashes are 48% of flags with a per-instance repair class, so a pattern-level label on that one rule would decide the gate alone.
  3. Shape the catalogue as injectable config per KTD11.
  4. Give the baseline script two modes: a **scan** mode producing the before-figure over the frozen sample, and a **filtered** mode that applies the shipped filter to each body offline and re-scores it, producing the residual per R21. The filtered mode is what the after-number comes from; re-scanning unfiltered rows returns the same number forever.
  5. Record whether the lens payload actually reaches the writer, so the deferred item and KTD7's second justification cite a fact rather than a conditional.
- **Execution note:** Audit the instrument before reading its output. A harness that mirrors production inherits production's bug and returns a plausible number instead of failing.
- **Patterns to follow:** the flag shape and scan loop in `src/lib/compliance/check.ts`; the named-config convention in `src/lib/content/claim-check-config.ts`.
- **Test scenarios:**
  - A rule matching twice in one string reports two disjoint ranges, and each range slices back to the matched text.
  - A zero-width-capable pattern terminates rather than looping.
  - Every catalogue entry carries both a repair class and an audience class; two separate completeness assertions fail if either is omitted.
  - A checked-in fixture lists all 27 pattern ids with both classifications and is asserted whole. An existence test proving the axes *can* differ is satisfied by hand-placing two entries and copying the repair class onto the other 25 — and over-labelling everything `audience_agnostic` is the direction that leaks a reader-only rule onto an audio script, which is the collision this axis exists to fix.
  - Em dashes classify `reader_only` regardless of repair class — the ported harness typed them `structural` on a single-axis scheme, which would place them in the spoken set.
  - The catalogue's pattern count and ids match a checked-in expected set, so adding a rule without updating the baseline is a red test.
  - `scripts/slop-pilot.ts` contains no inline rule table after the move — asserted structurally, not by eye.
  - The baseline script and the filter resolve to the same rule module — assert on the imported identity, not on a copied literal.
  - Filtered mode over a body with one known flag returns a residual one lower than scan mode over the same body.
- **Verification:** The baseline report exists and states, separately: the before-figure per cohort, **each rule's flags per 1,000 words on the reader-facing generated cohort** (the comparator U10's stop condition reads), the residual per cohort from filtered mode, and the repair-class split over classified flag instances. Both absolutes are labeled floors. Audio and video rows are excluded from any reader-facing claim, because those rows store markup and direction rather than prose. The second stop condition is evaluated against this report; the first needs U10.

### U10. Human reference corpus and the false-positive arm

- **Goal:** Build a corpus of client prose this platform did not write, and measure what the catalogue does to it.
- **Requirements:** R28.
- **Dependencies:** U1.
- **Files:** `scripts/corpus/build-human-reference.ts`, `scripts/corpus/human-reference.json`, `scripts/slop-baseline.ts`.
- **Approach:** Fetch client-published articles from each workspace's connected WordPress site or verified website URL through the repo's SSRF-guarded fetch with a byte budget, keep only pieces dated before that workspace's first generated output, and snapshot the result to a committed fixture so the corpus cannot drift under a number someone has already read. Report each rule's flags per 1,000 words against it. This is offline data assembly with a production credential and an editorial dating judgement — separated from U1 so the catalogue and baseline are not gated on it.
- **Execution note:** Build the corpus before reading any rate from it. A corpus assembled after a disappointing number is a corpus selected for the number.
- **Test scenarios:**
  - A fetch is refused for a private-IP or non-allowlisted host.
  - A piece dated after the workspace's first generated output is excluded.
  - The floor is enforced: below 40 pieces across 5 workspaces the arm reports no rate, and every rule is marked detect-and-record-only.
  - Re-running the build against the committed fixture is byte-identical — the snapshot is authoritative, not the live fetch.
  - Flags-per-1,000-words is length-normalized: doubling a piece's length with unflagged prose halves its rate.
- **Verification:** The corpus fixture is committed, meets its floor or records that it does not, and each rule's rate is reported. **The first pre-registered stop condition is evaluated against this report before U2 or U3 begins.**

### U2. Deterministic stage: mask, scan, splice, guard

- **Goal:** Apply mechanical rules to a markdown string, editing only matched spans, leaving every other byte identical, and refusing any edit that would move a figure or cross a protected range.
- **Requirements:** R4, R7, R8, R9, R25; KTD3, KTD4, KTD13, KTD14.
- **Dependencies:** U1. The fact diff landed on main with ENG-227 (PR #498, merged 2026-08-04), so the deterministic stage's guard has its helper — it needs one because the false-ranges rule edits numeric text.
- **Files:** `src/lib/content/slop/protected-ranges.ts`, `src/lib/content/slop/protected-ranges.test.ts`, `src/lib/content/slop/deterministic.ts`, `src/lib/content/slop/deterministic.test.ts`, `src/lib/content/slop/em-dash.ts`, `src/lib/content/slop/em-dash.test.ts`, `src/lib/content/slop/guards.ts`, `src/lib/content/slop/guards.test.ts`.
- **Approach:**
  1. Compute protected ranges for every region R7 names: code blocks, inline code, block quotes, link targets, verbatim quotations, source and outlet names, SSML and production markup, the structural Sources marker, and the compliance disclaimer block.
  2. Mask length-preservingly with an unmatchable fill, run rules, discard any match intersecting a protected range, splice accepted edits into the original by offset (KTD3).
  3. Build the guards here, not in U3 — the deterministic stage needs them too, because R2's false-ranges rule edits numeric text.
  4. Implement em dash classification per KTD4 as its own module.
- **Execution note:** Test-first on the byte-identity property and on the two KTD3 invariants. They are the requirements most easily satisfied by accident and most quietly broken.
- **Patterns to follow:** `STRUCTURAL_SOURCES_MARKER` and `hasStructuredSourcesBlock` in `src/lib/content/sources.ts` — the bare `hasSourcesBlock` beside them carries a docstring warning it is unsafe as a guard, because it matched `🔗 Sources: link in bio` in model prose and silently suppressed real citations. `COMPLIANCE_DISCLAIMER_KEY` and `extractDisclaimerBlock` in `src/lib/compliance/disclaimers.ts` for the disclaimer range.
- **Test scenarios:**
  - A banned word inside a fenced code block is not edited; the same word in the surrounding paragraph is.
  - A banned word inside a block quote is not edited. (Block quote text nodes are indistinguishable from prose to a naive visitor.)
  - An em dash inside an inline verbatim quotation is unedited while the same dash in surrounding prose is handled.
  - A rule-matching word inside an outlet name is unedited.
  - A word matching a rule inside a link's URL is not edited; the same word in the link text is.
  - A piece whose body innocently contains the string `Sources:` mid-sentence is filtered normally, and its real structural footnote is protected.
  - A hedging word inside a compliance disclaimer block is unedited.
  - **Masking is length-preserving:** a protected region preceding a matched span does not shift the splice — asserted by checking the spliced characters, not the output length.
  - **A rule that would match only across a masked range produces no edit.**
  - Byte identity: for a piece with exactly one flag, the diff between input and output is exactly one span.
  - A false-range deterministic edit that would drop a figure is refused by the fact-diff guard.
  - Em dash, single, introducing an appositive → comma substitution.
  - Em dash joining two independent clauses → no comma; routed or left, and recorded.
  - Paired em dashes whose enclosed span contains a comma → not substituted.
  - Two adjacent matches do not corrupt each other's offsets after the first splice.
  - Negative controls, one deletion each, covering **all nine** protected ranges plus the intersect rule: remove the code-block range → red; inline-code range → red; block-quote range → red; quotation range → red; outlet-name range → red; link-target range → red; SSML/markup range → red; structural-sources range → red; disclaimer range → red; intersect-discard rule → red. Each control deletes exactly one thing and nothing else.
  - The floor responds to input size: a 4× input produces roughly a 4× floor, asserted by passing the input as an argument. Do not assert the floor equals the expression that computes it.
- **Verification:** For every piece in a fixture set, the output differs from the input only within reported ranges — asserted programmatically, not by eye.

### U3. Structural stage and the rewrite cap

- **Goal:** Rewrite one flagged sentence at a time, bounded by a cap, and refuse any rewrite that moves a fact, injects a link, crosses a protected region, or falls below its floor.
- **Requirements:** R5, R6, R8, R9, R10, R24, R26; KTD9, KTD10, KTD11, KTD12, KTD13. Resolves OQ5.
- **Dependencies:** U2.
- **Files:** `src/lib/content/slop/rewrite-span.ts`, `src/lib/content/slop/rewrite-span.test.ts`, `src/lib/content/slop/guards.ts`, `src/lib/content/slop/guards.test.ts`, `src/lib/content/slop/seam-ceilings.ts`, `src/lib/ai/prompt-safety.ts`, `CONCEPTS.md`.
- **Approach:**
  1. Extract the flagged sentence plus minimal context. Wrap with a nonce-suffixed tag built at the call site, and register the base tag in `STRIPPED_TAG_NAMES` per KTD10.
  2. Run guards against the **original** span, never the sanitised copy (KTD12): protected-range intersection, fact diff enforcing both invented and dropped numbers, the link-injection check, and the structural parts of R9's three-part floor — the 0.7 sentence floor and the 0.9 piece floor.
  3. Create the per-seam ceiling table with a row for each of R14's six seams, and enforce the R26 cap against it. Choose the model and the cap together, deriving the cap from the model's per-call latency and **the smallest residual budget across all six seams**, not the one in front of you.
  4. No override branch exists — not in a signature, not in a result type, not behind a flag.
  5. Amend the `CONCEPTS.md` **Fact diff** entry per KTD8, scoping its invented-only claim to operator-initiated transforms and naming this filter as the automatic case that gates both directions.
- **Execution note:** The guards already exist from U2. Wire them before the rewriter calls a model, so no commit in this unit's history has a rewriter without them.
- **Patterns to follow:** `src/app/api/content-feed/[id]/rewrite-selection/route.ts` for auth-then-spend ordering, input caps, and a timeout ceiling under `maxDuration` — but not its prompt guarding, which is prose-only. `src/lib/ai/grounded-judge.ts` for the nonce construction.
- **Test scenarios:**
  - A rewrite that introduces a figure absent from the input is refused, and the refusal names the figure.
  - A rewrite that drops a figure present in the input is refused. (The shared helper reports this direction; the enforcement is this caller's.)
  - A rewrite that introduces a URL, bare domain, or markdown link target absent from the input is refused.
  - A rewrite returning a sentence below the named fraction of the original's length is refused — **even though the matched span covers the whole sentence**, which is the case the deterministic allowance would have permitted.
  - A rewrite whose output overlaps a protected range is refused.
  - A refused rewrite leaves the original sentence byte-identical.
  - **The guards receive the original span, not the sanitised copy:** a span whose `sanitizeForPrompt` output differs from the original is refused and recorded rather than spliced.
  - **No override, behaviorally:** construct a span that fails each guard, then call that guard with every combination of every option its signature accepts, truthy and falsy, and assert refusal in all of them. A structural check for a parameter *named* like an override passes against `relaxFloor` or `trustedCaller`, which is the vacuous shape this control exists to catch.
  - The base tag name appears in `STRIPPED_TAG_NAMES` — asserted directly, so the strip-list half cannot drift away from the nonce half.
  - A sentence containing text mimicking the wrapper's closing tag does not break out.
  - A piece with more flagged sentences than the cap issues exactly cap-many model calls, and every sentence beyond the cap is unchanged and recorded.
  - The cap multiplied by the per-call timeout is less than the **smallest** ceiling in a checked-in per-seam ceiling table covering all six seams — asserted against independently named constants, not against the expression that derives either. A seam absent from that table fails the test rather than defaulting.
  - A piece at the cap whose rewrites each clear 0.7 individually, but which together would take the body below 0.9 of its pre-filter characters, has the breaching rewrites refused and recorded.
  - A Malay sentence carrying `RM10 juta` is measured for false-refusal rate against a fixture set, and the rate is recorded rather than assumed.
  - A fact-diff **throw** keeps the original span and records the outage, distinguishably from a refusal — proved by forcing the helper to throw, not by mocking a refusal verdict.
  - A sentence whose figures are written in Arabic-Indic numerals is recorded as unverifiable by the guard rather than reported clean, so a known miss is visible in the change record instead of reading as a pass.
  - Negative controls, one deletion each: remove the fact-diff call → red; remove the link check → red; remove the structural floor → red; remove the cap → red. Each control deletes exactly one thing.
- **Verification:** Walk the unit's diff and name the test covering each defensive line. A defensive line no test names is missing coverage, not proven code.

### U4. Style declaration, its loader, and the workspace kill switch

- **Goal:** Let an approved editorial guideline declare a catalogue pattern as house style, let an operator disable the filter for one workspace outright, and have the filter honor both.
- **Requirements:** R10, R11, R12, R13, R27; KTD7. Resolves OQ3.
- **Dependencies:** U1.
- **Files:** `src/lib/content/slop/lens-exemptions.ts`, `src/lib/content/slop/lens-exemptions.test.ts`, the editorial guideline payload type.
- **Approach:** Add a declared-style key and a filter-disabled flag to the guideline version payload — JSONB, so no migration. **Write a payload-reading loader**: workspace → editorial guideline → current approved version's payload. No generation seam reads the guideline today, and the existing loader selects rendered markdown only, so this loader is net-new and each seam gains a query. Resolve the workspace from the server-owned `client_workspace_id` on the run or output row under `resolveWorkspaceActor()`'s single predicate.
- **Test scenarios:**
  - A guideline declaring em dashes exempts that rule and no other.
  - A guideline declaring nothing yields the full rule set.
  - A **draft** guideline's declaration is ignored; only the approved version's counts.
  - A declaration naming a pattern id not in the catalogue is rejected loudly, not silently dropped.
  - Hedging cannot be exempted inside a compliance disclaimer even when declared (R10 over R13).
  - The workspace kill switch disables every rule for that workspace and takes effect without an approval transition.
  - A workspace id appearing anywhere in request-shaped input is ignored; resolution reads only server-owned state.
  - Two clients in one batch resolve to different rule sets, and neither leaks into the other.
- **Verification:** The exemption and the kill switch both resolve per piece from server-owned workspace state, never from a request field or from `runs.metadata`.

### U5. Text and audio seams, and the re-entry guard

- **Goal:** Filter pipeline text bodies at generation, route the audio branch to the spoken rule set, and make re-entry impossible.
- **Requirements:** R14, R15, R17, R18, R22; KTD5, KTD6.
- **Dependencies:** U3, U4.
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/automation/__tests__/pipeline-slop-filter.test.ts`, `src/lib/automation/__tests__/pipeline-slop-reentry.test.ts`.
- **Approach:** Insert between the existing placeholder strip and the Sources footnote append. **The insertion point sits after the format fork, so gate it**: text formats get the written rule set, the audio branch gets the spoken one, and generic-video bodies get the spoken one because their audience is a listener. Resolve the body through the existing body resolver and write back through its replace counterpart. Implement the R17 precondition as a **filtered-at marker the filter writes onto the persisted artifact**, checked before it runs — the Sources-marker check is a text-seam-only addition, not the mechanism, because the footnote is appended on the text path alone.
- **Test scenarios:**
  - A generated newsletter body with a banned word is persisted filtered.
  - An audio-format row reaching the same code location is filtered with the spoken set — no formatting rule fires.
  - A generic-video body is filtered with the spoken set.
  - The Sources footnote is appended after filtering and is present, intact, in the persisted row.
  - A format-sentinel row is not routed through the text path.
  - **Re-entry:** invoking the filter on a persisted artifact already carrying the filtered-at marker returns it byte-identical, asserted on the marker rather than on the Sources footnote.
  - A body carrying a model-emitted `Sources:` string but no filtered-at marker **is** filtered — presence of the text is not proof of a prior pass.
  - **Module graph:** the filter module is imported only by the enumerated seam modules, asserted by walking the real import graph rather than by grepping for a helper name.
  - The filter runs before the claim check sees the body — asserted on ordering, not on comments.
  - A piece exceeding the R26 cap persists with the overflow recorded.
  - Filter failure does not fail generation: an exception leaves the unfiltered body persisted and records the failure.
- **Verification:** Claim-check figures re-measured against the calibration corpus and unchanged (R22).

### U6. Carousel seam

- **Goal:** Filter carousel slide headlines, slide bodies, and the caption without colliding with their hard character caps.
- **Requirements:** R9, R14, R15, R17, R22; resolves OQ7.
- **Dependencies:** U5.
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/automation/__tests__/pipeline-slop-carousel.test.ts`.
- **Approach:** Filter each field before the existing truncation, and pass each field's character cap into the filter as a hard ceiling so a rewrite that would exceed it is refused like any other guard failure. Without that, R9's no-shrink guarantee produces a longer field that truncation then silently cuts.
- **Test scenarios:**
  - Each slide headline and body is filtered independently; a tell in slide 3 does not alter slide 1.
  - The caption is filtered.
  - A near-cap slide body whose rewrite would exceed the cap is left original rather than rewritten-then-truncated.
  - Filtering runs before truncation, and the persisted field still respects its length cap.
  - The carousel row's content sentinel is unchanged.
  - Re-entry: a carousel artifact carrying the filtered-at marker is not filtered a second time, proved without any Sources footnote being present.
- **Verification:** The persisted copy carries no residual instance the catalogue classifies as unambiguously mechanical, and every residual instance appears in the change record.

### U7. Graphic storyboard seam, field-targeted

- **Goal:** Filter the graphic caption and on-image copy at the storyboard, before the artifact is persisted, without reading or writing any direction field.
- **Requirements:** R14, R15, R17, R22, R23.
- **Dependencies:** U5.
- **Files:** `src/lib/automation/pipeline.ts`, `src/lib/automation/__tests__/pipeline-slop-storyboard.test.ts`.
- **Approach:** Filter inside storyboard generation, **before the artifacts row is written**, so the persisted `graphic_structure` is the filtered one. The graphics queue re-reads that row out of band to letter the image, so filtering an in-memory storyboard later would reach the derived caption and never the on-image copy. Filter an explicit allowlist of reader-facing paths: the graphic caption, and each slide-or-section headline and body text.
- **Execution note:** The allowlist is the whole safety story. A denylist inverts the failure — a direction field added later would be filtered by default.
- **Test scenarios:**
  - A tell in a slide headline is removed; the same tell in pacing notes is byte-identical.
  - A storyboard gaining a new direction field is untouched, proved by a fixture with an unknown key.
  - The graphics-queue render path reads filtered on-image copy from the persisted artifact row.
  - The derived caption reflects the filtered storyboard fields.
  - A storyboard with no graphic structure passes through unchanged.
  - Re-entry: a storyboard artifact carrying the filtered-at marker is not filtered a second time.
- **Verification:** Byte-compare the non-allowlisted subtree before and after; it is identical.

### U8. Script seams

- **Goal:** Filter Story Studio scene scripts and narration, agent-video narration, reels voiceover, and podcast scripts against the spoken rule set.
- **Requirements:** R7, R14, R15, R16, R17, R18, R22, R26.
- **Dependencies:** U5.
- **Files:** `src/lib/story-studio/generate-narration.ts`, `src/lib/story-studio/__tests__/generate-narration-slop.test.ts`, `src/lib/agent/video/build-storyboard.ts`, `src/lib/agent/video/__tests__/build-storyboard-slop.test.ts`, `src/lib/ai/reel/write-explainer-script.ts`, `src/lib/ai/reel/__tests__/write-explainer-script-slop.test.ts`, `src/app/api/podcasts/generate/route.ts`, `src/app/api/podcasts/generate/__tests__/slop-filter.test.ts`.
- **Approach:** Build the rule set from `audience_agnostic` patterns only, so no reader-only rule is present to fire. Compute markup ranges before the rules run, reusing U2's mask-then-splice mechanism. **Ceilings belong to entry routes, not to these modules** — all four are libraries, so `maxDuration` cannot be declared on them. Record each seam's owning route and its residual budget in the ceiling table R26 reads. Two paths have no route ceiling at all and take an explicit in-filter deadline instead: the agent-video seam, which reaches the filter through the durable runtime, and the podcast seam, whose script generation runs in a detached continuation *after* the response has returned — a `maxDuration` there governs the handler, not the work. **At Story Studio, filter the scene script before synthesis and before the shorten-to-fit loop** — filtering after that loop can lengthen a line back past the shot budget the loop just enforced, and R17 forbids re-running to recover it. The fit loop's own shortening is outside R9's scope. The podcast path filters with no review step per R18.
- **Test scenarios:**
  - A narration line with a banned word is filtered; a Title Case heading in the same script is untouched because no title-case rule exists in the spoken set.
  - SSML markup is inside a protected range and produces no flags.
  - The spoken rule set contains no `reader_only` pattern — asserted as a set difference on the audience axis, not by spot-checking one rule.
  - Story Studio's shorten-for-fit rewrite runs after the filter, and a filtered scene still lands inside its shot budget.
  - A podcast script is filtered before speech synthesis, in a path with no operator review.
  - A rewriter timeout mid-piece persists the partially filtered body with the remainder recorded, rather than an unfiltered body.
  - Every seam this unit wires appears in the ceiling table R26's cap reads, carrying either an owning route's residual budget or an in-filter deadline — asserted against the table, so a seam added later without one turns the test red.
  - The agent-video and podcast paths honour their in-filter deadline, proved by a fixture whose rewrites would otherwise exceed it.
  - Re-entry: each script artifact carrying the filtered-at marker is not filtered a second time, asserted per seam — including Story Studio, whose marker column is this plan's one migration.
- **Verification:** Each seam's persisted script carries no residual instance the catalogue classifies as unambiguously mechanical and `audience_agnostic`, its markup is unchanged, and every residual appears in the change record.

### U9. Change record

- **Goal:** Record per piece which patterns fired, which spans moved, which rewrites a guard refused, and what the cap left unfiltered.
- **Requirements:** R19; KTD6.
- **Dependencies:** U5 for the record module and the pipeline-seam pairings; U8 for the four script-seam pairings, which have no seam to hook until it lands.
- **Files:** `src/lib/content/slop/record.ts`, `src/lib/content/slop/record.test.ts`, `src/lib/automation/pipeline.ts`, plus the four script-seam files from U8.
- **Approach:** Write the record to the seam's own row per KTD6: `runs.metadata` for the pipeline text, audio, carousel, storyboard, and agent-video seams — agent-video writes a `runs` row, unlike the other three script seams — and `story_scenes`, `podcast_episodes`, and the reel row for those three. No migration. The record is advisory; the R17 filtered-at marker is a separate control and does not live here.
- **Test scenarios:**
  - A run with three fired rules, one refusal, and two cap-skipped sentences records all six.
  - A run with zero flags records an explicit empty result, distinguishable from the filter not having run.
  - Writing the record does not clobber existing keys in the same metadata object.
  - **A forged or edited record changes no filter behavior** — no guard, gate, or re-entry check reads it.
  - Each of the eight seam/row pairings is asserted individually rather than assumed uniform — all six seams have a named location and none is missing.
  - A record write failure does not fail generation.
- **Verification:** For a sampled run, the recorded spans reconstruct the actual difference between the model output and the persisted text. This is a debugging aid, not an audit — the guard tests, not the record, are what prove the guards held.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit tests | `npm run test:run` | all units |
| Single-file iteration | `npx vitest run src/lib/content/slop/<file>.test.ts` | U1–U4, U9 |
| Type check | `npm run build` | all units |
| Before-figure | `npx tsx scripts/slop-baseline.ts --scan` | U1 |
| Residual figure | `npx tsx scripts/slop-baseline.ts --filtered` | U1, and again after U5 and U6 |
| Human corpus + false-positive arm | `npx tsx scripts/corpus/build-human-reference.ts` then `npx tsx scripts/slop-baseline.ts --false-positive` | U10 |
| Per-seam residual | residual over a fixture set of that seam's own persisted output | U7, U8 |
| Claim-check regression | re-measure against the ENG-171 calibration corpus | U5, U6, U7, U8 |

U1's script needs `SUPABASE_SERVICE_ROLE_KEY` to resolve the frozen id list, which stores ids and no text; `scripts/slop-pilot.ts` already reads it the same way. U7 and U8 get per-seam numbers rather than the frozen-sample residual because the sample carries no Infographic rows and its audio and video rows store markup rather than prose.

Test placement follows each area's existing convention: siblings in `src/lib/content/`, `__tests__/` directories in `src/lib/automation/`, `src/lib/story-studio/`, and `src/lib/agent/video/`. The OpenRouter mock is a per-file idiom in this repo, not a shared helper.

**The negative-control sweep is a gate, not a nicety.** For each guard in U2 and U3 and each protected-region predicate in U2: delete exactly one thing, confirm red, restore. Then walk the diff's defensive lines and name the test covering each. A guard whose deletion leaves the suite green is not covered, whatever its own test asserts.

---

## Definition of Done

- Every unit's test scenarios pass, and `npm run test:run` is green.
- **Both pre-registered stop conditions were evaluated — the instance-classification one against U1's report, the false-positive one against U10's — before U2 or U3 was built, and both evaluations are recorded.** The comparisons they turn on — a rule's flags per 1,000 words on human copy against the same rule on generated copy, and the half-of-instances mechanical fraction on the reader-facing text cohort — were in the document before any measurement was read, which is what makes them pre-registered rather than rationalized.
- The R28 human reference corpus is client-published prose, meets its floor (40 pieces, 5 workspaces), and is committed as a fixture; if it does not meet the floor, every rule shipped detect-and-record only and that is recorded as the reason.
- Every seam in R14 appears in the ceiling table with either an owning route's residual budget or an in-filter deadline, and R26's cap fits inside the smallest residual.
- The one hand-run migration — the `story_scenes` marker column and its trigger replacement — is applied and probed on prod before U8 ships.
- The R17 filtered-at marker is written and checked at all six seams, proved without relying on a Sources footnote at any seam that never receives one.
- The baseline report states the before-figure per cohort, the residual per cohort from filtered mode, and the per-rule false-positive rate — all three, with both absolutes labeled floors and audio/video excluded from reader-facing claims.
- Every rule exceeding R28's threshold ships detect-and-record only, asserted by test.
- Every guard has a named test and a negative control that deletes exactly one thing.
- No defensive line in the diff is unnamed by a test.
- The claim check's calibrated figures are unchanged after each seam is wired.
- Byte identity holds: for every fixture, output differs from input only within reported ranges.
- The `CONCEPTS.md` **Fact diff** entry is amended, with the scoping reason recorded.
- No input to any filter function changes a guard's verdict, asserted behaviorally over every option combination each guard signature accepts — not by checking that no parameter is named like an override.
- `scripts/slop-pilot.ts` carries no inline rule table; it consumes the shared module.
- Abandoned experimental code is removed. A run that explores em dash heuristics or rule variants leaves none of them in the diff.

---

## Sources / Research

- `docs/plans/2026-07-26-003-feat-eng126-no-ai-slop-epic-plan.md` — the closed epic. Its closure box states what each of the five experiments found; read it before reusing anything below it.
- `docs/solutions/code-quality/slop-pilot-2026-08.md` — the 914-piece scan: per-format, per-prompt-path and per-spec tell rates, rule-by-rule flag counts, and the frozen id list U1 re-runs against.
- `docs/solutions/conventions/eng126-measurement-appendix.md` — the paired A/B, the eight-draft humanizer trial, the test-retest with a planted anchor.
- `docs/solutions/conventions/measuring-a-subjective-quality-claim.md` — the blind, shuffled, anchored protocol, and the rule that a threshold agreed in advance is what makes a measurement decisive.
- `docs/solutions/conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md` — a post-guard transformation is its own bypass class. R17 exists because of this.
- `docs/solutions/conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md` — why R26 caps calls rather than trusting an enclosing timeout.
- `docs/solutions/security-issues/bare-substring-dedupe-drops-verified-sources.md` — why protected regions key on a structural marker and not a substring.
- `docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md` — the two-sweep discipline and the one-deletion negative control in KTD13.
- `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` — the derivation tautology KTD14 avoids.
- `docs/solutions/conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md` — why the baseline imports the filter's own module, and why that makes R28's independent arm necessary.
- `src/lib/compliance/check.ts` — the offset-carrying flag shape and scan loop KTD1 builds on.
- `src/lib/compliance/disclaimers.ts` — the disclaimer block U2 protects.
- `src/lib/content/sources.ts` — the structural sources marker; the bare predicate beside it is documented as unsafe as a guard.
- `src/lib/content/fact-diff.ts` (on main since PR #498, 2026-08-04) — `factDiff(before, after)` returns dropped and invented numbers separately, as R8 needs. **Read its header before building against it:** it enumerates both known false-positive classes (unfolded non-English scale words, list-to-prose reformatting) and known false-negative classes, of which non-Latin numerals and word forms above ninety-nine both land on this platform's copy.
- `src/app/api/content-feed/[id]/rewrite-selection/route.ts` — the shipped span-scoped rewrite: auth-then-spend ordering, input caps, timeout under `maxDuration`.
- `src/lib/ai/prompt-safety.ts` and `src/lib/ai/grounded-judge.ts` — `wrapUserContent`, `STRIPPED_TAG_NAMES`, and the call-site nonce KTD10 mirrors.
- `src/lib/content/claim-check-config.ts` — the named-config convention KTD11 copies.
- `src/lib/content/infographic-image.ts` — `resolveGraphicCaption` derives the caption from the storyboard fields U7 filters.
- The `humanizer` skill, installed outside this repo at `~/.claude/skills/humanizer/SKILL.md` — the 24-pattern taxonomy with a before/after for each. Mirror of <https://github.com/blader/humanizer>.
- <https://github.com/petergyang/no-ai-slop/blob/main/skills/no-ai-slop/SKILL.md> — the banned-word list, the pattern list, the often-empty adverbs, and the minimum-effective-edit posture this plan adopts as its editing discipline.
- <https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing> — the upstream source for both skills.
- Liang et al., *Patterns* (2023) — seven AI-text detectors measured at a 61.3% false-positive rate on non-native English writers, near zero on native writers. Cited in both directions: it supports measuring by pattern presence rather than by a detector score, **and** it names the risk R28 exists to measure, because this catalogue is the same class of instrument and this platform generates Malaysian and Gulf copy.
