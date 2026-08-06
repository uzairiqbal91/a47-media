---
title: "A guard that documents only its false-positive classes reads as complete in the direction that matters"
date: "2026-08-04"
category: "conventions"
module: "src/lib/content/fact-diff.ts, src/app/api/content-feed/[id]/rewrite-selection/route.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "documenting or reviewing a guard's known-limitations section in a module header or comment"
  - "justifying a threshold, tie-break, or heuristic by naming what it costs in only one direction (e.g. 'this only costs a flaggable false positive')"
  - "declaring an ambiguity 'unresolvable from the input alone' — check whether an upstream parser or library has already computed a discriminator that resolves it"
  - "adding a second corroborating signal to a structural heuristic that previously relied on a single count or threshold"
  - "closing a normalisation or extraction miss in one comparator, when other modules extract the same tokens from the same corpus"
  - "scoping review effort on a gate whose two directions are asymmetric — one blocking, one merely reported"
tags:
  - "fact-diff"
  - "guard-completeness"
  - "false-negative"
  - "known-limitations"
  - "eng-227"
  - "markdown-parser"
  - "gate-documentation"
symptoms:
  - "a module's KNOWN LIMITATIONS header lists three false-positive classes and zero false-negative classes, reading as complete in the only direction that was documented"
  - "'The change was -5%.' rewritten to 'The change was 5%.' reports invented=[] dropped=[] — a sign flip on a financial figure passes as no change at all"
  - "a two-item ordered list of years is corroborated as list structure by item count alone, so both years are stripped as markdown structure before comparison"
  - "a URL-stripping regex runs to the next whitespace and consumes an HTML anchor's closing quote and visible label"
  - "'The report covers Q3.' rewritten to 'The report covers 3.' compares equal because the key folds ordinal and cardinal forms with no semantic-kind check"
root_cause: "logic_error"
resolution_type: "code_fix"
---

# A guard that declares only its false positives reads as complete in the direction that matters

## Context

ENG-227 (PR #498) added a fact-preservation gate: `factDiff(before, after)` in `src/lib/content/fact-diff.ts` compares a text transform's input against its output and reports what changed factually. One caller gates on it — `src/app/api/content-feed/[id]/rewrite-selection/route.ts:195-197` refuses a rewrite when `report.inventedNumbers` is non-empty and the operator has not acknowledged.

The module header was unusually careful for a first cut. It explained what the check can and cannot see, why comparison is normalized rather than literal, and then declared a block titled **KNOWN FALSE-POSITIVE CLASSES — declared limits, not defects to fix here**: non-English scale words, idiomatic cardinals, whitespace word counting. Three entries, each with its rationale, two of the three naming an operator escape hatch.

It declared no false-negative classes at all.

That asymmetry is the whole learning. A reader who reaches a block labelled "declared limits" and finds only over-eagerness in it will reasonably conclude the under-eager direction — the invented-figure direction the route actually gates on — was complete. A later review pass found five real false negatives, each reproduced by running the module rather than by reading it.

**These are the results as the module reported them before the correction.** Three were then fixed and two remain, declared; per-case status is given below.

| before → after | reported |
|---|---|
| `The change was -5%.` → `The change was 5%.` | `invented=[] dropped=[]` |
| `A loss of -RM3.1bn.` → `A gain of RM3.1bn.` | `invented=[] dropped=[]` |
| `Takaful had a strong run.` → `2025. A record year.\n2026. Growth continued.` | `invented=[]` |
| `See the source.` → `See <a href="https://example.com/source">2025</a>.` | `invented=[]` |
| `The report covers Q3.` → `The report covers 3.` | `invented=[]` |

Controls in the same probe confirmed the gate was working normally — `Revenue grew sharply.` → `Revenue grew 42% to RM3.06 billion.` correctly reported both figures as invented, and a magnitude change reported both directions. These were blind spots in a functioning gate, not a broken harness.

The sign case is the sharpest. A loss becoming a gain is about the largest single-character fact change financial copy can carry, and the gate reported **nothing at all** — not invented, and not even dropped, because both sides folded to the same normalized key. The correction landed as a later commit on the same branch and merged with PR #498; it is pinned now at `src/lib/content/fact-diff.test.ts:340-370`.

### Why the asymmetry happened — what the record shows (session history)

This is the part worth carrying, because the obvious explanation — haste — is not what the record shows. The record does not show the false-negative direction being considered and set aside; it shows a gate whose **design** is asymmetric by intent, and documentation that inherited that shape.

The ENG-227 brainstorm settled early that *only the invented direction is worth blocking on; the rest is reported* — a rule pinned into `CONCEPTS.md`'s "Fact diff" entry. Invented figures hard-refuse; dropped figures and entity drift are recorded and never enforced. Two full doc-review rounds ran over the plan, with seven reviewers then three, and **essentially all of that scrutiny went at false positives** — `"50 per cent"` → `"50%"`, `"RM3.06 billion"` → `"RM3.06bn"`, `"twenty-five per cent"` → `"25%"`, and the markdown-ordinal cases. Each was caught and fixed. (session history)

That is a rational allocation of attention, and it is exactly the trap:

- A **false positive is felt.** It refuses a rewrite, the operator hits a dead end, and the design deliberately gave that path no calibration and no automatic escape. Someone experiences every one of them.
- A **false negative is felt by nobody.** An empty `inventedNumbers` array is what a clean pass looks like too. Nothing downstream reports it.

Review effort follows the direction that produces complaints. So does documentation. The forcing function was one-sided, and the "declared limits" block came out one-sided with it — and the record contains no point at which a false negative was put in front of a reviewer.

A second, reinforcing decision: fact-diff was scoped as *early warning, not the enforcing gate*, with the publish-time claim check (ENG-171) as the real backstop against sources. Under that framing a miss here is an accepted residual risk covered elsewhere in the stack. That is defensible as architecture and still leaves the header making a completeness claim the module could not support. (session history)

## Guidance

**Enumerate a guard's blind spots in both directions, and put the false negatives where a reader will hit them.**

Concretely, when you write or review a guard:

1. **Write two blocks, not one.** If you declare limits at all, declare over-eagerness (false positives) *and* under-eagerness (false negatives) as separate, labelled lists. A single block covering one direction is an unintentional completeness claim about the other. The current header does this at `src/lib/content/fact-diff.ts:30-45` (false positives, four entries) and `:47-69` (false negatives, entries A–E), and the second block names the failure mode it exists to prevent: *"The list above could be read as saying the invented direction is COMPLETE and only over-eager; it is not, and a gate whose misses are undocumented is the shape that gets over-trusted."*

2. **When a gate's directions are asymmetric by design, budget review effort against that asymmetry rather than with it.** The blocking direction recruits attention on its own — every false positive arrives as a complaint. The reported-only direction recruits none. If you do nothing, effort concentrates where the feedback is, which is not where the silence is. Spend a deliberate pass hunting misses precisely because nothing else will.

3. **For each declared limit, state which direction it fails in.** "This is a known limitation" is not enough information to act on. "This is a false positive with an operator override" and "this is a silent miss that no downstream signal will surface" call for different responses from a reader.

4. **Pin every declared limit with a test.** A limit that lives only in a comment drifts silently in both directions — it can quietly stop being true (good, but now the comment lies) or quietly get worse. The false-negative half matters more, because *nothing else in the suite would notice*: a miss produces an empty array, which is what a clean pass produces too. `src/lib/content/fact-diff.test.ts:372-410` is the pinning block, and its docstring makes the point: each declared limit is pinned "precisely so a later change to it is a decision rather than an accident."

5. **Audit any sentence of the form "this costs only X."** That phrasing almost always names a false positive, because false positives are the ones you can see. Ask what the same code path does in the direction you cannot see. Sub-lesson 1.

6. **Before writing "unresolvable from the input," check what your parser already computed.** Sub-lesson 2.

7. **The remedy for an undeclared limit is often a declaration plus a test, not a code change.** Of the five misses above, two were left in place on purpose. `Q3` → `3` is still uncaught, now declared as false-negative class A — the fold that causes it is what makes the check usable on reformatted copy, so closing it would cost more than it saves. Separately, an unrepresentable digit run is still skipped rather than reported (`src/lib/content/fact-diff.ts:434-438`); that limit and its test both pre-date this review, and surfacing it would mean refusing on degenerate input, so it was **declared** as class B rather than overturned. Declaring a limit is a real fix for the failure mode this doc is about.

8. **A declared limit fixes one module and does not travel. Sweep every sibling that reads the same
   corpus, in the same commit.** Two days after the sign flip above was found and closed here, a
   *different* comparator over the *same* corpus was written with the identical blind spot:
   `scripts/claim-check-parity-stage1.ts`'s `FIGURE_RE` began at the currency symbol, so `-RM3.1bn`
   and `RM3.1bn` normalised to one token again. Review caught it and the regex now opens `/[-−]?…/`.
   The knowledge was written down, in this file, and still did not reach the next person to extract a
   figure — because a limits block is a note to its own module's next reader, not a property of the
   repo. So when you close a normalisation miss, find the other extractors over the same data and
   check each one before you land. Measured at this tree, four still fold `-5%` onto `5%`:
   `src/lib/content/slop/claim-check-parity.test.ts`, whose stated job is to assert the filter
   "preserves every figure, which is the property the claim check is calibrated against" — latent
   only because nothing ships editing, which is exactly the state that ends at the enforcement flip;
   `scripts/lib/corpus.ts` in both its mutation builder and its anchor finder, so no planted twin in
   the labelled corpus is a sign flip and the measured detection rate was never asked this question;
   and `scripts/slop-retest.ts`, which prints "all N numbers preserved" over one. Every caller that
   delegates to `factDiff` instead of rolling its own regex — `src/lib/content/slop/guards.ts`,
   `scripts/slop-humanize-test.ts`, `scripts/spike-enforcement-annotation.ts` — inherited the fix for
   nothing, which is the case for one extractor rather than five.

### Sub-lesson 1: a stated cost is a claim about one direction only

`MIN_ORDERED_LIST_ITEMS = 2` (`src/lib/content/fact-diff.ts:203-223`) is the tie-break that decides whether an ordered list's markers are structure (strip them) or figures (compare them). Its original rationale ran several paragraphs and ended:

> Requiring corroboration — a second item — costs only this: a single-item ordered list that is RENUMBERED between before and after reports its marker. That is a flaggable false positive with an override, versus a silent miss.

The reasoning is sound and the conclusion is stated only in the false-positive direction. Counting items alone also corroborated a two-item list of *years* as structure and stripped both — the silent miss the sentence claimed to have avoided, produced by the very control that claimed it. The constant's doc comment now carries that correction inline at `:218-221`.

### Sub-lesson 2: "unresolvable from the input" deserves a check of what the parser already gave you

The same rationale argued the ambiguity could not be settled from the text. That argument is correct about CommonMark: `2025. A record year` is, standalone, a valid ordered list starting at 2025, and the spec disambiguates it from a paragraph only by context — a list may interrupt a paragraph solely when it starts at 1 — and the module's input is a *selection*, a fragment cut out of a document, so that context is exactly what is missing.

Correct about the spec, and still the wrong conclusion, because `marked` hands the caller the discriminator directly: the list token's `start` field, which is 2025 for a year list, 1 for `1.`/`2.`, and 3 for a list that legitimately begins mid-sequence. The fix is `MAX_STRUCTURAL_LIST_START = 99` (`src/lib/content/fact-diff.ts:225-238`) as a **second** corroboration alongside the item count, not a replacement for it — either alone is a miss.

The plan's KTD4 had already moved this check from a line-leading regex to the `marked` lexer, which was the right move for a different reason (a regex strips `2025.` from `2025. A record year`). The session record shows that shift stated as a conclusion; it does not show the `start` field being surfaced and rejected, so the likeliest reading is that resolving *through* the parser and reading *what the parser computed* were never separated as two distinct questions. (session history)

"The text cannot tell us" and "the parser cannot tell us" are different claims. The first is about the input; the second is about the library, and the library may already have computed the answer.

## Why This Matters

A guard whose limits are declared can be trusted *more* than one that says nothing — that is the point of declaring them, and it is exactly why the declaration has to be symmetric. Documentation earns trust in proportion to how candid it looks. A one-directional limits block spends that credibility on a claim it never checked.

The direction matters. A false positive is loud: it refuses a rewrite, the operator sees it, the route logs it (`src/app/api/content-feed/[id]/rewrite-selection/route.ts:216`), and the rate is measurable after ship. A false negative is silent by construction — an empty `inventedNumbers` array is indistinguishable from a clean pass, and there is no downstream signal that a figure slipped. Documenting the loud direction thoroughly while leaving the silent direction undocumented inverts the effort relative to the risk.

This module sits upstream of two gates that assume the facts are the ones we verified: the ENG-90 source-verification class and the ENG-171 claim check. `CONCEPTS.md`'s "Fact diff" entry is explicit that a fact diff is early warning, not grounding — it can observe that a figure appeared from nowhere, never that a figure is true. That framing only holds if readers also know which appearances it cannot observe.

It is the same discipline this repo already applies elsewhere: `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` on guards that cannot fail, and CLAUDE.md's rule for the claim check that we never say "no article can slip" because the measured evidence bounds the miss rate near 1.5%, not zero. A limits block that lists only false positives is the documentation-shaped version of the same overclaim.

## When to Apply

- Writing or reviewing any detector, validator, gate, or diff — anything whose output is "I found a problem" / "I found nothing."
- Writing a "known limitations" / "declared limits" / "caveats" block. Check the direction balance before merging it.
- Planning review coverage for a gate with a blocking direction and a reported-only direction. The reported-only side will not generate its own review pressure.
- Reviewing a rationale that concludes a cost is bounded ("costs only…", "the worst case is…", "at most this fires spuriously"). Test the other direction against the actual code.
- Reviewing a rationale that concludes an ambiguity is unresolvable. Check what the parser, lexer, or library already returned before accepting it.
- Deciding what to do about a newly found limit: a declaration plus a pinning test is a legitimate resolution, and sometimes the correct one.

## Examples

### The header block: one direction, then two

Before (as merged in the first commit of PR #498) — three entries, all false positives, and nothing else:

```ts
/**
 * KNOWN FALSE-POSITIVE CLASSES — declared limits, not defects to fix here
 * ----------------------------------------------------------------------
 *   1. NON-ENGLISH SCALE WORDS (R16). ...
 *   2. IDIOMATIC CARDINALS. ...
 *   3. WHITESPACE WORD COUNTING. ...
 */
```

After (`src/lib/content/fact-diff.ts:30-69`) — a fourth false-positive entry, plus a second block that names its own reason for existing:

```ts
 * KNOWN FALSE-POSITIVE CLASSES — declared limits, not defects to fix here
 * ----------------------------------------------------------------------
 *   1. NON-ENGLISH SCALE WORDS (R16). ...
 *   2. IDIOMATIC CARDINALS. ...
 *   3. WHITESPACE WORD COUNTING. ...
 *   4. LIST → PROSE REFORMATTING. ...
 *
 * KNOWN FALSE-NEGATIVE CLASSES — figures this gate does NOT catch
 * --------------------------------------------------------------
 * Listed separately and deliberately. The list above could be read as saying the invented direction
 * is COMPLETE and only over-eager; it is not, and a gate whose misses are undocumented is the shape
 * that gets over-trusted. ...
 *
 *   A. SEMANTIC KIND IS NOT IN THE KEY. ...
 *   B. LARGE INTEGERS ROUND, AND UNREPRESENTABLE ONES ARE SKIPPED. ...
 *   C. NON-LATIN NUMERALS. ...
 *   D. WORD FORMS ABOVE NINETY-NINE. ...
 *   E. THE BEFORE-TEXT IS THE CALLER'S. ...
 */
```

Entry A is the `Q3` → `3` miss from the table above, still present in the code and now stated rather than discovered.

### The list tie-break: one corroboration, then two

Before — the item count alone decided whether markers were structure:

```ts
const structural = !token.ordered || items.length >= MIN_ORDERED_LIST_ITEMS
```

After (`src/lib/content/fact-diff.ts:320-322`), with the comment directly above it naming the failure of either half alone:

```ts
// BOTH corroborations for an ordered list: enough items to be a sequence, AND a first
// marker small enough to be an ordinal rather than a year. Either one alone is a silent
// miss — see MIN_ORDERED_LIST_ITEMS / MAX_STRUCTURAL_LIST_START.
const structural =
  !token.ordered ||
  (items.length >= MIN_ORDERED_LIST_ITEMS && (token.start ?? 1) <= MAX_STRUCTURAL_LIST_START)
```

The second constant's doc comment (`:225-238`) records where the discriminator came from and what the remaining cost is — a genuine list numbered above 99 and renumbered between before and after reports its markers, which is the declared false positive traded for closing the silent miss.

### Both sides of the tie-break, pinned

`src/lib/content/fact-diff.test.ts:168-181` asserts the miss is closed *and* the accepted cost is real, so neither can drift without a test going red:

```ts
it('AE17 extended: a MULTI-item list of year markers is still figures, not structure', () => {
  const report = factDiff('Takaful had a strong run.', '2025. A record year.\n2026. Growth continued.')
  expect(report.inventedNumbers).toEqual(['2025', '2026'])
})

it('and a genuine list numbered above the ordinal bound reports its markers — the declared cost', () => {
  const high = '100. Takaful demand held up.\n101. Retakaful capacity tightened.'
  const renumbered = '200. Takaful demand held up.\n201. Retakaful capacity tightened.'
  expect(figures(high, renumbered).invented).toEqual(['200', '201'])
})
```

### A declared limit that stayed a limit

A separate pre-existing limit — not one of the five above — was handled the same way. The unrepresentable-digit-run skip was not fixed. It was declared as false-negative class B and pinned (`src/lib/content/fact-diff.test.ts:404-409`):

```ts
it('FN: an unrepresentable digit run is skipped, so an absurd figure is invisible', () => {
  const huge = '9'.repeat(400)
  expect(factDiff('Revenue held.', `Revenue was ${huge}.`).inventedNumbers).toEqual([])
})
```

The code comment at `src/lib/content/fact-diff.ts:434-438` carries the reasoning: surfacing it would refuse on degenerate input, skipping it makes an absurd figure invisible, "both are wrong somewhere, and this one is wrong only where the input is already nonsense." That is a limit declared honestly, which is the outcome this guidance asks for — not a limit removed.

### The remaining three rows, for completeness

Two causes, three rows of the table, all code fixes and all pinned. The sign is now captured into the magnitude (`src/lib/content/fact-diff.ts:364-388`, applied at `:445`), captured tightly enough that a year range, a compound like `mid-2025`, and a numeric range keep parsing as unsigned figures. The URL strip now stops at a quote or angle bracket rather than at whitespace (`:266-278`), because `\S+` ran through the closing quote of an `href` and swallowed the anchor's own visible label — so an invented year wearing a link passed clean.

## Related

- `src/lib/content/fact-diff.ts` — the module; `src/lib/content/fact-diff.test.ts:372-410` — the pinning block for declared limits.
- `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` — the adjacent failure in the same family: a guard whose assertion is its own inverse and cannot fail. This one is distinct: the assertions here can fail, but a whole class of them was never written.
- `docs/solutions/conventions/a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md` — the
  recurrence, and the reason item 8 exists: the sign-flip miss recorded here was rebuilt from scratch
  in a different comparator over the same corpus two days later. Distinct thesis, shared exhibit —
  that doc is about where a probe's planted changes come from; this one is about what a limits block
  claims by omission.
- `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` — ENG-176's version of "a gate that looks complete is missing a class of failure," where the gap is in the evidence rather than the documentation.
- `CONCEPTS.md` "Fact diff" — why this check is early warning and not grounding, and why that distinction is load-bearing.
- CLAUDE.md, claim-check calibration (ENG-171) — the same register applied to a measured gate: the rule of three bounds the miss rate near 1.5%, not zero.
