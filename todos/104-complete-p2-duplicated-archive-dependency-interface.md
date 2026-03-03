---
status: complete
priority: p2
issue_id: "104"
tags: [code-review, typescript, duplication, soft-delete]
dependencies: ["102"]
---

# Consolidate Duplicated ArchiveDependency Interface (3 Copies)

## Problem Statement
The `ArchiveDependency` interface is defined in 3 separate files:
1. `src/app/api/lens/[id]/archive/route.ts`
2. `src/components/lens/DeleteLensButton.tsx` (dead code — see #102)
3. `src/components/lens/LensCardGrid.tsx`

After #102 (delete dead file), 2 copies remain. These could drift out of sync.

## Findings
- **Sources**: TypeScript Reviewer
- Interface shape: `{ type: 'automation' | 'default_lens'; name: string; id: string }`
- Copy in DeleteLensButton.tsx is moot (dead code, handled by #102)
- Remaining copies in archive route and LensCardGrid should share a single definition

## Proposed Solution

### Option A: Extract to shared types file (Recommended)
Create `src/types/lens.ts` (or add to existing types) with the shared interface. Import in both route and component.
- **Pros**: Single source of truth, type-safe
- **Cons**: One more import
- **Effort**: Small
- **Risk**: None

## Technical Details
- **Affected files**: `src/app/api/lens/[id]/archive/route.ts`, `src/components/lens/LensCardGrid.tsx`, new shared types file

## Acceptance Criteria
- [ ] Single `ArchiveDependency` interface definition
- [ ] Both route and component import from shared location
- [ ] `npm run build` passes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | TypeScript reviewer flagged |

## Resources
- Branch: `feat/soft-delete-lens-protection`
- Depends on: #102 (delete dead file first)
