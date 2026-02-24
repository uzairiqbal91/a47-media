---
status: complete
priority: p3
issue_id: "092"
tags: [code-review, quality, cleanup, video-worker]
dependencies: []
---

# Minor Cleanup: Unused onProgress, Unnecessary try/catch, Raw Query Logging

## Problem Statement
Several minor quality issues identified across the clip-acquirer and scene-processor:

1. `onProgress` callback parameter exists but is never wired up to report clip acquisition progress
2. A `try/catch` wraps `onProgress` calls in scene-processor but the callback is simple and can't throw
3. Search queries are logged at `info` level without sanitization — could expose user content in logs

## Findings
- **Sources**: Code Simplicity Reviewer, Security Sentinel (INFO)
- These are all low-impact cleanup items
- ~10-15 LOC reduction potential

## Proposed Solutions

### Option A: Bundle cleanup
1. Remove `onProgress` parameter if not needed, or wire it to `reportProgress`
2. Remove defensive try/catch around onProgress
3. Change query logging to `debug` level or mask content
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] No unused callback parameters
- [ ] No unnecessary try/catch blocks
- [ ] Query content not logged at info level in production

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
