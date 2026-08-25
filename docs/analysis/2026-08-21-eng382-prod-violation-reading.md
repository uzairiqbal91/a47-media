# ENG-382 — Reading the three violated Daman Markets pieces

**Date:** 2026-08-21 · **Author:** Claude (session with Andre) · **Ticket:** ENG-382 · **Feeds:** ENG-313 (publish-block decision, binding re-check 2026-08-24)

## Method

All 31 verdict-bearing `content_outputs` rows were pulled from the production database (read-only), with full stored bodies, verbatim `guideline_check` records, and the client's verbatim §15 rules (`editorial_guideline_versions` v2, approved 2026-08-10). Every quoted sentence in every violation was checked against the stored body mechanically with SQL `position()` — per the standing lesson that a judge's quote must be grepped, not trusted. Evidence dossier: session scratchpad `eng382-evidence.md`; the mechanical facts below are reproducible from the row IDs.

The three pieces are rows 1, 2, 6 of the ENG-368 census — all Daman Markets (prod), all judged by `anthropic/claude-sonnet-4.5`, all `violated` on both the column and the record.

## Per-piece judgement

### Piece 1 — 2a8c7663, "Strait of Hormuz… Three Inflation Pathways" (2026-08-17)

**Violation:** "Never include calls to action (subscribe, share, comment)" — cited sentence: *"For deeper analysis of how OPEC+ production decisions interact with GCC fiscal breakevens, see our previous coverage at [Daman Markets market analysis](https://damanmarkets.com/market-analysis)."* Quote: EXACT.

**Judgement: defensible objection, over-broad rule application — explanation (a), a broadly-phrased rule doing exactly what it says.** The sentence is literally an imperative directing the reader elsewhere, so the objection is correct as written. But the rule's own examples (subscribe, share, comment) point at engagement-bait, and a markets publisher cross-linking its own analysis page is normal practice a human editor would likely wave through. Whether the client wants internal cross-links banned is a calibration question nobody has asked them.

The genuinely wrong thing in the sentence is one no rule names: the writer **invented** the "previous coverage" — `damanmarkets.com/market-analysis` is a fabricated self-citation, not a real reference to prior work.

### Piece 2 — 5c6e01e0, "Israel's Permanent Gaza Bases… Three Risk Channels" (2026-08-17)

**Violation 1:** "Never dramatize conflict for its own sake without explaining the transmission mechanism" — objection: the article "opens with" death-toll statistics "before establishing their relevance." All quoted figures: EXACT.

**Judgement: incorrect — explanation (c), judge over-fire.** The rule bans dramatization *without* the transmission mechanism. This article is structured entirely around three named transmission channels; the death-toll figures are explicitly tied to fiscal reallocation in Channel Two; the summary bullet immediately after the statistics lists the three mechanisms. The judge objected to *ordering*, which the rule does not govern.

**Violation 2:** the CTA rule again — objection: "Watch for / Track / Monitor / Look particularly at / Follow" in "What Traders Should Monitor Next" "function as calls to action." All quotes: EXACT.

**Judgement: incorrect — explanation (c), judge over-fire.** Analytical monitoring guidance is the standard close of a markets note — the genre this client publishes. Reading "Track Red Sea insurance premium data" as a subscribe/share/comment-class CTA fails a plain human reading of the rule.

### Piece 3 — 67cd33a0, "mechanisms for gold standard adoption…" (2026-08-17)

**Violation:** the formulaic phrase "the move is being driven by" — **ABSENT.** The phrase occurs zero times in the stored (shipped) body, under any casing; so do "driven", "the move", and "markets head into".

**Judgement: the verdict is false against the shipped article — an instrument defect, not writer or rule.** The record shows the phrase was caught pre-repair (17:52:03), the repair was **accepted** with zero fidelity mismatches (i.e., the phrase was removed cleanly), and the final verdict (17:52:17) carries a violation entry **character-identical** to the pre-repair one. The shipped piece complies; the record says violated. Filed as its own defect ticket (see below).

**Mechanism — corrected 2026-08-22 (ENG-384, #648).** This reading originally inferred that the final record *replayed* the pre-repair verdict rather than re-judging the repaired body, reasoning that character-identical output across two independent calls is improbable because the judge is not deterministic even at temperature 0 (ENG-135). **Both halves of that inference were wrong**, and the correction is worth keeping visible because the wrong mechanism pointed at innocent code:

- It was not a replay. The two records carry different `checkedAt` **and** different `latencyMs` (3,854 ms vs 4,673 ms) — two real, independent model calls. A copy clones its telemetry.
- It was not a wrong-body handoff either: `guideline_verdict_body_hash` recomputes exactly over the stored clean body.
- The judge **fabricated** the violation out of the banned phrase quoted inside the client's own rule (*"Never retire formulaic phrases like … 'the move is being driven by'"*), so the phrase was in its prompt on every call — in the RULES block, never the article. Anchored on that block, which does not change between the two judgements, the fabrication reproduced character-for-character. Determinism returned *because* the output was a near-copy of invariant prompt text; the ENG-135 measurement was also of a different judge (`judgeGrounded`), written three weeks before this one existed.

The judgement above stands unchanged — instrument defect, not writer or rule — and so does the conclusion not to block on this row. Only the named mechanism changes. See [`../solutions/conventions/a-judged-violation-must-cite-evidence-the-body-actually-contains.md`](../solutions/conventions/a-judged-violation-must-cite-evidence-the-body-actually-contains.md).

## Answer to the ticket's question

The "3 out of 3 violated" unanimity dissolves on reading:

| Piece | Objection correct? | Explanation |
|---|---|---|
| 1 — Hormuz | Defensible as written, over-broad vs. evident intent | (a) unusually strict/broad rule phrasing |
| 2 — Gaza | No (both violations) | (c) judge over-firing |
| 3 — gold standard | No — shipped body is clean | instrument defect (stale final verdict) |

**Zero of the three show the writer ignoring a client rule as a person would read it.** The serious case — explanation (b), the writer genuinely ignores the rules — is not in evidence.

## What this means for ENG-313 (blocking)

Blocking on `violated` today would have refused one fully compliant piece (3), one on a misreading of genre-standard language (2), and one on a rule application the client has never confirmed (1). That is the ENG-171 shape again — an uncalibrated instrument refusing paying-client work — with a worse twist: **the verdict record itself now misreports.**

Preconditions before any blocking decision:

1. **Fix the two verdict-record integrity defects** found during this reading (tickets filed alongside this doc) — ~~both now shipped; see the addendum~~:
   - ~~After an accepted repair, the final verdict replays the pre-repair violation~~ — **the mechanism was mis-named here and corrected above**: the judge fabricates a violation out of a phrase quoted inside the rule text, and no code checked its cited evidence against the body (piece 3's pattern). Fixed by ENG-384 (#648).
   - Since 2026-08-20 19:54 UTC, 7 of the newer rows (3 of them MENA Fintech prod) have `guideline_verdict = 'violated'` while their own record says `final.outcome = 'compliant'` with an empty violations list. No row before that time disagrees. Until diagnosed, **the verdict column cannot be trusted as a rate numerator at all.**
2. **Calibrate the CTA rule** — decide (with the client) whether internal cross-links and analytical "watch/track/monitor" guidance count. Two of the four production violations ride on this one rule.
3. **Get client sign-off on the red lines.** Daman's `red_lines` carry marker `INFERRED`; only `things_we_never_do` is `confirmed by AM`. Blocking would enforce rules the client never confirmed.
4. **Resolve the repair/fidelity deadlock (needs code verification):** on pieces 1 and 2 the repair was refused because it *dropped* the very elements the fix must delete (the CTA link; figures inside the rewritten passage). If confirmed, violations whose remedy is deletion are structurally unrepairable — exactly the class blocking would refuse forever.

## Explicitly not done

Per the ticket: no judge, rule, or writer changes; no widened sample; no rate recomputed. This is a reading, and the reading says: the three real pieces are evidence about the *instrument and one rule's phrasing*, not about the writer.

## Addendum, 2026-08-22 — the re-pull the blocking comment required

The ticket was held in Todo pending ENG-385. All three data corrections have since shipped, and the
population was re-pulled read-only on 2026-08-22 (`scripts/eng313-violated-verdicts.ts` plus a
census SQL over `content_outputs` with `guideline_verdict IS NOT NULL AND is_current = true`):

- **ENG-385 (#644)** — the "phantom" rows were real word-band breaches whose measure was decided on
  and never stored; `lengthViolations` now recorded, 9 rows backfilled, census 0 disagreements.
- **Word-band policy (#645, ENG-327)** — a confirmed word band WARNS, never refuses; the 9
  length-only refusals were retired to the judge's own outcome.
- **ENG-384 (#648)** — piece 3's "replayed" verdict was the judge fabricating a violation from
  example phrases quoted inside the rule text; evidence-grounding shipped; 2 rows (including
  67cd33a0) corrected to `compliant` with an `eng384Correction` receipt preserving the original.

### Post-correction census

| bucket | judged | violated | rate |
|---|---|---|---|
| production | 11 | 2 | 18.2% |
| test | 23 | 7 | 30.4% |
| **total** | **34** | **9** | **26.5%** |

The ticket's quoted figures — 16 judged, 7 violated (43.8%), production 3-of-3 — no longer describe
the data. Production by client:

- **Daman Markets (prod): 7 judged, 2 violated** — exactly pieces 1 and 2 above, both from
  2026-08-17, judgements unchanged. Piece 3 now reads `compliant` and carries its correction receipt.
- **MENA Fintech (prod): 4 judged, 0 violated** — its former refusals were all word-band length
  misses, now advisory warnings on compliant rows.

No new violated production row has appeared since 2026-08-17. Empty-violation rows: 0.
`stale_after_violation`: 0. `judge_failed`: 0.

### The ticket's question, answered over the corrected population

| Explanation | Count |
|---|---|
| (a) unusually strict/broad rule phrasing, applied as written | 1 (piece 1) |
| (b) the writer genuinely ignores the rules — the serious case | **0** |
| (c) judge over-fire | 1 (piece 2) |
| instrument defect | 0 remaining (piece 3 corrected in-data) |

Precondition 1 of the ENG-313 list above is now **done** (both integrity defects fixed with
receipts). Preconditions 2–4 (CTA-rule intent, client sign-off on `INFERRED` red lines, the
deletion-remedy repair deadlock) still stand. One further context note for ENG-313: on today's
`main` no publish surface reads `guideline_verdict` at all — a `violated` verdict paints the
attention panel and filters but blocks nothing, so the blocking decision remains entirely ahead.
