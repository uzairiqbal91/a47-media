---
title: "PR #116 Social Posting Code Review Fixes (LinkedIn + Twitter)"
category: code-review
date_resolved: 2026-03-14
tags: [social-posting, oauth, security, performance, typescript, x-api, linkedin, code-review]
severity: P1/P2
modules: [social-posting, oauth-tokens, x-post-video, linkedin-access-token, post-capabilities]
pr: 116
---

# PR #116 Social Posting Code Review Fixes

## Problem

PR #116 ("LinkedIn + Twitter posting fixes") introduced OAuth token bucket migration, X API v2 media uploads, LinkedIn OAuth simplification, and enhanced content extraction. Multi-agent code review (5 agents: security-sentinel, architecture-strategist, kieran-typescript-reviewer, performance-oracle, code-simplicity-reviewer) found 3 P1 and 5 P2 issues.

## Root Causes

1. **Stale helper function**: `downloadTokenData()` in `post-helpers.ts` still referenced old `"videos"` bucket after migration to `oauth_tokens`. Dead code but exported — a latent bug trap.
2. **Unbounded poll loop**: X video processing status poll had no max iterations or timeout guard. Could run until Vercel kills the function (300s), leaving posts in `uploading` status with no error.
3. **Missing upload error check**: LinkedIn `access-token/route.ts` didn't check the storage upload result before marking connection as active. Silent upload failure = "connected" but no token.
4. **Full video in memory**: `Buffer.from(await videoData.arrayBuffer())` loaded entire video (8–100MB) before chunked upload. Peak memory ~2x file size.
5. **`as any` type erosion**: `extractBestText()` used `(content as any)` instead of existing type guards from `text-content.ts`.
6. **Sequential image uploads**: Up to 4 images uploaded one-by-one (~12s) when `boundedParallel` already existed in `post-helpers.ts`.
7. **Raw error leakage**: 6 OAuth/disconnect routes returned `(err as Error).message` to clients.
8. **Wrong notification text**: X post notifications said "video" for text threads and image tweets.

## Solution

### P1 Fixes

**Delete stale `downloadTokenData()`** — `src/lib/social/post-helpers.ts`
```typescript
// Deleted entirely — all routes use inline OAUTH_TOKENS_BUCKET downloads
```

**Add poll timeout** — `src/app/api/x/post-video/route.ts`
```typescript
const MAX_POLL_ITERATIONS = 30
const MAX_POLL_MS = 240_000 // 4 min — leave 1 min for tweet creation
const pollStart = Date.now()
let pollIterations = 0

while (processingInfo.state === "pending" || processingInfo.state === "in_progress") {
  if (++pollIterations > MAX_POLL_ITERATIONS || Date.now() - pollStart > MAX_POLL_MS) {
    throw new Error("Video processing timed out on X after polling limit reached")
  }
  // ... existing poll logic
}
// Validate terminal state
if (processingInfo.state !== "succeeded") {
  throw new Error(`Video processing ended with unexpected state: ${processingInfo.state}`)
}
```

**Check upload error before marking connected** — `src/app/api/linkedin/access-token/route.ts`
```typescript
const { error: uploadError } = await serviceClient.storage.from(OAUTH_TOKENS_BUCKET).upload(...)
if (uploadError) throw new Error(`Token storage failed: ${uploadError.message}`)
```

### P2 Fixes

- **Blob.slice()** for chunked upload: `videoBlob.slice(start, end)` instead of full Buffer — reduces peak memory from O(fileSize) to O(1MB)
- **Type guards** in `extractBestText()`: Uses `isBlogPostOutput`, `isLinkedInPostOutput`, `isNewsletterOutput`, `isTweetThreadOutput` from `text-content.ts`
- **`boundedParallel`** for X image uploads with concurrency 3 — 3–4x faster
- **Generic error responses** in 6 OAuth/disconnect routes: `"An unexpected error occurred"` instead of raw `err.message`
- **Dynamic notification**: `const contentLabel = videoUrl ? "video" : imageMediaIds.length > 0 ? "image" : "post"`

## Prevention

- **Always check storage upload errors** before updating dependent DB rows. Pattern: `const { error } = await upload(...)` → `if (error) throw`.
- **All poll loops need bounds**: Follow Instagram's pattern (`maxRetries` + `intervalMs`) — never write an unbounded `while` loop against an external API.
- **Use type guards over `as any`**: When type guards exist in `text-content.ts`, always prefer them. They make TypeScript enforce completeness when new formats are added.
- **After bucket migrations**: Search for all references to the old bucket name. Use `grep -r 'from("videos")' src/` to catch stragglers.
- **Error messages to clients**: Always use generic messages. Log raw errors server-side only. The post routes use `sanitizeErrorForUser()` via `handlePostFailure()` — OAuth/disconnect routes should follow the same pattern.

## Related

- [PR #114 Social Posting Code Review Fixes](social-posting-pr114-code-review-fixes.md) — established `post-helpers.ts` shared utilities
- [Social Media Posting IDOR Hardening](../security-issues/social-media-posting-idor-cross-platform-hardening.md) — foundational security patterns
- [OAuth Tokens Bucket Migration](../oauth-tokens-bucket-migration.md) — migration documentation
