# Task 5 — Curated inspiration Home and variation sheet

## Delivered

- Replaced the legacy creator launcher Home with a searchable curated inspiration surface.
- Added a versioned local catalog of six image/video entries. Every entry uses a semantic placeholder state, has accessible copy, uses a unique ID and ISO publication date, and contains no remote or user-owned media URL.
- Added a CSS-column gallery that starts as two columns on mobile and uses the existing `InspirationPlaceholder` for every preview. Video placeholders explicitly state that preview playback is unavailable.
- Added For you, Trending, and New filters; case-insensitive search; and a deterministic empty state.
- Added a compact fixed composer above the mobile bottom-navigation clearance. It supplies Image/Video mode and prompt to the existing `saveCreationPrefill` flow, then routes to the selected studio.
- Added an accessible variation bottom sheet using the existing `BottomSheet`/shadcn Sheet primitive. It provides source preview, editable prompt, Image/Video mode, aspect ratio, image count, Create, and Start from scratch actions.
- Variation aspect options are drawn from the current GPT Image 2 and Seedance 2.0 registries. Image count is bounded by `maxBatchFor('seedream')`.

## Prefill boundary

Home and variation handoffs save only `mode` and `prompt` through Task 4's prefill API. The source catalog placeholder is never sent as a reference URL or attachment. Shape/count remain variation-sheet choices for the selected studio handoff and do not bypass the upload-only provider contract.

## Test-first record

### RED

Ran the Task 5 focused command after adding tests and before implementation. It failed as expected because `inspiration-catalog`, `InspirationGallery`, and `InspirationVariationSheet` did not exist; Home also lacked tabs, search, composer, and variation controls.

### GREEN

`npx vitest run src/lib/dashboard/__tests__/inspiration-catalog.test.ts src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/dashboard/__tests__/InspirationGallery.test.tsx src/components/dashboard/__tests__/InspirationVariationSheet.test.tsx`

Result: 4 files passed, 8 tests passed.

Coverage includes catalog local-placeholder invariants, gallery selection, filters/search/empty state, mobile gallery/composer classes, prompt-only prefill routing, variation prompt/mode/shape/count selection, and Start from scratch routing.

## Self-review

- Confirmed no dependencies, remote URLs, user data, cropped mockup assets, provider changes, or prefill reference images were added.
- Confirmed the Home composer reserves `pb-44` so the final gallery content is clear of the fixed composer, and the composer uses the mobile bottom-navigation safe-area offset.
- `git diff --check` passed.
- Full `npx tsc --noEmit` remains blocked by an existing error in `src/workflows/__tests__/agent-turn.test.ts:335`, where a mocked tool result no longer satisfies the current `ModelMessage` type. This task's focused tests and diff checks pass.

## Fix round 1

### RED

Added two regression tests to `DashboardCreatorHome.test.tsx` and ran:

`npx vitest run src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx`

Result: 2 failures as expected.

- `New` displayed `Field notes` and did not display newer `Coastal dispatch`, proving that the former `rank >= 4` branch selected older catalog entries.
- The outer Home container lacked `lg:pb-32`; `lg:py-10` applied only 2.5rem of desktop bottom padding while the composer remains fixed at the desktop bottom.

### GREEN

- `New` now sorts the catalog by `publishedAt` descending and selects its newest three entries before applying search.
- The Home container now uses `lg:pb-32 lg:pt-10`, reserving 8rem below the gallery for the fixed desktop composer.

Re-ran the targeted test command: 1 file passed, 6 tests passed.
