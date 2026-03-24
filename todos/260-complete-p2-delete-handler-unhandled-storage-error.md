---
status: pending
priority: p2
issue_id: "260"
tags: [code-review, typescript, pr-118]
dependencies: []
---

# `deleteVideoFromStorage` Errors Will Crash DELETE Handler

## Problem Statement

In the DELETE handler at `src/app/api/ai-videos/[id]/route.ts` lines 239-243:

```typescript
if (row.storage_path) {
    const provider = (row.storage_provider as StorageProvider) || 'supabase'
    await deleteVideoFromStorage(row.storage_path, provider, serviceClient)
    // Non-fatal: proceed with DB delete regardless of storage result
}
```

The comment says "Non-fatal" but there is no try/catch. If TOS credentials are misconfigured or the TOS API is down, `deleteVideoFromStorage` throws, crashing the entire DELETE handler and returning a 500. The user cannot delete the DB row at all.

## Proposed Solutions

### Solution A: Wrap in try/catch (Recommended)
```typescript
if (row.storage_path) {
    try {
        const provider: StorageProvider = isStorageProvider(row.storage_provider)
            ? row.storage_provider : 'supabase'
        await deleteVideoFromStorage(row.storage_path, provider, serviceClient)
    } catch (err) {
        console.error('[ai-videos] Storage delete failed (non-fatal):', err)
    }
}
```

- **Effort**: Small (3 lines)
- **Risk**: Low

## Technical Details

- **Affected files**: `src/app/api/ai-videos/[id]/route.ts`

## Acceptance Criteria

- [ ] DELETE handler does not crash when storage delete fails
- [ ] Storage errors are logged but DB row is still deleted

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | TypeScript reviewer flagged |
