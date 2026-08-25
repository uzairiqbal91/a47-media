---
title: "feat: Step 1 Source Selection UX Redesign"
type: feat
status: completed
date: 2026-03-02
deepened: 2026-03-02
origin: docs/brainstorms/2026-03-02-step1-source-selection-ux-brainstorm.md
---

# Step 1: Source Selection UX Redesign

## Enhancement Summary

**Deepened on:** March 2, 2026
**Sections enhanced:** 7 (Types, State, Right Panel, API, Components, Error Handling, Implementation)
**Review agents used:** TypeScript Reviewer, Architecture Strategist, Performance Oracle, Security Sentinel, Frontend Race Condition Reviewer, Code Simplicity Reviewer, Pattern Recognition Specialist, Best Practices Researcher, Framework Docs Researcher, Institutional Learnings Analyzer

### Key Improvements from Deepening
1. **State persistence via `keepAliveStepIds`** instead of hoisting 4 fields into WizardData — one-line change, zero type pollution
2. **Discriminated union `Step1State`** eliminates impossible states (e.g., `browse-detail` without an article)
3. **No new API route** — frontend orchestrates existing routes (`/api/search/keyword`, `/api/search/process`, `/api/search/topic`)
4. **4 right-panel components** (not 6) — merged Processing+Brief, inlined EmptyState
5. **Separate per-view `useEffect` hooks** instead of single switch (prevents unrelated dependency changes triggering all branches)
6. **Concrete AbortController implementation** with request ID ref, double-click guards, cleanup on unmount
7. **Layered URL detection** using `URL` constructor as authority (catches edge cases the original regex missed)

### Reviewer Warnings Addressed
- **React anti-pattern**: JSX creation in useEffect — mitigated by keeping callbacks pattern with tight per-view deps
- **Race conditions**: Existing KeywordSearchPanel has no AbortController — fixed in new implementation
- **Stale closures**: Callbacks in async contexts — use ref pattern from institutional learnings
- **Security**: New API calls need auth guards, input sanitization, SSRF protection on URL input

---

## Overview

Redesign Step 1 of the Content Creation wizard from a 3-tile layout (Browse A47 Articles, Search the Web, Create from Topic) to a 2-tile persistent navigation with a workspace right panel. The left panel becomes a fixed anchor showing **Browse Feed** and **Research & Create** tiles at all times; the right panel (60%) becomes the workspace where all article browsing, searching, detail viewing, and research briefs happen. Eliminates the intermediate "selected" confirmation state, adds state persistence across wizard steps, and merges the keyword search + topic creation flows into a single smart-input Research & Create path.

(see brainstorm: `docs/brainstorms/2026-03-02-step1-source-selection-ux-brainstorm.md`)

## Problem Statement / Motivation

1. **Three tiles are confusing**: "Search the Web" and "Create from Topic" have nearly identical UX goals (find/create source material from the web) but different UI flows, state management, and right-panel behaviors.
2. **Left panel content is not stable**: Depending on which tile is active, the left panel replaces its content with search panels, topic input, article lists, or confirmation cards — the user loses spatial orientation.
3. **Unnecessary intermediate state**: After selecting an article, the wizard shows a "selected" confirmation card requiring an extra click to proceed.
4. **State doesn't persist on back-navigation**: Going back from Step 2 to Step 1 resets the right panel to empty, losing the user's browsing or research context.
5. **Search-to-article pipeline requires manual URL selection**: Keyword search returns a list of URLs and forces the user to manually pick one before processing — the new design should let the AI synthesize automatically.

## Proposed Solution

### Two Tiles, Persistent Left Panel

| Tile | Purpose |
|------|---------|
| **Browse Feed** | Browse A47's curated news feed with client-side search |
| **Research & Create** | Smart input: type a topic/query OR paste a URL |

Left panel always shows both tiles. Contextual fill below: static description (Browse) or processing status (Research). During processing, tiles are grayed out with an elapsed timer.

### Right Panel as Workspace

All interaction happens on the right panel (60%):

| State | Content |
|-------|---------|
| **Empty** | Inline welcome message + tips (not a separate component) |
| **A: Article List** | Search bar + paginated articles |
| **B: Article Detail** | Full article + [Create Content] + [Back] |
| **C: Search Input** | Smart textarea + [Research] button |
| **D/E: Research Brief** | Single component handling loading -> sources -> complete states |

### Direct Advancement

"Create Content" on any article detail (State B) or Research Brief (State E) immediately sets `wizardData.article` and calls `nextStep()`. No confirmation screen.

### State Persistence

Use `keepAliveStepIds` to keep Step 1 mounted across step navigation. Local `useState` survives because the component stays in the DOM (hidden via CSS when not active). Zero new fields needed in `WizardData`.

### Two-Phase Research via Existing API Routes

No new API route. Frontend orchestrates existing routes:
- **Topic input**: `POST /api/search/keyword` (Phase 1: web search) → `POST /api/search/process` (Phase 2: deep research + synthesis)
- **URL input**: `POST /api/search/process` directly (scrape + deep research + synthesis)

---

## Technical Approach

### Phase 1: State Foundation — keepAliveStepIds

**Files to modify:**
- `src/components/wizard/ContentWizard.tsx` — Add `'article'` to `keepAliveStepIds`

**One-line change:**
```typescript
// ContentWizard.tsx line ~299
// BEFORE:
keepAliveStepIds={['content']}
// AFTER:
keepAliveStepIds={['content', 'article']}
```

This keeps Step 1 mounted (but hidden via CSS `display: none`) when the user navigates to Steps 2-6. All local `useState` and `useReducer` state survives. When the user navigates back, the component is simply un-hidden — no remount, no state restoration needed.

#### Research Insights

**Why this beats hoisting state to WizardData** (Architecture Strategist, Code Simplicity Reviewer):
- `WizardData` currently models the *data pipeline* (article, lens, format, angles, storyboard, content). Adding UI view state (`step1View: 'browse-list'`) conflates navigation state with domain data.
- Other steps (2-6) do NOT persist their internal UI state in `WizardData` — they re-derive it from domain data on mount. Hoisting Step 1's view state breaks this pattern.
- `STEP_DOWNSTREAM_FIELDS` would need to include 4 new UI-state fields in the `article` entry — semantically wrong.
- Every consumer of `WizardData` (all 6 steps, the accordion, background jobs) would carry Step1-only fields in their type signatures.

**Fallback if keepAlive causes issues** (e.g., memory from keeping Supabase client):
```typescript
// ContentWizard.tsx — opaque snapshot pattern
const stepSnapshots = useRef<Record<string, unknown>>({})
// Step1 reads/writes to stepSnapshots.current['article'] on mount/unmount
```

**Existing documentation**: `docs/solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md` — the keepAlive pattern is already proven in this codebase for Step 6 (content generation).

### Phase 2: Types — Discriminated Union for Step1 State

**File to modify:** `src/types/wizard.ts`

**New type (added to wizard.ts, NOT on WizardData):**
```typescript
// Discriminated union — impossible states are unrepresentable
export type Step1State =
  | { view: 'empty' }
  | { view: 'browse-list' }
  | { view: 'browse-detail'; detailArticle: WizardArticle }
  | { view: 'research-input' }
  | { view: 'research-processing'; query: string }
  | { view: 'research-brief'; researchBrief: WizardArticle }

export type Step1ActiveTile = 'browse' | 'research'
```

#### Research Insights

**Why discriminated union over separate nullable fields** (TypeScript Reviewer):
- With separate fields (`step1View?: string`, `step1DetailArticle?: WizardArticle | null`), you can have `step1View === 'browse-detail'` with `step1DetailArticle === null` — an impossible state that crashes `BrowseArticleDetail`. The compiler cannot catch this.
- With a discriminated union, `view === 'browse-detail'` guarantees `detailArticle` exists. TypeScript narrows the type automatically in switch cases.
- This matches the existing `TopicPanelState` pattern in `TopicCreationPanel.tsx` (discriminated union via useState).

**Nullability convention** (Pattern Recognition Specialist):
- All existing `WizardData` fields use `Type | null` (not `?:` optional). If any Step1 state is ever stored on WizardData, it must follow this convention.
- Since we're using keepAlive instead of WizardData, the discriminated union lives as local component state — no convention conflict.

### Phase 3: Left Panel — Persistent Tile Navigation

**File to rewrite:** `src/components/wizard/Step1SelectArticle.tsx`

The current component uses `useReducer` with 8 view states and 8 actions. Replace with `useState` for two concerns: active tile and right-panel view state.

**New state model:**
```typescript
const [activeTile, setActiveTile] = useState<Step1ActiveTile | null>(null)
const [viewState, setViewState] = useState<Step1State>({ view: 'empty' })
const isProcessing = viewState.view === 'research-processing'

// Ref-based guard for double-click prevention
const isSubmittingRef = useRef(false)
```

**Left panel always renders:**
1. Section header: "Find Your Source"
2. Two tile buttons (Browse Feed, Research & Create) — disabled when `isProcessing`
3. Contextual fill below tiles:
   - Browse active: "Browse A47's curated news feed" (static description — defer count query to v2)
   - Research active: Processing status or description
   - Processing: Query text + elapsed timer + "Researching..." label
4. Bottom: Cancel + Continue buttons (Continue disabled when no `wizardData.article`)

**Tile click handlers:**
```typescript
const handleBrowseClick = useCallback(() => {
  if (isProcessing) return
  setActiveTile('browse')
  setViewState({ view: 'browse-list' })
}, [isProcessing])

const handleResearchClick = useCallback(() => {
  if (isProcessing) return
  setActiveTile('research')
  setViewState({ view: 'research-input' })
}, [isProcessing])
```

#### Research Insights

**Why useState over useReducer** (Pattern Recognition Specialist):
- Steps 2-6 all use `useState`. Step 1's `useReducer` is the *outlier*, not the norm.
- The codebase prefers discriminated union types via `useState` (see `TopicCreationPanel` and `KeywordSearchPanel`).
- Two `useState` calls (activeTile + viewState) are simpler and more React-idiomatic than a reducer with 8 action types.

**RightPanelLayout wrapper required** (Pattern Recognition Specialist):
- All existing right-panel content uses `<RightPanelLayout label="...">` wrapper from `src/components/wizard/right-panels/RightPanelLayout.tsx`.
- New right-panel JSX must also use it for consistent padding (`p-6`) and motion stagger animations.

**Font classes** (Pattern Recognition Specialist):
- Use `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body.
- Use semantic color tokens: `text-foreground`, `text-muted-foreground`, `bg-muted/50`, etc.
- No raw color values (`text-neutral-*`, `bg-neutral-*` are banned per CLAUDE.md).

### Phase 4: Right Panel States — Separate Per-View useEffects

**Right panel rendering** — Separate `useEffect` hooks per view state with tight dependency arrays:

```typescript
// Browse list — only re-fires when browse data changes
useEffect(() => {
  if (viewState.view !== 'browse-list') return
  onRightPanelUpdate(
    <RightPanelLayout label="Browse articles">
      <BrowseArticleList
        articles={browseArticles}
        loading={browseLoading}
        hasMore={browseHasMore}
        onLoadMore={handleLoadMore}
        onArticleClick={handleArticleClick}
        onSearch={handleBrowseSearch}
      />
    </RightPanelLayout>,
    'step1-browse-list'  // Stable key — no data in key to avoid animation on Load More
  )
}, [viewState.view === 'browse-list', browseArticles, browseLoading, browseHasMore])

// Browse detail — only re-fires when detail article changes
useEffect(() => {
  if (viewState.view !== 'browse-detail') return
  onRightPanelUpdate(
    <RightPanelLayout label="Article detail">
      <BrowseArticleDetail
        article={viewState.detailArticle}
        cachedExtraction={extractionCache.current.get(viewState.detailArticle.news_id) ?? null}
        onExtractionLoaded={(data) => extractionCache.current.set(viewState.detailArticle.news_id, data)}
        onCreateContent={handleCreateContent}
        onBack={() => setViewState({ view: 'browse-list' })}
      />
    </RightPanelLayout>,
    `step1-detail-${viewState.detailArticle.news_id}`
  )
}, [viewState.view === 'browse-detail' && viewState.view === 'browse-detail' ? viewState.detailArticle.news_id : null])

// Research input
useEffect(() => {
  if (viewState.view !== 'research-input') return
  onRightPanelUpdate(
    <RightPanelLayout label="Research input">
      <ResearchInputPanel onSubmit={handleResearchSubmit} />
    </RightPanelLayout>,
    'step1-research-input'
  )
}, [viewState.view === 'research-input'])

// Research processing/brief — single component handles both states
useEffect(() => {
  if (viewState.view !== 'research-processing' && viewState.view !== 'research-brief') return
  onRightPanelUpdate(
    <RightPanelLayout label="Research brief">
      <ResearchBriefView
        state={viewState}
        onCreateContent={handleCreateContent}
        onTryDifferent={() => setViewState({ view: 'research-input' })}
        onCancel={handleCancelResearch}
        onRetry={handleRetryResearch}
      />
    </RightPanelLayout>,
    'step1-research-brief'
  )
}, [viewState])
```

#### Research Insights

**Why separate effects, not single switch** (Performance Oracle, Architecture Strategist):
- A single `useEffect` with 6 switch branches creates a union dependency array. When `browseArticles` updates (Load More), the research-related branches also re-evaluate — wasted work.
- Separate effects mean the `browse-list` effect depends only on browse data, the `research-processing` effect depends only on research state. Each branch has a tight, correct dependency array.
- This matches the existing pattern in Steps 2 and 4 (focused useEffect hooks with narrow deps).

**Stable right-panel keys prevent animation on data changes** (Frontend Races Reviewer):
- The current code includes `browseArticles.length` in the key, causing a 350ms fade-out-fade-in on every Load More click. Use stable keys (e.g., `'step1-browse-list'`) so AnimatePresence only animates on *view type* changes, not data changes within a view.

**AnimatePresence `mode="wait"` duration** (Framework Docs Researcher):
- Keep transition duration under 200ms (150ms ideal). Current `panelSwap` is 350ms — consider reducing for Step 1 transitions.
- Use `initial={false}` to skip enter animation on first mount.
- Known bug in motion v11.0.11-v11.0.25 with rapid state changes was fixed in v12+ (project uses v12.34.1).

**Cache ArticleDetailClient extractions** (Performance Oracle):
```typescript
// In Step1SelectArticle — ref-based cache survives keepAlive
const extractionCache = useRef<Map<string, ArticleDetailJson>>(new Map())
```
This eliminates the 1-3 second AI extraction API call on every repeat article detail view. The existing `ArticleDetailClient` already supports a `cachedData` prop (line 76) — just needs wiring.

**Components to create/modify (4 total, not 6):**

| Component | File | Purpose |
|-----------|------|---------|
| `BrowseArticleList` | Refactor existing `ArticleListView.tsx` | Existing — search bar + paginated list, click-to-detail |
| `BrowseArticleDetail` | `src/components/wizard/right-panels/BrowseArticleDetail.tsx` | NEW — hero image, metadata, ArticleDetailClient, [Create Content], [Back] |
| `ResearchInputPanel` | `src/components/wizard/right-panels/ResearchInputPanel.tsx` | NEW — Smart textarea + [Research] button + input type indicator |
| `ResearchBriefView` | `src/components/wizard/right-panels/ResearchBriefView.tsx` | NEW — Handles loading, sources-found, complete, AND error states via `Step1State` prop |

**EmptyState is inlined** (Code Simplicity Reviewer):
```typescript
// No separate component — just a JSX fragment in the 'empty' effect
if (viewState.view === 'empty') {
  onRightPanelUpdate(
    <RightPanelLayout label="Welcome">
      <div className="flex flex-col items-center justify-center h-full text-center py-16">
        <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-600 text-foreground mb-2">
          Select a source to get started
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] max-w-sm">
          Browse the A47 news feed or research any topic from the web.
        </p>
      </div>
    </RightPanelLayout>,
    'step1-empty'
  )
}
```

### Phase 5: Research & Create — Frontend Orchestration of Existing APIs

**No new API route.** The frontend orchestrates existing routes based on input type detection.

**Input detection — layered approach with URL constructor:**
```typescript
// src/lib/search/detect-input-type.ts
export type InputType = 'url' | 'topic'

export function detectInputType(raw: string): { type: InputType; normalizedUrl?: string } {
  const input = raw.trim()
  if (input.length < 4) return { type: 'topic' }

  // Layer 1: Explicit protocol
  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input)
      if (url.hostname.includes('.')) return { type: 'url', normalizedUrl: url.href }
    } catch { /* invalid URL — treat as topic */ }
  }

  // Layer 2: www. prefix
  if (/^www\./i.test(input)) {
    try {
      const url = new URL(`https://${input}`)
      return { type: 'url', normalizedUrl: url.href }
    } catch { /* fall through */ }
  }

  // Layer 3: Bare domain heuristic (e.g., "reuters.com/article/...")
  if (!input.includes(' ') && /^[^\s]+\.[a-z]{2,6}(\/|$)/i.test(input)) {
    try {
      const url = new URL(`https://${input}`)
      return { type: 'url', normalizedUrl: url.href }
    } catch { /* fall through */ }
  }

  // Layer 4: Default to topic
  return { type: 'topic' }
}
```

**Research pipeline — AbortController with request ID:**
```typescript
// Inside Step1SelectArticle or a custom hook

const abortRef = useRef<AbortController | null>(null)
const requestIdRef = useRef(0)

const handleResearchSubmit = useCallback(async (input: string) => {
  // Double-click guard
  if (isSubmittingRef.current) return
  isSubmittingRef.current = true

  // Abort any previous request
  abortRef.current?.abort()
  const controller = new AbortController()
  abortRef.current = controller
  const thisRequestId = ++requestIdRef.current

  const { type, normalizedUrl } = detectInputType(input)

  setViewState({ view: 'research-processing', query: input })
  setActiveTile('research')

  try {
    if (type === 'url') {
      // URL path: single call to /api/search/process
      const res = await fetch('/api/search/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalizedUrl, title: '', keyword: input, source_name: '' }),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`Research failed (${res.status})`)
      if (requestIdRef.current !== thisRequestId) return

      const data = await res.json()
      // Fetch the inserted article from Supabase
      const article = await fetchArticleById(data.news_id)
      if (requestIdRef.current !== thisRequestId) return

      setViewState({ view: 'research-brief', researchBrief: article })
    } else {
      // Topic path: Phase 1 (keyword search) → Phase 2 (process best sources)
      // Phase 1
      const res1 = await fetch('/api/search/keyword', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: input }),
        signal: controller.signal,
      })
      if (!res1.ok) throw new Error(`Search failed (${res1.status})`)
      if (requestIdRef.current !== thisRequestId) return

      const { results: sources } = await res1.json()
      // Update UI with sources (still in 'research-processing' view, but component shows sources)

      if (controller.signal.aborted) return

      // Phase 2: Use existing topic route (does Grok research + Claude synthesis + INSERT)
      const res2 = await fetch('/api/search/topic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: input }),
        signal: controller.signal,
      })
      if (!res2.ok) throw new Error(`Research failed (${res2.status})`)
      if (requestIdRef.current !== thisRequestId) return

      const { article } = await res2.json()
      setViewState({ view: 'research-brief', researchBrief: article })
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return
    if (requestIdRef.current !== thisRequestId) return
    // Error handling — show error in research brief component
    // (handled by ResearchBriefView's error state)
  } finally {
    isSubmittingRef.current = false
  }
}, [])
```

#### Research Insights

**Why no new API route** (Code Simplicity Reviewer, Architecture Strategist):
- `/api/search/topic` already does the full pipeline (Grok research + Claude synthesis + INSERT) in one call.
- `/api/search/keyword` already does Phase 1 (Grok web search returning source URLs).
- `/api/search/process` already does URL scrape + deep research + synthesis + INSERT.
- Creating a fourth "uber" route duplicates logic from 3 existing routes. Instead, extract shared logic to a server-side utility if needed later.

**Why single AbortController for the chain** (Framework Docs Researcher, Best Practices Researcher):
- Pass the same `signal` to all fetches in the sequence. Calling `abort()` once cancels whichever fetch is active.
- Use `requestIdRef` to prevent stale responses — if the user submits a new query, the old request's `.then()` checks the ID and bails.
- Always check `signal.aborted` between phases to prevent starting Phase 2 after the user canceled during Phase 1.

**CRITICAL: Existing KeywordSearchPanel has no AbortController** (Frontend Races Reviewer):
- The current `handleSearch` and `handleProcess` in `KeywordSearchPanel.tsx` use bare `fetch()` with no signal.
- If the user navigates away mid-fetch, the response arrives to a dead handler.
- If the user double-clicks Search, two concurrent fetches race — the slower one overwrites results from the faster one.
- The new implementation MUST use the AbortController + ref guard pattern.

**Input sanitization at API boundary** (Institutional Learnings):
- Sanitize user input before sending to API: `.trim()`, length limit (500 chars), strip control characters.
- Server-side routes should also validate (existing routes already do this).

**URL detection security** (Security Sentinel):
- The `detectInputType` function intentionally rejects non-HTTP protocols (`file:`, `javascript:`, `data:`).
- The API route should ALSO validate the URL server-side before making any HEAD/scrape requests (SSRF protection).
- Existing `/api/search/process` already has URL validation — no regression.

**maxDuration for API routes** (Performance Oracle, Architecture Strategist):
- The existing `/api/search/topic/route.ts` sets `export const maxDuration = 120`. This is already in place and handles the 15-20s Phase 2 latency.
- No new route = no new maxDuration needed.

### Phase 6: URL Parameter Compatibility

**`?article=<id>`:** Pre-fetch the article, set `wizardData.article`, activate Browse Feed tile, show State B (article detail) with [Create Content] button.

**`?search=true`:** Activate Research & Create tile, show State C (search input).

**Implementation with ref guard (not empty deps useEffect):**
```typescript
// In Step1SelectArticle.tsx
const hasInitialized = useRef(false)

useEffect(() => {
  if (hasInitialized.current) return
  if (wizardData.article && viewState.view === 'empty') {
    hasInitialized.current = true
    setActiveTile('browse')
    setViewState({ view: 'browse-detail', detailArticle: wizardData.article })
  } else if (autoOpenSearch && viewState.view === 'empty') {
    hasInitialized.current = true
    setActiveTile('research')
    setViewState({ view: 'research-input' })
  }
}, [wizardData.article, autoOpenSearch])
```

#### Research Insights

**Why ref guard instead of empty deps** (TypeScript Reviewer):
- An empty dependency array (`[]`) that reads `wizardData.article` triggers the `exhaustive-deps` lint rule.
- If `wizardData.article` is loaded asynchronously (e.g., from URL params that resolve after mount), the effect misses it.
- A ref guard is explicit: "run once, but wait for data to be available."

### Phase 7: Processing State & Error Handling

**Processing lock:** When research is in progress (`viewState.view === 'research-processing'`), both tile buttons are disabled via `disabled={isProcessing}` with `opacity-50 pointer-events-none`.

**Cancel button:** Inside `ResearchBriefView` (which handles processing AND complete states), a cancel button calls `abortRef.current?.abort()` and transitions back to `{ view: 'research-input' }`.

**Simplified error handling — single retry:**
```typescript
// On any error, show error message + [Retry] + [Try Different Query]
// Retry re-runs the entire research from scratch (both phases)
// No partial Phase 2 retry — saves 3-5 seconds but not worth the complexity for v1
catch (err) {
  if (err instanceof DOMException && err.name === 'AbortError') return
  if (requestIdRef.current !== thisRequestId) return
  setError(err instanceof Error ? err.message : 'Research failed. Please try again.')
}
```

#### Research Insights

**Why single retry instead of partial Phase 2 retry** (Code Simplicity Reviewer):
- Phase 1 takes 3-5 seconds. Re-running both phases costs 3-5 extra seconds.
- In exchange, the plan avoids: separate error UI for "Phase 1 ok, Phase 2 failed", passing Phase 1 results to Phase 2 retry, three distinct error states each with different UI.
- Single retry: one error state, one retry path. Defer partial retry to v2 if users complain about re-running Phase 1.

**AbortController cleanup on unmount** (Frontend Races Reviewer):
```typescript
useEffect(() => {
  return () => {
    abortRef.current?.abort()
  }
}, [])
```

**Stale closure prevention** (Institutional Learnings from `use-callback-stale-closure-video-autosave-failure.md`):
- Any callback invoked after an AbortController-guarded fetch may see stale state.
- Use the ref pattern: store the latest callback in a `useRef`, sync via `useEffect`, call through the ref.
- Or pass data as explicit parameters rather than capturing from closure scope.

**Auth guards on API calls** (Institutional Learnings from `inconsistent-error-sanitization-and-auth-guards.md`):
- Every API route must call `supabase.auth.getUser()` and return 401 if `!user`.
- Never return `error.message` directly to the client — use generic user-facing message.
- The existing routes already do this — no regression.

**Supabase query safety** (Institutional Learnings from `supabase-table-name-mismatch.md`):
- Always check the `error` field alongside `data`. Don't treat empty data as the only failure signal.
- Use the correct table name (`news`, not `news_articles`).

### Phase 8: Progressive Loading UI for Research Brief

The `ResearchBriefView` component handles 4 states: processing, sources-found, complete, and error. Use fixed-height containers and skeleton-to-content transitions.

```typescript
// ResearchBriefView.tsx — single component, multiple visual states
interface ResearchBriefViewProps {
  state: Step1State  // 'research-processing' | 'research-brief'
  sources?: Array<{ name: string; url: string; date: string }>
  error?: string
  onCreateContent: (article: WizardArticle) => void
  onTryDifferent: () => void
  onCancel: () => void
  onRetry: () => void
}
```

#### Research Insights

**Skeleton-to-content transition best practices** (Best Practices Researcher):
- Use `min-h-[480px]` on the outer container to reserve space and prevent layout shift.
- Skeleton block dimensions must match content dimensions (same `h-*` and `w-*`).
- Use `AnimatePresence mode="wait"` with 150ms fade transitions (not 350ms).
- Show stepped progress indicator (dots: Searching → Sources found → Brief ready) instead of percentage bar.

**Elapsed timer pattern** — reuse from existing `TopicCreationPanel.tsx` (lines 50-56): `setInterval` + cleanup with `clearInterval` in the `finally` block and on unmount.

---

## System-Wide Impact

- **Right-panel callback pattern**: No change to the cross-panel communication architecture. Step1 continues to call `onRightPanelUpdate(content, key)`. The only change is that Step 1 uses local state (preserved by keepAlive) instead of `wizardData` for view tracking.
- **Error propagation**: API errors bubble up to the `ResearchBriefView` component, which handles display and retry. No changes to global error handling.
- **State lifecycle risks**: Research Brief articles are INSERT'd into `news` table by existing API routes. If the user abandons the wizard after research completes, the article exists in the DB but is never used in a run. This is the same behavior as the current topic flow — no regression.
- **API surface parity**: No new API routes. The automation pipeline (`src/lib/automation/article-selector.ts`) queries the `news` table directly — no impact.
- **Existing components preserved**: `KeywordSearchPanel.tsx` and `TopicCreationPanel.tsx` are no longer rendered in Step 1 but remain in the codebase. Delete in a follow-up cleanup PR after confirming no other consumers.
- **keepAlive memory**: Step 1 stays mounted when navigating to Steps 2-6. This keeps the Supabase client instance and browse article state in memory. The memory footprint is small (article list is paginated at 9-27 items) and matches the existing keepAlive behavior of Step 6 (content generation).

## Acceptance Criteria

### Functional Requirements
- [x] Step 1 left panel shows exactly two tiles (Browse Feed, Research & Create) at all times
- [x] Left panel never replaces its content with article lists, search panels, or detail views
- [x] Browse Feed: right panel shows article list with client-side search, clicking article shows detail
- [x] Research & Create: right panel shows smart textarea; typing text triggers topic research, pasting URL triggers URL research
- [x] Progressive Research Brief: skeleton -> sources -> complete brief (using existing API routes)
- [x] "Create Content" on article detail or Research Brief advances directly to Step 2 (no confirmation)
- [x] Back-navigation from Step 2 restores the exact right-panel view (via keepAliveStepIds)
- [x] Processing state grays out both tiles on left panel with elapsed timer
- [x] Cancel button available during processing; aborts in-flight API calls
- [x] `?article=<id>` shows article detail on right panel with Browse Feed active
- [x] `?search=true` opens Research & Create input on right panel

### Error Handling
- [x] Research failure: error message with [Retry] and [Try Different Query] buttons
- [x] Network error: generic error with [Retry] and [Try Different Query]
- [x] Empty browse feed: "No articles found" message
- [x] Double-click on Research: ref guard prevents concurrent submissions
- [x] Component unmount during processing: AbortController cancels in-flight fetches

### Quality Gates
- [x] No TypeScript errors (`npm run build` passes)
- [x] All existing wizard steps (2-6) unaffected by Step 1 changes
- [x] `WizardArticle` type unchanged — Research Brief maps to existing interface
- [x] Existing `/api/search/keyword`, `/api/search/process`, `/api/search/topic` routes remain functional
- [x] No new fields added to `WizardData` (state preserved via keepAlive)
- [x] All right-panel content wrapped in `<RightPanelLayout>` (consistent with other steps)
- [x] `ArticleDetailClient` extraction results cached via ref (no re-fetch on repeat views)

## Implementation Order

1. **keepAliveStepIds** — Add `'article'` to keepAliveStepIds in `ContentWizard.tsx` (one-line change, verify state survives back-nav)
2. **Types** — Add `Step1State` discriminated union and `Step1ActiveTile` to `wizard.ts`
3. **Left panel rewrite** — Rewrite `Step1SelectArticle.tsx` with 2 tiles, `useState` for activeTile + viewState, separate per-view `useEffect` hooks
4. **Browse panels** — Refactor `ArticleListView` → `BrowseArticleList`, create `BrowseArticleDetail` with extraction caching
5. **Research input panel** — Create `ResearchInputPanel` with smart textarea, `detectInputType` indicator
6. **Research pipeline** — Wire up AbortController + requestId pattern for existing API route orchestration
7. **Research brief view** — Create `ResearchBriefView` handling loading, sources, complete, and error states
8. **URL param compatibility** — Wire `?article=<id>` and `?search=true` with ref guard initialization
9. **Polish** — Transitions (150ms), loading skeletons, elapsed timer, stable right-panel keys

## Deferred to v2

These features were evaluated and explicitly deferred to keep v1 simple:

| Feature | Reason | Effort |
|---------|--------|--------|
| Recent searches (localStorage) | Nice-to-have, no user data exists on day one | ~80 LOC + hook |
| Article count below Browse tile | Cosmetic, requires extra Supabase call | ~15 LOC + query |
| Partial Phase 2 retry | Saves 3-5s on rare failure; adds 3 error states | ~50 LOC |
| New unified `/api/search/research` route | Existing routes work fine; avoids 4th API surface | ~200 LOC |
| `useSyncExternalStore` for localStorage | Only needed when recent searches ships | ~100 LOC |
| Cross-tab sync for recent searches | Only if localStorage is added | ~30 LOC |

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| Large refactor of Step1SelectArticle.tsx (~500 lines) | Implementation order ensures each phase is independently testable |
| keepAlive memory: Step 1 stays mounted | Article list is paginated (max 27 items); same pattern as Step 6 keepAlive |
| Mobile layout (right panel is `hidden md:flex`) | Out of scope — existing limitation, not a regression. Flag for follow-up. |
| Stale closures in async callbacks | Use ref pattern + requestId ref (documented in institutional learnings) |
| Existing KeywordSearchPanel race conditions | Not carried forward — new implementation uses AbortController from day one |

## Open Questions (Decided)

| Question | Decision | Rationale |
|----------|----------|-----------|
| State persistence mechanism? | `keepAliveStepIds` (not WizardData) | One-line change, zero type pollution, matches Step 6 pattern |
| New unified API or reuse existing routes? | Reuse existing routes | Zero new API surface, existing routes already tested, frontend orchestrates |
| Does user select from search results? | No — AI synthesizes from best sources automatically | Brainstorm explicitly removes manual URL selection step |
| Where are recent searches stored? | Deferred to v2 | Focus on core UX first; add localStorage hook later if users need it |
| What if Phase 1 ok but Phase 2 fails? | Single retry (re-run both phases) | Partial retry saves 3-5s but adds significant complexity |
| `?article=<id>` behavior? | Show State B (article detail) with Browse Feed active | Preserves existing Library/History links |
| Mobile layout? | Out of scope — no regression from current behavior | Current wizard already hides right panel on mobile |
| Cancel during processing? | Cancel button on right panel; AbortController aborts fetch | Users should never be trapped in processing |
| Empty state content? | Inline JSX in Step1 (no separate component) | 10 lines of JSX, not worth a file |
| How many right-panel components? | 4 (not 6) — merged Processing+Brief, inlined Empty | Simplicity reviewer recommendation |

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-03-02-step1-source-selection-ux-brainstorm.md](../brainstorms/2026-03-02-step1-source-selection-ux-brainstorm.md) — Key decisions carried forward: two-tile layout, persistent left panel, workspace right panel, direct advancement (no confirmation), state persistence, two-phase research

### Internal References
- Architecture: [docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md](../solutions/architecture-decisions/wizard-right-panel-context-redesign.md) — Callback pattern for cross-panel communication (portals and animated width rejected)
- Keep-alive pattern: [docs/solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md](../solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md) — Mount once, hide via CSS to preserve async work
- Code quality: [docs/solutions/code-quality/wizard-component-refactoring-type-safety-duplication.md](../solutions/code-quality/wizard-component-refactoring-type-safety-duplication.md) — Component extraction patterns, shared UI utilities
- Stale closures: [docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md](../solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md) — Ref pattern for callbacks in async contexts
- Auth guards: [docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md](../solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md) — Every API route needs auth + error sanitization
- Table names: [docs/solutions/database-issues/supabase-table-name-mismatch-content-runs-vs-runs.md](../solutions/database-issues/supabase-table-name-mismatch-content-runs-vs-runs.md) — Always check error field, use correct table names

### External References
- React 18 Auto-Batching: [reactwg/react-18 discussions/21](https://github.com/reactwg/react-18/discussions/21)
- AbortController MDN: [developer.mozilla.org/en-US/docs/Web/API/AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)
- Motion AnimatePresence: [motion.dev/docs/react-animate-presence](https://motion.dev/docs/react-animate-presence)
- React "You Might Not Need an Effect": [react.dev/learn/you-might-not-need-an-effect](https://react.dev/learn/you-might-not-need-an-effect)
- Supabase `.select()` with count: [supabase.com/docs/reference/javascript/select](https://supabase.com/docs/reference/javascript/select)

### Key Files
- `src/components/wizard/ContentWizard.tsx` — Wizard orchestrator (keepAliveStepIds, right panel callback)
- `src/components/wizard/Step1SelectArticle.tsx` — Primary file to rewrite
- `src/types/wizard.ts` — WizardData type definition, Step1State type
- `src/components/wizard/KeywordSearchPanel.tsx` — Existing search panel (logic reference)
- `src/components/wizard/TopicCreationPanel.tsx` — Existing topic panel (AbortController reference)
- `src/components/wizard/right-panels/RightPanelLayout.tsx` — Wrapper for all right panel content
- `src/app/api/search/keyword/route.ts` — Grok web search (Phase 1 for topic path)
- `src/app/api/search/process/route.ts` — Scrape + deep research (Phase 2 for URL path)
- `src/app/api/search/topic/route.ts` — Topic research + synthesis (Phase 2 for topic path)
