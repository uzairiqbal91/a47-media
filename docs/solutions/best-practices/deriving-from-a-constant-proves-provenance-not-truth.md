---
title: "Deriving a fact from a constant proves provenance, not truth"
date: "2026-07-25"
category: "best-practices"
module: "src/lib/help/knowledge-facts.ts, src/lib/ai/ai-image-models.ts, src/app/api/ai-images/route.ts"
problem_type: "best_practice"
component: "assistant"
severity: "medium"
applies_when:
  - "refactoring a hand-written fact or copy string into text rendered from an existing constant, on the thesis that reuse eliminates rot"
  - "writing an anti-rot or guard test that asserts a prompt or doc string derives from a renderer or constant"
  - "a constant's name implies a global cap but the runtime enforces it per-variant (per-model, per-plan, per-tier)"
  - "reviewing a PR whose safety argument is 'no new registry, it reuses the constants that already drive the UI'"
  - "the same per-variant branch condition is copied into more than one call site instead of centralized in one helper"
symptoms:
  - "Help Assistant told a user 'up to 4 images per batch' for GPT Image 2, while the route clamps that model to 1"
  - "The anti-rot test asserted the prompt contains the renderer output, which passes whether or not the renderer states a true fact"
  - "The same per-model branch was open-coded independently in the API route and again in the studio UI"
tags:
  - "derive-facts-not-transcribe"
  - "anti-rot-guard"
  - "single-source-of-truth"
  - "constant-naming"
  - "help-assistant"
  - "per-model-cap"
related_components:
  - "testing_framework"
  - "documentation"
---

# Deriving a fact from a constant proves provenance, not truth

> **Citation basis.** Every `file:line` and "after" snippet below was verified against `main` as of
> PR #443's merge (merge commit `e437b8da`, 2026-07-25). `9276e7aa` is cited only as the pre-fix
> state of the rebuild branch — a historical anchor, not a commit to check out. Prefer the PR
> numbers (#443, #410) as the durable references; commit SHAs can be rewritten by later history
> rewrites, and `src/lib/help/` does not exist in checkouts predating the merge.

## Context

PR #443 (ENG-124) rebuilt the Help Assistant's knowledge. What it replaced was a single hard-coded 138-line prompt string with no mechanical link to the app it described, so every product change since ~March 2026 had silently invalidated part of it. The pre-rebuild string opened with `SEEDANCE HACKATHON (March 28, 2026):` and told users "New hackathon accounts start with 240 credits"; it described a `CONTENT CREATION (6-Step Wizard ...)` that is now a redirect, told users to "Upload Figma templates via the community plugin" after that surface was retired, offered Seedance 1.5 (hidden in the registry), and labelled `Standard: 600 credits for $110 ... Most Popular` when `PRICING_TIERS` flags Pro.

The rebuild's stated design rule is in the new module's header (`src/lib/help/knowledge-facts.ts:9`):

> Every renderer here reads a constant that ALREADY drives the UI. There is no parallel registry — that would recreate the same bug at one remove.

and the rule for contributors (`src/lib/help/knowledge-facts.ts:14`):

> Import the fact; never transcribe it. If you type a number, you have written the next bug.

Review of that PR found it had shipped a false claim anyway — through a renderer that imported the right constant and typed no number at all.

## Guidance

**A derived-facts renderer is correct only if the constant it reads is the value the runtime actually enforces. Checking provenance is not checking truth.**

The detection heuristic, applied per constant:

1. List every constant a renderer imports.
2. For each, find every site that **enforces** it — the clamp, the validator, the 400, the loop bound. Not the sites that merely re-export or display it.
3. If any enforcement site wraps the constant in a conditional — `isX ? A : CONST`, `model === 'y' ? 1 : CONST` — **the constant is not the effective value. The conditional is.** The renderer is quoting a ceiling that only one variant reaches.
4. Convert the conditional into a named per-variant helper next to the constant, point every enforcement site at it, and make the renderer either call the helper or enumerate the variants whose value differs.

Step 3 is the whole test. A constant that is only ever read bare is safe to quote. A constant with a conditional around it at any enforcement site has an unwritten per-variant function, and the renderer is the one caller that resolved it wrong.

The tell is usually already in the file. `src/lib/ai/ai-image-models.ts` exported `maxReferenceImagesFor(model: ImageModelId)` at line 113 — a three-branch per-model cap helper, twenty lines below `MAX_BATCH_SIZE` at line 93. When a module already contains one `xFor(variant)` helper, treat every remaining bare `MAX_*` in it as a candidate.

That pattern was not a missing idea. It was introduced five days earlier by PR #410 (Seedream 5.0 Pro), whose own change description names the rationale — `maxReferenceImagesFor()` (single source of truth for per-model ref caps: 14 / 10 / 10) — and that same PR edited the AI-images route's import block, adding the helper while leaving `MAX_BATCH_SIZE` beside it as a flat constant. (session history) **A partially applied convention is more dangerous than an absent one:** the presence of `maxReferenceImagesFor` a few lines up is exactly what makes a bare `MAX_BATCH_SIZE` look like a settled global.

**Before** (`src/lib/help/knowledge-facts.ts` at commit `9276e7aa`, line 155):

```ts
export function renderImageCosts(): string {
  const unit = IMAGE_CREDITS_PER_IMAGE === 1 ? 'credit' : 'credits'
  return `- AI Image: ${IMAGE_CREDITS_PER_IMAGE} ${unit} per image, up to ${MAX_BATCH_SIZE} images per batch`
}
```

This satisfies every rule the module states. It imports; it transcribes nothing; the number is `MAX_BATCH_SIZE`. It is also false for one of the three models in `AI_IMAGE_MODELS`, because the route that enforces the cap read the constant through a conditional (`src/app/api/ai-images/route.ts:129` at `471b17b6`, the state this PR inherited):

```ts
const maxBatch = isGpt ? 1 : MAX_BATCH_SIZE
const batchCount = Math.min(Math.max(Math.floor(count), 1), maxBatch)
```

**After** — the helper, placed next to `maxReferenceImagesFor` (`src/lib/ai/ai-image-models.ts:107`):

```ts
/** Per-model batch cap — single source of truth for route validation, UI gating, and help content.
 *  GPT Image 2 returns one image per request; Seedream accepts a full batch. Help content MUST
 *  derive from this rather than quoting `MAX_BATCH_SIZE`, which is only the Seedream ceiling. */
export function maxBatchFor(model: ImageModelId): number {
  return model === 'gpt-image-2' ? 1 : MAX_BATCH_SIZE
}
```

and the renderer, which now enumerates the variants that differ instead of quoting the ceiling alone (`src/lib/help/knowledge-facts.ts:147`):

```ts
export function renderImageCosts(): string {
  const unit = IMAGE_CREDITS_PER_IMAGE === 1 ? 'credit' : 'credits'
  const exceptions = (Object.keys(AI_IMAGE_MODELS) as ImageModelId[])
    .filter((id) => maxBatchFor(id) !== MAX_BATCH_SIZE)
    .map((id) => `${AI_IMAGE_MODELS[id].label}: ${maxBatchFor(id)} per request`)
  const suffix = exceptions.length > 0 ? ` (${exceptions.join('; ')})` : ''
  return `- AI Image: ${IMAGE_CREDITS_PER_IMAGE} ${unit} per image, up to ${MAX_BATCH_SIZE} images per batch${suffix}`
}
```

The enumeration matters more than the helper. Hardcoding "except GPT Image 2" would have been correct today and wrong at the next model. Deriving the exception list from `maxBatchFor` over the registry keys means a fourth model with a different cap names itself in the help text with no content edit — which is the property the whole rebuild was for, now applied to the exception rather than only to the rule.

## Why This Matters

"It came from a constant" feels like proof because it eliminates the failure mode everyone is looking for. Hand-copied facts rot when the source changes; a reference cannot rot that way. So the reviewer's attention goes to *is this imported?* and stops there, and a sentence whose number is right but whose **scope** is wrong sails through — it has the exact surface signature of a correct one.

The scope error is also invisible at the renderer. Nothing at `src/lib/help/knowledge-facts.ts:156` says `MAX_BATCH_SIZE` is Seedream-only; the name says the opposite. The evidence is in a different file, in a ternary, in a route. A rebuild that touches thirty renderers is not going to open thirty enforcement sites unless the practice says to.

And the guard suite is orthogonal to it by construction. `src/lib/ai/__tests__/help-prompts.test.ts:87` opens a family named *"derivation, not transcription"*, and its assertion (lines 105-106) is:

```ts
expect(selfServe).toContain(block)
expect(staff).toContain(block)
```

where `block` is `renderImageCosts()` (line 92). That asserts the prompt contains whatever the renderer emitted. It is equally true when the renderer emits a lie. The unit test one level down (`src/lib/help/__tests__/knowledge-facts.test.ts:109`) is no better:

```ts
it('states the per-image cost and batch cap from their constants', () => {
  const out = renderImageCosts()
  expect(out).toContain(`${IMAGE_CREDITS_PER_IMAGE} credit per image`)
  expect(out).toContain(`${MAX_BATCH_SIZE} images per batch`)
})
```

Both sides of that comparison come from the same constant, so it is a tautology with respect to the bug. It passed on the false sentence and it passes on the corrected one, unchanged. This is the same shape as [a structural test guard that greps for a helper name](structural-test-guards-that-match-the-import-not-the-call.md): the assertion observes a proxy — *the number is the constant* — instead of the thing, *the number is what the user will get*.

Worth stating plainly: at `origin/main` no test imports `maxBatchFor`. The correctness of the help sentence is now **structural** — the renderer and the route call the same helper, so they cannot disagree — not test-enforced. A test that fixes a model and asserts the help text agrees with `maxBatchFor` for it would close that, and is the natural follow-up.

## When to Apply

- Any single-source-of-truth or derive-don't-transcribe refactor. The refactor's own success criterion ("it comes from the constant") is the thing that hides this class of bug, so build the enforcement-site sweep into the refactor rather than leaving it to review.
- Any code that generates **user-facing claims about system limits** — help assistants, FAQ pages, tooltips, error copy, onboarding text, API docs. The blast radius of a wrong sentence here is a user who plans around a number the server refuses.
- Any time a `MAX_*` / `*_LIMIT` constant exists in a module that also contains per-variant branching on that same quantity. That combination is the signature; `maxReferenceImagesFor` sitting twenty lines from a bare `MAX_BATCH_SIZE` was a visible one.
- When reviewing a PR whose diff shows a renderer importing a constant, open the constant's enforcement sites before approving. The diff alone cannot show you the ternary.

## Examples

Four sites read this one quantity, and each got it wrong differently — which is the point. Two open-coded the branch, one omitted it, and one hedged around it. All "after" citations are `origin/main` (PR #443, merge `e437b8da`).

**1. The route — the actual enforcement** (`src/app/api/ai-images/route.ts:130`):

```ts
// before
const maxBatch = isGpt ? 1 : MAX_BATCH_SIZE
// after
const maxBatch = maxBatchFor(model as ImageModelId)
```

**2. The help renderer** — the false sentence, and the one site that failed by *omitting* the branch rather than duplicating it. It quoted the constant unconditionally, which is exactly why it looked correct: there was no ternary on screen to notice. Before, for `gpt-image-2`, a user asking the assistant got:

```
- AI Image: 1 credit per image, up to 4 images per batch
```

while the route returns one image. After, the same renderer emits the exception it derives:

```
- AI Image: 1 credit per image, up to 4 images per batch (GPT Image 2: 1 per request)
```

**3. The studio UI** (`src/components/ai-images/ImagePromptBar.tsx:396`) — the quantity pills:

```tsx
// before
{Array.from({ length: MAX_BATCH_SIZE }, (_, i) => i + 1).map(n => (
// after
{Array.from({ length: maxBatchFor(model) }, (_, i) => i + 1).map(n => (
```

Note the third site was already *behaviourally* correct: an outer `{model === 'gpt-image-2' ? ...}` at line 390 swaps the pill row for the copy "Generates 1 image per request", so no user ever saw four pills for GPT. That is why it went unnoticed — a fourth open-coded branch was compensating for the third. The pills now derive their count regardless, so the compensating branch is no longer load-bearing for correctness.

**4. The FAQ answer** (`src/lib/help/faq-entries.ts:81`) — the one place the fix did *not* switch to the helper. It still imports `MAX_BATCH_SIZE` and hedges in prose instead:

```ts
// ... generate — up to ${MAX_BATCH_SIZE} images per batch, though some models return
// a single image per request. ...
```

with a comment explaining why: the prose is the general case, and the per-model exceptions ride in the rendered cost bullet from `renderImageCosts()`. This is a legitimate variant of the practice — a sentence that is true *because it is hedged* rather than true because it enumerates — but it is the weaker form: nothing fails if a future model makes the hedge wrong. Prefer enumeration where the copy can carry it.

## Related Lessons

- [Structural test guards that match the import, not the call](structural-test-guards-that-match-the-import-not-the-call.md) — the sibling failure: a check that verifies a proxy for the property instead of the property itself. Different mechanics (regex/mock binding vs. constant scoping), same meta-lesson.
- [Carousel content transform: triple synchronized sites](../code-quality/carousel-content-transform-triple-synchronized-sites.md) — the inverse failure in the same single-source-of-truth family. There the shared source was *absent* and logic was copy-pasted; here a shared source existed and was correctly referenced, and the gap was that its scope did not cover every consumer's actual constraint.
