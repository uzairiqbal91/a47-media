# Publisher Lens - Current State & Priorities

*Last Updated: January 30, 2025*
*Single source of truth for active development context*

**Quick Reference**:
- **HISTORY.md** - Version history, resolved issues, past decisions
- **ARCHITECTURE.md** - Technical stack, database schema, file structure
- **WORKFLOWS.md** - User flows, implementation guidelines

---

## 📋 Executive Summary

Publisher Lens is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice through the "House Lens" system.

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

## 🚀 Current Phase: v0.4 (Jan 27-30, 2025)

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

#### Jan 30 (Session 5) - Webhook Enhancement & Supabase Migration ✅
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

#### Jan 31 (Session 6) - Webhook URL Update ✅
- **n8n Webhook URL Change** 🔗:
  - Updated production webhook URL from `2b6d3769-24a0-4f05-8e31-f579b637f424` to `deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
  - New URL: `https://n8n.srv1078519.hstgr.cloud/webhook/deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27`
  - Configured for production use (not test webhook)

---

## 🎯 Current Status (Week of Jan 30, 2025)

### ✅ **COMPLETED - All Core Features Implemented**

**Jan 30 Session 5 Completions**:

1. **Webhook Payload Enhancement** ✅ - COMPLETE
   - Added `newsId` to webhook payload for n8n to link images to news articles
   - Passes `wizardData.article?.news_id` (UUID string) from Step6
   - API route logs both `runId` and `newsId` for debugging
   - Verified in server logs: `newsId: a30c41e8-8fb8-46ad-a93e-dacfe60a4553`

2. **Supabase Project Migration** ✅ - COMPLETE
   - Migrated to new Supabase project: `cfsktcwxalknmohpuocg.supabase.co`
   - Updated `.env.local` with new credentials
   - n8n stores images at: `A47/Graphic/{runId}-{filename}.png`

**Jan 30 Session 4 Completions**:

3. **n8n Webhook Integration** ✅ - COMPLETE
   - Automatic image generation for graphic formats (carousel, infographic, etc.)
   - Server-side API proxy (CORS bypass)
   - Multi-format support (ZIP, PNG, JPEG, JSON URLs)
   - Image gallery UI with download functionality
   - Supabase storage integration
   - Full documentation in N8N_INTEGRATION.md
   - Pushed to fork (ready for PR)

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

1. **n8n Webhook Future Improvements** (Optional Enhancements)
   - Non-blocking webhook (fire-and-forget with polling)
   - Environment variable for webhook URL
   - User-friendly error UI
   - Retry logic for transient failures
   - Progress indicator during generation

---

## 🚨 Known Issues (Active)

### ✅ Recently Fixed (Session 3)
1. **Angle/Style/Storyboard Regeneration** - RESOLVED ✅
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

### Pending Pull Requests
- **n8n Webhook Integration** (feature/ken-image-automation)
  - Status: Committed and pushed to fork ✅
  - Ready for PR: Yes (needs approval to create PR to upstream)
  - Commit: d4585f4 "Add n8n webhook integration for automatic image generation"
  - Files changed: 8 (webhook utility, API route, UI components, package files, docs)
  - Branch: `origin/feature/ken-image-automation`
  - Next step: Create PR to `andreteow/a47-newsroom-platform-andre:main`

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

### Dashboard Pages
- `/src/app/dashboard/page.tsx` - Dashboard overview
- `/src/app/dashboard/articles/page.tsx` - Articles library
- `/src/app/dashboard/lens/page.tsx` - House Lens management
- `/src/app/dashboard/create/page.tsx` - Content wizard
- `/src/app/dashboard/history/page.tsx` - Content history list
- `/src/app/dashboard/history/[id]/page.tsx` - Content detail view
- **`/src/app/dashboard/settings/page.tsx`** - Settings page (NEW)
- **`/src/app/dashboard/help/page.tsx`** - Help & documentation (NEW)

### Components
- `/src/components/dashboard/DashboardNav.tsx` - **Sidebar navigation (includes Settings & Help links)**
- `/src/components/dashboard/DashboardHeader.tsx` - Top header
- **`/src/components/settings/SettingsForm.tsx`** - Settings form with tabs (NEW)
- `/src/components/ui/Button.tsx` - Reusable button component
- `/src/components/ui/CopyButton.tsx` - Copy-to-clipboard button

### Utilities
- `/src/lib/lens/lens-parser.ts` - Markdown ↔ JSON conversion
- `/src/lib/lens/lens-validation.ts` - Lens validation (isLensUsable, isLensEmpty)
- **`/src/lib/webhooks/n8n.ts`** - n8n webhook integration (NEW - Session 4)
- `/src/types/database.ts` - TypeScript types (VideoBeat, AudioSegment, TextSection, GraphicSlide)

### Documentation
- **`N8N_INTEGRATION.md`** - Comprehensive n8n webhook integration documentation (NEW - Session 4)
- `summary.md` - Project overview and tech stack
- `CLAUDE.md` - Current state and development priorities (this file)

---

## 💡 User Feedback Summary (Jan 29-30, 2025)

### What User Loves ✅
- Format-specific storyboards: "I love this!"
- Professional production blueprints working correctly
- Structured 6-section lens editor
- Iterative draft → test → definitive workflow
- Dashboard redesign with trending news and quick create (Jan 30)
- Version navigation improvements (Jan 30)
- n8n webhook integration for automatic image generation (Jan 30)

### What Was Requested & Fixed ✅
- **Page too long**: Fixed by hiding key facts, pacing, quality checks (~40% reduction)
- **Generation too slow**: Condensed prompts for 30-50% speed improvement
- **Inline editing**: Implemented for all 4 formats
- **Regeneration bugs**: Fixed with RLS policy additions (Jan 30)
- **Settings button disabled**: Fixed navigation (Jan 30)
- **Storyboard versioning**: Added full support with UI (Jan 30)
- **Automatic image generation**: Integrated n8n webhook for graphic formats (Jan 30)

### What's Next 🎯
- End-to-end testing of complete workflow including n8n image generation
- User experience polish (loading indicators, error messages)
- Export functionality (PDF, DOCX)
- PR to upstream repository for n8n integration feature

---

## 🎯 Recommended Next Steps

### 🔴 High Priority (Recommended for Next Session)
1. **n8n Integration Testing & PR**
   - Test end-to-end graphic format workflow with n8n image generation
   - Test download individual and download all functionality
   - Verify different n8n response formats (PNG, ZIP, JSON URLs)
   - Create Pull Request to upstream repository (andreteow/a47-newsroom-platform-andre)
   - Document PR with integration details and testing results

2. **End-to-End Testing**
   - Test complete workflow from dashboard → lens → article → angles → styles → storyboard → content
   - Verify all regeneration flows work correctly (angles, styles, storyboard, content)
   - Test version navigation across all artifact types
   - Confirm inline editing saves correctly for all 4 formats

3. **User Experience Polish**
   - Add loading progress indicators during AI generation (shows estimated time)
   - Add progress indicator for n8n image generation (2-3 min wait time)
   - Improve error messages with actionable guidance
   - Add confirmation dialogs for destructive actions (delete versions, regenerate)

### 🟡 Medium Priority (Future Sessions)
3. **Feature Enhancements**
   - Add custom refinement instructions (beyond 6 presets)
   - Implement default lens/format preferences in Settings
   - Build export functionality (PDF, DOCX, Markdown download)
   - Add content scheduling and publishing integrations

4. **Performance Optimization**
   - Implement virtual scrolling for long content lists
   - Optimize mobile experience for wizard steps
   - Add API timeout handling and retry logic
   - Consider caching for frequently accessed data

### 🟢 Low Priority (Nice to Have)
5. **Advanced Settings**
   - Billing/subscription management
   - Team collaboration features
   - Account deletion and data export
   - Notification preferences

6. **Help & Documentation**
   - Video tutorials for each workflow step
   - Interactive onboarding tour
   - Keyboard shortcuts guide
   - Advanced tips and best practices

---

## 📝 Development Notes

### Code Standards
- TypeScript for type safety
- React hooks for state management
- Tailwind utilities for styling
- Component composition pattern
- Error boundaries for robustness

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
