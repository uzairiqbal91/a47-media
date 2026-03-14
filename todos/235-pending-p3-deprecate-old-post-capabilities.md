---
status: pending
priority: p3
issue_id: "235"
tags: [code-review, architecture, cleanup, pr-114]
dependencies: []
---

# Old post-capabilities.ts Has Naming Collision with Registry

## Problem Statement
`post-capabilities.ts` exports `getPostablePlatforms(caps)` while `posting-registry.ts` exports `getPostablePlatforms(format, specName, output)`. Both return arrays but with completely different signatures. Auto-import confusion risk.

## Proposed Solutions
Deprecate/remove old `getPostablePlatforms` from `post-capabilities.ts`. Keep `extractBestText` which is still used. Add barrel export `src/lib/social/index.ts`.

## Acceptance Criteria
- [ ] No naming collision between modules
- [ ] Barrel export created for `src/lib/social/`

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 TypeScript + architecture review | |
