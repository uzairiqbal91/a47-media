# Credit Pricing Reference

**Last updated:** 2026-08-21

This is the central current reference for A47 credit pricing. The executable sources listed below
are authoritative when this document and an older plan or brainstorm disagree. Historical plans may
retain the prices proposed or implemented at the time; they are not current commercial policy.

## Credit value and packages

There is no single fixed dollar value for a credit. The effective value depends on the package:

| Package | Credits | Price | Effective price/credit |
|---|---:|---:|---:|
| Starter | 60 | $15 | $0.250 |
| Basic | 300 | $60 | $0.200 |
| Standard | 600 | $110 | $0.183 |
| Pro | 1,800 | $310 | $0.172 |
| Enterprise | 3,600 | $600 | $0.167 |

New accounts receive 30 credits.

Authoritative source: `src/lib/credits/constants.ts` (`PRICING_TIERS`,
`DEFAULT_CREDIT_BALANCE`).

## Current supported products

DashScope stock voices (`qwen3-tts-flash`) use the same customer rate as ILMU: 1 credit per 1,500
billable input characters, rounded up with a minimum 1-credit charge. Alibaba's
Singapore/International list price is $0.10 per 10,000
input characters, with free output audio; see [dashscope-tts-pricing.md](dashscope-tts-pricing.md).

| Product | Current charge |
|---|---|
| AI Images — Seedream 5.0, Seedream 5.0 Pro, GPT Image 2, Nano Banana Pro | 1 credit per generated image; GPT Image 2 and Nano Banana Pro are limited to one image per request, while Seedream supports up to four |
| AI Voice — stock or cloned voice | 1 credit per 1,500 billable input characters, rounded up; minimum 1 credit per generation |
| Legacy Qwen3 voice clone creation | 2 credits per clone; using the clone for voiceover retains the normal character-based AI Voice price |
| Qwen-Audio voice clone creation | Not released: no customer price is approved until the paid Singapore pilot records provider cost and a named approver selects a whole-credit charge |
| Standard AI Video | 1 credit/output-second at 720p; 2 credits/output-second at 1080p |

Authoritative sources:

- Images: `src/lib/ai/ai-image-models.ts` (`IMAGE_CREDITS_PER_IMAGE`, and `maxBatchFor()` for the
  per-model batch limits above — help content derives both, so this table must not disagree with them)

> **Nano Banana Pro margin, unresolved (added 2026-08-26).** It shipped at the same flat 1 credit as
> every other image model, which at $0.167–$0.25 per credit is the thinnest per-image margin in the
> studio against Gemini 3 Pro Image's list price. No approver is recorded for that price. It is
> deliberately left as-is rather than changed inside an unrelated PR; repricing is its own decision
> and needs the provider cost measured first, the way the Qwen-Audio row above is being handled.
- Voice: `src/lib/ai/ai-voice-models.ts` (per-model character rate, `calculateVoiceCreditCost()`)
- Legacy voice clones: `src/lib/ai/voice-clones.ts` (`VOICE_CLONE_COST`)
- Qwen-Audio release/pricing gate: [dashscope-qwen-audio-voice-cloning-pilot.md](dashscope-qwen-audio-voice-cloning-pilot.md)
- Standard video: `src/lib/ai/ai-video-models.ts` (`calculateVideoCreditCost()`)

## Video pricing exceptions

The standard video rate is not the complete rule for every model:

- Seedance 2.0 reference-video generations reserve credits using combined input/output duration,
  model variant, and resolution, then reconcile downward from provider completion tokens.
- Seedance 2.5 reserves against effective duration and input tier, then settles from
  `usage.total_tokens`. Current examples: 4 seconds without a reference video reserves 8 credits;
  4 seconds with a 10-second reference video reserves 16 credits; 10 seconds without a reference
  video reserves 19 credits.
- Gemini Omni Flash uses a 10-credit cap for its approximately 10-second generation/edit path and
  reconciles edits from provider-observed output duration.
- Kling Motion Control reserves the orientation cap: 10 credits for image orientation and 30
  credits for video orientation, then reconciles to observed output.

Full provider-cost and margin analysis is in
[video-model-pricing.md](video-model-pricing.md). The live exception implementations are
`src/lib/ai/seedance-2-5-pricing.ts`, `src/lib/ai/gemini-video-provider.ts`, and
`src/lib/ai/ai-video-models.ts`.

## Legacy content workflow

The older `/create` content-output workflow has these configured costs:

| Output format | Cost |
|---|---:|
| Text | 1 credit |
| Graphic | 5 credits |
| Audio | 10 credits |
| Video | 30 credits |

Authoritative source: `src/lib/credits/content-costs.ts` (`CONTENT_CREDIT_COSTS`).

## Billing behavior

Supported generation paths deduct credits before the provider call. A confirmed provider or
storage failure refunds the stored charge through the generation-type-specific refund path.
Successful model-aware jobs may receive a partial reconciliation refund. An indeterminate
deduction is not automatically refunded until the ledger outcome is known.

## Retired surfaces

Story Studio, Reels/Paper Explainer, and AI Avatars were retired on August 20, 2026. Their old
pricing notes and code remain only for incident containment, data preservation, security, and safe
removal. They must not be used as current product pricing or extended with new billing behavior.
