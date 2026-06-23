---
title: HeyGen AI Avatar Studio
type: feat
status: active
date: 2026-06-22
brainstorm: docs/brainstorms/2026-06-22-heygen-avatar-studio-brainstorm.md
reviewed: 2026-06-22 (architecture, security, data-integrity, simplicity panel)
---

# ✨ HeyGen AI Avatar Studio

## Overview

A new user-facing service at `/dashboard/ai-avatars` that turns **a user's portrait photo (or a
preset avatar) + a script** into a **talking-avatar video** via the **HeyGen Avatar IV** engine,
voiced by **ElevenLabs** TTS. Output is **9:16, 1080p MP4**. It reuses the AI Video Generator's proven
infrastructure (credit billing, CAS idempotency, reupload-with-refresh, two-panel UI) but ships a
**deliberately lean v1**: **reject-when-full** (no queue), **poll-only** completion (no webhook), and
**upload-at-submit** portraits (no staging) — each chosen because it leaves a clean seam to add the
heavier version later without reworking the spine.

This plan answers **HOW**. The **WHAT** is settled in the
[brainstorm](../brainstorms/2026-06-22-heygen-avatar-studio-brainstorm.md). It incorporates a
four-reviewer technical review (architecture / security / data-integrity / simplicity).

## Problem Statement / Motivation

B2B users want presenter-style talking videos from their own face (or a provided avatar) without a
studio. Existing video models do scene/B-roll, not script-driven talking avatars. HeyGen Avatar IV
fills that gap and — counter-intuitively — is **cheaper per second ($0.067/s) than our existing 1080p
video models**, landing at high margin at the standard rate.

## Proposed Solution (v1 flow — single coherent path)

```
Pick preset avatar  ── or ── upload portrait (client compresses to ≤1.5MB JPEG; HEIC fails to decode → rejected)
Write script (≤900 chars)  [AI-generate is a Phase 4 add]
Pick ElevenLabs voice
        │
   SUBMIT (maxDuration=300, single path — no queue branch)
        │
   auth → validate per-field → preset=closed-allowlist lookup / upload=magic-byte+size check
        │
   pre-flight: balance ≥ MIN_FLOOR? (advisory)  ·  per-user hourly cap  ·  global kill-switch (fail-closed)
        │
   reject-when-full: activeHeygenCount ≥ MAX_HEYGEN_CONCURRENT → 429 "studio busy"
        │
   ElevenLabs TTS (WAV) ── know exact audio seconds  (authoritative gate is the deduct below, not pre-flight)
        │
   deduct_credits(ceil(audioSec) × AVATAR_CREDITS_PER_SECOND)   → 402 if insufficient (ate ~3¢ TTS, acceptable)
        │
   insert row (status=processing-pending: 'pending')  ·  write portrait copy to bucket (committed, always referenced)
        │
   upload audio asset → HeyGen ; upload image → HeyGen (image_key)   [persist heygen ids on row for cleanup]
        │
   submit Avatar IV (9:16, 1080p) ; on 429 → refund + "busy" ; stamp processing_started_at ; status=processing
        │
   client polls GET /api/ai-avatars/[id]  (CAS processing→downloading)  → download → reupload to `ai_avatars`
        │
   show in history.  ANY failure path → refund (full, via refund_avatar_credits) + delete uploaded HeyGen assets.
```

## Technical Approach

### Key decisions (resolved — ★ = changed by the technical review)

| # | Decision | Choice | Why |
|---|---|---|---|
| D1 | Avatar IV path | **Dedicated Avatar IV endpoint** (v3 `POST /v3/videos` `type:"image"`; v2 `POST /v2/video/av4/generate` fallback) | Animates a raw uploaded image directly — **no `avatar_group`/`talking_photo_id` step** (that's only for the fixed Ali/Aisha presenters). |
| D2 | Billing | **Deduct AFTER TTS on exact audio seconds**; full refund on failure | Duration unknown until TTS. No partial-refund RPC needed. Pre-flight balance is *advisory*; the **atomic `deduct_credits` is the authoritative gate** — never submit to HeyGen before a successful deduct. |
| D3 | Voice | **ElevenLabs BYO** → upload as HeyGen **audio asset** (`audio_asset_id`) | HeyGen may not fetch Supabase URLs. Resolve voice via existing hardened resolver with `created_by` ownership filter. |
| D4 ★ | Completion | **Poll-only for v1** (client poll loop + `GET [id]` CAS). HMAC webhook deferred. | Feature is throughput-bound (10 slots, 2–10 min renders), not latency-bound. Webhook slots into the same poll seam later. |
| D5 ★ | Concurrency | **Reject-when-full for v1**: `activeHeygenCount ≥ MAX_HEYGEN_CONCURRENT` → 429. Queue deferred. | Avoids the count-then-submit TOCTOU race and the queued-WAV problem entirely. The `pending` status is the seam for a real queue later. |
| D6 ★ | Portrait upload | **Upload-at-submit** (client compresses; sent with POST). No staging/GC. | Eliminates the `assertOwnedStagingFile` IDOR/SSRF chokepoint, the staging/committed schema split, and the GC cron. Browser previews locally via `URL.createObjectURL`. A committed copy is written at submit (always referenced → no orphans). |
| D7 | HEIC | **Reject** (JPEG/PNG/WebP only), detected via `ftyp` brand sniff server-side | Browsers can't decode HEIC → client compression naturally fails too. Transcode is a later enhancement. |
| D8 | Preset avatars | **Pre-registered `image_key`s in a closed server-side allowlist**; `presetId` looked up, never passed through | Avoids re-upload; prevents arbitrary-asset-key injection. |
| D9 | Retry | New job for failures; reupload-only (no re-charge) for expired-URL | Don't resume half-built pipelines; don't re-bill a rendered video. |
| D10 ★ | Stale timeout | Render-age clock via `processing_started_at`, **≥35 min** (HeyGen max ~30 min); `pending` rows never render-timed-out | Avoids false-failing slow renders; reduces late-success-after-fail orphans. Late success on a terminal row is **dropped + logged** (reconciliation), never resurrected/re-charged. |
| D11 | API version | v3 primary; v2 av4 proven fallback. **Phase 0 curl-verifies the exact contract.** | v2/v1 sunset ~Oct 31 2026. |
| D12 ★ | Refund | **New `refund_avatar_credits` RPC** targeting `ai_avatar_generations` | `refund_credits` **hardcodes `ai_video_generations` in its body** → reusing it silently skips the refund (lost credits). New RPC's idempotency guard must flip `ai_avatar_generations.credits_refunded`. |
| D13 ★ | Cost controls | **Global kill-switch ships WITH the pipeline** (Phase 1/2), fail-closed; covers **both** HeyGen seconds and ElevenLabs characters | TTS is a separate provider bill; the kill-switch must cover it too. |
| D14 ★ | Table security | **RLS = SELECT-only for clients**; all writes via service-role | Owner write policies would let a user forge `credits_refunded=true` / `status=completed` on a billing table. Don't copy the ai-videos write policies. |

### Pricing / margin
- HeyGen Avatar IV: **$4/min = $0.067/s** (1080p). ElevenLabs ~$0.18/1k chars (~$0.15 for 60s).
- User rate: **2 credits/sec** via `AVATAR_CREDITS_PER_SECOND` (default 2). Margin ~79–86%.
- Per-render cap: **≤900 chars / ~60s** (≤120 credits). `calculateAvatarCreditCost(sec) = ceil(sec) × rate`.

### Data model

```mermaid
erDiagram
    auth_users ||--o{ ai_avatar_generations : owns
    video_voices ||--o{ ai_avatar_generations : voices
    ai_avatar_generations {
        uuid id PK
        uuid publisher_id FK "REFERENCES auth.users(id) ON DELETE CASCADE"
        text avatar_source "CHECK preset|upload"
        text portrait_url "committed Supabase copy (uploads only); null for presets"
        text preset_id "nullable; resolves to closed-allowlist image_key"
        text heygen_image_key "persisted for cleanup"
        text heygen_audio_asset_id "persisted for cleanup"
        text voice_slug
        text script "CHECK length 1..900"
        int  audio_duration_sec "CHECK > 0"
        int  final_duration_sec "nullable until completion"
        int  credits_charged "NOT NULL DEFAULT 0, CHECK >= 0"
        bool credits_refunded "NOT NULL DEFAULT false"
        text status "NOT NULL DEFAULT pending; CHECK pending|processing|downloading|completed|failed|cancelled"
        text external_task_id "HeyGen video_id (indexed)"
        text storage_path "permanent Supabase path after reupload"
        text video_url "HeyGen CDN then Supabase"
        text reupload_status
        text completed_via "CHECK poll (webhook later)"
        text error_code "CHECK retryable|content_reject|provider|null"
        text error_message
        timestamptz consent_given_at "CHECK (avatar_source='preset' OR consent_given_at IS NOT NULL); immutable via trigger"
        timestamptz processing_started_at "CHECK (status NOT IN (processing,downloading) OR processing_started_at IS NOT NULL)"
        timestamptz created_at
        timestamptz updated_at
        timestamptz completed_at
    }
```

**Migration is MANUAL** (Ken runs SQL in the Supabase SQL Editor — never `apply_migration` via MCP). The
SQL file is committed under `supabase/migrations/` for version control only. **The `refund_avatar_credits`
RPC goes in the SAME migration file as the table**, and the deploy gate is: *do not deploy code until both
the table and the RPC exist* (otherwise every refund throws and is swallowed → silent credit loss).

**Indexes** (new empty table — all safe): partial queue/lookup index that won't be needed for v1's
reject-when-full but is cheap and future-proofs the queue: `(external_task_id)` for poll lookups;
`(publisher_id, status, created_at)` for the history list; `(status)` for the active-count gate.

**Bucket `ai_avatars`** (public read, owner write) with bucket-level `file_size_limit` +
`allowed_mime_types` (security control, per the signed-url-invariants learning). Create before Phase 1's
upload route.

### Files to create / change (v1)

**New — API routes** (`src/app/api/ai-avatars/`)
- `route.ts` — `GET` (paginated history) + `POST` (the single-path orchestration above). `maxDuration = 300`.
- `[id]/route.ts` — `GET` poll (CAS `processing → downloading`), `DELETE` (cancel + refund via stored `credits_charged` + asset cleanup).
- `generate-script/route.ts` — **Phase 4** — thin wrapper over `callOpenRouter`, ≤900-char constraint, strips markdown.

**New — cron**
- Reupload: **reuse / parameterize** the existing `ai-video-reupload` logic (table + bucket params) rather than fork it — it has hand-tuned batch/retry settings (per MEMORY). HeyGen URLs expire ~7 days; re-poll status for a fresh URL on expiry. Two-clock stale cleanup (render-age via `processing_started_at`, ≥35 min) lives here too.

**New — lib** (3 modules, not 5)
- `src/lib/ai/heygen-avatar-provider.ts` — v3 client: `uploadAsset`, `submitAvatarIV`, `pollAvatarStatus`, retry (3×, `[5s,10s,20s]`, fail-fast 401/402/403), per-fetch hard timeout. Adapt from `worker/pipeline/heygen.ts`.
- `src/lib/ai/ai-avatar-models.ts` — **flat config** (one engine/res/ratio): caps, `AVATAR_CREDITS_PER_SECOND`, `calculateAvatarCreditCost`, the preset closed-allowlist registry. No N-model flag machinery.
- `src/lib/credits/refund-avatar-credits.ts` — wraps the new `refund_avatar_credits` RPC; **refund amount = `row.credits_charged`, never recomputed**.

**New — UI** (`src/components/ai-avatars/`) — clone the ai-videos shell
- `AvatarStudio.tsx` (two-panel), `AvatarGeneratorForm.tsx` (preset picker / photo upload with **client-side compress + local preview**, script box, voice picker, **consent checkbox**), `AvatarHistoryList.tsx`, `AvatarRow.tsx`. Reuse existing magic-byte/upload validation helpers.
- `src/app/dashboard/ai-avatars/page.tsx` — SSR auth-gate + initial load (clone `ai-videos/page.tsx`).

**Edits**
- `src/lib/ai/ai-video-providers.ts` — add HeyGen download host(s) to `ALLOWED_VIDEO_HOSTS` as **specific hosts** (incl. the Phase-0-verified presigned-download host); avoid bare-domain suffixes.
- `next.config.js` — add HeyGen API host to **`connect-src`** (CDN hosts already in `media-src`; `storage.googleapis.com` already present).
- `src/components/dashboard/NavSheetContent.tsx` — add `{ label: 'AI Avatars', href: '/dashboard/ai-avatars', icon: … }`.
- `src/lib/constants/feature-gating.ts` — add `/dashboard/ai-avatars` to `ALLOWED_ROUTES_FOR_GATED_USERS`.

**New — DB (manual)**
- `supabase/migrations/20260622_create_ai_avatar_generations.sql` — table + indexes + CHECKs + **SELECT-only RLS** + `refund_avatar_credits` RPC + `consent_given_at` immutability trigger (copy the `presenters`/`video_voices` slug-immutability pattern; reuse shared `update_updated_at_column()` via `DROP TRIGGER IF EXISTS … ; CREATE TRIGGER …` — do **not** `CREATE OR REPLACE` the shared fn).
- Bucket `ai_avatars` + policies + bucket-level MIME/size limits.

### Submit orchestration (pseudocode — `src/app/api/ai-avatars/route.ts`)

```typescript
export const maxDuration = 300

export async function POST(req) {
  if (!await killSwitchOk()) return 503('AI Avatars temporarily unavailable')  // D13, fail-closed
  const user = await requireAuth()
  const { avatarSource, presetId, portraitFile, script, voiceSlug, consent } = await parse(req)

  // ---- validate, fail loud per field ----
  if (avatarSource === 'upload' && consent !== true) return 400('Consent required')
  assertField(script?.trim(), 'Script is required')
  assertField(script.length <= 900, 'Script must be ≤900 characters')
  assertField(voiceSlug, 'Voice is required')
  let imageKey, portraitUrl = null
  if (avatarSource === 'preset') {
    imageKey = PRESET_ALLOWLIST[presetId] ?? throw 400('Unknown preset')   // D8 closed allowlist
  } else {
    assertMagicBytes(portraitFile, ['jpeg','png','webp'])                  // ftyp sniff; reject HEIC (D7)
    assertSize(portraitFile, MAX_PORTRAIT_BYTES)
  }

  // ---- pre-flight (advisory) + abuse gates BEFORE paid TTS ----
  if (balance(user) < MIN_FLOOR) return 402('Insufficient credits')        // MIN_FLOOR > 0
  await assertTtsRateLimit(user.id)        // DB-backed, shared w/ preview; 429
  await assertGlobalTtsCap()               // global ElevenLabs char cap; 503
  if (await activeHeygenCount() >= MAX_HEYGEN_CONCURRENT) return 429('Studio busy — try again shortly')  // D5

  // ---- TTS (cheap) then EXACT deduct (authoritative) ----
  const voiceId = await resolveVoice(voiceSlug, user.id)   // 400 if unavailable/not owned
  assertField(script.length <= MAX_TTS_TEXT_LENGTH, 'too long')   // server cap; provider won't enforce
  const wav = await elevenLabs.synthesize(stripMarkdown(script), voiceId)
  const audioSec = wavDurationSeconds(wav)
  const credits  = calculateAvatarCreditCost(audioSec)
  try { await rpc('deduct_credits', { p_amount: credits, ... }) }
  catch (InsufficientCredits) { return 402({ required: credits }) }       // ate ~3¢ TTS; acceptable

  if (avatarSource === 'upload') portraitUrl = await putCommitted(user.id, portraitFile)  // always referenced
  const row = await insert({ status:'pending', credits_charged:credits, audio_duration_sec:audioSec,
                             avatar_source:avatarSource, portrait_url:portraitUrl, preset_id:presetId,
                             voice_slug:voiceSlug, script,
                             consent_given_at: avatarSource==='upload' ? now : null })

  try {
    const audioAssetId = await heygen.uploadAsset(wav, 'audio/wav')
    await update(row, { heygen_audio_asset_id: audioAssetId })
    const imgKey = avatarSource==='preset' ? imageKey
                 : await heygen.uploadAsset(portraitFile, portraitFile.mime)
    await update(row, { heygen_image_key: imgKey })
    const videoId = await heygen.submitAvatarIV({ imageKey: imgKey, audioAssetId,
                                                  aspectRatio:'9:16', resolution:'1080p' })
    await update(row, { status:'processing', external_task_id:videoId, processing_started_at:now })
    return 202({ id: row.id, status:'processing' })
  } catch (err) {
    if (isRateLimit(err)) {                                    // HeyGen 429 on submit
      await refundAvatarCredits(row, credits); await cleanupHeygenAssets(row)
      await update(row, { status:'failed', error_code:'retryable' })
      return 429('Studio busy — try again shortly')
    }
    await refundAvatarCredits(row, credits)                    // full refund, reads credits_charged (D12)
    await cleanupHeygenAssets(row)                             // delete uploaded assets (C3 matrix)
    await update(row, { status:'failed', error_code: classify(err), error_message: sanitize(err) })
    return statusFor(err)                                      // content_reject → specific 4xx message, no retry
  }
}
```

## Implementation Phases

### Phase 0 — Verify HeyGen Avatar IV contract (spike; GATES everything) — ✅ DONE 2026-06-22
- Verified against the live API. Full results: **`docs/reference/heygen-avatar-iv-api.md`**. No blockers.
- **Confirmed:** v3 `POST /v3/videos` image→video; `data.video_id` create shape; status flow `waiting→processing→completed`; `resolution∈{4k,1080p,720p}`; `aspect_ratio∈{16:9,9:16,4:5,5:4,1:1,auto}`; 9:16/1080p accepted; `video_url` on `files2.heygen.ai`, presigned, **expires exactly 7 days**; 1s render ≈ 31s wall-clock; quota endpoint `GET /v2/user/remaining_quota`.
- **New gotchas to bake into Phase 1/2:**
  - **Audio WAV must be uploaded with `Content-Type: audio/x-wav`** (HeyGen rejects `audio/wav`). Our `ElevenLabsProvider` emits WAV → set this header in `heygen-avatar-provider.uploadAsset`.
  - **v3 `image.asset_id` = the upload's `data.id`** (not `image_key`). v2 av4 uses `image_key`.
  - **Face detection is a synchronous free `400` at submit** ("No face detected") → map to `error_code='content_reject'`, specific message, no retry, no charge (it fails before deduct-relevant work — keep face submit attempt cheap).
  - **WEBP is rejected by HeyGen upload** → transcode WEBP→JPEG client-side before upload (JPEG/PNG upload fine).
  - **Hosts:** download/playback `files2.heygen.ai`; uploaded-asset/gif `resource2.heygen.ai` → SSRF allowlist + `media-src` (the latter already has `*.heygen.ai`); `api.heygen.com` + `upload.heygen.com` → `connect-src`.

### Phase 1 — Thin vertical slice (the shippable MVP)
- Migration SQL (table + indexes + CHECKs + SELECT-only RLS + `refund_avatar_credits` + consent trigger) → **hand to Ken**; create `ai_avatars` bucket + limits.
- `ai-avatar-models.ts` (caps, rate, preset allowlist), pre-register preset `image_key`s (one-time script).
- `heygen-avatar-provider.ts`; `refund-avatar-credits.ts`.
- `POST /api/ai-avatars` (single-path: preset-only, type-only script, deduct-after-TTS, reject-when-full, kill-switch) + `[id]` GET poll (CAS) + DELETE.
- SSRF allowlist + `connect-src` CSP; nav + gating; minimal two-panel UI + history with client poll.
- **Verify:** preset avatar + short script → completed video on a preview deploy; forced failures refund (idempotent across poll + DELETE) + clean up assets; `npx tsc --noEmit` clean.

### Phase 2 — User photo (upload-at-submit) + consent
- `AvatarGeneratorForm` photo upload: client-side compress (canvas → JPEG ≤1.5MB), local preview, **consent checkbox**; server magic-byte (`ftyp`) + size + HEIC rejection; committed copy write.
- Server-enforced consent (400 without) + persisted `consent_given_at`.
- **Verify:** JPEG/PNG/WebP upload → video; HEIC rejected with clear message; consent enforced server-side; user A cannot use user B's voice.

### Phase 3 — Durability
- Reupload-with-refresh (reuse parameterized `ai-video-reupload` helper; HeyGen 7-day expiry) + two-clock stale cleanup (≥35 min render age) + late-success-drop-and-log.
- **Verify:** expired URL recovered by cron; slow render not false-failed; late success after timeout-fail is dropped + logged (no double charge).

### Phase 4 — UX adds (additive, behind clean seams)
- AI-generate script (`generate-script/route.ts`, ≤900 chars, markdown-stripped); specific error messages (content-reject vs retryable); 402/429/413 toasts; retry semantics (new job; reupload-only for expired URL).
- **Verify:** both script modes work; each error state shows a correct, specific message.

### Deferred to post-v1 (clean seams preserved)
HMAC webhook (latency), real queue + drain + ETA UI (volume), staging upload + GC, TTS preview, HEIC transcode, configurable daily-cost-cap subsystem (v1 ships a boolean kill-switch + global TTS/HeyGen caps). Each plugs into an existing seam (`pending` status / poll loop) without spine rework.

## Acceptance Criteria

### Functional
- [ ] Preset avatar + script → completed 9:16/1080p video in history (Phase 1).
- [ ] Uploaded JPEG/PNG/WebP portrait (compressed client-side, with consent) → completed video (Phase 2).
- [ ] HEIC rejected (via `ftyp`) with a clear convert message.
- [ ] Charged on **exact audio seconds**; failures **fully refund**.
- [ ] AI-generate + type-your-own script both work; AI output ≤900 chars (Phase 4).

### Correctness / safety
- [ ] ElevenLabs failure deducts **no** credits; HeyGen submit only after a **successful** `deduct_credits`.
- [ ] Refund is idempotent across poll + DELETE + stale-cleanup (guard flips `ai_avatar_generations.credits_refunded`); refund amount = stored `credits_charged`.
- [ ] Every failure branch refunds (if deducted) **and** deletes uploaded HeyGen assets.
- [ ] `activeHeygenCount ≥ MAX_HEYGEN_CONCURRENT` → 429; HeyGen 429 on submit → refund + "busy" (not a silent over-spend).
- [ ] RLS allows **client SELECT only**; no client INSERT/UPDATE/DELETE on the table.
- [ ] Consent enforced **server-side** for uploads, persisted, immutable (trigger), and **kept off Realtime + out of logs**.
- [ ] Likeness/NSFW rejection → distinct message, **no retry**, refunded.
- [ ] Render timeout uses `processing_started_at` (≥35 min); late success on terminal row is **dropped + logged**, never re-charged.
- [ ] `assertOwned`/voice resolution preserves the `created_by IS NULL OR = auth.uid()` filter; preset = closed allowlist (no `image_key` passthrough).
- [ ] Global kill-switch + per-user TTS rate limit (DB-backed) + global ElevenLabs cap all enforced; `MIN_FLOOR > 0`.
- [ ] No API keys, script text, portrait URLs, or consent PII in logs; upstream error bodies sanitized.

### Non-functional
- [ ] `npx tsc --noEmit` clean; no `console.log`; `Array.from(new Set())`; new hosts in SSRF allowlist + CSP (specific hosts).

## Dependencies & Risks
- **HeyGen v3 contract unverified** → Phase 0 gates everything (high); v2 av4 fallback.
- **$4/min cost** → kill-switch + global caps ship in Phase 1/2, fail-closed (med).
- **10-slot global cap** → reject-when-full is honest backpressure for v1; communicate "studio busy"; queue when volume justifies (med).
- **Upload-at-submit + 4.5MB Vercel body limit** → client-side compression keeps portraits small; HEIC naturally fails client decode (low).
- **Manual migration ordering** → table + RPC in one file; don't deploy code until both exist (med).

## New env vars
`HEYGEN_API_KEY` (exists), `MAX_HEYGEN_CONCURRENT` (default 10), `MAX_USER_HOURLY_AVATARS`,
`MAX_USER_HOURLY_TTS`, `AVATAR_CREDITS_PER_SECOND` (default 2), `AVATAR_MIN_CREDIT_FLOOR`,
`AVATAR_GLOBAL_DAILY_CAP` + `ELEVENLABS_GLOBAL_DAILY_CHARS` (kill-switch), `AVATAR_STUDIO_ENABLED` (boolean).
(`HEYGEN_WEBHOOK_SECRET` only when the webhook ships post-v1.)

## References & Research

### Internal (clone/extend)
- `src/app/api/ai-videos/route.ts`, `[id]/route.ts` — submit order, stale cleanup, poll + CAS, DELETE refund.
- `supabase/migrations/20260312_ai_video_credits.sql` — `deduct_credits` / `refund_credits` (note: **`ai_video_generations` hardcoded** in the refund guard → why D12 forks it).
- `supabase/migrations/20260310_create_ai_video_generations.sql` — table/RLS pattern (do **not** copy the owner write policies — D14).
- `src/lib/credits/refund-video-credits.ts` — idempotent refund wrapper to mirror.
- `src/lib/ai/elevenlabs-tts.ts` — `synthesize() → WAV`, `eleven_multilingual_v2`, `ELEVENLABS_API_KEY` (no length cap — enforce server-side).
- `src/app/api/video-voices/[slug]/resolve/route.ts` — server-side voice resolution w/ ownership filter (reuse).
- `worker/pipeline/heygen.ts` + `worker/scripts/upload-heygen-photo.ts` + `src/app/api/video-generation/heygen/{upload-background,script}/route.ts` — HeyGen client + asset upload + Claude script writer references.
- `src/app/api/cron/ai-video-reupload/route.ts` — reupload-with-refresh to parameterize.
- `src/components/ai-videos/AiVideoStudio.tsx`, `VideoGeneratorForm.tsx` — UI shell to clone.
- `src/lib/ai/ai-video-providers.ts` (SSRF) + `next.config.js` (CSP).

### Institutional learnings (docs/solutions/)
- `byteplus-webhook-polling-race-condition-cas-idempotency.md` — **true CAS** (distinct intermediate state + `.select().single()`).
- `byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md` — refund all paths; size guard before download.
- `heygen-omnihuman-presenter-avatar-api-migration.md` — submit/poll/retry, 5s poll, ≥10-min timeout, fail-fast 401/402/403.
- `heygen-formdata-empty-strings-silent-failure.md` — validate each field; no silent `.catch(()=>{})`.
- `heygen-polling-false-timeout-error.md` — generous timeout; show elapsed.
- `heygen-background-type-color-sent-as-video-url.md` — discriminated background struct.
- `byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` — **3 places** for new hosts; verify real response path.
- `elevenlabs-voice-preview-csp-media-src-blocked.md` — previews on `storage.googleapis.com` (already in `media-src`).
- `signed-url-uploads-server-side-invariants-pr-review.md` — bucket-level MIME/size; server-generated filenames.
- `seedance-swap-frame-supabase-url-download-failure.md` — provider may not fetch Supabase URLs → upload audio as HeyGen asset; reupload-with-refresh.

### External
- Create Video v3: https://developers.heygen.com/reference/create-video · Image-to-Video/Avatar IV: https://developers.heygen.com/image-to-video · Get Video: https://developers.heygen.com/reference/get-video
- Usage limits (10 concurrent, 429/Retry-After, 30-min max): https://developers.heygen.com/docs/usage-limits · Upload Asset: https://docs.heygen.com/reference/upload-asset
- API pricing ($4/min Avatar IV, 12-mo credit expiry): https://help.heygen.com/en/articles/10060327-heygen-api-pricing-explained · ElevenLabs: https://elevenlabs.io/pricing/api

### Related
- Brainstorm: `docs/brainstorms/2026-06-22-heygen-avatar-studio-brainstorm.md`
- Technical review (2026-06-22): architecture / security / data-integrity / simplicity panel — findings folded into D4–D14 and acceptance criteria.
