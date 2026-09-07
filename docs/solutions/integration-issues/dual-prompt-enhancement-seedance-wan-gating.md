---
title: "Dual Prompt Enhancement — Seedance vs Wan Model Gating"
category: integration-issues
tags:
  - video-generation
  - multi-model
  - prompt-engineering
  - dashscope
  - byteplus
  - prompt-extend
module: ai-video-generator
symptom: >-
  Prompts could be enhanced twice when using Wan models: first via our
  Claude Sonnet + Perplexity enhancement button, then via DashScope's
  native prompt_extend parameter. Result: over-embellished, semantically
  drifting video descriptions.
root_cause: >-
  Two independent prompt enhancement systems existed — our custom
  "Enhance prompt" button (Claude Sonnet via OpenRouter + Perplexity
  web search) and DashScope's native prompt_extend (their LLM rewrites
  prompt server-side, default true). Without model-aware gating, both
  could run on the same prompt for Wan models.
date: 2026-04-05
---

# Dual Prompt Enhancement — Seedance vs Wan Model Gating

## Problem

The AI Video Generator has two separate prompt enhancement systems:

1. **Our "Enhance prompt" button** — `VIDEO_PROMPT_MODEL` via OpenRouter (`openai/gpt-5.6-terra` since ENG-571; Sonnet 4.5 when this was written) with a Perplexity Sonar web-search pre-pass. Originally available for all models. Located in `/api/ai-videos/enhance-prompt/route.ts` with model-specific system prompts.

2. **DashScope's native `prompt_extend`** — Boolean parameter (default `true`). Their server-side LLM automatically rewrites prompts for Wan 2.7 models. Documented in [Alibaba Cloud API Reference](https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference).

When a user clicked our Enhance button for a Wan model AND `prompt_extend` was `true` (DashScope's default at the time), the prompt was rewritten twice — once by our enhancer, then again by DashScope's LLM. This caused over-processed, drifting results.

## Investigation

1. **Checked enhance-prompt API route** — It handles all models via `isWanModel` branch (`buildWanEnhanceSystemPrompt` vs `buildEnhanceSystemPrompt`). Both Seedance and Wan had enhancement paths.

2. **Checked official Alibaba Cloud docs** — Confirmed `prompt_extend` defaults to `true`, uses an LLM to rewrite prompts server-side. Best for short/concise prompts. Adds processing time. Default was `false` in Wan 2.6 but changed to `true` in Wan 2.7.

3. **Cross-checked internal docs** — `wan2.7-api-specs.md` and `wan-prompt-guide.md` accurately document `prompt_extend`. Only missing detail: it adds processing time.

4. **Audited UI** — Found `VideoGeneratorForm.tsx` already had an `isSeedance` gate on line 560 preventing the Enhance button from showing for Wan models.

## Root Cause

Two independent LLM-based prompt rewriting systems with overlapping scope:

| System | Provider | Trigger | Scope |
|--------|----------|---------|-------|
| Our Enhance button | `VIDEO_PROMPT_MODEL` + Perplexity | User clicks button | All models (if not gated) |
| DashScope `prompt_extend` | DashScope LLM | Automatic (default on) | Wan models only |

Without explicit gating, both could run sequentially on the same prompt, causing double enhancement.

## Solution

**One enhancement path per model**, enforced at the UI layer:

- **Seedance models** → Our Claude-based Enhance button (BytePlus has no native enhancement)
- **Wan models** → DashScope's native `prompt_extend` toggle ("Auto-enhance prompt" in UI)

### Key Code

**UI gate** — `VideoGeneratorForm.tsx:839` (the gate has since widened to `isSeedance || isSeedance2Model || isKlingProvider`; Wan is still excluded)
```typescript
const isSeedance = selectedModelId === 'seedance-1-5'

// Enhance prompt button — Seedance only (Wan uses DashScope's native prompt_extend)
{isSeedance && prompt.trim().length > 0 && (
  <button onClick={handleEnhancePrompt}>Enhance prompt</button>
)}
```

**Wan model config** — `ai-video-models.ts`
```typescript
promptExtend: {
  label: 'Prompt Extend',
  type: 'boolean' as const,
  default: false,   // ⚠ REVERSED 2026-04-08 — see wan27-prompt-extend-quality-degradation.md
  help: 'DashScope auto-expands your prompt for better results',
},
```

**Backend passthrough** — `dashscope-video-provider.ts:179` (the default is decided in `buildWanOptions`, `:155`)
```typescript
parameters: {
  ...(options.prompt_extend !== undefined && { prompt_extend: options.prompt_extend }),
}
```

### Files Involved

- `src/components/ai-videos/VideoGeneratorForm.tsx` — `isSeedance` gate (line 510, 560)
- `src/app/api/ai-videos/enhance-prompt/route.ts` — Model-aware system prompts (still functional for both, but UI prevents Wan calls)
- `src/lib/ai/ai-video-models.ts` — `promptExtend` config for Wan models
- `src/lib/ai/dashscope-video-provider.ts` — Passes `prompt_extend` to DashScope API

## Prevention: Adding Future Models

When integrating a new video model/provider:

1. **Check if provider has native prompt enhancement** — audit their API docs
2. **Choose one path**: native enhancement OR our Claude-based enhance. Never both.
3. **Gate at the UI layer** — conditionally show/hide the Enhance button based on model
4. **Document the decision** — add a comment explaining why each model uses its chosen path

### Decision template for new models

```
Model: [name]
Provider: [name]
Has native enhancement? [yes/no]
Enhancement path: [CLIENT_SIDE | PROVIDER_NATIVE]
Reason: [why]
```

### Current model map

| Model | Provider | Enhancement Path | Reason |
|-------|----------|-----------------|--------|
| Seedance 1.5 | BytePlus | Client-side (`VIDEO_PROMPT_MODEL`) | No native enhancement in BytePlus API |
| Wan 2.7 T2V | DashScope | Provider native (`prompt_extend`) | DashScope LLM optimized for their model |
| Wan 2.7 I2V | DashScope | Provider native (`prompt_extend`) | Same as T2V |
| Wan 2.7 R2V | DashScope | Provider native (`prompt_extend`) | Same as T2V |

## Related Documentation

- `src/lib/ai/prompt-assets/wan-2.7-prompt-guide.md` — prompt optimisation for Wan models. A runtime-loaded asset: AGENTS.md forbids relocating or deleting it. (Both former `docs/reference/` files are gone.)
- `docs/solutions/integration-issues/wan27-prompt-extend-quality-degradation.md` — **supersedes the Wan verdict below.** `prompt_extend: true` was measured as producing *worse* video, and the default was flipped to `false` on 2026-04-08.
- `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md` — Earlier fix for prompt character limit violations from enhancement
- `docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md` — Retry amplification in enhance-prompt pipeline
- `docs/solutions/integration-issues/context-aware-prompt-enhancement-web-search-prepass.md` — Perplexity web search pre-pass architecture
- [Alibaba Cloud Wan Text-to-Video API Reference](https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference)
