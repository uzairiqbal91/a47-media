# Brainstorm: Frame Picker for Visual Reference on Refine → Generate

**Date:** 2026-03-26
**Status:** Draft
**Supersedes:** `2026-03-26-refine-prompt-visual-context-retention-brainstorm.md` (upgrades the UX)

---

## Problem

The current implementation captures a frame automatically at 25% of the video's duration and silently passes it as `referenceImageUrl`. The 25% timestamp is arbitrary and may land on a blurry frame, a title card, or a moment that doesn't represent the visual style the user wants to preserve.

The user knows best which moment in their video has the look they want to carry forward — no algorithm can know "frame 2 has the golden-hour lighting I want to keep."

---

## What We're Building

When the AI returns a **refined prompt** in the chat panel, capture 3 frames from the original video and display them as clickable thumbnails above the "Generate now" button.

The user taps the frame that best represents the visual style they want to preserve. That frame is used as `referenceImageUrl` in the new generation.

---

## Why This Approach

### Chosen: 3-frame strip, user picks

**Why over auto-selection:**
- User intent can't be inferred algorithmically ("sharpest" ≠ "best for style reference")
- The picker is a tiny UI addition — 3 thumbnails, one tap — minimal friction
- Gives the user visible confirmation of what the reference will be

**Why NOT Seedream:**
- Seedream generates a *new* image from the *new* prompt — it represents the target, not the source
- The goal is to preserve the original video's visual style, not predict the new one
- Seedream adds latency, cost, and solves the wrong problem for this use case

---

## Key Decisions

| Decision | Choice | Rationale |
|---|---|---|
| When to capture frames | When refined prompt message arrives (not on button click) | Frames are ready to display before the user acts |
| How many frames | 3 | Enough choice without overwhelming; matches existing captureFrames output |
| Frame selection required? | Optional — user can generate without selecting a frame | Keeps the fallback path (no reference) working |
| Where thumbnails live | In the chat, above/inline with the "Generate now" button | Natural placement at the decision point |
| Upload timing | On "Generate now" click (after user selects) | Avoids uploading unused frames if user dismisses |
| Thumbnail size | ~80×45px (16:9) or ~60×107px (9:16) | Small enough to fit inline, big enough to evaluate |

---

## User Flow

```
Refined prompt message appears in chat
        │
        ▼
Capture 3 frames from original video (client-side, ~1s)
        │
        ▼
Display 3 thumbnails above "Generate now" button
  [frame 1]  [frame 2]  [frame 3]
        │
        ▼
User taps a frame → it highlights (ring/border)
        │
        ▼
User clicks "Generate now"
        │
        ▼
Selected frame is uploaded → referenceImageUrl injected
        │
        ▼
New video generation with visual anchor
```

If user skips (no frame selected) → generates without referenceImageUrl (current behaviour).

---

## Affected Files

| File | Change |
|---|---|
| `src/components/ai-videos/useRefinementChat.tsx` | Capture frames when refined prompt arrives; expose `frames` + `selectedFrame` + `setSelectedFrame` state |
| `src/components/ai-videos/RefinementChatMessages.tsx` (or inline in useRefinementChat) | Render 3 frame thumbnails above "Generate now" button |
| `src/components/ai-videos/AiVideoStudio.tsx` | Pass `selectedFrame` (base64) through the generate call; upload on click |
| `src/components/ai-videos/capture-frame.ts` | Already exists — no change needed |

---

## Open Questions

None — ready to plan.

---

## Out of Scope

- Seedream-generated reference images (different use case: from-scratch generation)
- Showing frame picker in the pre-generation "Enhance prompt" flow
- Storing which frame was used as reference in the DB (the `options.referenceImageUrl` persists it already)
