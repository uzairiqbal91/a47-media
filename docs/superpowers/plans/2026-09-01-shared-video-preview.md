# Shared Generated-Video Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the separate AI Videos and Media Library video viewers with one rounded, state-aware shared preview and remove the retired guided refinement feature completely.

**Architecture:** Extract the proven Radix dialog frame from `ImagePreviewDialog` into a small shared shell, then compose it from a dedicated `VideoPreviewDialog`. Both page adapters normalize their records into the existing media-library shape, while page-owned callbacks retain routing, polling, cancellation, metadata persistence, and safe creation-prefill responsibilities.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Radix Dialog, Tailwind CSS, Lucide icons, Supabase, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-09-01-shared-video-preview-design.md`

## Global Constraints

- AI Videos and Media Library must render the same `VideoPreviewDialog` for completed, processing, failed, and cancelled videos.
- Completed action order is Download, Refine video, Copy prompt, then separated Delete.
- Download is the only filled primary action for a completed video.
- Refine video, Try again, and Create again open the ordinary AI Videos creation form with the supported original prompt and settings prefilled.
- Renaming sits directly beside the title; Favourite and Close remain header actions.
- Show prompt, model/provider, duration, resolution/aspect ratio, and used references when available; never show credits charged or refunded.
- Preview controls use rounded 14px or circular styling and at least 44px hit targets; do not change the global button radius.
- Preserve ownership checks in the existing metadata endpoint and AI video routes; no database migration or dependency change.
- Unsafe media URLs remain excluded by `sanitizeVideoCreationPrefill`.
- Remove the guided refinement UI, hook, frame-capture helper, proxy, and dedicated refinement API routes.
- Do not reorganize or delete historical files under `docs/solutions/`.

---

## File Structure

### New files

- `src/components/shared/PreviewDialogShell.tsx` — responsive Radix dialog frame, navigation, focus, and common rounded controls.
- `src/components/shared/PreviewDialogShell.test.tsx` — shell keyboard, layout, and delete-control contracts.
- `src/components/shared/VideoPreviewDialog.tsx` — video media/state rendering, details, metadata interactions, and actions.
- `src/components/shared/VideoPreviewDialog.test.tsx` — completed and non-completed state behaviour.
- `src/lib/ai/ai-video-metadata.ts` — merge helper for video rows and `media_asset_metadata` rows.
- `src/lib/ai/ai-video-metadata.test.ts` — merge behaviour.

### Modified files

- `src/components/shared/ImagePreviewDialog.tsx` and test — consume the extracted shell without visual regression.
- `src/lib/ai/ai-video-models.ts` — add optional display metadata fields and a tolerant preview model descriptor.
- `src/lib/media-library/types.ts` and `normalize.ts` — carry queue/error/provider data needed by the shared video preview.
- `src/app/dashboard/ai-videos/page.tsx` — include failed rows and merge metadata.
- `src/app/api/ai-videos/route.ts` and GET tests — include failed rows, merge metadata, and remove swap-frame-only CDN handling.
- `src/components/ai-videos/AiVideoStudio.tsx` and focused tests — own metadata updates and prefill opening without chat state.
- `src/components/ai-videos/VideoHistoryList.tsx` and test — render the shared preview for every status.
- `src/components/media-library/MediaDetailDialog.tsx` and tests — delegate videos to the shared preview while retaining the voice path.
- `src/components/media-library/MediaLibrary.tsx` and refine-flow test — keep the library routing adapter and focused prefill behaviour.
- Studio layout tests — remove obsolete chat mocks.
- `src/app/api/ai-videos/enhance-prompt/route.ts` — remove swap-frame-only CDN acceptance.
- `src/lib/ai/openrouter.ts` — remove the stale refinement-route comment.
- `docs/superpowers/specs/2026-09-01-shared-video-preview-design.md` — record the refinement-only proxy in removal scope and align prefill verification with the sanitizer.

### Deleted files

- `src/components/ai-videos/VideoLightbox.tsx`
- `src/components/ai-videos/VideoLightbox.test.tsx`
- `src/components/ai-videos/VideoRefinementChat.tsx`
- `src/components/ai-videos/useRefinementChat.tsx`
- `src/components/ai-videos/capture-frame.ts`
- `src/components/media-library/VideoDetailView.tsx`
- `src/app/api/ai-videos/analyze-video/route.ts`
- `src/app/api/ai-videos/refine-prompt/route.ts`
- `src/app/api/ai-videos/swap-frame/route.ts`
- `src/app/api/ai-videos/proxy-video/route.ts`

---

### Task 1: Extract the shared preview shell without changing AI Images

**Files:**
- Create: `src/components/shared/PreviewDialogShell.tsx`
- Create: `src/components/shared/PreviewDialogShell.test.tsx`
- Modify: `src/components/shared/ImagePreviewDialog.tsx`
- Test: `src/components/shared/ImagePreviewDialog.test.tsx`

**Interfaces:**
- Produces: `PreviewDialogShell`, `PreviewActionButton`, and `PreviewDeleteControl`.
- Consumes: Radix Dialog primitives, existing `Button`, and Lucide icons already installed.

- [ ] **Step 1: Write failing shell tests**

Cover a 28px desktop dialog radius, mobile header, conditional navigation, 44px circular controls, Arrow navigation outside editable fields, Escape passthrough, identity-key delete reset, delete cancellation, failure display, and duplicate-submit prevention.

```tsx
render(
  <PreviewDialogShell
    open
    identityKey="video:one"
    title="First video"
    mediaLabel="Video viewer"
    detailsLabel="Video details"
    media={<div>media</div>}
    details={<div>details</div>}
    onOpenChange={vi.fn()}
    onPrevious={onPrevious}
    onNext={onNext}
  />,
)
expect(screen.getByRole('dialog', { name: 'First video' })).toHaveClass('lg:rounded-[28px]')
await user.keyboard('{ArrowLeft}{ArrowRight}')
expect(onPrevious).toHaveBeenCalledOnce()
expect(onNext).toHaveBeenCalledOnce()
```

- [ ] **Step 2: Run the shell test and verify the missing export fails**

Run: `npx vitest run src/components/shared/PreviewDialogShell.test.tsx`

Expected: FAIL because `PreviewDialogShell` does not exist.

- [ ] **Step 3: Implement the shell and common controls**

Use slots rather than media-specific flags:

```tsx
export type PreviewDialogShellProps = {
  open: boolean
  identityKey: string
  title: string
  mediaLabel: string
  detailsLabel: string
  media: ReactNode
  details: ReactNode
  onOpenChange: (open: boolean) => void
  onPrevious?: () => void
  onNext?: () => void
  previousLabel?: string
  nextLabel?: string
  onCloseAutoFocus?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onCloseAutoFocus']
  onEscapeKeyDown?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onEscapeKeyDown']
}

export type PreviewDeleteControlProps = {
  identityKey: string
  noun: 'image' | 'video'
  onDelete: () => Promise<void>
}
```

Keep dialog structure, navigation, keyboard guards, and styling byte-for-byte equivalent where practical. Keep media-specific headings and content outside the shell.

- [ ] **Step 4: Refactor `ImagePreviewDialog` to compose the shell**

Move only shared frame/navigation/delete mechanics. Preserve `ImagePreviewDialogProps`, action order, title content, model details, references, and accessible names.

```tsx
return (
  <PreviewDialogShell
    open={open}
    identityKey={identityKey}
    title={image.title}
    mediaLabel="Image viewer"
    detailsLabel="Image details"
    media={imageMedia}
    details={imageDetails}
    onOpenChange={onOpenChange}
    onPrevious={onPrevious}
    onNext={onNext}
  />
)
```

- [ ] **Step 5: Run shell and image regression tests**

Run: `npx vitest run src/components/shared/PreviewDialogShell.test.tsx src/components/shared/ImagePreviewDialog.test.tsx src/components/media-library/__tests__/MediaDetailDialog.test.tsx`

Expected: PASS with existing image-visible contracts unchanged.

- [ ] **Step 6: Commit the shell extraction**

```bash
git add src/components/shared/PreviewDialogShell.tsx src/components/shared/PreviewDialogShell.test.tsx src/components/shared/ImagePreviewDialog.tsx src/components/shared/ImagePreviewDialog.test.tsx
git commit -m "refactor: extract shared preview dialog shell"
```

---

### Task 2: Add normalized video metadata and useful preview details

**Files:**
- Create: `src/lib/ai/ai-video-metadata.ts`
- Create: `src/lib/ai/ai-video-metadata.test.ts`
- Modify: `src/lib/ai/ai-video-models.ts`
- Modify: `src/lib/media-library/types.ts`
- Modify: `src/lib/media-library/normalize.ts`
- Test: `src/lib/media-library/normalize.test.ts`

**Interfaces:**
- Produces: `AiVideoMetadataRow`, `mergeAiVideoMetadata`, `videoModelDisplay`, and the normalized video fields consumed by `VideoPreviewDialog`.
- Consumes: existing `AiVideoGeneration`, `MediaMetadata`, `MODEL_LABELS`, `getModelProvider`, and model presentation registry.

- [ ] **Step 1: Write failing metadata and normalization tests**

```ts
expect(mergeAiVideoMetadata(
  [video('one'), video('two')],
  [{ generation_id: 'two', display_name: 'Campaign cut', is_favorite: true }],
)).toEqual([
  video('one'),
  { ...video('two'), display_name: 'Campaign cut', is_favorite: true },
])

expect(normalizeVideo(row, metadata)).toMatchObject({
  title: 'Campaign cut',
  provider: 'byteplus',
  queuePosition: 2,
  errorMessage: 'Generation timed out',
})
```

- [ ] **Step 2: Run the tests and verify missing fields/helpers fail**

Run: `npx vitest run src/lib/ai/ai-video-metadata.test.ts src/lib/media-library/normalize.test.ts`

Expected: FAIL because video metadata merge and preview fields do not exist.

- [ ] **Step 3: Implement the typed merge helper and optional generation metadata**

```ts
export type AiVideoMetadataRow = {
  generation_id: string
  display_name: string | null
  is_favorite: boolean
}

export function mergeAiVideoMetadata(
  videos: AiVideoGeneration[],
  metadata: AiVideoMetadataRow[],
): AiVideoGeneration[] {
  const byGeneration = new Map(metadata.map(row => [row.generation_id, row]))
  return videos.map(video => {
    const row = byGeneration.get(video.id)
    return row ? { ...video, display_name: row.display_name, is_favorite: row.is_favorite } : video
  })
}
```

Add `display_name?: string | null` and `is_favorite?: boolean` to `AiVideoGeneration`. Add a tolerant `videoModelDisplay(model: string)` that returns `{ label, provider } | null` for registered models and a label-only fallback for historical models.

- [ ] **Step 4: Extend normalized video data without changing image or voice output**

Add optional `provider`, `queuePosition`, and `errorMessage` fields to `MediaLibraryItem`, and populate them only from video rows. Keep `videoOptions`, `negativePrompt`, and `posterUrl` behaviour intact.

- [ ] **Step 5: Run metadata and normalization tests**

Run: `npx vitest run src/lib/ai/ai-video-metadata.test.ts src/lib/media-library/normalize.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit the video presentation model**

```bash
git add src/lib/ai/ai-video-metadata.ts src/lib/ai/ai-video-metadata.test.ts src/lib/ai/ai-video-models.ts src/lib/media-library/types.ts src/lib/media-library/normalize.ts src/lib/media-library/normalize.test.ts
git commit -m "feat: normalize video preview metadata"
```

---

### Task 3: Build the state-aware shared video preview

**Files:**
- Create: `src/components/shared/VideoPreviewDialog.tsx`
- Create: `src/components/shared/VideoPreviewDialog.test.tsx`
- Reuse: `src/components/shared/GenerationStatePanel.tsx`
- Reuse: `src/lib/ai/video-error-categories.ts`
- Reuse: `src/components/ai-videos/utils.ts`

**Interfaces:**
- Consumes: `PreviewDialogShell`, `PreviewActionButton`, `PreviewDeleteControl`, normalized `MediaLibraryItem`, `videoModelDisplay`, `downloadFile`, `copyToClipboard`, `formatElapsed`, and callbacks below.
- Produces: one shared component used by AI Videos and Media Library.

```ts
export type VideoPreviewDialogProps = {
  open: boolean
  item: VideoPreviewItem
  onOpenChange: (open: boolean) => void
  onPrevious?: () => void
  onNext?: () => void
  onUpdate: (item: VideoPreviewItem, update: { title?: string; isFavorite?: boolean }) => Promise<void>
  onDelete: (item: VideoPreviewItem) => Promise<void>
  onCancel: (item: VideoPreviewItem) => Promise<void>
  onPrefill: (item: VideoPreviewItem) => void
  onCloseAutoFocus?: PreviewDialogShellProps['onCloseAutoFocus']
}

export type VideoPreviewItem = Omit<MediaLibraryItem, 'type'> & { type: 'video' }
```

- [ ] **Step 1: Write failing completed-state tests**

Assert title-plus-pencil grouping, Favourite/Close header controls, no credit text, useful detail labels, 22px video radius, and action order:

```tsx
const actions = within(screen.getByTestId('video-preview-actions')).getAllByRole('button')
expect(actions.map(button => button.textContent)).toEqual([
  'Download', 'Refine video', 'Copy prompt', 'Delete',
])
expect(actions[0]).toHaveClass('bg-primary', 'rounded-[14px]')
expect(actions[1]).toHaveClass('rounded-[14px]')
expect(screen.queryByText(/credits|refunded|charged/i)).not.toBeInTheDocument()
```

- [ ] **Step 2: Write failing processing, failed, and cancelled tests**

Assert Processing exposes Copy prompt and Cancel generation; Failed exposes Try again, Copy prompt, and Delete; Cancelled exposes Create again, Copy prompt, and Delete. Assert unavailable Download is omitted rather than disabled.

- [ ] **Step 3: Run the new preview tests and verify failure**

Run: `npx vitest run src/components/shared/VideoPreviewDialog.test.tsx`

Expected: FAIL because `VideoPreviewDialog` does not exist.

- [ ] **Step 4: Implement media and details rendering**

Use `<video controls autoPlay playsInline preload="auto">` for completed media. Derive resolution, ratio, and references from `videoOptions` using small pure helpers that recognize the existing first/last-frame, `imgUrl`, `media`, `referenceImageUrls`, motion-control, and multimodal `references` shapes. Render real image thumbnails, muted video previews where practical, and Lucide media icons for audio/video fallbacks; do not use emoji or fabricated artwork. Never render credit or refund fields. Use `GenerationStatePanel` without credit props inside a clipped rounded container, and use `categorizeVideoError` for failed copy.

- [ ] **Step 5: Implement metadata and action interactions**

Reuse the AI-image interaction semantics: inline rename with Enter/blur/Escape, optimistic favourite rollback, temporary Copied label, two-step delete, and focus-safe navigation. Await `onCancel`, `onDelete`, and `onUpdate`; show rejected callback messages in the panel.

Do not invent a download error state: `downloadFile` already falls back to opening the media URL in a new tab when blob download fails.

- [ ] **Step 6: Run the shared preview tests**

Run: `npx vitest run src/components/shared/VideoPreviewDialog.test.tsx src/components/shared/PreviewDialogShell.test.tsx src/components/shared/ImagePreviewDialog.test.tsx`

Expected: PASS.

- [ ] **Step 7: Commit the shared video preview**

```bash
git add src/components/shared/VideoPreviewDialog.tsx src/components/shared/VideoPreviewDialog.test.tsx
git commit -m "feat: add shared video preview dialog"
```

---

### Task 4: Adopt the shared video preview in Media Library

**Files:**
- Modify: `src/components/media-library/MediaDetailDialog.tsx`
- Modify: `src/components/media-library/MediaLibrary.tsx`
- Modify: `src/components/media-library/__tests__/MediaDetailDialog.test.tsx`
- Modify: `src/components/media-library/__tests__/MediaLibrary.test.tsx`
- Modify: `src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`
- Delete: `src/components/media-library/VideoDetailView.tsx`

**Interfaces:**
- Consumes: `VideoPreviewDialog` and the existing `updateMetadata`, `deleteItem`, and `createWith` callbacks.
- Produces: the library video adapter; leaves `LibraryImagePreview` and the legacy voice detail branch unchanged.

- [ ] **Step 1: Update library tests to require the shared video UI**

Assert Download is primary, Refine video and Copy prompt are visible, the rename pencil sits beside the title, credits are absent, and mixed-type navigation still hands the next item back to `MediaLibrary`.

- [ ] **Step 2: Run the focused library tests and verify they fail against the legacy dialog**

Run: `npx vitest run src/components/media-library/__tests__/MediaDetailDialog.test.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`

Expected: FAIL on video action order and shared preview structure.

- [ ] **Step 3: Delegate video items from `MediaDetailDialog`**

Compute previous/next from the complete library collection in the caller and pass callbacks into `VideoPreviewDialog`. Keep the existing cross-type navigation behaviour: selecting a neighbouring image or voice updates `openItem`, allowing `MediaDetailDialog` to switch preview implementations.

```tsx
if (item?.type === 'video') {
  return (
    <VideoPreviewDialog
      open={open}
      item={item}
      onOpenChange={onOpenChange}
      onPrevious={previous ? () => onOpenItem?.(previous) : undefined}
      onNext={next ? () => onOpenItem?.(next) : undefined}
      onUpdate={onUpdate}
      onDelete={onDelete}
      onCancel={onDelete}
      onPrefill={candidate => onCreate(candidate, 'video')}
    />
  )
}
```

- [ ] **Step 4: Preserve the safe library-to-studio prefill**

Keep `createWith` using `saveCreationPrefill` with prompt, model, negative prompt, and scalar options. Update the test to prove unsafe `firstFrameUrl` and `references` remain omitted while ratio, duration, and resolution survive.

- [ ] **Step 5: Delete the library-only video view and run focused tests**

Run: `npx vitest run src/components/media-library/__tests__/MediaDetailDialog.test.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`

Expected: PASS with image and voice tests unchanged.

- [ ] **Step 6: Commit the library adoption**

```bash
git add src/components/media-library/MediaDetailDialog.tsx src/components/media-library/MediaLibrary.tsx src/components/media-library/__tests__/MediaDetailDialog.test.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx src/components/media-library/VideoDetailView.tsx
git commit -m "refactor: use shared video preview in library"
```

---

### Task 5: Adopt the shared preview and metadata in AI Videos

**Files:**
- Modify: `src/app/dashboard/ai-videos/page.tsx`
- Modify: `src/app/api/ai-videos/route.ts`
- Modify: `src/app/api/ai-videos/route.get.test.ts`
- Modify: `src/components/ai-videos/AiVideoStudio.tsx`
- Modify: `src/components/ai-videos/AiVideoStudio.prefill.test.tsx`
- Modify: `src/components/ai-videos/AiVideoStudio.results.test.tsx`
- Modify: `src/components/ai-videos/VideoHistoryList.tsx`
- Modify: `src/components/ai-videos/VideoHistoryList.test.tsx`

**Interfaces:**
- Consumes: `mergeAiVideoMetadata`, `normalizeVideo`, `VideoPreviewDialog`, and the existing ownership-checked metadata endpoint.
- Produces: AI Videos cards and previews containing failed rows plus renamed/favourite metadata.

- [ ] **Step 1: Write failing GET tests for failed rows and metadata merge**

Make the Supabase test double expose a third `media_asset_metadata` query. Assert the list query no longer calls `.neq('status', 'failed')` and the response contains `display_name` and `is_favorite` from matching metadata.

```ts
expect(body.videos[0]).toMatchObject({
  id: 'video-1',
  display_name: 'Launch cut',
  is_favorite: true,
})
```

- [ ] **Step 2: Write failing UI tests for shared-preview callbacks**

Assert failed items render in `VideoHistoryList`; Refine closes the preview and passes prompt/model/negative prompt/scalar options to the normal `VideoGeneratorForm`; rename and Favourite PATCH `/api/media-library/video/:id/metadata` and update the source collection.

- [ ] **Step 3: Run focused tests and verify the old filters/props fail**

Run: `npx vitest run src/app/api/ai-videos/route.get.test.ts src/components/ai-videos/VideoHistoryList.test.tsx src/components/ai-videos/AiVideoStudio.prefill.test.tsx src/components/ai-videos/AiVideoStudio.results.test.tsx`

Expected: FAIL because failed rows are filtered and the studio lacks metadata callbacks.

- [ ] **Step 4: Merge video metadata in both server list paths**

In the server page and GET handler, query `media_asset_metadata` only for the page's video IDs and `media_type = 'video'`, then call `mergeAiVideoMetadata`. Keep `account_index` and provider stripping rules intact. Remove only the explicit failed-status exclusion; retain source boundaries, sort, pagination, and active-count logic.

- [ ] **Step 5: Replace lightbox-specific list props with page adapter callbacks**

`VideoHistoryList` owns the open index and converts the selected generation through `normalizeVideo`. It receives `onUpdateMetadata`, `onPrefill`, `onCancel`, and `onDelete` from `AiVideoStudio`; it no longer receives chat callbacks or available slots.

```ts
const handlePreviewPrefill = useCallback((video: AiVideoGeneration) => {
  setRetryData({
    prompt: video.prompt,
    model: video.model,
    negativePrompt: video.negative_prompt ?? undefined,
    options: sanitizeVideoCreationPrefill({ mode: 'video', prompt: video.prompt, model: video.model, negativePrompt: video.negative_prompt ?? undefined, options: video.options })?.options ?? {},
  })
  setIsCreateOpen(true)
}, [])
```

Desktop focuses the existing form after setting prefill; phone opens the existing creation sheet. Do not create a new form route or refinement mode.

When polling replaces a generation row, explicitly preserve `display_name` and `is_favorite` from the existing client item so a status refresh cannot erase a rename or Favourite state:

```ts
setVideos(previous => previous.map(current => current.id === id ? {
  ...video,
  display_name: current.display_name,
  is_favorite: current.is_favorite,
} : current))
```

- [ ] **Step 6: Add ownership-checked metadata updates to `AiVideoStudio`**

Match `AiImageStudio.handleUpdateMetadata`: PATCH the existing endpoint, parse errors, and replace the matching video with returned `display_name` and `is_favorite` values.

- [ ] **Step 7: Run the AI Videos focused tests**

Run: `npx vitest run src/app/api/ai-videos/route.get.test.ts src/components/ai-videos/VideoHistoryList.test.tsx src/components/ai-videos/AiVideoStudio.prefill.test.tsx src/components/ai-videos/AiVideoStudio.results.test.tsx src/components/ai-videos/VideoCard.test.tsx`

Expected: PASS.

- [ ] **Step 8: Commit the AI Videos adoption**

```bash
git add src/app/dashboard/ai-videos/page.tsx src/app/api/ai-videos/route.ts src/app/api/ai-videos/route.get.test.ts src/components/ai-videos/AiVideoStudio.tsx src/components/ai-videos/AiVideoStudio.prefill.test.tsx src/components/ai-videos/AiVideoStudio.results.test.tsx src/components/ai-videos/VideoHistoryList.tsx src/components/ai-videos/VideoHistoryList.test.tsx
git commit -m "feat: standardize AI video previews"
```

---

### Task 6: Remove the guided refinement feature and its server surface

**Files:**
- Delete: `src/components/ai-videos/VideoLightbox.tsx`
- Delete: `src/components/ai-videos/VideoLightbox.test.tsx`
- Delete: `src/components/ai-videos/VideoRefinementChat.tsx`
- Delete: `src/components/ai-videos/useRefinementChat.tsx`
- Delete: `src/components/ai-videos/capture-frame.ts`
- Delete: `src/app/api/ai-videos/analyze-video/route.ts`
- Delete: `src/app/api/ai-videos/refine-prompt/route.ts`
- Delete: `src/app/api/ai-videos/swap-frame/route.ts`
- Delete: `src/app/api/ai-videos/proxy-video/route.ts`
- Modify: `src/app/api/ai-videos/route.ts`
- Modify: `src/app/api/ai-videos/enhance-prompt/route.ts`
- Modify: `src/lib/ai/openrouter.ts`
- Modify: `src/components/ai-studios-layout.test.tsx`
- Modify: `src/components/ai-videos/AiVideoStudio.prefill.test.tsx`
- Modify: `src/components/ai-videos/AiVideoStudio.results.test.tsx`
- Modify: `src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`

**Interfaces:**
- Removes: every callable chat/refinement entry point and proxy used only for browser frame capture.
- Preserves: ordinary enhance-prompt behaviour, standard video submission, polling, billing/refunds, and historical solution documents.

- [ ] **Step 1: Delete the retired client files, API routes, proxy, and obsolete mocks**

Use `apply_patch` file deletions. Do not delete or rewrite `docs/solutions/**` references.

- [ ] **Step 2: Tighten frame URL validation back to owned uploads only**

Remove `isBytePlusCdnHost` from the main POST and enhance-prompt route. Import and use `isOwnSupabaseUpload` in both validators so ownership parsing remains centralized. Delete the HEAD request used only to test temporary swap-frame CDN URLs and remove `FRAME_URL_PREFIX` if it becomes unused.

```ts
function isValidFrameUrl(url: string | undefined, userId: string): boolean {
  return !url || isOwnSupabaseUpload(url, userId)
}
```

Keep every provider submission, SSRF guard, ownership predicate, charge, and refund branch otherwise unchanged.

- [ ] **Step 3: Remove stale comments and verify no runtime references remain**

Run: `rg -n "VideoRefinementChat|useRefinementChat|capture-frame|proxy-video|analyze-video|refine-prompt|swap-frame|RefinementPanel" src --glob '*.{ts,tsx}'`

Expected: no output, except a generic OpenRouter helper comment only if it still accurately names another live consumer; otherwise remove that stale clause.

- [ ] **Step 4: Run focused API and studio regression tests**

Run: `npx vitest run src/app/api/ai-videos/route.test.ts src/app/api/ai-videos/route.persisted-options.test.ts src/app/api/ai-videos/route.get.test.ts src/components/ai-studios-layout.test.tsx src/components/ai-videos/AiVideoStudio.prefill.test.tsx src/components/ai-videos/AiVideoStudio.results.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit the feature removal**

```bash
git add -A src/components/ai-videos src/app/api/ai-videos src/lib/ai/openrouter.ts src/components/ai-studios-layout.test.tsx src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx
git commit -m "refactor: remove video refinement chat"
```

---

### Task 7: Run complete verification and remove temporary planning artifacts

**Files:**
- Verify: all files changed in Tasks 1–6.
- Delete before PR-ready handoff: `docs/superpowers/specs/2026-09-01-shared-video-preview-design.md`
- Delete before PR-ready handoff: `docs/superpowers/plans/2026-09-01-shared-video-preview.md`

**Interfaces:**
- Consumes: all prior task deliverables.
- Produces: a clean, PR-ready implementation with no temporary design or plan artifacts.

- [ ] **Step 1: Run all focused preview and media tests together**

Run:

```bash
npx vitest run \
  src/components/shared/PreviewDialogShell.test.tsx \
  src/components/shared/ImagePreviewDialog.test.tsx \
  src/components/shared/VideoPreviewDialog.test.tsx \
  src/components/media-library/__tests__/MediaDetailDialog.test.tsx \
  src/components/media-library/__tests__/MediaLibrary.test.tsx \
  src/components/media-library/__tests__/MediaLibrary.video-refine-flow.test.tsx \
  src/components/ai-videos/VideoHistoryList.test.tsx \
  src/components/ai-videos/AiVideoStudio.prefill.test.tsx \
  src/components/ai-videos/AiVideoStudio.results.test.tsx \
  src/app/api/ai-videos/route.get.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run the full suite**

Run: `npm run test:run`

Expected: PASS. If main is already red, compare exact failing test names against main and stop rather than dismissing inherited failures.

- [ ] **Step 3: Run type and production-build verification**

Run: `npx tsc --noEmit`

Expected: PASS.

Run: `npm run build`

Expected: PASS, unless the documented template-manifest token dependency blocks prebuild; report that exact external blocker rather than treating it as a code failure.

- [ ] **Step 4: Run documentation and diff hygiene checks**

Run: `npm run docs:check && git diff --check`

Expected: PASS.

- [ ] **Step 5: Remove temporary spec and plan after implementation evidence is recorded**

Use `apply_patch` to delete both task-specific `docs/superpowers/**` files. Keep other users' plans/specs untouched.

- [ ] **Step 6: Commit final verification cleanup**

```bash
git add -A docs/superpowers
git commit -m "chore: remove completed video preview plans"
```

- [ ] **Step 7: Review final branch scope**

Run: `git status --short && git diff 47fc563f..HEAD --stat`

Expected: clean worktree; only shared preview, video adapters/metadata, refinement removal, tests, and the two temporary-doc deletion entries appear.
