# Video Frame Swap (Character Swap)

**Date**: 2026-03-27
**Status**: Brainstorm complete

## What We're Building

A "Swap Frame" feature on existing generated videos that uses an AI agent to automatically fix visual mismatches (wrong character, background, style) by analyzing the video, generating a corrected first frame via Seedream 5.0, then auto-regenerating the video.

**Problem**: Video models sometimes hallucinate the wrong character (e.g., prompt says Superman, video shows Batman) or get other visuals wrong. Users need a one-click way to correct this.

**User flow**:
1. User sees a generated video with wrong character/visuals
2. Clicks "Swap Frame" button (next to Refine/Reuse/Delete)
3. Modal opens → agent auto-analyzes: captures frame from video, compares to original prompt via Gemini Flash vision
4. Agent identifies the mismatch, generates a corrected image prompt
5. Seedream 5.0 auto-generates 1 corrected frame
6. User sees the result: **Approve** (auto-regenerates video with frame as `firstFrameUrl`) or **Reject** (agent tries again)
7. On reject: agent retries with adjusted prompt. "Cancel" button available to bail out.

## Why This Approach

- **Agent-driven**: No manual prompt editing — AI detects what went wrong and fixes it
- **Inline modal**: Self-contained, doesn't navigate away from video context
- **Reuses existing infra**: Seedream 5.0 (AI Images), Seedance `firstFrameUrl`, analyze-video (Gemini Flash), client-side frame capture
- **1 image per attempt**: Fast, free. Agent retries if rejected.
- **Auto-regenerate**: After frame approval, video generation starts immediately

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Entry point | Button on existing videos | Users react to what they see |
| Prompt generation | AI agent (auto) | Agent analyzes mismatch via Gemini Flash vision, crafts corrected image prompt |
| User role | Approve/reject only | No manual prompt editing — agent handles it |
| Vision model | Gemini Flash (reuse analyze-video) | Already built, proven pattern |
| Image model | Same Seedream 5.0 | Proven quality, no new config |
| Image count | 1 per attempt | Fast & free — agent retries on reject |
| Video regen | Auto after approval | Minimal friction |
| Credits | Free (frame gen bundled) | Frame is a correction tool, not standalone creation |
| Concurrency limit | Bypass AI image limits | Utility step, not standalone image gen |
| Failure handling | Retry + Cancel buttons | User can bail if it keeps failing |
| UX pattern | Inline modal overlay | Stays in context |

## Technical Notes

**Existing pieces to reuse**:
- `generateSingleImage()` from `/api/ai-images/route.ts` — core Seedream 5.0 call
- `firstFrameUrl` support in Seedance video gen — already wired
- `upload-frame` endpoint — handles frame uploads to Supabase
- `captureFrames()` from `capture-frame.ts` — client-side video frame extraction
- Gemini Flash vision from `analyze-video` route — frame analysis

**New pieces needed**:
- "Swap Frame" button on video cards/rows
- `SwapFrameModal` component (shows agent progress → frame preview → approve/reject)
- New API route `/api/ai-videos/swap-frame`:
  - Accepts: original video prompt, captured frame (base64), video metadata
  - Step 1: Gemini Flash analyzes frame vs prompt → identifies mismatch
  - Step 2: LLM generates corrected image prompt
  - Step 3: Seedream 5.0 generates frame
  - Returns: generated frame URL + agent explanation
- Auto-trigger video generation after frame approval (client-side, reuses existing submit flow)

**Bypass rules**:
- No credit deduction for frame generation
- No concurrency check against `ai_image_generations` limits
- Frame stored in `ai_videos` bucket (not `ai-generated-images`)

## Open Questions

None — all key decisions resolved.
