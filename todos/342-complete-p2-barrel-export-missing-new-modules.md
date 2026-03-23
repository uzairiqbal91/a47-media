---
status: complete
priority: p2
issue_id: "342"
tags: [code-review, architecture, consistency, pr-138]
dependencies: []
---

# New AI Modules Missing from Barrel Export

## Problem Statement

`src/lib/ai/index.ts` re-exports all other model constants and functions but does NOT include `PERPLEXITY_SONAR_MODEL`, `HAIKU_MODEL`, `needsWebSearch`, or `searchTopicContext`. This breaks the established convention where every public AI function and model constant is available through `@/lib/ai`.

## Findings

- **Architecture Strategist**: Flagged as must-fix for architectural consistency.
- **Agent-Native Reviewer**: Flagged as limiting composability for agent tool use.

## Proposed Solutions

Add to `src/lib/ai/index.ts`:
```typescript
export { PERPLEXITY_SONAR_MODEL, HAIKU_MODEL } from './openrouter'
export { needsWebSearch } from './topic-classifier'
export { searchTopicContext } from './search-topic-context'
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] All new exports available through `@/lib/ai` barrel

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | Architecture + Agent-Native reviewers |

## Resources
- PR #138: https://github.com/andreteow/a47-newsroom-platform-andre/pull/138
