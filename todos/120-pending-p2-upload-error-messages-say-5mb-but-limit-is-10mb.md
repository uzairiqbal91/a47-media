---
status: pending
priority: p2
issue_id: "120"
tags:
  - code-review
  - quality
  - carousel
  - upload
---

# Upload Error Messages Say "5 MB" But Limit Is 10 MB

## Problem Statement

PR #94 raised `MAX_FILE_SIZE` from 5MB to 10MB in both client and server, but 3 user-facing strings still reference "5 MB". Users see incorrect feedback about file size limits.

## Findings

**3 stale string literals:**

1. `src/components/carousel/SeedreamImageField.tsx` line 138:
   `setUploadError('File must be under 5 MB.')`

2. `src/app/api/carousel/upload-image/route.ts` line 43:
   `return NextResponse.json({ error: 'File must be under 5 MB' }, { status: 400 })`

3. `src/components/carousel/SeedreamImageField.tsx` line 356:
   `<p className="text-xs text-muted-foreground">JPEG, PNG, or WebP — max 5 MB</p>`

## Proposed Solutions

### Option A: Update strings to "10 MB" (Recommended)
- **Pros**: Simple, accurate
- **Cons**: Must update again if limit changes
- **Effort**: Small (3 lines)

### Option B: Use template literals derived from MAX_FILE_SIZE
- **Pros**: Auto-syncs with constant
- **Cons**: Slightly more complex; line 356 is JSX so would need `{MAX_FILE_SIZE / (1024 * 1024)} MB`
- **Effort**: Small (3 lines)

## Technical Details

- **Affected files**: `SeedreamImageField.tsx`, `upload-image/route.ts`
- **Risk**: Low

## Acceptance Criteria

- [ ] All 3 error/hint messages reflect the actual `MAX_FILE_SIZE` value
- [ ] No other hardcoded "5 MB" references remain in upload-related code

## Work Log

- 2026-03-08: Identified during PR #94 code review

## Resources

- PR #94: fix(carousel): fix image upload size limit and document n8n callback requirements
