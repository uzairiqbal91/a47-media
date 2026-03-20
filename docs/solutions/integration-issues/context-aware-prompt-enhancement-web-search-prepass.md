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

The `enhance-prompt/route.ts` had two pre-passes (vision analysis + duration scaling) but no topic research capability. The Claude Sonnet 4.5 enhancement model's training data might not cover every specific topic's visual details.

## Solution

Added a **web search pre-pass** using Perplexity Sonar via OpenRouter, gated by a lightweight Haiku classifier to skip generic prompts.

### Architecture

```
User prompt → Haiku classifier (YES/NO) → [if YES] Perplexity Sonar search → inject context → Claude enhancement → condense if needed
```

### New Files

**1. `src/lib/ai/topic-classifier.ts`** — Haiku-based binary classifier

- System prompt identifies real-world topics (games, sports, brands, events, people, places, cultural references)
- Temperature 0, maxTokens 5, timeout 5s
- Returns `false` on any error (silent degradation)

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

**5. `src/components/ai-videos/VideoGeneratorForm.tsx`** — Loading text: "Researching & enhancing..."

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

- Brainstorm: `docs/brainstorms/2026-03-20-context-aware-prompt-enhancement-brainstorm.md`
- Plan: `docs/plans/2026-03-20-feat-context-aware-prompt-enhancement-plan.md`
- Prior enhance-prompt fix: `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md`
- Queue system: `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md`
