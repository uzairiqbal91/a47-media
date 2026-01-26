# Publisher Lens - AI Newsroom Platform
## 🎯 Project Context & Claude's Understanding

*Last Updated: January 26, 2025*
*This is the single source of truth for all project context*

---

## 📋 Executive Summary

Publisher Lens is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice through the "House Lens" system. The platform serves digital publishers and content creators who need to produce 10-20+ pieces of content daily across multiple platforms.

**Current Status**: Marketing landing page complete. Core authentication and House Lens system functional. Need to implement user dashboard and 7-step content creation wizard.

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
- **Framework**: Vite.js + React 19.2.3
- **Styling**: TailwindCSS (via CDN)
- **Typography**: Inter font family
- **UI Components**: Custom component library
- **Icons**: SVG-based
- **Language**: TypeScript 5.8.2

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

---

## 🚀 Implementation Plan

### Phase 1: Core User Dashboard (Priority 1)
1. **Dashboard Layout**
   - Navigation between Articles, Lens, Create, History
   - User profile/logout in header
   - Responsive design

2. **Articles Section**
   - Grid view of available news
   - 24-hour filter with fallback
   - Article detail view with tabs
   - Virality indicators

3. **Lens Management**
   - List view with grid layout
   - Create new (wizard or seed)
   - Edit existing lens
   - Delete with confirmation
   - Version history

### Phase 2: Content Creation Flow (Priority 2)
1. **7-Step Wizard Implementation**
   - Progress indicator
   - State management across steps
   - Back/forward navigation
   - Session persistence

2. **AI Integration**
   - OpenRouter API calls
   - Loading states
   - Error handling
   - Retry mechanisms

3. **Content Generation**
   - Format-specific outputs
   - Quick refinement presets
   - Custom feedback
   - Version tracking

### Phase 3: History & Refinement
1. **History View**
   - List past runs
   - Filter by status
   - Run details
   - Re-run capability

2. **Content Management**
   - Copy to clipboard
   - Version comparison
   - Revision tracking

---

## 🎯 Current Priorities

### Immediate Tasks:
1. ✅ Verify database setup (format_specs populated)
2. ✅ Confirm API keys configuration
3. 🔄 Create user dashboard shell
4. ⏳ Implement 7-step wizard
5. ⏳ Connect AI generation endpoints

### Next Sprint:
- Polish UI/UX based on user feedback
- Optimize AI prompts for better output
- Add analytics tracking
- Performance optimization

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

### Current Issues:
1. Multiple GoTrueClient warning (non-blocking)
   - Solution: Singleton pattern for Supabase client

2. OpenRouter v3 spec compatibility
   - Solution: Using `structuredOutputs: false` workaround

3. Large content scroll on mobile
   - Solution: Implement virtual scrolling

### Mitigation Strategies:
- Comprehensive error boundaries
- Graceful degradation
- Progressive enhancement
- Offline capability for reading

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

### v0.1 (Current)
- Marketing landing page ✅
- Authentication system ✅
- House Lens CRUD ✅
- Database schema ✅

### v0.2 (In Progress)
- User dashboard
- 7-step wizard
- AI integration
- History tracking

### v0.3 (Planned)
- Export features
- Analytics dashboard
- Performance optimization
- Enhanced mobile UX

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

1. **Create Dashboard Shell** (Today)
   - Set up routing structure
   - Create layout components
   - Add navigation

2. **Build Article List View** (Today)
   - Fetch from Supabase
   - Display grid cards
   - Add filtering logic

3. **Implement Step 1-3 of Wizard** (Tomorrow)
   - Article selection
   - Lens selection
   - Format selection

4. **Connect AI Generation** (Day 3)
   - Wire up OpenRouter
   - Test angle generation
   - Handle responses

---

*This document is the living source of truth for the Publisher Lens project. Update it whenever new decisions are made or context changes.*