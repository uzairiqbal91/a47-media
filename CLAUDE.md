# A47 Media Workbench

AI-powered content automation platform. News articles into multi-format content (video, audio, text, graphic) via "House Lens" brand voice system.

**Stack**: Next.js 14 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Detailed docs**: [Architecture & File Paths](docs/ARCHITECTURE.md) | [Workspace Model](docs/WORKSPACE-MODEL.md) | [Agent Architecture](docs/AGENT-ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [History](docs/HISTORY.md)
> | [Social Posting](docs/SOCIAL-POSTING.md)

## Quick Start

```bash
npm run dev                 # Dev server (http://localhost:3000)
npm run build              # Production build
vercel ls                  # Check deployment status
```

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates` (`?tab=brand-kit`), `/dashboard/library`, `/dashboard/ai-videos`, `/dashboard/ai-images`, `/dashboard/help`, `/mission-control`, `/w/[workspaceId]`

---

## Critical Gotchas

### Database
- **publishers table**: Query with `.eq('id', user.id)` -- NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)`. Handle PGRST116 -- `.single()` without filter causes 406.
- **Privacy filters**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for article queries.
- **RLS bypass**: `createServiceClient()` from `/src/lib/supabase/server.ts`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)` to lens queries.
- **Social posting status**: DO NOT read/write `content_outputs.{youtube,tiktok,facebook}_*` columns (dropped on 2026-03-12). Use `content_output_posts` (`UNIQUE(content_output_id, platform)`) as the source of truth for `{ status, external_id, url, error_message, payload }`.
- **LinkedIn OAuth env**: Requires `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI` (points to `/dashboard/settings/linkedin-callback`).
- **Workspace model**: `client_workspaces` table — single-owner (`created_by = auth.uid()`). Workspace-scoped tables have nullable `client_workspace_id` FK during coexistence. See [Workspace Model](docs/WORKSPACE-MODEL.md).
- **Workspace service client**: Use `createWorkspaceScopedClient(workspaceId, userId)` from `src/lib/workspace/workspace-scoped-client.ts` — verifies ownership before returning service client. Never pass raw `createServiceClient()` to agent tool executors.
- **Agent chat rate limit**: Max 3 concurrent agent tasks per workspace. 10K char message limit. Agent loop max 15 iterations.
- **Content review columns**: `content_outputs` has `review_status` (draft/pending_review/approved/rejected/published), `confidence_score`, `reviewed_by`, `reviewed_at`, `rejection_reason`.
- **Cursor pagination**: Content feed uses composite key `(created_at DESC, id DESC)`. Cursor values MUST be validated as ISO timestamp + UUID before interpolation into PostgREST filters (injection prevention).
- **`.in()` URL length limit**: Supabase JS client encodes `.in('col', ids)` as URL query params (GET). With 50+ UUIDs, URL may exceed limits. Use `queryInChunks()` pattern (batch at 50 IDs) for large ID sets. See `docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md`.
- **`listUsers()` at scale**: Admin `listUsers({ perPage: N })` times out with 300+ auth users. Never use for bulk queries — use direct table queries or local files instead.

### TypeScript
- Use `Array.from(new Set())` instead of `[...new Set()]`.
- `design-ref/` excluded in tsconfig -- Figma reference code only.

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` -- no direct OpenAI SDK.
- **Grok search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix required).
- **JSON extraction**: `parseAIResponse()` has fallback regex for `{...}` / `[...]`.
- **Carousel maxTokens**: Must be 8192+ -- at 4096, JSON truncation causes silent data loss via `jsonrepair`.
- **Text limits**: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts` -- server-side enforcement after AI generation. Char limits > word counts. `buildTemplateLimitsLookup()` feeds per-field limits to copy prompt.

### n8n Webhooks
- **Awaited fetch**: `/api/webhook/n8n-images` sends payload to n8n with `callbackSecret` and **awaits** the response (not fire-and-forget) — Vercel kills the function before n8n receives it otherwise.
- **Smart retrigger**: "Check Again" only when zero images (partial = still working).
- **Callback**: `/api/webhook/n8n-callback` accepts `{ runId, imageUrls, sourceImageUrls }`. Auth: lenient — skips check if `N8N_CALLBACK_SECRET` not configured (local dev), validates Bearer token if set.
- **n8n callback arrays**: `imageUrls` and `sourceImageUrls` MUST be JSON arrays, not comma-joined strings. Use `{{JSON.stringify(Array.isArray($json.imageUrls) ? $json.imageUrls : $json.imageUrls.split(','))}}` in n8n HTTP node body.
- **sourceImageUrls must use `/public/`**: Supabase storage URLs must include `/public/` segment — `/storage/v1/object/public/image_automation/{id}` not `/storage/v1/object/image_automation/{id}`. Without `/public/`, browser and VPS ComfyUI cannot load the images.
- **Do NOT inject `news.image_scrape_url`** -- external URLs unreachable from VPS. Only Seedream URLs from callback.

### AI Videos
- **Seedance poll response path**: `data.content.video_url` (NOT `data.output.video_url`). BytePlus ModelArk Seedance 1.5 returns video URL at `data.content.video_url`.
- **SSRF allowlist**: `ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts` — must include `volces.com` (Seedance CDN). Uses `hostname === h || hostname.endsWith('.'+h)` for safe subdomain matching.
- **Frame URL validation**: `firstFrameUrl`/`lastFrameUrl` MUST be validated against Supabase storage origin before forwarding to provider. Never pass arbitrary user URLs to external APIs.
- **Insert-first pattern**: Multi-quantity POST inserts DB rows BEFORE external API calls. Prevents orphaned tasks and makes rate limiting atomic.
- **`maxDuration = 120`**: Required on `[id]/route.ts` — downloads 8-100MB video from provider CDN and re-uploads to Supabase storage.
- **Storage bucket `ai_videos`**: Public bucket with RLS policies on `storage.objects` — upload/delete scoped to user's own `{uid}/*` folder via `storage.foldername(name)[1]`.
- **Stale job cleanup**: `cleanupStaleJobs()` auto-fails rows stuck in `pending`/`processing` for >30 min. Refunds credits per stale row. Runs before submission.
- **Poll debounce**: 10s debounce on `[id]/route.ts` via `updated_at` timestamp — prevents multi-tab external API amplification.
- **Credit billing**: Upfront `deduct_credits` RPC → refund on failure. Per-video cost via `calculateVideoCreditCost()`. 402 response for insufficient credits.
- **Webhook (BytePlus callback)**: `/api/webhook/byteplus-video` receives instant status callbacks. Auth via `?token=BYTEPLUS_WEBHOOK_SECRET` query param. Handles succeeded (download+reupload), failed/expired. Graceful degradation: if `BYTEPLUS_WEBHOOK_SECRET` not set, polling works as before (60s interval).
- **Idempotency guard**: Both webhook and polling use CAS transition `processing → downloading` to claim the row. Only one handler proceeds; the other bails. On transient failure, catch block resets to `processing` so the next poll can retry. The `downloading` status is treated as in-progress in the UI.
- **Video status flow**: `pending → processing → downloading → completed` (or `failed`/`cancelled`). The `downloading` state means a handler (webhook or poll) has claimed the row and is actively downloading+uploading the video.
- **Retry with backoff**: `submitSeedanceJob()` retries 3× on 429/5xx with exponential backoff (1s/2s/4s base + jitter). Client errors (400/401/403) fail immediately.
- **Polling interval**: 60s (was 15s). Webhook handles fast path; polling is safety net only. 30 × 60s = 30-min timeout.
- **Per-user concurrency limit**: Max 2 active jobs (`pending`/`processing`/`downloading`) per user. Configurable via `MAX_USER_CONCURRENT_JOBS` env var (default 2). Checks `activeCount + quantity > limit` to account for batch submissions. Fail-open on null (DB error). Returns 429 with descriptive message.
- **Per-user hourly rate limit**: Max 50 videos/hr per user. Configurable via `MAX_USER_HOURLY_VIDEOS` env var (default 50). Counts video rows (not API calls), so quantity=4 counts as 4. Returns 429. Both limits run BEFORE credit deduction — no unnecessary refund path.
- **429 toast handling**: `AiVideoStudio.tsx` has a 429-specific handler between the 402 handler and generic `!res.ok` fallback. Shows the API's error message as toast title with description: "Check your active videos in the panel on the right."
- **Global queue system (Mar 16)**: Postgres-backed queue buffers submissions when BytePlus concurrent limit is hit. `drainPendingJobs()` in `src/lib/ai/drain-pending-jobs.ts` submits pending rows as slots open. Three drain triggers: completion (webhook/poll calls drain after terminal status), cron safety net (`/api/cron/ai-video-queue` every 60s), existing stale cleanup. CAS guard (`UPDATE WHERE status='pending'`) prevents double-submission. FIFO ordering (`ORDER BY created_at ASC`). `MAX_GLOBAL_CONCURRENT_JOBS` env var (default 10). Fast path: under limit → submit immediately (zero added latency). Queue path: at limit → rows stay `pending`, UI shows "Position N in queue".
- **Multi-account key rotation (Mar 18)**: `src/lib/ai/byteplus-accounts.ts` manages N BytePlus API keys for load-balanced video generation. Each account has a 10-slot concurrent limit; N accounts = N×10 total capacity. `ARK_API_KEYS` env var (comma-separated) → multiple accounts; falls back to single `BYTEPLUS_MODELARK_API_KEY`. `pickLeastLoadedAccount()` selects least-loaded account per job (random tie-break to prevent concentration on account 0). `account_index` column stored on each DB row (`20260318_add_account_index.sql`). `getAccountCounts()` counts `processing` rows per account (not `pending`/`downloading` — those don't consume a BytePlus slot). On 429, drain reverts row to `pending` with `account_index=null` so next cycle can retry a different account. `MAX_GLOBAL_CONCURRENT_JOBS` defaults to `getAccountCount() × 10` if not set.
- **parentVideoId tracking (Mar 18)**: POST `/api/ai-videos` accepts optional `parentVideoId` (validated ownership). Stored in `parent_video_id` column (`20260317_add_parent_video_id.sql`, self-referencing FK with `ON DELETE SET NULL`). Best-effort update after insert — silently skipped if migration not applied.
- **Queue position**: Polling GET returns `queue_position` when row is `pending` with no `external_task_id`. Position = COUNT of pending rows created at or before this row.
- **Reference image (Seedance 1.5)**: Optional image that influences video style/subject without constraining frames. Sent to BytePlus API content array **without a `role` field** (no role = reference; `first_frame`/`last_frame` roles control frames). Max 1 no-role image per request. Can combine with first/last frame. Validated server-side with `isValidFrameUrl()`. Upload slot lives inside "Advanced options" collapsible (not in main form) to keep UI clean. Stored in existing `options` JSONB — no schema changes. Flows through queue drain automatically (SeedanceOptions cast).
- **DashScope Wan API**: Requires `X-DashScope-Async: enable` header. `input` has prompt/negative_prompt, `parameters` has size/duration.
- **Enhance-prompt pipeline (Mar 20)**: Vision pre-pass (Gemini 2.0 Flash describes attached images) → topic classifier (Haiku YES/NO gate) → web search pre-pass (Perplexity Sonar for topic-specific visual context) → duration-aware enhancement (5s=simple, 8s=moderate, 12s=complex) → condensing fallback (second AI call if >1500 chars). `maxTokens` capped at 600 (was 2048). "Less Is More" principle + anti-patterns + Topic Awareness rule in system prompt. Both enhance-prompt and refine-prompt share the same rules via `loadSeedanceGuide()`. Silent degradation: classifier failure → skip search; search failure → enhance without context. Total latency ~10-12s for topic-specific prompts, ~3s for generic prompts (classifier skips search).
- **Seedance prompt guide**: `docs/seedance-1.5-pro-prompt-guide.md` is the single source of truth for all prompt-related system prompts. Includes official BytePlus sections: prompt complexity vs duration table, subject angles, narrative perspectives, effects, aesthetic styles, anti-patterns.

### Git / Merge Safety
- **After pulling upstream**: Always run `git diff HEAD~1 HEAD --stat` to check scope. If unexpectedly large, investigate before continuing.
- **Never "accept mine" wholesale** on merge conflicts — inspect each file, especially files you didn't author.
- **Recovery**: `git show HEAD~1:<file>` to get pre-merge version, `git diff HEAD~1 HEAD -- <file>` to see what was removed.

### Figma
- Body size limit: `50mb` in `next.config.js` applies to **Server Actions only**, NOT API Route Handlers. Vercel's hard limit for API routes is 4.5MB.
- **Large uploads (>4.5MB)**: Use the Server Action in `src/lib/figma/actions.ts` (`convertTemplateAction`) instead of the API route. The Server Action respects the 50mb `serverActions.bodySizeLimit` in next.config.js.
- All routes check `user_templates.user_id = auth.uid()`.

---

## AI System

### Models

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 via OpenRouter |
| Vision (docs/images) | Llama 4 Maverick via OpenRouter |
| Vision (YouTube) | Llama 3.2 90B Vision via OpenRouter |
| Search | Grok 4.1 Fast `:online` |
| TTS (stock) | Qwen3-TTS-Instruct-Flash (DashScope) |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 (Ali/Aisha) |
| TTS (ElevenLabs) | eleven_multilingual_v2 |
| I2V | BytePlus OmniHuman 1.5 |
| T2V (Seedance) | BytePlus Seedance 1.5 via ModelArk (AI Videos page) |
| T2I (Seedream) | BytePlus Seedream 5.0 Lite (`seedream-5-0-260128`) via ModelArk (AI Images page) |
| Vision (enhance-prompt) | Gemini 2.0 Flash via OpenRouter (`google/gemini-2.0-flash-001`) — image description for video prompt enhancement |
| Topic classifier (enhance-prompt) | Claude Haiku 4.5 via OpenRouter (`anthropic/claude-haiku-4.5`) — YES/NO gate for web search |
| Web search (enhance-prompt) | Perplexity Sonar via OpenRouter (`perplexity/sonar`) — visual context for topic-specific prompts |

### Prompt Files
All importable from `@/lib/ai`: `wizard-prompts.ts`, `carousel-prompts.ts`, `audio-prompts.ts`, `infographic-prompts.ts`, `lens-prompts.ts`, `search-prompts.ts`, `video-storyboard-prompt.ts`, `help-prompts.ts`, `article-prompts.ts`

### Template Selection
- DB query: `status = 'WORKING'` AND `selection_criteria IS NOT NULL`.
- `priority: 1` = highest preference.
- `news_carousel_4`: Only when article has 60-64 word formal quote.

---

## Design System

### Core Wizard (6-step flow, 40/60 split layout)
- `/src/components/wizard/ContentWizard.tsx` — Main orchestrator (40% left controls, 60% right panel)
- `/src/components/wizard/Step1SelectArticle.tsx` — Two-tile layout: Browse A47 Articles + Search the Web
- `/src/components/wizard/Step6ReviewStoryboard.tsx` — TOC left, section detail right panel
- `/src/components/wizard/Step7GenerateContent.tsx` — Controls left, ContentOutputView right panel
- `/src/components/wizard/right-panels/RecipeCard.tsx` — Steps 1-3 context accumulator (article + lens + format)
- `/src/components/wizard/right-panels/AngleDetailView.tsx` — Step 4 angle detail display
- `/src/components/wizard/right-panels/StoryboardSectionView.tsx` — Step 5 section detail with inline editing
- `/src/components/wizard/right-panels/ContentOutputView.tsx` — Step 6-7 content output display

### AI System
- `/src/lib/ai/index.ts` — Barrel re-exports all prompts + utilities
- `/src/lib/ai/openrouter.ts` — callOpenRouter, callOpenRouterVision, callOpenRouterImageGen, parseAIResponse. Vision models: VISION_MODEL (Llama 4 Maverick), YOUTUBE_VISION_MODEL (Llama 3.2 90B, exported)

### Template System
- `/src/lib/templates/getTemplatesForCarousel.ts` — Runtime DB query with selection_criteria
- `/src/lib/templates/formatTemplatesForPrompt.ts` — Format templates for AI (human-readable + JSON)
- `/src/lib/templates/enforceTextLimits.ts` — Server-side text limit enforcement + `buildTemplateLimitsLookup()` helper

### Keyword Search
- `/src/app/api/search/keyword/route.ts` — Grok live search + URL verification
- `/src/app/api/search/process/route.ts` — Scrape + deep research + summarize + INSERT into news
- `/src/components/wizard/KeywordSearchPanel.tsx` — Search UI (input → results → processing)
- `/src/components/wizard/SearchResultCard.tsx` — Expandable cards with executive summary

### Figma Integration
- `/src/lib/figma/` — types, api, template-storage, content-mapper, actions (Server Action for large uploads)
- `/src/components/figma/` — UI components for template editing/rendering
- `/src/app/api/figma/` — Proxy routes with ownership checks (to `http://72.62.254.27:8200`)

### Video Pipeline (VPS Worker)
- `/worker/server.ts` — Express server, job queue, FFmpeg pipeline
- `/worker/script-expander.ts` — AI expands storyboard beats → scene instructions
- `/worker/scene-processor.ts` — TTS + I2V/T2I per scene (presenter/voiceover/kinetic modes)
- `/worker/concurrency.ts` — p-queue bounded concurrency (`SCENE_CONCURRENCY`, `DASHSCOPE_CONCURRENCY`) + async-mutex render lock
- `/worker/pipeline/clip-acquirer.ts` — B-roll clip acquisition (YouTube → Pexels → T2I+Ken Burns fallback), 720x1280 normalization, timestamp-aware dedup
- `/worker/pipeline/smart-timestamp.ts` — AI timestamp selection cascade (transcript → fixed fallback; Gemini tier disabled)
- `/worker/pipeline/clip-scorer.ts` — Claude Haiku vision scoring of B-roll candidates (title-match relevance bonus + dedup/continuity penalties)
- `/worker/pipeline/visual-orchestrator.ts` — Claude Sonnet narrative-aware B-roll query generation per scene
- `/worker/types.ts` — VideoTypeConfig, SceneInstruction, OverlayIntent types
- `/worker/remotion/` — Remotion compositions (captions, text cards, overlays)
- `/worker/remotion/render.ts` — 3 render functions (overlays, text cards, master overlays). Per-render UUID dirs in bundle's public/ for parallel safety.
- `/worker/remotion/bundle-cache.ts` — Remotion webpack bundle caching (saves 15-30s/render). `getBundlePublicDir()` for runtime asset resolution.
- `/worker/remotion/MasterComposition.tsx` — Unified overlay renderer
- `/worker/remotion/components/` — TitleCard (DISABLED), LowerThird, CaptionBlock, DataCard (with dim overlay), TikTokCaption, LogoBug
- `/worker/remotion/motion/` — Spring presets, animation functions, position utilities
- `/worker/sheets-logger.ts` — Google Sheets cost/run logging
- `/worker/run-logger.ts` — Structured JSON run log (uploaded to Supabase)
- `/worker/presenters.ts` — Presenter configs (hardcoded Ali/Aisha + `getPresenterFromPayload()` for DB-driven)
- `/worker/scripts/generate-composites.ts` — Generate presenter+background composite images via DashScope wan2.6-image Edit mode
- `/worker/timing-orchestrator.ts` — Master timeline: scene offsets, whisper word chunks, A/V sync
- `/worker/pipeline/whisper.ts` — Whisper.cpp word-level timestamps for captions
- `/worker/pipeline/dashscope-client.ts` — DashScope API (TTS, I2V, T2I)
- `/worker/pipeline/text-to-image.ts` — wan2.6-image SSE text-to-image
- `/worker/pipeline/omnihuman.ts` — BytePlus OmniHuman 1.5 API client (audio-driven talking head)
- `/worker/pipeline/tts.ts` — TTS synthesis with multi-model routing (instruct/flash/design/clone)
- `/worker/pipeline/byteplus-signer.ts` — HMAC-SHA256 request signing for BytePlus APIs

### Carousel Editor (Live Text Rendering)
- `/src/components/carousel-editor/CarouselEditor.tsx` — Main editor orchestrator (text-free BG fetch, Konva canvas, field change handling)
- `/src/components/carousel-editor/PropertiesPanel.tsx` — Right panel: text fields, SeedreamImageField, re-render button
- `/src/components/carousel-editor/KonvaCanvas.tsx` — Konva-based slide canvas (baked mode + live text mode). React.memo wrapped. Uses RAF-batched fontSize writebacks, imperative hover updates (no React re-render on hover), and chrome-hiding for clean thumbnail exports.
- `/src/components/carousel-editor/EditorCanvas.tsx` — Canvas container with debounced ResizeObserver. React.memo wrapped.
- `/src/components/carousel-editor/EditorToolbar.tsx` — Toolbar controls. React.memo wrapped.
- `/src/components/carousel-editor/SlideStrip.tsx` — Side thumbnail strip. React.memo wrapped.
- `/src/components/carousel/SeedreamImageField.tsx` — 3-tab image selector: Current | AI Generate | Upload Your Own
- `/src/app/api/carousel/upload-image/route.ts` — User image upload (FormData → Supabase `ai-generated-images/uploads/`)
- `/src/app/api/carousel/[runId]/render-slide/route.ts` — Per-slide re-render (VPS ComfyUI proxy)
- `/src/app/api/carousel/[runId]/save-overrides/route.ts` — Save carousel copy edits (text + layer overrides + image_url)
- `/src/app/api/webhook/n8n-callback/route.ts` — n8n callback: persists `generated_image_urls` + injects `sourceImageUrls` into carousel_copy
- `/src/lib/carousel/template-layers.ts` — Template layer definitions for Konva live text rendering (1080x1350 coordinate space). Supports `type: 'text' | 'image' | 'shape'` layers with `fillColor` for shape layers (e.g. banner bar) and `staticAssetUrl` for client-side image loading (e.g. logo).
- **Text duplication fix**: `breaking_news_text` template had baked-in "BREAKING NEWS" text in parent frame image. `omit_text: true` skips ComfyUI text overlay but the baked text remains. Added `banner_frame` shape (`#FF3C51`) to cover the baked text in live text mode — same pattern used by `breaking_news_sad`/`breaking_news_neutral`/`breaking_news_shape`.

### AI Video Generator
- `/src/app/dashboard/ai-videos/page.tsx` — SSR page with auth + initial video fetch (`.limit(50)`)
- `/src/components/ai-videos/AiVideoStudio.tsx` — Two-panel split layout orchestrator (380px form left, scrollable history right). Webhook+polling hybrid (60s fallback), credit billing (402), AbortController per job. Cancel keeps row visible (soft-cancel → status update, not removal).
- `/src/components/ai-videos/VideoGeneratorForm.tsx` — forwardRef with `focusPrompt()` handle. Prompt textarea + model dropdown + options + credit cost display + generate button.
- `/src/components/ai-videos/VideoHistoryList.tsx` — Scrollable video list mapping to VideoRow components + empty state
- `/src/components/ai-videos/VideoRow.tsx` — Expandable row with sub-components: InProgressRow (shimmer+timer+cancel), FailedRow (friendly error label+suggestion via `categorizeVideoError()`, thumbnail, credits badge, retry/refine/delete), CancelledRow (grey badge, prompt+thumbnail, credits badge, retry/delete), completed (hover-play, expand, download, copy link, delete)
- `/src/components/ai-videos/utils.ts` — Shared utilities: `isIOS()`, `copyToClipboard()`, `downloadFile()` (fetch-as-blob for cross-origin downloads)
- `/src/lib/ai/video-error-categories.ts` — Client-side error mapping: `categorizeVideoError(errorMessage)` → `{ label, suggestion }`. Pattern-matches against 7 categories (content policy, timeout, rate limit, expired, model unavailable, download error, submission failed) with fallback.
- `/src/lib/ai/ai-video-models.ts` — Model registry (Seedance 1.5, Wan 2.6), options config, type exports
- `/src/app/api/ai-videos/enhance-prompt/route.ts` — Enhance user's video prompt. Vision pre-pass (Gemini Flash) → topic classifier (Haiku) → web search pre-pass (Perplexity Sonar) → duration-aware enhancement → condensing fallback for >1500 chars. `maxDuration=60`, `maxTokens=600`.
- `/src/lib/ai/topic-classifier.ts` — Haiku-based YES/NO classifier: decides if prompt needs web research. Temperature 0, maxTokens 5, timeout 5s. Silent degradation (returns false on error).
- `/src/lib/ai/search-topic-context.ts` — Perplexity Sonar visual context search via OpenRouter. Returns 3-5 sentence visual description of topic, or null on error.
- `/src/app/api/ai-videos/refine-prompt/route.ts` — Refine prompt in chat context. Aligned rules with enhance-prompt, condensing fallback for >1500 chars.
- `/src/lib/ai/load-seedance-guide.ts` — Loads + caches `docs/seedance-1.5-pro-prompt-guide.md` at runtime. Used by enhance-prompt and refine-prompt system prompts.
- `/src/lib/ai/ai-video-providers.ts` — Submit/poll functions for BytePlus ModelArk + DashScope, SSRF URL allowlist, retry with exponential backoff (3× on 429/5xx). `pollSeedanceJob()` returns `errorMessage` from BytePlus response.
- `/src/app/api/ai-videos/route.ts` — GET (list, `.limit(50)`) + POST (validate, credit billing via `deduct_credits` RPC, submit to provider with optional webhook callback URL)
- `/src/app/api/ai-videos/[id]/route.ts` — GET (poll + download + reupload, `maxDuration=120`, 10s debounce) + DELETE (soft-cancel or hard-delete, refunds credits, drains pending queue)
- `/src/app/api/webhook/byteplus-video/route.ts` — BytePlus webhook receiver. Auth via `?token=` query param. Handles succeeded (SSRF check → CAS `processing→downloading` → download → Supabase upload → DB update), failed/expired. Credit refund on all error paths. Try-catch resets to `processing` on transient failure. Calls `drainPendingJobs()` after terminal statuses. Uses `createServiceClient()`.
- `/src/lib/ai/byteplus-accounts.ts` — Multi-account key management. `ARK_API_KEYS` (comma-separated) → N accounts × 10 concurrent each. `pickLeastLoadedAccount()` (random tie-break), `getAccountCounts()` (counts `processing` rows), `getKeyForAccount()`. Falls back to single `BYTEPLUS_MODELARK_API_KEY`.
- `/src/lib/ai/drain-pending-jobs.ts` — Core queue drain function. Counts active jobs, fetches oldest pending rows, CAS claims each, submits to BytePlus with least-loaded account. Handles 429 (revert to pending + clear account_index, stop), other errors (fail + refund). Returns `{ submitted, failed, skipped }`.
- `/src/app/api/cron/ai-video-queue/route.ts` — Queue drain cron (60s via Vercel cron). Safety net for missed completion triggers. Auth: `Bearer ${CRON_SECRET}`.
- `/supabase/migrations/20260310_create_ai_video_generations.sql` — Table + RLS + indexes
- `/supabase/migrations/20260310_ai_videos_storage_policies.sql` — Storage bucket policies (user-scoped upload/delete, public read)
- `/supabase/migrations/20260317_add_parent_video_id.sql` — `parent_video_id` UUID FK (self-referencing, ON DELETE SET NULL) + partial index
- `/supabase/migrations/20260318_add_account_index.sql` — `account_index` INTEGER column + partial index on `(account_index, status) WHERE status = 'processing'`

### AI Image Studio
- `/src/app/dashboard/ai-images/page.tsx` — SSR page with auth + initial image fetch (`.limit(50)`)
- `/src/components/ai-images/AiImageStudio.tsx` — Gallery-first layout orchestrator. Optimistic placeholders (shimmer), refreshes full list after generation. Handlers: generate, delete, retry (re-fills prompt), useAsReference.
- `/src/components/ai-images/ImagePromptBar.tsx` — Sticky prompt bar with `forwardRef` + `setPrompt()` handle. Auto-growing textarea, size/batch dropdowns, generate button with remaining badge. Collapsible advanced options (negative prompt, watermark). Reference image upload via file input.
- `/src/components/ai-images/ImageGrid.tsx` — CSS masonry grid (`columns-2 sm:columns-3 lg:columns-4`). Empty state + `break-inside-avoid` items.
- `/src/components/ai-images/ImageCard.tsx` — 3 states: processing (shimmer), failed (red tint + retry), completed (image + hover overlay with download/retry/delete).
- `/src/components/ai-images/ImageLightbox.tsx` — Full-screen viewer with keyboard nav (Esc, arrows). Action bar: download, copy URL, use as reference, retry, delete (confirm timer).
- `/src/lib/ai/ai-image-models.ts` — `AiImageGeneration` type, `ImageSize`/`ImageStatus` types. Constants: `SEEDREAM_MODEL` (`seedream-5-0-260128`), `SEEDREAM_ENDPOINT`, `MAX_DAILY_GENERATIONS=20`, `MAX_BATCH_SIZE=4`. `isAllowedImageHost()` SSRF guard.
- `/src/app/api/ai-images/route.ts` — GET (list + remaining count) + POST (validate → concurrency check → rate limit → insert pending rows → parallel Seedream calls → download/reupload → update DB). `maxDuration=120`.
- `/src/app/api/ai-images/[id]/route.ts` — DELETE (auth + RLS ownership check + storage + DB delete).
- `/src/app/api/ai-images/upload-reference/route.ts` — Reference image upload (FormData, validates JPEG/PNG/WebP, 10MB max, uploads to Supabase).
- **Seedream `image` parameter**: Reference image URL passed as `image` field in API body (image-to-image generation).
- **Per-user concurrency**: Max 4 active images (`pending`/`processing`) per user. `MAX_USER_CONCURRENT_IMAGES` env var (default 4).
- **Daily rate limit**: 20 images/day per user. DB-backed (counts rows in last 24h).
- **Storage**: `ai-generated-images` bucket, public read. Path: `{userId}/{imageId}.{ext}`. User-scoped upload/delete policies.
- **No global queue needed**: Unlike video, Seedream API calls are fast (~15s) with no documented concurrent limit.
- `/supabase/migrations/20260316_create_ai_image_generations.sql` — Table + RLS (4 policies: SELECT/INSERT/UPDATE/DELETE all `auth.uid() = publisher_id`) + indexes
- `/supabase/migrations/20260316_ai_images_storage_policies.sql` — Storage bucket policies (user-scoped upload/delete, public read)

### Key API Routes
- `/src/app/api/runs/[id]/content/refine/route.ts` — Content refinement (6 presets)
- `/src/app/api/runs/[id]/content/route.ts` — Content generation (carousel/infographic/video/text/audio)
- `/src/app/api/runs/[id]/storyboard/route.ts` — Storyboard generation (video-aware, joins video_types)
- `/src/app/api/webhook/n8n-images/route.ts` — n8n image generation proxy
- `/src/app/api/video-generation/heygen/script/route.ts` — HeyGen video script generation
- `/src/app/api/saved-articles/route.ts` — GET saved list, POST save article
- `/src/app/api/saved-articles/[articleId]/route.ts` — GET check saved, DELETE unsave
- `/src/app/api/automations/[id]/run/route.ts` — Manual "Run Now" trigger for automations
- `/src/app/api/automations/[id]/toggle/route.ts` — Enable/disable automation with validation
- `/src/app/api/webhook/byteplus-video/route.ts` — BytePlus video generation webhook (instant status callbacks)
- `/src/app/api/help/chat/route.ts` — FAQ chatbot (Claude via OpenRouter, FAQ_CHATBOT_SYSTEM_PROMPT)

### Automations
- `/src/components/automations/ScheduleAutomationWizard.tsx` — 5-step wizard (schedule → format + lens → topics → notifications → confirm)
- `/src/app/dashboard/automations/wizard/page.tsx` — Wizard page wrapper
- `/src/lib/automation/executor.ts` — executeAutomation(), updateAutomationStats(), createNotification()
- `/src/lib/automation/pipeline.ts` — generateAnglesForRun, generateStoryboardForRun, generateContentForRun, synthesizeAudioForRun
- `/src/lib/automation/article-selector.ts` — selectArticle() based on automation criteria
- `/src/lib/automation/angle-selector.ts` — selectBestAngle() using House Lens
- `/src/lib/automation/scheduler.ts` — getDueAutomations() for cron-like scheduling

### Help & Onboarding
- `/src/app/dashboard/help/page.tsx` — Help documentation page
- `/src/components/help/FAQChatWidget.tsx` — Floating FAQ chatbot (Claude-powered)
- `/src/components/dashboard/OnboardingChecklist.tsx` — New user onboarding steps

### Article Detail
- `/src/app/dashboard/articles/[id]/page.tsx` — Article detail page (title from deep research, relevance signals)
- `/src/components/articles/ArticleDetailClient.tsx` — AI-extracted article sections (500-word limit)
- `/src/components/articles/ExpandableOrigin.tsx` — Expandable news origin with "More" toggle

---

## Code Patterns

### Error Handling
- API error responses surface actual error messages (not generic text) — check browser console/network tab.
- Wizard steps show previous valid data alongside error banners (don't gate display on `!error`).

### Server-Side Patterns
- Proxy for n8n webhooks (CORS bypass).
- Use `createServiceClient()` for RLS bypass (service role key).

### Frontend Patterns
- Progressive image loading: poll until ALL expected images arrive (not just first one).
- "X of Y" progress display for image generation.
- Three-way polling logic: all present → ready; partial → poll (skip webhook); zero → trigger webhook + poll.

### Design System (Redesign Feb 2026)
- **Brand Colors**: Red (#FF3C51) + Navy (#12122E), mapped to shadcn semantic tokens
- **Fonts**: Saira Semi Condensed (headings, 500/600/700 weights) + Montserrat (body, 400/500/600)
- **Font classes**: Use `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body
- **Components**: shadcn/ui (Button, Input, Tabs, Separator, Accordion, Badge, Switch, Label) — no more LegacyButton
- **Color tokens**: Use `bg-primary`, `text-primary`, `bg-secondary`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-card`, `border` (no raw `bg-brand`/`text-brand`)
- **NEVER use**: `text-neutral-*`, `bg-neutral-*`, `border-neutral-*` hardcoded colors — always use semantic tokens
- **NEVER use**: Glassmorphism (`bg-white/40 backdrop-blur-xl`, `bg-white/60`, `bg-white/80`) — use `bg-card`, `bg-muted/50`, `bg-background`
- **Dark surfaces**: Inside dark backgrounds (e.g. AudioPlayer), use `bg-white/10`, `bg-white/20` instead of `bg-muted`
- **Error states**: `bg-destructive/5 border-destructive/20 text-destructive`
- **Sidebar**: Navy with `--sidebar-*` tokens, 8 nav items + Help at bottom
- **Card radius**: Dashboard/Sources cards `rounded-[4px]`, others `rounded-lg`

---

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `OPENROUTER_API_KEY` | AI (Claude + Grok) |
| `DASHSCOPE_API_KEY` | TTS synthesis + Wan 2.6 T2I |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS (optional) |
| `FIGMA_API_URL` | `http://72.62.254.27:8200` |
| `N8N_GRAPHIC_WEBHOOK_URL` | Image generation |
| `VIDEO_WORKER_URL` | `http://72.62.254.27:3100` |
| `VIDEO_WORKER_SECRET` | Worker auth |
| `PEXELS_API_KEY` | B-roll search (optional) |
| `YT_PROXY_URL` | `http://136.113.202.246:3200` |
| `YT_PROXY_SECRET` | Proxy auth |
| `BYTEPLUS_AK/SK` | OmniHuman 1.5 (VPS) |
| `ARK_API_KEYS` | Comma-separated BytePlus API keys for multi-account load balancing (N keys = N×10 concurrent). Falls back to single-key env vars if unset. |
| `BYTEPLUS_MODELARK_API_KEY` | Seedance 1.5 T2V + Seedream T2I (single-account fallback; read first, falls back to `BYTEPLUS_API_KEY`) |
| `BYTEPLUS_WEBHOOK_SECRET` | BytePlus webhook auth token (optional — polling fallback if unset) |
| `MAX_GLOBAL_CONCURRENT_JOBS` | Global BytePlus concurrent limit (default: 10). Queue buffers excess. |
| `MAX_USER_CONCURRENT_IMAGES` | Per-user concurrent image gen limit (default: 4) |
| `YOUTUBE_CLIENT_ID/SECRET/REDIRECT_URI` | YouTube OAuth |
| `TIKTOK_CLIENT_KEY/SECRET/REDIRECT_URI` | TikTok OAuth |
| `FACEBOOK_APP_ID/SECRET/REDIRECT_URI` | Facebook OAuth |
| `INSTAGRAM_APP_ID/SECRET/REDIRECT_URI` | Instagram OAuth |
| `LINKEDIN_CLIENT_ID/SECRET/REDIRECT_URI` | LinkedIn OAuth |
| `X_CLIENT_ID/SECRET/REDIRECT_URI` | X/Twitter OAuth |
| `META_APP_ID/SECRET` | Meta token debug (used alongside Facebook OAuth) |
| `ENABLE_BUNDLE_CACHE` | Remotion bundle cache (default: true) (VPS) |
| `SCENE_CONCURRENCY` | Parallel scene processing limit (default: 2) (VPS) |
| `DASHSCOPE_CONCURRENCY` | DashScope API call limit (default: 4) (VPS) |
| `STRIPE_SECRET_KEY` | Stripe API secret key |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret |
| `STRIPE_PRICE_STARTER` | Stripe Price ID for Starter tier |
| `STRIPE_PRICE_BASIC` | Stripe Price ID for Basic tier |
| `STRIPE_PRICE_STANDARD` | Stripe Price ID for Standard tier |
| `STRIPE_PRICE_PRO` | Stripe Price ID for Pro tier |
| `STRIPE_PRICE_ENTERPRISE` | Stripe Price ID for Enterprise tier |

---

## Deployment

- **Vercel team**: a47-media, project: a47-newsroom-platform-andre
- **Auto-deploy**: Push to `main` triggers production
- **Node**: 24.x
- **Constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components

---

## Current Priorities

### 0. Hackathon Stress Testing (Active — March 28, 2026)

**Status**: Tier 1-2 complete, pending remaining tests + BytePlus concurrency confirmation.

**Branch**: `feat/stress-test-byteplus60` (local commit, not pushed — waiting for remaining tests)

**Test Results** (March 18-19):
- 151 real BytePlus videos: 148/151 (97.8% success), 60-concurrent run at 100%
- Webhook delivery: 92% on configured runs
- RLS isolation: 7/7 checks pass, zero data leakage
- Credit atomicity: No double-charges under 5 concurrent VUs
- Dashboard load: p95 993ms at 50 VUs (3 min sustained)
- Signup surge: 56 accounts in 2 min, Supabase rate limits work correctly

**Pending tests**: Parallel downloads, queue drain speed, credit atomicity under real latency, dashboard 100+ VUs, Vercel preview full pipeline. All run on localhost/preview (no production needed).

**Production contamination** (audited): 75 test users, 162 video rows, 50 credit rows — RLS-isolated, no user impact. 6 stuck mock videos fixed (marked failed). Cleanup script has `listUsers` pagination bug (needs fix before running).

**Key files**:
- Runbook: `docs/plans/2026-03-17-stress-test-runbook.md`
- Revert checklist: `scripts/stress-test/CHANGES-TO-REVERT.md`
- Readiness report: `docs/byteplus-readiness-report-march-2026.md`
- k6 scenarios: `scripts/stress-test/scenarios/`
- Solution docs: `docs/solutions/integration-issues/tier-2-platform-verification-k6-load-testing.md`, `docs/solutions/integration-issues/stress-test-production-contamination-audit-and-cleanup.md`

**Env vars for testing**: `USE_MOCK_PROVIDER=true` (mock mode), `MAX_GLOBAL_CONCURRENT_JOBS=50` (raised for load test). Never set on production.

**Before pushing**: Restore production guard on `stress-test-status/route.ts`, fix cleanup script pagination, run cleanup, verify zero test artifacts.

### 1. Brand Kit Integration (High)
Connect brand assets to content generation:
- Feed brand colors to AI prompts for visual content
- Use brand guidelines in storyboard/content generation
- Connect AI avatar to video generation workflows

### 2. Multi-Template Support (Medium)
Fix Figma template storage to support multiple templates per user:
- Backend needs to auto-append template_id to path_prefix
- OR frontend pre-generates template_id before calling convert

### 3. End-to-End Testing (Medium)
Verify complete workflow and edge cases:
- Full flow: dashboard → lens → article → angles → storyboard → content
- Test all regeneration flows and version navigation
- Verify n8n image generation (download individual/all, different formats)

**Recently Completed** (older entries in [docs/HISTORY.md](docs/HISTORY.md)):
- Context-aware prompt enhancement: Perplexity Sonar web search pre-pass for topic-specific prompts ("csgo gameplay", "F1 pit stop"). Haiku classifier gate skips generic prompts. New files: `topic-classifier.ts`, `search-topic-context.ts`. Also: queue drain on cancel fix, expandable prompt in lightbox, max concurrent videos warning, client-side 4MB file size validation. Documented in `docs/solutions/integration-issues/context-aware-prompt-enhancement-web-search-prepass.md`. (Mar 20, 2026)
- Hackathon stress testing Tier 1-2: 151 real BytePlus videos (97.8% success), 60-concurrent run at 100%. Tier 2: RLS isolation (zero violations), credit atomicity (no double-charge), dashboard load (p95 993ms at 50 VUs), signup surge (56 accounts, rate limits work). Mock provider for cost-free testing (`USE_MOCK_PROVIDER`). k6 load test framework with 9 scenario scripts. `completed_via` telemetry column (webhook vs poll tracking). `stress-test-status` endpoint with paginated `listUsers`. Full runbook at `docs/plans/2026-03-17-stress-test-runbook.md`. (Mar 18-19, 2026)
- BytePlus multi-account key rotation: `src/lib/ai/byteplus-accounts.ts` manages N API keys via `ARK_API_KEYS` env var (comma-separated). Least-loaded account selection with random tie-break. `account_index` column on `ai_video_generations` (`20260318_add_account_index.sql`). Drain and POST routes use per-account keys. Global limit auto-derives from `getAccountCount() × 10`. Verified with 2 accounts, 6 videos distributed 3/3. Plan: `docs/plans/2026-03-18-feat-byteplus-multi-account-key-rotation-plan.md`. Solution: `docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md`. (Mar 18, 2026)
- Parent video tracking: `parent_video_id` column on `ai_video_generations` (`20260317_add_parent_video_id.sql`, self-referencing FK). POST validates ownership. Best-effort update after insert. (Mar 18, 2026)
- AI Video error handling UX: Friendly error messages (7 categories via `categorizeVideoError()`), CancelledRow component (grey badge, prompt+thumbnail, retry/delete), FailedRow enhanced (thumbnail, credits badge, friendly label+suggestion). Cancel keeps row visible (soft-cancel → status update). Server-side: BytePlus error detail extraction in poll/webhook/submit paths. Cross-origin download fix (`downloadFile()` blob pattern). Plan: `docs/plans/2026-03-17-feat-ai-video-error-handling-ux-plan.md`. (Mar 18, 2026)
- Enhance-prompt over-enhancement fix: Vision pre-pass (Gemini 2.0 Flash for image context), duration-aware complexity scaling, maxTokens 2048→600, condensing fallback, "Less Is More" rules + anti-patterns. Aligned refine-prompt rules. Expanded Seedance guide with official BytePlus sections. Documented in `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md`. (Mar 17, 2026)
- AI Image Studio (`/dashboard/ai-images`): Full-stack text-to-image generation with BytePlus Seedream 5.0 Lite. Gallery-first masonry layout, batch generation (1-4), lightbox viewer, image-to-image reference support (`image` API param), per-user concurrency (max 4) + daily rate limit (20/day). DB-backed history, Supabase storage with user-scoped RLS. Branch: `feat/ai-image-studio`. (Mar 17, 2026)
- Seedance 1.5 reference image support: Optional reference image upload in AI Video Generator. Image influences style/subject without constraining frames — sent to BytePlus API content array without `role` field. Upload slot in Advanced options (not main form). Server-side validation, queue drain passthrough, DELETE cleanup, retry prefill. Branch: `feat/seedance-reference-image`. Plan: `docs/plans/2026-03-16-feat-seedance-reference-image-support-plan.md`. (Mar 16, 2026)
- AI Video global queue system: Postgres-backed queue for BytePlus concurrent limit. `drainPendingJobs()` with CAS guard, completion-triggered + cron (60s) drain, FIFO ordering, "Position N in queue" UI. `MAX_GLOBAL_CONCURRENT_JOBS` env var. Tested with limit=1. Branch: `feat/ai-video-queue-system`. Documented in `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md`. (Mar 16, 2026)
- Figma upload 413 fix: Created Server Action (`src/lib/figma/actions.ts`) to bypass Vercel's 4.5MB API route body limit. `next.config.js` `bodySizeLimit: '50mb'` only applies to Server Actions, not API Route Handlers. (Mar 13, 2026)
- Carousel `breaking_news_text` text duplication fix: Added `banner_frame` shape layer to template-layers.ts. Parent frame image has baked-in "BREAKING NEWS" text; `omit_text: true` skips ComfyUI overlay but baked text persists. The new shape covers it in live text mode. (Mar 13, 2026)
- AI Video hackathon scaling (PR #109): BytePlus webhook for instant completion (`/api/webhook/byteplus-video`), retry with exponential backoff (3× on 429/5xx), credit billing integration (upfront deduct → refund on failure), polling reduced 15s→60s (webhook handles fast path). Split-panel layout: 380px form left + scrollable history list right (VideoHistoryList/VideoRow replacing VideoLibraryGrid/VideoCard/VideoPreview). New env var: `BYTEPLUS_WEBHOOK_SECRET`. (Mar 12, 2026)
- AI Video Generator page (`/dashboard/ai-videos`): Full-stack text-to-video generation with Seedance 1.5 (BytePlus) and Wan 2.6 (DashScope). Backend polls provider API → downloads to Supabase `ai_videos` bucket. P1/P2 code review fixes: `maxDuration=120`, storage RLS policies, stale job cleanup, pagination, buffer optimization, poll debounce. Documented in `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`. (Mar 10, 2026)
- Carousel "Current" image tab fix + upload size fix: n8n `/public/` URL fix, array serialization fix, upload compression threshold 4MB→3.5MB, `MAX_FILE_SIZE` raised to 10MB client / 4MB server. (Mar 8, 2026)
- Merge regression fix (a8d56e0): PR #87 overwrote 76 files via "accept mine" merge. Restored 12 files. Documented in `docs/solutions/code-review/merge-conflict-accept-mine-silent-feature-reversion.md`. (Mar 7, 2026)
- Video pipeline speed optimization: Bundle cache (15-30s→0s), parallel scene processing (26.5min→8m52s), ultrafast intermediates, smart trim. Feature flags: `ENABLE_BUNDLE_CACHE`, `SCENE_CONCURRENCY`, `DASHSCOPE_CONCURRENCY`. (Mar 6, 2026)
- Carousel editor performance + banner text editing: React.memo, RAF-batched fontSize, imperative hover. Banner text layer on breaking_news templates. Banner frame changed from image→shape. (Mar 5, 2026)
- Carousel user image upload + n8n callback sourceImageUrls injection. (Mar 5, 2026)
- Server-side carousel text limit enforcement: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts`. (Mar 3, 2026)
- Carousel per-slide re-render 502 fix: Ported n8n workflow builder to VPS, new `/api/comfyui/render-slide` endpoint. (Mar 3, 2026)
- B-roll quality improvements: Smart timestamps, clip scorer title-match bonus, visual orchestrator hybrid queries, DataCard dim overlay. (Mar 1-2, 2026)
- Carousel fixes: Text truncation (maxTokens 4096→8192), Carousel 5 webhook, OmniHuman 429 timeout, VPS deployment stale dir. (Mar 1, 2026)

---

## Active Issues

- **API timeout handling** (P2): Content/storyboard routes missing `maxDuration` export — Vercel may kill long AI calls. Step7 lacks `AbortController`. Progress UI exists but backend timeout resilience incomplete.
- Mobile scroll performance (P3): No virtualization/lazy loading for large content displays. Low priority unless users report lag.

### Resolved (Verified Mar 12, 2026)
- ~~Run status mismatch~~ (026): Step6ReviewStoryboard now sets `'completed'` (was `'complete'`). Matches dashboard/library filters.
- ~~Pexels host allowlist bypass~~ (093): `clip-acquirer.ts` now uses `host === h || host.endsWith('.' + h)` for safe subdomain matching.
- ~~Wizard state loss~~ (028): `beforeunload` warning added to ContentWizard when article selected or runId exists.

- ~~n8n download/ZIP~~: Code fully implemented (`handleDownloadSingle`, `handleDownloadZip` in FinalContentDisplay). QA task only.
- ~~GoTrueClient warning~~: `@supabase/ssr` has built-in singleton pattern (`cachedBrowserClient`). No action needed.
- ~~Missing auth on API routes~~ (027): All `/api/runs/[id]/` routes now have `getUser()` + `publisher_id` ownership checks.
- ~~Audio storyboard exemption~~ (039): `isStoryboardExempt()` in `format-config.ts` exempts audio format.
- ~~brand_kits 406~~: `.eq('publisher_id', user.id)` + PGRST116 handling present in Step7.
- ~~library privacy~~: Library queries user's own `runs` (not `news` table). Dashboard has `source_type = editorial` filter.
