# Library image grid consistency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every image generation in the dashboard Library occupy a consistent 4:3 preview frame and align in a responsive grid.

**Architecture:** Extend the existing `ImageCard` with an optional Library presentation mode. That mode applies a fixed frame and crop only when selected by `MediaLibrary`; the AI Image Studio retains its current natural-aspect gallery. The Library replaces its masonry columns with the Video tab's responsive grid pattern.

**Tech Stack:** Next.js 16, React 19, TypeScript, Tailwind CSS, Vitest, Testing Library.

## Global Constraints

- Touch only the Library Images tab and its existing `ImageCard` component; do not change generation APIs, media storage, credits, or retry behavior.
- Preserve existing Image Studio natural-aspect cards and all Library keyboard, open, download, prompt, and status behavior.
- Use existing semantic/editorial Tailwind tokens and the approved 4:3 frame.
- Add no dependencies or new shared abstractions.

---

### Task 1: Prove the Library image layout contract

**Files:**
- Modify: `src/components/media-library/__tests__/MediaLibrary.test.tsx`
- Modify: `src/components/media-library/MediaLibrary.tsx`

**Interfaces:**
- Consumes: the existing image API response shape and `MediaLibrary` initial Images tab.
- Produces: a `data-testid="library-image-grid"` grid container used solely to assert the Library layout contract.

- [x] **Step 1: Write the failing test**

Add this test after the initial image-load test:

```tsx
it('renders completed and failed images in the consistent Library grid', async () => {
  const processingImage = { ...IMAGE, id: 'image-processing', status: 'processing', image_url: null }
  const failedImage = { ...IMAGE, id: 'image-failed', status: 'failed', image_url: null, error_message: 'Storage upload failed' }
  mockJsonOnce({ images: [IMAGE, processingImage, failedImage] })
  render(<MediaLibrary />)

  const grid = await screen.findByTestId('library-image-grid')
  expect(grid).toHaveClass('grid', 'grid-cols-1', 'sm:grid-cols-2', 'lg:grid-cols-3')
  for (const frame of screen.getAllByTestId('library-image-frame')) {
    expect(frame).toHaveClass('aspect-[4/3]')
  }
  expect(screen.getByRole('button', { name: `Open image: ${IMAGE.prompt}` })).toHaveClass('h-full')
  expect(screen.getByRole('img', { name: IMAGE.prompt })).toHaveClass('h-full', 'object-cover')
})
```

- [x] **Step 2: Run test to verify it fails**

Run `npx vitest run src/components/media-library/__tests__/MediaLibrary.test.tsx`.

Expected: FAIL because the Library has no `library-image-grid` container or fixed Library card frames.

- [x] **Step 3: Make the minimal Library grid change**

In `MediaLibrary.tsx`, replace the Images panel's masonry wrapper with:

```tsx
<div data-testid="library-image-grid" className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
```

Pass `presentation="library"` to each Library `ImageCard`. Keep its article prompt, status, and click behavior unchanged.

- [x] **Step 4: Run test to verify it still fails for the missing card presentation**

Run `npx vitest run src/components/media-library/__tests__/MediaLibrary.test.tsx`.

Expected: FAIL because `ImageCard` does not yet support the `presentation` property or Library frame test IDs.

### Task 2: Add the opt-in fixed-frame ImageCard presentation

**Files:**
- Modify: `src/components/ai-images/ImageCard.tsx`
- Test: `src/components/media-library/__tests__/MediaLibrary.test.tsx`

**Interfaces:**
- Consumes: `presentation?: 'library'` passed by `MediaLibrary`.
- Produces: consistent `aspect-[4/3]` frames with cover-cropped completed images only when `presentation` is `library`.

- [x] **Step 1: Implement the smallest presentation option**

Add `presentation?: 'library'` to `ImageCard` props. Derive a `frameClass` equal to `aspect-[4/3]` in Library mode and apply it to processing and failed card containers. Give every Library-mode frame `data-testid="library-image-frame"`. In the completed state, apply the same frame to the card container, set its clickable button to `h-full`, and use `w-full h-full object-cover` on the image in Library mode; preserve the existing natural-height image behavior outside Library mode.

- [x] **Step 2: Run the focused test to verify it passes**

Run `npx vitest run src/components/media-library/__tests__/MediaLibrary.test.tsx`.

Expected: PASS, including existing image open/download and failed-status tests.

- [ ] **Step 3: Check the touched TypeScript and whitespace**

Run:

```bash
npx tsc --noEmit --pretty false
git diff --check
```

Expected: TypeScript exits 0 and the diff has no whitespace errors.

- [ ] **Step 4: Commit the production change**

Run:

```bash
git add src/components/ai-images/ImageCard.tsx src/components/media-library/MediaLibrary.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx docs/superpowers/plans/2026-08-17-library-image-grid-consistency.md
git commit -m "fix: align library image cards"
```
