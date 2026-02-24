---
title: "feat: Library Page Overhaul — Filters, Analytics, Thumbnails"
type: feat
status: completed
date: 2026-02-24
deepened: 2026-02-24
origin: docs/brainstorms/2026-02-24-library-page-overhaul-brainstorm.md
---

# Library Page Overhaul — Filters, Analytics, Thumbnails

## Enhancement Summary

**Deepened on:** February 24, 2026
**Research agents used:** TypeScript reviewer, Performance oracle, Security sentinel, Pattern recognition, Architecture strategist, Code simplicity reviewer, Frontend races reviewer, Best practices researcher, Learnings researcher, Context7 Recharts docs

### Key Improvements from Deepening
1. **Type safety**: Define `LibraryRun` interface to eliminate all `as any` casts (TypeScript reviewer)
2. **JSONB payload optimization**: Select only thumbnail URLs, not full JSONB blobs with AI prompts (Performance oracle — 25x payload reduction)
3. **Race condition fix**: Add AbortController to data fetching, fix filter+pagination race (Frontend races reviewer)
4. **Simplified filter**: Flatten to single Format dropdown instead of cascading category→spec (Simplicity reviewer)
5. **Extract LibraryFilterBar**: Page will exceed 550 lines — extract from the start (Pattern recognition + Architecture)
6. **Mobile filters**: Bottom Sheet pattern on mobile using existing `Sheet` component (Best practices researcher)
7. **Image priority for first row**: Add `priority` prop to first 3 card images for LCP (Performance oracle)
8. **Cascading filter auto-clear**: When format changes, auto-clear stale dependent filter (Architecture strategist)

### New Considerations Discovered
- JSONB columns `infographic_image` and `hero_image` average 5KB and 1.2KB per row (contain full AI prompts) — must not send to client raw
- `handleUnsave` has a double-click race (single ID guard, not Set-based)
- `duration-700` hover transition is too slow — reduce to `duration-200`
- Recharts can be bundled in a single barrel file instead of 3 separate lazy-loaded files

---

## Overview

Overhaul the My Library page (`/dashboard/library`) to serve as the single home for all generated content. Four improvements: smart format/lens filters on the Generated tab, a new Analytics tab with Recharts charts, content thumbnail previews on cards, and consolidation of the duplicate History list page into Library.

## Problem Statement / Motivation

The Library page currently has only text search (title matching) with no way to filter by format type or lens. Generated content cards are text-only with no visual previews — users can't visually scan their content. There are zero analytics anywhere in the app despite rich data in `runs`, `format_specs`, and `lens_versions`. The standalone History list page (`/dashboard/history`) duplicates the Generated tab and is orphaned from sidebar navigation.

## Proposed Solution

(see brainstorm: `docs/brainstorms/2026-02-24-library-page-overhaul-brainstorm.md`)

### Key Decisions Carried Forward from Brainstorm

| Decision | Choice |
|----------|--------|
| Consolidate History into Library | Yes — remove list page, keep detail page |
| Filters | Format (single flat dropdown) + House Lens (minimal) |
| Sorting | Newest first only |
| Analytics | Simple tab with 3-4 Recharts chart cards |
| Card thumbnails | Visual previews (infographic → carousel → hero → article image → icon) |
| View modes | Grid only |
| Chart library | Recharts |

### Revisions from Deepening

| Original Decision | Revised Decision | Rationale |
|---|---|---|
| Two cascading format dropdowns (category + spec) | Single flat Format dropdown | Only ~10 active specs — flat list is simpler, eliminates bidirectional sync logic (Simplicity reviewer) |
| `getCardThumbnail` utility in separate file with interface | Inline function returning `string \| null` | The `CardThumbnail.type` field is never consumed; only the URL matters (Simplicity reviewer) |
| Filter bar inline or extracted conditionally | Extract `LibraryFilterBar` from the start | Page already 437 lines, will exceed 550+ with changes (Pattern recognition + Architecture) |
| All `as any` casts on Supabase joins | Define `LibraryRun` typed interface | Eliminates all `as any`, catches null access bugs at compile time (TypeScript reviewer) |
| Fetch full JSONB columns | Create DB view for thumbnail URLs only | `infographic_image` avg 5KB/row with full AI prompts — 25x payload reduction (Performance oracle) |

---

## Implementation Phases

### Phase 0: Type Definitions

Define typed interfaces before any other work.

#### 0.1 Create LibraryRun interface

**File**: `src/types/library.ts` (new)

```typescript
import type { HeroImageMetadata } from './database'

/** Content output row as selected by the Library query */
export interface LibraryContentOutput {
  id: string
  status: string | null
  hero_image_url: string | null       // extracted from JSONB
  hero_image_status: string | null    // extracted from JSONB
  infographic_image_url: string | null // extracted from JSONB
  first_carousel_image_url: string | null // extracted from JSONB
  video_url: string | null
  video_status: 'processing' | 'completed' | 'failed' | null
  is_current: boolean
}

/** News join as selected by the Library query */
export interface LibraryArticle {
  news_id: string
  title: string
  category: string | null
  image_scrape_url: string | null
}

/** Format spec join */
export interface LibraryFormatSpec {
  id: string
  spec_name: string
  format: 'video' | 'audio' | 'text' | 'graphic'
}

/** Lens join (nested through lens_versions) */
export interface LibraryLens {
  id: string
  name: string
}

export interface LibraryLensVersion {
  id: string
  lenses: LibraryLens | null
}

/** Complete type for a run row */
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

This eliminates every `as any` cast in the Library page. The content output fields use extracted scalar values (not raw JSONB) to match the DB view from Phase 1.1.

### Research Insights (TypeScript)

- Use `FormatSpec['format']` union type for the format filter state instead of `string | null` — catches typos at compile time
- Define explicit props interfaces for all extracted components (`LibraryFilterBar`, `LibraryAnalytics`)
- Pass pre-computed data shapes to chart components (e.g., `FormatBreakdownEntry[]`) instead of raw `LibraryRun[]`

#### 0.2 Add hero_image to canonical ContentOutput interface

**File**: `src/types/database.ts`

Add the missing `hero_image` field:

```typescript
export interface ContentOutput {
  // ... existing fields ...
  hero_image?: HeroImageMetadata | null  // ADD THIS
}
```

---

### Phase 1: Data Layer & Consolidation

Expand the Supabase query, consolidate pages, fix all references.

#### 1.1 Create DB view for thumbnail extraction

**Migration**: Create a Postgres view that extracts only thumbnail URLs from JSONB columns.

```sql
CREATE OR REPLACE VIEW content_output_thumbnails AS
SELECT
  id,
  run_id,
  status,
  is_current,
  hero_image->>'image_url' AS hero_image_url,
  hero_image->>'status' AS hero_image_status,
  infographic_image->>'image_url' AS infographic_image_url,
  generated_image_urls->>0 AS first_carousel_image_url,
  video_url,
  video_status
FROM content_outputs;
```

### Research Insights (Performance)

**Why this matters**: The raw JSONB columns are bloated with non-thumbnail data:
- `infographic_image`: avg **4,941 bytes/row** (contains full AI design prompt)
- `hero_image`: avg **1,211 bytes/row** (contains full editorial illustration prompt)
- Raw query payload: **222.7 KB** for 413 rows (25.6x larger than current)
- With view: **~50-60 KB** (only URLs + status flags)
- At 5,000 runs without view: **~3.5 MB** payload — unacceptable

**If the DB view is not feasible** (e.g., view permissions with RLS), alternatively select the raw columns and extract client-side — but document this as tech debt.

#### 1.2 Expand the Library runs query

**File**: `src/app/dashboard/library/page.tsx:68-102`

Query the view instead of the table (if view created), or expand the content_outputs join:

```typescript
content_outputs!content_outputs_run_id_fkey (
  id,
  status,
  hero_image,
  infographic_image,
  generated_image_urls,
  video_url,
  video_status,
  is_current
)
```

Add `image_scrape_url` to the `news` join:

```typescript
news!runs_news_id_fkey (
  news_id,
  title,
  category,
  image_scrape_url
)
```

**Important**: Pick the content output where `is_current === true` (or fallback to first item).

#### 1.3 Add AbortController to data fetching

### Research Insights (Race Conditions)

**Critical race**: The current `useEffect` has no cleanup. If the component remounts (Turbo navigation, fast tab switching), two concurrent fetches race to call `setRuns`. The second response wins regardless of correctness. This is amplified by the overhaul — stale `runs` means stale filter options and stale thumbnails.

```typescript
useEffect(() => {
  const controller = new AbortController()
  let canceled = false

  const fetchData = async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || canceled) {
      setLoading(false)
      return
    }

    const [runsResult, savedResult] = await Promise.allSettled([
      supabase
        .from('runs')
        .select(`...`)
        .eq('publisher_id', user.id)
        .eq('status', 'completed')
        .not('content_outputs', 'is', null)
        .order('created_at', { ascending: false })
        .abortSignal(controller.signal),
      fetch('/api/saved-articles', { signal: controller.signal })
        .then(r => r.ok ? r.json() : [])
    ])

    if (canceled) return

    if (runsResult.status === 'fulfilled' && runsResult.value.data) {
      setRuns(runsResult.value.data)
    }
    if (savedResult.status === 'fulfilled' && Array.isArray(savedResult.value)) {
      setSavedArticles(savedResult.value)
    }
    setLoading(false)
  }

  fetchData()
  return () => { canceled = true; controller.abort() }
}, [])
```

**Also use `Promise.allSettled`** instead of `Promise.all` — if saved-articles 500s, the runs data still loads (partial success > total failure).

#### 1.4 Replace History list page with redirect

**File**: `src/app/dashboard/history/page.tsx`

```typescript
import { redirect } from 'next/navigation'

export default async function HistoryPage() {
  redirect('/dashboard/library')
}
```

### Research Insights (Architecture)

- Redirect is correct over deletion because the detail page at `/dashboard/history/[id]` still exists — a 404 at the parent while children work is confusing
- Use `async` to make it explicitly a Server Component (matches the original file's pattern)
- Generates HTTP 307 before any HTML is sent — zero client-side overhead

#### 1.5 Update History detail page back links

**File**: `src/app/dashboard/history/[id]/page.tsx`

- Line 150: `href="/dashboard/history"` → `href="/dashboard/library"`, text → "Back to Library"
- Line 664: `href="/dashboard/history"` → `href="/dashboard/library"`, text → "Back to Library"

#### 1.6 Update DashboardHeader PAGE_TITLES

**File**: `src/components/dashboard/DashboardHeader.tsx:24-35`

```typescript
'/dashboard/history': 'Content Detail',
```

#### 1.7 Fix background job poller deep link

**File**: `src/hooks/useBackgroundJobPoller.ts:65`

```typescript
// Before: navigates to Library with unused query param
onClick: () => router.push(`/dashboard/library?run=${row.run_id}`)
// After: navigates directly to the detail page
onClick: () => router.push(`/dashboard/history/${row.run_id}`)
```

---

### Phase 2: Filter Bar

Add format and House Lens filters to the Generated tab.

#### 2.1 Add filter state

**File**: `src/app/dashboard/library/page.tsx`

Two filter states (simplified from the original 3 — cascading format category removed):

```typescript
import type { LibraryRun, LibraryFormatSpec } from '@/types/library'

type FormatCategoryFilter = LibraryFormatSpec['format'] | null

const [selectedFormat, setSelectedFormat] = useState<string | null>(null)
const [selectedLens, setSelectedLens] = useState<string | null>(null)
```

Extract filter options from loaded data:

```typescript
// Format specs: derive from user's completed runs
const formatSpecs = useMemo(() => {
  const unique = new Map<string, LibraryFormatSpec>()
  runs.forEach(r => {
    const f = r.format_specs
    if (f) unique.set(f.spec_name, f)
  })
  return Array.from(unique.values()).sort((a, b) => a.spec_name.localeCompare(b.spec_name))
}, [runs])

// Lenses: derive from user's runs (scoped, covers active + historically-used)
const lenses = useMemo(() => {
  const lensMap = new Map<string, string>()
  runs.forEach(r => {
    const lens = r.lens_versions?.lenses
    if (lens?.id && lens?.name) lensMap.set(lens.id, lens.name)
  })
  return Array.from(lensMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}, [runs])
```

### Research Insights (Simplicity)

**Why single flat Format dropdown**: There are only ~10 active format specs used across runs. A flat list is immediately scannable. The cascading category→spec pattern requires bidirectional sync logic, a `formatCategories` useMemo, and the `formatSpecs` dependency on `selectedFormatCategory` — all eliminated. If users need category context, prefix option labels: "Graphic — Carousel 5".

#### 2.2 Update filteredRuns with pagination reset via effect

**File**: `src/app/dashboard/library/page.tsx`

```typescript
const filteredRuns = useMemo(() => {
  return runs.filter(run => {
    const article = run.news
    const format = run.format_specs
    const lens = run.lens_versions?.lenses

    if (runSearch && !article?.title?.toLowerCase().includes(runSearch.toLowerCase())) return false
    if (selectedFormat && format?.spec_name !== selectedFormat) return false
    if (selectedLens && lens?.id !== selectedLens) return false

    return true
  })
}, [runs, runSearch, selectedFormat, selectedLens])
```

### Research Insights (Race Conditions)

**Pagination reset race**: If a filter change and "Load More" click happen simultaneously, the order of `setRunVisibleCount` calls is unpredictable. Fix by deriving the reset from an effect:

```typescript
const filterFingerprint = `${selectedFormat}|${selectedLens}|${runSearch}`

useEffect(() => {
  setRunVisibleCount(ITEMS_PER_PAGE)
}, [filterFingerprint])
```

This runs once after the render with new filter state, regardless of how many filter changes batch in a single frame. The "Load More" handler remains a simple `setRunVisibleCount(prev => prev + ITEMS_PER_PAGE)`.

#### 2.3 Extract LibraryFilterBar component

**File**: `src/components/library/LibraryFilterBar.tsx` (new)

### Research Insights (Pattern Recognition + Architecture)

The Library page is already 437 lines. Adding filters, thumbnails, and analytics tab pushes it past 550+. **Extract from the start — not conditional.**

```typescript
'use client'

import type { LibraryFormatSpec } from '@/types/library'
// ... imports

interface LibraryFilterBarProps {
  search: string
  onSearchChange: (value: string) => void
  formatSpecs: LibraryFormatSpec[]
  selectedFormat: string | null
  onFormatChange: (value: string | null) => void
  lenses: { id: string; name: string }[]
  selectedLens: string | null
  onLensChange: (value: string | null) => void
  filteredCount: number
  totalCount: number
  onClear: () => void
}
```

**Desktop layout**: Horizontal row with search input + 2 Select dropdowns + count + clear button.

```
[ Search input...........................] [X of Y pieces]
[ Format ▾ ]  [ House Lens ▾ ]  Clear all
```

**Mobile layout**: Search always visible. Dropdowns collapse into a bottom Sheet.

### Research Insights (Best Practices)

- Use shadcn `Select` (already installed) — `Popover+Command` is overkill for <20 options per dropdown
- Use the existing shadcn `Sheet` component (already installed) for mobile filter drawer
- Active filter chips as removable `Badge` components below the filter row
- `"all"` value pattern (not nullable) for Select — cleaner than `null` state mapping

```tsx
{/* Mobile: Sheet trigger */}
<div className="md:hidden">
  <Sheet>
    <SheetTrigger asChild>
      <Button variant="outline" size="sm" className="gap-2">
        <SlidersHorizontal className="w-4 h-4" />
        Filters
        {activeCount > 0 && (
          <Badge variant="default" className="h-5 w-5 p-0 flex items-center justify-center text-[10px]">
            {activeCount}
          </Badge>
        )}
      </Button>
    </SheetTrigger>
    <SheetContent side="bottom" className="h-auto max-h-[70vh]">
      {/* Stacked full-width Select dropdowns + Clear/Apply buttons */}
    </SheetContent>
  </Sheet>
</div>
```

#### 2.4 Two distinct empty states

```tsx
// Case 1: Filters active but zero results
if (runs.length > 0 && filteredRuns.length === 0) {
  // Show "No results match your filters" with Search icon + "Clear filters" button
}

// Case 2: No content exists at all
if (runs.length === 0) {
  // Show "No completed content yet" with Clock icon + "Create Content" button
}
```

### Research Insights (UX Best Practices)

- **Different icons** for each: `Search` for "no matches", `Clock` for "nothing exists"
- **Different CTAs**: "Clear all filters" vs "Create Content"
- Show the ratio: "0 of 47 pieces match your filters" — user knows content exists
- When no content exists, hide the filter bar entirely

---

### Phase 3: Content Thumbnails

Add visual previews to Generated tab cards.

#### 3.1 Inline thumbnail resolver

Instead of a separate file, define at the top of `library/page.tsx`:

```typescript
function getCardThumbnailUrl(
  co: LibraryContentOutput | null,
  articleImageUrl?: string | null
): string | null {
  if (!co) return articleImageUrl ?? null
  if (co.infographic_image_url) return co.infographic_image_url
  if (co.first_carousel_image_url) return co.first_carousel_image_url
  if (co.hero_image_status === 'completed' && co.hero_image_url) return co.hero_image_url
  return articleImageUrl ?? null
}
```

### Research Insights (Simplicity + TypeScript)

- Returns `string | null` — the `CardThumbnail.type` field was never consumed by any rendering logic
- The `formatCategory` parameter was only used for fallback icon selection, which is already handled separately in JSX
- Uses typed `LibraryContentOutput` — compiler enforces all field access
- `hero_image_status === 'completed'` check prevents showing broken images for in-progress hero generation

#### 3.2 Update card rendering with thumbnail area

**File**: `src/app/dashboard/library/page.tsx`

```tsx
{visibleRuns.map((run, index) => {
  const article = run.news
  const lens = run.lens_versions?.lenses
  const format = run.format_specs
  const currentOutput = run.content_outputs.find(co => co.is_current)
    ?? run.content_outputs[0]
    ?? null
  const thumbnailUrl = getCardThumbnailUrl(currentOutput, article?.image_scrape_url)

  return (
    <Link
      key={run.id}
      href={`/dashboard/history/${run.id}`}
      className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-300"
    >
      {/* Thumbnail area */}
      <div className="relative aspect-video bg-muted overflow-hidden">
        {thumbnailUrl ? (
          <Image
            src={thumbnailUrl}
            alt=""
            fill
            priority={index < 3}
            className="object-cover group-hover:scale-105 transition-transform duration-200"
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            {/* Format-specific icon: Mic / FileText / Image / Video */}
          </div>
        )}
        <div className="absolute top-2 left-2">
          <Badge variant="secondary" className="bg-card/90 backdrop-blur-sm text-[10px]">
            {format?.spec_name ?? 'Unknown'}
          </Badge>
        </div>
      </div>

      {/* Metadata section */}
      <div className="p-4 flex-1 flex flex-col gap-3">
        {/* ... existing card content ... */}
      </div>

      {/* Footer */}
      <div className="px-4 py-3 bg-muted/50 border-t ...">
        {/* ... existing footer ... */}
      </div>
    </Link>
  )
})}
```

### Research Insights (Performance)

- **`priority={index < 3}`**: First row of 3 images gets `priority` prop — preloads LCP candidates, saving 200-500ms
- **`duration-200`** (not `duration-700`): 700ms is far too slow for a hover micro-interaction. The image is still zooming when the user has already clicked and navigated. `duration-200` provides smooth feedback without drag. Fix the existing Saved tab cards too.
- **`next/image` with `fill` + `sizes`**: Already handles lazy loading, srcset generation, and WebP optimization. No additional image loading logic needed.
- **No `onLoad` tracking**: Do not add JavaScript-driven loading state to individual card images. The `bg-muted` background IS the loading state. CSS handles the rest.

### Research Insights (Data Coverage)

Without `image_scrape_url` fallback, 32 of 33 text-format cards and all 40 audio-format cards would show only icon placeholders. With the fallback, 96% of article images are available from `image_scrape_url`.

---

### Phase 4: Analytics Tab

Add a third "Analytics" tab with Recharts visualizations.

#### 4.1 Install Recharts

```bash
npm install recharts
```

#### 4.2 Add Analytics tab trigger

**File**: `src/app/dashboard/library/page.tsx`

Update TabsList from 2-column to 3-column:

```tsx
<TabsList className="bg-card p-1 rounded-lg border grid grid-cols-3 w-full max-w-md">
  <TabsTrigger value="generated" ...>Generated <Badge>...</Badge></TabsTrigger>
  <TabsTrigger value="saved" ...>Saved <Badge>...</Badge></TabsTrigger>
  <TabsTrigger value="analytics" ...>Analytics</TabsTrigger>
</TabsList>
```

Update initialTab to handle `?tab=analytics`:

```typescript
const tabParam = searchParams.get('tab')
const initialTab = tabParam === 'saved' ? 'saved' : tabParam === 'analytics' ? 'analytics' : 'generated'
```

#### 4.3 Create LibraryAnalytics component

**File**: `src/components/library/LibraryAnalytics.tsx` (new, `'use client'`)

### Research Insights (Simplicity + Architecture)

**All charts in one file**: Instead of 3 separate chart files + a `charts/` directory + `React.lazy()` boilerplate, put the stat cards and all 3 chart sections directly in `LibraryAnalytics.tsx`. This saves 3 files and ~30 lines of lazy/Suspense boilerplate.

**Why drop `React.lazy()` for charts**: The Library page is already `'use client'`. Recharts tree-shakes to the specific components used (~80KB, not the full 250KB cited earlier). The analytics tab is explicitly clicked by the user, so the ~80KB is loaded as part of the natural page chunk. The Suspense fallback would cause a flash of skeleton content that is arguably worse UX than simply including the charts.

**If bundle size is a concern after implementation**: Check the bundle analyzer. If Recharts exceeds 100KB tree-shaken, introduce lazy loading then.

```typescript
'use client'

import { useMemo } from 'react'
import type { LibraryRun } from '@/types/library'
import {
  PieChart, Pie, Cell, Legend, Tooltip,
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  BarChart, Bar,
  ResponsiveContainer
} from 'recharts'

interface LibraryAnalyticsProps {
  runs: LibraryRun[]
}
```

**Props**: Receives `runs` from parent. Analytics computed from same data — zero extra Supabase queries. Analytics do NOT respect Generated tab filters (aggregate overview).

#### 4.4 Summary stats row

Four stat cards:

| Stat | Computation |
|------|-------------|
| Total Generations | `runs.length` |
| Most Used Format | Mode of `runs.map(r => r.format_specs?.spec_name).filter(Boolean)` |
| Most Used Lens | Mode of `runs.map(r => r.lens_versions?.lenses?.name).filter(Boolean)` |
| This Month | Count where `created_at` is in current calendar month |

Layout: `grid grid-cols-2 lg:grid-cols-4 gap-4`

### Research Insights (TypeScript)

With `LibraryRun` types, the compiler forces null checks on `format_specs` and `lens_versions.lenses` — preventing silent `undefined` values in mode computation.

#### 4.5 Chart sections

**1. Format Breakdown** (Donut chart)

```tsx
const FORMAT_COLORS: Record<string, string> = {
  video: '#FF3C51',    // primary red
  audio: '#12122E',    // secondary navy
  text: '#727378',     // muted-foreground
  graphic: '#3B82F6',  // blue accent
}

const formatData = useMemo(() => {
  const counts = new Map<string, number>()
  runs.forEach(r => {
    const f = r.format_specs?.format
    if (f) counts.set(f, (counts.get(f) ?? 0) + 1)
  })
  return Array.from(counts.entries()).map(([name, value]) => ({ name, value }))
}, [runs])

<ResponsiveContainer width="100%" height={280}>
  <PieChart>
    <Pie data={formatData} cx="50%" cy="50%" innerRadius={60} outerRadius={90}
      paddingAngle={3} dataKey="value"
      label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}>
      {formatData.map((entry) => (
        <Cell key={entry.name} fill={FORMAT_COLORS[entry.name] ?? '#9CA3AF'} />
      ))}
    </Pie>
    <Tooltip />
    <Legend />
  </PieChart>
</ResponsiveContainer>
```

**2. Generation Over Time** (Area chart)
- Group runs by week over last 90 days (expand to all-time if < 90 days of data)
- X-axis: week label (e.g., "Feb 3"), Y-axis: run count
- Use `monotone` curve type for smooth line

**3. Top Lenses Used** (Horizontal bar chart)
- Group by lens name, sort descending, take top 5
- `layout="vertical"` on `BarChart`
- Single `Bar` with primary red fill

**Styling**: `ResponsiveContainer` handles resizing. Consistent padding via `margin={{ top: 10, right: 20, bottom: 10, left: 20 }}`.

**Empty state**: When `runs.length === 0`, show "No content generated yet" with CTA.

**Accessibility**: Each chart container gets `role="img"` and `aria-label`.

### Research Insights (Recharts / Context7)

From Recharts v3 documentation:
- Always wrap charts in `<ResponsiveContainer width="100%" height={N}>` — never set width/height on the chart itself
- Use `Cell` component to map custom colors per data entry on PieChart
- `innerRadius` on `Pie` creates donut style
- `paddingAngle={3-5}` creates visual separation between pie segments
- `label` prop on `Pie` accepts a render function for custom label formatting

---

## Technical Considerations

### Performance
- **JSONB payload optimization**: DB view extracts only URLs (~50KB vs ~222KB raw)
- **No additional Supabase queries**: Analytics computed from already-fetched runs array
- **Thumbnail images**: `next/image` with `priority` on first 3, `sizes` for responsive optimization
- **Filter logic**: All client-side via `useMemo` — no server round-trips
- **Recharts**: Tree-shaken to ~80KB (specific components only), loaded with page chunk
- **Scale trigger**: When any user exceeds 500 runs, migrate to server-side pagination

### Race Condition Protections
- **AbortController** on `useEffect` data fetch with `canceled` flag
- **`Promise.allSettled`** instead of `Promise.all` for partial success handling
- **Filter fingerprint effect** for pagination reset (prevents filter+Load More race)
- **No `onLoad` tracking** on thumbnail images (CSS-only loading state)
- **Verify `TabsContent` does NOT use `forceMount`** (otherwise analytics render when hidden)

### Data Integrity
- **Lens scoping**: Filter options derived from user's own runs, preventing data leaks
- **Content output selection**: `is_current === true` version for thumbnails
- **Hero image status check**: Only use URL when `hero_image_status === 'completed'`
- **RLS**: All queries already scoped by `publisher_id = auth.uid()` — verified on `runs`, `content_outputs`, `lenses`, `lens_versions`

### Security
- **No critical vulnerabilities** introduced by this plan (Security sentinel)
- **Pre-existing concern**: `next.config.js` has `hostname: '**'` wildcard for `images.remotePatterns` — amplified by thumbnail expansion. Consider restricting to known domains (Supabase storage + major CDNs) in a follow-up
- **Client auth failure**: When `getUser()` returns null after middleware pass, redirect to `/auth/login` instead of silent return

### Design System Compliance
- Card radius: `rounded-[4px]` (per Dashboard/Library convention)
- Semantic tokens only: `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border`
- Fonts: `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body
- No hardcoded colors (no `bg-emerald-100`, `bg-violet-100`)
- shadcn components: Badge, Button, Input, Tabs, Select, Sheet
- `bg-card/90 backdrop-blur-sm` on badge overlays matches existing `DashboardArticleCard` and Saved tab patterns

### Next.js 16 Constraint
- Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components
- Library page is `'use client'` — Recharts imported directly (tree-shakes correctly)
- `React.lazy()` available as a fallback if bundle size exceeds expectations

---

## Acceptance Criteria

### Functional Requirements

- [x] Generated tab has 2 filter dropdowns: Format (flat list of spec names) and House Lens
- [x] Format filter shows only specs present in user's runs
- [x] Lens filter shows only lenses from user's completed runs (security: no other users' lenses)
- [x] All filters are AND-ed with existing text search
- [x] Filter changes reset pagination to first 9 items (via effect, not inline in setters)
- [x] "Clear filters" button appears when any filter is active
- [x] "No content matches your filters" empty state (distinct icon/CTA from "no content" state)
- [x] Generated tab cards show content thumbnail previews (16:9 aspect ratio)
- [x] Thumbnail priority: infographic → carousel first slide → hero image (completed) → article image → format icon
- [x] Analytics tab shows 4 summary stat cards + 3 chart cards (donut, area, horizontal bar)
- [x] Analytics tab works with zero data (empty state)
- [x] `/dashboard/history` redirects to `/dashboard/library`
- [x] History detail page links updated to "Back to Library" → `/dashboard/library`
- [x] Background job poller toast navigates directly to `/dashboard/history/{runId}`
- [x] `?tab=analytics` URL param pre-selects Analytics tab
- [x] Mobile: filters collapse into bottom Sheet with active count badge on trigger

### Non-Functional Requirements

- [x] `LibraryRun` typed interface — zero `as any` casts in library page
- [x] AbortController on data fetch with cleanup
- [x] First 3 card images have `priority` prop for LCP
- [x] All thumbnail images use `next/image` with `sizes`
- [x] Hover transition: `duration-200` (not `duration-700`)
- [x] Chart containers have `role="img"` with `aria-label`
- [x] `npm run build` passes without errors
- [x] No new Supabase queries for analytics

---

## Files Changed

| File | Change Type | Description |
|------|-------------|-------------|
| `src/types/library.ts` | New file | `LibraryRun` + related typed interfaces |
| `src/types/database.ts` | Minor edit | Add `hero_image` to `ContentOutput` interface |
| `src/app/dashboard/library/page.tsx` | Major edit | Typed state, AbortController, expanded query, thumbnail cards, 3-tab layout |
| `src/components/library/LibraryFilterBar.tsx` | New file | Extracted filter bar with desktop dropdowns + mobile Sheet |
| `src/components/library/LibraryAnalytics.tsx` | New file | Analytics tab: stat cards + 3 inline chart sections |
| `src/app/dashboard/history/page.tsx` | Replace | Full rewrite → `redirect('/dashboard/library')` |
| `src/app/dashboard/history/[id]/page.tsx` | Minor edit | Update 2 back links (lines 150, 664) |
| `src/hooks/useBackgroundJobPoller.ts` | Minor edit | Update deep link (line 65) |
| `src/components/dashboard/DashboardHeader.tsx` | Minor edit | Add `/dashboard/history` to PAGE_TITLES |
| `package.json` | Minor edit | Add `recharts` dependency |
| Migration (optional) | New | `content_output_thumbnails` DB view |

---

## Edge Cases to Handle

| Edge Case | Expected Behavior |
|---|---|
| User with 0 completed runs | Hide filter bar, show "No content yet" with Create CTA. Analytics shows empty state. |
| User with runs but all filtered out | Show "No results match your filters" with Clear button. Show "0 of N pieces". |
| Content output with `is_current = false` only | Fall through to first content output (shouldn't happen, but defensive). |
| Hero image with `status = 'generating'` | Skip in thumbnail chain — do not show broken image. |
| Deleted lens used in historical run | Lens appears in filter dropdown (derived from runs data). Cards display deleted lens name. |
| Inactive format spec used historically | Format appears in filter dropdown (derived from runs data). |
| Very long lens name (50+ chars) | `Select` dropdown handles overflow. Truncate with `truncate` class on SelectItem if needed. |
| Network error on initial fetch | `Promise.allSettled` gives partial data. Show whatever loaded. |
| Tab URL param with invalid value | Falls through to `'generated'` default. |

---

## Sources & References

### Origin

- **Brainstorm document**: [docs/brainstorms/2026-02-24-library-page-overhaul-brainstorm.md](docs/brainstorms/2026-02-24-library-page-overhaul-brainstorm.md) — Key decisions: minimal filters (format + lens only), simple Recharts analytics, grid-only with thumbnails, consolidate History into Library.

### Internal References

- Dashboard filter pattern: `src/app/dashboard/page.tsx:60-120`
- Saved tab thumbnail pattern: `src/app/dashboard/library/page.tsx:358-366`
- Content output priority chain: `src/components/history/FinalContentDisplay.tsx:115-463`
- Format categories: `src/components/wizard/Step3SelectFormat.tsx:36-69`
- Background job poller: `src/hooks/useBackgroundJobPoller.ts:63-67`
- DashboardArticleCard (card pattern reference): `src/components/dashboard/DashboardArticleCard.tsx`

### Learnings Applied

- Next.js 16 constraint: No `next/dynamic` with `ssr: false` in Server Components (`docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md`)
- Progressive disclosure: design cards as 2-second scanning surfaces (`docs/solutions/architecture-decisions/news-article-detail-page-ui-improvements.md`)
- Callback-based filter state, not Context (`docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`)
- Auth + ownership guards on all API routes (`docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`)
- Define TypeScript interfaces upfront to prevent `any` cascade (`docs/solutions/code-quality/wizard-component-refactoring-type-safety-duplication.md`)

### External Research

- Recharts v3 docs (Context7): `ResponsiveContainer`, `PieChart` with `Cell`, `AreaChart`, `BarChart` with `layout="vertical"`
- Filter UI best practices: inline Select dropdowns + active filter chips + mobile bottom Sheet pattern
- shadcn `Select` preferred over `Popover+Command` for <20 option dropdowns
