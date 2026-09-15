---
title: "A model swap must be named by the job — the shared constant, the shared default, and the shared options object each move jobs nobody measured"
date: "2026-09-08"
category: "conventions"
module: "src/lib/ai/text-models.ts, src/lib/ai/openrouter.ts, src/lib/automation/pipeline.ts"
problem_type: "convention"
component: "service_object"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "high"
applies_when:
  - changing which model runs a text job, or which model a job gets when it names none
  - "editing HAIKU_MODEL, DEFAULT_TEXT_MODEL, or any shared model constant because it looks like the one-line place"
  - a measurement covers SOME readers of a symbol and you are about to edit the symbol itself
  - one options object is shared by several branches and the branch is re-derived from a predicate at that object
  - "adding a model: or reasoning: key to an existing callOpenRouter options object"
  - writing a test that asserts some job or branch was NOT changed
tags: [model-selection, openrouter, shared-constant, implicit-default, wiring-test, branch-scoping, reasoning-tokens, eng-571]
related_components:
  - "src/lib/ai/text-models.ts — one exported constant per measured job, each carrying its evidence"
  - "src/lib/ai/openrouter.ts — DEFAULT_TEXT_MODEL (31 of 50 call sites inherit it) and HAIKU_MODEL (four remaining readers)"
  - "src/lib/automation/pipeline.ts — generateContentForRun, where one options object serves five writer shapes"
  - "src/lib/ai/__tests__/text-models-wiring.test.ts — asserts the JSON request body, never the constants"
  - "__tests__/lib/automation/pipeline-requirements-flag.test.ts — the branch test whose fixture reached the wrong branch"
  - "src/lib/editorial/morning-prompt.ts — prior art: model, token cap and timeout declared together as one job's triple"
---

# A model swap must be named by the job, not made at a shared site

## Context

Changing which AI model runs a job in this repo looks like a one-line edit. It almost never is.

Every text model call goes through one of three functions in `src/lib/ai/openrouter.ts` —
`callOpenRouter`, `callOpenRouterWithFinishReason`, `callOpenRouterWithMessages`. The grep below returns 51 hits across
`src/`, excluding tests and `openrouter.ts` itself; one is a docblock comment, so there are **50 real
call sites**. Of those, 17 name a model inline, 2 forward one supplied by their own caller, and the
remaining **31 name no model at all** — they get whatever the shared caller fills in.

That shape is why the two most obvious ways to change a model are both wrong. Editing a shared
constant moves every reader of it, measured or not. Editing the caller's default moves roughly
thirty jobs, measured or not.

ENG-571 measured ten jobs, moved seven, and hit all four traps below on the way — the three
shared-site traps the title names, plus the test trap that let one of them through. It shipped as
**PR #829**, squash-merged to `main` on 2026-09-07. (The PR title says "six measured jobs"; the
change actually moved seven, across seven call sites and five constants. The title is off by one.)

This is not the first time. `docs/solutions/architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md`
recorded trap 2 in March 2026 for the vision path — an implicit default that "would silently affect
all callers" — and that half was fixed. The text half was left standing, and is what this work hit.

## Guidance

### Start here: add a constant to `src/lib/ai/text-models.ts`

That file is the primary artifact of this work and the first thing to read. One exported constant
per measured job, each carrying the measurement that chose it:

- `WRITER_TEXT_MODEL` — the article writer, free-form text branch only
- `CAPTION_FIT_MODEL` — the caption shortener
- `PROMPT_ENHANCER_MODEL` — the image and video prompt enhancers
- `RELEVANCE_JUDGE_MODEL` — "is this page about the topic?"
- `SMALL_JOB_MODEL` — three small background jobs previously on Haiku
- `NO_REASONING` — `{ effort: 'none' }`, for models that bill thinking as output

Its closing block lists the jobs deliberately **not** moved — the chat assistant, the red-line judge,
the claim check, the audio writer — so the next reader does not re-derive them. When you move a job,
add or edit a constant here and wire it at that one call site.

**Model, token budget and timeout are one change, not three.** `src/lib/editorial/morning-prompt.ts`
is the prior art: it declares `MORNING_MODEL`, `MORNING_TEMPERATURE`, `MORNING_MAX_TOKENS` and
`MORNING_TIMEOUT_MS` together, each with the reason it holds that value, and the timeout carries the
note that it must stay under the platform's function ceiling. A model that thinks before answering
spends the same budget the answer needs, so moving to one without moving the budget produces a
truncated response, a failed schema check, and a run that records `failed` with nothing to show.
That file's own comment also states the reason to name a model at all: the choice gets recorded, and
an unnamed default cannot be recorded honestly. *(session history)*

The repo has paid for the budget half of this twice. `src/lib/ai/grounded-judge.ts:73` records a
calibration sweep where a token cap read as a broken judge in **386 of 411 trials** — the judge was
never allowed to finish.

### Trap 1 — a shared constant has readers you did not measure

`HAIKU_MODEL` is defined at `src/lib/ai/openrouter.ts:71`. It had seven production readers. Three
were measured and moved to `SMALL_JOB_MODEL`; four were not measured and were left alone. Enumerate
before touching it:

```bash
grep -rn "HAIKU_MODEL" src --include='*.ts' --include='*.tsx' | grep -v __tests__
```

The four that remain are chat-preference distillation (`src/lib/chat-preferences/distill.ts`), rule
proposal (`src/lib/learning/propose-rule.ts`), carousel copy fit
(`src/lib/content/carousel-copy-fit.ts`), and span rewriting
(`src/lib/content/slop/rewrite-span.ts`, via a local alias). Editing the constant would have moved
all seven on evidence covering three.

The last of those matters most: span rewriting rewrites client prose in place. Nothing in this work
judged its output, and the standing rule from the same ticket is that anything producing prose gets
read rather than only scored.

### Trap 2 — most call sites name no model, and inherit the default

The fallback is `DEFAULT_TEXT_MODEL` at `src/lib/ai/openrouter.ts:20`. Its docblock states the rule:
a job that has been measured names its model in `text-models.ts` rather than changing this line.

Count the exposure before proposing a default change:

```bash
grep -rnE "callOpenRouter(WithFinishReason|WithMessages)?\(" src \
  --include='*.ts' --include='*.tsx' \
  | grep -v __tests__ | grep -v '\.test\.' \
  | grep -v '^src/lib/ai/openrouter.ts:' | grep -v '^src/lib/ai/index.ts:'
```

31 of those 50 pass no `model` key. Ten jobs were measured. Changing the default therefore swaps
north of twenty jobs on no evidence — the lens generators, the onboarding question generators, the
agent turn, and the research synthesiser among them.

**Check how a job actually resolves its model before claiming a default change would reach it.**
The working notes and hand-off summaries written during this change gave the red-line compliance
judge as the headline example of what a default change would have broken. That was wrong: it pins its own string
at `src/lib/content/red-line-check.ts:79` and forwards it as a parameter, so a default change would
never have touched it. The verdict to keep Sonnet there still holds on its own measurement — 95%
false alarms from a stronger reader against Sonnet's 40%, on 40 articles — but the mechanism cited
was not the mechanism in play.

### Trap 3 — one options object can serve several branches

`generateContentForRun` in `src/lib/automation/pipeline.ts` builds a single `completionOptions`
object and passes it to the one writer call. Four top-level branches feed it — free-form text, audio,
fixed text-format, and a generic VIDEO/OTHER `else` — which the file counts as five writer shapes.
Before this change only the meter `tag` distinguished them.

The first cut re-derived the model from `isTextFormat` at the shared object, under a comment
asserting it "cannot disagree with which branch actually ran". It could: a text run carrying no
`format_intent` and no text-format prompt falls through to the generic branch, which has a different
system prompt and an 8192-token budget nothing measured. Code review caught it before merge.

The fix inverts the direction. The branch that runs **sets** the model and the tag; the shared object
only forwards what it was given:

```ts
// src/lib/automation/pipeline.ts:1452-1454
let writerModel: string | null = null
let writerTag = 'writer.unbranched'

// …only the measured branch assigns a model (1466-1467)
writerModel = WRITER_TEXT_MODEL
writerTag = 'writer.article'

// …and the shared object cannot disagree (1823-1832)
const completionOptions = {
  temperature: 0.7,
  maxTokens,
  timeout: 240_000,
  responseFormat: { type: 'json_object' as const },
  tag: writerTag,
  ...(writerModel ? { model: writerModel, reasoning: NO_REASONING } : {}),
}
```

The other branches set only a tag and leave `writerModel` null, so they keep the default by
construction rather than by a re-derivation that might be wrong. The `'writer.unbranched'` initial
value is worth keeping as a tripwire: nothing in the tree records it as one, but if it ever reaches
the meter, a branch was added without deciding either question.

**The same derivation is still live three lines away, and was deliberately not swept.** At
`src/lib/automation/pipeline.ts:1812` a constraint receipt still sets `prosePromptSite: isTextFormat`
under the same "cannot disagree with which branch actually ran" comment. It has the same flaw. It
**records rather than gates**, so the cost is a mis-recorded receipt rather than a mis-routed model,
and ENG-326 is the incident that argues against turning constraint bookkeeping into a hard stop.
Treat it as a known instance, not as a counter-example.

### Trap 4 — the test written to catch trap 3 can pass for the wrong reason

The sharpest of the four. The "audio writer is not swapped" case in
`__tests__/lib/automation/pipeline-requirements-flag.test.ts` set an audio modality on a **text**
format spec. `audioPrompt` is resolved by spec name — `getAudioFormatPrompt(format.spec_name)` at
`src/lib/automation/pipeline.ts:1379` — so the fixture never reached the audio branch. It landed in
the generic branch while claiming to cover audio. It asserted `model === undefined` — true in both
branches — **and** a meter tag, which proved nothing either, because at that commit the tag was
itself re-derived at the shared options object from `isAudioFormat`. Two assertions, neither of them
evidence of which branch ran. It was green through the entire life of the bug it existed to prevent.

The fix was two-part, and only one part was in the test: give the fixture a real audio spec name, and
make `writerTag` **branch-set** in the pipeline, which is what turned the tag assertion that already
existed into positive proof.

```ts
// __tests__/lib/automation/pipeline-requirements-flag.test.ts:586-588
expect(opts?.tag).toBe('writer.audio')   // proof of WHICH branch ran
expect(opts?.model).toBeUndefined()
expect(opts?.reasoning).toBeUndefined()
```

A third case was then added for the generic branch, which neither original case covered.

### Assert the wiring on the request body, not on the constant

`src/lib/ai/__tests__/text-models-wiring.test.ts` exists because three of the seven moved jobs got
their old model by **omission** — the caption shortener, the video prompt enhancer and the writer —
so deleting one `model:` line reverts the job silently with every other test green. (The other four
named a model already: three read `HAIKU_MODEL`, and the relevance judge had a local Sonnet pin.
⚠ That test file's own docblock and the PR #829 body both say **five**. They are wrong; the figure is
three. Correct them if you are in the file.) Its `sentBody()` helper parses the JSON body out of the mocked `fetch`, so every
assertion reads what would actually go over the wire. A test comparing `CAPTION_FIT_MODEL` to a
string would pass just as happily with the call site ignoring it — and would rot into a tautology the
moment the code moved, which is the law stated in
`docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md`.

### The `reasoning` option needs the same treatment

`callOpenRouter` gained a `reasoning` option in PR #829; it did not exist before. Two things make it
dangerous:

1. The callers destructure a fixed set of keys and **drop anything else in silence**. An unsupported
   option looks like it was sent. This is why the wiring test watches the payload — the same
   assessment lost 240 measurement records to a reasoning-off arm that never reached the provider
   and was labelled as though it had.
2. `effort: 'none'` is **not universally available**. One provider rejects it with
   `HTTP 400 "Reasoning is mandatory for this endpoint and cannot be disabled"`, and per this
   session's measurement a second returned 0 of 25 usable answers with the flag set — which is why
   that job's safety rests on a measured well-formedness rate rather than on the flag.

Attach `NO_REASONING` only where it has been measured on that model, for that job. The video prompt
enhancer is the deliberate counter-example: the same model that needs thinking off for captions is
left with thinking **on** there, because the arm that won the judging was measured that way and
spends a median of zero reasoning tokens on that job.

## Why This Matters

**A shared edit spends evidence it does not have.** Traps 1 and 2 are one failure in two costumes: a
change justified by measuring three or ten jobs, applied to seven or thirty. The jobs it reaches by
accident are the ones nobody watches — background classifiers, onboarding generators, repair passes —
so the regression is silent and arrives weeks later as "the onboarding questions got worse", with no
change to point at.

**A branch-shared options object turns a scoped change into an unscoped one.** The generic writer
branch has its own prompt and its own token budget. Swapping its model on a measurement taken against
a different prompt and a different budget is not a small risk: that budget was sized for a model that
does no silent thinking, and a reasoning model at such a budget truncates rather than thinks. The
same failure class already produced a caption model scoring 100% on "fits the limit" with every one
of twelve captions cut off mid-word.

**A test that names the right thing can still check the wrong branch.** The audio fixture was spelled
the way a reader would guess and resolved by something else entirely. Any test guarding "branch X is
untouched" needs a positive assertion that branch X ran, or it is asserting against whichever branch
it happened to land in.

**Rollback cost is the real argument for one file.** Before `text-models.ts`, answering "what changes
if we leave Sonnet?" meant reading thirty call sites, and reverting meant a thirty-file diff.

That last point is not hypothetical here. `WRITER_TEXT_MODEL`'s own docblock records that the
operator's blind review of ten writer pairs did **not** reproduce the AI judges' preference — he
chose the replacement in 5 of 10 — and he elected to ship anyway. The writer swap therefore rests on
the publish gate and the judges rather than on human confirmation, and that constant names itself as
the first thing to revert if article quality complaints appear. A reader who treats this swap as
settled would be misreading the tree.

## When to Apply

- Changing which model runs any text job.
- Editing `HAIKU_MODEL`, `DEFAULT_TEXT_MODEL`, or any model constant in `src/lib/ai/openrouter.ts`.
- Adding a `model:` or `reasoning:` key to an existing `callOpenRouter*` options object — or adding
  any new option, since the silent-drop behaviour applies to every key.
- Writing a test that asserts some job or branch was *not* changed.

With extra force when the call site sits below a branch chain, or when the constant is imported by
more than one module. Run the two greps above and enumerate the readers first: **if the readers
outnumber the jobs you measured, you need a per-job constant, not a shared edit.**

It does not apply to the multimodal and image constants in the same file, which carry their own
pinning rules in place — including why a moving `~latest` alias is deliberately kept away from
measurement-sensitive paths.

## Examples

### The shape of a correct move, end to end

Moving `needs-search` off Haiku took four coordinated edits and no shared-constant change:

1. **A constant with its evidence** — `SMALL_JOB_MODEL` in `src/lib/ai/text-models.ts`, whose
   docblock records the three jobs it covers and names the four Haiku readers it deliberately does
   not.
2. **The call site naming it** — `src/lib/ai/topic-classifier.ts:40`, with a comment explaining why
   `maxTokens: 5` is safe for this model specifically and what to re-measure if it is swapped again.
3. **A wiring test on the request body** — asserting both that the new model is sent and that Haiku
   is not.
4. **Nothing touched in `openrouter.ts`.** The four unmeasured Haiku readers still get Haiku.

### The tautology to avoid

```ts
// Passes even if the call site ignores the constant entirely.
expect(CAPTION_FIT_MODEL).toBe('openai/gpt-5.6-terra')
```

```ts
// Reads what would actually reach the gateway.
await rewriteCaptionToFit({ input: 'A long caption…'.repeat(200), platform: 'linkedin' })
const body = sentBody()
expect(body.model).toBe(CAPTION_FIT_MODEL)
expect(body.model).not.toBe(DEFAULT_TEXT_MODEL)
expect(body.reasoning).toEqual({ effort: 'none' })
expect(body.max_tokens).toBe(600)
```

### A tripwire when adding imports here

Importing something new into a module whose test suite factory-mocks `@/lib/ai/openrouter` fails as
**zero collected tests**, not a red assertion. Recorded in
`docs/solutions/workflow-issues/reviewing-fix-commits-finds-defects-the-fixer-introduced.md`, with
the warning still carried in `src/lib/agent/__tests__/read-image-url.test.ts`.

## Related

- `docs/solutions/integration-issues/grok-search-model-deprecation-centralize-constant.md` — the
  inverse failure: one model id copy-pasted into five files, so a vendor deprecation broke every
  web-search path at once. Its prevention rule ("never let a model id live in more than one place")
  is the move that produces `HAIKU_MODEL`'s seven readers when followed literally. Read the two
  together: centralize the *identifier*, scope the *choice* to the job.
- `docs/solutions/architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md` —
  trap 2 stated for the vision path a release earlier; that half was fixed, the text half was not.
- `docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md` — the
  general law behind trap 4.
- `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` — the
  standing counterweight: a constant proves where a value came from, never that it is right.
- `docs/solutions/integration-issues/openrouter-model-format-mismatch.md` — the id format any new
  constant must obey (dot-versioned, no date suffix).
- `docs/solutions/conventions/a-judged-violation-must-cite-evidence-the-body-actually-contains.md` —
  the red-line judge's own model pin, verified still accurate.
