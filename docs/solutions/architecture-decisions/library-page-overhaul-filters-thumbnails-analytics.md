---
title: "Library Page Overhaul — Filters, Thumbnails, Analytics"
category: architecture-decisions
tags: [library, filters, thumbnails, recharts, analytics, type-safety, race-conditions, component-extraction, useEffect, AbortController]
module: Library
symptom: "Library page had text search only, no visual previews, zero analytics, duplicate History page"
root_cause: "Page was never expanded beyond initial MVP — lacked filtering, thumbnails, analytics, and proper typing"
date: 2026-02-24
---

# Library Page Overhaul — Filters, Thumbnails, Analytics

## Problem

The My Library page (`/dashboard/library`) had several compounding issues:

1. **No filtering** — Only text search (title matching). No way to filter by format or House Lens.
2. **No visual previews** — Generated tab cards were text-only despite rich image data (infographics, carousels, hero images) being available in `content_outputs`.
3. **Zero analytics** — No usage statistics anywhere in the app despite rich data in `runs`, `format_specs`, and `lens_versions` tables.
4. **Duplicate pages** — Standalone History list page (`/dashboard/history`) duplicated the Generated tab and was orphaned from sidebar navigation.
5. **Type unsafety** — Every Supabase join result cast to `any`, losing compile-time safety.
6. **Race conditions** — No AbortController on `useEffect` data fetch; single-ID unsave guard allowed double-click.
7. **Slow hover** — `duration-700` transition too slow for micro-interactions.

## Root Cause

The Library page was built as an MVP and never expanded. Content generation had grown significantly (thumbnails, hero images, multiple format types, analytics-worthy data) but the page still only displayed basic text metadata.

## Solution

### Files Changed

| File | Change |
|------|--------|
| `src/types/library.ts` | **New** — `LibraryRun` interface hierarchy |
| `src/types/database.ts` | Added `hero_image` field to `ContentOutput` |
| `src/app/dashboard/library/page.tsx` | **Major rewrite** — typed state, AbortController, filters, thumbnails, 3-tab layout |
| `src/components/library/LibraryFilterBar.tsx` | **New** — extracted filter bar, desktop dropdowns + mobile Sheet |
| `src/components/library/LibraryAnalytics.tsx` | **New** — Recharts analytics tab |
| `src/app/dashboard/history/page.tsx` | Replaced with `redirect('/dashboard/library')` |
| `src/app/dashboard/history/[id]/page.tsx` | Updated back links to Library |
| `src/hooks/useBackgroundJobPoller.ts` | Toast navigates to detail page directly |
| `src/components/dashboard/DashboardHeader.tsx` | Added `/dashboard/history` to PAGE_TITLES |
| `package.json` | Added `recharts` dependency |

### Key Patterns

#### 1. Type Safety — LibraryRun Interface

Define typed interfaces for all Supabase join results to eliminate `as any`:

```typescript
// src/types/library.ts
export interface LibraryContentOutput {
  id: string
  status: string | null
  is_current: boolean
  hero_image: { status: string; image_url?: string } | null
  infographic_image: { image_url: string } | null
  generated_image_urls: string[] | null
  video_url: string | null
  video_status: 'processing' | 'completed' | 'failed' | null
}

export interface LibraryRun {
  id: string
  status: string
  created_at: string
  completed_at: string | null
  automation_id: string | null
  news: LibraryArticle | null
  lens_versions: LibraryLensVersion | null
  format_specs: LibraryFormatSpec | null
  content_outputs: LibraryContentOutput[]
}
```

#### 2. Race-Safe Data Fetching

AbortController + canceled flag + Promise.allSettled:

```typescript
useEffect(() => {
  const controller = new AbortController()
  let canceled = false

  const fetchData = async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || canceled) { setLoading(false); return }

    const [runsResult, savedResult] = await Promise.allSettled([
      supabase.from('runs').select('...').abortSignal(controller.signal),
      fetch('/api/saved-articles', { signal: controller.signal }).then(r => r.ok ? r.json() : [])
    ])

    if (canceled) return
    if (runsResult.status === 'fulfilled' && runsResult.value.data) setRuns(runsResult.value.data)
    if (savedResult.status === 'fulfilled' && Array.isArray(savedResult.value)) setSavedArticles(savedResult.value)
    setLoading(false)
  }

  fetchData()
  return () => { canceled = true; controller.abort() }
}, [])
```

**Why `Promise.allSettled`**: If saved-articles 500s, the runs data still loads (partial success > total failure).

#### 3. Filter Fingerprint for Pagination Reset

Prevents simultaneous filter change and "Load More" from causing unpredictable pagination:

```typescript
const filterFingerprint = `${selectedFormat}|${selectedLens}|${runSearch}`
useEffect(() => {
  setRunVisibleCount(ITEMS_PER_PAGE)
}, [filterFingerprint])
```

This runs once after the render with new filter state, regardless of how many filter changes batch in a single frame.

#### 4. Thumbnail Priority Chain

Inline function resolving the best image for a card:

```typescript
function getCardThumbnailUrl(co: LibraryContentOutput | null, articleImageUrl?: string | null): string | null {
  if (!co) return articleImageUrl ?? null
  if (co.infographic_image?.image_url) return co.infographic_image.image_url
  if (co.generated_image_urls?.[0]) return co.generated_image_urls[0]
  if (co.hero_image?.status === 'completed' && co.hero_image?.image_url) return co.hero_image.image_url
  return articleImageUrl ?? null
}
```

Hero image requires `status === 'completed'` check to prevent showing broken images for in-progress generation.

#### 5. Component Extraction Threshold

The Library page was already 437 lines. Adding filters, thumbnails, and analytics would push it past 550+. Extracted from the start:
- `LibraryFilterBar` — Filter dropdowns + search + mobile Sheet
- `LibraryAnalytics` — All charts in one file (no separate chart files)

#### 6. Set-Based Concurrent Guard

Changed unsave guard from single ID to Set to prevent double-click race:

```typescript
const [unsavingIds, setUnsavingIds] = useState<Set<string>>(new Set())
// Add: setUnsavingIds(prev => new Set(prev).add(id))
// Remove: setUnsavingIds(prev => { const next = new Set(prev); next.delete(id); return next })
```

## Prevention Strategies

### For Future Dashboard Pages

1. **Type all Supabase joins upfront** — Create a types file per page. Never use `as any` on join results.
2. **Always add AbortController to useEffect data fetches** — Use the pattern: controller + canceled flag + cleanup return.
3. **Use `Promise.allSettled`** for parallel fetches — Partial success is better than total failure.
4. **Extract components when page exceeds 300 lines** — Don't wait until it's unmanageable.
5. **Use Set for concurrent operation guards** — Single-ID state causes double-click races.
6. **Hover transitions: max 200ms** — 700ms is too slow for micro-interactions.
7. **Filter changes must reset pagination** — Use a filter fingerprint effect, not inline resets in setters.
8. **Derive filter options from data** — Extract unique values from loaded data via `useMemo`, not from separate API calls.

### Quick Checklist

- [ ] Types defined for all joined data (no `as any`)
- [ ] AbortController with cleanup in useEffect
- [ ] Promise.allSettled for parallel fetches
- [ ] Filter fingerprint effect for pagination reset
- [ ] Set-based guards for concurrent operations
- [ ] Components extracted at 300+ lines
- [ ] Hover transitions <= 200ms
- [ ] Two distinct empty states (no data vs no matches)

## Related Documentation

- `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md` — Callbacks > Context for component communication
- `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md` — Polling patterns with canceled flag
- `docs/solutions/code-quality/wizard-component-refactoring-type-safety-duplication.md` — Type safety and extraction signals
- `docs/solutions/security-issues/multi-agent-code-review-wizard-overhaul.md` — Stale closure fixes, AbortController patterns
- `docs/solutions/architecture-decisions/news-article-detail-page-ui-improvements.md` — Progressive disclosure card design
