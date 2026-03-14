---
status: pending
priority: p1
issue_id: "238"
tags: [code-review, security, social-posting, pr-116]
dependencies: []
---

# LinkedIn token upload has no error check before marking connected

## Problem Statement

In `src/app/api/linkedin/access-token/route.ts` (lines 84-89), the `serviceClient.storage.from(OAUTH_TOKENS_BUCKET).upload(...)` call does not check for errors. If the upload fails silently, the code proceeds to upsert `social_connections` with `connected: true`, but no token file exists. All subsequent post attempts will fail with a confusing "Token download failed" error.

## Findings

- Security sentinel flagged this
- All other platform routes have the same pattern (no upload error check), but LinkedIn is the most recently modified

## Proposed Solutions

### Option A: Add upload error check (Recommended)
```typescript
const { error: uploadError } = await serviceClient.storage
  .from(OAUTH_TOKENS_BUCKET)
  .upload(...)
if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)
```
- **Pros**: Prevents inconsistent state
- **Cons**: None
- **Effort**: Small (5 min)
- **Risk**: None

## Acceptance Criteria
- [ ] Upload error is checked and throws before DB upsert
- [ ] Error message does not leak internal details to client

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |

## Resources
- PR #116
