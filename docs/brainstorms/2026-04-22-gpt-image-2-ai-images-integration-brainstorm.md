# Brainstorm: GPT Image 2 Integration on AI Images Page

**Date:** 2026-04-22  
**Status:** Ready for planning

---

## What We're Building

Add GPT Image 2 as a second image generation model on the `/dashboard/ai-images` page, alongside the existing Seedream 5.0. Users switch between models via a tab/toggle at the top of the form, similar to how `ModelTabSelector` works on the AI Videos page.

**OpenRouter model ID**: `openai/gpt-5.4-image-2` — available via the existing `OPENROUTER_API_KEY`, no new credentials needed.

---

## Why This Approach

### Model Tab/Toggle

A tab or toggle at the top of the image generation form lets users explicitly choose their model. When GPT Image 2 is selected, model-specific controls appear (quality tier, size options, transparent background). When Seedream is selected, the existing form renders unchanged.

This mirrors the existing `ModelTabSelector` pattern from AI Videos — already familiar to the team and users.

---

## Key Decisions

### 1. Page & Entry Point
- **Page**: `/dashboard/ai-images` (no new page or route)
- **UI**: Tab or toggle at top of `ImagePromptBar` or above it
- **Always available**: Uses `OPENROUTER_API_KEY` which is already required — no separate key or feature flag needed.

### 2. Model-Specific Controls (GPT Image 2 only)
| Control | Options | Notes |
|---|---|---|
| Quality | Low / Medium / High | Default: `medium` (not `high` — avoid surprise costs) |
| Size | 1024×1024 / Portrait 1024×1536 / Landscape 1536×1024 | vs Seedream's hardcoded `2K` |
| Background | Opaque / Transparent | Transparent only available for PNG/WebP |
| Batch | 1–4 images | Same as Seedream |

Controls **not** shown for Seedream (form unchanged for that model).

### 3. Credits
- **1 credit per image** regardless of model or quality tier
- User absorbs no extra cost — A47 absorbs the provider cost difference
- Revisit if GPT Image 2 usage spikes costs significantly

### 4. API Architecture
- **Via OpenRouter** — `openai/gpt-5.4-image-2` is available on OpenRouter using the existing `OPENROUTER_API_KEY`. No new credentials, no direct OpenAI account or org verification required.
- **Pricing via OpenRouter**: $8/M input, $15/M output (cheaper output than direct OpenAI at $30/M)
- **Call pattern**: Uses `modalities: ["image", "text"]` — identical to the existing `callOpenRouterImageGen()` function in `openrouter.ts` (line 281) which already handles this for Gemini image gen
- **Response**: base64-encoded image data URL → decode → upload to Supabase `ai-generated-images` bucket (same flow already in place)
- **No SSRF changes needed**: Response is base64, not a URL — no host allowlist update required
- **New constant**: `GPT_IMAGE_2_MODEL = 'openai/gpt-5.4-image-2'` in `openrouter.ts` or `ai-image-models.ts`

### 5. DB Changes
- **No schema changes** — `ai_image_generations` table stores `model` field already? Check.
  - If not: add `model VARCHAR DEFAULT 'seedream-5-0'` column
  - Also store `quality` and GPT-specific params in existing or new columns
- Existing rows default to `seedream` — no backfill needed

### 6. Graceful Degradation
- No special key check needed — OpenRouter is already required for the platform
- API route validates `model` param — unknown model → 400 error
- If OpenRouter itself is down/misconfigured, existing error handling covers it

---

## Implementation Scope

### Backend
1. `src/lib/ai/openrouter.ts` — add `GPT_IMAGE_2_MODEL = 'openai/gpt-5.4-image-2'` constant; extend `callOpenRouterImageGen()` to accept a `model` param (currently hardcoded to Gemini)
2. `src/lib/ai/ai-image-models.ts` — add GPT Image 2 size constants (`1024x1024`, `1024x1536`, `1536x1024`), quality type (`low | medium | high`), export model ID
3. `src/app/api/ai-images/route.ts` — add model branching: if `model === 'gpt-image-2'` call OpenRouter image gen path, else existing Seedream path. Accept `quality` and `size` params when model is GPT Image 2.
4. No SSRF changes — response is base64, not a URL

### Frontend
1. Model tab/toggle component (or reuse/adapt `ModelTabSelector`)
2. Conditional quality/size/background controls when GPT Image 2 is active
3. `ImagePromptBar.tsx` or parent page — wire up model state

### Not in scope
- Negative prompt for GPT Image 2 (not supported)
- Reference images for GPT Image 2 (supported by API but adds complexity — defer)
- Transparent background download flow (browser handles PNG with alpha correctly)
- Enhance-prompt for GPT Image 2 (Seedream-specific system prompt — defer)
- Batch API pricing (Vercel route can't use async batch — defer)

---

## Open Questions

*All resolved during brainstorm.*

### Resolved
- **OpenRouter?** → YES — available as `openai/gpt-5.4-image-2`. Uses existing `OPENROUTER_API_KEY`. No new credentials needed.
- **Credits?** → 1 credit per image, same as Seedream. No tier pricing.
- **Model selector UX?** → Tab/toggle at top of form.
- **API key?** → No new key needed. Ships immediately using existing OpenRouter key.

---

## Risk Notes

1. **OpenRouter model ID**: The model ID `openai/gpt-5.4-image-2` was confirmed live on 2026-04-22. Verify it's still available before implementation — OpenRouter occasionally changes model slugs.
2. **Cost at scale**: Via OpenRouter: $8/M input + $15/M output. At medium quality per 1024×1024, estimated ~$0.04/image vs Seedream ~$0.01-0.02. With 1-credit pricing, A47 eats the ~2-3x difference. Monitor usage after launch.
3. **Response format**: `callOpenRouterImageGen()` already handles base64 decoding — the Gemini image gen path does this today. GPT Image 2 via OpenRouter returns images the same way.
4. **`ai_image_generations` schema**: May need a `model` column if not already present. Check before implementation — if missing, add `model VARCHAR DEFAULT 'seedream-5-0'` with no backfill needed.
5. **`callOpenRouterImageGen()` hardcodes model**: Currently hardcoded to `google/gemini-3-pro-image-preview`. Needs a `model` parameter added — small change, low risk.
