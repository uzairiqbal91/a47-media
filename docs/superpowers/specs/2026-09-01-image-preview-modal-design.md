# Unified Image Preview Modal Design

## Goal

Replace the separate Library and AI Images preview experiences with one shared image-preview modal. The modal should feel calm and cohesive, preserve page-specific workflows, and make the most useful action obvious without presenting every action at equal weight.

## Scope

This design applies to image previews opened from:

- `/dashboard/library`
- `/dashboard/ai-images`

Video and voice details in the Library remain unchanged. Their existing responsive dialog behavior must continue to work.

## Shared Structure

The shared image-preview modal has two desktop regions:

1. A large image stage on the left.
2. A fixed-width details and actions panel on the right.

The visual system is intentionally soft and consistent:

- Modal container: 28px corner radius on desktop.
- Image container: 20px corner radius.
- Standard buttons and menus: 14px corner radius.
- Compact icon controls such as Close, Previous, and Next: circular.
- One quiet border and restrained shadow on the modal; avoid nested cards and heavy elevation.

On small screens, the experience becomes a full-screen image viewer with a compact header and a vertically scrollable details/actions section below the image. Touch targets remain at least 44px high.

## Header and Details

The panel header contains:

- The image title.
- A small pencil control beside the title when renaming is available.
- A favourite heart beside the title on the Library page.
- Creation date and the current image position below the title.
- A circular Close control aligned to the top-right.

The prompt appears as readable body content under a small `Prompt` label. It should not sit inside a large grey card. Model, size, quality, and reference thumbnails follow as quiet metadata and only appear when values exist.

## Navigation

Previous and Next controls sit inside the image stage. A control is hidden when there is no item in that direction instead of remaining visible in a disabled state.

The modal supports:

- Left and Right Arrow keys for navigation.
- Escape to close, except while cancelling an active rename.
- Focus restoration to the image card that opened the modal.

Changing images resets temporary states such as delete confirmation, copied-link feedback, and rename errors.

## Action Hierarchy

Every context supplies one primary action and exactly two visible secondary actions.

| Context | Primary action | Visible secondary actions | Additional actions |
| --- | --- | --- | --- |
| Library | Create variation | Download; Animate in Video | Favourite and Rename in the header |
| AI Images | Download | Use as reference; Reuse settings | Copy URL in the More menu |

The action treatment is shared:

- Primary action: full-width filled button.
- Secondary actions: two equal-width outlined buttons on desktop; stacked when space is constrained.
- More: compact rounded icon button beside the action group, shown only when it contains actions.
- Delete: quiet destructive row at the bottom of the panel, separated from creation actions by whitespace and a divider.

The Library no longer shows `Use as reference` because its current behavior duplicates `Create variation`. `Create variation` remains the single image-to-image creation handoff from the Library.

## Rename, Favourite, Copy, and Delete States

Rename swaps the title for an inline input. Enter saves, Escape cancels, and blur saves when the value is valid. Existing title validation and error recovery remain in place.

Favourite is an icon toggle with an accessible label and pressed state. It updates optimistically and restores the previous state if saving fails.

Copy URL changes its menu label to `Copied` briefly after success.

Delete uses an inline confirmation in the destructive row rather than opening another modal. The row changes to `Delete image?` with Cancel and Delete controls. A successful deletion closes the modal or advances safely according to the calling page's existing behavior; a failed deletion restores the normal row and shows an inline error.

## Component Boundary

Create one shared image-preview presentation component that owns:

- Responsive modal layout.
- Image stage and navigation controls.
- Header, prompt, metadata, and reference display.
- Consistent action placement and visual states.
- Keyboard and focus behavior.

Library and AI Images adapters remain responsible for their existing data types and side effects. Each adapter maps its image data and action callbacks into the shared component. This avoids coupling the shared UI to either API model and keeps mutations in their existing owners.

The existing Library dialog continues to render its current video and voice detail views. Only its image branch adopts the shared image-preview component.

## Error and Accessibility Requirements

- Preserve Radix Dialog focus trapping, accessible title, and close behavior.
- Every icon-only control has an accessible name.
- Actions expose pending, success, confirmation, and error states without changing the panel layout unexpectedly.
- Destructive and unavailable actions cannot be triggered twice.
- Prompt and metadata remain readable at browser zoom and in narrow viewports.
- Decorative icons are hidden from assistive technology.

## Verification

Component tests must cover:

- Context-aware action mapping for Library and AI Images.
- Hidden unavailable navigation controls.
- Keyboard navigation and close behavior.
- Rename and favourite states in the Library.
- Copy URL feedback in AI Images.
- Inline delete confirmation, cancellation, success, and failure.
- Responsive action stacking and accessible names.
- Continued video and voice behavior in the Library dialog.

Run the focused component tests, relevant Library and AI Images suites, `git diff --check`, and the repository's broader test command if the focused checks pass.
