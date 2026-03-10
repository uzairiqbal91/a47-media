---
status: pending
priority: p2
issue_id: "137"
tags: [code-review, security, error-leakage]
dependencies: []
---

# Error Message Leakage in YouTube Pre-Check Response

## Problem Statement

The pre-check catch-all exposes raw Google API error messages to the client: `YouTube pre-check failed: ${(preCheckErr as Error).message}`. Google API errors can contain internal URLs, token fragments, or API key identifiers.

## Findings

- **Source**: Security Sentinel
- **File**: `src/app/api/youtube/post-video/route.ts`, pre-check catch block
- **Evidence**: `{ error: \`YouTube pre-check failed: ${(preCheckErr as Error).message}\` }`

## Proposed Solutions

### Option A: Return generic error, log details server-side (Recommended)
```typescript
console.error("[YouTube Pre-check] Failed:", (preCheckErr as Error).message)
return NextResponse.json({ error: "YouTube pre-check failed. Please try again or reconnect." }, { status: 500 })
```
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Pre-check errors return generic message to client
- [ ] Detailed error logged server-side

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
