# Multi-Orientation B-Roll Acquisition Brainstorm

**Date:** 2026-02-26
**Status:** Brainstorming Complete
**Next Step:** Implementation Planning

---

## What We're Building

A **multi-orientation B-roll acquisition system** that searches both vertical (9:16) and horizontal (16:9) videos across all sources, validates horizontal crops with vision AI, and rejects YouTube clips with burned-in captions.

### Current Problem

1. **Limited relevance**: Searching only vertical (`orientation=portrait`) excludes highly relevant horizontal clips
2. **Blind cropping**: Center-cropping horizontal to 9:16 can cut off subjects, products, or text outside the center zone
3. **Caption pollution**: YouTube clips often have burned-in captions that conflict with our generated captions

### Desired Outcome

- **Most relevant clip wins**, regardless of native orientation
- **Validated horizontal crops** where vision model confirms subject is in frame
- **Clean YouTube clips** with no burned-in text/captions

---

## Why This Approach

We chose **Approach 1: Expanded Multi-Candidate System** because:

### Strategic Fit
- **Builds on proven pattern**: Your codebase already implements multi-candidate selection with vision scoring (`acquireSceneClips` in `clip-acquirer.ts`)
- **Familiar architecture**: Existing team patterns for download → validate → score → select
- **Easy to iterate**: Can add/remove sources or orientations without refactoring

### Technical Benefits
- **Vision model does heavy lifting**: One tool (Claude Haiku) handles caption detection, crop validation, and relevance scoring
- **Independent candidates**: Each source+orientation combo is self-contained (easy to debug, test, parallelize)
- **Graceful degradation**: If one orientation fails, others provide fallback

### Cost-Benefit
- **Acceptable cost increase**: ~2x API calls to stock sources, but ~3x better relevance
- **Token-efficient**: Vision model only processes validated candidates (~$0.02-0.04 per clip)
- **Time trade-off**: +30-40s per clip, but quality improvements justify delay

---

## Key Decisions

### 1. **Multi-Orientation Search Strategy**

**Decision:** Search **both vertical AND horizontal** for each query tier across all sources.

**Candidate Matrix (per clip):**
```
Specific Query Tier:
├─ YouTube vertical        (ytsearch, no orientation filter)
├─ YouTube horizontal      (ytsearch, no orientation filter)
├─ Storyblocks vertical    (aspect_ratio: "9:16")
├─ Storyblocks horizontal  (aspect_ratio: "16:9")
├─ Pexels vertical         (orientation: "portrait")
└─ Pexels horizontal       (orientation: "landscape")

Broad Query Tier:
└─ (same 6 candidates with broad query)
```

**Total candidates:** Up to 12 per clip (6 per tier × 2 tiers)

**Rationale:**
- Maximizes relevance by not artificially limiting search results
- Each source has different content libraries (YouTube ≠ Storyblocks ≠ Pexels)
- Horizontal clips often more abundant and diverse than vertical

---

### 2. **Vision Model Validation (Pre-Scoring)**

**Decision:** Use Claude Haiku vision model for **two-step validation** before relevance scoring.

#### Step 1: Caption Detection (YouTube only)
**Prompt:**
```
Does this video clip contain burned-in text or captions overlaid on the footage?
Respond with only "YES" or "NO".
```

**Input:** Single thumbnail extracted at 2s mark
**Action:** If "YES" → reject candidate, skip to next

#### Step 2: Horizontal Crop Validation (horizontal clips only)
**Prompt:**
```
Image 1 is the full horizontal frame.
Image 2 is the center 9:16 crop of that frame.

Does the cropped version (Image 2) still contain the main subject or action from the full frame?
Respond with only "YES" or "NO".
```

**Input:** Two thumbnails (full frame + cropped frame)
**Action:** If "NO" → reject candidate, skip to next

**Rationale:**
- Vision model is more accurate than heuristics (OpenCV, scene detection)
- Pre-validation saves tokens by not scoring invalid clips
- Binary yes/no keeps prompts simple and deterministic

---

### 3. **Unified Relevance Scoring (Post-Validation)**

**Decision:** Score all validated candidates **together in single vision call**, regardless of orientation or source.

**Existing scoring prompt** (from `clip-scorer.ts`) works as-is:
- Relevance score (0.0-1.0)
- Visual category (aerial, indoor, outdoor, etc.)
- Reasoning (1 sentence)

**Penalties applied:**
- Cross-scene dedup: -0.15 if `clipId` used before
- Visual continuity: -0.10 if same category as previous clip

**Winner selection:** Highest score after penalties

**Rationale:**
- Orientation should not affect scoring (a relevant clip is relevant)
- Existing scoring system already handles multi-candidate comparison
- Penalties ensure visual diversity across scenes

---

### 4. **Download and Processing Pipeline**

#### Horizontal Clips (16:9 → 9:16)
1. Download full horizontal video
2. Extract two thumbnails to disk:
   - `cand_X_full.jpg` (original 16:9 aspect ratio)
   - `cand_X_crop.jpg` (center 9:16 crop preview)
3. Validate crop with vision model (both thumbnails)
4. If valid → apply FFmpeg center crop: `crop=min(iw\,ih*9/16):min(ih\,iw*16/9)`
5. Normalize to 720x1280
6. Delete thumbnails after validation

#### Vertical Clips (9:16 native)
1. Download full vertical video
2. Extract single thumbnail at 2s mark
3. Check for captions (YouTube only - vision model)
4. If valid → normalize to 720x1280 (scale only, no crop)
5. Delete thumbnail after validation

#### Fallback (All Candidates Fail)
If all 12 candidates fail validation (captions detected, bad crops, download errors):
- Fall back to existing T2I + Ken Burns pipeline
- Use image prompt from scene's `imagePrompts` array
- Logs warning: "All real clips rejected, using AI-generated fallback"

**Rationale:**
- Separate processing paths for clarity
- Thumbnails written to disk for debuggability (matches existing `extractThumbnail()` pattern)
- FFmpeg crop formula already proven in existing code
- Graceful degradation maintains pipeline reliability

---

### 5. **Parallelization Strategy**

**Decision:** Download candidates **sequentially per source** (not fully parallel).

**Flow:**
```
For each clip:
  For each tier (specific, broad):
    Try YouTube vertical     → if success, continue
    Try YouTube horizontal   → if success, continue
    Try Storyblocks vertical → if success, continue
    Try Storyblocks horizontal → if success, continue
    Try Pexels vertical      → if success, continue
    Try Pexels horizontal    → if success, continue

  Vision validate all downloaded candidates
  Vision score all validated candidates
  Select winner
  Cleanup losers
```

**Rationale:**
- Simpler error handling (source failures don't cascade)
- API rate limits respected (no thundering herd to Pexels)
- Maintains predictable acquisition time (~60-90s per clip)

---

## Implementation Notes

### Code Changes Required

1. **Update `ClipCandidate` interface** (`clip-acquirer.ts`)
   ```typescript
   interface ClipCandidate {
     localPath: string;
     thumbnailPath: string | null;
     thumbnailCropPath: string | null; // NEW: for horizontal validation
     source: 'youtube' | 'storyblocks' | 'pexels' | 'ai-generated';
     orientation: 'vertical' | 'horizontal'; // NEW
     clipId: string | null;
     clipTitle: string | null;
     query: string;
     tier: 'specific' | 'broad';
   }
   ```

2. **Add Storyblocks horizontal search** (`storyblocks.ts`)
   - New function: `searchStoryblocksHorizontal(query, minDuration, maxDuration)`
   - Parameters: `aspect_ratio: "16:9"`, `orientation: "landscape"`

3. **Add Pexels horizontal search** (`clip-acquirer.ts`)
   - Update `downloadPexels()` to accept `orientation: 'portrait' | 'landscape'`

4. **Add vision validation functions** (`clip-scorer.ts` or new `clip-validator.ts`)
   - `detectBurnedInCaptions(thumbnailPath): Promise<boolean>`
   - `validateHorizontalCrop(fullFramePath, croppedFramePath): Promise<boolean>`
   - Both functions include error handling: if vision API fails, return `true` (accept candidate) to avoid rejecting all clips

5. **Update `acquireSceneClips()` flow** (`clip-acquirer.ts`)
   - Expand candidate loop to try both orientations
   - Add pre-scoring validation step
   - Pass validated candidates to existing `scoreClips()`

### New Dependencies

None required! Existing tools cover all needs:
- **Vision model**: Claude Haiku 4.5 via OpenRouter (already integrated)
- **FFmpeg**: For thumbnail extraction and cropping (already integrated)
- **Fetch**: For Storyblocks/Pexels API calls (already integrated)

---

## Resolved Questions

### 1. Candidate Limit (Performance vs. Thoroughness)

**Decision:** ✅ **Download all 12 candidates** (thorough approach)

**Rationale:** Quality over speed. The ~30-40s extra acquisition time is acceptable for significantly better relevance. Users value clip quality more than generation speed.

**Implementation:** No early exit logic needed. Download all source+orientation combinations.

---

### 2. Thumbnail Extraction Timing

**Decision:** ✅ **Extract thumbnails to disk** (simple and debuggable)

**Rationale:** Matches existing `extractThumbnail()` pattern in codebase. Easier to debug (can inspect JPEG files), minimal I/O overhead (~50ms per clip). In-memory piping would save negligible time but add significant complexity.

**Implementation:**
- Vertical clips: Extract single thumbnail at 2s mark using existing `extractThumbnail()` function
- Horizontal clips: Extract two thumbnails - full frame and center-cropped preview - using FFmpeg's `-vf` filter chain

---

### 3. Vision Prompt Wording

**Decision:** ✅ **Simple caption detection prompt**

**Prompt:**
```
Does this video clip contain burned-in text or captions?
```

**Rationale:** Claude Haiku is smart enough to distinguish captions from logos/watermarks. Simpler prompt = faster processing. If false positives occur, we can refine later.

**Implementation:** Single-line prompt in `detectBurnedInCaptions()` function.

---

### 4. Storyblocks Horizontal Availability

**Decision:** ✅ **Test horizontal availability first**, then decide

**Testing plan:**
1. Run 10-20 sample queries with `aspect_ratio: "16:9"`
2. Measure average result count per query
3. **If <3 results per query:** Skip horizontal Storyblocks in implementation
4. **If ≥3 results per query:** Include horizontal Storyblocks in candidate matrix

**Implementation:** Add Storyblocks horizontal search function, but gate it behind environment variable `STORYBLOCKS_HORIZONTAL_ENABLED=true` until testing confirms availability.

---

### 5. YouTube Orientation Filtering

**Decision:** ✅ **Accept any orientation, validate later**

**Rationale:** yt-dlp's search syntax doesn't reliably support orientation filtering. Adding "vertical video" to query text is unreliable and limits results. Better to let vision model validate crops post-download.

**Implementation:**
- YouTube vertical search: `ytsearch1:<query>` (no changes)
- YouTube horizontal search: `ytsearch1:<query>` (same query, different candidate slot)
- Vision model validates horizontal crops after download

---

## Success Metrics

How we'll know this is working:

### Quantitative
- **Clip relevance score**: Average score increases from ~0.75 to ~0.85+ (vision model scoring)
- **Rejection rate**: <20% of horizontal crops rejected for bad composition
- **Caption detection rate**: >90% of YouTube clips with captions correctly detected
- **Acquisition time**: <90s per clip (vs. current ~40s — acceptable trade-off)

### Qualitative
- **Visual diversity**: Videos feel less "stock-y" (more variety from horizontal crops)
- **No caption conflicts**: Generated captions don't overlap with burned-in text
- **Subjects in frame**: Horizontal crops never cut off faces, products, or key actions

---

## Next Steps

1. **Test Storyblocks horizontal availability** (run sample queries, measure result counts)
2. **Create implementation plan** (`/workflows:plan`)
3. **Implement in phases**:
   - Phase 1: Add Storyblocks/Pexels horizontal search
   - Phase 2: Add vision validation (captions + crop)
   - Phase 3: Integrate into `acquireSceneClips` flow
4. **Test with sample queries** (compare old vs. new relevance scores)
5. **Monitor production metrics** (cost, speed, quality)

---

## Related Documents

- **Existing code:** `worker/pipeline/clip-acquirer.ts` (current acquisition logic)
- **Vision scoring:** `worker/pipeline/clip-scorer.ts` (relevance scoring with Haiku)
- **Storyblocks API:** `worker/pipeline/storyblocks.ts` (to be created)
- **Memory context:** `.claude/projects/.../memory/MEMORY.md` (B-roll acquisition section)
