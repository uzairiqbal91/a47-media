# A47 Media Workbench - Current State & Priorities

*Last Updated: January 31, 2025 (Session 6)*
*Single source of truth for active development context*

**Quick Reference**:
- **HISTORY.md** - Version history, resolved issues, past decisions
- **ARCHITECTURE.md** - Technical stack, database schema, file structure
- **WORKFLOWS.md** - User flows, implementation guidelines

---

## 📋 Executive Summary

A47 Media Workbench (formerly "Publisher Lens") is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice through the "House Lens" system.

**Current Status**: ✅ **PRODUCTION-READY** - Full end-to-end platform functional with 7 active publishers, 42 completed runs, 58 AI-generated artifacts.

**Stack**: Next.js 14 + React 18 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

---

## 🎨 Core Innovation: The House Lens System

### 6 Fixed Sections
1. **Brand Voice & Personality** - Who they are, credentials, values, communication style
2. **Target Audience** - Demographics, psychographics, pain points, needs
3. **Topics Covered** - Themes, subjects, industries, areas of focus
4. **Tone & Style** - Writing tone, formality, vocabulary, stylistic preferences
5. **Editorial Perspective** - Unique angle, stance on issues, worldview
6. **Content Goals** - What content should achieve, how readers should think/feel/act

### Storage Architecture (JSON-First, as of Jan 27, 2025)
- All lens data stored in `json_payload` column
- Markdown format deprecated (removed `markdown_content` column)
- Bidirectional markdown ↔ JSON conversion for AI compatibility
- Version tracking with `is_definitive` flag
- Iterative workflow: draft → test → refine → definitive

---

## 🚀 Current Phase: v0.5 (Jan 27-31, 2025)

### ✅ Recent Completions

#### Jan 27 - Lens Architecture Overhaul
- JSON-first storage, 6-section structured editor
- Iterative workflow with draft/definitive states
- Inline rename, test flow with 3 sample articles

#### Jan 28 - Angle Generation Sprint
- 40% speed improvement (2+ min → 25-79 sec)
- Artifact versioning system (version_number, is_active, superseded_at)
- Lens validation (requires 3+ sections with 50+ chars)
- Version navigation UI (Previous/Next controls)

#### Jan 29 - Format-Specific Storyboards
- TypeScript types for video/audio/text/graphic structures
- Rebuilt GENERATE_STORYBOARD prompt (~350 lines, format-aware)
- Four specialized display components in Step 6
- UI simplification (hidden: key facts, pacing, quality checks)
- **Result**: Professional production blueprints working for all 4 formats

#### Jan 30 (Session 1) - Storyboard Optimization & Inline Editing Complete
- **Storyboard Generation Speed Optimization**:
  - Condensed GENERATE_STORYBOARD prompt from ~298 lines to ~122 lines (59% reduction)
  - Fixed JSON truncation error (increased maxTokens 5120 → 6144)
  - Expected speed improvement: 30-50% faster (30-90s → 20-50s)
  - Maintains output quality while reducing token processing

- **Style Diversity Fix**:
  - Added explicit diversity rules to GENERATE_STYLES prompt
  - Prevents over-reliance on "Timeline Compression", "Systems + Incentives", "Numbers Tell Story"
  - Encourages exploration of all 9 style catalog options

- **Inline Editing - ALL 4 Formats Complete** ✅:
  - **Video**: Edit beats (narration, visuals, shot types, audio notes, timing)
  - **Audio**: Edit segments (script, timing, duration, pacing cues)
  - **Text**: Edit introduction, sections, conclusion (hook, stakes, preview, outlines)
  - **Graphic**: Edit slides (headlines, body text, visuals, layout notes)
  - Per-section edit mode with Save/Cancel buttons
  - Updates current artifact version (no new version created)
  - Database integration via UPDATE to artifacts.content (JSONB)

- **Documentation**:
  - Comprehensive content generation flow explanation
  - History page functionality documentation
  - Input/output mapping for all system components

#### Jan 30 (Session 2) - Content Refinement, Settings & Help Pages Complete ✅
- **Content Refinement System** 🎨:
  - Built refinement API endpoint `/api/runs/[id]/content/refine`
  - 6 refinement presets: Shorter, Longer, More Casual, More Formal, Add Data, More Story
  - Version tracking with comparison UI (shows all versions side-by-side)
  - Previous/Next version navigation controls
  - "Make Current" functionality to switch active version
  - Each refinement creates new version_number, maintains is_current flag
  - Refinement applies instruction while preserving lens voice and format specs

- **Settings Page** ⚙️:
  - Created `/src/app/dashboard/settings/page.tsx`
  - 3-tab interface: Profile, Account, Preferences
  - **Profile Tab**: Edit name, bio (email read-only)
  - **Account Tab**: Change password with validation, Sign Out button
  - **Preferences Tab**: Placeholder for future default lens/format settings
  - Real-time success/error messaging
  - Supabase integration for profile updates and auth changes

- **Help Page** 📖:
  - Created `/src/app/dashboard/help/page.tsx`
  - **Getting Started**: 5-step onboarding guide with direct links to features
  - **FAQ Section**: 10 common questions with expandable answers (House Lens, workflow, editing, versions, formats, security, troubleshooting)
  - **Support Section**: Email contact and GitHub issue reporting
  - Clean, accessible design with icons and visual hierarchy

- **Navigation Updates**:
  - Added Settings and Help links to DashboardNav
  - Settings icon (gear) and Help icon (question mark)
  - Removed redundant "Need Help?" banner from sidebar
  - Consistent navigation across desktop and mobile

#### Jan 30 (Session 3) - Dashboard Redesign & Critical Bug Fixes ✅
- **Dashboard Redesign** 🏠:
  - Complete rewrite from server to client component
  - Single-column clean layout with stats cards
  - **Active Lens Section**: Shows current lens with status indicator
  - **Trending News**: Real-time list of latest articles with search/filter
  - **Quick Create Workflow**: Select article → Create Run button
  - Fixed 400 error: `order('updated_at')` → `order('created_at')` (column didn't exist)

- **Settings Button Fix** ⚙️:
  - Fixed disabled Settings button in profile dropdown (was showing "Soon")
  - Now properly navigates to `/dashboard/settings`
  - Updated `/src/components/dashboard/DashboardHeader.tsx`

- **RLS Policy Fixes (Critical)** 🔒:
  - **Root Cause**: Missing UPDATE and DELETE policies on `artifacts` table
  - Added `artifacts_update_own` policy for UPDATE operations
  - Added `artifacts_delete_own` policy for DELETE operations
  - Fixes 500 errors on angle/style/storyboard regeneration

- **Angle/Style Regeneration Fix** 🔄:
  - Changed error handling to fail-fast instead of silent continuation
  - If deactivating old versions fails, now returns 500 immediately
  - Prevents confusing INSERT failures due to unique constraint violations

- **Version Navigation UI Improvements** 📍:
  - Moved version selector from top to bottom of pages (angles, styles)
  - Removed redundant "Use This Version" button
  - Simplified to: Previous | Version X of Y | Next
  - Consistent with content generation page design

- **Storyboard Versioning Support** 📋:
  - Added full versioning (was deleting all versions, now increments)
  - Maximum 5 versions per run (matches angles/styles)
  - Version navigation UI in Step 6 (Previous/Next controls)
  - State management for `currentVersionNumber`, `totalVersions`, `allVersions`

- **Storyboard Edit Save Fix** ✏️:
  - Removed non-existent `updated_at` column from UPDATE query
  - Edit save now works correctly for all 4 format types

- **Content Regeneration Fix** 🔁:
  - Fixed "Storyboard must be approved" error on regeneration
  - Added check for existing content to bypass approval requirement
  - `isRegeneration = (existingContentCount || 0) > 0` logic

#### Jan 30 (Session 4) - n8n Webhook Integration for Automatic Image Generation ✅
- **n8n Webhook Integration** 🖼️:
  - Created `/src/lib/webhooks/n8n.ts` - Client-side webhook utility
  - Created `/src/app/api/webhook/n8n-images/route.ts` - Server-side API route (bypasses CORS)
  - Modified Step6ReviewStoryboard.tsx to trigger webhook on "Approve & Generate Content"
  - Modified Step7GenerateContent.tsx with image gallery component
  - Added jszip dependency (^3.10.1) for ZIP file extraction
  - Created N8N_INTEGRATION.md comprehensive documentation

- **Multi-Format Response Handling** 📦:
  - Magic byte detection for format identification (ZIP: `0x50 0x4B`, PNG: `0x89 PNG`, JPEG: `0xFF 0xD8 0xFF`)
  - Supports ZIP archives (extracts images using JSZip)
  - Supports direct PNG/JPEG responses (converts to base64)
  - Supports JSON with URLs (aggregated and non-aggregated formats)
  - Handles Supabase storage URLs directly (no fetch/conversion needed)

- **Image Gallery UI** 🎨:
  - Responsive grid layout (1-3 columns based on image count)
  - Hover overlay with "Download" and "Full Size" buttons
  - "Download All" functionality for batch downloads
  - Slide numbering for easy identification
  - Integrated into Step 7 content generation page

- **Architecture** 🏗️:
  - Server-side proxy pattern (Next.js API route → n8n webhook)
  - Eliminates CORS restrictions for browser calls
  - Consistent API interface for frontend
  - Webhook URL: `https://n8n.srv1078519.hstgr.cloud/webhook/deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
  - Response time: 2-3 minutes (blocking call, user waits on Step 6)

- **Testing & Verification** ✅:
  - Tested with real n8n workflow returning 5 images
  - Confirmed URL format parsing (aggregated: `[{ "URL": ["url1", "url2", ...] }]`)
  - Verified end-to-end flow: Step 1-6 → n8n → 5 images displayed in Step 7
  - Empty response for test payloads (expected - n8n requires full real payloads)

- **Git Workflow** 📝:
  - Committed all changes with co-author tag
  - Pushed to fork: `origin/feature/ken-image-automation` branch
  - Ready for PR to upstream when approved
  - 8 files modified: webhook utility, API route, UI components, package files, documentation

#### Jan 30 (Session 5) - Brand Kit & Automations UI/Schema Complete ✅
- **Navigation Overhaul** 🧭:
  - Restored Help link to sidebar (was missing)
  - Added Brand Kit, Automations, Settings links to sidebar
  - **New sidebar order**: Overview, Articles, House Lens, Create, History, Brand Kit, Automations, Settings, Help
  - Total 9 navigation items visible in sidebar

- **Brand Kit (Template Section)** 🎨:
  - Created `/src/app/dashboard/brand-kit/page.tsx` - Brand Kit page
  - Created `/src/components/brand-kit/BrandKitForm.tsx` - 4-tab form component
  - Created `/src/types/brand-kit.ts` - TypeScript types
  - Created `/src/app/api/brand-kit/route.ts` - GET/POST brand kit data
  - Created `/src/app/api/brand-kit/avatar/route.ts` - Upload/delete avatar images
  - **4 Tabs**: Colors, Templates, Guidelines, Avatar
  - **Colors Tab**: 5 color pickers (Primary, Secondary, Accent, Background, Text) with hex input
  - **Templates Tab**: Add/edit/delete Figma links with categories (carousel, story, post, infographic, other)
  - **Guidelines Tab**: Optional textarea for brand voice/visual guidelines (max 5000 chars)
  - **Avatar Tab**: AI avatar upload for video hosts (10MB max, stored in Supabase Storage)
  - **NOTE**: UI + database schema only - no integration with content generation yet

- **Automations Section** ⚙️:
  - Created `/src/app/dashboard/automations/page.tsx` - List page with stats
  - Created `/src/app/dashboard/automations/create/page.tsx` - Create automation form
  - Created `/src/app/dashboard/automations/[id]/page.tsx` - Edit automation form
  - Created `/src/components/automations/AutomationCard.tsx` - Card component with toggle
  - Created `/src/components/automations/AutomationForm.tsx` - Create/edit form
  - Created API routes: `/api/automations`, `/api/automations/[id]`, `/api/automations/[id]/toggle`
  - **Features**: Name, schedule (hourly/daily), selection criteria, format selection
  - **Selection Criteria**: Categories, keywords, trending velocity filter, recency (6/12/24/48h)
  - **Limits**: Max 4 concurrent automations per user
  - **NOTE**: UI + database schema only - no automation execution logic yet

- **Notification Bell** 🔔:
  - Created `/src/components/notifications/NotificationBell.tsx` - Bell icon with dropdown
  - Created API routes: `/api/notifications`, `/api/notifications/[id]/read`, `/api/notifications/mark-all-read`
  - Bell icon with red badge showing unread count
  - Dropdown shows recent notifications with preview
  - Mark as read / mark all read functionality
  - Integrated into DashboardHeader.tsx
  - **NOTE**: Will populate when automation logic runs in future sessions

- **Database Migrations** 🗄️:
  - Created `brand_kits` table (colors JSONB, templates JSONB, guidelines, avatar_url)
  - Created `automations` table (name, status, schedule_type, schedule_time, selection_criteria JSONB, format_spec_id)
  - Created `notifications` table (type, title, message, preview_data JSONB, is_read)
  - Created `avatars` storage bucket (10MB limit, public access)
  - Added RLS policies for all new tables

#### Jan 31 (Session 6) - Dashboard Redesign & Full Rebrand ✅
- **Full Rebrand to "A47 Media Workbench"** 🎨:
  - Renamed from "Publisher Lens"/"PL" to "A47 Media Workbench"/"A47"
  - Updated logo from "PL" to "A47" across all pages
  - Updated tagline from "Publisher Lens" to "Media Workbench"
  - Design philosophy: "Trust through Simplicity" (Jony Ive inspired)
  - Maintained teal (#007367) brand color

- **Dashboard Complete Redesign** 🏠:
  - Two-column responsive layout (65/35 split on desktop)
  - **Left column (65%)**: Trending Sources - article list with search/filter
  - **Right column (35%)**: Content Pipeline - in-progress and completed runs
  - Stats strip at top: Monthly count, Total count, Lens alignment
  - "Create from this" quick action on articles
  - Fixed 400 error: Removed non-existent `current_step` column from runs query
  - Uses `status` field instead for run state display

- **Navigation Simplification** 🧭:
  - Reduced from 10 items to 5 items (50% reduction)
  - **New nav items**: Home, Create, Library, House Lens, Settings
  - Brand Kit and Automations accessible via Settings > Preferences
  - **Help & Support** moved to bottom of sidebar with distinctive amber styling
  - Help link uses amber-50/amber-700 colors to stand out as support feature

- **New Components Created** 🧩:
  - `/src/components/dashboard/StatsStrip.tsx` - Horizontal metrics display
  - `/src/components/dashboard/TrendingSources.tsx` - Article list with virality badges
  - `/src/components/dashboard/ContentPipeline.tsx` - In-progress runs with status labels

- **New Library Page** 📚:
  - Created `/src/app/dashboard/library/page.tsx`
  - Combines Articles and History into unified view
  - Tab switcher: "Sources" | "Generated"
  - Sources tab = former Articles page functionality
  - Generated tab = former History page functionality
  - Unified search across both tabs

- **Landing Page Redesign** 🌐:
  - Complete rewrite of `/src/app/page.tsx`
  - New hero: "Transform news into your content"
  - 4-step workflow visualization (Select → Discover → Review → Publish)
  - Features section: House Lens, Multi-Format Output, Version Control
  - Simplicity statement: "The right amount of complexity is the minimum needed"
  - Glass-card styling consistent with dashboard
  - CTA buttons updated to "A47 Media Workbench" branding

- **Auth Pages Redesign** 🔐:
  - Updated all 4 auth pages to match new branding
  - `/src/app/auth/login/page.tsx` - A47 logo, "Media Workbench" tagline
  - `/src/app/auth/sign-up/page.tsx` - "Create your account" with new branding
  - `/src/app/auth/forgot-password/page.tsx` - Consistent glass-card styling
  - `/src/app/auth/reset-password/page.tsx` - Updated logo and typography
  - All pages use: `glass-card rounded-2xl`, `text-2xl font-light` headings
  - Sentence case headings (not ALL CAPS)

- **Settings Page Updates** ⚙️:
  - Added links to Brand Kit and Automations in Preferences tab
  - Brand Kit card with purple icon theme
  - Automations card with blue icon theme
  - Maintains navigation access even with simplified sidebar

- **Micro-Interactions Added** ✨:
  - Added `.card-lift` class for hover animations (translateY + shadow)
  - Added `.status-dot-pulse` animation for in-progress states
  - Standardized `.glass-card` utility (rgba(255,255,255,0.6), blur 16px)
  - 300ms ease-out transitions throughout

- **Bug Fixes** 🐛:
  - Fixed TypeScript Set iteration error in automations pages
  - Changed `[...new Set(arr)]` to `Array.from(new Set(arr))`
  - Fixed dashboard 400 error: removed `current_step` from runs query
  - ContentPipeline now uses `status` field with `getStatusLabel()` function

#### Jan 30 (Session 7 - Ken) - Webhook Enhancement & Supabase Migration ✅
- **Webhook Payload Enhancement** 📤:
  - Added `newsId` (UUID string) to `GraphicWebhookPayload` interface
  - Passes `wizardData.article?.news_id` from Step6 to n8n webhook
  - n8n can now access news article UUID via `{{ $json.newsId }}`
  - Enables n8n to link generated images to source news articles
  - API route logs both `runId` and `newsId` for debugging

- **Supabase Project Migration** 🗄️:
  - Switched to new Supabase project: `cfsktcwxalknmohpuocg.supabase.co`
  - Updated `.env.local` with new credentials
  - n8n now stores images in new Supabase storage bucket
  - Image storage path includes runId: `A47/Graphic/{runId}-{filename}.png`

- **Webhook Payload Structure** (Updated):
  ```json
  {
    "runId": "uuid",
    "newsId": "uuid",  // NEW - News article UUID
    "newsTitle": "Article headline",
    "formatSpecName": "Carousel",
    "storyboard": { ... },
    "narrativeStrategy": [...],
    "triggeredAt": "ISO timestamp"
  }
  ```

#### Jan 31 (Session 8 - Ken) - Webhook URL Update ✅
- **n8n Webhook URL Change** 🔗:
  - Updated production webhook URL from `2b6d3769-24a0-4f05-8e31-f579b637f424` to `deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
  - New URL: `https://n8n.srv1078519.hstgr.cloud/webhook/deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
  - Configured for production use (not test webhook)

---

## 🎯 Current Status (Week of Jan 31, 2025)

### ✅ **COMPLETED - All Core Features Implemented**

**Jan 31 Session 8 Completions (Ken - Webhook)**:

1. **Webhook URL Update** ✅ - COMPLETE
   - Updated production webhook URL to `deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
   - Configured for production use

**Jan 30 Session 7 Completions (Ken - Webhook)**:

1. **Webhook Payload Enhancement** ✅ - COMPLETE
   - Added `newsId` to webhook payload for n8n to link images to news articles
   - Passes `wizardData.article?.news_id` (UUID string) from Step6
   - API route logs both `runId` and `newsId` for debugging

2. **Supabase Project Migration** ✅ - COMPLETE
   - Migrated to new Supabase project: `cfsktcwxalknmohpuocg.supabase.co`
   - n8n stores images at: `A47/Graphic/{runId}-{filename}.png`

**Jan 31 Session 6 Completions**:

1. **Full Rebrand to A47 Media Workbench** ✅ - COMPLETE
   - All branding updated from "Publisher Lens" to "A47 Media Workbench"
   - Logo changed from "PL" to "A47"
   - Landing page, dashboard, auth pages all updated
   - Design philosophy: "Trust through Simplicity"

2. **Dashboard Redesign** ✅ - COMPLETE
   - Two-column layout (Trending Sources 65% + Content Pipeline 35%)
   - New components: StatsStrip, TrendingSources, ContentPipeline
   - Fixed 400 error (removed `current_step` column reference)
   - Quick create workflow from article selection

3. **Navigation Simplification** ✅ - COMPLETE
   - Reduced from 10 items to 5 items
   - New structure: Home, Create, Library, House Lens, Settings
   - Help & Support with amber styling at bottom
   - Brand Kit/Automations accessible via Settings > Preferences

4. **Library Page** ✅ - NEW PAGE CREATED
   - Combines Articles (Sources) and History (Generated) with tabs
   - Unified search across both content types
   - `/src/app/dashboard/library/page.tsx`

5. **Landing Page Redesign** ✅ - COMPLETE
   - Full visual refresh with A47 branding
   - 4-step workflow, features section
   - Glass-card styling, updated CTAs

6. **Auth Pages Redesign** ✅ - COMPLETE
   - All 4 auth pages updated (login, sign-up, forgot-password, reset-password)
   - Consistent A47 branding and glass-card styling

**Jan 30 Session 5 Completions**:

1. **Brand Kit (Template Section)** ✅ - UI + SCHEMA COMPLETE
   - 4-tab form: Colors, Templates, Guidelines, Avatar
   - Figma link management with categories
   - AI avatar upload to Supabase Storage
   - **Pending**: Integration with content generation (manual reference only for now)

2. **Automations Section** ✅ - UI + SCHEMA COMPLETE
   - Create/edit/delete automations (max 4)
   - Schedule configuration (hourly/daily)
   - Story selection criteria (categories, keywords, velocity, recency)
   - Status toggle (active/paused)
   - **Pending**: Automation execution logic (background jobs/scheduler)

3. **Notification System** ✅ - UI + SCHEMA COMPLETE
   - Notification bell in header with unread count
   - Dropdown with notification previews
   - Mark as read functionality
   - **Pending**: Will populate when automation logic runs

4. **Navigation Update** ✅ - SUPERSEDED BY SESSION 6
   - Was: Restored Help link to sidebar, 9 total navigation items
   - **Now**: Simplified to 5 items (Home, Create, Library, House Lens, Settings)
   - Help moved to bottom with amber styling
   - Brand Kit/Automations accessible via Settings > Preferences

**Jan 30 Session 4 Completions**:

1. **n8n Webhook Integration** ✅ - COMPLETE & MERGED (PR #1)
   - Automatic image generation for graphic formats (carousel, infographic, etc.)
   - Server-side API proxy (CORS bypass)
   - Multi-format support (ZIP, PNG, JPEG, JSON URLs)
   - Image gallery UI with download functionality
   - Supabase storage integration
   - Full documentation in N8N_INTEGRATION.md
   - **Merged to main**: Commit ebdb9c9

**Jan 30 Session 3 Completions**:

2. **Dashboard Redesign** ✅ - COMPLETE
   - Single-column layout with stats, active lens, trending news
   - Search and filter functionality for articles
   - Quick create workflow (select article → create run)
   - Fixed 400 error on lens query

3. **Regeneration System** ✅ - COMPLETE (was parked, now fixed)
   - Added missing RLS UPDATE and DELETE policies on `artifacts` table
   - Fail-fast error handling prevents confusing downstream errors
   - Angles, styles, and storyboards all regenerate correctly

4. **Storyboard Versioning** ✅ - COMPLETE
   - Full versioning support (up to 5 versions)
   - Version navigation UI (Previous/Next)
   - Edit save functionality fixed

5. **Content Regeneration** ✅ - COMPLETE
   - Fixed approval check to allow regeneration when content exists
   - Regeneration bypasses "Storyboard must be approved" error

**Jan 30 Session 2 Completions**:

6. **Content Generation & Refinement** ✅ - COMPLETE
   - Refinement API endpoint built (`/api/runs/[id]/content/refine`)
   - 6 refinement presets implemented (Shorter, Longer, More Casual, More Formal, Add Data, More Story)
   - Version comparison UI with side-by-side previews
   - Previous/Next version navigation
   - "Make Current" version functionality
   - Copy-to-clipboard working

7. **Settings/Profile Page** ✅ - COMPLETE
   - Created `/src/app/dashboard/settings/page.tsx`
   - Profile tab (name, bio editing)
   - Account tab (password change, sign out)
   - Preferences tab (placeholder for future enhancements)
   - Settings link added to navigation

8. **Help Section** ✅ - COMPLETE
   - Created `/src/app/dashboard/help/page.tsx`
   - Getting started guide (5 steps)
   - FAQ section (10 questions)
   - Support contact information
   - Help link added to navigation

### 🅿️ **Parked for Future Sessions**

1. **Brand Kit Integration** (Pending Logic)
   - Connect brand colors to content generation prompts
   - Auto-apply Figma templates to graphic outputs
   - Use AI avatar in video generation
   - Brand guidelines fed to AI for style consistency

2. **Automation Execution Logic** (Pending Implementation)
   - Background job scheduler (Supabase Edge Functions or external)
   - Story selection algorithm based on criteria
   - AI angle/style selection based on House Lens
   - Automatic content generation to History
   - Notification creation on completion/failure

3. **n8n Webhook Future Improvements** (Optional Enhancements)
   - Non-blocking webhook (fire-and-forget with polling)
   - Environment variable for webhook URL
   - User-friendly error UI
   - Retry logic for transient failures
   - Progress indicator during generation

---

## 🚨 Known Issues (Active)

### ✅ Recently Fixed (Session 6)
1. **TypeScript Set Iteration Error** - RESOLVED ✅
   - Error: `Type 'Set<string>' can only be iterated through when using the '--downlevelIteration' flag`
   - Files: `automations/[id]/page.tsx`, `automations/create/page.tsx`
   - **Root Cause**: Direct spread of Set to array
   - Fixed by changing `[...new Set(arr)]` to `Array.from(new Set(arr))`

2. **Dashboard 400 Error (current_step)** - RESOLVED ✅
   - Dashboard page was failing to load with 400 error
   - **Root Cause**: Query selecting non-existent `current_step` column from `runs` table
   - Fixed by removing `current_step` from query
   - ContentPipeline now uses `status` field with `getStatusLabel()` function

### ✅ Previously Fixed (Sessions 3-5)
3. **Angle/Style/Storyboard Regeneration** - RESOLVED ✅
   - Was failing with 500 error on regeneration
   - **Root Cause**: Missing RLS UPDATE and DELETE policies on `artifacts` table
   - Fixed by adding `artifacts_update_own` and `artifacts_delete_own` policies
   - Also added fail-fast error handling to prevent confusing downstream errors

2. **Storyboard Edit Save** - RESOLVED ✅
   - Edit save was failing with 400 error
   - **Root Cause**: Trying to update non-existent `updated_at` column
   - Fixed by removing `updated_at` from UPDATE query

3. **Content Regeneration Blocked** - RESOLVED ✅
   - Was showing "Storyboard must be approved" error on regeneration
   - Fixed by checking for existing content (regeneration case bypasses approval)

4. **Dashboard 400 Error** - RESOLVED ✅
   - Lens query failing with 400 error
   - **Root Cause**: Querying non-existent `updated_at` column
   - Fixed by using `created_at` instead

### ✅ Previously Fixed (Sessions 1-2)
5. **Storyboard Generation Time** - RESOLVED ✅
   - Was taking 30-90+ seconds
   - Fixed by condensing prompt (59% reduction) + optimizing maxTokens
   - Now estimated 20-50 seconds (30-50% faster)

6. **Storyboard 500 Error (JSON Truncation)** - RESOLVED ✅
   - AI responses were getting cut off mid-JSON
   - Fixed by increasing maxTokens from 5120 → 6144
   - Provides adequate headroom for detailed storyboards

7. **Inline Editing Not Available** - RESOLVED ✅
   - All 4 formats now have per-section inline editing
   - Edit mode with Save/Cancel buttons
   - Database integration working

8. **Repetitive Style Bias** - RESOLVED ✅
   - Was over-using "Timeline Compression", "Systems + Incentives", "Numbers Tell Story"
   - Added explicit diversity rules to GENERATE_STYLES prompt
   - AI now explores full catalog of 9 styles

### Medium Priority (Testing Needed)
9. **n8n Integration Manual Testing** (Session 4 - Partially Tested)
   - ✅ API route compiles without errors
   - ✅ n8n webhook receives payload from real UI flow
   - ✅ n8n returns 5 image URLs (aggregated format)
   - ✅ API route parses URLs correctly
   - ✅ Frontend receives `imageUrls` array
   - ✅ Images display in Step 7 gallery
   - ⏳ Download individual images (needs testing)
   - ⏳ Download all images (needs testing)
   - ⏳ Test with different n8n response formats (PNG, ZIP)

10. **Mobile Scroll Performance**
    - Large content may lag on mobile devices
    - Solution: Implement virtual scrolling or pagination

11. **API Timeout Handling**
    - Long AI generation may timeout without clear feedback
    - n8n webhook takes 2-3 minutes (blocking call)
    - Solution: Implement progress indicators and retry logic

### Low Priority (Cosmetic)
12. **Multiple GoTrueClient Warning**
    - Console warning about multiple Supabase client instances
    - Non-blocking, cosmetic issue
    - Solution: Implement singleton pattern

---

## 🔀 Git Status & Collaboration

### Current Branch Structure
- **Upstream**: `andreteow/a47-newsroom-platform-andre` (original repository)
  - `main` branch - Production code
- **Fork**: `kenooimh/a47-newsroom-platform-andre` (personal fork)
  - `main` branch - Synced with upstream
  - `feature/ken-image-automation` branch - n8n webhook integration (Session 4)

### Merged Pull Requests
- **n8n Webhook Integration** (PR #1) ✅ MERGED
  - Commit: ebdb9c9 "Merge pull request #1 from kenooimh/feature/ken-image-automation"
  - Original commit: d4585f4 "Add n8n webhook integration for automatic image generation"
  - Files: webhook utility, API route, UI components, package files, N8N_INTEGRATION.md
  - Status: Successfully merged to main on Jan 30, 2025

---

## 📊 Production Metrics (Current)

- **7 publishers** - Active user accounts
- **7 lenses** - House Lens definitions created
- **13 lens versions** - Total versions across all lenses
- **42 runs** - Content generation sessions completed
- **58 artifacts** - AI-generated outputs (angles, styles, storyboards)
- **11 content outputs** - Final content pieces produced
- **45 news articles** - Available source articles
- **28 format specs** - Output format specifications

---

## 🔧 Key File Locations (For Quick Reference)

### AI System Prompts
- `/src/lib/ai/system-prompts.ts` - GENERATE_ANGLES, GENERATE_STYLES, **GENERATE_STORYBOARD**, GENERATE_CONTENT
- `/src/lib/ai/lens-prompts.ts` - QA_LENS_PROMPT, SAMPLE_LENS_PROMPT

### Wizard Components
- `/src/components/wizard/Step4GenerateAngles.tsx` - Angle generation UI
- `/src/components/wizard/Step5SelectStyle.tsx` - Style selection UI
- `/src/components/wizard/Step6ReviewStoryboard.tsx` - **Storyboard review with inline editing (all 4 formats)**
- `/src/components/wizard/Step7GenerateContent.tsx` - **Content generation with refinement & versioning**

### API Routes
- `/src/app/api/runs/[id]/angles/route.ts` - Angle generation API
- `/src/app/api/runs/[id]/styles/route.ts` - Style generation API
- `/src/app/api/runs/[id]/storyboard/route.ts` - Storyboard generation API (format detection logic)
- `/src/app/api/runs/[id]/content/route.ts` - Final content generation API
- **`/src/app/api/runs/[id]/content/refine/route.ts`** - Content refinement API
- **`/src/app/api/webhook/n8n-images/route.ts`** - n8n webhook proxy API (NEW - Session 4)
- **`/src/app/api/brand-kit/route.ts`** - Brand Kit CRUD (NEW - Session 5)
- **`/src/app/api/brand-kit/avatar/route.ts`** - Avatar upload/delete (NEW - Session 5)
- **`/src/app/api/automations/route.ts`** - Automations list/create (NEW - Session 5)
- **`/src/app/api/automations/[id]/route.ts`** - Automation CRUD (NEW - Session 5)
- **`/src/app/api/automations/[id]/toggle/route.ts`** - Toggle automation status (NEW - Session 5)
- **`/src/app/api/notifications/route.ts`** - Notifications list (NEW - Session 5)

### Dashboard Pages
- `/src/app/dashboard/page.tsx` - **Dashboard overview (Redesigned Session 6 - two-column layout)**
- `/src/app/dashboard/articles/page.tsx` - Articles library (legacy, use Library instead)
- `/src/app/dashboard/lens/page.tsx` - House Lens management
- `/src/app/dashboard/create/page.tsx` - Content wizard
- `/src/app/dashboard/history/page.tsx` - Content history list (legacy, use Library instead)
- `/src/app/dashboard/history/[id]/page.tsx` - Content detail view
- **`/src/app/dashboard/library/page.tsx`** - Combined Articles + History with tabs (NEW - Session 6)
- **`/src/app/dashboard/settings/page.tsx`** - Settings page
- **`/src/app/dashboard/help/page.tsx`** - Help & documentation
- **`/src/app/dashboard/brand-kit/page.tsx`** - Brand Kit management (NEW - Session 5)
- **`/src/app/dashboard/automations/page.tsx`** - Automations list (NEW - Session 5)
- **`/src/app/dashboard/automations/create/page.tsx`** - Create automation (NEW - Session 5)
- **`/src/app/dashboard/automations/[id]/page.tsx`** - Edit automation (NEW - Session 5)

### Landing & Auth Pages
- `/src/app/page.tsx` - **Landing page (Redesigned Session 6 - A47 branding)**
- `/src/app/auth/login/page.tsx` - Login page (Updated Session 6)
- `/src/app/auth/sign-up/page.tsx` - Sign up page (Updated Session 6)
- `/src/app/auth/forgot-password/page.tsx` - Forgot password page (Updated Session 6)
- `/src/app/auth/reset-password/page.tsx` - Reset password page (Updated Session 6)

### Components
- `/src/components/dashboard/DashboardNav.tsx` - **Sidebar navigation (5 items + Help, Redesigned Session 6)**
- `/src/components/dashboard/DashboardHeader.tsx` - **Top header with notification bell**
- **`/src/components/dashboard/StatsStrip.tsx`** - Horizontal stats display (NEW - Session 6)
- **`/src/components/dashboard/TrendingSources.tsx`** - Article list with create action (NEW - Session 6)
- **`/src/components/dashboard/ContentPipeline.tsx`** - In-progress runs display (NEW - Session 6)
- **`/src/components/settings/SettingsForm.tsx`** - Settings form with tabs (Updated Session 6 - Brand Kit/Automations links)
- `/src/components/ui/Button.tsx` - Reusable button component
- `/src/components/ui/CopyButton.tsx` - Copy-to-clipboard button
- **`/src/components/brand-kit/BrandKitForm.tsx`** - Brand Kit 4-tab form (NEW - Session 5)
- **`/src/components/automations/AutomationCard.tsx`** - Automation card with toggle (NEW - Session 5)
- **`/src/components/automations/AutomationForm.tsx`** - Create/edit automation form (NEW - Session 5)
- **`/src/components/notifications/NotificationBell.tsx`** - Header notification bell (NEW - Session 5)

### Utilities & Types
- `/src/lib/lens/lens-parser.ts` - Markdown ↔ JSON conversion
- `/src/lib/lens/lens-validation.ts` - Lens validation (isLensUsable, isLensEmpty)
- **`/src/lib/webhooks/n8n.ts`** - n8n webhook integration (Session 4)
- `/src/types/database.ts` - TypeScript types (VideoBeat, AudioSegment, TextSection, GraphicSlide, **Automation, Notification** - Session 5)
- **`/src/types/brand-kit.ts`** - Brand Kit types (NEW - Session 5)

### Documentation
- **`N8N_INTEGRATION.md`** - Comprehensive n8n webhook integration documentation (NEW - Session 4)
- `summary.md` - Project overview and tech stack
- `CLAUDE.md` - Current state and development priorities (this file)

---

## 💡 User Feedback Summary (Jan 29-31, 2025)

### What User Loves ✅
- Format-specific storyboards: "I love this!"
- Professional production blueprints working correctly
- Structured 6-section lens editor
- Iterative draft → test → definitive workflow
- Dashboard redesign with trending news and quick create (Jan 30)
- Version navigation improvements (Jan 30)
- n8n webhook integration for automatic image generation (Jan 30)
- Full rebrand to A47 Media Workbench (Jan 31)
- Simplified navigation (10→5 items) with better organization (Jan 31)
- Library page combining Articles + History (Jan 31)

### What Was Requested & Fixed ✅
- **Page too long**: Fixed by hiding key facts, pacing, quality checks (~40% reduction)
- **Generation too slow**: Condensed prompts for 30-50% speed improvement
- **Inline editing**: Implemented for all 4 formats
- **Regeneration bugs**: Fixed with RLS policy additions (Jan 30)
- **Settings button disabled**: Fixed navigation (Jan 30)
- **Storyboard versioning**: Added full support with UI (Jan 30)
- **Automatic image generation**: Integrated n8n webhook for graphic formats (Jan 30)
- **Dashboard redesign**: Two-column layout with Trending Sources + Content Pipeline (Jan 31)
- **Navigation simplification**: Reduced to 5 items with Help as support feature (Jan 31)
- **Auth pages alignment**: Updated to match app design language (Jan 31)
- **TypeScript Set error**: Fixed with Array.from() (Jan 31)
- **Dashboard 400 error**: Removed non-existent current_step column (Jan 31)

### What's Next 🎯
- Automation execution logic (background jobs, story selection, auto-generation)
- Brand Kit integration with content generation
- End-to-end testing of complete workflow including n8n image generation
- User experience polish (loading indicators, error messages)
- Export functionality (PDF, DOCX)
- Mobile responsiveness optimization

---

## 🎯 Recommended Next Steps

### 🔴 High Priority (Recommended for Next Session)
1. **Automation Execution Logic**
   - Implement background job scheduler (Supabase Edge Functions, cron, or n8n)
   - Story selection algorithm based on user criteria
   - AI-driven angle/style selection using House Lens
   - Auto-generate content to History
   - Create notifications on completion/failure

2. **Brand Kit Integration**
   - Feed brand colors to AI prompts for visual content
   - Use brand guidelines in storyboard/content generation
   - Connect AI avatar to video generation workflows

3. **n8n Integration Testing** (PR merged, testing remaining)
   - Test end-to-end graphic format workflow with n8n image generation
   - Test download individual and download all functionality
   - Verify different response formats (PNG, ZIP, JSON URLs)

### 🟡 Medium Priority (Future Sessions)
4. **End-to-End Testing**
   - Test complete workflow from dashboard → lens → article → angles → styles → storyboard → content
   - Verify all regeneration flows work correctly
   - Test version navigation across all artifact types
   - Confirm inline editing saves correctly for all 4 formats

5. **Feature Enhancements**
   - Add custom refinement instructions (beyond 6 presets)
   - Implement default lens/format preferences in Settings
   - Build export functionality (PDF, DOCX, Markdown download)
   - Auto-apply Figma templates to graphic outputs

6. **User Experience Polish**
   - Add loading progress indicators during AI generation
   - Add progress indicator for n8n image generation (2-3 min wait time)
   - Improve error messages with actionable guidance
   - Add confirmation dialogs for destructive actions

### 🟢 Low Priority (Nice to Have)
7. **Performance Optimization**
   - Implement virtual scrolling for long content lists
   - Optimize mobile experience for wizard steps
   - Add API timeout handling and retry logic

8. **Advanced Settings**
   - Billing/subscription management
   - Team collaboration features
   - Account deletion and data export
   - Notification preferences

---

## 📝 Development Notes

### Code Standards
- TypeScript for type safety
- React hooks for state management
- Tailwind utilities for styling
- Component composition pattern
- Error boundaries for robustness

### CSS Utilities (Session 6 Additions)
- `.card-lift` - Hover animation with translateY(-4px) + enhanced shadow
- `.status-dot-pulse` - Pulsing animation for in-progress indicators (2s ease-in-out infinite)
- `.glass-card` - Glassmorphism styling (rgba(255,255,255,0.6), blur 16px)
- All transitions use 300ms ease-out for consistency

### AI Integration Pattern
- Use OpenRouter API with Claude Sonnet 4.5
- Structured JSON outputs from AI
- Fallback to simpler prompts on failure
- Cache successful generations

### External Integration Pattern (n8n Webhooks)
- Server-side proxy API routes for CORS bypass
- Magic byte detection for file format identification
- Multi-format response handling (ZIP, PNG, JPEG, JSON)
- Error handling with fallback mechanisms
- Direct URL usage for external storage (Supabase)

### Database Patterns
- JSON-first storage for lens data
- Versioning with is_active, is_definitive, version_number flags
- UPDATE deactivation + INSERT new version pattern for regeneration
- Row Level Security on all tables (including UPDATE and DELETE on artifacts)
- Partial unique index `idx_artifacts_active_version` enforces one active version per (run_id, artifact_type)

### History Page Criteria (Documented Session 6)
- Runs appear in History when: `status = 'completed'` AND `content_outputs IS NOT NULL`
- **Why content_outputs has more rows than History entries**:
  - Each refinement creates a new version_number in content_outputs
  - History shows runs, not individual content versions
  - A single run can have multiple content versions (e.g., original + 3 refinements = 4 rows)
  - History page shows 1 entry for that run, content_outputs shows 4 rows

### Database Tables (Session 5 Additions)
- **`brand_kits`** - colors (JSONB), templates (JSONB), guidelines (TEXT), avatar_url
- **`automations`** - name, status, schedule_type, schedule_time, selection_criteria (JSONB), format_spec_id
- **`notifications`** - type, title, message, preview_data (JSONB), is_read, related_run_id, related_automation_id
- **`avatars` bucket** - Supabase Storage for AI avatar images (10MB limit)

### Dependencies
**Core Framework:**
- next@14.2.35
- react@18.3.1
- typescript@5.3.3

**UI & Styling:**
- tailwindcss@3.4.1
- @headlessui/react@1.7.18

**State & Data:**
- zustand@4.5.0
- @tanstack/react-query@5.17.19

**Backend & Storage:**
- @supabase/supabase-js@2.39.3
- @supabase/ssr@0.1.0

**AI Integration:**
- openai@4.24.1 (OpenRouter compatible)

**Image Processing:**
- jszip@3.10.1 (for n8n ZIP extraction)

---

*For full history, technical architecture, and detailed workflows, see HISTORY.md, ARCHITECTURE.md, and WORKFLOWS.md*

---

*A47 Media Workbench - "Trust through Simplicity"*
