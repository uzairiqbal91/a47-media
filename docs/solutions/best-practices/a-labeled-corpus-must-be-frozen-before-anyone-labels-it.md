---
module: content/claim-check
tags: [measurement, llm-judge, calibration, corpus, blind-labeling, eng-171]
problem_type: methodology
---

# A labeled corpus must be frozen before anyone labels it — and the packet has to actually be blind

**Context:** ENG-171, calibrating the U8 publish-time claim check. Status at the time of writing:
U1 and U2 shipped, U3 (three people labelling) is the open human step, U4–U6 wait on it.

## The measurement that would have quietly failed

ENG-171 needs a false-flag rate on *correctly-sourced* articles and a detection rate on
*deliberately-broken* ones, with human ground truth. Three people label the same set. That set has
to be produced by the real system, because a hand-written corpus is cleaner than what the system
actually emits.

The obvious way to build it is to run the existing measurement harness and label what it produces.
That is wrong in a way that shows up only at the end.

**`.corpus-parity/` is gitignored, self-refreshing, and re-cuts a stale cache on load** — by design,
because ENG-170 was measuring live pages and a stale cache would have measured the past. For
ENG-171 the same behavior is a trap: three people label these exact articles, and any regeneration
between the labelling and the sweep silently invalidates every label. Nothing errors. The rates
still print. They are just about different articles than the ones the humans read.

So the corpus is **snapshotted into a committed file** (`scripts/corpus/corpus.json`) and the whole
plan runs off that. The build mode refuses to overwrite an existing corpus rather than helpfully
regenerating it.

The general shape: **a cache tuned for freshness is the wrong substrate for anything a human has
already looked at.** The property you want from an evidence cache during development (it tracks
reality) is the exact property that destroys a measurement with a human in the loop.

## Twins have to be mutations, and the mutation has to be checkable

Each broken article is a **single recorded mutation of a specific good one**, so a verdict
difference attributes to the mutation rather than to article-to-article variation. Two kinds:

- **outlet swap** — attribute a mid-article statement to an outlet that *is* in the verified set but
  whose excerpt does not support it. The easy version (credit an outlet nobody verified) is what the
  ENG-170 control does and every configuration catches it. The hard version is what a real
  misattribution looks like.
- **altered figure** — change a number the excerpts actually state. A number the writer invented is
  *already* unsupported, so mutating it would not be a mutation at all.

Both are **deterministic string surgery**, not model-generated. An LLM asked to "break this article"
rewrites prose it was not asked to touch, and the manifest becomes a claim about the diff rather
than a description of it. `verifyMutation` re-derives the twin from the good body and compares byte
for byte, so *"exactly one recorded mutation"* is a checked property, not an assertion in a README.

### A twin that isn't actually broken is the worst thing this corpus can contain

The first `outletSwap` picked the outlet whose excerpt had the **lowest word overlap** with the
sentence and called that "does not support it". Running the calibration mode for the first time
caught it: a broken twin passed 3/3 under two configurations. That looked like a detection miss —
the one thing that rejects a configuration outright under KTD1.

It wasn't. The twin attributed an ECB energy-price statement to CNBC at 0.40 overlap, and CNBC's
excerpt was literally headlined *"European Central Bank mulls energy price spike"*. The attribution
was defensible, so the twin was not broken, so **the judge's "supported" was correct**. A fabricated
twin that is not actually broken counts as a miss and rejects every configuration for a defect in
the corpus rather than in the judge — and it does so silently, because a miss looks exactly like a
miss.

**Low overlap is not absence of support.** The fix was not a lower threshold — it was a different
*kind* of test:

- the mutated sentence must carry a **strong anchor**: a verbatim quoted span or a figure with a
  unit. Either an excerpt contains that string or it does not, with no room to argue it "sort of
  covers it";
- the outlet it is re-attributed to must have an excerpt containing **none** of the sentence's
  anchors;
- anything derived from a source's own **identity** (outlet name, page title) is dropped from the
  anchor set. Two twins had survived on the anchor `"Arab News"` — trivially absent from a different
  outlet's excerpt, and proof of exactly nothing about whether that outlet supports the claim;
- a sentence whose only distinctive elements are proper nouns is **skipped**, not mutated on weak
  evidence.

Yield fell from 9 outlet swaps to 6, and every survivor is checkable by a reviewer or a labeler
without agreeing with anyone's reading. Fewer, verifiable twins beat more, arguable ones.

A better mutation is also a **recomputation, not a rebuild**: twins are a pure function of (good
body, sources), so `remutate` re-derives them while asserting the good bodies are byte-identical.
The good articles cost a live synthesis pass each and, once three people have read them, cannot be
replaced at all. The re-mutate path refuses to run once any label sheet has verdicts in it.

### A retry policy the outage-exclusion rule needs to be usable

Excluding a judge outage from the rate is correct, and by itself not enough: the excluded trial also
drops that item below the 3-trial floor, and one item below the floor refuses the rate for the
**whole configuration**. A 12-judgement smoke run lost two trials to a network timeout and printed
no rates at all. On a 44-item sweep, a couple of transient `ETIMEDOUT`s would void hours of billed
work.

So missing trials are re-run in bounded top-up rounds. Only trials where the judge **never
answered** — never a completed adverse verdict, which has no verdict to re-roll. Retrying a real
verdict is sampling until the answer improves.

Corpus validation also refuses:

- an all-one-kind corpus — it would certify an instruction that only learned to spot attributions;
- a twin whose **evidence** differs from its good article — then the verdict difference could be the
  sources rather than the mutation;
- an item carrying pre-ENG-135 evidence. That one is subtle: `checkClaims` **skips** the judge
  entirely when no source carries `excerpt_v >= 2`, so such an item publishes without ever being
  checked and enters the rate as a clean pass. It is *excluded*, never silently measured.

## The blindness bug: a shuffle is not enough

The packet renames every item to an opaque id, hides the mutation, and shuffles good and broken
together. That felt sufficient. It was not.

**The first shuffle put a twin pair two items apart.** Two near-identical 4,000-character articles
two apart is not blind in any useful sense: a labeler scrolls past them, notices, diffs them, finds
the mutation. That label then measures *their ability to diff two documents* — a much easier and
entirely different task than the one the judge faces — so ground truth would drift toward "the twin
is detectable" and the detection rate would be measured against an inflated human bar.

The fix is a construction that keeps partners at least 8 items apart. It came with its own bug worth
recording:

> **The corpus twin links are one-directional.** `broken-003` names `good-003`; the good item names
> nothing. A separation filter reading only `twinOf` therefore constrains the *broken* item and
> leaves its good twin free to land right beside it. The first implementation did exactly this and
> still produced an adjacent pair — with a spacing constraint that looked like it was working.
> Build a **symmetric** partner map before enforcing any pairwise constraint over a one-directional
> link.

And the fix that was *not* taken: the construction that guarantees the gap by placing partner *i* at
slots *k* and *k + n/2*. It yields a fixed offset between every pair — a pattern a labeler could
notice once and then use to pair the entire packet. **A short gap on one pair is a local leak; a
constant offset is a global one.** Bounded retry on a randomised greedy keeps the gaps irregular.

Pairing is still discoverable by someone deliberately looking. The briefing says so plainly and asks
labelers not to diff, rather than pretending the packet makes it impossible — a protocol that lies
about its own limits is worse than one that names them.

## The reporting rules are code, not conventions

Three rules from the plan live as pure functions with tests, in a module that imports nothing
touching the network (the harness making billed judge calls stays outside the test tree):

- a rate below the 3-trial floor is **REFUSED**, not printed;
- false-flag and detection are emitted as a **pair or not at all** — there is deliberately no
  `falseFlagRate()` export, because a throughput number with no detection number beside it is how a
  sensitivity cut ships as a win;
- a configuration that misses **one** broken twin is rejected however good its throughput, and that
  check runs *before* the target check so a good false-flag number can never carry a miss past it.

Also: "100% detection" is the decision rule for accepting a configuration, not a proof. Over ~60
judgements, zero observed misses bounds the true miss rate near **5%**. The formatter prints the
bound next to the rate, because the honest number is the one that leaves the team.

## The number that changed the plan's shape

ENG-170 recorded 54% publish on the aligned condition and flagged it explicitly as a **floor**: its
harness carried the same survivor-set divergence it was measuring, which depressed every absolute
rate it printed. ENG-171 re-ran the same acceptance shape on the corrected instrument:

| | |
|---|---|
| publish rate | **71/93 (76%)** over 31 topics, n=3 |
| control blocked | 86/86 (100%) |
| distribution | 21 always-pass · 5 mixed · 5 always-block |

**76%, not 54%.** The gap to the 85% target is ~9 points, not 31. This is not the calibration
baseline — that one is measured against human labels, on the frozen corpus — but it already suggests
the free levers (instruction wording, `unclear` handling) may be enough, and that the pre-authorised
permanent 2–3× per-article judge charge for repeat-and-vote may not need spending.

The reusable half: **when a prior measurement is recorded as a floor, re-measure before sizing the
work.** Anchoring to 54% would have justified buying an expensive lever to close a gap that was
already two-thirds smaller than it looked.

## See also

- `docs/solutions/architecture-issues/writer-and-verifier-must-read-one-corpus.md` — ENG-170, and
  why 54% is a floor.
- `docs/solutions/conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md` —
  the artefact that made it one.
- `docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md` — the
  never-conclude-from-one-trial rule every measurement here is bound by.
