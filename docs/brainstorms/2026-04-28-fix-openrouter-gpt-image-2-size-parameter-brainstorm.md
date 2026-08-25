# Fix OpenRouter GPT Image 2 Size Parameter

**Date**: 2026-04-28
**Status**: Ready for planning
**Scope**: `/dashboard/ai-images` GPT Image 2 integration only (not video pipeline)

## What We're Building

Fix the GPT Image 2 size parameter so aspect ratio selection actually works. Currently, all GPT Image 2 generations return 1024x1024 square images regardless of user selection because OpenRouter silently ignores OpenAI-native `size` parameters.

**Root cause**: OpenRouter is a normalizing proxy — it strips `size: '1024x1536'` and uses its own `image_config: { aspect_ratio, image_size }` format. No error is returned; the parameter is silently dropped.

## Why This Approach

### The Bug

Current flow sends this to OpenRouter:
```json
{
  "image_config": { "size": "1024x1536", "quality": "medium" }
}
```

OpenRouter ignores both fields. It needs:
```json
{
  "image_config": { "aspect_ratio": "9:16", "image_size": "2K" }
}
```

The `quality` parameter's correct position (top-level vs inside `image_config`) is unverified — needs testing before implementation.

### Fix Strategy

1. **Map pixel sizes to aspect ratios** in the backend (`openrouter.ts`)
2. **Switch UI labels** from pixel dimensions to aspect ratios
3. **Hardcode `image_size: '2K'`** to match Seedream behavior
4. **Store aspect ratios in DB** going forward (old pixel rows coexist)
5. **Test `quality` placement** — try top-level first, fall back to `image_config`

## Key Decisions

| Decision | Choice | Rationale |
|---|---|---|
| UI labels | Aspect ratios (`1:1`, `9:16`, `16:9`) | Honest about what OpenRouter actually does |
| Resolution tier | Hardcode `2K` | Matches Seedream. Users have `quality` for speed/cost tradeoff already |
| Quality param position | Test both positions | Solution doc only documents `aspect_ratio` + `image_size` in `image_config`. Quality may need to be top-level |
| DB storage | Store aspect ratio strings | Accurately reflects request. Old pixel rows coexist via union type |
| Scope | AI Images page only | Video pipeline uses Seedream/HeyGen, not GPT Image 2 via OpenRouter |

## Changes Required

### 1. Backend — `src/lib/ai/openrouter.ts`

**`image_config` construction** (line 309-311):
- Replace `{ size, quality }` with `{ aspect_ratio: mappedRatio, image_size: '2K' }`
- Add size-to-aspect-ratio mapping function
- Move `quality` to top-level payload (verify via testing)

**Mapping**:
| Input (UI value) | `aspect_ratio` | Output at 2K |
|---|---|---|
| `1:1` | `1:1` | 2048x2048 |
| `9:16` | `9:16` | 1440x2560 |
| `16:9` | `16:9` | 2688x1536 |

### 2. Types — `src/lib/ai/ai-image-models.ts`

- Change `GptImage2Size` from `'1024x1024' | '1024x1536' | '1536x1024'` to `'1:1' | '9:16' | '16:9'`
- Update `GPT_IMAGE_2_SIZES` labels
- Update `VALID_GPT_SIZES` array
- Update `ImageSize` union type to include aspect ratio values
- Update `VALID_SIZES` set

### 3. UI — `src/components/ai-images/ImagePromptBar.tsx`

- Update size selector to show aspect ratio labels: "Square (1:1)", "Portrait (9:16)", "Landscape (16:9)"
- Default remains first option (square)

### 4. API Route — `src/app/api/ai-images/route.ts`

- Update validation to accept new aspect ratio values for GPT Image 2
- Store aspect ratio string in DB `size` column

### 5. Display — `src/components/ai-images/ImageCard.tsx`

- Handle both old pixel sizes and new aspect ratios in display labels

### 6. Provider wrapper — `src/lib/ai/gpt-image.ts`

- Update `GptImage2Size` parameter type
- Pass through to `callOpenRouterImageGen`

## What NOT to Change

- Seedream flow (already works with `image_size: '2K'`)
- Video pipeline presenter images (uses different providers)
- Reference image handling (unrelated to size bug)
- Timeout/retry logic (already correct at 270s)

## Open Questions

None — all resolved during brainstorm.

## Verification Plan

1. Generate image with each aspect ratio (1:1, 9:16, 16:9) and verify output dimensions
2. Generate with each quality tier (low, medium, high) and verify quality differences
3. Verify old DB rows with pixel sizes still display correctly in image history
4. Verify Seedream flow is unaffected
