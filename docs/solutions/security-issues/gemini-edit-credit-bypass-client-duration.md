---
title: "Gemini Omni edit — credit-bypass from client-supplied duration"
category: security-issues
tags: [billing, credits, security, gemini, ai-videos, authorization, credit-bypass, refund]
module: AI Videos
date: 2026-07-14
severity: p1
symptom: "Client can send duration:1 on a 10s Gemini edit and be billed 1 credit instead of 10; the billed length came from client-supplied duration the server never verified"
root_cause: "Credit charge derived from a client-supplied quantity (safeOptions.duration) with no server-side verification of the real produced length"
files_modified:
  - src/app/api/ai-videos/route.ts
  - src/lib/ai/gemini-video-provider.ts
  - CLAUDE.md
related:
  - docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md
  - docs/solutions/integration-issues/signed-url-uploads-server-side-invariants-pr-review.md
  - docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md
  - docs/solutions/database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md
  - docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md
  - docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md
---

# Gemini Omni edit — credit-bypass from client-supplied duration

> **Pattern in one line:** never bill off a client-supplied quantity — charge the max cap upfront, then reconcile downward from a server-observed provider signal (here, `usage.output_tokens_by_modality[video].tokens`). This is the same trust-the-client class as [signed-url-uploads-server-side-invariants](../integration-issues/signed-url-uploads-server-side-invariants-pr-review.md) (there: `fileSize`; here: `duration`).

## Problem

The AI Videos API had a credit-bypass vulnerability specific to the Google Gemini Omni Flash provider. Gemini "edit" jobs (video-to-video, where a user uploads a clip and the model transforms it) billed credits off the **client-supplied `duration`** field. Because the server trusted a quantity that only the browser computed, a hand-crafted request could underpay for a full-cost generation.

The route (`src/app/api/ai-videos/route.ts`) derived the billable length like this:

```ts
const isGoogleEditReq = provider === 'google' && ...editVideoUrl
const minDurationForModel = provider === 'google' ? (isGoogleEditReq ? 1 : 10) : ...
const rawDuration = Number(safeOptions.duration ?? 5)
const duration = Math.min(Math.max(Math.round(rawDuration), minDurationForModel), maxDurationForModel)
const perVideoCost = calculateVideoCreditCost(model, billableDuration, resolution) // 1 cr/s @ 720p
```

For a Google edit request, `minDurationForModel` was `1`, so the billable duration was whatever the client sent, merely clamped to `[1, 10]`. That value was then deducted upfront via `deduct_credits`. In normal use the browser reads the uploaded clip's real length and sends it honestly — but nothing on the server verified it, so the field was forgeable. Charging money against a client-trusted number is the core defect.

This was flagged by a commit security review as "credit-bypass in `src/app/api/ai-videos/route.ts`".

## Symptoms

- No user-visible error and no failure — a silent revenue loss. Nothing in the app logs or UI signals that anything went wrong; the video generates normally and completes.
- A crafted `POST /api/ai-videos` with `provider: 'google'`, an `editVideoUrl`, and `duration: 1` would charge **1 credit** for a full ~10-second edit.
- That 10-second edit actually costs ~$1.11 to produce and should bill **10 credits** — a ~90% underpayment per exploited request, repeatable at will.
- Because the deduction succeeds and the render succeeds, the discrepancy only surfaces via a manual audit of `credit_cost` vs. produced clip length, or via the security review that caught it.

## What Didn't Work

Three approaches were considered; the first was the vulnerability itself, the second worked but was too narrow, and the third was chosen.

1. **Bill the edit by the client-read source length (the original design).** This is exactly what shipped and exactly what was exploitable. Trusting any client-supplied quantity for a monetary charge is unsafe regardless of how honest the normal client is. Rejected — it is the bug.

2. **Derive the length from the Gemini Files API upload metadata** (`videoMetadata.videoDuration`, e.g. `"10s"`). A probe confirmed this field is present and server-observed, and it does work for edit jobs — the server sees the true source length rather than a client claim. But it only covers the **edit** path (generate has no uploaded source to read), and it required extra plumbing to thread the value back out of the upload helper. Built first, then replaced by option 3 because it was narrower and more complex.

3. **Read the ACTUAL produced length from the provider's response usage tokens (chosen).** Universal — it covers **both** generate and edit with one mechanism — simpler (a single number off the response), and it bills exactly what the model produced rather than what any input claimed.

## Solution

The fix has two parts: charge the fixed maximum upfront (never trusting the client), then reconcile downward using a server-observed signal from Gemini's own response.

### Route: charge the cap upfront, refund to real output

**Before** — edit charge came from the client's `duration`, clamped to `[1, 10]`:

```ts
const isGoogleEditReq = provider === 'google' && ...editVideoUrl
const minDurationForModel = provider === 'google' ? (isGoogleEditReq ? 1 : 10) : ...
// billable duration = client-supplied value, clamped
```

**After** — both generate and edit charge the 10s cap upfront (`minDurationForModel` is `10` for google, so the clamp forces `[10, 10]`):

```ts
const maxDurationForModel = provider === 'google' ? 10 : (isSeedance2Model ? 15 : (provider === 'byteplus' ? 12 : 15))
const minDurationForModel = provider === 'google' ? 10 : (provider === 'byteplus' ? 4 : 2)
```

Then, in the google dispatch branch, after a successful `generateGeminiVideo`, refund down to the real output length:

```ts
// Fair billing (secure): we charged the 10-credit cap upfront (never trusting the
// client's duration). Now refund down to the ACTUAL clip the model produced, read
// from the response usage tokens — server-observed, so a short edit pays its real
// length while a crafted request can't underpay.
let creditCost = perVideoCost
if (typeof result.outputSeconds === 'number') {
  const billedSec = Math.min(Math.max(result.outputSeconds, 1), 10)
  const actualCost = calculateVideoCreditCost(model, billedSec, resolution)
  const refund = perVideoCost - actualCost
  if (refund > 0) {
    await refundVideoCredits(serviceClient, rowId, user.id, refund, `billed to ${billedSec}s output`)
    creditCost = actualCost
  }
}
// ...then persist credit_cost: creditCost on the completed row
```

`refundVideoCredits` is idempotent per `p_video_gen_id` (one refund per row), so a single partial refund on success is safe — **but the safety comes from this route's call discipline, not from the guard.** The reconcile fires only after a `status = 'pending' → 'completed'` CAS claims the row, and the failure path refunds only from the mutually exclusive `catch`/cancel arm, so exactly one refund event can ever reach a given row. The route encodes this deliberately: on a post-generation DB write failure it leaves the row `pending` for the stale-recovery cron rather than refunding inline, precisely to *"keep a single refund path"*.

Do not generalize the sentence above into "partial refunds are safe because the guard is idempotent." The guard is one-shot per row and neither amount- nor reason-aware, so it cannot arbitrate between two different refunds landing on the same row — a later cap-then-reconcile provider reused this billing shape without the CAS discipline and silently forfeited the remainder. See [`a-one-shot-refund-guard-cannot-serve-two-mutually-exclusive-refunds`](../conventions/a-one-shot-refund-guard-cannot-serve-two-mutually-exclusive-refunds.md).

See also [refund-credits-video-gen-id-table-scoped-guard-silent-noop](../database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md) — the guard is scoped to `ai_video_generations`, so the reconcile refund must pass a matching `video_gen_id` (the row id) or it silently no-ops.

### Provider: derive the real length from usage tokens

`src/lib/ai/gemini-video-provider.ts` gained a helper that reads how much video the model actually produced, from the response's per-modality token accounting:

```ts
/** Video output tokens per second of 720p (probe-verified: 57,920 tok = 10s). */
const VIDEO_TOKENS_PER_SECOND = 5792

function outputVideoSeconds(data: Record<string, unknown>): number | undefined {
  const usage = data.usage as { output_tokens_by_modality?: Array<{ modality?: string; tokens?: number }> } | undefined
  const tokens = usage?.output_tokens_by_modality?.find(m => m.modality === 'video')?.tokens
  if (typeof tokens !== 'number' || tokens <= 0) return undefined
  return Math.max(1, Math.round(tokens / VIDEO_TOKENS_PER_SECOND))
}
```

`generateGeminiVideo` now returns `outputSeconds: outputVideoSeconds(data)` alongside the video URL. When the usage block is missing, it returns `undefined`, and the route falls back to charging the full cap — so a missing signal never underbills.

## Why This Works

Billing no longer depends on **any** client-supplied quantity. The upfront charge is a fixed maximum (10 credits / 10s), so the worst a crafted request can do is pay the full price. The only variable — how much to refund — is derived from `usage.output_tokens_by_modality[video].tokens`, which the provider returns based on what it actually generated. The client cannot influence that number.

The fallback is deliberately safe-by-default: if the usage block is absent (`undefined`), no refund is issued and the full cap stands. The failure mode is overbilling-then-nothing, never underbilling.

Honest use is unchanged. A 4-second edit: charged 10 upfront, refunded 6, nets **4**. A generate job: fixed ~10s output (two independent live probes both returned 57,920 video tokens = 10.005s), so the refund is `0` and it nets **10**. The mechanism self-corrects if Gemini ever changes generate length, because the refund is always computed from the real output rather than an assumption.

## Prevention

- **Never derive a monetary charge from a client-supplied quantity** — duration, size, count, or any field the browser sends. Treat every such field as forgeable. (Same lesson, different field, as the signed-URL `fileSize` invariant.)
- **Charge the maximum defensible amount upfront, then reconcile downward** using a server-observed signal from the provider's own response. Overbill-then-refund is safe; trust-then-bill is not.
- **Prefer the provider's usage/token accounting as the billing source of truth** when it exposes one — it reflects what was actually produced and is outside client control.
- **Probe-verify provider constants** (here, 5,792 tokens/second) with live calls rather than trusting docs. This session's verification: `tsc` clean, plus two independent live generate probes both returning 57,920 video tokens = 10.005s.
- Add "does any charge trace back to a client-supplied number?" to the code-review checklist for every new paid provider integration.
