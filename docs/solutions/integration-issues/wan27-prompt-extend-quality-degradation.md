---
title: "Wan 2.7 prompt_extend Causes Quality Degradation"
date: 2026-04-08
category: integration-issues
component: ai-videos
models: [wan2.7-t2v, wan2.7-i2v, wan2.7-r2v]
severity: medium
status: resolved
---

# Wan 2.7 `prompt_extend` Causes Quality Degradation

## Problem

Users reported Wan 2.7 video quality was not as good as expected. Investigation revealed DashScope's native `prompt_extend: true` parameter was degrading output quality instead of improving it.

## Symptoms

- Videos generated with `prompt_extend: true` looked worse than those with `prompt_extend: false`
- The same prompt produced better visual results when sent directly without DashScope's auto-extension

## Investigation

### Test Setup
- Script: `scripts/test-wan-enhance-direct.mjs`
- Prompt: "a cat sitting on a rooftop watching the sunset"
- Model: `wan2.7-t2v`, duration 5s, 720P, ratio 16:9
- Two jobs submitted in parallel: one with `prompt_extend: false`, one with `prompt_extend: true`

### Results
- Both completed successfully (~160-170s)
- `prompt_extend: false` produced visually better video
- DashScope's auto-extension appears to add noise/detail that hurts the model's generation quality

## Root Cause

DashScope's `prompt_extend` feature auto-expands prompts server-side before generation. While documented as "enriching details for better quality", in practice it appears to over-specify the prompt, leading to:
- Conflicting visual elements
- Less coherent motion
- Lower overall aesthetic quality

## Solution

Three changes made:

### 1. Default `prompt_extend` to `false` (API)
**File**: `src/app/api/ai-videos/route.ts` (line 377)
```typescript
// Before
prompt_extend: typeof safeOptions.promptExtend === 'boolean' ? safeOptions.promptExtend : true,
// After
prompt_extend: typeof safeOptions.promptExtend === 'boolean' ? safeOptions.promptExtend : false,
```

### 2. Default `prompt_extend` to `false` (model config)
**File**: `src/lib/ai/ai-video-models.ts`
All three Wan models updated:
```typescript
promptExtend: {
  label: 'Prompt Extend',
  type: 'boolean' as const,
  default: false,
  help: 'DashScope expands your prompt automatically',
},
```

### 3. UI label renamed
**File**: `src/components/ai-videos/VideoGeneratorForm.tsx`
- Label: "Auto-enhance prompt" → "Prompt Extend"
- Description: "DashScope expands your prompt for better results" → "DashScope expands your prompt automatically"

### 4. Wan enhance-prompt stripped of pre-passes
**File**: `src/app/api/ai-videos/enhance-prompt/route.ts`
- Vision pre-pass (Gemini Flash), web search pre-pass (Perplexity Sonar), and duration/audio context now only apply to Seedance models
- Wan models receive only the raw user prompt: `User's video idea:\n{prompt}`
- This keeps Wan models "off the shelf" — our LLM enhancement still works via the enhance button, but without the extra context layers

## Prevention

- When adding new video providers, always A/B test provider-native prompt enhancement features before enabling by default
- Keep test script `scripts/test-wan-enhance-direct.mjs` for future comparison tests
- The toggle remains available in the UI so users can enable `prompt_extend` if they want to experiment

## Related

- `docs/solutions/integration-issues/dual-prompt-enhancement-seedance-wan-gating.md`
- `src/lib/ai/dashscope-video-provider.ts` — `buildWanOptions()` function
