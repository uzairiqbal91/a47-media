---
status: pending
priority: p2
issue_id: "331"
tags: [code-review, architecture, quality]
dependencies: []
---

# RefinementPanel Duplicates VideoRefinementChat (~300 LOC)

## Problem Statement

`RefinementPanel` inside `VideoLightbox.tsx` (lines 365-669) and `VideoRefinementChat.tsx` (283 lines) are nearly identical implementations of the same refinement chat UI. They share: ChatMessage types, sendMessage logic, API calls to `/api/ai-videos/refine-prompt`, message rendering with `renderMarkdown()`, typing indicator, action buttons, turn limits. The lightbox version adds video analysis on mount.

This is a DRY violation that will cause bugs when one version is updated but not the other.

## Findings

- **Architecture Strategist**: Primary architectural concern. Recommended shared `RefinementChatCore`.
- **Code Simplicity Reviewer**: Estimated ~250 LOC reduction. Highest-impact simplification.
- **TypeScript Reviewer**: Flagged ChatMessage type duplication across both files.

## Proposed Solutions

### Option A: Extract `useRefinementChat` hook + shared message renderer
- Hook handles state, API calls, history serialization
- Shared `ChatMessages` component renders bubbles + actions
- Both consumers provide their own container shell
- **Effort**: Medium (~1-2 hours)

### Option B: Extract `RefinementChatCore` component
- Full component with optional `videoAnalysis` prop
- Consumers wrap with layout (bottom-sheet vs side-panel)
- **Effort**: Medium (~1-2 hours)

## Technical Details

- **Files**: `src/components/ai-videos/VideoLightbox.tsx:365-669`, `src/components/ai-videos/VideoRefinementChat.tsx`
- Also move `ChatMessage` types to `src/components/ai-videos/types.ts`

## Acceptance Criteria

- [ ] Single source of truth for refinement chat logic
- [ ] Both lightbox and standalone refinement work as before
- [ ] ChatMessage type defined in one place

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | 3 agents flagged independently |
