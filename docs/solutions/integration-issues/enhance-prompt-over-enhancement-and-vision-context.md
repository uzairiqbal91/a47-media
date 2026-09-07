---
title: "AI Video Enhance Prompt Over-Enhancement, Character Limit, and Vision Context"
problem_type: integration-issues
severity: medium
modules: [ai-videos, enhance-prompt, refine-prompt]
tags: [seedance, prompt-engineering, vision, openrouter, gemini, duration-awareness]
date_solved: 2026-03-17
---

# AI Video Enhance Prompt Over-Enhancement and Vision Context

## Problem

The AI video enhance-prompt feature had multiple interconnected issues causing poor video quality and API rejections:

1. **Character limit violations**: Enhanced prompts exceeded the 1500 char limit (observed: 1725/1500). The system prompt said "keep under 1500" but the AI ignored it.
2. **Over-enhancement**: Simple prompts like "photoshoot session" became complex multi-shot sequences with stacked camera movements and physics-defying choreography. The model can't execute complex prompts well — too many simultaneous movements degrade output quality.
3. **No duration awareness**: 5-second and 12-second videos received identical enhancement complexity. A 5s video can handle ONE action; the AI was adding 3-4.
4. **No image context**: When users attached reference images (first frame, last frame, reference), the enhancement AI had zero visibility into image content — producing prompts that re-described subjects instead of focusing on motion/action.
5. **Guide drift**: Local Seedance prompt guide was missing critical sections from official BytePlus docs (subject angles, narrative perspectives, effects, aesthetic styles).
6. **Inconsistent rules**: Enhance-prompt and refine-prompt had different/contradicting instruction sets.

## Root Cause

- System prompt instructions alone ("keep under 1500 chars") are unreliable — LLMs treat them as soft suggestions
- No mechanical enforcement (maxTokens was 2048, giving AI room to over-generate)
- Enhancement rules encouraged adding camera work, sound, style, and transitions to EVERY prompt — producing overloaded outputs
- No context about video duration or attached images meant generic enhancement regardless of constraints
- Local guide had not been updated since initial creation; official BytePlus docs had expanded significantly

## Solution

### Fix 1: Character Limit Enforcement (Mechanical)

Reduced `maxTokens` from 2048 → 600 to physically limit output length. Added condensing fallback:

```typescript
// enhance-prompt/route.ts
let enhanced = await callOpenRouter(buildEnhanceSystemPrompt(), userPrompt, {
  maxTokens: 600,  // was 2048
})

// If AI still exceeds 1500 chars, condense via second call
if (enhanced.length > 1500) {
  const condensed = await callOpenRouter(
    'Condense this video prompt to under 1500 characters while preserving key details.',
    enhanced,
    { temperature: 0.3, maxTokens: 500, timeout: 15_000 }
  )
  enhanced = condensed.trim()
}
```

**Key insight**: "Tell the AI to keep it short" doesn't work. You need mechanical limits (maxTokens) + post-processing fallback (condensing call).

### Fix 2: Duration-Aware Enhancement

Frontend now passes `duration` to the API. Backend injects complexity guidance:

```typescript
// enhance-prompt/route.ts
const durationContext = videoDuration <= 5
  ? `Video duration: ${videoDuration}s — keep it SIMPLE. One clear action, one camera movement max, NO multi-shot structure.`
  : videoDuration <= 8
    ? `Video duration: ${videoDuration}s — moderate complexity. 1-2 actions, one camera movement, 2 shots max.`
    : `Video duration: ${videoDuration}s — can handle more complexity. 2-3 actions, multi-shot structure OK.`
```

| Duration | Max actions | Max camera movements | Multi-shot? |
|----------|-----------|---------------------|-------------|
| 4-5s | 1 | 1 or static | No |
| 6-8s | 1-2 | 1 | 2 shots max |
| 9-12s | 2-3 | 1-2 | Yes |

### Fix 3: Vision Pre-Pass for Image Context

When images are attached, a Gemini 2.0 Flash vision call describes the image content before enhancement:

```typescript
// enhance-prompt/route.ts
if (imageInputs.length > 0) {
  const visionDescription = await callOpenRouterVision(
    'Describe images concisely: subject appearance, clothing, hairstyle, setting, lighting, composition.',
    visionImages,
    `Describe these images briefly:\n${labelList}`,
    { temperature: 0.2, maxTokens: 1024, timeout: 10_000, model: GEMINI_FLASH_MODEL }
    // ⚠ Never hardcode a Gemini pin here. The 2.0 Flash id above was withdrawn from OpenRouter and
    // hardcoded callers silently drifted onto a model with zero endpoints — see openrouter.ts:26-28.
  )
  imageContext = `What's in the images:\n${visionDescription}\nFocus on MOTION and ACTION — don't re-describe the subject.`
}
```

- Cost: ~$0.0002 per vision call (Gemini Flash: $0.10/M input, $0.40/M output)
- Graceful fallback: if vision fails, reverts to label-only context ("user attached a first frame image")
- Timeout: 10s (Gemini Flash typically responds in 2-3s)

### Fix 4: Seedance Guide Alignment

Updated the Seedance prompt guide with missing sections from official BytePlus docs. ⚠ It has since moved to `src/lib/ai/prompt-assets/seedance-1.5-pro-prompt-guide.md`, loaded at runtime by `loadSeedanceGuide()`; AGENTS.md forbids relocating or deleting it:
- **Prompt Complexity vs Duration** table (NEW)
- **Anti-patterns** section (NEW): stacking actions, multiple camera movements, physics-defying
- **Subject angles**: front, profile, half-profile, back
- **Narrative perspectives**: over-the-shoulder, telescope, surveillance/fisheye
- **Aesthetic styles**: with examples from official guide
- **Effects & transformations**: 4-element structure
- Added "one camera movement per shot" as explicit rule

### Fix 5: Rule Alignment (Enhance + Refine)

Rewrote both system prompts to share the same rules:
- **"Less Is More"** principle at the top
- Same 10 numbered rules (subject/motion, camera, shot size, perspective, sound, transitions, style, intent preservation, length, anti-patterns)
- Same anti-patterns list in both
- Refine-prompt also got the condensing fallback for >1500 chars

### Fix 6: Route Timeout

Bumped `maxDuration` from 30s → 45s to accommodate the full pipeline:
- Vision pre-pass: ~2-3s typical (10s timeout)
- Enhancement: ~5-8s typical (25s timeout)
- Condensing (rare): ~3-5s typical (15s timeout)

## Files Changed

| File | Changes |
|------|---------|
| `src/app/api/ai-videos/enhance-prompt/route.ts` | Vision pre-pass, duration, condensing, maxTokens 600, timeout 45s, new rules |
| `src/app/api/ai-videos/refine-prompt/route.ts` | Aligned rules, condensing fallback, `callOpenRouter` import |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Passes `duration` + image URLs to enhance API |
| `src/lib/ai/prompt-assets/seedance-1.5-pro-prompt-guide.md` | Expanded with official BytePlus guide sections |

## Prevention Strategies

### 1. Mechanical limits over prompt instructions
Never rely solely on "keep it under X chars" in system prompts. Always pair with:
- `maxTokens` cap on the API call
- Post-processing validation + fallback (condensing call or sentence-boundary truncation)

### 2. Context-aware generation
Pass ALL relevant constraints to the AI: duration, image content, audio on/off. Generic enhancement without context produces generic (often wrong) results.

### 3. Keep reference docs in sync
When the upstream provider (BytePlus) updates their docs, update the local guide. Set a reminder to check quarterly. `src/lib/ai/prompt-assets/seedance-1.5-pro-prompt-guide.md` is the source of truth for **Seedance 1.5**; four sibling guides in the same directory now cover Seedance 2.0, Kling, Wan 2.7 and HappyHorse.

### 4. Shared rule registry
Enhance-prompt and refine-prompt must share the same rules. When updating one, update the other. Both read from the same Seedance guide via `loadSeedanceGuide()`.

### 5. Vision fallback pattern
When adding vision calls, always implement graceful fallback:
```typescript
try {
  description = await callOpenRouterVision(...)
} catch {
  // Fall back to label-only context — never block the main flow
  description = 'user attached an image'
}
```

## Related Documentation

- `src/lib/ai/prompt-assets/seedance-1.5-pro-prompt-guide.md` — source of truth for Seedance 1.5 prompt rules (runtime asset; do not relocate)
- `docs/solutions/integration-issues/seedance-reference-image-undocumented-api-behavior.md` — How reference images work in Seedance API
- `docs/solutions/integration-issues/openrouter-model-format-mismatch.md` — OpenRouter model ID format
- `docs/solutions/integration-issues/gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md` — Gemini vision limitations
- `docs/solutions/integration-issues/openrouter-model-format-mismatch.md` — the model-id format any pin here must obey
- ⚠ **Live drift worth knowing:** `refine-prompt/route.ts` still hardcodes `maxTokens: 2048` and a 1500-character limit and names no model, so it inherits `DEFAULT_TEXT_MODEL` while `enhance-prompt` moved to `VIDEO_PROMPT_MODEL`. The shared-rule registry this doc argues for is only half built.
