# A47 Media Workbench - Implementation Plan
## Turning Stories into Published Content

*Created: January 26, 2025*
*Last Updated: February 2, 2025*

---

## Current Status: v0.5 Complete

All phases 1-6 are **COMPLETE**. The platform is production-ready with:
- Full 7-step content wizard
- House Lens system with 6-section editor
- Content refinement with 6 presets
- n8n webhook integration for image generation
- Brand Kit and Automations UI (execution logic pending)

**Next priorities**: Automation execution logic, Brand Kit integration, end-to-end testing.

---

## 🎯 Implementation Overview

This plan details the implementation of the complete user dashboard and 7-step content creation wizard for A47 Media Workbench, enabling users to transform news articles into publish-ready multi-format content.

---

## 📁 Project Structure

```
src/
├── app/
│   ├── dashboard/
│   │   ├── page.tsx          # Dashboard home
│   │   ├── layout.tsx        # Dashboard layout with navigation
│   │   └── loading.tsx       # Loading state
│   ├── articles/
│   │   ├── page.tsx          # Articles list
│   │   └── [id]/
│   │       └── page.tsx      # Article detail
│   ├── lens/
│   │   ├── page.tsx          # Lens list
│   │   ├── new/
│   │   │   └── page.tsx      # Choose creation method
│   │   ├── wizard/
│   │   │   └── page.tsx      # Q&A wizard
│   │   ├── seed/
│   │   │   └── page.tsx      # Sample-based creation
│   │   └── [id]/
│   │       └── page.tsx      # Lens detail/edit
│   ├── create/
│   │   └── page.tsx          # 7-step wizard
│   ├── history/
│   │   ├── page.tsx          # History list
│   │   └── [id]/
│   │       └── page.tsx      # Run detail
│   └── api/
│       ├── lens/
│       │   ├── generate-from-qa/
│       │   ├── generate-from-samples/
│       │   └── parse-to-json/
│       ├── runs/
│       │   ├── create/
│       │   └── [id]/
│       │       ├── angles/
│       │       ├── styles/
│       │       ├── storyboard/
│       │       └── content/
│       └── articles/
│           └── ingest/       # Reserved for future
├── components/
│   ├── dashboard/
│   │   ├── DashboardNav.tsx
│   │   ├── DashboardHeader.tsx
│   │   └── StatsOverview.tsx
│   ├── articles/
│   │   ├── ArticleCard.tsx
│   │   ├── ArticleGrid.tsx
│   │   └── ArticleDetail.tsx
│   ├── lens/
│   │   ├── LensCard.tsx
│   │   ├── LensEditor.tsx
│   │   ├── QAWizard.tsx
│   │   └── SampleSeeder.tsx
│   ├── create/
│   │   ├── StepIndicator.tsx
│   │   ├── ArticleSelector.tsx
│   │   ├── LensSelector.tsx
│   │   ├── FormatSelector.tsx
│   │   ├── AngleGenerator.tsx
│   │   ├── StyleSelector.tsx
│   │   ├── StoryboardViewer.tsx
│   │   └── ContentGenerator.tsx
│   └── ui/
│       └── [existing components]
├── lib/
│   ├── supabase/
│   │   ├── client.ts
│   │   └── queries.ts
│   ├── openrouter/
│   │   └── client.ts
│   └── utils/
│       └── helpers.ts
└── types/
    ├── database.ts
    ├── lens.ts
    ├── content.ts
    └── api.ts
```

---

## 🏗️ Phase 1: Dashboard Foundation (Day 1-2)

### 1.1 Dashboard Layout & Navigation

**File: `app/dashboard/layout.tsx`**
```tsx
// Features to implement:
- Sidebar navigation (Articles, Lens, Create, History)
- User profile dropdown
- Logout functionality
- Mobile responsive hamburger menu
- Active state indicators
```

**File: `components/dashboard/DashboardNav.tsx`**
```tsx
// Navigation items:
const navItems = [
  { label: 'Articles', href: '/articles', icon: NewspaperIcon },
  { label: 'House Lens', href: '/lens', icon: SparklesIcon },
  { label: 'Create', href: '/create', icon: PlusIcon },
  { label: 'History', href: '/history', icon: ClockIcon },
];
```

### 1.2 Dashboard Home Page

**File: `app/dashboard/page.tsx`**
```tsx
// Quick stats overview:
- Total content created
- Active lenses
- Recent articles
- Quick actions (Create Content, Manage Lens)
```

### 1.3 Authentication Middleware

**File: `middleware.ts`**
```tsx
// Protect dashboard routes
- Check Supabase session
- Redirect to login if unauthenticated
- Handle token refresh
```

---

## 🏗️ Phase 2: Articles Section (Day 2-3)

### 2.1 Articles List View

**File: `app/articles/page.tsx`**
```tsx
// Features:
- Fetch articles from 'news' table
- 24-hour filter with 9-article fallback
- Grid layout (3 columns desktop, 1 mobile)
- Virality indicators (High/Medium/Low)
- Word count badges
- Click to view detail
```

**File: `components/articles/ArticleCard.tsx`**
```tsx
interface ArticleCardProps {
  title: string;
  summary: string;
  category: string;
  region: string;
  date: Date;
  viralityScore: 'high' | 'medium' | 'low';
  wordCount?: number;
}
```

### 2.2 Article Detail View

**File: `app/articles/[id]/page.tsx`**
```tsx
// Tabs:
- Context & Sources (summary, source list)
- Article Research (full content)
// Actions:
- "Create Content from This Article" button
- Back to list navigation
```

---

## 🏗️ Phase 3: Lens Management (Day 3-4)

### 3.1 Lens List

**File: `app/lens/page.tsx`**
```tsx
// Features:
- Grid of lens cards
- Empty state with CTA
- Delete with confirmation modal
- Inline rename functionality
```

### 3.2 Lens Creation

**File: `app/lens/wizard/page.tsx`**
```tsx
// Q&A Wizard - 6 Themes:
1. Identity & Mission
2. Audience Understanding
3. Voice & Tone
4. Content Approach
5. Values & Perspective
6. Differentiation

// Multi-step form with progress indicator
// Generate lens from answers
// Save to database
```

**File: `app/lens/seed/page.tsx`**
```tsx
// Sample Seeding:
- Dynamic form for 3-10 samples
- Text area for each sample
- AI analysis on submit
- Generate lens from patterns
```

### 3.3 Lens Editor

**File: `app/lens/[id]/page.tsx`**
```tsx
// Features:
- Rich text editor (Tiptap or similar)
- Markdown preview
- JSON structure view (readonly)
- Auto-save with debounce
- Version history
```

---

## 🏗️ Phase 4: 7-Step Content Creation Wizard (Day 4-7)

### 4.1 Wizard State Management

**File: `app/create/page.tsx`**
```tsx
// State structure:
interface WizardState {
  currentStep: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  articleId?: string;
  lensId?: string;
  formatSpec?: string;
  selectedAngleIndex?: number;
  selectedStyleIndex?: number;
  storyboard?: Storyboard;
  content?: ContentOutput;
}

// Use React Context or Zustand for state
```

### 4.2 Step Components

**Step 1: Article Selection**
```tsx
// Components/create/ArticleSelector.tsx
- Show selected article or "Select Article" CTA
- Link to articles page with return URL
- Display article metadata
- Clear selection option
```

**Step 2: Lens Selection**
```tsx
// Components/create/LensSelector.tsx
- Fetch user's lenses
- Radio button selection
- Lens preview
- Link to create if none exist
```

**Step 3: Format Selection**
```tsx
// Components/create/FormatSelector.tsx
- Tab navigation (Video, Audio, Text, Graphic)
- Dynamic specs from format_specs table
- Radio selection within category
- Show spec details (duration, word count, etc.)
```

**Step 4: Angle Generation**
```tsx
// Components/create/AngleGenerator.tsx
- Call API to generate angles
- Display 3-5 angle cards
- Show: Title, Thesis, Type badge, Risk level
- Radio selection
- Regenerate option
```

**Step 5: Style Selection**
```tsx
// Components/create/StyleSelector.tsx
- 9 available styles
- AI recommendations (top 3)
- Fit score display
- Radio selection
```

**Step 6: Storyboard Review**
```tsx
// Components/create/StoryboardViewer.tsx
- Visual timeline
- Narrative beats
- Collapsible details
- Hook → Body → Closeout structure
```

**Step 7: Content Generation**
```tsx
// Components/create/ContentGenerator.tsx
- Format-specific display
- Quick refinement presets (8 options)
- Custom feedback textarea
- Version history
- Copy to clipboard
```

---

## 🏗️ Phase 5: API Integration (Day 5-8)

### 5.1 OpenRouter Setup

**File: `lib/openrouter/client.ts`**
```typescript
import { Configuration, OpenAIApi } from 'openai';

const configuration = new Configuration({
  apiKey: process.env.VITE_OPENROUTER_API_KEY,
  basePath: 'https://openrouter.ai/api/v1',
});

export const openrouter = new OpenAIApi(configuration);
```

### 5.2 API Routes

**Lens Generation APIs**
```typescript
// app/api/lens/generate-from-qa/route.ts
export async function POST(request: Request) {
  const { answers } = await request.json();
  // Use sysprompt_lens_qna.md
  // Call OpenRouter
  // Return markdown + JSON
}

// app/api/lens/generate-from-samples/route.ts
export async function POST(request: Request) {
  const { samples } = await request.json();
  // Use sysprompt_lens_seed.md
  // Call OpenRouter
  // Return markdown + JSON
}
```

**Content Generation APIs**
```typescript
// app/api/runs/[id]/angles/route.ts
export async function POST(request: Request) {
  // Fetch run context
  // Use sysprompt_generate_angles.md
  // Generate 3-5 angles
  // Save to artifacts table
  // Return angles
}

// app/api/runs/[id]/styles/route.ts
export async function POST(request: Request) {
  // Use sysprompt_generate_styles.md
  // Recommend 3 styles
  // Save to artifacts
  // Return styles
}

// app/api/runs/[id]/storyboard/route.ts
export async function POST(request: Request) {
  // Use sysprompt_generate_storyboard.md
  // Generate storyboard outline
  // Save to artifacts
  // Return storyboard
}

// app/api/runs/[id]/content/route.ts
export async function POST(request: Request) {
  // Use sysprompt_generate_content.md
  // Generate final content
  // Save to content_outputs
  // Track version number
  // Return content
}
```

---

## 🏗️ Phase 6: History & Refinement (Day 8-9)

### 6.1 History List

**File: `app/history/page.tsx`**
```tsx
// Features:
- List all runs with pagination
- Filter by status (all/pending/completed/failed)
- Show: Article title, lens, format, date, status
- Click to view details
```

### 6.2 Run Detail View

**File: `app/history/[id]/page.tsx`**
```tsx
// Features:
- Show all inputs and outputs
- Tabbed interface (angles, styles, storyboard, content)
- Version history for content
- Re-run with modifications
- Copy any output
```

---

## 🎨 UI/UX Considerations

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
- Test on various viewport sizes

### Loading States
```tsx
// AI generation loading
<div className="flex flex-col items-center justify-center py-12">
  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand" />
  <p className="mt-4 text-neutral-500">Generating angles...</p>
  <p className="text-sm text-neutral-400 mt-2">This usually takes 10-15 seconds</p>
</div>
```

### Error Handling
```tsx
// API error display
<div className="bg-rose-50 border border-rose-200 rounded-xl p-4">
  <p className="text-rose-800 font-semibold">Generation failed</p>
  <p className="text-rose-600 text-sm mt-1">{error.message}</p>
  <button className="mt-3 text-rose-700 underline" onClick={retry}>
    Try again
  </button>
</div>
```

---

## 🧪 Testing Strategy

### Unit Tests
- Component rendering
- State management
- API response handling
- Utility functions

### Integration Tests
- Complete wizard flow
- API endpoints
- Database operations
- Authentication flow

### E2E Tests
- Full user journey from login to content generation
- Error recovery scenarios
- Mobile responsiveness

---

## 📊 Performance Optimization

### Code Splitting
```tsx
// Lazy load heavy components
const LensEditor = lazy(() => import('./components/lens/LensEditor'));
const ContentGenerator = lazy(() => import('./components/create/ContentGenerator'));
```

### API Response Caching
```tsx
// Cache format specs
const formatSpecsQuery = useQuery({
  queryKey: ['format-specs'],
  queryFn: fetchFormatSpecs,
  staleTime: 1000 * 60 * 60, // 1 hour
});
```

### Debouncing
```tsx
// Debounce lens editor saves
const debouncedSave = useMemo(
  () => debounce(saveLens, 1000),
  []
);
```

---

## 🚀 Deployment Checklist

### Pre-deployment
- [ ] Environment variables configured
- [ ] Database migrations run
- [ ] Format specs populated
- [ ] RLS policies verified
- [ ] API keys tested

### Testing
- [ ] All wizard steps functional
- [ ] AI generation working
- [ ] Error handling robust
- [ ] Mobile responsive
- [ ] Performance acceptable

### Go-live
- [ ] Deploy to Vercel/Netlify
- [ ] Configure custom domain
- [ ] Set up monitoring
- [ ] Enable analytics
- [ ] Create user documentation

---

## 📅 Timeline

### Week 1
- Day 1-2: Dashboard foundation
- Day 2-3: Articles section
- Day 3-4: Lens management

### Week 2
- Day 4-7: 7-step wizard
- Day 5-8: API integration
- Day 8-9: History & refinement

### Week 3
- Testing & bug fixes
- Performance optimization
- Documentation
- Deployment

---

## 🎯 Success Criteria

### Functional
- ✅ Users can create and manage lenses
- ✅ 7-step wizard completes successfully
- ✅ Content generation produces quality output
- ✅ History tracking works correctly

### Performance
- ✅ Page loads < 2 seconds
- ✅ AI responses < 15 seconds
- ✅ No memory leaks
- ✅ Smooth animations (60fps)

### User Experience
- ✅ Intuitive navigation
- ✅ Clear progress indicators
- ✅ Helpful error messages
- ✅ Mobile-friendly

---

*This implementation plan provides a comprehensive roadmap for building the Publisher Lens user area. Follow it sequentially for best results.*