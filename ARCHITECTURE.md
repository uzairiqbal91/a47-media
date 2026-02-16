# A47 Media Workbench - Technical Architecture

*Last Updated: February 2, 2025*

## Tech Stack

### Frontend
- **Framework**: Next.js 14.2.35 + React 18.3.1
- **Language**: TypeScript 5.3.3
- **Styling**: TailwindCSS 3.4.1
- **State**: Zustand 4.5.0
- **Data Fetching**: TanStack React Query 5.17.19
- **UI Components**: Custom library + @headlessui/react 1.7.18

### Backend
- **Database**: Supabase PostgreSQL (cfsktcwxalknmohpuocg.supabase.co)
- **Auth**: Supabase Auth (email/password)
- **AI**: OpenRouter API (Claude Sonnet 4.5) via openai@4.24.1
- **Image Processing**: jszip@3.10.1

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
- Note: `markdown_content` removed Jan 27, 2025

**news** - Pre-existing articles from external pipeline
- `id`, `news_id`, `title`, `summary`, `content`, `category`, `region`, `source_url`, `virality_score`, `created_at`

**format_specs** - Output format specifications
- `id`, `name`, `category` (video/audio/text/graphic), `specs` (JSONB), `created_at`

**runs** - Content generation sessions
- `id`, `publisher_id`, `news_id`, `lens_id`, `format_spec_id`, `status`, `created_at`

**artifacts** - AI-generated outputs (angles, styles, storyboards)
- `id`, `run_id`, `artifact_type`, `content` (JSONB), `version_number`, `is_active`, `superseded_at`, `created_at`
- Partial unique index: `idx_artifacts_active_version` (one active version per run_id + artifact_type)

**content_outputs** - Final generated content with versions
- `id`, `run_id`, `content` (JSONB), `version_number`, `is_current`, `created_at`

### Session 5 Additions (Jan 30, 2025)

**brand_kits** - Brand assets
- `id`, `publisher_id`, `colors` (JSONB), `templates` (JSONB), `guidelines` (TEXT), `avatar_url`, `created_at`

**automations** - Scheduled content generation
- `id`, `publisher_id`, `name`, `status`, `schedule_type`, `schedule_time`, `selection_criteria` (JSONB), `format_spec_id`, `created_at`

**notifications** - User notifications
- `id`, `publisher_id`, `type`, `title`, `message`, `preview_data` (JSONB), `is_read`, `related_run_id`, `related_automation_id`, `created_at`

**avatars bucket** - Supabase Storage for AI avatar images (10MB limit, public access)

### Security
- Row Level Security on all tables
- Users can only CRUD their own data
- All authenticated users can read `news` and `format_specs`
- UPDATE and DELETE policies on `artifacts` table (added Jan 30)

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
- Markdown format deprecated (removed `markdown_content` column)
- Bidirectional markdown ↔ JSON conversion for AI compatibility
- Version tracking with `is_definitive` flag
- Iterative workflow: draft → test → refine → definitive

---

## Complete File Structure

### Pages

**Dashboard**
- `/src/app/dashboard/page.tsx` - Dashboard home (two-column layout)
- `/src/app/dashboard/library/page.tsx` - Combined Articles + History
- `/src/app/dashboard/create/page.tsx` - Content wizard entry
- `/src/app/dashboard/lens/page.tsx` - House Lens management
- `/src/app/dashboard/lens/[id]/page.tsx` - Lens detail/edit
- `/src/app/dashboard/history/[id]/page.tsx` - Content detail view
- `/src/app/dashboard/settings/page.tsx` - Settings (Profile, Account, Preferences)
- `/src/app/dashboard/help/page.tsx` - Help & documentation
- `/src/app/dashboard/brand-kit/page.tsx` - Brand Kit management
- `/src/app/dashboard/automations/page.tsx` - Automations list
- `/src/app/dashboard/automations/create/page.tsx` - Create automation
- `/src/app/dashboard/automations/[id]/page.tsx` - Edit automation
- `/src/app/dashboard/articles/page.tsx` - Articles library (legacy)
- `/src/app/dashboard/history/page.tsx` - History list (legacy)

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

**Runs**
- `/src/app/api/runs/[id]/angles/route.ts` - Generate content angles
- `/src/app/api/runs/[id]/styles/route.ts` - Generate style recommendations
- `/src/app/api/runs/[id]/storyboard/route.ts` - Generate storyboard
- `/src/app/api/runs/[id]/content/route.ts` - Generate final content
- `/src/app/api/runs/[id]/content/refine/route.ts` - Refine content

**Integrations**
- `/src/app/api/webhook/n8n-images/route.ts` - n8n webhook proxy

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
- `/src/components/dashboard/DashboardNav.tsx` - Sidebar navigation (5 items)
- `/src/components/dashboard/DashboardHeader.tsx` - Top header with notification bell
- `/src/components/dashboard/StatsStrip.tsx` - Horizontal metrics display
- `/src/components/dashboard/TrendingSources.tsx` - Article list with virality badges
- `/src/components/dashboard/ContentPipeline.tsx` - In-progress runs display

**Wizard (7-step flow)**
- `/src/components/wizard/ContentWizard.tsx` - Main wizard orchestrator
- `/src/components/wizard/Step1SelectArticle.tsx` - Article selection
- `/src/components/wizard/Step2SelectLens.tsx` - Lens selection
- `/src/components/wizard/Step3SelectFormat.tsx` - Format selection
- `/src/components/wizard/Step4GenerateAngles.tsx` - Angle generation
- `/src/components/wizard/Step5SelectStyle.tsx` - Style selection
- `/src/components/wizard/Step6ReviewStoryboard.tsx` - Storyboard review + inline editing
- `/src/components/wizard/Step7GenerateContent.tsx` - Content generation + refinement

**Lens**
- `/src/components/lens/LensQAWizard.tsx` - Q&A lens wizard
- `/src/components/lens/LensSamplesWizard.tsx` - Sample lens wizard
- `/src/components/lens/StructuredLensEditor.tsx` - 6-section collapsible editor
- `/src/components/lens/LensNameEditor.tsx` - Inline rename component
- `/src/components/lens/LensTestFlow.tsx` - Test lens with sample articles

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
- `/src/lib/supabase/server.ts` - Server client

**AI**
- `/src/lib/ai/openrouter.ts` - OpenRouter API wrapper
- `/src/lib/ai/system-prompts.ts` - Generation prompts (angles, styles, storyboard, content)
- `/src/lib/ai/lens-prompts.ts` - Lens generation prompts

**Lens**
- `/src/lib/lens/lens-parser.ts` - Markdown ↔ JSON conversion
- `/src/lib/lens/lens-validation.ts` - Lens validation (isLensUsable, isLensEmpty)
- `/src/lib/lens/test-articles.ts` - 3 neutral sample articles ~250 words

**Integrations**
- `/src/lib/webhooks/n8n.ts` - n8n webhook client

**Types**
- `/src/types/database.ts` - Database types (VideoBeat, AudioSegment, TextSection, GraphicSlide, Automation, Notification)
- `/src/types/brand-kit.ts` - Brand Kit types

---

## Integration Patterns

### AI Integration (OpenRouter)
- Use Claude Sonnet 4.5 via OpenRouter API
- Structured JSON outputs from AI
- Fallback to simpler prompts on failure
- Cache successful generations
- maxTokens: 6144 for storyboards

### n8n Webhook Integration
- Server-side proxy API routes for CORS bypass
- Webhook URL: `https://n8n.srv1078519.hstgr.cloud/webhook/deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
- Magic byte detection for format identification (ZIP, PNG, JPEG)
- Multi-format response handling (ZIP archives, direct images, JSON URLs)
- Direct URL usage for Supabase storage
- Response time: 2-3 minutes (blocking call)

### Database Patterns
- JSON-first storage for lens data
- Versioning with `is_active`, `is_definitive`, `version_number` flags
- UPDATE deactivation + INSERT new version pattern for regeneration
- Row Level Security on all tables
- Partial unique index enforces one active version per (run_id, artifact_type)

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
VITE_SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
VITE_SUPABASE_ANON_KEY=[configured]
SUPABASE_SERVICE_ROLE_KEY=[configured]
VITE_OPENROUTER_API_KEY=[configured]
VITE_GEMINI_API_KEY=[configured for landing page]
```

---

## Production Metrics (Jan 31, 2025)

- **7 publishers** - Active user accounts
- **7 lenses** - House Lens definitions created
- **13 lens versions** - Total versions across all lenses
- **42 runs** - Content generation sessions completed
- **58 artifacts** - AI-generated outputs
- **11 content outputs** - Final content pieces produced
- **45 news articles** - Available source articles
- **28 format specs** - Output format specifications

---

## Git Structure

- **Upstream**: `andreteow/a47-newsroom-platform-andre` (main)
- **Fork**: `kenooimh/a47-newsroom-platform-andre`
- **Merged PR #1**: n8n webhook integration (Jan 30, 2025)

---

## Reference Documents

- `/a47-docs/00-PROJECT-CONTEXT.md` - Complete overview
- `/a47-docs/01-VISION.md` - Product vision
- `/a47-docs/02-PRD.md` - Requirements
- `/a47-docs/03-USER-JOURNEY.md` - User flows
- `/a47-docs/DATABASE_SETUP.md` - DB configuration
- `/a47-docs/DESIGN-SYSTEM-SUMMARY.md` - UI components
- `/N8N_INTEGRATION.md` - n8n webhook documentation
