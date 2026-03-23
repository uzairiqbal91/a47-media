---
title: "PostgREST ambiguous join in content-feed API"
category: runtime-errors
date: 2026-03-18
tags: [supabase, postgrest, content-feed, workspace, joins]
modules: [content-feed, content_outputs, runs, format_specs]
---

## Problem

`GET /api/content-feed?workspace_id=...` returned 500 Internal Server Error. Two distinct issues:

1. `format_specs` join was ambiguous — both `content_outputs` and `runs` have FK relationships to `format_specs`. PostgREST couldn't determine which path to use.
2. The query selected `name` from `format_specs`, but the column doesn't exist — the actual columns are `spec_name` and `format`.

Error messages:
- Production: generic 500 (ambiguous join)
- Local: `column format_specs_2.name does not exist` (the `_2` suffix indicates PostgREST created an alias due to multiple join paths)

## Root Cause

PostgREST creates aliases when it finds multiple possible relationships between tables. When `content_outputs` has its own `format_spec_id` FK AND joins to `runs` which also has `format_spec_id`, PostgREST can't infer which path to use for `format_specs (...)` inside the `runs!inner (...)` join.

Additionally, the `name` column was never a real column on `format_specs` — the correct columns are `spec_name` (display name) and `format` (type enum).

## Solution

1. **Disambiguate the join** with an explicit FK hint: `format_specs!runs_format_spec_id_fkey (...)` instead of `format_specs (...)`.
2. **Fix the column selection**: use `id, spec_name, format` instead of `name, spec_name`.

```typescript
// Before (broken)
runs!inner (
  format_specs (name, spec_name),
  news (title, summary, image_scrape_url)
)

// After (fixed)
runs!inner (
  format_specs!runs_format_spec_id_fkey (id, spec_name, format),
  news (title, summary, image_scrape_url)
)
```

**Important**: Do NOT over-disambiguate by adding FK hints to every join (e.g., `runs!content_outputs_run_id_fkey`). This caused `format_specs_2` aliasing issues. Only add FK hints where PostgREST reports ambiguity.

## Prevention

- **Always check the actual table schema** before writing Supabase select queries. Use `FormatSpec` type definition to verify column names.
- **When PostgREST returns `_2` suffixed column errors**, it means there are multiple paths to the same table. Add `!fk_name` hints only on the specific ambiguous relationship.
- **Supabase FK naming convention**: `{table}_{column}_fkey` (e.g., `runs_format_spec_id_fkey`).
- **Don't leak PostgREST errors to clients** — always return generic messages and log details server-side.
