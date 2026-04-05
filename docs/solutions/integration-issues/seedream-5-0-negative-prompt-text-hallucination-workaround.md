---
title: "Seedream 5.0 Text Hallucination — negative_prompt Ineffective, Positive Prompt Workaround"
date: 2026-03-27
category: integration-issues
tags:
  - seedream-5-0
  - text-hallucination
  - swap-frame
  - negative-prompt
  - prompt-engineering
  - byteplus
severity: high
component: src/app/api/ai-videos/swap-frame/route.ts
symptoms:
  - "Generated first frames showed 'Welcome to' speech bubble"
  - "Text/captions appeared even with clean prompts containing no text references"
  - "Text appeared even when original reference frame had no text"
  - "negative_prompt with text-related terms did not prevent hallucination"
root_cause_summary: >
  Seedream 5.0 ignores or weakly applies negative_prompt for text suppression.
  The model hallucinated text elements (speech bubbles, captions) even when
  neither the prompt nor reference image contained text. Only explicit
  instructions in the positive prompt ("No text, no words...") reliably
  suppressed text generation.
status: fixed
---

# Seedream 5.0 Text Hallucination — Positive Prompt Workaround

## Problem

The swap-frame feature generates corrected first frames via Seedream 5.0 img2img. Generated frames consistently contained hallucinated text — speech bubbles saying "Welcome to", captions, and typography — even when:

1. The prompt contained no text references
2. The reference image had no text
3. `negative_prompt` included comprehensive text-suppression terms

## Root Cause

Seedream 5.0 weights positive prompt instructions far more heavily than `negative_prompt`. The `negative_prompt` API field is ineffective for suppressing text generation. The model's training data associations cause it to hallucinate text elements (speech bubbles, labels, watermarks) as "completing" scenes, regardless of negative prompt exclusions.

## Investigation Steps

| Attempt | Approach | Result |
|---------|----------|--------|
| 1 | `negative_prompt: 'text, words, letters...'` | Did NOT work — hallucinations persisted |
| 2 | System prompt instructions in swap-frame and refine-prompt routes | Partially worked — reduced AI-suggested text in prompts but not model hallucinations |
| 3 | `stripTextFromPrompt()` regex to remove quoted text patterns | Helped for prompt-sourced text, not hallucinations |
| 4 | Skip reference image when text stripped from prompt | Moderate help, but hallucinations still occurred without reference |
| 5 | **Append no-text instruction to positive prompt** | **Worked** — eliminated hallucinations |

## Fix

**File**: `src/app/api/ai-videos/swap-frame/route.ts`

### 1. Positive prompt suffix (the key fix)

Append explicit no-text instruction directly to the positive prompt sent to Seedream:

```typescript
prompt: `${prompt.trim()}. No text, no words, no letters, no captions, no speech bubbles, no watermarks, no typography anywhere in the image.`,
```

This is the most effective layer. Seedream reliably follows positive prompt instructions over negative_prompt exclusions.

### 2. `stripTextFromPrompt()` — programmatic text removal

Returns `{ cleaned, hadText }` so caller can conditionally skip reference image:

```typescript
function stripTextFromPrompt(prompt: string): { cleaned: string; hadText: boolean } {
  const cleaned = prompt
    .replace(/(?:with\s+)?(?:a\s+)?(?:speech\s+bubble|text\s+(?:overlay|bubble|saying|reading|that\s+(?:says|reads)))\s*[:\-]?\s*["'][^"']*["']/gi, '')
    .replace(/(?:caption|subtitle|title|heading|banner)\s*[:\-]?\s*["'][^"']*["']/gi, '')
    .replace(/\b(?:saying|reading|displaying|showing)\s+["'][^"']*["']/gi, '')
    .replace(/["'][^"']{0,100}["']\s*(?:text|caption|written|displayed)/gi, '')
    .replace(/,\s*,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return { cleaned, hadText: cleaned !== prompt.trim() }
}
```

### 3. Reference image skip when text stripped

If text patterns were found and removed from the prompt, the reference image likely contains the text we're trying to remove — skip it:

```typescript
const stripped = stripTextFromPrompt(correctedPrompt)
correctedPrompt = stripped.cleaned
const effectiveRef = stripped.hadText ? undefined : refUrl
```

### 4. Negative prompt (supplementary)

Kept as a secondary layer, though ineffective on its own:

```typescript
negative_prompt: 'text, words, letters, numbers, captions, subtitles, titles, watermark, logo, typography, writing, signage, speech bubble, comic bubble, text overlay, banner text, dialogue box',
```

### 5. System prompt instructions

Both `swap-frame/route.ts` and `refine-prompt/route.ts` include instructions to never include text in image prompts.

## Why It Works

The five layers form a defense-in-depth:

| Layer | Purpose | Effectiveness |
|-------|---------|---------------|
| Positive prompt suffix | Direct instruction to Seedream | **High** — primary fix |
| `stripTextFromPrompt()` | Remove text references from AI-generated prompts | Medium — prevents prompt-sourced text |
| Reference image skip | Avoid feeding text-contaminated reference to img2img | Medium — prevents reference-sourced text |
| `negative_prompt` | Secondary suppression | Low — Seedream largely ignores |
| System prompts | Guide AI prompt generation | Low — doesn't affect Seedream directly |

**Key insight**: Diffusion models like Seedream 5.0 weight positive prompt tokens more heavily than negative prompt tokens. Placing suppression instructions in the positive prompt forces compliance through the primary generation objective.

## Prevention

- **Model-specific prompt strategies**: When integrating new image models, test `negative_prompt` effectiveness independently. Don't assume it works — verify with a batch of 10+ generations.
- **Positive prompt > Negative prompt**: For Seedream and similar models, always place critical exclusions in the positive prompt as explicit "No X, no Y" instructions.
- **Version-pin endpoints**: Document which endpoint ID was tested. When BytePlus updates endpoints, re-test text hallucination before rolling out.
- **Log final prompts**: The `[Swap Frame] Generating image...` console log includes the final prompt. Use this to verify text suppression is applied.

## Related Documentation

- [swap-frame-api-timeout-multi-step-pipeline.md](swap-frame-api-timeout-multi-step-pipeline.md) — Timeout tuning for swap-frame pipeline
- [swap-frame-img2img-dual-prompt-ux-polish.md](swap-frame-img2img-dual-prompt-ux-polish.md) — Dual prompt UX, OversizeImage fallback
- [seedream-5-0-size-keyword-ratio-parameter-format.md](seedream-5-0-size-keyword-ratio-parameter-format.md) — Seedream API parameter quirks
- [byteplus-seedream-ai-image-studio-implementation.md](byteplus-seedream-ai-image-studio-implementation.md) — Full Seedream integration
- [enhance-prompt-over-enhancement-and-vision-context.md](enhance-prompt-over-enhancement-and-vision-context.md) — Prompt enhancement hallucination prevention
