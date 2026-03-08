---
status: complete
priority: p2
issue_id: "115"
tags:
  - code-review
  - security
  - pr-93
dependencies:
  - "112"
---

# No URL Validation on sourceImageUrls and imageUrls in n8n Callback

## Problem Statement

The `sourceImageUrls` and `imageUrls` arrays from the n8n callback request body are stored directly into the database without URL validation. If auth is bypassed (see #112), an attacker could inject arbitrary URLs (`javascript:`, `data:` URIs, or tracking pixels).

## Findings

- **Security Sentinel**: MEDIUM. URLs rendered as `<img src>` in frontend. While `<img>` with `javascript:` is safe in modern browsers, external URLs enable user tracking.
- **TypeScript Reviewer**: Untyped `body` from `request.json()` — no schema validation.

## Proposed Solutions

### Option A: URL allowlist validation (Recommended)
```typescript
const ALLOWED_URL_PREFIX = process.env.NEXT_PUBLIC_SUPABASE_URL + '/storage/'
const isValidImageUrl = (url: string) =>
  typeof url === 'string' && url.startsWith('https://') && url.startsWith(ALLOWED_URL_PREFIX)
```
- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/app/api/webhook/n8n-callback/route.ts` (lines 33, 62-97)

## Acceptance Criteria

- [ ] All URLs in `imageUrls` and `sourceImageUrls` validated against allowed domains
- [ ] Invalid URLs logged and rejected

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
