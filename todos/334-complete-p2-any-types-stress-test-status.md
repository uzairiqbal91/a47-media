---
status: pending
priority: p2
issue_id: "334"
tags: [code-review, quality, typescript]
dependencies: []
---

# Extensive `any` Usage in stress-test-status/route.ts

## Problem Statement

7+ instances of `any` across `stress-test-status/route.ts`: `computeSummary(allRows: any[])`, `(r: any)` in multiple loops, `catch (err: any)`. The functions access `.status`, `.created_at`, `.updated_at`, `.account_index`, `.completed_via` without type safety.

## Proposed Solutions

Define lightweight row types and replace all `any` with proper types:
```typescript
interface VideoRow { id: string; status: string; account_index: number | null; created_at: string; updated_at: string; model: string; completed_via: string | null }
interface ImageRow { id: string; status: string; created_at: string; updated_at: string; size: string; batch_id: string | null }
```
Use `catch (err: unknown)` with `err instanceof Error` guard.

## Technical Details

- **File**: `src/app/api/stress-test-status/route.ts` — lines 63, 99, 116, 139, 151, 163, 208-211, 244

## Acceptance Criteria

- [ ] Zero `any` types in the file
- [ ] All row accesses are type-safe

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
