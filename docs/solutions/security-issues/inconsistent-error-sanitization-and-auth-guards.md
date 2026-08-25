---
title: "Inconsistent Error Sanitization and Auth Guards Across Sibling Routes"
date: 2026-02-21
category: security-issues
tags:
  - error-handling
  - auth
  - supabase
  - api-routes
  - code-review
  - wizard-components
severity: P2
components:
  - src/app/api/saved-articles/[articleId]/route.ts
  - src/components/lens/LensQAWizard.tsx
  - src/components/lens/LensSamplesWizard.tsx
root_cause_type: inconsistent-pattern-application
---

# Inconsistent Error Sanitization and Auth Guards Across Sibling Routes

## Problem Statement

During multi-agent code review of PR #25 (platform UI redesign cleanup), two P2 security findings were identified where safe patterns applied to one code path were missed in sibling code paths:

**Finding 1: Error Message Leakage**
The `saved-articles/[articleId]/route.ts` GET and DELETE handlers returned raw `error.message` from Supabase to clients, leaking database schema details. The sibling route `saved-articles/route.ts` had already been sanitized in the same PR, but the `[articleId]` variant was missed.

**Finding 2: Missing Auth Null Guard**
`handleMarkDefinitive` in both `LensQAWizard.tsx` and `LensSamplesWizard.tsx` used `user?.id` without a null guard before DB upsert. The `handleSave` function in the same files had the guard added, but `handleMarkDefinitive` was missed.

**Root Cause**: Inconsistent pattern application — when a security fix is applied to one code path, similar paths in sibling files or adjacent functions are missed.

## Solution

### Fix 1: Error Message Sanitization

**File**: `src/app/api/saved-articles/[articleId]/route.ts`

```typescript
// BEFORE (leaks internal details)
if (error) {
  return NextResponse.json({ error: error.message }, { status: 500 })
}

// AFTER (sanitized)
if (error) {
  console.error('[saved-articles] GET error:', error)
  return NextResponse.json({ error: 'Failed to check saved status' }, { status: 500 })
}
```

Same pattern for DELETE handler with `'Failed to unsave article'` message.

### Fix 2: Auth Null Guard

**Files**: `LensQAWizard.tsx` and `LensSamplesWizard.tsx` — `handleMarkDefinitive` function

```typescript
// BEFORE (vulnerable)
const { data: { user } } = await supabase.auth.getUser()
const { data: lens } = await supabase
  .from('lenses')
  .upsert({ publisher_id: user?.id, name: lensName })  // undefined if no user

// AFTER (guarded)
const { data: { user } } = await supabase.auth.getUser()
if (!user) {
  setError('You must be logged in to save a lens')
  setIsSaving(false)
  return
}
const { data: lens } = await supabase
  .from('lenses')
  .upsert({ publisher_id: user.id, name: lensName })  // guaranteed non-null
```

### Why It Worked

- **Error sanitization**: Server-side `console.error` preserves diagnostic info while clients only see generic messages. Prevents schema enumeration.
- **Auth guard**: Fail-fast pattern prevents DB operations with undefined `publisher_id`, which could create orphaned records or bypass RLS filters.
- Both fixes are minimal (4-6 lines each) and match patterns already established in adjacent code.

## Prevention Strategies

### Code Review Checklist

When applying a security pattern to any file:

1. **Sibling route check**: Search for all API routes in the same directory and subdirectories. Apply the pattern to all or document why they differ.
   ```bash
   grep -r "error.message" src/app/api/saved-articles/
   ```
2. **Handler function audit**: Search for similarly named functions (`handle*`) in the same file. If `handleSave` gets a guard, `handleMarkDefinitive` should too.
   ```bash
   grep -rn "const handle" src/components/lens/
   ```
3. **Cross-file consistency**: Run a project-wide search for the old (vulnerable) pattern to find remaining instances.

### Automated Detection

- **Grep for unsanitized errors in API routes**:
  ```bash
  grep -rn "error\.message" src/app/api/ --include="*.ts"
  ```
- **Grep for `user?.id` in DB operations** (should be `user.id` after a null guard):
  ```bash
  grep -rn "user?\.id" src/components/ --include="*.tsx"
  ```

### Key Insight

The root cause wasn't code review rigor — it was visibility. When a fix is applied in isolation, reviewers don't see the pattern across files. The solution is to make related code paths structurally discoverable by always grepping for the old pattern project-wide before marking a security fix as complete.

## Related Documentation

- `todos/017-complete-p3-error-message-leakage.md` — Initial error sanitization pass (saved-articles/route.ts, search/process/route.ts)
- `todos/021-complete-p2-error-message-leakage-articleid-route.md` — This fix (the missed sibling route)
- `todos/022-complete-p2-missing-auth-guard-handlemarkdefinitive.md` — This fix (the missed handler function)
- `todos/001-complete-p1-n8n-webhook-missing-auth.md` — Related auth pattern in webhook route
- `CLAUDE.md` lines 36-39 — Database query conventions and RLS patterns
- `docs/archive/technical/architecture-review-2026-02-12.md` lines 394-427 — Security assessment recommendations
