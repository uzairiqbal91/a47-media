# A47 Media Workbench

AI-powered content automation platform. News articles into multi-format content (video, audio, text, graphic) via "House Lens" brand voice system.

**Stack**: Next.js 14 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Reference docs**: [Design System](DESIGN.md) | [Architecture & File Paths](docs/ARCHITECTURE.md) | [Workspace Model](docs/WORKSPACE-MODEL.md) | [Agent Architecture](docs/AGENT-ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [AI Videos](docs/AI-VIDEOS.md) | [Social Posting](docs/SOCIAL-POSTING.md) | [History](docs/HISTORY.md) | [Solutions](docs/solutions/)

## Quick Start

```bash
npm run dev                 # Dev server (http://localhost:3000)
npm run prebuild            # Fetch manifest from GitHub (runs automatically before build)
npm run build              # Production build (prebuild runs first)
```

> **Note**: `npm run dev` intentionally uses `--webpack` (not Turbopack) and bumps Node heap to 8GB. Turbopack OOMs on this codebase with the current Figma/Konva deps. Inline `NODE_OPTIONS` is Unix-only — Windows devs need `cross-env`.

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates` (`?tab=brand-kit`), `/dashboard/library`, `/dashboard/ai-videos`, `/dashboard/ai-images`, `/dashboard/help`, `/mission-control`, `/w/[workspaceId]`, `/(marketing)` (landing page, solutions, platform, about, contact)

### Branding & Meta
- **Favicon**: `src/app/favicon.ico` (32x32), `src/app/icon.png` (32x32), `src/app/apple-icon.png` (180x180) — all from A47 logo
- **OG image**: `src/app/opengraph-image.png` — static 1200x630 hero from Figma landing page design
- **Logo wordmark**: `public/a47-logo.png` — "A47 Media" text logo (red A47, navy Media) from Figma
- **Metadata**: Title "A47 Media - AI Video Studio" in `src/app/layout.tsx`
- **Default signup credits**: 30 (in `src/lib/credits/constants.ts`)

---

## Critical Gotchas

### Database
- **Table naming**: Project has 7+ "templates" tables. NEVER create a new table named just `*_templates` without checking for collisions first. Use domain prefix: `video_`, `figma_`, `podcast_`, etc.
- **publishers table**: Query with `.eq('id', user.id)` -- NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)`. Handle PGRST116 -- `.single()` without filter causes 406.
- **Privacy filters**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for article queries.
- **RLS bypass**: `createServiceClient()` from `/src/lib/supabase/server.ts`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)` to lens queries.
- **Social posting status**: DO NOT read/write `content_outputs.{youtube,tiktok,facebook}_*` columns (dropped on 2026-03-12). Use `content_output_posts` table as source of truth.
- **LinkedIn OAuth env**: Requires `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI` (points to `/dashboard/settings/linkedin-callback`).
- **LinkedIn OAuth — no PKCE with client_secret**: LinkedIn's `/oauth/v2/accessToken` rejects `client_secret` + `code_verifier` together with a misleading `"Client authentication failed"` error. Stay confidential-client only: send secret, do NOT include `code_challenge` on authorize or `code_verifier` on token. Do NOT re-add PKCE "for defense-in-depth" — it breaks the flow.
- **Workspace model**: `client_workspaces` table — single-owner (`created_by = auth.uid()`). See [Workspace Model](docs/WORKSPACE-MODEL.md).
- **Workspace service client**: Use `createWorkspaceScopedClient(workspaceId, userId)` from `src/lib/workspace/workspace-scoped-client.ts`. Never pass raw `createServiceClient()` to agent tool executors.
- **Agent chat rate limit**: Max 3 concurrent agent tasks per workspace. 10K char message limit. Agent loop max 15 iterations.
- **Cursor pagination**: Content feed uses composite key `(created_at DESC, id DESC)`. Cursor values MUST be validated as ISO timestamp + UUID before interpolation into PostgREST filters (injection prevention).
- **`.in()` URL length limit**: Supabase `.in('col', ids)` encodes as URL query params. Use `queryInChunks()` pattern (batch at 50 IDs) for large ID sets.
- **`listUsers()` at scale**: Admin `listUsers({ perPage: N })` returns "Database error" beyond ~800 users (pagination bug). Never use for bulk queries — use SQL Editor (`SELECT FROM auth.users`) instead.
- **Stress test cleanup**: `scripts/stress-test/cleanup-safe.ts` — regex-validated cascading delete for test data (use `--dry-run` to verify first). **Last run: 2026-03-26** — removed 600 test users (`stress-*@a47-test.local`), 1,596 test videos, 600 credits, 1,132 credit transactions, 600 publishers, and storage files. 389 real videos + 48 real images from 27+ real users preserved. Post-cleanup verified: 0 test artifacts remaining.
- **`credits` table is Realtime-published**: in `supabase_realtime` publication as of 2026-04-22 (`CreditBalanceProvider` subscribes to each user's own row). Every column of the new row is shipped to the owning browser on UPDATE. Do NOT add sensitive columns (`stripe_customer_id`, `admin_note`, `fraud_flag`, etc.) without first `ALTER PUBLICATION supabase_realtime DROP TABLE public.credits;`.

### TypeScript
- Use `Array.from(new Set())` instead of `[...new Set()]`.
- `design-ref/` excluded in tsconfig -- Figma reference code only.

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` -- no direct OpenAI SDK.
- **Grok search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix required).
- **JSON extraction**: `parseAIResponse()` has fallback regex for `{...}` / `[...]`.
- **Carousel maxTokens**: Must be 8192+ -- at 4096, JSON truncation causes silent data loss via `jsonrepair`.
- **Text limits**: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts` -- server-side enforcement after AI generation.

### n8n Webhooks
- **Awaited fetch**: `/api/webhook/n8n-images` sends payload to n8n with `callbackSecret` and **awaits** the response — Vercel kills the function before n8n receives it otherwise.
- **Smart retrigger**: "Check Again" only when zero images (partial = still working).
- **n8n callback arrays**: `imageUrls` and `sourceImageUrls` MUST be JSON arrays, not comma-joined strings.
- **sourceImageUrls must use `/public/`**: Supabase storage URLs must include `/public/` segment.
- **Do NOT inject `news.image_scrape_url`** -- external URLs unreachable from VPS. Only Seedream URLs from callback.

### AI Videos — Error Messaging (Apr 2026)
- **Error categories**: `src/lib/ai/video-error-categories.ts` — pattern-matched categories with actionable suggestions. Order matters: face rejection BEFORE generic content policy.
- **Face rejection**: Seedance 2.0 rejects real human faces in reference uploads (`InputImageSensitiveContentDetected` / `PrivacyInformation`). Separate from generic "content policy" — tells users to use illustrated/non-photorealistic images.
- **413 handling**: Caught in `ReferenceUploadZone.tsx`, `VideoGeneratorForm.tsx`, `AiVideoStudio.tsx` — shows file size vs limit.
- **Refine button**: Hidden via `{false && ...}` in `VideoLightbox.tsx` — code stays, not shown to users yet.

### AI Videos (safety-critical only — full details in [AI-VIDEOS.md](docs/AI-VIDEOS.md))
- **Seedance poll response path**: `data.content.video_url` (NOT `data.output.video_url`).
- **SSRF allowlist**: `ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts` — must include `volces.com` (Seedance) and `oss-accelerate.aliyuncs.com` (DashScope). Uses `hostname === h || hostname.endsWith('.'+h)`. DashScope uses variable subdomains (`dashscope-{hash}.oss-accelerate.aliyuncs.com`) — use base domain wildcarding.
- **CSP for new providers**: When adding a video provider, update THREE places: (1) SSRF allowlist in `ai-video-providers.ts`, (2) `media-src` in `next.config.js`, (3) `connect-src` in `next.config.js`. Missing any one causes silent failure.
- **DashScope media types**: I2V requires `media[].type = 'first_frame'`, R2V requires `'reference_image'` — NOT `'image'`.
- **DashScope no webhook**: Poll-only. Server cron `/api/cron/poll-dashscope` (every 60s) is the primary completion mechanism. **TODO**: Evaluate scale impact — at 500+ concurrent Wan jobs, polling may hit DashScope rate limits.
- **Prompt enhancement gating**: Seedance uses our Claude Sonnet enhance button (with vision pre-pass, web search pre-pass, and duration-aware context). Wan models have a separate LLM enhance (no pre-passes — raw prompt only) and DashScope's native `prompt_extend` toggle (default **false** — tested Apr 2026, `prompt_extend: true` produced worse video quality). UI label: "Prompt Extend". Never combine our enhance with `prompt_extend` — causes double enhancement. See `docs/solutions/integration-issues/dual-prompt-enhancement-seedance-wan-gating.md`.
- **DB model CHECK constraint**: `ai_video_generations_model_check` restricts allowed values in the `model` column. When adding a new model, you MUST update this constraint via migration AND run the SQL on Supabase, or inserts will fail with 500. Migration: `supabase/migrations/20260414_add_seedance2_models.sql`.
- **Seedance 2.0 content array**: Uses `content[]` array with typed roles (`first_frame`, `last_frame`, `reference_image`, `reference_video`, `reference_audio`) — NOT flat params like 1.5. Builder: `buildSeedance2Content()` in `ai-video-providers.ts`. Submitter: `submitSeedance2Job()` (takes `modelId` as first arg). Mutual exclusivity: first/last frame roles cannot mix with reference_* roles.
- **Seedance 2.0 constraints**: 720p only (no 1080p), duration 4-15s (supports -1 for smart), ratio includes `21:9`, no `camera_fixed`, real faces NOT supported in multimodal reference mode. Prompt limit: 1000 words (~5000 chars), NOT 1000 chars. No negative prompt (undocumented for 2.0).
- **Video upload >4.5MB**: Reference videos (up to 50MB) use Supabase signed upload URLs to bypass Vercel body limit. Endpoint: `/api/ai-videos/upload-video` returns `signedUrl` + `publicUrl`, client uploads directly to Supabase.
- **Enhance prompt model-aware**: `loadSeedanceGuide('1.5' | '2.0')` loads version-specific guide. 2.0 uses BytePlus's official SKILL.md (`docs/seedance-2.0-prompt-guide.md`) — three-paragraph structure, eight core elements, asset mapping rules. Enhance disabled when video/audio refs attached (can't vision-analyze). Seedance has NO native prompt enhance (unlike Wan's `prompt_extend`).
- **Video reference validation (Seedance 2.0)**: Client-side validation in `ReferenceUploadZone.tsx` via HTML5 `<video>` metadata: resolution 480p-720p (pixel count 409,600-927,408), duration 2-15s per video (total ≤15s), dimensions 300-6000px, FPS 24-60. Videos >4.5MB use Supabase signed URL upload (`/api/ai-videos/upload-video`).
- **Rebase verification**: After rebasing on upstream/main, ALWAYS verify key files weren't reverted by running `grep -c` checks on critical patterns. Upstream PRs touching the same files (e.g., `enhance-prompt/route.ts`, `load-seedance-guide.ts`) can silently revert changes during clean rebase.
- **Drain queue Seedance 2.0**: `drain-pending-jobs.ts` detects `isSeedance2()` and calls `submitSeedance2Job()` with correct modelId. Falls back to `submitSeedanceJob()` for 1.5.
- **Hidden models**: `hidden: true` in `ai-video-models.ts` hides a model from the UI dropdown (`ModelTabSelector.tsx` filters it out). Backend still accepts hidden models — existing videos and API calls work. Seedance 1.5 hidden since Apr 2026 (Wan 2.7 preferred).
- **Negative prompt**: Supported by all models (Seedance + all Wan). Passed via `input.negative_prompt` for DashScope, `req_params.negative_prompt` for Seedance. Max 500 chars.
- **Frame URL validation**: `firstFrameUrl`/`lastFrameUrl` validated via `isValidFrameUrl()` — accepts user-scoped Supabase uploads OR BytePlus CDN URLs only (via `isBytePlusCdnHost`, excludes Supabase hostname to prevent cross-user access).
- **HeyGen Engine IV (I2V)**: `PRESENTER_PROVIDER=heygen` (default) or `omnihuman`. Provider dispatcher in `scene-processor.ts` auto-falls back to OmniHuman on 429/5xx. Auth errors (401/402/403) fail immediately. Talking photo IDs pre-uploaded: Ali=`352f7fe68c6a4b63a53a187e3cee21ee`, Aisha=`cddc5c1478e94d0cb7e7f661a4fae47a`. Module: `worker/pipeline/heygen.ts`. Solution doc: `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-migration.md`.
- **HeyGen API gotcha**: `talking_photo.list` returns `id` field, NOT `talking_photo_id` — use fallback accessor. Photo upload flow: binary → `upload.heygen.com/v1/asset` → `image_key` → `/v2/photo_avatar/avatar_group/create` → poll until completed.
- **Presenter dual data source**: Frontend loads from Supabase `presenters` table (`thumbnail_url`, `default_voice`). Worker uses `worker/presenters.ts`. Update BOTH when changing presenter config. Portraits must exist in BOTH `A47` and `video_gen_A47` buckets.
- **Credit billing**: Upfront `deduct_credits` RPC → refund on failure. 402 response for insufficient credits. **Unified rate (all models):** 1 credit/s (720p), 2 credits/s (1080p). See [video-model-pricing.md](docs/reference/video-model-pricing.md) for full margin analysis.
- **Idempotency guard**: Both webhook and polling use CAS transition `processing → downloading` to claim the row. Only one handler proceeds.
- **Swap-frame timeouts**: `maxDuration=120`, bail-out at 90s, per-fetch 30s. Img2img with reference frame is slower than text-only — old 45s/20s values caused "Request is taking too long" errors.
- **Swap-frame CDN immediate serve**: Returns Seedream CDN URL immediately after generation — no download+reupload (saves 15-30s). CDN URL (24h TTL) is consumed immediately as firstFrameUrl for Seedance video generation. No Supabase reupload — avoids orphaned storage files.
- **Swap-frame no-text safeguard**: Generated frames must not contain text/captions. Enforced via: (1) positive prompt suffix "No text, no words, no letters..." appended to every Seedream request (most effective — Seedream responds better to positive prompt than negative_prompt), (2) `negative_prompt` field, (3) system prompt in `swap-frame/route.ts`, (4) system prompt in `refine-prompt/route.ts`, (5) `stripTextFromPrompt()` regex that removes quoted text references. If text was stripped from prompt, reference image is skipped (it likely contains the text being removed).
- **Immediate CDN serve (Mar 24, 2026)**: On completion, `video_url` is set to provider CDN URL immediately (user sees video instantly). Background cron (`/api/cron/ai-video-reupload`) reuploads to Supabase every 60s. `provider_video_url` stores original CDN URL permanently. `reupload_status`: NULL → pending → uploading → completed/failed. CDN URL TTL: ~24h (both BytePlus and DashScope). Queue slot freed instantly. URL pinning in `VideoCard`/`VideoLightbox` prevents playback restart during URL swap. Emergency rollback: `scripts/emergency-reupload.ts`. Test results: [cdn-immediate-serve-test-results.md](docs/solutions/performance-issues/cdn-immediate-serve-test-results.md).
- **Concurrency control (single env var)**: `MAX_GLOBAL_CONCURRENT_JOBS` on Vercel controls BOTH global limit and per-account limit. Per-account = global / num_accounts. With 1 key and env=200 → 200 concurrent. No code change needed to scale — just update the env var. Default: 100 per account. Code: `byteplus-accounts.ts` (`getMaxGlobalConcurrent()`, `getMaxPerAccount()`). **Bug history**: per-account was hardcoded to 50, blocking at 50 even with env=100. Fixed in PR #150.
- **Reupload cron batching**: `/api/cron/ai-video-reupload` processes `REUPLOAD_BATCH_SIZE` videos per 60s cycle (default 3, set to 10 on Vercel env). Sequential processing = one video buffer in memory at a time, safe on 512MB. For 1080p 12s (~30MB), max safe batch ~5-6 within 120s `maxDuration`. CDN URLs valid 24h, 12h safety cutoff. Vercel crons only run on production deployment.
- **Stress test status endpoint**: `/api/stress-test-status` — env-var gated (no production guard). Set `STRESS_TEST_STATUS_TOKEN` on Vercel to enable, remove to disable (returns 404). Access: `?token=<value>` or `Authorization: Bearer <value>`. Shows video/image stats, timing P50/P95, account distribution, webhook vs poll split. Reads test user IDs from `test-users.json` (fast) or falls back to paginated `listUsers`. Queries batched at 50 IDs via `queryInChunks()`.
- **Enhanced monitor-queue.ts (Mar 25, 2026)**: Per-video completion events with timing breakdown (queue wait vs generation), rolling P50/P95, reupload status tracking, slot utilization %. Reads from `test-users.json` first, paginated auth API fallback. All `.in()` queries batched at 50.

### Presenter & Voice Registry + Command Builder (Apr 20, 2026)
- **Page**: `/dashboard/templates?tab=video-templates` — `VideoCommandBuilder` component rendered below `VideoTemplateCatalog` (separated by a divider).
- **DB**: `presenters` table extended with `heygen_image_key`, `heygen_talking_photo_id`, `updated_at`. New `video_voices` table stores ElevenLabs voices (slug, name, model, `elevenlabs_voice_id` — server-only). Migration: `supabase/migrations/20260420_presenter_voice_registry.sql`.
- **System vs custom presenters**: `SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])`. System presenters use `--presenter slug` in generated command. Custom presenters use `--presenter "portrait_url"` (SKILL.md Step 1 downloads from URL). Never use portrait URL for system presenters — they have pre-uploaded HeyGen talking photo IDs.
- **Voice ID security**: `elevenlabs_voice_id` is NEVER returned to the client. Command builder fetches it on-demand via `GET /api/video-voices/[slug]/resolve` (auth-gated) just before copying the command. Client state only holds slug + display name.
- **Dual-bucket portrait upload**: New presenters upload portrait to BOTH `A47` bucket (frontend display) AND `video_gen_A47` bucket (worker access). Both uploads run in parallel. On INSERT failure, `Promise.allSettled` cleans up both. Portraits go to `presenters/<slug>/portrait.<ext>` in each bucket.
- **Slug immutability**: DB trigger `prevent_slug_change()` on both `presenters` and `video_voices` tables prevents slug changes after creation (slugs are used in command output and storage paths).
- **API routes**:
  - `POST /api/presenters` — FormData upload (4MB limit), dual-bucket parallel upload, returns `{ id, slug, name, thumbnail_url }`. Uses `createServiceClient()` for slug uniqueness check before upload.
  - `POST /api/video-voices` — JSON body with Zod validation, validates ElevenLabs voice ID against ElevenLabs API before insert, returns voice without `elevenlabs_voice_id`.
  - `GET /api/video-voices/[slug]/resolve` — returns `{ voiceId }` only. Used by command builder at copy time.
- **Components**: `PresenterSelector.tsx` (grid, `ring-2 ring-primary` selection), `VoiceSelector.tsx` (list), `AddPresenterDialog.tsx` (drag-drop portrait upload + AbortController on close), `AddVoiceDialog.tsx` (ElevenLabs ID + model picker), `VideoCommandBuilder.tsx` (assembles full command).
- **SKILL.md fix (Apr 20)**: Step 4 `VOICE_ID` was hardcoded to Liam (`TX3LPaxmHKxFdv7VOQHJ`). Fixed to reference `<voice_id_from_step1>` so `--voice` flag is honoured. File: `~/.claude/skills/video/SKILL.md`.
- **Seeded voices**: Liam (`TX3LPaxmHKxFdv7VOQHJ`, `eleven_multilingual_v2`) seeded as system default (`created_by = NULL`). Shown as "Default" badge.
- **Default presenter/voice in command**: Ali + Liam are excluded from flags (SKILL.md defaults). Only non-default selections add `--presenter` / `--voice` flags.

### AE Template Catalog (Video Overlay Templates)
- **Page**: `/dashboard/templates?tab=video-templates` (tab under Templates, NOT a separate sidebar page).
- **Table**: `video_overlay_templates` (renamed from `ae_templates` to avoid contamination with 8 other "templates" tables).
- **Storage**: Split buckets — `video_overlay_templates` (private, licensed .aep files) + `video_overlay_previews` (public, preview images/videos). Licensed .aep files must NEVER be in a public bucket.
- **API**: POST `/api/ae-templates` — admin-gated via `NEXT_PUBLIC_ADMIN_USER_IDS` env var, service_role for writes, anon client with RLS for reads.
- **Upload flow**: Drag .aep → optional `scan_ae_template` JSON paste auto-fills metadata → .aep to private bucket, preview to public bucket → service_role INSERT.
- **Command generator**: Generates `/video news-presenter --overlay <template>` commands with shell-escaped URLs (C3 security fix).
- **Preview video**: Hover-to-play on cards. Thumbnail PNG overlay with `group-hover/card:opacity-0` fade (`poster` attr doesn't work after first play). Preview generation: `ffmpeg -i render.mp4 -vf "scale=480:-2" -crf 28 -an -t 5 preview.mp4`

### A47 Internal Downloadable Templates (Apr 2026, updated Apr 22)
- **Location**: "A47 Internal Templates" section at the top of Video Templates tab (`/dashboard/templates?tab=video-templates`)
- **Config (manifest-driven)**: Template metadata comes from `templates/manifest.json` in `S-W-Leong/a47-10x-team-plugins` GitHub repo (private). Prebuild script (`scripts/fetch-manifest.ts`) fetches via GitHub API → writes `src/lib/templates/manifest-data.ts`. Committed to git as fallback snapshot. **Complementary sources**: manifest.json (template metadata for website) + SKILL.md (pipeline instructions for Claude Code), both in same plugin repo.
- **Types**: `DownloadableTemplate` interface in `src/components/video-templates/a47-internal-templates-types.ts` — includes `defaultFlags`, `options` (`supportsPresenter`, `supportsVoice`, `supportsBroll`, `supportsMode`, `supportsLipsyncResolution`, `supportsFromScript`, `supportsNoReview`, `supportsNoPremiere`).
- **Re-export**: `a47-internal-templates.ts` is a 2-line re-export from `manifest-data.ts`. Do NOT add hardcoded templates here.
- **VideoCommandBuilder**: Props-driven (no DB query). Accepts `baseCommand`, `trailingFlags`, `defaultFlags`, all `supports*` flags, `minUrls`, `maxUrls`. Presenter/voice selectors conditionally rendered. Pipeline option pill selectors for B-roll Source (AI/YouTube/Hybrid), Processing Mode (Checkpoint/Auto), Lipsync Resolution (720p/1080p). Boolean toggle buttons for Skip Review (`--no-review`) and Skip Premiere (`--no-premiere`). User selections override `defaultFlags` via merged flags (no duplicates). "Resume from Script Review" section appears in checkpoint mode for templates with `supportsFromScript: true`.
- **`video_templates` DB table**: DEPRECATED (Apr 22). 2 rows still exist (`news-presenter`, `daily-highlight`) but no longer queried by any code. Created manually Apr 21, no migration. Left in place.
- **Adding a template**: Edit `manifest.json` + `SKILL.md` in plugin repo → push → GitHub Action triggers Vercel redeploy → prebuild fetches manifest → new card appears. No website code change needed. No Supabase dashboard step. See `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md`.
- **Prebuild auth**: Plugin repo is private. `GITHUB_TOKEN` env var (classic PAT with `repo` scope) required on Vercel for build-time fetch. Without it, falls back to committed snapshot. Guide: `docs/reference/github-token-setup-for-manifest-fetch.md`.
- **Layout flag removed**: `--layout black-bars` removed from `defaultFlags` — irrelevant with native 1080x1920 HeyGen output (full-frame, no letterboxing needed).
- **Templates**: `weekly-replay` (2-4 URLs, all options enabled) + `daily-highlight` (1 URL, voice + mode + broll + from-script + no-review, no presenter/lipsync/no-premiere). Both have hover-to-play preview videos + "View full reel" Instagram links.
- **Adding previews**: Download source → `ffmpeg -vf "scale=480:-2" -crf 28 -an -t 5 -movflags +faststart` for MP4 + first-frame JPG → upload to `video_gen_A47/A47/templates/<id>-preview.{mp4,jpg}` → update `manifest.json` `assets.previewVideoUrl`/`previewImageUrl` + `previewLinkUrl` → push to plugin repo → re-run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts`.
- **Supabase storage upload gotcha**: `.env.local` has new-format key (`sb_secret_...`) which is rejected by storage API ("Invalid Compact JWS"). Use JWT-format `SUPABASE_SERVICE_ROLE_KEY` from `/Users/kenooimh/Documents/ComfyUI/.env` instead.
- **Single repo**: `S-W-Leong/a47-10x-team-plugins` (canonical name, formerly `a47-10x-team` — GitHub redirects old URL). Contains skills, agents, manifest, and templates. Local clone at `~/Documents/a47-10x-team/`. `fetch-manifest.ts` reads `templates/manifest.json` from this repo.
- **SKILL.md edit flow**: Source of truth is `~/.claude/skills/video/SKILL.md` (live, runs locally). NEVER edit the repo copy directly — use `/sync-video-plugin` to merge live → repo with proper sanitization. Repo copy at `~/Documents/a47-10x-team/plugins/a47-10x-team/skills/video/` is an adapted version (personal paths removed, Film template stripped).
- **Manifest edit flow**: Edit `templates/manifest.json` in `~/Documents/a47-10x-team/` → commit to `feat/news-video-producer` → PR to master → merge → re-run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts` to update local snapshot. Build-time fetch reads `?ref=master` only.
- **Flow**: User selects a template card → sub-section expands below with Article URL(s) + Presenter (if supported) + Voice (if supported) + generated command.
- **Components**: `InternalTemplatesSection.tsx` → `InternalTemplateCard.tsx` (selectable, hover-to-play preview) + `InternalTemplateSubSection.tsx` (passes full template props) → `VideoCommandBuilder.tsx`
- **ZIP download**: `DownloadPasswordModal.tsx` → `POST /api/internal-templates/download` validates password server-side → returns `{ downloadUrl }` from manifest data. Password in `INTERNAL_TEMPLATE_PASSWORD` env var (current: `a47media`). **Never** use `NEXT_PUBLIC_` for this.
- **Storage**: Template ZIPs + previews in public bucket `video_gen_A47/A47/templates/`. Password gate is cosmetic (UX friction only — bucket is public).
- **Video Templates tab**: Overlay/Caption/Intro/Outro catalog and Article combobox are **hidden**. Only `InternalTemplatesSection` + admin upload shown.
- **Admin overlay upload**: `VideoTemplateCatalog` renders a password-gated "Upload Overlay Template (Admin)" accordion (admin user IDs only). Password in `NEXT_PUBLIC_ADMIN_UPLOAD_PASSWORD` env var (current: `admin`).
- **Voice preview**: `VoiceSelector` shows a speaker icon per voice when `sample_url` is set. `storage.googleapis.com` must be in `media-src` CSP (see `next.config.js`).
- **Env vars**: `INTERNAL_TEMPLATE_PASSWORD=a47media`, `NEXT_PUBLIC_ADMIN_UPLOAD_PASSWORD=admin`, `GITHUB_TOKEN=<classic PAT>` (Vercel build only).

### AI Images (safety-critical only — full details in [ARCHITECTURE.md](docs/ARCHITECTURE.md))
- **Two models**: Seedream 5.0 (BytePlus) + GPT Image 2 (`openai/gpt-5.4-image-2` via OpenRouter). Dropdown selector in UI.
- **GPT Image 2 timeout**: 270s fetch timeout, 2 attempts (retries on 429/502/503). OpenRouter streams whitespace keep-alive then delivers full JSON body after 120-170s. `AbortSignal.timeout` counts from `fetch()` call, NOT from body start.
- **OpenRouter 200-status errors**: OpenRouter wraps upstream OpenAI errors (429 rate limit, 502 unavailable) in HTTP 200 responses with `{"error": {...}}` in body. Code checks `data.error` before `choices` — surfaces actual error code + user-friendly hint. Auto-retries transient errors.
- **GPT Image 2 batch limit**: 1 image per request (backend enforced). Single generation fills the time budget.
- **GPT Image 2 quality/size**: `low`/`medium`/`high` quality, `1024x1024`/`1024x1536`/`1536x1024` sizes. All combos tested — ~140-170s each.
- **GPT Image 2 content policy**: Refuses real political figures in sensitive contexts, returns text refusal instead of image. Error message now surfaces the refusal reason to the user.
- **GPT Image 2 reference images**: Supported — up to 10 input images (OpenAI limit). Images downloaded from Supabase → converted to base64 data URIs server-side (OpenAI can't download Supabase URLs directly). Seedream supports up to 14 refs.
- **Reference upload size**: 4.5MB hard limit per file (Vercel API route platform constraint). Frontend shows toast error if exceeded. `MAX_REFERENCE_IMAGE_SIZE` in code is 10MB but Vercel's limit is lower.
- **Enhance prompt**: Seedream only. Not wired up for GPT Image 2.
- **Vercel maxDuration**: 300s on `/api/ai-images` route (was 120s — GPT Image 2 needs it).
- **DB columns**: `model` (`seedream-5-0-260128` | `gpt-image-2`) and `quality` (`low`/`medium`/`high`, NULL for Seedream) on `ai_image_generations`.
- **Seedream `image` parameter**: Reference image URL passed as `image` field in API body directly. GPT Image 2 uses base64 data URIs in messages array instead.
- **Enhance prompt SSRF**: `IMAGE_URL_PREFIX` in `enhance-prompt/route.ts` must use bucket name `ai-generated-images` (not `ai_images`).
- **Per-user concurrency**: Max 4 active images. `MAX_USER_CONCURRENT_IMAGES` env var (default 4).
- **Credit cost**: 1 credit per image regardless of model/quality. Credits are the natural rate limiter.
- **SSRF guard**: `isAllowedImageHost()` in `ai-image-models.ts`.
- **New files**: `gpt-image.ts` (provider wrapper + base64 validation), `image-storage.ts` (shared upload), `ImageModelSelector.tsx` (dropdown).
- **Solution doc**: `docs/solutions/integration-issues/openrouter-gpt-image-2-timeout-and-db-migration.md`

### Git / Merge Safety
- **After pulling upstream**: Always run `git diff HEAD~1 HEAD --stat` to check scope.
- **Never "accept mine" wholesale** on merge conflicts — inspect each file.
- **Recovery**: `git show HEAD~1:<file>` to get pre-merge version.

### Figma
- Body size limit: `50mb` in `next.config.js` applies to **Server Actions only**, NOT API Route Handlers. Vercel's hard limit for API routes is 4.5MB.
- **Large uploads (>4.5MB)**: Use the Server Action in `src/lib/figma/actions.ts` instead of the API route.

---

## AI Models

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 via OpenRouter |
| Vision (docs/images) | Llama 4 Maverick via OpenRouter |
| Vision (YouTube) | Llama 3.2 90B Vision via OpenRouter |
| Search | Grok 4.1 Fast `:online` |
| TTS (stock) | Qwen3-TTS-Instruct-Flash (DashScope) |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 (Ali/Aisha) |
| TTS (ElevenLabs) | eleven_multilingual_v2 (Ali=Liam `TX3LPaxmHKxFdv7VOQHJ`, Aisha=Chelsie) |
| I2V | HeyGen Engine IV ($0.10/sec, 1080x1920) — OmniHuman 1.5 fallback via `PRESENTER_PROVIDER` env var |
| T2V (Seedance) | BytePlus Seedance 1.5 via ModelArk (`seedance-1-5-pro-251215`) — **hidden from UI** (Apr 2026) |
| T2V (Seedance 2.0) | BytePlus Seedance 2.0 (`dreamina-seedance-2-0-260128`) + Fast (`dreamina-seedance-2-0-fast-260128`) — multimodal refs (images+video+audio), 720p only, content array API |
| T2V (Wan) | DashScope wan2.7-t2v (poll-only, no webhook) |
| I2V (Wan) | DashScope wan2.7-i2v (media type: `first_frame`) |
| R2V (Wan) | DashScope wan2.7-r2v (media type: `reference_image`) |
| T2I (Seedream) | BytePlus Seedream 5.0 Lite (`seedream-5-0-260128`) |
| T2I (GPT Image 2) | OpenAI `openai/gpt-5.4-image-2` via OpenRouter — 280s timeout, no retries, 1 image/req |
| Vision (enhance-prompt) | Gemini 2.0 Flash via OpenRouter |
| Topic classifier | Claude Haiku 4.5 via OpenRouter |
| Web search (enhance-prompt) | Perplexity Sonar via OpenRouter |

---

## Design System

**All visual decisions**: Follow [DESIGN.md](DESIGN.md) — colors, typography, spacing, components, shadows, motion, mobile patterns, anti-patterns. DESIGN.md is the single source of truth for all UI work.

### Design Context

- **Users**: Internal A47 operators running AI-powered content workflows. Interface should feel efficient, powerful, in control.
- **Brand personality**: Dynamic, intelligent, sleek. Red (#FF3C51) = energy/confidence. Navy (#12122E) = authority/structure.
- **Aesthetic**: Clean, modern, high-contrast. Generous whitespace, purposeful density for data. Motion is functional, not decorative.
- **References**: Notion (organized workspace), Figma (collaborative polish), Jasper AI (AI-forward surfaces), Clay.com (modern SaaS with personality).
- **Anti-references**: Generic blue SaaS dashboards. Enterprise legacy (cluttered, grey, tiny text).
- **Principles**: (1) Clarity over cleverness. (2) Systematic tokens, not ad-hoc. (3) Motion with purpose. (4) AI-native confidence. (5) Red is the spark, navy is the anchor.

---

## Deployment

- **Vercel team**: a47-media, project: a47-newsroom-platform-andre
- **Auto-deploy**: Push to `main` triggers production
- **Node**: 24.x
- **Constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components

---

## Active Issues

- **DashScope webhook gap** (P2): DashScope API has NO webhook support — completion relies on server-side polling cron (60s). At scale (500+ concurrent Wan jobs), could hit DashScope rate limits. Evaluate: smart backoff, longer poll intervals, multi-key rotation for DashScope, or cap concurrent Wan jobs. For hackathon-scale, prefer Seedance (has webhooks + multi-account keys).
- **API timeout handling** (P2): Content/storyboard routes missing `maxDuration` export — Vercel may kill long AI calls.
- Mobile scroll performance (P3): No virtualization/lazy loading for large content displays.
