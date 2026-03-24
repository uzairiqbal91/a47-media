---
status: pending
priority: p1
issue_id: "223"
tags: [code-review, security, token-exposure, pr-114]
dependencies: []
---

# Access Tokens Exposed in Graph API Query Parameters

## Problem Statement
Facebook and Instagram routes pass `access_token` as URL query parameters for permalink fetches and container status polling. While server-side only, tokens will appear in HTTP proxy logs, APM tools, and Vercel function logs.

## Findings
- `facebook/post-photo/route.ts:95` -- permalink fetch with `?access_token=`
- `facebook/post-multi-photo/route.ts:122` -- permalink fetch
- `instagram/post-image/route.ts:96` -- permalink fetch
- `instagram/post-carousel/route.ts:22,146` -- container polling + permalink fetch
- Graph API supports `Authorization: Bearer <token>` header for GET requests

## Proposed Solutions

### Option A: Use Authorization Header (Recommended)
Move `access_token` from query string to `Authorization: Bearer` header for all GET requests.
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] All Graph API GET requests use Authorization header instead of query param
- [ ] POST requests already use body params (no change needed)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security review | |
