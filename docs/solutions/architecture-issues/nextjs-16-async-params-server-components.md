---
title: "Next.js 16 Async Params Breaking Lens Detail Pages (404)"
date: 2026-03-19
category: architecture-issues
severity: high
tags: [nextjs-16, async-params, server-components, 404, lens, migration]
affected_files:
  - src/app/dashboard/lens/[id]/page.tsx
  - src/app/dashboard/lens/[id]/edit/page.tsx
related_areas: [routing, supabase-queries, server-components]
---

# Next.js 16 Async Params Breaking Lens Detail Pages (404)

## Problem Description

Users clicking on a lens from the lens list page were shown a 404 error instead of the lens detail view. The URL was correct (e.g., `/dashboard/lens/628ac13f-a5fe-4b95-bf57-60b760af78e9`), but the page could not find the lens in the database. This affected both the lens detail page and the lens edit page. The issue was a Next.js 16 migration gap — the second such gap found after the `next/dynamic` with `{ ssr: false }` issue (auto memory [claude]).

## Root Cause

Next.js 16 changed the `params` prop in Server Components from a synchronous object to a Promise. The lens detail and edit pages were still using the old synchronous pattern (`params.id`), which meant `params.id` resolved to `undefined` or `[object Promise]` instead of the actual UUID. The Supabase query then found no matching lens, and `notFound()` was called, producing the 404.

## Solution

### Step 1: Update the interface to reflect async params

Change `params: { id: string }` to `params: Promise<{ id: string }>`.

### Step 2: Await the params object

Add `const { id } = await params` at the start of the component function body.

### Step 3: Use the extracted id variable

Replace all instances of `params.id` with `id` in Supabase queries.

### Code Pattern (Applied to Both Files)

```typescript
// BEFORE (broken in Next.js 16)
interface LensDetailPageProps {
  params: {
    id: string
  }
}

export default async function LensDetailPage({ params }: LensDetailPageProps) {
  const { data: lens } = await supabase
    .from('lenses')
    .select('*')
    .eq('id', params.id)  // params.id is undefined
    .single()
}

// AFTER (correct for Next.js 16)
interface LensDetailPageProps {
  params: Promise<{
    id: string
  }>
}

export default async function LensDetailPage({ params }: LensDetailPageProps) {
  const { id } = await params  // Await the Promise first

  const { data: lens } = await supabase
    .from('lenses')
    .select('*')
    .eq('id', id)  // Use extracted id
    .single()
}
```

**Files modified:**
- `src/app/dashboard/lens/[id]/page.tsx`
- `src/app/dashboard/lens/[id]/edit/page.tsx`

## Investigation Steps

1. **Identified the route file exists**: Confirmed `src/app/dashboard/lens/[id]/page.tsx` was present — the 404 was not from a missing route.
2. **Read the page source**: Found `params.id` used synchronously, which is the old Next.js pattern.
3. **Checked Next.js version**: Confirmed v16.1.6, where `params` is async.
4. **Applied the fix**: Updated both the detail and edit pages.
5. **Audited all dynamic routes**: Verified all other `[id]`/`[slug]` pages either already use async params or are client components using `useParams()` (which is unaffected).

## Verification

- TypeScript compilation passed with zero errors after the fix.
- Full audit of all dynamic route pages confirmed no other instances of the old pattern.

## Prevention

- **Type safety catches this**: The `Promise<{ id: string }>` type makes TypeScript flag any attempt to access `params.id` directly without `await`.
- **Detection command**: `grep -r "params\.\w\+" src/app/ --include="*.tsx" | grep -v "await params" | grep -v "useParams"` to find any remaining sync params access.
- **Rule**: All Server Component pages/layouts in Next.js 16 must use `const { id } = await params` — never synchronous access.
- **Client components are unaffected**: Pages using `'use client'` with `useParams()` do not need changes.

## Related Documentation

- [next/dynamic ssr:false in Server Components](../build-errors/next-dynamic-ssr-false-server-component.md) — Another Next.js 16 migration gap
- [Lens Detail Two-Panel Editor Redesign](../ui-bugs/lens-detail-two-panel-editor-redesign.md) — Documents the Server/Client split pattern used in lens pages
