---
status: pending
priority: p2
issue_id: "195"
tags: [code-review, architecture, ai-videos, pr-105]
dependencies: []
---

# Orphaned Frame Uploads — Unbounded Storage Growth

## Problem Statement

Frame images uploaded to `ai_videos/{userId}/uploads/{timestamp}.{ext}` are never deleted. Abandoned uploads, iterative replacements, and deleted videos all leave orphaned files. Video DELETE handler only removes `storage_path` (the video), not frame images from `options`.

## Findings

- **File**: `src/app/api/ai-videos/upload-frame/route.ts`
- **File**: `src/app/api/ai-videos/[id]/route.ts` DELETE handler (lines 204-208)
- Flagged by: security-sentinel (P3), performance-oracle (P1), architecture-strategist (P2)

## Proposed Solutions

### Option A: TTL-based cleanup (Recommended for now)
Add a scheduled job (cron or Supabase Edge Function) that deletes files in `uploads/` prefix older than 24h that aren't referenced by any `ai_video_generations` row's `options` JSON.

### Option B: Delete on video delete
When deleting a video, parse `options.firstFrameUrl`/`options.lastFrameUrl` and delete those storage paths too.

- **Effort**: Medium (Option A), Small (Option B)
- **Risk**: Low

## Acceptance Criteria
- [ ] Strategy exists to clean up unreferenced frame uploads

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | Can defer if user count is low |
