# The gate was right. The "75% false flags" was my reading packet, not the judge.

**Date:** 2026-08-09 · **Issues:** ENG-274, ENG-278 · **Script:** `scripts/eng278-objection-probe.ts`
**12 articles, 50 objections, $1.36** · **This document corrects the day's headline finding.**

## What was asked

U3 left one thing standing: 8 of the 9 articles the editor would publish were blocked as plain
`unsupported`, confidently, in all three arms — while neither the editor nor ENG-274's localiser could
find anything wrong. Two possibilities: the judge is right and the reading packet was blind, or the
judge is objecting to nothing checkable.

So the judge was asked, offline, with the shipped instruction verbatim, the same verified-set string,
and the same model — plus a request to quote what it found.

## Validity first

**The probe reproduced production's verdict on 11 of 12 articles (92%)**, against a pre-registered floor
of 70%. It is diagnosing the same event, so its objections may be read as the gate's reasons. (The one
disagreement, article 18, is the judge's known non-determinism — ENG-273.)

**All 50 quoted claims were verbatim in their article.** Contrast ENG-274's localiser, which
paraphrased 2 of 50 and whose nominations were 76% wrong.

## Answer: the judge is right, and it is right about specific things

Nine of its claims were checked independently against the database, the method that has caught every
bad instrument today:

| judge's claim | independent check |
| -- | -- |
| art 1 — no excerpt mentions fiscal breakevens | **confirmed absent** |
| art 1 — the `$80` threshold is in no excerpt | **confirmed absent** |
| art 1 — no excerpt carries GCC sovereign spreads | **confirmed absent** |
| art 10 — `July 6` appears nowhere in the sources | **confirmed absent** |
| art 10 — fab energy contracts in no excerpt | **confirmed absent** |
| art 4 — no excerpt mentions a 48-hour window | **confirmed absent** |
| art 12 — `$115` is in a different outlet/date, AP gives `$72–$102` | present, consistent with the claim |
| art 4 — the `£116m` City move is a later, separate transfer | present, consistent with the claim |
| art 12 — AP's range is `$72–$102` | present, consistent with the claim |

**Six confirmed outright, three consistent, ZERO contradicted.**

What the judge caught on articles the editor would have published:

- **art 1** — a `$80` GCC fiscal breakeven, footnoted to STL.News, which contains no such data; a whole
  causal argument built on it.
- **art 4** — Elliot Anderson's `£116m` move to Manchester City presented as Newcastle's PSR sale, when
  the sources describe a `£35m` sale to Nottingham Forest; quotes credited to Goal that came from
  flashscore; Minteh called an academy product when the excerpt says otherwise.
- **art 9** — three footnotes crediting outlets whose excerpts do not carry the claim.
- **art 10** — a `July 6` ceasefire date absent from every source; semiconductor fab energy contracts
  asserted with no source.
- **art 12** — a `$72–$115` crude range where AP says `$72–$102`, and a derived `$43 swing` built on it.

These are not pedantry. They are invented figures, invented dates and misattributed quotes.

## So the day's headline was wrong, and this is the correction

**ENG-274 reported that 75% of the gate's refusals were false flags. That figure does not measure the
gate.** It measures what a packet of 2–3 model-nominated claims per article failed to put in front of
the editor. The nominator's own hit rate was 24%; the editor's PUBLISH mark meant *"nothing in this
packet worried me"*, which ENG-274 stated as a limit and this run now converts into the explanation.

The limit was even provable at the time: article 15 carried a DB-confirmed fabricated citation title
that the localiser never nominated. That was one visible instance of what turns out to be the general
case.

**Corrected reading:**

| claim | status |
| -- | -- |
| the gate refuses 46.4% of live client articles | **stands** |
| ~75% of those refusals are wrong | **withdrawn** — an artefact of the packet |
| the gate's agreement with the editor is near chance | **withdrawn** — the editor was ruling on a filtered, mostly-false subset of claims |
| the gate misses things (2 of 5 passed articles) | **stands** — unaffected by this run |

## What this makes the real problem

**The writer, not the gate.** And the dominant defect has a shape: of the 33 objections on articles the
editor would have published, **14 (42%) are ATTRIBUTION** — footnotes and quotes credited to the wrong
outlet. On the four correct blocks the mix is different (7 of 17 "other", mostly unsourced product
copy).

Attribution failure at 42% is exactly what ENG-276's shipped fix touched at the label level
(`8e2dacb1`, outlet names derived from the fetched URL) and exactly what ENG-170's corpus-parity work
assumed away. The writer is citing sources it did not read.

**This makes ENG-277 the most valuable open thread.** `7adf9f00` changed what the writer reads. If
attribution fabrication is a symptom of the writer never having seen the evidence it cites, the refusal
rate should fall on post-fix bodies — and there is now one post-fix body (`b7513faa`, which passed).

## Consequences for the tickets

- **ENG-278 should be closed as premise-disproved.** The gate is not too strict; it is catching real
  defects. U1 (score carries no materiality), U3 (materiality does not help, and the judge's
  "immaterial" is the editor's "serious") and this run all point the same way. The `materiality` configs
  stay in the registry unshipped.
- **ENG-274's headline needs the correction above.** Its method stands — the blind read was the right
  instrument and its limits were stated in advance. What failed was the localiser that chose what the
  editor saw.
- **The labelled corpus is still valuable**, but as a corpus of *editor judgements on nominated claims*,
  not as ground truth about articles.

## The lesson, stated plainly

I built a reading packet whose nominator was wrong three times out of four, then used the editor's
verdicts on that packet to conclude the gate was wrong. **A human in the loop does not launder a bad
instrument** — it inherits its blind spots and lends them authority. The blind read's own pre-registered
limit said exactly this, and I reported the 75% as the headline anyway.
