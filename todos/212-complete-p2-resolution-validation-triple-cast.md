---
status: pending
priority: p2
issue_id: "212"
tags: [code-review, typescript, type-safety]
---

## Problem Statement

Resolution validation in both `route.ts` and `VideoGeneratorForm.tsx` uses an identical triple-cast chain that is duplicated and fragile: `(validResolutions as readonly string[]).includes(safeOptions.resolution as string) ? (safeOptions.resolution as SeedanceResolution) : '720p'`.

## Findings

The triple-cast pattern appears in two locations:

1. `src/app/api/ai-videos/route.ts` - server-side validation
2. `src/components/ai-videos/VideoGeneratorForm.tsx` - client-side validation

Each location independently casts the `validResolutions` array to `readonly string[]`, the resolution value to `string`, and the result back to `SeedanceResolution`. This pattern:

- Bypasses TypeScript's type safety with three separate `as` casts
- Is duplicated across server and client code
- Would need updating in two places if the resolution type changes

## Proposed Solutions

Extract a type guard function into the shared model definitions file:

```typescript
function isSeedanceResolution(value: unknown): value is SeedanceResolution {
  return typeof value === 'string' && SEEDANCE_RESOLUTIONS.includes(value as SeedanceResolution);
}
```

Use this guard in both locations with zero `as` casts.

## Technical Details

- **Files affected:**
  - `src/lib/ai/ai-video-models.ts` (add type guard function)
  - `src/app/api/ai-videos/route.ts` (replace triple-cast with type guard)
  - `src/components/ai-videos/VideoGeneratorForm.tsx` (replace triple-cast with type guard)
- **Current pattern:** Three `as` casts per validation site
- **Proposed pattern:** Single type guard function, zero casts at call sites

## Acceptance Criteria

- [ ] A `isSeedanceResolution` type guard is exported from `src/lib/ai/ai-video-models.ts`
- [ ] No `as` casts for resolution validation remain in `route.ts` or `VideoGeneratorForm.tsx`
- [ ] Type guard is used in both server and client validation locations
- [ ] Runtime behavior is identical (defaults to `'720p'` for invalid values)
