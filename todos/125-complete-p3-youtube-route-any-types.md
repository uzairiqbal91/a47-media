---
status: pending
priority: p3
issue_id: "125"
tags: [code-review, quality, typescript, rag]
dependencies: []
---

# YouTube Route Uses Record<string, any> and Untyped Parameters

## Problem Statement

`src/app/api/rag/youtube/analyze/route.ts` has multiple `Record<string, any>` and `any` typed values:
- Line 141: `visualAnalysis: Record<string, any>`
- Line 187: `synthesisResult: Record<string, any>`
- Line 552: `fetchOEmbed(): Promise<any>`
- Line 608-609: `indexYouTubeForRAG` params `analysis: any, serviceClient: any`
- Multiple `(t: any)` casts on transcript segments

Types already exist in `src/types/brand-rag.ts` (`YouTubeVisualAnalysis`, `YouTubeSynthesis`, `YouTubeAnalysis`). Pre-existing issue, not introduced by this PR.

## Proposed Solutions

- Use existing types from `brand-rag.ts`
- Add `OEmbedResponse` interface
- Type `serviceClient` as `SupabaseClient`
- **Effort**: Medium (many callsites)

## Acceptance Criteria

- [ ] No `Record<string, any>` in YouTube route
- [ ] `indexYouTubeForRAG` parameters properly typed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #95 code review | Pre-existing, not introduced by this PR |
