# A47 Media Workbench - Project History

*Last Updated: February 2, 2025*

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

---

## Session Summaries (Jan 27-31, 2025)

### Jan 27 - Lens Architecture Overhaul
Removed `markdown_content` from database, implemented JSON-first storage with `json_payload`. Created 6-section structured editor with collapsible UI. Added iterative workflow with draft/definitive states and inline rename functionality.

### Jan 28 - Angle Generation Sprint
Achieved 40% speed improvement (2+ min → 25-79 sec) by streamlining prompts. Implemented artifact versioning system with `version_number`, `is_active`, `superseded_at`. Added lens validation requiring 3+ sections with 50+ chars. Built version navigation UI.

### Jan 29 - Format-Specific Storyboards
Created TypeScript types for video/audio/text/graphic structures. Rebuilt GENERATE_STORYBOARD prompt (~350 lines, format-aware). Implemented four specialized display components in Step 6. Simplified UI by hiding key facts, pacing, quality checks (~40% page reduction).

### Jan 30 (Session 1) - Storyboard Optimization & Inline Editing
Condensed GENERATE_STORYBOARD prompt from ~298 to ~122 lines (59% reduction). Fixed JSON truncation by increasing maxTokens 5120→6144. Implemented inline editing for all 4 formats with per-section edit mode and Save/Cancel.

### Jan 30 (Session 2) - Content Refinement & Pages
Built refinement API with 6 presets (Shorter, Longer, More Casual, More Formal, Add Data, More Story). Added version comparison UI with Previous/Next navigation. Created Settings page (Profile, Account, Preferences tabs) and Help page (Getting Started, FAQ, Support).

### Jan 30 (Session 3) - Dashboard & Bug Fixes
Redesigned dashboard from server to client component with single-column layout. Fixed critical RLS policy issues by adding UPDATE and DELETE policies on `artifacts` table. Fixed storyboard versioning and edit save functionality.

### Jan 30 (Session 4) - n8n Webhook Integration
Created webhook utility and API proxy for n8n image generation. Implemented multi-format response handling (ZIP, PNG, JPEG, JSON URLs). Built image gallery UI with download functionality. Merged via PR #1.

### Jan 30 (Session 5) - Brand Kit & Automations
Created Brand Kit page with 4 tabs (Colors, Templates, Guidelines, Avatar). Built Automations section with create/edit/delete (max 4), schedule configuration, selection criteria. Added notification bell to header. Created database migrations for new tables.

### Jan 31 (Session 6) - Rebrand & Dashboard Redesign
Full rebrand from "Publisher Lens" to "A47 Media Workbench". Dashboard redesign with two-column layout (Trending Sources 65% + Content Pipeline 35%). Navigation simplified from 10 to 5 items. Created Library page combining Articles + History. Updated all auth pages to match new branding.

### Jan 30-31 (Ken Sessions) - Webhook Enhancements
Added `newsId` to webhook payload for n8n to link images to news articles. Migrated to new Supabase project. Updated production webhook URL.

---

## Resolved Issues

### Database & Schema
- **Lens Architecture Overhaul** (Jan 27): Fixed AI prompt format mismatch, removed `markdown_content`, implemented JSON-first storage
- **Empty Lens List** (Jan 27): Updated queries from `markdown_content` to `json_payload` and `is_definitive` flag
- **Angles API Lens Data Bug** (Jan 28): Updated API to query `json_payload` instead of deleted column

### Artifacts & Versioning
- **Duplicate Artifacts** (Jan 28): Implemented versioning system with unique constraints
- **Angle/Style/Storyboard Regeneration 500 Error** (Jan 30): Added missing RLS UPDATE and DELETE policies on `artifacts` table
- **Storyboard Edit Save 400 Error** (Jan 30): Removed non-existent `updated_at` column from UPDATE query

### Performance
- **Storyboard Generation Time** (Jan 30): Condensed prompt 59% + optimized maxTokens; now 20-50 seconds
- **Storyboard 500 Error (JSON Truncation)** (Jan 30): Increased maxTokens 5120→6144

### UI/UX
- **Inline Editing** (Jan 30): Implemented for all 4 formats with database integration
- **Repetitive Style Bias** (Jan 30): Added explicit diversity rules to GENERATE_STYLES prompt
- **Settings Button Disabled** (Jan 30): Fixed navigation in profile dropdown
- **Dashboard 400 Error** (Jan 30, Jan 31): Fixed queries using non-existent columns (`updated_at`, `current_step`)
- **TypeScript Set Iteration Error** (Jan 31): Changed `[...new Set(arr)]` to `Array.from(new Set(arr))`

---

## Breaking Changes & Migration Notes (Jan 27, 2025)

### Database Schema Changes
1. **Removed**: `markdown_content` from `lens_versions` table
2. **Added**: `is_definitive` BOOLEAN to `lens_versions` table

### Behavioral Changes
- Lens list now shows ONLY lenses with `is_definitive: true` AND `is_current: true`
- AI generates `# Brand Voice & Personality` format (not `## 1) Identity & Promise`)

### Component API Changes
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

### Implemented Requests
- Page too long → Hidden key facts, pacing, quality checks (~40% reduction)
- Generation too slow → Condensed prompts (30-50% improvement)
- Inline editing → All 4 formats supported
- Dashboard redesign → Two-column layout with quick create

---

## Key Decisions

### Confirmed
- Single-user focus (no teams/workspaces yet)
- OpenRouter for AI (no direct OpenAI/Anthropic)
- Clipboard copy only (no export features yet)
- News from external pipeline (no URL ingestion)

### Business Rules
- Human-in-the-loop always
- Quality over speed
- Voice is sacred
- Format-native thinking
- Transparent AI
