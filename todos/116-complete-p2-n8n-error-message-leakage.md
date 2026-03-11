---
status: complete
priority: p2
issue_id: "116"
tags:
  - code-review
  - security
  - pr-93
dependencies: []
---

# n8n Error Response Body Leaked to Client

## Problem Statement

The n8n-images route forwards the n8n error response body directly to the client, potentially leaking internal infrastructure details (n8n version, internal URLs, stack traces).

## Findings

- **Security Sentinel**: LOW. Error messages could reveal internal infra.

### Evidence

```typescript
// src/app/api/webhook/n8n-images/route.ts:68-69
const errorText = await n8nResponse.text().catch(() => 'no body')
return NextResponse.json(
  { success: false, error: `n8n returned ${n8nResponse.status}: ${errorText}` },
  { status: 502 }
)
```

## Proposed Solutions

Log full error server-side, return generic message to client:
```typescript
console.error('[n8n API] n8n rejected webhook:', n8nResponse.status, errorText)
return NextResponse.json(
  { success: false, error: 'Image generation service returned an error' },
  { status: 502 }
)
```
- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/app/api/webhook/n8n-images/route.ts` (lines 66-71)

## Acceptance Criteria

- [ ] Client receives generic error message
- [ ] Full error details logged server-side

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
