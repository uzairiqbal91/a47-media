# A47 Media Workbench

AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content (video, audio, text, graphic) while maintaining authentic brand voice through the "House Lens" system.

**Stack**: Next.js 14 + React 18 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

**Last Updated**: March 5, 2026

*See [HISTORY.md](../docs/HISTORY.md) for full session logs and resolved issues.*

---

## Quick Start

```bash
npm run dev                 # Start dev server (http://localhost:3000)
npm run build              # Production build
npx supabase start         # Local Supabase (optional)
vercel ls                  # Check deployment status (linked to a47-media team)
```

**Key URLs**:
- Dashboard: `/dashboard`
- Create content: `/dashboard/create`
- Templates & Brand Kit: `/dashboard/templates` (use `?tab=brand-kit` for brand assets)
- Library (Articles + History): `/dashboard/library`
- Help & Docs: `/dashboard/help`

**Key Commands**:
- Content wizard: 6-step flow (article → lens → angle → storyboard → content → generate)
- Figma plugin: Upload JSON from [Figma Community Plugin](https://www.figma.com/community/plugin/1601619411524108730)
- Web search: Grok live search → deep research → summarization

---

## ⚠️ Critical Gotchas

### Database Queries
- **publishers table**: Query with `.eq('id', user.id)` — NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is an unused text field (always NULL). All other tables correctly use `publisher_id` as a uuid FK.
- **brand_kits**: MUST include `.eq('publisher_id', user.id)` filter. Handle PGRST116 (no rows) — calling `.single()` without filter causes 406 error.
- **Privacy filters**: Use `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for all article queries in dashboard pages.
- **RLS bypass**: Import `createServiceClient()` from `/src/lib/supabase/server.ts` for service role operations (e.g., keyword search INSERT into `news`).

### TypeScript Constraints
- Use `Array.from(new Set())` instead of `[...new Set()]` to avoid iteration errors.
- `design-ref/` directory is excluded in `tsconfig.json` — it's Figma reference code, not part of the app build.

### AI Integration
- **All AI calls use OpenRouter**: Use `callOpenRouter()` from `@/lib/ai` — no direct OpenAI SDK usage in the project.
- **Grok online search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix enables live web + X/Twitter search).
- **JSON extraction**: `parseAIResponse()` has fallback regex to extract first `{...}` or `[...]` from responses with surrounding text.
- **Template limits**: `text_limits.max_characters` enforced alongside word counts — character limits take priority.
- **Server-side text enforcement**: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts` validates and smart-trims all carousel copy fields after AI generation. Trims at sentence boundaries when possible, word boundaries otherwise. Skips `credit` fields. Recalculates `word_counts`. Wired into both the content route and automation pipeline. Violations logged as `[Content Route] Text limit violations enforced`.
- **Carousel maxTokens**: Structure and copy generation both use `maxTokens: 8192` (increased from 4096). At 4096, carousel_7/10 JSON output was truncated mid-sentence — `jsonrepair` silently patched the broken JSON but incomplete text survived. Never reduce below 8192 for carousel generation.
- **Copy prompt template limits**: The copy step (step 2) receives a `templateLimitsLookup` with per-field `max_characters` from the DB. Built by `buildTemplateLimitsLookup()` (shared helper in `enforceTextLimits.ts`). Without this, the copy AI only sees step 1's output (which doesn't include character limits).

### n8n Webhooks
- **Fire-and-forget**: Step 7 triggers webhook, DB trigger auto-populates `generated_image_urls`, frontend polls progressively.
- **Smart retrigger**: "Check Again" button retriggers webhook only when zero images exist (partial = still working, don't retrigger).
- **Callback handler**: `/api/webhook/n8n-callback` accepts `{ runId, imageUrls, sourceImageUrls }`. The `sourceImageUrls` array contains Seedream AI-generated image URLs from Supabase `image_automation` bucket — these are injected into `carousel_copy.slides[i].content.image_url` for live text rendering in the carousel editor. Auth: `N8N_CALLBACK_SECRET` Bearer token (skipped if not configured for local dev).
- **Do NOT inject `news.image_scrape_url`**: Scraped article images are external URLs unreachable from VPS. Only Seedream URLs from the n8n callback should populate `image_url` in carousel_copy.

### Carousel Rendering — Two Separate Systems
- **NEVER call `/api/a47/render` for carousel slides**: That endpoint is for user-uploaded Figma templates only. Carousel slides are rendered by ComfyUI at `:8188` via the ported n8n workflow builder.
- **Routing rule**: Carousel per-slide re-render → `POST /api/comfyui/render-slide` (VPS :8200 → ComfyUI :8188 via workflow builder subprocess). Figma templates → `POST /api/a47/render`.
- **Workflow builder is a static registry**: `carousel_workflow_builder.js` on the VPS maps 25 template IDs to ComfyUI workflow JSON. Adding a new carousel template to Supabase alone is not enough — you must also add it to the JS file on VPS and restart the FastAPI server.
- **Storage path routing**: Initial renders → `Graphic/{runId}/` (triggers `on_graphic_image_upload` DB trigger). Per-slide re-renders → `GraphicEdits/{runId}/` (bypasses trigger, preserves positional array updates). See `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md`.
- **Field name alignment**: `carousel_copy.slides[i].content` keys must exactly match workflow builder input keys. Mismatches are silently ignored — no error, just blank values rendered.
- **End slides are not editable**: `slide_type === 'end_slide'` slides have no text inputs. Hide edit buttons and skip render requests for them.
- **Webhook trigger condition**: Uses `isCarouselFormat` check (not `graphic_structure` existence). The `storyboard` field in the webhook payload is optional — n8n queries `content_outputs` by `runId` directly.
- **API route table**: `/api/webhook/n8n-images/route.ts` queries `runs` table (NOT `content_runs` — that table doesn't exist).

### Video Pipeline (VPS)
- **FFmpeg `-shortest` is unreliable**: Never use `-shortest` with `-c:v copy` for duration control. Use explicit `trimToExactDuration()` (FFmpeg `-t` flag) instead. See `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`.
- **B-roll trimming**: B-roll concat is explicitly trimmed to TTS audio duration BEFORE `replaceAudio()` in both presenter and voiceover modes. Without this, `-shortest` silently fails and video plays with silence after TTS ends, causing voice inconsistency and caption misalignment.
- **On-cam audio replacement**: I2V generates its own synthesized audio track. `replaceAudio(i2vVideo, ttsOncamAudio)` is called BEFORE normalizing to ensure the TTS voice (not I2V model audio) plays during on-cam segments.
- **A/V sync**: All timing goes through `timing-orchestrator.ts` — never accumulate offsets manually. FFmpeg requires `setpts=PTS-STARTPTS` on both video+audio filters. See `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`.
- **Presenter selection**: User picks avatar, background, and voice in Step 3. Data flows: `runs` table (presenter_id, background_id, voice_name) → content route joins `presenters`+`presenter_backgrounds`+`presenter_composites` → builds `presenterConfig` payload → VPS worker uses for OmniHuman portrait, TTS voice, script expansion. Fallback: Ali + Voice Design voice if no presenter selected.
- **TTS voice routing**: `worker/pipeline/tts.ts` auto-detects voice type from ID prefix: `qwen-tts-vd-*` → Voice Design model (no instructions), `clone:*` → clone model, flash-only set → flash model, else → instruct model with delivery instructions. The `name` column in `tts_voices` IS the DashScope voice ID (e.g., "Neil" for stock, full `qwen-tts-vd-*` ID for Voice Design). Step 3 dropdown shows `description` as primary label for Voice Design voices.
- **OmniHuman 1.5**: BytePlus audio-driven talking head. Takes static portrait + TTS audio → generates lip-synced video with gestures. API: submit task → poll for result. Concurrency limit: 1 concurrent request (async mutex in `omnihuman.ts`). Per-scene independent generation — no pose continuity between scenes. `DEFAULT_TIMEOUT_MS = 600_000` (10 min) — increased from 3 min to prevent orphaned tasks blocking concurrency slot for hours. See `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`.
- **Crossfade transitions**: `xfadeConcat()` in `video.ts` uses FFmpeg `xfade` (video) + `acrossfade` (audio) with 0.4s dissolve between scenes. Falls back to hard-cut `concatCopy()` if clips are too short (<0.1s safe transition). Used for presenter/voiceover modes; kinetic uses hard-cut (no audio streams).
- **Scene duration**: Minimum 7s per presenter scene (storyboard prompt enforced), on-cam 5s per scene (script expander). Longer clips reduce OmniHuman pose discontinuities between scenes.
- **YouTube downloads blocked from Hostinger**: yt-dlp downloads are bot-blocked from Hostinger IP (`72.62.254.27`). **GCP proxy deployed** — Hostinger calls `POST /search-download` on GCP VM, which runs yt-dlp `ytsearch` and streams the clip back.
- **GCP YouTube Proxy** (`a47-yt-proxy`): Express server on `136.113.202.246:3200`, PM2 managed, Bearer token auth. Firewall: TCP 3200 from `72.62.254.27/32` only. SSH: `gcloud compute ssh a47-yt-proxy --zone=us-central1-c`. Project: `vida47`. Endpoints: `/search-download` (search + download in one call), `/download` (by video ID, backward compat).
- **Clip acquisition fallback chain**: GCP proxy search+download → Pexels API → T2I+Ken Burns. Single network hop — proxy searches and downloads in one call, returns `X-Video-Id` and `X-Video-Title` headers for logging. Local yt-dlp ytsearch fallback was removed (always bot-blocked from Hostinger IP).
- **Smart timestamps**: `worker/pipeline/smart-timestamp.ts` — 3-tier cascade to pick best starting timestamp in YouTube videos: Tier 1 (caption-based transcript analysis via Haiku), Tier 2 (vision frame probe — TODO), Tier 3 (fixed 5s fallback). **Tier 0 (Gemini) DISABLED** — Gemini via OpenRouter cannot watch YouTube URLs; it hallucinated plausible reasoning but always returned `startSec: 10`. See `docs/solutions/integration-issues/gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md`. Feature-gated: `ENABLE_SMART_TIMESTAMPS=true`.
- **720x1280 normalization**: `normalizeOnly()` in `clip-acquirer.ts` forces all clips to exact 720x1280 via `scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black` — uses decrease+pad to letterbox without stretching.
- **Dynamic on-cam/b-roll split**: `computeOnCamDuration()` in `scene-processor.ts` — 60/40 on-cam/b-roll target ratio with 3s minimum b-roll guarantee and 2s minimum on-cam. For short TTS (<8s), allocates all to on-cam.
- **Timestamp-aware dedup**: Dedup key changed from `videoId` to `videoId:startSec-endSec`. `isSegmentUsed()` helper checks overlap between video segments (1s tolerance). Allows reusing different segments of the same YouTube video across scenes.
- **Deeper search pool**: `MAX_CANDIDATES` in `clip-acquirer.ts` bumped from 5 to 8. More candidates for vision scoring to choose from.
- **Clip scoring title-match bonus**: `clip-scorer.ts` uses a dual approach — (1) clip titles shown to Haiku in the vision prompt so AI considers title + thumbnail together, (2) post-scoring keyword bonus via `extractKeywords()`: compares scene dialogue/visual brief keywords against candidate titles, +0.10 for 1 keyword match, +0.15 for 2+ matches. Applied before forbidden subjects floor. Pexels/T2I clips with null titles gracefully skip bonus. See `docs/solutions/logic-errors/clip-scorer-ignoring-title-relevance-bonus.md`.
- **Visual orchestrator B-roll queries**: `visual-orchestrator.ts` (Claude Sonnet 4.5) generates narrative-aware B-roll search queries per scene. YouTube-friendly system prompt rules enforce 3-6 word queries with concrete nouns. `applyVisualBrief()` uses hybrid query merge — interleaves expander entity queries (positions 0,2) with orchestrator narrative queries (positions 1,3) instead of full overwrite.
- **yt-dlp `--print` + `--no-simulate`**: When using `--print id --print title` alongside download args, yt-dlp skips the download unless `--no-simulate` is also passed. This is a critical flag for the `/search-download` endpoint.
- **B-roll logging**: `AcquiredClip` includes `videoId`, `videoTitle`, `query` fields. These flow through `scene-processor.ts` into `run-log.json` for debugging which YouTube videos were selected per clip.
- **YouTube cookies**: yt-dlp needs `cookies.txt` at `/opt/a47-video-worker/cookies.txt` (Netscape format). `COOKIES_AVAILABLE` is evaluated once at module load — must restart PM2 after placing/updating the file.
- **yt-dlp `--js-runtimes node`**: Required flag for YouTube extraction on VPS — without it, downloads fail silently.
- **CSP for video playback**: `next.config.js` includes `https://*.supabase.co` in `media-src` and `https://va.vercel-scripts.com` in `script-src`.
- **Concurrency limit**: `content_outputs` table has max 3 concurrent `processing` jobs per publisher. Stale `processing` rows (from crashed jobs) block new generations — fix by updating to `failed` status in Supabase.
- **VPS deploy gotcha**: When SCP'ing the `worker/` directory, it can create nested `worker/worker/` on VPS. Always verify source files on VPS match local, and check `dist/` output after `npm run build`. Use individual file SCP for reliability.
- **VPS deploy: stale remotion/ directory**: The VPS has a STALE root-level `/opt/a47-video-worker/remotion/` (old OverlayComposition code). **NEVER** use `cp -r remotion dist/` — it overwrites compiled JS with stale files, crashing the worker. Instead: `cp worker/remotion/components/*.tsx dist/remotion/components/ && cp worker/remotion/*.tsx dist/remotion/`. See `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md`.
- **Remotion overlay dim**: DataCard component has a self-contained black dim overlay (45% opacity) that fades in 6 frames before the card and fades out with it. Only activates when a DataCard is on screen — no dimming for other overlay types.

### Figma Integration
- **Body size limit**: `next.config.js` has `experimental.serverActions.bodySizeLimit: '50mb'` for large template JSONs.
- **Ownership**: All Figma API routes check `user_templates.user_id = auth.uid()` for RLS.

---

## Database Conventions

### Schema Rules
- **RLS on all tables**: `templates` (read-only), `user_templates` (owner CRUD), `artifacts` (UPDATE/DELETE by owner).
- **Artifact versioning**: Partial unique index enforces one active version per `(run_id, artifact_type)`. Use `is_active`, `is_definitive`, `version_number` flags.
- **Carousel storage**: Uses `carousel_structure` + `carousel_copy` JSONB columns (`content` column is null).
- **Lens storage**: JSON-first via `json_payload` column (6 sections: Brand Voice, Core Values, Content Strategy, Formatting Rules, Content Signals, Tone).
- **Soft-delete (lenses)**: `archived_at TIMESTAMPTZ DEFAULT NULL` — always add `.is('archived_at', null)` to lens queries. Exception: Library/History pages JOIN to archived lenses to show "(Archived)" badge. Archive endpoint (`POST /api/lens/[id]/archive`) returns 409 when blocked by active automations or default lens. Shared types in `src/types/lens.ts`.

### Key Columns
- **news.source_type**: `'editorial'` (A47 feed/n8n) vs `'user_search'` (keyword search).
- **templates.selection_criteria**: JSONB with `slide_types`, `tone`, `content_signals`, `categories`, `priority`.
- **templates.text_limits**: JSONB with `max_characters` per field.

### Triggers
- **on_graphic_image_upload**: Auto-populates `content_outputs.generated_image_urls` when images uploaded to `A47/Graphic/` bucket.

### Safe ID Generation
- **Keyword search**: Use epoch seconds + random offset (~1.7B range) to avoid collision with n8n's sequential integers.

---

## AI System Reference

### Models
- **Primary**: Claude Sonnet 4.5 via OpenRouter
- **Search**: Grok 4.1 Fast (`:online` for live web)
- **Deep research**: Grok 4.1 Fast (multi-turn)
- **Summarization**: Claude Sonnet 4.5
- **TTS (DashScope stock)**: Qwen3-TTS-Instruct-Flash via DashScope (audio synthesis, supports delivery instructions)
- **TTS (Voice Design)**: Qwen3-TTS-VD-2026-01-26 via DashScope (custom voices for Ali/Aisha — personality baked in, no instructions needed)
- **TTS (ElevenLabs)**: eleven_multilingual_v2 via ElevenLabs API (audio synthesis, 2000 char chunks)
- **I2V (presenter)**: BytePlus OmniHuman 1.5 (audio-driven talking head — replaces DashScope wan2.6-i2v)

### Prompt Structure
All prompts importable from barrel: `import { GENERATE_ANGLES } from '@/lib/ai'`

**Prompt Files**:
- `wizard-prompts.ts` — GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT
- `carousel-prompts.ts` — GENERATE_CAROUSEL_STRUCTURE_DYNAMIC (function), GENERATE_CAROUSEL_COPY
- `audio-prompts.ts` — GENERATE_SHORT_AUDIO, getAudioFormatPrompt(), getAudioFormatMaxTokens()
- `infographic-prompts.ts` — GENERATE_INFOGRAPHIC_PROMPT
- `lens-prompts.ts` — SAMPLE_EXTRACTION_PROMPT, QA_GENERATION_PROMPT, TEST_TRANSFORM_PROMPT
- `search-prompts.ts` — SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM, buildDeepResearchUser, SUMMARY_AGENT_SYSTEM
- `video-storyboard-prompt.ts` — buildVideoStoryboardPrompt(videoType), GENERATE_VIDEO_STORYBOARD
- `help-prompts.ts` — FAQ_CHATBOT_SYSTEM_PROMPT
- `article-prompts.ts` — ARTICLE_EXTRACTION_PROMPT (structured news analysis, 500-word limit)
- `duration-parser.ts` — parseDurationSeconds() utility

### Template Selection Logic
- Query templates at runtime from DB (only `status = 'WORKING'` AND `selection_criteria IS NOT NULL`).
- `selection_criteria.priority`: 1 = highest preference when multiple templates match.
- **news_carousel_4 gate**: Only selected when article has substantial formal quote (60-64 words worth).

### Content Quality Rules
- **Character limits**: Enforced server-side via `enforceTextLimits()` after AI generation + in AI prompts. Char limits take priority over word counts.
- **Smart trim priority**: Sentence boundary > word boundary > hard cut. The `credit` field is never trimmed.
- **Minimum word counts**: Enforced to prevent under-filled templates with ugly empty space.
- **Credit fields**: Always "A47 News" (hardcoded in prompt instruction, excluded from server-side trimming).

---

## Key File Paths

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
- `/src/lib/ai/openrouter.ts` — callOpenRouter, callOpenRouterImageGen, parseAIResponse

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
- `/src/lib/figma/` — types, api, template-storage, content-mapper
- `/src/components/figma/` — UI components for template editing/rendering
- `/src/app/api/figma/` — Proxy routes with ownership checks (to `http://72.62.254.27:8200`)

### Video Pipeline (VPS Worker)
- `/worker/server.ts` — Express server, job queue, FFmpeg pipeline
- `/worker/script-expander.ts` — AI expands storyboard beats → scene instructions
- `/worker/scene-processor.ts` — TTS + I2V/T2I per scene (presenter/voiceover/kinetic modes)
- `/worker/pipeline/clip-acquirer.ts` — B-roll clip acquisition (YouTube → Pexels → T2I+Ken Burns fallback), 720x1280 normalization, timestamp-aware dedup
- `/worker/pipeline/smart-timestamp.ts` — AI timestamp selection cascade (transcript → fixed fallback; Gemini tier disabled)
- `/worker/pipeline/clip-scorer.ts` — Claude Haiku vision scoring of B-roll candidates (title-match relevance bonus + dedup/continuity penalties)
- `/worker/pipeline/visual-orchestrator.ts` — Claude Sonnet narrative-aware B-roll query generation per scene
- `/worker/types.ts` — VideoTypeConfig, SceneInstruction, OverlayIntent types
- `/worker/remotion/` — Remotion compositions (captions, text cards, overlays)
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
- **Sidebar**: Navy sidebar with `--sidebar-*` CSS tokens, collapsible icon-only mode
- **Sidebar nav**: 8 items (Dashboard, Create, Library, House Lens, Brand Knowledge, Templates, Automations, Video) + Help link at bottom — no Sources in sidebar
- **Card radius**: Dashboard/Sources cards use `rounded-[4px]`, most other cards use default `rounded-lg`

### CSS Utilities
- `.text-selection-brand` — Brand-colored text selection
- `.scrollbar-thin` — Thin custom scrollbar
- `.no-scrollbar` — Hidden scrollbar
- `.focus-ring` — Consistent focus ring styling
- `.transition-smooth` — Standard 300ms ease-out transition
- `.border-glow-hover` — Subtle border glow on hover

---

## Environment Variables

All server-side only:
- `OPENROUTER_API_KEY` — OpenRouter API access
- `DASHSCOPE_API_KEY` — Alibaba DashScope API key for Qwen3-TTS audio synthesis
- `ELEVENLABS_API_KEY` — ElevenLabs API key for TTS audio synthesis (optional, enables ElevenLabs voices)
- `FIGMA_API_URL=http://72.62.254.27:8200` — Figma backend proxy
- `N8N_GRAPHIC_WEBHOOK_URL` — n8n graphic generation webhook
- `VIDEO_WORKER_URL=http://72.62.254.27:3100` — VPS video worker endpoint
- `VIDEO_WORKER_SECRET` — Shared secret for worker authentication
- `PEXELS_API_KEY` — Pexels API key for B-roll video clip search (optional, graceful degradation to T2I)
- `YOUTUBE_API_KEY` — **No longer needed** (removed YouTube Data API v3; GCP proxy uses yt-dlp native search instead)
- `YT_PROXY_URL=http://136.113.202.246:3200` — GCP YouTube download proxy (deployed, `a47-yt-proxy` VM)
- `YT_PROXY_SECRET` — Shared secret for GCP proxy Bearer auth (deployed)
- `BYTEPLUS_AK` — BytePlus Access Key for OmniHuman 1.5 API (VPS worker)
- `BYTEPLUS_SK` — BytePlus Secret Key for OmniHuman 1.5 API (VPS worker)
- `createServiceClient()` — Uses service role key to bypass RLS

---

## Vercel Deployment

- **Team**: a47-media (linked via `vercel link`)
- **Project**: a47-newsroom-platform-andre
- **Auto-deploy**: Pushes to `main` trigger production deployments via GitHub integration
- **CLI**: `vercel ls` to check status, `vercel inspect <url>` for details, `vercel logs <url>` for build logs
- **Node version**: 24.x (configured in `.vercel/project.json`)
- **Next.js 16 constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components — import client components directly instead

---

## Current Priorities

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

**Recently Completed**:
- Carousel editor performance + banner text editing: **Performance** — (A1) Removed VPS re-fetch on banner_frame/logo drag (only base_image triggers re-fetch now), (A2) `React.memo` on KonvaCanvas, EditorCanvas, PropertiesPanel, SlideStrip, EditorToolbar, (A3) RAF-batched fontSize writebacks (N re-renders → 1 per frame), (A4) debounced ResizeObserver (100ms), (A5) imperative hover updates via `useRef` + `batchDraw()` (no React re-render on hover). **Banner text** — (B1) Added `banner_text` editable text layer to all 3 breaking_news templates in `template-layers.ts` (left-aligned, Saira SemiCondensed 700, white, zIndex 2 above banner_frame). (B2) Default "BREAKING NEWS" injected on init in CarouselEditor.tsx. (B3) VPS `carousel_workflow_builder.js` updated with `banner_text` layer config + `addTextLayer()` calls for all 3 templates. **Banner frame fix** — Changed `banner_frame` from `type: 'image'` (Figma PNG with baked-in text) to `type: 'shape'` with `fillColor: '#FF3C51'` — KonvaCanvas renders a clean red Rect in live text mode, eliminating baked text showing through. Actual Figma PNG dimensions are 385x60 (not 960x80). VPS `omit_text` guard kept on banner_frame so text-free BG skips it. Also fixed SeedreamImageField hydration warning with `suppressHydrationWarning`. All deployed to VPS. (Mar 5, 2026)
- Carousel user image upload: Added "Upload Your Own" tab to `SeedreamImageField` — users can click-to-browse or drag-and-drop JPEG/PNG/WebP images (5MB max). New API route `POST /api/carousel/upload-image` uploads to Supabase `ai-generated-images/uploads/{userId8}_{timestamp}.{ext}`. Includes HEIC-specific error message for iPhone users. Uses same `onImageSelect(url)` callback as AI generation — downstream re-render, text-free BG, and save all work identically. (Mar 5, 2026)
- n8n callback sourceImageUrls injection: Rewrote `/api/webhook/n8n-callback` to accept optional `sourceImageUrls` array from n8n. These Seedream AI-generated URLs from Supabase `image_automation` bucket are injected into `carousel_copy.slides[i].content.image_url` so the carousel editor can fetch text-free backgrounds for live text mode. Removed the incorrect `news.image_scrape_url` injection from content route and pipeline (external URLs are unreachable from VPS). n8n workflow needs HTTP Request node alongside Respond to Webhook to POST callback with `{ runId, imageUrls, sourceImageUrls }`. Auth: `N8N_CALLBACK_SECRET` Bearer token. (Mar 5, 2026)
- Server-side carousel text limit enforcement: Added `enforceTextLimits()` utility in `src/lib/templates/enforceTextLimits.ts`. Validates all carousel copy fields against template `max_characters` and `max_words` after AI generation, before DB insert. Smart-trims at sentence boundaries (prefers complete sentences), falls back to word boundary + period. Skips `credit` fields, recalculates `word_counts`. Also extracted `buildTemplateLimitsLookup()` as shared helper (DRYs content route + automation pipeline). Wired into both `content/route.ts` (line ~531) and `automation/pipeline.ts` (line ~568). Root cause: AI (Sonnet 4.5) generated 121 chars for a 94-char field; n8n's own truncation stripped the last word while keeping the period, producing "...was never the." instead of "...was never the target." Debug: `docs/debug/carousel-text-truncation-run-d4c00a72.md`. (Mar 3, 2026)
- B-roll quality & smart timestamp improvements: (1) Smart timestamps via `smart-timestamp.ts` — caption-based transcript analysis picks relevant timestamps instead of fixed 5s offset (Gemini tier disabled due to hallucination — always returned 10s via OpenRouter). (2) 720x1280 forced normalization via scale+pad in `normalizeOnly()`. (3) Dynamic on-cam/b-roll split via `computeOnCamDuration()` (60/40 ratio, 3s min b-roll). (4) Timestamp-aware dedup — `isSegmentUsed()` allows different segments of same video across scenes. (5) Deeper search pool — MAX_CANDIDATES 5→8. (6) Highlight snippeting enabled. Feature flags: `ENABLE_SMART_TIMESTAMPS=true`, `ENABLE_HIGHLIGHT_SNIPPETING=true`, `ENABLE_MULTI_ORIENTATION_BROLL=false`. All deployed to VPS. Documented in `docs/solutions/integration-issues/gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md`. (Mar 2, 2026)
- Carousel text truncation fix: `maxTokens` increased from 4096 → 8192 for both structure and copy carousel generation steps (in `content/route.ts` and `automation/pipeline.ts`). Root cause: carousel_7/10 JSON exceeded 4096 tokens, `jsonrepair` silently patched broken JSON but incomplete sentences survived. Also injected `templateLimitsLookup` with per-field `max_characters` into the copy prompt so step 2 has actual DB character limits. (Mar 1, 2026)
- B-roll clip scorer title-match relevance bonus: `clip-scorer.ts` now considers candidate titles — shown to Haiku vision + keyword extraction bonus (+0.10 for 1 match, +0.15 for 2+). Fixes topically-perfect YouTube clips losing to generic Pexels stock footage. `clip-acquirer.ts` passes `candidateTitles` to `scoreClips()`. Documented in `docs/solutions/logic-errors/clip-scorer-ignoring-title-relevance-bonus.md`. Deployed to VPS. (Mar 1, 2026)
- Visual orchestrator B-roll quality fixes: YouTube-friendly system prompt rules in `visual-orchestrator.ts` + hybrid query merge in `applyVisualBrief()` (interleaves entity queries at positions 0,2 with narrative queries at 1,3). Run analysis confirmed dramatic improvement in B-roll relevance. (Mar 1, 2026)
- DataCard dim overlay: Soft black background overlay (45% opacity) fades in before DataCard appears and fades out when it exits. Self-contained in `DataCard.tsx` — only activates for data cards. Deployed to VPS. (Mar 1, 2026)
- Carousel per-slide re-render 502 fix: `render-slide` route was calling `/api/a47/render` (Figma backend) instead of `/api/comfyui/render-slide` (ComfyUI). Fix: ported 144KB n8n workflow builder JS to VPS as `carousel_workflow_builder.js`, added `POST /api/comfyui/render-slide` FastAPI proxy endpoint (node subprocess → ComfyUI → Supabase upload), updated Next.js route to inject logo from `brand_kits` + credit fallback, use `GraphicEdits/{runId}/` path to bypass `on_graphic_image_upload` DB trigger. Also consolidated 3 edit buttons → single "Edit Slide X" below thumbnails, hidden on end slides. End-to-end test passed. Documented in `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md`. (Mar 3, 2026)
- Carousel 5 webhook fix: n8n webhook wasn't triggering for Carousel 5 format. Root cause: condition checked `wizardData.storyboard?.graphic_structure` (can be null) instead of `isCarouselFormat`. Also fixed wrong table name `content_runs` → `runs` in `/api/webhook/n8n-images/route.ts`. (Mar 1, 2026)
- BytePlus OmniHuman 429 timeout fix: Increased `DEFAULT_TIMEOUT_MS` from 180,000ms (3 min) to 600,000ms (10 min) in `omnihuman.ts`. Client-side timeout was creating orphaned tasks that blocked BytePlus concurrency slot for hours. Documented in `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`. (Mar 1, 2026)
- VPS deployment fix: Discovered stale root-level `remotion/` directory was overwriting compiled JS during `cp -r remotion dist/`. Fixed deploy command to explicitly copy from `worker/remotion/`. Documented in `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md`. (Mar 1, 2026)
- Voice Design custom voices for Ali & Aisha: Created via DashScope Voice Design API (`qwen3-tts-vd-2026-01-26`), baked-in personality/prosody. Voice IDs stored in `tts_voices` table, `presenters.default_voice` updated. TTS pipeline auto-routes `qwen-tts-vd-*` voices to Voice Design model. Step 3 dropdown shows description as primary label for design voices, sorted to top. (Feb 26, 2026)
- OmniHuman 1.5 integration: BytePlus audio-driven talking head replaces DashScope wan2.6-i2v for presenter on-cam clips. `worker/pipeline/omnihuman.ts` handles submit→poll→download with concurrency mutex (1 concurrent request). Signed requests via `byteplus-signer.ts`. (Feb 26, 2026)
- Crossfade scene transitions: `xfadeConcat()` in `video.ts` — FFmpeg `xfade`+`acrossfade` with 0.4s dissolve between scenes. Hides OmniHuman pose discontinuities. Falls back to hard-cut on failure. Used for presenter/voiceover; kinetic stays hard-cut. (Feb 26, 2026)
- Longer on-cam clips: `onCamDurationSec` increased from 3→5s in script expander, minimum scene duration raised to 7s in storyboard prompt. Reduces cut frequency by ~40%, giving OmniHuman gestures time to settle. (Feb 26, 2026)
- Video quality brainstorm: `docs/brainstorms/2026-02-25-video-quality-review-brainstorm.md` — 4 issues (robotic voice, avatar-voice mismatch, hand discontinuity, format variety) with priority matrix and phased improvement plan. (Feb 25-26, 2026)
- GCP YouTube download proxy deployed: Express proxy on `a47-yt-proxy` VM (`136.113.202.246:3200`), PM2 managed, Bearer auth, firewall-restricted to Hostinger IP. clip-acquirer.ts integrated with proxy-first fallback chain. End-to-end tested — 3/5 B-roll clips via proxy in test run. (Feb 25, 2026)
- GCP YouTube download proxy plan: Architecture, VM setup guide, security hardening. See `docs/plans/2026-02-24-feat-gcp-youtube-download-proxy-plan.md` (Feb 24, 2026)
- YouTube Data API v3 replaced with GCP proxy search: Removed `searchYouTube()`, `YOUTUBE_API_KEY`, quota tracking. New `downloadViaProxySearch()` calls `POST /search-download` on GCP proxy — yt-dlp native `ytsearch` (better relevance, no quota). `AcquiredClip` now includes `videoId`, `videoTitle`, `query` for run log traceability. (Feb 25, 2026)
- YouTube cookies fix: yt-dlp `--cookies` flag deployed + cookies.txt on VPS + PM2 restart to pick up file (Feb 24, 2026)
- A/V sync timing orchestrator: `timing-orchestrator.ts` as single source of truth for scene offsets, whisper.cpp word-level timestamps, FFmpeg PTS reset flags, replaced 3 independent offset accumulators (Feb 24, 2026)
- Performance analysis documented: 7 bottlenecks identified (Remotion re-bundle 15-30s, sequential scenes 60-120s, redundant normalizeVideo 20-40s) — see `video-pipeline-performance.md` memory file (Feb 24, 2026)
- B-roll duration trim fix: explicit `trimToExactDuration()` after `concatClips()` in all 3 modes — FFmpeg `-shortest` is unreliable with `-c:v copy` (Feb 24, 2026)
- Vercel Analytics CSP fix: added `https://va.vercel-scripts.com` to `script-src` in `next.config.js` (Feb 24, 2026)
- Video polling UI fix: `setIsGenerating(false)` before `startPolling()` in Step6 video branch (Feb 24, 2026)
- B-roll clip acquisition: YouTube (yt-dlp) → Pexels API → T2I+Ken Burns per-clip fallback chain, streaming downloads, Zod API validation, URL allowlist, yt-dlp cache, query sanitization (Feb 24, 2026)
- News detail page improvements: title from deep research, expandable origin, 500-word extraction limit, relevance signals strip (Feb 23, 2026)
- Automation wireup: wizard 8→5 steps, Run Now, validation before toggle, execution engine with article/angle selection, help docs, credit system, onboarding checklist, FAQ chatbot (Feb 22, 2026)
- Wizard right panel redesign: 40/60 split layout, AnimatePresence transitions, RecipeCard context accumulator, per-step detail views (Feb 22, 2026)
- Video pipeline fixes: CSP media-src for Supabase video playback, video player on history page, storyboard maxTokens 6144→8192 for video (Feb 21, 2026)
- Video automation pipeline: dynamic video types (presenter/voiceover/kinetic), VPS worker integration, frontend polling (Feb 21, 2026)
- Platform redesign Phases 11-22: full Figma design parity, semantic tokens, glassmorphism removal, sidebar/header/landing/auth/settings/lens/library/automations (Feb 20, 2026)
- Audio content generation pipeline: Short Audio format with structured JSON script + Qwen3-TTS synthesis (Feb 19, 2026)
- Video script route migrated from OpenAI to OpenRouter (Feb 19, 2026)
- Search card UX: expandable cards with executive summary (Feb 11, 2026)
- Smart retrigger: "Check Again" button now retriggers n8n webhook when zero images (Feb 11, 2026)
- Keyword web search (Feb 10, 2026)
- Carousel copy quality fixes (Feb 10, 2026)
- Figma template integration (Feb 6, 2026)

---

## Active Issues

### Medium Priority
- **n8n download testing**: Individual/batch download and ZIP format handling need verification.
- **Mobile scroll performance**: Large content may lag; consider virtual scrolling.
- **API timeout handling**: Long AI generation needs progress indicators.

### Low Priority
- **Multiple GoTrueClient warning**: Cosmetic console warning; implement singleton pattern.

---

## Development Workflow

### Content Generation Flow (40/60 Split Layout)
1. **Step 1**: Select article (browse A47 feed OR keyword search web) — right panel: empty
2. **Step 2**: Select House Lens (brand voice filter) — right panel: RecipeCard (article context)
3. **Step 3**: Select format + angle (AI-generated perspectives) — right panel: RecipeCard (article + lens + format)
4. **Step 4**: Select angle — right panel: AngleDetailView (full angle detail)
5. **Step 5**: Review storyboard (TOC left, section detail right) — right panel: StoryboardSectionView
6. **Step 6-7**: Generate & refine content — right panel: ContentOutputView

### Keyword Search Flow
1. User enters keyword → Grok live search (`:online` model)
2. Parallel URL verification (HEAD requests filter fakes)
3. User selects articles → scrape for hero images
4. Grok deep research (multi-turn) → Claude summarization
5. INSERT into `news` with `source_type = 'user_search'`
6. Enter normal wizard flow (Steps 2-6)

### Video Generation Flow
1. Select article → lens → angle → **Video** format + video type (presenter/voiceover/kinetic)
2. Storyboard generates video-specific structure (`video_structure` with scenes/beats)
3. Content route fires-and-forgets to VPS worker (`POST /jobs`)
4. VPS worker: script expansion → TTS (Voice Design or stock) → OmniHuman I2V + clip acquisition (parallel) → FFmpeg crossfade stitch → Remotion overlays → upload
   - **Clip acquisition** (per clip): GCP proxy search+download → Pexels API → T2I+Ken Burns
   - AI generates `brollVideoQueries` per scene; clip-acquirer tries each source in priority order
5. Frontend polls `content_outputs` for `video_status`, `video_progress`, `video_stage`
6. When complete: video player with download/open buttons (history page + Step 7)
7. CSP `media-src` includes `https://*.supabase.co` for video playback

### Figma Template Flow
1. Install [Figma Community Plugin](https://www.figma.com/community/plugin/1601619411524108730)
2. Run plugin in Figma → export JSON
3. Upload to `/dashboard/templates/plugin`
4. Edit layer mappings (text fields, images)
5. Render test image
6. Templates stored in `figma_templates` bucket with RLS

---

## Business Rules

- **Human-in-the-loop always**: AI assists, humans approve
- **Quality over speed**: No compromise on output quality
- **Voice is sacred**: House Lens is the brand voice filter
- **Format-native thinking**: Each format has unique structure and patterns
- **Transparent AI**: Show AI reasoning and allow editing at every step
