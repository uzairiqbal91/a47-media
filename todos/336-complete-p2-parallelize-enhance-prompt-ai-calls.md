---
status: pending
priority: p2
issue_id: "336"
tags: [code-review, performance]
dependencies: []
---

# Parallelize Vision Pre-pass and Topic Classifier in enhance-prompt

## Problem Statement

The enhance-prompt pipeline runs vision pre-pass (10s timeout) and topic classifier (5s timeout) sequentially, but they are independent — both only depend on user input. Running them in parallel saves up to 5 seconds on the critical path. Worst-case serial execution (10+5+12+25+condense) approaches the 60s `maxDuration`.

## Proposed Solutions

```typescript
const [imageContext, shouldSearch] = await Promise.all([
  imageInputs.length > 0 ? visionPrePass(...) : Promise.resolve(''),
  needsWebSearch(prompt),
])
```

## Technical Details

- **File**: `src/app/api/ai-videos/enhance-prompt/route.ts:104-137`

## Acceptance Criteria

- [ ] Vision pre-pass and topic classifier run concurrently
- [ ] Error handling preserved (each degrades independently)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | Performance Oracle + Architecture Strategist both flagged |
