---
status: complete
priority: p1
issue_id: "076"
tags: [code-review, race-condition, abort, storyboard]
dependencies: []
---

# useSilentStoryboard Abort Gap Between DB Query and Fetch

## Problem Statement
The Supabase query in `useSilentStoryboard.ts` is not wired to `parentSignal`. If the parent aborts while the DB query is in flight, code falls through to `setGeneratingStatus('Preparing content structure...')` on an already-aborted operation. The `parentSignal.addEventListener('abort', ...)` on an already-aborted signal never fires, so the fetch runs to completion for a canceled generation.

## Findings
- **Source**: Frontend Races Reviewer (julik-frontend-races-reviewer)
- **File**: `src/components/wizard/hooks/useSilentStoryboard.ts`, lines 38-56
- DB query at line 39 not cancellable via parentSignal
- If abort fires between DB return and fetch start, storyboard fetch runs orphaned
- `addEventListener` on already-aborted signal never triggers
- Event listener never removed (leak)

## Proposed Solutions
Add abort check after DB query and use `{ once: true }` on event listener:
```typescript
if (parentSignal.aborted) return

setGeneratingStatus('Preparing content structure...')
const storyboardController = new AbortController()
abortRef.current = storyboardController

if (parentSignal.aborted) {
  storyboardController.abort()
  return
}
parentSignal.addEventListener('abort', () => storyboardController.abort(), { once: true })
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Abort check added after DB query returns
- [ ] Event listener uses `{ once: true }`
- [ ] No orphaned fetch after abort

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From frontend races review |
