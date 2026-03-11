---
status: complete
priority: p3
issue_id: "160"
tags: [code-review, quality, duplication]
dependencies: []
---

# Duplicated Utilities: MODEL_LABELS, isIOS(), copyToClipboard()

## Problem Statement
`MODEL_LABELS`, `isIOS()`, and `copyToClipboard()` are identically defined in both `VideoCard.tsx` and `VideoPreview.tsx`. Additionally, the cancelled card UI in VideoCard.tsx (lines 177-194) is unreachable — the frontend immediately removes cancelled videos from the list.

## Proposed Solutions
1. Extract shared utilities to `src/components/ai-videos/utils.ts`
2. Derive `MODEL_LABELS` from `AI_VIDEO_MODELS` in `ai-video-models.ts`
3. Remove cancelled card block (16 lines of dead UI)
4. Simplify `copyToClipboard` to use `navigator.clipboard.writeText()` directly (drop legacy `execCommand` fallback)

- **Effort**: Small (~90 lines reduced)

## Technical Details
- **Affected files**: `src/components/ai-videos/VideoCard.tsx`, `src/components/ai-videos/VideoPreview.tsx`, `src/lib/ai/ai-video-models.ts`

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |
