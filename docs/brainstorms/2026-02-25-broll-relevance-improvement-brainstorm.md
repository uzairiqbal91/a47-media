---
topic: B-Roll Relevance Improvement
date: 2026-02-25
status: decided
approach: Full pipeline upgrade (query + scoring + continuity)
---

# B-Roll Relevance Improvement

## What We're Building

A full-pipeline upgrade to B-roll clip acquisition that improves visual relevance, eliminates generic/irrelevant footage, and ensures visual coherence across the video. Three layers of improvement:

1. **Smarter query generation** — More specific, entity-aware, multi-tier search queries
2. **Multi-candidate scoring** — Download multiple clips per slot, use vision model to pick best match
3. **Visual continuity & dedup** — Prevent repeated visuals across clips and scenes

## Why This Approach

Current pipeline grabs the first YouTube/Pexels result for each 3-6 word query. Problems:
- Queries are often too generic ("Dubai skyline footage") when the scene discusses something specific
- First result isn't always best — could be a random vlog or tangentially related content
- No validation that downloaded clip actually matches the narration
- Adjacent clips sometimes show the same visual (two skyline shots back-to-back)
- Same footage can appear in multiple scenes across a video

The full upgrade addresses all three layers within a balanced cost target (~$0.05-0.08 extra per video).

## Current Pipeline Analysis

### Query Generation (script-expander.ts)

**What the LLM receives:**
- Full article content (4000 chars)
- Editorial angle (thesis, narrative strategy, emotional arc)
- Storyboard beats with scene narration
- House Lens brand voice

**What the LLM generates per scene:**
- `brollQueries`: 2-3 short terms (logging only)
- `brollImagePrompts`: 2-3 detailed scene descriptions (T2I fallback)
- `brollVideoQueries`: 2-3 YouTube-searchable phrases (3-6 words)

**Weaknesses:**
- Queries are generic (e.g., "trade agreement signing" when the article names a specific deal)
- No fallback tiers — if the specific query fails, there's no progressively more generic alternative
- Only 2-3 queries per scene — not enough variety
- No instruction to differentiate queries from each other (all 3 might be variations of the same concept)

### Search + Selection (clip-acquirer.ts)

**Current flow:**
1. YouTube Data API v3 search → get 3 video IDs → try first downloadable one
2. Pexels API → take first result
3. T2I + Ken Burns fallback

**Weaknesses:**
- Takes first downloadable clip, not best-matching clip
- YouTube returns 3 video IDs but we try them sequentially for download success, not relevance
- No thumbnail/frame analysis to verify visual content
- Pexels results can be very generic stock footage

### Assembly (scene-processor.ts)

**Current flow:**
- Concat downloaded clips with hard cuts
- Trim to TTS audio duration
- Replace audio with TTS voiceover

**Weaknesses:**
- No visual continuity check between adjacent clips
- No cross-scene dedup (same YouTube video could appear in scene 1 and scene 3)
- No awareness of clip visual content after download

## Key Decisions

### 1. Query Generation Improvements

**Generate 4-5 tiered queries per scene instead of 2-3:**
- Tier 1 (specific): Entity names, event names, locations (e.g., "ADIPEC 2025 Abu Dhabi exhibition hall")
- Tier 2 (medium): Topic + context (e.g., "oil gas conference exhibition floor")
- Tier 3 (broad): General visual concept (e.g., "energy industry event footage")

**Add dialogue-to-visual mapping instruction:**
- "For each line of narration, describe what the viewer would expect to see on screen"
- Force the LLM to think about visual storytelling, not just topic relevance

**Require query diversity:**
- "Each query must show a DIFFERENT visual subject — do not generate variations of the same shot"
- Example: Scene about UAE trade → (1) port with containers, (2) handshake at summit, (3) cargo ship aerial — NOT three variations of "trade agreement"

### 2. Multi-Candidate Scoring

**Download 2-3 candidates per clip slot:**
- Try YouTube with Tier 1 query → download top result
- Try YouTube with Tier 2 query → download top result
- Try Pexels with best query → download top result

**Score candidates using vision model (Claude Haiku):**
- Extract a thumbnail frame at 2s from each downloaded clip (FFmpeg)
- Send thumbnails + scene dialogue to Haiku: "Which image best represents what a viewer should see during this narration: [dialogue]?"
- Pick highest-scored clip, discard others

**Cost estimate:** ~1-2 Haiku calls per scene (batch thumbnails into one call), ~$0.01-0.02 per scene, ~$0.03-0.06 per video (3 scenes).

**Fallback:** If only one candidate downloads successfully, skip scoring and use it directly.

### 3. Visual Continuity & Dedup

**Cross-clip continuity (within a scene):**
- Track visual categories of selected clips (e.g., "aerial", "indoor", "crowd", "object close-up")
- Avoid adjacent clips with same category
- Simple heuristic: ask the scoring LLM to also tag each clip with a visual category

**Cross-scene dedup:**
- Track YouTube video IDs and Pexels video IDs across all scenes
- If a video ID was already used in a previous scene, skip it and try next candidate
- Simple set-based dedup — no extra API calls needed

**Visual category tracking:**
- Add to the scoring call: "Also tag this image as one of: aerial, indoor, outdoor, close-up, crowd, data-visualization, nature, urban, other"
- Store tags per clip, use for continuity check

## Open Questions

None — all key decisions resolved during brainstorm.

## Implementation Files

### Modified
- `worker/script-expander.ts` — Tiered query generation, query diversity instructions
- `worker/pipeline/clip-acquirer.ts` — Multi-candidate download, scoring, dedup tracking
- `worker/scene-processor.ts` — Pass used clip IDs across scenes, continuity check

### New
- `worker/pipeline/clip-scorer.ts` — Vision model scoring + visual category tagging (new module)

## Cost Impact

| Component | Current | After |
|-----------|---------|-------|
| Query generation | $0 (same LLM call) | $0 (same LLM call, better prompt) |
| Clip download | 1 clip per slot | 2-3 candidates per slot (more bandwidth, same API cost) |
| Scoring | $0 | ~$0.01-0.02 per scene (Haiku vision) |
| Dedup | $0 | $0 (in-memory set) |
| **Total extra per video** | — | **~$0.05-0.08** |

## Success Criteria

- B-roll clips visually match the narration topic in >80% of cases (vs. ~50% today)
- No repeated footage across scenes in the same video
- Adjacent clips within a scene show different visual subjects
- Total pipeline time increase < 30 seconds per video
- Extra cost stays under $0.10 per video
