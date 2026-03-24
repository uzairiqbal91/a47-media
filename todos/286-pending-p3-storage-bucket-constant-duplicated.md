---
name: STORAGE_BUCKET constant duplicated in 3 API files
description: 'ai-generated-images' string repeated in route.ts, [id]/route.ts, upload-reference/route.ts
type: code-review
status: pending
priority: p3
issue_id: "286"
tags: [code-review, dry, pr-121]
dependencies: []
---

## Problem Statement

`const STORAGE_BUCKET = 'ai-generated-images'` is declared in 3 separate files. Should be extracted to `ai-image-models.ts` alongside other constants.

## Findings

- **Source**: TypeScript Reviewer
- **Files**: `route.ts:24`, `[id]/route.ts:9`, `upload-reference/route.ts:10`

## Acceptance Criteria

- [ ] Single `STORAGE_BUCKET` export from `ai-image-models.ts`
- [ ] All 3 route files import from shared location
