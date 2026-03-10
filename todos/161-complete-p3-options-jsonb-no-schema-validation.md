---
status: complete
priority: p3
issue_id: "161"
tags: [code-review, security, quality]
dependencies: []
---

# Options JSONB Stored Without Schema Validation

## Problem Statement
In `src/app/api/ai-videos/route.ts` lines 92-94, the `safeOptions` object is checked for being a non-null, non-array object, but its contents are not validated against the expected schema for the selected model. Arbitrary keys and values (including large blobs) are stored in the JSONB column.

## Proposed Solutions
Whitelist expected keys per model using `AI_VIDEO_MODELS[model].options` and reject unknown keys.
- **Effort**: Small
- **Impact**: Prevents data pollution, minor hardening

## Technical Details
- **Affected files**: `src/app/api/ai-videos/route.ts`

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |
