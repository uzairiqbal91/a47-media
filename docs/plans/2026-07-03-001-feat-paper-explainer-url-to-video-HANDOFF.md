# HANDOFF — Paper-Explainer "URL → Video" Product

**Date:** 2026-07-03
**Author:** FIN VID1 pipeline session (the "video side")
**For:** the B2B platform session (this repo, `publisher-lens`)
**Status:** scoping / plan — no code written yet

---

## 0. TL;DR

Build a product where a user **pastes a news URL and gets back a finished vertical short-form video** in the A47 "paper-explainer" house style (vintage hand-drawn ink + torn-paper collage, stepped 10 fps stop-motion).

**You do NOT start from zero.** The **UGC Reel Generator** shipped here yesterday (`/dashboard/reels`, migration `20260703_create_ugc_reels.sql`) already implements ~70% of the exact chain: **script → voiceover → GPT Image 2 keyframes → Seedance clips → 9:16 assembly**, with credits, polling, reupload, and RLS all wired. This feature is a **new front door + a new style/spec variant on that existing pipeline**, not a new system.

The reference implementation of the *creative* pipeline (the part that makes it look like A47 paper-explainer rather than generic UGC) is a validated Python pipeline living outside this repo — see §6. Copy its prompts and stage logic; don't reinvent them.

**Read these first, in order:**
1. `docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md` (the pipeline you're extending)
2. `CLAUDE.md` + `CONCEPTS.md` (repo root — the invariants below come from here)
3. This doc
4. The FIN VID1 source pipeline in §6 (the creative contract you're porting)

---

## 1. What "paper-explainer" means (the deliverable)

A 60–120 s, 1080×1920 vertical explainer built from a news story, in **two locked art styles mixed per cut**:

- **Style A — ink-engraving:** vintage WSJ-hedcut pen-and-engraving on cream paper, cross-hatch/stipple, one flat ink-wash accent (blue = winner, green = gains, **red = losses only**). Used for **data / charts / numbers / single-object diagrams**.
- **Style B — vintage collage:** mid-century torn-paper halftone photo cut-outs, tape, grain, sepia + single red accent, 1960s magazine scrapbook. Used for **scenes / emotion / objects / headlines**.
- **text cards:** charcoal serif on the same cream paper plate (rhetorical hinges: "WAIT—", "the weird thing", "FOLLOW"), rendered in post — no AI image.

Motion is **one deliberate element-action per animated cut** (a coin pours, a wedge draws in, a crowd streams to a door — never a generic camera push), then **decimated to ~10 fps** for a stepped stop-motion cadence. Hard cuts between beats. **No human faces** anywhere (house style + Seedance rejects them).

Two reference videos prove the style (IBIT data-explainer, Daman×Boxing brand-metaphor). A representative Style-B frame is the "BILLIONS OUT / SELL-OFF / OUTFLOWS" torn-newsprint collage.

---

## 2. Headline gap analysis — what exists vs. what's net-new

| Stage | Exists in this repo? | Where | Net-new work |
|---|---|---|---|
| **URL → article text** | ~partial | `cheerio`/`puppeteer`/`youtube-transcript` installed; `src/lib/rag/extractors.ts`; `api/articles/[id]/extract` (works from a `news` row, not raw URL) | **Add** a raw-URL fetch+extract front door |
| **article → 7-beat script** | pattern exists | `callOpenRouter` + `src/lib/ai/reel/derive-reel-spec.ts`, `prompts.ts` | **Add** the A47 "news → 7-beat explainer script" prompt |
| **script → VO** | ✅ | `src/lib/ai/elevenlabs-tts.ts`, faceless reel path | reuse (ElevenLabs Fiona voice) |
| **VO → whisper beats** | ✅ (in older worker) | `worker/pipeline/whisper.ts` | reuse or add server-side whisper |
| **beats → cutsheet/spec** | ~partial (ReelSpec) | `derive-reel-spec.ts` produces a simpler A-roll/B-roll `ReelSpec` | **Adapt** to the richer paper-explainer cutsheet (tier/style/motion/EDL) |
| **spec → GPT Image 2 stills** | ✅ | `src/lib/story-studio/generate-image.ts` (GPT Image 2, 9:16) | **Add** Style A/B preambles as the art-direction lock |
| **stills → Seedance clips** | ✅ | `src/lib/ai/reel/generate-broll.ts` → `routeShot()` → `submitSeedance2Job` | reuse; **add** 10 fps stepped decimation |
| **text cards / Ken-Burns / overlays** | ✗ | — | **Port** from `assemble.py` (§6) |
| **final assembly → MP4** | ✗ (handover only) | `build-reel-handover.ts` emits a markdown ffmpeg recipe the user runs locally | **DECISION — see §4** |
| **credits / polling / reupload / RLS** | ✅ | `deduct_credits` RPC, `cron/poll-byteplus`, `cron/ai-video-reupload`, `ugc_reels` RLS | reuse verbatim |

**Bottom line:** the money stages (image gen, video gen, billing, job orchestration) are done. The net-new work is (a) the URL front door, (b) the A47 creative contract — style preambles + cutsheet + text cards + stepped cadence, and (c) the assembly decision in §4.

---

## 3. Recommended architecture

**Integrate as a new `reel_format` + creative variant on the Reels pipeline**, not a VPS-worker mode, not a story-studio archetype, not a standalone feature. Rationale: Reels already carries the exact provider chain, billing, and job model; you inherit all of it and only add the front door + style.

```
POST /api/reels/from-url   (NEW thin route)
  │  { url, workspace/publisher scope }
  ├─ 1. fetch + extract article        reuse src/lib/rag/extractors.ts (cheerio/puppeteer)
  ├─ 2. article → 7-beat script        callOpenRouter + NEW prompt (port generator §6)
  └─ 3. hand to submitReelGeneration()  EXISTING — src/lib/reel/submit-reel.ts
          with reel_format:'paper_explainer'
          ├─ derive spec (cutsheet variant)   ADAPT derive-reel-spec.ts
          ├─ VO (ElevenLabs faceless path)     reuse
          ├─ per-cut GPT Image 2 (Style A/B)   reuse generate-image.ts + NEW preambles
          ├─ per-hero Seedance i2v + 10fps      reuse generate-broll.ts + NEW decimation
          └─ status via existing poll/reupload crons
GET /api/reels/[id]            EXISTING poll
GET /api/reels/[id]/handover   EXISTING  ── OR ── NEW server render (see §4)
```

Everything under `submitReelGeneration()` — the `ugc_reels` row, `ai_video_generations` rows (`source:'ugc-reel'`), per-asset `deduct_credits`/`refund_credits`, CAS terminal transitions, the "ready = `status='completed' AND reupload_status='completed'`" invariant — **is reused unchanged.**

---

## 4. THE ONE REAL DECISION — assembly: handover vs. server render

This is the only architectural fork and it changes scope materially. **Resolve it with the product owner before building.**

> **RESOLVED 2026-07-06 (Ken): Option 3 — local handover for v1**, same model as UGC reels. Generate all assets server-side, emit a copy-paste stitch prompt the user runs locally with ffmpeg (text cards rendered **ffmpeg-native**, no PIL). Option 1 (VPS-worker render) is deferred to a **later optional one-click upgrade for both reel formats** — but on a NEW/dedicated VPS, not the existing `a47-video-worker` (roadmap R5). Paper-explainer is therefore **not blocked on R5.** The rest of this §4 is retained as the rationale for the eventual server-render upgrade.

- **Reels/Story-Studio today = client-side ffmpeg handover.** `build-reel-handover.ts` emits a markdown prompt the user runs locally (Vercel has no ffmpeg). Good enough for "here are your clips + a recipe," **not** for a one-click "paste URL → finished MP4" product.
- **The paper-explainer look REQUIRES server-side assembly** anyway: text cards, Ken-Burns on stills, on-screen-text overlays, 10 fps stepped decimation, and a gap-free EDL timed to whisper beats. That logic is `assemble.py` (§6) and must run somewhere with ffmpeg + PIL.

**Three options:**
1. **Route assembly to the existing VPS worker** (`worker/server.ts` — Express + ffmpeg + Remotion overlays already live, invoked via `VIDEO_WORKER_URL`/`VIDEO_WORKER_SECRET`). Port `assemble.py`'s cards/Ken-Burns/overlay/decimation into a new worker mode `paper-explainer`. **← recommended** — reuses real ffmpeg infra + the timing-orchestrator/whisper it already has.
2. **New small render service** (container with ffmpeg+PIL) the Next route calls. Clean isolation, most net-new infra.
3. **Keep handover** (ship clips + recipe). Fastest, but it's not the "finished video" product the brief asks for. Only if the product owner accepts a manual last step.

If (1) or (2): the finished MP4 lands in the `ai_videos` bucket and the `ugc_reels` row flips `ready` the same way avatar/broll rows do today.

---

## 5. Invariants you must honor (from CLAUDE.md / CONCEPTS.md)

Do not relitigate these — the system depends on them:

- **Ready = `status='completed' AND reupload_status='completed'`.** Provider CDN URLs expire in ~24 h; the reupload cron swaps to a permanent Supabase URL. Never surface a provider URL as final.
- **Per-asset credit charge/refund, idempotent on the row id.** `deduct_credits(..., p_dedupe_id = generation row id)`; `refund_credits(..., p_video_gen_id)`. Each keyframe and each clip charges/refunds itself so a partial failure only refunds the failed asset. Don't add a new billing model — reuse `calculateVideoCreditCost`.
- **Writes go through `createServiceClient()` (service role); reads through RLS `createClient()`.** `ugc_reels` and gen tables are SELECT-only for clients — never let the client set `status`/`spec`/`credit_cost`.
- **CAS terminal transitions** on status writes (compare-and-set), so webhook + poll-cron racing can't double-fire.
- **GPT Image 2 size param:** OpenRouter ignores OpenAI-native `size`; use `image_config: { aspect_ratio: '9:16', image_size: '2K' }`.
- **Seedance i2v rejects human faces** (`InputImageSensitiveContentDetected`) — enforce the faceless house rule at prompt time; fall back to T2V for people-focused beats.
- **`ugc_reels` and some migrations are applied by hand in the SQL editor, NOT via MCP `apply_migration`** — check the migration header before assuming.
- **Advisory locks** for long-running generate routes: `withAdvisoryLock(client, hashLockKey(scope), work)` (row-lease, not `pg_advisory_lock`).

---

## 6. The creative contract to port (source pipeline, outside this repo)

The validated paper-explainer pipeline lives on the KINGSTON drive (same machine):
`/Volumes/KINGSTON/A47 CONTENT VIDEOS/FIN VID1/automation/` (source repo) — but **do not depend on that drive being mounted.** Every prompt, schema, formula, and provider call you need is **inlined verbatim in the Appendix (§10)** below. The drive path is only a convenience mirror of the original.

Use these as the **reference implementation** — the prompts and stage logic are already tuned and validated on 2 videos:

| Source file | What to port | Target |
|---|---|---|
| `generator-prompt.md` | The Layer-2 "beats → cutsheet" LLM engine: the 5 rules (grouping, tier, A/B style, image_prompt, motion) + **the verbatim Style A / B / text_card preambles** | new spec-derivation prompt (adapt `derive-reel-spec.ts`) + the art-direction lock (like `BROLL_STYLE_DIRECTIVE`) |
| `cutsheet.schema.json` | The canonical per-cut contract: `{id, beat_refs, start_s, end_s, vo_text, tier(text\|static\|seedance), style(A\|B\|text), on_screen_text, image_prompt, motion_prompt, kenburns, reuse_still}`, gap-free EDL | the paper-explainer variant of `ReelSpec` |
| `gen_stills.py` | GPT Image 2 call: `model:'openai/gpt-5.4-image-2'`, `image_config:{aspect_ratio:'9:16',image_size:'2K'}`, preamble + image_prompt, resume-safe | already have `generate-image.ts` — just add preambles + per-cut loop |
| `animate.py` | Seedance 2.0 i2v: `model:'dreamina-seedance-2-0-260128'`, `ratio:'9:16'` **top-level** (not under parameters — silently ignored otherwise), `duration`, `generate_audio:false`; then **ffmpeg decimate to 10 fps** | reuse `generate-broll.ts`/`submitSeedance2Job`; add the fps=10 decimation step |
| `assemble.py` | The parts you don't have yet: **text cards** (PIL, charcoal serif on cream plate), **stepped Ken-Burns** on statics, **on-screen-text overlays** (post, not baked — baked text warps under Seedance), gap-free concat + VO mux at exact EDL timecodes | the server-render step chosen in §4 |
| `README.md` | The full end-to-end runbook + the provider gotchas already baked into the scripts | your integration test checklist |

**Style preambles (port verbatim — this is the look):**

- **A:** `[A47 PAPER STYLE] Hand-drawn editorial illustration, vintage ink pen-and-engraving on textured off-white cream paper, fine cross-hatching/stippling like a Wall Street Journal hedcut / old financial-print. Black ink linework with flat ink-wash accents: deep blue = neutral/winner, green = gains, red = losses. Visible paper grain, deckled edge. Single clear subject, clean composition, generous margins. NOT 3D, NOT neon, NOT glossy. 9:16 vertical.`
- **B:** `[VINTAGE COLLAGE STYLE] Mid-century surreal paper-collage on aged, slightly torn paper. Desaturated retro halftone photographic cut-outs mixed with cut-paper ink shapes, visible torn edges, bits of tape, grain, sepia tone with a single red accent for losses (green for gains, blue for the winner). Scrapbook / 1960s magazine-cutout aesthetic. NOT 3D, NOT neon, NOT glossy. Avoid clear human faces (hands/objects/cut-outs OK). 9:16 vertical.`

**Provider gotchas already solved in the source scripts (don't relearn):**
- Seedance host `ark.ap-southeast.bytepluses.com`; status **lowercase**; `content.video_url` is string-or-dict; `ratio` is **top-level**.
- GPT Image 2 via OpenRouter → tell it **no baked headlines / foreign text** on seedance cuts (they warp); put numbers/labels in `on_screen_text` for post overlay. Exception: a single big hero number/word that barely moves may be baked.
- Accent discipline: **one accent per cut** — red = losses/panic only, blue = winner only, green = gains.
- Seedance clip cap **≈ 6–9 per video** (cost/time); the 3–4 biggest story turns are the "hero" animated beats; everything else is static + Ken-Burns; rhetorical hinges are text cards.

---

## 7. Suggested phases (each shippable)

1. **URL front door** — `POST /api/reels/from-url`: fetch+extract (reuse `src/lib/rag/extractors.ts`) → article text. Verify: paste 3 test URLs, get clean text. *No spend yet.*
2. **News → 7-beat script** — new OpenRouter prompt (port `generator-prompt.md`'s framework + `../storytelling-frameworks.md`). Verify: script reads in A47 voice, 60–120 s at ~165 wpm.
3. **Style lock on existing image gen** — add A/B preambles to `generate-image.ts` path; render a 6-cut contact sheet behind a **human review gate** before any Seedance spend (mirror the source pipeline's gate). Verify: stills read as paper-explainer, no warped text, no faces.
4. **Cutsheet spec + Seedance + 10 fps** — adapt `derive-reel-spec.ts` to the cutsheet contract; wire hero cuts through Seedance + decimation. Verify: hero clips animate one element, stepped cadence.
5. **Assembly (per §4 decision)** — text cards + Ken-Burns + overlays + EDL mux → finished MP4 in `ai_videos`. Verify: gap-free, VO-synced, `ready` flips correctly.
6. **UI + credits surfacing** — "Paste a URL" mode in `ReelStudio.tsx`; show credit cost + the review gate. Verify: end-to-end from a fresh account, credits deduct/refund correctly.

---

## 8. Files to read in this repo (priority order)
`src/lib/reel/submit-reel.ts` · `src/lib/ai/reel/generate-broll.ts` · `src/lib/ai/reel/derive-reel-spec.ts` · `src/lib/ai/reel/prompts.ts` · `src/lib/story-studio/generate-image.ts` · `src/lib/story-studio/model-routing.ts` · `src/lib/ai/ai-video-providers.ts` · `src/lib/ai/ai-video-models.ts` · `src/lib/ai/ai-image-models.ts` · `src/lib/rag/extractors.ts` · `src/app/api/articles/[id]/extract/route.ts` · `src/app/api/cron/poll-byteplus/route.ts` · `src/app/api/cron/ai-video-reupload/route.ts` · `src/lib/credits/refund-video-credits.ts` · `supabase/migrations/20260703_create_ugc_reels.sql` · `worker/server.ts` (only if §4 → option 1)

---

## 9. Open questions for the product owner
1. **Assembly (§4):** finished server-rendered MP4 (recommended) or ship clips + handover recipe?
2. **Scope:** per-user (`publisher_id`, like Reels today) or workspace-scoped (`workspace_id`, like Clients/Compliance)? Threading differs.
3. **Voice:** lock ElevenLabs "Fiona" as the paper-explainer default, or expose the existing voice picker?
4. **Credit price** for a full URL→video (GPT Image 2 × ~15–25 cuts + Seedance × ~6–9 + TTS) — needs a `content-costs.ts` entry and a margin check.
5. **Suitability gate:** the source pipeline flagged that not every URL makes a good explainer (a numbers-free PR piece has no story). Add a Layer-0.5 classifier that scores a URL for numbers/conflict/stakes before spending? (Noted as the single biggest missing piece in the source pipeline.)

---

## 10. Appendix — inlined creative reference (drive-independent)

Everything below is copied verbatim from the source pipeline so this doc is fully portable. Four parts: **A** the beats→cutsheet LLM engine (the core creative prompt), **B** the cutsheet JSON schema (the contract), **C** the 7-beat script formula (the script-writing prompt), **D** the exact provider API calls each stage makes.

### 10.A — Layer-2 generator prompt (`generator-prompt.md`, verbatim)

> **Role:** You convert a finance/business news script + its measured voiceover into a `cutsheet.json` (see schema in §10.B) for the A47 **paper-explainer** archetype. You decide, per beat: how beats group into cuts, the production tier, the A/B style, the image subject prompt, and the motion. You output **only** valid JSON conforming to the schema. This is the creative core; Layer-1 (deterministic) consumes your output to generate stills, animate, assemble to the VO, and export. Garbage in → garbage video, so apply the rules precisely.
>
> **Inputs you receive**
> 1. `script` — the final narration text (already written to the 7-beat formula in §10.C; do not rewrite it).
> 2. `beats` — measured topic-beat breakdown from Whisper word-alignment. Array of `{n, start_s, end_s, vo_text, topic}`. Times are REAL — never invent or shift them.
> 3. `vo_file`, `total_duration_s`, `canvas` — passthrough into `video`.
>
> **The 5 rules**
>
> **Rule 1 — Beats → cuts (grouping)**
> - Start from the beats in order. Each cut covers one or more contiguous beats and inherits `start_s` from its first beat and `end_s` from its last (or the next cut's start, to stay gap-free).
> - Collapse sub-~1.2s beats (connectors like "And somehow,", "Here's the thing.", "But,") into a neighbor OR promote to a fast **text** cut if it's a rhetorical hinge worth a beat of its own (WAIT—, BUT—, DISASTER?).
> - Merge adjacent beats that share one visual idea (e.g. "in a single session" + "lost $445M" = one −$445M cut).
> - Cover 0 → total_duration_s with **no gaps and no overlaps**. Final cut ends at total_duration_s.
>
> **Rule 2 — Tier (cheapest sufficient wins)**
> - `text` — a rhetorical/punctuation hinge with no concrete subject, best shown as a stamped word: "here's the thing", "WAIT—", "BUT—", "DISASTER?", "the weird thing", a struck-through wrong-question, "FOLLOW". Charcoal serif on the paper plate, built in post — no AI image.
> - `seedance` — the drawing must **physically change** to sell the story: a pour/drain, a reversal/U-turn, a chart/donut building, money flowing, a crowd moving, an aftermath reveal. **Cap ≈ 6–9 per video** (cost + time). The 3–4 biggest story turns are always seedance ("hero") beats.
> - `static` — everything else: a clear single subject shown on the page. AI still + stepped Ken-Burns. This is the default.
>
> **Rule 3 — Style A vs B**
> - `A` (ink-engraving) → *data, charts, numbers, icons, single-object diagrams, equations, anything that must read cleanly.* (e.g. −$445M, the donut, the #1 bars, the $60k line, the wallet icon, the U-turn arrow.)
> - `B` (vintage collage) → *scenes, emotion, objects-in-the-world, media/headlines, "life" and texture.* (e.g. money pouring in, market-nerves, the IBIT monolith, screaming headlines, the opening hook.)
> - `text` tier → style `text`.
> - Aim for a base of A with ~25–40% B sprinkled for variety; never two B collages back-to-back unless intentional.
>
> **Rule 4 — image_prompt (subject line only; preamble auto-prepended)**
> - Write ONE vivid subject line describing what's drawn/pasted on the page. Do NOT repeat the style preamble (Layer-1 prepends it).
> - Hard constraints: **No human faces** (Seedance rejects them, and the house style is faceless) — hands, silhouettes, cut-outs, objects, data-viz only. **Avoid baked text** that will animate — put numbers/labels in `on_screen_text` for post overlay. EXCEPTION: a single big hero number/word that barely moves (e.g. "73%", "#1", "−$445M") may be baked since its cut holds steady. **Accent discipline:** red = losses/panic only; blue = the winner only; green = gains. One accent per cut.
>
> **Rule 5 — motion_prompt (seedance only) + kenburns (static only)**
> - motion_prompt: one deliberate **element-action** (coin tips & pours, wedge draws in, bar grows past rival, crowd streams to a door, dust settles & figure revealed) — NOT a generic camera push. < 50 words. End with `"paper texture stable, no warping."`
> - kenburns (static cuts): `in` = tension/reveal push, `out` = big-picture pull, `drift` = scanning a list/scene. Keep 3–7%.
>
> **Style preambles (emit verbatim into `style_preambles`)**
> - **A:** `[A47 PAPER STYLE] Hand-drawn editorial illustration, vintage ink pen-and-engraving on textured off-white cream paper, fine cross-hatching/stippling like a Wall Street Journal hedcut / old financial-print. Black ink linework with flat ink-wash accents: deep blue = neutral/winner, green = gains, red = losses. Visible paper grain, deckled edge. Single clear subject, clean composition, generous margins. NOT 3D, NOT neon, NOT glossy. 9:16 vertical.`
> - **B:** `[VINTAGE COLLAGE STYLE] Mid-century surreal paper-collage on aged, slightly torn paper. Desaturated retro halftone photographic cut-outs mixed with cut-paper ink shapes, visible torn edges, bits of tape, grain, sepia tone with a single red accent for losses (green for gains, blue for the winner). Scrapbook / 1960s magazine-cutout aesthetic. NOT 3D, NOT neon, NOT glossy. Avoid clear human faces (hands/objects/cut-outs OK). 9:16 vertical.`
> - **text_card:** `Charcoal #222 serif (Georgia/Times) headline, centered, generous negative space, on the same cream paper plate used across the video. Red #C0392B only for loss/strike words. Built in post (no AI image).`
>
> **Output**
> - Emit ONLY the cutsheet JSON. No prose.
> - Validate against the schema before returning: gap-free times, tier↔style consistency, seedance cap, `motion_prompt` present iff seedance, `image_prompt` null iff text.
> - Self-check the 3–4 hero (biggest-turn) beats are seedance and the accent discipline holds.
>
> **Worked micro-example (one cut).** Input beat: `{n:17, start_s:39.9, end_s:42.9, vo_text:"these funds lost 445 million dollars.", topic:"−$445M"}` (preceded by 1.5s connector beat 16 "in a single trading session,"). Output cut:
> ```json
> {"id":"cut-10","beat_refs":[16,17],"start_s":37.8,"end_s":44.0,"vo_text":"In a single trading session, these funds lost 445 million dollars.","tier":"static","style":"A","on_screen_text":"−$445M","image_prompt":"a bold hand-lettered figure '-$445M' in heavy ink, hand-circled with a scribbled ring and underline, a small downward arrow beside it; single number centered on cream paper","motion_prompt":null,"kenburns":"in","reuse_still":null,"notes":"number baked (cut holds steady)"}
> ```

### 10.B — Cutsheet JSON schema (`cutsheet.schema.json`, verbatim)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "A47 Paper-Explainer Cut-Sheet",
  "description": "Canonical single-source-of-truth contract between Layer-2 (LLM generator: script+aligned VO -> this) and Layer-1 (deterministic pipeline: this -> stills -> gate -> clips -> assembly -> export). The EDL is derived from cuts[].start_s/end_s (gap-free, ordered).",
  "type": "object",
  "required": ["video", "style_preambles", "cuts"],
  "additionalProperties": false,
  "properties": {
    "video": {
      "type": "object",
      "required": ["title", "slug", "vo_file", "total_duration_s", "fps", "canvas", "archetype"],
      "additionalProperties": true,
      "properties": {
        "title": {"type": "string"},
        "slug": {"type": "string", "description": "kebab-case id, e.g. ibit-bitcoin-etf"},
        "vo_file": {"type": "string", "description": "path to the rendered ElevenLabs VO this is timed to"},
        "total_duration_s": {"type": "number"},
        "fps": {"type": "integer", "description": "timeline fps; stepped cadence is separate", "default": 30},
        "cadence_fps": {"type": "integer", "description": "stepped stop-motion fps applied to every clip in post", "default": 10},
        "canvas": {"type": "object", "required": ["w", "h"], "properties": {"w": {"type": "integer"}, "h": {"type": "integer"}}},
        "archetype": {"type": "string", "enum": ["paper-explainer"]},
        "accent_rules": {"type": "string", "default": "red=losses/panic ONLY; blue=the winner ONLY; green=gains; one accent per emotion. Never mix."}
      }
    },
    "style_preambles": {
      "type": "object",
      "required": ["A", "B", "text_card"],
      "description": "Verbatim prompt blocks prepended to each cut's image_prompt by style.",
      "properties": {
        "A": {"type": "string", "description": "INK-ENGRAVING (WSJ-hedcut pen on cream paper)"},
        "B": {"type": "string", "description": "VINTAGE COLLAGE (halftone cut-outs + torn taped paper, sepia + accent)"},
        "text_card": {"type": "string", "description": "charcoal serif on cream paper plate, rendered in post (no AI image)"}
      }
    },
    "cuts": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "required": ["id", "beat_refs", "start_s", "end_s", "vo_text", "tier", "style"],
        "additionalProperties": false,
        "properties": {
          "id": {"type": "string", "description": "cut-NN, stable ordinal in spoken order"},
          "beat_refs": {"type": "array", "items": {"type": "integer"}, "description": "which measured narration beats this cut covers"},
          "start_s": {"type": "number"},
          "end_s": {"type": "number"},
          "vo_text": {"type": "string", "description": "the spoken line(s) under this cut"},
          "tier": {"type": "string", "enum": ["text", "static", "seedance"], "description": "text=kinetic type card (no AI image); static=AI still + stepped Ken-Burns; seedance=AI still + I2V motion"},
          "style": {"type": "string", "enum": ["A", "B", "text"], "description": "A=engraving, B=collage, text=type card"},
          "on_screen_text": {"type": ["string", "null"], "description": "overlay/baked word(s); prefer overlaying in post (baked text warps under Seedance). null if none."},
          "image_prompt": {"type": ["string", "null"], "description": "subject line only; the style preamble is prepended at gen time. null when tier=text."},
          "motion_prompt": {"type": ["string", "null"], "description": "element-action motion for Seedance I2V, <50 words, ends 'paper texture stable, no warping'. null unless tier=seedance."},
          "kenburns": {"type": ["string", "null"], "enum": ["in", "out", "drift", "none", null], "description": "stepped Ken-Burns move for static tier."},
          "reuse_still": {"type": ["string", "null"], "description": "id of another cut whose still to reuse. null if it has its own still."},
          "notes": {"type": ["string", "null"]}
        }
      }
    }
  }
}
```

### 10.C — The 7-beat master script formula (`storytelling-frameworks.md` §2–5, verbatim)

The script that feeds §10.A must be written to this formula (SCQA skeleton + PAS engine + Curiosity-Gap hook + Story-Spine causality + SUCCESs checklist). `[BRACKETS]` = variables the URL→script step fills.

**Universal grammar every beat must serve** (`GAP → ESCALATION → RESOLUTION`): contrast (before/after), disruption/inciting incident, stakes escalation, information withholding (open a loop), one core insight (not seven facts), emotional identification, causal chain ("because of that", not "and then"), full-circle callback (the close answers the open).

| Beat | Time | Mechanism | What it does | Template |
|------|------|-----------|--------------|----------|
| **1. Hook** | 0–3s | Curiosity gap + pattern interrupt | Stop scroll, open a loop, **don't name the company yet** | "The `[EVERYDAY_THING]` you use every day depends on a company you've never heard of." |
| **2. World Before** | 4–12s | SCQA Situation + "What Is" | The broken/expensive status quo, made concrete | "`[INDUSTRY]` had a problem: `[PAIN]`, and `[SCALE/COST]`." |
| **3. Origin / Inciting insight** | 13–25s | SCQA Complication + Catalyst | **Name the company.** The "but one day" moment | "Then `[FOUNDER]` `[DID X]` — `[CORE INNOVATION]`." |
| **4. Agitation / Stakes** | 26–45s | PAS Agitate + "All Is Lost" | Raise tension: near-failure, scale of enemy, hidden complexity. **Never skip.** | "But `[OBSTACLE / DAVID-VS-GOLIATH / FAILURE RISK]`." |
| **5. Turn / Breakthrough** | 46–65s | SCQA Answer + "Until finally" | The single decision that changed everything + immediate result | "So they `[KEY MOVE]`, and `[RESULT within TIME]`." |
| **6. Scale reveal / Payoff** | 66–85s | "What Could Be" + Concrete | **Close the Beat-1 loop.** Full scale + a comparison the viewer knows | "Today, `[COMPANY]` is `[HERO NUMBER]` — `[COMPARISON]`." |
| **7. Reframe / CTA** | 86–90s | AIDA Action | One-line new lens on the world + optional follow | "Next time you `[ACTION]`, remember `[REFRAME]`." |

**60s compression:** merge beats 2+3 and 5+6; keep 1, 4, 7. Beat 4 (agitation) is the *last* thing to cut.

**SUCCESs revision checklist (run after drafting):** Simple (one memorable core idea?) · Unexpected (do beats 1 & 4 violate expectations?) · Concrete (≥2 specific numbers/comparisons?) · Credible (≥1 verifiable fact — *this is where a fact-check layer plugs in*) · Emotional (does beat 4 create real tension/empathy?) · Stories (narrative arc, not a listicle?).

**Template variety (reskin by swapping which beat carries the weight):** *Hidden Giant* (unknown company, big role — weight on beats 1 & 6) · *Underdog/Origin* (humble start → empire — beats 3 & 4) · *How X Actually Makes Money* (counterintuitive model — beats 5 & 7) · *Rise & Fall* (invert beat 6 to a collapse; reframe in 7) · *David vs Goliath* (weight entirely on beat 4).

### 10.D — Exact provider calls per stage (from the Layer-1 scripts)

**Stills — GPT Image 2 (OpenRouter)** — one call per non-text cut, `prompt = style_preamble[cut.style] + " " + cut.image_prompt`:
```
POST https://openrouter.ai/api/v1/chat/completions
Headers: Authorization: Bearer $OPENROUTER_API_KEY · HTTP-Referer: https://a47.media · X-Title: A47
Body: {
  "model": "openai/gpt-5.4-image-2",
  "messages": [{"role":"user","content":"<preamble + ' ' + image_prompt>"}],
  "modalities": ["image","text"],
  "image_config": {"aspect_ratio":"9:16","image_size":"2K"}
}
Response: choices[0].message.images[0].image_url.url   # data: URI, base64 → decode to PNG
# resume-safe (skip cuts whose still exists); 3 parallel workers, 2 retries.
```

**Animate — Seedance 2.0 I2V (BytePlus), seedance-tier cuts only:**
```
# 1) Upload the still to Supabase storage → PUBLIC url. NOTE: new sb_secret_* keys need the key in
#    BOTH  Authorization: Bearer <key>  AND  apikey: <key>  headers (else "Invalid Compact JWS").
POST {SUPABASE_URL}/storage/v1/object/{bucket}/{slug}/{cut_id}.png   (x-upsert: true)

# 2) Submit the I2V task. ratio is a TOP-LEVEL field (nesting under parameters is silently ignored).
POST https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks
Headers: Authorization: Bearer $BYTEPLUS_API_KEY
Body: {
  "model": "dreamina-seedance-2-0-260128",
  "content": [{"type":"image_url","image_url":{"url":"<public still url>"}},
              {"type":"text","text":"<cut.motion_prompt>"}],
  "ratio": "9:16", "resolution": "720p", "duration": <int seconds>, "generate_audio": false
}
Response: {"id": "<task_id>"}

# 3) Poll GET .../tasks/{task_id} until status=="succeeded" (status is LOWERCASE).
#    Video URL: content.video_url  — may be a string OR a {url:...} dict; handle both.

# 4) Decimate to the stepped-cadence look:  ffmpeg -i clip.mp4 -vf "fps=<cadence_fps=10>" out_10fps.mp4
# Seedance i2v rejects human faces → InputImageSensitiveContentDetected; keep prompts faceless.
```

**Assemble — ffmpeg + PIL (the net-new server-render step, per §4):** per cut, emit a segment at its exact EDL duration (`end_s − start_s`): seedance clip as-is / static still with a 3–7% Ken-Burns zoom (`in`/`out`/`drift`) / **text card** = PIL charcoal `#222` Georgia-Bold headline (red `#C0392B` for loss/strike words) centered on the shared cream paper plate. Overlay `on_screen_text` in post (never baked) at ~0.80×H. Concat all segments gap-free (hard cuts) and mux the ElevenLabs VO. Canvas 1080×1920, timeline fps 30, clip cadence 10. (Full logic: `assemble.py` in the source repo.)
