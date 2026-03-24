---
status: complete
priority: p3
issue_id: "352"
tags: [code-review, security, pr-145]
dependencies: []
---

# Cron Error Response Leaks Internal Error Messages

## Problem Statement

When the reupload fails, the cron returns the raw error message in the JSON response body. This could contain internal paths, storage bucket names, or network details.

## Findings

- **File:** `src/app/api/cron/ai-video-reupload/route.ts`, line 134
- **Current:** `return NextResponse.json({ ok: true, processed: 0, error: message })`
- **Agent flagged:** Security Sentinel (LOW)

## Proposed Solutions

Return a generic error string; keep details in server logs only:
```typescript
return NextResponse.json({ ok: true, processed: 0, error: 'reupload_failed' })
```

## Acceptance Criteria

- [ ] Cron error responses do not contain raw error messages
