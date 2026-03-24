---
status: pending
priority: p2
issue_id: "240"
tags: [code-review, typescript, social-posting, pr-116]
dependencies: []
---

# `extractBestText()` uses `as any` instead of existing type guards

## Problem Statement

`src/lib/social/post-capabilities.ts` lines 45-47 use `(content as any)` repeatedly for duck-typing AI content. But `src/types/text-content.ts` already has type guards (`isBlogPostOutput`, `isLinkedInPostOutput`, `isNewsletterOutput`, `isTweetThreadOutput`) built for exactly this use case.

## Proposed Solutions

### Option A: Use existing type guards (Recommended)
```typescript
if (typeof content === 'string') return content
if (isLinkedInPostOutput(content)) return content.content.full_text
if (isBlogPostOutput(content)) {
  return [content.content.title, content.content.introduction,
    ...content.content.sections.map(s => `${s.heading}\n${s.body}`),
    content.content.conclusion].join('\n\n')
}
// etc.
```
- **Effort**: Medium (30-60 min)
- Eliminates all `as any` casts, self-documenting, TypeScript will flag missing format handlers

## Acceptance Criteria
- [ ] No `as any` in `extractBestText()`
- [ ] Uses type guards from `src/types/text-content.ts`
- [ ] All existing content formats handled

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
