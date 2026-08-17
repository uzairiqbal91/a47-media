# Library image grid consistency

## Goal

Make the Images tab in the dashboard Library read as one orderly archive: successful, processing, and failed image generations must occupy identical preview geometry and align in stable rows.

## Scope

- Change only the Library Images tab in `src/components/media-library/MediaLibrary.tsx` and the narrow ImageCard presentation API it consumes.
- Preserve the standalone AI Images gallery's existing freeform image proportions.
- Preserve status labels, error messages, keyboard access, download controls, and image-opening behaviour.

## Design

The Library will render images in the same responsive grid already used by its Videos tab: one column on small screens, two on medium screens, and three on large screens. The masonry columns layout will be removed.

Each Library image card will use a 4:3 preview frame. Completed images will fill that frame with `object-cover`; processing and failure states will use the same frame. The existing two-line prompt and status metadata will remain below the frame, so cards start and end in consistent positions without concealing generation status.

## Error handling

Failed generations continue to show their provider error inside the preview frame and retain the existing Failed status beneath it. No retry behaviour is introduced or changed.

## Verification

- Add a component test that checks Library image items are rendered in the regular grid and request the fixed-aspect Library presentation.
- Run the focused MediaLibrary test file.
- Run formatting/type-safe checks available for the touched code.
