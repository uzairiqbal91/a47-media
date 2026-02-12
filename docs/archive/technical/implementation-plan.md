# A47 Media Workbench - Implementation Plan

*Created: January 26, 2025*
*Last Updated: February 11, 2026*

---

## Current Status: v1.0 Complete

All phases 1-10 are **COMPLETE**. The platform is production-ready with:
- Full 6-step content wizard with keyword web search
- House Lens system with 6-section editor
- Carousel content generation (two-step: structure → copy)
- Dynamic template selection from database
- Content refinement with 6 presets
- n8n image generation (fire-and-forget + DB trigger + progressive polling)
- Figma template integration with per-user ownership
- Keyword web search (Grok + deep research + Claude summarization)

**Next priorities**: Automation execution logic, Brand Kit integration, multi-template support.

---

## Implementation Overview

This plan details the implementation of the A47 Media Workbench platform, enabling users to transform news articles into publish-ready multi-format content using AI.

---

## Project Structure

```
src/
├── app/
│   ├── page.tsx                          # Marketing landing page
│   ├── auth/                             # Login, sign-up, forgot/reset password
│   ├── dashboard/
│   │   ├── page.tsx                      # Dashboard home (two-column layout)
│   │   ├── layout.tsx                    # Dashboard layout with navigation
│   │   ├── create/page.tsx               # 6-step content wizard
│   │   ├── library/page.tsx              # Combined Articles + History
│   │   ├── articles/page.tsx             # Articles list (with privacy filter)
│   │   ├── lens/
│   │   │   ├── page.tsx                  # Lens list
│   │   │   ├── create/page.tsx           # Choose creation method
│   │   │   └── [id]/
│   │   │       ├── page.tsx              # Lens detail
│   │   │       └── edit/page.tsx         # Lens edit
│   │   ├── history/
│   │   │   ├── page.tsx                  # History list
│   │   │   └── [id]/page.tsx             # Run detail view
│   │   ├── templates/
│   │   │   ├── page.tsx                  # Figma template management
│   │   │   ├── upload/page.tsx           # Upload Figma JSON
│   │   │   ├── plugin/page.tsx           # Figma plugin install
│   │   │   └── [id]/
│   │   │       ├── page.tsx              # Template detail/edit
│   │   │       └── render/page.tsx       # Render preview
│   │   ├── brand-kit/page.tsx            # Brand Kit management
│   │   ├── automations/
│   │   │   ├── page.tsx                  # Automations list
│   │   │   ├── create/page.tsx           # Create automation
│   │   │   └── [id]/page.tsx             # Edit automation
│   │   ├── settings/page.tsx             # Settings
│   │   └── help/page.tsx                 # Help & documentation
│   └── api/
│       ├── lens/
│       │   ├── generate-from-qa/route.ts
│       │   ├── generate-from-samples/route.ts
│       │   └── test-transform/route.ts
│       ├── runs/[id]/
│       │   ├── angles/route.ts
│       │   ├── storyboard/route.ts
│       │   └── content/
│       │       ├── route.ts              # Generate content (text + carousel)
│       │       ├── refine/route.ts       # Refine content
│       │       └── images/route.ts       # Fetch generated image URLs
│       ├── search/
│       │   ├── keyword/route.ts          # Grok live search
│       │   └── process/route.ts          # Scrape + research + summarize
│       ├── figma/
│       │   ├── convert/route.ts          # Convert Figma JSON
│       │   ├── templates/route.ts        # List templates
│       │   ├── templates/[id]/route.ts   # Template CRUD
│       │   └── render/route.ts           # Render template
│       ├── webhook/
│       │   └── n8n-images/route.ts       # n8n proxy (fire-and-forget)
│       ├── brand-kit/
│       │   ├── route.ts
│       │   └── avatar/route.ts
│       ├── automations/
│       │   ├── route.ts
│       │   └── [id]/
│       │       ├── route.ts
│       │       └── toggle/route.ts
│       └── notifications/
│           ├── route.ts
│           ├── [id]/read/route.ts
│           └── mark-all-read/route.ts
├── components/
│   ├── dashboard/                        # DashboardNav, Header, StatsStrip, etc.
│   ├── wizard/                           # 6-step wizard + search components
│   │   ├── ContentWizard.tsx
│   │   ├── Step1SelectArticle.tsx        # Two-tile: Browse + Search
│   │   ├── Step2SelectLens.tsx
│   │   ├── Step3SelectFormat.tsx
│   │   ├── Step4GenerateAngles.tsx
│   │   ├── Step5ReviewStoryboard.tsx
│   │   ├── Step6GenerateContent.tsx
│   │   ├── KeywordSearchPanel.tsx
│   │   ├── SearchResultCard.tsx
│   │   └── ProcessingOverlay.tsx
│   ├── figma/                            # 7 Figma components
│   ├── lens/                             # Lens wizards, editor, test flow
│   ├── history/                          # FinalContentDisplay
│   ├── automations/                      # Card, Form
│   ├── brand-kit/                        # BrandKitForm
│   ├── notifications/                    # NotificationBell
│   ├── settings/                         # SettingsForm
│   └── ui/                               # Button, CopyButton
├── lib/
│   ├── ai/
│   │   ├── index.ts                      # Barrel exports
│   │   ├── openrouter.ts                 # callOpenRouter, parseAIResponse
│   │   ├── wizard-prompts.ts             # GENERATE_ANGLES, STORYBOARD, CONTENT
│   │   ├── carousel-prompts.ts           # CAROUSEL_STRUCTURE, CAROUSEL_COPY
│   │   ├── infographic-prompts.ts        # INFOGRAPHIC_PROMPT
│   │   ├── lens-prompts.ts              # Lens generation prompts
│   │   └── search-prompts.ts            # Search/research/summary prompts
│   ├── templates/
│   │   ├── getTemplatesForCarousel.ts    # Query templates from DB
│   │   ├── formatTemplatesForPrompt.ts   # Format for AI consumption
│   │   └── index.ts
│   ├── figma/                            # types, api, storage, content-mapper
│   ├── lens/                             # parser, validation, test articles
│   ├── supabase/                         # client, server
│   └── webhooks/                         # n8n client
└── types/
    ├── database.ts                       # All DB types
    └── brand-kit.ts                      # Brand Kit types
```

---

## Phase 1: Dashboard Foundation (Complete)
Dashboard layout, sidebar navigation, authentication middleware, dashboard home page.

## Phase 2: Articles Section (Complete)
Articles list with virality indicators, article detail view, "Create Content" CTA.

## Phase 3: Lens Management (Complete)
Lens list, Q&A wizard, sample seeder, structured 6-section editor, iterative workflow (draft → test → definitive).

## Phase 4: 6-Step Content Creation Wizard (Complete)

### Wizard State Management
```typescript
interface WizardState {
  currentStep: 1 | 2 | 3 | 4 | 5 | 6;
  articleId?: string;
  lensId?: string;
  formatSpec?: string;
  selectedAngleIndex?: number;
  storyboard?: Storyboard;
  content?: ContentOutput;
}
```

### Step Components
- **Step 1**: Two-tile article selection (Browse A47 Articles + Search the Web with keyword search)
- **Step 2**: Lens selection with preview
- **Step 3**: Format selection with tab navigation (Video, Audio, Text, Graphic)
- **Step 4**: AI angle generation (3-5 angles with title, thesis, type, risk)
- **Step 5**: Storyboard review with AI-selected narrative framework + inline editing
- **Step 6**: Content generation with 6 refinement presets, version history, carousel output, progressive image loading

## Phase 5: API Integration (Complete)

### OpenRouter Setup
```typescript
// lib/ai/openrouter.ts
// Uses OPENROUTER_API_KEY (server-side only)
// Optional model parameter for Grok, etc.
export async function callOpenRouter(params: {
  systemPrompt: string;
  userMessage: string;
  maxTokens?: number;
  model?: string;
}): Promise<string>
```

### API Routes
- Lens generation (Q&A, samples, test-transform)
- Run generation (angles, storyboard, content, content/refine, content/images)
- Search (keyword, process)
- Figma (convert, templates, templates/[id], render)
- Integrations (n8n webhook proxy)
- Features (brand-kit, automations, notifications)

## Phase 6: History & Refinement (Complete)
History list with filtering, run detail view with tabbed interface, version navigation, content refinement with 6 presets.

## Phase 7: Dynamic Template Selection (Complete - Feb 6, 2025)
- Added `selection_criteria` JSONB column to `templates` table
- Created `/src/lib/templates/` module for runtime template queries
- AI prompt converted to function: `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateData)`
- Templates matched by slide_type, tone, content_signals, categories, priority

## Phase 8: Figma Template Integration (Complete - Feb 6, 2026)
- Full upload → edit → render workflow via Figma Backend
- `user_templates` table with RLS for per-user ownership
- `figma_templates` storage bucket
- Figma Community plugin for JSON export
- 7 Figma UI components, 4 API proxy routes

## Phase 9: Keyword Web Search (Complete - Feb 10, 2026)
- Grok live search (`x-ai/grok-4.1-fast:online`) with URL verification
- Deep research + Claude summarization pipeline
- Articles inserted into `news` table with `source_type = 'user_search'`
- Privacy filter: editorial visible to all, user-searched visible only to owner

## Phase 10: Progressive Image Loading (Complete - Feb 9, 2025)
- DB trigger `on_graphic_image_upload` auto-populates `generated_image_urls`
- Fire-and-forget n8n webhook (replaced blocking call)
- Progressive polling with "X of Y" progress, image thumbnails, count-based progress bar

---

## UI/UX Considerations

### Design System Application
- Use teal brand color (#007367) for CTAs and active states
- Apply glassmorphism for cards and modals
- Maintain Inter typography throughout
- Implement smooth transitions (300ms standard)
- Use skeleton loaders during AI generation

### Mobile Responsiveness
- Stack wizard steps vertically on mobile
- Use drawer navigation on small screens
- Ensure touch targets are 44px minimum

### Loading States
- AI generation: Spinning loader with context-specific messages
- Image generation: Progressive "X of Y" counter with thumbnails
- Timeout handling: Shows partial progress with retry option

---

## Deployment Checklist

### Pre-deployment
- [x] Environment variables configured
- [x] Database migrations run
- [x] Format specs populated
- [x] RLS policies verified
- [x] API keys tested (OpenRouter, Gemini)
- [x] n8n webhook URL configured (`N8N_GRAPHIC_WEBHOOK_URL`)
- [x] Figma Backend accessible (`FIGMA_API_URL`)
- [x] Supabase service role key configured

### Testing
- [x] All 6 wizard steps functional
- [x] AI generation working (angles, storyboard, content, carousel)
- [x] Keyword search end-to-end
- [x] Figma template upload/edit/render
- [x] Error handling robust
- [ ] Mobile responsive (partial)
- [ ] Performance optimization

### Go-live
- [x] Deploy to Vercel
- [x] Configure environment variables
- [ ] Set up monitoring
- [x] Enable analytics (@vercel/analytics)
- [ ] Create user documentation

---

## Success Criteria

### Functional
- Users can create and manage lenses
- 6-step wizard completes successfully
- Content generation produces quality output (text + carousel)
- Keyword search finds and processes articles
- Figma templates upload and render
- History tracking works correctly

### Performance
- Page loads < 2 seconds
- AI responses < 15 seconds
- No memory leaks
- Smooth animations (60fps)

### User Experience
- Intuitive navigation
- Clear progress indicators (including "X of Y" for images)
- Helpful error messages
- Mobile-friendly
