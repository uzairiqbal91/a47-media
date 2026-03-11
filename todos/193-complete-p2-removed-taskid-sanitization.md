---
status: pending
priority: p2
issue_id: "193"
tags: [code-review, security, ai-videos, pr-105]
dependencies: []
---

# Removed Task ID Sanitization / encodeURIComponent on Poll URL

## Problem Statement

The old code validated that `data.id` from the Seedance API matched a safe pattern and used `encodeURIComponent()` on the poll URL. This PR removed both. While the task ID comes from a trusted provider, this was defense-in-depth against a compromised API response injecting path traversal or CRLF into the URL at `ai-video-providers.ts` line 105.

## Findings

- **File**: `src/lib/ai/ai-video-providers.ts`, line 105
- URL: `` `${ARK_BASE}/contents/generations/tasks/${taskId}` ``
- No `encodeURIComponent` or format validation
- Flagged by: code-simplicity-reviewer (P1)

## Proposed Solutions

Add `encodeURIComponent(taskId)` to the poll URL:
```typescript
const res = await fetch(`${ARK_BASE}/contents/generations/tasks/${encodeURIComponent(taskId)}`, { ... })
```

- **Effort**: Small (one-line fix)
- **Risk**: Low

## Acceptance Criteria
- [ ] Task ID encoded in poll URL path
- [ ] Malformed task IDs cannot cause path traversal

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | Defense-in-depth against compromised provider response |
