---
status: pending
priority: p2
issue_id: "228"
tags: [code-review, typescript, type-safety, pr-114]
dependencies: ["224"]
---

# 11+ `any` Usages Across New Code

## Problem Statement
The PR introduces 11+ `any` usages including:
- `posting-registry.ts:106` -- `extractBestText(o as any)`
- `verify-ownership.ts:52` -- `const { runs, ...rest } = data as any`
- `x/post-video/route.ts:127-129` -- `(output as any)?.infographic_image`
- `x/post-video/route.ts:16` -- `parseXJsonResponse` returns `Promise<any>`
- `x/post-video/route.ts:41` -- `refreshTokenIfNeeded(token_data: any, ..., serviceClient: any)`
- `PublishModal.tsx:43-44` -- `content: any`, `carousel_structure: any`
- `LinkedInPostModal.tsx:214` -- `v as any` for visibility

Most have straightforward typed alternatives.

## Acceptance Criteria
- [ ] `as any` casts replaced with proper types
- [ ] `parseXJsonResponse` returns `Record<string, unknown>`
- [ ] Function parameters typed (SupabaseClient, token data interface)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 TypeScript review | |
