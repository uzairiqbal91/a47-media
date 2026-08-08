---
title: "ENG-126 anti-slop baseline — before-figure, residual, and the false-positive arm"
date: "2026-08-04"
category: "code-quality"
module: "src/lib/content/slop/, scripts/slop-baseline.ts"
problem_type: "measurement"
component: "content_generation"
severity: "high"
applies_when:
  - reading a slop rate to decide whether to enable auto-fix
  - re-running scripts/slop-baseline.ts
  - comparing a residual against the before-figure
tags:
  - measurement
  - anti-slop
  - eng-126
  - baseline
  - instrumentation
---

# ENG-126 — anti-slop baseline

> ## ⚠️ THE ABSOLUTE LEVELS BELOW ARE STALE. THE DELTAS ARE NOT.
>
> A review on 2026-08-04, after this report was generated, found that **this harness does not scan
> what production scans.** `scorePiece` calls `scanText` on the raw body; `runDeterministicStage`
> masks first — verbatim quotations, code blocks, outlet names and the Sources footnote are covered
> before scanning. So every absolute level here (the 79.5% headline, the per-format and per-rule
> instance counts, and the repair-class split the stop conditions turn on) is measured over a string
> production never sees.
>
> The before/after **delta** survives, because both halves use this same raw scan. The **level** does
> not, and the direction is genuinely unknown per rule — masking removes em dashes from the numerator
> *and* words from the denominator, so the sign is indeterminate. It is not "conservative".
>
> **A second defect reaches exactly one section of this report, and it is not the one first reported
> here.** The em dash rate gate divides dashes by `text.trim().split(/\s+/)`, and `MASK_FILL` is not
> whitespace, so a masked region collapses to one word and the gate can fire on a piece whose true
> density is below threshold. That gate runs on masked text — which means it **cannot** touch the
> `--scan` numbers above (they never mask), and **does** touch the **Residual (R21)** section, which
> routes through `filterForBaseline` → `runDeterministicStage`. An earlier version of this banner
> attributed it to the stop-condition-2 cells; that was wrong, and the correction matters because it
> changes which number is suspect.
>
> **Consequence for stop condition 2:** the 9.2% mechanical fraction and its 39.0% upper bound are
> affected by the raw-vs-masked defect alone. The verdict may well survive — the floor was 50% and
> the upper bound misses it widely — but it has not been re-derived, so read "FIRED" as unconfirmed
> rather than settled. (An earlier version of this banner cited the upper bound as 42.0%; that is the
> superseded figure from `anti-slop-filter-stop-conditions-fired.md`, taken before the em-dash
> appositive classifier was tightened. This report's own table is canonical.)
>
> **Consequence for stop condition 1:** the corpus was deleted as contaminated (see
> `anti-slop-filter-stop-conditions-fired.md`). NOT EVALUABLE remains correct for a stronger reason
> than the one recorded below — and the "the corpus was built and is below the floor" wording further
> down no longer reproduces, since the fixture is gone and the harness now reports it as absent.
>
> **This file is machine-generated** (`scripts/slop-baseline.ts` overwrites it wholesale), so the
> durable form of this warning lives in `renderBaselineReport` and reprints on every run. A
> hand-added banner would be deleted by the very re-derivation it asks for — which is what would have
> happened to this one.

> ## ⚠️ UPDATE 2026-08-08 — "EVERY RULE SHIPS DETECT-AND-RECORD ONLY" NO LONGER DESCRIBES THE SYSTEM
>
> The False-positive arm (R28) section below still reads *"Every rule therefore ships
> DETECT-AND-RECORD ONLY (R28)"*. That was true on 2026-08-04 and is false for four rules today.
> `SHIPPED_SLOP_CONFIG.detectOnly` still holds **all 31** catalogue patterns, so `filterText` edits
> nothing at any seam — but ENG-250 (U14) wired a separate whole-piece annotation loop
> (`src/lib/content/slop/enforce-constraints.ts`), licensed by `SEAM_EDITABLE_PATTERN_IDS` rather
> than by `detectOnly`, and the four **lens constraint** rules now edit real client articles at the
> writer text seam. ENG-268 (PR #546) then retired "converge or ship the original" for "ship the best
> gate-clean candidate that strictly improves". Enforcement was widened to **all** workspaces on
> 2026-08-08.
>
> **No table below changes.** This report scores the 27 documented *tells*, which exclude the four
> lens constraints by construction. The measurement stands; only the sentence about deployment state
> is superseded. For current state see
> `docs/solutions/conventions/a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md`.
>
> Unlike the note above, this banner is now durable: the generating sentence itself was corrected at
> `scripts/slop-baseline.ts`, so a re-run reprints the scoped version rather than the false one.

Run 2026-08-04 · config `shipped` · **no model calls** · read-only.

**Both absolute counts below are FLOORS, not rates.** The catalogue is 27 documented patterns; that
is what is written down, not what exists. A residual of zero would mean "no documented tell
survives", never "the writing is good" — the subjective half was measured by ENG-126 and does not
reproduce.

**Audio and video rows are excluded from every reader-facing claim.** Those rows store SSML markup
and production direction rather than prose. They are scored and shown, and they mean nothing about
reader-facing quality.

## Headline

**79.5% of 914 pieces carry at least one flag** from the expanded catalogue.
Reader-facing cohorts only: **77.9%** of 845 pieces.

## Pre-registered stop conditions

| condition | verdict | detail |
|---|---|---|
| 2 — instance repair-class split (text cohort) | **FIRED — stop before U3** | 343/3728 instances mechanical = 9.2% (floor 50%) |
| 1 — per-rule human vs generated flags/1k | **NOT EVALUABLE** | the corpus was built and is below R28’s floor, so no rate exists to compare — the condition neither fires nor clears |

## Before-figure, by format

| format | pieces | any tell | words | instances | flags/1k words |
|---|---:|---:|---:|---:|---:|
| graphic | 562 | 70.1% | 80111 | 864 | 10.79 |
| text | 283 | 93.3% | 138106 | 3728 | 26.99 |
| audio | 65 | 100.0% | 52569 | 1477 | 28.10 |
| video | 4 | 100.0% | 3073 | 39 | 12.69 |

## Before-figure, by prompt path

| prompt path | pieces | any tell | words | instances | flags/1k words |
|---|---:|---:|---:|---:|---:|
| carousel prompt — NO rules | 562 | 70.1% | 80111 | 864 | 10.79 |
| text prompts — rules present | 196 | 98.0% | 88039 | 2711 | 30.79 |
| freeform prompt — NO rules | 87 | 82.8% | 50067 | 1017 | 20.31 |
| Audio Short — other | 58 | 100.0% | 38322 | 1140 | 29.75 |
| Podcast (2-person, 5-10 min) — other | 7 | 100.0% | 14247 | 337 | 23.65 |
| 30-60 second video — other | 3 | 100.0% | 2491 | 17 | 6.82 |
| 30-second video — other | 1 | 100.0% | 582 | 22 | 37.80 |

## Before-figure, by spec

| spec | pieces | any tell | words | instances | flags/1k words |
|---|---:|---:|---:|---:|---:|
| Carousel 5 | 267 | 61.4% | 28374 | 327 | 11.52 |
| Carousel 7 | 176 | 76.7% | 27714 | 318 | 11.47 |
| Carousel 10 | 101 | 83.2% | 23295 | 202 | 8.67 |
| Custom Text | 78 | 85.9% | 48370 | 981 | 20.28 |
| Newsletter | 64 | 100.0% | 28897 | 1103 | 38.17 |
| LinkedIn Post | 63 | 100.0% | 20135 | 685 | 34.02 |
| Audio Short | 58 | 100.0% | 38322 | 1140 | 29.75 |
| Tweet Thread 12 | 24 | 100.0% | 10707 | 288 | 26.90 |
| Blog Post Long | 21 | 100.0% | 21952 | 523 | 23.82 |
| Quote Card | 16 | 68.8% | 681 | 17 | 24.96 |
| Tweet Thread 5 | 13 | 100.0% | 2506 | 49 | 19.55 |
| Text Post | 9 | 55.6% | 1697 | 36 | 21.21 |
| Podcast (2-person, 5-10 min) | 7 | 100.0% | 14247 | 337 | 23.65 |
| Tweet Thread 8 | 6 | 33.3% | 1424 | 10 | 7.02 |
| Blog Post Short | 5 | 100.0% | 2418 | 53 | 21.92 |
| 30-60 second video | 3 | 100.0% | 2491 | 17 | 6.82 |
| Single-page carousel | 2 | 0.0% | 47 | 0 | 0.00 |
| 30-second video | 1 | 100.0% | 582 | 22 | 37.80 |

## Per-rule flags per 1,000 words — reader-facing generated cohort

This is the comparator the first stop condition reads. A per-piece tell rate cannot supply it.

| rule | repair | audience | instances | pieces | flags/1k words |
|---|---|---|---:|---:|---:|
| em-dash | mechanical | reader_only | 1314 | 199 | 6.02 |
| often-empty-adverbs | mechanical | audience_agnostic | 1042 | 332 | 4.78 |
| rule-of-three | structural | audience_agnostic | 649 | 337 | 2.97 |
| dramatic-fragmentation | structural | audience_agnostic | 520 | 249 | 2.38 |
| colon-reveal | structural | audience_agnostic | 466 | 251 | 2.14 |
| title-case-heading | mechanical | reader_only | 175 | 44 | 0.80 |
| banned-vocabulary | mechanical | audience_agnostic | 125 | 93 | 0.57 |
| rhetorical-trope-opener | structural | audience_agnostic | 53 | 43 | 0.24 |
| superficial-ing | structural | audience_agnostic | 50 | 41 | 0.23 |
| copula-avoidance | mechanical | audience_agnostic | 41 | 28 | 0.19 |
| mid-sentence-bold | mechanical | reader_only | 39 | 16 | 0.18 |
| vague-attribution | structural | audience_agnostic | 28 | 16 | 0.13 |
| curly-quotes | mechanical | reader_only | 27 | 15 | 0.12 |
| excessive-hedging | mechanical | audience_agnostic | 23 | 14 | 0.11 |
| negative-parallelism | structural | audience_agnostic | 16 | 15 | 0.07 |
| fake-profound-kicker | structural | audience_agnostic | 10 | 10 | 0.05 |
| faux-insight-setup | structural | audience_agnostic | 5 | 5 | 0.02 |
| filler-phrases | mechanical | audience_agnostic | 2 | 2 | 0.01 |
| generic-conclusion | structural | audience_agnostic | 2 | 2 | 0.01 |
| false-ranges | mechanical | audience_agnostic | 2 | 2 | 0.01 |
| sycophantic-tone | mechanical | audience_agnostic | 2 | 2 | 0.01 |
| knowledge-cutoff-disclaimer | structural | audience_agnostic | 1 | 1 | 0.00 |
| emoji-in-heading | mechanical | reader_only | 0 | 0 | 0.00 |
| inline-header-vertical-list | structural | reader_only | 0 | 0 | 0.00 |
| synonym-cycling | structural | audience_agnostic | 0 | 0 | 0.00 |
| chatbot-artifacts | mechanical | audience_agnostic | 0 | 0 | 0.00 |
| challenges-future-prospects | structural | audience_agnostic | 0 | 0 | 0.00 |

## Repair-class split over classified flag instances

Instances, not patterns. Em dashes are the largest single rule and their repair class is decided per
instance, so a pattern-level label on that one rule would decide the gate by itself.

| cohort | mechanical | ambiguous | structural | total | mechanical fraction | upper bound |
|---|---:|---:|---:|---:|---:|---:|
| text | 343 | 2159 | 1226 | 3728 | 9.2% | 39.0% |
| graphic | 47 | 243 | 574 | 864 | 5.4% | 9.3% |

**Upper bound** counts EVERY em dash instance as mechanical, including the ones KTD4 and R25 both
refuse. It exists so the gate's verdict can be checked for robustness: if the fraction misses the
floor at the upper bound too, no re-reading of the em dash classification reverses it.

### Em dash sub-classes (reader-facing cohorts)

| sub-class | instances | mechanically repairable |
|---|---:|---|
| independent-clause | 692 | no |
| paired-no-comma | 178 | no |
| appositive | 170 | yes |
| paired-with-comma | 118 | no |
| colon-substitute | 103 | no |
| fragment-unresolved | 46 | no |
| cluster | 7 | no |

## Residual (R21)

| cohort (residual) | pieces | any tell | words | instances | flags/1k words |
|---|---:|---:|---:|---:|---:|
| graphic | 562 | 69.2% | 80106 | 810 | 10.11 |
| text | 283 | 92.6% | 138129 | 3366 | 24.37 |

Residual is produced by applying the filter to each frozen-sample body offline and re-scoring it
(R21) — not by re-scanning unfiltered rows, which returns the same number forever.

**This is the DETERMINISTIC half only, at full aggression.** The structural stage needs a model call
per flagged sentence, and a residual costing thousands of them is not a measurement anyone reruns.
So this number is what span edits alone remove, which is why it tracks the mechanical instance
fraction rather than the total flag count. It is also measured with every rule auto-fixing, because
R28's detect-only list is a deployment gate rather than a property of the transform.

## False-positive arm (R28)

Not produced. **No rate is reported: the corpus is below R28's floor.** 24 pieces across 1 workspaces is below the floor (40/5); no rate may be read from it. Printing per-rule rates from 24 pieces across 1 workspace(s) would produce numbers that read as a measurement and would decide which rules edit a masthead's voice. Every rule therefore ships DETECT-AND-RECORD ONLY (R28), and the first stop condition is NOT EVALUABLE — it neither fires nor clears.

## Findings

- **Lens payload reaches the writer.** 40/40 sampled `lens_versions.json_payload` rows carry the flat six-string shape `lensDataToMarkdown` expects. The deferred type mismatch is NOT live.
