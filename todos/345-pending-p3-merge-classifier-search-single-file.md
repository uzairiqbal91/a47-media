---
status: pending
priority: p3
issue_id: "345"
tags: [code-review, simplicity, architecture, pr-138]
dependencies: []
---

# Consider Merging Classifier + Search into Single File

## Problem Statement

`topic-classifier.ts` and `search-topic-context.ts` are always called together, in sequence, by exactly one caller. `searchTopicContext` is never called without first calling `needsWebSearch`. Two files for a single pipeline step adds minor cognitive overhead.

## Proposed Solutions

Merge into `src/lib/ai/web-search-context.ts` with a single public entry point:

```typescript
export async function getWebSearchContext(prompt: string): Promise<string | null> {
  const shouldSearch = await needsWebSearch(prompt)
  if (!shouldSearch) return null
  return searchTopicContext(prompt)
}
```

Keep `needsWebSearch` and `searchTopicContext` as private helpers. Route handler simplifies from 7 lines to 4.

- **Effort**: Small
- **Risk**: Low
- **Note**: This is a "consider" item, not a must-fix. The current two-file structure is also reasonable.

## Acceptance Criteria
- [ ] Single public function `getWebSearchContext()` replaces two-step call in route

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | Simplicity reviewer recommendation |
