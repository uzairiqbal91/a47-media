# Publisher Lens - Technical Architecture

*Last Updated: January 29, 2025*

## 💻 Technical Stack

### Frontend
- **Framework**: Next.js 14.2.35 + React 18.3.1
- **Styling**: TailwindCSS 3.4.1
- **State Management**: Zustand 4.5.0
- **Data Fetching**: TanStack React Query 5.17.19
- **Typography**: Inter font family
- **UI Components**: Custom component library with CVA
- **Language**: TypeScript 5.3.3

### Backend
- **Database**: Supabase PostgreSQL
  - Project URL: https://cfsktcwxalknmohpuocg.supabase.co
  - Row Level Security enabled on all tables
- **Authentication**: Supabase Auth (email/password)
- **AI Integration**: OpenRouter API (Claude Sonnet 4.5)
- **Hosting**: Local development

### Design System
- **Brand Color**: Teal (#007367)
- **Visual Style**: Glassmorphism effects
- **Accessibility**: WCAG AA compliant
- **Animation**: GPU-accelerated, 60fps

---

## 📊 Database Schema

### Core Tables
- **publishers**: User profiles (1:1 with auth.users)
- **lenses**: House Lens definitions (id, name, publisher_id, created_at)
- **lens_versions**: Versioned lens content
  - Structure: id, lens_id, version_number, json_payload, is_current, is_definitive, created_at
  - JSON-first architecture (markdown_content removed Jan 27, 2025)
- **news**: Pre-existing articles from external pipeline
- **format_specs**: Output format specifications
- **runs**: Storyboard generation sessions
- **artifacts**: AI-generated outputs (angles, styles, storyboards)
  - Structure: id, run_id, artifact_type, content, version_number, is_active, superseded_at, created_at
  - Unique constraints: One active version per (run_id, artifact_type)
- **content_outputs**: Final generated content with versions
- **prompt_versions**: AI prompt versioning (reserved)

### Security
- Row Level Security on all tables
- Users can only CRUD their own data
- All authenticated users can read `news` and `format_specs`

### Current Production Data
- **7 publishers** - Active user accounts
- **7 lenses** - House Lens definitions created
- **13 lens versions** - Total versions across all lenses
- **42 runs** - Content generation sessions completed
- **58 artifacts** - AI-generated outputs
- **11 content outputs** - Final content pieces produced
- **45 news articles** - Available source articles
- **28 format specs** - Output format specifications configured

---

## 🗂️ Project Structure

### Frontend Pages
- `/src/app/page.tsx` - Landing page
- `/src/app/auth/login/page.tsx` - Login page
- `/src/app/auth/sign-up/page.tsx` - Sign up page
- `/src/app/dashboard/page.tsx` - Dashboard home
- `/src/app/dashboard/articles/` - Article list & detail
- `/src/app/dashboard/lens/` - Lens list, detail, editor, create
- `/src/app/dashboard/create/page.tsx` - Content wizard entry
- `/src/app/dashboard/history/` - Run history list & detail

### API Routes
- `/src/app/api/lens/generate-from-qa/route.ts` - Generate lens from Q&A
- `/src/app/api/lens/generate-from-samples/route.ts` - Generate lens from samples
- `/src/app/api/runs/[id]/angles/route.ts` - Generate content angles
- `/src/app/api/runs/[id]/styles/route.ts` - Generate style recommendations
- `/src/app/api/runs/[id]/storyboard/route.ts` - Generate storyboard
- `/src/app/api/runs/[id]/content/route.ts` - Generate final content

### Core Components
- `/src/components/wizard/ContentWizard.tsx` - Main wizard orchestrator
- `/src/components/wizard/Step1-7*.tsx` - Seven wizard steps
- `/src/components/lens/LensQAWizard.tsx` - Q&A lens wizard
- `/src/components/lens/LensSamplesWizard.tsx` - Sample lens wizard
- `/src/components/lens/StructuredLensEditor.tsx` - 6-section collapsible editor
- `/src/components/lens/LensNameEditor.tsx` - Inline rename component
- `/src/components/lens/LensTestFlow.tsx` - Test lens with sample articles

### Libraries & Utilities
- `/src/lib/supabase/client.ts` - Supabase client (browser)
- `/src/lib/supabase/server.ts` - Supabase client (server)
- `/src/lib/ai/openrouter.ts` - OpenRouter API wrapper
- `/src/lib/ai/lens-prompts.ts` - AI prompt templates for lens generation
- `/src/lib/ai/system-prompts.ts` - AI system prompts for generation
- `/src/lib/lens/lens-parser.ts` - Markdown ↔ JSON conversion utilities
- `/src/lib/lens/lens-validation.ts` - Lens validation utilities
- `/src/lib/lens/test-articles.ts` - 3 neutral sample articles ~250 words
- `/src/types/database.ts` - Database type definitions (includes format-specific storyboard types)
- `/src/middleware.ts` - Auth middleware

---

## 🔧 Environment Configuration

### Required Variables (✅ All Configured)
```env
VITE_SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
VITE_SUPABASE_ANON_KEY=[configured]
SUPABASE_SERVICE_ROLE_KEY=[configured]
VITE_OPENROUTER_API_KEY=[configured]
VITE_GEMINI_API_KEY=[configured for landing page]
```

---

## 📚 Reference Documents

### Core Documentation
- `/a47-docs/00-PROJECT-CONTEXT.md` - Complete overview
- `/a47-docs/01-VISION.md` - Product vision
- `/a47-docs/02-PRD.md` - Requirements
- `/a47-docs/03-USER-JOURNEY.md` - User flows

### Technical Specs
- `/a47-docs/DATABASE_SETUP.md` - DB configuration
- `/a47-docs/DESIGN-SYSTEM-SUMMARY.md` - UI components
- `/a47-docs/UI-DESIGN-SPEC.md` - Design guidelines

### AI Prompts
- `/a47-docs/sysprompt_generate_angles.md`
- `/a47-docs/sysprompt_generate_content.md`
- `/a47-docs/sysprompt_generate_storyboard.md`
- `/a47-docs/sysprompt_generate_styles.md`
- `/a47-docs/sysprompt_lens_qna.md`
- `/a47-docs/sysprompt_lens_seed.md`

---

## 🚦 Implementation Guidelines

### Code Standards
- TypeScript for type safety
- React hooks for state management
- Tailwind utilities for styling
- Component composition pattern
- Error boundaries for robustness

### AI Integration
- Use OpenRouter API with Claude Sonnet 4.5
- Structured JSON outputs from AI
- Fallback to simpler prompts on failure
- Cache successful generations

### User Experience
- Human-in-the-loop at every step
- Clear loading states
- Helpful error messages
- Progress saving
- Mobile-responsive
