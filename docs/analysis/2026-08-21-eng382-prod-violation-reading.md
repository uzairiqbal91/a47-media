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

**Judgement: the verdict is false against the shipped article — an instrument defect, not writer or rule.** The record shows the phrase was caught pre-repair (17:52:03), the repair was **accepted** with zero fidelity mismatches (i.e., the phrase was removed cleanly), and the final verdict (17:52:17) carries a violation entry **character-identical** to the pre-repair one. The shipped piece complies; the record says violated. Character-identical judge output across two independent calls is improbable (the judge is not deterministic even at temperature 0 — ENG-135), so the likelier mechanism is that the final record replays the pre-repair verdict rather than re-judging the repaired body. Filed as its own defect ticket (see below).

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

1. **Fix the two verdict-record integrity defects** found during this reading (tickets filed alongside this doc):
   - After an accepted repair, the final verdict replays the pre-repair violation (piece 3's pattern).
   - Since 2026-08-20 19:54 UTC, 7 of the newer rows (3 of them MENA Fintech prod) have `guideline_verdict = 'violated'` while their own record says `final.outcome = 'compliant'` with an empty violations list. No row before that time disagrees. Until diagnosed, **the verdict column cannot be trusted as a rate numerator at all.**
2. **Calibrate the CTA rule** — decide (with the client) whether internal cross-links and analytical "watch/track/monitor" guidance count. Two of the four production violations ride on this one rule.
3. **Get client sign-off on the red lines.** Daman's `red_lines` carry marker `INFERRED`; only `things_we_never_do` is `confirmed by AM`. Blocking would enforce rules the client never confirmed.
4. **Resolve the repair/fidelity deadlock (needs code verification):** on pieces 1 and 2 the repair was refused because it *dropped* the very elements the fix must delete (the CTA link; figures inside the rewritten passage). If confirmed, violations whose remedy is deletion are structurally unrepairable — exactly the class blocking would refuse forever.

## Explicitly not done

Per the ticket: no judge, rule, or writer changes; no widened sample; no rate recomputed. This is a reading, and the reading says: the three real pieces are evidence about the *instrument and one rule's phrasing*, not about the writer.
