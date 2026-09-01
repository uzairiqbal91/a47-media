# Unified Image Preview Modal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Library and AI Images image viewers with one responsive shared modal whose primary action adapts to the calling page.

**Architecture:** Add a presentation-focused `ImagePreviewDialog` that accepts normalized image data, navigation state, and declarative actions. Keep AI-generation state and Library mutations in their existing adapters; the shared component owns layout, menu placement, keyboard navigation, accessible confirmation states, and the common soft-radius visual system.

**Tech Stack:** Next.js, React, TypeScript, Radix Dialog and Dropdown Menu, Tailwind CSS, Lucide icons, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-09-01-image-preview-modal-design.md`

## Global Constraints

- The modal container uses a 28px desktop radius, image container uses 20px, standard buttons use 14px, and compact icon controls are circular.
- Library primary action is `Create variation`; visible secondary actions are `Download` and `Animate in Video`.
- AI Images primary action is `Download`; visible secondary actions are `Use as reference` and `Reuse settings`.
- Library favourite and rename controls live in the header; AI Images `Copy URL` lives in the More menu.
- Delete is a separated inline confirmation row and never opens a second modal.
- Previous and Next controls are hidden when unavailable.
- Existing Library video and voice rendering and behavior remain unchanged.
- Preserve the unrelated user modification in `src/components/media-library/LibraryToolbar.tsx`.

---

### Task 1: Shared Image Preview Presentation

**Files:**
- Create: `src/components/shared/ImagePreviewDialog.tsx`
- Create: `src/components/shared/ImagePreviewDialog.test.tsx`

**Interfaces:**
- Consumes: Radix Dialog primitives, shared `Button`, shared Dropdown Menu components, and Lucide icons.
- Produces:

```ts
export type ImagePreviewAction = {
  label: string
  icon: LucideIcon
  onSelect: () => void
  disabled?: boolean
}

export type ImagePreviewData = {
  src?: string | null
  alt: string
  title: string
  prompt?: string | null
  createdAt: string
  model?: string | null
  size?: string | null
  quality?: string | null
  references?: string[]
}

export type ImagePreviewDialogProps = {
  open: boolean
  image: ImagePreviewData
  position?: { current: number; total: number }
  onOpenChange: (open: boolean) => void
  onPrevious?: () => void
  onNext?: () => void
  primaryAction: ImagePreviewAction
  secondaryActions: [ImagePreviewAction, ImagePreviewAction]
  moreActions?: ImagePreviewAction[]
  headerActions?: ReactNode
  titleEditor?: ReactNode
  mediaFallback?: ReactNode
  error?: string | null
  deleting?: boolean
  onDelete: () => void | Promise<void>
}
```

- [ ] **Step 1: Write failing shared-layout tests**

Add tests that render the dialog with representative actions and assert:

```tsx
expect(screen.getByRole('dialog', { name: image.title })).toHaveClass('lg:rounded-[28px]')
expect(screen.getByTestId('image-preview-media')).toHaveClass('rounded-[20px]')
expect(screen.getByRole('button', { name: 'Primary action' })).toHaveClass('rounded-[14px]')
expect(screen.queryByRole('button', { name: 'Previous image' })).not.toBeInTheDocument()
expect(screen.getByRole('button', { name: 'Next image' })).toBeInTheDocument()
expect(screen.getByRole('button', { name: 'More actions' })).toHaveClass('rounded-full')
```

Open the More menu and assert its supplied item is visible. Start deletion, assert `onDelete` has not run, cancel once, then confirm and assert it runs exactly once. Add a rerender with a different `image.src` and assert the delete confirmation resets.

- [ ] **Step 2: Run the shared test and verify failure**

Run: `npx vitest run src/components/shared/ImagePreviewDialog.test.tsx`

Expected: FAIL because `ImagePreviewDialog` does not exist.

- [ ] **Step 3: Implement the shared component**

Implement a full-screen mobile Radix dialog that becomes a two-column inset viewer at `lg`. Render the title through `DialogPrimitive.Title`, keep Close/Previous/Next circular, render the primary and two secondary actions with 14px radii, put optional actions in a Radix Dropdown Menu, and keep delete below a divider.

Render the image when `image.src` exists and otherwise render `mediaFallback` inside the same stage. Use component-owned `confirmDelete` state:

```tsx
useEffect(() => setConfirmDelete(false), [image.src, image.title])

const confirm = async () => {
  if (!confirmDelete) {
    setConfirmDelete(true)
    return
  }
  await onDelete()
}
```

When confirming, render `Delete image?`, a `Cancel` button, and a destructive `Delete` button. Hide unavailable arrows by rendering them only when callbacks exist. Attach a window keydown listener for ArrowLeft and ArrowRight; allow Radix to own Escape closing.

- [ ] **Step 4: Run the shared test and verify success**

Run: `npx vitest run src/components/shared/ImagePreviewDialog.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit the shared presentation**

```bash
git add src/components/shared/ImagePreviewDialog.tsx src/components/shared/ImagePreviewDialog.test.tsx
git commit -m "feat: add shared image preview dialog"
```

---

### Task 2: Adapt the AI Images Lightbox

**Files:**
- Modify: `src/components/ai-images/ImageLightbox.tsx`
- Modify: `src/components/ai-images/AiImageStudio.test.tsx`

**Interfaces:**
- Consumes: `ImagePreviewDialog`, `ImagePreviewData`, and `ImagePreviewAction` from Task 1.
- Produces: the existing `ImageLightbox` public props and callbacks without changing `AiImageStudio`.

- [ ] **Step 1: Update AI Images tests for the approved hierarchy**

Change the action test to assert:

```tsx
expect(within(dialog).getByRole('button', { name: 'Download' })).toHaveClass('bg-primary')
expect(within(dialog).getByRole('button', { name: 'Use as reference' })).toBeInTheDocument()
expect(within(dialog).getByRole('button', { name: 'Reuse settings' })).toBeInTheDocument()
expect(within(dialog).queryByRole('button', { name: 'Copy URL' })).not.toBeInTheDocument()
await user.click(within(dialog).getByRole('button', { name: 'More actions' }))
expect(screen.getByRole('menuitem', { name: 'Copy URL' })).toBeInTheDocument()
```

Add navigation assertions confirming Previous is absent on the first image and Next is absent on the last image. Retain the existing reuse-settings behavior test.

- [ ] **Step 2: Run the focused AI Images tests and verify failure**

Run: `npx vitest run src/components/ai-images/AiImageStudio.test.tsx`

Expected: FAIL because Copy URL is still a full-width button and the old lightbox does not use the shared hierarchy.

- [ ] **Step 3: Convert `ImageLightbox` into an adapter**

Keep its current index, model-label mapping, reference parsing, copied state, download helper, delete callback, reuse-settings callback, and use-as-reference callback. Replace the bespoke dialog markup with `ImagePreviewDialog` props:

```tsx
primaryAction={{ label: 'Download', icon: Download, onSelect: download }}
secondaryActions={[
  { label: 'Use as reference', icon: ImagePlus, onSelect: () => onUseAsReference(image) },
  { label: 'Reuse settings', icon: RotateCcw, onSelect: () => onRetry(image) },
]}
moreActions={[{
  label: copied ? 'Copied' : 'Copy URL',
  icon: copied ? Check : Copy,
  onSelect: () => void copyUrl(),
}]}
```

Pass `onPrevious` and `onNext` only when those destinations exist. Reset copied feedback when the selected image changes.

- [ ] **Step 4: Run the focused AI Images tests and verify success**

Run: `npx vitest run src/components/ai-images/AiImageStudio.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit the AI Images adapter**

```bash
git add src/components/ai-images/ImageLightbox.tsx src/components/ai-images/AiImageStudio.test.tsx
git commit -m "refactor: use shared image preview in AI images"
```

---

### Task 3: Adapt Library Images Without Changing Video or Voice

**Files:**
- Create: `src/components/media-library/LibraryImagePreview.tsx`
- Modify: `src/components/media-library/MediaDetailDialog.tsx`
- Modify: `src/components/media-library/__tests__/MediaDetailDialog.test.tsx`

**Interfaces:**
- Consumes: `ImagePreviewDialog` from Task 1 and the current `MediaLibraryItem` callbacks from `MediaDetailDialog`.
- Produces:

```ts
type LibraryImagePreviewProps = {
  open: boolean
  item: MediaLibraryItem
  items: MediaLibraryItem[]
  onOpenChange: (open: boolean) => void
  onOpenItem?: (item: MediaLibraryItem) => void
  onUpdate: (item: MediaLibraryItem, update: Partial<Metadata>) => Promise<void>
  onDelete: (item: MediaLibraryItem) => Promise<void>
  onCreate: (item: MediaLibraryItem, mode?: MediaLibraryItem['type']) => void
}
```

- [ ] **Step 1: Update Library image tests for the approved action map**

For an image item, assert:

```tsx
expect(screen.getByRole('button', { name: 'Create variation' })).toHaveClass('bg-primary')
expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
expect(screen.getByRole('button', { name: 'Animate in Video' })).toBeInTheDocument()
expect(screen.queryByRole('button', { name: 'Use as reference' })).not.toBeInTheDocument()
expect(screen.getByRole('button', { name: 'Favourite Stone arch' })).toHaveAttribute('aria-pressed', 'false')
expect(screen.getByRole('button', { name: 'Rename creation' })).toBeInTheDocument()
```

Update the navigation test so image boundary arrows are absent, then rerender or navigate to video and assert the existing disabled-arrow behavior remains for the legacy Library viewer. Update delete coverage to test cancellation, confirmation, and rejection feedback.

- [ ] **Step 2: Run the focused Library tests and verify failure**

Run: `npx vitest run src/components/media-library/__tests__/MediaDetailDialog.test.tsx`

Expected: FAIL because the Library image branch still renders the old grid and duplicate `Use as reference` action.

- [ ] **Step 3: Implement the Library image adapter**

Move image-specific rename, favourite, error, download, delete, and navigation state into `LibraryImagePreview`. Map actions as:

```tsx
primaryAction={{ label: 'Create variation', icon: WandSparkles, onSelect: () => onCreate(item) }}
secondaryActions={[
  { label: 'Download', icon: Download, onSelect: () => void downloadFile(item.mediaUrl!, filename(item)) },
  { label: 'Animate in Video', icon: Video, onSelect: () => onCreate(item, 'video') },
]}
```

Supply the pencil and favourite controls through the shared header slots. Keep the title validation limits of 1–120 characters, optimistic favourite rollback, focus restoration selector, and failed/unavailable image presentation.

In `MediaDetailDialog`, route `item.type === 'image'` to `LibraryImagePreview` before rendering the existing Radix markup. Leave the video and voice code path and its type-specific primary actions unchanged.

- [ ] **Step 4: Run Library and related media tests**

Run: `npx vitest run src/components/media-library/__tests__/MediaDetailDialog.test.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit the Library adapter**

```bash
git add src/components/media-library/LibraryImagePreview.tsx src/components/media-library/MediaDetailDialog.tsx src/components/media-library/__tests__/MediaDetailDialog.test.tsx
git commit -m "refactor: unify library image preview"
```

---

### Task 4: Full Verification and Cleanup

**Files:**
- Verify: `src/components/shared/ImagePreviewDialog.tsx`
- Verify: `src/components/shared/ImagePreviewDialog.test.tsx`
- Verify: `src/components/ai-images/ImageLightbox.tsx`
- Verify: `src/components/ai-images/AiImageStudio.test.tsx`
- Verify: `src/components/media-library/LibraryImagePreview.tsx`
- Verify: `src/components/media-library/MediaDetailDialog.tsx`
- Verify: `src/components/media-library/__tests__/MediaDetailDialog.test.tsx`
- Remove before PR: `docs/superpowers/plans/2026-09-01-image-preview-modal.md`
- Remove before PR: `docs/superpowers/specs/2026-09-01-image-preview-modal-design.md`

**Interfaces:**
- Consumes: completed shared component and both adapters.
- Produces: a verified, PR-ready implementation with no temporary Superpowers artifacts.

- [ ] **Step 1: Run all focused suites together**

Run: `npx vitest run src/components/shared/ImagePreviewDialog.test.tsx src/components/ai-images/AiImageStudio.test.tsx src/components/media-library/__tests__/MediaDetailDialog.test.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`

Expected: PASS.

- [ ] **Step 2: Run repository verification**

Run: `npm run test:run`

Expected: PASS. If the base branch is red, compare exact failing test names and stop on any new failure.

- [ ] **Step 3: Check formatting and unintended changes**

Run: `git diff --check && git status --short`

Expected: no whitespace errors; only intended implementation files plus the pre-existing `src/components/media-library/LibraryToolbar.tsx` user modification are present.

- [ ] **Step 4: Remove temporary planning artifacts**

Use `apply_patch` to delete both Superpowers documents after their durable requirements are represented in tests and code. Do not stage or alter `LibraryToolbar.tsx`.

- [ ] **Step 5: Commit cleanup if needed**

```bash
git add docs/superpowers/plans/2026-09-01-image-preview-modal.md docs/superpowers/specs/2026-09-01-image-preview-modal-design.md
git commit -m "chore: remove completed image preview plans"
```
