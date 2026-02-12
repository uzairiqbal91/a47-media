# A47 Media Workbench - Claude Context

*Last Updated: February 12, 2026*

---

## Session Log: February 12, 2026 - Carousel Headline Quality Rules

### Problem
Carousel headlines were sometimes incomplete fragments or didn't make sense as standalone text. The AI was prioritizing fitting within character/word limits at the expense of coherence — truncating thoughts rather than restructuring them.

### Solution
Added explicit headline quality rules to both carousel prompts in `carousel-prompts.ts`:

| Prompt | Change |
|--------|--------|
| `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC` | Added coherence rule to CRITICAL REMINDERS: headlines must be self-contained phrases, never truncated |
| `GENERATE_CAROUSEL_COPY` | Added new Section 3 "Headline Quality Rules" with BAD/GOOD examples and restructuring guidance |

**Key instruction**: If a headline can't express a complete idea within the limit, rewrite with shorter words or a different angle — never just chop off the end.

**Examples added to prompt**:
- BAD: "Supply Chain Disruptions Continue To", "Markets React After"
- GOOD: "Supply Chain Crisis Disrupts Global Trade", "Markets Plunge After Rate Hike"

---

## Session Log: February 11, 2026 - Format-Specific Text Content Generation

### Overview
Replaced the single generic `GENERATE_CONTENT` prompt for all text formats with 5 dedicated format-specific prompts (Blog Post Long, Blog Post Short, LinkedIn Post, Newsletter, Tweet Thread). Each prompt includes platform-specific virality structures, strict word/character limits, humanizer rules, and 10th grade reading level cap. Text formats now skip the storyboard step entirely (angle → content directly). Enhanced angle output serves as a richer creative brief.

### New Files

| File | Purpose |
|------|---------|
| `/src/types/text-content.ts` | TypeScript interfaces for all 4 format schemas + type guards |
| `/src/lib/ai/text-prompts.ts` | 5 format-specific prompts with humanizer + virality rules, format router function |
| `/src/components/content-display/TweetThreadDisplay.tsx` | Vertical card stack with connecting line, per-tweet copy, char count badges |
| `/src/components/content-display/LinkedInPostDisplay.tsx` | LinkedIn-style card with fold line, word counter |
| `/src/components/content-display/NewsletterDisplay.tsx` | Email preview with subject line header, sections, CTA button |
| `/src/components/content-display/BlogPostDisplay.tsx` | Article layout with H1/H2, framework badge, collapsible SEO metadata |
| `/src/components/content-display/FormatContentDisplay.tsx` | Router: type guards → correct renderer, GenericTextDisplay fallback |
| `/src/components/content-display/index.ts` | Barrel exports |

### Modified Files

| File | Changes |
|------|---------|
| `/src/lib/ai/index.ts` | Added barrel exports for text-prompts |
| `/src/lib/ai/wizard-prompts.ts` | Enhanced `GENERATE_ANGLES` with `suggested_hook`, `key_quote`, `emotional_arc` |
| `/src/components/wizard/ContentWizard.tsx` | Dynamic step computation — text formats skip storyboard step (5→4 steps) |
| `/src/app/api/runs/[id]/content/route.ts` | Format-specific prompt selection for text formats, optional storyboard, angle data fetch |
| `/src/app/api/runs/[id]/content/refine/route.ts` | Format-aware refinement with humanizer rules + format-specific constraints |
| `/src/components/wizard/Step7GenerateContent.tsx` | Uses `FormatContentDisplay` for text content, structured copy handler |
| `/src/components/history/FinalContentDisplay.tsx` | Uses `FormatContentDisplay` for structured text, legacy renderers preserved |

### DB Migration
Updated `format_specs.spec_details` word count limits:
- Blog Post Long: 1200-2500 → 600-1000
- Blog Post Short: 500-800 → 300-500
- LinkedIn Post: added `word_count_max: 150`
- Newsletter: 800-1500 → 300-500
- Tweet threads: unchanged (5/8/12 tweets, 280 chars/tweet)

### Key Design Decisions
- **Storyboard skip**: Text formats go angle → content (no storyboard generation/review step)
- **Humanizer baked in**: Writing quality rules embedded in every text prompt (no separate pass)
- **Format detection**: Type guards (`isBlogPostOutput()`, etc.) detect structured content → route to renderer
- **Backward compat**: Old `{ title, body, metadata }` content falls through to `GenericTextDisplay`
- **Tweet char counts**: Green ≤240, Yellow 241-270, Red 271-280
- **Blog frameworks**: AI picks best fit from 3 options (narrative-first, data-driven, contrarian essay)
- **LinkedIn**: Justin Welsh 3-step formula, no hashtags, no links, 150 words max
- **Newsletter**: Subject ≤8 words, preview 40-90 chars, single CTA
- **Angle enhancement**: `suggested_hook`, `key_quote`, `emotional_arc` provide richer brief when storyboard is skipped

---

## Session Log: February 11, 2026 - Search Card UX + Smart Image Retrigger

### 1. Expandable Search Result Cards + Clickable URLs

**Problem:** Search results showed a flat 2-sentence summary with no way to get more detail before processing. URLs were not clickable.

**Solution:** Added `executive_summary` field (3-5 sentences, 50-80 words) from Grok, shown on expand. Made URLs clickable.

| File | Changes |
|------|---------|
| `/src/lib/ai/search-prompts.ts` | Added `executive_summary` to `SEARCH_SYSTEM_PROMPT` JSON schema |
| `/src/app/api/search/keyword/route.ts` | Pass through `executive_summary` with fallback to `summary` |
| `/src/components/wizard/KeywordSearchPanel.tsx` | Added `executive_summary` to `SearchResult` interface |
| `/src/components/wizard/SearchResultCard.tsx` | Full rewrite: checkbox = select, card body = expand/collapse, clickable URL |

**Interaction model:**
- Clicking checkbox toggles article selection (for processing)
- Clicking card body toggles expand/collapse (chevron indicator)
- Collapsed: 2-sentence preview summary
- Expanded: executive summary below a subtle divider
- URL: clickable `<a>` tag, opens in new tab, brand-colored hover

### 2. Smart Retrigger for "Check Again" Button

**Problem:** When image generation timed out (180s), the "Check Again" button only checked the DB — it never retriggered the n8n webhook. If n8n was down or the webhook failed silently, clicking "Check Again" would never find images.

**Solution:** Smart retrigger logic in `handleCheckAgain()`:
- **All images found** → set state to `'ready'` (done)
- **Partial images found** → restart polling only (n8n is still working, don't retrigger)
- **Zero images found** → retrigger the n8n webhook, then start polling

| File | Changes |
|------|---------|
| `/src/components/wizard/Step7GenerateContent.tsx` | Updated `handleCheckAgain()` (~line 404) to retrigger webhook when zero images exist |

**Safety:** Uses the same `triggerGraphicGenerationWebhook()` function and identical payload as the original call in `generateContent()`. The "zero images" guard prevents duplicate triggers when n8n is just slow (partial images = still working).

---

## Session Log: February 10, 2026 - Keyword Search Feature (Complete)

### Feature Overview
Users can now search the web for trending articles directly from the content wizard (Step 1). Searched articles go through Grok deep research + Claude summarization → inserted into `news` table → enter the normal wizard pipeline (Steps 2-6) unchanged.

### Database Changes (SQL migration applied)
```sql
ALTER TABLE news ADD COLUMN IF NOT EXISTS source_type TEXT DEFAULT 'editorial';
ALTER TABLE news ADD COLUMN IF NOT EXISTS publisher_id UUID;
ALTER TABLE news ADD COLUMN IF NOT EXISTS search_keyword TEXT;
ALTER TABLE news ADD COLUMN IF NOT EXISTS original_url TEXT;
```
- Existing rows auto-get `source_type = 'editorial'` — no behavior change
- n8n pipeline unaffected (INSERT not REPLACE, new columns are nullable)

### New Files Created
| File | Purpose |
|------|---------|
| `/src/app/api/search/keyword/route.ts` | Grok live search (`x-ai/grok-4.1-fast:online`) with URL verification |
| `/src/app/api/search/process/route.ts` | Scrape + deep research + summarize + insert into `news` |
| `/src/lib/ai/search-prompts.ts` | SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM, buildDeepResearchUser, SUMMARY_AGENT_SYSTEM |
| `/src/components/wizard/KeywordSearchPanel.tsx` | Main search panel (input → results → processing → done) |
| `/src/components/wizard/SearchResultCard.tsx` | Individual search result card with checkbox |
| `/src/components/wizard/ProcessingOverlay.tsx` | Per-article processing progress overlay |

### Files Modified
| File | Changes |
|------|---------|
| `/src/lib/ai/openrouter.ts` | Added optional `model` param to `callOpenRouter()` (backward-compatible). Improved `parseAIResponse()` with fallback regex JSON extraction. |
| `/src/lib/ai/index.ts` | Added barrel exports for search prompts |
| `/src/types/database.ts` | Extended `NewsArticle` with 4 optional fields: `source_type`, `publisher_id`, `search_keyword`, `original_url` |
| `/src/components/wizard/Step1SelectArticle.tsx` | Replaced empty state with two-tile layout ("Browse A47 Articles" + "Search the Web") + inline KeywordSearchPanel |
| `/src/components/wizard/ContentWizard.tsx` | Passes `userId` prop to Step1 |
| `/src/app/dashboard/articles/page.tsx` | Added `.or()` privacy filter: editorial articles visible to all, user-searched articles visible only to owner |
| `/src/app/dashboard/page.tsx` | Added `.eq('source_type', 'editorial')` filter — home page only shows editorial news |

### Known Issues (Fixed Feb 11, 2026)
- **brand_kits 406 error**: Fixed — added `.eq('publisher_id', user.id)` + PGRST116 handling
- **library privacy gap**: Fixed — added `.or()` privacy filter to `library/page.tsx`

### Dashboard "Search the Web" Shortcut (added same session)
One-click shortcut from dashboard to keyword search. "Search the Web" button in TrendingSources header links to `/dashboard/create?search=true`. The `?search=true` URL param threads through `create/page.tsx` → `ContentWizard` → `Step1SelectArticle` as `autoOpenSearch` prop, which initializes `showSearchPanel = true` so the search panel opens immediately.

| File | Change |
|------|--------|
| `src/components/dashboard/TrendingSources.tsx` | Added "Search the Web" link button in header |
| `src/app/dashboard/create/page.tsx` | Reads `?search=true` param, passes as `autoOpenSearch` |
| `src/components/wizard/ContentWizard.tsx` | Accepts + forwards `autoOpenSearch` prop |
| `src/components/wizard/Step1SelectArticle.tsx` | Accepts `autoOpenSearch`, initializes search panel state from it |

### End-to-End Test Results
Full flow confirmed working: keyword search → Grok returns results → URL verification filters fakes → user selects article → scrape + deep research + summarize → inserted into `news` → wizard Steps 2-6 complete → n8n webhook triggers successfully

---

## Session Log: February 10, 2026 - Plugin Page Update & Body Size Fix

### Changes Made

**Plugin page updated** (`/src/app/dashboard/templates/plugin/page.tsx`):
- Removed ZIP file download button and 5-step manual install flow
- Replaced with "Install from Figma" button linking to Figma Community: `https://www.figma.com/community/plugin/1601619411524108730`
- Simplified to 3 steps: Install from Community → Run plugin in Figma → Upload exported JSON

**Body size limit** (`next.config.js`):
- Added `experimental.serverActions.bodySizeLimit: '50mb'` to fix 413 errors when uploading large Figma template JSONs (4MB+)

---

## Session Log: February 10, 2026 - Carousel Copy Quality Fixes

### Problems Identified
1. **Text overflow**: Short headlines (e.g., "SCALING CHALLENGES") overflowed template layout despite being within word count — word count alone doesn't prevent overflow when characters are wide/uppercase
2. **Credit field misuse**: AI was generating topic labels ("THE TRADE-OFF", "REGIONAL IMPACT") instead of photo attribution for the `credit` field
3. **Under-filled templates**: `news_carousel_4` subtitle rendered with 35 words instead of required 60-64, leaving ugly empty space

### Changes Made

**`/src/lib/templates/formatTemplatesForPrompt.ts`**:
- Human-readable format now includes `max_characters` (e.g., `headline (1-2 words, max 14 chars)`)
- JSON format now includes `max_characters` field when present

**`/src/lib/ai/carousel-prompts.ts`**:
- **GENERATE_CAROUSEL_STRUCTURE_DYNAMIC**: Added gate — only select `news_carousel_4` if article has substantial formal quote (60-64 words worth)
- **GENERATE_CAROUSEL_COPY**: Added character limit enforcement rules (char limits take priority over word counts)
- **GENERATE_CAROUSEL_COPY**: Added minimum word count enforcement — under-filling templates looks broken
- **GENERATE_CAROUSEL_COPY**: Added credit field instruction — always use "A47 News"

---

## Project Summary

A47 Media Workbench is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content (video, audio, text, graphic) while maintaining authentic brand voice through the "House Lens" system.

**Stack**: Next.js 14 + React 18 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

**See [HISTORY.md](HISTORY.md) for full session logs and version history.**

---

## Current Priorities

### 1. Automation Execution Logic (High)
Implement background job scheduler for automated content generation:
- Story selection algorithm based on user criteria (categories, keywords, velocity, recency)
- AI-driven angle selection using House Lens
- Auto-generate content to History with notifications on completion/failure
- Options: Supabase Edge Functions, cron, or n8n workflows

### 2. Brand Kit Integration (High)
Connect brand assets to content generation:
- Feed brand colors to AI prompts for visual content
- Use brand guidelines in storyboard/content generation
- Connect AI avatar to video generation workflows

### 3. Multi-Template Support (Medium)
Fix Figma template storage to support multiple templates per user:
- Backend needs to auto-append template_id to path_prefix
- OR frontend pre-generates template_id before calling convert

### 4. End-to-End Testing (Medium)
Verify complete workflow and edge cases:
- Full flow: dashboard → lens → article → angles → storyboard → content
- Test all regeneration flows and version navigation
- Verify n8n image generation (download individual/all, different formats)

### Completed
- Bug Fix Sprint: brand_kits 406, library privacy, RLS on templates/user_templates (Feb 11, 2026)
- Figma Template Integration (Feb 6, 2026)
- Keyword Web Search (Feb 10, 2026)
- Carousel Copy Quality Fixes (Feb 10, 2026)
- Dynamic Template Selection (Feb 6, 2025)
- Progressive Image Loading + DB Trigger (Feb 9, 2025)
- Wizard Step Reduction 7→6 (Feb 9, 2025)

---

## Active Issues

### Medium Priority
- **n8n download testing**: Individual/batch download and ZIP format handling need verification
- **Mobile scroll performance**: Large content may lag; consider virtual scrolling
- **API timeout handling**: Long AI generation needs progress indicators

### Low Priority
- **Multiple GoTrueClient warning**: Cosmetic console warning; implement singleton pattern

---

## Key File Paths

### Figma Integration
- `/src/lib/figma/` - types, api, template-storage, content-mapper
- `/src/components/figma/` - UI components for template editing/rendering
- `/src/app/api/figma/` - API proxy routes with ownership checks
- `/src/app/dashboard/templates/` - Dashboard pages

### AI System
- `/src/lib/ai/index.ts` - Barrel re-exports all prompts + openrouter utilities
- `/src/lib/ai/wizard-prompts.ts` - GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT
- `/src/lib/ai/carousel-prompts.ts` - GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY
- `/src/lib/ai/infographic-prompts.ts` - GENERATE_INFOGRAPHIC_PROMPT
- `/src/lib/ai/lens-prompts.ts` - SAMPLE_EXTRACTION_PROMPT, QA_GENERATION_PROMPT, TEST_TRANSFORM_PROMPT
- `/src/lib/ai/search-prompts.ts` - SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM, buildDeepResearchUser, SUMMARY_AGENT_SYSTEM
- `/src/lib/ai/openrouter.ts` - callOpenRouter, callOpenRouterImageGen, parseAIResponse (with fallback JSON extraction)

### Template System
- `/src/lib/templates/getTemplatesForCarousel.ts` - Queries templates from DB with selection_criteria
- `/src/lib/templates/formatTemplatesForPrompt.ts` - Formats templates for AI consumption
- `/src/lib/templates/index.ts` - Module exports

### Keyword Search
- `/src/app/api/search/keyword/route.ts` - Grok live search with URL verification
- `/src/app/api/search/process/route.ts` - Scrape + deep research + summarize + insert into news
- `/src/lib/ai/search-prompts.ts` - Search/research/summary prompts
- `/src/components/wizard/KeywordSearchPanel.tsx` - Search panel (input → results → processing)
- `/src/components/wizard/SearchResultCard.tsx` - Search result card with checkbox
- `/src/components/wizard/ProcessingOverlay.tsx` - Per-article processing progress

### Text Content Display
- `/src/types/text-content.ts` - TypeScript interfaces + type guards for all text format schemas
- `/src/lib/ai/text-prompts.ts` - Format-specific prompts: blog long/short, LinkedIn, newsletter, tweet thread
- `/src/components/content-display/FormatContentDisplay.tsx` - Router: detects format → delegates to renderer
- `/src/components/content-display/TweetThreadDisplay.tsx` - Thread display with per-tweet copy + char badges
- `/src/components/content-display/LinkedInPostDisplay.tsx` - LinkedIn-style card preview
- `/src/components/content-display/NewsletterDisplay.tsx` - Email preview with subject + CTA
- `/src/components/content-display/BlogPostDisplay.tsx` - Article layout with SEO metadata

### Core Wizard (5-step for text, 6-step for other formats)
- `/src/components/wizard/ContentWizard.tsx` - Main wizard orchestrator
- `/src/components/wizard/Step1SelectArticle.tsx` - Two-tile layout: Browse A47 Articles + Search the Web
- `/src/components/wizard/Step6ReviewStoryboard.tsx` - Storyboard with inline editing
- `/src/components/wizard/Step7GenerateContent.tsx` - Content generation + refinement

### Key API Routes
- `/src/app/api/runs/[id]/content/refine/route.ts` - Content refinement
- `/src/app/api/webhook/n8n-images/route.ts` - n8n image generation proxy
- `/src/app/api/automations/` - Automation CRUD (UI only, no execution)

### Dashboard
- `/src/app/dashboard/page.tsx` - Two-column layout (Trending Sources + Pipeline)
- `/src/app/dashboard/library/page.tsx` - Combined Articles + History
- `/src/components/dashboard/DashboardNav.tsx` - 6-item sidebar navigation (includes Templates)

---

## Quick Dev Notes

**Patterns**:
- API error responses surface actual error messages (not generic text) — check browser console/network tab for real errors
- Wizard steps show previous valid data alongside error banners (don't gate display on `!error` when previous data exists)
- JSON-first storage for lens data in `json_payload` column
- Artifact versioning: `is_active`, `is_definitive`, `version_number` flags
- Server-side proxy for n8n webhooks (CORS bypass)
- CSS utilities: `.card-lift`, `.status-dot-pulse`, `.glass-card`
- **TypeScript constraint**: Use `Array.from(new Set())` instead of `[...new Set()]`

**Database**:
- RLS on all tables — `templates` (read-only), `user_templates` (owner CRUD), UPDATE/DELETE on `artifacts`
- `brand_kits` queries must include `.eq('publisher_id', user.id)` + handle PGRST116 (no rows) — `.single()` without filter causes 406
- History shows runs where `status = 'completed'` AND `content_outputs IS NOT NULL`
- Partial unique index enforces one active version per (run_id, artifact_type)
- Carousel formats use `carousel_structure` + `carousel_copy` columns (content column is null)
- `user_templates` table for Figma template ownership with RLS
- **DB trigger** `on_graphic_image_upload` on `storage.objects` auto-populates `content_outputs.generated_image_urls` when images are uploaded to `A47/Graphic/` — no n8n callback needed

**Environment Variables**:
- `OPENROUTER_API_KEY` (server-side only)
- `FIGMA_API_URL=http://72.62.254.27:8200` (server-side only)
- `N8N_GRAPHIC_WEBHOOK_URL` (server-side only)
- `createServiceClient()` imported from `/src/lib/supabase/server.ts` — uses service role key to bypass RLS
- Templates table has `status` (WORKING/PARTIAL/SKIPPED) and `selection_criteria` (JSONB) columns

**Template Selection**:
- Templates are queried at runtime from DB (only `status = 'WORKING'` AND `selection_criteria IS NOT NULL`)
- `selection_criteria` contains: slide_types, tone, content_signals, categories, priority
- AI prompt is a function in `carousel-prompts.ts`: `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateData)`
- All prompts importable from barrel: `import { GENERATE_ANGLES } from '@/lib/ai'`
- Priority 1 = highest preference when multiple templates match
- `text_limits` JSONB includes `max_characters` per field — enforced in AI prompt alongside word counts
- Credit fields always "A47 News" — hardcoded in prompt instruction
- `news_carousel_4` gated: only selected when article has formal quote long enough for 60-64 words

**Keyword Search**:
- Grok model: `x-ai/grok-4.1-fast:online` (`:online` suffix enables live web + X/Twitter search)
- Beautiful Soup scrape (`http://72.60.237.157:5002/scrape-images`) for hero images only — Grok fetches text itself
- `news` table: `source_type` column distinguishes `'editorial'` (A47 feed/n8n) vs `'user_search'` (keyword search)
- Articles page privacy: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` filter
- **Privacy filter applied on**: `articles/page.tsx`, `library/page.tsx`, `dashboard/page.tsx` (editorial only)
- Safe ID for news inserts: epoch seconds + random offset (~1.7B range, far above n8n's sequential integers)
- `createServiceClient()` required for INSERT into `news` (RLS blocks anon inserts)
- `parseAIResponse()` has fallback regex: extracts first `{...}` or `[...]` from responses with surrounding text
- n8n ID generation: reads `max(id)+1` from Google Sheets, explicitly sets `id` field (NOT auto-increment)

---

*See HISTORY.md for full session logs, ARCHITECTURE.md for full technical reference*
