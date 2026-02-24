---
status: complete
priority: p2
issue_id: "064"
tags: [code-review, dry, format-config]
dependencies: []
---

# STORYBOARD_EXEMPT_FORMATS Duplicated in Content Route

## Problem Statement
The content API route at `src/app/api/runs/[id]/content/route.ts` (line 70) defines `STORYBOARD_EXEMPT_FORMATS = ['Quote Card', 'Single-page carousel']` locally instead of importing `SKIP_STORYBOARD_ENTIRELY` from `format-config.ts`.

## Findings
- **Source**: TypeScript Reviewer, Architecture Strategist
- The whole point of creating `format-config.ts` was to centralize format constants
- Two sources of truth means they can drift when new formats are added

## Proposed Solutions
Import from `format-config.ts`:
```typescript
import { SKIP_STORYBOARD_ENTIRELY } from '@/lib/wizard/format-config'
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Content route imports from `format-config.ts` instead of local definition
- [ ] Local `STORYBOARD_EXEMPT_FORMATS` removed

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
