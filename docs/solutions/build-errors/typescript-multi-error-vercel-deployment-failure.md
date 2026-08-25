---
title: "Vercel deployment build failures: invalid Button props, missing type export, wrong import paths"
date: 2026-03-06
category: build-errors
severity: high
component: multi-component (lens, rag, wizard, types)
tags:
  - typescript
  - vercel-deployment
  - shadcn-ui
  - button-variants
  - import-paths
  - type-exports
  - strict-mode
symptoms:
  - "Property 'isLoading' does not exist on type Button"
  - "Type '\"primary\"' is not assignable to type variant"
  - "Module '\"@/types/brand-rag\"' has no exported member 'YouTubeAnalysis'"
  - "Module '\"./ContentWizard\"' declares 'WizardData' locally, but it is not exported"
  - "'synthesis.content_analysis.main_topics.length' is possibly 'undefined'"
root_cause: "Accumulated type mismatches from feature branch drift — non-existent Button props, missing type export, stale import paths, and nullable array length checks failing strict mode"
time_to_resolve: 15-30 minutes
---

# Vercel Deployment Build Failures: Multiple TypeScript Errors

## Problem

The most recent Vercel deployment on the `video-generation` branch failed with **Error** status. The build could not compile due to 6 TypeScript errors across 5 files. These errors did not surface during `next dev` because the dev server does not perform full type checking — only `next build` (used by Vercel) runs `tsc`.

### Error Messages

1. `Property 'isLoading' does not exist on type 'IntrinsicAttributes & ButtonProps'` — LensEditor.tsx:187
2. `Type '"primary"' is not assignable to type '"link" | "secondary" | "destructive" | "default" | "outline" | "ghost"'` — LensEditor.tsx:191
3. `Module '"@/types/brand-rag"' has no exported member 'YouTubeAnalysis'` — YouTubeAnalysisView.tsx:27
4. `Module '"./ContentWizard"' declares 'WizardData' locally, but it is not exported` — Step6ReviewStoryboard.tsx:6
5. Same as #4 — Step7GenerateContent.tsx:13
6. `'synthesis.content_analysis.main_topics.length' is possibly 'undefined'` — YouTubeAnalysisView.tsx:115

## Root Cause

The `video-generation` branch accumulated TypeScript errors across multiple files due to three categories of issues:

1. **API mismatches with shadcn/ui**: The `Button` component was used with props (`isLoading`) and variants (`"primary"`) that don't exist in the project's shadcn/ui configuration. These likely came from copying patterns from a different UI library.

2. **Missing type exports**: The `YouTubeAnalysis` interface was used in `YouTubeAnalysisView.tsx` but never defined in `@/types/brand-rag.ts`. Similarly, `WizardData` was imported from `./ContentWizard` which doesn't re-export it — the canonical export lives at `@/types/wizard`.

3. **Strict null checks**: TypeScript strict mode rejects `someArray?.length > 0` because `undefined > 0` is a type error. The compiler needs explicit nullish handling.

## Solution

### Fix 1: Remove `isLoading` prop from Button (LensEditor.tsx)

shadcn/ui `Button` has no `isLoading` prop. Use conditional children text instead:

```tsx
// Before (broken)
<Button isLoading={isSaving}>Save Version</Button>

// After (fixed)
<Button disabled={isSaving}>{isSaving ? 'Saving...' : 'Save Version'}</Button>
```

### Fix 2: Replace `variant="primary"` with `variant="default"` (12 instances across 3 files)

Valid shadcn/ui Button variants: `default`, `destructive`, `outline`, `secondary`, `ghost`, `link`. There is no `"primary"`.

```tsx
// Before
<Button variant="primary">Generate</Button>

// After
<Button variant="default">Generate</Button>
```

Files affected:
- `Step6ReviewStoryboard.tsx` — 7 instances
- `Step7GenerateContent.tsx` — 4 instances
- `LensEditor.tsx` — 1 instance

### Fix 3: Add `YouTubeAnalysis` type to `src/types/brand-rag.ts`

The interface was derived from actual usage patterns in `YouTubeAnalysisView.tsx` (field access, array maps, nested objects). Added a 68-line interface covering metadata, transcript, visual_analysis, and synthesis sections.

### Fix 4: Correct `WizardData` import path (Step6 and Step7)

```tsx
// Before (broken — ContentWizard doesn't export WizardData)
import type { WizardData } from './ContentWizard'

// After (correct canonical location)
import type { WizardData } from '@/types/wizard'
```

### Fix 5: Fix strict null array checks (YouTubeAnalysisView.tsx)

```tsx
// Before (type error under strict mode)
{analysis.main_topics?.length > 0 && analysis.main_topics.map(v => ...)}

// After (explicit nullish coalescing + non-null assertion)
{(analysis.main_topics?.length ?? 0) > 0 && analysis.main_topics!.map(v => ...)}
```

The `!` assertion is safe because the length check already guards against `undefined`.

## Investigation Steps

1. Ran `vercel ls` to confirm the failed deployment on `video-generation` branch (Error status)
2. Attempted to retrieve Vercel build logs via API — blocked by team authentication scope
3. Ran `npm run build` locally to reproduce the TypeScript errors
4. Fixed errors iteratively: each build surfaces the first fatal error, fix it, re-run, find the next
5. Sequence: `isLoading` prop → `variant="primary"` → missing `YouTubeAnalysis` type → wrong `WizardData` import (x2) → strict null array checks
6. After all fixes, `npm run build` completed successfully
7. Pushed to remote, Vercel deployment succeeded (Ready status)

## Prevention Strategies

### Pre-Push Build Gate (Highest Impact)
Add a Git pre-push hook that runs `tsc --noEmit` before allowing a push:

```bash
# .husky/pre-push
npm run typecheck
```

```json
"scripts": {
  "typecheck": "tsc --noEmit"
}
```

This single measure would have caught all five error categories.

### Run `npm run build` Before Pushing Feature Branches
Not just `tsc --noEmit` — a full `next build` catches additional issues like Server/Client component boundary violations. Make this a habit for any branch about to be pushed.

### Avoid Guessing Component APIs
shadcn/ui components live in `src/components/ui/`. Before adding a prop like `isLoading`, check if `button.tsx` actually accepts it. The valid variants are defined in the `buttonVariants` cva call.

### Export Types from Central Locations
For shared types, always export from `src/types/`. Don't import types from component files that only consume them — import from the canonical type definition file.

### IDE Discipline
- Address TypeScript red squiggles immediately rather than deferring
- Use "Go to Definition" to verify component APIs before using unfamiliar props
- Deferred errors accumulate into exactly the kind of batch failure that occurred here

## Related Documentation

- [next-dynamic-ssr-false-server-component.md](../build-errors/next-dynamic-ssr-false-server-component.md) — Similar Vercel build failure pattern
- [commented-out-return-void-jsx-component.md](../build-errors/commented-out-return-void-jsx-component.md) — TypeScript type error from JSX patterns
- [wizard-component-refactoring-type-safety-duplication.md](../code-quality/wizard-component-refactoring-type-safety-duplication.md) — WizardData type safety improvements
- CLAUDE.md: TypeScript gotchas section, Deployment constraint about `next/dynamic`

## Files Changed

- `src/components/lens/LensEditor.tsx`
- `src/components/rag/YouTubeAnalysisView.tsx`
- `src/components/wizard/Step6ReviewStoryboard.tsx`
- `src/components/wizard/Step7GenerateContent.tsx`
- `src/types/brand-rag.ts`
