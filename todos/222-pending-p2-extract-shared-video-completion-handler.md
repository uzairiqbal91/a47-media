---
status: pending
priority: p2
issue_id: "222"
tags: [code-review, ai-videos, architecture, duplication]
dependencies: ["219", "221"]
---

# Extract Shared Video Download+Reupload Handler

## Problem Statement

The download+reupload+update logic is duplicated between `src/app/api/webhook/byteplus-video/route.ts` (lines 78-156) and `src/app/api/ai-videos/[id]/route.ts` (lines 69-167). The webhook route acknowledges this with a "NOTE: keep in sync" comment. The copies have already diverged:
- Poll route has 100MB size guard; webhook does not
- Poll route calls `refundVideoCredits`; webhook does not
- Poll route handles legacy model check; webhook does not

**Why it matters**: "Keep in sync" comments are a code smell. The two copies have already diverged with two bugs (todos #219, #221).

## Proposed Solutions

### Option A: Extract to `src/lib/ai/video-completion-handler.ts`
```typescript
export async function handleVideoCompletion(
  serviceClient: SupabaseClient,
  rowId: string,
  publisherId: string,
  creditCost: number,
  videoUrl: string,
): Promise<{ success: boolean; error?: string }>
```

- **Effort**: Medium
- **Risk**: Low

## Acceptance Criteria

- [ ] Single source of truth for SSRF check, size guard, download, content-type validation, upload, DB update, and credit refund
- [ ] Both webhook and poll routes call the shared function
- [ ] "Keep in sync" comment removed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #109 code review | Duplication already caused 2 bugs |
