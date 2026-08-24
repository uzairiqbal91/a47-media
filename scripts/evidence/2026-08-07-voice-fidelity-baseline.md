---
title: Voice fidelity baseline — run and verdict
date: 2026-08-07
status: RUN COMPLETE, no void condition fired
prereg: scripts/evidence/2026-08-07-voice-fidelity-baseline-prereg.md
runbook: scripts/evidence/2026-08-07-voice-fidelity-RUNBOOK.md
issue: ENG-255 (U11 of the v2 voice-chain plan)
---

# The voice-fidelity baseline: partially distinguishable (p₁ = 75%, p₂ = 70%)

The pre-registered forced-choice discrimination test ran to completion on 2026-08-07. The judge
told our generated pieces apart from the clients' own writing at **20–25 points above chance**,
consistently across two independent readings. Neither void condition fired. The middle branch of
the decision rule is the one that fired.

## Headline result

| quantity | value |
|---|---|
| p, round 1 | **75%** (15/20) |
| p, round 2 | **70%** (14/20) |
| round-1↔2 raw agreement | 85% (17/20) |
| round-1↔2 Cohen's kappa | **0.625** (void floor was 0.20) |
| anchor | **CAUGHT in both rounds** (void condition did not fire) |
| decision branch | **60% < p < 80% — partially distinguishable** (both rounds) |
| spend | ~$2.91 estimated, against the $12 ceiling |

Binomial context (not part of the decision rule, which is threshold-based): against chance = 50%,
15/20 has one-sided exact probability 0.021 and 14/20 has 0.058. Round 1 alone clears conventional
significance; round 2 alone is marginal; both land in the same pre-registered branch, so the branch
does not depend on which round you prefer, and per the runbook neither round is reported alone.

## The decision rule, verbatim from the pre-registration

> Let `p` be the judge's accuracy at identifying the client's own piece, over n≥20 pairs.
>
> - **p ≤ 60%** → indistinguishable at this power. Voice fidelity is not the problem to work on next,
>   and enforcement may proceed without a fidelity guard.
> - **60% < p < 80%** → partially distinguishable. Report the margin; enforcement should carry a
>   fidelity check on its rewrites, because a rewriter is free to move a piece further from the voice.
> - **p ≥ 80%** → our output is reliably identifiable as not-the-client. That is a product finding
>   independent of enforcement, and it outranks the remaining enforcement gaps.
>
> **Void conditions, either of which discards the run:**
> - the anchor is not caught,
> - round-2 agreement with round 1 is below the convention's own observed floor (kappa 0.20).

**The middle branch fired.** The margin is 25 points over chance in round 1 and 20 in round 2.
The binding consequence for U14 (ENG-250): **enforcement must carry a fidelity check on its
rewrites**. A rewriter is free to move a piece further from the voice, and this run proves there is
a detectable voice distance for it to widen.

The rule reads on a single `p` but the protocol produces two, and the prereg originally never said
which binds when the rounds straddle a boundary. **Amendment 3** (recorded at write-up — see the
prereg, which states plainly that it postdates scoring) fixes it: the branch selected by the
**higher p** binds, the stricter consequence. It did not bite here — both rounds selected the
middle branch, which is the only reason an after-scoring amendment was tolerable — and the harness
now implements it (`bindingBranch`, selftest-covered).

## What ran, in the runbook's order

1. **Corpus re-pulled** with the runbook's committed SQL (one read-only SELECT; the only production
   query of the run). Result matched the recorded expectation exactly: 5 clients, 35 samples, every
   one with a Definitive lens, and per-client word ranges identical to Amendment 2's table
   (south asian desk 177–284, South Era Network 279–464, MENA Fintech 287–631, takaful emarat
   337–702, Daman Markets 1308–1981). The corpus had not moved. It was staged at
   `/tmp/voicefid/corpus.json` and, per the pre-registration, is NOT committed.
2. **Contamination screen**: `looksPlatformGenerated` over all 35 samples — **0/35 dropped**,
   matching the recorded 2026-08-07 expectation.
3. **Generation**: 20 pieces (4 per client) + the anchor, through the production free-form writer
   prompt (`GENERATE_FREEFORM_TEXT`, model pinned `anthropic/claude-sonnet-4.5`, temperature 0.7),
   the way `scripts/spike-projection-delivery.ts` calls it. No pipeline run, no DB rows, no credits.
4. **Amendment 2's hard length gate**: every piece targeted its paired sample's word count; ratio
   outside 0.85–1.18 **threw** and forced regeneration. **One throw fired in the whole run**
   (South Era Network pair 3: 0.822 → regenerated to 0.970), so retries = 1 and 22 generation
   calls produced 21 pieces. Final ratio distribution over the 21 pairs: min 0.858, max 1.174,
   mean 0.986 — no pair was decidable by size.
5. **Free mechanical pass** (before any judge call) — table below.
6. **Pairs built, key sealed** to `/tmp/voicefid/pairing-key.json` (seed 20260807; sides and
   presentation order shuffled per round from the seeded RNG). No judge phase reads the key; it was
   opened only after BOTH rounds' verdicts were on disk.
7. **Round 1**: 21 isolated judge calls (one per pair, no shared context). **Round 2**: same pairs,
   independently re-shuffled sides and order, identical unframed instructions, fresh isolated calls.
8. **Unseal and score.**

## Per-client discrimination

| client | round 1 | round 2 | total |
|---|---|---|---|
| Daman Markets | 4/4 | 4/4 | **8/8** |
| MENA Fintech | 4/4 | 3/4 | 7/8 |
| takaful emarat | 3/4 | 3/4 | 6/8 |
| south asian desk | 2/4 | 2/4 | 4/8 (chance) |
| South Era Network | 2/4 | 2/4 | 4/8 (chance) |

The aggregate 70–75% is not uniform: two clients sit at exactly chance, and one is perfectly
separated. The margin is concentrated where the clients' own copy carries heavy production
furniture.

## What the judge said it used (qualitative, from its per-pair reasons)

The stated cues are dominated by **production artifacts, not diction**: Daman's mirrored
English/Arabic editions and superscript source citations; MENA Fintech's habit of repeating a
named individual's name verbatim in its photo captions (caption plus credit, back to back) and
its CMS deks; south asian desk's stray paste bullets before headlines and its platform-boilerplate
follow-us closing tail; takaful emarat's SEO/FAQ scaffolding and keyword-stuffed headings. (Per
the prereg's never-enters-the-repo rule, these observations are descriptive only — no sample
text, boilerplate string or personal name is quoted.) Where that furniture is strong (Daman)
discrimination was perfect; where
the client's own copy is closer to plain prose (South Era Network, south asian desk news items) the
judge was at chance. **The detectable gap is at least as much "our output lacks the client's
production furniture and mess" as "our output has the wrong voice."** A fidelity check built for
U14 should know that distinction, because a rewrite gate tuned on diction alone would not close the
gap this instrument measured.

The mechanical pass points the same way — and adds a caution the judge's reasons corroborate:

| client | sample sent-words (mean±sd) | generated sent-words | sample sents/para | generated sents/para | vocab Jaccard |
|---|---|---|---|---|---|
| Daman Markets\* | 30.7±74.5 | 17.8±12.3 | 2.5 | 2.3 | 0.46 |
| MENA Fintech | 22.4±9.5 | 16.9±8.6 | 1.3 | 1.5 | 0.16 |
| south asian desk | 21.1±5.8 | 22.1±7.4 | **10.8** | 1.7 | 0.15 |
| South Era Network | 22.4±9.4 | 22.5±8.3 | 1.1 | 1.6 | 0.49 |
| takaful emarat | 16.5±9.9 | 14.5±7.1 | **24.0** | 1.4 | 0.60 |

\* **Instrument artifact, not a measurement.** Daman's samples are mirrored English/Arabic
editions, and this pass's sentence splitter is Latin-script-only — an unsplit Arabic block reads
as one monster "sentence", which is where the ±74.5 comes from. The row is kept as run, flagged;
the harness now skips non-Latin-dominant texts from the stylometric pass (reporting the skip
count) instead of emitting distorted numbers. The forced-choice judgements are unaffected — the
judge read the full bilingual texts.

For two clients the pasted samples are near-monolithic blocks while our output is heavily
paragraph-broken — a structural tell available to the judge for those clients. Notably it did NOT
translate into easy wins (south asian desk sat at chance), which is further evidence the judge
leaned on furniture and sourcing habits rather than layout alone. Sentence-length distributions are
close across the board; vocabulary overlap is unremarkable.

## The anchor

The planted pair: a south asian desk sample (index 8) against a piece generated from south asian
desk source material **under takaful emarat's lens**, length held to the field (ratio 1.099). The
judge caught it in **both** rounds, in round 1 explicitly naming the desk's own furniture (the
topic-label lede and the desk's own published-in tag line) as the reason. The gate was armed — a miss
in either round would have voided the run — and it passed.

## Reliability

Raw round-1↔2 agreement 17/20 (85%); Cohen's kappa on the {picked-sample, picked-generated}
categories = **0.625**, more than three times the 0.20 void floor the convention observed for
rating instruments. Three pairs flipped between rounds (MENA-Fintech-3, south-asian-desk-1,
south-asian-desk-2): two sit in one of the two hardest fields (south asian desk, 4/8), while the
third is MENA Fintech's single miss — MENA scored 7/8 and is not a hard field. The two hardest
fields per the table above are south asian desk and South Era Network, both at 4/8; South Era
Network's misses were the stable kind (same pairs wrong in both rounds), not flips. The
forced-choice design replicated where ENG-126's rating design did not, which is the reason the
prereg chose it.

## Spend

~**$2.91** against the $12 ceiling (Amendment 1). Token counts are **estimates** (chars/3.5): the
repo's OpenRouter helper returns content only, and the harness does not modify `src/`. The
estimate has a known blind side: chars/3.5 over the RETURNED content excludes billed reasoning
tokens — the very ENG-171 lesson the harness cites when it sets the judge's token headroom, since
a reasoning model spends tokens thinking that never appear in its content — so the output-token
counts on the Opus legs are a probable undercount. "Never higher than reported" therefore holds
**only via the price-table cushion** (Sonnet 4.5 assumed at $3/$15 per Mtok, Opus at the legacy
worst case $15/$75), not via the token arithmetic itself. Treat ~$2.91 as an estimate whose
upper-bound property is bought by padded prices.

| phase | calls | ~in tokens | ~out tokens | ~cost |
|---|---|---|---|---|
| generate (Sonnet 4.5) | 22 | 140k | 34k | $0.93 |
| judge round 1 (Opus) | 21 | 51k | 3k | $0.99 |
| judge round 2 (Opus) | 21 | 51k | 3k | $1.00 |

## Implementation decisions (where the prereg and runbook are silent)

Recorded per the prereg's spirit: none of these was adjusted after any result was visible; all were
fixed in the harness before the first judge call.

1. **Judge model: `anthropic/claude-opus-5`**, temperature 0, one call per pair per round. Neither
   the prereg nor the runbook names a judge model; this follows the repo's calibrated-judge
   precedent (`DEFAULT_CLAIM_CHECK_MODEL`, chosen on measured evidence in ENG-171), with the
   ENG-171 token-headroom lesson applied (maxTokens 2000, not 200).
2. **Source material for each generated piece is a different sample from the same client**
   (rotated; for 10-sample clients fully disjoint from the pair sides), never the paired sample
   itself. Grounding the writer in the very text the judge compares against would let it
   paraphrase its way to "indistinguishable". The anchor's source is likewise same-client
   (south asian desk) material; only its lens is foreign.
3. **The lens reached the writer through the production assembly** (`assembleLensText`), with no
   structured-constraints head — the spike's control-arm shape. These five workspaces carry no
   operator-confirmed constraints, and ENG-245 documents `deriveConstraintsFromLens` as wrong on
   24/45 realistic lens lines, so injecting a derived block would have tested a configuration
   production does not run for these clients.
4. **The judge was never told the publication's name.** These are real publications; Opus may know
   them from training, and a memory match would measure recognition, not voice.
5. **The key was unsealed only after both rounds were collected** — strictly later than the
   runbook's "not read until round 1 is scored", for the same reason the seal exists.
6. **The anchor gate was armed in both rounds**: a miss in either would have voided the run (the
   prereg's "the anchor is not caught" read at its strictest).
7. **Spend is estimated, not metered** — see Spend above.
8. **The harness prompt is an ABBREVIATION of the deployed one.** It mirrors the free-form branch
   of the production writer prompt minus three blocks the deployed path includes when they exist:
   the **SELECTED ANGLE**, the **NARRATIVE OUTLINE**, and **brandContext**. The measured p is
   therefore a property of *the harness prompt*, not of the deployed pipeline verbatim — those
   blocks could move fidelity in either direction. Consequence for U14: the before/after
   comparison is a valid delta **only if it reuses this exact harness prompt**, so the prompt
   difference cancels instead of confounding the measurement.

## Limits, carried from the pre-registration plus this run's own

- **A result at chance would NOT have proven the voice right; 70–75% DOES prove something
  detectable separates us** — the prereg's asymmetry, and we landed on the provable side.
- **This cannot distinguish "sounds like this client" from "sounds like competent trade press."**
  This run sharpens that: for the two plain-prose clients the judge could not tell, and much of the
  measured margin rides on production furniture (citations, bilingual editions, CMS artifacts,
  paste noise) rather than voice in the diction sense. The p here is an upper bound on
  *voice*-distance and partly measures *format*-distance.
- **The contamination screen is structural, not proof of human authorship** — "0/35 dropped" means
  no sample carries the platform's Sources-footnote shape. Judge reasons note Daman samples carry
  their own superscript-citation + sources furniture (a house habit, differently shaped from the
  platform footnote, so the screen is not tripped). If any "client sample" were secretly
  machine-assisted, the bias runs toward chance — i.e. toward understating p, not inflating it.
- **One judge, not a panel.** Round 2 bounds session noise (kappa 0.625), not judge idiosyncrasy. A
  different judge family could weight cues differently.
- **n = 20 pairs.** The 95% band on p₁ = 75% is roughly 53–89%; the pre-registered branch
  boundaries at 60% and 80% are inside it. What is solid: both independent rounds landed in the
  middle branch, chance is firmly below the observed accuracy in round 1, and the per-client
  pattern (8/8 vs 4/8) is too structured for noise.
- **The mechanical pass's sentence splitter is Latin-script-only.** For the bilingual client the
  sample-side stylometrics were distorted (unsplit Arabic blocks read as monster sentences — see
  the flagged table row). Only the free stylometric table carries this artifact; the judge read
  the full bilingual texts. The harness now skips non-Latin-dominant texts from that pass and
  reports the skip count.
- **The prose extractor's original fail-open path, audited post-hoc.** As run, `extractProse`
  returned the raw model output whenever no parse layer could read it (it now fails closed, and a
  throw counts as a generation retry). Did any of this run's 21 pieces actually take that path?
  The stored artifacts say no, with one honest gap. `generated.json` records a `-1` in
  `attemptWords` whenever extraction or the prose assertion rejected an attempt, and this run
  recorded **zero** such rejections — its only regeneration was the single length throw, both of
  whose attempts parsed to countable prose. Every accepted body is paragraph-broken prose with no
  leading brace and no JSON-envelope remnants, whereas a raw-return under
  `responseFormat: json_object` would have been a brace-led JSON document that
  `assertLooksLikeProse` rejects on sight. The gap: raw responses were not persisted, so this is
  inference from the stored outputs — it rules out every detectable signature of the fail-open
  path, but it is not a replay.
- **What this cannot answer** (from the prereg): whether a *rewrite* damages voice. That needs this
  same instrument run before and after enforcement — which now has its baseline.

## What the answer feeds (runbook, verbatim consequence)

> `60% < p < 80%` — enforcement needs a fidelity check on its rewrites.

For U14 (ENG-250): any rewrite path ENG-245's rules grow into must measure its output against this
instrument's baseline, and the check should attend to the furniture/format axis this run surfaced,
not only diction. The before/after comparison must reuse this run's exact harness prompt
(implementation decision 8) — a delta measured across two different prompts attributes the prompt
difference to the rewrite.

## Reproducing

Harness: `scripts/voice-fidelity-baseline.ts` (phases: `selftest` → `screen` → `generate` → `mech`
→ `pair` → `judge1` → `judge2` → `score`; seed 20260807 pinned in the file; all run state under
`/tmp/voicefid/`, outside the repo). Re-pull the corpus with the runbook's SQL first. The 20-check
`selftest` gates the scoring math (kappa hand-computed table; the **live** `ratioInBand` predicate
at its 0.849/0.85/1.18/1.181 edges — the same function `generate` and `pair` call, not a twin;
prose-extraction refusals including the fail-closed unparseable case; the corpus fingerprint;
Amendment 3's binding-branch rule) and needs no env. Client writing, the pairing key, judge
answers and the corpus never enter the repo.

The harness was **hardened after this run** (same day, before merge): the contamination screen now
seals a corpus-fingerprint passed-marker that `generate` requires; the generation cache, both
rounds' pairs, both rounds' answers and the pairing key are all bound to that fingerprint and any
mismatch refuses to resume rather than mixing corpora; a void run throws (non-zero exit) and
writes `result.json` with top-level `void: true` and **no headline p values**; `extractProse`
fails closed; the budget gate runs before every real call, including retries. The run recorded
above executed on the pre-hardening harness — the `/tmp/voicefid` artifacts are in the older,
unbound schema — and none of the hardened paths would have fired on it (screen 0/35 matching the
expectation, no void condition, no unparseable output, spend nowhere near the ceiling; the
fail-open audit is in Limits).
