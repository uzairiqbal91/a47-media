---
status: complete
priority: p2
issue_id: "105"
tags: [code-review, typescript, type-safety, soft-delete]
dependencies: ["104"]
---

# Type the Archive API Response in UI Components

## Problem Statement
In `LensCardGrid.tsx`, the archive endpoint response is consumed via `await res.json()` which returns `any`. The `data.blocked`, `data.dependencies` accesses are untyped, losing type safety for the dependency modal rendering.

## Findings
- **Sources**: TypeScript Reviewer
- `const data = await res.json()` → `data` is `any`
- Same pattern exists in DeleteLensButton.tsx but that's dead code (#102)
- After #104 creates shared `ArchiveDependency` type, this becomes easy to type

## Proposed Solution
Type the response after the shared interface exists:
```typescript
interface ArchiveResponse {
  blocked: boolean
  dependencies?: ArchiveDependency[]
  error?: string
}
const data: ArchiveResponse = await res.json()
```
- **Effort**: Small
- **Risk**: None

## Technical Details
- **Affected files**: `src/components/lens/LensCardGrid.tsx`

## Acceptance Criteria
- [ ] Archive API response is properly typed
- [ ] No `any` types for archive response data
- [ ] `npm run build` passes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | TypeScript reviewer flagged |

## Resources
- Branch: `feat/soft-delete-lens-protection`
- Depends on: #104 (shared type)
