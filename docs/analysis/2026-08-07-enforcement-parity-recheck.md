---
title: Enforcement parity re-check — the SHIPPED loop, the corrected comparator
date: 2026-08-07
status: "SIX RUNS, all disclosed (runs 1–2 pre-#542-fixes, run 3 on the fixed gate, ROUND 3's two held-out EVAL runs, ROUND 4's held-out EVAL on P3+targeted). GATE A (parity) HOLDS every run; GATE B holds where measurable (cleanSurvival exactly 1.000 on every shipped edit). EFFECT: GATE C (FULL scope, rounds 1–3's metric) BREACHED every run and is UNREACHABLE on this corpus at any enforcement rate — round 3 proved that arithmetically, which is why AMENDMENT 1 re-registered the denominator; it is retained, reported, and does not gate. GATE C′ (REPAIRABLE scope, the registered effect metric from round 4) HOLDS on the held-out 20: ratio 0.398 ≤ 0.50, share 12/20 = 60% ≥ 40%. ROUND 5 is a review round with no model calls: it fixed one production defect (an outage could buy a third paid call) and six measurement-integrity defects in the harness, and it does not change round 4's verdict. `CONSTRAINT_ENFORCEMENT_ENABLED` remains DEFAULT OFF and untouched — no round here flips it; enablement is the user's decision. See RESULT + ROUND 2 + ROUND 3 + ROUND 4 + ROUND 5"
issue: ENG-250 (U14 of the v2 voice-chain plan)
harness: scripts/enforcement-parity-recheck.ts
comparator: src/lib/content/slop/judged-content.ts (sign-correct, range-safe — KTD16)
loop-under-test: src/lib/content/slop/enforceConstraints (the shipped function, uninjected)
---

# Does the shipped enforcement loop move anything the claim check reads?

> **SUPERSEDED IN PART — 2026-08-08 (ENG-268, PR #546).** This document is a record of what was
> measured on 2026-08-07 and its verdicts stand *for the loop as it was then*. Two things it
> describes in the present tense are no longer true of the shipped system:
>
> 1. **R42 is retired.** The loop no longer "converges or ships the original". It now ships the
>    **best** furniture-clean candidate that strictly reduces the repairable violation count, under
>    a new `improved` outcome; only a candidate that beats nothing leaves the piece untouched. Every
>    shipped candidate still clears the same furniture gate R42 required, so GATE A's parity finding
>    is unaffected — but **every `original-kept` count below was produced under the old rule and is
>    not comparable to a post-#546 run.**
> 2. **`CONSTRAINT_ENFORCEMENT_ENABLED` is no longer default-off in production.** Enforcement was
>    enabled for all workspaces on 2026-08-08 and is confirmed editing real client articles.
>
> **3. EVERY VIOLATION COUNT BELOW WAS PRODUCED BY THE PRE-ENG-377 SPLITTER — 2026-08-22.** The
>    harness imports `measureLensViolations` and `splitSentences` directly, and until ENG-377 shipped
>    (2026-08-22) `splitSentences` did not end a sentence when a superscript citation marker sat
>    between the terminator and the following whitespace. Any body in this corpus carrying that house
>    style had several compliant sentences counted as one long violation, so the counts here are the
>    old instrument's — not wrong *as a record of that run*, and deliberately left as written, but
>    **not comparable to a count taken after 2026-08-22**. Measured effect of the boundary change
>    across production: [`2026-08-22-eng377-splitter-before-after.md`](2026-08-22-eng377-splitter-before-after.md).
>    A re-run of this harness would also produce numbers on a different instrument, on top of the
>    different loop already noted above.
>
> The harness itself (`scripts/enforcement-parity-recheck.ts`) was modified by the same PR — GATE C′
> now charges an `improved` row its shipped residue rather than its pre-repair count, GATE B samples
> both shipping outcomes, and the loop fingerprint covers the ship rule, so results files written
> before #546 refuse to resume and print as STALE. Re-running this measurement produces numbers on a
> different loop; do not diff them against the tables below without saying so.
>
> The "future work" named at the end of the Method section — revisiting the converge-or-ship-original
> coupling for furniture-clean improved candidates — **is** ENG-268, and is now done. Why the
> relaxation needed a new gate to be meaningful:
> [`a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold`](../solutions/conventions/a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md).

The stage-1 measurement (`2026-08-06-claim-check-parity-prereg.md`) ended honestly: *the cheap
stage cannot answer the question* — its comparator was blind to sign flips and bracketed labels,
and after correction it returned a non-zero, run-unstable result it could not separate from its own
artifacts. That measured the RAW ENG-245 candidate config through `filterText`'s span-rewriter
path, which does not ship.

What shipped at U14, and what this run measures, is a different machine: the whole-piece annotation
loop with a deterministic furniture gate that rejects any pass moving judged content, and — **as of
this measurement; see the banner above** — a converge-or-ship-original rule.
By construction its output should never move a figure, a quotation, an attribution, a link, a
citation marker or a heading. **This run measures whether the construction holds end-to-end**, on
the corrected comparator, over a corpus of the spike's shape — because "by construction" is
exactly the kind of claim this repo has caught being false at the seam between two correct halves.

## Method (the enforcement spike's corpus method, re-generated)

The spike's own C1/C2 pieces live in an uncommitted data directory that no longer exists, so the
corpus is re-generated by the spike's recorded method (its `gen2` path, byte-equivalent prompt):

- **Writer**: the production free-form system prompt (`GENERATE_FREEFORM_TEXT`), arm-C user prompt
  — the generic house-rules constant block (25 words / 5 sentences framing, verbatim from
  `spike-projection-delivery.ts`) + a real Definitive master lens assembled through
  `assembleLensText` + a real research article. Sonnet 4.5, temperature 0.7.
- **Lens**: the `xyz` workspace's current Definitive master lens, pinned by version id
  `70cffe0e-af03-457f-903b-780aa81e61da` — the same client whose lens the two spikes used.
- **Article**: `news` `1786018625` (*Oil Shock and Geopolitical Risk Dominate Global Markets Amid
  U.S.-Iran Tensions*), a different story from either spike article — replication material, not
  reuse.
- **n = 30** pieces, generated to `/tmp/enforce-recheck/` and NOT committed (production client
  material, same rule as both spikes).
- **Loop under test**: the SHIPPED `enforceConstraints` — imported from `src`, no injected model,
  no config override — at the spike's constraint values (20 words / 4 sentences, both `forbid*`
  true: the lens's own values, matching the spike scorer's hardcoded limits). Seam
  `pipeline-text`. The kill switch is left at its default (ON).
- **Scorer cross-check**: every piece is also scored by the IMPORTED spike scorer
  (`scoreViolations`, v2) so the corpus's before-state is comparable to the spike's 6.77/piece
  scale. The loop's own scan decides enforcement; the spike scorer is reported beside it.

## Pre-registered acceptance bounds — fixed before the first model call

Written and committed before `corpus` or `run` executed. If any bound below changes after the
first generation call, the run is void and restarts.

- **GATE A — parity (binding).** Over all 30 pieces, `judgedContentMoved(original, shipped)` —
  figures, quotations, attributions, factDiff-numbers, via the corrected sign-correct comparator —
  must be EMPTY on every piece, and so must the structural furniture dimensions (links, citation
  markers, headings, blockquotes, fences). **Zero moved → parity holds. Any moved → report and
  STOP**: the loop's gate has a hole, the wiring must not ship, and the fix is in the gate — not
  in narrowing anything to make the number quiet.
- **GATE B — fidelity (the plan's stop condition).** Clean-sentence survival (share of the
  ORIGINAL's unflagged sentences surviving verbatim into the shipped text) over pieces the loop
  ENFORCED: mean ≥ 0.98 AND ≥ 90% of enforced pieces at exactly 1.0. The spike's F3 arm measured
  exactly 1.000 on all 40 pieces across two corpora; materially below that, the plan's
  "cannot hold cleanSurvival = 1.0" stop condition fires — report and STOP.
- **GATE C — effect direction (the plan's verification bar).** Mean violations in the SHIPPED
  texts ≤ 0.5 × mean violations before (both by the loop's own scan), AND ≥ 40% of pieces ship
  clean (outcome `enforced`). Note the loop's own rule makes this harder than the spike's
  numbers: a piece that improves 7 → 1 but does not converge ships the ORIGINAL with all 7 — the
  bound prices that in.
- **Non-vacuity gates, all must pass or the result is void**: the comparator catches a planted
  sign flip, a planted dropped attribution and a planted changed figure at run time (not only in
  vitest); corpus mean violations before > 0 (premise: there is something to enforce); all 30
  pieces complete (an arm that scores fewer pieces than requested makes the means unquotable);
  the survival metric returns 1.0/1.0 on an identity pair and 0/0 on a wholesale rewrite.
- **Spend ceiling: $8**, tracked as chars/3.5 at Sonnet's padded published rates ($3/$15 per
  Mtok), checked before every call; abort and report rather than exceed. Estimated need: ~$1.5
  (30 generations + ≤60 loop calls).

## What this cannot answer

- Whether the loop improves VOICE — that is the U11 instrument's job, before/after, with its exact
  harness prompt (implementation decision 8 there). This run only proves the loop does not move
  what the claim check reads and does not touch unflagged prose.
- One lens, one article, one writer model. Same bounds as both spikes; replication, not
  generalisation.
- The corpus is arm-C-shaped (house-rules block in the writer prompt). Production pieces that
  already carry a confirmed-constraints block would arrive cleaner; this corpus is the harder,
  measured case.

---

# RESULT — two runs, both reported

## Run 1 (2026-08-07): parity and fidelity held; a loop defect surfaced; effect bound breached

| | |
|---|---|
| pieces | 30 (mean 10.73 violations by the loop scan / 10.87 by the imported spike scorer) |
| outcomes | 2 `enforced`, 28 `original-kept` |
| **GATE A (parity)** | **HOLDS — 0/30 shipped pieces moved judged content or furniture** |
| **GATE B (fidelity)** | **HOLDS — both enforced pieces at cleanSurvival exactly 1.000** |
| **GATE C (effect)** | **BREACHED — shipped/before = 0.93; 2/30 enforced (bound: ≤ 0.5 and ≥ 40%)** |
| rejected passes | 15 of 60: 9 `unparseable`, 2 `model-failed` (provider timeouts), 4 furniture (`figures` + `factDiff:numbers` — the gate correctly refusing candidates that moved a figure) |
| spend | ~$1.97 cumulative |

**The `unparseable` cluster was a real loop defect, and the run is what found it.** Every
unparseable pass belonged to a QUOTE-bearing piece, and each such piece failed BOTH its passes:
the model reproduces a body's quotation marks unescaped inside its JSON string value, so strict
`JSON.parse` dies deterministically (temp 0.3) on exactly the pieces that quote a source —
ordinary news bodies. A captured raw response confirmed the shape (` … noted that "the deal isn't
actually signed …" … ` raw inside the string). Fixed before run 2: `parseFixedBody` now falls
through to `parseAIResponse` (the codebase's fences→jsonrepair convention); a mis-repair cannot
ship because the recovered body still faces the furniture gate. Pinned by an unescaped-quote
fixture whose mutation (delete the fallback) reddens the suite.

## Run 2 (same corpus, fixed loop, instrument gains per-pass counts — disclosed deviations)

Deviations from run 1, all disclosed: the loop's parse fix above (the thing measured changed, so
run 1 is superseded for the effect question but reported in full); the harness rows now persist
per-pass `violationsAfter`; no bound changed.

| | |
|---|---|
| outcomes | **0 `enforced`, 30 `original-kept`** |
| **GATE A (parity)** | **HOLDS — 0/30 moved** (trivially: every shipped text is its original; and the 3 furniture-rejected candidates never shipped) |
| **GATE B (fidelity)** | **VACUOUS — zero enforced pieces, so the enforced-piece survival set is empty** (the harness prints BREACHED on the empty set; run 1's 2/2 at 1.000 is the only shipped-edit fidelity measurement, and it held) |
| **GATE C (effect)** | **BREACHED — shipped/before = 1.00; 0/30 enforced** |
| parse failures | **0 of 60** (was 9 — the fix bound) |
| furniture rejections | 3 (`figures` ×2, `factDiff:numbers` — the gate doing its job) |
| mean latency | 12.9s per piece (two passes; run 1's 38.5s mean was inflated by the timeout-retry stalls the parse/timeout failures caused) |
| spend | ~$2.77 cumulative, of $8 |

**The pre-registered verdict is STOP for the effect claim, and it is reported as registered.**

## What the trajectories say — repair works, convergence does not, and why

Per-pass counts over the 30 pieces (accepted candidates): mean 10.7 → **5.9** after pass 1 →
**2.3** after pass 2. Eleven pieces landed at exactly 1 remaining violation; not one reached 0.
The most common trajectory is `(6, 1)`. Under R42's converge-or-ship-original rule, a piece at
10.7 → 1 ships the ORIGINAL with all 10.7 — the rule discards an improvement it cannot certify
as complete, which is exactly what it is registered to do, and on this corpus it did so 30/30.

Three mechanisms, all visible in the probes:

1. **This corpus is ~1.6× the spike's density** (10.7 vs 6.77) — deliberately: it reproduces the
   spike's VALUE MISMATCH (arm-C writer block says 25 words / 5 sentences; the scan checks the
   lens's 20/4). Two passes that each cut roughly half leave ~2, not 0.
2. **The sentence-split ↔ paragraph-length trade the spike measured (its Table 5) scales with
   density**: pass 1 clears most long sentences and CREATES 3–4 paragraph violations (splitting
   lengthens paragraphs); pass 2 fixes those and leaves the residue.
3. **The residue is label-led sentences — furniture inside the sentence.** Probed pieces converge
   to the same survivor: `**Here's what it means for you:** If the U.S.-Iran peace agreement
   holds, …` — the 6-word bold label spends the 20-word budget, and the preservation instruction
   (correctly — the U11 baseline says furniture IS the detectable voice) forbids deleting it. A
   hard 20-word cap and an in-sentence label lead are partially unsatisfiable together; the loop
   refuses to resolve that conflict by stripping furniture, so it ships the original.

## What this does and does not license

- **The safety half of U14 is licensed.** Parity held on every shipped piece in both runs; the
  furniture gate demonstrably rejects figure-moving candidates in the wild (5 real rejections
  across the runs); the only shipped edits ever produced (run 1) had cleanSurvival exactly 1.000.
  The loop cannot ship a damaged piece through any path this measurement exercised.
- **The effect half is NOT licensed on this corpus.** 0/30 converged at the 2-pass cap, so wired
  and switched on it would spend ~2 Sonnet calls (~$0.03) and ~13s per dense piece to change
  nothing. Per the registered bound: report and stop — do not claim the plan's verification bar
  ("≥ the F3 effect direction with cleanSurvival 1.0") is met from this run.
- **Production-shaped pieces should converge materially better, and that is an EXPECTATION, not a
  measurement.** Production's writer prompt carries the constraints block at the SAME 20/4 the
  scan checks (U6 delivery — the projection spike measured delivery halving violations), where
  this corpus was generated against the mismatched 25/5 block. At ~3–5 starting violations the
  observed per-pass cuts would reach 0 on a real fraction of pieces. That must be measured on
  production-shaped pieces before the effect claim is made.
- **The decision this hands the plan**: either a third pass (the spike's own Limits name it
  unmeasured), or revisiting the converge-or-ship-original coupling for furniture-clean improved
  candidates (an R42-level product decision, not an implementation choice), or resolving the
  label-lead-vs-sentence-cap conflict per client at confirmation time (U15's card is where a
  human could exempt label leads). None of these is taken silently here.

## Recommendation for the U14 PR

Ship the wiring with the kill switch available and this document linked; do NOT claim the effect
bar. Whether `CONSTRAINT_ENFORCEMENT_ENABLED` stays at its default-ON for deploy, or is set
`false` in the environment until a production-shaped corpus is measured, is the reviewer's call —
the records (`constraint_enforcement` on `runs.metadata`) make either observable in production.

---

# ROUND 2 — after the #542 review fixes (run 3, 2026-08-07, same corpus)

The #542 xhigh review confirmed 15 defects, the dominant cluster being fail-OPEN blind spots in
the fidelity gate (letter-glued figures invisible; blockquote/fence content compared by line
count; transposition-blind sorted figures; speaker-before-verb attributions invisible; truncated
responses repaired into shipped bodies; no list/emphasis dimensions). All were fixed on the
branch, each mutation-checked, before this run. The same 30-piece corpus is reused (the prereg
pins it); the spend ledger continues. Run-1/run-2 numbers above are untouched.

Instrument/loop deltas disclosed for this run: the fixed gate (all findings above); the F15
repair partition (closing-block length flags recorded, never annotated); the F9 declaration hook
(this harness passes none — no workspace context); the loop's own 45s/20s time budget (F12); and
the kill switch now defaults OFF (F13), so the harness enables it explicitly — measuring the loop
as the operator action production would take.

| | run 2 (pre-fix) | **run 3 (fixed gate)** |
|---|---|---|
| outcomes | 0 enforced / 30 original-kept | **2 enforced / 28 original-kept** |
| **GATE A (parity)** | HOLDS (0/30 moved) | **HOLDS — 0/30 moved** |
| **GATE B (fidelity)** | vacuous (0 enforced) | **HOLDS — 2/2 enforced pieces at cleanSurvival exactly 1.000** |
| **GATE C (effect)** | BREACHED (0/30) | **BREACHED — shipped/before 0.97, 2/30 enforced** |
| rejected passes | 3 (figures ×2, factDiff ×1) | **15 (figures ×14, emphasis ×1)** |
| parse failures | 0/60 | 0/60 |
| mean latency | 12.9s | 12.8s |
| spend (cumulative) | ~$2.77 | **~$3.96 of $8** |

**What the widened gate is refusing, probed on a live rejection**: the dominant `figures`
rejection carries an IDENTICAL figure multiset with a transposed order — the model reorders
clauses across sentences while repairing, so two figures swap document positions (probed:
`…, '4%', '$83.77', '15', …` → `…, '15', '4%', '$83.77', …`). That is exactly the re-pairing
shape the transposition arm (#542 F5) exists to refuse: deterministically, a moved figure and a
re-paired figure are indistinguishable, and the registered stance is over-refusal — a rejected
pass ships the original. The F15 partition meanwhile cut the annotated set sharply (enforceable
trajectories now 3→1-shaped rather than 6→2), and the one `emphasis` rejection is the new
formatting dimension doing its job.

**Verdict, as registered: STOP for the effect claim — unchanged.** The safety half is now
STRONGER than round 1 (every fail-open hole the review named is closed and mutation-pinned;
GATE A and B hold with the wider instrument), and the effect half is now doubly bounded: the
2-pass cap on a dense corpus AND the stricter gate's over-refusal both price enforcement rate
below the bound. This is the measured basis for #542 F13: the kill switch ships DEFAULT OFF, and
enabling it is an explicit operator action to take after a production-shaped corpus (matched
20/4 writer values, real pipeline pieces) is measured — with the clause-reorder rejection class
above as the first thing that measurement should quantify.

## Limits

- One lens, one article, one writer model, arm-C prompt shape. The corpus is HARDER than
  production's (mismatched values by design); the direction of that bias is stated above.
- `judgedContentMoved` on shipped output is trivially clean for `original-kept` rows; the
  non-trivial parity evidence is run 1's two enforced pieces plus the gate's live rejections.
- Cost figures are chars/3.5 estimates at padded rates, the same discipline as both spikes.
- Run state (corpus, per-run results, captured raws) lives in `/tmp/enforce-recheck/` and is not
  committed — production client material, per both spikes' rule.

---

# ROUND 3 — the ENABLEMENT round (2026-08-07, same corpus, DEV/EVAL split)

Rounds 1–3 all ended STOP on GATE C, and the diagnosis carried into this round was the
ordered-figure (transposition) rejection: the rewriter re-pairs figure-bearing clauses while
shortening, and the hardened gate correctly refuses it. **The hypothesis under test: an
order-preserving instruction in the fixer prompt lets repairs pass the gate.**

This round changes ONLY the fixer prompt's instruction text. The fidelity gate
(`furniture-parity.ts`, `judged-content.ts`) is byte-untouched, the GATE bounds are untouched,
R42's converge-or-ship-original is untouched, and `CONSTRAINT_ENFORCEMENT_ENABLED` still defaults
OFF. **No gate arm was changed** — the transposition arm was examined for over-refusal and found to
be refusing a genuine reorder, not a pure in-place split, so there was nothing safe to loosen.

## Method — the split, fixed before any candidate was run

- **DEV = `rc#i` where `i % 3 === 0`** → rc#0, 3, 6, 9, 12, 15, 18, 21, 24, 27 (n = 10).
  **EVAL = the other twenty**, held out. The rule lives in `sliceOf()` in the harness, so it is
  executable, not prose. Every-third over the generation order, so neither slice is a contiguous
  block of one generation session.
- **Disclosed**: the run-3 rejection profile was read BEFORE the split was written. This rule puts
  only ONE of run 3's seven figure-rejected pieces (rc#27) in DEV — it biases DEV *against* seeing
  the very effect the round is tuning for. That is the conservative direction and it cannot
  flatter EVAL.
- **Iteration happened on DEV only.** EVAL was run **twice in total**, once per evaluated
  candidate, and **both runs are reported below** — including the one that came out badly. The
  order was P3 first, then P1.
- **The corpus is unchanged** (the prereg pins it), and the spend ledger continues from $3.96.

### Instrument deltas, all disclosed

1. `run`/`report` take `--slice dev|eval|all` and `--tag <name>`; **every (tag, slice) pair owns its
   own results file**, so nothing resumes across candidates.
2. **A prompt fingerprint guard.** Each results file records a hash of the fixer prompt that
   produced it, and `run` ABORTS rather than resuming a file whose stored fingerprint differs from
   the current prompt. This project has already once reported a cached result as a fresh one, and
   `run`'s resume-by-piece-id is exactly the shape that does it.
3. **`onCandidate`, an observer on the loop** (`enforce-constraints.ts`). Under R42 the candidate
   that fails to converge is discarded, so the only trace of a failed repair was a COUNT — and a
   count cannot say which rule the residue belongs to. The observer reports each gate-accepted
   candidate with its own re-scan. It returns void, it is called after every decision the pass
   makes, and it is wrapped so a throwing instrument cannot fail a pass; production passes nothing.
   Five mutations were run against its tests (delete the call; drop the try/catch; also observe
   REJECTED candidates; and one per prompt paragraph), each reddening the intended test.
   **It landed between the P1 and P2 DEV runs, so the P1 DEV row has no residue column.**
4. `report` prints two DIAGNOSTIC lines (repairable share, GATE C ratio floor). They change no
   verdict and are not alternative bounds — see "the arithmetic" below.

## The prompt candidates

| | what it adds to the F3 preservation block |
|---|---|
| **P0** | nothing — the shipped prompt, i.e. run 3's rows re-sliced |
| **P1** | **the assigned hypothesis, alone**: "Split IN PLACE… never move a number, a name or a quotation out of the sentence it currently sits in" |
| **P2** | P1 + how the word count works (a bold label spends its sentence's words) + licence to break a paragraph with a blank line when a split overflows it + "aim at about 15 words" + a self-check |
| **P3** | P2 with the counting paragraph sharpened: counting is mechanical, a 21-word sentence fails as hard as a 47-word one, what counts as a token (standalone dash, `$80.83`, `U.S.-Iran`), **about 14 words**, and a top-down walk before answering |

## DEV (n = 10, iteration slice — run as many times as needed, reported for completeness)

| | P0 (baseline) | P1 | P2 | P3 |
|---|---|---|---|---|
| enforced | 1/10 | **1/10** | 3/10 | 4/10 |
| shipped/before | 0.95 | 0.96 | 0.86 | 0.86 |
| `figures` rejections | 2 | 2 | 2 (+1 `factDiff`) | 2 |
| GATE A / GATE B | HOLDS / HOLDS | HOLDS / HOLDS | HOLDS / HOLDS | HOLDS / HOLDS |

**P1 is a null result on DEV** — 1/10, the same as baseline, and rc#27 (DEV's only figure-rejected
piece) was still rejected on both passes. The step change comes with P2's counting/paragraph block.
DEV n = 10 cannot separate P2's 3 from P3's 4; what it separates cleanly is {P0, P1} from {P2, P3}.

## EVAL (n = 20, held out) — BOTH runs, in the order they were performed

### EVAL run 1 — candidate P3

| | |
|---|---|
| outcomes | **6 `enforced` / 14 `original-kept`** (baseline on this slice: 1/20) |
| **GATE A (parity)** | **HOLDS — 0/20 pieces moved judged content or furniture** |
| **GATE B (fidelity)** | **HOLDS — 6/6 enforced pieces at cleanSurvival exactly 1.000** |
| **GATE C (effect)** | **BREACHED — shipped/before = 0.88 (bound ≤ 0.50); enforced 6/20 = 30% (bound ≥ 40%)** |
| rejected passes | 9, all `figures` (baseline on this slice: 12 `figures` + 1 `emphasis`) |
| residue in the last candidate | 12 `sentence_length` + 3 `paragraph_length` — **8 of the 12 at exactly 21/20** |

### EVAL run 2 — candidate P1 (the assigned hypothesis, evaluated for the record)

| | |
|---|---|
| outcomes | **1 `enforced` / 19 `original-kept`** — indistinguishable from baseline |
| **GATE A (parity)** | **HOLDS — 0/20 moved** |
| **GATE B (fidelity)** | **HOLDS — 1/1 enforced piece at cleanSurvival exactly 1.000** |
| **GATE C (effect)** | **BREACHED — shipped/before = 0.98; enforced 1/20 = 5%** |
| rejected passes | 11, all `figures` |
| residue in the last candidate | 13 `sentence_length` + **19 `paragraph_length`** (5/4, 6/4, 7/4) |

**Two EVAL runs were performed in this round. Both are above. Neither is discarded.**

### Disclosure: "P1" names two different prompts, and "P3" is not the committed one

*Added in ROUND 5 (round-2 review F14). This was found while round 4 pinned the committed prompt's
hash, and it existed only as a comment in `scripts/`. It belongs here, at the runs it describes.*

The candidates were hand-edited in place between runs rather than kept as separate committed
artifacts, and the fingerprints the results files carry prove the edits were not byte-reproducible:

- **The two "P1" runs above were produced under two DIFFERENT prompts.** P1's DEV file and P1's EVAL
  file carry two different fingerprints for what this table calls one candidate. The P1 row is
  therefore a *pair of related runs*, not one candidate measured twice.
- **The committed prompt is not byte-identical to the one that produced the P3 rows.** The committed
  F3 prompt hashes to `738175f01711`; round 3's P3 files carry `88923cf3a64b`. The sequence was
  P3 → hand-edited to P1 for the second EVAL run → hand-edited back for the commit, and the last
  edit did not reproduce the exact bytes. The delta is unrecoverable: it is absent from git
  (including dangling blobs) and no single dropped sentence or paragraph reproduces the hash, so it
  was a wording change rather than a deletion.

What this costs, stated plainly: **round 3's P1-vs-P3 comparison is a comparison of two prompt
FAMILIES, not of two exactly-specified strings**, and its numbers should be read at that resolution.
It does not touch GATE A or GATE B (neither depends on which candidate ran), and it does not touch
round 4, which re-measured the COMMITTED prompt on the held-out slice for exactly this reason. The
guard that makes a repeat impossible is the fingerprint check itself — widened in round 5 from the
prompt to the whole loop.

## What the two EVAL runs actually establish

1. **The assigned hypothesis, on its own, does not enable the loop.** P1 moved the enforced rate
   1/20 → 1/20 and the ratio 0.97 → 0.98. It is a null result on held-out data, and DEV said the
   same before EVAL was touched.
2. **It does act on the class it targets, just not enough to convert.** `figures` rejections on
   EVAL went 12 → 11 (P1) → 9 (P3), and two pieces rejected on BOTH passes at baseline (rc#16,
   rc#19) converge and enforce under P3. One piece (rc#1) newly acquired one. The transposition
   diagnosis was right about the mechanism and wrong about it being the binding constraint.
3. **The binding constraint was the paragraph trade, and then a one-word counting miss.** The two
   residue profiles are the finding: under P1 the residue is dominated by **19 `paragraph_length`
   flags** — the model splits sentences and never breaks the paragraph, so pass 1's repair
   manufactures pass 2's violations. Give it explicit licence to break a paragraph and that
   collapses to 3. What is left is **8 sentences at exactly 21 words against a 20-word limit**: the
   loop now fails the modal blocked piece **by one word**.
4. **The enforced-rate arm moved 6× and still fell short**: 5% → 30% against a 40% bound. At n = 20
   the interval on 6/20 is wide, so this round does not cleanly exclude 40% — but it does not
   reach it either, and the ratio arm below settles the verdict regardless.

## The arithmetic that settles it: GATE C's ratio arm is unreachable on this corpus

This is the round's load-bearing finding, and it costs no model call.

GATE C's ratio arm compares the **FULL** scan before against the **FULL** scan shipped. But #542
review F15 — a fix that landed AFTER this prereg was written — partitions closing-block LENGTH
flags out of what the loop may repair: they are recorded in `violationsBefore` and never annotated.
On this corpus that partition is not a rounding detail:

- **Only 41.7% of the EVAL slice's counted violations are repairable at all** (4.40 of 10.55 per
  piece). The other 58.3% are closing-block flags the loop is forbidden to touch.
- So a piece the loop enforces PERFECTLY still ships exactly its closing-locked violations. That is
  not a model — it is measured: run 3's two enforced pieces shipped 7 of 13 and 6 of 11, which are
  exactly `violationsBefore − enforceableBefore` in both cases, to the unit.
- Therefore a **100%-enforced run on this corpus prints shipped/before = 0.583** (0.581 over all 30
  pieces; 0.577 on DEV). The registered bound is **≤ 0.50**.

**No prompt can clear GATE C on this corpus.** Not P3, not a better P4, not a perfect rewriter.

Stated precisely, because the distinction matters: **the bound has not moved and the verdict is
BREACHED.** What is new is that the ratio arm's target was already out of reach when round 3 began,
for a reason that is a property of the corpus and the F15 partition rather than of the loop's
quality. A pre-registration is allowed to be measured and found unreachable; it is not allowed to
be edited afterwards to fit. This document does the first and refuses the second.

## Verdict

**GATE C does NOT clear. The registered verdict is STOP, unchanged, and this round does not license
flipping `CONSTRAINT_ENFORCEMENT_ENABLED`.**

- **GATE A (parity): HOLDS** on both EVAL runs — 0/20 moved, on the widened round-2 instrument.
- **GATE B (fidelity): HOLDS** on both — every enforced piece at cleanSurvival exactly 1.000, now
  over 6 shipped edits rather than round 3's 2. The safety half is the strongest it has been.
- **GATE C (effect): BREACHED** on both, on both arms.

The prompt change is nonetheless kept and shipped (still behind the default-OFF switch), because it
is a measured improvement on held-out data in the direction the plan wants — 1/20 → 6/20 enforced,
12 → 9 figure rejections, 19 → 3 paragraph-trade residues — with GATE A and GATE B holding
throughout and no gate weakened to get it. It changes what the loop would do **if** someone enabled
it; it does not change whether they should.

## The residue, and what a next round would need

Two distinct things now stand between the loop and its effect bar, and they need different answers:

1. **The one-word miss (a prompt/loop question).** 8 of 12 surviving sentence flags are at 21/20.
   A third pass is the obvious lever and the spike's own Limits name it unmeasured; so is a
   deterministic pre-check that re-annotates only the still-over sentences rather than re-asking
   for the whole piece. Both are loop changes, out of scope for a prompt round.
2. **The unreachable ratio arm (a registration question, and a decision for a human).** Someone has
   to decide whether the effect bar should be re-registered against the **repairable** scope the
   F15 partition actually leaves the loop, or whether the closing block should become repairable,
   or whether the bar stands and the loop stays off. All three are legitimate; none may be chosen
   by the party reporting the number, and none is chosen here.

A production-shaped corpus (matched 20/4 writer values, real pipeline pieces) remains the other
open measurement from round 2 — and note it would change the ratio floor too, since the
closing-locked share is a property of the corpus's shape.

## Spend

| | |
|---|---|
| carried in from rounds 1–3 | ~$3.96 |
| **round 3 (5 runs: 3 DEV + 2 EVAL, 50 pieces, ~100 passes)** | **~$1.84 of the $4.00 ceiling for this round** |
| **cumulative** | **~$5.80 of the prereg's $8** |

## Limits (in addition to rounds 1–2's, which all still stand)

- Same single corpus: one lens, one article, one writer model, arm-C prompt shape. EVAL is held out
  from the prompt iteration, not from the corpus generation.
- The repair temperature is 0.3, not 0, and the loop is not deterministic run to run: rc#12
  enforced at baseline, did not under P1, and did again under P3. DEV differences of one piece are
  inside that noise; the {P0, P1} vs {P2, P3} gap is not.
- n = 20 on EVAL. 6/20 has a wide interval and this round does not claim a point estimate for the
  enforced rate — only that it did not reach 40%, and that the ratio arm is unreachable by
  arithmetic rather than by sampling.
- The residue counts come from the last gate-ACCEPTED candidate, so a piece whose passes were all
  rejected (the `figures` class) contributes no residue — those pieces are counted in the
  rejections column instead.

---

# ROUND 4 (option A) — the denominator correction (2026-08-07)

Round 3 ended by handing a human three legitimate choices for GATE C's unreachable ratio arm:
re-register against the repairable scope, make the closing block repairable, or leave the bar and
leave the loop off. **The user chose the first.** This section is that re-registration, written
under the discipline that the RIGOR does not move — only the scope the ratio is taken over.

**Everything below the amendments was written after them, in the order it appears.** The amendments
were committed before any new evaluation ran (`git log` on this file is the record); the post-hoc
re-score reads round 3's files with no model call; the fresh EVAL run follows.

## AMENDMENT 1 — GATE C, corrected denominator (the registered metric from here on)

### What changes

GATE C's ratio arm counted the FULL scan on both sides. #542 review F15 — a fix that landed AFTER
the original pre-registration was written — forbids the loop from repairing closing-block LENGTH
flags: they are recorded in `violationsBefore` and never annotated. The metric therefore charged the
loop for violations it is not permitted to touch. That is a scope error in the instrument, not a
finding about the loop, and round 3 proved it arithmetically rather than argued it.

**GATE C′ (effect, repairable scope) — the metric this round registers:**

- `repairableBefore(p)` = violations in the ORIGINAL that are not closing-block length flags —
  exactly the set the loop annotates, and exactly the `enforceableBefore` its own record already
  carries. Computed by the same walk the loop uses (`computeProtectedRanges` → `maskProtected` →
  `measureLensViolations` → the F15 partition on `closingCarveOutStart`), so the metric and the loop
  cannot disagree about what is repairable.
- `repairableShipped(p)` = the same measure taken on the text actually shipped.
- **Ratio arm:** `Σ repairableShipped ≤ 0.50 × Σ repairableBefore` over the slice.
- **Share arm:** `|enforced| / |{p : repairableBefore(p) > 0}| ≥ 0.40` — the enforced share over the
  pieces that had something for the loop to repair. A piece with nothing repairable is recorded
  `clean` by the loop and cannot be `enforced`; counting it in the denominator charged the loop for
  work that did not exist.

### What does NOT change

**The numbers 50% and 40% are carried over unchanged.** This is a denominator correction, not a
relaxation. The demand is still "halve it, and enforce on at least two pieces in five".

GATE A (parity) and GATE B (fidelity) are untouched, arm for arm. R42 (converge-or-ship-original) is
untouched. `furniture-parity.ts` and `judged-content.ts` are byte-untouched. The corpus is the same
30 pieces. `CONSTRAINT_ENFORCEMENT_ENABLED` still defaults OFF and this round does not flip it.

The ORIGINAL full-scope GATE C is still computed and still printed on every report, beside C′. It is
not deleted, and rounds 1–3's verdicts under it stand exactly as reported.

### The arithmetic that justifies the correction

From round 3's diagnostic, on the EVAL slice:

- Repairable violations are **41.7%** of counted violations (4.40 of 10.55 per piece). The other
  **58.3%** are closing-block flags F15 locks.
- A piece the loop enforces PERFECTLY still ships exactly its closing-locked violations. Measured,
  not modelled: run 3's two enforced pieces shipped 7 of 13 and 6 of 11, both exactly
  `violationsBefore − enforceableBefore`, to the unit.
- Therefore a **100%-enforced run prints shipped/before = 0.583** on the full-scope ratio (0.581 over
  all 30; 0.577 on DEV) against a **≤ 0.50** bound. The old arm was unsatisfiable by any rewriter.
- Under C′, a 100%-enforced run prints **0.000**. The bound is reachable, and it is reachable only
  by actually repairing.

### What C′ demands, stated plainly so nobody later calls it redundant

Under R42 the shipped text is either a candidate that re-scanned CLEAN (`repairableShipped = 0`) or
the original (`repairableShipped = repairableBefore`). So

  ratio = 1 − ( Σ_{enforced} repairableBefore ) / ( Σ_all repairableBefore )

— the ratio arm is the **violation-weighted** enforcement rate and the share arm is the **unweighted**
one. They are not independent, and they are not the same test: clearing the ratio arm means enforcing
on pieces carrying at least half the repairable violation MASS, which is strictly harder than 40% of
pieces whenever the loop converges preferentially on the sparse ones. Both arms must hold, as
originally registered.

### What the correction cannot buy

It does not make the loop better. It changes what the number measures, and it can only help the
verdict to the extent that closing-locked violations were inflating the denominator. If the loop
still cannot clear half the repairable mass, C′ breaches and the verdict is STOP with no further
appeal available from this instrument.

## AMENDMENT 2 — production thresholds, and what the corpus can honestly be scored against

All eight live workspaces carry operator-confirmed writer constraints as of today
(`writer_constraints_confirmed_at` = 2026-08-07, all by `pengu`), read from prod:

| publication | words | sentences | forbid ? | forbid ! |
|---|---|---|---|---|
| A47 News | 15 | 4 | no | no |
| Asad_test | 25 | 4 | no | no |
| Daman Markets | 25 | 4 | **yes** | **yes** |
| MENA Fintech | 25 | 4 | **yes** | **yes** |
| south asian desk | 25 | 4 | no | no |
| South Era Network | 35 | 4 | no | no |
| takaful emarat | 30 | 4 | no | no |
| **xyz-2** | **20** | **4** | **yes** | **yes** |

**The corpus cannot be joined to eight workspaces, and this must be said before any re-score.** All
30 pieces were generated from ONE pinned lens version, `70cffe0e-af03-457f-903b-780aa81e61da`. That
version belongs to lens `xyz — master`, in workspace **`xyz`** (`0e4d45e6…`) — which was **archived on
2026-08-05** and **never confirmed constraints**. There is no per-piece client mapping to recover;
there is one client, and it is not in the live set.

**The mapping used, and why it is defensible**: `xyz-2` (`2526fc16…`) is the same operator's live
successor — identical `created_by`/`publisher_id` (`3fdec07a…`), created 2026-07-25, the archived
`xyz` retired 2026-08-05, same name stem, same three-lens (`sample`/`qa`/`master`) shape. Its
confirmed set is **20 words / 4 sentences / forbid questions / forbid exclamations**.

**That is byte-identical to `RECHECK_CONSTRAINTS`, the values rounds 1–3 measured under.** So:

- The confirmed-threshold correction moves **no number on this corpus**. It converts the harness's
  values from "the spike's values, which happen to match the lens" into "this client lineage's
  operator-confirmed production values", which is a provenance upgrade and nothing else.
- The premise that motivated the correction is **half true and worth stating precisely**: 20/4 is
  the house NUMBERS (`HOUSE_DEFAULTS`) — but the house default leaves both `forbid*` flags FALSE, so
  the measurement was never at house defaults; it was at 20/4 **with both forbids on**, which is
  exactly one live publication's confirmed set and it is this corpus's own. The 21-word residues are
  **genuine violations for the client whose prose this is**. They would not be violations for the
  five publications at 25+, and would be worse ones for A47 News at 15.
- The harness now selects its constraints by client name from a table carrying the confirmed values
  and their confirmation timestamps, and `--client xyz-2` is the default; the prompt fingerprint
  covers the constraint numbers (they render into the prompt), so a threshold change cannot resume
  another threshold's rows.

A fleet-wide **sensitivity** table — the same corpus re-scored under each of the eight confirmed
sets, free of model calls — is reported with the results below. It is a sensitivity analysis, not a
measurement of those publications: it is `xyz` prose scored at other clients' limits, and it says how
the repairable share and the ratio floor move with the threshold, nothing more.

## AMENDMENT 3 — the one-word residue fix (a loop change, in scope for this round)

Round 3's residue: **8 of 12 surviving sentence flags at exactly 21 words against a 20-word limit**.
The modal blocked piece fails by one word.

The change is a **single targeted final attempt**, not a third full pass:

- It runs only when the two-pass loop ends holding a candidate that PASSED the fidelity gate and
  merely failed to converge. A piece whose passes were all rejected (the `figures` class) gets
  nothing — there is no gate-clean candidate to sharpen, and a third full rewrite of it would be a
  new guess, not a correction.
- Its annotation carries the **deficit arithmetic** per span: measured value, limit, and the exact
  number of words (or sentences) that span must give up.
- Its instruction is narrow: change only the listed spans, return every other sentence
  byte-identical.
- Everything downstream is unchanged. The candidate faces the SAME furniture/judged-content gate
  against the ORIGINAL, the same shrink and truncation belts, and R42 still decides: converge clean
  or ship the original.

**Why the targeted form rather than a third full pass**: a third full rewrite re-opens every
sentence in the piece to the gate, and round 3 measured part of what that costs.

> **CORRECTION (ROUND 5, round-2 review F13).** This paragraph originally read "9 of 20 EVAL pieces
> were already rejected on the `figures` arm". That restated a rejected-PASS count as a PIECE count.
> The measured facts are **9 rejected passes spread over 5 of the 20 pieces** — rc#1, rc#11, rc#13,
> rc#23, rc#25 — of which four were rejected on both passes and one (rc#1) on one. The same two
> code comments repeating the wrong number are corrected with it.
>
> **The corrected number weakens this justification, and it is worth saying so rather than
> restating the conclusion.** A quarter of the slice is a materially smaller risk than half. What
> survives: all 5 of those pieces shipped their ORIGINAL, so a re-pairing rejection is the
> difference between a repair and none — but at one piece in four, "avoid the transposition risk" is
> a preference, not a forced choice. The load-bearing half of the argument is the other one: the
> targeted ask spends its call changing the listed spans instead of re-opening every sentence in the
> piece to a gate that has already passed them, and it is the cheaper ask under the same budget.

Re-asking for the whole piece to fix one word also maximises the chance of losing the two passes'
work to a transposition, on whatever fraction of pieces that class turns out to be.

**Budget**: `MAX_ENFORCEMENT_PASSES` stays 2. The pass cap is not raised into a loop; exactly one
targeted attempt may follow. The seam's existing deadline machinery is what bounds latency and it is
untouched: the reserve check refuses to START any attempt — targeted included — unless
`ENFORCEMENT_TIMEOUT_MS` (20s) remains before the seam's 45s residual. So the worst case is
unchanged in kind (an attempt begun with 20s left may finish at the deadline), and at round 3's
measured 6.4s per pass a third attempt starts at ~12.8s elapsed with ~32s of headroom. When the first
two passes are slow, the targeted attempt is simply not started — which is the correct failure, and
it is the same machinery that already governs pass 2.

## AMENDMENT 4 — resource decision (not evidentiary)

The pre-registered ceiling was **$8**, of which ~$5.80 is spent. The user authorised an extension to
**$9.50 cumulative** for this round. `SPEND_CEILING_USD` in the harness moves to 9.5 and the ledger
continues unbroken from $5.80. **This is a resource decision and it changes no bound, no gate and no
verdict.** It is recorded here separately from the evidentiary amendments above precisely so the two
cannot be confused later.

## ROUND 4 RESULTS — held-out EVAL (n = 20), P3+targeted, confirmed thresholds

**How this run was executed, stated first because it bears on how much it can claim.** The EVAL run
was interrupted at **12 of the 20** held-out pieces when the round's agent was stopped mid-flight.
The remaining **8** (`rc#19, 20, 22, 23, 25, 26, 28, 29`) were completed afterwards by the session
coordinator with the identical command, tag and prompt fingerprint (`27baaa6106c1`), resuming into
the same results file; ~~the harness's fingerprint check refuses a resume across a changed prompt, so
the 20 rows are one candidate's run and not a blend.~~ **The 12-row prefix was scored before the
completion** and is recorded here for the same reason every EVAL run is recorded — it was a prefix of
the generation order, not a random subset, and a verdict read off it would have been a verdict off a
truncated measurement. Its numbers: ratio 0.373, share 7/12 = 58.3%, GATE C′ HOLDS — i.e. it pointed
the same way, which is a fact about this run and not a licence to stop early in future.

> **CORRECTION, 2026-08-07 (ROUND 5).** The struck sentence above is struck rather than deleted,
> because the claim it makes is still TRUE and only its justification was wrong. Round 5's review
> established that the fingerprint check **could not have proven it**: at the time of this run the
> fingerprint hashed both prompts rendered with an EMPTY violations array, so the annotation
> templates were outside it (round-2 review F3), and it covered no loop constant at all — not the
> model, the pass cap, the temperature, the shrink ratio, the timeout or the gate (F4). It proved
> the static instruction text was unchanged. It could not have proven the loop was.
>
> **The verifiable justification is the working tree, and it is checkable from git.** The last commit
> touching `enforce-constraints.ts` (the loop and both prompts) is `d92f9f7e`, 19:35:34; the last
> touching the harness is `9c421c23`, 19:37:49. The DEV run's results file was written at 19:41:54
> and the EVAL file's last write is 19:51:04, so **both segments of this EVAL run sit inside a window
> containing no commit at all** — the next commit is `894d3350` at 19:52:19, which touched only this
> document. And the working tree is clean at that tip with `enforce-constraints.ts` unchanged since
> 19:35:34, so an edit made mid-run would have had to be either still present (it is not) or
> committed (no such commit exists). **The 20 rows are therefore one loop's run and not a blend.**
> The residual this cannot exclude is an edit made and reverted inside the window, which nothing in
> the record would show. From round 5 the fingerprint covers the loop constants and a behavioural
> probe of the gate, so a future resume is guarded by the instrument rather than by the file dates.

**Result over the full held-out 20:**

| gate | bound | measured | verdict |
|---|---|---|---|
| A — parity | 0 pieces move judged content | **0 / 20** | **HOLDS** |
| B — fidelity | enforced pieces at cleanSurvival 1.0 | **12 / 12**, mean 1.000 | **HOLDS** |
| C′ — effect, ratio (repairable scope) | ≤ 0.50 | **0.398** (35 of 88 repairable shipped; 4.40 → 1.75 per piece) | **HOLDS** |
| C′ — effect, share | ≥ 40% | **12 / 20 = 60.0%** (pieces with repairable work: 20 / 20) | **HOLDS** |
| C — effect, FULL scope (rounds 1–3 metric, retained for continuity) | ≤ 0.50 | 0.75, floor 0.583 | BREACHED — unreachable, per AMENDMENT 1 |

**VERDICT: A + B + C′ all hold.** Enforced 12/20 (up from 1/20 for order-preservation alone and
2/30 at round 3), mean latency 20.8 s, spend $6.84 of the $9.50 extended ceiling.

**What GATE A's 0/20 is and is not, restated (ROUND 5, round-2 review F10).** Rounds 1–2 stated this
limit and this section dropped it, so it is restated at full strength: **8 of those 20 rows are
`original-kept`, and on an `original-kept` row the comparator compares the original with itself.**
Those 8 cannot fail. GATE A's non-trivial evidence here is the **12 enforced pieces** — 12 shipped
edits, none of which moved a figure, quotation, attribution, link, citation marker, heading,
blockquote, fence, list item or emphasis token — plus the **8 `figures` rejections**, which are the
gate refusing real candidates in the wild. Read as "0 of 12 shipped edits moved judged content, and
the gate refused 8 passes that would have", not as "0 of 20".

**The internal check that makes C′ believable rather than merely favourable.** For every one of the
12 enforced pieces, the violations it ships are *exactly* its closing-block-locked remainder —
`rc#1 7/7 · rc#4 7/7 · rc#5 6/6 · rc#10 6/6 · rc#14 6/6 · rc#16 6/6 · rc#17 10/10 · rc#19 7/7 ·
rc#20 6/6 · rc#22 4/4 · rc#28 7/7 · rc#29 8/8`. An enforced piece therefore has **zero** repairable
violations left, which is the strongest form the share arm can take: the loop is not partially
repairing 12 pieces, it is finishing them within the scope it is permitted.

**Residue and honest limits.**
- 8 of 20 pieces stayed `original-kept`. Rejections: 8 × `figures` (the ordered-figure arm refusing a
  re-pairing — over-refusal, the safe direction) and **2 × `model-failed`**, which are not gate
  refusals but call failures and should be read as noise in this run's denominator, not as evidence
  about the loop's ceiling.
- Residue on the last candidate: `sentence_length 3`, `paragraph_length 1`.
- The targeted final attempt (AMENDMENT 3) fired on 12 of 20 pieces.
- **This is evidence about the two LENGTH rules only** (added ROUND 5, round-2 review F11). Four
  constraints are enforced; `body_question` and `body_exclamation` **never fired on this corpus in
  any run of this project**, so nothing here says whether the loop can repair a rhetorical question
  or an exclamation, or whether the fidelity gate holds when it tries. The sensitivity table below
  proves the absence rather than asserting it: `asad_test` (25w/4s, **no** forbids) and
  `daman-markets`/`mena-fintech` (25w/4s, **both** forbids) score **identically** at 6.40
  violations/piece and 3.27 repairable/piece — turning both forbid rules on adds exactly zero flags.
  The writer's own lens forbids these devices and it obeyed. A corpus that exercises them is an open
  measurement, and a bounded enablement should not be read as licensing the two rules that were
  never tested.

**Sensitivity — the same 30 pieces re-scored under each live publication's confirmed limits** (free,
no model calls). This is `xyz`-lineage prose scored at other clients' thresholds: it says how the
repairable share and the full-scope floor move with the limit, and nothing about those publications'
own output.

| client | limits | violations/piece | repairable/piece | repairable % | full-scope floor |
|---|---|---|---|---|---|
| a47-news | 15w/4s | 12.93 | 5.67 | 43.8% | 0.562 |
| asad_test | 25w/4s | 6.40 | 3.27 | 51.0% | 0.490 |
| daman-markets | 25w/4s + no ? ! | 6.40 | 3.27 | 51.0% | 0.490 |
| mena-fintech | 25w/4s + no ? ! | 6.40 | 3.27 | 51.0% | 0.490 |
| south-asian-desk | 25w/4s | 6.40 | 3.27 | 51.0% | 0.490 |
| south-era-network | 35w/4s | 2.33 | 1.47 | 62.9% | 0.371 |
| takaful-emarat | 30w/4s | 4.10 | 2.33 | 56.9% | 0.431 |
| **xyz-2 (this corpus's own)** | **20w/4s + no ? !** | **10.73** | **4.50** | **41.9%** | **0.581** |

Two things follow. First, **this corpus is measured at close to the hardest live setting** — only
A47 News's 15-word limit produces more violations per piece — so the result is not flattered by a
lax threshold. Second, the full-scope floor drops below 0.50 for five of the eight publications,
which is a further, independent demonstration that the round-1–3 ratio arm was measuring the corpus's
closing-block density rather than the loop's effect.

**Recommendation on enablement.** The evidence now supports a *bounded* enablement, not a fleet-wide
switch: A and B hold across every run of this project, C′ holds on held-out data with the
finish-what-you-start property above, and the loop is unchanged in the direction that matters (it
still ships the original whenever a pass is refused). The residual unknowns are ordinary operational
ones — the two `model-failed` calls, +20.8 s of latency per enforced piece, and the fact that every
number here comes from one client lineage's prose. `CONSTRAINT_ENFORCEMENT_ENABLED` remains **default
OFF** and untouched by this round; the flip is the user's decision.

*Read this recommendation with ROUND 5's two qualifications below: GATE A's 0/20 is 12 non-trivial
rows and 8 that cannot fail, and every number here is evidence about the two LENGTH rules only.*

---

# ROUND 5 — the review round (2026-08-07). No model calls, $0 spent.

An xhigh review of the round-3/round-4 work verified 15 findings: one production defect in the loop,
seven in the instrument the enablement recommendation rests on, and seven in this document. All are
fixed. **No measurement was re-run, no bound moved, and `CONSTRAINT_ENFORCEMENT_ENABLED` was not
touched — it is still DEFAULT OFF.** The corrections to rounds 3 and 4 are made in place, dated, and
marked as corrections rather than silently rewritten; the two documentation findings that change how
a number should be read (GATE A's denominator, the untested forbid rules) sit at ROUND 4's own
results, not here.

## The production defect: an outage could buy a third paid call

`enforce-constraints.ts` gated the targeted final attempt on "a gate-clean candidate exists and is
still dirty". It did not check whether the full-pass loop had **STOPPED**. `stopped` means a deadline
or a provider failure — the state whose whole purpose is "nothing later in this call will do better",
and whose comment says in as many words that a provider failure must not double the latency of an
outage. A failure on **pass 2** leaves `accepted` holding pass 1's candidate, so the loop went on to
issue a third paid call into the outage. Probed before the fix: `CALLS: 3`, passes
`[full/accepted, full/model-failed, targeted/accepted]`.

The reserve check does not cover this. It refuses an attempt that cannot *finish* inside the
deadline, and a provider failure returns in milliseconds leaving the entire budget intact — so the
one arm of `stopped` the clock cannot see is exactly the arm that fired. The existing model-failure
test could not catch it either: it fails on pass **1**, where `accepted` is still `null` and the gate
holds by accident. A pass-2 fixture is now pinned, and both mutations (drop `!stopped`; never set the
flag) redden it.

**Did this affect ROUND 4's numbers? No, and it is checkable rather than assumed.** Round 4's two
`model-failed` rows are rc#7 and rc#8, and in both the recorded pass modes are
`[full, full, targeted]` with the *third* pass carrying the failure and a null `violationsAfter` —
i.e. the failure happened **on** the targeted attempt, not before it. No row in the file shows a
`full` pass failing with a `targeted` pass after it. The defect was reachable but unreached.

## What the instrument could not previously prove about itself

Six findings, all of the same shape — a guard that reads evidence about something other than what it
claims. Each fix is mutation-checked (the mutation and the check it reddens are named in the commit):

| # | The guard | What it actually covered | Now |
|---|---|---|---|
| F2 | GATE C′'s non-vacuity check | the re-derived FULL count vs the loop's `violationsBefore` — while the gate **divides by** the re-derived REPAIRABLE count, checked against nothing | the loop's own `enforceableBefore` rides on every row; both counts are cross-checked; a row that records neither VOIDs |
| F3 | the prompt fingerprint | both prompts rendered with an **empty** violations array, so every annotation template — including round 4's deficit arithmetic — was outside it (proved by mutation: rewording the template left the hash unchanged) | one synthetic violation per `kind`, so every template branch renders |
| F4 | "the loop a results file was produced under" | the prompt text only. Model, pass cap, temperature, shrink ratio, timeout and the whole fidelity gate could change with the hash unmoved | `loopFingerprint` covers all of them plus a behavioural probe of both halves of the gate, pinned at `59eb7e28a6aa` |
| F5 | the exit code | A ∧ B ∧ C′. GATE C — the arm rounds 1–3 were registered against — vanished from the VERDICT line **and** the exit code, so a run breaching it exited 0 in silence | both are printed; the exit code follows the registered set and the docblock states that choice and its reason |
| F6 | `report` | neither of `run`'s guards: it re-scored any file under whatever `--client` was passed, and the results path did not encode the client | refuses another client's file, VOIDs another loop's file, and a non-default client owns its own file |
| F7 | `--slice` | only the space-separated spelling, so `--slice=eval` and a trailing `--slice` both silently became `all` — **running the held-out slice's questions against the DEV pieces the round iterated on** | both spellings resolve; a valueless flag throws |
| F8 | the selftest's fingerprint check | `promptFingerprint() !== f3PromptFingerprint()` — two different strings by construction, so it could not fail for its stated reason | assertions on the fingerprint MATERIAL, one per thing it claims to cover, plus the pinned hash |

**Consequence, and it is correct rather than a regression: every results file written before round 5
carries the old prompt-only hash, so none of them resume, and `report` prints them with a STALE
banner and no verdict.** A file that cannot prove which loop produced it should not be scored as
though the current one did.

## One post-measurement change to the loop, disclosed

Round 4's numbers were produced under a targeted paragraph instruction that said "at least
`measured − limit` sentences must move into a new paragraph". That is unsatisfiable whenever
`measured > 2 × limit` — at 9 sentences against a limit of 4 it asks for one new paragraph of 5,
which is itself over the limit. A sentence has a deficit; a paragraph has a **partition**. The
instruction now states the property every resulting paragraph must hold and names the minimum number
of breaks (`⌈m/l⌉ − 1`), with a 9/4 fixture pinning it.

**This is a prompt change made after the measurement, and the record should say so**: round 4's rows
were produced under the old wording, the loop fingerprint records the difference, and re-running EVAL
under the new wording would be a fresh measurement rather than a resume. The change is a correctness
fix in the safe direction (the old text could only ever *understate* the work), the residues it
addresses were rare in the measured runs (round 4's last-candidate residue carried a single
`paragraph_length` flag), and the measured F3 preservation block that the full passes use is
**byte-untouched** — its hash is still pinned at `738175f01711`.

## A limit on the record itself

**Round 4's result is not re-derivable.** `report` re-derives the F15 partition from
`/tmp/enforce-recheck/corpus.json`, and that file was **overwritten on 2026-08-07 at 20:16 by a
4-piece synthetic corpus** while a reviewer probed the VOID path. The 30 real pieces are gone (they
were never committed — production client material, per both spikes' rule). So:

- the numbers in ROUND 4 RESULTS stand **as recorded**, from the run log and the results file, and
  cannot be recomputed;
- re-running `report` on round 4's file now correctly prints **VOID** — twice over, for the stale
  fingerprint and for rows that predate `enforceableBefore`;
- **any further round must regenerate the corpus, and that is a new corpus, not this one.** A
  regenerated corpus is a replication at temperature 0.7, not a continuation; rounds 1–4's numbers
  cannot be compared to it piece for piece.

## Does ROUND 4's verdict change?

**No.** A + B + C′ held on the held-out 20 and still do — no fix in this round touches a recorded
row, a bound, a gate arm or the comparator, and the one production defect was reachable but demonstrably
unreached in that run. What changes is what the result may be *claimed* to be: GATE A's 0/20 is 12
non-trivial rows and 8 that cannot fail; the whole result is evidence about the two LENGTH rules and
says nothing about the two forbid rules; round 3's P1/P3 comparison is between prompt families rather
than exact strings; and the transposition argument for the targeted form rests on a quarter of the
slice, not half. The enablement recommendation stands as written in ROUND 4 — *bounded*, and the
flip remains the user's decision.

## ROUND 6 — first enablement is scoped to one workspace (2026-08-07)

**The switch became a conjunction.** `CONSTRAINT_ENFORCEMENT_ENABLED=true` no longer enforces
anything on its own; `CONSTRAINT_ENFORCEMENT_WORKSPACES` must also name the workspace. Unset, empty,
or unlisted ⇒ no enforcement, and a call that cannot say which workspace it holds ⇒ no enforcement.
An explicit `*` token permits everything, so fleet enablement stays one env change rather than a
code change — but it may never happen by omission.

**Why, stated against this document's own numbers rather than in general.** Two limits recorded in
ROUND 4 bound what a first enablement may claim:

1. Every piece in every run came from **one client lineage's prose** (the archived `xyz` lens,
   whose live successor is `xyz-2`). Seven other publications have never had a single piece of their
   output through this loop.
2. **Only the two LENGTH rules ever fired.** `body_question` and `body_exclamation` produced zero
   violations in six runs — the sensitivity table shows why: this corpus's client forbids both, and
   its prose contains neither. Three live publications now carry those `forbid*` rules confirmed.
   Enabling fleet-wide would put two never-exercised rules into production on client copy.

A single boolean made "turn it on where it was measured" and "turn it on everywhere" the same
keystroke. They are not the same risk, so they are no longer the same action.

**First enablement:**

`CONSTRAINT_ENFORCEMENT_ENABLED` = `true`
`CONSTRAINT_ENFORCEMENT_WORKSPACES` = `2526fc16-6d08-487a-80ec-805b88d9845f`

(that id is `xyz-2`. The comment is deliberately OUTSIDE the value: pasted into a dashboard env
field, a trailing `# xyz-2` becomes part of the string, no entry matches, and the enablement is
inert with nothing to see. `*` alone means every workspace; `*` mixed with ids is refused.)

`xyz-2` is chosen because its operator-confirmed constraints (20 words / 4 sentences / forbid
questions / forbid exclamations) are **byte-identical to what every run measured under**, so it is
the one workspace where production and the measurement agree exactly.

**Scoping does NOT mitigate the second limit, and it would be dishonest to imply it does.** `xyz-2`
is one of the three publications carrying both `forbid*` rules confirmed ON, so the first
enablement puts the two never-exercised rules into production immediately — on one masthead rather
than three, which is a smaller blast radius and not a different kind of exposure. What scoping buys
is the FIRST limit only: one client's prose, edited under the thresholds that client's prose was
measured under. The `forbid*` rules remain unmeasured on day one, and the first pieces through the
loop are their first evidence. Read the `constraint_enforcement` records with that in mind.

**A further gap between what is granted and what is licensed.** Permission is per WORKSPACE; the
constraints are confirmed per LENS VERSION. An allowlisted workspace whose run pins an unconfirmed
version (a re-generate that has not been confirmed yet) is edited at HOUSE defaults — 20 words / 4
sentences with both `forbid*` FALSE — which is not the confirmed set this round measured. Today
`xyz-2`'s definitive version is confirmed, so the two agree; a re-generate breaks that agreement
silently. Tightening enforcement to require `provenance === 'confirmed'` is the obvious next
hardening and is deliberately NOT in this change.

**What to watch before widening**, from the `constraint_enforcement` records on `runs.metadata`:
the enforced-vs-`original-kept` split, `model-failed` counts (2 of 20 in ROUND 4 — call failures,
not gate refusals), and added latency (~20.8 s per enforced piece). Widening to a publication with a
different sentence limit is a new measurement, not a bigger sample of this one: the sensitivity table
shows the repairable share moving from 41.9% (`xyz-2`) to 62.9% (South Era Network) purely with the
threshold.
