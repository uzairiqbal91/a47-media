---
title: "Relaxing an all-or-nothing acceptance rule into a comparative one: pin the comparison's FRAME, not just its threshold"
module: "src/lib/content/slop/enforce-constraints.ts, src/lib/content/slop/lens-constraints-rules.ts"
date: "2026-08-08"
problem_type: convention
component: service_object
severity: high
applies_when:
  - "relaxing an all-or-nothing acceptance rule (converge-or-revert, zero-defects, exact-match) into a relative one that ships whatever is strictly better"
  - "both sides of a before/after comparison come from re-running the same scan, and the subject being compared can alter what that scan looks at"
  - "a scanner carves out or skips a region POSITIONALLY (the last N paragraphs, a trailing block, the first N lines) rather than by identity"
  - "reviewing a diff that changes only the acceptance predicate and leaves the existing gates untouched, on the argument that a candidate still has to clear all of them"
  - "adding a new outcome or accept-state to a loop that decides whether generated output replaces the original"
symptoms:
  - "A rewrite returned `outcome: 'improved'`, `changed: true` having repaired NOTHING — its prose was byte-identical to the writer's except that the final two paragraphs were joined"
  - "`enforceable` read 6 before and 4 after because the two scans measured different WINDOWS, not because two violations were fixed"
  - "The client's call-to-action was silently restructured while every existing gate passed — furniture parity pins figures, links, headings and list items, but not paragraph count"
  - "The obvious fix does not work: also requiring the full-scan `all` count to drop fails, because the carve-out hides those violations from `all` too"
  - "Under the retired absolute-zero bar the same candidate was worth nothing — you cannot reach zero by moving furniture — so the exploit only appeared once the bar became a strict `<`"
root_cause: logic_error
resolution_type: code_fix
related_components:
  - "src/lib/content/slop/lens-constraints-rules.ts — `closingCarveOutStart` is purely positional: the start of the second-to-last paragraph"
  - "src/lib/content/slop/enforce-constraints.ts — `closingBlockOf` and the `closing-block` byte-identity regression, the gate that makes `improved` meaningful"
  - "src/lib/content/slop/furniture-parity.ts — `furnitureRegressions`, the pre-existing gate that does not pin paragraph count"
  - "scripts/enforcement-parity-recheck.ts — GATE B, GATE C-prime and the loop fingerprint, all written under the old rule"
  - testing_framework
tags:
  - "acceptance-rule"
  - "comparison-frame"
  - "positional-carve-out"
  - "constraint-enforcement"
  - "anti-slop"
  - "byte-identity-parity"
  - "eng-268"
  - "code-review-catch"
---

# A relative acceptance rule must pin the frame, not just the threshold

## Context

`enforceConstraints` (`src/lib/content/slop/enforce-constraints.ts`) repairs a generated article
against four lens rules: scan for violations → annotate each with its measured value and numeric
limit → ask Sonnet 4.5 for a whole-piece rewrite → re-scan → at most `MAX_ENFORCEMENT_PASSES = 2`
passes (`:104`) plus one targeted final attempt (`TARGETED_PASS_NUMBER`, `:112`). Every candidate
must clear a furniture-parity gate against the **original** before it may be used at all.

It also honours a **closing carve-out**. The last two paragraphs of a piece — the engagement prompt
and the CTA — are lens-mandated furniture: violations there are recorded but never repaired. The
carve-out exists for a good reason, and the reason is worth stating because it explains why the
window cannot simply be deleted. A client lens under test literally reads *"Rhetorical questions
appear only in the closing engagement prompt, never in body text"* (session history). The closing
block is exactly where the masthead's own voice **licenses** the constructs the rules forbid
elsewhere.

The boundary is purely positional:

```ts
// src/lib/content/slop/lens-constraints-rules.ts:399
export function closingCarveOutStart(text: string): number | null {
  const paras = paragraphsOf(text)
  if (paras.length === 0) return null
  return paras[Math.max(0, paras.length - 2)]!.start
}
```

Two independent mechanisms honour it. The loop drops length flags at or after that offset
(`enforce-constraints.ts:832-840`), and the question/exclamation rules never *emit* inside it at all,
because they only walk `outsideClosingCarveOut(paras)` (`lens-constraints-rules.ts:358`, helper at
`:250-252` — `paras.slice(0, Math.max(0, paras.length - 2))`).

**Then the acceptance rule was relaxed.** Until PR #546, the rule was "converge or ship the original":
a candidate replaced the article only if it re-scanned to **zero** enforceable violations. Measured
over 30 real pipeline articles, that discarded 4 gate-clean rewrites worth 24 repaired violations,
each over a single residual (`docs/analysis/2026-08-08-eng268-ship-improved-evidence.md`). The
fidelity argument for keeping the original is already spent at that point — the candidate passed the
same furniture gate a converged one passes — so the discard protected nothing. The loop now ships the
**best** gate-clean candidate that **strictly improves**:

```ts
// enforce-constraints.ts:1337
if (bestCandidate !== null && bestCandidate.enforceable.length < before.enforceable.length) {
```

**The defect that relaxation introduced.** The comparison's two sides are counted over a window the
candidate can move. A candidate byte-identical to the writer's prose *except that the closing prompt
and the CTA were joined into one paragraph* slides the paragraph above them into the carve-out. Its
violations stop being counted. Reproduced against the tree: the full scan goes **6 → 4** on the joined
text and `closingCarveOutStart` moves from offset **542** to **475** — the paragraph that carried both
disappearing flags. The loop returned `outcome: 'improved'`, `bestAchieved: 4`, `changed: true`,
having repaired **nothing** and silently restructured the client's CTA. Every existing gate passed;
nothing went red.

**This failure class was already known in this module, three days earlier.** Review of the PR #514
projection-delivery spike (2026-08-05) found that its own positional closing exemption meant *"a
one-paragraph piece exempts every question — `index !== paras.length - 1` makes index 0 the closing
paragraph"* (session history). A body whose paragraph count collapses puts real prose inside the
ignored window. Today's exploit is the identical shape, one paragraph further in. Worse, that
exemption **passed the harness's own selftest 20/20** while "restoring the blind zero" — it zeroed the
violation count with every check green, and the selftest had to be rebuilt with discriminating
fixtures before the mutation could be killed. The lesson did not travel from the spike script to the
production carve-out.

## Guidance

**When you relax an absolute acceptance bar into a comparative one, pin the comparison's frame in the
same change — with a deterministic parity gate captured from the original before any pass runs.**

The fix here is a `closing-block` byte-identity gate, sitting alongside `furnitureRegressions` in the
fidelity gate. The block is computed on the **masked** copy — the same offset-preserving string the
scan measures — so paragraph segmentation cannot drift between the boundary and the violations
measured against it:

```ts
// enforce-constraints.ts:854
function closingBlockOf(
  text: string,
  disclaimerTexts: readonly string[],
  outletNames: readonly string[],
): string | null {
  const masked = maskProtected(text, computeProtectedRanges({ text, disclaimerTexts, outletNames }))
  const start = closingCarveOutStart(masked)
  return start === null ? null : text.slice(start)
}
```

It is captured **once** from the original (`:1093`), then every candidate is compared against it
(`:1235-1236`):

```ts
if (closingBlockOf(candidate, input.disclaimerTexts, input.outletNames) !== originalClosingBlock) {
  regressions.push('closing-block')
}
```

Three choices in that gate are load-bearing:

**1. Byte-identity, not boundary-index equality.** `closingCarveOutStart` returns an offset into a
specific string; a legitimate body repair changes the body's length and therefore shifts that offset.
Index equality would refuse exactly the repairs the loop exists to make. Identity on the *block*
separates "split a body paragraph" from "restructure the CTA".

**2. Captured before any pass runs.** A frame recomputed per pass is not a frame.

**3. Computed on the same string the scan measures.** A boundary derived from one rendering and
applied to another is its own bug — and this module has already shipped that bug: protected ranges
were once computed on pre-deterministic text while sentence offsets came from the post-edit text, and
a structural rewrite was spliced over a verbatim quotation as a result (session history).

**Do not reach for the intuitive guard.** "Also require the full-scan `all` count to drop" is useless
here: the question and exclamation rules never emit inside the carve-out, so the *full* scan of the
joined text also reads 4. Any check built on either count is measured through the same movable window.

## Why This Matters

`best < before` is only a statement about repair if both sides are counted over the same window. The
absolute-zero bar made a partial boundary shift worthless — you cannot reach zero by moving furniture
— so the movable window sat latent and harmless for as long as the bar was absolute. A strict `<`
rewards that shift directly, and the model producing the candidate is optimising against the counter.

**Relaxing an all-or-nothing rule into a relative one activates every latent carve-out in the metric.**
Pinning the threshold (`<`, not `<=`) is not enough; the frame has to be pinned too.

The corollary is the expensive half: **every measurement derived from the old rule needs re-deriving,
because the rule change does not announce itself to them.** They keep compiling, keep printing, and
keep saying HOLDS. Five instruments here were written under the old rule and silently wrong after it
(all verified at HEAD):

- **GATE C′** charged an `improved` row its *pre-repair* count and excluded it from `enforced`
  (`scripts/enforcement-parity-recheck.ts:412`), inflating `ratio` toward its failure bound — so a
  strictly better loop reported a worse, possibly failing, pre-registered result.
- **GATE B** sampled fidelity only from `enforced` rows (`:1182-1185`), so the entire new population of
  edited-and-shipped pieces went unmeasured while the harness printed "GATE B: HOLDS" — and the
  operator would have widened the rollout on it.
- **The loop fingerprint** did not cover the ship rule, so pre-change results files would hash-match
  and silently **RESUME as current**. `shipRule` and `recordVersion` are now part of the material
  (`:348-349`), and `LOOP_FINGERPRINT_PIN` was moved deliberately so old files refuse to resume and
  print as STALE instead (`:393`). Those pins are content hashes of the loop's own configuration —
  not commit SHAs, despite the shape.
- **`CONSTRAINT_ENFORCEMENT_VERSION` moved 1 → 2** (it has since moved twice more — **3** at ENG-270, a behaviour bump with the same fields, and **4** today, so never read "2" as current; the module comment at `enforce-constraints.ts:155-171` is the register) (`enforce-constraints.ts:163`): the record gained a
  required `bestAchieved`, so a v1 row deserializes with `undefined`, which is neither documented
  value.
- **`scripts/eng262-real-corpus.ts`** printed "66%" for a batch in which 86% of pieces were repaired,
  because its summary counted only `enforced` (fixed in `a7c64144`, after the merge) — the same
  undercount as GATE C′, in the one other place the number would be quoted from.

## When to Apply

Reach for this whenever a decision rule moves from absolute to relative:

1. **Name every quantity the new rule compares**, and ask what the subject can change about *how that
   quantity is counted* — not just about its value.
2. **If the counting window is derived from the artifact** (position, length, structure), pin the
   window with a parity gate captured from the original before any pass runs.
3. **Compute the window from the same string the scan measures**, or the two drift.
4. **Prove the gate does not refuse the repair it exists to permit** — one test per direction.
   The unswept counter-example, found 2026-08-17: the confirmed-article-requirements arm
   (`src/lib/automation/pipeline.ts:1811`) has **no** test of a repair surviving the arm, and its
   acceptance predicate is satisfiable only by a paragraph split — a strategy its repair prompt never
   asks for. In production it went 0 for 3, and the penalty for failing it is a destroyed article.
   Note also that byte-identity is a correct thing to demand only of a region the repair must **not**
   touch; demanded of the text the repair exists to change, it is a trap. See
   [`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).
5. **Enumerate every downstream metric, gate, cache key and fingerprint** written under the old rule,
   and re-derive each in the same change.

It applies with particular force when the artifact is produced by a model, because the producer is
optimising against the counter and does not need intent to find the cheap path.

## Examples

**The gate, both directions** (`src/lib/content/slop/enforce-constraints.test.ts`):

- `'REFUSES a candidate that merely joins the closing paragraphs — identical prose is not improvement'`
  (`:682`) builds the exploit from the fixture —
  `[...paras.slice(0, -2), \`${paras.at(-2)}\n${paras.at(-1)}\`].join('\n\n')` — and asserts
  `original-kept`, `text === PIECE`, `changed === false`, `bestAchieved === null`, and that **every**
  pass carries `'closing-block'`.
- `'still ACCEPTS a repair that splits a body paragraph'` (`:694`) proves the gate does not refuse the
  repair it exists to want, asserting the fixture's own shape first
  (`bodyOf(FIXED) !== bodyOf(PIECE)`, `closeOf(FIXED) === closeOf(PIECE)`).

**Two guards existed only because a reviewer named them.** Mutating the comparison to `before.all`
survived all 69 tests at the time, as did building the targeted attempt from `accepted` instead of
`best`. The tests were written and passing *before* the guards existed. Discriminating tests now
exist for both — the `before.all` one needs a fixture where `all > enforceable`, so it appends a long
final paragraph and feeds the piece back to itself: correct code gets `6 < 6` → `original-kept`;
mutated it gets `6 < 7` and ships an identical piece as `improved`.

**A fixture self-check catches a vacuous replacement test.** One new test was itself vacuous at first:
the "worse" fixture accidentally introduced the word-numbers "twelve" and a repeated "twenty", which
changed the article's number census, so the fact-diff comparator rejected the candidate, `accepted`
never advanced past pass 1, and the test passed while asserting nothing. The fix (`:663`):

```ts
it('the fixtures are what this suite claims — 6 before, 1 for ONE_OVER, 3 for WORSE', () => {
  expect(scanEnforceableViolations(PIECE, C, [], []).length).toBe(6)
  expect(scanEnforceableViolations(ONE_OVER, C, [], []).length).toBe(1)
  expect(scanEnforceableViolations(WORSE, C, [], []).length).toBe(3)
})
```

A fixture that silently drifts out of the state the suite claims for it makes every test built on it
pass for the wrong reason.

**Numbers, stated as measured rather than spliced.** The pre-change batch converged 21 of 28
with-work articles (**75%**); had the 4 discarded gate-clean rewrites shipped, that same batch reads
25 of 28 = **89%** (`docs/analysis/2026-08-08-eng268-ship-improved-evidence.md:56`). A separate
post-change corpus batch reported **86%** repaired once the runner counted `improved` (`a7c64144`).
These are different batches over different draws; quoting a single "75% → 86%" arrow silently splices
them into a controlled before/after that was never run.

## Related

- [gate-evidence-must-be-about-the-exact-thing-being-gated](gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the same shape applied to a gate rather than a comparison. Its three-line test (name the resource,
  name the evidence, is the evidence a fact about the resource) wants a fourth line for two-sided
  comparisons: **are both operands measured over the same region?**
- [a-publish-gate-must-judge-the-string-that-actually-ships](a-publish-gate-must-judge-the-string-that-actually-ships.md)
  — the precedent for byte-identity as the correct bar.
- [a-harness-that-mirrors-production-inherits-the-bug-it-measures](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md)
  — "ask whether the instrument can produce that number for a reason unrelated to the variable." That
  is what failed here, inside **production** rather than inside a harness: the loop's own acceptance
  rule is a measurement instrument.
- [a-registered-rule-is-not-a-rule-that-can-act](a-registered-rule-is-not-a-rule-that-can-act.md)
  — same module, the preceding chapter: ENG-245 established these four rules could not act; the
  annotation loop wired them; this learning changes their acceptance rule.
- [a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md)
  — directly relevant to the vacuous-fixture story above.
- [a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — the standing caveat next to this learning's mutation table.
- [a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for](a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md)
  — the carve-out is documented as a false-*positive* remedy. Nobody wrote down what it costs in the
  other direction: it is also a region where violations become invisible.
- [../architecture-issues/writer-and-verifier-must-read-one-corpus](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
  — "two renderings of one thing produce a nonsense comparison." The `before`/`after` operands of an
  improvement rule are subject to the same one-corpus requirement.
- Evidence: `docs/analysis/2026-08-08-eng268-ship-improved-evidence.md`. Shipped as PR #546 (merged
  `06d1b827`). This gate was **not** in the PR as opened — it landed as review finding F1 during that
  PR, so the PR body does not describe it and the branch commit that carried it was squashed away.
  Before this writeup, the only account of it was a 20-line source comment.

## Known gaps at time of writing

- **`docs/analysis/2026-08-07-enforcement-parity-recheck.md` HAS since been amended** (closed by the
  same change that captured this learning). It now opens with a `SUPERSEDED IN PART — 2026-08-08
  (ENG-268, PR #546)` banner at `:13`, stating that every `original-kept` count below it was produced
  under the old rule and is not comparable to a post-#546 run. The gap this section recorded is shut;
  the entry is kept because a closed gap is evidence the loop works.
- **The carve-out's other edges are unaudited.** This learning pins the *closing block*. Nothing yet
  pins the degenerate cases the 2026-08-05 spike review already named — a one- or two-paragraph piece,
  where the carve-out swallows the entire body.
