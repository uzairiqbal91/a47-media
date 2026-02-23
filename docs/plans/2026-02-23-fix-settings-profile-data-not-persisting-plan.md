---
title: "Fix: Settings Profile Data Not Persisting"
type: fix
status: completed
date: 2026-02-23
---

# Fix: Settings Profile Data Not Persisting

## Overview

Profile and preference settings (name, phone, bio, interests, avatar, timezone) appear to save successfully but are empty when the user navigates away and returns. The root cause is a **column name mismatch** in all queries against the `publishers` table.

## Problem Statement

When a user fills in their profile settings and clicks "Save Profile Changes":
1. The UI shows "Profile updated successfully" (misleading)
2. The data is **never actually written** to the database
3. On next page load, all fields appear empty because the **read query also fails silently**

**Root cause:** The `publishers` table's primary key is `id` (uuid), but all application code filters using `.eq('publisher_id', user.id)`. The `publisher_id` column in the `publishers` table is a separate **text, nullable** column that is **always NULL** (never populated by the `handle_new_user()` trigger or any other code).

## Evidence

**Database schema for `publishers`:**
| Column | Type | Nullable | Contains user UUID? |
|--------|------|----------|-------------------|
| `id` | uuid | NO | Yes (PK, set by trigger) |
| `publisher_id` | text | YES | No (always NULL) |

**Confirmed via SQL:** All 5+ publisher rows have `publisher_id = NULL`.

**Other tables** (`lenses`, `credits`, `automations`, etc.) correctly have `publisher_id` as `uuid NOT NULL` — the bug is isolated to the `publishers` table.

**RLS policies** on `publishers` use `auth.uid() = id` (correct column).

**The `handle_new_user()` trigger** inserts using `id`:
```sql
INSERT INTO public.publishers (id, display_name)
VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'display_name', NEW.email))
```

## Proposed Solution

Change all queries against the `publishers` table from `.eq('publisher_id', user.id)` to `.eq('id', user.id)`.

This is a simple find-and-replace scoped to 3 files, 6 locations total. No schema migration needed.

## Acceptance Criteria

- [x] Profile data (name, phone, bio, interests, timezone, avatar color) persists across page navigations
- [x] Saved data is confirmed present in the `publishers` database table
- [x] Default lens and default format preferences persist (stored on `publishers` table)
- [x] Avatar upload/delete correctly updates the `publishers` row
- [x] "Profile updated successfully" message only shows when data is actually saved

## Files to Change

### 1. `src/app/dashboard/settings/page.tsx` (line 25)

**Load query — publisher row not found, returns null, form shows empty fields.**

```typescript
// BEFORE (broken):
supabase.from('publishers').select('*').eq('publisher_id', user.id).single()

// AFTER (fixed):
supabase.from('publishers').select('*').eq('id', user.id).single()
```

### 2. `src/components/settings/SettingsForm.tsx` (lines 185, 289, 305)

**Save handlers — update matches 0 rows, data never written.**

```typescript
// Line 185 — handleUpdateProfile
.eq('publisher_id', user.id)  →  .eq('id', user.id)

// Line 289 — handleDefaultLensChange
.eq('publisher_id', user.id)  →  .eq('id', user.id)

// Line 305 — handleDefaultFormatChange
.eq('publisher_id', user.id)  →  .eq('id', user.id)
```

### 3. `src/app/api/settings/avatar/route.ts` (lines 77, 120)

**Avatar upload and delete — publisher row not updated with avatar URL.**

```typescript
// Line 77 — POST handler (upload)
.eq('publisher_id', user.id)  →  .eq('id', user.id)

// Line 120 — DELETE handler (remove)
.eq('publisher_id', user.id)  →  .eq('id', user.id)
```

## What NOT to Change

All other tables that use `.eq('publisher_id', user.id)` are **correct** — they have a proper `publisher_id` uuid column that is populated. This includes:
- `user_preferences` (has `publisher_id` uuid NOT NULL)
- `lenses` (has `publisher_id` uuid NOT NULL)
- `credits` (has `publisher_id` uuid NOT NULL)
- `social_connections` (has `publisher_id` uuid NOT NULL)
- `automations` (has `publisher_id` uuid NOT NULL)
- `brand_kits`, `runs`, `notifications`, `news`, etc.

## Verification Steps

After applying the fix:
1. Navigate to Settings > Profile
2. Fill in name, phone, bio, select interests, change timezone
3. Click "Save Profile Changes"
4. Navigate to Dashboard, then back to Settings
5. Verify all fields retain their values
6. Run SQL to confirm: `SELECT name, bio, phone, interests, timezone FROM publishers WHERE id = '<user-uuid>'`
7. Test avatar upload — verify `avatar_url` is set in the database
8. Test default lens/format changes on Preferences tab — verify `default_lens_id` and `default_format` are set

## Sources

- Database schema: `publishers` table has `id` as PK, `publisher_id` as unused text column
- Trigger: `handle_new_user()` populates `id`, not `publisher_id`
- RLS policies: All use `auth.uid() = id`
