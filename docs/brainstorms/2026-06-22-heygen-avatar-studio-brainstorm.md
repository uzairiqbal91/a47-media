# Brainstorm: HeyGen AI Avatar Studio

**Date:** 2026-06-22
**Status:** Brainstorm complete — ready for planning
**Author:** Ken (with Claude)

## What We're Building

A new user-facing service — **AI Avatar Studio** (`/dashboard/ai-avatars`) — that turns a user's
photo + a script into a talking-avatar video via the **HeyGen Avatar IV** engine, voiced by
**ElevenLabs** text-to-speech.

**Core MVP flow:**

> User uploads a portrait photo → writes or AI-generates a script → picks a voice →
> we generate ElevenLabs audio → upload audio to HeyGen → submit an Avatar IV render
> (9:16, 1080p) → poll/webhook → reupload the result to Supabase → show in history.

It is a sibling to the existing AI Video Generator (`/dashboard/ai-videos`), built by **cloning that
service pattern** rather than bolting onto it.

## Why This Approach

- **Avatar IV is the right engine for "use my own photo."** The cheaper standard engine ($1/min)
  only animates HeyGen's *stock* avatars and their managed talking-photo system — it cannot animate
  an arbitrary uploaded photo. Avatar IV ($4/min) is purpose-built for single-image animation with
  expressive head/face motion, and supports `aspect_ratio: "9:16"` + `resolution: "1080p"`.
- **Margins hold at the standard rate.** $4/min = **$0.067/sec**, which is *cheaper per second* than
  existing 1080p video models (Wan $0.15/s, HappyHorse $0.24/s). At the normal 1080p rate of 2
  credits/sec, margin is ~79% (Enterprise tier) to ~86% (Starter). No premium markup needed.
- **ElevenLabs BYO audio** keeps voices in our own `video_voices` registry (consistent with the
  worker pipeline) and adds negligible cost (~$0.18/1k chars ≈ ~$0.15 for a 60s script).
- **Cloning the `ai-videos` service** reuses ~90% of existing infra: two-panel UI shell, credit
  deduct/refund RPCs, concurrency + rate limits, async poll, and the reupload cron that re-hosts
  expiring provider URLs to Supabase.

## Key Decisions

| Decision | Choice | Notes |
|---|---|---|
| **Avatar source (MVP)** | Upload own photo (Avatar IV) | Generate-from-prompt, stock avatars, and digital twin are post-MVP |
| **Render engine** | HeyGen **Avatar IV** | Forced by upload-photo choice; $4/min ≈ $0.067/s |
| **Output** | **9:16, 1080p, MP4** | v3 enums: `aspect_ratio:"9:16"`, `resolution:"1080p"` |
| **Voice** | **ElevenLabs** (bring-your-own audio) | Resolve via `video_voices/[slug]/resolve`; upload WAV/MP3 to HeyGen, pass `audio_url`/`audio_asset_id` |
| **Script** | **Type-your-own OR AI-generate** | Reuse existing Claude script-writer route (`api/video-generation/heygen/script`) via `callOpenRouter` |
| **Preset avatars** | **2–4 curated portraits** (front studio + side angle) | Pre-registered HeyGen assets for an instant "try it" moment |
| **User pricing** | **2 credits/sec** (standard 1080p rate) | Configurable constant; ~79–86% margin |
| **Build shape** | **Clone the `ai-videos` service pattern** | New page, new table, new route; reuse billing/poll/reupload |
| **HeyGen API version** | **v3** (`POST /v3/videos`) | v2 sunsets ~Oct 31 2026; worker already on v3 |

### Reference facts (from research)

- **HeyGen credits/pricing:** Pay-as-you-go, separate from web plans. Standard avatar $1/min; **Avatar
  IV $4/min @ 1080p**; $5 minimum; credits expire 12 months; **10 concurrent jobs**; `test:true`
  yields a free watermarked preview.
- **Output:** `resolution` ∈ {720p, 1080p, 4k}; `aspect_ratio` ∈ {16:9, 9:16, 4:5, 5:4, 1:1, auto};
  MP4 (v3 also webm); max 30 min; presigned URLs **expire ~7 days** → must reupload.
- **Audio:** upload to `https://upload.heygen.com/v1/asset` (≤32MB) → `asset_id`; or pass public
  `audio_url`. Voice object is `type:"audio"`.
- **Webhooks:** v3 uses **HMAC-SHA256** (`Heygen-Signature` over raw body) — differs from A47's
  current `?token=` webhook auth. **MVP will build the HMAC-verified webhook** (register via
  `POST /v3/webhooks/endpoints`), with the client poll loop retained as a safety-net fallback.

### What we reuse (concrete)

- **UI:** clone `AiVideoStudio.tsx` two-panel shell + `VideoGeneratorForm` + `VideoHistoryList`.
- **Billing:** `deduct_credits` / `refund_credits` RPCs (service-role), 402 pattern, `refundVideoCredits` helper.
- **Audio:** `src/lib/ai/elevenlabs-tts.ts` + `video-voices/[slug]/resolve`.
- **Script:** `api/video-generation/heygen/script/route.ts` (Claude via `callOpenRouter`).
- **HeyGen client:** patterns from `worker/pipeline/heygen.ts` (submit/poll/retry, `x-api-key`).
- **Persistence:** reupload cron pattern → Supabase bucket (new bucket e.g. `ai_avatars`, or reuse `ai_videos`).
- **Nav:** add "AI Avatars" to `NavSheetContent.navItems`; gate via `feature-gating.ts`.

### New pieces to build

- New DB table `ai_avatar_generations` (owner-scoped RLS, model/status CHECK) — **migration SQL handed
  to Ken to run manually** (DB migrations are manual-only per project rule).
- New Supabase Storage bucket **`ai_avatars`** (public read, owner write) for reuploaded results.
- Photo upload endpoint (reuse `upload-frame`-style: magic-bytes, size cap, write to `{user.id}/...`),
  gated behind an **ownership/consent checkbox**.
- HeyGen v3 client wrapper for the website (submit Avatar IV, poll/status, asset upload).
- **HMAC-SHA256 webhook endpoint** (`Heygen-Signature` verification) + endpoint registration; client
  poll retained as fallback.
- Per-render cap: **~60s / ~900 chars** (≤120 credits/render) enforced before submit.
- SSRF allowlist + `next.config.js` CSP: add HeyGen API + CDN hosts to `media-src`/`connect-src`.
- A small set of preset avatar portraits + their pre-registered HeyGen references.

## Out of Scope (post-MVP)

- Generate-avatar-from-text-prompt (`/v2/photo_avatar/photo/generate`)
- Stock HeyGen avatar library browsing + multi-"look" selection
- Digital twin / video-trained custom avatars (needs consent-video UX, 2–4hr training)
- Multi-scene videos, backgrounds beyond a default, captions/subtitles export
- HeyGen-native TTS (we standardize on ElevenLabs for v1)
- Other aspect ratios (16:9, 1:1) — v1 is 9:16 only

## Resolved Questions

- **Q: Which engine creates 9:16?** Both can — aspect ratio is a separate param. Upload-own-photo
  forces Avatar IV, which supports 9:16.
- **Q: What's our current margin?** 16–79% across existing models. Avatar IV at 2 cr/s lands ~79–86%.
- **Q: Premium pricing needed?** No — standard 1080p rate (2 cr/s) is already high-margin.
- **Q: Webhook vs poll?** Build the **HMAC-SHA256 webhook now**; keep client poll as a fallback.
- **Q: Storage bucket?** New dedicated **`ai_avatars`** bucket.
- **Q: Per-render cap?** **~60s / ~900 chars** (≤120 credits per render).
- **Q: Photo consent?** **Require an ownership/consent checkbox** on upload (HeyGen also moderates platform-side).

## Open Questions

None — all resolved. Ready for planning.

## Next Steps

Run `/workflows:plan` to turn this into an implementation plan.
