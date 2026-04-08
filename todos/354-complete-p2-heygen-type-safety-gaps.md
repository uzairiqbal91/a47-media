---
status: complete
priority: p2
issue_id: "354"
tags: [code-review, quality, typescript, pr-176]
dependencies: []
---

# HeyGen client type safety gaps

## Problem Statement
The new HeyGen client uses `any` types extensively: `heygenFetch` returns `Promise<any>`, catch blocks use `err: any`, and `HeyGenApiError` may need `Object.setPrototypeOf` for safe `instanceof` checks. The entire fallback logic depends on `instanceof HeyGenApiError` working correctly.

## Findings

### 1. `Promise<any>` return type on `heygenFetch`
- **Location**: `worker/pipeline/heygen.ts:67`
- Every call site (`res?.data?.video_id`, `res?.data?.status`) is unchecked

### 2. `err: any` catch blocks
- **Location**: `worker/pipeline/heygen.ts:224`, `worker/scene-processor.ts:96`
- Accesses `err.statusCode` and `err.message` without type narrowing

### 3. `HeyGenApiError` prototype chain
- **Location**: `worker/pipeline/heygen.ts:51-58`
- Missing `Object.setPrototypeOf(this, HeyGenApiError.prototype)` — `instanceof` may break depending on TS compile target. Node 24 likely fine, but should be verified or explicitly guarded.

### 4. `let json: any` declarations
- **Location**: `worker/pipeline/heygen.ts:79, 281`

## Proposed Solutions

### Option A: Add response envelope type + narrowing (Recommended)
```typescript
interface HeyGenResponse<T = unknown> {
  code?: number;
  data?: T;
  error?: { message?: string };
  message?: string;
}
```
Type `heygenFetch` return as `Promise<HeyGenResponse>`, use `instanceof` narrowing in catch blocks, add `Object.setPrototypeOf` to `HeyGenApiError`.
- **Effort**: Medium (30-60 min)
- **Risk**: Low

### Option B: Minimal — just add Object.setPrototypeOf and instanceof narrowing
- **Effort**: Small (15 min)
- **Risk**: None

## Technical Details
- **Affected files**: `worker/pipeline/heygen.ts`, `worker/scene-processor.ts`

## Acceptance Criteria
- [ ] `heygenFetch` has a typed return (not `any`)
- [ ] Catch blocks use `instanceof` narrowing instead of `err: any`
- [ ] `HeyGenApiError` has `Object.setPrototypeOf` or verified to work without it

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-04-08 | Created from PR #176 code review | TypeScript reviewer flagged as HIGH |

## Resources
- PR #176
