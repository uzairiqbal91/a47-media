---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
date: 2026-07-02
tier: deep-product
output_format: md
---

# UGC Reel Generator - Plan

**Product Contract preservation:** Product scope broadened during planning (2026-07-02/03): (1) the reel is a full **A-roll + B-roll** ad (presenter *plus* AI b-roll), not talking-head-only; (2) v1 ships **two reel formats** — `ugc_ad` (talking-head) and `faceless` (no presenter) — as presets over one pipeline (KTD10), establishing **Reel as a top-level type with UGC Ad as one format**, distinct from Story Studio's genres. Architecture recommendation changed from the brainstorm's "Remotion on the VPS worker" to a **local agent-handover stitch**. The core WHAT (branded 9:16 reel from a script) is intact; these refine HOW, how rich v1 is, and the product taxonomy.

---

## Goal Capsule

**Objective.** A productized in-app flow: user picks a **reel format** (`ugc_ad` talking-head | `faceless`) + a script (+ an avatar for `ugc_ad`), and gets a branded 9:16 reel — presenter and/or **AI b-roll**, auto-derived on-screen overlays, word-level captions, and ducked background music. UGC Ad is one *format of reel* among several (KTD10), not a Story Studio genre. First test case: the A47 "Marketing teams are saving 2.5 hours per day" reel (hook → 2.5hr stat → 4 numbered task cards → soft CTA), with conceptual b-roll (twelve tabs, a dashboard, a Friday inbox) cut in under the VO.

**Architecture in one line.** Vercel orchestrates the cheap/deterministic asset generation — talking head (HeyGen Avatar IV), **b-roll (reuse A47's existing AI image+video generation, the same infra Story Studio uses)**, LLM overlay/caption/timeline derivation, music selection — then emits a **markdown assembly prompt** the user runs locally with Claude Code / Codex + ffmpeg to interleave A-roll/B-roll, burn overlays + captions, mix ducked music, and export. **No VPS worker, no Remotion.**

**Open blockers.** None. Scope confirmed 2026-07-02: AI b-roll in; separate feature (not a Story Studio wizard mode).

---

## Product Contract

### Problem

The A47 reel brief is a stat-driven UGC ad — a UGC *format* (hook → proof → soft CTA, A-roll + B-roll) with a brand-story *tone*. No existing tool produces it end-to-end: Story Studio (`ugc_ad`) generates AI narrative *scenes* (no presenter, no overlays, stock TTS); the Avatar Studio (PR #263) produces a bare talking head with **no b-roll and no overlay/caption/music finishing** (`src/app/api/cron/ai-avatar-reupload/route.ts` reuploads the raw MP4 and stops).

### Primary actor & outcome

A47 marketing/brand user (later, clients). Picks/generates a presenter, pastes a script, gets a finished on-brand 9:16 UGC reel — presenter + product/concept b-roll + overlays + captions + music — completing the stitch on their own machine via a copy-paste agent prompt (the muscle they already use for Story Studio finalize).

### Decisions locked

1. **Presenter = AI avatar**, flexible source (upload / generated / preset), reusing `src/lib/ai/avatar-submit.ts` → HeyGen **Avatar IV / v2**.
2. **UGC = A-roll + B-roll.** v1 includes **AI-generated b-roll** cut in under the VO, generated via A47's existing AI image+video infra (the shared engine Story Studio also builds on) — **not** by embedding the Story Studio wizard.
3. **Separate feature, shared modules** — the reel does not become a Story Studio wizard mode (that structural fork endangers drama/brand_story). It shares: the `ugc_ad` beat prompt, a factored handover core, and the AI-shot generation infra.
4. **Overlays + A/B-roll timeline auto-derived from the script** (LLM). B-roll shot prompts use an **AFI-derived shot vocabulary** (size / angle / type).
5. **v1 includes background music + auto-duck** (−18dB under voice).
6. **Finishing = local agent-handover stitch** (no VPS/Remotion). Captions generated locally.
7. **Engine = HeyGen Avatar IV** (not Avatar V) — see engine-decision section.
8. **Two reel formats in v1** via a `reelFormat` selector (KTD10): **`ugc_ad`** (talking-head) and **`faceless`** (no presenter — VO + full b-roll + captions). Presets over one pipeline. UGC Ad is a *format of Reel*, not a Story Studio genre.

### In scope (v1)

- **Reel format selector** (`ugc_ad` talking-head | `faceless`) — presets over one pipeline (KTD10).
- Avatar source selection (upload / generated / preset), reusing Avatar Studio — **`ugc_ad` only**; `faceless` skips the avatar and uses a standalone TTS voiceover.
- LLM derivation of a **segment timeline**: for `ugc_ad`, which VO spans play over the presenter (A-roll) vs b-roll; for `faceless`, all-b-roll coverage — plus per-b-roll-span a **shot prompt** (shot size/angle/type/movement), on-screen overlay text, and caption text.
- **AI b-roll generation** — for each b-roll shot: keyframe (GPT Image 2) + short clip (Seedance/HappyHorse) via the existing AI image/video generation infra; clips stored as `ai_video_generations`, referenced from the reel.
- Talking-head generation carrying the full VO (HeyGen Avatar IV, ElevenLabs voice).
- Brand overlay styling (Fraunces + Inter, Coral #D35152, white-on-Charcoal #242424) authored into the handover recipe.
- Music library + auto-duck recipe.
- A **handover assembly prompt**: STEP-0 preflight (ffmpeg/ffprobe/curl + font download), the presenter clip + ordered b-roll clip URLs, the A/B-roll cut timeline, ASS overlay+caption spec, local whisper captions, music URL + duck recipe, 9:16 export.
- Output surfaced as a copy-prompt dialog (mirror Story Studio `NarrationPanel`).

### Out of scope (v1) / deferred

- **VPS/Remotion/one-click cloud render** — local stitch only.
- **User-uploaded / stock b-roll** and **screen recordings** → v2 (v1 does AI-generated b-roll only).
- **LinkedIn 4:5 / 1:1** → v2 (Avatar IV renders 4:5 natively — a second HeyGen render, not a reframe).
- **Avatar V digital-twin "max fidelity" tier** → v2+ (see engine-decision section).
- **Soft-handoff cleanup** (redirect Story Studio `ugc_ad` → reel) → optional follow-up.
- Manual per-timecode overlay editing; multi-presenter; real filmed presenter.

### Success criteria

- User goes script + avatar-source → finished branded 9:16 UGC reel, with the only manual step being paste-and-run the assembly prompt locally.
- The 2.5hr reel produces: presenter hook, a 2.5hr stat card, four numbered task cards, **conceptual b-roll cut in under the VO on the task beats**, a CTA card, brand fonts/coral, brand-styled captions, and ducked music.
- The A/B-roll cut timeline and overlay timings track the script's beats without hand-timing.

---

## HeyGen engine decision — Avatar IV (default), not Avatar V

**Default = Avatar IV.** Only engine that renders from an *arbitrary image*, required by upload/generated sources. Contract: `POST /v3/videos` `type:"image"` (`src/lib/ai/heygen-avatar-provider.ts:90-100`, `docs/reference/heygen-avatar-iv-api.md`).

**Avatar V is not a drop-in.** Requires a pre-trained **digital twin** (2–5 min consented video + consent video, ~10–20 min processing, slot-limited) — cannot be built from a photo/AI portrait, so it's incompatible with upload/generated sources.

**Pricing (no penalty):** Avatar IV $4/min (1080p); Avatar V same rate (both 20 cr/min). Internal `AVATAR_CREDITS_PER_SECOND = 2` (≈$4/min) matches.

**Recommendation:** keep IV default; add Avatar V as an opt-in `digital_twin` tier in **v2+** (recurring spokespeople only), extending the `submitAvatarV2` `avatar_id` pattern.

---

## Key Technical Decisions

- **KTD1 — Local handover stitch, not server render.** Mirror `src/lib/story-studio/build-handover.ts`. Zero server/VPS cost, no Remotion. *Trade-off:* one local paste-and-run. Accepted.
- **KTD2 — A-roll/B-roll = one master audio + a video-cut timeline.** The HeyGen presenter clip carries the full VO baked in. B-roll segments **replace the video** in their time windows while the presenter audio **continues underneath** (standard insert edit). The stitch = concat of `presenter[0:t0] + broll1 + presenter[t1:t2] + broll2 …` video, then mux the continuous presenter audio (`-t = presenter duration`, avoid `-shortest`). *Why:* keeps lip-sync intact on A-roll and avoids re-timing audio.
- **KTD3 — Reuse the existing AI image+video generation infra for b-roll, not the Story Studio wizard.** B-roll shots are ordinary `ai_image_generations` (GPT Image 2 keyframe) + `ai_video_generations` (Seedance/HappyHorse clip) — the same primitives Story Studio itself is built on — so we get b-roll without coupling to `story_*` tables or the 6-step wizard. *Why:* reuse the engine, not the orchestration; drama's blast radius stays zero.
- **KTD4 — Shot vocabulary drives b-roll planning.** A shared `src/lib/ai/shot-vocabulary.ts` (AFI-derived: shot **size** ECU→ELS, **angle**, **type** — establishing/insert/cutaway/CU/cameo, and **movement** — pan/tilt/dolly/push-in) constrains the LLM's b-roll shot prompts, and later can back a Story Studio storyboard upgrade. Respects the **one-keyframe-per-shot** limit: size/angle/type/movement is chosen *per planned b-roll shot*, not cut within a render.
- **KTD5 — Overlays + captions via ASS/libass in one ffmpeg pass**; brand `Style` blocks (Fraunces/Inter, Coral emphasis, charcoal cards). Captions generated **locally** via whisper on the presenter audio. Animation limited to ASS transforms (stat card = fade/scale, not a ticking counter) — accepted price of avoiding the VPS.
- **KTD6 — Fonts downloaded in STEP-0** (Fraunces + Inter TTFs → local `fonts/`, `fontsdir`), not server-side.
- **KTD7 — Music as a small static registry** (`MUSIC_TRACKS`, mirror `PRESET_AVATARS`); duck via `sidechaincompress` (music keyed off VO) + `amix`, music ≈ −18dB.
- **KTD8 — Credits reuse per generation, with three Story Studio refund traps avoided.** No new billing model: avatar deducts via the existing avatar path; each b-roll keyframe (1 cr) + clip (1–2 cr/s) via the existing AI image/video paths. The reel bills distinct surfaces, each with its *correct* refund path (verified signatures): **(a)** avatar → `refund_avatar_credits(…, p_avatar_gen_id)` (NOT `refund_credits`, whose guard is table-scoped to `ai_video_generations` and returns the "already-refunded" `-1` sentinel for any other id → silent zero-refund); **(b)** b-roll clips **are** `ai_video_generations`, so they refund via the existing `refund_credits(…, p_video_gen_id)` path — that's correct, not the trap; the trap is only using `refund_credits` for the *avatar*; **(c)** `deduct_credits(p_publisher_id, p_amount, p_description, p_related_id, p_dedupe_id)` — pass `p_related_id = NULL` (a gen UUID isn't a run id; `credit_transactions.related_run_id` FKs to `runs` → non-null gen id = FK violation masked as 402 → infinite client retry) and `p_dedupe_id = the row id`; **(d)** refunds fire only on **terminal** failure and must be **loud** (a swallowed refund lost 104 credits once). All of this is inherited by *reusing the avatar + AI-video paths as-is* — the reel does not call these RPCs directly. **Open item:** confirm how AI *image* (keyframe) failures refund their 1 credit — the image path may differ from `refund_credits`.
- **KTD10 — Reel formats are presets over ONE pipeline, not separate features.** A `reelFormat` parameter selects a content type; v1 ships two: **`ugc_ad`** (talking-head presenter + b-roll cutaways — the default) and **`faceless`** (no presenter — VO + full-coverage b-roll + heavier captions; listicle/explainer/stat pieces). The delta between formats is only: **avatar on/off**, **A-roll:B-roll ratio**, and **overlay/caption intensity** — all parameters of derivation (U3) + whether U4 generates the avatar. Same table, same generators, same handover. **UGC Ad is therefore a *format of Reel*, not a genre of Story** — which resolves the Story Studio "UGC Ad" genre collision (that genre should retire/redirect to this feature; Story Studio keeps Brand Story + Fictional Drama as true AI-scene genres). Deferred formats (need uploaded/real product footage → v2): product demo, testimonial, before/after.
- **KTD9 — VIN drives the A/B-roll timeline; b-roll shares one visual-style lock.** The `vinRole` on each segment (open_loop → presenter hook; credibility/escalation → b-roll; payoff → presenter CTA) is the explicit rule for A-roll vs b-roll, reusing the `ugc_ad`/VIN framework rather than ad-hoc heuristics. Every b-roll keyframe is generated under one brand-aligned style directive (`BROLL_STYLE_DIRECTIVE`, reusing Story Studio's visual-style-lock idea) so the cutaways are coherent with each other and on-brand. *Not reused in v1* (noted deferred): motion boards (b-roll is short/cheap → low QA value), character-consistency conditioning (presenter is a fixed photo; only needed if b-roll depicts the presenter), and full previs subject/environment lock (the style directive covers the useful part).

---

## High-Level Technical Design

```mermaid
flowchart TD
  UI["Reel flow UI\n(avatar source + script + music)"] --> CREATE["POST /api/reels\ncreate ugc_reels row"]
  CREATE --> DERIVE["LLM: script -> ReelSpec\nA/B-roll timeline + b-roll shot prompts\n(shot-vocabulary) + overlays + captions"]
  DERIVE --> AV["reuse avatar-submit.ts\nHeyGen Avatar IV (full VO)"]
  DERIVE --> BROLL["b-roll gen (reuse AI infra)\nGPT Image 2 keyframe -> Seedance/HappyHorse clip\nper b-roll shot"]
  AV --> CRON["ai-avatar-reupload cron\n-> permanent presenter MP4 URL"]
  BROLL --> BURL["b-roll clips -> Supabase URLs\n(ai_video_generations)"]
  CRON --> READY["reel status: ready"]
  BURL --> READY
  READY --> HANDOVER["GET /api/reels/[id]/handover\nbuild-reel-handover.ts"]
  HANDOVER --> PROMPT["assembly prompt:\npreflight + A/B-roll cut timeline\n+ ASS overlays/captions + music duck + export"]
  PROMPT -.paste.-> LOCAL["Claude Code / Codex + ffmpeg (local):\nwhisper captions -> interleave A/B-roll\n-> ASS burn -> music+duck -> 9:16 export"]
  LOCAL --> OUT["final branded UGC reel .mp4"]
```

---

## Output Structure

```
src/
  app/
    dashboard/reels/                     # U6 — new reel flow (page + client)
      page.tsx
    api/reels/
      route.ts                           # U4 — POST create, GET list
      [id]/route.ts                      # U4 — GET status/poll
      [id]/handover/route.ts             # U5 — GET assembly prompt
  lib/
    ai/
      shot-vocabulary.ts                 # U2 — AFI shot size/angle/type (shared)
      reel/
        reel-models.ts                   # U2 — music registry, constants, ReelSpec types
        derive-reel-spec.ts              # U3 — LLM script -> ReelSpec (A/B timeline)
        prompts.ts                       # U3 — derivation prompt builder
        generate-broll.ts               # U7 — b-roll keyframe + clip orchestration
    reel/
      build-reel-handover.ts             # U5 — prompt + A/B cut timeline + ASS + ffmpeg
  components/reels/
      ReelStudio.tsx                     # U6 — flow UI
      ReelHandoverPanel.tsx              # U6 — copy-prompt dialog
supabase/migrations/
  YYYYMMDD_create_ugc_reels.sql          # U1 — hand-run
```

---

## Implementation Units

### U1. `ugc_reels` table + RLS

**Goal.** Persist a reel: avatar generation, script, derived spec (incl. A/B-roll timeline), b-roll generation refs, music choice, status.
**Requirements.** In-scope: avatar reuse, A/B-roll timeline, b-roll, music, handover.
**Dependencies.** none.
**Files.** `supabase/migrations/YYYYMMDD_create_ugc_reels.sql` (hand-run by Ken — no MCP DDL).
**Approach (verified against the live schema + `supabase/migrations/20260622_create_ai_avatar_generations.sql`).** Follow the avatar table exactly.
Columns:
- `id UUID PK DEFAULT gen_random_uuid()`
- `publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` (verified: these tables FK to `auth.users`, not a `publishers` table)
- `reel_format TEXT NOT NULL CHECK (reel_format IN ('ugc_ad','faceless'))`
- `avatar_generation_id UUID REFERENCES public.ai_avatar_generations(id) ON DELETE SET NULL` (**nullable**; NULL for `faceless`)
- `voice_audio_path TEXT` (the faceless standalone-VO WAV in Supabase; NULL for `ugc_ad`, whose master audio is the presenter MP4's own track)
- `script TEXT NOT NULL`, `reel_spec JSONB`, `broll_generation_ids UUID[] DEFAULT '{}'` (→ `ai_video_generations.id`), `music_track_id TEXT`, `aspect_ratio TEXT DEFAULT '9:16'`
- `status TEXT NOT NULL DEFAULT 'deriving' CHECK (status IN (…))` — **the CHECK must list every intermediate CAS status** the pipeline uses (missing one → 500 on insert)
- timestamps: `created_at`, `updated_at`, `completed_at`
- CHECK `reel_ugc_requires_avatar`: `reel_format='faceless' OR avatar_generation_id IS NOT NULL`
- **No credit columns** — billing rides the per-asset gen rows. **No consent column** — consent lives on the linked `ai_avatar_generations` row (uploads only).

**RLS = SELECT-only, exactly like the avatar table.** `ENABLE ROW LEVEL SECURITY` + a single `FOR SELECT USING (auth.uid() = publisher_id)` policy and **no owner INSERT/UPDATE/DELETE policies** — all writes go through `createServiceClient()` (service_role bypasses RLS). **Do NOT add a `block_client_writes` trigger** (that's the Story Studio pattern for tables that *do* allow client writes; unnecessary and heavier here). `updated_at`: reuse the shared `update_updated_at_column()` via a BEFORE UPDATE trigger — **do NOT `CREATE OR REPLACE`** that shared function. Add a history index `(publisher_id, status, created_at DESC)`.
**Buckets (DDL, in this migration):** create a public **`reel-music`** bucket (audio mimes) for the curated tracks; the faceless VO WAV reuses the existing **`ai_videos`** bucket (mirror Story Studio narration `…/story-narration/*.wav`); b-roll keyframes reuse `ai-generated-images`; b-roll clips + presenter reuse existing video buckets.
**Migration hygiene:** idempotent (`CREATE TABLE IF NOT EXISTS`, `ON CONFLICT DO NOTHING` on the bucket, `DROP TRIGGER IF EXISTS` before create); after Ken runs it, confirm it registered in `schema_migrations`. Delete = **archive** media (`archive/<path>`), never hard `storage.remove`.
**Patterns to follow.** `20260622_create_ai_avatar_generations.sql` — copy its RLS block, updated_at trigger, index shape, and bucket `INSERT … ON CONFLICT` verbatim.
**Test scenarios.** Owner SELECT own only; a client INSERT/UPDATE is rejected (no write policy exists); unknown `status`/`reel_format` rejected; `ugc_ad` row without `avatar_generation_id` rejected by the CHECK; `faceless` row with NULL avatar accepted; deleting the linked avatar generation nulls the FK, keeps the reel; `broll_generation_ids` accepts an empty array.
**Verification.** Migration applies; service-role insert + owner select round-trips; client write 403s.

### U2. Shot vocabulary + music registry + brand constants

**Goal.** A shared AFI shot vocabulary, the music catalog, brand styling constants, and `ReelSpec` types.
**Requirements.** In-scope: shot-planned b-roll; music; brand overlays.
**Dependencies.** none.
**Files.** `src/lib/ai/shot-vocabulary.ts` (shared), `src/lib/ai/reel/reel-models.ts`; music assets in a public `reel-music` bucket.
**Approach.** `shot-vocabulary.ts`: enums + prompt-guidance for **shot size** (ECU/CU/CS/MS/MLS/FS/LS/ELS), **angle** (eye/low/high/head-on), **type** (establishing/insert/cutaway/CU/two-shot/POV/cameo-neutral-bg), and **movement** (static/pan/tilt/dolly/push-in/follow) — sourced from the AFI glossary's SHOT-SIZE, SHOT-TYPE, ANGLE, and MOVEMENT sections (`~/Downloads/AFI+GUIDE.pdf`). Movement matters because b-roll clips are motion and Seedance/HappyHorse take a camera-motion direction; size-only under-specifies the clip. `reel-models.ts`: `MUSIC_TRACKS[]` + `getTrackById` (mirror `PRESET_AVATARS`, `src/lib/ai/ai-avatar-models.ts:123`) — 5–8 curated royalty-free instrumentals (YouTube Audio Library / Pixabay-license) uploaded to the `reel-music` bucket after Ken approves the shortlist; brand constants (`BRAND_FONTS`, `COLOR_CORAL='#D35152'`, `COLOR_CHARCOAL='#242424'`, duck `-18` dB); `BROLL_STYLE_DIRECTIVE` (a fixed brand-aligned art direction injected into every b-roll keyframe — clean, minimal, charcoal/cream; reuses Story Studio's visual-style-lock idea, KTD9); `ReelSpec` type: `{ reelFormat:'ugc_ad'|'faceless', segments: {kind:'aroll'|'broll', vinRole:'open_loop'|'credibility'|'escalation'|'payoff', startSec, endSec, brollShot?: {prompt, shotSize, angle, type, movement}, overlay?: {kind, text, emphasisText?}, captionText}[] }` (for `faceless`, every segment is `kind:'broll'`).
**Patterns to follow.** `PRESET_AVATARS`; `DRAMA_SUBGENRE_GUIDANCE` for guidance-block shape.
**Test scenarios.** `getTrackById` good/bad id; every track URL under `reel-music`; shot-vocabulary enums exhaustive; `ReelSpec` type compiles. Test expectation: light (types + static tables).
**Verification.** Imports resolve; track URLs 200.

### U3. Script → `ReelSpec` derivation (LLM)

**Goal.** Turn a script into an A/B-roll segment timeline with per-b-roll shot prompts, overlays, and captions.
**Requirements.** In-scope: overlays + A/B-roll timeline auto-derived.
**Dependencies.** U2.
**Files.** `src/lib/ai/reel/derive-reel-spec.ts`, `src/lib/ai/reel/prompts.ts`.
**Approach.** `callOpenRouter` (Claude Sonnet 4.5, via `@/lib/ai`). **Parameterized by `reelFormat`** (KTD10). Prompt reuses the `ugc_ad`/**VIN** structure (`src/lib/ai/story-studio/prompts.ts:38`) and injects `shot-vocabulary` guidance. The LLM first tags each VO span with its `vinRole`, then assigns A-roll vs b-roll **per format**: for **`ugc_ad`**, VIN drives it (KTD9) — `open_loop`→presenter A-roll (hook), `credibility`/`escalation`→b-roll cutaways, `payoff`→presenter A-roll (CTA); for **`faceless`**, there is NO presenter — **every segment is b-roll** covering the full VO, and overlays/captions carry more weight (larger caption style, more text cards). Beat structure stays VIN either way. Each b-roll span gets a shot prompt + size/angle/type/movement following a **VIN→coverage grammar** (credibility → insert/CU on the proof detail; escalation → tighter framing / push-in), and is capped to **ONE coherent moment (≤3 cut-points)** to avoid overloaded renders (Story Studio shot-density lesson), and each b-roll span is **capped to ≤ the max clip length (~12s)** — a longer beat splits into multiple sequential b-roll shots (resolved decision). Overlay text (numbered task cards, stat card) + caption text attach per segment. Prompt enhancement, if any, always works from the original script text — never re-enhance an enhanced prompt (Story Studio lesson). Output = `ReelSpec`. Validate with `parseAIResponse`; tokens ≥ 8192.
**Patterns to follow.** `src/lib/ai/story-studio/prompts.ts` guidance injection; `parseAIResponse`.
**Test scenarios.**
- 2.5hr script → hook + CTA as A-roll; the four task beats get b-roll spans with conceptual shot prompts (e.g. "twelve browser tabs", "monthly report", tagged `insert`/`cutaway`); stat card present with "2.5"; timings monotonic, within VO duration, non-overlapping.
- Short script → still yields ≥ hook + CTA A-roll, zero or few b-roll spans (no crash).
- Malformed LLM JSON → `parseAIResponse` recovers or retries; never a partial spec.
- Every b-roll span carries a valid shot size/angle/type from the vocabulary.
- Every segment carries a `vinRole`, and (for `ugc_ad`) the A/B assignment matches VIN (`open_loop`/`payoff`→A-roll, `credibility`/`escalation`→b-roll).
- **`faceless` format** → every segment is `kind:'broll'` (no A-roll), b-roll covers the full VO duration, and caption/overlay text is present throughout.
**Verification.** Canned-response unit test yields a schema-valid `ReelSpec` for both formats; the 2.5hr fixture (ugc_ad) maps to A-roll hook/CTA + 4 b-roll task spans + overlays; the same script as `faceless` maps to all-b-roll coverage + captions.

### U4. Reel creation route + avatar submit + status

**Goal.** Create a reel: derive the spec, kick off the talking head (reuse) and b-roll generation (U7), expose status.
**Requirements.** In-scope: avatar reuse; productized.
**Dependencies.** U1, U2, U3, U7.
**Files.** `src/app/api/reels/route.ts` (POST create, GET list), `src/app/api/reels/[id]/route.ts` (GET status).
**Approach.** `POST /api/reels` validates `{reelFormat, avatarSource?, script, musicTrackId, voiceSlug, …}` (zod; `avatarSource` required only for `ugc_ad`); inserts `ugc_reels` (`status:'deriving'`); runs `deriveReelSpec()` (U3, format-aware). **Format branch for the voice/presenter:** for **`ugc_ad`**, call `submitAvatarGeneration()` (`src/lib/ai/avatar-submit.ts`) — the avatar carries the full VO (its baked audio becomes `voice_audio_path`); for **`faceless`**, skip HeyGen and generate a **standalone VO** via the existing ElevenLabs TTS (the same synth `avatar-submit` uses internally — factor it out), upload the WAV to Supabase → `voice_audio_path`. Both formats call `generateReelBroll()` (U7). Stores `avatar_generation_id` (null for faceless) + `voice_audio_path` + `broll_generation_ids`; sets `status:'generating_assets'`. Resolves to `ready` when (ugc_ad: the avatar is `completed`+reuploaded; faceless: the VO WAV is uploaded) AND every b-roll clip is `completed`+reuploaded. `maxDuration=300`. No new credit deduct — the avatar and b-roll paths each own their existing deduct/refund. **Status/idempotency (Story Studio lessons):** completion is claimed via CAS to a **new intermediate status** (e.g. `processing → downloading`), never a `processing → processing` no-op (both webhook and poll would claim the same row → duplicate download); the loser bails on the null `.maybeSingle()`. HeyGen poll timeout must be **≥10 min** (renders take 2–10+ min; a 5-min cap yields false "timed out"), with elapsed-time UI. Re-generating any asset must **detach the prior gen** (null the denorm id) in the claim, or the reconciler flips the row back to `completed` (silent charge, invisible clip).
**Patterns to follow.** `src/app/api/ai-avatars/route.ts`; `avatar-submit.ts` (source validation, consent gate for uploads, in-flight guard).
**Test scenarios.**
- Happy path (`ugc_ad`): valid payload → reel row, spec stored, avatar submit once, N b-roll jobs kicked off, 202.
- **`faceless`**: no `avatarSource` required; no HeyGen call; a standalone ElevenLabs VO WAV is generated + uploaded to `voice_audio_path`; b-roll jobs kicked off; `avatar_generation_id` stays null (DB CHECK allows it).
- `ugc_ad` without an `avatarSource` → 400; `ugc_ad` with a completed avatar has non-null `avatar_generation_id` (DB CHECK).
- Upload source without consent → 400 (reuse gate).
- Status = `ready` only when avatar + all b-roll clips complete; `generating_assets` while any pending.
- One b-roll clip fails → **graceful fallback** (ugc_ad: span → A-roll; faceless: hold-frame), reel still reaches `ready` with a warning; the failed clip's credits refunded; no double refund.
- Double-submit does not double-charge (reuse guard).
**Verification.** Create → poll `generating_assets` → (simulate avatar + b-roll completion) → `ready`; each asset path deducts once.

### U5. Handover assembly-prompt builder + route

**Goal.** Emit a self-contained markdown prompt that a local agent + ffmpeg runs to interleave A/B-roll, burn overlays + captions, mix ducked music, and export.
**Requirements.** In-scope: handover with A/B-roll cut timeline, overlays/captions, music+duck, 9:16. **Heart of the feature.**
**Dependencies.** U1, U2, U4, U7 (needs a `ready` reel: presenter URL + ordered b-roll URLs + spec + music).
**Files.** `src/lib/reel/build-reel-handover.ts`, `src/app/api/reels/[id]/handover/route.ts`.
**Approach.** Mirror `src/lib/story-studio/build-handover.ts`. Markdown contains:
  1. **STEP-0 preflight** — check ffmpeg/ffprobe/curl (+ OS hints); download Fraunces + Inter TTFs → `./fonts/`; check whisper (caption fallback if absent).
  2. **Inputs** — presenter MP4 URL (permanent Supabase), ordered b-roll clip URLs, music track URL.
  3. **Video timeline** (KTD2), format-aware — for **`ugc_ad`**: concat `presenter[0:t0] + broll1 + presenter[t1:t2] + …` (video), then mux the **continuous presenter audio** over it; for **`faceless`**: concat the b-roll clips to cover the full duration (no presenter track). Either way trim/time-stretch each clip to its window, mux the master VO (`voice_audio_path`), use `-t = VO duration`, **avoid `-shortest`** (`docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`).
  4. **Captions (local)** — whisper on the master VO (`voice_audio_path`) → ASS caption events (brand caption `Style`; larger style for `faceless`).
  5. **Overlays** — render `ReelSpec` overlay cards into ASS `Dialogue` events (Fraunces hook/stat/CTA, Inter supporting, Coral on `emphasisText`/numbers, charcoal card boxes), timed per segment; stat card = `\t` fade/scale (documented: not a ticking counter). Optional per-card 1.02× push-in nudge (brief's chapter-change cue).
  6. **Music + duck** — `filter_complex`: `[music]` + `sidechaincompress` keyed on VO → `amix`.
  7. **Burn + export** — `-vf "ass=overlays.ass:fontsdir=./fonts"`, 9:16, h264/aac.
**Recipe invariants (carried from Story Studio's handover):** HARD CUTS between A-roll/b-roll, never cross-dissolve (dissolve ghosts dissimilar shots; optional 0.25s dip-to-black only); when trimming a clip to a span, **re-encode — do not `-c:v copy` + `-shortest`** (that silently fails to trim, e.g. 30s→47.7s with A/V desync); segment timing/tail logic is **keyed off clip order, not the VO list** — a silent b-roll span (no VO) keeps its natural length and a trailing b-roll span still gets the 2s held-frame tail (Story Studio's "last narrated scene ≠ last clip" bug); embed only **permanent Supabase URLs** (post-reupload), never provider CDN URLs (they expire before the user runs the prompt).
`GET /api/reels/[id]/handover` returns owner-scoped markdown; 409 if not `ready`.
**Patterns to follow.** `src/lib/story-studio/build-handover.ts` (STEP-0, ordered clip URLs, hard-cut/`-t` recipe, time-stretch-to-audio).
**Test scenarios.**
- Ready reel with b-roll → markdown contains preflight, presenter URL, all b-roll URLs in order, the concat/cut timeline matching `segments`, the whisper caption step, all overlay cards as ASS events, the `sidechaincompress`/`amix` block, and a 9:16 export.
- A/B boundaries in the recipe match `ReelSpec` segment times (no sec→centisec off-by-one in ASS).
- A reel with zero b-roll spans → a valid presenter-only recipe (graceful).
- Task-card number styled Coral; hook/stat use Fraunces.
- Not-ready → 409; other publisher → 403/404.
**Verification.** For the 2.5hr fixture, the emitted recipe run locally against sample presenter + b-roll clips produces a 9:16 reel that cuts to b-roll on the task beats with cards, captions, and ducked music.

### U6. Reel flow UI + copy-prompt dialog

**Goal.** In-app flow: pick avatar source, enter script, pick music, generate (presenter + b-roll), then copy the assembly prompt.
**Requirements.** In-scope: productized flow.
**Dependencies.** U4, U5.
**Files.** `src/app/dashboard/reels/page.tsx`, `src/components/reels/ReelStudio.tsx`, `src/components/reels/ReelHandoverPanel.tsx`.
**Approach.** A **format selector** (`ugc_ad` | `faceless`) gates the rest: `ugc_ad` shows Avatar Studio's source selector + script/voice/consent UI (`src/components/ai-avatars/AvatarStudio.tsx`); `faceless` hides avatar UI and shows just voice + script. Add a music `<select>` for both. Submit → `POST /api/reels`, poll `GET /api/reels/[id]` (8s, mirror Avatar Studio `pollJob`) showing (avatar, if any) + per-b-roll-clip progress. On `ready`, show **ReelHandoverPanel** (fetches `/handover`, renders markdown + copy button + a "run in Claude Code/Codex" hint), mirroring Story Studio `NarrationPanel`.
**Patterns to follow.** `AvatarStudio.tsx` (mode toggle, consent, poll); `NarrationPanel` (copy-prompt dialog).
**Test scenarios.**
- Full flow: generated source + script + track → submit → poll (shows b-roll progress) → `ready` → panel shows a non-empty prompt with working copy.
- Upload source shows consent; submit blocked until checked.
- Poll timeout → retry affordance, not a silent hang.
- Copy places the full prompt on the clipboard.
- Pure layout bits: Test expectation none.
**Verification.** Manual: build the 2.5hr reel end-to-end in the UI; the copied prompt runs locally to a finished A/B-roll reel.

### U7. B-roll generation (reuse AI image+video infra)

**Goal.** For each b-roll span in the spec, generate a keyframe + a short clip via A47's existing AI generation, and stamp the clip ids on the reel.
**Requirements.** In-scope: AI b-roll.
**Dependencies.** U2 (shot vocabulary + types), U3 (spec).
**Files.** `src/lib/ai/reel/generate-broll.ts`.
**Approach.** For each `ReelSpec` b-roll shot: build a keyframe prompt from the shot prompt + size/angle/type/movement (shot-vocabulary) **+ `BROLL_STYLE_DIRECTIVE`** (the visual-style lock, KTD9, so all b-roll shares one art direction) → generate a GPT Image 2 image via the existing AI-image path (`ai_image_generations`) → feed as first frame to Seedance/HappyHorse via the existing AI-video path (`ai_video_generations`), duration = the span length (respect per-shot 4–15s bounds; if a span is longer, hold/loop or split — see Open Questions). Note `faceless` reels generate **more** b-roll (full-duration coverage, not just cutaway windows) → more clips, higher cost/failure surface; the same per-generation deduct/refund and guardrails apply. Collect the resulting `ai_video_generations` ids → `ugc_reels.broll_generation_ids`. Reuse the existing per-generation deduct/refund; a failed clip refunds via that path. **Guardrails carried from Story Studio / AI-infra:** thread `ratio:'9:16'` on every DashScope submit (it defaults to 16:9 otherwise — the keyframe does not drive orientation); GPT Image 2 keyframes use `image_config:{aspect_ratio:'9:16', image_size:'2K'}` (pixel `size` is silently ignored) and stay provider-friendly in size (downscale conditioning stills to ~1280px JPEG — DashScope rejects >1.5MB refs, and BytePlus can't fetch large 2K stills); **only auto-retry TRANSIENT failures** (`InvalidParameter`/`InternalError`), never moderation (`DataInspectionFailed`/`InputImageSensitiveContentDetected`) or copyright (`IPInfringementSuspect`) — those refund and stop, no auto-fallback; route any **face-bearing** b-roll to HappyHorse (Seedance moderates photoreal faces), everything else Seedance 2.0, via config flags not hardcoded model ids. **Partial-failure fallback (resolved):** a clip that fails after transient retries does NOT fail the reel — `ugc_ad` reverts that span to presenter A-roll (drop the b-roll segment from the timeline); `faceless` retries once then holds the previous b-roll frame / a brand-color card; the failed clip's credits refund and the reel proceeds with a warning bubbled to U4.
**Patterns to follow.** The existing AI-video/AI-image generation paths (`src/lib/ai/ai-video-providers.ts`, ai-image gen); Story Studio's keyframe→clip routing as a *reference* for prompt shape (not its `story_*` rows).
**Test scenarios.**
- A spec with 4 b-roll spans → 4 keyframes + 4 clips generated; ids stamped; each clip 9:16 and within duration bounds.
- Span longer than max clip length → handled (split/hold), not a silent truncation.
- One clip fails → its credits refunded; the failure surfaces to U4's status logic (no orphaned charge).
- Shot size/angle/type **and the `BROLL_STYLE_DIRECTIVE`** appear in every keyframe prompt (b-roll coherence).
**Verification.** Given the 2.5hr b-roll spans, 4 conceptual clips render 9:16; ids land on the reel; credits deducted once per asset.

---

## Verification Contract

- **U1–U4, U7 gates:** `npm run build` passes; migration applies in Supabase; RLS round-trip (owner select ok, client write 403); create→poll→`ready` works with avatar + b-roll each deducting credits exactly once; a failed b-roll clip refunds cleanly.
- **U5 gate (the real proof):** the emitted handover prompt for the 2.5hr fixture, run locally with Claude Code + ffmpeg against sample presenter + b-roll clips, produces a 9:16 UGC reel that cuts to b-roll on the task beats, shows the hook / 2.5hr stat card / four numbered task cards / CTA, brand fonts + coral, brand-styled captions, and ducked music.
- **Type/lint:** `npx tsc --noEmit` clean; no `console.log` shipped.
- Every feature-bearing unit's test scenarios pass.

## Definition of Done

- A user can create a reel in `/dashboard/reels` from any avatar source + script + music track, watch presenter + b-roll generate, and copy a self-contained assembly prompt.
- Running that prompt locally yields the finished branded 9:16 UGC reel (A-roll + B-roll) matching the brief.
- No VPS/Remotion dependency; no new server render cost; avatar + b-roll credits behave as today.
- Migration hand-run and documented; RLS SELECT-only for clients.

---

## Build Sequence & Milestones (for goal mode)

Five milestones, each with a gate. Goal mode should **checkpoint at each gate** and **stop at the human-in-the-loop steps** below — it cannot complete the DoD fully autonomously because two steps are Ken-only.

- **M0 — Foundations** (U1 + U2). Write the migration `.sql`, the shot-vocabulary, `reel-models` (music registry + constants + `ReelSpec` types). *Gate:* code compiles; migration is idempotent; registry/types import. **⛔ Human checkpoint H1** (migration) — see below.
- **M1 — Derivation** (U3). Format-aware script→`ReelSpec`. *Gate:* canned-LLM unit test produces a schema-valid `ReelSpec` for both `ugc_ad` and `faceless`; the 2.5hr fixture maps correctly (VIN split for ugc_ad, all-b-roll for faceless).
- **M2 — Asset generation** (U7 → U4). B-roll gen first, then the create route + avatar/standalone-VO + status. *Gate:* create a reel → assets generate + reupload → `ready`; credits deduct once per asset; partial-failure falls back gracefully. **⛔ Human checkpoint H1 must be done before this gate can run live.**
- **M3 — Handover** (U5). The assembly-prompt builder. *Gate (the real proof):* the emitted prompt for the 2.5hr fixture, run locally with ffmpeg (+ whisper), yields a finished 9:16 reel with cards/captions/ducked-music — verified for **both** formats. Needs local ffmpeg+whisper (goal mode may run it if present, else defer to Ken).
- **M4 — UI** (U6). Format selector + flow + copy-prompt dialog. *Gate:* full in-app flow to a copied, runnable prompt.

**Sequencing:** M0 → M1 → M2 → M3 → M4 (strict; U4 depends on U7, so build U7 before U4 inside M2).

### Human-in-the-loop checkpoints (goal mode must pause here)
- **H1 — Run the migration.** All `story_*`/`ugc_reels` DDL is **hand-run by Ken in the Supabase SQL Editor** — goal mode writes the `.sql` and **pauses**; the M2 live gate cannot pass until Ken runs it. (Project rule: no MCP DDL.)
- **H2 — Music assets.** Ken approves the 5–8 royalty-free shortlist and the files are uploaded to the `reel-music` bucket; goal mode can scaffold `MUSIC_TRACKS` with the intended entries but the audio must be uploaded before the M3 music step verifies.
- **Landing rule.** Goal mode **commits locally only** — never push or open a PR without Ken's go-ahead (project rule). Work on a `feat/ugc-reel-generator` branch.

---

## Scope Boundaries

### Deferred for later
- **More reel formats** (KTD10): product demo, testimonial, before/after — need uploaded/real product footage → v2 (arrive with uploaded b-roll).
- User-uploaded / stock b-roll + screen recordings (v1 is AI b-roll only).
- LinkedIn 4:5 / 1:1 output (Avatar IV native 4:5 render, not a reframe).
- Avatar V digital-twin "max fidelity" tier (v2+): `submitDigitalTwin()` + twin-creation lifecycle + twins table + `avatar_source='digital_twin'` + consent extension + 4th UI mode.
- **Reused Story Studio concepts not in v1** (KTD9): **motion boards** for b-roll (preview shot motion before render — low value while b-roll is short/cheap); **character-consistency conditioning** (only needed if b-roll depicts the presenter — then condition the keyframe on the avatar photo via the reference-image path); **full previs** subject/environment lock (the `BROLL_STYLE_DIRECTIVE` covers the useful part).

### Deferred to follow-up work
- **Retire/redirect Story Studio's `ugc_ad` genre** (decided — KTD10): UGC Ad is a *Reel format*, not a Story genre, so Story Studio's genre dropdown should drop it (leaving Brand Story + Fictional Drama) or redirect a UGC/ad intent to the Reel feature. Sequenced as a follow-up so it doesn't block the Reel build; low-risk, no structural fork.
- One-click cloud render (only if local-handover UX proves too heavy).
- Manual per-timecode overlay editing; multi-presenter.

### Outside this product's identity
- Real filmed presenter pipeline; general video editor; making the reel a Story Studio wizard mode (rejected — structural fork endangers drama/brand_story).

---

## Risks & Dependencies

- **R1 — Interleave-recipe complexity.** The A/B-roll cut + continuous-audio + overlays + captions + music is a more advanced ffmpeg recipe than Story Studio's concat-only handover. *Mitigation:* KTD2's explicit segment model; a coding agent + ffmpeg handles it; ship a worked example in the recipe.
- **R2 — B-roll duration vs clip bounds.** AI clips are 4–15s; a long VO span may exceed one clip. *Mitigation:* split the span into multiple shots or hold the last frame (Open Question).
- **R3 — B-roll relevance/quality.** AI b-roll for a *concept* (this reel) is easy; for a *physical product* it's hard (logos/packaging) — which is why uploaded/stock b-roll is the v2 path. *Mitigation:* v1 targets conceptual b-roll; set UI expectations.
- **R4 — ASS animation ceiling.** Stat card is fade/scale, not a ticking counter. Accepted.
- **R5 — Local-stitch + whisper friction.** *Mitigation:* STEP-0 preflight checks/install-hints; even-spacing caption fallback (`worker/pipeline/captions.ts` idea).
- **R6 — CDN expiry + denorm re-sync (highest-blast-radius Story Studio lesson).** Provider CDN URLs expire (HeyGen ~7d, DashScope OSS ~24h). The reel denormalizes an avatar URL *and* per-b-roll-shot URLs onto `reel_*` rows — Story Studio went black on 28/45 shots because the reupload cron fixed only the `ai_video_generations` row, not the denorm copy. So: (a) the cron must reupload **both** the HeyGen avatar MP4 and every b-roll clip to Supabase; (b) **every** write site re-syncs `url`+`storage_path` from the gen row, never trusts a one-time denorm; (c) add a **DashScope-specific re-poll** of `external_task_id` for a fresh signed URL on `reupload_status='failed'` (results retained days; recoverable — BytePlus is not); (d) b-roll *stills*/overlays written straight to Supabase never strand — only the *video* clips need this; (e) `handover` embeds only permanent URLs and gates on all assets `reupload_status='completed'`.
- **Cost note:** a reel now bills avatar (~$4/min) **plus** b-roll (keyframes + Seedance/HappyHorse clips). Surface estimated credits in the UI before submit.
- **Dependency:** existing Avatar Studio + the general AI image/video generation paths must be present/merged.
- **Drama / Story Studio isolation (verified 2026-07-03 against live DB + code).** The migration creates only new objects (`ugc_reels`, `reel-music` bucket, own RLS/index/trigger) + an inbound FK to `ai_avatar_generations` (no drama code/migration references it) — it alters no `story_*` table, `ai_video_generations`, `ai_image_generations`, `credits`, or shared RPC. **Three guardrails keep drama's blast radius zero:** (1) the migration must *reference* the shared `update_updated_at_column()` in a trigger, **never `CREATE OR REPLACE`** it (it's used by all 5 drama tables + 11 others); (2) U3 imports the `ugc_ad` prompt from `src/lib/ai/story-studio/prompts.ts` **read-only** — that file is imported by 12 Story Studio routes (all drama generation), so editing it would hit drama; (3) U7 **calls** the existing AI image/video generation functions, never modifies their internals (drama's shots/keyframes ride the same paths). *Separate watch-item (not drama):* U4's "factor out TTS from `avatar-submit`" touches **Avatar Studio** — regression-test that feature, not Story Studio.

### Inherited safeguards (already handled by the reused paths — don't regress)

These bit Story Studio and are handled *if* we reuse the existing paths faithfully — enumerated so an implementer doesn't re-implement around them:
- **Avatar IV pads a non-9:16 source** (renders a centered square) → uploads must be center-cropped to true 9:16 client-side before submit (`compressToJpeg()`). Generated/preset are already correct. (`docs/solutions/integration-issues/heygen-avatar-iv-uploaded-photo-square-non-9-16-source-padding.md`)
- **ElevenLabs `output_format` MUST be a query param** (body value ignored → garbled PCM-as-MP3). (CLAUDE.md AI Avatars)
- **Real-face uploads → private bucket + signed URL**, server fetch validates by parsed host (not `startsWith`); consent is our local attestation, never sent to HeyGen. (`docs/solutions/security-issues/uploaded-face-photos-public-bucket-privacy-private-bucket-signed-url.md`)
- **HeyGen silent-400 traps:** never send empty strings for required fields; `duration` is a float → `Math.round` before an INTEGER column; poll the universal `/v1/video_status.get`. (`docs/solutions/logic-errors/heygen-formdata-empty-strings-silent-failure.md`)
- **No redundant likeness/moderation pre-gate** on b-roll image gen (providers moderate themselves; a homegrown classifier false-positived on fictional close-ups). (CLAUDE.md Story Studio)
- **Consistency is SOFT** (GPT Image 2 has no seed; no IP-Adapter/InstantID) — expect b-roll to drift frame-to-frame; the `BROLL_STYLE_DIRECTIVE` mitigates but doesn't hard-lock. Set UI expectations. (CLAUDE.md Story Studio visual-style)
- **New provider = update THREE places** (SSRF allowlist, `media-src`, `connect-src`) or it fails silently; Seedance poll path is `data.content.video_url`. (CLAUDE.md AI Videos)

---

## Resolved Decisions (were open questions)

- **Partial-failure = graceful fallback + warn.** A b-roll clip that fails after its transient retries never fails the reel: `ugc_ad` reverts that span to presenter A-roll; `faceless` retries once then holds the previous b-roll frame (or a brand-color card). The reel ships with a warning; the failed clip's credits refund. (U7 owns the fallback; U4 status surfaces the warning.)
- **Long b-roll spans = capped in derivation.** U3 caps each b-roll span to ≤ the max clip length (~12s); a longer beat is split into multiple sequential b-roll shots — never one over-long clip (no hold/loop hack).
- **Voice = single source, no separate picker.** VO is ElevenLabs via the existing path: for `ugc_ad` it's the avatar's voice (baked in); for `faceless` the same voice list drives a standalone TTS. One voice selection in the UI serves both.
- **Music = curated royalty-free set.** 5–8 instrumentals from a clearly free-for-commercial source (YouTube Audio Library / Pixabay-license); Ken approves the shortlist, files land in the `reel-music` bucket, `MUSIC_TRACKS` references them.
- **Captions = local whisper, even-spacing fallback.** Default is whisper on the master VO in the handover recipe; if whisper is absent the recipe falls back to even-spacing (`worker/pipeline/captions.ts` idea). A server-provided SRT is an additive future option, not v1.

---

## Post-v1 Refinements & Roadmap (from live testing, 2026-07-03)

The v1 build shipped and a live UGC-ad run proved the **core works** (avatar rendered + reuploaded; graceful b-roll fallback worked). Two friction points surfaced — **b-roll** and the **local handover** — both of which were *cost-optimizations*, not product choices. These refinements capture the decisions from that session. Recommended sequence: **R6 → R1 → R3 → R2 → R5 → R4**.

### Fixes applied / open
- **Fixed:** dropped the `reel_ugc_requires_avatar` CHECK — it fought the insert-then-link flow (500 on every ugc_ad create). Migration + live table updated.
- **R6 — Background the b-roll generation (open, important).** B-roll keyframe gen (GPT Image ~45s each) + 429 retries runs **inline in `POST /api/reels`** → the request blocked **3.1 min**, past the browser/proxy timeout → apparent "500" even though the server succeeded. B-roll must be **kicked off async** (submit + let the poll/reupload crons drive completion) so the POST returns fast. This also removes the Vercel `maxDuration` timeout risk. *Effort: M.*

### R1 — Plan / ideation layer (idea → script → approve)
The biggest product gap: the flow assumes a finished script. Add a front-end planning step.
- **Input:** `product link (optional)` + one **adaptive** "idea or script" field.
- **Behavior:** thin idea → LLM writes the full UGC script (hook→proof→CTA), grounded in the product link + A47 brand context; full pasted script → used as-is (reuse Story Studio's `RICH_IDEA_CHARS` detection).
- **Review gate:** show the generated script + beat outline → user edits/approves → *then* Generate (a 1-liner must never silently spend credits).
- **Reuses:** rich-input detection (Story Studio), URL→brand research (`/market`), brand_kits/brand-rag, and the existing `deriveReelSpec` (runs on the approved script). *Effort: M.*

### R2 — Presenter engine choice (HeyGen default; Wan optional; NOT r2v/HappyHorse)
- **HeyGen Avatar IV stays the reliable default** for the talking head.
- **Optional cheaper engine:** **Wan 2.7-i2v + `driving_audio`** (or the dedicated **`wan2.2-s2v`** digital-human model) — audio-driven lip-sync from a portrait + the existing ElevenLabs VO WAV. Our `dashscope-video-provider.ts` already supports `audio_url`/`driving_audio`.
- **NOT `r2v`:** Wan i2v is the *only* Wan mode with audio-drive lip-sync; r2v preserves references but won't track the VO — wrong for a talking head.
- **NOT HappyHorse:** its "native audio" is *generated*, not lip-synced to a provided VO.
- Add via a `presenterEngine: 'heygen' | 'wan_audio'` config flag (no hardcoding); bill at the chosen engine's rate. *Effort: S–M.*

### R3 — B-roll reshape for real products (uploaded product image PRIMARY; link = bonus; AI = concept fallback)
Key model-boundary finding: **HeyGen animates a photo *talking* — it cannot show the presenter *using/holding* a product.** And AI video (Wan/Seedance/HappyHorse) **cannot faithfully render a specific real product** (logos/packaging drift).

**Product-link reality check (2026-07-03):** the `extractText` fetch is plain HTTP + OG/JSON-LD parse — it works for open pages but is **blocked (HTTP 403) on anti-bot brand sites** (tested live: whiskas.com.my → 403, 0 bytes). So a pasted product link is **best-effort, not reliable** for real products.
- **Primary path: user uploads the product image/footage directly.** This is reliable (no scraping), and the uploaded product image doubles as the **b-roll source** (product-in-use shots) *and* an on-screen product overlay. This is what a real-product UGC ad actually needs.
- **Bonus path:** when a product link *does* resolve, capture `og:image` + JSON-LD `Product` image as an optional pre-filled product image (best-effort, silently skipped when blocked).
- **Concept ad** (e.g. the 2.5hr reel): AI-generated b-roll (Seedance/Wan) is fine — abstractions, not products.
- So b-roll sources become: **uploaded product image/footage (primary) → product-link image (bonus) → AI-gen (concept fallback)**, chosen by intent. Supersedes "AI-generate all b-roll." *Effort: M (uploaded-b-roll path + `og:image` capture + source routing).*

### R4 — Avatar V max-fidelity digital-twin tier (v2+)
Add Avatar V as an opt-in premium source (recurring spokespeople), **not** a swap for the photo flow.
- **Twin creation (API-able):** `POST /v2/video_avatar` (`training_footage_url`, `video_consent_url`, `avatar_name`) — MP4 ≥2 min 720p+ + consent video → poll ~10–20 min → store in a new `digital_twins` table (reusable, up to 100 looks/slot).
- **Render:** `POST /v3/videos` `type:"avatar"` + twin `avatar_id` + `voice_id` + `engine:{type:"avatar_v"}` (+ `motion_prompt`); verify the look's `supported_api_engines` includes `avatar_v`.
- **Pricing:** Avatar V = same **~$4/min (20 cr/min)** as IV → the existing `2 cr/s` charge is already correct, **no change**. Twin creation is **slot-limited by plan** (1 Free / 5 Business) → **gate creation to staff/admin** (curate A47 spokesperson + top-client twins), don't charge per-twin.
- **Code:** new provider fns + `digital_twins` table + `avatar_source='digital_twin'` branch + video-upload path + a small twin-management UI. *Effort: L (the twin-onboarding lifecycle is the weight; rendering is a small extension).*

### R5 — Remove handover friction: one-click server render (optional, product-polish)
The local ffmpeg handover was a cost shortcut; it's UX friction ("copy a prompt, run a terminal"). For a client-facing product, replace it with a **server render** that produces the finished MP4 in one click (a worker/serverless ffmpeg step running the same recipe the handover emits). *Effort: M–L (introduces the server render cost/infra we deliberately avoided in v1).*
- **Direction decided 2026-07-06 (Ken): reuse the VPS-worker pattern, but on a NEW / dedicated VPS** — NOT the existing `a47-video-worker` box (`72.62.254.27:3100`). Stand up a separate reel-assembly worker (ffmpeg + the handover recipe) so reel rendering doesn't contend with the news-video pipeline. **Deferred behind R7** — R7 (brief ingestion) ships first; R5 is scoped after. This same assembly path is what unblocks Paper-Explainer (its §4), so lock the new-VPS contract before scoping paper-explainer's assembly.

### R7 — Structured-brief ingestion (paste a full production brief → honored plan → segment review)
**Scoped 2026-07-06 (decisions locked with Ken).** The R1 input field is single-purpose: it treats input as an *idea* (expand) or a *finished spoken script* (as-is / condense). But real users arrive with an **AI-generated production brief**, not a bare VO — e.g. the A47 "2.5 hours saved" brief: quoted VO lines + explicit **timecodes** + a `Text on Screen` table + per-segment `🎬 Direction` + `Music` mood + a post `Caption`/hashtags. Pasting that today (~4k chars) hits R1's **condense** branch, which squashes the *whole document* — stage directions, on-screen text, hashtags — into one ≤900-char blob read as spoken words. It destroys exactly the structure the user authored.

The good news: the brief maps almost 1:1 onto the existing `ReelSpec` (`captionText` ← quoted VO; `startSec/endSec` ← timecodes; `OverlayCard{kind,text,emphasisText}` ← `Text on Screen`; `brollShot.prompt` ← `Direction`/b-roll notes; music mood ← track pick). The gap is only the **input parsing** — there is no "this is a structured brief, extract its parts" path.

**Decisions locked (Ken, 2026-07-06):**
1. **Honor the brief exactly** (not "extract VO only + re-derive"). Use the author's explicit timecodes, on-screen text, and task breakdown to build segments/overlays **directly**, so the reel matches the brief they wrote. Higher parsing weight, higher fidelity.
2. **Add a segment-list review surface** (not fully automatic). After parsing, show the segmented plan (per segment: VO · overlay · shot · A/B · timing) so the user can tweak before spending credits — the one lightweight idea worth borrowing from Story Studio. **NOT a node canvas** — a reel is 5–6 linear segments, 45–60s; a graph is over-engineering.
3. **Sequence: after the R3 live retest.** Validate the shipped engine first; then write/implement R7.

**Behaviour:**
- **Detection.** A lightweight pre-classifier (heuristic + one cheap LLM pass) decides: is this a *structured brief* (has timecodes / a `Text on Screen` block / `Script` heading / direction markers) or plain idea/script? Plain input → unchanged R1 path. Structured brief → the R7 parse path.
- **Parse contract (one LLM pass → validated JSON, reuse the `deriveReelSpec` parser discipline):** extract
  - `spokenVO` per segment — the **quoted lines only** (never stage directions),
  - `segments[]` with `{ startSec, endSec }` from the timecodes (fallback: infer from VO length when a brief omits them),
  - `overlays[]` from `Text on Screen` (map to `OverlayKind` hook/stat/task/cta; pull the numeric/emphasis fragment into `emphasisText` for coral),
  - `brollShot.prompt` per b-roll segment from the `Direction`/editing notes (mapped onto the existing `shot-vocabulary` enums),
  - `musicMood` → nearest track in the closed catalog,
  - **explicitly IGNORE** the post `Caption`, hashtags, and `Platform Export Notes` (post-publish metadata, not the video).
- **Build path.** A new `buildSpecFromBrief()` constructs a **validated `ReelSpec` directly** from the parsed brief (same `assertTimeline` / `splitBroll` / A-B `assignKind` invariants as `deriveReelSpec`, so the downstream U5/U7 pipeline is untouched). When the brief lacks a piece (no timecodes, no overlays), fall through to `deriveReelSpec`'s inference for just that piece — never fail the whole parse on a partial brief.
- **Review gate.** Parsed `ReelSpec` → **segment-list review UI** (editable VO / overlay text / shot prompt / A-B toggle per row; totals + est. duration; validation errors surfaced inline) → approve → the existing `POST /api/reels` generate path. Credits are only spent after approval (extends R1's script-review gate to a plan-review gate).

**Reuses:** `ReelSpec` + all of `derive-reel-spec.ts`'s parsers/validators/`splitBroll`/`assignKind` (factor the shared bits out; don't fork), `shot-vocabulary`, `RICH_IDEA_CHARS` detection, the closed music catalog (`getTrackById`/`REEL_FORMATS`), R1's review-before-generate pattern, R3's `product_image_url` (a brief can still carry an uploaded product image for b-roll).

**Risks / open:** (a) the input field cap is **5000 chars** — a big brief can exceed it; R7 needs a larger cap or a "paste brief" affordance with its own limit. (b) The parser must be robust to *loose* brief formats (not every user writes timecodes) — the partial-fallback-to-inference rule above is load-bearing. (c) Keep the derive/brief paths behind ONE `buildSpec*` seam so U5/U7 never learn which produced the spec. *Effort: M–L (new pre-classifier + brief parser + shared-invariant refactor + segment-review UI; no new provider, no migration expected — `ReelSpec` is already `reel_spec jsonb`).*

### New format — Paper-Explainer (URL → Video) — PARKED, unstarted
**Folded into the roadmap 2026-07-06.** A *new `reel_format`* (`paper_explainer`), not a refinement of the existing two — paste a **news URL** → a finished 60-120s vertical explainer in A47's house style (vintage ink-engraving "Style A" + torn-paper collage "Style B", stepped ~10 fps stop-motion, no human faces). Scoped by a separate session (the FIN VID1 "video side") in two **now-committed** docs:
- **Handoff / full context:** `docs/plans/2026-07-03-001-feat-paper-explainer-url-to-video-HANDOFF.md` (gap analysis, architecture, invariants, and the *verbatim* creative contract — Style A/B preambles, cutsheet schema, 7-beat news-script formula, exact per-stage provider calls in its Appendix §10).
- **Companion plan:** `docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md`.

**Why it belongs on this roadmap:** it explicitly builds on the UGC Reel pipeline (~70% reuse — script→VO→GPT Image 2 keyframes→Seedance clips→9:16 assembly, plus credits/polling/reupload/RLS). Recommended integration is a new `reel_format:'paper_explainer'` through `submitReelGeneration()`, **not** a VPS-worker mode or a Story Studio archetype.

**Net-new work** (none built — `REEL_FORMATS` is still only `ugc_ad|faceless`, no `/api/reels/from-url`, zero style/cutsheet code): (a) a raw-URL fetch+extract front door, (b) the A47 creative contract — Style A/B art-direction lock + the richer cutsheet spec variant of `ReelSpec` + ffmpeg-native text cards + stepped 10 fps cadence, (c) assembly.

**Assembly decision RESOLVED (Ken, 2026-07-06): local handover for v1, same as UGC** — generate all assets server-side, emit a copy-paste stitch prompt for local ffmpeg (ffmpeg-native text cards, no PIL). Paper-explainer is **no longer blocked on R5**; the new-VPS server render (R5) becomes a later *optional* one-click upgrade for both formats. Full build plan (U1–U10, verified SQL, pre-build findings) is implementation-ready in `2026-07-03-002-...-plan.md`. Pre-build items before coding: (1) hand-run migration — **3 changes** (`reel_format` CHECK, `status` CHECK for `awaiting_review`, `source_url` col); (2) seed/remap the missing `fiona` voice row.

**Caveat:** the handoff predates R3/R7/R8, so a few of its file references are already slightly stale (e.g. it names `build-reel-handover.ts`; the live path is the `[id]/handover` route + `build-handover.ts`) — reconcile against current code before implementing. Also carries 5 open product-owner questions (handoff §9): assembly, per-user vs workspace scope, default voice, credit price, and a URL-suitability classifier.

### Where this is heading (product direction)
The refinements converge on a **cleaner product**: *product link + idea (or a full pasted brief) → approved plan → HeyGen presenter + uploaded product b-roll (or AI concept b-roll) → one-click finished branded reel.* The v1 build is the engine; R1/R3/R5/**R7** are what make it feel like a real tool rather than a pipeline. Recommended overall sequence now: **R6 → R1 → R3 → R2 → R7 → R5 → R4** (R7 slots after the b-roll/presenter refinements since it composes them, before the render-polish R5).

---

## Sources & Research

- Story Studio handover: `src/lib/story-studio/build-handover.ts`; `NarrationPanel`; shot/keyframe routing as prompt reference.
- Avatar Studio reuse: `src/lib/ai/avatar-submit.ts`, `src/app/api/ai-avatars/route.ts`, `src/lib/ai/ai-avatar-models.ts`, `src/app/api/cron/ai-avatar-reupload/route.ts`, `supabase/migrations/20260622_create_ai_avatar_generations.sql`.
- AI b-roll infra: existing AI image/video generation (`src/lib/ai/ai-video-providers.ts`, ai-image gen, `ai_video_generations`/`ai_image_generations`).
- HeyGen contract + engine: `docs/reference/heygen-avatar-iv-api.md`; API pricing ($4/min IV; IV & V both 20 cr/min); Avatar V digital-twin requirements.
- `ugc_ad` beat shape: `src/lib/ai/story-studio/prompts.ts:38`.
- Shot vocabulary: AFI Screen Education, *Storyboard Glossary of Common Film Shots* (2004, `~/Downloads/AFI+GUIDE.pdf`); [StudioBinder — Ultimate Guide to Camera Shots](https://www.studiobinder.com/blog/ultimate-guide-to-camera-shots/), [Shot Sizes](https://www.studiobinder.com/camera-shots/shot-size/).
- ffmpeg gotcha: `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`.
