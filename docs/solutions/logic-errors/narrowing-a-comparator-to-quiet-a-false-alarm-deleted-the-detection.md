---
title: "Narrowing a gate to kill false alarms deleted detection instead — a token dropped from a comparable set is compared by nothing"
date: "2026-08-09"
last_updated: "2026-08-09"
category: "logic-errors"
module: "src/lib/content/slop/judged-content.ts"
problem_type: "logic_error"
component: "service_object"
severity: "high"
related_components:
  - "src/lib/content/slop/furniture-parity.ts"
  - "src/lib/content/slop/enforce-constraints.ts"
  - "src/lib/content/slop/judged-content.test.ts"
symptoms:
  - "A comparator narrowed to stop over-firing returns `[]` where the previous revision returned `['attributions']`"
  - "`He said Netanyahu will …` -> `He said Erdogan will …` clears every fidelity gate and ships"
  - "The same narrowing invents a NEW false alarm: `He said Reuters obtained` vs `He said Reuters has obtained` fires"
  - "A lexicon decides set membership using the word that FOLLOWS the capture — a word the edited party writes"
  - "A mutation test passes against both the shipped code and the mutant, because the two are behaviourally equivalent"
root_cause: "logic_error"
resolution_type: "code_fix"
applies_when:
  - "narrowing a comparator, diff, or gate because measurement showed its alarms were false"
  - "a fix drops tokens from a compared set rather than changing how they are compared"
  - "no other arm of the gate compares the dimension the dropped token belonged to"
  - "membership in a comparable set depends on text the party being gated controls"
  - "writing a mutation test to prove a threshold or a defensive copy is load-bearing"
tags:
  - "false-positive-gate"
  - "narrowing-deletes-detection"
  - "comparable-set"
  - "mutation-testing"
  - "fail-open"
  - "enforcement-loop"
---

# Narrowing a gate to kill false alarms deleted detection instead

## The setup: a gate that was refusing the repair it licenses

The constraint-enforcement loop (`enforce-constraints.ts`) repairs over-long sentences by
**splitting** them, and every candidate rewrite must hold furniture parity with the original before
it may replace it. `furnitureRegressions` (`furniture-parity.ts:161`) is that check: figures,
quotations, attributions, `factDiff:numbers`, links, citation markers, headings, blockquotes,
fences, list items, emphasis counts.

Replaying 18 real rejections from the four ENG-262 runs that shipped unrepaired showed the gate was
mostly refusing its own repair: **23 of 26 rejection reasons were false alarms**, 11 of them
`attributions` and 10 `quotations`, none of which moved a fact
(`docs/analysis/2026-08-08-eng270-rejection-diagnosis.md`). The attribution artifact had one shape
every time — splitting a long sentence produces `He said <Name> will …`, and the cue-first arm read
the **subject of the reported clause** as the speaker.

Why that diagnosis mattered, and why over-reporting was not the harmless direction here, is a
separate learning already captured in
[`a-gate-that-refuses-the-repair-it-licenses.md`](./a-gate-that-refuses-the-repair-it-licenses.md).
**This document is about what happened next: the fix.**

## The first fix, and why it was wrong in both directions

The first cut added a lexicon. A cue-captured name followed by one of these words was `continue`d —
dropped from the comparable set before it was ever compared:

```ts
// REMOVED — the first cut, wrong in both directions
const REPORTED_CLAUSE_CONTINUATION = new Set([
  'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can', 'shall', 'cannot',
  'is', 'are', 'was', 'were', 'be', 'been', 'has', 'have', 'had', 'does', 'do', 'did',
  'wants', 'want', 'plans', 'intends', 'remains', 'continues', 'expects', 'refuses', 'denies',
])

// inside judgedAttributions, cue-first arm only:
if (name && m[1] !== undefined) {
  const after = text.slice(m.index + m[0].length)
  const nextWord = /^\s+([A-Za-z']+)/.exec(after)?.[1]?.toLowerCase()
  if (nextWord && REPORTED_CLAUSE_CONTINUATION.has(nextWord)) continue
}
```

It reads as a targeted narrowing. It was two defects.

### Defect 1 (P0): the skipped token was compared by nothing at all

Dropping a name from `judgedAttributions` does not move it to a weaker check — **nothing else in the
gate looks at entities.** `furnitureRegressions` (`furniture-parity.ts:161-171`) has no entity arm,
and `entitySignal` (`judged-content.ts:345`) is deliberately non-gating, because a sentence split
manufactures sentence-initial capitals. So a name the multiset declines to place is a name no arm
compares.

That means a swapped head of state would have moved nothing and shipped. Enforcement runs fleet-wide
as of 2026-08-08 (`CONSTRAINT_ENFORCEMENT_WORKSPACES='*'` — every workspace, every newly onboarded
one), so the blast radius would have been every client. Treat that scope as **as-of**, not as a
current-state assertion: the variable is Sensitive in Vercel, so its value cannot be read back by
CLI, and it is an operator setting that can change without a commit.

**It never reached production.** The defect lived on the PR branch and was found by an adversarial
review round before #549 merged, so no client article was ever judged by the broken comparator. The
severity here scores what the code would have done, not what it did — and the reason it did nothing
is a review that reproduced the behaviour against `origin/main` rather than reading the diff.

### Defect 2 (mirror): membership keyed on a word the rewriter controls

The lexicon tested the word **following** the capture. The rewriter writes that word. Insert an
auxiliary and the two sides disagree about whether the name is in the set at all:

- `He said Reuters obtained the memo.` — `obtained` is not in the set, so `reuters` is compared
- `He said Reuters has obtained the memo.` — `has` is in the set, so `reuters` is dropped

Ordinary copy-editing now cost a whole pass — a brand-new false alarm of exactly the class the work
existed to remove.

### Both were reproduced by execution, not reasoned about

Running the same six probes against three revisions of `judgedContentMoved` — pre-PR `main`
(`a97c0939~1`), the first cut, and HEAD. (The first-cut revision was the pre-squash branch commit
`e8d494b5^`; it is recorded here because it is *what was measured*; it is not reachable
from `main`, since the branch was squashed at merge.)

| probe | `main` | first cut | HEAD |
|---|---|---|---|
| swapped head of state (`Netanyahu` → `Erdogan` in a reported clause) | `["attributions"]` | **`[]`** | `["attributions"]` |
| inserted auxiliary (`Reuters obtained` → `Reuters has obtained`) | `[]` | **`["attributions"]`** | `[]` |
| the measured false alarm (pure split, name moves position) | `["attributions"]` | `[]` | `[]` |
| `told` listener swapped (`told Reuters` → `told CNBC`) | `["attributions"]` | `["attributions"]` | `["attributions"]` |
| ASCII ellipsis deleted from a quotation (`"…comply..."` → `"…comply"`) | `["quotations"]` | **`[]`** | `["quotations"]` |
| 3-char quote gains a full stop (`"yes"` → `"yes."`) | `["quotations"]` | **`["quotations"]`** | `[]` |

Column 3 is the fix. Column 2 is the fix's first draft, which had traded one false alarm for one
fail-open **and** one new false alarm — and, in the quotations arm, had done the same thing again
with a `+` quantifier that ate an ellipsis (`[.,;:\s]+$` strips runs, so deleting the elision marker
that turns a partial quotation into a complete sentence compared EQUAL, while the `…` spelling of
the same edit still fired).

## This shape had already failed once, in the other direction (session history)

The "lexicon of following words" is not a novel mistake in this codebase — it is a **recurrence**,
and the earlier instance failed in the opposite direction.

On 2026-08-06 (PR #532), the sibling comparator in `scripts/claim-check-parity-stage1.ts` — same
arms, different file at the time; the twin has since been collapsed, and that script now imports the
extractors from `judged-content.ts` — had its attribution arm *widened* into a prose arm that swallowed **up to five
following words**. It immediately produced a false alarm on `according to the International Monetary
Fund cited`: the trailing token changed when a sentence split, though the outlet was intact. The
first tightening was itself wrong (the token class absorbed a trailing period and jumped the sentence
boundary); it took a second pass to land. *(session history)*

So by the time ENG-270's first cut keyed membership on a following word, the shape had already been
shown to be fragile precisely because **a sentence split changes the words around a name**. The first
cut applied that same fragile idea to the opposite decision — dropping instead of adding — and got
the mirror failure.

There is also a repo precedent for the RIGHT move, which the first cut walked past *(session
history)*: when `factDiff:entities` was found to fire on a pure sentence split (a new
sentence-initial capital reads as a new entity), it was **demoted to non-gating rather than
deleted** — the signal kept being recorded, it just stopped gating. The first cut deleted; the
shipped fix demotes, holding the dropped names to a weaker presence rule. Same instinct, and it was
already written down.

One more piece of provenance worth carrying: these arms are wide **because** a 2026-08-07 review
(PR #542) found the fidelity gate fail-open in five places — letter-glued figures (`FY2026`),
sentence-initial attribution swaps, speaker-before-verb attribution swaps, blockquote rewording, and
figure transposition. Any narrowing of them has to be argued against that list, because that list is
the written rationale for their current width. *(session history)*

## The fix that worked: no lexicon at all

Both defects come from one mistake — **a lexicon of following-words cannot decide a name's role.**
The replacement does not try to. Two rules, neither of which needs to know the role:

### Rule 1 — the positional multiset carries only UNAMBIGUOUS roles

```ts
// judged-content.ts:179-181
const SOURCE_CUE = String.raw`[Aa]ccording to|[Rr]eported by|[Pp]er`
/** Ambiguous speech cues: they feed the PRESENCE guard only, never the positional multiset. */
const SPEECH_CUE = String.raw`[Ss]aid|[Ss]ays|[Tt]old`
```

`ATTRIBUTION_RE` (`judged-content.ts:183`) now builds from `SOURCE_CUE` plus the bracketed-label arm
(`[KITCO]`, with the `(?!\()` lookahead that keeps markdown anchor text out). `said X` / `told X`
leave the multiset. The speaker-before-verb arm `PRE_VERB_ATTRIBUTION_RE` (`judged-content.ts:205`)
keeps `<Name> said|says|told|reported|added|noted`, which is how the corpus actually attributes.

Note what falls out for free: **`told X` was always wrong.** In `Trump told Reuters that …` the name
is the LISTENER, not the speaker — the old cue arm credited Reuters with saying something it was
told. Pinned at `judged-content.test.ts:476`:

```ts
expect(judgedAttributions('Trump told Reuters that the deal would hold.')).not.toContain('reuters')
```

### Rule 2 — a presence guard on every other cue-touched name

`attributionCandidateNames` (`judged-content.ts:264`) collects every name any cue touches, whatever
its role. `nameAppearsIn` (`judged-content.ts:283`) asks only whether it still exists in the other
text — whitespace-normalized, case-insensitive, bounded by non-alphanumerics so `Israel` matches
inside `Israel's` (the name IS there) but not inside a longer word:

```ts
function nameAppearsIn(text: string, name: string): boolean {
  const haystack = text.replace(/\s+/g, ' ').toLowerCase()
  const needle = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^a-z0-9])${needle}(?:[^a-z0-9]|$)`).test(haystack)
}
```

Both rules land on one dimension (`judged-content.ts:334-338`):

```ts
const attributionsMoved =
  !sameList(a.attributions, b.attributions) ||
  attributionCandidateNames(after).some((n) => !nameAppearsIn(before, n)) ||
  attributionCandidateNames(before).some((n) => !nameAppearsIn(after, n))
if (attributionsMoved) moved.push('attributions')
```

### Why this shape works, and the durable rule

**A sentence split changes WHERE a name sits. It never changes WHETHER it is there.**

So the safe rule keys on the property the repair preserves — presence — instead of on a lexicon
describing the property the repair perturbs. `He said Netanyahu will …` and `…that Netanyahu will …`
differ in position, and `Netanyahu` is in both: quiet. `Erdogan` is in one: fires.

Generalized, and this is the part worth carrying to the next gate:

> **When you narrow a gate to remove false alarms, prove the narrowing did not remove detection.**
> A token dropped from a comparable set is compared by *nothing* — check what else in the system
> compares that dimension before you assume the drop is a downgrade rather than a deletion. And
> prefer a rule keyed on a property the legitimate edit **preserves** over a lexicon describing what
> the edited party **writes**, because the edited party controls the lexicon's input and you do not.

The same quotations fix carries the same shape: `QUOTE_BOUNDARY_PUNCTUATION` is
`/\s*[.,;:]\s*$/` (`judged-content.ts:101`) — **exactly one** mark, because a split moves exactly
one across the boundary. `?` and `!` are deliberately outside it: interrogative force is part of what
was said. And `MIN_QUOTATION_CHARS` (`judged-content.ts:104`) is applied **after** the fold
(`judged-content.ts:122-123`), so the punctuation the fold exists to ignore cannot decide
membership.

## Verification

`judged-content.test.ts` — the ENG-270 blocks are 24 `it()` cases (the file is 62 tests, all green).
The review round's own summary names 4 previously-captured false alarms quiet, 9 damage cases still
refused, and 3 pure splits quiet. (Its commit message calls that "21 cases now pass together" — the
three itemised groups sum to 16, so the total counts cases the breakdown does not enumerate. Repeated
here corrected rather than inherited.)

The 9 damage cases, each of which must still fire:

| damage | where |
|---|---|
| a word changed inside a quotation | `judged-content.test.ts:404` |
| a quoted question flattened to a statement | `:410` |
| a quoted exclamation flattened | `:418` |
| a quotation dropped | `:424` |
| an outlet swapped (`Reuters` → `Bloomberg`) | `:200` |
| an outlet dropped | `:371` |
| a speaker swapped (`Trump said` → `Biden said`) | `:365` |
| an inverted attribution swapped (`said Reuters` → `said CNBC`) | `:355` |
| a bracketed source label swapped (`[KITCO]` → `[CNBC]`) | `:209` |

Plus two of the twelve cases the review round added — the P0 and its mirror
(`judged-content.test.ts:443`, `describe('attributions: position may move, the noun may not (ENG-270 review)')`):

```ts
it('a NAME SWAPPED inside a reported clause still fires — the P0 the first cut opened', () => {
  // Mutation that kills this: delete the presence guard from judgedContentMoved.
  expect(judgedContentMoved(
    'President Trump told reporters good talks. He said Netanyahu will do what is asked.',
    'President Trump told reporters good talks. He said Erdogan will do what is asked.',
  )).toContain('attributions')
})

it('an inserted AUXILIARY is not a fidelity move — the false alarm the lexicon created', () => {
  // Mutation that kills this: reinstate a following-word lexicon that decides membership.
  expect(judgedContentMoved(
    'He said Reuters obtained the memo.', 'He said Reuters has obtained the memo.',
  )).toEqual([])
})
```

Seven mutations, each killing at least one test: delete the presence guard; reinstate a
following-word lexicon; restore the `+` quantifier on the quote fold; move the length floor into the
capture; pass `regressions` instead of `[...regressions]` to the observer; pass `null` instead of the
extracted candidate at the tail belt; drop the `raw.includes(open)` refusal in the marker parser.

Corpus evidence (`docs/analysis/2026-08-08-eng270-rejection-diagnosis.md`):

- The four replayed pieces: **3 of 12 trials repaired → 12 of 12**, rejections 18 → 2, $0.58.
- Acceptance on 30 real articles, $10.31: repaired **24 (83%) → 27 (93%)**; rejection reasons 10 → 4;
  `attributions` 5 → 1, `quotations` 1 → 0, `unparseable` 1 → 0.
- Read with the doc's own caveats: it is not a paired-BODY comparison (the runner regenerates each
  piece, visible in 256 vs 222 violations before), so the honest unit is the distribution. What
  actually pins "the gate was not weakened" is the damage fixtures, not the corpus.

`CONSTRAINT_ENFORCEMENT_VERSION` moved to `3` (`enforce-constraints.ts:172`, pinned at
`claim-check-parity.test.ts:350`), which correctly tripped the ENG-268 tripwire: a change to when the
loop ships an edit owes a claim-check re-measurement. That debt was disclosed at the test rather than
argued away — and then **paid** two commits later. The re-measurement was pre-registered before the
first judge call and returned **0 of 9 paired bodies moved**, 9 of 9 within one trial
(`docs/analysis/2026-08-09-eng270-claim-check-remeasurement.md`); the tripwire's comment at
`claim-check-parity.test.ts:330-333` now records it as paid.

## The second half of the learning: two of the mutation tests were themselves weak

Two mutations **survived** the first attempt at proving them, and both tests had to be rewritten. The
common cause is worth more than either instance.

### A mutation that cannot bite because the path already does the right thing

The claim: `onRejected` must receive a **copy** of the reasons array, or an observer that sorts or
edits what it receives rewrites the record the pipeline is about to persist
(`enforce-constraints.ts:1112`, `input.onRejected?.(pass, candidate, [...reasons], raw)`).

The first version of the test drove a **parse failure**. But the parse path goes through `fail()`,
which constructs two separate array literals — `rejectedReasons: [reason]` at
`enforce-constraints.ts:1129` and `observeRejection(candidate, [reason], raw)` at `:1133`. The record
and the observer never held the same instance there, so removing the spread changed nothing and the
mutation survived a passing test.

Only the **furniture-rejection** path shares the instance: `regressions` is built at
`enforce-constraints.ts:1179`, stored as `rejectedReasons: regressions` at `:1213`, and handed to
`observeRejection(candidate, regressions, …)` at `:1217`. The rewritten test
(`enforce-constraints.test.ts:1415`) forces that path with a planted figure change and then has the
observer try to tamper:

```ts
const damaged = FIXED.replace('3.00%', '9.99%')
const result = await enforce(
  { onRejected: (_p, _candidate, reasons) => { (reasons as string[]).length = 0
                                               (reasons as string[]).push('tampered') } },
  model([asBody(damaged)]).fn,
)
expect(result.record.passes[0]!.rejectedReasons).toContain('figures')
expect(result.record.passes[0]!.rejectedReasons).not.toContain('tampered')
```

### A mutation that cannot bite because it is behaviourally equivalent to the code

The claim: the quotation length floor must be applied **after** the fold, not in the capture. The
mutation the test named was "apply the floor in the capture (`[^"]{4,}`) instead of after". Run all
three formulations against the fixture `He wrote "yes" …` vs `He wrote "yes." …`:

| formulation | result on the fixture |
|---|---|
| shipped: capture `+`, floor after the fold | quiet (`[]` vs `[]`) |
| mutant as named: floor in the capture **and** after the fold | quiet (`[]` vs `[]`) — **indistinguishable** |
| the real pre-fix code: floor in the capture **only** | fires (`[]` vs `["yes"]`) |

Keeping the post-fold floor while adding a capture floor is a no-op: `yes.` is captured, folds to
`yes`, and the post-fold check drops it anyway. The test could never have failed against that mutant.
Only mutating to the genuine pre-fix formulation — capture floor, no post-fold floor — distinguishes
anything.

### The rule

> **A mutation that does not change behaviour proves nothing.** Before crediting a test with pinning
> a guard, confirm the mutant actually differs from the code under test on the fixture you run —
> and that the fixture drives the code path where the guard lives, not a sibling path that already
> satisfies the invariant for unrelated reasons.

The first version of each test was green, named a plausible mutation, and asserted the right thing.
Greenness, a named mutation, and a correct assertion are three properties that together still do not
add up to a non-vacuous test.

## Where this shipped

PR **#549**, merged to `main` as the squash commit `a97c0939`. The review-round fix this learning is
about — the P0, the mirror false alarm, the ellipsis, the floor, and both rewritten mutation tests —
is inside that same PR, as its commit *"the narrowing had opened a hole of its own"*.

Cite the PR, not that commit's SHA: the branch was squashed at merge, so its commits sit on no
`main` ancestry path. They still *resolve* while `origin/andreteow01/eng-270-…` survives — but that
is a branch that may be deleted at any time, which is exactly why the PR number is the durable
citation. The one place a branch SHA appears below is the probe table, where it names the revision a
measurement was taken against and nothing else.

Related:

- [`a-gate-that-refuses-the-repair-it-licenses.md`](./a-gate-that-refuses-the-repair-it-licenses.md)
  — the **predecessor**: the diagnosis that motivated this narrowing (measure a gate's refusals
  before believing its reason codes; over-reporting is not harmless when the repair is what perturbs
  the guard; a refusal you cannot re-read is a refusal you cannot diagnose). This doc is its sequel.
- [`a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`](../conventions/a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md)
  — the same failure mode one layer out, in a measurement harness rather than a shipping gate. Its
  Guidance §3 is literally "an empty set compares equal to an empty set", which is what the P0 here
  is; its `applies_when` carries the *widening* direction, and this learning is the narrowing mirror.
- [`a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md`](../conventions/a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md)
  — the other unpinned-dimension failure on this same gate: the rewriter moved the comparison window
  rather than the prose.
- [`a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md`](../conventions/a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md)
  — the one-direction-evidence asymmetry. ENG-270's first cut was justified entirely by
  false-alarm evidence, which says nothing about what the narrowing costs in the other direction.

## Checklist for the next narrowing

1. **Name what still compares the dimension you are narrowing.** If the answer is "nothing", you
   deleted detection. `entitySignal` being present but non-gating is not an answer.
2. **Reproduce both directions by execution against the prior revision.** `main` returns X, my branch
   returns Y, for the fail-open probe AND for a fresh-false-alarm probe. Reasoning about a regex is
   not evidence about a regex.
3. **Ask who controls the input your predicate reads.** If the party being gated writes the token
   your membership test keys on, the test is not a property of the text — it is an affordance.
4. **Prefer a rule keyed on what the legitimate edit preserves.** Presence over position; magnitude
   over spelling; the invariant, not the variance.
5. **Pin the narrowing with damage fixtures, not with a corpus number.** A corpus that regenerates
   its inputs cannot tell a weakened gate from regeneration noise; a fixture that fails when the
   narrowing widens by one character can.
6. **Verify each mutation actually differs from the shipped code on the fixture you run.**
