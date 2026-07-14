# Gemini Omni Flash — multimodal input (image-to-video, reference-to-video, video editing)

**Date:** 2026-07-14
**Branch:** `feat/gemini-omni-flash-provider` (Phase 2, stacks on the text-to-video MVP already committed at `ee8de88f`)
**Status:** SCOPED — decisions made 2026-07-14. Building **this pass = attach-style image + reference (generate)**; **`edit` deferred to its own mode (Phase 2b)**.

## Decisions (2026-07-14)
- **UX = Direction A (attach), NOT a mode selector.** The prompt keeps its single surface; optional inline attach affordances ("Starting image", "Reference images") reveal reused image-upload zones. Task is inferred from what's attached.
- **`edit` (video upload) is a SEPARATE, LATER mode — out of THIS pass.** That removes the Files API pipeline, video upload, and the EEA/UK/CH geo-gate from this build entirely — all of which were the edit-only weight.
- **This pass = `image_to_video` + `reference_to_video` only.** Images are small (JPEG/PNG) → sent **inline as base64**, so no Files API is needed at all here.
- Result: a much smaller, lower-risk build than the full plan below (which stays as the record for when we add the edit mode).

## Goal
Extend the shipped text-to-video Gemini integration so a user can also provide **input media**, covering three of Omni's four task types:
- `image_to_video` — a starting-frame image
- `reference_to_video` — up to N reference images (subject consistency)
- `edit` — **upload your own video** and edit it conversationally

`text_to_video` is already shipped. **`video-as-reference` is explicitly EXCLUDED** — Google's docs say video references (≤3s) are "accepted by the schema but not correctly processed by the model at this time." We only offer video *editing*, which works.

## What Omni requires (from ai.google.dev/gemini-api/docs/omni)
- **Task**: `generation_config.video_config.task` = `image_to_video | reference_to_video | edit` (omit → auto-inferred).
- **Images**: JPEG/PNG, inline base64 or Files API.
- **Video (edit)**: uploaded via the **Files API** (`client.files.upload`), polled until `state === ACTIVE`, then referenced. Inline base64 allowed but discouraged (size).
- **Role tags in the prompt**: `<FIRST_FRAME>` (starting frame), `<IMAGE_REF_0>`, `<IMAGE_REF_1>`, … (references). Explicit form: `[# Sources <FIRST_FRAME>@Image1]`, `[# References <IMAGE_REF_0>@Image1]`.
- **Hard limits**: no multi-video, no audio references, no video extension/interpolation, no YouTube. **`edit` is unavailable in EEA/Switzerland/UK** (A47 = UAE, unaffected; note it for future EU end-users).

## Design decisions

**D1 — UX: an explicit input-mode selector (recommended), not silent inference.**
Omni auto-infers the task, but this whole session's theme is "don't confuse the user." A small segmented control on the Gemini form — **Text · Image · Reference · Edit video** — that reveals the matching upload zone maps 1:1 to the task types and makes the mode unambiguous. (Alternative: always-visible optional upload zones with task inference — more flexible but more cluttered and easy to combine incompatibly. Recommend explicit modes.)

**D2 — Reuse existing upload infra; the Files API step is server-side only.**
- Images → existing `POST /api/ai-videos/upload-frame` → Supabase URL, validated with `isValidFrameUrl`. Reuse the i2v/r2v upload UI components.
- Video → existing `POST /api/ai-videos/upload-video` → Supabase URL.
- The **provider client** (server) then bridges to Google: **images inline as base64** (small, JPEG/PNG — skip Files API); **video via the Files API** (download from Supabase → upload bytes to `POST https://generativelanguage.googleapis.com/upload/v1beta/files` → poll `GET /v1beta/files/{id}` until `ACTIVE` → reference). Same key-never-leaves-server posture as the output path.

**D3 — Registry expresses modes, not the fixed `requiresImage`/`requiresReferences` booleans.**
Those are per-model all-or-nothing flags (wrong for a model that supports *all* modes). Add a capability field, e.g. `inputModes: ['text','image','reference','edit']`, that the form reads to render the D1 selector. Keeps `requiresImage/requiresReferences` false (so the existing always-on i2v/r2v gates don't fire).

**D4 — Prompt assembly builds the role tags.**
`generateGeminiVideo` gains `opts.task` + `opts.media` and prepends the tag block (`<FIRST_FRAME>` / `<IMAGE_REF_N>`) per the docs, then sets `video_config.task`.

## Implementation
1. **Registry** (`ai-video-models.ts`): add `inputModes` to the gemini entry.
2. **Provider client** (`gemini-video-provider.ts`): new `uploadToGeminiFiles(bytes, mime)` (upload + poll ACTIVE); extend `generateGeminiVideo` to accept `{ task, firstFrameUrl?, referenceUrls?, editVideoUrl? }`, base64-inline images, Files-API the edit video, build role tags, set `video_config.task`.
3. **Route** (`ai-videos/route.ts`): in the `google` branch, validate the media URLs (`isValidFrameUrl` for images; a video-URL validator for the edit source — must be the user's own Supabase upload), thread `task` + media into `generateGeminiVideo`. Billing unchanged (still 20cr flat). `maxDuration` already 300 — but **video editing may run longer**; confirm Omni edit wall-clock during the build and bump if needed.
4. **Form** (`VideoGeneratorForm.tsx`): the D1 mode selector for `inputModes` models; reveal the reused image/video upload zones per mode; carry the selected mode + media into the submit payload. Keep all the Phase-1 UX cues (latency note, audio note, etc.).
5. **Types/validation**: extend the submit schema for the google media fields + a video-URL validator.

## Constraints / gotchas to honor
- Video-**reference** is broken → not offered (edit only).
- `edit` geo-restricted (EEA/UK/CH) — note in code; no gate needed for A47/UAE now.
- Images JPEG/PNG only (validate).
- Files API upload + poll adds latency to `edit` → watch `maxDuration`.
- Key-never-leaves-server posture extends to input: we fetch the user's Supabase media server-side and push to Google; the browser never talks to Google.

## Out of scope
- Video-as-reference (broken upstream).
- Multi-video / audio-reference / interpolation / YouTube source (unsupported upstream).
- Conversational multi-turn editing via `previous_interaction_id` (a later enhancement — this pass is single-shot edit).

## Verification
- `tsc` clean.
- Live per mode: text (regression), image→video (first-frame respected), reference→video (subject carried), edit (uploaded clip edited). Each: 20cr, `supabase.co` URL, plays.
- Confirm the edit path stays within `maxDuration`.
