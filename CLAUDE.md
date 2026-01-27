# Publisher Lens - AI Newsroom Platform
## 🎯 Project Context & Claude's Understanding

*Last Updated: January 27, 2025*
*This is the single source of truth for all project context*

---

## 📋 Executive Summary

Publisher Lens is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice through the "House Lens" system. The platform serves digital publishers and content creators who need to produce 10-20+ pieces of content daily across multiple platforms.

**Current Status**: ✅ **PRODUCTION-READY** - Full end-to-end platform is functional with active users. Core features complete including authentication, House Lens system, user dashboard, complete 7-step content creation wizard, and AI generation pipeline. Currently in optimization and refinement phase with 7 active publishers, 42 completed runs, and 58 AI-generated artifacts.

---

## 🎨 Core Innovation: The House Lens System

The House Lens is our key differentiator - a structured AI representation of a publisher's unique identity:

### Components:
- **Voice & Tone**: Conversational style, formality level, energy
- **Editorial Perspective**: Worldview, values, typical angles
- **Audience Understanding**: Demographics, psychographics, pain points
- **Content Patterns**: Structural preferences, hooks, signatures
- **Boundaries**: Topics/tones/approaches to avoid

### Creation Methods:
1. **Q&A Wizard**: 6-theme guided questionnaire
2. **Sample Seeding**: AI analysis of 3-10 existing content pieces

### Storage:
- Stored as both Markdown (editable) and JSON (structured)
- Version history tracked in `lens_versions` table
- One current version active at a time

---

## 🔄 The 7-Step Content Pipeline

### Step 1: Select Article
- Choose from trending news (24hr filter, fallback to 9 most recent)
- Articles from `news` table (external pipeline, pre-processed)
- Shows title, summary, category, region, virality score

### Step 2: Select Lens
- Choose which House Lens to apply
- User can have multiple lenses for different voices
- Radio selection with preview

### Step 3: Select Format
- **Video**: 30s, 30-60s, 60-90s, 1-3min, Long-form
- **Audio**: Short (<3min), Long (>3min), Podcast (2-host)
- **Text**: Tweet threads, Blog posts, LinkedIn, Newsletter
- **Graphic**: Single-page, Carousels, Infographic, Quote cards

### Step 4: Generate Angles
- AI generates 3-5 content angles
- Each shows: Title, Thesis, Angle type badge, Risk level
- Uses `sysprompt_generate_angles.md` prompt
- User selects one or regenerates

### Step 5: Select Style
- 9 narrative styles (Hero Arc, Countdown, Myth Buster, etc.)
- AI recommends top 3 for selected angle
- Shows fit score percentage
- Uses `sysprompt_generate_styles.md` prompt

### Step 6: Review Storyboard
- Visual timeline with beats
- Narrative strategy summary
- Hook → Beats → Close-out structure
- Uses `sysprompt_generate_storyboard.md` prompt
- Collapsible full details

### Step 7: Generate Content
- Format-specific final output
- Uses `sysprompt_generate_content.md` prompt
- 8 quick refinement presets:
  - More Dramatic
  - Add Humor
  - Simplify
  - More Data
  - Shorter
  - More Emotional
  - Add Edge
  - More Authoritative
- Custom feedback option
- Version history tracking
- Copy-to-clipboard functionality

---

## 💻 Technical Stack

### Frontend
- **Framework**: Next.js 14.2.35 + React 18.3.1
- **Styling**: TailwindCSS 3.4.1
- **State Management**: Zustand 4.5.0
- **Data Fetching**: TanStack React Query 5.17.19
- **Typography**: Inter font family
- **UI Components**: Custom component library with CVA
- **Icons**: SVG-based
- **Language**: TypeScript 5.3.3

### Backend
- **Database**: Supabase PostgreSQL
  - Project URL: https://cfsktcwxalknmohpuocg.supabase.co
  - Row Level Security enabled on all tables
- **Authentication**: Supabase Auth (email/password)
- **AI Integration**: OpenRouter API (Claude Sonnet 4.5)
- **Hosting**: Local development (moving to production deployment)

### Design System
- **Brand Color**: Teal (#007367)
- **Visual Style**: Glassmorphism effects
- **Component Library**: Complete (Button, Card, Form, Status components)
- **Accessibility**: WCAG AA compliant
- **Animation**: GPU-accelerated, 60fps

---

## 📊 Database Schema

### Core Tables:
- **publishers**: User profiles (1:1 with auth.users)
- **lenses**: House Lens definitions
- **lens_versions**: Versioned lens content (markdown + JSON)
- **news**: Pre-existing articles from external pipeline
- **format_specs**: Output format specifications (✅ verified populated)
- **runs**: Storyboard generation sessions
- **artifacts**: AI-generated outputs (angles, styles, storyboards)
- **content_outputs**: Final generated content with versions
- **prompt_versions**: AI prompt versioning (reserved)

### Security:
- Row Level Security on all tables
- Users can only CRUD their own data
- All authenticated users can read `news` and `format_specs`

### Current Production Data:
- **7 publishers** - Active user accounts
- **7 lenses** - House Lens definitions created
- **13 lens versions** - Total versions across all lenses
- **42 runs** - Content generation sessions completed
- **58 artifacts** - AI-generated outputs (angles, styles, storyboards)
- **11 content outputs** - Final content pieces produced
- **45 news articles** - Available source articles
- **28 format specs** - Output format specifications configured

---

## 🚀 Implementation Status

### ✅ Phase 1: Core User Dashboard (COMPLETE)
1. **Dashboard Layout** ✅
   - Navigation between Articles, Lens, Create, History
   - User profile/logout in header
   - Responsive design
   - **Location**: `/src/app/dashboard/layout.tsx`, `/src/components/dashboard/`

2. **Articles Section** ✅
   - Grid view of available news
   - 24-hour filter with fallback
   - Article detail view with tabs
   - Virality indicators
   - **Location**: `/src/app/dashboard/articles/`

3. **Lens Management** ✅
   - List view with grid layout
   - Create new (Q&A wizard or sample seeding)
   - Edit existing lens with markdown editor
   - Delete with confirmation
   - Version history tracking
   - **Location**: `/src/app/dashboard/lens/`, `/src/components/lens/`

### ✅ Phase 2: Content Creation Flow (COMPLETE)
1. **7-Step Wizard Implementation** ✅
   - Full progress indicator with step navigation
   - State management across all steps
   - Back/forward navigation
   - Session persistence via WizardData state
   - **Location**: `/src/components/wizard/ContentWizard.tsx`

2. **AI Integration** ✅
   - OpenRouter API calls for all generation steps
   - Loading states and progress indicators
   - Error handling and user feedback
   - Retry mechanisms
   - **Location**: `/src/lib/ai/`, `/src/app/api/`

3. **Content Generation** ✅
   - Format-specific outputs
   - 8 quick refinement presets
   - Custom feedback option
   - Version tracking in database
   - **Location**: `/src/components/wizard/Step7GenerateContent.tsx`

### ✅ Phase 3: History & Refinement (COMPLETE)
1. **History View** ✅
   - List past runs with status indicators
   - Filter by completion status
   - Run details with full artifact view
   - Re-run capability
   - **Location**: `/src/app/dashboard/history/`

2. **Content Management** ✅
   - Copy to clipboard functionality
   - Version comparison
   - Revision tracking via content_outputs table
   - **Location**: `/src/components/ui/CopyButton.tsx`

### 🔄 Phase 4: Optimization & Scale (CURRENT)
1. **AI Prompt Refinement** 🔄
   - Optimize angle generation quality
   - Improve style recommendations
   - Enhance storyboard narratives
   - Fine-tune final content output

2. **Performance & UX** ⏳
   - API response time optimization
   - Mobile experience polish
   - Loading state improvements
   - Error messaging enhancement

3. **Analytics & Monitoring** ⏳
   - User behavior tracking
   - Content quality metrics
   - AI generation success rates
   - Performance monitoring dashboard

---

## 🎯 Current Priorities

### Platform Status:
- ✅ All core features implemented and functional
- ✅ 7 active publishers using the platform
- ✅ 42 content runs completed
- ✅ 58 AI artifacts generated
- ✅ 11 content outputs produced
- ✅ 45 news articles available

### Immediate Focus (Week of Jan 27, 2025):
1. **AI Prompt Optimization** 🔥
   - Refine angle generation prompts for higher quality
   - Improve style recommendation accuracy
   - Enhance storyboard narrative coherence
   - Fine-tune final content output

2. **User Feedback Collection** 🔄
   - Gather insights from 7 existing users
   - Identify pain points in workflow
   - Measure brand voice consistency
   - Track time-to-content metrics

3. **Deployment Stability** ⚠️
   - Monitor recent deployment fixes
   - Track error rates and API timeouts
   - Ensure production reliability
   - Set up alerting for failures

### Next Sprint:
- Performance optimization (API response times, page loads)
- Mobile UX polish and testing
- Analytics dashboard implementation
- Advanced error handling and retry logic
- Content export features (PDF, DOCX)
- User onboarding flow and tooltips

---

## 🚦 Implementation Guidelines

### Code Standards:
- TypeScript for type safety
- React hooks for state management
- Tailwind utilities for styling
- Component composition pattern
- Error boundaries for robustness

### AI Integration:
- Use OpenRouter API with Claude Sonnet 4.5
- Structured JSON outputs from AI
- Fallback to simpler prompts on failure
- Cache successful generations

### User Experience:
- Human-in-the-loop at every step
- Clear loading states
- Helpful error messages
- Progress saving
- Mobile-responsive

---

## 🎓 Onboarding Flow Recommendations

### First-Time User Journey:
1. **Welcome Screen**
   - Brief platform overview
   - "Create Your First Lens" CTA

2. **Lens Creation**
   - Guide to Q&A wizard (recommended for new users)
   - Or seed from samples (for existing creators)
   - Save and preview

3. **First Content Generation**
   - Select a trending article
   - Walk through 7 steps with tooltips
   - Celebrate first generated content

4. **Quick Wins**
   - Show copy button prominently
   - Suggest trying different formats
   - Encourage lens refinement

### Returning User Optimizations:
- Remember last used lens
- Show recent articles first
- Quick-access to previous formats
- Keyboard shortcuts for power users

---

## 🔧 Environment Configuration

### Required Variables (✅ All Configured):
```env
VITE_SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
VITE_SUPABASE_ANON_KEY=[configured]
SUPABASE_SERVICE_ROLE_KEY=[configured]
VITE_OPENROUTER_API_KEY=[configured]
VITE_GEMINI_API_KEY=[configured for landing page]
```

---

## 📝 Key Decisions & Constraints

### Confirmed Decisions:
- Single-user focus (no teams/workspaces yet)
- OpenRouter for AI (no direct OpenAI/Anthropic)
- Clipboard copy only (no export features yet)
- No direct publishing (Phase 3)
- News from external pipeline (no URL ingestion)

### Technical Constraints:
- Must maintain brand voice consistency
- 15-minute max generation time
- Mobile-responsive required
- WCAG AA accessibility
- 60fps animations

### Business Rules:
- Human-in-the-loop always
- Quality over speed
- Voice is sacred
- Format-native thinking
- Transparent AI

---

## 🚨 Known Issues & Solutions

### Recently Resolved:
1. ✅ Deployment issues - Fixed as of latest commit (Jan 26, 2025)

### Current Issues:
1. **AI Output Quality** (High Priority)
   - Issue: Prompts need refinement for better content quality
   - Status: Identified in recent testing, needs optimization
   - Solution: Review and update system prompts based on user feedback
   - Impact: Affects user satisfaction with generated content

2. **Multiple GoTrueClient Warning** (Low Priority)
   - Issue: Console warning about multiple Supabase client instances
   - Status: Non-blocking, cosmetic issue
   - Solution: Implement singleton pattern for Supabase client
   - Impact: No functional impact, just console noise

3. **OpenRouter v3 Spec Compatibility** (Resolved)
   - Issue: Structured outputs not fully compatible
   - Status: Working with `structuredOutputs: false` workaround
   - Solution: Currently stable with workaround
   - Impact: None, workaround functioning properly

4. **Mobile Scroll Performance** (Medium Priority)
   - Issue: Large content may lag on mobile devices
   - Status: Identified, not yet addressed
   - Solution: Implement virtual scrolling or pagination
   - Impact: Affects mobile user experience with long content

5. **API Timeout Handling** (Medium Priority)
   - Issue: Long AI generation may timeout without clear feedback
   - Status: Basic error handling exists, could be better
   - Solution: Implement progress indicators and retry logic
   - Impact: Occasional user frustration during timeouts

### Mitigation Strategies:
- Comprehensive error boundaries
- Graceful degradation
- Progressive enhancement
- Offline capability for reading

---

## ✅ What's Working Well

### Core Functionality:
- **End-to-end flow is complete** - Users can go from article selection to final content
- **House Lens system** - Both Q&A and sample-seeding methods functional
- **AI generation** - All 4 AI steps (angles, styles, storyboard, content) working
- **User authentication** - Secure login/signup with Supabase Auth
- **Database architecture** - Robust schema with proper RLS policies
- **Version tracking** - Both lens versions and content versions stored properly

### User Adoption:
- 7 active publishers actively using the platform
- 42 completed runs demonstrates real-world usage
- Multiple lenses per user showing feature adoption
- Content refinement being used (multiple versions per run)

### Technical Stack:
- Next.js App Router working smoothly
- Supabase integration solid
- OpenRouter AI integration functional
- TailwindCSS styling consistent

## ⚠️ What Needs Attention

### Immediate Concerns:
1. **AI Prompt Quality** - Based on git commit "to refine prompt", output quality needs work
2. **Recent Deployment Issues** - Just fixed, needs monitoring for stability
3. **Error Handling** - May need more robust retry logic and user-friendly error messages

### Optimization Opportunities:
1. **Performance** - API response times may be slow for some generation steps
2. **Mobile Experience** - Needs testing and polish
3. **Loading States** - Could be more informative (show progress, time estimates)
4. **Onboarding** - No guided tutorial for first-time users

### Missing Features:
1. **Analytics** - No usage tracking or insights dashboard
2. **Export** - Content is clipboard-only, no PDF/DOCX export
3. **Publishing** - No direct social media integration
4. **Collaboration** - Single-user only, no teams
5. **Content Library** - No organized storage/search for past outputs

---

## 📈 Success Metrics

### User Success:
- Time to first content < 15 minutes
- Brand voice consistency > 90%
- User satisfaction > 4.5/5

### Platform Success:
- Daily active usage
- Content pieces per session
- Retention rate > 60%

### Technical Success:
- Page load < 2 seconds
- AI response < 10 seconds
- Error rate < 1%

---

## 🔄 Version History

### v0.1 (Completed - Jan 2025)
- Marketing landing page ✅
- Authentication system ✅
- House Lens CRUD ✅
- Database schema ✅
- Initial deployment ✅

### v0.2 (Completed - Jan 26, 2025)
- User dashboard ✅
- Complete 7-step wizard ✅
- Full AI integration (angles, styles, storyboards, content) ✅
- History tracking ✅
- Lens creation via Q&A and sample seeding ✅
- All API routes functional ✅
- **Status**: Production-ready, 7 active users

### v0.3 (Current - Jan 27, 2025+)
- AI prompt optimization 🔄
- User feedback integration 🔄
- Performance optimization ⏳
- Enhanced mobile UX ⏳
- Analytics dashboard ⏳
- Export features (PDF, DOCX) ⏳
- User onboarding flow ⏳
- Advanced error handling ⏳

### v0.4 (Planned - Q1 2025)
- Team/workspace features
- Direct publishing to social platforms
- URL-based article ingestion
- Advanced analytics and insights
- Keyboard shortcuts for power users
- A/B testing for content variations

---

## 🗂️ Project Structure

### Key Files & Directories:

#### Frontend Pages:
- `/src/app/page.tsx` - Landing page
- `/src/app/auth/login/page.tsx` - Login page
- `/src/app/auth/sign-up/page.tsx` - Sign up page
- `/src/app/dashboard/page.tsx` - Dashboard home
- `/src/app/dashboard/articles/page.tsx` - Article list
- `/src/app/dashboard/articles/[id]/page.tsx` - Article detail
- `/src/app/dashboard/lens/page.tsx` - Lens list
- `/src/app/dashboard/lens/[id]/page.tsx` - Lens detail
- `/src/app/dashboard/lens/[id]/edit/page.tsx` - Lens editor
- `/src/app/dashboard/lens/create/qa/page.tsx` - Q&A lens creation
- `/src/app/dashboard/lens/create/samples/page.tsx` - Sample-based lens creation
- `/src/app/dashboard/create/page.tsx` - Content wizard entry
- `/src/app/dashboard/history/page.tsx` - Run history list
- `/src/app/dashboard/history/[id]/page.tsx` - Run detail

#### API Routes:
- `/src/app/api/lens/generate-from-qa/route.ts` - Generate lens from Q&A
- `/src/app/api/lens/generate-from-samples/route.ts` - Generate lens from samples
- `/src/app/api/runs/[id]/angles/route.ts` - Generate content angles
- `/src/app/api/runs/[id]/styles/route.ts` - Generate style recommendations
- `/src/app/api/runs/[id]/storyboard/route.ts` - Generate storyboard
- `/src/app/api/runs/[id]/content/route.ts` - Generate final content

#### Core Components:
- `/src/components/wizard/ContentWizard.tsx` - Main wizard orchestrator
- `/src/components/wizard/Step1SelectArticle.tsx` - Article selection
- `/src/components/wizard/Step2SelectLens.tsx` - Lens selection
- `/src/components/wizard/Step3SelectFormat.tsx` - Format selection
- `/src/components/wizard/Step4GenerateAngles.tsx` - Angle generation
- `/src/components/wizard/Step5SelectStyle.tsx` - Style selection
- `/src/components/wizard/Step6ReviewStoryboard.tsx` - Storyboard review
- `/src/components/wizard/Step7GenerateContent.tsx` - Content generation
- `/src/components/lens/LensQAWizard.tsx` - Q&A lens wizard
- `/src/components/lens/LensSamplesWizard.tsx` - Sample lens wizard
- `/src/components/lens/LensEditor.tsx` - Markdown lens editor
- `/src/components/dashboard/DashboardNav.tsx` - Navigation
- `/src/components/dashboard/DashboardHeader.tsx` - Header with user menu

#### Libraries & Utilities:
- `/src/lib/supabase/client.ts` - Supabase client (browser)
- `/src/lib/supabase/server.ts` - Supabase client (server)
- `/src/lib/ai/openrouter.ts` - OpenRouter API wrapper
- `/src/lib/ai/system-prompts.ts` - AI prompt templates
- `/src/lib/utils/cn.ts` - Class name utility
- `/src/types/database.ts` - Database type definitions
- `/src/middleware.ts` - Auth middleware

---

## 📚 Reference Documents

### Core Documentation:
- `/a47-docs/00-PROJECT-CONTEXT.md` - Complete overview
- `/a47-docs/01-VISION.md` - Product vision
- `/a47-docs/02-PRD.md` - Requirements
- `/a47-docs/03-USER-JOURNEY.md` - User flows

### Technical Specs:
- `/a47-docs/DATABASE_SETUP.md` - DB configuration
- `/a47-docs/DESIGN-SYSTEM-SUMMARY.md` - UI components
- `/a47-docs/UI-DESIGN-SPEC.md` - Design guidelines

### AI Prompts:
- `/a47-docs/sysprompt_generate_angles.md`
- `/a47-docs/sysprompt_generate_content.md`
- `/a47-docs/sysprompt_generate_storyboard.md`
- `/a47-docs/sysprompt_generate_styles.md`
- `/a47-docs/sysprompt_lens_qna.md`
- `/a47-docs/sysprompt_lens_seed.md`

---

## 🎯 Next Actions

### Week 1 (Jan 27 - Feb 2, 2025)
1. **Review AI Prompt Performance**
   - Analyze quality of generated angles across recent runs
   - Identify patterns in style recommendation accuracy
   - Review storyboard coherence and user feedback
   - Document areas needing prompt refinement

2. **User Interview & Feedback**
   - Schedule calls with 3-5 of the 7 active publishers
   - Understand workflow pain points
   - Measure brand voice consistency satisfaction
   - Identify most/least used features

3. **Performance Audit**
   - Measure API response times for each generation step
   - Profile database query performance
   - Check error rates and timeout incidents
   - Set up basic monitoring/alerting

### Week 2 (Feb 3-9, 2025)
1. **Prompt Optimization Iteration**
   - Update `sysprompt_generate_angles.md` based on findings
   - Refine `sysprompt_generate_styles.md` for better recommendations
   - Enhance `sysprompt_generate_storyboard.md` for narrative flow
   - Test improvements with sample runs

2. **Quick UX Wins**
   - Add loading progress indicators with estimates
   - Improve error messages with actionable guidance
   - Implement keyboard shortcuts for common actions
   - Polish mobile responsive layout

3. **Analytics Foundation**
   - Add basic event tracking (runs started, completed, failed)
   - Track generation times per step
   - Monitor format preferences
   - Set up weekly usage reports

---

## 📊 Quick Status Summary (TL;DR)

**Project Phase**: ✅ **v0.2 Complete → v0.3 In Progress**

**Development Status**:
- Core Platform: 100% complete ✅
- End-to-End Flow: Functional ✅
- Active Users: 7 publishers 📈
- Production Runs: 42 completed 🚀

**Current Focus**:
- AI prompt optimization for better output quality
- User feedback collection and iteration
- Performance and stability monitoring

**What Works**:
- Full 7-step content creation wizard
- House Lens system (Q&A + sample seeding)
- AI generation (angles, styles, storyboards, content)
- User dashboard and history tracking
- Authentication and database security

**What's Next**:
- Refine AI prompts based on user feedback
- Performance optimization and mobile polish
- Analytics dashboard
- Export features (PDF/DOCX)
- User onboarding flow

**Key Metrics**:
- 7 active publishers
- 42 completed runs
- 58 AI artifacts generated
- 11 content outputs produced
- 45 news articles available

**For Developers**:
- Stack: Next.js 14 + React 18 + TypeScript + Supabase + OpenRouter
- All features implemented, focus on optimization
- Database has active production data
- API routes functional and tested

---

*This document is the living source of truth for the Publisher Lens project. Update it whenever new decisions are made or context changes.*

*Last major update: January 27, 2025 - Comprehensive status overhaul to reflect v0.2 completion*