# Publisher Lens - Product Requirements Document (PRD)

## Document Information

| Field | Value |
|-------|-------|
| Version | 1.0 |
| Last Updated | January 2026 |
| Status | Active Development |

---

## 1. Product Overview

Publisher Lens is a web application that enables publishers and content creators to transform verified news articles into publish-ready content across multiple formats, while maintaining their unique brand voice through the "House Lens" system.

---

## 2. Technical Stack

Need advise on this

---

## 3. Database Schema

### Tables

#### `publishers`
User profiles linked to Supabase Auth.
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Matches auth.users.id |
| display_name | text | User's display name |
| created_at | timestamptz | Account creation time |
| updated_at | timestamptz | Last update time |

#### `lenses`
Publisher voice/brand definitions.
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Unique lens identifier |
| publisher_id | uuid (FK) | Owner reference |
| name | text | Lens name |
| created_at | timestamptz | Creation time |

#### `lens_versions`
Versioned lens content for history tracking.
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Version identifier |
| lens_id | uuid (FK) | Parent lens |
| version_number | int | Sequential version |
| markdown_content | text | Rich text content |
| json_payload | jsonb | Structured lens data |
| is_current | boolean | Active version flag |
| created_at | timestamptz | Version creation time |

#### `news`
Pre-existing news articles (external data source).
| Column | Type | Description |
|--------|------|-------------|
| id | bigint (PK) | Auto-increment ID |
| news_id | uuid | Unique article identifier |
| title | text | Article headline |
| summary | text | Brief summary |
| deep_research_article | text | Full article content |
| category | text | Topic category |
| Geo region | text | Geographic region |
| trending_velocity | text | Virality indicator |
| sources | jsonb | Source references |
| date | timestamptz | Publication date |
| editor_approved | boolean | Editorial approval status |

#### `format_specs`
Output format specifications.
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Spec identifier |
| format | text | Category: video/audio/text/graphic |
| spec_name | text | Human-readable name |
| spec_details | jsonb | Format-specific parameters |
| is_active | boolean | Availability flag |

**Current Format Specs:**
- **Video**: 30-second, 30-60 second, 60-90 second, 1-3 minute, Long-form (>3 min)
- **Audio**: Short (<3 min), Long (>3 min), Podcast (2-host)
- **Text**: Tweet thread (8), Tweet thread (15), Short article, Long article
- **Graphic**: Single-page carousel, Multi-slide carousel (5-7), Infographic

#### `runs`
Storyboard generation sessions.
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Run identifier |
| publisher_id | uuid (FK) | Owner reference |
| news_id | uuid (FK) | Source article |
| lens_version_id | uuid (FK) | Applied lens version |
| format_spec_id | uuid (FK) | Output format |
| status | text | pending/generating/completed/failed |
| selected_angle_index | int | Chosen angle (0-indexed) |
| selected_style_index | int | Chosen narrative style |
| created_at | timestamptz | Run start time |
| completed_at | timestamptz | Run completion time |

#### `artifacts`
AI-generated outputs per run.
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Artifact identifier |
| run_id | uuid (FK) | Parent run |
| artifact_type | text | angles/styles/storyboard |
| content | jsonb | Generated content |
| prompt_version_id | uuid (FK) | Prompt used (optional) |
| created_at | timestamptz | Generation time |

#### `content_outputs`
Final generated content (Step 7).
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Output identifier |
| run_id | uuid (FK) | Parent run |
| format | text | video/audio/text/graphic |
| spec_name | text | Specific format spec |
| content | jsonb | Structured output |
| regeneration_feedback | text | User refinement input |
| version_number | int | Regeneration count |
| is_current | boolean | Active version flag |
| created_at | timestamptz | Generation time |

#### `prompt_versions`
AI prompt versioning (reserved for future use).
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Prompt identifier |
| prompt_name | text | Prompt category |
| template | text | Prompt template |
| version_number | int | Version counter |
| is_current | boolean | Active version flag |
| created_at | timestamptz | Creation time |

---

## 4. Feature Specifications

### 4.1 Authentication System

**Status**: Complete

#### Requirements
- [x] Email/password signup with confirmation
- [x] Email/password login
- [x] Session management via Supabase Auth
- [x] Protected routes via middleware
- [x] Auto-create publisher profile on signup (DB trigger)
- [x] Logout functionality
- [x] Redirect to /articles after login

#### Routes
- `/auth/login` - Login page
- `/auth/sign-up` - Registration page
- `/auth/sign-up-success` - Email confirmation notice
- `/auth/error` - Auth error handling

---

### 4.2 House Lens System

**Status**: Complete

#### Requirements
- [x] Create multiple lenses per publisher
- [x] Lens list view with grid layout
- [x] Delete lens with confirmation
- [x] Rename lens inline
- [x] Q&A Wizard creation method (6 themes)
- [x] Seed from Samples creation method (3-10 samples)
- [x] Rich text editor (WYSIWYG, not markdown)
- [x] Auto JSON sync on save
- [x] Version history preservation
- [x] View structured JSON representation

#### Q&A Wizard Themes
1. Identity & Mission
2. Audience Understanding
3. Voice & Tone
4. Content Approach
5. Values & Perspective
6. Differentiation

#### Lens JSON Structure
```typescript
{
  identity: {
    name: string
    tagline: string
    mission: string
    coreTopics: string[]
  }
  audience: {
    primary: string
    psychographics: string
    painPoints: string[]
    contentNeeds: string[]
  }
  voice: {
    tone: string[]
    personality: string
    languageStyle: string
    signaturePhrases: string[]
  }
  editorial: {
    perspectives: string[]
    approachToNews: string
    uniqueAngles: string[]
    avoidTopics: string[]
  }
  values: {
    coreBelief: string
    principles: string[]
    controversialStances: string[]
  }
  differentiation: {
    competitorGaps: string
    uniqueValue: string
    recognizableElements: string[]
  }
}
```

#### Routes
- `/lens` - Lens list view
- `/lens/new` - Choose creation method
- `/lens/wizard` - Q&A creation wizard
- `/lens/seed` - Sample-based creation
- `/lens/[id]` - Lens detail/edit view

---

### 4.3 Article/News System

**Status**: Complete

#### Requirements
- [x] Display news from `news` table
- [x] 24-hour filter with fallback to 9 most recent
- [x] Article card with title, summary, category, region, date
- [x] Word count badge for articles with content
- [x] Virality score display (High/Medium/Low)
- [x] Click-to-open full card behavior
- [x] Article detail view with tabs
- [x] "Context & Sources" tab (summary, sources list)
- [x] "Article Research" tab (full content)
- [x] DD-MMM-YYYY date format globally
- [x] Mobile-responsive card layout

#### Routes
- `/articles` - Article list view
- `/articles/[id]` - Article detail view

---

### 4.4 Storyboard Creation Pipeline

**Status**: Complete

#### 7-Step Wizard

**Step 1: Select Article**
- [x] Display selected article or "Select Article" CTA
- [x] Link to articles page for selection
- [x] X button to remove selection
- [x] Show article title and metadata

**Step 2: Select Lens**
- [x] Fetch all user lenses
- [x] Radio button selection
- [x] Show lens name and preview
- [x] Link to create lens if none exist

**Step 3: Select Format**
- [x] Four format categories (Video, Audio, Text, Graphic)
- [x] Dynamic spec options per format
- [x] Load specs from database
- [x] Show spec details (duration, slide count, etc.)

**Step 4: Generate Angles**
- [x] AI generates 3-5 content angles
- [x] Angle card displays: Title + Thesis + Tags
- [x] Tags show: Angle type badge, Risk level
- [x] Radio selection for angle choice
- [x] Regenerate option

**Step 5: Select Style**
- [x] 9 narrative styles available
- [x] AI recommends top 3 for selected angle
- [x] Style card with name, description, fit score
- [x] Radio selection for style choice

**Step 6: Generate Storyboard**
- [x] Visual Timeline format
- [x] Beats displayed as vertical timeline
- [x] Narrative strategy summary
- [x] Collapsible full storyboard details
- [x] Hook, beats, close-out structure

**Step 7: Generate Content**
- [x] Format-specific final output
- [x] Quick refinement presets (8 options)
- [x] Guided regeneration with feedback
- [x] Version history tracking
- [x] Copy-to-clipboard for all outputs

#### Content Output Formats

**Text Output**
```typescript
{
  type: "tweet_thread" | "short_article" | "long_article"
  parts: [{ id: string, content: string, charCount: number }]
}
```

**Audio Output**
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

**Graphic Output**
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

**Video Output**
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

#### Routes
- `/create` - Storyboard wizard

---

### 4.5 History & Revision System

**Status**: Complete

#### Requirements
- [x] List all past runs with status
- [x] Filter by status (all/pending/completed/failed)
- [x] Run card shows: article title, lens, format, date, status
- [x] Detail view with all inputs/outputs
- [x] Tabbed interface for angles, styles, storyboard
- [x] Revision modal for re-running with changes
- [x] Optimized query with joins (reduced from 5+ to 2 queries)
- [x] 50-record limit for performance

#### Routes
- `/history` - Run history list
- `/history/[id]` - Run detail view

---

### 4.6 Quick Refinement Presets

**Status**: Complete

8 preset refinement options for guided regeneration:
1. **More Dramatic** - Stronger emotional hooks and heightened stakes
2. **Add Humor** - Inject subtle wit while maintaining credibility
3. **Simplify** - Easier comprehension, shorter sentences
4. **More Data** - Include more statistics and numbers
5. **Shorter** - More concise, trim unnecessary words
6. **More Emotional** - Add human elements and relatable moments
7. **Add Edge** - More provocative or contrarian perspective
8. **More Authoritative** - Confident, definitive language

---

## 5. API Specifications

### Lens APIs

#### POST `/api/lens/generate-from-qa`
Generate lens from Q&A wizard answers.
- **Input**: `{ answers: Record<string, string> }`
- **Output**: `{ markdown: string, json: LensJson }`

#### POST `/api/lens/generate-from-samples`
Generate lens from content samples.
- **Input**: `{ samples: string[] }`
- **Output**: `{ markdown: string, json: LensJson }`

#### POST `/api/lens/parse-to-json`
Parse markdown lens to structured JSON.
- **Input**: `{ markdown: string }`
- **Output**: `{ json: LensJson }`

### Run APIs

#### POST `/api/runs`
Create new storyboard run.
- **Input**: `{ news_id, lens_version_id, format_spec_id }`
- **Output**: `{ id: string, status: string }`

#### POST `/api/runs/[id]/angles`
Generate content angles.
- **Input**: None (uses run context)
- **Output**: `{ angles: Angle[] }`

#### GET `/api/runs/[id]/angles`
Fetch existing angles.
- **Output**: `{ angles: Angle[] }`

#### POST `/api/runs/[id]/styles`
Generate style recommendations.
- **Input**: `{ selectedAngleIndex: number }`
- **Output**: `{ styles: Style[] }`

#### GET `/api/runs/[id]/styles`
Fetch existing styles.
- **Output**: `{ styles: Style[] }`

#### POST `/api/runs/[id]/storyboard`
Generate storyboard.
- **Input**: `{ selectedAngleIndex, selectedStyleIndex }`
- **Output**: `{ storyboard: Storyboard }`

#### GET `/api/runs/[id]/storyboard`
Fetch existing storyboard.
- **Output**: `{ storyboard: Storyboard }`

#### POST `/api/runs/[id]/content`
Generate final content.
- **Input**: `{ feedback?: string }` (optional for regeneration)
- **Output**: `{ content: ContentOutput, versionNumber: number }`

#### GET `/api/runs/[id]/content`
Fetch existing content output.
- **Output**: `{ content: ContentOutput, versions: ContentVersion[] }`

### Article APIs

#### POST `/api/articles/ingest`
Ingest article from URL (reserved for future use).
- **Input**: `{ url: string }`
- **Output**: `{ article_id: string }`

---

## 6. Security & Access Control

### Row Level Security (RLS)

All tables have RLS enabled with the following policies:

- **publishers**: Users can only CRUD their own profile
- **lenses**: Users can only CRUD their own lenses
- **lens_versions**: Users can only CRUD versions of their own lenses
- **runs**: Users can only CRUD their own runs
- **artifacts**: Users can only read/write artifacts for their own runs
- **content_outputs**: Users can only CRUD outputs for their own runs
- **format_specs**: All authenticated users can read
- **news**: All authenticated users can read
- **prompt_versions**: All authenticated users can read

### Authentication Flow
1. User signs up with email/password
2. Confirmation email sent
3. User confirms email
4. Redirect to login
5. Login creates session
6. Middleware validates session on protected routes
7. Session refreshed automatically

---

## 7. Pending Features (Backlog)

### P0 - Critical Path
- [ ] Error handling improvements for AI failures
- [ ] Loading state improvements across all pages
- [ ] Mobile optimization polish

### P1 - High Priority
- [ ] Direct AI service integration (Midjourney, ElevenLabs, Veo3)
- [ ] Content export (JSON, TXT, PDF downloads)
- [ ] Multi-format batch generation
- [ ] Virality prediction scoring

### P2 - Medium Priority
- [ ] Prompt versioning activation
- [ ] Team collaboration / workspaces
- [ ] Analytics dashboard
- [ ] Performance feedback loop

### P3 - Future
- [ ] Dark mode toggle
- [ ] Notification system
- [ ] Scheduling & auto-post
- [ ] White-label / API offerings

---

## 8. Known Issues & Technical Debt

1. **Multiple GoTrueClient Warning**: Supabase client occasionally creates multiple instances. Non-blocking but should be addressed.

2. **OpenRouter v3 Spec**: Some models not compatible with AI SDK 6. Currently using `structuredOutputs: false` workaround.

3. **History Page Performance**: Optimized but could benefit from pagination for users with 100+ runs.

4. **Content Output Viewer**: Large outputs may cause scroll issues on mobile.

---

## 9. Environment Variables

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

### Development
```
NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL
```
