# Creator Home and Library P1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Bring the authenticated creator Home and Library surfaces into the approved mockup direction by replacing the remaining uniform/editorial presentation with a high-density visual canvas and a light creation-detail workspace.

**Architecture:** Keep the existing data, routing, generation-prefill, metadata, download, and deletion flows intact. Make presentation changes inside the creator-scoped dashboard components, using deterministic layout metadata and semantic labels so visual structure remains testable without coupling tests to every Tailwind class.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS, Radix Dialog, Vitest, Testing Library.

**Spec:** `docs/product/consumer-ui-redesign-spec.md`

## Global Constraints

- Do not change generation APIs, credit logic, metadata persistence, publishing, or route contracts.
- Keep creator typography Inter-first; retain the approved mobile Home display moment only.
- Preserve keyboard focus return, bounded previous/next navigation, optimistic favourite rollback, blob downloads, and explicit delete confirmation.
- Use semantic labels/data attributes for structural tests and keep all controls at least 44px tall.
- Do not commit unless the user explicitly requests it.

### Task 1: Make Home hero-led and denser

**Files:**
- Modify: `src/components/dashboard/__tests__/InspirationGallery.test.tsx`
- Modify: `src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx`
- Modify: `src/components/dashboard/InspirationGallery.tsx`
- Modify: `src/components/dashboard/InspirationPlaceholder.tsx`
- Modify: `src/components/dashboard/DashboardCreatorHome.tsx`

**Step 1: Write failing structural tests**

- Assert the first inspiration is marked as the featured hero and exposes the visible action “Make something like this”.
- Assert the desktop gallery advertises the hero-mosaic layout while retaining two mobile columns.
- Assert the New tab shows a useful dense set rather than only three items.

**Step 2: Run the focused tests and confirm RED**

Run: `npm test -- --run src/components/dashboard/__tests__/InspirationGallery.test.tsx src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx`

**Step 3: Implement the minimum visual structure**

- Convert the desktop gallery from uniform columns to a 12-column dense mosaic with a six-column leading hero.
- Keep the mobile two-column masonry behavior.
- Add a featured-only overlay and visible “Make something like this” affordance without nesting controls.
- Increase the New feed density and refine Home spacing/composer geometry using creator tokens.

**Step 4: Run the focused tests and confirm GREEN**

### Task 2: Turn Library into mixed-media masonry

**Files:**
- Modify: `src/components/media-library/__tests__/MediaLibrary.test.tsx`
- Modify: `src/components/media-library/LibraryMasonry.tsx`
- Modify: `src/components/media-library/LibraryCard.tsx`
- Modify: `src/components/media-library/MediaLibrary.tsx`

**Step 1: Write failing presentation tests**

- Assert grouped Library sections use responsive CSS columns with five wide-screen columns.
- Assert visual cards expose title accessibly but do not render a persistent caption strip.
- Assert portrait video metadata produces a portrait card while voice remains a distinct compact surface.

**Step 2: Run the focused test and confirm RED**

Run: `npm test -- --run src/components/media-library/__tests__/MediaLibrary.test.tsx`

**Step 3: Implement the minimum visual structure**

- Replace the equal-size grid with responsive CSS-column masonry.
- Use truthful video ratio metadata and deterministic image aspect variants to break uniformity without changing media data.
- Move favourite/selection/status affordances onto media surfaces; keep titles screen-reader available on visual cards.
- Remove editorial header treatments and tighten creator spacing/radii.

**Step 4: Run the focused test and confirm GREEN**

### Task 3: Restyle media detail as a light workspace

**Files:**
- Modify: `src/components/media-library/__tests__/MediaDetailDialog.test.tsx`
- Modify: `src/components/media-library/MediaDetailDialog.tsx`
- Verify: `src/components/media-library/ImageDetailView.tsx`
- Verify: `src/components/media-library/VideoDetailView.tsx`
- Verify: `src/components/media-library/VoiceDetailView.tsx`

**Step 1: Write failing semantic layout tests**

- Assert the dialog contains named “Media viewer” and “Creation details” regions.
- Assert the viewer uses the light creator surface treatment and the primary action remains prominent.

**Step 2: Run the focused test and confirm RED**

Run: `npm test -- --run src/components/media-library/__tests__/MediaDetailDialog.test.tsx`

**Step 3: Implement the minimum visual structure**

- Replace the dark overlay/viewer treatment with a warm light canvas and restrained elevation.
- Keep the large viewer plus 23rem right action rail at desktop and full-screen stacked layout on mobile.
- Restyle action groups, rename field, navigation controls, and destructive action with the creator system.
- Replace remaining creator-detail display font usage with Inter.

**Step 4: Run the focused test and confirm GREEN**

### Task 4: Regression and visual verification

**Files:**
- Verify only unless a regression is found.

**Step 1: Run focused regression tests**

Run: `npm test -- --run src/components/dashboard/__tests__ src/components/media-library/__tests__`

**Step 2: Run static verification**

Run: `npm run typecheck`

Run: `npm run lint`

**Step 3: Run the production build**

Run: `npm run build`

**Step 4: Compare rendered desktop and mobile states**

- Capture Home at 1440px and 390px.
- Capture Library and media detail at 1440px and 390px when authenticated fixtures/session are available.
- Compare hierarchy, density, typography, masonry rhythm, sticky-composer safety, and detail action prominence against `ui-redesign-mockups/`.
- If authenticated visual capture is unavailable, report that limitation explicitly and rely on component tests plus static verification.

