# HeyGen Avatar IV API — Verified Contract (Phase 0 spike)

**Verified:** 2026-06-22 against the live API with the production `HEYGEN_API_KEY`.
**Purpose:** gating spike for `docs/plans/2026-06-22-feat-heygen-avatar-studio-plan.md`. Every shape below
was confirmed by real request/response, not docs.

Auth: header `x-api-key: <HEYGEN_API_KEY>`. Base: `https://api.heygen.com`. Uploads:
`https://upload.heygen.com`. **Use v3** (`POST /v3/videos`) — verified working for image→video (Avatar IV).

---

## 1. Create video — `POST /v3/videos` (Avatar IV via image)

**Request (verified minimal, 9:16 / 1080p):**
```json
{
  "type": "image",
  "image": { "type": "asset_id", "asset_id": "<upload data.id>" },
  "audio_asset_id": "<upload data.id>",
  "resolution": "1080p",
  "aspect_ratio": "9:16"
}
```
- `type` is a **discriminator** (tagged union). Empty body → `400 "Unable to extract tag using discriminator 'type'"`.
- `image.asset_id` = the **`data.id`** returned by the asset upload (NOT the `image_key`). Verified: passing `data.id` resolves correctly; the API maps it to `image/{id}/original.jpg` internally.
- **Audio source (one of):** `audio_asset_id`, `audio_url`, or `(script + voice_id)`. For ElevenLabs BYO audio → upload the WAV and pass `audio_asset_id`.
- `resolution` enum (verified): **`"4k"`, `"1080p"`, `"720p"`**.
- `aspect_ratio` enum (verified): **`"16:9"`, `"9:16"`, `"4:5"`, `"5:4"`, `"1:1"`, `"auto"`**.
- **No `dimension` object** in v3 (that's v2-only).

**Success response (HTTP 200):**
```json
{ "data": { "output_format": "mp4", "status": "waiting", "video_id": "<id>" } }
```
→ persist `data.video_id` as `external_task_id`.

**⚠ Face detection is SYNCHRONOUS at submit (free).** A faceless image returns
`400 invalid_parameter "No face detected in the image <image_key>"` — *before* any render/charge. So the
"bad photo" content-reject path is a cheap synchronous 400, not a paid async failure. Surface this as a
specific user message ("use a clear, front-facing photo"), `error_code='content_reject'`, no retry.

Other validation errors are `400` with `{error:{code:"invalid_parameter", message, param?}}`.
Asset lookups that fail → `404 {error:{code:"asset_not_found"}}`.

---

## 2. Status — `GET /v3/videos/{video_id}`

- Unknown id → `404 {error:{code:"video_not_found", message}}`.
- Status progression (verified): **`waiting` → `processing` → `completed`** (`failed` on error).

**`processing` data shape:** `{ created_at, id, status, title }`.

**`completed` data shape (verified):**
```json
{ "data": {
  "id": "<video_id>", "status": "completed",
  "duration": 1.0,
  "video_url": "https://files2.heygen.ai/aws_pacific/avatar_tmp/.../<id>.mp4?Expires=<epoch>&Signature=...&Key-Pair-Id=...",
  "thumbnail_url": "https://files2.heygen.ai/.../<id>.jpeg?Expires=...",
  "gif_url": "https://resource2.heygen.ai/video/<id>/gif.gif",
  "video_page_url": "https://app.heygen.com/videos/<id>",
  "created_at": <epoch>, "completed_at": <epoch>, "title": "<id>"
}}
```
- `data.duration` = final video seconds (use to reconcile/confirm billed seconds).
- **`video_url` / `thumbnail_url` are presigned, host `files2.heygen.ai`.** `Expires - created ≈ 604800s = exactly 7 days.** → must reupload to Supabase before expiry; on expiry, re-call this status endpoint for a fresh signed URL.
- **Latency:** a **1s** render took **~31s** wall-clock (waiting→completed). Fixed overhead dominates; budget poll timeout generously (≥10 min; render-age stale clock ≥35 min per plan D10).

---

## 3. Asset upload — `POST https://upload.heygen.com/v1/asset`

Raw file in the body (`--data-binary`), `x-api-key` header, `Content-Type` matching the file.

**Image (verified, HTTP 200):**
```json
{ "code": 100, "data": {
  "id": "<assetId>", "file_type": "image",
  "url": "https://resource2.heygen.ai/image/<id>/original.jpg",
  "image_key": "image/<id>/original.jpg"
}}
```
- Use `data.id` as v3 `image.asset_id`; use `data.image_key` for the legacy v2 av4 `image_key`.
- **JPEG/PNG work. WEBP upload was rejected** (no `data` returned) → convert webp→jpeg client-side. (Aligns with the plan's JPEG/PNG/WebP-in / HEIC-out decision — but note WEBP may not survive HeyGen upload; prefer JPEG/PNG, or transcode WEBP→JPEG before upload.)

**⚠ Audio WAV gotcha (verified):** `Content-Type: audio/wav` → `400 "Content type not match audio/wav != audio/x-wav"`. **Must send `Content-Type: audio/x-wav`** for WAV. Our `ElevenLabsProvider` returns WAV → set this header when uploading to HeyGen.
```json
{ "code": 100, "data": { "id": "<assetId>", "file_type": "audio",
  "url": "https://resource2.heygen.ai/audio/<id>/original.wav", "image_key": null }}
```

---

## 4. Avatars list — `GET /v2/avatars`

`{ data: { avatars: [...1282], talking_photos: [...] } }`. Each avatar:
```json
{ "avatar_id", "avatar_name", "gender", "preview_image_url", "preview_video_url",
  "premium": false, "type": null, "tags": null, "default_voice_id": null }
```
- `premium` flag **is** present. `preview_image_url` host = `files2.heygen.ai`.
- (For v1 we use uploaded photos + a small curated preset allowlist, not this full list.)

---

## 5. Quota / cost monitoring — `GET /v2/user/remaining_quota`

```json
{ "data": { "remaining_quota": 53912, "details": {
  "api": 53912, "avatar_iv_free_credit": 3, "streaming_avatar_instance_quota": 1, ... }}}
```
- `data.remaining_quota` / `data.details.api` = monitorable balance → wire into the cost kill-switch (plan D13).
- `avatar_iv_free_credit: 3` — a small free Avatar IV allowance exists separately from paid API quota.
- (v1 endpoint `/v1/user/remaining_quota` → 404; use v2.)

---

## 6. SSRF allowlist + CSP hosts to add

- **`files2.heygen.ai`** — rendered `video_url` + `thumbnail_url` (server download/reupload → SSRF allowlist; client playback → `media-src`).
- **`resource2.heygen.ai`** — uploaded asset URLs + `gif_url`.
- **`api.heygen.com`** + **`upload.heygen.com`** — `connect-src` (server-side calls only, but add for completeness).
- `media-src` already contains `*.heygen.ai` (covers files2/resource2). Add the specific hosts to the SSRF `ALLOWED_VIDEO_HOSTS` and `api.heygen.com`/`upload.heygen.com` to `connect-src`.

---

## 7. Net effect on the plan

- ✅ v3 `POST /v3/videos` image→video confirmed; 9:16/1080p accepted; `data.video_id` create shape; status shape; 7-day URL expiry.
- ✅ Asset upload contract confirmed; **audio must be `audio/x-wav`**; image `asset_id` = `data.id`.
- ✅ Face-detection is a **synchronous, free 400** → cheap content-reject path.
- ✅ Quota endpoint exists for the kill-switch.
- ➕ Add **WEBP→JPEG** note to the upload path (WEBP rejected by HeyGen upload).
- No blockers found. Proceed to Phase 1.
