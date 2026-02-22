---
title: Settings profile data not persisting due to publishers table column mismatch
problem_type: logic-error
severity: high
component: settings
modules: [settings, profile, avatar]
tags: [supabase, column-mismatch, silent-failure, publishers-table]
symptoms:
  - Profile fields (name, phone, bio, interests, timezone) always empty on page load
  - "Profile updated successfully" shown but data never saved
  - Avatar URL not persisting after upload
  - Default lens and format preferences lost on navigation
root_cause: All publishers table queries filtered on publisher_id (text, always NULL) instead of id (uuid PK populated by auth trigger)
date_solved: 2026-02-23
files_affected:
  - src/app/dashboard/settings/page.tsx
  - src/components/settings/SettingsForm.tsx
  - src/app/api/settings/avatar/route.ts
---

# Settings Profile Data Not Persisting — Publishers Table Column Mismatch

## Problem

Users could fill in profile settings (name, bio, phone, timezone, interests, avatar) and see "Profile updated successfully", but the data was never saved. On returning to the settings page, all fields appeared empty. This affected:

- Profile field updates (name, bio, phone, timezone, interests)
- Avatar upload and deletion
- Default lens and format preferences

## Root Cause

The `publishers` table has a column naming ambiguity:

| Column | Type | Populated By | Contains User UUID |
|--------|------|--------------|-------------------|
| `id` | uuid NOT NULL (PK) | `handle_new_user()` trigger | Yes |
| `publisher_id` | text, nullable | Nothing | No (always NULL) |

All application code queried `.eq('publisher_id', user.id)`, which matched zero rows. Meanwhile, other tables (`lenses`, `credits`, `automations`, `user_preferences`) correctly use `publisher_id` as a uuid foreign key — creating a false sense of pattern consistency.

## Why It Was Silent

1. **Supabase returns success for 0-row updates** — `.update().eq()` with no matching rows returns `{ error: null }`
2. **Reads return null without error** — `.select().eq().single()` with no match returns `{ data: null, error: PGRST116 }`, which is caught but results in empty form
3. **Falsy coalescing masked it** — Form initialized with `publisher?.name || ''`, resolving to empty string when publisher is null
4. **Misleading success message** — The UI showed "Profile updated successfully" because no error was thrown

## Investigation

1. **SQL query** confirmed `publisher_id` is NULL for all rows:
   ```sql
   SELECT id, publisher_id FROM publishers;
   -- Result: publisher_id = NULL for every row
   ```

2. **Schema inspection** showed the `handle_new_user()` trigger only populates `id`:
   ```sql
   INSERT INTO public.publishers (id, display_name)
   VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'display_name', NEW.email))
   ```

3. **RLS policies** use `auth.uid() = id` (correct column)

4. **Cross-table comparison** confirmed the bug is isolated to `publishers`:
   - `publishers.publisher_id` → text, nullable, always NULL
   - All other tables' `publisher_id` → uuid, NOT NULL, properly populated

## Solution

Changed 6 occurrences of `.eq('publisher_id', user.id)` to `.eq('id', user.id)` in queries against the `publishers` table:

### `src/app/dashboard/settings/page.tsx` (line 25)

```typescript
// BEFORE (broken — returns null, form shows empty):
supabase.from('publishers').select('*').eq('publisher_id', user.id).single()

// AFTER (fixed — finds the row by PK):
supabase.from('publishers').select('*').eq('id', user.id).single()
```

### `src/components/settings/SettingsForm.tsx` (lines 185, 289, 305)

```typescript
// Line 185 — handleUpdateProfile:
.eq('id', user.id)  // was .eq('publisher_id', user.id)

// Line 289 — handleDefaultLensChange:
.eq('id', user.id)  // was .eq('publisher_id', user.id)

// Line 305 — handleDefaultFormatChange:
.eq('id', user.id)  // was .eq('publisher_id', user.id)
```

### `src/app/api/settings/avatar/route.ts` (lines 77, 120)

```typescript
// Line 77 — POST (avatar upload):
.eq('id', user.id)  // was .eq('publisher_id', user.id)

// Line 120 — DELETE (avatar removal):
.eq('id', user.id)  // was .eq('publisher_id', user.id)
```

## Prevention

### 1. CLAUDE.md Gotcha (Added)

The `publishers` table uses `id` as the user UUID reference, not `publisher_id`. Always query with `.eq('id', user.id)`. All other user-scoped tables correctly use `publisher_id`.

### 2. Schema Cleanup (Recommended)

Drop the unused `publisher_id` text column from publishers to eliminate the ambiguity:

```sql
-- Verify it's truly unused first
SELECT COUNT(*) FROM publishers WHERE publisher_id IS NOT NULL;
-- If 0, safe to drop:
ALTER TABLE publishers DROP COLUMN publisher_id;
```

### 3. Silent Failure Detection

When updating the publishers table, check the returned count:

```typescript
const { error, count } = await supabase
  .from('publishers')
  .update(payload)
  .eq('id', user.id)
  .select();

if (count === 0) {
  throw new Error('Publisher not found — check query filter column');
}
```

## Key Lesson

When Supabase operations silently succeed with zero affected rows, the problem is usually a **column name mismatch** in the filter. Cross-check the table schema — especially when the same column name (`publisher_id`) means different things in different tables.

## Related

- `docs/solutions/integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md` — Schema validation patterns
- `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` — Auth guard patterns
- PR: [#37](https://github.com/andreteow/a47-newsroom-platform-andre/pull/37)
