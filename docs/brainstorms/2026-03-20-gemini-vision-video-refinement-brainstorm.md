---
topic: Gemini Vision Video Analysis for Refinement Chat
date: 2026-03-20
status: decided
---

# Gemini Vision Video Analysis for Refinement Chat

## Problem

The refinement chat only has the original text prompt — it can't "see" the actual video output. When a user says "the motion is wrong" or "the colors are off", the AI has to guess what the video looks like. Adding vision analysis lets the AI understand the visual output and give much better prompt refinement suggestions.

## What We're Building

When the user clicks **Refine** in the VideoLightbox, the system:

1. **Extracts 3-4 keyframes** from the video on the server side
2. **Sends frames to Gemini 2.0 Flash** (via OpenRouter) for visual analysis
3. **Auto-analyzes on panel open** — the first assistant message includes observations about what the video actually shows
4. The refinement AI then has both the original prompt AND the visual analysis to suggest better prompts

### Flow

1. User clicks Refine → refinement panel opens
2. Frontend sends `video_url` to a new `/api/ai-videos/analyze-video` endpoint
3. Server downloads video, extracts 3-4 frames at even intervals
4. Frames sent to Gemini 2.0 Flash vision model with analysis prompt
5. Analysis result injected into the refinement chat as the first assistant message
6. User describes what to fix → AI uses both prompt + visual context to refine

### Keyframe Extraction (Server-Side)

- Download video from Supabase URL
- Extract frames at 25%, 50%, 75% timestamps (3 frames for short videos, 4 for longer)
- Resize to reasonable dimensions (e.g., 720px wide) to reduce payload
- Convert to base64 for OpenRouter vision API
- **FFmpeg on Vercel**: Use `@ffmpeg-installer/ffmpeg` or `fluent-ffmpeg` — Vercel serverless supports it with `maxDuration=60`

### Vision Model

- **Gemini 2.0 Flash** via OpenRouter (`google/gemini-2.0-flash-001`)
- Already configured in `src/lib/ai/openrouter.ts` as `GEMINI_FLASH_MODEL`
- Fast (~2-3s), cheap, good at structured visual analysis
- Analysis prompt asks for: subjects, actions, camera movement, style, colors, composition, any artifacts

### Integration with Refine Chat

- The analysis is injected into the system prompt of the refine-prompt API (not as a chat message)
- This gives the refinement AI (Claude Sonnet) full visual context alongside the original prompt
- The first assistant message changes from generic "What would you like to change?" to a contextual observation like "I can see the video shows [description]. What would you like to change?"

## Why This Approach

1. **Keyframes over full video** — Cheaper, faster, works with all vision models via OpenRouter
2. **Server-side extraction** — Clean separation, no browser compatibility issues, works on mobile
3. **Auto-analyze** — Reduces friction, user doesn't need to describe what the video shows
4. **Gemini Flash** — Already configured, fast, cheapest vision model available

## Key Decisions

- [x] Trigger: Auto-analyze when refinement panel opens
- [x] Input method: Extract 3-4 keyframes from video
- [x] Extraction: Server-side in the API route
- [x] Vision model: Gemini 2.0 Flash via OpenRouter
- [x] Integration: Inject analysis into refine-prompt system prompt context

## Open Questions

_None — all key decisions resolved._

## Reference Files

- `src/app/api/ai-videos/refine-prompt/route.ts` — current refine API (add video analysis context)
- `src/lib/ai/openrouter.ts` — OpenRouter client with `GEMINI_FLASH_MODEL` already exported
- `src/components/ai-videos/VideoLightbox.tsx` — RefinementPanel sends `video_url` to API
