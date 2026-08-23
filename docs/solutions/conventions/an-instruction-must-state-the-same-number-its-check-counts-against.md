---
title: "An instruction must state the same number its check counts against — two derivations of one quantity manufacture violations nobody was asked to avoid"
date: "2026-08-21"
category: "conventions"
module: "src/lib/lens/writer-constraints.ts, src/lib/automation/pipeline.ts, src/lib/content/guideline-check-pass.ts, src/lib/clients/lens-writer-constraints.ts"
problem_type: "convention"
component: "service_object"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "high"
applies_when:
  - "a prompt states a target, range, or budget to a model and a separate check later counts the finished output against a stored one — those must be the same number, not two derivations of it"
  - "adding a second formula for a quantity that already has one (a generous prompt band beside a tighter confirmed band), where only one of the two is ever counted"
  - "a shared phrasing helper gains an optional preferred argument — the helper preferring the right value is not proof that every caller hands it one"
  - "an operator-confirmed value is already stored and a prompt still re-derives its own value from the underlying target"
  - "one resolved object feeds both a prompt and a gate, so any call site that omits it silently reintroduces the disagreement"
symptoms:
  - "a piece instructed \"about 525-875 words\" for a 700-word target is judged against the confirmed 600-800 band, so obeying the instruction near the edge produces a guideline violation"
  - "every manufactured violation reads as a writer failure in the record; nothing on disk says the instruction and the judgment disagreed about the spec — and nothing on disk says the length breach happened at all, because `lengthViolations` is never persisted"
  - "both numbers are individually defensible and separately documented — ±25% for prompts, ±15% for the counted band — so neither formula looks wrong when read alone"
  - "a helper that prefers the confirmed band still emits the target-derived band whenever a caller passes none, and the omission is invisible at the call site"
  - "the storyboard prompt and the writer prompt are two independent call sites; fixing one leaves the other instructing the un-judged band"
tags:
  - "article-length"
  - "writer-prompt"
  - "guideline-check"
  - "two-derivations"
  - "prompt-vs-gate"
  - "publish-gate"
  - "eng-317"
  - "pr-624"
related_components:
  - "src/lib/lens/writer-constraints.ts — articleWordBand (±25%, prompt-only, nothing counts it) and suggestedArticleWordBand (±15%, seeds the band that IS counted); the two derivations coexist deliberately, with different jobs"
  - "src/lib/lens/writer-constraints.ts:160 — articleLengthPhrase(target, confirmedBand?), which now prefers the confirmed band verbatim and keeps the target-derived phrasing as the band-less fallback only"
  - "src/lib/automation/pipeline.ts:476 (storyboard prompt) and :1297 (writer prompt) — the two call sites that must both pass the resolved band"
  - "src/lib/automation/pipeline.ts:1989 — `articleBand: writerConstraints.articleLength ?? null`, the same resolved object reaching the guideline check"
  - "src/lib/lens/__tests__/target-article-words.test.ts — the static guard pinning BOTH prompt call sites to pass the band, because a helper that prefers a value does not prove a caller hands it one"
  - "testing_framework"
---

# An instruction and the judgment it is measured against must come from one derivation

Non-`pipeline.ts` line references are at the current tree, after PR #624 (ENG-317, merged
2026-08-20). `pipeline.ts` references are stale by roughly +12 to +27 after PRs #632 and #634
(2026-08-21) — cite the symbol and grep the quoted comment, not the line: this file moved twice in
two days.

## Context

Article length is stated twice in this codebase, by two different pieces of arithmetic, for two
different audiences.

The **prompt** side phrases a target as a range, because a single number reads as a quota and
produces padding or truncation near the boundary. `articleWordBand`
(`src/lib/lens/writer-constraints.ts:96`) is ±25% of the target: 700 becomes 525–875.

The **judgment** side counts the finished piece against an operator-confirmed min/max band.
`validateArticleLength` (`src/lib/content/article-requirements.ts:343`) counts the words and returns
`article_words_over` or `article_words_under`; `runGuidelineCheckPass` calls it twice, once before
the repair attempt and once after (`src/lib/content/guideline-check-pass.ts:121`, `:197`), and
`verdictFrom` resolves the piece `violated` on a length violation before it even looks at the prose
judge's outcome (`:94`). The band an operator confirms is seeded by a *different* formula:
`suggestedArticleWordBand` (`writer-constraints.ts:116`) is ±15%, rounded to the nearest 25 and
clamped to `PLAUSIBLE_ARTICLE_WORDS`, because the one real client band on record — Daman Markets'
600–800 around a 700 target — is ±14%.

So before #624, a workspace with a 700-word target and a confirmed 600–800 band instructed its
writer **"about 525-875 words"** and counted the result against **600–800**. A 550-word piece is
inside the range it was handed and outside the range it is judged by. Nothing in the article, the
prompt, or the verdict record says which of the two numbers is wrong; the verdict just says the
writer violated a client rule.

### How the two derivations came to exist (session history)

Neither formula was a mistake, and neither session could have checked the other.

The ±25% prompt band was authored on the evening of 2026-08-16, in the session that created
`writer_target_article_words` at all. It was written to close a worse hole: three pipeline stages
were each answering "how long is this article?" differently, and the storyboard was *inventing* a
number — one run was handed "500-700 words" nobody had asked for and shipped 621 for a publication
averaging 198. On that day **no article-length check existed anywhere in the codebase**, so there
was no counted number for the prompt band to agree with. (session history)

The counting side was designed hours later, and the split was visible almost immediately. At 23:03
the same night, a different session — the §15 compliance brainstorm, on another branch — tabulated
the disagreement directly, including the row *"§15 says minimum 600, maximum 800 words / target
article length = 1,570"*, and named the general mechanism: *"a client's numbers live in two places
… nothing keeps them in step."* It called that the thing *"that decides whether this problem comes
back."* (session history)

It was still not fixed for four days, and the reason is instructive: **the divergence was resolved
as an authority question rather than a duplication question.** The session's finding was framed as
"which number has teeth" — and it correctly answered that the structural setting wins silently
because it is the enforced one. Answering that question leaves two numbers in place. Only "why are
there two?" removes the class. (session history)

The same failure had already run once, one quantity over: sentence length was instructed at 20
(extracted from the lens) while a form's hardcoded default enforced 30, caught by reading the House
Lens and noticing a number that appeared nowhere in it. Article length repeated the pattern inside a
week, with both sides *derived* rather than one being a default — which is harder to spot, because
neither number looks arbitrary. (session history)

**This was latent when #624 shipped, and stopped being latent the same day.** A production census
on 2026-08-21 found 7 rows carrying `guideline_verdict = 'violated'` from a word-band breach
alone, every one created 2026-08-20 — 7 of the 11 blocked that day. No article has been *refused
at publish* over it, because no publish surface reads the column
(`src/app/api/content-feed/[id]/publish/route.ts:75` does not select it), but those verdicts sit
on real client rows and the screen now renders them. The length check is dormant on
almost every output — `validateArticleLength` returns an empty array for a null band
(`article-requirements.ts:347`), and on the day #624 shipped, a direct count of production found **6 of 7 unarchived workspaces band-less** —
only Daman Markets (prod) carried a confirmed band (600-800). Name that workspace precisely: a
separate `Daman Markets — QA Test Asad` workspace exists and was band-less. (The test comment at
`src/lib/lens/__tests__/target-article-words.test.ts:135` says "8 of 9"; that is the figure quoted
in ENG-317's ticket, and it was stale by ship day. Prefer the measured count.).
Making the check actually run was ENG-371; PR #632 merged 2026-08-21 shipping a *separate*
`writing_rule_check` cap counter, whose KTD1 explicitly declines to fold this band into
`guideline_verdict`/`guideline_check`. The band's own arming is therefore still unticketed, and the card's own copy says so in the present
tense: *"the length check does not run on almost any output yet (ENG-371), so a band confirmed today
changes nothing until that lands"* (`src/components/clients/WriterConstraintsCard.tsx:154-155`). The
publish gate that would hold a `violated` piece back is #586, which is **closed, not open** —
closed for replan, preserved at `refs/backup/eng-586-closed-for-replan`
(`src/lib/automation/pipeline.ts:1955`). Two cautions follow. ENG-371 is a **wider** ticket than
"make the length check run" — its subject is `article_requirements_status` being null on 1,739 of
1,740 outputs, the structural requirements check, which shares this seam but is not the length check
by name. And ENG-371's own "Do not" section currently reads *"Do not raise a length breach into a
publish block. Length is a flag, not a gate."* If that decision holds, the card's arming copy
(`BAND_ARMING_CONSEQUENCE`, `WriterConstraintsCard.tsx:163-166`) promises a hold the product may
never build, and the two must be revised together. **None of that changes this doc's rule** — an
instruction and a judgment must still agree even when the judgment only flags.

That is the whole point of the fix. The disagreement was corrected *before* the check was switched
on, while it still cost nothing — rather than after, when the first weeks of data would have been
a violation rate measuring our own arithmetic.

## Guidance

**The rule.** When a system both *instructs* a producer toward a number and *judges* the product
against a number, those two numbers must come from a single derivation. If the judging number
exists, the instruction states it verbatim. A second, differently-derived number may exist only
where nothing counts the result — and the reason must be written at the point of use.

`articleLengthPhrase` (`writer-constraints.ts:160-172`) is where the precedence now lives, in one
function every stage calls:

```ts
// BEFORE — the target was the only input; the confirmed band could not reach the prompt
export function articleLengthPhrase(target: number | null | undefined): string | null {
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) return null
  const band = articleWordBand(Math.round(target))   // ±25%
  return `about ${band.min}-${band.max} words`
}
```

```ts
// AFTER — the band that is COUNTED wins outright; the ±25% phrasing survives only band-less
export function articleLengthPhrase(
  target: number | null | undefined,
  confirmedBand?: { min: number | null; max: number | null } | null,
): string | null {
  const min = typeof confirmedBand?.min === 'number' ? confirmedBand.min : null
  const max = typeof confirmedBand?.max === 'number' ? confirmedBand.max : null
  if (min !== null && max !== null) return `${min}-${max} words`
  if (min !== null) return `at least ${min} words`
  if (max !== null) return `no more than ${max} words`
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) return null
  const band = articleWordBand(Math.round(target))
  return `about ${band.min}-${band.max} words`
}
```

Three properties of that shape are load-bearing:

- **A half-band names its one bound rather than falling back.** `{ min: 600, max: null }` yields
  `"at least 600 words"`, not the ±25% range. Routing a half-confirmed band back to the target-derived
  phrase would instruct a range that contradicts the single bound actually being counted — the
  original defect, reintroduced at half strength.
- **Absent and empty mean the same thing.** `undefined`, `null`, and `{ min: null, max: null }` all
  produce the band-less output, so callers acquire no third state to get wrong
  (`target-article-words.test.ts:137-139`).
- **The band-less output is byte-identical to what shipped before.** The six of seven band-less workspaces read
  exactly what they read yesterday; the change is scoped to workspaces that actually have a rule.

**Pass the same object, not the same value.** Both prompt call sites in
`src/lib/automation/pipeline.ts` hand `articleLengthPhrase` the resolved `articleLength` field,
each from its own stage's single per-artifact `resolveWriterConstraints` — `storyboardConstraints`
at `:437` for the storyboard, `writerConstraints` at `:785` for the writer — and it is that second
object the guideline check judges against at `:1989`:

```ts
// :476  storyboard prompt
const storyboardLensLength = articleLengthPhrase(
  storyboardConstraints.targetArticleWords,
  storyboardConstraints.articleLength ?? null,
)

// :1296 writer prompt
const confirmedBand = writerConstraints.articleLength ?? null
const lensLengthPhrase = articleLengthPhrase(writerConstraints.targetArticleWords, confirmedBand)

// :1989 guideline check — the SAME field, not a second read
articleBand: writerConstraints.articleLength ?? null,
```

The scope of that rule is **within a stage**. The storyboard runs as a separate pipeline
invocation and necessarily resolves its own constraints; that is not the violation. What is a
violation is a second `resolveWriterConstraints` call *inside* the stage that also runs the check —
it would type-check and would usually agree, and it is still wrong, because the invariant is that
the prompt and the check cannot *disagree*, and two reads of the same row are two chances to. The file already states this rule for the voice constraints at `:780-784` —
*"the writer and the filter disagreeing about a client's limits is the two-stores failure KTD4
exists to prevent."*

**Say it in the prompt when the number is counted.** The writer's length line changes wording on
`hasConfirmedBand` (`pipeline.ts:1298-1305`): a confirmed band reads *"the length this publication
requires, and the piece is checked against it"*, a target-derived range reads *"the length this
publication actually writes."* A model told a range it will be scored on should know that.

**Two derivations may coexist — the constraint is on the pair that must agree, not on the count of
formulas.** `articleWordBand` stays ±25% and generous on purpose, and
`suggestedArticleWordBand`'s doc comment says why in full (`writer-constraints.ts:101-114`): a
writer told a narrow range near a boundary pads or truncates, and nothing counts the result; the
±15% band seeds a rule that *is* counted, so it is tighter. A test pins the two apart and names the
mutation that would collapse them — *"making the suggestion call `articleWordBand`"*
(`target-article-words.test.ts:107-111`). The rule is not "one formula". It is **the number you
instruct with and the number you judge with are the same number.**

## Why This Matters

**A violation of this kind is indistinguishable from a writer failure, and it is the writer that
gets blamed.** The stored evidence is a `violated` verdict and nothing else. The word
count and the cap never reach the row: `runGuidelineCheckPass` returns `lengthViolations` as a
*sibling* of the stored record rather than a field on it (`src/lib/content/guideline-check-pass.ts:49`,
commented "for the operator notice"), and the insert writes only the record. So the row reads
`violated` beside an empty `guideline_check.final.violations` — a refusal with no arithmetic behind
it, which is worse than an accurate one that misattributes blame. See
[a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md).
Nor does the row record that the writer was handed a different range, because the prompt is not
stored beside the verdict either — so both sides of the disagreement are missing, not one. An operator reading the piece sees an article that
obeyed its instruction and a system saying it broke a rule, and the natural conclusions — the writer
is unreliable, the client's cap is too tight, the model needs a better prompt — are all wrong and
all actionable. `verdictFrom` makes it worse by design: a length violation returns `violated`
*before* the prose judge's outcome is consulted (`guideline-check-pass.ts:94`) and is not
suppressible by the muted-rule mechanism, so a spec disagreement outranks the one part of the system
that is deliberately tuneable.

**The second-order cost is the measurement.** The decision that this whole chain exists to support
is *"is this client's word cap too tight, or is the writer genuinely too long?"* — the ENG-317 plan
names it as the question that killed ENG-327, answerable across workspaces only once ENG-371 makes
the check run. A disagreement between the instruction and the judgment poisons exactly that
statistic: the violation rate becomes a mixture of real overshoot and manufactured edge cases, in
unknown proportion, with no column separating them. It is not a rate that can be debugged after the
fact, because the input that would let you decompose it — what range the writer was actually told —
was never persisted. There is a real signal to protect here: the card states the writer currently
runs **7–23% over target** (`WriterConstraintsCard.tsx:160-166`), so day-one hold-backs are expected
and are the interesting data. Note the shape of that figure — a writer obeying +25% while judged
against a band ending at +15% produces overshoot in exactly that range, and the number was written
up as writer behaviour. Whether the two were ever connected before #624 is not recoverable from the
session record; what is recoverable is that the overshoot was reported as a property of the writer.
(session history) A ±25%-vs-±15% smear sitting on top of a 7–23% overshoot is a
measurement nobody can read.

**Fixing it after the check goes live is more expensive than it looks.** Not because the code change
is harder — it is the same three lines — but because by then the corrected data starts at the fix
date, the pre-fix window is unusable, and the trailing-window alarm problem applies: an alarm
computed over the last N days still contains the days its own fix repaired
(`a-trailing-window-alarm-first-fires-on-the-days-its-own-fix-repaired.md`). #624 landed the
correction while the check was dormant, which is the cheapest moment such a fix ever has.

**It survives a reading of either side in isolation.** `articleWordBand` is correct and evidenced —
±25% turns xyz-2's measured 198-word average into 148–248, within two words of what that client's
own deleted §5 stated. `suggestedArticleWordBand` is correct and evidenced — ±15% is where the one
real client band sits. Both functions are right. The defect lives only in the fact that one fed a
prompt and the other fed a gate, and no file named both.

## When to Apply

The trigger, stated generally: **any time a value is stated to a producer and a related value is
enforced on the product, and the two are computed by different expressions.** Ask the question in
this order — *what number is the check counting against? Is that literally the number in the prompt,
or a cousin of it?*

Specifically, on any change that:

- adds or edits a **prompt line that states a limit** (length, count, cap) where a validator anywhere
  counts the same thing;
- adds a **validator, gate, or judge over a countable property** the writer is also instructed about;
- introduces a **"suggested" or "derived" value** offered to an operator that later becomes an
  enforced rule — a suggestion formula and an instruction formula are two derivations by default;
- adds a **second call site** for a prompt fragment, so a rule now has to hold at N places rather
  than one.

### Where this shape lives in this repo

Verified at the current tree:

- **Article length — the operator's per-run override, still unreconciled.** `operatorWordTarget`
  (`src/lib/content/writer-prompt-signals.ts:329`) wins over the lens phrase in the writer prompt
  (`pipeline.ts:1299-1305`) and over `storyboardLensLength` in the storyboard's `Target Length`
  chain (`pipeline.ts:480-486`), while the guideline check at `:1989` still passes the confirmed
  band unconditionally. An operator asking for 1,500 words on a workspace whose confirmed band is
  600–800 instructs one number and judges by another — the exact shape #624 fixed, in the one arm it
  did not touch. This is currently unreachable in practice (no confirmed bands, dormant check) and
  the ENG-317 plan does not cover it; it needs a decision before ENG-371 lands. The honest options
  are the same two the rest of the system already uses: refuse the override, or record it on the run
  and let it move the band.
- **Article length — the fixed-format text branch states no length at all.**
  `isArticleTextFormat` is true for the fixed `Blog Post Long` / `Blog Post Short` specs even with no
  format intent (`src/lib/automation/article-text-format.ts:25-31`, `pipeline.ts:810`), and those
  runs take the `textPrompt && isTextFormat` branch at `pipeline.ts:1450`, which builds no length
  line and calls `articleLengthPhrase` nowhere. The §15 check at `:1963` still runs for them with
  the band. Such a run does carry a length signal, and it is a **third** derivation: the
  format's own system prompt hardcodes a cap — `1000 words MAX (count them — strict)` for
  `Blog Post Long`, 500 for `Blog Post Short` (`src/lib/ai/text-prompts.ts:43`, `:73`, `:107`),
  reaching the branch via `getTextFormatPrompt` (`pipeline.ts:1209`, `text-prompts.ts:329-334`) and
  set as the system prompt at `pipeline.ts:1452`. So the model is instructed a **fixed constant**
  while the §15 check at `:1963` judges it against the **client's confirmed band**. That is this
  doc's defect in its sharpest form — not an absence of a number, but the least reconcilable pair of
  numbers in the codebase, since one of them cannot vary by client at all. The storyboard prompt
  does receive the band (`:476`), which is the only thing pulling the other way. The two source-text tests at `target-article-words.test.ts:143-169`
  cannot see this: they assert a call exists inside each function, not that every branch makes one.
- **The target vs. the band, inside one form.** `targetOutsideBandWarning`
  (`WriterConstraintsCard.tsx:207-218`) is the same learning applied to two operator inputs, and its
  comment states it plainly: *"asking the writer for 700 words while capping the piece at 400
  manufactures a violation on every single article."* Non-blocking on purpose, because an operator
  mid-edit legitimately holds both numbers in a contradictory state.
- **§15-stated limits vs. confirmed limits.** `guidelineLimitDisagreements`
  (`src/lib/clients/guideline-countable-limits.ts:289`) surfaces where a number confirmed in the card
  disagrees with the client's own written guideline, quoting their sentence. It **surfaces and
  resolves nothing** — the operator picks while looking at what the client wrote. That is the right
  treatment when both numbers have a legitimate author.
- **Constraint enforcement — already satisfies the rule; do not break it.** `renderConstraintsBlock`
  prints `max_sentence_words` and `max_paragraph_sentences` from `resolved.constraints`
  (`writer-constraints.ts:692-693`), and the annotation loop counts against
  `writerConstraints.constraints` — the same object from the same `resolveWriterConstraints` call
  (`pipeline.ts:1693`, `:1619`). Any change that gives the enforcement loop its own threshold source
  reintroduces this class at the seam that edits live client prose.
- **Article requirements — also satisfies it.** The prompt states
  `resolved.articleRequirements.maxParagraphWords` and the summary-bullet caps
  (`writer-constraints.ts:698-710`); `validateArticleRequirements` counts against
  `writerConstraints.articleRequirements` (`pipeline.ts:1785`, `:2081`). One field, both sides. Note
  the emission conditions match by construction: `resolved.articleRequirements` is attached only on a
  `complete` confirmation (`src/lib/clients/lens-writer-constraints.ts:697-700`), which always
  implies `provenance === 'confirmed'`, the prompt block's own condition.
- **The corpus analogue.** `writer-and-verifier-must-read-one-corpus.md` is the same rule one level
  down: the producer and the checker must read the same *bytes*, not the same logical object. This
  doc is the version where the shared thing is a *number* rather than a string.

### What to test

The behavioural pin is that the phrase-builder prefers the confirmed band
(`target-article-words.test.ts:116-141`), including the half-band arms and the byte-identical
band-less fallback. That alone is not enough, and the test file says why at `:143-147`: the shared
helper preferring the band **is not proof that either caller hands it one** — that is the failure
mode being pinned. So the call sites are pinned by reading `pipeline.ts` off disk and asserting the
argument shape, following the `pipeline-writer-reads-evidence.test.ts` convention:

```ts
expect(body).toMatch(/articleLengthPhrase\(writerConstraints\.targetArticleWords, confirmedBand\)/)
expect(body).toMatch(/const confirmedBand = writerConstraints\.articleLength \?\? null/)
// …and it is the SAME object the guideline check judges against, not a second read that could
// resolve differently.
expect(body).toMatch(/articleBand: writerConstraints\.articleLength \?\? null/)
```

The third assertion is the one that carries the learning. Without it the suite still passes when a
future edit gives the guideline check its own `resolveWriterConstraints` call, which is precisely the
change that recreates the bug.

Their limit, stated so nobody over-reads them: a source-text match proves an expression appears
inside a function body. It cannot prove every branch of that function reaches it — see the
fixed-format branch above.

## Examples

**The defect, as the test names it** (`target-article-words.test.ts:118-123`):

```ts
// The defect this closes: the writer instructed "about 525-875 words" while the check counts
// against 600-800. Every piece obeying its own instruction near the edge is a violation nobody
// asked for.
expect(articleLengthPhrase(700, { min: 600, max: 800 })).toBe('600-800 words')
expect(articleLengthPhrase(700)).toBe('about 525-875 words')
```

A 550-word article on that workspace: inside 525–875, outside 600–800. `verdictFrom` returns
`violated`. The word count is right, the cap is right, the verdict is right, and the conclusion any
reader draws from them is wrong.

**Half a band is still a rule somebody agreed to** (`:126-131`):

```ts
expect(articleLengthPhrase(700, { min: 600, max: null })).toBe('at least 600 words')
expect(articleLengthPhrase(700, { min: null, max: 800 })).toBe('no more than 800 words')
```

The tempting simplification — "only prefer the band when it is complete, otherwise use the target" —
is the original defect at half strength: it would instruct 525–875 to a workspace whose only enforced
bound is a 600 floor.

**Where the second derivation is legitimate, and how it is documented.** `suggestedArticleWordBand`
does not call `articleWordBand`, and its comment carries the whole justification
(`writer-constraints.ts:101-114`) — one band phrases a prompt where nothing counts the result, the
other seeds a rule that counts. The pairing is enforced by a test that asserts the suggestion is
strictly tighter than the prompt band on both bounds, with the killing mutation named in a comment.
Two formulas with a written reason and a test holding them apart is a design. Two formulas nobody
compared is this bug.

**The distinction the type already encodes.** `ResolvedWriterConstraints` keeps `targetArticleWords`
and `articleLength` as separate optional fields, and the doc comment on the second one
(`writer-constraints.ts:388-400`) states the difference the whole learning rests on: *"a target is
what the writer is ASKED for and nothing reads back; a band is what the finished piece is COUNTED
against."* The same comment records why correcting a stored target was never going to be enough on
its own — pipeline run `3d522cf0` (a `runs` row id, not a git commit) asked for 700 and shipped
roughly 1,100. An instruction with no counter
behind it is a request; the moment a counter exists, the request has to be the same number.

## Related learnings

- [`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
  — the parent. ENG-170 is this same rule one level down: the producer and the checker must read the
  same *bytes*. This doc is the version where the shared thing is a *number*. Note one deliberate
  divergence: ENG-170's design refuses a fallback outright, because falling back would smuggle
  unverified evidence past a gate. The fallback kept here is safe for the opposite reason — it
  supplies a phrasing only in the case where **no judgment exists to disagree with**.
- [`freeform-format-intent-preset-anchor-and-bounds.md`](../logic-errors/freeform-format-intent-preset-anchor-and-bounds.md)
  — the closest existing prevention rule, which this widens: it already says a prompt's stated length
  target and its enforced ceiling must derive from one place.
- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the three-line test this extends. Name the resource the gate protects, name the evidence that
  clears it, ask whether the second is a fact about the first. Here both sides are facts about the
  same article; they are just different arithmetic.
- [`a-publish-gate-must-judge-the-string-that-actually-ships.md`](a-publish-gate-must-judge-the-string-that-actually-ships.md)
  — **cite for contrast, not continuity.** That doc's operand is the judged *string*; this one's is
  the judged *threshold*. A reader who conflates them will look for a truncation bug that is not here.
- [`a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md`](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md)
  — a titular near-miss worth disambiguating: that one is about a two-sided comparison whose frame
  moves, not about two derivations of one number.
- [`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md)
  and [`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md)
  — ENG-326, the immediately preceding chapter on this seam, and the incident that is why #624
  shipped a *second* arming acknowledgment before an operator can confirm a client's first band.
- [`deriving-from-a-constant-proves-provenance-not-truth.md`](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)
  — read the tests above with this in hand: a source-text assertion proves an expression appears in a
  function body, never that every branch of it reaches that expression.
