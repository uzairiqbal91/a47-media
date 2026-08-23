---
title: "A gate proven non-vacuous by mutation testing can still be vacuous — in the counting, a fixture's branch, or the published aggregate"
date: "2026-08-05"
category: "conventions"
module: "scripts/spike-projection-delivery.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "writing or hardening a selftest/self-test gate that counts PASS/FAIL by iterating an array of checks"
  - "building a fixture meant to exercise one specific branch of a multi-condition validator or predicate (e.g. an OR of two reject conditions)"
  - "a scorer or metric type exposes both granular counters and a published aggregate field (e.g. `.total`) that downstream statistics are computed FROM"
  - "mutation-testing a guard and getting a clean pass on the first attempt"
  - "re-reviewing a gate that was already mutation-tested and declared non-vacuous in a prior review round"
  - "a fixture hand-writes a value that some production function is responsible for deriving (a rendered snapshot, a serialized payload, a cached column)"
tags:
  - "mutation-testing"
  - "self-test-gate"
  - "vacuous-guard"
  - "eager-evaluation"
  - "fixture-design"
  - "aggregate-vs-parts"
  - "anti-rot-guard"
  - "spike-harness"
symptoms:
  - "a self-test gate's checks are built as an array literal, so one check that throws aborts the whole gate before it prints a single line, and zero printed failures reads as success"
  - "a fixture built to prove one arm of an OR-guard is rejected instead satisfies the OTHER arm first, so the arm it was meant to test can be deleted and the fixture still passes"
  - "most assertions read a metric object's individual counters while exactly one reads only its published `.total`, so dropping several summands from `total` still passes every check"
  - "a fixture's expected value happens to coincide with what the broken code would also produce, so the check cannot discriminate correct from broken"
  - "a gate mutation-tested and declared non-vacuous in one review round is found vacuous again in a later round, more than once"
related_components:
  - "docs/analysis/2026-08-05-projection-delivery-spike.md"
  - "docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md"
  - "PR #514 (merged a3c01ae5)"
---

# A gate proven non-vacuous by mutation testing can still be vacuous

## Context

`scripts/spike-projection-delivery.ts` is a measurement harness. It runs a five-arm experiment
against a real client lens and scores each generated piece for violations of four machine-checkable
constraints. Its numbers were the entire evidentiary basis for a product decision, so the scorer's
correctness was the deliverable — not a supporting detail of it.

The harness had already produced one catastrophic false zero. The writer returns
`{"content": {"title": …, "body": …}}` — `content` is an **object**. An earlier extractor only
handled a string `content`, fell through to `JSON.stringify`, and scored the serialised blob. That
blob has no real line breaks, so every paragraph check saw one giant paragraph of escaped `\n`, and
**all three arms reported a clean zero**. The failure is documented at the extractor itself
(`scripts/spike-projection-delivery.ts:406-416`, on `origin/main`) and in the writeup
(`docs/analysis/2026-08-05-projection-delivery-spike.md:269-277`). The sentence that matters is in
both: *a zero from a blind scorer is indistinguishable from a compliant model.*

So a `selftest` gate was added, and its only job was to prove the scorer was not blind. Over five
review rounds on PR #514 (merged; merge commit `a3c01ae5`) that gate was hardened, mutation-tested,
and declared non-vacuous — and was then found still vacuous, **twice, after being declared proven**.
The analysis doc records both revisions plainly at
`docs/analysis/2026-08-05-projection-delivery-spike.md:244-246`:

> Two earlier revisions of this gate were green while a real defect was reinstated — one passed
> 20/20 with the closing-paragraph skip restored, and one passed 34/34 with `total` reduced to
> `longSentences` alone.

The gate went from 6 checks to 41. **Five** distinct mechanisms let a "mutation-tested" gate stay
blind. The first four split two ways: the first is a property of the *runner* that reports on checks,
and the next three are properties of the *checks themselves*. That split matters, because every
technique aimed at auditing checks is blind to the first — it destroys the evidence rather than
falsifying it. The fifth was added later from ENG-241 and asks a different question altogether —
whether the fixture is a state production can reach — which is why §5 opens by saying so. All five
are recorded here because none is specific to this harness, and each one survives an "is it tested?"
review.

## Guidance

**The rule: a gate is proven by mutation, one mutation at a time — and a mutation that produces
SILENCE is not a pass.** Green is not evidence. The only evidence that a check can catch a defect is
that you reintroduced that defect and watched the check turn red, individually, with a non-zero exit
code. And the mutation loop that establishes this must distinguish *"the check ran and passed"* from
*"nothing ran"*, because those two produce identical output on a naive harness.

The concrete shapes follow.

### 1. Eager check arrays: a throwing check aborts the run and prints nothing

The gate's checks were expressions evaluated inside an array literal:

```ts
// Reduction of the earlier, defective shape — the array is built EAGERLY.
const checks: Array<[string, boolean]> = [
  ['detects a >20-word sentence', scoreViolations(PLANTED).longSentences >= 1],
  ['scores clean prose as zero',  scoreViolations(CLEAN).total === 0],
  // …
]
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
```

Every expression runs while the array is being constructed, before the loop exists. A regression
that makes one of them **throw** — and `scoreViolations` throws by design at
`scripts/spike-projection-delivery.ts:185-187` when a piece has no scorable paragraphs — takes the
whole of `selftest()` down before it prints a single line. Output: nothing. A caller counting `FAIL`
lines sees zero failures. Silence reads as success.

The fix is a thunk per check, each evaluated in its own `try/catch`, with a throw reported as `FAIL`
rather than allowed to abort. The type at `scripts/spike-projection-delivery.ts:490` is
`Array<[string, () => boolean]>`, and the header comment at
`scripts/spike-projection-delivery.ts:481-487` states the reasoning in the file itself.

**How this was found is the point.** It was not found by reading the code. It was found because the
mutation harness reported "0 FAIL" for a mutation that should obviously have failed. In other words:
*the mutation-testing loop had the same defect shape as the gate it was testing.* Both counted a
negative signal (absence of `FAIL` lines) and both treated absence-of-output as absence-of-problem.
Any tool you build to validate a silence-prone gate is itself silence-prone until you make it check
for positive evidence that work happened.

### 2. A fixture that passes via the wrong branch of a multi-arm assertion

`assertLooksLikeProse` has two independent throw arms
(`scripts/spike-projection-delivery.ts:440-448`): one rejects text starting with `{` or `[`
(`:442-444`), and one rejects text with no blank-line paragraph break (`:445-447`). They guard
different failures. The `{`/`[` arm is the one that guards the harness's original all-zeros disaster
— a stringified JSON blob.

The check for it used the fixture `JSON.stringify({ body: 'x' })`. That string has no paragraph
break, so the **second** arm threw first. The check therefore passed with the `{` arm deleted. It
asserted only that *something* threw, and something always did — just not the thing under test.

The sting: the identical defect had already been found and fixed on the sibling `[` fixture, and its
fix carries a comment explaining exactly this reasoning
(`scripts/spike-projection-delivery.ts:626-627`). The reasoning was not carried one line across to
its neighbour. Both fixtures now carry deliberate paragraph breaks so that only the intended arm can
catch them (`:625-630` and `:647-653`).

**Rule:** when an assertion helper has more than one throw arm, `expect(it).toThrow()` proves
nothing about *which* arm fired. Either assert on the message, or construct each fixture so it is
inert to every arm but the one under test — and if you write the comment explaining why, apply it to
every sibling fixture in the same commit.

### 3. Pinning the parts instead of the published aggregate

`scoreViolations` returns four counters plus a derived `total`
(`scripts/spike-projection-delivery.ts:159-167`), summed at
`scripts/spike-projection-delivery.ts:230`:

```ts
v.total = v.longSentences + v.longParagraphs + v.bodyQuestions + v.bodyExclamations
```

At 34 checks, every one of the four counters was pinned by a dedicated detection check. Exactly one
check read `.total` — `'scores clean prose as zero'` at `scripts/spike-projection-delivery.ts:507`
— and it expects `0`, which the mutated code also produces. So the mutation
`v.total = v.longSentences`, which silently drops three of the four summands, **passed 34 of 34
checks**.

And `total` is the number every published statistic in the analysis document is a mean of: `meanTotal`
and `sdTotal` at `scripts/spike-projection-delivery.ts:844-845`, `cleanPieces` at `:850`, and the
`CONTROL SCORED ZERO` guard at `:876-880` all read it. The most-quoted number in the study was the
least-tested value in the scorer, precisely because it was assumed covered by its parts being covered.

The fix pins the aggregate as an aggregate — the identity *and* a known fixture total — at
`scripts/spike-projection-delivery.ts:493-501`:

```ts
[
  'total is the sum of its four parts, and PLANTED scores exactly 4',
  () => {
    const r = scoreViolations(PLANTED)
    return (
      r.total === r.longSentences + r.longParagraphs + r.bodyQuestions + r.bodyExclamations &&
      r.total === 4
    )
  },
],
```

**Rule:** testing every input to a derived value does not test the derivation. If a number is
published, pin the published number — both its algebraic relationship to its parts and at least one
concrete expected value on a known fixture.

### 4. A fixture whose expected value coincides with the broken value

`sentencesOf` splits on a terminator followed by whitespace and something that can start a sentence.
The lookahead at `scripts/spike-projection-delivery.ts:142` requires a capital, digit, quote, open
bracket, emphasis marker, or emoji. A rejoin loop
(`scripts/spike-projection-delivery.ts:145-151`) then undoes any split that landed after a known
abbreviation from `ABBREVIATION_TAIL` (`:124`).

The check meant to prove that rejoin loop works asserted:

```ts
sentencesOf('The U.S. market moved today.').length === 1
```

"market" is lowercase. The splitter never attempted a split there in the first place, so the result
was 1 regardless — the **entire rejoin loop could be deleted** and the check stays green. The
expected value and the broken value coincide, so the fixture cannot discriminate.

The fix capitalises the follower so the split really is attempted and the rejoin is what suppresses
it (`scripts/spike-projection-delivery.ts:531-536`), and it carries the explanation inline:

```ts
// The follower MUST be capitalised, or the splitter never attempts a split here and the check
// passes with the entire rejoin loop deleted.
[
  'an abbreviation does not split a sentence',
  () => sentencesOf('The U.S. Federal Reserve moved today.').length === 1,
],
```

**Rule:** for any check asserting that a mechanism *suppresses* something, verify the thing being
suppressed would otherwise have happened. A negative assertion over an input that never triggers the
code path is a tautology wearing a test's clothing.

### 5. A fixture describing a row production cannot occupy

The four mechanisms above all ask the same question: *given this fixture, can the check tell correct
from broken?* This one asks the other question — *is the fixture a state the system can actually
reach?* A test can pass every discrimination check and still be worthless, because the precondition
it pins never occurs in production, so the branch it exercises is not the branch in its name.

The worked case is ENG-241
([a proxy predicate becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)).
A test named for the no-op branch of an approval path hand-wrote a value for
`rendered_generation_markdown` — a column a renderer derives from `json_payload` — beside a payload
from which that renderer produces something else entirely. The row was unreachable. The test was
nonetheless *sensitive* to the guard: deleting the guard made it red, so it passed the mutation
discipline in §4 and this doc's own loop. It could not see the defect, because the state it
described could not happen.

Note what this does to the mutation loop itself. Mechanism 4 is about an expected value coinciding
with the broken value; here the expected value is fine and the *input* is impossible, which no
amount of mutating the production code will reveal — the mutant dies correctly every time.

**Rule:** a fixture value that some function in `src/` is responsible for producing is a defect
unless that function produced it. Call the real deriver in the test, feed it the same input the
fixture row claims to hold, and let it write the value. The same applies to a mock factory that
declares a module's return shape instead of calling it: a shape production no longer has stays
invisible until the production signature moves, and then it fails for the wrong reason.

### The closing discipline: disclose survivors, never claim completeness

After the fixes, the analysis doc enumerates the mutations that turn the gate red — reverts of the
closing-paragraph skip, the paragraph threshold, fence stripping, the emoji alternative, the
abbreviation list's case-sensitivity and its anchoring, the empty-body throw, the scaffold
classification, and each of the four summands of `total`
(`docs/analysis/2026-08-05-projection-delivery-spike.md:239-243`). It then names the mutations that
**still survive**: removing the `(?:^|\s)` token anchor from the abbreviation list, and the
individual bullet, ordered-list and blockquote alternatives of the scaffold pattern
(`:248-252`). It closes with the line to carry forward:

> Mutation coverage is evidence of non-vacuity, never of completeness.

## Why This Matters

The numbers this gate protected were used to **cancel two planned units and withdraw five product
requirements**. `docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md:32` records
U4 and U5 as `**CUT** on measured evidence`, and `:79` and `:178-183` withdraw R4, R5, R6, R7 and
R23 — the synthesiser projection, its derived-only rule, regeneration on save, the staleness marker,
and the operator retry surface. A scorer reading the wrong field, or a `total` missing three of four
summands, does not produce a wrong number that someone notices. It produces a *clean* number, and a
clean number is exactly what a decision to stop building looks for. The harness's own history proves
this: the first pass reported zero violations in all three arms and read as a clean result
(`docs/analysis/2026-08-05-projection-delivery-spike.md:269-277`).

The general point is the transferable one. Each of the shapes above **passes an "is it tested?"
review and fails a "can it fail?" review**:

- There *is* a check named `detects a body question`. It is in an eager array, so a sibling's throw
  means it never runs, and nothing says so.
- There *is* a check named `assertLooksLikeProse rejects a stringified object`. It passes through the
  wrong arm.
- There *are* four checks on the four counters. The number derived from them is unpinned.
- There *is* a check named `an abbreviation does not split a sentence`. Its fixture never exercises
  the code it names.

Coverage in the sense of "a check exists per behaviour" was complete in all four cases. The property
that was missing is different and has to be established one mutation at a time: for each check, there
is a change to production code that makes *that* check, specifically, print `FAIL` and exit non-zero.

The recursive part deserves its own sentence, because it is the trap that makes this class hard to
escape: **the mutation-testing loop that discovered mechanism 1 had mechanism 1's defect.** It counted
`FAIL` lines, and an aborted run has none. The tool built to detect silence was itself fooled by
silence. Whatever you build to validate a silence-prone gate needs its own positive-evidence check
before you trust its verdict.

## When to Apply

Apply this whenever the failing mode of a check is *absence of output* rather than an error message:

- **Any self-test, gate, or CI step whose result is derived from counting or grepping output.**
  "Zero FAIL lines", "no matches", "empty diff", "no rows returned" — all of these are produced both
  by success and by the step never running. Require a positive assertion that the work happened: a
  printed check count, a non-zero exit code path proven red, an assertion that the expected input was
  non-empty.
- **Any eval or measurement harness whose numbers will be quoted in a decision.** Especially one
  where the "good" result and the "instrument broken" result are the same value (zero violations,
  zero regressions, 100% pass). This harness carries three separate guards against exactly that
  shape: the run refuses to score anything that is not prose
  (`scripts/spike-projection-delivery.ts:440-448`), it exits non-zero if any arm scored fewer trials
  than requested (`:865-875`), and it exits non-zero if the *control* arm scores zero (`:876-880`) —
  because a clean control means the instrument is blind, not that the premise held. The comment at
  `:757-759` records a fourth instance: a typo in the `SPIKE_ARMS` env var used to filter silently to
  nothing, exit 0, and write a results file with zero trials.
- **Any assertion helper with multiple throw arms** — validators, guards, parsers, schema checks.
  `toThrow()` without a message assertion cannot tell you which arm fired, and fixtures drift into
  satisfying the easiest arm.
- **Any published aggregate computed from separately-tested parts** — a total, a mean, a score, a
  rollup, a health status derived from sub-checks. Test the aggregate as its own thing.
- **Any check asserting that something is suppressed, merged, deduped, skipped, or rejoined.** Prove
  the suppressed event would otherwise occur.
- **Any time a review round has just declared a gate proven.** Three of the four mechanisms here were
  found *after* a round that had already hardened this gate and mutation-tested it. Only mechanism 1
  was fixed in the first round; mechanisms 3 and 4 landed two rounds later, and mechanism 2 — the
  fixture whose sibling had been fixed one line away — only in the round after that. The declaration
  is not the property.

## Examples

### Before and after: eager checks to caught thunks

Before (reduction of the defective shape — the array literal evaluates every check while being
built, so one throw aborts `selftest()` with no output at all):

```ts
const checks: Array<[string, boolean]> = [
  ['refuses to score a piece with no scorable paragraphs', threw(() => scoreViolations('## Only a heading'))],
  ['detects a >20-word sentence', scoreViolations(PLANTED).longSentences >= 1],
]
```

After — real code, `scripts/spike-projection-delivery.ts:490` (declaration) and `:661-675` (runner):

```ts
const checks: Array<[string, () => boolean]> = [
  // …41 entries, each a thunk…
]

let failed = 0
for (const [name, fn] of checks) {
  let ok = false
  let note = ''
  try {
    ok = fn()
  } catch (err) {
    ok = false
    note = ` (threw: ${(err as Error).message.slice(0, 80)})`
  }
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note}`)
}
console.log(`\nscorer v${SCORER_VERSION}, ${checks.length} checks, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
```

Three properties to copy: a throw is a `FAIL` with its message, not an abort; the run **prints its
own check count**, so a caller can tell a truncated run from a clean one; and the exit code is set
from the failure count rather than left to chance.

### Before and after: the fixture that passed via the wrong arm

The guard, real code at `scripts/spike-projection-delivery.ts:440-448`:

```ts
export function assertLooksLikeProse(s: string, arm: string, trial: number): void {
  if (s.trimStart().startsWith('{') || s.trimStart().startsWith('[')) {
    throw new Error(`${arm}#${trial}: extracted text is JSON, not prose`)
  }
  if (!/\n\s*\n/.test(s)) {
    throw new Error(`${arm}#${trial}: extracted text has no paragraph breaks — scorer would be blind`)
  }
}
```

Before (reduction) — no paragraph break in the fixture, so the second arm throws first and the check
survives deletion of the `{` arm:

```ts
['assertLooksLikeProse rejects a stringified object',
  threw(() => assertLooksLikeProse(JSON.stringify({ body: 'x' }), 'test', 0))],
```

After — real code, `scripts/spike-projection-delivery.ts:647-653`:

```ts
[
  // Paragraph breaks are deliberate here too: JSON.stringify({body:'x'}) has none, so the
  // no-blank-line arm throws first and this check passed with the '{' arm deleted — the arm that
  // guards the harness's original all-zeros failure.
  'assertLooksLikeProse rejects a stringified object',
  () => threw(() => assertLooksLikeProse('{\n\n"body": "x"\n\n}', 'test', 0)),
],
```

The sibling `[` check at `scripts/spike-projection-delivery.ts:625-630` carries the same fix and the
same comment — it was written first, and its reasoning was not carried one line down to the `{` case.

### The mutation-testing loop itself

This loop is not committed to the repo; what follows is a faithful minimal reduction of the ad-hoc
procedure used across the PR #514 review rounds. The load-bearing line is the one that asserts the
mutation actually applied.

```bash
#!/usr/bin/env bash
# Usage: mutate "<sed-style from>" "<to>"   — one mutation, one run, restore.
set -euo pipefail
F=scripts/spike-projection-delivery.ts
cp "$F" "$F.bak"
trap 'mv "$F.bak" "$F"' EXIT

before=$(md5 -q "$F")
perl -0pi -e "s/\Q$1\E/$2/" "$F"
after=$(md5 -q "$F")

# WITHOUT THIS, a pattern that silently fails to match reports "0 FAIL" and looks
# like a surviving mutation — indistinguishable from a genuinely vacuous gate.
[ "$before" != "$after" ] || { echo "MUTATION DID NOT APPLY: $1"; exit 2; }

out=$(npx tsx "$F" selftest 2>&1) || true
fails=$(printf '%s\n' "$out" | grep -c '^FAIL' || true)
ran=$(printf '%s\n' "$out" | grep -cE '^(PASS|FAIL)' || true)

# Guards against mechanism 1: an aborted run has zero FAIL lines AND zero PASS lines.
[ "$ran" -gt 0 ] || { echo "GATE PRODUCED NO OUTPUT — silence, not a pass"; exit 3; }

echo "checks_run=$ran fails=$fails"
[ "$fails" -gt 0 ] && echo "KILLED" || echo "SURVIVED — check is vacuous for this mutation"
```

Two guards, for the two ways this loop lies to you:

1. **Assert the mutation applied.** A `perl`/`sed` pattern that does not match leaves the file
   untouched, the gate runs against clean code, and it reports 0 FAIL — which the loop scores as a
   surviving mutation. You then "discover" a vacuous check that is in fact fine, or worse, conclude a
   whole category is untestable.
2. **Assert the gate produced output at all.** `grep -c '^FAIL'` returns 0 both when 41 checks passed
   and when the process died before printing anything. Counting `PASS|FAIL` lines separates them.
   This is the guard whose absence hid mechanism 1 in the first place.

### The mutations that must turn it red, and the ones that do not

Recorded at `docs/analysis/2026-08-05-projection-delivery-spike.md:239-243` — reverts of the
closing-paragraph skip, the paragraph threshold, fence stripping, the emoji alternative, the
abbreviation list's case-sensitivity and its anchoring, the empty-body throw, the scaffold
classification, and each of the four summands of `total`.

Two of those exist only because a specific mutation was observed to survive:

- `if (index === questionExemptFrom) return` passed the gate 20/20 while restoring the blind zero on
  a heading-plus-one-paragraph piece. It is now killed by the pair at
  `scripts/spike-projection-delivery.ts:555-562`, whose comment at `:553-554` names the mutation it
  exists to catch.
- `v.total = v.longSentences` passed the gate 34/34. It is now killed at
  `scripts/spike-projection-delivery.ts:493-501`, whose comment at `:491-492` names the mutation.

And the survivors are stated rather than papered over
(`docs/analysis/2026-08-05-projection-delivery-spike.md:248-252`): dropping the `(?:^|\s)` token
anchor from `ABBREVIATION_TAIL` still passes, because no natural sentence discriminates it; and the
individual bullet, ordered-list and blockquote alternatives of the scaffold pattern are unpinned.
Writing a survivor down is what keeps "41 checks, all green" from being re-read next quarter as
"the scorer is verified".

## Related

- [`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md)
  — the **adjacent axis, and the one this doc's discipline cannot reach**. §5 asks whether the
  fixture's state is reachable at all; that doc's fixture *is* reachable and its check *does*
  discriminate — what is wrong is the causal claim made beside it ("here is how you reproduce this
  state"), read off the test's NAME. Detection tests prove classification; only a write-site grep
  proves the mechanism, and only a production query proves the population. Note the scoping so §5's
  rule is not over-applied there: §5 governs a fixture value some function in `src/` derives *within
  the same row*; a hand-set column a database function writes is not that case.

- [`structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the taxonomy home, which now carries the four mechanisms described here alongside the rest, plus a later drift-over-time one (see [test needles must derive from the production string](test-needles-must-derive-from-the-production-string-except-one-wording-pin.md)). Read the census itself for the current set: this page deliberately does not restate the count, because a count transcribed into a second file is the drift both pages are about — and it had in fact gone stale here twice before this sentence stopped naming a number.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — sibling mechanism (cause 4 in that taxonomy). Same method — prove non-vacuity by mutation, not by reading — different species.
- [`a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`](a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md) — adjacent but **not** the same mechanism, and the distinction is the useful part. There, a designed catch swallows a throw and returns a quiet fallback: the throw reaches a handler that is too quiet. Here there is no catch at all — an uncaught throw during eager array construction aborts the batch before anything prints, and a caller counting `FAIL` lines cannot tell "nothing ran" from "all passed".
- [`a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — nearest prior "the instrument has its own defect" writeup. That harness copied a production bug; these four are the gate's own — one in its control flow, three in what its fixtures and coverage actually pin.
- [`deriving-from-a-constant-proves-provenance-not-truth.md`](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md) — closest treatment of an assertion structurally guaranteed to pass. Mechanism 3 is adjacent (an unaudited derived field) but is an omission of coverage rather than a same-source tautology.
- [`a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md`](a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md) — the same disclose-your-limits discipline that the closing section here applies to surviving mutations.
- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](gate-evidence-must-be-about-the-exact-thing-being-gated.md) — contains the one-line ancestor of mechanism 2: "a test that names a property but is green on a different mechanism". This doc develops that aside into a worked example.
- [`reviewing-fix-commits-finds-defects-the-fixer-introduced.md`](../workflow-issues/reviewing-fix-commits-finds-defects-the-fixer-introduced.md) — process precedent. Three of these four were found only because a later round re-reviewed a gate a previous round had declared proven.
- Worked example and source data: `docs/analysis/2026-08-05-projection-delivery-spike.md` (section *Instrument defects found after the run*), PR #514.
