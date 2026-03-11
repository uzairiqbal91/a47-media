---
status: pending
priority: p2
issue_id: "194"
tags: [code-review, typescript, ai-videos, pr-105]
dependencies: []
---

# Boolean Coercion Bug on generate_audio and watermark Options

## Problem Statement

`route.ts` line 128-129 uses `(safeOptions.generateAudio as boolean) ?? true`. The `as boolean` cast does NOT convert types at runtime — if the value is the string `"false"`, it remains truthy, and `?? true` won't trigger. The provider receives a string instead of a boolean.

## Findings

- **File**: `src/app/api/ai-videos/route.ts`, lines 128-129
- Flagged by: kieran-typescript-reviewer (P1), security-sentinel (P3)

## Proposed Solutions

Use explicit boolean validation:
```typescript
generate_audio: safeOptions.generateAudio === false ? false : true,
watermark: safeOptions.watermark === true,
```

Or stricter:
```typescript
generate_audio: typeof safeOptions.generateAudio === 'boolean' ? safeOptions.generateAudio : true,
watermark: typeof safeOptions.watermark === 'boolean' ? safeOptions.watermark : false,
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Boolean options validated with proper type checking, not `as boolean` cast

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |
