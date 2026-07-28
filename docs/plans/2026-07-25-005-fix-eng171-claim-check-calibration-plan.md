---
title: "fix: Calibrate the U8 claim check against a labeled corpus (ENG-171)"
type: fix
date: 2026-07-25
topic: claim-check-calibration
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
origin: docs/plans/2026-07-25-002-fix-u8-claim-check-evidence-plan.md
issue: ENG-171
depth: deep
---

# fix: Calibrate the U8 claim check against a labeled corpus (ENG-171)

## Goal Capsule

- **Objective:** Stop the publish-time claim check refusing good articles, without letting a
  single bad one through. Stated as a constrained optimisation: **minimise the false-flag rate
  on correctly-sourced articles, subject to 100% detection on deliberately-broken ones.**
- **Target:** false flags below **1 in 7 (~15%)** of good articles — equivalently, a publish rate
  above **85%** on a corpus that is entirely correctly-sourced. Detection of broken articles
  stays at **100%** — not a target, a constraint.
- **Starting point: not yet known.** ENG-170 measured **54%** publish on the aligned condition,
  but recorded it explicitly as a **FLOOR, not a ceiling** — the harness carried the same
  survivor-set divergence it was measuring, which depressed every absolute rate it printed. Both
  conditions carried the artefact equally so ENG-170's 38%→54% *delta* stands, but the true
  aligned rate is ≥54% and unmeasured. **U4 establishes the real baseline on the corrected
  instrument before any lever moves** — the gap to 85% may be materially smaller than 31 points.
- **Residual handling:** whatever false flags remain become an operator *publish anyway?*
  confirmation carrying the reason, recorded in the audit log — not a dead end.
- **Not this plan's job:** the corpus gap between what the writer reads and what the gate
  judges. **ENG-170 shipped** (PR #458, merged `d95b3b3c`), including the survivor-set half —
  the writer and the gate now see the same sources *and* the same text.
- **Open blockers:** none. ENG-170's merge cleared the only one.

---

## Problem Frame

ENG-135 measured the claim check blocking **~50% of factual pieces written from its own
evidence** — zero corpus gap by construction, so that share is the judge's own bar, not an
evidence problem. ENG-135's U6 narrowed `buildInstruction()` in `src/lib/content/claim-check.ts`
to exclude interpretation, analysis, prediction, opinion and editorial framing from what counts
as a checkable claim. **That was an instruction edit, never a measurement.** Nobody has
established where the Sonnet judge's bar actually sits on a long analytical piece.

Two findings from reading the code and the database reshape the ticket.

### What ENG-170 settled, and the instrument artefact it left behind

ENG-170 merged as PR #458 (`d95b3b3c`). The writer now drafts from the same verified excerpt
U8 judges, `Key facts:` is gone, the wrap cap is computed against measured framing, and a
review-hardening commit (`6411e507`) closed the half nobody had noticed: parity is a property
of the **set**, not just the text. Synthesis had been taking the whole survivor array while
persistence took `filter(citable).slice(0, 5)`, so with 6+ survivors the writer drafted from
excerpts living in no persisted row — the same false block, arriving through the survivor list
instead of through `raw_content`.

That commit matters here for a second reason: **the harness carried the identical divergence**,
feeding the writer the uncapped list while judging the persisted one. It therefore reproduced
the defect inside the instrument and depressed every rate it printed. Both acceptance conditions
carried it equally, so the 38%→54% delta survives — but 54% is a floor. **Do not treat it as
this plan's baseline.** U4 re-measures on the corrected instrument.

The residual ENG-170 handed over is real regardless: 32 of 69 aligned trials still blocked, with
9 of 23 topics never publishing under either condition. Those blocks are now provably not a
corpus gap — a verbatim factual assertion outside the judged window is structurally impossible.
What remains is the writer combining, inferring and framing across excerpts, and U8 calling that
unsupported. That is calibration, and it is this plan.

### There is no corpus to sample

The ticket proposes sampling real blocks from the `[claim-check] blocked` log line. Measured on
prod 2026-07-25:

| | count |
|---|---|
| `content_outputs` total | 1,644 |
| with any `sources` | 33 |
| carrying an `excerpt` | 9 |
| carrying `excerpt_v >= 2` (post-ENG-135 evidence) | **0** |

Nothing in production carries evidence in the shape the current check reads. **Every test
article must be generated fresh**, after ENG-170 ships, or the measurement describes a code path
that no longer exists.

### The check runs on three surfaces, not six

`checkClaims` has exactly three call sites — verified by exhaustive grep, not assumed:

| Call site | What it actually is |
|---|---|
| `src/app/api/content-feed/[id]/publish/route.ts` | The **internal dry run**. Marks a piece published in the Workbench; posts nothing anywhere. |
| `src/app/api/social/wordpress/publish/route.ts` | The **client's own live website**. The only externally-consequential surface running the check. |
| `src/lib/agent/agent-tools.ts` (`publish_content`) | The agent tool — **off by default** (`agent_config.enabledTools`, enforced twice). |

`social/post`, `x/post` and the LinkedIn routes do **not** call it at all — they are caption
surfaces; the check judges full article bodies. This matters for where the override is worth
building, and it reversed an early scoping decision (KTD3).

---

## Requirements

- **R1.** False flags on correctly-sourced articles fall below **15%**, measured over ≥20
  distinct articles with ≥3 trials each.
- **R2.** Detection of deliberately-broken articles stays at **100%** across every trial. A
  configuration that misses one is rejected regardless of its false-flag rate.
  *Read this honestly:* ~20 broken twins × ≥3 trials is ~60 judgements, so zero observed misses
  bounds the true miss rate at roughly **5%**, not zero. "100%" is the decision rule for
  accepting a configuration — it is not a proof that no article can ever slip. Anywhere this
  plan's result is reported outside the team, state the observed count and the bound, not "100%".
- **R3.** Every reported rate carries its trial count. A rate derived from a single trial is
  refused, not printed.
- **R4.** Ground truth comes from **three independent labelers** who commit before seeing any
  machine verdict. Labeler disagreement is reported, not resolved away.
- **R5.** A flagged piece offers the operator an explicit *publish anyway?* confirmation stating
  the reason, on all three surfaces including the client's website.
- **R6.** Every override is recorded — actor, workspace, output, the verdict overridden, and the
  exact body it applied to.
- **R7.** An override cannot be issued blind or replayed: it must name the specific piece and
  body it acknowledges, so a caller cannot set a standing "always publish" flag.
- **R8.** The judge stays fail-closed on infrastructure failure. A timeout, parse failure or
  contract violation still blocks; only a *completed* adverse judgement becomes overridable.

---

## Key Technical Decisions

**KTD1 — Zero-miss constraint, not a miss budget.** *(session-settled: user-directed — chosen
over allowing 1-in-20 or 1-in-10 misses: a miss means a factually wrong article on a client's
live site, and the user judged that unacceptable at any rate.)* Detection sensitivity is not
reduced. All tuning happens on the false-flag side.

**KTD2 — Downgrade the consequence, not the sensitivity.** *(session-settled: user-directed.)*
A completed adverse verdict becomes an operator confirmation rather than a hard stop. Nothing
publishes without a human choosing to. This is what buys throughput while KTD1 holds.

**KTD3 — The override applies on the client's website too, with every use recorded.**
*(session-settled: user-directed, **revised mid-planning**. Originally scoped to exclude the
WordPress route. Reversed once the three-call-site finding showed that excluding it left the
override applying only to an internal dry run and a tool that is off by default — i.e. buying
no throughput at all. Chosen over dropping the override entirely and over a staff-only
variant.)*

**KTD4 — Target 15% false flags because a warning that fires constantly is not a warning.**
*(session-settled: user-directed — chosen over ~33% and over "however often it lands": at ~50%
the confirmation becomes background noise within a week and operators click through on reflex,
which destroys the protection the confirmation exists to provide.)*

**KTD5 — Generate real articles, then break copies.** *(session-settled: user-directed — chosen
over hand-writing the corpus and over waiting for natural failures: hand-written examples are
cleaner than what the system really produces, and genuine misattributions are too rare to
collect in a useful timeframe.)* Each broken article is a mutation of a specific good one, so a
verdict difference isolates to the mutation rather than to article-to-article variation.

**KTD6 — Three independent labelers, blind.** *(session-settled: user-directed — Andre Teow,
Shahroz and Amna, each marking the full batch, each committing before seeing any machine
verdict. Chosen over one labeler and over reviewing machine verdicts together: people accept a
plausible answer they are shown, which would make the measurement agree with the judge by
construction.)* Where the three disagree is where the line is genuinely blurry — that is a
finding, not noise to average out.

**KTD7 — The override is a two-part acknowledgement, mirroring the Definitive-promotion route.**
`src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts` already requires
`{ confirmed: true, target_version_id }` — a confirmation flag *plus* the specific artifact it
applies to, so a stale or blanket confirm is rejected. The claim-check override takes the same
shape: acknowledgement plus a hash of the exact body being published. A bare boolean would let
any caller set it permanently and silently retire the gate — the same class of bypass the
ENG-90 review caught with the client-forgeable `created_at`.

**KTD8 — Only a completed adverse verdict is overridable; judge failure is not.** `checkClaims`
today returns two distinguishable refusals: `BLOCKED_JUDGE_FAILED_REASON` (timeout, parse
failure, contract violation) and `BLOCKED_UNSUPPORTED_REASON` (the judge ran and said no). The
first means we have no judgement at all and must stay a hard stop; presenting "publish anyway?"
there would invite an operator to wave through an outage. Only the second becomes overridable.

**KTD10 — The ongoing per-article cost of repeat-and-vote is pre-authorised.** *(session-settled:
user-directed — chosen over pausing to decide once the free levers' result is known.)* If
instruction wording and the `unclear` split do not reach 15%, U5 proceeds straight to N-trial
majority voting without stopping to ask, accepting **2–3× the judge cost on every published
article, permanently**. Recorded here because that is a standing operating cost the plan commits
to, not a one-off spend, and the next person to read the cost line should know it was a
deliberate purchase of the target.

**KTD11 — If the full sweep cannot reach 15%, stop and report the floor. Do not ship, do not
relax KTD1.** *(session-settled: user-directed — the user declined to pre-set a second, looser
threshold, choosing instead to decide against the measured number.)* Exhausting all four levers
without clearing the target is a **reportable outcome, not a licence to lower the bar**. Bring
the measured floor, the cost of each configuration tried, and the residual; the user chooses
between shipping the floor with the override, holding today's hard stop, and spending more. The
one option not on the table is quietly widening the miss budget to make the number work.

**KTD9 — One harness, three consumers.** ENG-170's U1 builds a live judge-measurement runner.
This plan extends that same runner rather than writing a second one, and ENG-142 (the
operator-plan reviewer backtest) is its third consumer. Two independently-written measurement
harnesses would disagree, and reconciling them would cost more than sharing one.

---

## High-Level Technical Design

The job is a search over judge configurations, bounded by a hard constraint:

```mermaid
flowchart TB
  subgraph CORPUS["Labeled corpus (U2, U3)"]
    G["~20 GOOD articles<br/>generated through the real system"]
    B["~20 BROKEN twins<br/>outlet swap / altered figure"]
    G -->|mutate| B
    G --> L["3 blind labelers<br/>Andre · Shahroz · Amna"]
    B --> L
    L --> GT["Ground truth<br/>+ disagreement map"]
  end

  subgraph SWEEP["Configuration sweep (U5)"]
    C1["instruction wording"]
    C2["N trials + majority vote"]
    C3["'unclear' semantics"]
    C4["judge model"]
  end

  GT --> M["Measure each config<br/>>=3 trials per item"]
  SWEEP --> M
  M --> F{"detection on<br/>BROKEN = 100%?"}
  F -- no --> REJ["REJECTED<br/>regardless of throughput"]
  F -- yes --> FF{"false flags on<br/>GOOD < 15%?"}
  FF -- no --> KEEP["keep searching"]
  FF -- yes --> WIN["ship it (U6)"]
  KEEP --> SWEEP
```

The residual — good articles still flagged after tuning — is what the override absorbs:

```mermaid
flowchart LR
  P["Operator clicks Publish"] --> CC["checkClaims"]
  CC -->|supported| PUB["publishes"]
  CC -->|"judge FAILED<br/>(timeout / parse)"| HARD["HARD STOP<br/>not overridable — KTD8"]
  CC -->|"completed: unsupported"| ASK["'publish anyway?'<br/>+ the reason"]
  ASK -->|operator declines| HELD["held"]
  ASK -->|"operator confirms<br/>+ body hash — KTD7"| REC["record override<br/>client_workspace_audit_log"]
  REC --> PUB
```

---

## Implementation Units

### U1. Extend the shared judge-measurement harness

**Goal:** One runner that can execute the claim check over a fixed item set under a named
configuration, repeat it N times, and report rates with trial counts.

**Requirements:** R3. **KTD9.**

**Dependencies:** none — `scripts/corpus-parity-harness.ts` shipped with ENG-170 and is on `main`.

**Files:**
- `scripts/corpus-parity-harness.ts` (extend in place — **it must stay outside any `__tests__`
  tree and keep a non-`*.test.ts` name**, because it makes real `safeFetch` and real billed judge
  calls, and a file vitest collects would put live traffic inside `npm run test:run`)
- `src/lib/content/__tests__/claim-check-config.test.ts` (for the config plumbing only)

**Approach:** The harness already carries a **corpus-condition** axis — `CONDITIONS` maps a name
(`production`, `live`) to a function producing the *synthesis input*, i.e. varying what the
**writer** reads. This plan needs a second, **orthogonal judge-configuration axis**: hold the
synthesis input fixed at `live` and vary how `checkClaims` behaves (instruction variant, trial
count, `unclear` handling, model). Adding an entry to `CONDITIONS` is the wrong shape and will
silently measure the wrong thing — it would change the article rather than the judgement of it.

Reuse everything else as-is: cached evidence so only one variable moves, control judged every
trial, `n<2` rates refused, judge outages excluded rather than counted as blocks, and the flat
interleaved work list that stops a condition from occupying one contiguous batch. The judge
configuration must be injectable without editing `claim-check.ts` between runs, or the sweep is
unrepeatable and results cannot be attributed to a configuration.

**Execution note:** Before trusting any number, re-run ENG-170's acceptance shape
(`--trials=3`, all topics, `live` condition) on the corrected harness and compare against its
recorded 54% floor. The rate should come out **at or above** 54%; if it comes out below, the
extension broke something and every later figure inherits the error. This replaces the usual
"reproduce the documented baseline" check, because the documented baseline is known to be
depressed — the point here is to confirm the direction of the correction, not to match a number.

**Test scenarios:**
- Refuses to report a rate derived from fewer than the configured minimum trials.
- Reports detection and false-flag rates as a pair; neither can be emitted alone.
- The same configuration run twice produces per-trial verdict variation at least sometimes —
  the harness must expose judge non-determinism, not smooth it away.
- A configuration that changes only the instruction produces a different prompt, verified by
  capturing the prompt rather than trusting the flag was read.

**Verification:** Reproduces the ~50% false-flag baseline on the current configuration, n ≥ 4.

---

### U2. Build the labeled corpus

**Goal:** ~20 correctly-sourced articles and ~20 deliberately-broken twins.

**Requirements:** R1, R2. **KTD5.**

**Dependencies:** U1. (ENG-170 has shipped, so generated articles carry post-fix evidence.)

**Files:**
- `scripts/corpus/` (**committed** — frozen article records + mutation manifest)
- `docs/solutions/` writeup on completion

**Approach:** ENG-170 left a head start: **23 topics already exist** with cached evidence, and
**9 of them never publish under either condition** — known-good, correctly-sourced pieces the
gate refuses. Those 9 are the highest-value corpus seed available and should anchor the set;
top up to ~20 with the mixed and always-pass topics plus fresh ones if needed.

**Freeze the corpus; do not run it off the harness's cache.** `.corpus-parity/` is gitignored
and the harness re-cuts a stale cache on load and re-gathers on `--refresh-evidence`, because
live pages move. That is correct for ENG-170's purpose and *wrong* for this one: three people
will label these exact articles, and any regeneration between labelling and sweeping silently
invalidates every label — three half-days, unrecoverable. Snapshot the evidence and the
generated bodies into a committed fixture before U3 begins, and run the whole plan off that.

Produce one broken twin per article by a single recorded mutation of one of two kinds: **outlet
swap** (attribute a statement to a verified outlet whose excerpt does not support it — the AE7
shape) or **altered figure** (change a number the excerpt states). One mutation per twin, so a
verdict difference attributes to that mutation alone.

**The twin design is what covers the hard class.** A corpus of clean-pass and clean-block cases
will happily certify an instruction that has learned "long and analytical → pass". A twin is a
*grounded analytical piece with one real misattribution buried in it* — the case that must still
block, and the one an over-loosened instruction fails first. That is why twins are mutations of
good articles rather than separately-written bad ones (carried from ENG-169, absorbed here).

**Execution note:** Generate the good articles across a spread of lengths and analytical density
— a corpus of short factual summaries would tune the bar for the easy case and leave the long
analytical piece, which is the actual complaint, unmeasured.

**Test scenarios:**
- Every good article carries `excerpt_v >= 2` evidence; any that does not is excluded rather
  than silently measured (it would take the legacy skip and never reach the judge).
- Every broken twin differs from its good twin by exactly one recorded mutation.
- Both mutation kinds are represented; the corpus is not all outlet swaps.
- Topic freshness is verified before generation — no topic that returns off-topic sources.

**Verification:** ~40 items, each traceable to a good/broken designation and, for twins, to the
specific mutation.

---

### U3. Blind three-way labeling round

**Goal:** Ground truth, plus a map of where human judgement genuinely disagrees.

**Requirements:** R4. **KTD6.**

**Dependencies:** U2.

**Files:**
- `scripts/corpus/labels/` (one file per labeler)
- `docs/solutions/` writeup

**Approach:** Present the 40 items in randomised order — good and broken interleaved, no
indication which is which, no machine verdict visible. Each labeler marks *should publish* /
*should be stopped* and, where stopped, which sentence prompted it. Collect independently, then
compute agreement. Ground truth is the majority; items where all three disagree are reported as
a genuine boundary case rather than forced into a label.

**Execution note:** Collect all three sets before anyone sees another's, and before anyone sees
the machine's answer. Once a labeler has seen either, their remaining labels are contaminated
and the batch has to be regenerated — this is the single most expensive mistake available in
this plan, because it costs three people's half-days.

**Test scenarios:** *Test expectation: none — this unit produces human labels and an agreement
statistic, not behavior. Its rigor lives in the blind-collection protocol above and in U4's
assertions.*

**Verification:** Three complete label sets, an agreement figure, and an explicit list of items
where labelers split.

---

### U4. Measure the current bar

**Goal:** Establish today's false-flag and detection rates against the labeled corpus.

**Requirements:** R1, R2, R3.

**Dependencies:** U1, U2, U3.

**Files:**
- `docs/solutions/` writeup

**Approach:** Run the shipped configuration over the corpus, ≥3 trials per item. Report false
flags on human-labeled-good, detection on human-labeled-broken, and — separately — how often the
judge and the human majority disagree on the boundary items U3 identified.

**Execution note:** Do this before touching any lever, and treat the number it produces as the
plan's real starting point. ENG-170's 54% is a **floor measured on an instrument that carried
the defect it was measuring** — the true aligned rate is ≥54% and unknown. If the corrected
baseline lands materially closer to 85% than 54% suggested, say so loudly: the sweep may need
only the free levers, and KTD10's pre-authorised ongoing cost may not have to be spent at all.

**Test scenarios:** *Test expectation: none — measurement unit; assertions live in U1's harness.*

**Verification:** A baseline pair (false-flag %, detection %) with n per condition.

---

### U5. Sweep the levers under the zero-miss constraint

**Goal:** Find a configuration that clears 15% false flags with detection intact.

**Requirements:** R1, R2, R3. **KTD1, KTD4.**

**Dependencies:** U4.

**Files:**
- `src/lib/content/claim-check.ts` (`buildInstruction`, verdict handling — behind the injectable
  configuration from U1)
- `src/lib/content/__tests__/claim-check.test.ts`

**Approach:** Sweep in increasing order of cost, stopping as soon as the constraint and target
are both met. **Do not pause between levers 2 and 3 to ask about cost** — the ongoing 2–3×
per-article charge is pre-authorised (KTD10), and stalling the sweep for a decision already made
wastes the corpus's freshness. If all four are exhausted without clearing 15%, stop and report
(KTD11).

1. **Instruction wording** — sharpen the interpretation/analysis exclusion ENG-135 introduced.
   Free at runtime; try this first and hardest.
2. **`unclear` handling** — today `unclear` blocks alongside `unsupported`. Splitting them so
   `unclear` becomes overridable while `unsupported` stays firm may move the false-flag rate
   substantially at no detection cost. Measure whether broken twins ever land on `unclear`; if
   they do, this lever is closed.
3. **Repeat-and-vote** — N trials, majority wins. Directly attacks judge non-determinism, which
   ENG-135 showed is the same magnitude as the effect being measured. Costs 2–3× per published
   article, permanently.
4. **Model** — U8 is deliberately Sonnet, stronger than U2's Haiku (KTD10 in the ENG-90 plan).
   Evaluate whether that choice is load-bearing at this bar.

Every candidate is reported as a pair. **A configuration that misses one broken twin is rejected
and not carried forward, however good its false-flag number.**

**Execution note:** Fix the corpus and the trial count before the sweep starts. Adjusting either
mid-sweep — after seeing a disappointing result — makes the configurations incomparable, and is
the most natural way to accidentally manufacture a winner.

**Test scenarios:**
- Each configuration is reproducible from its recorded name alone.
- A configuration missing a broken twin is recorded as rejected, with the miss named — not
  silently dropped, so the sweep's history is auditable.
- Instruction variants are captured as prompts, so a variant that failed to apply is
  distinguishable from one that applied and did not help.
- The `unclear`-split variant is measured for whether any broken twin lands on `unclear`.

**Verification:** A ranked table of configurations, each with false-flag %, detection %, n, and
cost per published article.

---

### U6. Ship the winning configuration

**Goal:** The tuned bar is live.

**Requirements:** R1, R2, R8.

**Dependencies:** U5.

**Files:**
- `src/lib/content/claim-check.ts`
- `src/lib/content/__tests__/claim-check.test.ts`

**Approach:** Land the winning configuration as the default. Keep the fail-closed paths exactly
as they are: judge throw, `verdict.failed`, missing evidence and the `CLAIM_CHECK_ENABLED` kill
switch all keep their current behavior (KTD8, R8). Record the measured pair in a comment beside
the instruction, so the next person to edit it knows what it cost to establish.

**Test scenarios:**
- A judge timeout still blocks and is still reported as judge-failed, not as unsupported.
- A body with a wrong-outlet attribution still blocks — the AE7 regression guard, unchanged.
- `CLAIM_CHECK_ENABLED=false` still bypasses entirely.
- A non-`factual` class still no-ops.
- Evidence without `excerpt_v >= 2` still takes the legacy skip.

**Verification:** Full suite green; the AE7 case still blocks; measured pair recorded in-repo.

---

### U7. Operator override with recorded acknowledgement

**Goal:** A completed adverse verdict becomes a confirmation the operator can accept, on all
three surfaces, with every use recorded.

**Requirements:** R5, R6, R7, R8. **KTD2, KTD3, KTD7, KTD8.**

**Dependencies:** none to *build* — independent of the tuning, and parallelisable with U2–U5.
**But do not SHIP it before U6.** Buildable in parallel is not shippable in parallel: released
against today's untuned bar the confirmation would fire on roughly half of everything, which is
precisely the reflex-clicking failure KTD4 exists to prevent. Shipping the override first would
train operators to dismiss it before the tuning ever made it meaningful — and that habit is not
reversible by later improving the rate.

**Files:**
- `src/app/api/social/wordpress/publish/route.ts`
- `src/app/api/content-feed/[id]/publish/route.ts`
- `src/lib/agent/agent-tools.ts`
- `src/components/workspace/PublishDialog.tsx`
- `src/lib/content/claim-check.ts` (distinguish overridable from non-overridable refusal)
- `__tests__/api/` coverage per route

**Approach:** On a completed adverse verdict the route returns a distinguishable refusal
carrying the reason and a hash of the body judged. The UI presents the reason and offers
*publish anyway?*. Confirming re-issues the request with the acknowledgement plus that hash; the
server re-runs its authorization, verifies the hash matches the body it is about to publish, and
records the override to `client_workspace_audit_log` (`field='claim_check_override'`,
`new_value` carrying output id, verdict, score and body hash, `changed_by` the resolved actor)
before proceeding.

The hash is what makes R7 real: an acknowledgement that names no specific body is a standing
bypass, and one that names a *stale* body lets an operator approve text and publish different
text — the same approval-void class the ENG-135-era review found in PR #422.

For the agent tool, there is no human at the keyboard mid-run: an adverse verdict returns to the
agent as a refusal it must surface, never as something it may acknowledge on its own. **Only a
human-initiated request may carry the acknowledgement.**

**Patterns to follow:** the two-part confirm in
`src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts`
(`{ confirmed: true, target_version_id }`) and its `DefinitiveConfirmDialog`.

**Execution note:** `client_workspace_audit_log.client_workspace_id` is NOT NULL. The WordPress
route is workspace-exclusive so it always has one; confirm the content-feed path does before
relying on that table there, and fail the override closed rather than skipping the record if it
does not.

**Test scenarios:**
- A completed adverse verdict returns an overridable refusal carrying the reason and body hash.
- A judge failure returns a NON-overridable refusal — no acknowledgement is accepted on it
  (KTD8). Assert this on all three surfaces; it is the one that turns an outage into a
  waved-through publish.
- An acknowledgement whose hash does not match the body being published is rejected.
- An acknowledgement replayed against a *different* piece is rejected.
- A bare `acknowledge: true` with no hash is rejected.
- A successful override writes exactly one audit row naming actor, workspace, output and verdict.
- The agent tool cannot self-acknowledge: a tool-initiated publish with an acknowledgement in
  the payload is refused.
- Authorization is re-verified on the acknowledged request — an override does not inherit
  authorization from the refused one.

**Verification:** Each surface offers the override only on a completed adverse verdict, records
it, and refuses every malformed or replayed acknowledgement.

---

## Delivery Notes

Sequence **U1 → U2 → U3 → U4 → U5 → U6**, with **U7 built alongside but landed after U6**.

Three gates worth naming because they are easy to walk past:

- **Freeze the corpus before U3.** The harness's evidence cache is gitignored and self-refreshing
  by design. Labelling articles that can regenerate underneath you is the single most expensive
  mistake in this plan.
- **U3 is the irreversible step.** Three people's half-days, void if anyone sees a machine verdict
  first. Brief all three before the batch goes out, not while it is in flight.
- **U4's number, not ENG-170's, is the baseline.** 54% is a floor from a since-corrected
  instrument. Anchoring the sweep to it would overstate the work remaining and could buy
  KTD10's permanent per-article cost to close a gap that is already smaller than it looks.

---

## Scope Boundaries

### Deferred to Follow-Up Work

- **A held-pieces queue.** The override asks the operator at publish time because no queue
  exists. When the operator console (ENG-148) lands, flagged pieces should route there instead.
- **Re-running the sweep on a larger corpus.** 40 items is what three half-days buys. If the
  winning configuration sits close to the 15% line, a second batch would firm it up.
- **Extending the check to caption surfaces.** `social/post`, `x/post` and LinkedIn do not run
  it. Whether they should is a separate question this plan does not open.

### Out of scope (decided against)

- **Reducing detection sensitivity** — KTD1. The whole constraint.
- **Widening `CLAIM_CHECK_ENABLED`** into a per-piece switch. It stays outage-only; the override
  is the per-piece mechanism.
- **Changing the evidence the judge reads.** That is ENG-170; doing it here would confound the
  measurement.
- **Auto-tuning the instruction with an LLM.** The corpus is 40 items and the labels cost three
  people half a day each — small enough that a search would overfit them immediately.

---

## Verification Contract

- `npx tsc --noEmit` clean apart from `main`'s known pre-existing test-file errors.
- `npm run test:run` green.
- U1 reproduces the ~50% baseline before any lever moves.
- Every reported rate carries n ≥ 3.
- The AE7 wrong-outlet case still blocks after U6.
- U7's non-overridable judge-failure path asserted on all three surfaces.

## Definition of Done

1. False flags on correctly-sourced articles measured **below 15%**, over ≥20 articles with ≥3
   trials each.
2. Detection on deliberately-broken articles measured at **100%**, control judged every trial.
3. Three independent blind label sets collected, with agreement and disagreement both reported.
4. The winning configuration is live, with its measured pair recorded beside the instruction.
5. The override works on all three surfaces for completed adverse verdicts, refuses judge
   failures, and records every use.
6. The residual — good articles still flagged — is quantified and stated.

---

## Risks

- **15% may not be reachable without touching detection.** The likeliest real outcome, and now
  a governed one: KTD11 makes exhausting the sweep a reportable stop rather than a decision the
  implementer makes under pressure. The failure mode this guards against is realising at the end
  that a single miss would have bought the target, and rationalising it — which is why KTD1 is a
  constraint rather than a heavily-weighted preference.
- **Judge non-determinism swamps the effect.** ENG-135's noise floor was the same magnitude as
  the effect and cost two public corrections. Mitigated by R3 and by repeat-and-vote being an
  explicit lever rather than an accident.
- **The corpus overfits.** 40 items tuned by three people is a small target. Mitigated by
  spreading article length and analytical density (U2) and by preferring the instruction lever,
  which generalises better than a threshold fitted to these items.
- **Labeler contamination.** One person seeing the machine's answer early invalidates the batch
  and costs three half-days. Mitigated by the U3 protocol; worth an explicit briefing.
- **The override becomes reflexive.** The reason KTD4 sets 15%. If the measured residual lands
  much above it, revisit before shipping the override — a confirmation nobody reads is worse
  than a hard stop, because it looks like protection.
- **Sweep cost.** Each configuration is ~40 items × ≥3 trials = 120+ Sonnet calls; a six-config
  sweep is ~750+. That is the one-off measurement cost. The *ongoing* cost, if the sweep reaches
  lever 3, is 2–3× the judge charge on every published article forever — a far larger number
  over time, and the one KTD10 pre-authorises.

## Open Questions

- Do broken twins ever land on `unclear`? If they do, the `unclear`-split lever is closed before
  it is tried, and U5 should skip straight to repeat-and-vote. U4 answers this as a side effect.
- Should the recorded override feed the operator plan's learning loop (R9) as a signal? Likely
  yes, but that machinery does not exist yet — noted so the audit row carries enough to be
  useful later.

## Sources / Research

- `src/lib/content/claim-check.ts` — `checkClaims`, `buildInstruction`, `CLAIM_VERDICT_SCHEMA`
  (`supported` / `unsupported` / `unclear`), the two distinguishable refusal reasons, and the
  fail-closed paths KTD8 preserves.
- `src/lib/ai/grounded-judge.ts` — `judgeGrounded`, `closedVerdict`, `considerSourceLabels`,
  `MAX_MULTI_SOURCE_BODY_LENGTH`.
- Exhaustive grep for `checkClaims` — three call sites, establishing the surface map above.
- `src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts` — the
  `{ confirmed, target_version_id }` two-part confirm KTD7 mirrors.
- `client_workspace_audit_log` schema (probed 2026-07-25): `client_workspace_id` NOT NULL,
  `field`, `old_value`, `new_value`, `changed_by`, `changed_at`.
- Prod measurement 2026-07-25: 1,644 outputs, 33 with sources, 9 with an excerpt, **0** with
  `excerpt_v >= 2`.
- `docs/plans/2026-07-25-002-fix-u8-claim-check-evidence-plan.md` — origin; ENG-135's ~50%
  own-evidence block rate and the never-conclude-from-one-trial rule.
- `docs/plans/2026-07-25-004-fix-eng170-writer-verifier-corpus-alignment-plan.md` — the harness
  KTD9 extends. **Shipped** as PR #458, merged `d95b3b3c`.
- Commit `6411e507` (ENG-170 R2 hardening) — the survivor-set half of parity, and the disclosure
  that the harness carried the same divergence, making 54% a floor rather than a ceiling.
- `docs/solutions/architecture-issues/writer-and-verifier-must-read-one-corpus.md` — ENG-170's
  writeup: the 38%→54% table, the three caveats, and the measurement protocol U1 inherits.
- `docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md` — the
  non-determinism convention every measurement in this plan is bound by.
- ENG-171 Linear comments — the ENG-170 handoff (new baseline, the 9 always-block topics,
  what to reuse) and the absorbed ENG-169 detail (the mixed-case requirement, the enum-only
  verdict contract KTD14 that corpus fixtures must not breach).
- `docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md` — records ENG-142 as the
  harness's third consumer.

**External research:** not run. The levers were settled by the user before planning, and the
measurement methodology is established locally by ENG-135 — so no external option set was
unsettled. Noted for honesty: the plan is grounded in this repo's own measurements, not in
published LLM-judge calibration literature.
