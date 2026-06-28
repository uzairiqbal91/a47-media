# A47 Media

*Last Updated: May 24, 2026*

The **agentic newsroom for digital publishers**. A47 runs a publisher's content operation on a team of six AI agents — source to verified, on-brand, multi-format story (video, audio, text, graphic) at $0.20 each, in the masthead's voice via the "House Lens" brand-voice system, with no editors in the loop.

**Stack**: Next.js 16 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Reference docs**: [Design System](DESIGN.md) | [Architecture & File Paths](docs/ARCHITECTURE.md) | [Workspace Model](docs/WORKSPACE-MODEL.md) | [Agent Architecture](docs/AGENT-ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [AI Videos](docs/AI-VIDEOS.md) | [Social Posting](docs/SOCIAL-POSTING.md) | [History](docs/HISTORY.md)

> **Solutions:** [`docs/solutions/`](docs/solutions/) — past problem writeups by category (build, runtime, integration, security, ui, perf, best-practices, etc.) with YAML frontmatter (`tags`, `components`, `related_features`). Relevant when implementing or debugging in documented areas — grep by component path or tag to find prior fixes.

> **Vocabulary**: [`CONCEPTS.md`](CONCEPTS.md) — shared domain glossary (entities, named processes, status concepts). Relevant when orienting to the codebase or discussing domain concepts.

> **Coding posture**: Follow [karpathy-guidelines](https://github.com/forrestchang/andrej-karpathy-skills) — think before coding, simplicity first, surgical changes, goal-driven execution.

## Quick Start

```bash
npm run dev      # Dev server on :3000 — uses --webpack + 8GB heap (Turbopack OOMs on Figma/Konva deps)
npm run build    # `prebuild` fetches manifest from GitHub first
```

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates`, `/dashboard/video-templates`, `/dashboard/library`, `/dashboard/ai-videos`, `/dashboard/ai-images`, `/dashboard/brand-rag`, `/dashboard/handbook`, `/mission-control`, `/w/[workspaceId]`, `/(marketing)`

**Default signup credits**: 30 (`src/lib/credits/constants.ts`).

---

## Critical Gotchas

### Database
- **Table naming**: 7+ "templates" tables exist. NEVER name a table just `*_templates` — use a domain prefix (`video_`, `figma_`, `podcast_`).
- **publishers**: Query with `.eq('id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)` and handle PGRST116 — `.single()` without filter causes 406.
- **Privacy filter for articles**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)`.
- **Social posting status**: DO NOT read/write `content_outputs.{youtube,tiktok,facebook}_*` columns (dropped 2026-03-12). Source of truth is `content_output_posts`.
- **LinkedIn OAuth — no PKCE with client_secret**: LinkedIn rejects `client_secret` + `code_verifier` together with a misleading auth error. Stay confidential-client only — do NOT re-add PKCE "for defense-in-depth."
- **Workspace ownership — two models coexist**: Original workspaces (auto-created on signup, agent-owned content) are **single-owner** (`created_by = auth.uid()`) — use `createWorkspaceScopedClient(workspaceId, userId)`. **Clients-section workspaces** (PR #222, May 2026) follow a **cross-staff visibility** model: every `publishers.is_staff = true` user sees every client workspace. Use `createStaffWorkspaceSession(workspaceId, staffUserId)` from `src/lib/workspace/staff-workspace-client.ts` and check `is_staff(auth.uid())` in any new RLS policies on Clients-section tables. Never collapse the two — agent tool executors still need the single-owner client even for staff-visible workspaces.
- **Clients section RPCs**: `SECURITY DEFINER` functions that mutate Master Lens / editorial-guideline state (`promote_master_to_definitive`, `replace_current_editorial_guideline_version`, `try_acquire_api_lease`, `release_api_lease`) MUST `REVOKE EXECUTE … FROM authenticated, PUBLIC` and `GRANT … TO service_role` only. The function bodies take `p_user_id`/`p_scope` as parameters, so an open `authenticated` grant lets any signed-in user forge audit attribution (sec-new-01). See `docs/WORKSPACE-MODEL.md`.
- **Advisory locks — row-lease, not pg_advisory_lock**: Long-running generate routes use `withAdvisoryLock(client, hashLockKey(scope), work)` from `src/lib/api/advisory-lock.ts`. The underlying primitive is a row-level lease on `api_lease_locks` (PostgREST-pool-safe), NOT `pg_advisory_lock` (session-scoped, leaks under PgBouncer). 360s TTL auto-recovers from worker crashes. Do NOT re-add session-scoped advisory locks even "for low-cost serialization" — the original implementation in `20260512_create_advisory_lock_rpcs.sql` leaked locks until backend recycle.
- **Agent chat**: Max 3 concurrent tasks per workspace, 10K char message, 15 loop iterations.
- **Cursor pagination**: Validate cursor as ISO timestamp + UUID before interpolating into PostgREST filters (injection risk).
- **`.in()` URL limit**: Use `queryInChunks()` (batch 50 IDs) for large ID sets.
- **`listUsers()` at scale**: Breaks beyond ~800 users (pagination bug). Use SQL Editor (`SELECT FROM auth.users`) for bulk queries.
- **`credits` Realtime privacy**: Table is in `supabase_realtime` — every column on UPDATE ships to the owning browser. Do NOT add sensitive columns (`stripe_customer_id`, `admin_note`, `fraud_flag`) without first dropping the table from the publication. See [ARCHITECTURE.md](docs/ARCHITECTURE.md#realtime-publication-on-credits).
- **RLS bypass**: `createServiceClient()` from `src/lib/supabase/server.ts`.

### TypeScript
- Use `Array.from(new Set())` instead of `[...new Set()]`.
- `design-ref/` excluded — Figma reference code only.

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` — no direct provider SDKs.
- **Grok search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix required).
- **JSON extraction**: `parseAIResponse()` has fallback regex for `{...}` / `[...]`.
- **Carousel maxTokens**: Must be 8192+ — at 4096, JSON truncation causes silent data loss via `jsonrepair`.
- **Text limits**: Server-side enforcement via `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts`.
- **OpenRouter 200-status errors**: Wraps upstream errors (429/502) in HTTP 200 with `{"error": {...}}`. Check `data.error` before `choices`.

### n8n Webhooks
- **Awaited fetch**: `/api/webhook/n8n-images` must `await` the n8n response — Vercel kills the function before n8n hears back otherwise.
- **Callback arrays**: `imageUrls` and `sourceImageUrls` MUST be JSON arrays, not comma-joined strings.
- **`sourceImageUrls`**: Must include `/public/` segment. Do NOT inject `news.image_scrape_url` (external URLs unreachable from VPS).

### AI Videos (safety-critical only — full details in [AI-VIDEOS.md](docs/AI-VIDEOS.md))
- **Lightbox URL pinning**: `VideoLightbox` pins `video_url` per `video.id` so background reupload URL swaps do not restart playback, but arrow navigation MUST reset the pinned media when the selected ID changes. Keep the `<video>` keyed by `video.id`; otherwise prompts/metadata advance while the media stays stale.
- **Seedance poll path**: `data.content.video_url` (NOT `data.output.video_url`).
- **SSRF + CSP for new providers**: Update THREE places — SSRF allowlist in `ai-video-providers.ts`, `media-src`, AND `connect-src` in `next.config.js`. Missing any one fails silently.
- **Frame URL validation**: `isValidFrameUrl()` accepts user-scoped Supabase uploads OR BytePlus CDN — excludes other Supabase paths to prevent cross-user access.
- **DB model CHECK constraint**: Adding a new model requires a migration AND running the SQL on Supabase or inserts 500.
- **Config-driven model flags**: `buildWanInput`, `VideoGeneratorForm`, AND `route.ts` (ratio + audio gating) use config flags (`requiresImage`, `requiresReferences`, `supportsAudio`, `provider`) — NEVER hardcode model ID strings. See `docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md`.
- **HappyHorse 1.0 (Apr 2026)**: `happyhorse-1.0-t2v`, `happyhorse-1.0-i2v`, `happyhorse-1.0-r2v`. Same DashScope endpoint + `DASHSCOPE_API_KEY` as Wan 2.7. No `promptExtend`.
- **Prompt enhancement gating**: Never combine our Claude enhance with DashScope `prompt_extend` (default false) — causes double enhancement.
- **Credit billing**: Upfront `deduct_credits` RPC → refund on failure. 1 credit/s (720p), 2 credits/s (1080p) all models.
- **Idempotency**: Webhook + polling use CAS `processing → downloading` to claim the row.
- **Rebase verification**: After rebasing on upstream/main, run `grep -c` checks on critical patterns in `enhance-prompt/route.ts` and `load-seedance-guide.ts` — upstream PRs can silently revert changes.
- **Enhance-prompt re-enhance loop + char cap**: enhancing always enhances from the ORIGINAL (stored `originalPrompt`/`lastEnhanced` in `VideoGeneratorForm.tsx`), never re-enhancing an already-enhanced prompt (which drifted/bloated on each press); an Undo button restores the pre-enhance text. The route's char limit is **model-aware** (was hardcoded 2000) and the input is condensed before the model call so long prompts don't blow the cap.

### AI Avatars / Avatar Studio (`/dashboard/ai-avatars`, branch `feat/heygen-avatar-studio`)
> Script → 9:16 talking-avatar video via HeyGen, voiced by ElevenLabs. Plan: `docs/plans/2026-06-22-feat-heygen-avatar-studio-plan.md`.
- **Three avatar sources, two render engines**: `preset` → HeyGen v2 stock avatar (`/v2/video/generate`, `avatar_id`, dimension 1080x1920) = native full-bleed vertical; `generated` (GPT Image 2 9:16 portrait) and `upload` (user photo) → HeyGen **Avatar IV** (v3 `/v3/videos`, `type:image`, `aspect_ratio:'9:16'`). The submit route branches `preset` vs everything-else; generated + upload share the Avatar IV path.
- **Avatar IV pads a non-9:16 source, it does NOT crop/zoom to fill**: a square/odd-ratio source renders as a centered square inside the correct 1080x1920 frame ("square avatar"). User uploads MUST be normalized to true 9:16 BEFORE submit — `compressToJpeg()` in `src/lib/ai/image-compress.ts` center-crops (cover) client-side. Generated is already 9:16 (GPT Image 2); preset uses no source image. See `docs/solutions/integration-issues/heygen-avatar-iv-uploaded-photo-square-non-9-16-source-padding.md`.
- **Consent is OUR attestation, not a HeyGen field**: `consent_given_at` is required by DB CHECK only for `avatar_source='upload'` (real faces); it is stored locally and **never sent to HeyGen** (the v3 body has no consent field). Generated/preset faces need no consent.
- **Source-image storage**: portraits → `ai_avatars/{uid}/portraits/`, uploads → `ai_avatars/{uid}/uploads/`. The maintenance cron (`/api/cron/ai-avatar-reupload`, every 60s) drives completion for closed tabs, reuploads the HeyGen CDN video (≈7-day expiry) to Supabase, and GCs orphaned source images in BOTH folders (>24h, unreferenced).
- **Credits**: use `refundAvatarCredits` (NOT `refund_credits` — that RPC hardcodes `ai_video_generations` and FKs `related_run_id` to `runs`). deduct/refund pass NO `related_run_id`; deduct idempotency via `p_dedupe_id` = the row id.
- **HeyGen quirks** (verified contract: `docs/reference/heygen-avatar-iv-api.md`): poll the universal `/v1/video_status.get` for both v2 and v3; WAV upload needs `Content-Type: audio/x-wav` (not `audio/wav`); v3 image `asset_id` = the upload's `data.id`; HeyGen `duration` is a float → `Math.round` before writing INTEGER `final_duration_sec`.
- **ElevenLabs `output_format` MUST be a query param** — passing it in the body is ignored and yields MP3 mis-wrapped as PCM (garbled audio).
- **New table is SELECT-only RLS for clients**; all writes go through the service-role client.

### A47 Internal Downloadable Templates (Apr–May 2026)
- **Dynamic pipeline flags**: Pipeline options (B-roll, mode, lipsync, speed, toggles) are rendered dynamically from `pipelineFlags` array in manifest — NOT hardcoded in `VideoCommandBuilder.tsx`. Adding a new flag = edit `manifest.json` only, zero website code changes. Five types supported: `select` (pill buttons), `slider` (Radix Slider), `toggle` (Switch), `number` (number input — `default: null` means auto, flag omitted when empty), `text` (single-line text input — empty/whitespace omits the flag, value is shell-escaped + quoted). Unknown types fail the CI prebuild (loud) so the website stays in sync with the manifest contract.
- **Visibility predicates**: `showWhen` and `hideWhen` (both `{ key, equals }`) gate flags. Hidden flags are also excluded from the emitted command, not just the UI — `--video-model`/`--image-model` disappear when `--broll=none` (PR #218).
- **Flag tooltips**: Every pipelineFlag accepts a `description` string that renders as a Tailwind group-hover tooltip on the label (no extra deps).
- **`number` flag constraints**: `min`, `max`, and `step` should be ≥ `1e-6` to avoid JS scientific-notation in emitted commands (e.g., `1e-7` would render as `--flag 1e-7`, which most CLI parsers reject).
- **VideoCommandBuilder**: Unified `flagState` replaces individual state vars. Shared helpers (`buildUrlParts`, `buildPresenterVoiceParts`, `buildPipelineFlagParts`) used by BOTH main command and resume command — resume includes all pipeline flags. Toggle flags emit flag-only (`--no-review`), select/slider/number emit flag + value (`--speed 1.0`).
- **Current pipelineFlags** (weekly-replay has 11, daily-highlight has 9): `--broll` (select), `--mode` (select), `--lipsync-resolution` (select, weekly-replay only), `--speed` (slider 0.5-2.0), `--no-review` (toggle), `--no-premiere` (toggle, weekly-replay only), plus `--video-model`/`--image-model` gated by `hideWhen`.
- **Adding a new pipeline flag**: Edit `manifest.json` `pipelineFlags` array in plugin repo → push → Vercel redeploy → new option appears. See `docs/solutions/integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md`.
- **Slider component**: `src/components/ui/slider.tsx` (shadcn/Radix).
- **Special-cased options**: Presenter, Voice, FromScript keep their own `supports*` booleans (custom UI too complex for generic schema).
- **VoiceSelector hydration**: outer click target is `<div role="button">`, NOT `<button>`. Nesting `<button>` inside `<button>` (favorite icon inside row) is invalid HTML and crashes hydration in Next.js 16 (PR #218).
- **Text-prompt mode**: Manifest inputs of `type: 'text-prompt'` (e.g. `film` template) cause `VideoCommandBuilder` to render a `<Textarea>` instead of URL inputs; the trimmed prompt becomes the positional command argument. Text-prompt inputs are always required (must have ≥1 character, or `minLength` if set) — the manifest `required` field has been removed (YAGNI). Newlines are collapsed to spaces during escape.

### Video Template Handbook (Apr 29, 2026)
- **Route**: `/dashboard/handbook` — auth-gated (inside dashboard layout, middleware protects it).
- **Two tabs**: "Usage Guide" (`VIDEO_SKILL_USAGE_GUIDE.md`) + "Onboarding Handbook" (`VIDEO_EDITOR_ONBOARDING_HANDBOOK.md`). Both fetched at build time from `S-W-Leong/a47-10x-team-plugins` `docs/` path on `master` (the canonical repo name; `a47-10x-team` is an alias that 301-redirects but isn't durable).
- **Build-time fetch**: `fetch-manifest.ts` fetches both docs via GitHub API → emitted as `USAGE_GUIDE_MARKDOWN` / `ONBOARDING_HANDBOOK_MARKDOWN` string exports in `src/lib/templates/manifest-data.ts`. Update docs in plugin repo → rebuild website. No code change needed.
- **Search**: Client-side filter splits on `## ` headings; only sections containing the query are shown. Suggestion pills toggle common queries.
- **GuideRenderer**: `src/components/handbook/GuideRenderer.tsx` — uses Tailwind arbitrary variants (`[&_h2]:...`); does NOT require `@tailwindcss/typography`. Strips YAML frontmatter + leading H1.
- **Entry point**: "Template Handbook" link in the Video Templates tab header only (`/dashboard/templates?tab=video-templates`).
- **ZIP download removed**: `DownloadPasswordModal` and Download ZIP button removed from `InternalTemplatesSection`. `DownloadPasswordModal.tsx` and `POST /api/internal-templates/download` still exist but are no longer surfaced in the UI.

### AI Images (safety-critical only — full details in [ARCHITECTURE.md](docs/ARCHITECTURE.md#ai-images-implementation-apr-2026))
- **Gallery view toggle removed**: AI Images uses the masonry grid only. Do not re-add `GalleryViewToggle` unless `ImageGrid` implements both modes; the old compact/detailed buttons were dead controls.
- **SSRF guard**: `isAllowedImageHost()` in `ai-image-models.ts`.
- **Enhance prompt SSRF**: `IMAGE_URL_PREFIX` in `enhance-prompt/route.ts` must use bucket name `ai-generated-images` (not `ai_images`).
- **Reference upload size**: 4.5MB hard limit per file (Vercel API constraint). `MAX_REFERENCE_IMAGE_SIZE` says 10MB but Vercel wins.
- **Per-user concurrency**: Max 4 active. Credits are the natural rate limiter (1 credit/image).
- **Vercel maxDuration**: 300s on `/api/ai-images` route — GPT Image 2 needs it.
- **GPT Image 2 size param**: OpenRouter silently ignores OpenAI-native `size: '1024x1536'`. Must use `image_config: { aspect_ratio: '9:16', image_size: '2K' }`. UI/types use aspect ratios (`'1:1'`, `'9:16'`, `'16:9'`), NOT pixel sizes. Seedream still uses `size: '2K'` via BytePlus (unaffected). See `docs/solutions/integration-issues/openrouter-gpt-image-2-size-param-aspect-ratio-fix.md`.
- **DB size constraint**: `ai_image_generations_size_check` includes legacy pixel values — always query `SELECT DISTINCT size FROM ai_image_generations` before adding new CHECK constraint values; undocumented legacy rows (`720x1440`, `1440x720`) exist.

### Internal Templates / Manifest (full details in [ARCHITECTURE.md](docs/ARCHITECTURE.md#templates-system-apr-2026))
- **Manifest is source of truth**: `templates/manifest.json` in private repo `S-W-Leong/a47-10x-team-plugins` (canonical name — verify with `gh api repos/S-W-Leong/a47-10x-team-plugins --jq .full_name`). Prebuild fetches; committed snapshot is fallback.
- **Do NOT use the `a47-10x-team` alias** — GitHub's web UI 301-redirects it, but `api.github.com` returns 404 for renames it doesn't know about. PR #221 reverted a switch to the alias after Vercel builds started shipping stale snapshots. Stick with `a47-10x-team-plugins`.
- **Prebuild loud-fallback**: In CI (`process.env.CI || process.env.VERCEL`), `fetch-manifest.ts` refuses to silent-fallback to the committed snapshot — it `process.exit(1)`s instead. Local dev still falls back so contributors aren't blocked offline. Same rule for handbook docs (`VIDEO_SKILL_USAGE_GUIDE.md`, `VIDEO_EDITOR_ONBOARDING_HANDBOOK.md`).
- **Manifest content hash**: `manifest-data.ts` carries a `// Manifest SHA-256: …` header derived from raw manifest text (was wall-clock timestamp), so identical manifests produce identical files — git only diffs when content actually changes.
- **Prebuild auth**: `GITHUB_TOKEN` (classic PAT, `repo` scope) required on Vercel.
- **`INTERNAL_TEMPLATE_PASSWORD`**: server-only — NEVER `NEXT_PUBLIC_`. Bucket is public; the gate is cosmetic.
- **AE template buckets**: `video_overlay_templates` (private, licensed `.aep`) + `video_overlay_previews` (public). Licensed files MUST NOT go to a public bucket.
- **Voice ID security**: `elevenlabs_voice_id` is server-only — fetched on-demand via `GET /api/video-voices/[slug]/resolve`. Client state holds slug + display name only.
- **Slug immutability**: DB trigger blocks slug changes on `presenters` and `video_voices` (slugs are used in commands and storage paths).
- **Optional assets**: Skill-based templates (e.g. `news-presenter`, `film`) have no `assets` block; `fetch-manifest` emits `downloadUrl: ''` and the `/api/internal-templates/download` route returns 404 for them. Do not assume `DownloadableTemplate.downloadUrl` is non-empty.

### Story Studio (idea → beats → scenes → references → shots → episode)
> Feature on branch `feat/story-studio-canvas` (M1 wizard + node-canvas mode). Full writeup: `docs/solutions/integration-issues/story-studio-node-canvas-settings-inspector.md`. Plan: `docs/plans/2026-06-13-feat-story-studio-node-canvas-plan.md`.
- **Two surfaces, one data model**: a 6-step Wizard and a node-Canvas mode (`StoryStudioWorkspace` toggle) over the same `story_*` Supabase rows. Only ONE surface is mounted at a time → exactly one status poll/submitter per episode. `next/dynamic { ssr:false }` for the canvas MUST live in a `'use client'` component (Next 16 rule).
- **Video model is auto-routed, NOT user-picked**: `src/lib/story-studio/model-routing.ts routeShot()` — ≥1 attached reference → `happyhorse-1.0-r2v` (keyframe = first `reference_image` + ≤4 asset refs, ≤5 total); no references → `seedance-2-0` I2V (keyframe as `first_frame`). The canvas `R2V`/`I2V` chip is derived from `shotReferences.get(shotId).length`. No `video_model` column exists.
- **Genre + drama sub-type drive every generation prompt**: `story_projects.genre` (`brand_story`/`ugc_ad`/`fictional_drama`) and the optional `story_projects.sub_genre` (drama only: revenge/ceo_romance/contract_marriage/rebirth/hidden_identity/supernatural/werewolf_fated/secret_baby/second_chance/enemies_to_lovers/transmigration/thriller — ReelShort/DramaBox-aligned, each with a beat-shaping `DRAMA_SUBGENRE_GUIDANCE` block) are injected via `guidanceBlock()` in `src/lib/ai/story-studio/prompts.ts` into ALL four builders (beats/script/references/storyboard). Both are creation-time choices (Step 1 / landing dialog), not editable later. `sub_genre` is nulled for non-drama at insert, zod-validated (no DB CHECK → new sub-types need no migration). **All four generation routes SELECT `sub_genre`** — the `20260615_add_story_project_sub_genre.sql` migration (applied 2026-06-15) is required or generation 500s on the missing column.
- **Visual style is the art-direction LOCK (consistency enforcement)**: `story_projects.visual_style` (cinematic/anime/cartoon_2d/cartoon_3d/watercolor/comic; new projects default `cinematic`, legacy rows `null`=no injection). Injected via `styleDirective()` into BOTH `buildReferenceImagePrompt` AND `buildKeyframePrompt` so every reference + keyframe shares one rendering style; also fed into `buildStoryboardScenePrompts` so imagePrompts don't fight it. Set at creation (all genres) + editable at the References step. The reference-image (`references/[id]`) and keyframe (`shots/[id]/keyframe`) routes SELECT it via the project — `20260615_add_story_project_visual_style.sql` migration (applied 2026-06-15) is load-bearing. **Changing the style** (project PATCH) restales every project shot + dequeues queued renders (keyframes were in the old style); the wizard warns + offers "Regenerate all in new style" (references have no stale column → UI-driven re-gen). **Style is project-level + references are project-scoped → it spans every episode of a series.** CAVEAT: enforcement is SOFT — GPT Image 2 exposes **no seed**, there's no IP-Adapter/InstantID, so identity/style can still drift frame-to-frame; consistency rests on reference-image conditioning (≤4 refs, downscaled 1536px in `generate-image.ts`). Consistency hardening shipped: storyboard **auto-attaches references by name** (any ref whose name appears in a shot's prompts, not just the LLM's `referenceNames` → character shots reliably hit R2V). Hard-lock would need a different image backend (InstantID/IP-Adapter, or a seed-capable model).
- **Spoken language**: `story_projects.language` (14 langs, default `en`; `20260615_add_story_project_language.sql` applied 2026-06-15, load-bearing — script route SELECTs it). Injected into `buildSceneScriptPrompts` so `scriptText` (the spoken voiceover) is written in the chosen language. SCOPED TO THE SCRIPT ONLY — `description` + all image/video prompts stay English by design (robust image gen, no rendered foreign text). Set at creation (all genres).
- **Continuity-aware storyboard (Stage 1)**: the storyboard route generates scenes **sequentially in order** (was parallel `SCENE_CONCURRENCY` batches), threading a one-line prior-scene tail (last shot's opening frame + motion) into `buildStoryboardScenePrompts` so openings continue across scenes; already-storyboarded scenes seed context from their stored last shot. Shots emit + STORE a `transition` (`continuous`/`cut`/`match_cut`, `story_shots.transition`) that now drives render-time continuation (see below). Tradeoff: sequential storyboarding is slower than the old parallel batches (one-time planning step, within `maxDuration=300`).
- **Canvas structure-vs-status split**: `build-graph.ts` rebuilds the graph ONLY on the structural signature (node SET change), never per poll. Live status + editable shot fields (`imagePrompt`/`videoPrompt`/`durationSec`) + the attached-reference map flow through `StoryCanvasContext` keyed by shotId. For editable upstream text NOT in the signature (beat/scene/project), bump a `contentVersion` counter (in the `buildGraph` useMemo deps) on the debounced commit so node faces refresh without a per-keystroke rebuild. The inspector reads live container state, so it's always current.
- **In-canvas editing reuses existing routes + their cascade**: shot prompts/duration → `PATCH /shots/[id]` (image-prompt edit resets `keyframe_status→none` server-side — merge the returned shot); scene desc/script → `PATCH /scenes/[id]` needs `expectedUpdatedAt` optimistic-concurrency (409 → adopt server copy); beats live in `story_episodes.beat_sheet` jsonb → edit = debounced **full-sheet** `PATCH /episodes/[id]` (validates whole sheet + 240s cap); project → `projects/[id]` accepts **name, visualStyle, narrationVoice**. Editing a beat/scene coarsely **restales** downstream scenes/shots. `idea_text`/genre are intentionally Wizard-only (editing the idea restructures the whole pipeline — no API/cascade).
- **Canvas node resize**: single bottom-right grip via `<NodeResizeControl position="bottom-right">` (NOT `NodeResizer`'s 8 handles). Resizable image nodes need explicit `width`/`height` in `build-graph.ts` (else a 9:16 image renders ~410px tall); `NodeShell fill` makes it a flex column + `object-contain`. Resized dimensions are NOT yet persisted (only x/y positions are).
- **Project orientation / aspect ratio**: `story_projects.aspect_ratio` (`9:16`/`16:9`/`1:1`, default `9:16`; `20260615_add_story_project_aspect_ratio.sql` applied) is chosen at creation and applied to ALL renders — threaded into `generateStoryImage` (GPT Image 2 `size`) AND `routeShot` (`options.ratio`). **DashScope R2V (HappyHorse/Wan) REQUIRES the ratio param** or it defaults to 16:9 landscape (the keyframe doesn't drive orientation). UI: every preview box uses `aspectBoxClass(ratio)` (`src/lib/story-studio/aspect.ts`) + `object-contain` so it matches the chosen orientation (was hardcoded 9:16).
- **Shot continuation (transition-driven, successor-pinned)**: a shot's first+last-frame render is driven by the NEXT shot's `transition` (`src/lib/story-studio/shot-neighbors.ts` narrative-order helper). `continuous` → this shot ends on the NEXT shot's opening keyframe (shared boundary, no extra asset). `match_cut` → this shot ends on its OWN generated `end_keyframe`, and the next shot's OPENING keyframe is conditioned on this shot's ending frame with a graphic-match directive (composition echo, `buildKeyframePrompt({matchCutEcho})`). First+last works on **Seedance** (`content[]` first/last roles) and **Wan** (`wan2.7-i2v` + `media:[{first_frame},{last_frame}]`); **HappyHorse CANNOT** (DashScope i2v media is `first_frame`-only) → those seams render without the chain. Ending keyframes (`end_image_prompt`/`end_keyframe_url`/`end_keyframe_status`, `20260618_add_story_shot_end_keyframe.sql`) are generated/approved only for `match_cut` shots via `POST /shots/[id]/end-keyframe` + `approveEndKeyframe` (UI in Step 5 + canvas inspector). `cut` = unchanged.
- **Video URL re-sync (CDN-expiry trap)**: videos serve provider CDN first (DashScope OSS / BytePlus), then the reupload cron swaps the **`ai_video_generations`** row to a permanent Supabase `ai_videos` URL. `story_shots.video_url` is a DENORM copy — it MUST be re-synced after reupload or the CDN URL expires → black/unplayable clip. Three write sites re-sync (status route on URL drift, `drainStoryShots` for closed tabs via `video_storage_path IS NULL`, variants route): when editing any of them, always re-sync `video_url`+`video_storage_path` from the gen row, never trust a one-time denorm. Images (keyframes/refs) + motion boards are written straight to Supabase `ai-generated-images` (NO CDN phase) so they never strand. Solution doc: `docs/solutions/integration-issues/story-studio-video-url-cdn-expiry-resync.md`.
- **All assets in Supabase**: videos → `ai_videos` bucket (`{userId}/{genId}.mp4`); keyframes + reference images + motion boards → `ai-generated-images` bucket. **In-sequence preview player** (`StorySequencePlayer.tsx`) plays completed shots back-to-back in narrative order (Step 6 + canvas toolbar, ≥2 rendered); it has a mute toggle (sound ON by default) + retries muted if the browser blocks unmuted autoplay. HappyHorse R2V DOES render an audio track (despite its model-config description not advertising it like T2V/I2V).
- **Voiceover narration (the flow "connective tissue")**: `src/lib/story-studio/generate-narration.ts` TTSes each scene's `script_text` (Qwen3-TTS-Instruct via DashScope, genre-toned via `narrationTone()`, in the project `language`), uploads the WAV to Supabase `ai_videos/{uid}/story-narration/{sceneId}.wav` (via the `supabase-js` client — the `sb_secret_` key works there but NOT raw-fetch storage REST without an `apikey` header), and stamps `narration_audio_url`/`narration_status` on the scene. `POST /episodes/[id]/narration` voices the whole episode. Project-level voice = `story_projects.narration_voice` (jsonb VoiceConfig, default Vincent); picker PATCHes `projects/[id]` (`narrationVoice`). Migration `20260619_add_story_narration.sql` (applied 2026-06-19, load-bearing). Runs on Vercel — no VPS.
- **Final stitch = agent-handover, NOT a server/VPS render**: `GET /episodes/[id]/handover` (builder `build-handover.ts`) emits a per-episode markdown assembly prompt the CLIENT runs on their own laptop with a coding agent (Claude Code / Codex) + ffmpeg. It carries a STEP-0 **preflight** (checks ffmpeg/ffprobe/curl + OS install commands), ordered clip URLs, per-scene narration URLs, and the recipe. Recipe = **HARD CUTS** (never cross-dissolve — it ghosts/intertwines dissimilar shots; optional 0.25s dip-to-black), each scene's video time-stretched to EXACTLY its narration (kills tail-bleed), **0.7s lead-in + 2s tail (held last frame) + 0.3s audio fades** (so narration doesn't run frame-1→last-frame). Finalize UI: `NarrationPanel` (voice picker · Generate voiceover · **Preview & copy prompt** dialog showing the prompt + Claude Code/Codex compat). Vercel has no ffmpeg → only cheap TTS + hosting are server-side. **Partial-narration safe (2026-06-22)**: `withNarration` is per-scene, NOT global — a scene with no WAV (silent ending, empty `script_text`, or failed TTS) keeps its natural length (no stretch), and the lead-in/tail are keyed off the **clip order** (`sceneOrder` from rendered shots), not the narration list, so an un-narrated final scene still gets its 2s held-frame tail. Don't reintroduce a global `scenes.some(narrationUrl)` gate — it mis-buffers silent endings.
- **Render wait estimate (2026-06-22)**: `src/lib/story-studio/render-eta.ts` turns queue depth into a "~X min left" label — `estimateRenderSeconds(queued, rendering, perShotSeconds)` = `(rendering*0.5 + queued) * perShot / 2` (concurrency is 2, in-flight shot ≈ half done). Per-shot speed by model (`seedance-2-0`≈90s, `wan2.7-i2v`≈150s, `happyhorse-1.0-r2v`≈180s, default 150s). Shown in the Wizard status line (`Step6Shots`, uses the selected model) + a live spinner pill in the Canvas (`StoryCanvasContainer`, blended default since canvas auto-routes). Recomputes every status poll (~15s) — it steps down by count, NOT a per-second countdown. Estimates are hand-tuned, not telemetry; a self-correcting version would need a `processing_started_at`→`completed_at` column on `story_shots`.
- **HappyHorse extend = NOT available on DashScope** (tested 2026-06-19, `scripts/test-happyhorse-extend.mjs`): the only edit model is `happyhorse-1.0-video-edit` (input shape `input.media:[{type:'video'}]`) and it RE-GENERATES a same-length clip — it does NOT append a continuation. For HappyHorse continuity use **last-frame handoff** (render N → extract its real final frame → feed as N+1's i2v `first_frame`); EXTRACT the frame (client-side canvas like swap-frame, or provider API), never GENERATE it (a generated still won't match → still jumps). Plan: `docs/plans/2026-06-19-feat-story-studio-shot-flow-fix-plan.md`.
- **No redundant likeness gate on image gen**: the providers (GPT Image 2 / Seedream / Seedance) moderate real-person likenesses themselves — do NOT re-add a pre-flight "real person" classifier on the keyframe/reference routes (the old `passesLikenessGate` false-positived on fictional "THE MAN" close-ups and was removed).
- **No DDL via MCP / commit-only**: all `story_*` migrations are hand-run by Ken in the Supabase SQL Editor; never `apply_migration`. After work, commit locally — do not push/PR until asked.
- **Brief gate (guided creation)**: the wizard is **Idea → Brief → Beats** with a HARD gate — beats can't generate until the brief is confirmed (`story_episodes.brief jsonb`, `20260626_add_story_episode_brief.sql` applied; brief-less legacy episodes fall back to idea-only). Layer-1 pills (length/ending/tone) live in the brief step. **Rich-input fast path**: `idea_text ≥ RICH_IDEA_CHARS (600)` auto-drafts the brief on entry (length defaults Extended; tone+ending INFERRED from the source via `buildBriefPrompts` infer mode + `briefInferSchema`) → one-tap confirm; thin ideas keep the guided flow. **Conflict-aware clarify** (`POST /episodes/[id]/clarify`, Sonnet, read-only, no migration): triages the idea → ≤3 quick-reply chip questions ONLY when it conflicts with the sub-type or is genuinely thin; empty array (common) → straight to brief. Answers flow via `brief.answers` into the brief + beats. Idea always wins over sub-genre (never force a "blending lens" — it contaminates clean ideas).
- **Render `InvalidParameter` is transient → retried** (`dashscope-video-provider.ts`): with the bucket bridge guaranteeing provider-safe refs, a DashScope `InvalidParameter` on submit is almost always its flaky CROSS-REGION fetch of the ref images (the same shot succeeds on retry), so it now rides the existing exponential backoff instead of failing the render. Only `DataInspectionFailed` (moderation) + `IPInfringementSuspect` (copyright) are hard, non-retryable fails. Root oversized-ref bug already fixed in `bucket-bridge.ts` (never ship a raw >1.5MB PNG ref — DashScope rejects it; sharp downscale retries 3× first). Seedance's separate `InputImageSensitiveContentDetected` = provider real-person moderation of photoreal keyframes (switch model/style, not our code).
- **Failed re-render keeps the prior clip**: the server never clears `story_shots.video_url` on a failed render, so Step 6 shows the previous good clip with a muted "re-render failed — showing your previous render" note rather than dropping to keyframe + error (`failedKeptVideo` in `Step6Shots.tsx`). A first-render failure (no prior URL) is unchanged.
- **Shot-density caps (renderability)**: `buildStoryboardScenePrompts` caps a non-low-arousal shot at ONE coherent moment (its timecoded list is micro-pacing of that moment, **≤3 cut-points**, NOT the scene's separate beats — distinct beats each get their own shot), with a budget guardrail (`loShots`–`hiShots` from `budget/6`…`budget/4`, capped at `MAX_SHOTS_PER_SCENE`) so busy scenes split into more shots without over-splitting (sub-4s) or overshooting. Stops the model + 6-panel motion board from being overloaded by 7-segment 12s clips. Low-arousal branch (long held shots, no cut-lists) unchanged. Verify: `scripts/story-eval/verify-shot-density.ts`.
- **Scene audio = diegetic SFX only** (Feature A): when generate-audio is on, the storyboard prompt adds a `soundDirective` for ambient/diegetic SFX in the videoPrompt; the script's `scriptText` stays **SPOKEN AUDIO ONLY** (it's the voiceover) — never fold SFX or on-screen dialogue into it. Per-scene on-screen-dialogue mode was deliberately NOT built (adds confusion vs the single narration track).
- **Re-render must DETACH the old generation (both paths)**: re-rendering a `completed` shot must null `story_shots.video_generation_id` in the claim — otherwise the status reconciler reads the prior completed gen and flips the shot back to `completed` before the new render lands (silent charge + invisible clip). The batch route (`episodes/[id]/render`) AND the single-shot path (`submit-shot-render.ts`) both do this now; keep them in sync. The old gen survives as a stamped variant via `story_shot_id` (shown in the side-by-side `ShotVersions` panel).
- **Reference regen cascades to consuming shots (no auto-spend)**: `POST references/[id]` restales shots that already consumed the ref (keyframed) + dequeues their queued renders, and returns `affectedShots`; the UI toasts a prompt to regenerate those keyframes. It does NOT auto-regenerate (would spend credits silently). Not-yet-keyframed shots are left alone (they pick up the new ref when generated).
- **Narration route is advisory-locked + fails loud**: `episodes/[id]/narration` wraps `generateEpisodeNarration` in `withAdvisoryLock` (per-episode) so a double-click can't run two TTS passes that race the scene rows (a late failure could clobber a good `ready`); a second concurrent call → 409. Returns 502 when EVERY scene's TTS failed (don't let the client read all-failed as success).
- **NarrationPanel is on BOTH surfaces**: Wizard Step 6 and the Canvas (floating "Voiceover & assembly" panel). It has a "Review narration script" expander so the user sees the spoken text before spending the TTS call. Keep the two mounts behaviorally identical.
- **All routeShot branches MUST pass `ratio`**: DashScope defaults to 16:9 without it. The Wan continuous-seam branch (`wan2.7-i2v` first+last) was the one omission — now fixed. When adding a branch to `model-routing.ts`, always thread `ratio: aspectRatio`.
- **Delete = ARCHIVE, not hard-delete; regen files are KEPT**: project + shot DELETE move all media (keyframes/refs/motion-boards/clips/narration WAVs) to an `archive/<path>` prefix via `src/lib/story-studio/archive-storage.ts` (recoverable, best-effort, never blocks the row delete) instead of orphaning. Regenerating an image writes a NEW `{userId}/{newGenId}` path and intentionally LEAVES the old file (past work is kept by design — no regen GC). There is no hard `storage.remove()` anywhere in Story Studio.
- **Project DELETE needs the shot-reference FK to CASCADE**: `story_shot_references.reference_asset_id` → `story_reference_assets(id)` must be `ON DELETE CASCADE`. It was `NO ACTION`, which 500'd `DELETE /projects/[id]` for ANY project with references attached to shots (the project's reference assets cascade-delete but the still-present shot-link rows blocked it). Fixed by `20260624_fix_story_shot_references_cascade.sql` (applied to prod) — don't reintroduce `NO ACTION`. Single-shot delete was unaffected (its `shot_id` FK already cascades). **Blast-radius caveat**: CASCADE means deleting a `story_reference_assets` row now silently drops its `story_shot_references` link rows. No route does a standalone reference DELETE today (regen is an UPDATE), but any future `DELETE /references/[id]` MUST run the stale-shot cascade (`applyReferenceRegenCascade`) before the row delete, or consuming shots lose their R2V reference with no "outdated" flag.
- **Optimistic list mutations must surface failures**: `StoryStudioLanding` delete/rename revert on a non-OK response and now also toast the error — a failed delete must not silently reappear and look like a glitch.
- **Trigger column gap (deferred, low priority)**: `story_studio_block_client_writes` doesn't cover the newer server-managed columns (`end_keyframe_*`, `motion_board_*`, `copyright_refined` on shots; `narration_*` on scenes), so a user could forge them on their OWN rows via direct PostgREST (NOT a cross-user leak — RLS confines it; no billing impact). Fix SQL ready but unapplied: `supabase/migrations/20260623_extend_story_block_client_writes.sql`.

### Git / Merge Safety
- After pulling upstream, run `git diff HEAD~1 HEAD --stat` to check scope.
- Never "accept mine" wholesale on merge conflicts — inspect each file. Recovery: `git show HEAD~1:<file>`.

### Figma
- `bodySizeLimit: 50mb` in `next.config.js` applies to **Server Actions only**, NOT API routes (Vercel hard limit 4.5MB). Large uploads go through `src/lib/figma/actions.ts`.

---

## AI Models

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 via OpenRouter |
| Vision (docs/images) | Llama 4 Maverick via OpenRouter |
| Vision (YouTube) | Llama 3.2 90B Vision via OpenRouter |
| Vision (enhance-prompt) | Gemini 2.0 Flash via OpenRouter |
| Search | Grok 4.1 Fast `:online` |
| Web search (enhance-prompt) | Perplexity Sonar via OpenRouter |
| Topic classifier | Claude Haiku 4.5 via OpenRouter |
| TTS (stock) | Qwen3-TTS-Instruct-Flash (DashScope) |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 (Ali/Aisha) |
| TTS (ElevenLabs) | eleven_multilingual_v2 (Ali=Liam, Aisha=Chelsie) |
| I2V | HeyGen Engine IV ($0.10/s, 1080x1920) — OmniHuman 1.5 fallback via `PRESENTER_PROVIDER` |
| T2V (Seedance 1.5) | BytePlus `seedance-1-5-pro-251215` — hidden from UI |
| T2V (Seedance 2.0) | BytePlus `dreamina-seedance-2-0-260128` — multimodal refs, 720p only. `seedance-2-0-fast` is implemented but `hidden: true` pending BytePlus account activation. |
| T2V/I2V/R2V (Wan) | DashScope `wan2.7-{t2v,i2v,r2v}` — poll-only, no webhook |
| T2V/I2V/R2V (HappyHorse) | DashScope `happyhorse-1.0-{t2v,i2v,r2v}` — #1 ranked, native audio |
| T2I (Seedream) | BytePlus `seedream-5-0-260128` |
| T2I (GPT Image 2) | OpenAI `openai/gpt-5.4-image-2` via OpenRouter — 280s timeout, 1 image/req |

---

## Design System

All visual decisions follow [DESIGN.md](DESIGN.md) — the single source of truth (full tokens, type, components, motion, anti-patterns). Strategic/voice context lives in [PRODUCT.md](PRODUCT.md). The short version:

- **One editorial palette, every surface** (v3.0, May 2026 — dual-palette retired): warm cream `#F9FAFB`, near-black ink `#1A1A1A`, **rust `#B8451E` as the only saturated accent**. Governs the product (dashboard, mission-control, workspaces, auth) *and* the marketing site. Coral `#ED2740` / navy `#1A1D34` are removed from the UI (logo-export asset only). The benchmark is the live site at `a47media.com`.
- **Flat, not SaaS**: hairline `border-editorial-rule` borders, no shadows, near-flat radius (`--radius: 6px`), hover deepens a border instead of lifting. Product consumes shadcn semantic tokens (which now resolve to editorial values: `--primary`→rust, `--secondary`→ink, sidebar→ink rail); marketing consumes the raw `--editorial-*` tokens.
- **Type**: Fraunces (headlines) + Inter (body/UI, kicker 600) across both surfaces. Saira/Montserrat retired from the UI (carousel `@font-face` faces preserved for render parity).
- **Principles**: Editorial over SaaS; service over software; restraint over reach (one rust accent per view); systematic tokens not ad-hoc; specifics and proof.

---

## Deployment

- **Vercel**: team `a47-media`, project `a47-newsroom-platform-andre`. Push to `main` auto-deploys.
- **Node**: 24.x.
- **Constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components.

---

## Active Issues

- **DashScope webhook gap (P2)**: Wan completion relies on 60s polling cron — could hit rate limits at 500+ concurrent jobs. Prefer Seedance for hackathon-scale.
- **API timeout handling (P2)**: `src/app/api/runs/[id]/storyboard/route.ts` still lacks a `maxDuration` export — Vercel may kill long AI calls. Content route is patched.
- **Mobile scroll perf (P3)**: No virtualization for large content lists.
