---
title: "Context-Aware Prompt Enhancement with Perplexity Sonar Web Search"
problem_type: feature_enhancement
component: enhance-prompt API
module: AI Video Generator
date: 2026-03-20
severity: medium
status: resolved
tags: [ai-video, enhance-prompt, web-search, perplexity, openrouter, topic-classifier]
---

# Context-Aware Prompt Enhancement with Web Search Pre-Pass

## Problem

When users typed topic-specific prompts like "csgo gameplay", "F1 pit stop", or "Harajuku fashion", the enhance-prompt AI produced generic enhancements lacking specific visual details. The system had no mechanism to research what these topics actually look like before enhancing the prompt.

**Symptoms:**
- Enhanced prompts for "csgo gameplay" described generic gaming scenes instead of specific CS:GO maps, weapons, and character models
- No web research capability in the enhancement pipeline
- Generic prompts ("a sunset") didn't need research but topic-specific ones did

## Root Cause

The `enhance-prompt/route.ts` had two pre-passes (vision analysis + duration scaling) but no topic research capability. The enhancement model's training data might not cover every specific topic's visual details.

## Solution

Added a **web search pre-pass** using Perplexity Sonar via OpenRouter, gated by a lightweight classifier to skip generic prompts.

⚠ **Model names below are historical.** ENG-571 (PR #829, 2026-09-07) moved both models this doc names. The classifier runs on `SMALL_JOB_MODEL` and the enhancer on `VIDEO_PROMPT_MODEL`, both declared in `src/lib/ai/text-models.ts`. The architecture, the gating and the silent-degradation behaviour are unchanged.

### Architecture

```
User prompt → needs-search classifier (SMALL_JOB_MODEL, YES/NO) → [if YES] Perplexity Sonar search → inject context → enhancement (VIDEO_PROMPT_MODEL) → condense if needed
```

### New Files

**1. `src/lib/ai/topic-classifier.ts`** — binary classifier on `SMALL_JOB_MODEL` (was `HAIKU_MODEL` until ENG-571)

- System prompt identifies real-world topics (games, sports, brands, events, people, places, cultural references)
- Temperature 0, maxTokens 5, timeout 5s
- Returns `false` on any error (silent degradation)
- ⚠ `maxTokens: 5` is safe only because this model emits no reasoning tokens — measured 25 of 25 well-formed. A reasoning model at this budget spends it thinking and returns nothing, which degrades to "no research" with no error. Re-measure well-formedness before swapping the model, and note this provider **refuses** `reasoning: {effort:'none'}`, so the flag is not available as a guard. See the comment at `src/lib/ai/topic-classifier.ts:25-39`.

**2. `src/lib/ai/search-topic-context.ts`** — Perplexity Sonar visual context search

- System prompt focuses on visual elements: appearance, colors, movements, environments
- Temperature 0.2, maxTokens 400, timeout 12s
- Returns `null` on error (silent degradation)

### Modified Files

**3. `src/lib/ai/openrouter.ts`** — Added model constants:
```typescript
export const PERPLEXITY_SONAR_MODEL = 'perplexity/sonar'
export const HAIKU_MODEL = 'anthropic/claude-haiku-4.5'
```

**4. `src/app/api/ai-videos/enhance-prompt/route.ts`** — Web search pre-pass after vision pre-pass:
```typescript
let webSearchContext = ''
const shouldSearch = await needsWebSearch(prompt)
if (shouldSearch) {
  const context = await searchTopicContext(prompt)
  if (context) {
    webSearchContext = `\nTopic context from research:\n${context}\nUse these specific visual details...`
  }
}
```

Added rule 10 "Topic Awareness" to `buildEnhanceSystemPrompt()`.

**5. `src/components/ai-videos/VideoGeneratorForm.tsx`** — loading text on the Enhance button (reads "Enhancing…" today)

### Pattern

Mirrors the existing **vision pre-pass pattern**: conditional data gathering → graceful error handling → context injection into user prompt → silent degradation on failure.

## Additional Fixes in Same Session

### Queue Drain on Cancel
`src/app/api/ai-videos/[id]/route.ts` DELETE handler was missing `drainPendingJobs()` after cancellation. Added fire-and-forget drain call so cancelled jobs immediately free queue slots.

### Expandable Prompt in Lightbox
`src/components/ai-videos/VideoLightbox.tsx` — Added `isPromptExpanded` state with click-to-expand, "Show more" link, and reset on navigation.

### Max Concurrent Videos Warning
Both `VideoGeneratorForm.tsx` and `VideoLightbox.tsx` — Added amber warning messages when `availableSlots === 0` explaining why Generate button is disabled.

### Client-Side File Size Validation
`VideoGeneratorForm.tsx` — Added 4MB file size check before upload with descriptive toast error.

## Prevention

- Topic classifier ensures no extra latency for generic prompts
- Silent degradation at every step prevents enhancement failures
- Total latency budget: ~10-12s for topic-specific prompts (classifier ~1s + search ~5-8s)

## Related Documentation

- Prior enhance-prompt fix: `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md`
- **Supersedes this doc's route snippet and latency budget:** `docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md` (2026-03-23) — the pre-passes now run in `Promise.all` with the vision pass, and that doc owns the timeout budget.
- **Supersedes both model names above:** `docs/solutions/conventions/a-model-swap-must-be-named-by-the-job-not-made-at-a-shared-site.md` (ENG-571) — and explains why each job now names its own model.
- Queue system: `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md`
