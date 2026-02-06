# A47 Media Workbench - Claude Context

*Last Updated: February 6, 2025*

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
| `/src/lib/ai/system-prompts.ts` | Added `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateData)` function |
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
2. **AI Prompts**: Added two new prompts to `/src/lib/ai/system-prompts.ts`:
   - `GENERATE_CAROUSEL_STRUCTURE` - Selects templates based on slide count, image availability, news tone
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

### 3. End-to-End Testing (Medium)
Verify complete workflow and edge cases:
- Full flow: dashboard → lens → article → angles → styles → storyboard → content
- Test all regeneration flows and version navigation
- Verify n8n image generation (download individual/all, different formats)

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

### AI System
- `/src/lib/ai/system-prompts.ts` - GENERATE_ANGLES, GENERATE_STYLES, GENERATE_STORYBOARD, GENERATE_CONTENT, GENERATE_CAROUSEL_STRUCTURE_DYNAMIC
- `/src/lib/ai/lens-prompts.ts` - QA_LENS_PROMPT, SAMPLE_LENS_PROMPT

### Template System (NEW - Feb 6, 2025)
- `/src/lib/templates/getTemplatesForCarousel.ts` - Queries templates from DB with selection_criteria
- `/src/lib/templates/formatTemplatesForPrompt.ts` - Formats templates for AI consumption
- `/src/lib/templates/index.ts` - Module exports

### Core Wizard (7-step flow)
- `/src/components/wizard/Step6ReviewStoryboard.tsx` - Storyboard with inline editing
- `/src/components/wizard/Step7GenerateContent.tsx` - Content generation + refinement

### Key API Routes
- `/src/app/api/runs/[id]/content/refine/route.ts` - Content refinement
- `/src/app/api/webhook/n8n-images/route.ts` - n8n image generation proxy
- `/src/app/api/automations/` - Automation CRUD (UI only, no execution)

### Dashboard
- `/src/app/dashboard/page.tsx` - Two-column layout (Trending Sources + Pipeline)
- `/src/app/dashboard/library/page.tsx` - Combined Articles + History
- `/src/components/dashboard/DashboardNav.tsx` - 5-item sidebar navigation

---

## Quick Dev Notes

**Patterns**:
- JSON-first storage for lens data in `json_payload` column
- Artifact versioning: `is_active`, `is_definitive`, `version_number` flags
- Server-side proxy for n8n webhooks (CORS bypass)
- CSS utilities: `.card-lift`, `.status-dot-pulse`, `.glass-card`

**Database**:
- RLS on all tables including UPDATE/DELETE on `artifacts`
- History shows runs where `status = 'completed'` AND `content_outputs IS NOT NULL`
- Partial unique index enforces one active version per (run_id, artifact_type)
- Carousel formats use `carousel_structure` + `carousel_copy` columns (content column is null)
- Templates table has `status` (WORKING/PARTIAL/SKIPPED) and `selection_criteria` (JSONB) columns

**Template Selection**:
- Templates are queried at runtime from DB (excludes SKIPPED status only)
- `selection_criteria` contains: slide_types, tone, content_signals, categories, priority
- AI prompt is a function: `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateData)`
- Priority 1 = highest preference when multiple templates match

---

*See HISTORY.md for session logs, ARCHITECTURE.md for full technical reference*
