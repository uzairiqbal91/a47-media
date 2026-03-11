---
status: complete
priority: p2
issue_id: "156"
tags: [code-review, security]
dependencies: []
---

# Task ID Path Injection in External API Poll URLs

## Problem Statement
In `src/lib/ai/ai-video-providers.ts` lines 94 and 179, the `external_task_id` from the database is interpolated directly into URL paths without sanitization. If a compromised external API returned a crafted task ID containing path traversal characters (e.g., `../../../admin/sensitive-endpoint`), the poll request would hit an unintended URL on the provider's server.

## Findings
- **Source**: Security Sentinel (M1)
- **Exploitability**: Low — requires compromised external API response
- **Defense-in-depth**: Should still be validated

## Proposed Solutions

### Option A: Regex validation on task ID (Recommended)
```typescript
const TASK_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/
if (!TASK_ID_PATTERN.test(taskId)) throw new Error('Invalid task ID format')
```
- **Effort**: Small (add validation in submitSeedanceJob and submitWanJob before returning task ID)

## Technical Details
- **Affected files**: `src/lib/ai/ai-video-providers.ts`

## Acceptance Criteria
- [ ] Task IDs validated against alphanumeric pattern before storage and use

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |
