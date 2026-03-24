---
status: pending
priority: p3
issue_id: "338"
tags: [code-review, quality, typescript]
dependencies: []
---

# `options.generate_audio` Snake_case vs camelCase Mismatch

## Problem Statement

`VideoRefinementChat.tsx:77` and `VideoLightbox.tsx:478` read `video.options?.generate_audio` (snake_case), but the frontend form submits `generateAudio` (camelCase) into the options JSONB. If the DB stores camelCase, the snake_case read always falls through to the default `true`.

## Proposed Solutions

Verify which casing is stored in the database and use the correct one consistently. Add a TypeScript interface for the options JSONB to prevent this class of bug.

## Technical Details

- **Files**: `src/components/ai-videos/VideoRefinementChat.tsx:77`, `src/components/ai-videos/VideoLightbox.tsx:478`

## Acceptance Criteria

- [ ] Consistent casing for options field access
- [ ] Audio toggle state correctly round-trips through DB

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
