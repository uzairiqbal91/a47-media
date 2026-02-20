---
status: pending
priority: p2
issue_id: "011"
tags: [code-review, typescript, architecture]
dependencies: []
---

# Inconsistent params Typing (sync vs Promise) in Routes

## Problem Statement

API routes and page components use inconsistent typing for `params` -- some use synchronous `{ params: { id: string } }` while others correctly use `{ params: Promise<{ id: string }> }` with `await params`. The synchronous pattern is deprecated in Next.js 14+ and will break in future versions.

## Findings

- **Source**: Architecture Strategist (F, H)
- **Files**:
  - `src/app/api/articles/[id]/extract/route.ts` (line 8) -- sync params
  - `src/app/dashboard/articles/[id]/page.tsx` (line 25) -- sync params
  - `src/app/api/saved-articles/[articleId]/route.ts` -- async params (correct)

## Proposed Solutions

### Option A: Update all routes to async params
- Change `{ params }: { params: { id: string } }` to `{ params }: { params: Promise<{ id: string }> }`
- Add `const { id } = await params`
- **Effort**: Small (30 min)

## Acceptance Criteria

- [ ] All dynamic route handlers use `Promise<>` for params typing
- [ ] All page components use `Promise<>` for params and searchParams
- [ ] Consistent pattern across codebase

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | Next.js 14+ deprecates synchronous params access |
