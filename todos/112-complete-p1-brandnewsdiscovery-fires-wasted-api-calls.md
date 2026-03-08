---
status: pending
priority: p1
issue_id: "112"
tags: [code-review, performance, architecture, dead-code]
dependencies: []
---

# BrandNewsDiscovery fires wasted API calls on mount

## Problem Statement

`BrandNewsDiscovery.tsx` was gutted to `return null` (line 119) during a merge damage incident, but all hooks, state, effects, and fetch logic above the return still execute on every mount. The `useEffect` at line 89 fires `runSearch()` which makes a `POST /api/search/brand` call (Grok search via OpenRouter) -- costing real API credits for zero rendered output.

This was identified by all 6 review agents as the most critical issue in PR #92.

## Findings

- **Root cause**: Merge damage from commit `a8d56e0` deleted the JSX render block but left all React hooks intact. Subsequent restore commits (`4f45c5c`, `03afa08`, `059dfc3`) never restored the JSX.
- **Impact**: Every page that mounts `<BrandNewsDiscovery />` triggers a Grok API call that is immediately discarded.
- **React constraint**: Hooks cannot be conditionally called, so you cannot add an early return before them.
- **Known Pattern**: `docs/solutions/architecture-decisions/brand-knowledge-page-document-driven-refactor.md` documents the lens removal refactor that caused this.

## Proposed Solutions

### Option A: Delete component entirely
- Remove `BrandNewsDiscovery.tsx` and all imports/usages from parent components
- Pros: Clean, no dead code, no wasted API calls
- Cons: Requires finding and updating all parents; harder to restore later
- Effort: Small
- Risk: Low

### Option B: Stub to true no-op (recommended if feature will return)
- Replace entire file with `export function BrandNewsDiscovery() { return null }`
- Remove all imports, state, effects, callbacks
- Pros: Zero side effects, easy to restore JSX later
- Cons: Still imported/mounted for no visible reason
- Effort: Small
- Risk: Low

### Option C: Restore the JSX render block
- Add back the 80 lines of JSX that were deleted during the merge damage
- Pros: Restores the full feature as intended
- Cons: Requires verifying the `/api/search/brand` endpoint still works
- Effort: Medium
- Risk: Medium (needs testing)

## Recommended Action

Option B for this PR (stop the bleeding), then Option C as a follow-up if the feature is wanted.

## Technical Details

- **Affected files**: `src/components/rag/BrandNewsDiscovery.tsx`, parent page that mounts it
- **API cost**: Each mount triggers POST `/api/search/brand` -> Grok `:online` search

## Acceptance Criteria

- [ ] Component no longer makes network requests when mounted
- [ ] No console errors from removed component
- [ ] Parent page renders correctly without the component

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |

## Resources

- PR #92: https://github.com/andreteow/a47-newsroom-platform-andre/pull/92
- Related: `docs/solutions/architecture-decisions/brand-knowledge-page-document-driven-refactor.md`
