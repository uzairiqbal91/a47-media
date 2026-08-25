# Refine Flow Simplification

**Date**: 2026-03-30
**Status**: Ready for planning

## What We're Building

Simplify the refine prompt → generate flow to be clear and intuitive for power users while keeping both character consistency (first frame) and direct generation paths available.

## Current Problems

1. Three options after prompt refinement is confusing (Generate now, Generate with first frame in dropdown, Use this prompt)
2. "Generate now" vs "Generate with first frame" distinction unclear
3. Image prompt vs video prompt not clearly separated
4. Auto-trigger generated frames without user consent (now removed)

## Chosen Flow

### After prompt refinement, show two equal buttons:

1. **"Generate video"** — generates video directly with the refined prompt (no frame step)
2. **"Preview frame first"** — generates a first frame image, then lets user review before video generation

### "Preview frame first" review state:

- Frame image preview
- **Image Prompt** — collapsible, editable (the Seedream prompt generated server-side)
- **Video Prompt** — collapsible, editable (the refined prompt with motion directions)
- **Approve** — generates video with the frame + video prompt
- **Regenerate** — regenerates frame with (potentially edited) image prompt
- **Cancel** — returns to button state

### Removed:
- "Use this prompt" dropdown option (user can edit prompt in the form directly)
- Split button with dropdown (replaced with two equal buttons)
- Auto-trigger of frame generation

## Key Decisions

- Target: Power users / internal team
- Two equal buttons instead of split button with dropdown
- Both image and video prompts editable during frame review
- First frame serves dual purpose: character consistency + scene preview
- Image prompt generated server-side, editable client-side during review

## Open Questions

None.
