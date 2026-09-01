# Shared Generated-Video Preview

**Status:** Approved design awaiting implementation planning  
**Date:** September 1, 2026  
**Product:** A47 Newsroom consumer generation platform

## Purpose

Standardize generated-video previews in AI Videos and the Media Library. Both surfaces will use the same video preview component and the same interaction meanings. The visual system will follow the current AI-image preview: a light responsive dialog, generous rounded corners, a large media area, and a structured details panel.

The preview covers completed, processing, failed, and cancelled generations. It replaces the separate dark AI Videos lightbox and legacy Media Library video detail dialog.

## Goals

- Give videos the same preview structure and polish on both pages.
- Put the rename control directly beside the asset title.
- Use rounded controls with a clear action hierarchy.
- Preserve useful generation context without showing technical diagnostics or credit information.
- Make “Refine video” consistently open the ordinary AI Videos creation form with the original prompt and supported settings prefilled.
- Remove the obsolete guided video-refinement chat and its dedicated server paths.

## Non-goals

- Redesigning video cards or the AI Videos creation form.
- Combining image, video, and voice behaviour into one large universal preview component.
- Showing provider billing, credits charged, credits refunded, internal task identifiers, or other diagnostic metadata.
- Changing stored media, generation billing, provider submission, or deletion authorization rules.

## Experience Design

### Desktop layout

The dialog uses the AI-image preview composition: a large flexible media region on the left and a fixed-width details panel on the right. The dialog has a softly tinted overlay, a light base surface, a 28px outer radius, and rounded media and control surfaces.

The media region contains the video or the current generation-state panel. Previous and next controls sit at the media edges and use circular 44px hit targets. Completed videos preserve the current controlled autoplay behaviour, use `object-contain`, and never crop the output.

The details header contains:

- The asset title.
- A circular pencil button immediately beside the title.
- The creation date and current status beneath the title.
- Favourite and Close buttons aligned at the upper right.

The details body contains useful essentials only:

- Prompt.
- Model name with its provider mark.
- Duration, when available.
- Resolution and aspect ratio, when available.
- Reference images, video, or audio only when the generation used them.

No credit or refund information appears in the preview.

### Mobile layout

The preview becomes a full-screen vertical dialog. A compact sticky header keeps the title and Close control reachable. The media appears above a scrollable details area. All interactive controls retain at least a 44px touch target, and actions stack at full width without horizontal overflow.

### Completed-video actions

Actions appear in this order:

1. **Download** — filled primary button.
2. **Refine video** — rounded outline button.
3. **Copy prompt** — rounded outline button.
4. **Delete** — separated at the bottom as a red text-style action with inline confirmation.

“Reuse prompt” is removed because it duplicates the new Refine video behaviour.

### Generation states

The dialog shell, title, metadata controls, and detail positions remain stable while the media state and available actions adapt.

| State | Media region | Actions |
| --- | --- | --- |
| Completed | Video player | Download, Refine video, Copy prompt, Delete |
| Processing | Progress, queue position when known, and elapsed time | Copy prompt, Cancel generation |
| Failed | Plain-English failure reason and suggested next step | Try again, Copy prompt, Delete |
| Cancelled | Calm cancelled message | Create again, Copy prompt, Delete |

Try again and Create again use the same prefill handoff as Refine video. Failed generations will no longer be filtered out of the AI Videos result set, so users can open and act on them.

## Interaction Details

- Rename switches the title to an inline field. Enter or blur saves; Escape restores the saved title.
- Favourite updates optimistically. A failed request restores the previous state and shows an inline error.
- Copy prompt changes temporarily to “Copied” after success.
- Delete requires an explicit in-panel confirmation. A failed deletion restores the normal action and shows an inline error.
- Left and Right Arrow navigate when focus is not in an editable control. Escape closes the dialog, except while inline rename is active, when it cancels the edit first.
- Closing returns focus to the card that opened the preview.
- Navigation order remains owned by the calling page. The preview receives previous and next callbacks rather than reading page state.

## Component Design

### `PreviewDialogShell`

Extract the responsive dialog structure and shared interaction chrome from the existing `ImagePreviewDialog`. The shell owns:

- Overlay and responsive container.
- Mobile and desktop header placement.
- Media and details regions.
- Previous and next controls.
- Focus restoration and keyboard navigation.
- Header-action placement.
- Rounded action styling.
- Inline errors and delete confirmation.

The existing image preview continues to use this shell without changing its visible behaviour.

### `VideoPreviewDialog`

A dedicated shared video preview composes `PreviewDialogShell`. It owns:

- Video playback and generation-state presentation.
- Video detail formatting.
- Reference-media presentation.
- Per-state action availability and labels.
- Copy-prompt feedback.
- Inline title editing and favourite state.

It accepts a normalized video-preview asset and callbacks for metadata changes, deletion, cancellation, download, prefill handoff, navigation, and closing. It does not import page routers or page-specific state.

### Page adapters

AI Videos and Media Library remain responsible for their own collections and routing.

- AI Videos maps `AiVideoGeneration` records and merged asset metadata into the shared preview shape. On Refine, Try again, or Create again, it closes the preview, supplies the prefill to `VideoGeneratorForm`, and opens the creation surface on phone layouts.
- Media Library maps its existing normalized `MediaLibraryItem` into the same preview shape. The prefill action stores the validated draft, closes the preview, and routes to AI Videos.

**New because:** no shared video-preview component exists. The new video component is necessary for two consumers; the dialog structure itself is extracted from the proven image preview rather than copied.

## Data Flow

### Video metadata

The existing `media_asset_metadata` table and metadata endpoint remain the source of renamed titles and favourites. No migration is required.

The AI Videos server page and paginated GET endpoint will fetch metadata for the returned video IDs and merge `display_name` and `is_favorite` into the client records, following the existing AI Images pattern. Metadata updates continue through the ownership-checked Media Library metadata endpoint. The client updates both the preview and its source collection after a successful response.

### Creation prefill

The shared action builds one video draft containing:

- Prompt.
- Model, when still supported.
- Negative prompt, when valid for that model.
- Stored model options and reference media that pass the existing prefill sanitizer.

The existing `saveCreationPrefill`, `consumeCreationPrefill`, and `sanitizeVideoCreationPrefill` boundary remains authoritative. Unknown, obsolete, or invalid fields are omitted rather than passed to the creation form.

## Refinement-Chat Removal

Remove the feature completely rather than leaving dormant entry points:

- `VideoRefinementChat`.
- `useRefinementChat` and the lightbox refinement panel.
- Refinement-only state, props, and handlers in `AiVideoStudio`, `VideoHistoryList`, and the old lightbox.
- The refinement-only client frame-capture helper.
- The `analyze-video`, `refine-prompt`, `swap-frame`, and refinement-only `proxy-video` API routes.
- Refinement-only CDN allowances, comments, and request branches that are no longer required after the routes are removed.
- Tests and mocks whose only purpose was the removed chat workflow.

Historical documents under `docs/solutions/` remain untouched. They are retained engineering evidence, not runtime feature declarations.

## Errors and Accessibility

- Metadata, deletion, clipboard, and prefill errors appear inside the details panel without closing the dialog. Download keeps the existing new-tab fallback when blob download is unavailable.
- Generation failures use the existing video error categorization where it produces a user-safe reason and suggestion.
- Icon-only controls have explicit accessible names; decorative icons are hidden from assistive technology.
- The dialog has a single accessible title, labelled media and details regions, visible focus indicators, and predictable focus restoration.
- Disabled or unavailable actions are omitted when their absence is clearer than a disabled control.
- Rounded styling is scoped to preview controls rather than changing the global button component.

## Verification

Automated tests will cover:

- Both AI Videos and Media Library rendering the shared `VideoPreviewDialog`.
- Completed, processing, failed, and cancelled states.
- Completed-state Download-first action order.
- Try again and Create again state-specific labels.
- Rename validation, save, cancel, and failure rollback.
- Favourite optimistic update and rollback.
- Copy-prompt feedback and clipboard failure.
- Delete confirmation, duplicate-click protection, success, and failure.
- Full supported prompt, model, negative-prompt, and scalar option prefill, with unsafe media URLs still omitted by the existing sanitizer.
- Failed generations appearing in AI Videos results.
- Previous/next navigation, keyboard behaviour, Escape behaviour, and focus restoration.
- Mobile action stacking and 44px target contracts.
- AI-image preview regressions after extracting the shared shell.
- A source scan confirming that no imports, fetches, or route handlers belonging to the removed refinement chat remain.

Implementation completion requires the relevant focused test suites, `npm run docs:check`, and `git diff --check` to pass.

## Documentation Lifecycle

This is a temporary implementation specification allowed on the non-main feature branch. Before a pull request is ready, remove it unless an open Linear issue still requires it as the active source of truth. Durable implementation knowledge belongs beside the code or in current engineering documentation; historical troubleshooting remains in `docs/solutions/`.
