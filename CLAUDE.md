# A47 Media Workbench - Claude Context

*Last Updated: February 11, 2026*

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

### Architecture Decisions
- **Grok `:online`** fetches article text during deep research — Beautiful Soup scrape is only for hero images
- **Service client** used for INSERT to bypass RLS (`createServiceClient()` with service role key)
- **Safe ID generation**: `Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)` — epoch seconds (~1.7B) far above n8n's sequential range (~hundreds)
- **URL verification**: Parallel HEAD requests with 5s timeout filter out fabricated/unreachable URLs
- **parseAIResponse fallback**: Extracts first `{...}` or `[...]` from AI responses that include surrounding text

### Bugs Found & Fixed During Testing
1. **RLS INSERT violation**: `createClient()` (anon key) can't insert into `news` → switched to `createServiceClient()` (service role)
2. **n8n ID collision**: n8n reads `max(id)+1` from Google Sheets — our auto-increment could collide → added explicit `id` using epoch seconds
3. **Storyboard JSON parse failure** (pre-existing): AI added text before/after JSON → added fallback regex extraction in `parseAIResponse()`

### Known Issues (Not Yet Fixed)
- **brand_kits 406 error**: `Step7GenerateContent.tsx` line 256 queries `brand_kits` with `.single()` but missing `.eq('publisher_id', user.id)` filter. Returns 406 when no brand kit exists or multiple rows found. Non-blocking (caught in try/catch), but should add user filter + handle PGRST116 (no rows). **Pre-existing issue, not related to keyword search.**
- **library privacy gap**: `library/page.tsx` has no `source_type` filter — user-searched articles may appear to all users there. (Dashboard `page.tsx` fixed — editorial only.)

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

### Key Findings
- `max_characters` was already defined in `TemplateTextLimit` type and populated in Supabase for all WORKING templates — but the formatting code was dropping it before sending to the AI
- No `image_credit` column exists in `news` table — only `image_scrape_url` (raw URL, no attribution)
- Template selection is fully dynamic from Supabase (`getTemplatesForCarousel()` queries live, filters `status = 'WORKING'`)
- Logo on templates comes from backend assets (baked in during Figma conversion), not passed by frontend

---

## Session Log: February 9, 2026 - Figma Plugin Page

### Completed
1. **Plugin page**: `/dashboard/templates/plugin` — links to published Figma Community plugin
2. **Plugin URL**: `https://www.figma.com/community/plugin/1601619411524108730`
3. **Templates page**: "Get Plugin" button links to plugin page with install instructions
4. **Webhook URL updated**: n8n graphic generation webhook changed to `e88c07f6-e6f0-49b1-a975-7045cd901d4a`

### Flow
Get Plugin → Install from Figma Community → Run plugin in Figma → Export JSON → Upload to Templates

---

## Session Log: February 6, 2026 - Figma Template Integration

### Completed
1. **Full Figma integration**: Upload Figma JSON → edit layers → render images
2. **Per-user ownership**: `user_templates` table with RLS policies
3. **A47 storage bucket**: Templates stored in `figma_templates` bucket with per-user folders
4. **Figma integration**: All directories use `figma` naming convention

### Key Architecture

**API Routes** (`/api/figma/*`):
- `convert/route.ts` → POST `/api/a47/convert` with `storage_config`
- `templates/route.ts` → GET (filtered by ownership)
- `templates/[id]/route.ts` → GET/PUT/DELETE (with ownership checks)
- `render/route.ts` → POST `/api/a47/render` with `storage_config`

**Storage Config** (sent with convert/render):
```json
{
  "storage_config": {
    "supabase_url": "https://cfsktcwxalknmohpuocg.supabase.co",
    "supabase_key": "<service_role_key>",
    "bucket": "figma_templates",
    "path_prefix": "{user_id}"
  }
}
```

**Database** (`user_templates` table):
- Columns: `publisher_id`, `figma_template_id`, `name`, `preview_url`, `storage_bucket`
- RLS: Users can only view/modify their own templates
- `storage_bucket = 'figma_templates'` for A47 bucket, `NULL` for legacy

### File Structure
```
src/lib/figma/           — types, api, template-storage, content-mapper
src/components/figma/    — CanvasPreview, LayerList, LayerRow, DynamicForm, RenderPreview, DragDropZone, TemplateCard
src/app/api/figma/       — convert, templates, templates/[id], render routes
src/app/dashboard/templates/ — page, upload, plugin, [id], [id]/render pages
public/figma-plugin/          — manifest.json, code.js, ui.html (legacy; plugin now on Figma Community)
```

### Known Limitations
1. **One template per user**: path_prefix is `{user_id}` only. Backend needs to auto-append template_id for multi-template support.
2. **Legacy templates**: Templates with `storage_bucket = NULL` use legacy render endpoint.

### Infrastructure
| Service | URL | Purpose |
|---------|-----|---------|
| A47 Supabase | `cfsktcwxalknmohpuocg.supabase.co` | Auth, brand_kits, user_templates, figma_templates bucket |
| Figma Backend | `http://72.62.254.27:8200` | Template convert/CRUD/render API |
*Last Updated: February 9, 2025*

---

## Session Log: February 9, 2025 - Progressive Image Loading ("X of Y" Progress)

### Problem Identified
After the DB trigger fix (below), n8n sends image callbacks incrementally (one or a few at a time). But the polling logic in Step 7 transitioned to `'ready'` as soon as `generated_image_urls.length > 0`. This meant:
- On a Carousel 10 run, the first image arrives → polling stops → user sees only 1 slide
- The remaining 9 images are generated and written to DB, but the UI never picks them up
- User is stuck seeing 1 slide with no indication that more are coming

### Solution Implemented
Updated `Step7GenerateContent.tsx` to keep polling until ALL expected images arrive, with progressive "X of Y" progress display.

### Changes Made

**File Modified:** `/src/components/wizard/Step7GenerateContent.tsx`

| Change | Description |
|--------|-------------|
| **`expectedSlideCount`** | New derived value from `carousel_structure.total_slides` or `carousel_copy.slides.length` |
| **Polling loop** | Only transitions to `'ready'` when `urls.length >= expectedSlideCount`. Partial URLs are set for display while polling continues |
| **`generateContent()` image check** | Three-way logic: all present → `'ready'`; partial → start polling (skip webhook); zero → trigger webhook + poll |
| **Count-based progress bar** | Progress bar fills based on `imageCount / expectedSlideCount` instead of `elapsed / timeout` |
| **Polling banner text** | Changed from `"Generating slide images... (45s)"` to `"Generating slide images — 3 of 10"` with elapsed time as secondary info |
| **Image thumbnails** | Slide preview cards show 48x48 thumbnail + green checkmark when image exists; grey placeholder with spinner when pending |
| **`handleCheckAgain`** | Compares count vs expected; partial → restart polling; all present → `'ready'` |
| **Timeout banner** | Shows `"7 of 10 images generated — some are still processing"` when partial images exist |

### State Transitions

```
generateContent() completes:
  → Images in DB: count >= expected  → 'ready' (skip webhook/polling)
  → Images in DB: count > 0         → 'polling' (skip webhook, resume with partial URLs)
  → Images in DB: count === 0       → 'polling' (trigger webhook, start polling)

During polling:
  → count >= expected → 'ready'
  → count < expected  → stay 'polling', update generatedImageUrls for display
  → elapsed >= 180s   → 'timeout'
```

### Status
- [x] Polling loop updated for progressive loading
- [x] Count-based progress bar replacing time-based
- [x] Image thumbnails in carousel preview cards
- [x] Timeout banner shows partial count
- [x] handleCheckAgain handles partial state
- [x] TypeScript clean (zero diagnostics)
- [ ] **Pending UI testing** — verify with live Carousel 10 run

---

## Session Log: February 9, 2025 - Auto-populate Generated Image URLs via DB Trigger

### Problem Identified
When n8n generates carousel images and uploads them to Supabase Storage (`A47/Graphic/`), the `content_outputs.generated_image_urls` column stayed null. The designed flow relied on n8n calling back to `/api/webhook/n8n-callback` with image URLs, but n8n never made that callback. This meant:
- Step 7's polling timed out after 3 minutes (images never appeared)
- History page showed no images even though they existed in storage
- Manual SQL backfills were needed to populate the column

### Solution Implemented
Created a **Postgres trigger on `storage.objects`** that automatically populates `generated_image_urls` whenever images are uploaded to `A47/Graphic/`. This eliminates the dependency on n8n's callback entirely.

### Database Changes

**Migration Applied:** `auto_populate_generated_image_urls`

1. **Trigger function** `public.handle_graphic_image_upload()`:
   - Fires AFTER INSERT on `storage.objects`
   - Filters for bucket `A47` with name starting with `Graphic/`
   - Extracts run_id UUID from filename pattern `Graphic/{uuid}-...`
   - Aggregates ALL image URLs for that run_id, ordered by `created_at ASC`
   - Updates `content_outputs.generated_image_urls` for the matching run (`is_current = true`)
   - Uses `SECURITY DEFINER` to write to `public.content_outputs` from a trigger on `storage.objects`

2. **Trigger** `on_graphic_image_upload` on `storage.objects` AFTER INSERT

3. **One-time backfill**: Populated `generated_image_urls` for all existing runs that had images in storage but null URLs (10 runs backfilled)

### Key Design Decisions
- Re-aggregates ALL images on each upload — ensures the list is always complete and ordered
- `ORDER BY created_at ASC` — n8n generates images in slide sequence, so chronological = correct order
- No count-gating — populates immediately on first upload, updates on each subsequent upload
- Step 7's existing polling picks up images progressively as they arrive

### Backfill Results
| Run ID (prefix) | Images |
|-----------------|--------|
| `5859f49c` | 5 |
| `952d279b` | 20 |
| `43da74d8` | 7 |
| `5f69bb17` | 5 |
| `f35e4bb0` | 5 |
| `9cb32375` | 5 |
| `3b290acd` | 10 |
| `9a96f538` | 10 |
| `89f73008` | 5 |
| `6f29c03b` | 3 |

### Status
- [x] Migration applied (trigger function + trigger)
- [x] Backfill completed for all existing runs
- [x] Trigger verified active (`tgenabled: "O"`)
- [x] User confirmed images populate correctly on new uploads
- **No app code changes needed** — existing polling in Step 7 and history page already read from `generated_image_urls`

---

## Session Log: February 6, 2025 - Dynamic Template Selection

### Problem Identified
AI was consistently defaulting to the same "safe" templates regardless of story content:

**Before Fix (Template Distribution):**
| Slide Type | Template | Usage Count |
|------------|----------|-------------|
| Intro | `breaking_news_neutral` | 23 (92%) |
| Intro | `news_carousel_1` | 2 (8%) |
| Intro | `breaking_news_sad` | 0 |
| Intro | `weather_color_overlay` | 0 |
| Content | `news_carousel_5` | 43 (dominant) |
| Content | `lifestyle_2` | 1 (only once!) |
| End | `end_slide_1` / `end_slide_2` | All |
| End | `end_slide_3` / `end_slide_4` | 0 |

**Root Cause:** Hardcoded template list in AI prompt with generic selection rules that didn't connect story characteristics to template choices.

### Solution Implemented
Replaced hardcoded template list with **dynamic database queries** that:
1. Query templates table at runtime (excludes only SKIPPED status)
2. Use structured `selection_criteria` JSONB column for story-appropriate matching
3. Pass template metadata to AI including when-to-use rules

### Database Changes

**Migration Applied:**
```sql
ALTER TABLE templates ADD COLUMN selection_criteria JSONB;
```

**Selection Criteria Structure:**
```json
{
  "slide_types": ["intro", "content", "end_slide"],
  "tone": ["sad", "neutral", "positive", "breaking"],
  "content_signals": ["quote_personal", "quote_formal", "timeline", "explainer"],
  "categories": ["politics", "weather", "lifestyle"],
  "priority": 1
}
```

**Templates Updated:** 24 templates (20 WORKING + 4 PARTIAL) now have selection_criteria populated.

### Files Created

| File | Purpose |
|------|---------|
| `/src/lib/templates/getTemplatesForCarousel.ts` | Queries non-SKIPPED templates with selection_criteria from DB |
| `/src/lib/templates/formatTemplatesForPrompt.ts` | Formats template data for AI prompt injection |
| `/src/lib/templates/index.ts` | Module exports |

### Files Modified

| File | Changes |
|------|---------|
| `/src/types/database.ts` | Added types: `TemplateStatus`, `SlideType`, `StoryTone`, `ContentSignal`, `TemplateSelectionCriteria`, `Template` |
| `/src/lib/ai/carousel-prompts.ts` | Contains `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateData)` function |
| `/src/app/api/runs/[id]/content/route.ts` | Imports template utilities, calls `getTemplatesForCarousel()`, uses dynamic prompt |

### Template Selection Logic

AI now selects templates based on:
1. **Slide type**: intro, content, or end_slide (must match position)
2. **Story tone**: sad, neutral, positive, breaking (detected from article content)
3. **Content signals**: quote_personal, quote_formal, timeline, explainer, visual_story, detailed_narrative
4. **News category**: politics, weather, lifestyle, crime, etc.
5. **Priority**: Lower number = preferred when multiple templates match (1 = highest priority)
6. **Variety rule**: Same content template cannot repeat more than twice consecutively

### Expected Behavior After Fix

| Story Characteristic | Expected Template |
|---------------------|-------------------|
| Sad/tragic news (death, disaster, crime) | `breaking_news_sad` intro |
| Weather news | `weather_color_overlay` intro |
| Personal quote (celebrity, expert, witness) | `lifestyle_2` |
| Official quote (legal, policy, government) | `news_carousel_4` |
| Timeline/chronological events | `timeline_1/2/3/4` |
| Explainer content | `instagram_post_12`, `circle_shape_*` |
| Positive story | `end_slide_3` for end |
| Sad/breaking story | `end_slide_1` for end |

### Verification Queries

```sql
-- Check template selection criteria is correctly populated
SELECT id, selection_criteria->'tone', selection_criteria->'content_signals'
FROM templates WHERE status != 'SKIPPED' ORDER BY id;

-- Compare template distribution after fix
SELECT slide->>'template_id' as template, COUNT(*)
FROM content_outputs, jsonb_array_elements(carousel_structure->'slides') as slide
WHERE carousel_structure IS NOT NULL AND created_at > '2026-02-06'
GROUP BY slide->>'template_id' ORDER BY COUNT(*) DESC;
```

### Status
- [x] Database migration applied
- [x] Selection criteria populated for all 24 eligible templates
- [x] Template query utility created
- [x] AI prompt converted to dynamic version
- [x] API route updated to use dynamic templates
- [ ] **Pending UI testing** - User will test and provide feedback

---

## Session Log: February 2, 2025 - n8n Webhook Integration Fix

### Completed
1. **Moved webhook trigger from Step 6 to Step 7**: Fixed timing issue where webhook fired before carousel data existed
   - `/src/components/wizard/Step6ReviewStoryboard.tsx` - Removed webhook trigger, simplified to just approve and nextStep()
   - `/src/components/wizard/Step7GenerateContent.tsx` - Added webhook trigger after generateContent() completes
2. **Webhook payload includes runId**: n8n can now query `content_outputs WHERE run_id = '<runId>'` to get carousel_structure and carousel_copy
3. **Flow corrected**:
   - Step 6: Click "Approve & Generate Content" → updates run status → nextStep()
   - Step 7: Page loads → useEffect triggers generateContent() → API creates carousel data → webhook fires with runId

### Key Code Changes
**Step 7** (`/src/components/wizard/Step7GenerateContent.tsx`):
```typescript
// After generateContent completes and fetchAllVersions():
if (wizardData.storyboard?.graphic_structure) {
  const webhookResult = await triggerGraphicGenerationWebhook({
    runId: runId,
    newsId: wizardData.article?.news_id || '',
    newsTitle: wizardData.article?.title || '',
    formatSpecName: wizardData.format?.spec_name || '',
    storyboard: wizardData.storyboard.graphic_structure,
    narrativeStrategy: wizardData.storyboard.narrative_strategy || [],
    triggeredAt: new Date().toISOString()
  })
}
```

**Step 6** (`/src/components/wizard/Step6ReviewStoryboard.tsx`):
- Removed `triggerGraphicGenerationWebhook` import
- Removed `isGeneratingImages` state
- Simplified `handleContinue()` to just update run status and call nextStep()

---

## Session Log: February 2, 2025 - Carousel Content Generation

### Completed
1. **Database Migration**: Added `carousel_structure` and `carousel_copy` JSONB columns to `content_outputs` table
2. **AI Prompts**: Carousel prompts now in `/src/lib/ai/carousel-prompts.ts`:
   - `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC` - Selects templates based on DB selection_criteria, tone, content signals
   - `GENERATE_CAROUSEL_COPY` - Writes copy matching word limits per template
3. **TypeScript Types**: Added carousel interfaces to `/src/types/database.ts`:
   - `CarouselSlideStructure`, `CarouselStructure`, `CarouselSlideCopy`, `CarouselCopy`
4. **Content API Route**: Modified `/src/app/api/runs/[id]/content/route.ts`:
   - Detects carousel formats: `Carousel 5`, `Carousel 7`, `Carousel 10`, `Quote Card`, `Single-page carousel`
   - Two-step generation: structure → copy
   - Includes storyboard in copy prompt for narrative guidance
5. **Step 7 UI**: Updated `/src/components/wizard/Step7GenerateContent.tsx`:
   - Carousel output displays as formatted JSON with slide count badge
   - Version switching and copy-to-clipboard work for carousel content
6. **Traceability IDs**: Added `news_id` and `artifact_id` to carousel JSON outputs
   - Modified storyboard artifact query to include `id` field
   - Both `carousel_structure` and `carousel_copy` now include source IDs at root level
   - Enables tracing generated content back to source news article and storyboard artifact

### Pending
- [x] **n8n integration**: Webhook now triggers from Step 7 with runId for querying carousel data
- [ ] **End-to-end test**: Create run with "Carousel 10" format, verify structure + copy generation
- [ ] **Storyboard fidelity check**: Verify copy follows storyboard's `narrative_strategy` and `graphic_structure`
- [ ] **Refinement flow**: Test carousel refinement (may need separate handling)

## Project Summary

A47 Media Workbench is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content (video, audio, text, graphic) while maintaining authentic brand voice through the "House Lens" system. Currently production-ready with 7 active publishers, 42 completed runs, and 58 AI-generated artifacts.

**Stack**: Next.js 14 + React 18 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

---

## Current Priorities

### 1. Automation Execution Logic (High)
Implement background job scheduler for automated content generation:
- Story selection algorithm based on user criteria (categories, keywords, velocity, recency)
- AI-driven angle/style selection using House Lens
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

---

## Active Issues

### Medium Priority
- **brand_kits 406 error**: `Step7GenerateContent.tsx:256` queries `brand_kits` with `.single()` but missing `.eq('publisher_id', user.id)` filter. Fix: add user filter + handle PGRST116 (no rows found). Pre-existing, non-blocking (caught in try/catch).
- **library privacy gap**: `library/page.tsx` has no `source_type` filter — user-searched articles may appear to all users. Fix: add `.or()` filter matching `articles/page.tsx`. (Dashboard `page.tsx` fixed — now filters to `source_type = 'editorial'` only.)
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

### Template System (NEW - Feb 6, 2025)
- `/src/lib/templates/getTemplatesForCarousel.ts` - Queries templates from DB with selection_criteria
- `/src/lib/templates/formatTemplatesForPrompt.ts` - Formats templates for AI consumption
- `/src/lib/templates/index.ts` - Module exports

### Keyword Search (NEW - Feb 10, 2026)
- `/src/app/api/search/keyword/route.ts` - Grok live search with URL verification
- `/src/app/api/search/process/route.ts` - Scrape + deep research + summarize + insert into news
- `/src/lib/ai/search-prompts.ts` - Search/research/summary prompts
- `/src/components/wizard/KeywordSearchPanel.tsx` - Search panel (input → results → processing)
- `/src/components/wizard/SearchResultCard.tsx` - Search result card with checkbox
- `/src/components/wizard/ProcessingOverlay.tsx` - Per-article processing progress

### Core Wizard (6-step flow)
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
- RLS on all tables including UPDATE/DELETE on `artifacts`
- History shows runs where `status = 'completed'` AND `content_outputs IS NOT NULL`
- Partial unique index enforces one active version per (run_id, artifact_type)
- Carousel formats use `carousel_structure` + `carousel_copy` columns (content column is null)
- `user_templates` table for Figma template ownership with RLS

**Environment Variables**:
- `FIGMA_API_URL=http://72.62.254.27:8200` (server-side only)
- Templates table has `status` (WORKING/PARTIAL/SKIPPED) and `selection_criteria` (JSONB) columns
- **DB trigger** `on_graphic_image_upload` on `storage.objects` auto-populates `content_outputs.generated_image_urls` when images are uploaded to `A47/Graphic/` — no n8n callback needed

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
- Safe ID for news inserts: epoch seconds + random offset (~1.7B range, far above n8n's sequential integers)
- `createServiceClient()` required for INSERT into `news` (RLS blocks anon inserts)
- `parseAIResponse()` has fallback regex: extracts first `{...}` or `[...]` from responses with surrounding text
- n8n ID generation: reads `max(id)+1` from Google Sheets, explicitly sets `id` field (NOT auto-increment)

---

*See Integration.md for detailed Figma integration documentation, ARCHITECTURE.md for full technical reference*
