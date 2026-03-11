---
status: complete
priority: p2
issue_id: "150"
tags: [code-review, security, pr-98]
dependencies: []
---

# Raw Error Stored in youtube_upload_error Column and Displayed to Client

## Problem Statement

While PR #98 correctly sanitized API response error messages, the `youtube_upload_error` column still stores raw error messages (line 128: `errorMessage.slice(0, 500)`). The client polls this column (VideoStudio.tsx line 244) and displays the raw value directly to the user (line 257). This can expose internal details like Supabase storage paths or YouTube API error payloads.

## Findings

**Source**: Security sentinel (PR #98 review)

- `route.ts` line 128: `const errorReason = errorMessage.slice(0, 500) || "Unknown error"` — raw error stored in DB
- `VideoStudio.tsx` line 257: `data.youtube_upload_error || 'Upload failed...'` — raw error displayed to user

## Proposed Solutions

### Option A: Map known errors to user-friendly strings before storing
- **Pros**: Clean UX, no info leakage
- **Effort**: Small (20 min)
- **Risk**: Low

### Option B: Store raw error for debugging but display generic message on client
- **Pros**: Keeps debugging info, no client leakage
- **Effort**: Small (10 min)
- **Risk**: Low

## Acceptance Criteria

- [ ] Client never displays raw error messages from youtube_upload_error column
- [ ] Raw errors are still available in server logs for debugging

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created during PR #98 review | |
