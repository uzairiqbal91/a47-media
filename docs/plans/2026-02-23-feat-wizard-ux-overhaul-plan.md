---
title: "feat: Wizard Content Creation UX Overhaul"
type: feat
status: active
date: 2026-02-23
deepened: 2026-02-23
reviewed: 2026-02-23
origin: docs/brainstorms/2026-02-23-wizard-ux-overhaul-brainstorm.md
---

# Wizard Content Creation UX Overhaul

## Enhancement Summary

**Deepened on:** 2026-02-23
**Reviewed on:** 2026-02-23 (14 review agents, 14 findings filed as todos/025-038)
**Research agents used:** 10 research + 9 review (architecture strategist, performance oracle, frontend races reviewer, security sentinel, code simplicity reviewer, pattern recognition specialist, DHH reviewer, TypeScript reviewer, spec flow analyzer, learnings researcher, scroll-spy research, inline editing research, infinite scroll research, file download research)

### Key Improvements from Review

1. **Phase 0 added: Type the wizard system first.** Every reviewer flagged `any` usage as foundational debt. Create `src/types/wizard.ts` with `WizardData`, `WizardFormatSpec`, `Step1State` (discriminated union), and all step prop interfaces before touching any component.
2. **New files reduced from 6 to 3.** Merge `ArticleBrowsePanel` + `SearchResultsPanel` → `ArticleListView`. Eliminate `ArticleDetailPanel` (inline composition of existing `ArticleDetailClient`). Eliminate `FormatSubcategoryPanel` (~40 lines, inline in Step3). Keep `LensDetailView`, `src/lib/downloads.ts`, `src/types/wizard.ts`.
3. **Runtime bug fixed:** Plan used `.order('published_at')` — column is `date`. All existing queries use `.order('date')`.
4. **Status value mismatch fixed:** `Step6ReviewStoryboard` sets `'complete'`, dashboard queries `'completed'`. DB has both. Standardize on `'completed'` everywhere.
5. **Phase consolidation: 6 phases → 5 phases + Phase 0.** Phase 0 (typing) is new. Phases 1-5 cover orchestrator, Step 1, Step 2+3, Step 5, Step 6.
6. **Simplify-first approach:** Click-to-scroll before scroll-spy, Load More before infinite scroll, section-level editing before per-field, collapsible categories instead of left→right two-level format selection.
7. **`STEP_DOWNSTREAM_FIELDS` dependency map** added to orchestrator for explicit cascading clears.
8. **`RightPanelLayout` shared wrapper** for consistent padding, role/aria, animation boilerplate across all 9 right-panel components.
9. **Security: 5 API routes need auth** (not 3) — angles and images routes also lack `getUser()` + ownership checks.
10. **Security: `news` table RLS is overly permissive** — `qual: true` SELECT policy allows any authenticated user to read all news. Fix with explicit policy.
11. **Mobile strategy decided:** Desktop-only gate for content creation (10 lines). Mobile gets "Please use desktop for content creation" message.
12. **`beforeunload` warning** when `runId` exists — prevents accidental refresh data loss.

### Critical Pre-Implementation Requirements (Phase 0)

Before Phase 1 begins:
1. **[TYPES]** Create `src/types/wizard.ts` with all wizard interfaces (WizardData, WizardFormatSpec, Step1State discriminated union, step prop interfaces)
2. **[SECURITY]** Add `getUser()` + `.eq('publisher_id', user.id)` to ALL 5 `/api/runs/[id]/*` routes: `content/route.ts`, `storyboard/route.ts`, `content/refine/route.ts`, `angles/route.ts`, `content/images/route.ts`
3. **[SECURITY]** Add prototype pollution guards to `setDeep()` in `Step6ReviewStoryboard.tsx`
4. **[SECURITY]** Fix `news` table RLS policy (replace permissive `qual: true` with filtered policy)
5. **[BUG]** Fix run status mismatch: change `Step6ReviewStoryboard.tsx:455` from `'complete'` to `'completed'`, change `src/lib/automation/executor.ts:180` from `'complete'` to `'completed'`
6. **[BUG]** Fix right-panel key in `Step7GenerateContent.tsx`: change `step7-v${currentVersion}-${imagePollingState}` to `step7-v${currentVersion}` (prevents AnimatePresence remount during polling)
7. **[PERF]** Move Figma rendering out of generation critical path in `Step7GenerateContent.tsx` (set `isGenerating(false)` before Figma renders)
8. **[PATTERNS]** Normalize `onRightPanelUpdate` to required prop on ALL step interfaces (currently optional in Steps 1-3)

---

## Overview

Comprehensive UX overhaul of the 6-step content creation wizard, restructuring every step's left/right panel split to enforce a consistent mental model: **left = brief controls/navigation, right = rich detail/preview**. Changes include step reordering, format-dependent storyboard skipping, in-panel article browsing, two-level format selection, simplified controls, and auto-save with download-only output.

## Problem Statement / Motivation

The current wizard has accumulated UX inconsistencies over multiple iterations:

1. **Step 1 navigates away from the wizard** to browse articles, breaking the user's context
2. **Keyword search results render on the left panel**, crowding the control space instead of using the 60% right panel
3. **Format selection is a flat list** mixing all categories — overwhelming for users with 10+ format options
4. **Angle cards show too much text** on the left panel, duplicating the right panel detail view
5. **Storyboard step is shown for all formats** including graphics where templates already define structure
6. **Generate step has 4 action buttons** (Save, Copy, Create Another, Back) creating decision fatigue when the user just wants to download their content
7. **Step order (Format before Lens)** doesn't match editorial thinking — brand voice should inform format choice

Target users are social media managers and editors producing 5-10 pieces of content daily who need a fast, intuitive flow.

## Proposed Solution

Restructure all 6 wizard steps following a strict **left = control, right = content** pattern, reorder steps to match editorial workflow, skip unnecessary steps per format, and simplify the output step to download + done.

(see brainstorm: `docs/brainstorms/2026-02-23-wizard-ux-overhaul-brainstorm.md`)

## Technical Approach

### Architecture

The overhaul modifies the wizard orchestrator and all 6 step components while preserving the existing API routes, database schema, and right-panel callback pattern (`onRightPanelUpdate`).

**Key architectural changes:**
- Step order array change in `ContentWizard.tsx`
- Run record creation moves from `Step2SelectLens` to `Step3SelectFormat` (now Step 3)
- New `src/types/wizard.ts` with all wizard type definitions (Phase 0)
- New right-panel component: `LensDetailView` (follows `View` suffix convention)
- Existing `RecipeCard` component removed
- `ArticleListView` created by merging browse + search results into one component
- `StoryboardSectionView` refactored from paginated to continuous scroll
- Accordion header enhanced to show selection summaries
- New centralized download utility at `src/lib/downloads.ts`
- `STEP_DOWNSTREAM_FIELDS` dependency map for cascading clears
- `RightPanelLayout` shared wrapper component for all right-panel components

**Preserved architecture:**
- 40/60 split layout (fixed dimensions, no animated width)
- `onRightPanelUpdate(content, key)` callback pattern (normalized to **required** on all steps)
- `AnimatePresence` with `mode="wait"` for right panel transitions
- `React.memo` wrapping on all right panel components
- All API routes (`/api/runs/`, `/api/search/`, `/api/articles/`)
- Database schema (no migrations needed)

**Mobile strategy:** Desktop-only gate for content creation wizard.
```tsx
// ContentWizard.tsx — top of render
<div className="md:hidden flex flex-col items-center justify-center min-h-[60vh] p-8 text-center">
  <Monitor className="h-12 w-12 text-muted-foreground mb-4" />
  <h2 className="text-lg font-semibold">Desktop Required</h2>
  <p className="text-muted-foreground mt-2">Content creation works best on desktop. Please switch to a larger screen.</p>
</div>
```

**Critical architectural decisions from review:**

1. **Silent storyboard data handoff**: Do NOT rely on `wizardData.storyboard` after `updateWizardData()` — React state is async. Pass storyboard result as a local variable directly to `generateContent()`. (Architecture + Races review)

2. **Step 1 composite right panel**: Push a SINGLE `Step1RightPanel` component with a stable key that internally manages browse/detail/search sub-states using CSS `hidden` class — not separate components with different keys. This prevents `AnimatePresence` from destroying scroll position. (Architecture review)

3. **Click-to-scroll before scroll-spy**: Start with simple TOC click-to-scroll in storyboard. Add IntersectionObserver scroll-spy only if users request it. This avoids `useScrollSpy` hook, `scrollend` event handling, and programmatic-scroll suppression complexity entirely. (Simplicity review)

4. **`ArticleListView` as dumb component**: Data fetching stays in `Step1SelectArticle`; the panel receives `articles`, `isLoading`, `hasMore`, `onLoadMore` as props. This preserves the unidirectional data flow convention. Browse and search results share the same list component. (Pattern recognition + simplicity review)

5. **Back-navigation simplification**: Always clear downstream client state + clear `runId`. Let Step 3 create a fresh run. Eliminates the UPDATE-vs-INSERT branching entirely. Orphaned drafts are cheap. (Simplicity review — resolves todo #025 contradiction)

6. **`STEP_DOWNSTREAM_FIELDS` dependency map**: Explicit record of which wizard fields to clear when a step changes. Centralized in orchestrator, not scattered across steps. (Architecture review)
   ```typescript
   const STEP_DOWNSTREAM_FIELDS: Record<string, (keyof WizardData)[]> = {
     article: ['lens', 'format', 'angles', 'storyboard', 'content', 'runId'],
     lens:    ['format', 'angles', 'storyboard', 'content', 'runId'],
     format:  ['angles', 'storyboard', 'content', 'runId'],
     angles:  ['storyboard', 'content'],
     storyboard: ['content'],
   }
   ```

7. **`RightPanelLayout` shared wrapper**: All right-panel components wrap in a shared layout for consistent padding, ARIA, and animation boilerplate. (Architecture review)
   ```tsx
   export function RightPanelLayout({ label, children }: { label: string; children: React.ReactNode }) {
     return (
       <div className="p-6" role="region" aria-label={label}>
         <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
           {children}
         </motion.div>
       </div>
     )
   }
   ```

8. **`beforeunload` warning**: Add `window.addEventListener('beforeunload', handler)` when `wizardData.runId` exists to prevent accidental data loss on refresh. (Spec flow analyzer — todo #028)

### Implementation Phases

---

#### Phase 0: Type the Wizard System (Foundation of Foundations)

Create proper TypeScript types for the entire wizard, replacing all `any` usage. This must happen first because every subsequent phase depends on type-safe interfaces.

**0.1. Create `src/types/wizard.ts`**

```typescript
// src/types/wizard.ts

/** Format category (union, not string) */
export type FormatCategory = 'video' | 'audio' | 'text' | 'graphics'

/** Format spec from format_specs table */
export interface WizardFormatSpec {
  id: string
  format: FormatCategory
  spec_name: string
  spec_details?: {
    slide_count?: number
    max_words?: number
    duration_seconds?: number
    aspect_ratio?: string
  }
}

/** Step 1 state machine — discriminated union */
export type Step1State =
  | { view: 'tiles' }
  | { view: 'browsing' }
  | { view: 'searching'; query: string }
  | { view: 'processing'; url: string }
  | { view: 'detail'; articleId: string; returnTo: 'browsing' | 'searching' }
  | { view: 'selected'; article: WizardArticle }

/** Article from news table */
export interface WizardArticle {
  news_id: number
  title: string
  date: string
  source_type: 'editorial' | 'user_search'
  image_scrape_url?: string
  category?: string
  publisher_id?: string
}

/** Lens from house_lenses table */
export interface WizardLens {
  id: string
  name: string
  json_payload: Record<string, unknown>
  lens_versions: { id: string }[]
}

/** Angle from AI generation */
export interface WizardAngle {
  title: string
  thesis: string
  engagement_hook?: string
  is_recommended?: boolean
}

/** Core wizard state — replaces all `any` */
export interface WizardData {
  article: WizardArticle | null
  lens: WizardLens | null
  format: WizardFormatSpec | null
  videoType: string | null
  runId: string | null
  angles: WizardAngle[] | null
  selectedAngleIndex: number | null
  storyboard: Record<string, unknown> | null
  content: Record<string, unknown> | null
}

/** Shared props for all step components */
export interface WizardStepProps {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
  nextStep: () => void
}

/** Downstream fields to clear when a step changes */
export const STEP_DOWNSTREAM_FIELDS: Record<string, (keyof WizardData)[]> = {
  article: ['lens', 'format', 'angles', 'storyboard', 'content', 'runId'],
  lens:    ['format', 'angles', 'storyboard', 'content', 'runId'],
  format:  ['angles', 'storyboard', 'content', 'runId'],
  angles:  ['storyboard', 'content'],
  storyboard: ['content'],
}
```

**0.2. Apply types to `ContentWizard.tsx`**
- Import `WizardData`, `STEP_DOWNSTREAM_FIELDS` from `@/types/wizard`
- Replace `useState<any>({})` with `useState<WizardData>(initialWizardData)`
- Type `updateWizardData` parameter as `Partial<WizardData>`

**0.3. Apply types to each step component**
- Replace each step's inline `Props` interface with extension of `WizardStepProps`
- Add step-specific props where needed (e.g., `Step4Props extends WizardStepProps { formats: WizardFormatSpec[] }`)

**0.4. Create `RightPanelLayout` shared wrapper**

File: `src/components/wizard/right-panels/RightPanelLayout.tsx`

```tsx
'use client'
import React from 'react'
import { motion } from 'motion/react'
import { sectionCardStagger } from '@/lib/animations'

interface Props {
  label: string
  children: React.ReactNode
}

export function RightPanelLayout({ label, children }: Props) {
  return (
    <div className="p-6" role="region" aria-label={label}>
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
        {children}
      </motion.div>
    </div>
  )
}
```

**0.5. Normalize `onRightPanelUpdate` to required on all steps**
- Change `onRightPanelUpdate?:` to `onRightPanelUpdate:` in Step1Props, Step2Props, Step3Props
- Remove optional chaining (`?.`) on all `onRightPanelUpdate` calls

**0.6. Fix existing bugs (pre-implementation)**
- Fix `Step6ReviewStoryboard.tsx:455`: change `'complete'` to `'completed'`
- Fix `src/lib/automation/executor.ts:180`: change `'complete'` to `'completed'`
- Fix `Step7GenerateContent.tsx`: change right-panel key from `step7-v${currentVersion}-${imagePollingState}` to `step7-v${currentVersion}`
- Move Figma rendering out of generation try/finally block (set `isGenerating(false)` before Figma renders)
- Add `beforeunload` handler to `ContentWizard.tsx` when `wizardData.runId` exists

**Acceptance Criteria — Phase 0:**
- [x] `src/types/wizard.ts` exists with all interfaces
- [x] Zero `any` usage in wizard components for wizard data types
- [x] `onRightPanelUpdate` required on all 6 step interfaces
- [x] `RightPanelLayout` shared wrapper component exists
- [x] `STEP_DOWNSTREAM_FIELDS` defined and used in orchestrator
- [x] Run status mismatch fixed (`'completed'` everywhere)
- [x] Right-panel key no longer includes polling state
- [x] Figma rendering non-blocking
- [x] `beforeunload` warning active when runId exists
- [x] `npm run build` passes with no type errors

---

#### Phase 1: Orchestrator & Step Order (Foundation)

Restructure the wizard's core orchestration to support the new step order and format-dependent step skipping.

**1.1. Update step order in `ContentWizard.tsx`**

File: `src/components/wizard/ContentWizard.tsx`

- Change `ALL_STEPS` array order from `[article, format, lens, angles, storyboard, content]` to `[article, lens, format, angles, storyboard, content]`
- Update step descriptions:
  - `article`: "Select Source" / "Choose news to transform"
  - `lens`: "House Lens" / "Apply your brand voice"
  - `format`: "Select Format" / "Choose output format"
  - `angles`: "Story Angle" / "Pick story perspective"
  - `storyboard`: "Storyboard" / "Preview outline"
  - `content`: "Generate" / "Create final output"

**1.2. Expand format-dependent step skipping**

File: `src/components/wizard/ContentWizard.tsx`

- Rename `isTextFormat()` to `shouldSkipStoryboard()` (or similar)
- Expand logic: skip storyboard for BOTH text AND graphics formats
  ```typescript
  const shouldSkipStoryboard = (format: WizardFormatSpec | null) => {
    const f = format?.format?.toLowerCase()
    return f === 'text' || f === 'graphics'
  }
  ```
- The `useMemo` computing `steps` (line ~103-108) already filters based on this — just update the predicate

**1.3. Move run creation from Step 2 (Lens) to Step 3 (Format)**

File: `src/components/wizard/Step2SelectLens.tsx`

- Remove the run creation logic (lines 64-117) — Lens becomes purely client-side state
- Lens step only updates `wizardData.lens` and calls `nextStep()`
- Remove `userId` dependency for DB operations (keep for lens query filtering)

File: `src/components/wizard/Step3SelectFormat.tsx`

- Add run creation logic to `handleContinue()`:
  ```typescript
  const isCreatingRunRef = useRef(false) // prevent double-click

  const handleContinue = async () => {
    if (isCreatingRunRef.current) return
    isCreatingRunRef.current = true
    try {
      const { data: run, error } = await supabase.from('runs').insert({
        publisher_id: userId,
        lens_version_id: wizardData.lens?.lens_versions?.[0]?.id,
        format_spec_id: selectedFormat.id,
        news_id: wizardData.article?.news_id,
        status: 'draft'
      }).select().single()
      // ...
    } finally { isCreatingRunRef.current = false }
  }
  ```
- **Always INSERT, never UPDATE.** If user navigated back, `runId` was already cleared by `STEP_DOWNSTREAM_FIELDS`. Step 3 always creates a fresh run. Orphaned drafts are cheap (status: 'draft', filtered from Library).
- Set `wizardData.runId` and `wizardData.format` on success

**1.4. Enhance accordion headers with selection summaries**

File: `src/components/ui/wizard-accordion.tsx`

- Add optional `selectionSummary?: string` to each step's data
- Display summary text below the step title for completed steps (e.g., "The Wall Street Journal — AI in Finance")
- Truncate long titles with ellipsis (max ~50 chars)
- Style: `text-xs text-muted-foreground truncate` below the step description

File: `src/components/wizard/ContentWizard.tsx`

- Compute `selectionSummary` for each step from `wizardData`:
  - article: `wizardData.article?.title` (truncated)
  - lens: `wizardData.lens?.name`
  - format: `wizardData.format?.spec_name`
  - angles: selected angle title
  - storyboard: "Approved" or "Auto-generated"
  - content: version count or "Generated"

**1.5. Implement back-navigation with `STEP_DOWNSTREAM_FIELDS`**

File: `src/components/wizard/ContentWizard.tsx`

- Add `handleStepChange(targetIndex)` function that intercepts step navigation
- If `targetIndex < currentStepIndex` and downstream data exists, show a confirmation dialog:
  - Title: "Reset progress?"
  - Message: "Changing your [step name] will clear your [list of downstream items]. Continue?"
  - Actions: "Cancel" / "Reset & Continue"
- On confirm, use `STEP_DOWNSTREAM_FIELDS` to clear exactly the right fields:
  ```typescript
  const handleConfirmBackNav = (targetStepKey: string) => {
    const fieldsToClear = STEP_DOWNSTREAM_FIELDS[targetStepKey]
    if (fieldsToClear) {
      const clearUpdate = Object.fromEntries(fieldsToClear.map(f => [f, null]))
      updateWizardData(clearUpdate as Partial<WizardData>)
    }
    setCurrentStepIndex(targetIndex)
  }
  ```
- **Always clear `runId`** when going back past Step 3. No UPDATE path — Step 3 always creates a fresh run.
- Pass `handleStepChange` to `WizardAccordion` instead of raw `setCurrentStepIndex`

**Acceptance Criteria — Phase 1:**
- [x] Steps render in order: Source → Lens → Format → Angles → Storyboard → Generate
- [x] Storyboard step hidden for text AND graphics formats
- [x] Run record created at Format step with all three IDs (news, lens, format)
- [x] Accordion headers show selection summaries for completed steps
- [x] Back navigation clears downstream state automatically (simplified — no dialog, immediate clear)
- [x] STEP_DOWNSTREAM_FIELDS clears downstream state + resets maxStepReached on back-nav

### Research Insights — Phase 1

**Race Conditions (3 critical):**
- **Duplicate run creation**: User clicks Continue on Step 3, INSERT begins (~200ms), user hits Back, changes format, hits Continue again. Second INSERT fires because `wizardData.runId` is still null. **Fix**: `isCreatingRunRef = useRef(false)` guard (already in Phase 1.3 code above).
- **Back-nav during generation**: Angles/storyboard generating when user clicks back. The in-flight fetch resolves and writes stale data via `updateWizardData`. **Fix**: Every step with long-running fetches must carry an `AbortController`. Abort on unmount.
- **Double auto-generation (React 18 StrictMode)**: `useEffect(() => { generateAngles() }, [])` fires twice. **Fix**: Add `hasAutoGenerated = useRef(false)` guard in Steps 4, 5, and 6.

```typescript
// AbortController pattern — apply to Steps 4, 5, 6
const controllerRef = useRef<AbortController | null>(null)

const generate = async () => {
  controllerRef.current?.abort()
  controllerRef.current = new AbortController()

  try {
    const response = await fetch(url, { signal: controllerRef.current.signal })
    // ...process response
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return // expected
    throw e
  }
}

useEffect(() => () => { controllerRef.current?.abort() }, []) // cleanup on unmount
```

**Simplification (from review):**
- Back-navigation: always clear downstream state via `STEP_DOWNSTREAM_FIELDS` + clear `runId`. Don't UPDATE existing runs — always INSERT fresh. (resolves todo #025)
- Step 2 dead code cleanup: After removing run creation, also remove `createClient` import, `isCreatingRun` state, loading text `'Setting up...'`, and the entire try/catch block. Replace `handleContinue` with a synchronous function.

**Run status consolidation (resolves todo #026):**
- Database has BOTH `'complete'` and `'completed'` — canonical value is `'completed'` (used by all dashboard queries).
- Phase 0 fixes the existing bug. Phase 5 consolidates status update to Step 7 only (single source of truth).

---

#### Phase 2: Step 1 — Source Selection Overhaul

Replace the navigation-away pattern with in-panel article browsing and move search results to the right panel.

**2.1. Create `ArticleListView` right-panel component (merges browse + search)**

New file: `src/components/wizard/right-panels/ArticleListView.tsx`

- **Single component** for both browse results and search results (differentiated by `mode: 'browse' | 'search'` prop)
- Compact list format optimized for 60% panel width
- Each row: `Next/Image` thumbnail (48x48, `sizes="48px"`), headline (Saira, bold, 2-line clamp), category chip, relative date
- **Browse mode**: "Load More" button at bottom (not infinite scroll — simpler, avoids virtualization dependency)
- **Search mode**: radio buttons for single selection + "Process Article" button at bottom
- Query (browse): `supabase.from('news').select('news_id, title, date, source_type, image_scrape_url, category').or('source_type.eq.editorial,publisher_id.eq.${userId}').order('date', { ascending: false }).range(offset, offset + 8)`
- Empty state: "No articles found" message
- Click handler: calls `onArticleClick(article)` to transition to detail view
- Wrapped in `RightPanelLayout` with `aria-label="Article list"`

**2.2. Article detail — inline composition (no new file)**

Inside `Step1SelectArticle.tsx`, compose article detail inline:

```tsx
// When Step1State is { view: 'detail', articleId, returnTo }:
onRightPanelUpdate(
  <RightPanelLayout label="Article detail">
    <ArticleDetailClient articleId={articleId} />
    <div className="sticky bottom-0 bg-background border-t p-4 flex gap-3">
      <Button variant="ghost" onClick={() => dispatch({ type: 'back' })}>Back</Button>
      <Button onClick={() => dispatch({ type: 'select', article })}>Create Content</Button>
    </div>
  </RightPanelLayout>,
  'step1-detail'
)
```

- Reuses existing `ArticleDetailClient.tsx` directly — no wrapper component needed
- Bottom sticky bar with "Create Content" (primary) + "Back" (ghost)

**2.3. Refactor `Step1SelectArticle.tsx` with Step1State discriminated union**

File: `src/components/wizard/Step1SelectArticle.tsx`

- Import `Step1State` from `@/types/wizard`
- Use `useReducer` for state management (discriminated union makes `useState` awkward):
  ```typescript
  type Step1Action =
    | { type: 'browse' }
    | { type: 'search'; query: string }
    | { type: 'viewDetail'; articleId: string; returnTo: 'browsing' | 'searching' }
    | { type: 'select'; article: WizardArticle }
    | { type: 'back' }

  const [state, dispatch] = useReducer(step1Reducer, { view: 'tiles' })
  ```
- Replace `<Link href="/dashboard/articles">` with `onClick` that dispatches `{ type: 'browse' }`
- **Browse flow**: tiles → browse → right panel shows `ArticleListView` (browse mode) → click article → right panel shows detail → click "Create Content" → News Summary Card
- **Search flow**: tiles → search → left panel shows keyword input → results on right panel via `ArticleListView` (search mode) → click/process → detail → "Create Content" → News Summary Card
- "Back" from detail: returns to browse or search list (determined by `returnTo` in state)

**2.4. Move search results to right panel**

File: `src/components/wizard/KeywordSearchPanel.tsx`

- Refactor to emit search results via `onSearchResults(results)` callback instead of rendering inline
- Parent (`Step1SelectArticle`) passes results to `ArticleListView` in search mode
- Convert multi-select to single-select: `selectedUrls: Set<string>` → `selectedUrl: string | null`
- Remove "Process N Articles" → "Process Article" (singular)
- Processing state: right panel shows loading skeleton with stage text
- On complete: right panel transitions to article detail composition

**2.5. Search loading states + race condition fix**

File: `src/components/wizard/KeywordSearchPanel.tsx`

- Search button shows "Searching..." state while API call is in flight
- AbortController for search fetch — abort on nav-away or new search
- Cleanup `setTimeout` timers in `useEffect` return function

**Acceptance Criteria — Phase 2:**
- [x] "Browse A47 Articles" opens article list in right panel (no page navigation)
- [x] Article list supports "Load More" pagination (9-article batches)
- [x] Clicking an article shows full detail view in right panel (reusing `ArticleDetailClient`)
- [x] "Create Content" button on detail transitions to News Summary Card
- [x] "Back" from detail returns to browse/search list (via useReducer state machine)
- [x] Search results appear on right panel (not left panel) via `ArticleListView` in search mode
- [x] Single article selection only (radio buttons)
- [x] Processing shows overlay on right panel with stage text
- [x] Preselected article (`?article=X`) shows News Summary Card immediately

### Research Insights — Phase 2

**Simplification: Load More over infinite scroll** (from simplicity review)
- Infinite scroll requires IntersectionObserver sentinel, double-fetch guards, scroll position management, and potentially virtualization at 500+ articles. "Load More" button is ~5 lines of code, zero edge cases. Add infinite scroll later if users request it.

**Performance: Use `Next/Image` for article thumbnails** (from performance review)
```tsx
<Image
  src={article.image_scrape_url}
  alt="" width={48} height={48}
  className="rounded object-cover"
  sizes="48px" loading="lazy"
/>
```
- `sizes="48px"` tells Next.js optimizer to serve 48px-wide version. Reduces bandwidth from 100-400KB per image to ~5KB.

**Performance: Explicit column selection** (from performance + security review)
- Use `.select('news_id, title, date, source_type, image_scrape_url, category')` instead of `.select('*')`. Reduces payload by 50-80% (avoids `summary`, `deep_research_result`, `extracted_content` text blobs).

**Column name: `date` NOT `published_at`** (from pattern review — runtime bug fix)
- The `news` table column is `date`. All existing queries use `.order('date')`. Using `published_at` would cause a Supabase error.

**Race condition: Search processing nav-away** (from races review)
- `KeywordSearchPanel.handleProcess` runs 15-30 second pipeline. If user navigates away, in-flight fetch and `setTimeout` timers fire into unmounted state.
- **Fix**: AbortController for fetch + cleanup for timers in useEffect return.

**Security: URL validation** (from security review)
- `/api/search/process` accepts URLs from request body without validation — potential SSRF via internal IPs.
- **Fix**: Validate URLs are HTTP/HTTPS and not private IP ranges before passing to scrape endpoint.

---

#### Phase 3: Steps 2-3 — Lens Simplification + Format Selection Overhaul

Combine lens simplification (Step 2) and format selection overhaul (Step 3) into one phase since both are left-panel layout changes with minimal right-panel complexity.

**3.1. Simplify lens left panel**

File: `src/components/wizard/Step2SelectLens.tsx`

- Replace `LensSummaryCard` grid with a simple vertical list
- Each item: colored DNA icon (from existing `iconColors` array) + lens name text + checkmark when selected
- Style: `space-y-1.5`, each item is a clickable row with `hover:bg-muted/50`, selected: `bg-primary/5 border-l-2 border-primary`
- Remove: audience, tone chips, summary text from left panel
- Keep: empty state CTA to create lens

**3.2. Create `LensDetailView` right-panel component**

New file: `src/components/wizard/right-panels/LensDetailView.tsx`

- Uses `View` suffix (follows convention: `AngleDetailView`, `ContentOutputView` — read-only detail displays)
- Wrapped in `RightPanelLayout` with `aria-label="Lens detail"`
- Full lens detail card with staggered animation entry
- Sections rendered from `json_payload`:
  - Brand Voice (tone, style, vocabulary)
  - Core Values
  - Content Strategy
  - Formatting Rules
  - Content Signals
  - Tone
- Also shows: lens name header, audience, topic chips, summary paragraph

**3.3. Wire lens selection to right panel**

File: `src/components/wizard/Step2SelectLens.tsx`

- On lens click: update `selectedLensId` state AND push `LensDetailView` to right panel
- On mount with preselected lens: auto-push detail panel

**3.4. Redesign format left panel with collapsible category sections**

File: `src/components/wizard/Step3SelectFormat.tsx`

- Replace the flat format list with 4 collapsible category sections (using shadcn Accordion):
  1. **Audio** — speaker icon, "Podcasts and audio segments"
  2. **Text** — document icon, "Articles, threads, and posts"
  3. **Graphics** — image icon, "Carousels, infographics, and quote cards"
  4. **Video** — film icon, "Presenter, voiceover, and kinetic videos"
- On category expand: sub-format cards appear **inline within the accordion** (not on right panel). ~40 lines of JSX per category — too little for a separate component.
- Each sub-format card: format name (bold), brief use case text, metadata chips (slide count/word count/duration from `spec_details`)
- Selected state: `border-primary bg-primary/5 shadow-lg` with checkmark + `border-2`
- Video category: when expanded, also shows video type selector (presenter/voiceover/kinetic)
- Single-item categories (Audio → "Short Audio"): auto-expand, single card
- `FORMAT_USE_CASES` as local constant inside the component — UX copy, not data

**3.5. Right panel shows format preview/description**

- When a sub-format is selected, push a brief format description card to the right panel showing: format name, full description, example output preview (if available), metadata details
- This is ~30 lines of inline JSX within `Step3SelectFormat` — NOT a separate component

**3.6. Add run creation to format Continue handler**

File: `src/components/wizard/Step3SelectFormat.tsx`

- Run INSERT logic in `handleContinue()` with `isCreatingRunRef` guard (see Phase 1.3)
- Requires `wizardData.article`, `wizardData.lens`, and selected format
- Validate all three exist before allowing Continue
- On success: set `wizardData.format`, `wizardData.runId`, `wizardData.videoType` (if video)

**3.7. Simplify angle cards** *(merged from dropped Phase 5)*

File: `src/components/wizard/Step4GenerateAngles.tsx`

- Remove thesis text and engagement emoji from left-panel angle cards
- Keep: title + star icon (if recommended)
- Cards become ~1 line each, more scannable
- This is ~5 lines of JSX removed — does not warrant its own phase

**Acceptance Criteria — Phase 3:**
- [ ] Lens: left panel shows titles + icons only, right panel shows full lens detail via `LensDetailView`
- [ ] Format: left panel shows 4 collapsible category sections with sub-format cards inline
- [ ] Sub-format cards have selected state with `shadow-lg` + `border-2`
- [ ] Video category shows video type selector within accordion
- [ ] Run record created on Continue with article + lens + format IDs
- [ ] Continue disabled until lens + category + sub-format all selected
- [ ] Angle cards show title + star only (no thesis, no engagement emoji)
- [ ] RecipeCard deleted, all imports removed from Steps 1-3

### Research Insights — Phase 3

**Component template: All new right-panel components must follow this structure** (from pattern recognition review):
```tsx
'use client'
import React from 'react'
import { motion } from 'motion/react'
import { sectionCardItem } from '@/lib/animations'
import { RightPanelLayout } from './RightPanelLayout'

export const LensDetailView = React.memo(function LensDetailView({ ... }: Props) {
  return (
    <RightPanelLayout label="Lens detail">
      <motion.div variants={sectionCardItem}>{/* section 1 */}</motion.div>
      <motion.div variants={sectionCardItem}>{/* section 2 */}</motion.div>
    </RightPanelLayout>
  )
})
```
- `React.memo` with named function — mandatory
- Use `RightPanelLayout` wrapper (provides `p-6`, `role="region"`, `aria-label`, `sectionCardStagger`)
- Animation presets from `@/lib/animations.ts` — use `sectionCardItem` per child

**Simplification: Collapsible categories over left→right split** (from simplicity review)
- The two-level left→right pattern creates a jarring UX: clicking a category on the left changes the right panel, but clicking a sub-format on the right also needs to update left-panel state. Collapsible sections keep everything on the left panel where the selection flow naturally lives. Right panel is reserved for preview/description.

**Format category derivation** (from architecture review)
- Derive categories from the `formats` prop (current approach) rather than hardcoding 4 categories. Style them with the accordion treatment. Add a fallback "Other" category for any `format.format` value not in the known list.

---

#### Phase 4: Step 5 — Storyboard Continuous Scroll + Silent Generation

Convert the storyboard from paginated sections to continuous scroll, and implement silent storyboard generation for graphics formats.

**4.1. Refactor `StoryboardSectionView` to continuous scroll**

File: `src/components/wizard/right-panels/StoryboardSectionView.tsx`

- Current: renders one section at a time based on `selectedSectionId`
- New: renders ALL sections sequentially in a single scrollable container
- Each section:
  - Section header with `id` attribute (e.g., `id="section-summary"`)
  - Full section content (existing render logic per section type)
  - Section separator (`<Separator className="my-6" />`)
- Section-level editing: keep existing "Edit" button per section (not per-field — simpler, avoids debounce/blur race conditions). Per-field editing can be added later if users request it.
- Remove "Previous Section" / "Next Section" navigation from right panel (scroll replaces navigation)

**4.2. Implement click-to-scroll TOC (no scroll-spy initially)**

File: `src/components/wizard/Step6ReviewStoryboard.tsx`

- Left-panel TOC items: clickable list of section titles + timing/count badge
  - Video: "Act 1 · 3 beats · 25s"
  - Audio: "Intro · 15s", "Segment 1 · 45s"
- TOC click: smooth-scrolls to that section via `document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' })`
- **No IntersectionObserver scroll-spy for now.** Selected TOC item is the last one clicked (tracked in local state). This avoids the `useScrollSpy` hook, `scrollend` event, `isProgrammaticScrollRef`, and all scroll-spy jitter issues entirely. Add scroll-spy later if users request "auto-highlight as I scroll."
- Active TOC item: `bg-primary/10 border-l-2 border-primary font-semibold`
- Keep: Regenerate button, version navigation, "Approve & Generate" button at bottom of left panel

**4.3. Remove status update from storyboard step**

File: `src/components/wizard/Step6ReviewStoryboard.tsx`

- Remove lines 451-456 that set `status: 'complete'` on "Approve & Generate"
- Status update consolidated to Step 7 only (Phase 5 of this plan)

**4.4. Implement silent storyboard generation for graphics**

File: `src/components/wizard/Step7GenerateContent.tsx`

- Before triggering content generation, check if format is graphics AND no storyboard exists
- If so, call `POST /api/runs/${runId}/storyboard` first (same API used by the visible storyboard step)
- **CRITICAL**: Store result in a LOCAL VARIABLE and pass directly to `generateContent()` — do NOT read from `wizardData.storyboard` (React state is async, will be null)
  ```typescript
  let effectiveStoryboard = wizardData.storyboard
  if (isGraphicsFormat && !effectiveStoryboard) {
    const controller = new AbortController() // abortable on back-nav
    const result = await fetch(`/api/runs/${runId}/storyboard`, {
      method: 'POST',
      signal: controller.signal
    })
    effectiveStoryboard = (await result.json()).data
    updateWizardData({ storyboard: effectiveStoryboard }) // for future ref, not immediate use
  }
  await triggerContentGeneration(effectiveStoryboard) // use local var
  ```
- If silent storyboard fails: show error banner with "Retry" button at the Generate step
- Loading state: "Preparing content structure..." before "Generating content..."
- **Silent storyboard must use AbortController** — if user navigates back during generation, abort the fetch. (Frontend races review — critical race condition)

**Acceptance Criteria — Phase 4:**
- [ ] Storyboard renders as one continuous scrollable page on the right panel
- [ ] TOC on left panel — click to scroll to section (no scroll-spy auto-highlight)
- [ ] Section-level editing preserved (section "Edit" button, not per-field)
- [ ] Section navigation buttons removed from right panel
- [ ] Graphics format: storyboard auto-generated silently at Generate step
- [ ] Silent generation failure shows error with retry option
- [ ] Silent storyboard fetch uses AbortController (abortable on back-nav)
- [ ] Status update removed from storyboard step (consolidated to Step 7)

### Research Insights — Phase 4

**Simplification: Click-to-scroll before scroll-spy** (from simplicity review)
- Scroll-spy requires: `useScrollSpy` hook, IntersectionObserver setup, `isProgrammaticScrollRef` for jitter suppression, `scrollend` event with fallback timeout (todo #032), and `prevVisibleRef` for deduplication. Total: ~60 lines of hook + integration. Click-to-scroll is ~3 lines. Start simple.

**Simplification: Section-level editing over per-field** (from simplicity + frontend races review)
- Per-field editing introduces: debounce/blur race condition (todo #029), `localValueRef` for stale closure, `debouncedSync.cancel()` on blur, auto-resize logic, AnimatePresence key stability during editing. Section-level "Edit" button already works and avoids all these issues.

**Race condition: Silent storyboard not abortable** (from frontend races review — CRITICAL)
- If user navigates back during silent storyboard generation, the fetch continues and may write stale data. Must use AbortController in cleanup. Already addressed in Phase 4.4 code above.

**Security: Prototype pollution in `setDeep()`** (fixed in Phase 0 pre-implementation requirements)
```typescript
function setDeep(obj: any, path: string, value: any) {
  const keys = path.split('.')
  const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
  if (keys.some(k => FORBIDDEN.has(k))) return
  // ...existing logic
}
```

---

#### Phase 5: Step 6 — Generate Simplification + Auto-Save

Simplify the Generate step: remove unnecessary buttons, add download + done, implement auto-save.

**5.1. Remove unnecessary buttons**

File: `src/components/wizard/Step7GenerateContent.tsx`

- Remove "Save & View in History" button (~line 572)
- Remove "Create Another" button (~line 576)
- Remove "Copy" button (ghost button)
- Remove "Back" button (~line 1381)
- Keep: refinement presets, voice picker (audio), "Regenerate Content" button, version navigation (Prev/Next + counter)

**5.2. Add Download button with centralized utility**

File: `src/components/wizard/Step7GenerateContent.tsx`
New file: `src/lib/downloads.ts`

- Create centralized download utility (fixes existing cross-origin bug in `FinalContentDisplay.tsx:78-84`):
  ```typescript
  // src/lib/downloads.ts
  export async function downloadFile(url: string, filename: string) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Download failed: ${response.statusText}`)
    const blob = await response.blob()
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl; link.download = filename; link.click()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 100) // cleanup
  }

  export function downloadText(content: string, filename: string) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = filename; link.click()
    URL.revokeObjectURL(url)
  }

  export async function downloadAsZip(urls: string[], filename: string) {
    const JSZip = (await import('jszip')).default
    const zip = new JSZip()
    for (let i = 0; i < urls.length; i++) {
      const blob = await (await fetch(urls[i])).blob()
      zip.file(`slide-${String(i+1).padStart(2,'0')}.png`, blob)
    }
    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' }) // PNGs already compressed
    const url = URL.createObjectURL(zipBlob)
    const link = document.createElement('a')
    link.href = url; link.download = filename; link.click()
    URL.revokeObjectURL(url)
  }
  ```
- Primary full-width button below version controls
- Format-aware download calling the utility:
  - **Text**: `downloadText(content, 'content.txt')`
  - **Graphics (carousel)**: `downloadAsZip(imageUrls, 'carousel.zip')`
  - **Graphics (infographic)**: `downloadFile(imageUrl, 'infographic.png')`
  - **Audio**: `downloadFile(audioUrl, 'audio.wav')`
  - **Video**: `downloadFile(videoUrl, 'video.mp4')`
- Disabled state: while content is generating, polling, or no content exists yet

**5.3. Add Done button**

File: `src/components/wizard/Step7GenerateContent.tsx`

- Primary full-width button below Download
- Navigates to `/dashboard/history/${wizardData.runId}`
- Disabled while content is still generating (enabled once first version is complete)
- For carousels: enabled even while images are still polling (user can view progress from history page)

**5.4. Implement auto-save behavior**

- The current architecture already auto-saves: content generation API routes write directly to `content_outputs` and `artifacts` tables
- The "Save & View in History" button was always just a navigation action, not a save
- Verify: refinement calls (`/api/runs/${runId}/content/refine`) also write to `content_outputs` with version tracking
- No additional auto-save logic needed — just remove the save button and its mental overhead

**5.5. Update run status on generation** (consolidated from storyboard step)

File: `src/components/wizard/Step7GenerateContent.tsx`

- After first successful content generation, update run `status` from `'draft'` to `'completed'` with `completed_at` timestamp
- The duplicate status update from `Step6ReviewStoryboard.tsx` was already removed in Phase 4.3. This is now the single source of truth.

**5.6. Clean up unused code**

- RecipeCard already deleted in Phase 3
- Remove multi-select logic from `KeywordSearchPanel.tsx` (converted to single-select in Phase 2)
- Remove `ProcessingOverlay` if processing UI is now in right panel skeleton
- Section navigation (Prev/Next) already removed from `StoryboardSectionView.tsx` in Phase 4
- `onRightPanelUpdate` already normalized to required in Phase 0

**Acceptance Criteria — Phase 5:**
- [x] Save, Copy, Create Another, Back buttons removed
- [x] Download button works for all format types (TXT, ZIP, image, audio, video)
- [x] Done button navigates to `/dashboard/library`
- [x] Content auto-saves on generation (existing behavior verified)
- [x] Run status updated to `'completed'` after first generation (single source of truth in Step 7)
- [x] Refinement presets and version navigation preserved
- [x] Credit system banners preserved
- [x] Unused code cleaned up (ProcessingOverlay retained — still used in KeywordSearchPanel right panel)

### Research Insights — Phase 5

**Download patterns: Existing bugs to fix** (from file download research)
- `FinalContentDisplay.tsx:78-84`: Direct anchor `href` for cross-origin images — may fail silently. Use fetch+blob pattern.
- `RenderPreview.tsx:28-36`: Missing `URL.revokeObjectURL()` for blob URLs — memory leak.
- `VideoPreviewModal.tsx:66-76`: No error handling on video download — user won't know if it fails.
- **All fixed by using the centralized `src/lib/downloads.ts` utility.**

**JSZip optimization** (from performance review)
- Use `compression: 'STORE'` not `'DEFLATE'` — PNGs are already compressed. Reduces CPU time from ~1s to ~50ms.
- Batch image fetches at concurrency 3 to avoid overwhelming browser connection pool.
- `JSZip` is already in `package.json` (`"jszip": "^3.10.1"`).

**Race condition: Regenerate without abort** (from races review)
- `handleRegenerate()` at line 581-594 resets state but doesn't abort in-flight generation. Old and new generations run concurrently; old may finish second and overwrite new result.
- **Fix**: Use same AbortController + epoch guard as Phase 1 research insights.

**Race condition: Stale polling runId** (from races review)
- Image/video polling callbacks close over `wizardData.runId`. If `runId` changes (back-nav), old interval keeps polling with stale ID.
- **Fix**: Store `runId` in a ref, read from ref in poll callbacks.

**Race condition: Figma auto-rendering blocks spinner** (from races review)
- After content generation, Figma template rendering runs sequentially in the same try block. The "Generating..." spinner stays visible during background Figma renders.
- **Fix**: Move Figma rendering out of critical path — set `isGenerating(false)` first, then fire Figma as non-blocking.

**Performance: Parallelize Figma rendering** (P1 from performance review)
- Current code: nested loop, 3 templates × 10 slides = 30 sequential HTTP calls (~150s).
- **Fix**: Use `Promise.all` with `pLimit(4)` — reduces to ~8 rounds (~40s).

**Performance: Stabilize right-panel keys** (from performance review)
- Current key `step7-v${version}-${imagePollingState}` causes AnimatePresence exit+enter on every polling state change.
- **Fix**: Use `step7-v${version}` only. Polling state changes are handled by React's normal reconciliation.

---

## System-Wide Impact

### Interaction Graph

1. `ContentWizard.tsx` orchestrates step order → each step component renders → right panel updates via callback
2. Step 3 (Format) now creates the `run` record → downstream steps (4, 5, 6) depend on `runId`
3. Generate step triggers storyboard API (for graphics) → then content API → then n8n webhook → DB trigger populates images → frontend polls
4. Back navigation: confirmation dialog → clear wizard state → optionally clear DB artifacts

### Error Propagation

- Silent storyboard failure (graphics): API returns error → Generate step shows error banner + retry
- Run creation failure (Step 3): toast error, Continue button re-enabled, user can retry
- Content generation failure: existing error handling preserved (error banner + retry)
- n8n webhook failure: existing three-way polling handles this (timeout → "Check Again" button)

### State Lifecycle Risks

- **Back navigation + run lifecycle**: Simplified — always clear downstream state via `STEP_DOWNSTREAM_FIELDS` + clear `runId`. Step 3 creates a fresh run. Orphaned drafts have `status: 'draft'`, filtered from Library. No UPDATE-vs-INSERT branching needed.
- **Silent storyboard + wizardData sync**: Silent generation stores result in local variable and passes directly to `generateContent()`. Do NOT read from `wizardData.storyboard` after `updateWizardData()` — React state is async. Also writes to DB (artifacts table) for n8n webhook. Silent fetch uses AbortController (abortable on back-nav).
- **Article list memory**: Mitigated by "Load More" button (user controls DOM growth) instead of infinite scroll. No virtualization needed at current article counts (~405).
- **Generation staleness**: Steps 4, 5, 6 all have long-running fetches. AbortController prevents stale responses from overwriting fresh results (see Phase 1 research insights).
- **Page refresh data loss**: `beforeunload` handler warns when `runId` exists. Wizard state in React `useState` only — no `sessionStorage` persistence (deferred to future iteration).
- **Mobile**: Desktop-only gate. Mobile users see "Please use desktop" message instead of broken right-panel content (resolves todo #036).

### API Surface Parity

No API changes required. All existing endpoints are reused:
- `GET /api/articles/${id}/extract` — article detail extraction
- `POST /api/search/keyword` — Grok search
- `POST /api/search/process` — article processing
- `POST /api/runs/${runId}/angles` — angle generation
- `POST /api/runs/${runId}/storyboard` — storyboard generation
- `POST /api/runs/${runId}/content` — content generation
- `POST /api/runs/${runId}/content/refine` — content refinement

### Integration Test Scenarios

1. **Full graphics flow**: Browse article → select lens → select Graphics > Carousel 10 → generate angles → (storyboard silently generated) → generate content → verify n8n webhook receives graphic_structure → images poll successfully → download ZIP → Done navigates to history
2. **Back navigation cascade**: Complete through angles → go back to Lens → change lens → confirm warning → verify angles cleared → regenerate angles → proceed to generate
3. **Search flow**: Search keyword → results on right panel → select one → process → verify detail appears → Create Content → proceed through wizard
4. **Preselection entry**: Navigate to `/dashboard/create?article=123&lens=456` → verify Step 1 shows summary card, Step 2 shows preselected lens → Continue directly to Format
5. **Video flow with storyboard review**: Select video format → angles → storyboard appears (continuous scroll) → edit a field inline → approve → generate → video polls → Done

## Acceptance Criteria

### Functional Requirements

- [ ] Step order: Source → Lens → Format → Angles → [Storyboard if audio/video] → Generate
- [ ] Step 1: In-panel article browsing with detail view + "Create Content" button
- [ ] Step 1: Search results on right panel with single-select radio buttons
- [ ] Step 2: Lens titles + icons on left, full detail on right
- [ ] Step 3: Collapsible category sections with inline sub-format cards
- [ ] Step 4: Angle cards show title + star only
- [ ] Step 5: Continuous scrollable storyboard with click-to-scroll TOC
- [ ] Step 5: Skipped for text AND graphics formats
- [ ] Step 6: Download + Done buttons only (no Save/Copy/Back/Create Another)
- [ ] Step 6: Auto-save on generation
- [ ] Run record created at Step 3 (Format) with all required IDs
- [ ] Back navigation warns before clearing downstream data
- [ ] Accordion headers show selection summaries for completed steps
- [ ] Graphics: silent storyboard generation before content generation

### Non-Functional Requirements

- [ ] Right panel transitions maintain existing 350ms ease animation
- [ ] No layout shift during step transitions
- [ ] Article browsing "Load More" loads within 500ms per batch
- [ ] Mobile shows desktop-only gate (no broken right-panel content)
- [ ] Zero `any` usage in wizard components for wizard data types

### Quality Gates

- [ ] All existing API routes function without modification
- [ ] No TypeScript errors (`npm run build` passes)
- [ ] Existing content in library/history remains accessible
- [ ] Credit system unchanged and functional
- [ ] All 5 `/api/runs/[id]/*` routes have auth checks (pre-implementation)
- [ ] Run status uses `'completed'` consistently (no `'complete'` without 'd')

## Dependencies & Prerequisites

- No database migrations required (optional: fix `news` table RLS policy — see Phase 0 pre-implementation requirements)
- No new API routes required
- No new npm dependencies required — `jszip` already in `package.json` (`^3.10.1`)
- Existing `ArticleDetailClient.tsx` component reusable inline for in-panel detail (compose, don't wrap or rewrite)
- **Phase 0 pre-implementation fixes required** — see Enhancement Summary "Critical Pre-Implementation Requirements"
- shadcn `Accordion` component already available (used for format categories in Phase 3)

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Silent storyboard generation fails for graphics | Medium | High | Error banner + retry button at Generate step. Same API as visible storyboard. AbortController on back-nav. |
| Stale response overwrites fresh data (race condition) | High | High | AbortController on all long-running fetches (Steps 4, 5, 6). See Phase 1 research insights. |
| Missing auth on 5 API routes | High | High | **Phase 0 pre-implementation**: Add `getUser()` + ownership checks to all 5 `/api/runs/[id]/*` routes. |
| Prototype pollution via `setDeep()` | Medium | High | Phase 0 adds `FORBIDDEN` key set guard. |
| Run status mismatch (`'complete'` vs `'completed'`) | Confirmed | Medium | Phase 0 fixes to canonical `'completed'`. Existing production bug — some runs invisible on dashboard. |
| React 18 StrictMode double-fires auto-generation | High | Medium | `hasAutoGenerated = useRef(false)` guard in Steps 4, 5, 6. |
| Page refresh loses all wizard state | High | Medium | `beforeunload` warning when `runId` exists (Phase 0). sessionStorage persistence deferred. |
| Run record orphaned on back-navigation | Medium | Low | Simplified: always clear `runId` via `STEP_DOWNSTREAM_FIELDS`, let Step 3 create fresh. Orphaned drafts filtered by `status: 'draft'`. |
| Search results lost when switching Browse/Search | Low | Medium | Composite `Step1RightPanel` with CSS `hidden` class preserves all sub-view state. |
| Large carousel ZIP download fails | Low | Medium | Use `compression: 'STORE'` (PNGs already compressed). `JSZip` with `Promise.allSettled`. |
| Figma rendering blocks spinner for 2.5+ minutes | Confirmed | High | Phase 0 moves Figma rendering out of critical path. Non-blocking background task. |
| Mobile users can't access right-panel content | Confirmed | High | Desktop-only gate in Phase 0 `beforeunload` section. "Please use desktop" message. |
| `news` table RLS overly permissive | Confirmed | Medium | Phase 0 fixes RLS policy with explicit `source_type`/`publisher_id` filter. |

## File Change Summary

### New Files (4)

| File | Phase | Purpose |
|------|-------|---------|
| `src/types/wizard.ts` | 0 | All wizard type definitions: `WizardData`, `WizardFormatSpec`, `Step1State`, `WizardStepProps`, `STEP_DOWNSTREAM_FIELDS` |
| `src/components/wizard/right-panels/RightPanelLayout.tsx` | 0 | Shared wrapper for all right-panel components (padding, `role="region"`, `aria-label`, `sectionCardStagger`) |
| `src/components/wizard/right-panels/ArticleListView.tsx` | 2 | Unified article list for browse + search results (dumb component, receives data via props, `mode: 'browse' | 'search'`) |
| `src/components/wizard/right-panels/LensDetailView.tsx` | 3 | Full lens detail for right panel (follows `View` naming convention for read-only displays) |

**Note:** `src/lib/downloads.ts` already exists or will be created in Phase 5. Not a separate file — it's a utility module.

### Modified Files (10)

| File | Phase | Changes |
|------|-------|---------|
| `src/components/wizard/ContentWizard.tsx` | 0, 1 | Import wizard types, `STEP_DOWNSTREAM_FIELDS`, step order, selection summaries, back-nav via `handleStepChange`, step skipping expansion, `beforeunload` handler, mobile gate |
| `src/components/wizard/Step1SelectArticle.tsx` | 2 | `useReducer` with `Step1State`, in-panel browsing, remove Link navigation, composite `Step1RightPanel` with CSS `hidden` sub-views, inline article detail composition |
| `src/components/wizard/Step2SelectLens.tsx` | 3 | Simplify to title+icon list, remove run creation logic entirely, add right panel `LensDetailView` callback |
| `src/components/wizard/Step3SelectFormat.tsx` | 3 | Collapsible category sections (shadcn Accordion), inline sub-format cards, add run creation with `isCreatingRunRef` guard |
| `src/components/wizard/Step4GenerateAngles.tsx` | 3 | Remove thesis/engagement from angle cards, add AbortController, `hasAutoGenerated` ref |
| `src/components/wizard/Step6ReviewStoryboard.tsx` | 0, 4 | Remove status update (Phase 0), continuous scroll layout, click-to-scroll TOC, remove section nav, prototype pollution guard on `setDeep()` |
| `src/components/wizard/Step7GenerateContent.tsx` | 0, 5 | Fix right-panel key + Figma rendering (Phase 0), remove Save/Copy/Back/Create Another buttons, add Download+Done, silent storyboard (local var + AbortController), run status consolidation |
| `src/components/ui/wizard-accordion.tsx` | 1 | Selection summary display in step headers (`selectionSummary?: string` prop) |
| `src/components/wizard/right-panels/StoryboardSectionView.tsx` | 4 | Continuous scroll rendering, section-level editing preserved, remove Prev/Next section nav |
| `src/components/wizard/KeywordSearchPanel.tsx` | 2 | Single-select (radio buttons), `onSearchResults` callback, remove inline result rendering, remove multi-select logic, AbortController for search/process |

### Existing Files to Fix (5 — Phase 0 pre-implementation)

| File | Fix |
|------|-----|
| `src/components/wizard/Step6ReviewStoryboard.tsx:455` | Change `'complete'` to `'completed'` |
| `src/lib/automation/executor.ts:180` | Change `'complete'` to `'completed'` |
| `src/components/wizard/Step7GenerateContent.tsx:131` | Remove `imagePollingState` from right-panel key |
| `src/components/wizard/Step7GenerateContent.tsx:397-454` | Move Figma rendering out of try/finally block |
| `src/components/history/FinalContentDisplay.tsx:78-84` | Replace direct anchor `href` with `downloadFile()` from `src/lib/downloads.ts` (cross-origin bug) |

### API Routes to Fix (5 — Phase 0 pre-implementation)

| Route | Fix |
|-------|-----|
| `/api/runs/[id]/content/route.ts` | Add `getUser()` + `.eq('publisher_id', user.id)` |
| `/api/runs/[id]/storyboard/route.ts` | Add `getUser()` + `.eq('publisher_id', user.id)` |
| `/api/runs/[id]/content/refine/route.ts` | Add `getUser()` + `.eq('publisher_id', user.id)` |
| `/api/runs/[id]/angles/route.ts` | Add `getUser()` + `.eq('publisher_id', user.id)` |
| `/api/runs/[id]/content/images/route.ts` | Add `getUser()` + `.eq('publisher_id', user.id)` + URL hostname validation |

### Deleted Files (1)

| File | Phase | Reason |
|------|-------|--------|
| `src/components/wizard/right-panels/RecipeCard.tsx` | 3 | Replaced by accordion selection summaries |

## Review Findings Resolution

| Todo | Priority | Status in Plan | Resolution |
|------|----------|---------------|------------|
| #025 — UPDATE-vs-INSERT contradiction | P1 | Resolved | Phase 1.3 always INSERTs, `STEP_DOWNSTREAM_FIELDS` clears `runId` on back-nav |
| #026 — Run status `'complete'` vs `'completed'` | P1 | Resolved | Phase 0 fixes to canonical `'completed'` everywhere |
| #027 — Missing auth on angles + images routes | P1 | Resolved | Phase 0 pre-implementation: all 5 routes get auth checks |
| #028 — Wizard state loss on refresh | P1 | Partially addressed | Phase 0 adds `beforeunload` warning. sessionStorage persistence deferred. |
| #029 — Debounced edit + blur data loss | P2 | Avoided | Phase 4 uses section-level editing (no per-field debounce). Per-field editing deferred. |
| #030 — Figma render blocks spinner | P2 | Resolved | Phase 0 moves Figma rendering out of critical path |
| #031 — Right-panel key includes polling state | P2 | Resolved | Phase 0 removes `imagePollingState` from key |
| #032 — Scroll-spy hardcoded timeout | P2 | Avoided | Phase 4 uses click-to-scroll (no scroll-spy). Scroll-spy deferred. |
| #033 — `onRightPanelUpdate` normalization timing | P2 | Resolved | Phase 0 normalizes to required on all steps |
| #034 — Back-nav during generation UX | P2 | Deferred | UX decision needed. Plan acknowledges but doesn't specify disabled vs confirmation. |
| #035 — Naming consistency (View suffix) | P2 | Resolved | `LensDetailView` used. No `ArticleBrowsePanel`/`ArticleDetailPanel`/`FormatSubcategoryPanel` created. |
| #036 — Mobile right-panel invisible | P2 | Resolved | Desktop-only gate in architecture section |
| #037 — Plan simplification opportunities | P3 | Resolved | Phases consolidated 6→5+Phase 0, files reduced 6→4, YAGNI removed |
| #038 — Accessibility gaps | P3 | Partially addressed | `RightPanelLayout` adds `role="region"` + `aria-label`. Full keyboard nav/focus management deferred. |

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-02-23-wizard-ux-overhaul-brainstorm.md](docs/brainstorms/2026-02-23-wizard-ux-overhaul-brainstorm.md) — Key decisions carried forward: step order change (Lens before Format), storyboard skip for graphics, auto-save with download-only output, RecipeCard removal, two-level format selection

### Internal References

- Wizard right panel architecture: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
- Article detail patterns: `docs/solutions/architecture-decisions/news-article-detail-page-ui-improvements.md`
- Publishers table gotcha: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`
- Next.js 16 dynamic import constraint: `docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md`
- Wizard-backend schema mismatch: `docs/solutions/integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md`

### Key Codebase Patterns

- Right panel callback: `onRightPanelUpdate(content: ReactNode, key: string)` — `ContentWizard.tsx:93-100`
- AnimatePresence transitions: `src/lib/animations.ts` — `panelSwap`, `sectionCardStagger`
- Privacy filter: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` — used in all article queries
- Run creation pattern: `Step2SelectLens.tsx:92-103` (to be moved to Step3)
- Format grouping: `Step3SelectFormat.tsx:122-130` (to be refactored into categories)
