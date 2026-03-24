---
status: pending
priority: p2
issue_id: "263"
tags: [code-review, typescript, pr-118]
dependencies: []
---

# `NEXT_PUBLIC_SUPABASE_URL!` Non-Null Assertion in upload-video.ts

## Problem Statement

In `src/lib/storage/upload-video.ts` line 5:

```typescript
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
```

If this env var is missing, the URL on line 54 becomes `undefined/storage/v1/object/public/...`. Should fail fast with a clear error instead of producing a broken URL.

## Proposed Solutions

### Solution A: Validate at module load
```typescript
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
if (!SUPABASE_URL) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not configured')
```

- **Effort**: Small (2 lines)

## Technical Details

- **Affected files**: `src/lib/storage/upload-video.ts`

## Acceptance Criteria

- [ ] Missing env var produces clear error message, not broken URL

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | TypeScript reviewer flagged |
