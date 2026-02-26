---
title: "feat: Improve B-Roll Clip Relevance with Tiered Queries, Vision Scoring & Dedup"
type: feat
status: active
date: 2026-02-25
brainstorm: docs/brainstorms/2026-02-25-broll-relevance-improvement-brainstorm.md
---

# feat: Improve B-Roll Clip Relevance with Tiered Queries, Vision Scoring & Dedup

## Overview

Upgrade the video pipeline's B-roll clip acquisition to produce more contextually relevant footage. Three layers: (1) tiered query generation for better search terms, (2) multi-candidate scoring with Claude Haiku vision to pick the best clip, (3) cross-scene deduplication and visual continuity enforcement.

## Problem Statement

Current B-roll clips are often generic or irrelevant because:
- The LLM generates 2-3 flat search queries with no fallback strategy — if "Dubai Marina aerial footage" returns nothing useful, there's no progressively broader alternative
- The pipeline takes the first downloadable clip, not the best-matching one — a search for "UAE trade agreement" might return a random vlog
- No post-download validation — once downloaded, the clip is used regardless of visual content
- Same footage can appear in multiple scenes; adjacent clips can show identical visual types (two skyline shots back-to-back)

## Proposed Solution

### Layer 1: Tiered Query Generation (Zero extra cost)

Modify the script expander prompt to generate **4 queries per scene** across **2 tiers** instead of 2-3 flat queries:

| Tier | Style | Example (scene about UAE trade deal) |
|------|-------|--------------------------------------|
| **Specific** (2 queries) | Entity names, event names, locations | "ADIPEC 2025 exhibition hall", "UAE Minister Al Jaber trade signing" |
| **Broad** (2 queries) | General visual concepts | "energy conference exhibition floor", "Middle East trade port containers" |

Each query must target a **different visual subject** (enforced in prompt).

**Why 2 tiers × 2 queries instead of 3 tiers × 5 queries:** YouTube API quota is 100 searches/day. With 6 scenes × 2 slots × 4 queries = 48 searches/video, we can do ~2 videos/day. The original plan of 72-90 queries/video would allow only ~1 video/day.

### Layer 2: Multi-Candidate Scoring (~$0.03-0.05 extra per video)

For each clip slot, download **up to 2 candidates** (one from specific tier, one from broad tier), extract thumbnail frames, and use Claude Haiku vision to pick the best match against the scene dialogue.

**Flow per slot:**
1. Search YouTube with Tier 1 (specific) query → download first result → extract thumbnail
2. Search YouTube with Tier 2 (broad) query → download first result → extract thumbnail
3. If <2 candidates, try Pexels for remaining queries
4. Send thumbnails + scene dialogue to Haiku → get scores + visual categories
5. Pick highest-scoring clip, discard others
6. If scoring fails → fall back to first downloaded clip (current behavior)

**Cost:** ~6 scenes × 2 slots × 1 batched Haiku call = 12 calls × ~$0.002 = ~$0.024 per video.

### Layer 3: Cross-Scene Dedup + Visual Continuity (Zero extra cost)

- **Dedup:** Track used YouTube/Pexels video IDs in an in-memory `Set<string>` passed across scenes. Previously used clips get a **-0.15 score penalty** (soft, not hard block) — allows reuse if it's still the best match.
- **Visual continuity:** Haiku tags each clip with a category (`aerial | indoor | outdoor | close-up | wide-shot | graphic | archival`). Adjacent clips within a scene and between scenes avoid same category unless the clip scores >0.90.

## Technical Approach

### Phase 1: Tiered Query Generation

#### `worker/script-expander.ts`

**Lines 126-136 (SHARED_RULES):** Replace flat query instructions with tiered system:

```typescript
// Replace current brollVideoQueries rules (lines 126-136) with:
`16. B-ROLL VIDEO QUERIES (brollVideoQueries rules):
    Generate EXACTLY 4 queries per scene, organized as 2 TIERS:

    TIER 1 — SPECIFIC (first 2 queries):
    - Include exact entity names, people, locations, event names from the article
    - Examples: "ADIPEC 2025 Abu Dhabi exhibition", "Elon Musk Tesla factory tour"
    - These should find highly relevant, event-specific footage

    TIER 2 — BROAD (next 2 queries):
    - General visual concepts related to the story beat
    - Examples: "energy conference exhibition floor", "electric car assembly line"
    - These should find decent generic footage as fallback

    RULES FOR ALL QUERIES:
    - 3-6 words, YouTube-searchable
    - Each query must show a DIFFERENT visual subject (no variations of same shot)
    - Use action words: "footage", "timelapse", "aerial", "press conference"
    - Order: [specific1, specific2, broad1, broad2]

17. B-ROLL IMAGE PROMPTS (brollImagePrompts rules):
    [keep existing rules unchanged — these are T2I fallback]`
```

**Lines 300-371 (output schema):** Update `brollVideoQueries` description:

```typescript
brollVideoQueries: {
  type: 'array',
  items: { type: 'string' },
  description: 'Exactly 4 YouTube search queries: [specific1, specific2, broad1, broad2]. Each must target a different visual subject.',
  minItems: 4,
  maxItems: 4,
}
```

#### `worker/types.ts`

No schema change needed — `brollVideoQueries: string[]` already handles 4 items. The tier information is implicit in ordering (first 2 = specific, last 2 = broad).

### Phase 2: Clip Scorer Module (NEW)

#### `worker/pipeline/clip-scorer.ts` (new file)

```typescript
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { logger } from '../logger.js';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const HAIKU_MODEL = 'anthropic/claude-haiku-4-5-20251001';

// Visual categories for continuity tracking
export type VisualCategory =
  | 'aerial' | 'indoor' | 'outdoor' | 'close-up'
  | 'wide-shot' | 'graphic' | 'archival';

export interface ClipScore {
  index: number;
  score: number;         // 0.0 - 1.0
  category: VisualCategory;
  reasoning: string;     // 1-sentence explanation
}

export interface ScoringResult {
  scores: ClipScore[];
  selectedIndex: number;
  fallback: boolean;     // true if scoring failed and first clip was used
}

/**
 * Score candidate clip thumbnails against scene dialogue using Claude Haiku vision.
 *
 * Sends all thumbnails in a single batched request to minimize cost.
 * Returns scores + visual categories for each candidate.
 *
 * Falls back gracefully: if scoring fails, returns index 0 with score 1.0.
 */
export async function scoreClips(
  thumbnailPaths: string[],
  sceneDialogue: string,
  usedCategories: VisualCategory[],  // categories of recent clips (for continuity)
  usedClipIds: Set<string>,          // IDs of clips used in previous scenes
  candidateIds: (string | null)[],   // YouTube/Pexels IDs per candidate
): Promise<ScoringResult> {
  if (thumbnailPaths.length === 0) {
    return { scores: [], selectedIndex: -1, fallback: true };
  }

  if (thumbnailPaths.length === 1) {
    // Only one candidate — skip scoring, assign default
    return {
      scores: [{ index: 0, score: 1.0, category: 'outdoor', reasoning: 'Single candidate' }],
      selectedIndex: 0,
      fallback: true,
    };
  }

  try {
    // Build multimodal message with thumbnails as base64
    const imageContent = thumbnailPaths.map((path, i) => {
      const imgBuffer = readFileSync(path);
      const base64 = imgBuffer.toString('base64');
      return [
        { type: 'text', text: `Clip ${i + 1}:` },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } },
      ];
    }).flat();

    const recentCategories = usedCategories.slice(-2).join(', ') || 'none';

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        messages: [
          {
            role: 'system',
            content: `You score B-roll video clips for relevance to narration. Return JSON only.`,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Score these ${thumbnailPaths.length} clip thumbnails for how well they visually match this narration:

"${sceneDialogue.slice(0, 500)}"

Recent clip categories used (avoid repeating): ${recentCategories}

For each clip, return:
- score: 0.0-1.0 (how well the visual matches the narration topic)
- category: one of [aerial, indoor, outdoor, close-up, wide-shot, graphic, archival]
- reasoning: 1 sentence why

Return JSON: { "clips": [{ "score": 0.85, "category": "aerial", "reasoning": "Shows cityscape matching urban development topic" }] }`,
              },
              ...imageContent,
            ],
          },
        ],
        temperature: 0,
        max_tokens: 300,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      logger.warn({ status: response.status }, 'Clip scoring API failed — using fallback');
      return fallbackResult(thumbnailPaths.length);
    }

    const result = await response.json();
    const content = result.choices?.[0]?.message?.content;
    if (!content) return fallbackResult(thumbnailPaths.length);

    const parsed = JSON.parse(content);
    const clips = parsed.clips;
    if (!Array.isArray(clips) || clips.length === 0) return fallbackResult(thumbnailPaths.length);

    // Build scores with dedup penalty
    const scores: ClipScore[] = clips.map((clip: any, i: number) => {
      let score = Math.max(0, Math.min(1, clip.score ?? 0.5));
      const category: VisualCategory = clip.category || 'outdoor';

      // Dedup penalty: -0.15 if this clip ID was used in a previous scene
      const clipId = candidateIds[i];
      if (clipId && usedClipIds.has(clipId)) {
        score = Math.max(0, score - 0.15);
      }

      // Continuity penalty: -0.10 if same category as last clip (unless score > 0.90)
      if (score <= 0.90 && usedCategories.length > 0 && category === usedCategories[usedCategories.length - 1]) {
        score = Math.max(0, score - 0.10);
      }

      return {
        index: i,
        score,
        category,
        reasoning: clip.reasoning || '',
      };
    });

    // Select highest scoring clip
    scores.sort((a, b) => b.score - a.score);
    const selectedIndex = scores[0].index;

    logger.info(
      { scores: scores.map(s => ({ i: s.index, score: s.score.toFixed(2), cat: s.category })), selected: selectedIndex },
      'Clip scoring complete',
    );

    return { scores, selectedIndex, fallback: false };
  } catch (err) {
    logger.warn({ error: (err as Error).message }, 'Clip scoring failed — using fallback');
    return fallbackResult(thumbnailPaths.length);
  }
}

function fallbackResult(count: number): ScoringResult {
  return {
    scores: Array.from({ length: count }, (_, i) => ({
      index: i,
      score: i === 0 ? 1.0 : 0.5,
      category: 'outdoor' as VisualCategory,
      reasoning: 'Fallback — scoring unavailable',
    })),
    selectedIndex: 0,
    fallback: true,
  };
}

/**
 * Extract a thumbnail frame at 2s from a video clip using FFmpeg.
 * Returns the path to the extracted JPEG, or null on failure.
 */
export async function extractThumbnail(
  videoPath: string,
  outputDir: string,
  clipIndex: number,
): Promise<string | null> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFilePromise = promisify(execFile);

  const thumbPath = resolve(outputDir, `thumb_candidate_${clipIndex}.jpg`);

  try {
    await execFilePromise('ffmpeg', [
      '-i', videoPath,
      '-ss', '2',
      '-vframes', '1',
      '-q:v', '3',
      '-y',
      thumbPath,
    ], { timeout: 10_000 });

    return thumbPath;
  } catch {
    return null;
  }
}
```

### Phase 3: Multi-Candidate Download + Scoring Integration

#### `worker/pipeline/clip-acquirer.ts`

**Modify `acquireClip()` (Lines 464-537) to become `acquireCandidates()`:**

```typescript
// New interface for candidate clips
interface ClipCandidate {
  localPath: string;
  thumbnailPath: string | null;
  source: 'youtube' | 'pexels' | 'ai-generated';
  clipId: string | null;  // YouTube video ID or Pexels video ID
  query: string;
  tier: 'specific' | 'broad';
}

/**
 * Download up to 2 candidate clips for a single slot.
 * Tries Tier 1 (specific) query first, then Tier 2 (broad) query.
 * Returns candidates for scoring.
 */
async function acquireCandidates(
  specificQuery: string,
  broadQuery: string,
  imagePrompt: string,
  clipIndex: number,
  options: ClipAcquireOptions & { targetDurationSec: number },
  deps: { dashScopeClient: DashScopeClient; runId: string },
  usedClipIds: Set<string>,
  onProgress?: (msg: string) => void,
): Promise<ClipCandidate[]> {
  const candidates: ClipCandidate[] = [];
  const { workDir, prefix, targetDurationSec } = options;

  // Try specific query (YouTube → Pexels)
  const c1 = await tryDownloadClip(specificQuery, clipIndex, 'specific', 0, options, deps, usedClipIds, onProgress);
  if (c1) candidates.push(c1);

  // Try broad query (YouTube → Pexels) — only if different from specific result
  const c2 = await tryDownloadClip(broadQuery, clipIndex, 'broad', 1, options, deps, usedClipIds, onProgress);
  if (c2 && (!c1 || c2.clipId !== c1.clipId)) candidates.push(c2);

  // If no real clips, fall back to T2I
  if (candidates.length === 0) {
    onProgress?.(`Clip ${clipIndex + 1}: Falling back to AI image...`);
    const kbPath = await generateT2IFallback(imagePrompt, targetDurationSec, workDir, prefix, clipIndex, deps.dashScopeClient, deps.runId);
    if (kbPath) {
      candidates.push({
        localPath: kbPath,
        thumbnailPath: null,
        source: 'ai-generated',
        clipId: null,
        query: imagePrompt,
        tier: 'broad',
      });
    }
  }

  return candidates;
}

// Helper: try YouTube then Pexels for a single query
async function tryDownloadClip(
  query: string, clipIndex: number, tier: 'specific' | 'broad',
  candidateIndex: number, options: ClipAcquireOptions & { targetDurationSec: number },
  deps: any, usedClipIds: Set<string>, onProgress?: (msg: string) => void,
): Promise<ClipCandidate | null> {
  const { workDir, prefix, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const uid = randomUUID().slice(0, 8);
  const rawPath = resolve(workDir, `${prefix}_broll_candidate_${clipIndex}_${candidateIndex}_${uid}.mp4`);

  // YouTube
  const ytResult = await downloadYouTube(query, rawPath, timeoutMs);
  if (ytResult.ok && await validateClip(rawPath)) {
    const normPath = resolve(workDir, `${prefix}_broll_cand_${clipIndex}_${candidateIndex}.mp4`);
    await cropAndNormalize(rawPath, normPath);
    await unlink(rawPath).catch(() => {});
    if (await validateClip(normPath)) {
      const thumbPath = await extractThumbnail(normPath, workDir, candidateIndex);
      return { localPath: normPath, thumbnailPath: thumbPath, source: 'youtube', clipId: ytResult.videoId || null, query, tier };
    }
  }

  // Pexels
  const pxPath = resolve(workDir, `${prefix}_broll_px_cand_${clipIndex}_${candidateIndex}_${uid}.mp4`);
  const pxResult = await downloadPexels(query, pxPath, timeoutMs);
  if (pxResult.ok && await validateClip(pxPath)) {
    const normPath = resolve(workDir, `${prefix}_broll_cand_${clipIndex}_${candidateIndex}.mp4`);
    await cropAndNormalize(pxPath, normPath);
    await unlink(pxPath).catch(() => {});
    if (await validateClip(normPath)) {
      const thumbPath = await extractThumbnail(normPath, workDir, candidateIndex);
      return { localPath: normPath, thumbnailPath: thumbPath, source: 'pexels', clipId: pxResult.videoId || null, query, tier };
    }
  }

  return null;
}
```

**Modify `acquireSceneClips()` (Lines 540-598) to use candidates + scoring:**

```typescript
export async function acquireSceneClips(
  videoQueries: string[],        // [specific1, specific2, broad1, broad2]
  imagePrompts: string[],
  totalDurationSec: number,
  sceneDialogue: string,          // NEW: for scoring
  options: ClipAcquireOptions,
  deps: { dashScopeClient: DashScopeClient; runId: string },
  usedClipIds: Set<string>,       // NEW: for dedup
  usedCategories: VisualCategory[], // NEW: for continuity
  onProgress?: (msg: string) => void,
): Promise<{ clipPaths: string[]; totalDurationSec: number; clipLogs: AcquiredClip[]; categories: VisualCategory[] }> {
  // Reset per-run flags
  ytBotBlocked = false;
  ytQuotaExhausted = false;

  const clipDuration = options.targetDurationSec || DEFAULT_CLIP_DURATION_SEC;
  const numClips = Math.max(1, Math.ceil(totalDurationSec / clipDuration));

  // Pair queries: [specific1+broad1], [specific2+broad2]
  const specificQueries = videoQueries.slice(0, 2);
  const broadQueries = videoQueries.slice(2, 4);
  const prompts = padArray(imagePrompts, numClips);

  const clipPaths: string[] = [];
  const clipLogs: AcquiredClip[] = [];
  const newCategories: VisualCategory[] = [];

  for (let i = 0; i < numClips; i++) {
    const specific = specificQueries[i % specificQueries.length] || broadQueries[0];
    const broad = broadQueries[i % broadQueries.length] || specificQueries[0];

    // Download candidates
    const candidates = await acquireCandidates(
      specific, broad, prompts[i], i,
      { ...options, targetDurationSec: clipDuration },
      deps, usedClipIds, onProgress,
    );

    if (candidates.length === 0) {
      logger.warn({ clipIndex: i }, 'No candidates acquired for clip');
      continue;
    }

    // Score candidates
    const thumbPaths = candidates.map(c => c.thumbnailPath).filter(Boolean) as string[];
    const candidateClipIds = candidates.map(c => c.clipId);

    let selectedIdx = 0;
    if (thumbPaths.length >= 2) {
      const result = await scoreClips(
        thumbPaths,
        sceneDialogue,
        [...usedCategories, ...newCategories],
        usedClipIds,
        candidateClipIds,
      );
      selectedIdx = result.selectedIndex;

      // Track category
      const selectedScore = result.scores.find(s => s.index === selectedIdx);
      if (selectedScore) {
        newCategories.push(selectedScore.category);
      }
    }

    const selected = candidates[selectedIdx] || candidates[0];
    clipPaths.push(selected.localPath);
    clipLogs.push({ localPath: selected.localPath, source: selected.source, durationSec: clipDuration });

    // Track clip ID for dedup
    if (selected.clipId) {
      usedClipIds.add(selected.clipId);
    }

    // Cleanup non-selected candidates
    for (let j = 0; j < candidates.length; j++) {
      if (j !== selectedIdx) {
        await unlink(candidates[j].localPath).catch(() => {});
        if (candidates[j].thumbnailPath) await unlink(candidates[j].thumbnailPath).catch(() => {});
      }
    }
  }

  return { clipPaths, totalDurationSec: clipPaths.length * clipDuration, clipLogs, categories: newCategories };
}
```

### Phase 4: Scene Processor Integration

#### `worker/scene-processor.ts`

**Add dedup state to `processScene()` calls:**

The scene processor already processes scenes sequentially in `server.ts`. Add `usedClipIds` and `usedCategories` as mutable state:

```typescript
// In server.ts scene loop (~line 168):
const usedClipIds = new Set<string>();
const usedCategories: VisualCategory[] = [];

for (const scene of scenes) {
  const result = await processScene(scene, {
    // ... existing params
    usedClipIds,         // NEW
    usedCategories,      // NEW
  });
  // usedClipIds and usedCategories are mutated inside processScene
}
```

**In scene-processor.ts, pass to `acquireSceneClips()`:**

```typescript
// In processPresenterScene (~line 269):
const clipResult = await acquireSceneClips(
  scene.brollVideoQueries || [],
  scene.brollImagePrompts || [],
  brollDuration,
  scene.dialogue,           // NEW: for scoring
  { workDir, prefix, targetDurationSec: sceneConfig.clipDurationSec },
  { dashScopeClient: client, runId },
  params.usedClipIds,       // NEW: for dedup
  params.usedCategories,    // NEW: for continuity
);

// After clip selection, extend usedCategories
params.usedCategories.push(...clipResult.categories);
```

**Kinetic mode:** Uses simplified flow — pass `usedClipIds` for dedup but skip vision scoring (kinetic B-roll is darkened background, visual match is less critical).

### Phase 5: Run Logging

#### `worker/run-logger.ts`

Update `BrollLog` to include scoring data:

```typescript
export interface BrollLog {
  queries: string[];
  imagePrompts: string[];
  results: Array<{
    query: string;
    imagePrompt: string;
    source: string;
    relevanceScore: number;  // Already exists — now populated by scorer
    visualCategory: string;
    tier: 'specific' | 'broad';
    candidates?: Array<{
      query: string;
      source: string;
      score: number;
      category: string;
      selected: boolean;
    }>;
  }>;
  fallbackUsed: boolean;
  totalImages: number;
  clips?: Array<{
    source: 'youtube' | 'pexels' | 'ai-generated';
    durationSec: number;
  }>;
}
```

## Quota & Cost Analysis

### YouTube API Quota

| Scenario | Queries/Video | Videos/Day (100 quota) |
|----------|--------------|----------------------|
| **Current** (2-3 queries/scene) | ~18 | ~5 |
| **New** (4 queries/scene, 2 slots) | ~48 | ~2 |
| **With adaptive skip** (skip YouTube if quota <10) | ~48 max | ~2, graceful degradation to Pexels |

**Mitigation:** Add quota tracking (`ytSearchesThisDay` counter) and skip YouTube when quota is low. Fall back to Pexels (unlimited, free API). Request YouTube API quota increase to 1000/day ($0/free) via GCP console for long-term.

### Cost per Video

| Component | Current | After |
|-----------|---------|-------|
| Script expansion (Claude Sonnet) | ~$0.08 | ~$0.08 (same call, better prompt) |
| Clip downloads (YouTube/Pexels) | $0 | $0 (2x bandwidth, but no API cost) |
| Vision scoring (Claude Haiku) | $0 | ~$0.024 (12 calls × $0.002) |
| T2I fallback (DashScope) | ~$0.05 | ~$0.05 (unchanged) |
| **Total extra** | — | **~$0.024** |

### Pipeline Time Impact

| Step | Time Added |
|------|-----------|
| Extra clip downloads (2nd candidate per slot) | +10-15s (parallel with 1st) |
| Thumbnail extraction (FFmpeg) | +2s (12 clips × 0.15s) |
| Vision scoring (Haiku API calls) | +8-12s (12 calls, ~1s each) |
| **Total extra** | **~20-27s** (within 30s budget) |

## Edge Cases

| Edge Case | Handling |
|-----------|----------|
| Vision scoring API fails | Fall back to first candidate (current behavior) |
| Only 1 candidate downloads | Skip scoring, use directly |
| All YouTube + Pexels fail | T2I + Ken Burns fallback (unchanged) |
| YouTube quota exhausted mid-video | Skip YouTube for remaining scenes, use Pexels only |
| Same YouTube video found for both queries | Dedup at candidate level — only keep 1 |
| Thumbnail extraction fails | Score without that candidate's thumbnail |
| Score tie | Prefer specific tier → YouTube → shorter duration |
| All candidates score <0.3 | Use highest regardless (bad B-roll > no B-roll) |
| Kinetic mode | Skip scoring, use dedup only |
| Voiceover mode | Full scoring (voiceover has most B-roll) |

## Acceptance Criteria

### Functional Requirements
- [ ] Script expander generates 4 tiered queries per scene (2 specific + 2 broad)
- [ ] Clip acquirer downloads up to 2 candidates per slot
- [ ] Vision scorer sends thumbnails to Claude Haiku and returns scores + categories
- [ ] Best-scoring clip is selected; non-selected candidates are cleaned up
- [ ] Used clip IDs are tracked across scenes (no exact duplicates)
- [ ] Adjacent clips avoid same visual category (unless score >0.90)
- [ ] Graceful degradation: scoring failure → first clip fallback
- [ ] Run logger captures candidate scores, selected clip, visual categories
- [ ] Kinetic mode skips scoring but uses dedup

### Non-Functional Requirements
- [ ] Extra cost per video stays under $0.10
- [ ] Extra pipeline time stays under 30 seconds
- [ ] YouTube API quota burn stays under 50 searches per video
- [ ] VPS memory stays under 3GB during clip acquisition (2 candidates at a time, not 36)

## Implementation Order

1. **`worker/pipeline/clip-scorer.ts`** — New module: vision scoring + thumbnail extraction
2. **`worker/script-expander.ts`** — Update prompt for tiered queries (4 per scene)
3. **`worker/pipeline/clip-acquirer.ts`** — Multi-candidate download + scoring integration
4. **`worker/scene-processor.ts`** — Pass dedup state + dialogue, extend signature
5. **`worker/server.ts`** — Initialize `usedClipIds` + `usedCategories` in scene loop
6. **`worker/run-logger.ts`** — Update `BrollLog` with scoring data
7. **`worker/types.ts`** — No changes needed (string[] handles 4 queries)
8. **Test** — Run 2 videos, compare B-roll relevance before/after, verify quota + cost

## Files to Modify

### VPS Worker (manual SCP + build + PM2 restart)
| File | Changes |
|------|---------|
| `worker/pipeline/clip-scorer.ts` | **NEW** — Vision scoring + thumbnail extraction |
| `worker/script-expander.ts` | Tiered query instructions in SHARED_RULES + output schema |
| `worker/pipeline/clip-acquirer.ts` | `acquireCandidates()`, updated `acquireSceneClips()` signature |
| `worker/scene-processor.ts` | Pass `usedClipIds`, `usedCategories`, `dialogue` to acquirer |
| `worker/server.ts` | Initialize dedup state in scene loop |
| `worker/run-logger.ts` | Update `BrollLog` with scoring fields |

### No Frontend Changes
This is entirely a worker-side improvement. No UI, API route, or database changes needed.

## References

- **Brainstorm**: `docs/brainstorms/2026-02-25-broll-relevance-improvement-brainstorm.md`
- **Current clip acquirer**: `worker/pipeline/clip-acquirer.ts:464-537` (acquireClip)
- **Script expander queries**: `worker/script-expander.ts:126-136` (SHARED_RULES)
- **Scene processor integration**: `worker/scene-processor.ts:268-284` (acquireSceneClips call)
- **Run logger schema**: `worker/run-logger.ts:22-42` (BrollLog with existing relevanceScore field)
- **FFmpeg gotchas**: `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`
- **Clip acquirer code review**: `docs/solutions/code-review/clip-acquirer-multi-agent-review.md`
