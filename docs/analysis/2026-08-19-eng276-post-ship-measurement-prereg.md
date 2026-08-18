# ENG-276 — post-ship off-topic share: pre-registration

**Date:** 2026-08-19 · **Issue:** ENG-276 (U7 / R10) · **Script:** `scripts/eng276-angle-dilution.ts`
**Written BEFORE the gate reached production and BEFORE the first post-ship judge call.** Criteria
below are fixed; the results doc may not move them.

## Status: BLOCKED ON A CORPUS, not on a decision

The gate ships in this PR. The measurement cannot run until production has produced bodies **through**
it, because the quantity under test — the off-topic share of the evidence budget on a written piece —
only exists once a piece has been written from gated evidence. Everything a measurement can fix in
advance is fixed here, so the run is a command rather than a design exercise when the corpus exists.

## The question

The baseline ([`2026-08-09-eng276-angle-dilution.md`](./2026-08-09-eng276-angle-dilution.md)) measured
**~25% of the evidence budget off-angle on a median body** (21.5% refused arm / 29.2% passed arm), with
**2 of 18 bodies majority off-angle**.

> **Does the gate reduce that share?**

That is the whole claim. It is an evidence-quality claim and nothing else.

## What this measurement may NEVER claim

The same baseline tested whether off-angle evidence predicts a claim-check refusal and **disproved it —
the sign ran backwards** (−7.7 pp, passed bodies carried *more*). Per KD7, no result here may be framed
as refusal-rate work, whichever way the refusal rate happens to have moved in the interim. If the two
numbers are reported side by side, the doc must restate that the link was tested and does not hold.

## Corpus

`factual` outputs with a resolvable body and verified sources, produced **after** the gate's deploy
date, in the same workspace as the baseline (Daman Markets) where the volume allows. The gate is live
on every workspace, so a same-workspace comparison removes the largest confound — different clients
write about different things, and "what fraction of a page is about the topic" varies by beat.

**Minimum n before reporting: 12 bodies.** Below that the median is a statement about three or four
pieces and the comparison is not worth making; say "not enough post-ship bodies yet" and wait.

## The angle — unchanged, and for the same reason

**ANGLE := `news.title`**, the story headline fixed before the writer runs.

Not the article's own lede. If the writer fabricated, the fabrication is *in* the lede, and sources
would be judged relevant to an invented angle — the circularity the baseline rejected, and the reason
KD5 makes the production gate judge against the server-held topic too.

The recorded cost of that choice carries over: `news.title` is one line, so it is a thin angle
statement. If the post-ship result is null, "the angle statement was too thin to discriminate" is a
live alternative explanation and must be reported as one.

## Instrument

**The same script, the same judge, the same schema.** `scripts/eng276-angle-dilution.ts` on Sonnet 4.5
through `judgeGrounded`, asking production's substantiation question against the angle.

**This is deliberately NOT the gate's own relevance judge.** Measuring the gate with the gate's own
question would ask "did the thing I installed do what I installed it to do?", which it will answer yes
to by construction. The baseline's instrument is the only one whose reading is comparable to the
baseline's number — that is what makes this a before/after at all, and it is why the script must not be
"improved" between the two runs. Extend it only if the corpus query needs the post-ship window.

## Fixed before the first call

| | |
| -- | -- |
| **Primary** | Median off-angle share of the evidence budget, post-ship bodies |
| **Comparator** | 21.5% / 29.2% (the two baseline arms), ~25% median |
| **Success** | The post-ship median falls below the baseline median |
| **Reported either way** | Yes — R10 says "whichever way it points" |
| **Failure guard** | Judged sources only; a failed judgement leaves BOTH numerator and denominator, exactly as the baseline did. Above a 10% failure share the headline is suppressed, not footnoted |
| **Secondary** | Count of bodies majority off-angle (baseline: 2 of 18) |

## The other half: the two audited cases

Independent of the corpus measurement, and runnable the day the gate deploys:

- **AE1 replay** — the Panama City roundup, against the deployed gate. Must be blocked with reason
  `off_topic`.
- **AE2 replay** — the APME FX paid release. Must be blocked with reason `paid_placement`, on a host
  that is not a press-release wire.

Both already pass against replayed fixtures in `src/lib/ai/__tests__/source-quality.test.ts`. The
post-deploy replay proves the *wiring*, which a unit test cannot: that the head slice reaches the
scanner and the judge reaches the survivor on the real path.

## Confounds to state in the results doc, not to control for

- **ENG-335 shipped first** (2026-08-18). Post-ship bodies also carry its recency ranking, so a fall in
  off-angle share is attributable to "the ranking work" and not cleanly to this gate alone. Splitting
  them would need a corpus written between the two deploys, which is a few days of one workspace's
  output — too thin to be worth the claim.
- **The gate removes the worst sources before the writer sees them**, so a fall is partly definitional.
  That is the intended mechanism, not a measurement artefact; say so plainly rather than discounting it.
- **A refill round adds sources** that the baseline corpus never had, which can move the denominator in
  either direction.
