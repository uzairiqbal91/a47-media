# A47 Media Workbench

AI-powered content automation platform. News articles into multi-format content (video, audio, text, graphic) via "House Lens" brand voice system.

**Stack**: Next.js 14 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Detailed docs**: [Architecture & File Paths](docs/ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [History](docs/HISTORY.md)

## Quick Start

```bash
npm run dev                 # Dev server (http://localhost:3000)
npm run build              # Production build
vercel ls                  # Check deployment status
```

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates` (`?tab=brand-kit`), `/dashboard/library`, `/dashboard/help`

---

## Critical Gotchas

### Database
- **publishers table**: Query with `.eq('id', user.id)` -- NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)`. Handle PGRST116 -- `.single()` without filter causes 406.
- **Privacy filters**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for article queries.
- **RLS bypass**: `createServiceClient()` from `/src/lib/supabase/server.ts`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)` to lens queries.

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

### Git / Merge Safety
- **After pulling upstream**: Always run `git diff HEAD~1 HEAD --stat` to check scope. If unexpectedly large, investigate before continuing.
- **Never "accept mine" wholesale** on merge conflicts — inspect each file, especially files you didn't author.
- **Recovery**: `git show HEAD~1:<file>` to get pre-merge version, `git diff HEAD~1 HEAD -- <file>` to see what was removed.

### Figma
- Body size limit: `50mb` in `next.config.js`.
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
- `/src/lib/figma/` — types, api, template-storage, content-mapper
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
- **Sidebar**: Navy with `--sidebar-*` tokens, 8 nav items + Help at bottom
- **Card radius**: Dashboard/Sources cards `rounded-[4px]`, others `rounded-lg`

---

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `OPENROUTER_API_KEY` | AI (Claude + Grok) |
| `DASHSCOPE_API_KEY` | TTS synthesis |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS (optional) |
| `FIGMA_API_URL` | `http://72.62.254.27:8200` |
| `N8N_GRAPHIC_WEBHOOK_URL` | Image generation |
| `VIDEO_WORKER_URL` | `http://72.62.254.27:3100` |
| `VIDEO_WORKER_SECRET` | Worker auth |
| `PEXELS_API_KEY` | B-roll search (optional) |
| `YT_PROXY_URL` | `http://136.113.202.246:3200` |
| `YT_PROXY_SECRET` | Proxy auth |
| `BYTEPLUS_AK/SK` | OmniHuman 1.5 (VPS) |
| `ENABLE_BUNDLE_CACHE` | Remotion bundle cache (default: true) (VPS) |
| `SCENE_CONCURRENCY` | Parallel scene processing limit (default: 2) (VPS) |
| `DASHSCOPE_CONCURRENCY` | DashScope API call limit (default: 4) (VPS) |

---

## Deployment

- **Vercel team**: a47-media, project: a47-newsroom-platform-andre
- **Auto-deploy**: Push to `main` triggers production
- **Node**: 24.x
- **Constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components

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
- Carousel "Current" image tab fix + upload size fix: (1) n8n was sending `sourceImageUrls` without `/public/` in Supabase URL — fixed in n8n to use `/storage/v1/object/public/image_automation/{id}`. (2) n8n was sending `imageUrls`/`sourceImageUrls` as comma-joined strings instead of JSON arrays — fixed in n8n HTTP node with `JSON.stringify(Array.isArray(...) ? ... : ...split(','))`. (3) User image upload compression threshold lowered from 4MB → 3.5MB in `SeedreamImageField.tsx` so files compress below Vercel's 4.5MB API route limit; `MAX_FILE_SIZE` raised to 10MB since compression handles reduction. (Mar 8, 2026)
- Merge regression fix (a8d56e0): Commit "facebook integrated on frontend" (PR #87) overwrote 76 files via bad merge conflict resolution ("accept mine" on all files). Restored 12 files (+331/-12 lines): `globals.css` (7 @font-face declarations for Saira SemiCondensed + Montserrat Carousel), `FinalContentDisplay.tsx` (Edit Carousel button + runId prop), `FinalContentVersionedDisplay.tsx` / `ContentOutputView.tsx` / `Step7GenerateContent.tsx` (runId prop threading), `n8n-callback/route.ts` (sourceImageUrls injection + lenient auth), `n8n-images/route.ts` (callbackSecret + awaited fetch), `database.ts` (SlideLayerOverride interface + layer_overrides), `openrouter.ts` (callOpenRouterVision function + VISION_MODEL/YOUTUBE_VISION_MODEL constants + VisionContentPart type), `carousel-prompts.ts` / `SeedreamImageField.tsx` / `runs/[id]/content/route.ts` (carousel fixes). Recovery method: `git show HEAD~1:<file>` + `git diff HEAD~1 HEAD -- <file>`. Documented in `docs/solutions/code-review/merge-conflict-accept-mine-silent-feature-reversion.md`. (Mar 7, 2026)
- Video pipeline speed optimization (Phase 1+2): (1) **Bundle cache** — `bundle-cache.ts` caches Remotion webpack bundle at startup, reused for all renders (saves 15-30s/job). `getBundlePublicDir()` resolves runtime asset dir inside cached bundle. (2) **Parallel scene processing** — `concurrency.ts` with p-queue (`SCENE_CONCURRENCY=2`) processes scenes concurrently; `renderMutex` serializes CPU-bound Chromium renders. (3) **Ultrafast intermediates** — `-preset ultrafast -crf 23` for intermediate encodes (`USE_ULTRAFAST_PRESET=true`), normalizeVideo drops from 2-4s → 0.3-0.6s. (4) **Smart trim** — `trimToExactDuration()` uses stream copy when drift < 0.5s (`ENABLE_SMART_TRIM=true`). (5) **Skip redundant normalize** — `SKIP_REDUNDANT_NORMALIZE=true` skips normalization on clips already at 720x1280/30fps/yuv420p. **Critical bug fixed**: Remotion `staticFile()` resolves to `{bundleLocation}/public/`, not original `publicDir`. Per-render files must go into bundle's `public/` dir via `getBundlePublicDir()`. Documented in `docs/solutions/integration-issues/remotion-bundle-cache-public-dir-mismatch.md`. **Results**: Scene processing 26.5min → 8m52s, normalizes 2-4s → 0.3-0.6s, bundle 15-30s → 0s. Feature flags: `ENABLE_BUNDLE_CACHE`, `USE_ULTRAFAST_PRESET`, `SKIP_REDUNDANT_NORMALIZE`, `ENABLE_SMART_TRIM`, `SCENE_CONCURRENCY`, `DASHSCOPE_CONCURRENCY`. VPS backup at `/opt/a47-video-worker.bak-20260306/`. (Mar 6, 2026)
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

- **Run status naming** (P1): `Step6ReviewStoryboard` sets `'complete'`, content route sets `'completed'` — intentional dual-status but confusingly similar. Dashboard/library filter on `'completed'` only. Consider renaming `'complete'` → `'storyboard_approved'`.
- **Pexels host allowlist** (P1): `clip-acquirer.ts` line 385 uses `.endsWith(h)` for host validation — allows subdomain bypass (e.g. `evil-videos.pexels.com`). Fix: `host === h || host.endsWith('.' + h)`.
- **API timeout handling** (P2): Content/storyboard routes missing `maxDuration` export — Vercel may kill long AI calls. Step7 lacks `AbortController`. Progress UI exists but backend timeout resilience incomplete.
- Mobile scroll performance (P3): No virtualization/lazy loading for large content displays. Low priority unless users report lag.

### Resolved (Verified Mar 8, 2026)
- ~~n8n download/ZIP~~: Code fully implemented (`handleDownloadSingle`, `handleDownloadZip` in FinalContentDisplay). QA task only.
- ~~GoTrueClient warning~~: `@supabase/ssr` has built-in singleton pattern (`cachedBrowserClient`). No action needed.
- ~~Missing auth on API routes~~ (027): All `/api/runs/[id]/` routes now have `getUser()` + `publisher_id` ownership checks.
- ~~Audio storyboard exemption~~ (039): `isStoryboardExempt()` in `format-config.ts` exempts audio format.
- ~~brand_kits 406~~: `.eq('publisher_id', user.id)` + PGRST116 handling present in Step7.
- ~~library privacy~~: Library queries user's own `runs` (not `news` table). Dashboard has `source_type = editorial` filter.
