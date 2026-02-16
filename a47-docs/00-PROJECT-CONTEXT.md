# Publisher Lens - AI Project Context & Reference

**Last Updated:** 22-Jan-2026  
**Status:** Active Development - Landing Page Complete, Core Platform In Progress

---

## What We're Building

**Publisher Lens** is an AI-powered content automation platform that transforms verified news articles into publish-ready content across multiple formats (video, audio, text, graphics) while maintaining a publisher's unique brand voice.

### The Core Problem We Solve

Publishers and content creators face an impossible trade-off: the news cycle demands speed, but quality content takes time. They need to produce 10-20+ pieces daily across multiple platforms (TikTok, Instagram, Twitter, newsletters, podcasts) while maintaining consistent brand voice. Current process is expensive, time-consuming, and doesn't scale.

### Our Solution

A 7-step AI-assisted pipeline that goes from **trending news article → publish-ready multi-format content in under 15 minutes**, while preserving authentic brand voice through the "House Lens" system.

---

## Core Innovation: The House Lens

The House Lens is a structured AI representation of a publisher's unique voice, editorial perspective, and brand identity. It captures:

- **Voice & Tone**: How they speak (formal, conversational, provocative, etc.)
- **Editorial Perspective**: Their worldview, values, typical angles
- **Audience Understanding**: Who they're talking to and what resonates
- **Content Patterns**: Structural preferences, hooks, signature elements
- **Boundaries**: Topics, tones, approaches they avoid

**Creation Methods:**
1. **Q&A Wizard**: Guided questionnaire exploring 6 themes (Identity, Audience, Voice, Editorial, Values, Differentiation)
2. **Sample Seeding**: AI analysis of 3-10 existing content samples

**Technical Implementation:**
- Rich text markdown editor (WYSIWYG, not markdown)
- Auto-syncs to structured JSON on save
- Version history tracking via `lens_versions` table
- Each lens can have multiple versions, only one marked as current

---

## The 7-Step Storyboard Pipeline

```
Article → Lens → Format → Angles → Style → Storyboard → Content
```

### Step 1: Select Article
- Choose from trending news articles (24-hour filter, fallback to 9 most recent)
- Articles pre-populated from `news` table with virality scores

### Step 2: Select Lens
- Choose which House Lens to apply
- User can have multiple lenses for different content types

### Step 3: Select Format
- **Video**: 30s, 30-60s, 60-90s, 1-3min, Long-form (>3min)
- **Audio**: Short (<3min), Long (>3min), Podcast (2-host)
- **Text**: Tweet thread (8), Tweet thread (15), Short article, Long article
- **Graphic**: Single-page, Multi-slide carousel (5-7), Infographic

### Step 4: Generate Angles
- AI generates 3-5 content angles based on article + lens + format
- Each angle has: Title, Thesis, Angle Type badge, Risk level
- User selects one angle or regenerates

### Step 5: Select Style
- AI recommends top 3 of 9 narrative styles for selected angle
- Styles include: Hero Arc, Countdown, Myth Buster, etc.
- Shows fit score (e.g., "95% fit")

### Step 6: Review Storyboard
- Visual timeline format showing beats
- Narrative strategy summary
- Hook → Beats → Close-out structure
- Collapsible full details view

### Step 7: Generate Content
- Format-specific final output (ready for external tools)
- **8 Quick Refinement Presets**: More Dramatic, Add Humor, Simplify, More Data, Shorter, More Emotional, Add Edge, More Authoritative
- Guided regeneration with custom feedback
- Version history tracking
- Copy-to-clipboard for all outputs

---

## Content Output Formats

### Text Output
```typescript
{
  type: "tweet_thread" | "short_article" | "long_article"
  parts: [{ id: string, content: string, charCount: number }]
}
```

### Audio Output
```typescript
{
  type: "short" | "long" | "podcast_2host"
  script: [{
    speaker?: "HOST_A" | "HOST_B"
    text: string
    ssml: string  // SSML markup for TTS
  }]
}
```

### Graphic Output
```typescript
{
  type: "single" | "carousel" | "infographic"
  slides: [{
    slideNumber: number
    imagePrompt: string  // Ready for Midjourney/DALL-E
    textOverlays: [{
      text: string
      position: "top" | "center" | "bottom"
      style: "headline" | "subhead" | "body" | "stat"
    }]
  }]
}
```

### Video Output
```typescript
{
  type: "short" | "long"
  frames: [{
    frameNumber: number
    timestamp: string
    duration: string
    visual: string
    animation: string
    transition: string
    voiceover: { text: string, tone: string, ssml: string }
    music: string
    textOverlay?: string
  }]
}
```

---

## Technical Stack

### Frontend
- **Framework**: Vite.js + React 19
- **Styling**: TailwindCSS (via CDN)
- **UI Components**: Custom components
- **Icons**: SVG-based

### Backend
- **Database**: Supabase (PostgreSQL)
- **Auth**: Supabase Auth (email/password)
- **AI**: OpenRouter API (Claude Sonnet 4.5)
- **Hosting**: Local development (localhost:3000)

### Key Libraries
- React 19.2.3
- @google/genai (for Gemini API integration on landing page)
- TypeScript 5.8.2

---

## Database Schema Overview

### Core Tables
- **publishers**: User profiles (1:1 with auth.users)
- **lenses**: House Lens definitions
- **lens_versions**: Versioned lens content (markdown + JSON)
- **news**: Pre-existing news articles (external data source)
- **format_specs**: Output format specifications
- **runs**: Storyboard generation sessions
- **artifacts**: AI-generated outputs per run (angles, styles, storyboard)
- **content_outputs**: Final generated content with version history
- **prompt_versions**: AI prompt versioning (reserved for future)

### Security
- Row Level Security (RLS) enabled on all tables
- Users can only CRUD their own data
- All authenticated users can read `news` and `format_specs`

---

## Current Implementation Status

### ✅ Complete Features
- [x] Authentication system (signup, login, email confirmation)
- [x] House Lens system (create, edit, delete, version history)
- [x] Q&A Wizard lens creation
- [x] Seed from Samples lens creation
- [x] Article/News display system
- [x] 7-step storyboard creation wizard
- [x] All 7 steps functional (Article → Lens → Format → Angles → Style → Storyboard → Content)
- [x] Quick refinement presets (8 options)
- [x] History & revision system
- [x] Mobile-responsive design
- [x] Marketing landing page

### 🚧 Known Issues & Technical Debt
1. Multiple GoTrueClient warning (non-blocking)
2. OpenRouter v3 spec compatibility (using `structuredOutputs: false` workaround)
3. History page could benefit from pagination for 100+ runs
4. Large content outputs may cause scroll issues on mobile

### 📋 Pending Features (Backlog)

**P0 - Critical Path**
- Error handling improvements for AI failures
- Loading state improvements
- Mobile optimization polish

**P1 - High Priority**
- Direct AI service integration (Midjourney, ElevenLabs, Veo3)
- Content export (JSON, TXT, PDF downloads)
- Multi-format batch generation
- Virality prediction scoring

**P2 - Medium Priority**
- Prompt versioning activation
- Team collaboration / workspaces
- Analytics dashboard
- Performance feedback loop

**P3 - Future**
- Dark mode toggle
- Notification system
- Scheduling & auto-post
- White-label / API offerings

---

## Target Users

### Primary Persona: Content Editor (Maya)
- 32-year-old digital content editor at mid-size news publication
- Manages content across 4 platforms
- Produces 15-20 pieces daily
- Must maintain publication's established voice
- **Success metric**: Viral reach while maintaining quality standards

### Secondary Persona: Independent Creator (Alex)
- 28-year-old solo content creator (tech/finance)
- Building personal brand across YouTube, Twitter, Instagram
- Produces 5-10 pieces daily
- Authentic voice is key differentiator
- **Success metric**: Engagement growth and content velocity

---

## Product Vision & Roadmap

### Phase 1: Foundation (Current)
- Core storyboard pipeline ✅
- House Lens system ✅
- Manual export to external tools ✅

### Phase 2: Direct Generation
- One-click video generation (Veo3, Runway integration)
- One-click audio generation (ElevenLabs, Resemble integration)
- One-click image generation (Midjourney, DALL-E integration)

### Phase 3: Distribution
- Direct publishing to platforms (Twitter/X, TikTok, YouTube)
- Scheduling and calendar management
- A/B testing and optimization

### Phase 4: Intelligence
- Performance analytics and feedback loops
- Predictive virality scoring
- Automated content suggestions
- Lens optimization recommendations

### Phase 5: Enterprise
- Team collaboration and workflows
- Approval chains and governance
- White-label and API offerings
- Custom model training per publisher

---

## Guiding Principles

1. **Human-in-the-Loop**: AI assists, humans decide. Every step allows review and refinement.
2. **Quality Over Speed**: Fast is only valuable if quality is maintained.
3. **Voice is Sacred**: The House Lens is the soul of the publisher. Protect it.
4. **Format-Native Thinking**: A tweet is not a shortened blog post. Each format has its own grammar.
5. **Transparent AI**: Users should understand what the AI is doing and why. No black boxes.

---

## Key Routes

### Authentication
- `/auth/login` - Login page
- `/auth/sign-up` - Registration page
- `/auth/sign-up-success` - Email confirmation notice
- `/auth/error` - Auth error handling

### Core Application
- `/articles` - Article list view
- `/articles/[id]` - Article detail view
- `/lens` - Lens list view
- `/lens/new` - Choose creation method
- `/lens/wizard` - Q&A creation wizard
- `/lens/seed` - Sample-based creation
- `/lens/[id]` - Lens detail/edit view
- `/create` - Storyboard wizard (7 steps)
- `/history` - Run history list
- `/history/[id]` - Run detail view

---

## Environment Variables

### Required
```
SUPABASE_URL
NEXT_PUBLIC_SUPABASE_URL
SUPABASE_ANON_KEY
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
OPENROUTER_API_KEY
```

### Database (Auto-configured by Supabase)
```
POSTGRES_URL
POSTGRES_PRISMA_URL
POSTGRES_URL_NON_POOLING
POSTGRES_USER
POSTGRES_PASSWORD
POSTGRES_DATABASE
POSTGRES_HOST
```

---

## Success Metrics

### User Success
- Time from news discovery to published content < 15 minutes
- Content quality indistinguishable from human-only production
- Brand voice consistency score > 90%

### Platform Success
- Daily active usage per user
- Content pieces generated per session
- User retention and expansion

### Content Success
- Engagement rates vs. manually-created content
- Viral hit rate
- Audience growth attribution

---

## What We Are NOT

- A generic AI writing tool (ChatGPT, Jasper)
- A social media scheduler (Buffer, Hootsuite)
- A video editing platform (CapCut, Premiere)
- A news aggregator (Feedly, Google News)

## What We ARE

- The bridge between news and publish-ready multi-format content
- The guardian of brand voice at scale
- The accelerator for content teams, not the replacement

**Unique Value Proposition:**  
*"The only platform that transforms news into your content, in your voice, for any format."*

---

## Open Questions for Discussion

### Business Model
- Subscription tiers vs. usage-based pricing vs. freemium?
- Per-seat vs. per-organization pricing?
- API access and white-label pricing?

### Technical Direction
- Build vs. buy for generation capabilities?
- Real-time vs. batch processing for scale?
- On-premise options for enterprise?

### Market Positioning
- Vertical focus (news only) vs. horizontal (all content types)?
- SMB vs. Enterprise initial focus?
- Geographic market prioritization?
