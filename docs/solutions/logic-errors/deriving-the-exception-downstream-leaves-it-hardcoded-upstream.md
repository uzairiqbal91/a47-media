---
title: "Deriving the exception downstream leaves it hardcoded upstream"
date: "2026-08-26"
category: "logic-errors"
module: "src/lib/ai/ai-image-models.ts, src/app/api/ai-images/route.ts"
problem_type: "logic_error"
component: "service_object"
severity: "high"
symptoms:
  - "A newly added image model offered a 4-image batch while its own per-call timeout was 240s inside a 300s function"
  - "Two paid ai_image_generations rows sat in `processing` for 70 days: no image, no refund, no error_message"
  - "The stranded rows consumed concurrency slots, so that user's 3- and 4-image requests were refused with 429 while 1-2 still worked"
  - "The help assistant stayed CORRECT throughout, because the renderer derived its exception list from the same helper that was wrong"
root_cause: "logic_error"
resolution_type: "code_fix"
tags:
  - "per-model-cap"
  - "derive-facts-not-transcribe"
  - "enumerated-exception"
  - "exhaustive-record"
  - "stranded-rows"
  - "credit-refund"
  - "ai-images"
  - "function-timeout"
related_components:
  - "background_job"
  - "payments"
---

# Deriving the exception downstream leaves it hardcoded upstream

## Problem

`maxBatchFor()` expressed a per-model batch limit as an enumerated exception over a permissive
default — `model === 'gpt-image-2' ? 1 : MAX_BATCH_SIZE` — so when a fourth image model was added in
PR #674, it silently inherited the batch of 4 tuned for a model that answers in ~15s, despite taking
~240s per call inside a 300s function.

## Symptoms

- Nano Banana Pro (`nano-banana-pro`, Google `gemini-3-pro-image`) shipped in the AI Images studio
  offering a quantity selector of 1-4, while the same PR gave it `timeoutMs: 240_000`.
- Two `gpt-image-2` rows sat in `processing` in production from **2026-06-16 to 2026-08-25** — 70
  days. Each had a matching `deduct_credits` row of `-1` and no refund; `image_url`, `error_message`
  and `deleted_at` were all null. Both belonged to one publisher (internal staff).
- Because `/api/ai-images` counts `pending`/`processing` rows toward a per-user concurrency limit of
  4 (`src/app/api/ai-images/route.ts:161`, `:170` — `MAX_USER_CONCURRENT_IMAGES` is unset in Vercel
  production, so the literal `'4'` default applies), those two rows permanently refused that user's
  3- and 4-image requests while 1- and 2-image requests still worked. Degraded to half capacity, not
  locked out — a full lockout needs 4 stranded rows, which is exactly what one 4-image Nano Banana
  batch would have produced.
- Nothing alerted. The rows were found only by querying the table by hand during a pre-merge review.

## What Didn't Work

The knowledge needed to prevent this existed in three separate places in this repo, and none of it
fired.

**1. A doc predicted this exact failure and fixed the wrong layer.** `maxBatchFor` was introduced in
PR #443 (2026-07-25) and written up in
[deriving-from-a-constant-proves-provenance-not-truth.md](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md).
That doc says, of the help-text renderer:

> The enumeration matters more than the helper. **Hardcoding "except GPT Image 2" would have been
> correct today and wrong at the next model.** Deriving the exception list from `maxBatchFor` over
> the registry keys means a fourth model with a different cap names itself in the help text with no
> content edit.

The reasoning is correct and the prediction landed exactly. But it was applied only to the
**consumer**: `renderImageCosts()` was rewritten to derive its exception list by filtering the
registry (`src/lib/help/knowledge-facts.ts:148`), while the **source of truth** kept the literal
`=== 'gpt-image-2'` the same paragraph warned about. Four weeks later the fourth model arrived, and
the renderer did exactly what it was built to do — it faithfully reported a cap that was wrong.
Deriving downstream made the lie consistent, not absent.

**2. The missing test was named, then re-verified as still missing, and read as good news.** The
same doc closes that section with:

> at `origin/main` no test imports `maxBatchFor` … A test that fixes a model and asserts the help
> text agrees with `maxBatchFor` for it would close that, and is the natural follow-up.

A `ce-compound-refresh` run on 2026-08-04 re-checked that claim specifically, confirmed it still held
("four references, none in a test file"), and recorded the doc as being in excellent shape. It was —
as a *document*. A refresh asks "is this claim still true?", and a claim of the form *nothing tests
X* being still true is an unmitigated risk being re-confirmed, not a doc being validated. Twenty-one
days later the untested function shipped the defect.

**3. A reaper exists, was built for this precise failure, and skips this table.**
`src/app/api/cron/reap-stranded-tasks/route.ts` covers `agent_tasks`, `runs`, `content_outputs`,
`ai_voice_generations` and `cloned_voices`. Its docblock for the voice sweep (`:133-145`) describes
`/api/ai-images`'s architecture without naming it:

> `/api/ai-voice` is synchronous: it charges upfront and refunds from a `catch` in the same handler,
> so anything that stops the handler from running — the 300s ceiling, a deploy mid-request, an OOM —
> takes the refund with it and leaves the row `pending`/`processing` forever with the user's credits
> gone. … a process that can be killed before its own cleanup needs something OUTSIDE it to notice.

`ai_image_generations` is the one charged table that cron does not touch (`grep -rln
ai_image_generations src/app/api/cron/` returns nothing).

**What the type checker could and could not catch.** In the same file and the same PR, the author
registered the new model in every structure TypeScript made exhaustive and missed the one it did not:

| Structure | Shape | New model added? |
|---|---|---|
| `AI_IMAGE_MODELS` (`ai-image-models.ts:44`) | `Record<ImageModelId, {...}>` — exhaustive | Yes, compiler required it |
| `VALID_MODELS` | array used for request validation | Yes, feature broke without it |
| `maxReferenceImagesFor()` | if/else chain + default `return` | Yes — but only because the cap is visible in the UI |
| `maxBatchFor()` | ternary + default `return` | **No** |

The compiler enforced the one it could. The two hand-maintained ones came down to whether the author
happened to look.

## Solution

Merged in PR #674 (2026-08-25).

**Before** (`src/lib/ai/ai-image-models.ts`, on `main` until PR #674):

```ts
export function maxBatchFor(model: ImageModelId): number {
  return model === 'gpt-image-2' ? 1 : MAX_BATCH_SIZE   // MAX_BATCH_SIZE = 4
}
```

**After** (`src/lib/ai/ai-image-models.ts:134`), with the production evidence written at the point of
use so the next reader does not have to find this doc first:

```ts
/** …
 *  GPT Image 2 and Nano Banana Pro are capped at ONE because the route fires a batch in parallel
 *  inside a single 300s function and each of these two may spend most of that budget on one image.
 *  A batch that overruns `maxDuration` is not a slow batch: the function is killed, the per-row
 *  catch never runs, the rows stay `processing` forever with the credits kept (there is no reaper
 *  for `ai_image_generations`), and the route's own concurrency guard then rejects every later
 *  request from that user with a 429 permanently. Two `gpt-image-2` rows are stranded in prod this
 *  way today. Raising either cap requires a reaper first, not a faster model. */
export function maxBatchFor(model: ImageModelId): number {
  return model === 'gpt-image-2' || model === 'nano-banana-pro' ? 1 : MAX_BATCH_SIZE
}
```

**A test now imports `maxBatchFor`** for the first time since it was written — closing the follow-up
the July doc named, 31 days later
(`__tests__/components/ai-images/image-prompt-bar-batch-clamp.test.tsx:13`). It covers a second
defect found in the same pass: `count` is React state that survives a model switch while the
quantity buttons re-render from `maxBatchFor(model)`, so choosing 4 on Seedream and then selecting a
one-per-request model still submitted 4. The route clamped it, so nothing extra was billed — but the
studio draws `count` shimmer placeholders *before* the response returns, so the user watched three
tiles that never resolved. Against the unclamped code the test fails with `expected 4 to be 1`.

`__tests__/api/ai-images-route.test.ts` pins the server side: a `count: 4` request for
`nano-banana-pro` inserts exactly one row, calls the provider once, and deducts `p_amount: 1`.

**The two stranded rows were released by hand** (2026-08-25): set to `failed` with a provenance
message, guarded `AND status = 'processing'` so a re-run is a no-op, and 2 credits refunded in a
single `refund_credits` call. Post-fix census: **0 rows in `pending`/`processing` table-wide.**

## Why This Works

The cap is not a preference about product behaviour; it is arithmetic against `maxDuration`
(`route.ts:12`). The route charges up front (`:180`), inserts rows, marks them `processing`, then
fans out N provider calls under one `Promise.allSettled` (`:275`). Failure is recorded only in the
per-row `catch` that increments `failedCount` (`:343`), and the refund is driven off that count. When
the function is killed mid-batch, **none of that code is reached** — so the row's terminal state is
never written and the credit is never returned. A per-item `catch` is not a failure path for a
failure that kills the process running it.

Returning 1 for both slow models removes the only way to construct that overrun from the client,
because `batchCount` is clamped by `maxBatchFor` before anything is charged (`:145-146`). It does not
make the handler crash-proof — a single 240s call plus upload can still be killed by a deploy — which
is why the reaper gap below stays on the list rather than being closed by this fix.

The deeper cause is that **a derived consumer inherits the correctness of its source, including its
absence.** Deriving `renderImageCosts()` from `maxBatchFor` genuinely eliminated one failure mode
(help text and route disagreeing) and created the appearance of eliminating another (the cap being
wrong). Both consumers agreed perfectly and both were wrong, which is why nothing looked broken.

## Prevention

**1. When omitting a per-variant constraint is silent and costly, make it exhaustive.** A
`Record<Id, T>` fails to compile when a variant is added without a decision; a ternary with a default
does not. This repo already does it correctly one directory over —
`EXPLICIT_MODEL_BUDGET_CAP_MS: Record<ExplicitCarouselAiImageModel, number>`
(`src/lib/content/carousel-ai-models.ts:61`):

```ts
// Adding a model to ImageModelId now fails the build until someone decides the number.
const MAX_BATCH_BY_MODEL: Record<ImageModelId, number> = {
  seedream: MAX_BATCH_SIZE,
  'seedream-pro': MAX_BATCH_SIZE,
  'gpt-image-2': 1,
  'nano-banana-pro': 1,
}
export function maxBatchFor(model: ImageModelId): number {
  return MAX_BATCH_BY_MODEL[model]
}
```

The trade-off is real: this forces a decision at every add, including for variants where the default
would have been fine. Take it wherever the wrong default costs money or strands state; skip it where
the default is merely suboptimal.

**2. When a derive-don't-transcribe refactor points at an enumerated exception, fix the enumeration
too.** "Hardcoding *except X* would be wrong at the next variant" is an argument about the predicate,
not about its readers. If it justifies changing the consumer, it justifies changing the source in the
same PR — otherwise the refactor's success (all consumers agree) is what hides the next failure.

**3. Treat "no test covers X" as a work item with an owner, not a documented fact.** A doc asserting
its own gap will be re-verified as accurate indefinitely. During a refresh, a still-true claim of the
form *nothing tests this* / *nothing monitors this* should be surfaced as an open risk rather than
counted as the doc holding up.

**4. Any handler that charges before it works needs an out-of-process backstop.** The rule is already
written in `reap-stranded-tasks` — *"a process that can be killed before its own cleanup needs
something OUTSIDE it to notice"* — and `ai_image_generations` is the charged table it does not cover.
Until it does, this census is the detection:

```sql
SELECT id, publisher_id, model, status, now() - created_at AS age
FROM ai_image_generations
WHERE status IN ('pending','processing') AND created_at < now() - interval '15 minutes'
ORDER BY created_at;
```

Any row older than a few times the route's ceiling is charged-but-undelivered. Adding
`ai_image_generations` to the existing sweep — same shape as the `ai_voice_generations` block at
`src/app/api/cron/reap-stranded-tasks/route.ts:681` — is the actual fix and is **not done**.

## Related Documentation

- [Deriving a fact from a constant proves provenance, not truth](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)
  — introduced `maxBatchFor` (PR #443), predicted this failure, and fixed the renderer. Its line-182
  claim that "no test imports `maxBatchFor`" is now **stale**: one does.
- [GPT Image 2 via OpenRouter — Timeout Tuning, DB Migration & Batch Limits](../integration-issues/openrouter-gpt-image-2-timeout-and-db-migration.md)
  — 2026-04-22. Documents the same stranded-row-and-lost-credit symptom for GPT Image 2, and carries
  the prevention rule *"Validate batch assumptions per provider"* that this incident did not apply to
  the next provider.
- [BytePlus per-account concurrency hardcoded limit silently caps jobs](byteplus-per-account-concurrency-hardcoded-limit-silently-caps-jobs.md)
  — sibling shape: a hardcoded per-variant limit shadowing the configured one.
