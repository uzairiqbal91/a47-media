# A47 Media Workbench - Project History

*Last Updated: March 18, 2026*

## Version History

### v0.1 (Jan 2025)
Marketing landing page, authentication system, House Lens CRUD, database schema, initial deployment.

### v0.2 (Jan 26, 2025)
User dashboard, complete 7-step wizard, full AI integration (angles, styles, storyboards, content), history tracking, lens creation via Q&A and sample seeding. **Status**: Production-ready with 7 active users.

### v0.3 (Jan 27-29, 2025)
Lens architecture overhaul (JSON-first storage), 6-section structured editor, iterative workflow (draft → test → definitive), artifact versioning, format-specific storyboards for all 4 formats.

### v0.4 (Jan 30, 2025)
Storyboard optimization (59% prompt reduction), inline editing for all formats, content refinement system with 6 presets, Settings/Help pages, n8n webhook integration for image generation, Brand Kit and Automations UI.

### v0.5 (Jan 31, 2025)
Full rebrand to "A47 Media Workbench", dashboard redesign (two-column layout), navigation simplification (10→5 items), Library page combining Articles + History, auth pages alignment.

### v0.6 (Feb 2, 2025)
Carousel content generation (two-step: structure → copy), n8n webhook timing fix (moved from Step 6 to Step 7), traceability IDs in carousel JSON. Added `carousel_structure` and `carousel_copy` JSONB columns to `content_outputs`.

### v0.7 (Feb 6, 2025)
Dynamic template selection with `selection_criteria` JSONB column. Replaced hardcoded template list with runtime DB queries. Created `/src/lib/templates/` module for template querying and formatting.

### v0.8 (Feb 9, 2025)
Wizard reduced from 7 steps to 6 (removed Step 5: Style Selection — folded into storyboard generation). AI prompt refactor: deleted monolithic `system-prompts.ts`, split into domain-specific files. DB trigger `on_graphic_image_upload` auto-populates `generated_image_urls`. Progressive image loading with "X of Y" progress.

### v0.9 (Feb 6, 2026)
Full Figma template integration: upload JSON → edit layers → render images. Per-user template ownership via `user_templates` table with RLS. `figma_templates` storage bucket.

### v1.0 (Feb 9-10, 2026)
Figma plugin page linked to Figma Community. Keyword web search: Grok live search → URL verification → scrape + deep research → Claude summarization → insert into `news` table. Carousel copy quality fixes (character limits, minimum word counts, credit field enforcement). Body size limit fix for large Figma JSON uploads.

### v1.1 (Feb 11 - Feb 28, 2026)
- **Text content generation** (Feb 11-13): Blog Post Long/Short, LinkedIn Post, Newsletter, Tweet Thread. Text formats skip storyboard — angle as creative brief. Upstream merge from Ken.
- **Platform redesign** (Feb 19-20): Full Figma design parity (Phases 11-22). Semantic color tokens, glassmorphism removal, sidebar/header/landing/auth/settings/lens/library/automations redesign. Brand colors Red (#FF3C51) + Navy (#12122E).
- **Audio content generation** (Feb 19): Short Audio format with structured JSON script + Qwen3-TTS synthesis via DashScope.
- **Video automation pipeline** (Feb 21): Dynamic video types (presenter/voiceover/kinetic), VPS worker integration, frontend polling. CSP media-src fix.
- **Wizard right panel redesign** (Feb 22): 40/60 split layout, AnimatePresence transitions, RecipeCard context accumulator, per-step detail views.
- **Automation wireup** (Feb 22): Wizard 8→5 steps, Run Now, validation before toggle, execution engine with article/angle selection, help docs, credit system, onboarding checklist, FAQ chatbot.
- **News detail page** (Feb 23): Title from deep research, expandable origin, 500-word extraction limit, relevance signals strip.
- **B-roll clip acquisition** (Feb 24): YouTube (yt-dlp) → Pexels API → T2I+Ken Burns per-clip fallback chain, streaming downloads, Zod API validation, URL allowlist, yt-dlp cache, query sanitization.
- **A/V sync timing orchestrator** (Feb 24): `timing-orchestrator.ts` as single source of truth for scene offsets, whisper.cpp word-level timestamps, FFmpeg PTS reset flags.
- **GCP YouTube download proxy** (Feb 24-25): Express proxy on `a47-yt-proxy` VM (`136.113.202.246:3200`), PM2 managed, Bearer auth. Replaced YouTube Data API v3 with yt-dlp native `ytsearch` (better relevance, no quota).
- **OmniHuman 1.5 integration** (Feb 26): BytePlus audio-driven talking head replaces DashScope wan2.6-i2v for presenter on-cam clips. Concurrency mutex (1 concurrent request). Signed requests via `byteplus-signer.ts`.
- **Voice Design custom voices** (Feb 26): Ali & Aisha voices via DashScope Voice Design API (`qwen3-tts-vd-2026-01-26`). Baked-in personality/prosody. TTS pipeline auto-routes to Voice Design model.
- **Crossfade scene transitions** (Feb 26): `xfadeConcat()` with 0.4s dissolve between scenes. Hides OmniHuman pose discontinuities.
- **Longer on-cam clips** (Feb 26): 3→5s `onCamDurationSec`, minimum scene duration 7s. Reduces cut frequency ~40%.
- **Misc fixes**: Vercel Analytics CSP, video polling UI, YouTube cookies, B-roll duration trim, video script route migrated from OpenAI to OpenRouter.

### v1.2 (Mar 1-8, 2026)
- **Carousel fixes** (Mar 1): Text truncation fix (maxTokens 4096→8192), Carousel 5 webhook fix, OmniHuman 429 timeout (3min→10min), VPS deployment stale dir fix.
- **B-roll quality** (Mar 1-2): Clip scorer title-match relevance bonus, visual orchestrator hybrid queries, smart timestamps via transcript analysis, DataCard dim overlay.
- **Carousel text limit enforcement** (Mar 3): `enforceTextLimits()` server-side with sentence-boundary trimming. `buildTemplateLimitsLookup()` shared helper.
- **Carousel per-slide re-render** (Mar 3): Ported n8n workflow builder JS to VPS. New `/api/comfyui/render-slide` endpoint. Consolidated edit buttons.
- **Carousel editor performance** (Mar 5): React.memo, RAF-batched fontSize writebacks, imperative hover, debounced ResizeObserver. Banner text layer on breaking_news templates. Banner frame image→shape change.
- **Carousel user image upload** (Mar 5): "Upload Your Own" tab in SeedreamImageField. Client-side compression. HEIC error message.
- **n8n callback sourceImageUrls** (Mar 5): Injection into `carousel_copy.slides[i].content.image_url` for live text mode backgrounds.
- **Video pipeline speed optimization** (Mar 6): Bundle cache (saves 15-30s/render), parallel scene processing (26.5min→8m52s), ultrafast intermediates, smart trim, skip redundant normalize.
- **Merge regression fix** (Mar 7): PR #87 "accept mine" overwrote 76 files. Restored 12 files (+331/-12 lines).
- **n8n callback fixes** (Mar 8): Array serialization (comma-joined→JSON arrays), Supabase `/public/` URL requirement, upload size limits (compression threshold 4MB→3.5MB, server MAX_FILE_SIZE→4MB).

### v2.0 (Mar 18, 2026) — Mission Control UX Redesign

Ground-up addition of agent-centric agency operations platform ("Mission Control"). 44 new files, ~5,800 lines. Zero existing files modified. All 4 phases implemented in a single feature branch (`feat/mission-control-ux-redesign`).

- **Phase 1A — Workspace Foundation**: `client_workspaces` table (single-owner RLS), nullable `client_workspace_id` FK on 9 existing tables, `workspace_content_stats` materialized table with trigger, workspace CRUD API, Mission Control layout + sidebar + dashboard, workspace detail layout with tabs, pipeline orchestrator extraction (`prepareRun()` + `routeByFormat()`).
- **Phase 1B — Migration Tooling**: Data migration script (lens→workspace clustering, idempotent), migration API (self/all/dry-run), cutover verification + prepared NOT NULL migration, Create Workspace dialog with lens/brand kit selectors.
- **Phase 2 — Content Feed + Review**: Content feed API with cursor pagination (composite key), approve/reject API, binary confidence scorer (TRIAGE #294), ContentFeed with infinite scroll, ContentFeedItem with format badges + confidence traffic light, filter dropdowns, rejection dialog.
- **Phase 3 — Agent Chat + Autonomy**: Agent DB tables (conversations, messages, tasks with RLS + broadcast trigger), agent loop (Claude Sonnet 4.5 via OpenRouter, max 15 iterations, CAS status transitions, pause/resume, two-phase cancellation), 4 agent tools (`search_articles`, `generate_full_pipeline`, `get_workspace_status`, `complete_task`), workspace context builder (lens + brand kit + RAG + custom instructions), SSE streaming chat endpoint (maxDuration=300), ChatPanel + ChatMessage components.
- **Phase 4 — Video Assembly + Polish**: Smart Video Assembly (scene strip, preview, detail panel, reorder, re-render), publish flow (platform selector dialog → `content_output_posts`), sidebar pending review badges, state machine for assembly interactions.
- **Review Fixes (17 items)**: Cursor injection prevention, chat IDOR fix, conversation history order, rate limiting (3 concurrent tasks), message length cap, LLM format validation, PATCH FK ownership checks, ChatPanel persistence in layout, migration batching, agent loop message cap, render state reset, credit init dedup, scopedFrom removal, RAF-batched streaming, crypto.randomUUID IDs, SWAPPING state removal, semantic bg-card tokens.

See: [Workspace Model](WORKSPACE-MODEL.md) | [Agent Architecture](AGENT-ARCHITECTURE.md) | [Plan](../plans/2026-03-16-002-feat-mission-control-ux-redesign-plan.md)

### v2.1 (Mar 10-18, 2026) — AI Video & Image Studio

- **AI Video Generator** (Mar 10): Full-stack text-to-video with Seedance 1.5 (BytePlus) + Wan 2.6 (DashScope). Backend polls provider API → downloads to Supabase `ai_videos` bucket. P1/P2 code review fixes: `maxDuration=120`, storage RLS policies, stale job cleanup, pagination, buffer optimization, poll debounce.
- **AI Video hackathon scaling** (Mar 12, PR #109): BytePlus webhook for instant completion, retry with exponential backoff (3× on 429/5xx), credit billing (upfront deduct → refund on failure), polling 15s→60s. Split-panel layout (380px form + scrollable history). New env: `BYTEPLUS_WEBHOOK_SECRET`.
- **Carousel fixes** (Mar 13): Figma upload 413 fix (Server Action bypasses 4.5MB API route limit). `breaking_news_text` text duplication fix (banner_frame shape layer covers baked text).
- **AI Video global queue** (Mar 16): Postgres-backed queue for BytePlus concurrent limit. `drainPendingJobs()` with CAS guard, completion-triggered + cron drain, FIFO ordering, queue position UI. `MAX_GLOBAL_CONCURRENT_JOBS` env var.
- **Seedance reference image** (Mar 16): Optional reference image influences style/subject without constraining frames. Sent to BytePlus API content array without `role` field. Upload in Advanced options.
- **AI Image Studio** (Mar 17): Full-stack text-to-image with BytePlus Seedream 5.0 Lite. Gallery-first masonry layout, batch generation (1-4), lightbox viewer, image-to-image reference, per-user concurrency (max 4) + daily rate limit (20/day).
- **Enhance-prompt fix** (Mar 17): Vision pre-pass (Gemini 2.0 Flash), duration-aware complexity scaling, maxTokens 2048→600, condensing fallback, "Less Is More" rules.
- **AI Video error handling UX** (Mar 18): Friendly error messages (7 categories via `categorizeVideoError()`), CancelledRow + enhanced FailedRow components, cross-origin download fix.
- **Parent video tracking** (Mar 18): `parent_video_id` column (self-referencing FK). POST validates ownership. Best-effort update after insert.
- **BytePlus multi-account key rotation** (Mar 18): `ARK_API_KEYS` env var (comma-separated) → N accounts × 10 concurrent each. Least-loaded account selection with random tie-break. `account_index` column on `ai_video_generations`.
- **Hackathon stress testing Tier 1-2** (Mar 18-19): 151 real BytePlus videos (97.8% success), 60-concurrent run at 100%. RLS isolation (zero violations), credit atomicity (no double-charge), dashboard load (p95 993ms at 50 VUs), signup surge (56 accounts, rate limits work). Mock provider for cost-free testing (`USE_MOCK_PROVIDER`). k6 load test framework with 9 scenario scripts. Full runbook at `docs/plans/2026-03-17-stress-test-runbook.md`.
- **Context-aware prompt enhancement** (Mar 20): Perplexity Sonar web search pre-pass for topic-specific prompts ("csgo gameplay", "F1 pit stop"). Haiku classifier gate skips generic prompts. New files: `topic-classifier.ts`, `search-topic-context.ts`. Also: queue drain on cancel fix, expandable prompt in lightbox, max concurrent videos warning, client-side 4MB file size validation.

---

## Session Summaries

### Jan 27, 2025 - Lens Architecture Overhaul
Removed `markdown_content` from database, implemented JSON-first storage with `json_payload`. Created 6-section structured editor with collapsible UI. Added iterative workflow with draft/definitive states and inline rename functionality.

### Jan 28, 2025 - Angle Generation Sprint
Achieved 40% speed improvement (2+ min → 25-79 sec) by streamlining prompts. Implemented artifact versioning system with `version_number`, `is_active`, `superseded_at`. Added lens validation requiring 3+ sections with 50+ chars. Built version navigation UI.

### Jan 29, 2025 - Format-Specific Storyboards
Created TypeScript types for video/audio/text/graphic structures. Rebuilt GENERATE_STORYBOARD prompt (~350 lines, format-aware). Implemented four specialized display components in Step 6. Simplified UI by hiding key facts, pacing, quality checks (~40% page reduction).

### Jan 30, 2025 (Session 1) - Storyboard Optimization & Inline Editing
Condensed GENERATE_STORYBOARD prompt from ~298 to ~122 lines (59% reduction). Fixed JSON truncation by increasing maxTokens 5120→6144. Implemented inline editing for all 4 formats with per-section edit mode and Save/Cancel.

### Jan 30, 2025 (Session 2) - Content Refinement & Pages
Built refinement API with 6 presets (Shorter, Longer, More Casual, More Formal, Add Data, More Story). Added version comparison UI with Previous/Next navigation. Created Settings page (Profile, Account, Preferences tabs) and Help page (Getting Started, FAQ, Support).

### Jan 30, 2025 (Session 3) - Dashboard & Bug Fixes
Redesigned dashboard from server to client component with single-column layout. Fixed critical RLS policy issues by adding UPDATE and DELETE policies on `artifacts` table. Fixed storyboard versioning and edit save functionality.

### Jan 30, 2025 (Session 4) - n8n Webhook Integration
Created webhook utility and API proxy for n8n image generation. Implemented multi-format response handling (ZIP, PNG, JPEG, JSON URLs). Built image gallery UI with download functionality. Merged via PR #1.

### Jan 30, 2025 (Session 5) - Brand Kit & Automations
Created Brand Kit page with 4 tabs (Colors, Templates, Guidelines, Avatar). Built Automations section with create/edit/delete (max 4), schedule configuration, selection criteria. Added notification bell to header. Created database migrations for new tables.

### Jan 31, 2025 (Session 6) - Rebrand & Dashboard Redesign
Full rebrand from "Publisher Lens" to "A47 Media Workbench". Dashboard redesign with two-column layout (Trending Sources 65% + Content Pipeline 35%). Navigation simplified from 10 to 5 items. Created Library page combining Articles + History. Updated all auth pages to match new branding.

### Jan 30-31, 2025 (Ken Sessions) - Webhook Enhancements
Added `newsId` to webhook payload for n8n to link images to news articles. Migrated to new Supabase project. Updated production webhook URL.

### Feb 2, 2025 - Carousel Content Generation
Added `carousel_structure` and `carousel_copy` JSONB columns to `content_outputs`. Created carousel prompts in `/src/lib/ai/carousel-prompts.ts` with two-step generation (structure → copy). Content API route detects carousel formats and generates accordingly. Step 7 UI displays carousel output as formatted JSON with slide count badge. Added traceability IDs (`news_id`, `artifact_id`) to carousel JSON outputs.

### Feb 2, 2025 - n8n Webhook Timing Fix
Moved webhook trigger from Step 6 to Step 7 to fix timing issue where webhook fired before carousel data existed. Step 6 simplified to approve + next. Step 7 triggers webhook after `generateContent()` completes, passing `runId` so n8n can query carousel data.

### Feb 6, 2025 - Dynamic Template Selection
AI was defaulting to same templates (92% `breaking_news_neutral`, dominant `news_carousel_5`). Root cause: hardcoded template list with generic rules. Solution: added `selection_criteria` JSONB column to `templates` table, populated for 24 templates. Created `/src/lib/templates/` module to query templates at runtime. AI prompt converted to function `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateData)` that receives template data as parameter.

### Feb 9, 2025 - Wizard Step Reduction & AI Prompt Refactor
Removed Step 5 (Style Selection) — narrative framework selection folded into storyboard generation with 18 reference examples as soft guidance. AI names its approach and provides rationale. Deleted monolithic `system-prompts.ts` (887 lines), replaced with domain-specific files: `wizard-prompts.ts`, `carousel-prompts.ts`, `infographic-prompts.ts`, `lens-prompts.ts`. Barrel export at `src/lib/ai/index.ts`.

### Feb 9, 2025 - DB Trigger for Image URLs
Created Postgres trigger `on_graphic_image_upload` on `storage.objects` that auto-populates `content_outputs.generated_image_urls` when images are uploaded to `A47/Graphic/`. Eliminates dependency on n8n callback. Uses `SECURITY DEFINER`, re-aggregates all images on each upload, orders by `created_at ASC`. Backfilled 10 existing runs.

### Feb 9, 2025 - Progressive Image Loading
Updated Step 7 polling to keep polling until ALL expected images arrive (not just first one). Added "X of Y" progress display, count-based progress bar, image thumbnails with green checkmarks, and partial-count timeout banners. Three-way logic: all present → ready; partial → poll (skip webhook); zero → trigger webhook + poll.

### Feb 6, 2026 - Figma Template Integration
Full Figma integration: upload JSON → edit layers → render images. Created `user_templates` table with RLS for per-user ownership. `figma_templates` storage bucket with per-user folders. API routes at `/api/figma/*` proxy to Figma Backend at `http://72.62.254.27:8200`. Created 7 Figma UI components and 4 API routes.

### Feb 9, 2026 - Figma Plugin Page
Created plugin page at `/dashboard/templates/plugin` linking to Figma Community plugin. Updated n8n graphic generation webhook URL to `e88c07f6-e6f0-49b1-a975-7045cd901d4a`.

### Feb 10, 2026 - Plugin Page Update & Body Size Fix
Simplified plugin page from 5-step manual install to 3-step Figma Community flow. Added `experimental.serverActions.bodySizeLimit: '50mb'` in `next.config.js` to fix 413 errors for large Figma JSON uploads.

### Feb 10, 2026 - Keyword Web Search
Users can search the web from Step 1 via Grok (`x-ai/grok-4.1-fast:online`). Flow: keyword search → URL verification (parallel HEAD requests) → select articles → scrape for hero images → Grok deep research → Claude summarization → insert into `news` table with `source_type = 'user_search'`. Added privacy filter: editorial articles visible to all, user-searched articles visible only to owner. Safe ID generation using epoch seconds to avoid n8n collision.

### Feb 10, 2026 - Carousel Copy Quality Fixes
Fixed text overflow by enforcing `max_characters` limits (already in DB but not sent to AI). Fixed credit field to always use "A47 News". Added minimum word count enforcement. Gated `news_carousel_4` to only select when article has formal quote of 60-64 words.

### Feb 11-13, 2026 - Text Content Generation (upstream merge)
Added full text-format content generation pipeline. New formats: Blog Post Long (1000w), Blog Post Short (500w), LinkedIn Post (150w), Newsletter (500w), Tweet Thread (5/8/12 tweets). Text formats skip the storyboard step — angle data substitutes as the creative brief. New files: `src/types/text-content.ts` (types + type guards), `src/lib/ai/text-prompts.ts` (format-specific prompts with shared humanizer + lens preambles), `src/components/content-display/` (5 display components). Updated content route to branch into text path; new refine route with format-specific constraint injection. Carousel headline quality fix: explicit BAD/GOOD examples instruct AI to restructure with shorter words instead of truncating. Auth pages and landing page redesigned.

### Feb 18, 2026 - Documentation
Documented text content generation logic in `docs/TEXT-CONTENT-GENERATION.md`: wizard flow, API route branch logic, angle-as-storyboard-substitute, prompt architecture (shared preambles + per-format structure), TypeScript types, display routing, refinement constraints, and key design decision (why storyboard is skipped for text).

### Feb 19-20, 2026 - Platform Redesign & Audio Pipeline
Full Figma design parity across 22 phases. Replaced glassmorphism with semantic color tokens (Red #FF3C51 + Navy #12122E). Audio content generation pipeline with Short Audio format, structured JSON scripts, Qwen3-TTS synthesis. Video script route migrated from OpenAI to OpenRouter.

### Feb 21-23, 2026 - Video Pipeline & Wizard Redesign
Video automation pipeline with 3 dynamic types (presenter/voiceover/kinetic), VPS worker integration, frontend polling. Wizard right panel redesigned to 40/60 split layout with AnimatePresence transitions and RecipeCard context accumulator. Automation wireup: wizard 8→5 steps, Run Now, execution engine, help docs, credit system, FAQ chatbot. News detail page improvements.

### Feb 24-26, 2026 - B-roll & Voice Improvements
B-roll clip acquisition with YouTube→Pexels→T2I fallback chain. A/V sync timing orchestrator. GCP YouTube download proxy deployed. OmniHuman 1.5 replaced DashScope wan2.6-i2v for presenter clips. Voice Design custom voices for Ali & Aisha. Crossfade transitions. Longer on-cam clips (3→5s).

### Mar 1-3, 2026 - Carousel Quality Sprint
Fixed carousel text truncation (maxTokens 4096→8192), Carousel 5 webhook, OmniHuman timeout. Server-side text limit enforcement (`enforceTextLimits()`). Per-slide re-render via VPS ComfyUI. B-roll quality: clip scorer title-match bonus, visual orchestrator hybrid queries, smart timestamps.

### Mar 5-8, 2026 - Carousel Editor & n8n Fixes
Carousel editor performance (React.memo, RAF batching, imperative hover). Banner text editing on breaking_news templates. User image upload with client-side compression. n8n callback fixes: sourceImageUrls injection, array serialization, Supabase `/public/` URL requirement. Video pipeline speed optimization (bundle cache, parallel scenes, ultrafast intermediates). Merge regression recovery from PR #87.

---

## Resolved Issues

### Database & Schema
- **Lens Architecture Overhaul** (Jan 27): Fixed AI prompt format mismatch, removed `markdown_content`, implemented JSON-first storage
- **Empty Lens List** (Jan 27): Updated queries from `markdown_content` to `json_payload` and `is_definitive` flag
- **Angles API Lens Data Bug** (Jan 28): Updated API to query `json_payload` instead of deleted column
- **Image URL Auto-Population** (Feb 9, 2025): DB trigger on `storage.objects` eliminates need for n8n callback
- **n8n ID Collision** (Feb 10, 2026): Safe ID generation using epoch seconds (~1.7B range) avoids collision with n8n's sequential integers
- **RLS INSERT Violation** (Feb 10, 2026): Keyword search uses `createServiceClient()` for INSERT into `news`

### Artifacts & Versioning
- **Duplicate Artifacts** (Jan 28): Implemented versioning system with unique constraints
- **Angle/Style/Storyboard Regeneration 500 Error** (Jan 30): Added missing RLS UPDATE and DELETE policies on `artifacts` table
- **Storyboard Edit Save 400 Error** (Jan 30): Removed non-existent `updated_at` column from UPDATE query

### Performance
- **Storyboard Generation Time** (Jan 30): Condensed prompt 59% + optimized maxTokens; now 20-50 seconds
- **Storyboard 500 Error (JSON Truncation)** (Jan 30): Increased maxTokens 5120→6144
- **JSON Parse Failure** (Feb 10, 2026): Added fallback regex extraction in `parseAIResponse()` for AI responses with surrounding text

### UI/UX
- **Inline Editing** (Jan 30): Implemented for all 4 formats with database integration
- **Repetitive Style Bias** (Jan 30): Added explicit diversity rules (later removed with Step 5)
- **Settings Button Disabled** (Jan 30): Fixed navigation in profile dropdown
- **Dashboard 400 Error** (Jan 30, Jan 31): Fixed queries using non-existent columns (`updated_at`, `current_step`)
- **TypeScript Set Iteration Error** (Jan 31): Changed `[...new Set(arr)]` to `Array.from(new Set(arr))`
- **Template Selection Bias** (Feb 6, 2025): Dynamic template selection with `selection_criteria` replaces hardcoded list
- **n8n Webhook Timing** (Feb 2, 2025): Moved webhook trigger from Step 6 to Step 7 (fired before carousel data existed)
- **Progressive Image Loading** (Feb 9, 2025): Polling now waits for ALL expected images, not just first one
- **Carousel Text Overflow** (Feb 10, 2026): Character limit enforcement alongside word counts
- **Carousel Credit Misuse** (Feb 10, 2026): Credit field hardcoded to "A47 News"
- **Carousel Under-Fill** (Feb 10, 2026): Minimum word count enforcement for template fields

### Integration
- **n8n Image URL Population** (Feb 9, 2025): DB trigger replaces failed n8n callback mechanism
- **Figma 413 Error** (Feb 10, 2026): Body size limit increased to 50MB for large template JSONs

---

## Breaking Changes & Migration Notes

### Feb 9, 2025 - Step 5 Removal
- **Deleted**: `Step5SelectStyle.tsx` component
- **Deleted**: `/src/app/api/runs/[id]/styles/route.ts` API route
- **Deleted**: `system-prompts.ts` (replaced by domain-specific prompt files)
- **Behavioral**: Wizard reduced from 7 steps to 6. Style selection folded into storyboard generation.
- **Database**: `selected_style_index` column and styles artifacts remain for backward compat (old history entries)

### Feb 9, 2025 - n8n Flow Change
- **Before**: Blocking call — Step 7 waited for n8n to return images
- **After**: Fire-and-forget — Step 7 triggers webhook, DB trigger populates `generated_image_urls`, Step 7 polls for images progressively

### Jan 27, 2025 - Database Schema Changes
1. **Removed**: `markdown_content` from `lens_versions` table
2. **Added**: `is_definitive` BOOLEAN to `lens_versions` table

### Jan 27, 2025 - Behavioral Changes
- Lens list now shows ONLY lenses with `is_definitive: true` AND `is_current: true`
- AI generates `# Brand Voice & Personality` format (not `## 1) Identity & Promise`)

### Jan 27, 2025 - Component API Changes
- `LensTestFlow`: Now accepts `lensData: LensData` instead of `lensMarkdown: string`
- `StructuredLensEditor`: New component replacing markdown editor
- `LensNameEditor`: New inline editing component

---

## User Feedback Highlights

### Positive
- Format-specific storyboards: "I love this!"
- Dashboard redesign with trending news and quick create
- Simplified navigation (10→5 items)
- n8n webhook integration for automatic image generation
- Keyword web search for article sourcing

### Implemented Requests
- Page too long → Hidden key facts, pacing, quality checks (~40% reduction)
- Generation too slow → Condensed prompts (30-50% improvement)
- Inline editing → All 4 formats supported
- Dashboard redesign → Two-column layout with quick create
- Web article sourcing → Keyword search with Grok deep research

---

## Key Decisions

### Confirmed
- Single-user focus (no teams/workspaces yet)
- OpenRouter for AI (no direct OpenAI/Anthropic)
- Clipboard copy only (no export features yet)
- Keyword search enables URL-based article ingestion (added Feb 10, 2026)
- Fire-and-forget n8n with DB trigger (replaced blocking call)
- 6-step wizard (style selection folded into storyboard)

### Business Rules
- Human-in-the-loop always
- Quality over speed
- Voice is sacred
- Format-native thinking
- Transparent AI
