---
title: "An empty-string guard never fires when the prompt tells the model to report absence in words — the sentinel is prose, and the repo's own fixture already held its spelling"
date: 2026-09-07
category: logic-errors
module: "src/lib/ai/read-operator-url.ts, src/lib/ai/youtube-prompts.ts"
problem_type: logic_error
component: service_object
severity: high
symptoms:
  - "A pasted video with no speech clears the pinned-survivor shape and is CITED in a published piece, its entire evidentiary content being the model's sentence reporting an absence"
  - "The guard `if (!transcript)` never fires on the case it was written for, because WATCH_VIDEO_SYSTEM instructs the model to write the literal string `(no spoken words)` when there is no speech — a non-empty string"
  - "The disproof was already committed and green: the recorded probe fixture `watch-video-3.8-flash-bytes-probe-clip.txt` line 2 IS the sentinel, and `watch-video-fixtures.test.ts` asserts that spelling with `/no spoken words/i`"
  - "WATCH_VIDEO_CREDIT_COST (3 credits) is spent before the guard runs, so the operator pays for a watch whose only output is a report that there was nothing to transcribe"
  - "The publish-time claim check scores the shipped body against an excerpt whose text is the absence sentinel — the gate passes because it was handed nothing to contradict"
root_cause: logic_error
resolution_type: code_fix
framework_version: "next 16.2.6, react 19.2.0"
related_components:
  - "src/lib/ai/youtube-prompts.ts — WATCH_VIDEO_SYSTEM (line 114) is the producer contract that decides what a silent clip looks like; the guard was written against an imagined empty string instead of against this"
  - "src/lib/agent/__tests__/fixtures/watch-video-3.8-flash-bytes-probe-clip.txt — the recorded probe whose transcript section is exactly the sentinel"
  - "src/lib/ai/__tests__/read-operator-url-video.test.ts — isSilentTranscript coverage over four spellings plus a negative case (a real transcript that merely mentions silence)"
  - "testing_framework — watch-video-fixtures.test.ts proved the sentinel while read-operator-url-video.test.ts claimed the refusal; both were green and neither read the other"
  - "payments — src/lib/agent/tool-costs.ts WATCH_VIDEO_CREDIT_COST = 3, charged upstream of the refusal"
tags:
  - "source-verification"
  - "sentinel-value"
  - "prompt-contract"
  - "guard-never-fires"
  - "silent-failure"
  - "watch-video"
  - "code-review-catch"
  - "eng-568"
---

# An empty-string guard never fires when the prompt tells the model to report absence in words — the sentinel is prose, and the repo's own fixture already held its spelling

## Problem

A guard that refused a "video with no speech" tested only for an empty string, but the prompt that produces that string tells the model to report silence **in words** — `src/lib/ai/youtube-prompts.ts:114` says `If there is no speech, write "(no spoken words)".` So the sentinel arrives as a non-empty string, the guard never fires, and a silent clip becomes a cited source in a published piece.

## Symptoms

Nothing failed. That is the symptom.

- An operator pastes a TikTok, Instagram reel or YouTube URL. The watch path runs, is charged, and returns a transcript whose entire content is the literal text `(no spoken words)`.
- `collapseTranscript` (`src/lib/ai/read-operator-url.ts:233-235`) collapses whitespace and trims. `(no spoken words)` survives intact, so `!transcript` is `false`.
- The read returns `ok: true`. The survivor's title comes from `videoHeadline()` (`src/lib/ai/read-operator-url.ts:392`, resolved at `:297`), never from the transcript, so `citable()` in `selectCitedSurvivors` — `(sv.finalUrl || sv.candidate.url) && sv.candidate.title` at `src/lib/ai/research-topic.ts:1405` — passes on a source whose entire evidentiary content is the model reporting an absence.
- The piece ships with a Sources entry naming the poster: `source_name` is the author handle (`src/lib/ai/read-operator-url.ts:398`, applied at `:299`) and the title reads `@handle on TikTok` (`src/lib/ai/read-operator-url.ts:256-260`).
- The publish-time claim check then scores the drafted body against the excerpt string `(no spoken words)`. The grounded judge's `checked_body` slot (`src/lib/ai/grounded-judge.ts:52-57`) is the seam where that comparison happens.
- Three credits were spent to get there: `WATCH_VIDEO_CREDIT_COST = 3` (`src/lib/agent/tool-costs.ts:5`), and one `research_topic` call may watch three videos (`MAX_VIDEO_SOURCES_PER_RESEARCH = 3`, `src/lib/agent/tool-costs.ts:15`), so the worst case is nine credits buying up to three citations of nothing.

No exception, no red test, no log line. The only observable is a published article footnoted to a clip that says nothing.

## What Didn't Work

Five things that normally catch a defect were all present, and all blind.

**The guard read correctly.** The pre-fix code (commit `ecb1d4f4`, the ENG-568 feature commit) was:

```ts
const transcript = collapseTranscript(watched.video.transcript)
if (!transcript) {
```

There is nothing wrong with that line as a line. It is a correct emptiness check on a string. It is only wrong once you know the string can never be empty in the case it was written for.

**The code comment described exactly the right risk, and prevented nothing.** Directly under the guard (`src/lib/ai/read-operator-url.ts:380-382`):

> `A video with no speech has no text to cite. That is an honest refusal, not an empty source: an excerpt of nothing would pass the survivor shape and give the claim gate nothing to check, which is how a piece gets "sourced" to a clip that says nothing.`

The comment names the failure mode, the mechanism and the consequence. A comment states intent; it cannot state whether the code beneath it achieves that intent. A reader who already agrees with the comment reads the guard as satisfying it and moves on. Prose that agrees with you is the weakest possible review signal.

**The accompanying unit test passed — because it tested the one spelling the model never emits.** The test written alongside the guard (still in the tree at `src/lib/ai/__tests__/read-operator-url-video.test.ts:121-126`) supplies `transcript: '   '`. Three spaces. That is not a value the watch path can produce for a silent clip: `splitAnalysis` (`src/lib/agent/watch-video.ts:200-212`) returns `transcript: ''` only when the `## BREAKDOWN` sentinel is missing entirely (`:203`), which is a *malformed reply*, not a silent video. The test exercised the malformed-reply path while its own file header (line 12 of the pre-fix file) claimed the property under test was "a video with no speech is a refusal, not an empty source". The test author invented the empty input rather than reading what the producer emits.

**Type checking was clean, and could never have been otherwise.** `watched.video.transcript` is typed `string` (`src/lib/ai/read-operator-url.ts:203`). Every spelling the model can emit is a valid `string`. The bug lives entirely in the *value domain* of a correctly typed field; no type system in this repo's reach can see it.

**The full suite was green, including a test asserting the exact spelling that defeats the guard.** `src/lib/agent/__tests__/watch-video-fixtures.test.ts:30` reads:

```ts
expect(transcript).toMatch(/no spoken words/i)
```

against `src/lib/agent/__tests__/fixtures/watch-video-3.8-flash-bytes-probe-clip.txt:2`, whose second line is literally `(no spoken words)` — a real Gemini 3.8 Flash reply recorded from the live smoke on 2026-09-07. So the repo held, simultaneously and greenly: a test proving the model says `(no spoken words)`, and a test claiming a silent clip is refused. The two tests never met. Both passed. Suite-green means every test agreed with itself, not that any of them agreed with each other.

**What actually found it:** a code-review subagent that read the *prompt file* and the *recorded fixture*, not the guard. Nobody found this by re-reading `read-operator-url.ts`. The guard is not where the information is. The information is 150 lines away in `youtube-prompts.ts` and on disk in a `.txt` fixture, and it takes reading both to see that the guard's premise is false.

## Solution

Merged in **PR #828** (`Merge pull request #828: feat(eng568): a pasted video becomes a citable source`), fix commit `fix(eng568): a silent video is not a source, and a turn has one video budget`. Both are ancestors of the current tree HEAD (verified with `git merge-base --is-ancestor`), so the code below is what the tree runs today.

**Before** — the state of `src/lib/ai/read-operator-url.ts` as PR #828 found it. This is history rather than a path in the tree; recover it from that commit, which is an ancestor of the current HEAD. If a later squash rewrites the hash, the PR number is the durable reference.

```ts
const transcript = collapseTranscript(watched.video.transcript)
if (!transcript) {
  return { ok: false, url, finalUrl: watched.video.canonicalUrl, reason: 'empty_body', httpStatus: 200 }
}
```

**After** (current tree, `src/lib/ai/read-operator-url.ts:250-253` and `:379`):

```ts
/**
 * Did the model tell us, in words, that there was nothing to transcribe?
 *
 * The falsy check alone never fires on the case it was written for. The watch prompt says: "If
 * there is no speech, write (no spoken words)." So a silent clip comes back as a NON-EMPTY string,
 * clears the survivor shape, and becomes a cited source whose entire evidentiary content is the
 * model reporting an absence. The recorded probe fixture in this repo holds exactly that spelling,
 * which is how this was caught.
 *
 * Matched loosely because the sentinel is prose the model may punctuate differently. A false
 * positive costs a refusal the operator can act on; a false negative costs a published piece citing
 * a clip that says nothing.
 */
function isSilentTranscript(transcript: string): boolean {
  const bare = transcript.toLowerCase().replace(/[()\[\].,!?"'*_-]/g, ' ').replace(/\s+/g, ' ').trim()
  return /^(there (is|are) )?no (spoken words|speech|audible speech|dialogue|spoken audio)( in (this|the) (video|clip))?$/.test(bare)
}
```

```ts
const transcript = collapseTranscript(watched.video.transcript)
if (!transcript || isSilentTranscript(transcript)) {
```

Two properties are load-bearing in that regex, and both are deliberate:

1. **It is anchored** (`^...$`). The whole collapsed transcript must *be* the absence report. A real transcript that happens to contain the phrase is untouched.
2. **It strips punctuation before matching**, so `(no spoken words)`, `No spoken words.` and `(No speech)` all normalise to the same bare string. The prompt asks for one spelling; the model is not a parser and will not always give exactly it.

The tests that came with the fix (`src/lib/ai/__tests__/read-operator-url-video.test.ts:57-87`) cover four real spellings plus the negative case:

```ts
it.each([
  '(no spoken words)',
  'No spoken words.',
  '(No speech)',
  'There is no audible speech in this video',
])('refuses %j as empty_body rather than citing it', async (spelling) => { ... })

it('still accepts a real transcript that merely MENTIONS silence', async () => {
  // 'There was no speech for the first ten seconds, then she says the fee is dropping.'
  expect(read.ok).toBe(true)
})
```

Both that file and `watch-video-fixtures.test.ts` pass on the current tree (15 tests, verified).

## Why This Works

The root cause is a **contract mismatch across a file boundary**: the prompt defines the output vocabulary, the guard defines the input vocabulary, and the two were written independently. `youtube-prompts.ts` promises the model will say something when there is nothing; `read-operator-url.ts` assumed the model would say nothing.

An emptiness check is only a valid test for absence when the producer is *contractually obliged to produce emptiness*. For an LLM under a prompt that names a sentinel, the contract is the opposite: the producer is obliged to produce **content that means absence**. `!transcript` tests for a value the producer was explicitly instructed not to send.

`isSilentTranscript` closes the gap by matching the vocabulary the prompt actually asked for, and the `!transcript || isSilentTranscript(transcript)` shape keeps both doors shut: the falsy branch still catches the genuinely-empty case (a malformed reply that lost the `## BREAKDOWN` sentinel, `src/lib/agent/watch-video.ts:203`), and the predicate catches the case the prompt creates. Neither alone is sufficient.

The asymmetry in the fix's error budget is also correct and worth preserving. A false positive refuses an operator's video with a named reason (`empty_body`) they can act on. A false negative publishes an article citing a clip that says nothing, having charged for it. Those are not comparable costs, which is why the regex is loose rather than exact-match.

## Prevention

### The general rule

> **Whenever a prompt instructs a model to describe an absence, every downstream emptiness check must match the words the prompt asked for. The prompt file and the guard are one unit and must be read together.**

The corollary, which is the reviewable version: **a falsy check on an LLM's output is a claim about the prompt.** You cannot evaluate `if (!x)` on model output without opening the prompt that produced `x`. If the reviewer did not open the prompt, the guard was not reviewed.

### This is a repeat, not a novelty

The repo has already solved this exact shape twice, in two different subsystems, and neither lesson reached the video adapter:

- **`src/lib/ai/absence-report.ts` (ENG-443).** Four production rows were research *failure messages* persisted as articles. Its header (`:19-20`) states the lesson verbatim: *"So `survivors.length === 0` never fires, and no source-count guard can ever catch this. The only place the failure is visible is the synthesised OUTPUT."* The fix was a list of word patterns (`ABSENCE_TITLE_PATTERNS`, `:41-52`) plus a high-precision predicate (`looksLikeAbsenceReport`, `:59-65`) — structurally identical to `isSilentTranscript`.
- **`src/lib/content/article-body.ts` (format sentinels).** `FORMAT_SENTINELS` (`:37`) and `isFormatSentinel` (`:47-49`) exist because a bare marker string in `content` is not prose. The resolver's guard at `:54` is *the same line shape as the fix*:

  ```ts
  if (!body || isFormatSentinel(body)) return null
  ```

  Its doc comment (`:41-46`) even explains why the predicate is exported: *"`resolveArticleBody` is not the only place that must not mistake the marker for prose... One predicate, called — not a second copy of the list."*

Three instances is a class, not a coincidence. Treat "a value that means nothing is not the same as no value" as a known failure mode in this codebase.

### Concrete assertions to write

**1. Bind the guard to the prompt, so changing the prompt breaks the test.** This is the highest-value assertion, because it is the only one that fails when someone edits the *prompt* rather than the guard. It requires exporting `isSilentTranscript` (today module-private at `src/lib/ai/read-operator-url.ts:250`); export it for the same reason `isFormatSentinel` is exported.

```ts
import { WATCH_VIDEO_SYSTEM } from '@/lib/ai/youtube-prompts'
import { isSilentTranscript } from '@/lib/ai/read-operator-url'

// The prompt is the contract. If anyone changes the wording the prompt asks the model to
// emit for a silent clip, this fails until the guard learns the new spelling.
it('every literal the watch prompt asks the model to write is caught by the guard', () => {
  const asked = [...WATCH_VIDEO_SYSTEM.matchAll(/write\s+"([^"]+)"/gi)].map((m) => m[1])
  expect(asked.length).toBeGreaterThan(0) // the prompt still names a sentinel at all
  for (const sentinel of asked) expect(isSilentTranscript(sentinel)).toBe(true)
})
```

**2. Drive the guard from the recorded fixture, end to end.** The evidence was already on disk. A test that reads it would have failed on the day the guard was written.

```ts
import { splitAnalysis } from '@/lib/agent/watch-video'

it('the recorded silent-clip reply is refused, never cited', async () => {
  const { transcript } = splitAnalysis(
    readFileSync(join(FIXTURES, 'watch-video-3.8-flash-bytes-probe-clip.txt'), 'utf8'),
  )
  const read = await readOperatorUrl(TIKTOK, {
    videoReader: reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, transcript } })) }),
  })
  expect(read.ok).toBe(false)
  if (!read.ok) expect(read.reason).toBe('empty_body')
})
```

**3. Enumerate real spellings, never one invented one.** Shipped as `it.each([...])` at `src/lib/ai/__tests__/read-operator-url-video.test.ts:62-74`. The rule: **the values in a guard's test must be values the producer can actually emit.** `'   '` was invented by the test author; `(no spoken words)` was in the repo.

**4. Always pair the sentinel cases with a negative.** A guard that refuses too much is a refund machine on a charged path. `src/lib/ai/__tests__/read-operator-url-video.test.ts:76-86` pins a genuine transcript that merely mentions silence and must still be accepted. Without it, a later widening of the regex has nothing to stop it.

### How to audit the rest of this repo

This codebase has many prompt-to-parser seams — `src/lib/ai/prompt-assets/**`, the grounded judge, the carousel readers, `scan_trending`, the guideline extractors. Sweep them in three passes.

**Pass 1 — find every prompt that names an absence sentinel.**

```bash
grep -rn --include="*.ts" --include="*.md" -iE \
  'if (there (is|are) )?(no|none|nothing)[^.]{0,40}(write|return|say|output|respond|emit|use)' \
  src/lib/ai src/lib/agent src/lib/content src/workflows
```

**Pass 2 — find every literal a prompt asks the model to emit.**

```bash
grep -rn --include="*.ts" --include="*.md" -iE \
  '(write|return|respond with|output|say|emit|reply with)[^.]{0,20}"[^"]{1,40}"' \
  src/lib/ai src/lib/agent src/lib/content src/workflows
```

**Pass 3 — for each hit, open the consumer and classify the seam.** Two safe shapes and one dangerous one:

- **SAFE — structured absence.** The prompt asks for a typed field, and the parser reads that field. `src/lib/content/extract-carousel-media-layer.ts:129` asks for `found=false` with a zero-confidence placeholder box, and the parser reads `if (!parsed.success || !parsed.data.found) return null`. `src/lib/ai/mask-reference-faces.ts:74` asks for `{"faces":[]}`. `src/lib/ai/article-prompts.ts:17` asks for an empty array. `src/lib/agent/scan-trending.ts:357` asks for `{"topics":[]}` and calls the empty list "a correct and expected answer". In every one of these the value that means absence *is* the falsy value the parser tests, so `!x` is honest. **Prefer this shape when designing a new seam:** ask for a boolean or an empty collection, not a phrase.
- **SAFE — sentinel plus matching predicate.** `article-body.ts` (`isFormatSentinel`), `absence-report.ts` (`looksLikeAbsenceReport`), and now `read-operator-url.ts` (`isSilentTranscript`). One exported predicate, one list, tested against real spellings.
- **DANGEROUS — prose sentinel meeting a falsy check.** The prompt asks for words; the consumer tests `!x`, `x.length === 0`, `x.trim() === ''`, or a truthiness branch. This is the bug. Every such pair is a live instance until proven otherwise.

Two refinements for the audit:

- **Free-text output is where this hides; enumerated output is where it does not.** `grounded-judge.ts:27-30` deliberately returns "Enum + bounded-integer verdict only — NO free-text field a page could populate and a downstream consumer would read", and its fields are re-validated by `typeof`/range. A seam built that way cannot have this bug. `WATCH_VIDEO_SYSTEM` returns free text on purpose (`src/lib/ai/youtube-prompts.ts:99-108` explains why: a long transcript would fight a strict JSON schema), which is exactly why it needed a word-matching guard.
- **A recorded fixture is evidence, not decoration.** Any file in a test-fixtures directory holding a real provider reply is a statement about what the producer emits. When you write or review a guard on that producer's output, grep the fixture directory before trusting the guard. In this case one `grep -rn "no spoken words" src` — a single command, three hits on the pre-fix tree: the prompt that asks for the sentinel, the fixture that recorded the model obeying, and the passing test that asserts the fixture says it — was the whole diagnosis. The third hit is the strongest of the three, because it is a green test proving the premise of another green test false.

### Review-process change

When reviewing a guard on model output, the review is not complete until you have opened, in the same pass:

1. the **prompt** that produced the value,
2. any **recorded fixture** of that producer's real replies,
3. the **downstream consumer** that decides what the value buys (here: `citable()` at `src/lib/ai/research-topic.ts:1405`, the cited-set cut, and the publish gate).

Item 3 is what turns a small parsing question into a stop-the-line one. `docs/engineering/critical-invariants.md`, "Source fidelity and writing constraints", already requires that the writer and the claim gate consume the same excerpt and that a pasted URL is the source. A source whose excerpt is a model's report of an absence satisfies both invariants textually while defeating both in substance — which is the case for reading the guard, the prompt and the gate as one unit rather than three files.

## Related Issues

- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](../conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md) — closest sibling — same module (src/lib/ai/read-operator-url.ts), same gate (TurnUrlState / source-verification / claim-check), same fail-open direction
- [`a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](../conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md) — inverse case — the same prompt/code seam, opposite polarity
- [`reel-empty-array-default-defeats-ready-guard.md`](../logic-errors/reel-empty-array-default-defeats-ready-guard.md) — same abstract shape, different producer — a guard written against an emptiness the producer never emits
- [`bare-substring-dedupe-drops-verified-sources.md`](../security-issues/bare-substring-dedupe-drops-verified-sources.md) — mirror image on the same subsystem (src/lib/content/sources.ts, source citation at publish)
- [`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md) — downstream consequence — explains what the claim-check judge does with a bad excerpt
- [`test-needles-must-derive-from-the-production-string-except-one-wording-pin.md`](../conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md) — prevention-rule tension worth naming
- [`a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md`](../conventions/a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md) — same ENG-176 lineage, same module set (read-operator-url.ts, agent-tools.ts)
- [`a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md`](../conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md) — why the tests did not catch it
- [`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](../conventions/a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md) — counterpoint the new doc should cite approvingly
- [`paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md) — same tool, the billing half
- [`gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md`](../integration-issues/gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md) — prior art on trusting a video model's output shape
- [`a-judged-violation-must-cite-evidence-the-body-actually-contains.md`](../conventions/a-judged-violation-must-cite-evidence-the-body-actually-contains.md) — adjacent — evidence grounding on the judge side

No related GitHub issues found.
