# Video Refinement Chat — Brainstorm

**Date:** 2026-03-17
**Status:** Ready for planning
**Feature:** Iterative video prompt refinement via chat interface

---

## What We're Building

A mini chat interface that lets users describe what went wrong with a generated video and iteratively refine the prompt with AI assistance before regenerating. The chat replaces the left form panel when triggered, giving full space for conversation.

### User Flow

1. User generates a video → result is wrong (e.g., cars going opposite directions)
2. User clicks "Refine" button on the completed video row (expanded or collapsed)
3. Left panel switches from the generator form to a **refinement chat view**
4. Chat is pre-loaded with context: the original prompt, settings, and video reference
5. AI asks "What went wrong with this video?" or user types feedback directly
6. AI responds with an improved prompt + explanation of changes
7. User can iterate (multiple turns) or accept
8. Two exit options:
   - **"Use this prompt"** → switches back to form, pre-fills everything, user can tweak settings
   - **"Generate now"** → submits directly with same settings, adds to history

### Key Capabilities

- **Multi-turn conversation**: User can refine multiple times ("now make the camera slower", "add sound effects")
- **Context-aware**: AI knows the original prompt, what settings were used, whether audio is on
- **Seedance-grounded**: System prompt loaded from `docs/seedance-1.5-pro-prompt-guide.md` at runtime — single source of truth, always up-to-date
- **Settings preserved**: Ratio, duration, resolution, frame images all carry over from original video

---

## Why This Approach

**Mini chat over simpler alternatives because:**
- Video generation is expensive (credits + time) — worth investing in getting the prompt right
- Users often can't articulate all issues in one shot ("the direction is wrong" → "also the camera is too shaky" → "and add engine sounds")
- The iterative loop mirrors how professional prompt engineering actually works
- Existing `FAQChatWidget` provides a proven chat pattern to follow

**Left panel replacement over inline/floating because:**
- More space for conversation text and refined prompts
- Natural spatial relationship: chat is where you compose, history is where you review
- No new floating panels or modals cluttering the UI
- Clean transition: "Refine" swaps the panel, "Back to form" / "Use this prompt" swaps it back

---

## Key Decisions

1. **Chat placement**: Replaces left form panel (380px) — same space as the form
2. **Handoff options**: Both "Use this prompt" (→ form prefill) and "Generate now" (→ direct submit)
3. **Grounding strategy**: Load `docs/seedance-1.5-pro-prompt-guide.md` at runtime and inject into system prompt — applies to both the refinement chat AND the existing enhance-prompt endpoint
4. **Conversation scope**: Per-video — each refinement starts fresh with that video's context
5. **History**: Pass last 10 turns to API (matching FAQChatWidget pattern)
6. **API model**: Sonnet via OpenRouter (same as enhance-prompt)

---

## Components & Data Flow

### New Components
- `VideoRefinementChat` — the chat panel that replaces the form in the left panel
  - Message list with auto-scroll
  - Input textarea + send button
  - "Use this prompt" / "Generate now" buttons on each AI response
  - "Back to form" button in header
  - Typing indicator (3 bouncing dots, matching FAQChatWidget)

### New API Route
- `POST /api/ai-videos/refine-prompt` — multi-turn refinement endpoint
  - Accepts: `{ originalPrompt, feedback, history, generateAudio, options }`
  - Loads Seedance guide from disk as system context
  - Returns: `{ refinedPrompt, explanation }`

### State Changes in AiVideoStudio
- New state: `refinementVideo: AiVideoGeneration | null` — which video is being refined
- When set, left panel renders `VideoRefinementChat` instead of `VideoGeneratorForm`
- `handleRefineComplete(prompt, options)` → either prefills form (Use this prompt) or submits directly (Generate now)

### Grounding: Runtime Guide Loading
- Both `enhance-prompt` and `refine-prompt` routes read `docs/seedance-1.5-pro-prompt-guide.md` via `fs.readFileSync`
- Guide content injected into system prompt: "You must follow this Seedance 1.5 Pro prompt guide:\n\n{guideContent}"
- Update guide once, both endpoints automatically follow latest version

---

## UI Sketch

```
┌─────────────────────┬──────────────────────────────┐
│  Refining: "F1..."  │  My Videos (12)              │
│  [← Back to form]   │                              │
│                      │  ┌────────────────────────┐  │
│  ┌────────────────┐  │  │ F1 race video          │  │
│  │ Original prompt │  │  │ Seedance 1.5  Copy  ←  │  │
│  │ shown here...   │  │  │ [Refine] active        │  │
│  └────────────────┘  │  └────────────────────────┘  │
│                      │                              │
│  🤖 What went wrong  │  │ Other video rows...     │  │
│  with this video?    │  │                         │  │
│                      │                              │
│  👤 The cars are     │                              │
│  going in opposite   │                              │
│  directions          │                              │
│                      │                              │
│  🤖 Here's a refined │                              │
│  prompt:             │                              │
│  "Two F1 cars race   │                              │
│  side-by-side in the │                              │
│  SAME direction..."  │                              │
│                      │                              │
│  [Use this prompt]   │                              │
│  [Generate now]      │                              │
│                      │                              │
│  ┌────────────────┐  │                              │
│  │ Type feedback.. │  │                              │
│  │          [Send] │  │                              │
│  └────────────────┘  │                              │
└─────────────────────┴──────────────────────────────┘
```

---

## Open Questions

*None — all key decisions resolved during brainstorm.*

---

## Out of Scope (for now)

- Visual feedback (pointing at frames in the video to say "this part is wrong")
- Automatic quality detection ("the video looks blurry, want to retry at higher res?")
- Saving refinement history to database (conversations are ephemeral, client-side only)
- Using the video itself as visual input to the AI (would require vision model)
