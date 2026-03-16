---
status: pending
priority: p2
issue_id: "259"
tags: [code-review, typescript, pr-118]
dependencies: []
---

# Unsafe `as StorageProvider` Cast on DB Data

## Problem Statement

In the DELETE handler at `src/app/api/ai-videos/[id]/route.ts` line 240:

```typescript
const provider = (row.storage_provider as StorageProvider) || 'supabase'
```

The `as` cast tells TypeScript "trust me" but the value comes from the database. If an invalid value exists (despite the CHECK constraint), it would silently pass through. The `|| 'supabase'` fallback mitigates the worst case but the pattern is unsafe.

Additionally, `storage_provider` is marked as optional (`?`) in the `AiVideoGeneration` interface but the DB column is `NOT NULL DEFAULT 'supabase'`. This mismatch forces unnecessary null checks.

## Proposed Solutions

### Solution A: Type Guard + Fix Interface (Recommended)

```typescript
// Type guard
function isStorageProvider(v: unknown): v is StorageProvider {
  return v === 'supabase' || v === 'tos'
}

// In DELETE handler
const provider: StorageProvider = isStorageProvider(row.storage_provider)
  ? row.storage_provider
  : 'supabase'
```

And in `ai-video-models.ts`, change:
```typescript
storage_provider: 'supabase' | 'tos'  // was optional (?)
```

- **Effort**: Small
- **Risk**: Low

## Technical Details

- **Affected files**: `src/app/api/ai-videos/[id]/route.ts`, `src/lib/ai/ai-video-models.ts`

## Acceptance Criteria

- [ ] No `as StorageProvider` cast — use type guard instead
- [ ] `AiVideoGeneration.storage_provider` is non-optional (matches DB NOT NULL)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | TypeScript reviewer flagged |
