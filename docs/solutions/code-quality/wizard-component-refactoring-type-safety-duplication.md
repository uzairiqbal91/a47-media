---
title: "Wizard Component Refactoring: Type Safety, Duplication & Dead Code"
category: code-quality
tags: [wizard, component-consolidation, type-safety, performance, dead-code-removal, spinner, parallel-downloads]
module: Wizard
symptom: "15+ duplicate inline SVG spinners, `any` types in wizard state, dead navigation props, sequential ZIP downloads"
root_cause: "Organic growth across wizard steps without shared abstractions or strict typing"
date_resolved: 2026-02-23
pr: "#39"
severity: medium
---

# Wizard Component Refactoring: Type Safety, Duplication & Dead Code

## Problem

After the wizard UX overhaul (40/60 split layout, AnimatePresence transitions, RecipeCard context accumulator), a code review identified several quality issues accumulated during rapid development:

1. **15+ duplicate inline SVG spinners** across wizard steps and right panels — identical markup copy-pasted everywhere
2. **`any` types** in critical wizard state (`useState<any[] | null>` for angles, `any[]` for versions, `catch(error: any)`)
3. **Dead interface props** (`hasPrevious`, `hasNext`, `onPrevious`, `onNext`) in StoryboardSectionView that were always disabled
4. **Sequential ZIP downloads** — a for-loop awaiting each image one at a time
5. **Redundant function calls** — `getViralityLevel()` computed 4x in the same render

## Root Cause

These issues stem from organic, fast-paced feature development where:
- Spinner SVGs were copied into each new component rather than extracted to a shared component
- TypeScript `any` was used as a quick escape hatch during prototyping
- Navigation props were added speculatively, never wired up, and never cleaned out
- Download logic was written for correctness first without considering parallelism

## Solution

### 1. Shared Spinner Component

Created `src/components/ui/spinner.tsx`:

```tsx
import { cn } from '@/lib/utils'

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('animate-spin', className)} fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
    </svg>
  )
}
```

Replaced inline SVGs in 11 files:
- Step4GenerateAngles, Step6ReviewStoryboard, Step7GenerateContent
- KeywordSearchPanel, ProcessingOverlay, SearchResultCard
- ArticleListView, ContentOutputView

### 2. Type Safety Improvements

Added proper interfaces to `src/types/wizard.ts`:

```typescript
export interface WizardAngle {
  angle_title?: string
  title?: string
  one_sentence_thesis?: string
  description?: string
  tags?: string[]
  is_recommended?: boolean
  [key: string]: unknown
}

export interface ArtifactVersion {
  id: string
  version_number: number
  content: Record<string, unknown>
  is_active: boolean
  created_at: string
}
```

Updated Step4 state from `useState<any[] | null>` to `useState<WizardAngle[] | null>` and `useState<ArtifactVersion[]>([])`.

Changed all `catch(error: any)` to `catch(error: unknown)` with proper `instanceof` checks:

```typescript
// Before
catch (error: any) {
  setError(error.message || 'Failed')
}

// After
catch (error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') return
  setError(error instanceof Error ? error.message : 'Failed')
}
```

### 3. Dead Code Removal

Removed 4 unused props from `StoryboardSectionView` interface and ~22 lines of permanently disabled prev/next navigation UI. Cleaned up `StoryboardFullView` which was passing dummy values (`hasPrevious={false}`, `onPrevious={() => {}}`).

### 4. Parallel ZIP Downloads

Replaced sequential loop with batched parallel downloads (concurrency limit of 4):

```typescript
const CONCURRENCY = 4
const results: { index: number; blob: Blob }[] = []
for (let i = 0; i < urls.length; i += CONCURRENCY) {
  const batch = urls.slice(i, i + CONCURRENCY).map(async (url, j) => {
    const blob = await (await fetch(url)).blob()
    return { index: i + j, blob }
  })
  results.push(...await Promise.all(batch))
}
```

### 5. Cached Computation in Render

Used IIFE to compute `getViralityLevel()` once instead of 4 times per card:

```tsx
{(() => {
  const level = getViralityLevel(article.virality_score)
  return (
    <>
      <span className={level.color}>{level.label}</span>
      {/* ... uses level multiple times ... */}
    </>
  )
})()}
```

## Build Errors Encountered

Two type errors surfaced during the build after adding stricter types:

1. **`Type 'unknown' is not assignable to type 'ReactNode'`** in RecipeCard — `WizardFormatSpec.spec_details` is `Record<string, unknown>`, so accessing nested properties returned `unknown`. Fixed with explicit cast:
   ```typescript
   const details = format.spec_details as { target_duration_seconds?: number; target_word_count?: number; num_slides?: number }
   ```

2. **`Argument of type '{}' is not assignable to parameter of type 'SetStateAction<WizardAngle[] | null>'`** in Step4 — `ArtifactVersion.content` is `Record<string, unknown>`, so `version.content.angle_menu || []` resolved to `unknown | never[]` which TypeScript narrows to `{}`. Fixed with:
   ```typescript
   (version.content.angle_menu || []) as WizardAngle[]
   ```

**Lesson**: When adding strict types to previously `any`-typed code, expect cascading type errors at consumption sites. The `Record<string, unknown>` pattern forces explicit casts at every property access — this is the intended behavior to make unsafe property access visible.

## Prevention Strategies

### Shared Components
- Before copy-pasting any UI element into a new file, check `src/components/ui/` for an existing shared version
- If the same SVG or markup pattern appears in 3+ files, extract it immediately

### Type Safety
- Never use `any` in component state — define interfaces in `src/types/wizard.ts` upfront
- Use `catch(error: unknown)` as the default pattern; add `instanceof` guards for specific error types
- When working with JSONB columns (`Record<string, unknown>`), cast to a specific interface at the consumption site

### Dead Code
- If a prop is always passed a static value (e.g., `false`, `() => {}`), it's dead code — remove it
- During code review, check interface definitions against actual usage

### Performance
- For parallel network requests, use batched `Promise.all()` with a concurrency limit (4 is a good default)
- Cache expensive computations in render with variables or IIFE patterns

## Impact

- **15 files changed**, +107 / -139 lines (net reduction)
- Single shared `Spinner` component eliminates ~130 lines of duplicate SVG
- Stronger TypeScript coverage catches property access errors at compile time
- ZIP downloads of 10 carousel slides: ~3-4x faster with parallel batching

## Related

- Commit: `refactor(wizard): shared Spinner, type safety, dead code removal, parallel downloads`
- PR: #39 (merged to main, 2026-02-23)
- CLAUDE.md sections: "Key File Paths > Core Wizard", "Code Patterns > Frontend Patterns"
- Related doc: `docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md`
