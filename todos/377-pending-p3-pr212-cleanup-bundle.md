---
name: PR #212 — Bundle of small cleanups (memoize fallback, drop redundant casts, hardcoded URL count)
description: Three small, mechanical cleanups surfaced during PR #212 review. None blocking; bundle them into a single follow-up commit.
type: cleanup
status: pending
priority: p3
issue_id: 377
tags:
  - code-review
  - pr-212
  - cleanup
  - typescript
  - performance
dependencies: []
---

# PR #212 — Bundle of small cleanups

## Problem Statement

Three independent low-risk cleanups surfaced across reviewers. Each is a few lines; bundle into one commit.

### A. Memoize the `pipelineFlags` fallback
`VideoCommandBuilder.tsx:51` — `const pipelineFlags = pipelineFlagsProp ?? []` allocates a new `[]` reference each render when the prop is undefined. This invalidates `useCallback`s downstream (`buildPipelineFlagParts` line 159), busting the `command`/`resumeCommand` memos on every URL keystroke for templates that don't define pipelineFlags.

Fix:
```ts
const pipelineFlags = useMemo(() => pipelineFlagsProp ?? [], [pipelineFlagsProp])
```

### B. Drop redundant discriminated-union casts
`VideoCommandBuilder.tsx:236, 277`:
```ts
const selectFlag = flag as PipelineFlagSelect   // redundant — `case 'select':` already narrows
const sliderFlag = flag as PipelineFlagSlider   // redundant — `case 'slider':` already narrows
```
TypeScript narrows automatically inside discriminated-union switch cases. The casts are noise and disable type-checking. Worse: if a field is renamed later, the cast still compiles but produces runtime undefined.

Fix: Delete both lines, reference `flag.choices`/`flag.min`/`flag.max`/`flag.step` directly.

### C. `articleUrls` initial state ignores `minUrls`
`VideoCommandBuilder.tsx:55` hardcodes `useState<string[]>(['', ''])` — 2 starter rows. If `minUrls=3`, the user sees 2 inputs and a warning to "add at least 3" which they have to manually click "Add story" to satisfy.

Fix:
```ts
const [articleUrls, setArticleUrls] = useState<string[]>(
  () => Array.from({ length: Math.max(minUrls, 2) }, () => '')
)
```

## Findings

- A: performance-oracle P3, kieran-typescript-reviewer P3
- B: kieran-typescript-reviewer P2 (genuine — cast disables type-checking)
- C: kieran-typescript-reviewer P3

## Recommended Action

Apply all three. ~10 lines total. Independent of P1/P2 work; can ship in any order.

## Technical Details

- Affected files: `src/components/video-templates/VideoCommandBuilder.tsx`

## Acceptance Criteria

- [ ] `useMemo` wraps the `pipelineFlagsProp ?? []` fallback.
- [ ] No `as PipelineFlagSelect` or `as PipelineFlagSlider` casts remain in `renderFlag`.
- [ ] `articleUrls` initial length honours `minUrls`.
- [ ] `npx tsc --noEmit` passes.
- [ ] No behaviour change in the templates UI.

## Work Log

- 2026-04-28 — Filed during PR #212 review.

## Resources

- PR #212: https://github.com/andreteow/a47-newsroom-platform-andre/pull/212
