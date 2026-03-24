---
status: complete
priority: p2
issue_id: "343"
tags: [code-review, security, logging, pr-138]
dependencies: []
---

# Error Objects Logged to Console May Leak Sensitive Info

## Problem Statement

Both catch blocks log the full error object (`console.error(..., err)`). In Vercel serverless functions, logs persist in the dashboard. OpenRouter errors could contain request metadata or partial API keys.

## Proposed Solutions

Log only the error message:
```typescript
console.error('[TopicClassifier] Failed, skipping web search:', err instanceof Error ? err.message : 'Unknown error')
```

- **Effort**: Small
- **Risk**: Low

## Technical Details
- `src/lib/ai/topic-classifier.ts` line 30
- `src/lib/ai/search-topic-context.ts` line 25

## Acceptance Criteria
- [ ] Error logs emit only `err.message`, not full error objects

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | Security Sentinel finding |
