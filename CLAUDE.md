# A47 Media Workbench - Claude Context

*Last Updated: February 6, 2026*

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
src/app/dashboard/templates/ — page, upload, [id], [id]/render pages
```

### Known Limitations
1. **One template per user**: path_prefix is `{user_id}` only. Backend needs to auto-append template_id for multi-template support.
2. **Legacy templates**: Templates with `storage_bucket = NULL` use legacy render endpoint.

### Infrastructure
| Service | URL | Purpose |
|---------|-----|---------|
| A47 Supabase | `cfsktcwxalknmohpuocg.supabase.co` | Auth, brand_kits, user_templates, figma_templates bucket |
| Figma Backend | `http://72.62.254.27:8200` | Template convert/CRUD/render API |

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

### 3. Multi-Template Support (Medium)
Fix Figma template storage to support multiple templates per user:
- Backend needs to auto-append template_id to path_prefix
- OR frontend pre-generates template_id before calling convert

### 4. End-to-End Testing (Medium)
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

### Figma Integration
- `/src/lib/figma/` - types, api, template-storage, content-mapper
- `/src/components/figma/` - UI components for template editing/rendering
- `/src/app/api/figma/` - API proxy routes with ownership checks
- `/src/app/dashboard/templates/` - Dashboard pages

### AI System
- `/src/lib/ai/system-prompts.ts` - GENERATE_ANGLES, GENERATE_STYLES, GENERATE_STORYBOARD, GENERATE_CONTENT, GENERATE_CAROUSEL_STRUCTURE, GENERATE_CAROUSEL_COPY
- `/src/lib/ai/lens-prompts.ts` - QA_LENS_PROMPT, SAMPLE_LENS_PROMPT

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
- `/src/components/dashboard/DashboardNav.tsx` - 6-item sidebar navigation (includes Templates)

---

## Quick Dev Notes

**Patterns**:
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

---

*See Integration.md for detailed Figma integration documentation, ARCHITECTURE.md for full technical reference*
