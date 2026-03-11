---
status: pending
priority: p2
issue_id: "199"
tags: [code-review, typescript, ai-videos, pr-105]
dependencies: []
---

# Hardcoded Negative Prompt Limit (500) in 3 Places

## Problem Statement

The 500-character limit for negative prompts appears hardcoded in `route.ts` line 88, `VideoGeneratorForm.tsx` lines 349 and 506, but the model config defines `maxNegativePromptChars: 500` (models.ts line 13). Neither the route nor the form references the config value.

## Findings

- **Files**: `src/app/api/ai-videos/route.ts:88`, `src/components/ai-videos/VideoGeneratorForm.tsx:349,506`, `src/lib/ai/ai-video-models.ts:13`
- Flagged by: kieran-typescript-reviewer (P2)

## Proposed Solutions

Reference `selectedModel.maxNegativePromptChars` in the form, and import/reference the config value in the route.

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Negative prompt limit derived from model config, not hardcoded

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |
