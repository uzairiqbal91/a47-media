---
title: "An empty POST to a Higgsfield Kling endpoint queues a paid job — map a model's parameters through /estimate with wrong-typed values instead"
category: integration-issues
module: studio
date: 2026-09-18
problem_type: integration_issue
component: service_object
severity: medium
symptoms:
  - "POST {} to kling-video/v3.0/std/text-to-video and /pro/text-to-video returned 200 with a request_id and queued two real paid jobs; Seedance and Grok endpoints answered 400 'prompt is a required property' to the same probe"
  - "The two accidental Kling jobs failed on their own within seconds and were not billed — by luck, not by design"
  - "GET on a real model route answers 405 while a fake slug answers 404 model_not_found, so GET cannot tell a valid parameter set from an invalid one"
  - "GET /models with no search term caps at 78 rows, so a model can exist and still be missing from the unfiltered catalogue"
  - "Seedance 2.5 is token-metered: /estimate returns a pricing_description formula instead of a usd figure (720p 16:9 5 s is about $2.31 list, not the console's $0.144/s headline)"
root_cause: missing_validation
resolution_type: code_fix
related_components:
  - "src/lib/studio/higgsfield-client.ts"
  - "src/lib/studio/queue.ts"
  - background_job
  - payments
tags:
  - higgsfield
  - kling
  - seedance
  - studio
  - provider-integration
  - api-probing
  - paid-job-safety
  - eng-721
---

# An empty POST to a paid generation endpoint can queue a real job — probe Higgsfield through `/estimate` and `/models`, never the model path

## Problem

While building Studio (ENG-721, PR #994) I needed to learn which Higgsfield model endpoints existed and what fields they accepted. I sent `POST {}` to the model paths on `https://api.higgsfield.ai` (also reachable as `platform.higgsfield.ai`), expecting every model to answer with a "prompt is required" validation error. Two Kling endpoints instead accepted the empty body and queued real, billable jobs. Nothing was charged in the end, but only because both jobs happened to fail on Higgsfield's side — not because anything we did stopped them.

## Symptoms

- `POST {}` to `bytedance/seedance-2.5/*` and `xai/grok-imagine-image-2.0` answered 400 `{"detail":": 'prompt' is a required property"}` — the expected shape.
- `POST {}` to `kling-video/v3.0/std/text-to-video` and `kling-video/v3.0/pro/text-to-video` answered 200 `{"status":"queued","request_id":"..."}` — two paid jobs in Higgsfield's queue with no prompt.
- `POST /requests/{id}/cancel` on each answered 400 `Request is in progress`; cancel is only honoured while a request is still queued.
- Both jobs reached `status: "failed"`, `error: "Generation failed"` within about 30 seconds. Higgsfield does not bill failed or nsfw outcomes, so the cost was $0 by luck.

## What Didn't Work

- **Assuming validation is uniform across models.** It is per model. A required-field error from one family (Seedance, Grok) says nothing about another (Kling). A missing `prompt` is not guaranteed to be rejected anywhere.
- **`GET` on a model path as an existence check.** Every model path answers 405 to GET whether or not the slug exists, so a 405 proves nothing. (The auto memory note "an-empty-post-can-queue-a-paid-job" (auto memory [claude]) originally suggested "405 = route exists"; that is wrong and this doc supersedes it.)
- **Cancelling after the fact.** By the time the 200 came back and I read it, the jobs were already `in_progress` and cancel was refused. Cancel is not a safety net for a probe.
- **Sending an unknown field to see whether it is accepted.** Unknown keys are silently ignored, so the absence of an error for a made-up key proves nothing about the schema.

## Solution

Two vendor endpoints answer every question a probe needs without ever enqueueing, and the Studio code now routes all pre-flight traffic through them.

**1. `POST /estimate/{model-slug}` runs the model's input validation and prices the body, but never queues.** A deliberately wrong-typed value makes it reply with the allowed set, which is how the option lists in `src/lib/studio/models.ts` were confirmed (the file header at `models.ts:4-6` records this). A valid body answers with a price.

**2. `GET /models?search=<term>` answers existence and output type.** The unfiltered list caps at 78 rows and ignores paging parameters, so search one family at a time.

The exact probe recipe, with the responses observed on 2026-09-18:

```bash
AUTH='Authorization: Key <KEY_ID>:<KEY_SECRET>'
BASE=https://api.higgsfield.ai

# Existence and output type — never enqueues
curl -s -H "$AUTH" "$BASE/models?search=kling"
# 200 {"total":N,"items":[{"slug":"kling-video/v3.0/std/text-to-video","title":"...",
#      "description":"...","operation_type":[...],"output_type":"video",
#      "base_credits":...,"input_schema":null}, ...]}
# A slug Higgsfield does not know answers 404 {"detail":"model_not_found"} on a POST
# (observed on the model path during the incident; use /models?search= for existence instead)

# Allowed values — send a WRONG TYPE on the field you are asking about
curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"prompt":"x","resolution":"zzz"}' "$BASE/estimate/bytedance/seedance-2.5/text-to-video"
# 400 ... resolution: 'zzz' is not one of ['480p', '720p']

curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"prompt":"x","duration":"zzz"}' "$BASE/estimate/bytedance/seedance-2.5/text-to-video"
# 400 ... duration: 'zzz' is not of type 'integer'

curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"prompt":"x","duration":999}' "$BASE/estimate/bytedance/seedance-2.5/text-to-video"
# 400 ... duration: 999 is greater than the maximum of 30

# An unknown key is IGNORED — no error, so this proves nothing:
#   {"prompt":"x","made_up_field":1} -> 200 estimate

# Price — a valid body
curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"prompt":"x","duration":5,"aspect_ratio":"16:9"}' "$BASE/estimate/kling-video/v3.0/std/text-to-video"
# 200 {"type":"estimate","credits":"5.040","usd":"0.315","discount":{...}}

# Token-metered models return a FORMULA, not a number
curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"prompt":"x","duration":5,"resolution":"720p","aspect_ratio":"16:9"}' \
  "$BASE/estimate/bytedance/seedance-2.5/text-to-video"
# 200 {"type":"description","pricing_description":"Token-metered pricing. Billable video
#      tokens = ceil((input video seconds + generated video seconds) × output width × output
#      height × 24 fps / 1024)... each 1,000 video tokens cost $0.0214..."}   <- no usd field
```

Where this lives in the code (PR #994):

- `src/lib/studio/higgsfield-client.ts:7-9` — the header comment records the incident and the rule: `submit` refuses a request without a prompt, and `estimate` is the only probe the code may send.
- `src/lib/studio/higgsfield-client.ts:145-148` — `submitGeneration` throws `HiggsfieldError('Refusing to submit a generation without a prompt.', 0, 'validation')` before `request()` is called, so no bytes leave the process.
- `src/lib/studio/higgsfield-client.ts:192-199` — `estimateGeneration` posts to `/estimate/${endpoint}` and returns `{ usd, credits, description }`, with `usd: null` when the reply is a `pricing_description` rather than a figure.
- `src/lib/studio/higgsfield-client.ts:221-261` — `listCatalogue` assembles the model list from a fixed term list (`CATALOGUE_SEARCHES`) because of the 78-row cap, and de-duplicates by slug.
- `src/lib/studio/queue.ts:248-257` — `drainQueue` calls `estimateGeneration` before `submitGeneration`, re-prices the row when Higgsfield returns a `usd` (the daily cap it used to re-check was removed in ENG-828), and lets a `validation` error from the estimate fail the job before submit (`queue.ts:253`).
- `src/lib/studio/models.ts:171-189` — `SEEDANCE_DIMENSIONS` and `seedanceUsd` computes the token-metered list price from the published formula, because the estimate endpoint gives Seedance no dollar figure (720p 16:9 5 s comes to about $2.31; the console's "$0.144/s" headline understates it).
- `src/lib/studio/__tests__/higgsfield-client.test.ts:15-19` — "refuses to submit without a prompt before any network call" asserts the throw and `expect(fetchMock).not.toHaveBeenCalled()`.

## Why This Works

A model endpoint is paid from the first byte: the 200 that confirms "this route exists" is the same 200 that confirms "you now owe for a job". There is no read-only verb on that path (GET is 405 for everyone), so the only safe probes are endpoints whose contract is to answer without side effects. `/estimate` shares the model's JSON-schema validator — the error strings are jsonschema's own (`is not one of`, `is not of type`, `is greater than the maximum of`) — so a wrong-typed value extracts the allowed set exactly as the real endpoint would enforce it, and a valid body returns the price the real endpoint would charge. `/models` answers existence from the catalogue rather than by attempting the job.

In code, the two guards are placed at the boundaries that matter: the client refuses a prompt-less body before the network call (a body without a prompt has no legitimate reason to be submitted, so this costs nothing), and the queue asks for an estimate first, which both validates the body and produces the number the budget gate checks.

## Prevention

- **Never send a POST to a paid generation path as a probe.** Use `GET /models?search=` for existence and `POST /estimate/{slug}` for schema and price. If a POST to the real path is unavoidable, send a deliberately wrong TYPE on a required field so validation fails before enqueue — and still read the reply for a `request_id` and cancel at once.
- **Do not trust one model's validation for another.** Per-model schemas differ; confirm each slug you add against `/estimate`.
- **Do not read "no error" as "accepted".** Unknown keys are ignored. Only a wrong-typed value on a key you care about tells you whether the key exists and what it accepts.
- **Keep the client guard.** `submitGeneration` must keep refusing a prompt-less body before any fetch, and the test at `higgsfield-client.test.ts:15` must keep pinning `fetchMock` untouched.
- **Keep estimate ahead of submit in the queue.** `drainQueue` prices through `/estimate` before `submitGeneration`; anything that reorders these two calls reopens both the cost and the validation gap.

### Applying to a new model

1. `GET /models?search=<family>` — confirm the slug and `output_type`; note `operation_type` for whether it takes an image.
2. `POST /estimate/<slug>` with `{"prompt":"x"}` — read the 400 to learn the required fields.
3. For each option you want to expose, `POST /estimate/<slug>` with a wrong-typed value (`"zzz"`, `999`) and copy the allowed set or bounds into the model's `options` in `src/lib/studio/models.ts`.
4. `POST /estimate/<slug>` with a valid body — record `usd` or, if the reply is `type: "description"`, derive a formula the way `seedanceUsd` does and put it behind `previewUsd`.
5. Add the endpoint to `buildSubmission` in `models.ts` and confirm the body always carries `prompt`; the client will refuse it otherwise.
6. Only then run one real job through the Studio UI on staging, with the shortest length and lowest quality the model allows.

## Related Issues

- PR #994 — ENG-721: Studio, staff-only image and video generation through Higgsfield inside Mission Control.
- `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md` — the adjacent pattern for a different provider (BytePlus concurrency limits); same shape of "our own queue in front of a paid vendor", different failure.
- Auto memory note "an-empty-post-can-queue-a-paid-job" (auto memory [claude]) — the same-day capture; its "GET 405 = route exists" line is superseded by this doc.
