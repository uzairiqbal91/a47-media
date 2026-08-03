---
title: AI Voice Studio - Plan
type: feat
date: 2026-08-03
topic: ai-voice-studio
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# AI Voice Studio - Plan

## Goal Capsule

- **Objective:** Ship an AI Voice section at `/dashboard/ai-voice` where users paste a script, pick a voice, and get audio back into a browsable library. ILMU `ilmu-tts-v2` is the launch model.
- **Product authority:** Ken.
- **Authority order:** this plan's Product Contract, then repo conventions in `CLAUDE.md`, then the implementer's judgment on details the plan leaves open.
- **Delivery:** Fresh worktree branched off `upstream/main`, branch `feat/ai-voice-studio`. The feature touches only two shared files, so it merges independently of the Kling, Gemini, Seedream, and Story Studio camera work in flight.
- **Stop conditions:** Stop and ask before applying any DDL — every migration in this plan is hand-run by Ken in the Supabase SQL Editor. Stop before pushing a branch or opening a PR; commit locally only.
- **Product Contract preservation:** unchanged by this planning pass.
- **Open blockers:** U1 must be applied by Ken before U4 onward can be verified end-to-end.

---

## Product Contract

### Summary

A new AI Voice studio in the dashboard: paste a script, choose a voice, generate audio, and keep it in a library you can replay and download. It launches with ILMU as the only model but ships the model-picker shape from day one so a second voice engine slots in without a rebuild. Billing is per word — 1 credit per 150 words.

### Problem Frame

The platform has no surface where a user can turn arbitrary text into speech. Every existing audio path is script-driven and locked to a pipeline: the content wizard generates audio from an article, reels generate a voiceover from a derived spec, Story Studio narrates a scene. `/dashboard/podcasts` now only redirects to mission-control. A user who wants a voiceover for something the pipelines don't cover has nowhere to go inside A47 and leaves for an external tool.

ILMU makes this newly worth doing rather than merely possible. Live testing showed its Malaysian-accented output holding up on code-switched Manglish — the case where general-purpose TTS is weakest and the one that matters most for A47's market. It is also cheap enough to be a rounding error: RM 0.08 per 1,000 characters (~$0.0196), against a Seedance 2.0 clip at $0.15 per second.

### Key Decisions

- **Multi-model shell, one model at launch.** The section renders a model picker with ILMU as its only entry. AI Images and AI Videos are both multi-model studios; matching that shape now costs a little UI and avoids restructuring the section when ElevenLabs or Qwen is added. Per-model config also keeps rate and capability differences declarative rather than branched on model IDs.

- **Billing is per word, not per second.** Videos and Avatars bill per second because duration is knowable up front — video duration is a user input, and avatars synthesize audio before charging. TTS inverts this: duration is an output. Words are the only unit visible in the textarea before the user commits, so the price can be shown before the spend.

- **1 credit per 150 words, floor 1 credit.** Roughly one credit per minute of speech at the measured 153 words/min. That is ~93% margin at Starter and ~89% at Enterprise, comfortably above the ~59% the video rate runs at. Voice costs a fraction of video per second of output, and pricing it visibly cheap encourages the usage that makes the surrounding platform sticky.

- **Positioned as a general TTS studio, not a Malaysian-voice product.** The section's framing is "turn text into voice"; ILMU's Malaysian accent is a listed strength of the launch model rather than the section's headline. This keeps the copy stable as ElevenLabs and Qwen are added, where accent-led framing would need rewriting the moment a second model arrives.

- **Library, not pipeline integration, for v1.** Generations persist and can be replayed and downloaded, but cannot yet be attached to a reel, story narration, or video. The library is the prerequisite for that reuse; building both at once couples a new surface to three existing pipelines before the surface has proven itself.

### Requirements

**Section and generation**

- R1. A new AI Voice section is reachable from the dashboard nav, alongside AI Images, AI Videos, and AI Avatars.
- R2. The section presents a model picker containing ILMU as its only selectable entry at launch.
- R3. A user can enter free text up to ILMU's 10,000-character limit and generate audio from it.
- R4. All three ILMU voices are selectable, with a sample a user can hear before spending credits.
- R5. Live word count and the resulting credit cost are shown before the user triggers generation.
- R6. Generated audio is playable in-page and downloadable.

**Billing**

- R7. Generation costs 1 credit per 150 words, with a minimum of 1 credit per generation.
- R8. The word-to-credit rate is declared per model in config, never as a single platform-wide constant.
- R9. The billed word count is computed server-side; a client-supplied count is never trusted for billing.
- R10. The character limit is enforced server-side against ILMU's actual 10,000-character cap, independent of the word-based price.
- R11. Credits are deducted before the provider call and fully refunded when generation fails.
- R12. Refunds use a dedicated AI Voice refund path, not the shared `refund_credits` RPC.

**Library**

- R13. Every generation persists its source text, voice, model, credit cost, and creation time.
- R14. The library lists a user's past generations, newest first, scoped to that user.
- R15. Audio is stored in our own storage and served from there, never from a provider URL.
- R16. A user can delete a generation from their library.

**Operations**

- R17. Provider failures surface a readable message and never leave a user charged.
- R18. A depleted ILMU prepaid balance is detectable and raises an operational alert rather than surfacing only as user-facing generation failures.

### Key Flows

```mermaid
flowchart TB
  A[User pastes script, picks voice] --> B[Word count + credit cost shown]
  B --> C{Enough credits?}
  C -->|no| D[Blocked with required amount]
  C -->|yes| E[Deduct credits]
  E --> F[Call ILMU]
  F -->|success| G[Store audio, write library row]
  F -->|failure| H[Refund in full, surface error]
  G --> I[Play / download from library]
```

- F1. Generate a voiceover
  - **Trigger:** User enters text, selects a voice, and submits.
  - **Steps:** Cost is shown from the live word count; credits deduct; ILMU synthesizes; audio is stored; a library row is written.
  - **Outcome:** Audio plays in-page and appears in the library.
  - **Covered by:** R3, R5, R6, R7, R11, R13, R15

- F2. Insufficient credits
  - **Trigger:** User submits with a balance below the computed cost.
  - **Steps:** The request is refused before any provider call.
  - **Outcome:** User is told how many credits the generation needs.
  - **Covered by:** R11

- F3. Provider failure
  - **Trigger:** ILMU returns an error or times out after credits were deducted.
  - **Steps:** The full deduction is reversed through the AI Voice refund path.
  - **Outcome:** Balance is restored and the user sees why it failed.
  - **Covered by:** R11, R12, R17

### Acceptance Examples

- AE1. Minimum charge
  - **Covers R7.**
  - **Given** a user submits a 12-word line, **when** it generates, **then** they are charged 1 credit, not 0.

- AE2. Rate boundary
  - **Covers R7.**
  - **Given** a 300-word script, **when** it generates, **then** the charge is 2 credits.

- AE3. Character cap beats word count
  - **Covers R10.**
  - **Given** a submission under any word threshold but over 10,000 characters, **when** it is submitted, **then** it is rejected before the provider call.

- AE4. Failure leaves no charge
  - **Covers R11, R12.**
  - **Given** credits were deducted and ILMU returns an error, **when** the failure is handled, **then** the user's balance matches its pre-submission value.

- AE5. Client word count is not authoritative
  - **Covers R9.**
  - **Given** a request whose stated word count is lower than its actual text, **when** it is billed, **then** the server's own count determines the charge.

### Scope Boundaries

**Deferred for later**

- Attaching a generated voiceover into reels, Story Studio narration, or video. The library is the prerequisite; reuse follows once it exists.
- ElevenLabs and Qwen as selectable models. The picker is built to accept them; only ILMU ships.
- Streaming playback. ILMU supports it (0.33s to first audio versus 3.05s buffered), but a studio that saves a file needs the complete buffer anyway.
- Scripts beyond 10,000 characters via chunk-and-stitch.

**Outside this product's identity**

- Voice cloning and custom voices. ILMU offers neither, verified against its API and full documentation — this section cannot be the home for cloned voices while ILMU is its only model.

### Dependencies and Assumptions

- `ILMU_API_KEY` is present in the environment and already verified working.
- ILMU PAYG is a **prepaid, org-wide RM pool** with 12-month credit validity — unlike every other provider on the platform, which is postpaid. An empty balance fails generation for all users simultaneously. This is the one new operational dependency the feature introduces.
- ILMU bills only successful requests, so no provider-side reconciliation is needed; our own refund is a clean full reversal.
- Cost figures assume RM 0.08 per 1,000 characters at 1 MYR = 0.2448 USD (2 Aug 2026). Margin percentages move with FX but not enough to threaten the rate choice.
- Speech-rate conversions (6.34 chars/word, 153 words/min) are measured from 12 generated samples across all three voices, not vendor claims.

### Outstanding Questions

**Deferred to planning**

- Q1. Retention policy for stored audio, and whether a cleanup cron is needed at launch.
- Q2. How voice samples are produced — pre-generated static clips committed once, or generated on demand and cached.
- Q3. Whether a per-user concurrency or hourly cap is warranted, given credits already rate-limit spend.

### Sources and Research

- ILMU TTS API contract: `POST https://api.ilmu.ai/v1/audio/speech`, OpenAI-compatible. Model `ilmu-tts-v2` — the only TTS model, re-verified live 2026-08-03. Voices `voice_1` (female), `voice_2` (male), `voice_3` (male, alternate). Formats `mp3`, `wav`, `opus`, `flac`. Streaming via `stream_format`, not a separate endpoint. https://docs.ilmu.ai/docs/api/text-to-speech
- ILMU pricing: RM 0.08 per 1,000 input characters; failed requests never billed; prepaid org-wide pool. https://docs.ilmu.ai/docs/models/pricing
- Existing TTS abstraction to extend: `src/lib/ai/tts-provider.ts` (`VoiceConfig` union, `TTSProvider` interface, provider factory) and `src/lib/audio/synthesize-audio.ts`.
- Closest structural analogue: `src/app/dashboard/ai-avatars/page.tsx` → `src/components/ai-avatars/AvatarStudio.tsx` → `src/app/api/ai-avatars/`.
- Credit precedents: `calculateVideoCreditCost` in `src/lib/ai/ai-video-models.ts` (1 cr/s at 720p, ~59% margin), `calculateAvatarCreditCost` in `src/lib/ai/ai-avatar-models.ts` (per second with a floor), 1 credit per image in `src/app/api/ai-images/route.ts`.
- Credit pack pricing: `src/lib/credits/constants.ts` — $0.25/credit at Starter down to $0.167 at Enterprise.
- Refund trap and its escape: `src/lib/credits/refund-video-credits.ts` documents that `refund_credits` writes `related_run_id` with a FK to `runs`; `src/lib/credits/refund-avatar-credits.ts` is the precedent for a per-surface refund path.
- Credit anti-patterns that already cost this repo a rejected PR and a recurrence: `docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md` and `docs/solutions/database-issues/deduct-credits-dedupe-fk-violation-masked-as-402.md`.

**Live Supabase state (read-only introspection, 2026-08-03).** Verified against the project's PostgREST schema rather than migration files, since hand-run DDL never lands in `supabase_migrations.schema_migrations`.

- `voice_samples` exists and is populated — 53 rows across two providers (39 `dashscope`, 14 `elevenlabs`), with columns `provider`, `model`, `voice_id`, `slug`, `gender`, `description`, `sample_text`, `instructions_prompt`, `storage_bucket`, `storage_path`, `public_url`. The `voice-samples` bucket is public. This is the existing voice-preview registry.
- `credit_transactions.dedupe_id` exists, so `p_dedupe_id` is live and safe to pass.
- Live RPC signatures: `deduct_credits(p_publisher_id, p_amount, p_description, p_dedupe_id, p_related_id)`, `refund_avatar_credits(p_publisher_id, p_amount, p_description, p_avatar_gen_id)`, `refund_credits(p_publisher_id, p_amount, p_description, p_related_id, p_video_gen_id)`. Refund RPCs are per-surface by design.
- No bucket exists for generated voice output. `audio-files` is private but belongs to the podcast/wizard pipeline.
- `ai_avatar_generations` (28 columns) is the closest table template.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **ILMU ships as a new provider behind the existing TTS abstraction.** Add an `ilmu` variant to the `VoiceConfig` union in `src/lib/ai/tts-provider.ts` and an `IlmuProvider` implementing `TTSProvider`, mirroring `ElevenLabsProvider`. The alternative — a standalone client used only by AI Voice — is cleaner in isolation but forecloses reels VO and Story Studio narration selecting ILMU later without a second integration.

- KTD2. **Voice previews reuse `voice_samples` and the `voice-samples` bucket.** Three ILMU rows join the 53 already there. No new preview table, no on-demand generation, no cache. Previews are seeded once by a script and served as static public URLs. Verify first that `provider`/`model` carry no CHECK constraint that would reject `ilmu` — this repo has been bitten by an unnoticed CHECK twice (`ai_image_generations.model`, `.size`).

- KTD3. **New `ai_voice_generations` table plus a dedicated `refund_voice_credits` RPC.** The table follows `ai_avatar_generations`. The RPC is a copy of `refund_avatar_credits` keyed on `p_voice_gen_id`, because both shared refund RPCs hardcode a different table in their idempotency guard.

- KTD4. **`wordsPerCredit` lives in per-model config, not a constant.** `src/lib/ai/ai-voice-models.ts` declares each model's rate, character cap, voice list, and provider. ILMU is `wordsPerCredit: 150`, `maxChars: 10000`. ElevenLabs will need a different rate; a platform-wide constant would either gouge ILMU users or lose money on it.

- KTD5. **Every `.rpc()` call destructures `{ error }` and checks it — never `try/catch` alone.** `supabase-js` resolves Postgres exceptions rather than throwing, so a `catch` around `deduct_credits` never fires and the code proceeds as if the deduction succeeded, granting free generations at provider cost. This killed PR #216 and recurred in the Avatar Studio PR two months later. A `try` block may wrap the call to guard a network throw, but the `{ error }` check is what decides the outcome. Map only an `Insufficient credits` message to 402; anything else is a 500 that states no credits were taken.

- KTD6. **Generated audio goes to a new private `ai-voice` bucket, served via signed URLs.** Every other studio owns its bucket (`ai_videos`, `ai-generated-images`). Reusing `audio-files` would entangle user studio output with the podcast pipeline's retention and cleanup. Private, because this is user content rather than a public sample.

- KTD7. **Generation is buffered, not streamed.** ILMU supports streaming at 0.33s to first audio versus 3.05s buffered, but the studio must persist a complete file, so the buffer is required regardless. Streaming is a later preview affordance, not a v1 path.

- KTD8. **All DDL is hand-run.** U1 ships a migration file and a probe query; Ken applies both in the Supabase SQL Editor. Nothing downstream is verifiable until that lands.

### High-Level Technical Design

```mermaid
flowchart TB
  UI[VoiceStudio component] -->|POST text, voice, model| API[api/ai-voice route]
  API -->|word count, cost| CALC[ai-voice-models: creditCost]
  API -->|deduct_credits, p_dedupe_id| CR[(credits)]
  API -->|VoiceConfig type ilmu| TTS[tts-provider factory]
  TTS --> ILMU[IlmuProvider - api.ilmu.ai]
  API -->|on success: upload| BUCKET[(ai-voice bucket, private)]
  API -->|row| TBL[(ai_voice_generations)]
  API -->|on failure: refund_voice_credits| CR
  UI -->|GET list| API
  PREV[voice_samples rows] -->|public sample URLs| UI
```

### Assumptions

- `ILMU_API_KEY` is set in every environment the feature runs in. It is currently only in local `.env.local` and must be added to Vercel before deploy.
- ILMU's 3-voice roster and single `ilmu-tts-v2` model are stable; both were re-verified live on 2026-08-03.
- Word count uses whitespace-delimited tokens. The measured 6.34 chars/word holds for English and Malay; a language with radically different tokenization would shift the effective margin but not break billing, since the character cap is enforced independently.

### Sequencing

U1 gates everything that writes rows. U2 and U3 are independent of U1 and of each other. U4 needs U1, U2, U3. U5 needs U1 applied and U2's model config. U6 needs U4 and U5. U7 is independent and can land any time.

---

## Implementation Units

### U1. Database migration and pre-flight probe

- **Goal:** Create the `ai_voice_generations` table, the `refund_voice_credits` RPC, and the private `ai-voice` bucket. Confirm `voice_samples` accepts a new provider value.
- **Requirements:** R11, R12, R13, R15, R16
- **Dependencies:** none
- **Files:** `supabase/migrations/20260803_ai_voice_studio.sql`, `supabase/infrastructure/20260803_ensure_ai_voice_bucket.sql`
- **Approach:** Model the table on `ai_avatar_generations`: `id`, `publisher_id`, `model`, `voice_id`, `input_text`, `word_count`, `char_count`, `credits_charged`, `credits_refunded`, `status`, `storage_path`, `audio_url`, `duration_sec`, `error_code`, `error_message`, `created_at`, `updated_at`, `completed_at`. RLS is SELECT-only for the owning publisher; all writes go through the service-role client, matching the Avatar Studio table. Copy `refund_avatar_credits` verbatim, renaming the generation-id parameter to `p_voice_gen_id` and pointing the idempotency flip at `ai_voice_generations.credits_refunded`. Ship the probe query in the same file as a leading comment so Ken runs it first:
  `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.voice_samples'::regclass;`
  If a CHECK on `provider` or `model` exists, widen it in this migration; if not, U5 needs no DDL.
- **Execution note:** Do not apply this migration. Hand it to Ken and wait.
- **Patterns to follow:** `supabase/migrations/20260718_add_ai_avatar_workspace_id.sql` for file shape; the `refund_avatar_credits` definition for the RPC body.
- **Test scenarios:** Test expectation: none — DDL, verified by U4's tests once applied.
- **Verification:** Ken confirms the table, RPC, and bucket exist; a control `SELECT` against `ai_voice_generations` returns an empty result rather than an error.

### U2. ILMU provider and model config

- **Goal:** Make ILMU callable through the shared TTS abstraction, and declare the model's billing and capability metadata in one place.
- **Requirements:** R2, R3, R4, R8, R10
- **Dependencies:** none
- **Files:** `src/lib/ai/ilmu-tts.ts`, `src/lib/ai/ai-voice-models.ts`, `src/lib/ai/tts-provider.ts`, `src/lib/ai/__tests__/ai-voice-models.test.ts`
- **Approach:** `IlmuProvider` implements `TTSProvider` against `POST https://api.ilmu.ai/v1/audio/speech` with `model`, `input`, `voice`, `response_format: 'mp3'`. Add `{ type: 'ilmu'; voiceId: IlmuVoice }` to the `VoiceConfig` union and route it in `getProvider`/`getVoiceIdFromConfig`. `ai-voice-models.ts` exports the model registry — provider, `wordsPerCredit`, `maxChars`, voice list with gender and label — plus `countWords`, `calculateVoiceCreditCost`, and `maxCharsFor`. Retry and timeout mirror `ElevenLabsProvider` (3 attempts, exponential backoff, 30s timeout).
- **Patterns to follow:** `src/lib/ai/elevenlabs-tts.ts` for the provider class; `src/lib/ai/ai-avatar-models.ts` for a config module exporting both constants and cost math.
- **Test scenarios:**
  - Covers AE1. `calculateVoiceCreditCost` returns 1 for a 12-word input, never 0.
  - Covers AE2. A 300-word input returns 2 credits; 150 words returns 1; 151 returns 2.
  - `countWords` collapses runs of whitespace, newlines, and tabs so formatting does not inflate the charge.
  - `maxCharsFor('ilmu')` returns 10000 and is read from config rather than hardcoded at any call site.
  - An unknown model id is rejected rather than defaulting to a rate.
  - The provider surfaces a non-2xx ILMU response as an error rather than returning an empty buffer.
- **Verification:** Unit tests pass; a scratch call synthesizes audible MP3 from a Malay sentence.

### U3. Credit math wiring and the voice refund path

- **Goal:** Deduct and refund credits for voice generations without reintroducing the two known credit traps.
- **Requirements:** R7, R9, R11, R12
- **Dependencies:** U1
- **Files:** `src/lib/credits/refund-voice-credits.ts`, `src/lib/credits/__tests__/refund-voice-credits.test.ts`
- **Approach:** Copy `refundVoiceCredits` from `refundAvatarCredits`, calling `refund_voice_credits` with `p_voice_gen_id`. Refund the stored `row.credits_charged`, never a recomputed value, since the rate is config-driven and can drift. Treat a `-1` return as already-refunded rather than an error, and route genuine failures to `reportRefundFailure`.
- **Patterns to follow:** `src/lib/credits/refund-avatar-credits.ts` — including its comment explaining why the shared RPC is unusable here.
- **Test scenarios:**
  - A zero or negative charge returns false without calling the RPC.
  - An RPC returning `{ error }` reports the failure and returns false — it does not throw and is not swallowed.
  - A `-1` return means already-refunded: returns false and raises no alert.
  - A successful refund returns true.
- **Verification:** Unit tests pass; a deliberately failed generation restores the balance exactly once when retried.

### U4. Generation, list, and delete API

- **Goal:** Serve the three operations the studio needs, with billing and limits enforced server-side.
- **Requirements:** R3, R6, R7, R9, R10, R11, R12, R13, R14, R15, R16, R17
- **Dependencies:** U1, U2, U3
- **Files:** `src/app/api/ai-voice/route.ts`, `src/app/api/ai-voice/[id]/route.ts`, `src/app/api/ai-voice/__tests__/route.test.ts`
- **Approach:** `POST` authenticates, validates the model and voice against config, rejects text over `maxCharsFor(model)` before any spend, counts words server-side, deducts credits with `p_dedupe_id` set to the pre-inserted row id and `p_related_id` null, calls the provider, uploads the MP3 to the `ai-voice` bucket at `{userId}/{rowId}.mp3`, then marks the row complete. Any failure after deduction refunds via U3. `GET` lists the caller's rows newest-first with a signed URL per row. `DELETE` removes the row and its object, scoped to the owner. Set `maxDuration` on the route — a 10,000-character synthesis runs well beyond the default.
- **Execution note:** Write the insufficient-credits and provider-failure tests first; they are the paths that leak money when wrong.
- **Patterns to follow:** `src/app/api/ai-images/route.ts:160-215` for the deduct-then-refund-on-insert-failure shape; `src/lib/ai/avatar-submit.ts:298-312` for the deduct error branch that distinguishes insufficient credits from other failures.
- **Test scenarios:**
  - Covers AE5. A request whose client-supplied word count understates the text is billed on the server's count.
  - Covers AE3. Text over 10,000 characters is rejected before `deduct_credits` is called.
  - Covers AE4. A provider error after deduction leaves the balance unchanged and the row marked failed.
  - A `deduct_credits` result carrying `{ error: 'Insufficient credits' }` returns 402 and never calls the provider.
  - A `deduct_credits` result carrying any other `{ error }` returns 500 stating no credits were taken — it does not fall through to generation.
  - `GET` returns only the calling publisher's rows.
  - `DELETE` on another publisher's row is refused.
  - An unknown voice or model id is rejected before spend.
- **Verification:** Tests pass; a live generation appears in the bucket and the table with the correct `credits_charged`.

### U5. Seed ILMU voice previews

- **Goal:** Give users a sample of each ILMU voice before they spend credits.
- **Requirements:** R4
- **Dependencies:** U1 applied, U2
- **Files:** `scripts/seed-ilmu-voice-samples.ts`
- **Approach:** Generate one sample per ILMU voice from a fixed bilingual sentence that exercises the accent, upload each to the `voice-samples` bucket, and insert a `voice_samples` row per voice with `provider: 'ilmu'`, `model: 'ilmu-tts-v2'`, `voice_id`, `slug`, `gender`, `description`, and the public URL. Idempotent: re-running updates rather than duplicating. The studio reads these rows; it never synthesizes previews on demand.
- **Patterns to follow:** the 53 existing `voice_samples` rows. Verified conventions: `voice_id` holds the provider's **native** id (dashscope stores `Cherry`, elevenlabs stores the opaque `onwK4e9ZLuTAKqWW03F9`), and `slug` is the human-readable handle, provider-prefixed where the native id is opaque (`elevenlabs-daniel`). Both columns are **globally UNIQUE** with no per-provider scoping. Use ILMU's native `voice_1` / `voice_2` / `voice_3` for `voice_id` — confirmed collision-free against current rows — and provider-prefixed slugs. The UNIQUE constraint makes any future cross-provider clash fail loudly at seed time rather than corrupting a lookup.
- **Test scenarios:** Test expectation: none — one-shot seeding script, verified by the rows it produces.
- **Verification:** Three `provider = 'ilmu'` rows exist and their public URLs play.

### U6. AI Voice studio UI

- **Goal:** Ship the surface: compose, generate, listen, and manage the library.
- **Requirements:** R1, R2, R3, R4, R5, R6, R14, R16, R17
- **Dependencies:** U4, U5
- **Files:** `src/app/dashboard/ai-voice/page.tsx`, `src/components/ai-voice/VoiceStudio.tsx`, `src/components/ai-voice/VoiceHistoryList.tsx`, `src/components/dashboard/NavSheetContent.tsx`
- **Approach:** `page.tsx` is a thin server component rendering `VoiceStudio`, matching `ai-avatars`. The studio holds a script textarea with live word count and computed credit cost, a model picker (ILMU only), and a voice picker showing each voice's sample player. Generation disables submit and surfaces provider errors verbatim rather than a generic failure. `VoiceHistoryList` renders past generations with an inline player, download, and delete. Add the nav entry beside AI Avatars in `NavSheetContent.tsx`.
- **Patterns to follow:** `src/components/ai-avatars/AvatarStudio.tsx` and `AvatarHistoryList.tsx`; the nav array at `src/components/dashboard/NavSheetContent.tsx:32-34`.
- **Test scenarios:**
  - Covers R5. The displayed credit cost matches `calculateVoiceCreditCost` for the entered text and updates as it changes.
  - Submit is disabled when the text is empty or over the character cap, with the reason shown.
  - A 402 response surfaces as an insufficient-credits message naming the required amount.
  - A failed generation shows the error and leaves the library unchanged.
- **Verification:** A script generates end-to-end in the browser, plays back, downloads, and survives a page refresh in the library.

### U7. ILMU balance alerting

- **Goal:** Detect a depleted ILMU prepaid pool before users do.
- **Requirements:** R18
- **Dependencies:** U2
- **Files:** `src/lib/ai/ilmu-tts.ts`, `src/lib/ops/report-refund-failure.ts` (reference only)
- **Approach:** ILMU exposes no balance endpoint, so detect depletion from the failure signal instead: when a synthesis fails with a billing or quota error, raise an `ops_alerts` entry deduped on the provider so one alert fires rather than one per user. Keep the user-facing message generic; the alert carries the provider detail.
- **Patterns to follow:** `src/lib/ops/report-refund-failure.ts` for the alert-with-dedupe shape.
- **Test scenarios:**
  - A quota or billing error from ILMU raises exactly one alert across repeated failures within the dedupe window.
  - An ordinary synthesis error does not raise a balance alert.
- **Verification:** A simulated quota error produces one `ops_alerts` row.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit tests | `npm test` | U2, U3, U4, U6, U7 |
| Type check | `npx tsc --noEmit` | all units |
| Production build | `npm run build` | all units |
| Migration applied | Ken confirms in Supabase SQL Editor | U1, gates U4–U6 |
| Live generation | One Malay and one Manglish script generate, play, and download | U4, U6 |

Credit correctness is proven by balance arithmetic, not by absence of errors: record the balance before and after a successful generation, a rejected generation, and a failed generation, and confirm each moved by exactly the expected amount.

---

## Definition of Done

- Every requirement R1–R18 is satisfied or explicitly deferred in writing.
- `npm test`, `npx tsc --noEmit`, and `npm run build` all pass.
- The migration is applied by Ken and the probe query's result is reflected in the final SQL.
- No `.rpc()` call in the new code decides its outcome from a `catch` block; every one destructures and checks `{ error }`.
- A generation charges the exact credits shown in the UI before submission, and every failure path returns the balance to its pre-submission value.
- The three ILMU voices have working preview samples.
- `ILMU_API_KEY` is present in Vercel before deploy.
- Abandoned or experimental code from the build is removed; the diff contains only what the plan called for.
- Work is committed locally. No branch is pushed and no PR is opened.
