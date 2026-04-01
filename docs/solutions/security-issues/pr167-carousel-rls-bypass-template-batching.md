---
title: "Cross-User Template Access via serviceClient RLS Bypass + N+1 Query Fix"
date: 2026-04-01
category: security-issues
module: carousel-editor-figma-templates
problem_type: security_issue
component: database
symptoms:
  - serviceClient queries on figma_templates without publisher_id filter allowed cross-user template reads
  - Template resolution duplicated across 4 routes with inconsistent ownership checks
  - N+1 sequential DB queries (10 templates = ~50 queries)
  - Race condition in template switching caused stale state from late-completing fetches
root_cause: missing_permission
resolution_type: code_fix
severity: critical
tags:
  - security
  - rls-bypass
  - serviceClient
  - publisher_id
  - carousel
  - figma-templates
  - n-plus-one
  - race-condition
  - template-resolver
  - code-review
related_issues:
  - "PR #167"
  - "PR #168"
---

# Cross-User Template Access via serviceClient RLS Bypass + N+1 Query Fix

## Problem

Two API routes (`render-figma-slides/route.ts` and `edit/page.tsx`) used Supabase `serviceClient` (which bypasses Row Level Security) to query `figma_templates` without filtering by `publisher_id`. Any authenticated user could read another user's private templates by crafting carousel data referencing the victim's template UUID.

## Symptoms

- No user-visible error — the vulnerability was latent and only discoverable through code review
- An attacker could craft `carousel_copy.slides[].template_id` referencing another user's template UUID
- The render route and edit page would fetch and display the victim's private template data (design assets, layout, brand customizations)
- The correct pattern existed in `content/route.ts` (with `.eq('publisher_id', user.id)`) but was not replicated in the two newer routes
- Template resolution was duplicated in 4 files with per-template sequential DB queries (10 templates = ~50 queries)

## What Didn't Work

N/A — caught during structured code review (PR #167) before any exploitation.

## Solution

### Fix 1 — Add ownership filter (PR #167)

**Before (vulnerable):**
```typescript
// render-figma-slides/route.ts — serviceClient bypasses RLS!
const { data } = await serviceClient
  .from('figma_templates')
  .select('*')
  .eq('id', templateId)  // NO publisher_id filter
  .single()
```

**After (secure):**
```typescript
// Get run owner for ownership scoping
const { data: runOwner } = await serviceClient
  .from('runs').select('publisher_id').eq('id', runId).single()
const ownerId = runOwner?.publisher_id || '__none__'

const { data } = await serviceClient
  .from('figma_templates')
  .select('*')
  .eq('id', templateId)
  .eq('publisher_id', ownerId)  // Scoped to run owner
  .single()
```

Same pattern in `edit/page.tsx` with `.eq('publisher_id', user.id)`.

### Fix 2 — Extract shared template resolver (PR #168)

Created `src/lib/figma/template-resolver.ts` with `resolveTemplates()`:

- Single source of truth for 4-tier fallback: figma_templates by UUID → slug → system_templates by slug → UUID
- Batch queries (2 per table) instead of per-template loops — 10 templates: ~50 queries → ~6
- Always scopes `figma_templates` queries to `ownerId`
- System templates (public, RLS allows SELECT for all authenticated users) need no ownership filter

```typescript
import { resolveTemplates } from '@/lib/figma/template-resolver'

const templateMap = await resolveTemplates(serviceClient, templateIds, ownerId)
```

### Fix 3 — Race condition guard (PR #168)

```typescript
const templateFetchAbortRef = useRef<AbortController | null>(null)

const handleChangeTemplate = useCallback(async (newTemplateId: string) => {
  templateFetchAbortRef.current?.abort()
  const abortController = new AbortController()
  templateFetchAbortRef.current = abortController

  let newTemplate = templatesMap[newTemplateId]
  if (!newTemplate) {
    newTemplate = await getTemplate(newTemplateId)
    if (abortController.signal.aborted) return  // Superseded by newer click
    setTemplatesMap(prev => ({ ...prev, [newTemplateId]: newTemplate! }))
  }
  // ... rest of template switch logic
}, [selectedSlideIndex, templatesMap, currentSlide?.template_id])
```

### Additional fixes in the same review

- **PNG upload validation**: `save-overrides/route.ts` — required `data:image/png;` MIME prefix (rejects SVG/WebP), added 4MB base64 size limit
- **maxDuration**: Added `export const maxDuration = 60` to `save-overrides/route.ts`
- **Undo/redo refs**: Cleared `undoStacksRef` and `redoStacksRef` eagerly on template switch
- **Content key filter**: Replaced broad `!k.includes('url')` with explicit `excludeKeys` set in image prompt context
- **Offscreen renderers**: Made lazy — only mounted during ZIP download, not on idle editor load
- **System template UUID sentinel**: Replaced `publisher_id: 'system'` string with valid UUID `00000000-0000-0000-0000-000000000000`

## Why This Works

The `serviceClient` bypasses RLS by design — it's needed for cross-table joins and admin operations. Without an explicit `publisher_id` filter, ANY user's templates are accessible. Adding the filter restores the ownership boundary that RLS would normally enforce.

The shared resolver eliminates the root cause: duplicated logic that diverged. The original `content/route.ts` had the correct pattern, but when new routes were added during the carousel redesign, the ownership filter was omitted. A single resolver makes this impossible.

The batch queries replace per-template sequential lookups with two `.in()` queries per table, reducing DB round-trips from O(n×tiers) to O(tiers).

## Prevention

1. **Rule: Always filter by `publisher_id` when using `serviceClient` on user-owned tables.** Treat every `serviceClient` query as if RLS doesn't exist — because it doesn't.

2. **Rule: Don't duplicate DB query logic across routes.** Extract shared resolvers so ownership checks can't be forgotten in one copy. The `resolveTemplates()` utility in `src/lib/figma/template-resolver.ts` is the canonical example.

3. **Pattern: When code review finds the correct pattern in one file but not others, grep for ALL instances of the same query pattern.** Search for the table name + missing filter across the codebase.

4. **CLAUDE.md gotcha**: The existing rule "RLS bypass: `createServiceClient()` from `/src/lib/supabase/server.ts`" should be strengthened to emphasize that serviceClient queries MUST include ownership filters on user-scoped tables.

## Related Issues

- [PR #167](https://github.com/andreteow/a47-newsroom-platform-andre/pull/167) — feat(carousel): custom template support + editor redesign
- [PR #168](https://github.com/andreteow/a47-newsroom-platform-andre/pull/168) — refactor: shared template resolver + race condition fix
- `docs/solutions/code-review/figma-templates-pr147-review-fixes.md` — earlier Figma template review (PR #147/#151), different findings but same module
- `docs/solutions/security-issues/ssrf-redirect-bypass-proxy-video-allowlist.md` — related SSRF pattern in video proxy
