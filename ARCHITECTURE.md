# A47 Media Workbench - Technical Architecture

*Last Updated: February 11, 2026*

## Tech Stack

### Frontend
- **Framework**: Next.js 14.2.35 + React 18.3.1
- **Language**: TypeScript 5.3.3
- **Styling**: TailwindCSS 3.4.1
- **State**: Zustand 4.5.0
- **Data Fetching**: TanStack React Query 5.17.19
- **UI Components**: Custom library + @headlessui/react 1.7.18
- **Markdown**: react-markdown 10.1.0
- **Dates**: date-fns 3.3.1
- **Analytics**: @vercel/analytics 1.6.1

### Backend
- **Database**: Supabase PostgreSQL (cfsktcwxalknmohpuocg.supabase.co)
- **Auth**: Supabase Auth (email/password)
- **AI**: OpenRouter API (Claude Sonnet 4.5) + Grok (x-ai, keyword search) + Gemini (@google/genai, infographics)
- **Image Processing**: jszip@3.10.1
- **Figma Backend**: http://72.62.254.27:8200 (template convert/CRUD/render)

### Design System
- **Brand Color**: Teal (#007367)
- **Visual Style**: Glassmorphism effects
- **Typography**: Inter font family
- **Accessibility**: WCAG AA compliant
- **Animation**: GPU-accelerated, 60fps

---

## Database Schema

### Core Tables

**publishers** - User profiles (1:1 with auth.users)
- `id`, `user_id`, `name`, `bio`, `created_at`

**lenses** - House Lens definitions
- `id`, `name`, `publisher_id`, `created_at`

**lens_versions** - Versioned lens content
- `id`, `lens_id`, `version_number`, `json_payload` (JSONB), `is_current`, `is_definitive`, `created_at`

**news** - Source articles (editorial feed + user-searched)
- `id`, `news_id`, `title`, `summary`, `content`, `category`, `region`, `source_url`, `virality_score`, `image_scrape_url`, `created_at`
- `source_type` (TEXT, default `'editorial'`) — `'editorial'` for A47 feed/n8n, `'user_search'` for keyword search
- `publisher_id` (UUID) — owner for user-searched articles
- `search_keyword` (TEXT) — keyword used to find article
- `original_url` (TEXT) — original article URL

**format_specs** - Output format specifications
- `id`, `name`, `category` (video/audio/text/graphic), `specs` (JSONB), `created_at`

**runs** - Content generation sessions
- `id`, `publisher_id`, `news_id`, `lens_id`, `format_spec_id`, `status`, `created_at`

**artifacts** - AI-generated outputs (angles, storyboards)
- `id`, `run_id`, `artifact_type`, `content` (JSONB), `version_number`, `is_active`, `superseded_at`, `created_at`
- Partial unique index: `idx_artifacts_active_version` (one active version per run_id + artifact_type)

**content_outputs** - Final generated content with versions
- `id`, `run_id`, `content` (JSONB), `carousel_structure` (JSONB), `carousel_copy` (JSONB), `generated_image_urls` (TEXT[]), `infographic_image` (TEXT), `version_number`, `is_current`, `created_at`

**templates** - Carousel template definitions
- `id`, `name`, `category`, `requires_image`, `status` (WORKING/PARTIAL/SKIPPED), `usage_notes`, `text_limits` (JSONB), `input_fields` (JSONB), `selection_criteria` (JSONB), `figma_node_id`, `layout_config` (JSONB), `layer_config` (JSONB)

### Brand & Automation Tables

**brand_kits** - Brand assets
- `id`, `publisher_id`, `colors` (JSONB), `templates` (JSONB), `guidelines` (TEXT), `avatar_url`, `created_at`

**automations** - Scheduled content generation (UI only, no execution yet)
- `id`, `publisher_id`, `name`, `status`, `schedule_type`, `schedule_time`, `selection_criteria` (JSONB), `format_spec_id`, `created_at`

**notifications** - User notifications
- `id`, `publisher_id`, `type`, `title`, `message`, `preview_data` (JSONB), `is_read`, `related_run_id`, `related_automation_id`, `created_at`

### Figma Integration Tables

**user_templates** - Per-user Figma template ownership
- `id`, `publisher_id`, `figma_template_id`, `name`, `preview_url`, `storage_bucket`, `created_at`
- RLS: Users can only view/modify their own templates
- `storage_bucket = 'figma_templates'` for A47 bucket, `NULL` for legacy

### Storage Buckets
- **avatars** — AI avatar images (10MB limit, public access)
- **figma_templates** — Figma template assets with per-user folders
- **A47** — n8n-generated graphic images (path: `Graphic/{run_id}-...`)

### Database Triggers
- **`on_graphic_image_upload`** on `storage.objects` AFTER INSERT — Auto-populates `content_outputs.generated_image_urls` when images are uploaded to `A47/Graphic/`. Uses `SECURITY DEFINER`. Re-aggregates all images for a run_id on each upload, ordered by `created_at ASC`.

### Security
- Row Level Security on all tables
- Users can only CRUD their own data
- All authenticated users can read `news` and `format_specs`
- UPDATE and DELETE policies on `artifacts` table
- RLS on `user_templates` (per-user ownership)
- `createServiceClient()` used for server-side operations that bypass RLS (e.g., INSERT into `news`)

---

## House Lens System

### 6 Fixed Sections
1. **Brand Voice & Personality** - Who they are, credentials, values, communication style
2. **Target Audience** - Demographics, psychographics, pain points, needs
3. **Topics Covered** - Themes, subjects, industries, areas of focus
4. **Tone & Style** - Writing tone, formality, vocabulary, stylistic preferences
5. **Editorial Perspective** - Unique angle, stance on issues, worldview
6. **Content Goals** - What content should achieve, how readers should think/feel/act

### Storage Architecture
- All lens data stored in `json_payload` column (JSON-first)
- Bidirectional markdown ↔ JSON conversion for AI compatibility
- Version tracking with `is_definitive` flag
- Iterative workflow: draft → test → refine → definitive

---

## Complete File Structure

### Pages

**Dashboard**
- `/src/app/dashboard/page.tsx` - Dashboard home (two-column layout, editorial articles only)
- `/src/app/dashboard/library/page.tsx` - Combined Articles + History
- `/src/app/dashboard/create/page.tsx` - Content wizard entry
- `/src/app/dashboard/lens/page.tsx` - House Lens management
- `/src/app/dashboard/lens/[id]/page.tsx` - Lens detail/edit
- `/src/app/dashboard/lens/create/page.tsx` - Choose creation method
- `/src/app/dashboard/lens/[id]/edit/page.tsx` - Lens edit
- `/src/app/dashboard/history/page.tsx` - History list
- `/src/app/dashboard/history/[id]/page.tsx` - Content detail view
- `/src/app/dashboard/articles/page.tsx` - Articles library (with source_type privacy filter)
- `/src/app/dashboard/settings/page.tsx` - Settings (Profile, Account, Preferences)
- `/src/app/dashboard/help/page.tsx` - Help & documentation
- `/src/app/dashboard/brand-kit/page.tsx` - Brand Kit management
- `/src/app/dashboard/automations/page.tsx` - Automations list
- `/src/app/dashboard/automations/create/page.tsx` - Create automation
- `/src/app/dashboard/automations/[id]/page.tsx` - Edit automation
- `/src/app/dashboard/templates/page.tsx` - Figma template management
- `/src/app/dashboard/templates/upload/page.tsx` - Upload Figma JSON
- `/src/app/dashboard/templates/plugin/page.tsx` - Figma plugin install
- `/src/app/dashboard/templates/[id]/page.tsx` - Template detail/edit
- `/src/app/dashboard/templates/[id]/render/page.tsx` - Template render preview

**Auth**
- `/src/app/auth/login/page.tsx` - Login
- `/src/app/auth/sign-up/page.tsx` - Sign up
- `/src/app/auth/forgot-password/page.tsx` - Forgot password
- `/src/app/auth/reset-password/page.tsx` - Reset password

**Landing**
- `/src/app/page.tsx` - Marketing landing page

### API Routes

**Lens**
- `/src/app/api/lens/generate-from-qa/route.ts` - Generate lens from Q&A
- `/src/app/api/lens/generate-from-samples/route.ts` - Generate lens from samples
- `/src/app/api/lens/test-transform/route.ts` - Test lens with sample article

**Runs**
- `/src/app/api/runs/[id]/angles/route.ts` - Generate content angles
- `/src/app/api/runs/[id]/storyboard/route.ts` - Generate storyboard
- `/src/app/api/runs/[id]/content/route.ts` - Generate final content (text + carousel)
- `/src/app/api/runs/[id]/content/refine/route.ts` - Refine content
- `/src/app/api/runs/[id]/content/images/route.ts` - Fetch generated image URLs

**Integrations**
- `/src/app/api/webhook/n8n-images/route.ts` - n8n webhook proxy (fire-and-forget)

**Search**
- `/src/app/api/search/keyword/route.ts` - Grok live search with URL verification
- `/src/app/api/search/process/route.ts` - Scrape + deep research + summarize + insert into news

**Figma**
- `/src/app/api/figma/convert/route.ts` - Convert Figma JSON to template
- `/src/app/api/figma/templates/route.ts` - List user templates
- `/src/app/api/figma/templates/[id]/route.ts` - Template CRUD
- `/src/app/api/figma/render/route.ts` - Render template to image

**Features**
- `/src/app/api/brand-kit/route.ts` - Brand Kit CRUD
- `/src/app/api/brand-kit/avatar/route.ts` - Avatar upload/delete
- `/src/app/api/automations/route.ts` - Automations list/create
- `/src/app/api/automations/[id]/route.ts` - Automation CRUD
- `/src/app/api/automations/[id]/toggle/route.ts` - Toggle automation status
- `/src/app/api/notifications/route.ts` - Notifications list
- `/src/app/api/notifications/[id]/read/route.ts` - Mark notification read
- `/src/app/api/notifications/mark-all-read/route.ts` - Mark all read

### Components

**Dashboard**
- `/src/components/dashboard/DashboardNav.tsx` - Sidebar navigation (6 items, includes Templates)
- `/src/components/dashboard/DashboardHeader.tsx` - Top header with notification bell
- `/src/components/dashboard/StatsStrip.tsx` - Horizontal metrics display
- `/src/components/dashboard/TrendingSources.tsx` - Article list with virality badges
- `/src/components/dashboard/ContentPipeline.tsx` - In-progress runs display

**Wizard (6-step flow)**
- `/src/components/wizard/ContentWizard.tsx` - Main wizard orchestrator
- `/src/components/wizard/Step1SelectArticle.tsx` - Two-tile layout: Browse A47 Articles + Search the Web
- `/src/components/wizard/Step2SelectLens.tsx` - Lens selection
- `/src/components/wizard/Step3SelectFormat.tsx` - Format selection
- `/src/components/wizard/Step4GenerateAngles.tsx` - Angle generation
- `/src/components/wizard/Step5ReviewStoryboard.tsx` - Storyboard review + inline editing (was Step 6)
- `/src/components/wizard/Step6GenerateContent.tsx` - Content generation + refinement (was Step 7)
- `/src/components/wizard/KeywordSearchPanel.tsx` - Keyword search panel (input → results → processing → done)
- `/src/components/wizard/SearchResultCard.tsx` - Search result card with checkbox
- `/src/components/wizard/ProcessingOverlay.tsx` - Per-article processing progress overlay

**Figma**
- `/src/components/figma/CanvasPreview.tsx` - Template canvas preview
- `/src/components/figma/LayerList.tsx` - Template layer list
- `/src/components/figma/LayerRow.tsx` - Individual layer row
- `/src/components/figma/DynamicForm.tsx` - Dynamic field editor
- `/src/components/figma/RenderPreview.tsx` - Render result preview
- `/src/components/figma/DragDropZone.tsx` - JSON file upload zone
- `/src/components/figma/TemplateCard.tsx` - Template card in grid

**Lens**
- `/src/components/lens/LensQAWizard.tsx` - Q&A lens wizard
- `/src/components/lens/LensSamplesWizard.tsx` - Sample lens wizard
- `/src/components/lens/StructuredLensEditor.tsx` - 6-section collapsible editor
- `/src/components/lens/LensNameEditor.tsx` - Inline rename component
- `/src/components/lens/LensTestFlow.tsx` - Test lens with sample articles

**History**
- `/src/components/history/FinalContentDisplay.tsx` - Content display in history detail

**Features**
- `/src/components/settings/SettingsForm.tsx` - Settings form with tabs
- `/src/components/brand-kit/BrandKitForm.tsx` - Brand Kit 4-tab form
- `/src/components/automations/AutomationCard.tsx` - Automation card with toggle
- `/src/components/automations/AutomationForm.tsx` - Create/edit automation form
- `/src/components/notifications/NotificationBell.tsx` - Header notification bell

**UI**
- `/src/components/ui/Button.tsx` - Reusable button
- `/src/components/ui/CopyButton.tsx` - Copy-to-clipboard

### Libraries & Utilities

**Supabase**
- `/src/lib/supabase/client.ts` - Browser client
- `/src/lib/supabase/server.ts` - Server client + `createServiceClient()` (service role)

**AI**
- `/src/lib/ai/index.ts` - Barrel re-exports all prompts + openrouter utilities
- `/src/lib/ai/openrouter.ts` - `callOpenRouter()` (with optional `model` param), `callOpenRouterImageGen()`, `parseAIResponse()` (with fallback regex JSON extraction)
- `/src/lib/ai/wizard-prompts.ts` - GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT
- `/src/lib/ai/carousel-prompts.ts` - GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY
- `/src/lib/ai/infographic-prompts.ts` - GENERATE_INFOGRAPHIC_PROMPT
- `/src/lib/ai/lens-prompts.ts` - SAMPLE_EXTRACTION_PROMPT, QA_GENERATION_PROMPT, TEST_TRANSFORM_PROMPT
- `/src/lib/ai/search-prompts.ts` - SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM, buildDeepResearchUser, SUMMARY_AGENT_SYSTEM

**Templates**
- `/src/lib/templates/getTemplatesForCarousel.ts` - Queries templates from DB (status = WORKING, selection_criteria IS NOT NULL)
- `/src/lib/templates/formatTemplatesForPrompt.ts` - Formats templates for AI consumption (includes max_characters)
- `/src/lib/templates/index.ts` - Module exports

**Figma**
- `/src/lib/figma/types.ts` - Figma template types
- `/src/lib/figma/api.ts` - Figma backend API client
- `/src/lib/figma/template-storage.ts` - Supabase storage operations
- `/src/lib/figma/content-mapper.ts` - Map content to template layers

**Lens**
- `/src/lib/lens/lens-parser.ts` - Markdown ↔ JSON conversion
- `/src/lib/lens/lens-validation.ts` - Lens validation (isLensUsable, isLensEmpty)
- `/src/lib/lens/test-articles.ts` - 3 neutral sample articles ~250 words

**Integrations**
- `/src/lib/webhooks/n8n.ts` - n8n webhook client (fire-and-forget)

**Types**
- `/src/types/database.ts` - Database types (all table interfaces, carousel types, template types, NewsArticle with search fields)
- `/src/types/brand-kit.ts` - Brand Kit types

---

## Integration Patterns

### AI Integration (OpenRouter)
- Use Claude Sonnet 4.5 via OpenRouter API (`OPENROUTER_API_KEY`, server-side only)
- Structured JSON outputs from AI
- `parseAIResponse()` with fallback regex extraction for responses with surrounding text
- maxTokens: 6144 for storyboards
- Optional `model` parameter for non-default models (e.g., Grok for keyword search)

### Grok Keyword Search
- Model: `x-ai/grok-4.1-fast:online` (`:online` suffix enables live web + X/Twitter search)
- URL verification: parallel HEAD requests with 5s timeout filter out fabricated URLs
- Beautiful Soup scrape (`http://72.60.237.157:5002/scrape-images`) for hero images only
- `createServiceClient()` for INSERT into `news` (bypasses RLS)
- Safe ID: epoch seconds + random offset (~1.7B range, avoids n8n collision)

### Figma Backend Integration
- Backend URL: `http://72.62.254.27:8200` (env: `FIGMA_API_URL`)
- Routes: `/api/a47/convert`, `/api/a47/render`, `/api/a47/templates/*`
- Storage config sent with convert/render requests includes Supabase credentials + bucket + path_prefix

### n8n Image Generation
- **Fire-and-forget**: Step 6 triggers webhook, returns immediately
- **DB Trigger**: `on_graphic_image_upload` on `storage.objects` auto-populates `generated_image_urls`
- **Progressive Polling**: Step 6 polls `content_outputs` for images, shows "X of Y" progress
- Webhook URL: `https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a`
- Server-side proxy API route for CORS bypass

### Database Patterns
- JSON-first storage for lens data
- Versioning with `is_active`, `is_definitive`, `version_number` flags
- UPDATE deactivation + INSERT new version pattern for regeneration
- Row Level Security on all tables
- Partial unique index enforces one active version per (run_id, artifact_type)
- `source_type` column on `news` distinguishes editorial vs user-searched articles

---

## CSS Utilities

```css
/* Hover animation */
.card-lift {
  transition: transform 300ms ease-out, box-shadow 300ms ease-out;
}
.card-lift:hover {
  transform: translateY(-4px);
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.15);
}

/* Pulsing animation for in-progress states */
.status-dot-pulse {
  animation: pulse 2s ease-in-out infinite;
}

/* Glassmorphism */
.glass-card {
  background: rgba(255, 255, 255, 0.6);
  backdrop-filter: blur(16px);
}
```

All transitions use 300ms ease-out for consistency.

---

## Environment Variables

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=[configured]
SUPABASE_SERVICE_ROLE_KEY=[configured]

# AI
OPENROUTER_API_KEY=[configured]
NEXT_PUBLIC_GEMINI_API_KEY=[configured]

# n8n
N8N_GRAPHIC_WEBHOOK_URL=https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a
N8N_CALLBACK_SECRET=[configured]

# Figma
FIGMA_API_URL=http://72.62.254.27:8200
```

---

## Git Structure

- **Upstream**: `andreteow/a47-newsroom-platform-andre` (main)
- **Fork**: `kenooimh/a47-newsroom-platform-andre`
- **Merged PRs**: #1 n8n webhook (Jan 30), #7-#8 image automation (Feb 2026)

---

## Reference Documents

- `/HISTORY.md` - Version history and session summaries
- `/WORKFLOWS.md` - User journeys and content pipeline
- `/N8N_INTEGRATION.md` - n8n webhook integration details
- `/IMPLEMENTATION_PLAN.md` - Implementation roadmap
- `/CLAUDE.md` - Claude context and active development notes
