---
title: "Wizard Step 1 UX Redesign: Tile Consolidation & State Persistence"
category: architecture-decisions
tags: [wizard, react, state-management, keepalive, discriminated-union, abort-controller, ux-redesign, right-panel]
module: ContentWizard
symptom: "Step 1 had fragmented UX — 3 tiles with redundant UI, keyword search was a separate panel, no unified research flow, right panel lost content on back-navigation"
root_cause: "Original Step 1 used a useReducer with 8 action types and 3 tiles (Browse, Search, Research) that had overlapping responsibilities. WizardAccordion keepAlive kept components mounted but ContentWizard's step-change useEffect cleared right panel content, losing context on back-navigation."
date_solved: 2026-03-02
files_changed:
  - src/types/wizard.ts
  - src/components/wizard/Step1SelectArticle.tsx
  - src/components/wizard/ContentWizard.tsx
  - src/lib/search/detect-input-type.ts
  - src/components/wizard/right-panels/BrowseArticleDetail.tsx
  - src/components/wizard/right-panels/ResearchInputPanel.tsx
  - src/components/wizard/right-panels/ResearchBriefView.tsx
---

# Wizard Step 1 UX Redesign: Tile Consolidation & State Persistence

## Problem

Step 1 of the content creation wizard had a fragmented user experience:

1. **Three tiles** (Browse A47 Articles, Search the Web, Research & Create) with overlapping responsibilities
2. **Keyword search** was a separate panel that duplicated the research flow
3. **useReducer with 8 action types** made state transitions hard to follow
4. **Right panel content was lost** on back-navigation because ContentWizard's `useEffect` clears `rightPanelContent` on step change, but keepAlive keeps Step 1 mounted
5. No URL detection — users couldn't paste a URL and have it auto-detected as a source

## Investigation Steps

1. Read ContentWizard.tsx to understand the keepAlive mechanism — `keepAliveStepIds` keeps components mounted via CSS `hidden` class
2. Traced the right panel clearing: ContentWizard has a `useEffect` that resets `rightPanelContent` whenever `currentStep` changes
3. Read WizardAccordion to confirm keepAlive behavior — content div toggles between `hidden` and visible classes
4. Studied existing patterns in TopicCreationPanel (AbortController usage) and ArticleListView (RightPanelLayout wrapping)
5. Read API routes (`/api/search/keyword`, `/api/search/topic`, `/api/search/process`) to understand the research pipeline

## Root Cause

The core architectural issue was the mismatch between **keepAlive mounting** and **right panel lifecycle**:

- WizardAccordion keepAlive keeps Step 1's React tree alive (state preserved) when navigating to Steps 2-5
- But ContentWizard's `useEffect` clears `rightPanelContent` on step transitions
- When the user navigates back to Step 1, the component is still mounted with its state intact, but the right panel is empty
- There was no mechanism for a keepAlive step to "re-push" its right panel content when becoming active again

## Solution

### 1. Discriminated Union for Step 1 View State

Replaced the 8-action `useReducer` with a simple `Step1State` discriminated union type that makes impossible states unrepresentable:

```typescript
// src/types/wizard.ts
export type Step1State =
  | { view: 'empty' }
  | { view: 'browse-list' }
  | { view: 'browse-detail'; detailArticle: WizardArticle }
  | { view: 'research-input' }
  | { view: 'research-processing'; query: string }
  | { view: 'research-brief'; researchBrief: WizardArticle }

export type Step1ActiveTile = 'browse' | 'research'
```

### 2. isActive Prop + syncRightPanel Re-sync

Added an `isActive` prop to Step1SelectArticle and a centralized `syncRightPanel()` function:

```typescript
// ContentWizard.tsx
<Step1SelectArticle
  {...stepProps}
  isActive={currentStep?.id === 'article'}
/>

// Step1SelectArticle.tsx
const syncRightPanel = useCallback(() => {
  switch (viewState.view) {
    case 'browse-list':
      onRightPanelUpdate(<ArticleListView ... />, 'browse-list')
      break
    case 'browse-detail':
      onRightPanelUpdate(<BrowseArticleDetail ... />, 'browse-detail')
      break
    // ... all other states
  }
}, [viewState, activeTile, /* deps */])

// Re-sync when becoming active again after back-navigation
useEffect(() => {
  if (isActive) syncRightPanel()
}, [isActive, syncRightPanel])
```

### 3. Two-Tile Persistent Layout

Consolidated 3 tiles into 2 persistent tiles on the left panel:
- **Browse Feed**: Shows ArticleListView in right panel, click-through to BrowseArticleDetail
- **Research & Create**: Smart textarea with URL/topic detection, research pipeline, brief display

### 4. AbortController + requestIdRef for Race Conditions

Three-layer protection for the research pipeline:

```typescript
const abortControllerRef = useRef<AbortController | null>(null)
const requestIdRef = useRef(0)

async function handleResearchSubmit(input: string) {
  // Cancel any in-flight request
  abortControllerRef.current?.abort()
  abortControllerRef.current = new AbortController()
  const thisRequestId = ++requestIdRef.current

  // ... fetch with signal: abortControllerRef.current.signal

  // Ignore stale responses
  if (requestIdRef.current !== thisRequestId) return
}
```

### 5. URL Detection Utility

Layered URL detection with progressive heuristics:

```typescript
// src/lib/search/detect-input-type.ts
export function detectInputType(raw: string): { type: InputType; normalizedUrl?: string } {
  // Layer 1: Explicit protocol (https://...)
  // Layer 2: www. prefix (www.example.com)
  // Layer 3: Bare domain heuristic (reuters.com/article/...)
  // Layer 4: Default to topic
}
```

### 6. Extraction Caching

Article detail extractions are cached in a `useRef<Map<string, ArticleDetailJson>>` so revisiting an article doesn't re-fetch the AI extraction.

## Key Architectural Decisions

| Decision | Rationale |
|----------|-----------|
| Discriminated union over useReducer | Fewer possible states, TypeScript enforces valid transitions |
| `isActive` prop over event bus | Explicit, testable, follows React data flow |
| Centralized `syncRightPanel()` | Single source of truth for all right panel content |
| keepAlive for Step 1 | Preserves search results, research state, scroll position |
| No new API routes | Reuses existing `/api/search/keyword`, `/api/search/topic`, `/api/search/process` |
| Extraction cache via useRef | Survives re-renders, doesn't trigger them, lives as long as component |

## Prevention Strategies

### 1. keepAlive + Right Panel Pattern
Any future step added to `keepAliveStepIds` MUST also receive an `isActive` prop and implement a `syncRightPanel()` re-sync effect. Without this, the right panel will go blank on back-navigation.

### 2. Discriminated Union for Multi-View Components
When a component has multiple visual states, prefer a discriminated union type over boolean flags or string enums. The TypeScript compiler will enforce exhaustive handling.

### 3. AbortController for Sequential API Calls
Any component that makes API calls in response to user input should use AbortController + requestId pattern to prevent race conditions from rapid submissions.

### 4. Single syncRightPanel Function
When a step component pushes different content to the right panel based on its internal state, centralize all `onRightPanelUpdate` calls in one function. This makes it easy to audit what content each state produces and ensures the re-sync effect stays in sync.

### 5. Watch for Double-Wrapping
Some right panel components (like ArticleListView) already wrap themselves in `<RightPanelLayout>`. Always check before adding an outer wrapper — double padding is a subtle visual bug.

### 6. Dependency Array Vigilance
When adding props derived from parent state (like `isActive={currentStep?.id === 'article'}`), always check if the parent's `useCallback`/`useMemo` needs the new dependency. Missing `currentStep` in `renderStepContent`'s deps caused stale closures.

## Cross-References

- **Related pattern**: `src/components/wizard/right-panels/RecipeCard.tsx` — Steps 1-3 context accumulator
- **keepAlive source**: `src/components/ui/wizard-accordion.tsx` — Line 142, CSS-based show/hide for keepAlive
- **Brainstorm**: `docs/brainstorms/2026-03-02-step1-source-selection-ux-brainstorm.md`
- **Plan**: `docs/plans/2026-03-02-feat-step1-source-selection-ux-redesign-plan.md`
- **Previous right panel redesign**: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
- **PR**: #72 (merged to main)

## Files Changed

| File | Change |
|------|--------|
| `src/types/wizard.ts` | Added `Step1State` discriminated union, `Step1ActiveTile` type |
| `src/components/wizard/Step1SelectArticle.tsx` | Full rewrite: 2-tile layout, syncRightPanel, research pipeline |
| `src/components/wizard/ContentWizard.tsx` | Added `'article'` to keepAliveStepIds, `isActive` prop |
| `src/lib/search/detect-input-type.ts` | New utility: layered URL/topic detection |
| `src/components/wizard/right-panels/BrowseArticleDetail.tsx` | New: article detail view with cached extraction |
| `src/components/wizard/right-panels/ResearchInputPanel.tsx` | New: smart textarea with URL/topic indicator |
| `src/components/wizard/right-panels/ResearchBriefView.tsx` | New: processing skeleton, brief display, error handling |
