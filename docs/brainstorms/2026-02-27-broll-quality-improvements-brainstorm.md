# B-Roll Quality Improvements Brainstorm

**Date**: 2026-02-27
**Status**: Complete
**Context**: Run analysis `778926dc` revealed 4 systemic B-roll issues. The most relevant video (actual match highlights) never surfaced because the system doesn't search for it. 8/11 YouTube clips were rejected by caption detection. Only 1 candidate per scene survived, so scoring (quality comparison) never ran.

---

## What We're Building

A multi-layered improvement to the B-roll clip acquisition pipeline that addresses 4 issues simultaneously:

1. **Highlight Video Smart Snippeting** — Find the actual match/event highlights video, download its captions, use AI to pick the best timestamp per scene, download only those sections. Multiple scenes can share the same source video at different timestamps.

2. **Smarter Caption Detection** — Update the Haiku vision prompt to distinguish between actual burned-in subtitles (reject) vs. scoreboards, broadcast graphics, and channel watermarks (accept). The current prompt asks "Does this contain burned-in text?" which flags everything.

3. **Deeper Search Pool (ytsearch3)** — Change from `ytsearch1` (1 result) to `ytsearch3` (3 results per query). With 4 queries per scene, this gives up to 12 candidates instead of 4, making scoring meaningful.

4. **Crossfade Resolution Normalization** — Force all clips to normalize to exactly 720x1280 so FFmpeg xfade transitions work consistently.

---

## Why This Approach

### Highlight Video is the Highest-Impact Fix

The run analysis showed the orchestrator used CAUSE/EFFECT/SYMBOL visual modes to generate conceptual queries ("EuroLeague basketball game action European arenas"). These found *generic* EuroLeague footage (Olympiacos vs Monaco), not the *actual* Dubai vs Lyon-Villeurbanne game.

Meanwhile, the actual match highlights video (`0mXUD3GzhiY`) existed on YouTube and would have been the #1 result for a direct query like "Dubai Basketball Lyon-Villeurbanne EuroLeague highlights." This video is far more relevant — it shows the actual players, venue, and game moments being narrated.

**Key insight from user**: A long highlight video (5-10 min) contains multiple relevant moments — the winning shot, player celebrations, gameplay action. Instead of using a different video per scene, **take different timestamps from the same highlight video**. This ensures visual consistency (same arena, same teams, same color palette) while showing different moments matching each scene's narration.

### Parallel Strategy (Not Replace)

Both approaches run simultaneously:
- **Highlight flow**: Finds the match video → AI picks timestamps per scene → downloads sections
- **Per-scene flow**: Existing orchestrator queries (CAUSE/EFFECT/SYMBOL) find supplementary footage
- **Scoring**: All candidates from both flows compete in the same scoring round per scene

This way, if no highlight video exists (e.g., a policy article about economic impacts), the per-scene search still works. The highlight flow is additive, not a replacement.

### Captions-First Download Strategy

For the highlight video, don't download the full 5-10 min video. Instead:
1. `yt-dlp --write-auto-subs --skip-download` → fetch just the auto-captions (fast, ~KB)
2. AI reads captions + all scene dialogues → picks best timestamp per scene
3. `yt-dlp --download-sections *start-end` → download only the 2-3s sections needed

This saves bandwidth (KB of captions vs. 100MB+ of video) and is faster.

---

## Key Decisions

### 1. Highlight flow supplements per-scene search (not replaces)
Both run in parallel. All candidates scored together. If no highlights exist, existing flow is unaffected.

### 2. AI analyzes YouTube auto-captions to pick timestamps
Cheaper and faster than frame-by-frame vision analysis. Works well for sports/news highlights that always have auto-captions. Falls back to per-scene search if no captions available.

### 3. ytsearch3 (3 results per query)
3 results × 4 queries = up to 12 candidates per scene. Good balance — meaningful scoring without excessive download time. The GCP proxy's `/search-download` endpoint needs updating to support multiple results.

### 4. Smarter caption detection prompt
Current prompt (line 120-128 of `clip-validator.ts`):
```
"Does this video clip contain burned-in text or captions overlaid on the footage?"
```
This flags scoreboards, broadcast graphics, and watermarks — all normal in sports footage. New prompt should explicitly distinguish:
- **REJECT**: Permanent subtitle text (white/yellow text bars at bottom, covering large area)
- **ACCEPT**: Scoreboards, small channel watermarks, broadcast graphics, game overlays

### 5. Force 720x1280 normalization for crossfade
`cropAndNormalize()` currently produces varying output sizes (704x1248 vs 720x1280) depending on input aspect ratio. Fix: force scale to exactly 720x1280 as the last FFmpeg filter step.

---

## Architecture Overview

```
Article: "Dubai Basketball eases past Lyon-Villeurbanne"
                    │
                    ▼
         ┌─────────────────────┐
         │  Visual Orchestrator │ (Claude Sonnet 4.5)
         │  Reads all scenes    │
         └──────┬──────────────┘
                │
        ┌───────┴────────┐
        ▼                ▼
  HIGHLIGHT FLOW    PER-SCENE FLOW (existing)
        │                │
  1. Generate direct     1. CAUSE/EFFECT/SYMBOL
     match query            queries per scene
        │                │
  2. ytsearch1 →         2. ytsearch3 per query
     find highlights        (3 results each)
        │                │
  3. Fetch auto-caps     3. Download + caption
     (--skip-download)      check + Pexels fallback
        │                │
  4. AI picks best       4. Up to 12 candidates
     timestamp per          per scene
     scene                  │
        │                │
  5. Download only       │
     those sections      │
        │                │
        └───────┬────────┘
                ▼
    ┌───────────────────────┐
    │  Clip Scorer (Haiku)  │
    │  Score ALL candidates │
    │  from both flows      │
    └───────────────────────┘
                │
                ▼
         Best clip per scene
```

---

## Impact Estimate

| Fix | Impact | Effort | Priority |
|-----|--------|--------|----------|
| Highlight video smart snippeting | HIGH — most relevant footage possible | Medium — new flow, AI timestamp picker, proxy changes | P1 |
| Smarter caption detection prompt | HIGH — 73% rejection rate → maybe 20% | Small — prompt change only | P1 |
| ytsearch3 (3 results per query) | MEDIUM — 12 candidates vs 4, scoring actually runs | Small — proxy + acquirer changes | P2 |
| Force 720x1280 normalization | LOW — cosmetic (hard cut vs crossfade) | Small — one-line FFmpeg change | P3 |

---

## Open Questions

*None — all resolved during brainstorm.*

## Resolved Questions

1. **Should DIRECT queries be on every scene?** → No. The highlight flow finds one video, then AI picks different timestamps per scene from that same video. Each scene gets the most relevant moment.
2. **Primary or supplement?** → Supplement. Both highlight flow and per-scene flow run in parallel. All candidates scored together.
3. **How to find timestamps?** → AI analyzes YouTube auto-captions (fast, cheap). Download only the specific sections needed.
4. **Caption detection fix?** → Smarter prompt. Distinguish subtitles (reject) from scoreboards/graphics (accept).
5. **Search depth?** → ytsearch3 (3 results per query). Proxy needs updating to support multiple results.
6. **Vision model?** → Already in pipeline: Claude Haiku 4.5 via OpenRouter. Just needs a better prompt.
