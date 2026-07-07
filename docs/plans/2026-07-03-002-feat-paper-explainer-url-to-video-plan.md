---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: handoff
execution: code
date: 2026-07-03
tier: deep-product
output_format: md
---

# Paper-Explainer "URL → Video" — Plan

**Companion docs:** `docs/plans/2026-07-03-001-feat-paper-explainer-url-to-video-HANDOFF.md` (the creative contract + inlined source-pipeline prompts) and `docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md` (the Reels pipeline this extends). Read those first; this plan turns the handoff into implementation units and records the decisions the product owner locked on 2026-07-03.

---

## Goal Capsule

**Objective.** A productized in-app flow: a user **pastes a news URL** and gets back a vertical 9:16 short in the A47 **paper-explainer** house style (vintage ink-engraving + torn-paper collage, stepped 10 fps stop-motion, no faces). This is a **new `reel_format: 'paper_explainer'` + a new URL front door** on the existing Reels pipeline — not a new system, not a Story Studio archetype, not a VPS-worker mode.

**Architecture in one line.** A thin `POST /api/reels/from-url` route: fetch+extract the article (reuse `extractText('url')`), score it for suitability (**new Layer-0.5 classifier**), write the 7-beat script (new prompt), then hand off to the **existing** `submitReelGeneration()` with `reel_format:'paper_explainer'`. Stills (GPT Image 2, Style A/B preambles), Seedance clips (+ 10 fps decimation), credits, polling, reupload, and RLS are all reused. Assembly stays a **local agent-handover recipe** (extended to carry the paper-explainer look), consistent with Reels/Story Studio today.

**Decisions locked (product owner, 2026-07-03).**
1. **Assembly = handover** (not server render, not new microservice). We do NOT stand up ffmpeg on the VPS/Vercel for this. The paper-explainer look is encoded into a *richer* handover recipe the user runs locally.
2. **Scope = per-user** (`publisher_id`), same as Reels today. Zero RLS/threading change.
3. **Suitability gate = yes** — a Layer-0.5 classifier scores the URL for numbers/conflict/stakes *before any spend* and short-circuits duds.
4. **Voice = default Fiona, picker retained** (resolved below).
5. **Credit price = display estimate only, per-asset billing reused** (resolved below).

---

## Pre-build verification (2026-07-06, this-repo session)

Verified the plan's load-bearing assumptions against the live DB + current code. Results:

- **Assembly = local handover — RE-CONFIRMED by Ken 2026-07-06** (already decision #1). Generate all assets server-side → copy-paste stitch prompt → local ffmpeg, same model as UGC. The new-VPS server render (roadmap **R5**) is a **later optional one-click upgrade for both formats, NOT a v1 blocker** — paper-explainer is no longer gated on R5.
- **Text cards → ffmpeg-native (ASS/`drawtext`), NOT PIL** (Ken 2026-07-06). Keeps the handover dependency-light (ffmpeg-only, like UGC). U8 + the preflight updated accordingly; PIL/Python dropped from the local preflight.
- **SQL is now THREE hand-run changes, not two.** Live query confirmed `ugc_reels_reel_format_check = CHECK (reel_format IN ('ugc_ad','faceless'))` AND `ugc_reels_status_check = CHECK (status IN ('deriving','generating_assets','ready','failed'))`. The contact-sheet gate (U6) adds a new status `awaiting_review` → the **status CHECK must widen too** (the original plan missed this). See U1b.
- **`fiona` voice row is MISSING** — `SELECT … FROM video_voices WHERE slug/name ILIKE '%fiona%'` returned 0 rows. **RESOLVED (Ken 2026-07-06): don't seed it — H1 dropped.** The custom-ElevenLabs-ID path (our-account-scoped) supplies fiona by pasting its id; the picker defaults to the nearest existing preset. No hand-run voice row needed. So paper-explainer's only true pre-build gate is the #1 `reel_format` CHECK migration.
- **`generateStoryImage` caps `prompt` at 1000 chars.** Style A/B preamble (~350 chars) + the cut's subject line must fit under 1000 — enforce in U6 (ample room: ~650 for the subject, but validate).
- **Reuse points exist as the plan says:** `build-reel-handover.ts` (U8 target) ✓, faceless VO branch in `submit-reel.ts` (`voice_audio_path`, no separate charge; `presenterReady = !!voice_audio_path`) ✓, `generate-broll.ts` `REEL_BROLL_SOURCE='ugc-reel'` + Seedance default model ✓. Paper-explainer rides the faceless branch cleanly.

---

## Product Contract

### Problem
A47's paper-explainer videos are a validated, hand-run Python pipeline (KINGSTON drive) that turns a finance/business news URL into a stylized explainer. There is no in-app path: the Reels generator (`/dashboard/reels`) takes a *script* and produces UGC/faceless reels in a *brand-clean* look, not the ink+collage paper style, and has no URL entry point. This feature closes that gap by adding the URL front door + the paper-explainer creative contract on top of the Reels pipeline.

### Primary actor & outcome
A47 marketing/editorial user (later, clients). Pastes a news URL, passes the suitability gate, reviews a 6-cut contact sheet, and gets ordered paper-explainer clips + a faithful local assembly recipe — completing the stitch on their own machine (the muscle they already use for Story Studio / Reels finalize).

### Decisions locked
See Goal Capsule (1–5). In addition:
6. **Separate front door, shared pipeline** — `paper_explainer` is a third `ReelFormat` alongside `ugc_ad`/`faceless`; it reuses `submitReelGeneration()`, `ugc_reels`, the poll/reupload crons, and the per-asset credit model unchanged.
7. **Faceless VO path only** — paper-explainer has no presenter (no avatar). It uses the existing `faceless` VO branch (ElevenLabs, whole-script WAV, no separate TTS charge).
8. **Creative contract is ported verbatim** from the handoff Appendix (§10): Style A/B/text_card preambles, the beats→cutsheet generator prompt, the 7-beat script formula, and the exact provider calls.

### In scope (v1)
- **URL front door** — `POST /api/reels/from-url`: `validateExternalURL()` → `extractText('url', url)` → article text.
- **Layer-0.5 suitability classifier** — cheap OpenRouter call scoring numbers/conflict/stakes; blocks unsuitable URLs *before* the script + stills spend, with a clear "this URL won't make a good explainer" reason.
- **News → 7-beat script** — new prompt porting the handoff §10.C formula (SCQA + PAS + curiosity-gap), 60–120 s at ~165 wpm.
- **Cutsheet-variant spec** — adapt `derive-reel-spec.ts` to the paper-explainer cutsheet (`tier: text|static|seedance`, `style: A|B|text`, `on_screen_text`, `image_prompt`, `motion_prompt`, `kenburns`), gap-free EDL. Seedance cap ≈ 6–9 hero cuts.
- **Style lock on image gen** — Style A/B preambles prepended in the `generate-image.ts` path (mirrors `BROLL_STYLE_DIRECTIVE`); faceless-house rule enforced (no baked animating text, no human faces).
- **Contact-sheet review gate** — render ~6 stills behind a human-approve step *before* any Seedance spend (mirrors the source pipeline's gate).
- **Seedance i2v + 10 fps decimation** — reuse `generate-broll.ts`/`submitSeedance2Job`; add the `fps=10` stepped-cadence step (in the handover recipe, since assembly is local).
- **Paper-explainer handover recipe** — extend `build-reel-handover.ts` with a `paper_explainer` variant emitting: text cards (PIL charcoal serif on cream plate), stepped Ken-Burns on statics, post overlay of `on_screen_text` (never baked), gap-free hard-cut concat + VO mux at the EDL timecodes.
- **UI** — a "Paste a URL" mode + `paper_explainer` in the format picker in `ReelStudio.tsx`; suitability result, contact-sheet gate, credit estimate, copy-prompt dialog (reuse `ReelHandoverPanel`).

### Out of scope (v1) / deferred
- **Server-side / one-click finished MP4** — explicitly deferred (assembly = handover). Revisit only if the manual last step proves to be real friction (handoff §4 option 1: VPS worker `paper-explainer` mode).
- **Workspace/client scoping** — per-user only for v1.
- **Multi-style beyond A/B/text_card**, additional archetypes, batch/scheduled URL runs.
- **Automated fact-check layer** — the 7-beat formula's "Credible" checklist item notes where it *would* plug in; not built here.

### Success criteria
- Paste 3 representative finance/news URLs → clean extracted text; a numbers-free PR URL is rejected by the suitability gate with a reason, **before any credit spend**.
- Generated script reads in A47 voice, 60–120 s at ~165 wpm, 7 beats (or the 60 s compression).
- Contact sheet reads unmistakably as paper-explainer (ink Style A + collage Style B), no warped text, no human faces; nothing renders on Seedance until the sheet is approved.
- Hero cuts animate one deliberate element and show the stepped ~10 fps cadence.
- `ready` flips only on `status='completed' AND reupload_status='completed'` for every asset; a partial failure refunds only the failed asset.
- The handover recipe, run locally, produces a gap-free, VO-synced 1080×1920 MP4 with text cards + Ken-Burns + overlays.

---

## Key Technical Decisions

- **KTD1 — third ReelFormat, not a new feature.** `ReelFormat = 'ugc_ad' | 'faceless' | 'paper_explainer'` in `reel-models.ts`. `paper_explainer` inherits the faceless VO branch (no presenter) and reuses `ugc_reels`, crons, and per-asset billing.
- **KTD2 — front door is thin.** `POST /api/reels/from-url` does extract → suitability → script, then calls the existing `submitReelGeneration()`. It never touches provider chains directly.
- **KTD3 — suitability before spend.** The Layer-0.5 classifier runs in the front-door route, before the script call, so an unsuitable URL costs one cheap classifier call and nothing else.
- **KTD4 — cutsheet is a spec variant.** Keep `ReelSpec` as the umbrella; add a `PaperCutSheet`/`cuts[]` shape (handoff §10.B) used only by `paper_explainer`. Do not overload `ReelSegment`.
- **KTD5 — style preambles are the art-direction lock.** Prepend Style A/B verbatim (like `BROLL_STYLE_DIRECTIVE`); the LLM writes subject lines only.
- **KTD6 — assembly stays local (handover).** No ffmpeg on our infra. The paper-explainer look lives in the *recipe text*, extending `build-reel-handover.ts`. This is the single biggest scope saver vs. the handoff's recommended option.
- **KTD7 — two voice paths.** `submitReelGeneration` accepts `voiceSlug` (default Fiona, keep the picker) AND a new optional `elevenlabsVoiceId` for a bring-your-own-ID (our-account-scoped) voice used directly in TTS. See Resolved Decisions → Voice.
- **KTD8 — credit estimate is display-only.** No new charge path — b-roll clips and stills self-charge via `deduct_credits`/`generateStoryImage`. Add a pure estimate helper for the pre-spend UI and the gate.

---

## High-Level Technical Design

```
POST /api/reels/from-url            (NEW thin route, per-user publisher scope)
  { url }
  ├─ validateExternalURL(url)                         reuse extractors.ts (SSRF guard)
  ├─ extractText('url', url) → articleText            reuse extractors.ts (cheerio/puppeteer)
  ├─ scoreSuitability(articleText) → { ok, score, reason }   NEW Layer-0.5 (cheap OpenRouter)
  │     └─ if !ok → 422 { reason }  (NO spend)
  ├─ writeExplainerScript(articleText) → script       NEW prompt (handoff §10.C)
  └─ submitReelGeneration({ reelFormat:'paper_explainer', script, voiceSlug:'fiona', ... })  EXISTING
        ├─ faceless VO branch (ElevenLabs, whole-script WAV)         reuse
        ├─ derive PaperCutSheet (cutsheet variant)                  ADAPT derive-reel-spec.ts
        ├─ per non-text cut: GPT Image 2 still (Style A/B preamble)  reuse generate-image.ts + NEW preambles
        │     └─ CONTACT-SHEET GATE (human approve before Seedance)  NEW gate
        ├─ hero cuts (≤6–9): Seedance i2v + fps=10 decimation        reuse generate-broll.ts + recipe step
        └─ status via existing poll-byteplus + reupload crons        reuse
GET  /api/reels/[id]            EXISTING poll
GET  /api/reels/[id]/handover  EXISTING route → NEW paper_explainer recipe variant
```

Everything under `submitReelGeneration()` — the `ugc_reels` row, `ai_video_generations` rows, per-asset `deduct_credits`/`refund_credits`, CAS terminal transitions, the `ready = completed AND reupload_completed` invariant — is reused unchanged.

---

## Storage & Persistence

**Headline: no new bucket. Every asset type already has a home; the paper-explainer format reuses the exact buckets/paths the Reels + Story Studio pipelines use.**

### Buckets (all existing, public, reused verbatim)
| Bucket | Holds (paper-explainer) | Path template | Source |
|---|---|---|---|
| `ai_videos` | Seedance hero clips **and** the faceless VO WAV | clips `{publisherId}/{rowId}.mp4`; VO `{userId}/reel-vo/{reelId}.wav` | `src/lib/storage/upload-video.ts:28`, `src/lib/reel/submit-reel.ts:211` |
| `ai-generated-images` | GPT Image 2 stills (contact sheet + cut stills) | `{userId}/{genId}.{ext}` | `src/lib/story-studio/generate-image.ts:122` |
| `reel-music` | curated tracks (optional for this format) | bucket-relative | `20260703_create_ugc_reels.sql` §5 |

### Tables (metadata + URLs)
- **`ugc_reels`** — the reel row: `script`, `reel_spec` (JSONB — holds the **PaperCutSheet**, schemaless so no new column despite the richer shape), `broll_generation_ids[]`, `voice_audio_path`, `status`, `warnings`.
- **`ai_video_generations`** — one row per Seedance clip (`source: REEL_BROLL_SOURCE`). Carries the CDN→permanent swap: `provider_video_url` → `video_url` + `storage_path` + `reupload_status` (set by the `ai-video-reupload` cron).
- **`ai_image_generations`** — one row per still (via `generateStoryImage`), self-charging.

### What is NOT stored server-side (consequence of handover assembly)
Because assembly is local, these are produced on the user's machine per the recipe and never touch our storage:
- **10 fps decimated clips** — we store the *raw* Seedance clip; the `fps=10` step runs locally.
- **Text cards** — rendered locally ffmpeg-native (`drawtext`/ASS, charcoal serif on cream plate); not AI images, not stored.
- **The final assembled MP4** — produced locally. **There is no server-side "final video" for a paper-explainer reel.** `ugc_reels.status='ready'` means "all source assets are generated + reuploaded and the recipe is ready to copy," NOT "a finished MP4 exists in a bucket." The UI must not present `ready` as a downloadable video.

### The only new storage work — 2 hand-run schema changes (per the migrations-by-hand rule)
1. **`reel_format` CHECK** — currently `CHECK (reel_format IN ('ugc_ad','faceless'))`; adding `'paper_explainer'` **requires** an `ALTER` (confirms H3 — definitely needed, not conditional).
2. **`source_url TEXT`** (new column, recommended) — this is a URL→video product; storing the source URL gives provenance, dedup, and re-run. The current table has no place for it (`script` is output, not input). Extracted article text + suitability score stay transient (not persisted).

### CDN-expiry invariant (unchanged; clips only)
Seedance clips serve the provider CDN URL first, then the reupload cron swaps `video_url` → permanent Supabase URL; `ready` gates on `reupload_status='completed'` for every clip. Stills + VO write straight to Supabase (no CDN phase) so they never strand.

---

## Implementation Units

### U1. `paper_explainer` reel format + cutsheet types
`reel-models.ts`: add `'paper_explainer'` to `ReelFormat`/`REEL_FORMATS`/`REEL_FORMAT_META` (`hasPresenter: false`). Add the `PaperCutSheet` types (handoff §10.B): `PaperCut { id, beatRefs, startS, endS, voText, tier, style, onScreenText, imagePrompt, motionPrompt, kenburns, reuseStill }` and the `StylePreambles` constant (Style A / B / text_card verbatim). The cutsheet persists in the existing `ugc_reels.reel_spec` JSONB (schemaless — no new column).

### U1b. Hand-run migration (1 required, 2 conditional/optional)
New idempotent migration `supabase/migrations/2026XXXX_paper_explainer_reel.sql`, **run by hand in the SQL editor** (never `apply_migration`). Verified against the live DB 2026-07-06. **Only #1 is truly required; #2 and #3 are conditional — don't run them unless the design calls for them.**
1. **Widen `reel_format` CHECK** — **REQUIRED.** `IN ('ugc_ad','faceless','paper_explainer')`. The current `ugc_reels_reel_format_check` blocks the `paper_explainer` insert (500) otherwise. Unavoidable for a new format.
2. **Widen `status` CHECK** (`awaiting_review`) — **CONDITIONAL.** Only if the contact-sheet gate (U6) is persisted as a *status*. Alternative designs avoid it: hold at `generating_assets` + a `reel_spec.awaitingReview` flag, or gate client-side before triggering the Seedance phase → then this change (and the `ReelStatus`/`IN_PROGRESS` code edits) is unnecessary. **Decide U6's gate mechanism first.**
3. **`source_url TEXT`** — **OPTIONAL/recommended.** Provenance/dedup/re-run only; the URL can stay transient. Add it if we want re-run/dedup; skip it otherwise.

No other column needed — the PaperCutSheet rides `reel_spec` (jsonb), the script rides `script`. Draft SQL (run only the changes the design needs):
```sql
ALTER TABLE public.ugc_reels DROP CONSTRAINT IF EXISTS ugc_reels_reel_format_check;
ALTER TABLE public.ugc_reels ADD CONSTRAINT ugc_reels_reel_format_check
  CHECK (reel_format IN ('ugc_ad','faceless','paper_explainer'));
ALTER TABLE public.ugc_reels DROP CONSTRAINT IF EXISTS ugc_reels_status_check;
ALTER TABLE public.ugc_reels ADD CONSTRAINT ugc_reels_status_check
  CHECK (status IN ('deriving','generating_assets','awaiting_review','ready','failed'));
ALTER TABLE public.ugc_reels ADD COLUMN IF NOT EXISTS source_url TEXT;
```

### U2. URL front door route
`POST /api/reels/from-url` (`src/app/api/reels/from-url/route.ts`): auth → `validateExternalURL` → `extractText('url', url)`. Returns `{ suitability, script }` on success or `422 { reason }` when the gate fails. Per-user (`publisher_id = user.id`). `maxDuration` export set (extract + 2 LLM calls).

### U3. Layer-0.5 suitability classifier
`src/lib/ai/reel/score-suitability.ts`: one `callOpenRouter` (Haiku-class) returning `{ ok: boolean, score: 0..1, reason: string, signals: { numbers, conflict, stakes } }`. Threshold tuned so numbers-free PR pieces fail. Runs before the script call. No spend if it fails.

### U4. News → 7-beat script prompt
`src/lib/ai/reel/prompts.ts` (or a new `explainer-prompts.ts`): port the handoff §10.C 7-beat formula + the SUCCESs revision pass. Output a plain script (60–120 s @ ~165 wpm). Feeds U5.

### U5. Cutsheet derivation (LLM)
Adapt `derive-reel-spec.ts` → `derivePaperCutSheet(script, beats)`: port the handoff §10.A generator prompt (5 rules: grouping / tier / A-B style / image_prompt / motion) → validated `PaperCutSheet` (gap-free EDL, tier↔style consistency, seedance cap ≈6–9, `motion_prompt` iff seedance, `image_prompt` null iff text). Beats come from whole-script timing (whisper/word-alignment reuse per the faceless path).

### U6. Style lock on image gen + contact-sheet gate
In the `generate-image.ts` call path for `paper_explainer`: prepend `StylePreambles[cut.style]` to each non-text cut's `imagePrompt` (`image_config:{aspect_ratio:'9:16', image_size:'2K'}`). Render the ~6 stills first, expose them as a **contact sheet**, and hold Seedance submission until the user approves (new `ugc_reels` status, e.g. `awaiting_review`). Enforce faceless + no-baked-animating-text at prompt time.

### U7. Seedance hero clips + 10 fps decimation
Reuse `generate-broll.ts`/`submitSeedance2Job` for the ≤6–9 seedance-tier cuts (`ratio:'9:16'` **top-level**, `generate_audio:false`). The `fps=10` decimation is emitted as a step in the handover recipe (assembly is local), not a server render.

### U8. Paper-explainer handover recipe
Extend `build-reel-handover.ts` with a `paper_explainer` variant: STEP-0 preflight (ffmpeg/ffprobe/curl + serif font download — **no PIL/Python**), ordered still/clip URLs + VO URL, the EDL, and the recipe — per cut: seedance clip decimated to 10 fps (`-vf fps=10`) / static still with 3–7% stepped Ken-Burns (`zoompan`) / **text card rendered ffmpeg-native** — charcoal `#222` serif on a cream `#FDEED8` plate via `drawtext`/ASS, red `#C0392B` for loss/strike words (Ken 2026-07-06: ffmpeg-native, not PIL, to keep the handover ffmpeg-only like UGC); overlay `on_screen_text` in post at ~0.80×H (`drawtext`, never baked); gap-free hard-cut concat + VO mux; 1080×1920, timeline 30 fps, cadence 10.

### U9. UI — URL mode + gate + estimate
`ReelStudio.tsx`: add `paper_explainer` to the format picker and a **"Paste a URL"** input mode. Show the suitability result (accept/reject + reason), the contact-sheet approve gate, the credit **estimate** (U10), and reuse `ReelHandoverPanel` for the copy-prompt dialog.

### U10. Credit estimate helper (display-only)
`src/lib/ai/reel/estimate-cost.ts`: `estimatePaperExplainerCredits(cutSheet)` = (non-text cuts × 1 image credit) + (seedance cuts × clip seconds × 720p rate) + 0 for the faceless VO (folded in). Pure function for the pre-spend UI + the gate messaging. **No charge happens here** — the real spend is per-asset inside U6/U7 (`deduct_credits` / `generateStoryImage`), which self-refund on failure.

---

## Resolved Decisions (were open questions)

### Voice — custom ElevenLabs ID (our-account), fiona via that path (Ken 2026-07-06, FINAL)
`submitReelGeneration` takes `voiceSlug` → `resolveElevenLabsVoiceId` (reads `video_voices.elevenlabs_voice_id`, server-only). **Decision: build the custom-ID path; do NOT seed a fiona preset row.** The fiona voice is supplied by pasting its ElevenLabs id via the custom-ID input, so **H1 (seed fiona) is dropped** — no hand-run voice row needed.

- **Custom ElevenLabs voice by ID (our-account-scoped).** Add a "Custom voice (ElevenLabs ID)" option in the voice control + an optional `elevenlabsVoiceId` field on the reel submit body. When present, the faceless TTS uses it **directly**, bypassing the `video_voices` slug lookup. Validate the id format (~20-char alphanumeric); reject anything else.
- **Default when none pasted:** paper-explainer pre-selects the nearest existing preset picker voice (so a user who pastes nothing still generates); they override by pasting fiona's (or any) id.
- **Security posture change (deliberate):** voice ids were client-hidden (server-only, `slug`+name only on the client). This path intentionally accepts an id from the client. It's an identifier, not a secret; it runs against **our** ElevenLabs API key, so only voices the A47 account can access (public library + our cloned voices) resolve — an unknown id simply fails TTS and refunds. UI notes it must be an A47-account voice.
- **Out of scope:** the user's OWN ElevenLabs-account voice (bring-your-own API key) — a separate bigger feature, explicitly NOT in v1. Custom-id is our-account-only.

### Credit price — **display estimate only; reuse per-asset billing**
There is **no new billing model**. Reels bill per asset: each b-roll clip charges itself via `deduct_credits` in `generate-broll.ts` and each still via `generateStoryImage` — both refund on failure, idempotent on the row id. The `content-costs.ts` `video: 30` constant is for the `/create` flow and is **not** used by Reels; do not repurpose it.

Ballpark for a full URL→video (for the UI estimate + margin check), at ~15–25 stills and ~6–9 seedance clips:

| Component | Count | Unit | Credits |
|---|---|---|---|
| GPT Image 2 stills | 15–25 | 1 credit/image | 15–25 |
| Seedance clips (720p, ~4–5 s) | 6–9 | 1 credit/s | ~24–45 |
| Faceless VO (ElevenLabs) | 1 | folded in (no separate charge) | 0 |
| **Total** | | | **~40–70 credits** |

Same order of magnitude as a UGC reel, so it fits the existing per-asset model and the 30-credit signup grant covers roughly one run at the low end. **Action:** surface the U10 estimate pre-spend; no new deduct/refund path. If a fixed headline price is ever wanted, add a display constant near `MUSIC_DUCK_DB` in `reel-models.ts` — but keep the actual charge per-asset.

---

## Verification Contract
- **Front door:** 3 finance URLs → clean text; a numbers-free PR URL → `422` with reason, **0 credits spent** (assert no `ai_*_generations` rows created).
- **Script:** 60–120 s @ ~165 wpm; 7 beats present (or 60 s compression keeps beats 1/4/7).
- **Cutsheet:** gap-free EDL (Σ durations = `total_duration_s`); tier↔style consistent; ≤9 seedance cuts; `motion_prompt` iff seedance; `image_prompt` null iff text.
- **Style + gate:** contact sheet renders paper-explainer, no faces/warped text; Seedance submission blocked until approve (assert status gate).
- **Billing:** partial b-roll failure refunds only the failed clip; `ready` requires `reupload_status='completed'` on every asset.
- **Handover:** recipe runs locally end-to-end → gap-free, VO-synced 1080×1920 MP4 with cards + Ken-Burns + overlays.

## Definition of Done
All U1–U10 shipped; verification contract green; a fresh-account run from a real URL deducts/refunds correctly and produces clips + a working recipe. No new billing path, no server render, per-user scope, Fiona default with picker.

---

## Risks & Dependencies
- **`ugc_reels.reel_format` CHECK constraint** — if one exists, adding `paper_explainer` needs a **hand-run** migration in the SQL editor (per the migration-by-hand rule); verify before U1.
- **Seedance face rejection** (`InputImageSensitiveContentDetected`) — enforce faceless at prompt time; Style B preamble already forbids clear faces.
- **GPT Image 2 baked text warps under Seedance** — keep numbers/labels in `on_screen_text` for post overlay; only a steady hero number may be baked.
- **Handover friction** — the deferred cost of "keep handover": the user runs one local step. Accepted for v1; VPS `paper-explainer` worker mode is the escape hatch if it bites.
- **Suitability threshold tuning** — too strict rejects good stories, too loose wastes spend; tune on a small URL set before shipping U9.

### Inherited safeguards (don't regress)
`ready = completed AND reupload_completed` (CDN expiry) · per-asset idempotent charge/refund on row id · service-role writes / RLS reads, client never sets `status`/`spec`/`credit_cost` · CAS terminal transitions · advisory locks on long generate routes · migrations by hand, not MCP.

---

## Build Sequence & Milestones
1. **U1–U2** front door + types (no spend) → verify extract on 3 URLs.
2. **U3** suitability gate → verify a dud is rejected pre-spend.
3. **U4–U5** script + cutsheet → verify EDL + tier/style validity.
4. **U6** style lock + contact-sheet gate → **H-checkpoint: human approves sheet reads as paper-explainer** before wiring Seedance.
5. **U7–U8** seedance + decimation + handover recipe → verify a local run produces the MP4.
6. **U9–U10** UI + estimate → end-to-end from a fresh account.

### Human-in-the-loop checkpoints
- ~~**H1:** seed the `fiona` voice row~~ **DROPPED (Ken 2026-07-06)** — fiona comes via the custom-ElevenLabs-ID path; no seeding.
- **H2:** approve the contact sheet before any Seedance spend (also the product's built-in gate).
- **H3:** run the `reel_format` CHECK migration (the one required change) before the first `paper_explainer` insert.

---

## Post-Ship Issues & Fixes (v1.1 — logged 2026-07-07)

Live feedback after the first real runs. Two separate defects in the narration/timing path.

### P1 — Narration is slow (voice delivery)
**Symptom:** the ElevenLabs VO reads too slowly.
**Cause:** `ElevenLabsProvider.synthesize()` sends **no `voice_settings`**, so it uses the voice's saved default speed (`src/lib/ai/elevenlabs-tts.ts:60`).
**Fix:** pass `voice_settings: { speed: ~1.1, stability, similarity_boost }` in the request body. ElevenLabs `speed` range is 0.7–1.2 (default 1.0). One-line change; tune the exact value on a real run.

### P2 — Timing drift: assumed timing doesn't line up (the real bug)
**Symptom:** cut boundaries drift against the narration — visuals don't land on the words.
**Cause (two compounding errors):**
1. `estimateBeats()` slices the VO by **word-count proportion** (`src/lib/ai/reel/estimate-beats.ts`) — assumes every word takes equal time. Never true (pauses, emphasis, word length). The file's own comment admits it.
2. `wavDurationSeconds()` **rounds up to whole seconds** (`src/lib/ai/elevenlabs-tts.ts:29`), so even the total is off by up to ~1s. Every EDL cut boundary inherits both errors.

**Recommended fix — ElevenLabs `with-timestamps` (NOT Whisper):**
Whisper means pulling the WAV back, running a transcription model (new server/API + dependency), then re-aligning — and it's a *re-transcription* that can itself drift. Instead, `POST /v1/text-to-speech/{voice_id}/with-timestamps` returns the audio **plus** per-character start/end times **in the same call** — these aren't an estimate, they *are* the synthesis alignment. We already call ElevenLabs for the VO, so it's an endpoint swap, no new infra.

Implementation (isolated to the paper path + the TTS provider):
1. Add a `synthesizeWithTimestamps()` to `ElevenLabsProvider` → returns `{ wav, charTimings }` (character + start/end seconds). Keep the plain `synthesize()` for other callers.
2. Take the **last character's end time** as the true fractional VO duration → replaces the `Math.ceil` round-up for the paper path.
3. Replace `estimateBeats(script, durationS)` with `beatsFromTimestamps(script, charTimings)` — snap each beat's text span to real character offsets for exact `startS/endS`.
4. Fold P1's `voice_settings.speed` into the same request (same call).

Scope: `src/lib/ai/elevenlabs-tts.ts` + `src/lib/reel/process-paper-explainer.ts` (swap `synthPaperVoiceover` + the `estimateBeats` call). `estimate-beats.ts` stays as a fallback if the timestamps response is ever missing. Downstream cutsheet/EDL/handover are unchanged — they just receive accurate beats. UGC path untouched.

**Status:** logged, not built. Awaiting go-ahead. Do NOT edit while a reel is mid-generation (dev `after()` jobs die on recompile).

### Reproduction evidence — run `eef11925` (ESPN Mexico–England, 2026-07-06)
The concrete artifact for P1/P2. `ugc_reels.id = eef11925-9227-41fc-9cca-4f8f08ed5475`, 15 cuts, `status=ready`. Stored `reel_spec` cut boundaries are word-count-proportional fractions of a flat `90.0s` total — NOT speech-aligned:
- Boundaries carry the proportional fingerprint (`endS = 6.594827586…`, `27.931034…`) = `Σwords/totalWords × 90` from `estimateBeats`. Visuals therefore drift against the VO.
- `total = 90.0` is the `wavDurationSeconds` `Math.ceil` of the real (~89.x) VO; cut-15 is forced to `endS = 90` → `-shortest` mux trims the tail.
- **cut-03 "NEVER." = 0.39s** — a proportional slice starved a 1-word beat to ~4 stepped frames = unreadable flash. cut-06 "BUT—" / cut-13 "3-2" at 1.94s are borderline. The timestamp fix must also enforce a readable text-card floor (~1.5–2.5s min).
