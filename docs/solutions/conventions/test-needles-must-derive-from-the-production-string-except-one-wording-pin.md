---
title: "A test needle spelled twice can go stale; a needle imported cannot — and negative assertions go stale silently"
date: "2026-08-06"
category: "conventions"
module: "src/lib/lens/writer-constraints.ts, __tests__/lib/lens/writer-constraints.test.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "a test asserts on a literal string that production code also spells (a heading, a prompt marker, a sentinel, an error message)"
  - "renaming a user-visible or prompt-visible string that tests search for"
  - "writing an ordering guard with indexOf, or any assertion built on index arithmetic"
  - "writing a negative assertion such as not.toContain or not.toMatch against a literal needle"
  - "the exact wording of a string is load-bearing because a measurement or experiment tested that wording"
  - "the needle is produced by an LLM under a prompt — the prompt names one spelling and the model returns a family"
tags:
  - "vacuous-guard"
  - "test-needle"
  - "string-rename"
  - "negative-assertion"
  - "single-source-of-truth"
  - "mutation-testing"
  - "silent-failure"
  - "vitest"
related_components:
  - "src/lib/lens/writer-constraints.ts"
  - "__tests__/lib/lens/writer-constraints.test.ts"
  - "PR #526"
  - "src/components/clients/WriterConstraintsCard.tsx — PR #624, the convention cited by slug in production code"
  - "__tests__/components/clients/WriterConstraintsCard.test.tsx — the derived-negative usages, and the Rule 6 misapplication"
---

# A test needle spelled twice can go stale; a needle imported cannot — and negative assertions go stale silently

> **Verification basis.** Everything below was read from the merged tree: `main` at commit
> `481cc458`, the squash-merge of **PR #526**, merged 2026-08-06. The before-state comes from the
> pre-squash branch `feat/eng242-writer-constraints-block`, whose commits remain reachable. Line
> numbers cite the merged files, which are **not present on every branch** — read them with
> `git show 481cc458:<path>`. Where an in-tree comment's own arithmetic did not reconcile with what
> was measured, this doc says so rather than repeating it — see
> [What the in-tree narrative gets wrong](#what-the-in-tree-narrative-gets-wrong).
>
> On `main` today (2026-08-21) the two most-cited lines have moved a second time — PR #624
> (ENG-317) pushed them down: `CONSTRAINTS_HEADING` is at
> `src/lib/lens/writer-constraints.ts:645-646`, and `CONFIRMED_HEADING` — added post-basis by
> PR #529 — at `:595`. The `__tests__/lib/lens/writer-constraints.test.ts:284` cite in Rule 4 is
> deliberately *not* basis-pinned; it describes the post-basis tree and still resolves on `main`
> unchanged. **Prefer the symbol name to the line number** — these two have moved twice in fifteen
> days, and that churn is itself the doc's thesis about hand-written references.

## Context

`src/lib/lens/writer-constraints.ts` builds the house-style block that sits above a client's lens
prose in the writer prompt. The block opens with a heading, and that heading is the string the test
suite uses as its needle: is the block present, is it absent, does it come before the prose.

Until PR #526's final commit the heading was a **local** `const` inside `renderConstraintsBlock`,
and the test suite spelled it out by hand:

```ts
const heading = '### STRUCTURED CONSTRAINTS (hard limits for this publication)'
```

The test file re-spelled it in **six** places. Counting the production `const` itself, the same
string was written by hand seven times across the two files, with nothing tying any copy to any
other.

A later commit renamed it:

```diff
-  const heading = '### STRUCTURED CONSTRAINTS (hard limits for this publication)'
+  const heading = '### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)'
```

The same commit find-and-replaced five of the six test needles. It missed one — the ordering guard:

```ts
expect(out.indexOf('STRUCTURED CONSTRAINTS')).toBeLessThan(out.indexOf('## Tone & Style'))
```

`indexOf` on a string that no longer exists returns `-1`, and `-1` is less than every index a found
string can occupy. The assertion did not fail. It became a tautology.

The very next commit happened to patch *that line* — updated needle plus a found-at-all assertion —
and treated it as a one-off. That is the part worth holding. The find-and-replace had updated three
sibling `.not.toContain` guards correctly, so they were not stale *at that moment*; they were the
same construction, one rename away from meaning nothing, and nothing about a green suite
distinguishes the two states. Fixing the instance left the class untouched for three more commits,
until someone asked whether the file held more of the same and proved by mutation that it did.

While it lasted, the suite was green and the ordering guard for the block's position in a
**production LLM prompt** had stopped being a guard.

## Guidance

**Rule 1 — a needle spelled twice can go stale; a needle imported cannot.** Export the string from
the module that owns it and import it into the test. This does not make the rename get *caught*; it
makes the failure mode stop existing (at the basis commit, `src/lib/lens/writer-constraints.ts:412`; on
`main` at 2026-09-07 the export is at `:694-695` and its consumer at `:715`):

```ts
export const CONSTRAINTS_HEADING =
  '### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)'

export function renderConstraintsBlock(c: DerivedConstraints): string {
  const heading = CONSTRAINTS_HEADING
```

On `main` the consumer is now a two-arm ternary — `renderConstraintsBlock(resolved:
ResolvedWriterConstraints)` selecting `resolved.provenance === 'confirmed' ? CONFIRMED_HEADING :
CONSTRAINTS_HEADING` (`:644`, `:715`). That is the rule holding under growth, not drifting from it:
when a second load-bearing heading arrived it got its own export, not a second hand-spelling.

**Rule 2 — know which of your assertions shout and which of them smile.** This is the asymmetry
that makes a rename dangerous. Sort your assertions on a literal by what a *stale* needle does:

| Form | Stale needle behaves as | Failure mode |
|---|---|---|
| `expect(x).toBe(BLOCK)` (whole-value pin) | mismatch | **loud** |
| `expect(x).toContain(needle)` | not found → fail | **loud** |
| `expect(x).not.toContain(needle)` | not found → *pass* | **silent** |
| `expect(x.indexOf(needle)).toBeLessThan(n)` | `-1 < n` → *pass* | **silent** |
| `expect(x).not.toMatch(re)` | no match → *pass* | **silent** |
| `expect(screen.queryByText(needle)).toBeNull()` (RTL) | not rendered → *pass* | **silent** |

Of the six test-side needles at the rename, exactly **two** would have failed loudly if missed. The
other four — three `.not.toContain` and the `indexOf` — would all have passed silently.
Find-and-replace is indiscriminate, so it happened to update three of the silent ones; the one it
skipped was silent too, so nothing shouted. **The loud assertions are not what protected the
rename — a text editor was, and it missed once.**

**Rule 3 — a bare index comparison is not a guard until it asserts found-at-all.** `indexOf`
returning `-1` is an *absence* signal being fed into an *ordering* comparison. Assert presence
first, on its own line, with a message:

```ts
const at = out.indexOf(CONSTRAINTS_HEADING)
expect(at, 'the block is not in the output at all').toBeGreaterThanOrEqual(0)
expect(at).toBeLessThan(out.indexOf('## Tone & Style'))
```

**Rule 4 — the counter-risk: if *every* needle derives from the source, a rename passes the whole
suite.** Deriving needles removes staleness by removing the suite's independent knowledge of the
string. When the wording itself is load-bearing, that independent knowledge is the thing you
actually wanted. Here the heading's wording came from a measurement arm — it is not cosmetic — so
exactly **one** test keeps the literal, deliberately, and says why. Reproduced verbatim **as of the
basis commit `481cc458`**; PR #529 (`c14cef65`) later added a second load-bearing heading,
`CONFIRMED_HEADING`, and that same test now pins both — `it('both headings are the MEASURED wording,
byte-for-byte', …)`. The shape is unchanged: one deliberate literal *per load-bearing wording*,
everything else derived. Reproduced below including the off-by-one it contains — see
[What the in-tree narrative gets wrong](#what-the-in-tree-narrative-gets-wrong):

```ts
it('the heading is the MEASURED wording, byte-for-byte', () => {
  // The ONE place this file spells the heading out, and it is deliberate.
  //
  // Every other needle now imports CONSTRAINTS_HEADING, because a re-spelled needle goes stale on
  // a rename: that is how the ordering guard's `indexOf` became `-1 < 232`, and how three
  // `.not.toContain` guards came to hold no matter what was emitted. Deriving them fixes that.
  //
  // But deriving them ALL would mean a rename sails through the whole suite — and the wording is
  // load-bearing, not cosmetic. It is arm C/D's, the only measured wording that is also TRUE of a
  // house value. So the literal lives here, once. Changing the heading must come to this line and
  // argue with this comment, instead of quietly passing 61 tests.
  expect(CONSTRAINTS_HEADING).toBe(
    '### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)',
  )
})
```

One nuance the phrase "exactly one literal" flattens: one literal spelling of the **whole heading**
survives, but hand-spelled *fragments* of it remain as live needles elsewhere in the suite — the
phrase "apply to every publication". At the basis commit there were two, both positive `toContain`,
so they were loud. **That is no longer true.** The suite now spells that fragment at four sites, and
one of them is a negative: `__tests__/lib/lens/writer-constraints.test.ts:284`,
`expect(block).not.toContain('apply to every publication')`. By Rule 2's own table that assertion is
**silent** — a rename that drops the phrase makes it hold for every possible output. The class this
paragraph once declared closed is open again, on a fragment, which is exactly how fragments defeat a
derived needle. Fragments of a derived needle are needles too, and the pre-commit grep in
[Example 5](#5-the-pre-commit-grep) has to be run on fragments, not just whole needles.

The shape to copy: **N-1 needles derived, one deliberate literal per load-bearing wording, and each
literal carries a comment naming what it pins.** A rename then produces exactly one failure, in the one place where a human
has to argue with the reason the wording was chosen.

This refines — it does not duplicate —
[deriving from a constant proves provenance, not truth](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md),
whose rule is "import the fact; never transcribe it." That doc warns that deriving a fact from a
constant proves only *where the text came from*, never that it is *true*. This is the mirror-image
caution on the same technique: derivation also erases the suite's ability to notice the text
changing at all, so one deliberate un-derived pin has to survive. The two rules are jointly
satisfiable only at "derive everywhere, pin once."

**Rule 5 — verification must be discriminating, not confirmatory.** After the fix, renaming the
heading and re-running proves nothing: behaviour is unchanged, so the tests *should* still pass.
Green there is the expected result of a correct suite and a vacuous one alike. See
[Example 4](#4-the-mutation-that-actually-discriminates).

**Rule 6 — a negative assertion is never the wording pin.** Rule 4's one deliberate literal is a
*positive* whole-value pin (`expect(X).toBe(literal)`) and its entire job is to go **red** when the
wording moves. A negative literal is the inverse: it can never go red, so it cannot be the thing
that makes a rename argue with a human. If a sentence must never come back, pin the **replacement**
copy positively — deleting the replacement is then what fails — and keep the negative as a cheap
second line, derived wherever the string still exists to derive from. PR #624 got this backwards;
see [Example 6](#6-the-rule-applied--and-the-hole-it-left-pr-624).

## Why This Matters

**The suite was green while the thing under test was unguarded.** The ordering guard covers where a
constraints block sits inside a live LLM prompt, and position is load-bearing — the module records
that the measurement placed the block at the head of the lens section and that is the only position
it has evidence for. With the needle stale, the guard passed with the block emitted *after* the
prose. Computed against the shipped block and the real fixture:

```
block-first output:  indexOf('### STRUCTURED CONSTRAINTS') = -1, indexOf('## Tone & Style') = 233
                     -1 < 233  ->  true
inverted output:     indexOf('### STRUCTURED CONSTRAINTS') = -1, indexOf('## Tone & Style') = 1
                     -1 < 1    ->  true
```

There is no output the stale assertion rejects.

**Patching the instance bought one round; patching the pattern ended it.** The `indexOf` was found
and fixed one commit later, as a line-level defect. What no one asked for three further commits was
whether the *file* held more of the same construction — and it held three, each of which a rename
would empty. Only a commit that went looking for the class found them, and only a mutation proved
they were reachable. A line-level fix to a silent guard is the least informative kind of green: it
removes the one instance you can see, and tells you nothing about the ones you cannot.

**Nothing in the class self-reports.** A `.not.toContain('OLD SPELLING')` is unfalsifiable after a
rename: the needle is absent from every possible output, so the assertion holds whether or not a
block was emitted, and holds whether the module is correct, broken, or deleted. It does not decay
into a *weaker* test; it decays into no test, and reports the same green either way.

**This is a time-dependent vacuity, which is what makes it new.** The repo's existing census of test
vacuity enumerates mechanisms that are all present *the moment the test is written* — those guards
were never able to fail. This one was genuinely non-vacuous when written and went vacuous later,
from an edit in a **different file**. It is also the exact inverse of that census's first mechanism:
there, a needle that matches too much (the import rather than the call); here, a needle that matches
nothing at all.

## When to Apply

- **Whenever a test asserts on a string literal that production also spells.** Headings, prompt
  markers, sentinels, error codes, log prefixes, CSS class names, feature-flag keys. If the suite
  and the module each spell it, they are two sources of truth for one fact.
- **Whenever you rename such a string.** Before committing, grep the *old* spelling across
  `__tests__/` — zero hits is the goal, and a surviving hit inside `.not.`, `indexOf`, `not.toMatch`
  or `lastIndexOf` is a live silent failure. Do this even when the suite is green; green is exactly
  what this class produces.
- **Whenever you write a negative assertion on a literal.** Ask what makes the needle absent. If
  "someone renamed it" is a valid answer, the assertion is not pinned to behaviour.
- **Whenever you write index arithmetic.** Assert found-at-all first, separately.
- **Whenever a string's exact wording is load-bearing** — from a measurement, an A/B arm, a
  compliance requirement, or a vendor contract. Derive every needle except one, and make that one
  say why it exists.
- **When reviewing a rename diff.** The question is not "did the tests pass" — they will. It is
  "which assertions on this needle *would not have* failed if you had missed one, and did you check
  those by hand."

Does **not** apply where the test deliberately asserts a *foreign* string the module must never emit
(a vendor's error text, a forbidden token). There the literal is the point, and importing it from
production would be backwards.

**Applies with an added clause where the producer is an LLM: derive the asked wording, then enumerate
the emitted ones.** A prompt-named sentinel is spelled by production code, so Rule 1 reaches it — and
Rule 1 is still the highest-value assertion here, because deriving the needle from the prompt is the
only thing that goes red when someone edits the *prompt*. But a model is not a parser: the prompt names
one spelling and the model returns a family, so derivation alone tests the one spelling the guard was
never going to miss. ENG-568 is the instance. `src/lib/ai/youtube-prompts.ts` asks the model to write
`(no spoken words)`; the shipped guard test
(`src/lib/ai/__tests__/read-operator-url-video.test.ts:62-74`) pins four spellings, of which exactly
one is derivable — `No spoken words.`, `(No speech)` and `There is no audible speech in this video` are
spelled by no module in this repo — plus one negative case so a later widening has something to argue
with. Those three are not surplus hand-spellings for Rule 4's budget to trim; they are what the
producer actually emits. Rule 4's "one deliberate literal" governs strings this repo *owns*. See
[An empty-string guard never fires when the prompt tells the model to report absence in words](../logic-errors/an-empty-string-guard-never-fires-when-the-prompt-tells-the-model-to-say-it-in-words.md).

## Examples

### 1. The failure, exactly as it stood

```ts
// production
const heading = '### STRUCTURED CONSTRAINTS (hard limits for this publication)'

// test — the needle that was not updated
expect(out.indexOf('STRUCTURED CONSTRAINTS')).toBeLessThan(out.indexOf('## Tone & Style'))
```

The rename changed the first line and not the second.

### 2. Before / after on the needles that fail silently

```diff
-    expect(buildLensPromptBlock(reconstructed)).not.toContain('HOUSE STYLE CONSTRAINTS')
+    expect(buildLensPromptBlock(reconstructed)).not.toContain(CONSTRAINTS_HEADING)
-    expect(out).not.toContain('HOUSE STYLE CONSTRAINTS')
+    expect(out).not.toContain(CONSTRAINTS_HEADING)
-    const at = out.indexOf('HOUSE STYLE CONSTRAINTS')
+    const at = out.indexOf(CONSTRAINTS_HEADING)
```

Shown above, in order: two of the three `.not.toContain` guards (an all-placeholder reconstruction
gets no block; the no-lens sentinel gets no block), then the `indexOf` ordering guard. The full
conversion also moved the third negative, the positive twin that a heading-only lens *does* get a
block, the whole-block equality pin, and the import — every needle in the file.

### 3. The one deliberate literal

Quoted in full under [Rule 4](#guidance). The load-bearing detail is that the comment states the
tension out loud — "deriving them ALL would mean a rename sails through the whole suite" — so the
next person to touch the heading has to answer it rather than rediscover it.

### 4. The mutation that actually discriminates

The tempting check after the fix is "rename the heading and re-run." That is **confirmatory**: the
fix changed no behaviour, so a correct suite passes and a vacuous one passes too. The mutation must
make the module do the wrong thing *and* be spelled differently, so only a live needle can notice.

The suppression branch is the lever — `buildLensPromptBlock` refuses to emit a block for a lens that
states no guidance:

```ts
if (statesNoGuidance(lensText)) return lensText
```

So the discriminating mutation is:

> rename `CONSTRAINTS_HEADING` **and** disable the `statesNoGuidance` early return, so a block is
> emitted where the tests require none.

- **Pre-fix** (needle hand-spelled, now stale): all three `.not.toContain` **pass** — the old
  spelling appears in no output regardless of what was emitted. Green on broken code.
- **Post-fix** (needle imported): all three **fail** — the needle tracked the rename, and the block
  is present in output that must not contain it.

This was run on the branch before merge, with all three killed. A mutation whose *application* is
not proven is not evidence: prove it by comparing file content before and after, never by `git
diff`, which reports a no-op as applied whenever the tree is already dirty.

### 5. The pre-commit grep

```bash
# after renaming a needle, from the repo root — expect zero hits, UNLESS the old spelling has
# since been revived elsewhere. It has here: `### STRUCTURED CONSTRAINTS` came back in PR #529 as
# the prefix of CONFIRMED_HEADING (src/lib/lens/writer-constraints.ts:595), so a hit count of zero
# is no longer the test for this particular string — read each hit and decide which heading it means.
grep -rn 'OLD SPELLING' __tests__/ src/

# the higher-value one: enumerate assertions that cannot tell you when they stop working
grep -rnE "not\.toContain\('|not\.toMatch\(|indexOf\('" __tests__/

# React Testing Library spells the same silent form differently, and the grep above finds NONE of
# it. The card suite alone holds 19 `.toBeNull()` assertions, 11 of them on a `queryBy*` result; only 8 match the regex above.
grep -rnE "queryBy(Text|Role|LabelText|TestId)\(.*\)\)\.toBeNull\(\)" __tests__/ src/
```

### 6. The rule applied — and the hole it left (PR #624)

PR #624 (ENG-317) is this convention working. It is cited **by slug, in shipped production code**,
`src/components/clients/WriterConstraintsCard.tsx:158-161`:

> A negative assertion that re-spells the sentence rots silently: the copy changes, the test still
> asserts the absence of a string nothing renders any more, and it stays green while the label leaks
> onto every edited target. `test-needles-must-derive-from-the-production-string` is the convention;
> this is the export it needs.

Two copy constants were exported for the suite — `articleTargetProvenanceLabel()` and
`BAND_ARMING_CONSEQUENCE` — and imported by
`__tests__/components/clients/WriterConstraintsCard.test.tsx`. The best use is Rule 1 applied to
Rule 2's *silent* row, which is where it pays most:

```ts
expect(screen.queryByText(new RegExp(articleTargetProvenanceLabel(SEED), 'i'))).toBeNull()
```

A **derived negative**: the copy can be reworded and the assertion still means what it says.

**The hole, in the same suite** — a hand-spelled negative claiming this doc's licence:

```ts
// ENG-317 R7 — the blanket "nothing is blocked from publishing" claim was REMOVED, not
// softened: ... This is the one wording pin the convention allows, and it is
// negative on purpose — if the sentence comes back, the card is lying beside the band tick.
expect(screen.queryByText(/nothing is blocked from publishing/i)).toBeNull()
```

Three things are wrong with calling that the pin. It can never fail, so it is not a pin (Rule 6).
The needle is still spelled twice — the removed sentence survives verbatim in a production comment
in `WriterConstraintsCard.tsx` — so the two-sources-of-truth shape is intact, with a comment as one
of the sources. And it is satisfied by any reinstatement that changes a word: "we don't block
anything from publishing" passes it. The loud version pins the *replacement* copy positively, and
keeps the negative only as a cheap second line.

## What the in-tree narrative gets wrong

Recorded because this doc is about hand-written claims drifting from what they describe, and the
comments narrating this very bug are themselves hand-written. All three were found by re-deriving
them from the merged tree:

1. **"the suite wrote the string out by hand in seven places"** — the *suite* had six. Seven is the
   count across suite **plus** the production `const heading`.
2. **"converted five `toContain` assertions, which fail loudly"** — five needles were converted, but
   only two of them fail loudly. Three were `.not.toContain`, which fail *silently*; they were
   updated by find-and-replace, not caught by a red test. The sentence's implied reassurance is
   backwards.
3. **"`-1 < 232`"** — 232 is the block prefix's *length*; `## Tone & Style` therefore sits at index
   **233**, so the comparison is `-1 < 233`. Off by one; the tautology is identical either way.

None of these change the lesson. All three are the same species as the bug: a number or a count
written by hand next to the thing it describes, with nothing keeping the two in step.

## Related Lessons

- [Vacuous guards: a structural grep matches the import, and a guard with no test is invisible to the negative control](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the repo's canonical vacuity census. This learning is a further mechanism and the inverse of its
  first: a needle that matches nothing rather than one that matches too much. Note that the census
  presents its mechanisms as a closed count and presents its two detection sweeps as jointly
  sufficient; neither sweep catches this, because at rename time the stale needle is not in the diff
  and the test file is never opened.
- [Deriving from a constant proves provenance, not truth](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)
  — the direct counterweight to Rule 1, reconciled by Rule 4's single pin.
- [A mutation probe must vouch for the tree it measured and the test that caught it](a-mutation-probe-must-vouch-for-the-tree-it-measured.md)
  — the driver-side companion to Rule 5. Example 4's warning that `git diff` reports a no-op as
  applied on a dirty tree is one instance of its rule; it also covers restoring from a copy rather
  than `git checkout --`, and deciding RED by the failing test's *name* rather than the exit code.
- [A gate proven non-vacuous by mutation testing can still be vacuous](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — nearest neighbour on the assertion side; its "mutation coverage is evidence of non-vacuity,
  never of completeness" predicts this failure without naming it. Its four mechanisms are all
  write-time; this is the drift-over-time shape.
- [A never-throwing catch turns a fail-loud guard back into a silent failure](a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md)
  — the same loud→silent conversion, one layer down.
- [Grok search model deprecation: centralize the constant](../integration-issues/grok-search-model-deprecation-centralize-constant.md)
  — the same "one string, N hand-spellings" root shape on the **production** side, with the same
  remedy. Evidence the repo already learned this for prod code and had not yet applied it to test
  needles.
- [Reviewing fix commits finds defects the fixer introduced](../workflow-issues/reviewing-fix-commits-finds-defects-the-fixer-introduced.md)
  — its note that replacing a negative assertion is a silent deletion is the closest existing
  statement that negatives are uniquely unsafe. This adds a second, independent reason: they also
  degrade to silent green under needle drift, without anyone editing the test.
