---
status: pending
priority: p2
issue_id: "121"
tags:
  - code-review
  - security
  - upload
  - vercel
---

# Server-Side MAX_FILE_SIZE (10MB) Exceeds Vercel Body Limit (4.5MB)

## Problem Statement

The server-side `MAX_FILE_SIZE` in `upload-image/route.ts` is 10MB, but Vercel's API route body limit is 4.5MB. The server-side validation will never trigger in practice because Vercel rejects oversized requests first with an opaque error. A direct API call (bypassing client compression) with a 5-9MB file hits Vercel's limit ungracefully.

## Findings

- `src/app/api/carousel/upload-image/route.ts` line 5: `MAX_FILE_SIZE = 10 * 1024 * 1024`
- Client compresses to 3.5MB (`UPLOAD_LIMIT`) before upload -- working correctly
- But the server-side 10MB check is effectively dead code on Vercel
- Direct `curl` with a 5MB file would get a Vercel 413 error, not the app's clean error message

## Proposed Solutions

### Option A: Lower server MAX_FILE_SIZE to 4MB (Recommended)
- **Pros**: Server validates meaningfully; clean error for API consumers; defense-in-depth
- **Cons**: Client and server have different limits (client 10MB, server 4MB) -- but this is intentional since client compresses
- **Effort**: Small (1 line)

### Option B: Keep 10MB, document as intentional
- **Pros**: No code change; client compression is the real enforcement
- **Cons**: Dead validation code; direct API callers get opaque Vercel errors
- **Effort**: None

## Technical Details

- **Affected files**: `src/app/api/carousel/upload-image/route.ts`
- **Vercel limit**: 4.5MB for API routes (serverless functions)
- **Risk**: Low -- the current behavior fails safely (upload rejected), just with a poor error message

## Acceptance Criteria

- [ ] Server-side MAX_FILE_SIZE is at or below Vercel's 4.5MB body limit
- [ ] Direct API calls with oversized files get a clear error message from the app, not Vercel infrastructure

## Work Log

- 2026-03-08: Identified during PR #94 code review

## Resources

- PR #94: fix(carousel): fix image upload size limit and document n8n callback requirements
- Vercel body size limit docs
