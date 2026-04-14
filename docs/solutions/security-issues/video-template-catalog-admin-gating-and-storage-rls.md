---
title: Admin gating + storage RLS tightening on video template catalog (PR #181)
type: security_issue
status: resolved
date: 2026-04-14
component: /dashboard/templates?tab=video-templates
severity: high
tags: [video-templates, ae-templates, rls, admin-gating, storage, signed-urls, code-review]
pr: 181
related:
  - docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md
  - docs/solutions/ui-bugs/video-template-cards-missing-preview-images.md
  - docs/brainstorms/2026-04-14-ae-template-catalog-brainstorm.md
---

# Video Template Catalog — Admin Gating + Storage RLS Tightening

## Problem

PR #181 introduced a catalog for uploading After Effects overlay templates (`video_overlay_templates` table + `.aep` storage bucket) so editors could self-serve template selection for the `/video news-presenter` command. The brainstorm applied security mitigations C1/C3/C7/C12 (rename table, shell-escape URL, service_role for writes, split public/private buckets) — but code review surfaced two P1 gaps that defeated the point of those mitigations:

### P1 #1: `POST /api/ae-templates` had no admin check

```ts
// src/app/api/ae-templates/route.ts — ORIGINAL
const { data: { user } } = await supabase.auth.getUser()
if (authError || !user) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
// TODO: Admin check (hardcode Ken's user ID or use a role field)
// ... then directly inserts arbitrary metadata
```

Any signed-in user could register templates visible to every editor, including pointing `aep_bucket_path` at another template's .aep file (metadata-over-asset injection).

### P1 #2: Storage RLS was wide open on the licensed `.aep` bucket

```sql
-- supabase/migrations/20260414_create_ae_templates.sql — ORIGINAL
CREATE POLICY "Auth users can upload overlay templates"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'video_overlay_templates'
    AND auth.role() = 'authenticated'
  );
CREATE POLICY "Auth users can update overlay templates" ...
```

The C12 mitigation ("private bucket for licensed .aep files") was undone by policies that let every authenticated user write to it. Combined with #1, any editor could publish overlay templates with arbitrary .aep payloads.

### Smaller findings surfaced in the same review
- **P2**: Shell-escape regex `/["\\`$!]/` mis-escaped `!` (breaks valid URLs) — should be `/[\\"`$]/` only, which is the correct set inside bash double-quoted strings.
- **P2**: No client-side file size check before attempting a 100+ MB upload.
- **P2**: Duplicate fetch logic between initial load and `handleTemplateUploaded`.
- **Architectural**: The brainstorm (`docs/brainstorms/2026-04-14-ae-template-catalog-brainstorm.md:22`) explicitly said *"New wizard step, not a separate page"* — but implementation drifted into a standalone `/dashboard/video-templates` route that duplicated sidebar real estate alongside the existing `/dashboard/templates` hub (Design Templates, Brand Kit, Voices tabs).

## Root Cause

Three distinct failure modes:

1. **Pattern gap**: The codebase already had an `ADMIN_USER_IDS` allowlist pattern (`src/app/api/workspaces/migrate/route.ts:40`), but it wasn't reused for the new route. The brainstorm listed the admin check as a TODO and it was never filled in.
2. **Bucket RLS asymmetry**: The migration correctly split public/private buckets per C12, but then granted identical permissive policies to both, negating the split.
3. **Spec drift during implementation**: The brainstorm's "new wizard step, not a separate page" directive was lost between planning and coding. Not caught because nobody cross-referenced the brainstorm against the final file tree during the PR — the brainstorm and the separate-page scaffold were in the same PR, hiding the contradiction.

## Solution

### 1. Admin-gate `POST /api/ae-templates` + validate the whole body

```ts
// src/app/api/ae-templates/route.ts
const adminIds = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
if (!adminIds.includes(user.id)) {
  return NextResponse.json({ error: 'Forbidden: admin access required' }, { status: 403 })
}

// id shape (kebab-case, max 64 chars — no path traversal)
if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || id.length > 64) { ... }

// category whitelist (DB CHECK also enforces)
const validCategories = ['overlay', 'caption', 'transition', 'intro', 'outro']

// Prevent path-injection: aep_bucket_path MUST be scoped under this template's id
if (
  !aep_bucket_path.startsWith(`${id}/`) ||
  aep_bucket_path.includes('..') ||
  aep_bucket_path.includes('//')
) { ... }
```

### 2. Signed-upload-URL endpoint + tightened storage RLS

Client can't write to the `.aep` bucket directly anymore, so we added a server endpoint that issues short-lived signed upload tokens via `service_role` after an admin check:

```ts
// src/app/api/ae-templates/upload-url/route.ts (new)
const { data: aepSigned } = await serviceClient.storage
  .from('video_overlay_templates')
  .createSignedUploadUrl(aepPath, { upsert: true })
// Returns { path, token } for the client to call uploadToSignedUrl()
```

```ts
// src/components/video-templates/TemplateUploadForm.tsx
const { aep: aepSigned, preview: previewSigned } = await urlRes.json()
await supabase.storage
  .from('video_overlay_templates')
  .uploadToSignedUrl(aepSigned.path, aepSigned.token, aepFile)
```

Migration `20260415_tighten_video_overlay_templates_rls.sql`:

```sql
DROP POLICY IF EXISTS "Auth users can upload overlay templates" ON storage.objects;
DROP POLICY IF EXISTS "Auth users can update overlay templates" ON storage.objects;
DROP POLICY IF EXISTS "Auth users can upload overlay previews" ON storage.objects;
DROP POLICY IF EXISTS "Auth users can update overlay previews" ON storage.objects;

-- Reads stay open to authenticated users (worker/editors still need to download)
CREATE POLICY "Auth users can read overlay templates"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'video_overlay_templates' AND auth.role() = 'authenticated');
-- Writes: no policies → service_role only.
```

After apply, `pg_policies` on the two overlay buckets shows exactly two SELECT policies and nothing else — writes must go through `service_role`.

### 3. Refactor into a tab under `/dashboard/templates`

- `git mv src/app/dashboard/video-templates/{VideoTemplateCatalog,ArticleCombobox,TemplateUploadForm}.tsx` → `src/components/video-templates/` (history preserved).
- `TemplatesPage` gets a 4th `TabsContent value="video-templates"` alongside Design Templates / Brand Kit / Voices. Tab param validated against a typed whitelist.
- `VideoTemplateCatalog` takes `isAdmin` prop; the "Upload Template (Admin)" collapsible only renders when `user.id ∈ NEXT_PUBLIC_ADMIN_USER_IDS`.
- `/dashboard/video-templates/page.tsx` becomes a one-line `redirect('/dashboard/templates?tab=video-templates')` for one release, then deletion.
- Sidebar nav item in `NavSheetContent.tsx` and page-title entry in `DashboardHeader.tsx` removed.

### 4. Smaller P2 fixes
- Shell escape now `/[\\"`$]/` (bash double-quoted-string set).
- `MAX_AEP_SIZE_MB = 100` and `MAX_PREVIEW_SIZE_MB = 10` client-side guards in `handleFileDrop` and `handleSubmit`. Filename sanitized via `/[^\w.\- ]+/g` to match the server regex.
- `loadTemplates` extracted with `useCallback` and reused from both the initial `useEffect` and the post-upload refresh.

## Deployment

Post-merge checklist:

1. **Env vars**: `ADMIN_USER_IDS` (server) + `NEXT_PUBLIC_ADMIN_USER_IDS` (client-side admin-tab visibility) set on Vercel for `production`, `preview`, `development`. Values are comma-separated `auth.users.id` UUIDs.
2. **Migration**: `20260415_tighten_video_overlay_templates_rls.sql` applied via Supabase MCP `apply_migration`. Idempotent (`DROP POLICY IF EXISTS`) so safe to rerun.
3. **Note**: `20260414_create_ae_templates.sql` was applied manually in the SQL Editor and is therefore **not** in the tracked `supabase_migrations.schema_migrations` history. The table and one seeded row (`3d-city-billboard-mockup`) exist in production.

## Prevention

### Review heuristics

- **"Any authenticated user can write to a shared resource"** is always a P1. If the brainstorm says "admin only" or "Ken only", the API route **must** enforce it server-side — a TODO comment in a merged PR is not a mitigation.
- **Bucket-per-sensitivity is only meaningful if RLS matches.** If you split buckets for C12 ("licensed asset stays private"), the private bucket's policies must be strictly tighter than the public one's. Symmetric `authenticated`-role policies on both = 0 real separation.
- **Cross-reference the brainstorm against the final file tree** during PR review. A one-line `rg "separate page|standalone|wizard step"` in the brainstorm catches drift like this in seconds.

### Patterns to reuse

- **Admin allowlist env var**: `ADMIN_USER_IDS` (server, source of truth) + `NEXT_PUBLIC_ADMIN_USER_IDS` (client, UX gating only). Both must match — if they drift, non-admins see UI that 403s. Already used by `/api/workspaces/migrate` — grep for that route before rolling your own.
- **Signed upload URLs over direct-client-to-storage**: When the API route can't handle the payload (Vercel 4.5MB API limit, 50MB Server Actions), issue short-lived signed upload URLs from an admin-gated endpoint via `createSignedUploadUrl`. Keeps writes gated while still avoiding the body-size trap.
- **Path-prefix validation on metadata fields**: Any column that stores a storage path (`aep_bucket_path`, `thumbnail_url`, etc.) should be validated to start with the parent resource's id. Blocks metadata from pointing at another resource's object.

### What to grep for in future PRs

```bash
rg "TODO.*[Aa]dmin" src/app/api/        # orphaned admin TODOs
rg "auth\.role\(\).*authenticated" supabase/migrations/  # wide-open RLS on new buckets
rg "supabase\.storage.*\.upload\(" src/  # direct-from-client writes to sensitive buckets
```

## Verification

```sql
-- Confirms only SELECT policies remain on overlay buckets
SELECT policyname, cmd
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname ILIKE '%overlay%';

-- Expected:
-- "Auth users can read overlay templates" | SELECT
-- "Public read overlay previews"          | SELECT
```

```bash
# Confirms env vars set on all three Vercel envs
vercel env ls | grep ADMIN
```

## References

- **PR**: https://github.com/andreteow/a47-newsroom-platform-andre/pull/181 (merged `95fc54a9`)
- **Brainstorm**: `docs/brainstorms/2026-04-14-ae-template-catalog-brainstorm.md`
- **Admin allowlist precedent**: `src/app/api/workspaces/migrate/route.ts:40`
- **Supabase signed upload docs**: https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl
- **Open follow-ups**:
  - `/video` skill `--overlay` / `--caption-style` flags still TODO (Ken)
  - Template preview image rendering — `docs/solutions/ui-bugs/video-template-cards-missing-preview-images.md`
