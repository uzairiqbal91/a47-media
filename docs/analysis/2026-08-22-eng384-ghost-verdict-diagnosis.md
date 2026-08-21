# ENG-384 — The "replayed" §15 verdict was a fabrication the code never checked

**Date:** 2026-08-22 · **Author:** Claude (session with Andre) · **Ticket:** ENG-384 · **Feeds:** ENG-313 (publish-block decision, binding re-check 2026-08-24) · **Fix PR:** `fix/eng384-ground-the-judges-evidence`

## The question the ticket asked

Content output `67cd33a0` (Daman Markets, 2026-08-17) shipped with a body containing zero
occurrences of "the move is being driven by", yet its final §15 verdict says `violated`, carrying a
violation entry character-identical to the pre-repair one. The ticket named two candidate
mechanisms: the record writer copies preRepair's violations into `final`, or the final judge was
handed the pre-repair body. **Both are disproven.** The mechanism is a third thing.

## Mechanical facts (all reproducible read-only; scripts in the session scratchpad)

1. **The record's two verdicts are two real, independent judge calls.** `preRepair.checkedAt`
   17:52:03.576 / `latencyMs` 3854; `final.checkedAt` 17:52:17.928 / `latencyMs` 4673. A copy would
   carry identical telemetry. Not a copy.
2. **The final judge was handed the clean body.** The stored `guideline_verdict_body_hash` equals
   `guidelineBodyHash(id, resolveArticleBody(content).body)` recomputed today — an exact match. The
   hash is stamped over `pass.body`, which in `runGuidelineCheckPass` is the same local variable
   (`attempt.body`) passed to the final judge; no code path lets them diverge, in the deployed
   commit (`6f0583d6`, live from 07:12 UTC, hours before the 17:52 incident) as now. Not a
   wrong-body handoff. (This also rules out a post-insert edit — ENG-392's stale-verdict gap —
   which would have broken the hash.)
3. **The client's rule quotes its own banned phrase.** Daman guideline v2 (`697b3b7a`, approved):
   *“Never retire formulaic phrases like "markets head into" and "the move is being driven by" —
   use specific, concrete language instead.”* So the phrase the verdict cites was in the judge's
   prompt on every call — inside the RULES block, never the article.
4. **A second production row has the identical signature.** `293b58c7` (2026-08-18, workspace
   `428450e4`): rule *“Never use formal academic transitions like 'Furthermore,' 'Moreover,' 'In
   conclusion'”*; repair accepted; final verdict char-identical to preRepair, citing *“Furthermore,
   they wanted protecting rights under the Malaysia Agreement 1963”*. The stored body contains no
   "Furthermore"/"Moreover"/"In conclusion" anywhere — but it DOES contain "they wanted protecting
   rights under the Malaysia Agreement 1963" (position 4132), without the transition word. Hash
   matches here too.

## The mechanism

The judge **fabricates a violation from the example phrases quoted inside the rule text**, and
nothing in the code ever checked the judge's cited evidence against the body. Row 4's detail shows
the anatomy: the final judge read the repaired sentence (sans "Furthermore, "), read 'Furthermore,'
in the rule, and reassembled the pre-repair sentence as its citation. At temperature 0, with the
rules block identical across both calls and the completion anchored on it, the fabrication
reproduces the pre-repair verdict **character-for-character** — which is what made an independent
hallucination look like a stored-record replay. (The honest contrast: `c3c81370`, where a required
phrase really was missing both times, produced *different* wording across its two calls.)

The standing lesson — "a judge's quote must be grepped, not trusted" — was applied by every human
reading of these records (ENG-382's SQL `position()` sweep) and by no line of code.

## The fix (this PR)

`checkGuidelineCompliance` now requires each violation to carry `evidence`: the offending passage
copied verbatim from the article, or `null` for omission-class violations (a missing required
phrase has no passage to quote). After parsing, the code greps: a violation whose evidence is not
in the judged body (normalised for quotes/dashes/markdown/citation-markers/whitespace/case) is
moved to `ungroundedViolations` on the record — kept for forensics, excluded from the outcome,
never repaired, never blocking. The failure direction is deliberate: the check can only kill a
violation the judge itself evidenced and the body checkably lacks; evidence-less violations stand.
This also stops the live harm that predates any blocking decision: both incidents sent a clean
article through a pointless model rewrite because a fabricated first verdict armed the repair.

`JUDGE_MAX_TOKENS` rises 2,000 → 2,600: evidence lengthens the worst-case response, and a cap under
the model's own output records `judge_failed`, which publishes (the ENG-271 shape).

## Production correction (two rows, receipted)

`67cd33a0` and `293b58c7` are corrected to what the fixed judge would have written: column
`compliant`, `final.violations` moved to `final.ungroundedViolations`, original values preserved
verbatim in an `eng384Correction` receipt inside `guideline_check`. `preRepair` untouched (never
overwritten, per KTD10). The script re-verifies every precondition at write time (column still
`violated`, hash still matching, phrase still absent) and re-runs the ENG-385 census after.
`c3c81370` is deliberately NOT corrected — its violation (a required phrase genuinely absent after
an "accepted" repair failed to add it) is real, and the final judge catching it is the system
working.

## What this does to ENG-313's evidence

Of the 3 "production violations" in the ENG-368 census the blocking decision rests on, `67cd33a0`
is now instrument-fabricated (this ticket), and ENG-382's reading already scored the other two as
one judge over-fire and one defensible-but-uncalibrated rule application. Under blocking, both
fabricated-verdict rows would have refused compliant client work with no operator recourse — the
repair had already succeeded, and re-clearing would re-judge into the same fabrication. The
grounding check removes that class.
