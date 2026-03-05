# A47 Media Workbench - Technical Architecture

**Last Updated: March 5, 2026**

## Overview

A47 Media Workbench is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content (video, audio, text, graphic) while maintaining authentic brand voice through the "House Lens" system.

**Core Philosophy**: Human-in-the-loop AI assistance where AI augments creativity, humans maintain control, and brand voice is sacred.

---

## System Architecture

```mermaid
graph TB
    subgraph "Frontend Layer"
        UI[Next.js 14 App Router]
        Wizard[Content Wizard<br/>6-Step Flow]
        Dashboard[Dashboard UI]
        Templates[Template Manager]
    end

    subgraph "API Layer"
        RunsAPI[Runs API<br/>Content Generation]
        LensAPI[Lens API<br/>Brand Voice]
        SearchAPI[Search API<br/>Web Search]
        FigmaAPI[Figma API Proxy]
        WebhookAPI[Webhook Handler]
    end

    subgraph "AI Services"
        OpenRouter[OpenRouter<br/>Claude Sonnet 4.5]
        Grok[Grok 4.1 Fast<br/>:online mode]
        Gemini[Gemini API<br/>Infographics]
    end

    subgraph "External Services"
        Supabase[(Supabase PostgreSQL<br/>Auth + Storage)]
        n8n[n8n Automation<br/>Image Generation]
        FigmaBackend[Figma Backend<br/>Template Engine]
    end

    subgraph "Storage"
        DB[(PostgreSQL DB)]
        Buckets[Storage Buckets<br/>avatars, figma_templates, A47]
    end

    UI --> Wizard
    UI --> Dashboard
    UI --> Templates

    Wizard --> RunsAPI
    Wizard --> SearchAPI
    Dashboard --> LensAPI
    Templates --> FigmaAPI

    RunsAPI --> OpenRouter
    LensAPI --> OpenRouter
    SearchAPI --> Grok
    FigmaAPI --> FigmaBackend

    RunsAPI --> WebhookAPI
    WebhookAPI --> n8n
    n8n --> Buckets

    RunsAPI --> DB
    LensAPI --> DB
    SearchAPI --> DB
    FigmaAPI --> DB

    Supabase --> DB
    Supabase --> Buckets

    FigmaBackend --> Buckets
```

---

## Content Generation Flow (6-Step Wizard)

```mermaid
sequenceDiagram
    actor User
    participant UI as Content Wizard
    participant API as Runs API
    participant AI as OpenRouter<br/>(Claude)
    participant DB as Supabase DB
    participant n8n as n8n Webhook
    participant Storage as Supabase Storage

    Note over User,Storage: Step 1: Select Article
    User->>UI: Select from A47 feed OR Search Web
    alt Web Search
        UI->>API: Keyword search (Grok :online)
        API->>AI: Live web search
        AI-->>API: Search results
        API->>API: URL verification
        API->>API: Deep research + summarize
        API->>DB: INSERT into news (source_type='user_search')
    end

    Note over User,Storage: Step 2-3: Select Lens & Format
    User->>UI: Choose House Lens & Format
    UI->>DB: Fetch lens JSON + format specs

    Note over User,Storage: Step 4: Generate Angles
    User->>UI: Generate content angles
    UI->>API: POST /api/runs/{id}/angles
    API->>DB: CREATE run, INSERT artifact (type='angles')
    API->>AI: GENERATE_ANGLES prompt
    AI-->>API: 4-6 angles (JSON)
    API->>DB: UPDATE artifact content
    API-->>UI: Return angles
    User->>UI: Select preferred angle

    Note over User,Storage: Step 5: Review Storyboard
    User->>UI: Generate storyboard
    UI->>API: POST /api/runs/{id}/storyboard
    API->>AI: GENERATE_STORYBOARD prompt
    AI-->>API: Format-specific outline (JSON)
    API->>DB: INSERT artifact (type='storyboard')
    API-->>UI: Return storyboard
    User->>UI: Edit inline (optional)
    UI->>DB: UPDATE artifact

    Note over User,Storage: Step 6: Generate Content
    User->>UI: Generate final content
    UI->>API: POST /api/runs/{id}/content

    alt Text/Audio/Video
        API->>AI: GENERATE_CONTENT prompt
        AI-->>API: Final content (JSON)
        API->>DB: INSERT content_outputs
    else Graphic (Carousel)
        API->>DB: Query templates (selection_criteria)
        API->>AI: GENERATE_CAROUSEL_STRUCTURE
        AI-->>API: Matched template + structure
        API->>AI: GENERATE_CAROUSEL_COPY
        AI-->>API: Carousel copy (JSON)
        API->>DB: INSERT content_outputs (carousel_structure + carousel_copy)
        API->>n8n: Fire-and-forget webhook (run_id, carousel data)
        n8n->>n8n: Generate images
        n8n->>Storage: Upload to A47/Graphic/{run_id}-*
        Storage->>DB: Trigger: on_graphic_image_upload
        DB->>DB: UPDATE content_outputs.generated_image_urls
        UI->>API: Poll /api/runs/{id}/content/images
        API->>DB: SELECT generated_image_urls
        API-->>UI: Progressive image URLs
    end

    Note over User,Storage: Content Refinement (Optional)
    User->>UI: Refine (Shorter/Longer/Casual/etc)
    UI->>API: POST /api/runs/{id}/content/refine
    API->>AI: Refinement prompt
    AI-->>API: Refined content
    API->>DB: INSERT new version (version_number++)
    API-->>UI: Updated content
```

---

## Database Schema

```mermaid
erDiagram
    publishers ||--o{ lenses : "owns"
    publishers ||--o{ brand_kits : "owns"
    publishers ||--o{ automations : "owns"
    publishers ||--o{ notifications : "receives"
    publishers ||--o{ runs : "creates"
    publishers ||--o{ user_templates : "owns"
    publishers ||--o{ news : "searches (user_search)"

    lenses ||--o{ lens_versions : "versioned"
    lenses ||--o{ runs : "applies_to"

    news ||--o{ runs : "source_for"

    format_specs ||--o{ runs : "defines_format"
    format_specs ||--o{ automations : "used_in"

    runs ||--o{ artifacts : "generates"
    runs ||--o{ content_outputs : "produces"

    templates ||--o{ content_outputs : "structures (carousel)"

    publishers {
        uuid id PK
        uuid user_id FK
        text name
        text bio
        timestamptz created_at
    }

    lenses {
        uuid id PK
        uuid publisher_id FK
        text name
        timestamptz created_at
    }

    lens_versions {
        uuid id PK
        uuid lens_id FK
        int version_number
        jsonb json_payload "6 sections"
        boolean is_current
        boolean is_definitive
        timestamptz created_at
    }

    news {
        uuid id PK
        int news_id UK "editorial=sequential, user_search=epoch+random"
        text title
        text summary
        text content
        text category
        text region
        text source_url
        int virality_score
        text image_scrape_url
        text source_type "editorial | user_search"
        uuid publisher_id FK "NULL for editorial"
        text search_keyword "for user_search"
        text original_url "for user_search"
        timestamptz created_at
    }

    format_specs {
        uuid id PK
        text name
        text category "video | audio | text | graphic"
        jsonb specs
        timestamptz created_at
    }

    runs {
        uuid id PK
        uuid publisher_id FK
        int news_id FK
        uuid lens_id FK
        uuid format_spec_id FK
        text status "draft | in_progress | completed | failed"
        timestamptz created_at
    }

    artifacts {
        uuid id PK
        uuid run_id FK
        text artifact_type "angles | storyboard | styles (legacy)"
        jsonb content
        int version_number
        boolean is_active
        timestamptz superseded_at
        timestamptz created_at
    }

    content_outputs {
        uuid id PK
        uuid run_id FK
        jsonb content "text/audio/video"
        jsonb carousel_structure "graphic carousel"
        jsonb carousel_copy "graphic carousel"
        text[] generated_image_urls "from n8n"
        text infographic_image
        int version_number
        boolean is_current
        timestamptz created_at
    }

    templates {
        uuid id PK
        text name
        text category
        boolean requires_image
        text status "WORKING | PARTIAL | SKIPPED"
        text usage_notes
        jsonb text_limits "max_characters per field"
        jsonb input_fields
        jsonb selection_criteria "matching logic"
        text figma_node_id
        jsonb layout_config
        jsonb layer_config
    }

    brand_kits {
        uuid id PK
        uuid publisher_id FK
        jsonb colors
        jsonb templates
        text guidelines
        text avatar_url
        timestamptz created_at
    }

    automations {
        uuid id PK
        uuid publisher_id FK
        text name
        text status "active | paused"
        text schedule_type "daily | weekly | custom"
        time schedule_time
        jsonb selection_criteria
        uuid format_spec_id FK
        timestamptz created_at
    }

    notifications {
        uuid id PK
        uuid publisher_id FK
        text type
        text title
        text message
        jsonb preview_data
        boolean is_read
        uuid related_run_id FK
        uuid related_automation_id FK
        timestamptz created_at
    }

    user_templates {
        uuid id PK
        uuid publisher_id FK
        text figma_template_id
        text name
        text preview_url
        text storage_bucket "figma_templates"
        timestamptz created_at
    }
```

---

## House Lens System

The House Lens is the core brand voice filter that transforms generic news into brand-specific content.

### Architecture

```mermaid
graph LR
    subgraph "Lens Creation"
        QA[Q&A Wizard<br/>15 questions]
        Samples[Sample Content<br/>3-5 examples]
        Manual[Manual Entry<br/>6 sections]
    end

    subgraph "Lens Storage"
        LensTable[(lenses table)]
        VersionTable[(lens_versions table)]
    end

    subgraph "JSON Payload Structure"
        BrandVoice[1. Brand Voice &<br/>Personality]
        Audience[2. Target Audience]
        Topics[3. Topics Covered]
        Tone[4. Tone & Style]
        Perspective[5. Editorial<br/>Perspective]
        Goals[6. Content Goals]
    end

    subgraph "Usage in Content Gen"
        AnglesPrompt[Angles Generation]
        StoryboardPrompt[Storyboard Gen]
        ContentPrompt[Content Gen]
    end

    QA --> LensTable
    Samples --> LensTable
    Manual --> LensTable

    LensTable --> VersionTable

    VersionTable --> BrandVoice
    VersionTable --> Audience
    VersionTable --> Topics
    VersionTable --> Tone
    VersionTable --> Perspective
    VersionTable --> Goals

    BrandVoice --> AnglesPrompt
    Audience --> AnglesPrompt
    Topics --> AnglesPrompt
    Tone --> StoryboardPrompt
    Perspective --> StoryboardPrompt
    Goals --> ContentPrompt
```

### 6 Fixed Sections

1. **Brand Voice & Personality** - Who they are, credentials, values, communication style
2. **Target Audience** - Demographics, psychographics, pain points, needs
3. **Topics Covered** - Themes, subjects, industries, areas of focus
4. **Tone & Style** - Writing tone, formality, vocabulary, stylistic preferences
5. **Editorial Perspective** - Unique angle, stance on issues, worldview
6. **Content Goals** - What content should achieve, how readers should think/feel/act

### Storage & Versioning

- All lens data stored in `json_payload` column (JSON-first architecture)
- Bidirectional markdown ↔ JSON conversion for AI compatibility
- Version tracking with `is_definitive` flag
- Iterative workflow: draft → test → refine → definitive

---

## AI Integration Patterns

```mermaid
graph TB
    subgraph "Primary AI (OpenRouter)"
        Claude[Claude Sonnet 4.5<br/>Default Model]
        ClaudeUse[Angles, Storyboards,<br/>Content, Refinement,<br/>Lens Generation]
    end

    subgraph "Search AI (Grok)"
        GrokOnline[Grok 4.1 Fast<br/>:online mode]
        GrokUse[Live Web Search<br/>X/Twitter Search]
        DeepResearch[Deep Research<br/>Multi-turn]
        Summarize[Summarization]
    end

    subgraph "Infographic AI (Gemini)"
        GeminiPro[Gemini 3 Pro<br/>Image Preview]
        GeminiUse[Image Generation<br/>Text Overlays]
    end

    subgraph "Prompt Architecture"
        System[System Prompt<br/>Role & Rules]
        User[User Prompt<br/>Context + Task]
        Response[JSON Response<br/>with parseAIResponse()]
    end

    Claude --> ClaudeUse
    GrokOnline --> GrokUse
    GrokOnline --> DeepResearch
    Claude --> Summarize
    GeminiPro --> GeminiUse

    ClaudeUse --> System
    GrokUse --> System
    System --> User
    User --> Response
```

### Model Selection

| Use Case | Model | Key Features |
|----------|-------|-------------|
| Primary Content Gen | Claude Sonnet 4.5 via OpenRouter | High-quality text, JSON output, context understanding |
| Keyword Search | Grok 4.1 Fast `:online` | Live web search, X/Twitter integration, real-time data |
| Deep Research | Grok 4.1 Fast | Multi-turn conversation, detailed analysis |
| Summarization | Claude Sonnet 4.5 | Quality synthesis, editorial voice |
| Infographics | Gemini 3 Pro Image Preview | Image generation, text overlays |
| TTS (stock) | Qwen3-TTS-Instruct-Flash | DashScope audio synthesis with delivery instructions |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 | Voice Design for Ali/Aisha (personality baked in) |
| TTS (ElevenLabs) | eleven_multilingual_v2 | ElevenLabs API, 2000 char chunks |
| I2V (presenter) | BytePlus OmniHuman 1.5 | Audio-driven talking head, lip-sync + gestures |
| B-roll scoring | Claude Haiku | Vision scoring of clip candidates |
| Visual orchestrator | Claude Sonnet 4.5 | Narrative-aware B-roll query generation |

### Prompt Organization

```
/src/lib/ai/
├── index.ts                  # Barrel exports
├── openrouter.ts            # callOpenRouter(), parseAIResponse()
├── wizard-prompts.ts        # GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT
├── carousel-prompts.ts      # GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY
├── infographic-prompts.ts   # GENERATE_INFOGRAPHIC_PROMPT
├── lens-prompts.ts          # SAMPLE_EXTRACTION_PROMPT, QA_GENERATION_PROMPT
├── search-prompts.ts        # SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM
└── text-prompts.ts          # GENERATE_BLOG_POST_LONG/SHORT, GENERATE_LINKEDIN_POST, GENERATE_NEWSLETTER, GENERATE_TWEET_THREAD
```

---

## Keyword Search Flow

```mermaid
sequenceDiagram
    actor User
    participant UI as Search Panel
    participant API as Search API
    participant Grok as Grok :online
    participant Scraper as Web Scraper
    participant Claude as Claude Sonnet 4.5
    participant DB as Supabase DB

    User->>UI: Enter keyword
    UI->>API: POST /api/search/keyword

    Note over API,Grok: Phase 1: Live Search
    API->>Grok: Search with :online mode
    Grok->>Grok: Web + X/Twitter search
    Grok-->>API: 10-15 results with URLs

    Note over API: Phase 2: URL Verification
    API->>API: Parallel HEAD requests (5s timeout)
    API->>API: Filter out fabricated URLs
    API-->>UI: Verified search results

    Note over User,DB: User Selects Articles
    User->>UI: Check articles (1-5)
    UI->>API: POST /api/search/process

    loop For each selected article
        Note over API,Scraper: Phase 3: Scrape
        API->>Scraper: Beautiful Soup scrape
        Scraper-->>API: Hero image URL

        Note over API,Grok: Phase 4: Deep Research
        API->>Grok: Multi-turn deep research
        Grok-->>API: Detailed findings

        Note over API,Claude: Phase 5: Summarize
        API->>Claude: SUMMARY_AGENT_SYSTEM prompt
        Claude-->>API: Executive summary + full article

        Note over API,DB: Phase 6: Store
        API->>DB: INSERT into news<br/>(source_type='user_search'<br/>publisher_id=user.id<br/>news_id=epoch+random)
    end

    API-->>UI: Processing complete
    UI->>UI: Articles appear in wizard
```

### Key Features

- **Live Search**: Grok `:online` mode for real-time web + X/Twitter results
- **URL Verification**: Parallel HEAD requests filter out AI-fabricated URLs
- **Hero Image Scraping**: Beautiful Soup for visual content
- **Deep Research**: Multi-turn Grok conversation for comprehensive analysis
- **Smart IDs**: Epoch seconds + random offset (avoids n8n collision)
- **Privacy**: User-owned articles with RLS via `publisher_id`

---

## Figma Integration Architecture

```mermaid
graph TB
    subgraph "Figma Design Tool"
        Designer[Designer in Figma]
        Plugin[A47 Community Plugin]
        FigmaJSON[Template JSON Export]
    end

    subgraph "A47 Platform"
        Upload[Template Upload UI]
        TemplateEditor[Layer Mapping Editor]
        RenderPreview[Render Preview]
    end

    subgraph "Figma Backend (72.62.254.27:8200)"
        Convert[/api/a47/convert<br/>Parse template]
        Render[/api/a47/render<br/>Generate image]
        CRUD[/api/a47/templates/*<br/>Manage templates]
    end

    subgraph "Storage Layer"
        A47Bucket[Supabase Storage<br/>figma_templates bucket]
        UserFolder[User-specific folders<br/>{publisher_id}/{template_id}/]
    end

    subgraph "Database"
        UserTemplates[(user_templates table)]
        Templates[(templates table)]
    end

    Designer --> Plugin
    Plugin --> FigmaJSON
    FigmaJSON --> Upload

    Upload --> Convert
    Convert --> A47Bucket
    Convert --> UserTemplates

    Upload --> TemplateEditor
    TemplateEditor --> CRUD
    CRUD --> A47Bucket
    CRUD --> UserTemplates

    TemplateEditor --> RenderPreview
    RenderPreview --> Render
    Render --> A47Bucket

    UserTemplates --> UserFolder
    Templates --> UserFolder
```

### Template Flow

1. **Design Phase**: Designer creates template in Figma
2. **Export Phase**: Run A47 Community Plugin → export JSON
3. **Upload Phase**: Upload JSON to A47 platform
4. **Convert Phase**: Backend parses Figma structure → stores assets in Supabase
5. **Mapping Phase**: User maps text layers to content fields
6. **Test Phase**: Generate preview render with sample data
7. **Production Phase**: Template available for content generation

### Storage Structure

```
figma_templates/
└── {publisher_id}/
    └── {template_id}/
        ├── template.json         # Figma structure
        ├── images/
        │   ├── layer1.png
        │   └── layer2.png
        └── previews/
            └── preview.png
```

---

## n8n Image Generation Flow

```mermaid
sequenceDiagram
    participant UI as Step 7 UI
    participant API as Webhook Proxy
    participant n8n as n8n Automation
    participant AI as Image Gen AI
    participant Storage as Supabase Storage
    participant DB as PostgreSQL
    participant Trigger as DB Trigger

    Note over UI,Trigger: Fire-and-Forget Pattern

    UI->>API: POST /api/webhook/n8n-images<br/>{run_id, carousel_data}
    API->>n8n: Fire webhook (no wait)
    API-->>UI: 200 OK immediately

    Note over UI: UI starts polling

    par n8n Processing
        n8n->>n8n: Parse carousel_data
        loop For each carousel slide
            n8n->>AI: Generate image
            AI-->>n8n: Image bytes
            n8n->>Storage: Upload to A47/Graphic/{run_id}-slide-{N}.png
            Storage->>Trigger: INSERT event on storage.objects
            Trigger->>DB: UPDATE content_outputs.generated_image_urls<br/>Re-aggregate ALL images for run_id
        end
    and UI Polling
        loop Every 3 seconds
            UI->>API: GET /api/runs/{id}/content/images
            API->>DB: SELECT generated_image_urls
            DB-->>API: Current image URLs
            API-->>UI: Image URLs array
            UI->>UI: Show "X of Y" progress

            alt All images present
                UI->>UI: Display all images, stop polling
            else Partial images
                UI->>UI: Continue polling (skip re-trigger)
            else Zero images after 30s
                UI->>UI: Show "Check Again" button
            end
        end
    end

    Note over UI,Trigger: Smart Retrigger Logic
    UI->>API: Click "Check Again" (only if zero images)
    API->>n8n: Retrigger webhook
```

### Progressive Loading Strategy

| Scenario | Generated Images | UI Behavior |
|----------|------------------|-------------|
| All present | 5 of 5 | Display all, stop polling ✅ |
| Partial | 2 of 5 | Continue polling, show progress 🔄 |
| Zero (< 30s) | 0 of 5 | Continue polling ⏳ |
| Zero (> 30s) | 0 of 5 | Show "Check Again" button 🔴 |

### Database Trigger

```sql
-- Auto-populate generated_image_urls on image upload
CREATE OR REPLACE FUNCTION on_graphic_image_upload()
RETURNS TRIGGER AS $$
BEGIN
  -- Extract run_id from path: A47/Graphic/{run_id}-slide-1.png
  -- Re-aggregate ALL images for that run_id (ordered by created_at ASC)
  -- UPDATE content_outputs.generated_image_urls
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

---

## Tech Stack Details

### Frontend

| Technology | Version | Purpose |
|------------|---------|---------|
| Next.js | 14.2.35 | App Router, SSR, API routes |
| React | 18.3.1 | UI components, client state |
| TypeScript | 5.3.3 | Type safety |
| TailwindCSS | 3.4.1 | Utility-first styling |
| Zustand | 4.5.0 | Client state management |
| React Query | 5.17.19 | Server state, caching |
| @headlessui/react | 1.7.18 | Accessible UI primitives |
| react-markdown | 10.1.0 | Markdown rendering |
| date-fns | 3.3.1 | Date utilities |

### Backend

| Service | Technology | Purpose |
|---------|-----------|---------|
| Database | Supabase PostgreSQL | Primary data store |
| Auth | Supabase Auth | Email/password auth |
| Storage | Supabase Storage | File storage (avatars, templates, images) |
| AI (Primary) | OpenRouter + Claude Sonnet 4.5 | Content generation |
| AI (Search) | Grok 4.1 Fast `:online` | Web search |
| AI (Infographic) | Gemini API | Image generation |
| Automation | n8n | Graphic generation |
| Figma Backend | Custom Python service | Template rendering |

### Design System (Redesigned Feb 2026)

- **Brand Colors**: Red (#FF3C51) + Navy (#12122E), mapped to shadcn semantic tokens
- **Fonts**: Saira Semi Condensed (headings, 500/600/700) + Montserrat (body, 400/500/600)
- **Components**: shadcn/ui (Button, Input, Tabs, Separator, Accordion, Badge, Switch, Label)
- **Color tokens**: `bg-primary`, `text-primary`, `bg-secondary`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-card`, `border`
- **Sidebar**: Navy with `--sidebar-*` CSS tokens, collapsible icon-only mode, 8 nav items + Help

---

## Security Architecture

```mermaid
graph TB
    subgraph "Authentication Layer"
        SupabaseAuth[Supabase Auth]
        JWT[JWT Tokens]
        Session[Session Management]
    end

    subgraph "Authorization Layer (RLS)"
        PublisherRLS[Publishers:<br/>self-owned rows only]
        LensRLS[Lenses:<br/>owner CRUD]
        RunsRLS[Runs:<br/>owner CRUD]
        NewsRLS[News:<br/>editorial=all, user_search=owner]
        TemplateRLS[User Templates:<br/>owner CRUD]
    end

    subgraph "Service Role Bypass"
        ServiceClient[createServiceClient()]
        SearchInsert[Search Article Insert]
        TriggerFunc[DB Trigger Functions]
    end

    subgraph "API Layer"
        Middleware[Next.js Middleware]
        RouteAuth[Route-level Auth Checks]
    end

    SupabaseAuth --> JWT
    JWT --> Session
    Session --> Middleware

    Middleware --> RouteAuth
    RouteAuth --> PublisherRLS
    RouteAuth --> LensRLS
    RouteAuth --> RunsRLS
    RouteAuth --> NewsRLS
    RouteAuth --> TemplateRLS

    ServiceClient --> SearchInsert
    ServiceClient --> TriggerFunc
```

### RLS Policies

| Table | SELECT | INSERT | UPDATE | DELETE |
|-------|--------|--------|--------|--------|
| `publishers` | Self only | Self only | Self only | Self only |
| `lenses` | Self only | Self only | Self only | Self only |
| `news` | Editorial=all, user_search=self | Self only | Self only | Self only |
| `runs` | Self only | Self only | Self only | Self only |
| `artifacts` | Via run owner | Via run owner | Via run owner | Via run owner |
| `content_outputs` | Via run owner | Via run owner | Via run owner | Via run owner |
| `format_specs` | All | None | None | None |
| `templates` | All | None | None | None |
| `user_templates` | Self only | Self only | Self only | Self only |
| `brand_kits` | Self only | Self only | Self only | Self only |
| `automations` | Self only | Self only | Self only | Self only |

### Service Role Usage

`createServiceClient()` bypasses RLS for:
- **Keyword search**: Insert user-searched articles into `news` table
- **DB Triggers**: Auto-populate `generated_image_urls` from storage events
- **Admin operations**: Internal data migrations (rare)

---

## File Structure

```
/src
├── app/
│   ├── api/
│   │   ├── runs/[id]/                # Content generation
│   │   │   ├── angles/route.ts
│   │   │   ├── storyboard/route.ts
│   │   │   └── content/
│   │   │       ├── route.ts          # Main content gen (carousel/infographic/video/text/audio)
│   │   │       ├── refine/route.ts   # Content refinement (6 presets)
│   │   │       └── images/route.ts
│   │   ├── lens/                     # Lens CRUD + generation
│   │   ├── search/
│   │   │   ├── keyword/route.ts     # Grok live search + URL verification
│   │   │   └── process/route.ts     # Scrape + deep research + summarize + INSERT
│   │   ├── carousel/
│   │   │   ├── upload-image/route.ts    # User image upload
│   │   │   └── [runId]/
│   │   │       ├── render-slide/route.ts  # Per-slide ComfyUI re-render
│   │   │       └── save-overrides/route.ts # Save carousel edits
│   │   ├── figma/                    # Figma proxy (to VPS :8200)
│   │   ├── webhook/
│   │   │   ├── n8n-images/route.ts  # n8n image generation proxy
│   │   │   └── n8n-callback/route.ts # n8n callback (imageUrls + sourceImageUrls)
│   │   ├── automations/[id]/
│   │   │   ├── run/route.ts         # Manual "Run Now"
│   │   │   └── toggle/route.ts      # Enable/disable
│   │   ├── saved-articles/           # Save/unsave articles
│   │   ├── help/chat/route.ts       # FAQ chatbot
│   │   └── video-generation/         # HeyGen video script
│   ├── dashboard/
│   │   ├── page.tsx                 # Dashboard home
│   │   ├── create/page.tsx          # Content wizard
│   │   ├── library/page.tsx         # Articles + History
│   │   ├── lens/                    # Lens management
│   │   ├── templates/               # Template management
│   │   ├── automations/             # Automations (wizard + list)
│   │   ├── articles/[id]/page.tsx   # Article detail
│   │   ├── settings/page.tsx
│   │   └── help/page.tsx
│   ├── auth/
│   └── page.tsx                     # Landing page
├── components/
│   ├── wizard/                      # Content wizard (6 steps, 40/60 split layout)
│   │   ├── ContentWizard.tsx       # Main orchestrator
│   │   ├── Step1SelectArticle.tsx  # Two-tile: Browse A47 + Search Web
│   │   ├── Step2SelectLens.tsx
│   │   ├── Step3SelectFormat.tsx
│   │   ├── Step4GenerateAngles.tsx
│   │   ├── Step6ReviewStoryboard.tsx  # TOC left, section detail right
│   │   ├── Step7GenerateContent.tsx   # Controls left, ContentOutputView right
│   │   ├── right-panels/            # RecipeCard, AngleDetailView, StoryboardSectionView, ContentOutputView
│   │   ├── KeywordSearchPanel.tsx
│   │   └── SearchResultCard.tsx
│   ├── carousel-editor/             # Live text rendering editor
│   │   ├── CarouselEditor.tsx       # Main orchestrator
│   │   ├── PropertiesPanel.tsx      # Text fields + image selector + re-render
│   │   └── KonvaCanvas.tsx          # Konva-based canvas (baked + live text)
│   ├── carousel/SeedreamImageField.tsx  # 3-tab image selector
│   ├── automations/ScheduleAutomationWizard.tsx  # 5-step wizard
│   ├── articles/ArticleDetailClient.tsx  # AI-extracted article sections
│   ├── help/FAQChatWidget.tsx       # Floating FAQ chatbot
│   ├── dashboard/OnboardingChecklist.tsx
│   └── ui/                          # shadcn/ui components
├── lib/
│   ├── ai/                          # All prompts + callOpenRouter()
│   │   ├── index.ts                # Barrel exports
│   │   ├── openrouter.ts           # callOpenRouter, parseAIResponse
│   │   ├── wizard-prompts.ts       # GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT
│   │   ├── carousel-prompts.ts     # GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY
│   │   ├── audio-prompts.ts        # GENERATE_SHORT_AUDIO
│   │   ├── video-storyboard-prompt.ts  # buildVideoStoryboardPrompt()
│   │   ├── search-prompts.ts       # SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM
│   │   ├── lens-prompts.ts, infographic-prompts.ts, help-prompts.ts, article-prompts.ts
│   │   └── text-prompts.ts         # Blog, LinkedIn, Newsletter, Tweet Thread
│   ├── supabase/
│   │   ├── client.ts               # Browser client
│   │   └── server.ts               # Server client + createServiceClient()
│   ├── templates/
│   │   ├── getTemplatesForCarousel.ts   # Runtime DB query with selection_criteria
│   │   ├── formatTemplatesForPrompt.ts  # Format for AI prompt
│   │   ├── enforceTextLimits.ts         # Server-side text limit enforcement
│   │   └── template-layers.ts           # Konva layer definitions
│   ├── automation/
│   │   ├── executor.ts             # executeAutomation(), createNotification()
│   │   ├── pipeline.ts             # generateAngles/Storyboard/Content/Audio ForRun
│   │   ├── article-selector.ts     # selectArticle() based on criteria
│   │   ├── angle-selector.ts       # selectBestAngle() via House Lens
│   │   └── scheduler.ts            # getDueAutomations()
│   ├── figma/                       # Types, API, template-storage, content-mapper
│   └── utils/
└── types/
    ├── database.ts, brand-kit.ts, text-content.ts, lens.ts, index.ts
```

### Video Pipeline (VPS Worker)

See [VIDEO-PIPELINE.md](./VIDEO-PIPELINE.md) for complete reference.

### Carousel Rendering

See [CAROUSEL.md](./CAROUSEL.md) for complete reference.

---

## Integration Endpoints

### External Services

| Service | Endpoint | Purpose |
|---------|----------|---------|
| Supabase | `cfsktcwxalknmohpuocg.supabase.co` | Database + Auth + Storage |
| OpenRouter | `openrouter.ai/api/v1/chat/completions` | Claude API |
| Figma Backend | `http://72.62.254.27:8200` | Template engine |
| n8n Webhook | `n8n.srv1078519.hstgr.cloud/webhook/...` | Graphic generation |
| Image Scraper | `http://72.60.237.157:5002/scrape-images` | Beautiful Soup scraper |

### Storage Buckets

| Bucket | Path Structure | RLS | Max Size |
|--------|---------------|-----|----------|
| `avatars` | `{user_id}/avatar.{ext}` | User-owned | 10MB |
| `figma_templates` | `{publisher_id}/{template_id}/...` | User-owned | 50MB |
| `A47` | `Graphic/{run_id}-slide-{N}.png` | Public read | 10MB/file |

---

## Environment Variables

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=[configured]
SUPABASE_SERVICE_ROLE_KEY=[configured]

# AI Services
OPENROUTER_API_KEY=[configured]                    # Claude + Grok
NEXT_PUBLIC_GEMINI_API_KEY=[configured]           # Infographics

# n8n Automation
N8N_GRAPHIC_WEBHOOK_URL=[configured]              # Image generation
N8N_CALLBACK_SECRET=[configured]                  # Webhook auth

# Figma Integration
FIGMA_API_URL=http://72.62.254.27:8200           # Template backend

# App Config
NEXT_PUBLIC_SITE_URL=https://a47.app             # Production URL
```

---

## Development Workflow

### Local Development

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Start local Supabase (optional)
npx supabase start

# Build for production
npm run build

# Type check
npm run type-check
```

### Content Creation Flow

1. **Dashboard** → Click "Create Content"
2. **Step 1** → Select article (browse A47 feed OR search web)
3. **Step 2** → Select House Lens (brand voice filter)
4. **Step 3** → Select Format (video/audio/text/graphic)
5. **Step 4** → AI generates 4-6 angles → select one
6. **Step 5** → Review storyboard → inline edit if needed
7. **Step 6** → Generate content → refine if needed → download

### Keyword Search Flow

1. Enter keyword (e.g., "renewable energy")
2. Grok live search (web + X/Twitter)
3. URL verification (filter fakes)
4. Select 1-5 articles
5. Processing: scrape → deep research → summarize
6. Articles appear in wizard (Step 1)

---

## Performance Considerations

### Frontend Optimizations

- **Code Splitting**: Next.js automatic route-based splitting
- **Image Optimization**: Next.js Image component with lazy loading
- **Caching**: React Query for server state with stale-while-revalidate
- **Progressive Enhancement**: Core functionality works without JS

### Backend Optimizations

- **Connection Pooling**: Supabase connection management
- **Database Indexes**: On `publisher_id`, `news_id`, `run_id`, `artifact_type`
- **RLS Performance**: Indexed foreign keys for fast policy evaluation
- **AI Rate Limiting**: Retry logic with exponential backoff

### AI Cost Management

| Operation | Model | Tokens (avg) | Cost per Run |
|-----------|-------|--------------|--------------|
| Angles | Claude Sonnet 4.5 | ~2K | $0.02 |
| Storyboard | Claude Sonnet 4.5 | ~3K | $0.03 |
| Content | Claude Sonnet 4.5 | ~4K | $0.04 |
| Refinement | Claude Sonnet 4.5 | ~2K | $0.02 |
| Keyword Search | Grok 4.1 Fast | ~1K | $0.005 |
| Deep Research | Grok 4.1 Fast | ~5K | $0.025 |

**Total per content piece**: ~$0.15-0.20

---

## Error Handling

### API Error Responses

```typescript
// Success
{ success: true, data: {...} }

// Error
{ error: "Detailed error message" }
```

### Frontend Error Display

- **Banner Errors**: Show error message at top of wizard step
- **Previous Data Persistence**: Don't hide valid data on error
- **Retry Logic**: Automatic retry for transient failures (3 attempts)
- **User Feedback**: Clear error messages, no generic "Something went wrong"

### Database Error Handling

- **PGRST116**: No rows found → handle gracefully with empty state
- **RLS Violations**: 403 Forbidden → redirect to auth
- **Constraint Violations**: 409 Conflict → show user-friendly message

---

## Monitoring & Logging

### Application Logging

```typescript
// Use structured logger from /src/lib/utils/logger.ts
import { logger } from '@/lib/utils'

logger.info('Step completed', { step: 4, runId })
logger.error('AI generation failed', { error, attempt: 3 })
logger.warn('Slow response', { duration: 5000 })
```

### Key Metrics

- **Content Generation**: Success rate, avg duration per step
- **AI Performance**: Token usage, response time, error rate
- **User Engagement**: Wizard completion rate, refinement usage
- **Search Quality**: URL verification success, articles selected

---

## Database Conventions

### Schema Rules
- **RLS on all tables**: `templates` (read-only), `user_templates` (owner CRUD), `artifacts` (UPDATE/DELETE by owner).
- **Artifact versioning**: Partial unique index enforces one active version per `(run_id, artifact_type)`. Flags: `is_active`, `is_definitive`, `version_number`.
- **Carousel storage**: Uses `carousel_structure` + `carousel_copy` JSONB columns (`content` column is null).
- **Lens storage**: JSON-first via `json_payload` column (6 sections).
- **Soft-delete (lenses)**: `archived_at TIMESTAMPTZ DEFAULT NULL` -- always add `.is('archived_at', null)` to queries.

### Key Columns
- `news.source_type`: `'editorial'` (A47 feed/n8n) vs `'user_search'` (keyword search).
- `templates.selection_criteria`: JSONB with `slide_types`, `tone`, `content_signals`, `categories`, `priority`.
- `templates.text_limits`: JSONB with `max_characters` per field.

### Triggers
- `on_graphic_image_upload`: Auto-populates `content_outputs.generated_image_urls` when images uploaded to `A47/Graphic/` bucket.

### Safe ID Generation
- Keyword search: epoch seconds + random offset (~1.7B range) to avoid collision with n8n sequential integers.

---

## Development Workflow

### Content Generation Flow (40/60 Split Layout)
1. **Step 1**: Select article (browse A47 feed OR keyword search web)
2. **Step 2**: Select House Lens (brand voice filter)
3. **Step 3**: Select format + video type (if video)
4. **Step 4**: AI generates 4-6 angles, select one
5. **Step 5**: Review storyboard (TOC left, section detail right)
6. **Step 6-7**: Generate & refine content

### Keyword Search Flow
1. Keyword -> Grok live search (`:online` model)
2. Parallel URL verification (HEAD requests filter fakes)
3. User selects articles -> scrape for hero images
4. Grok deep research (multi-turn) -> Claude summarization
5. INSERT into `news` with `source_type = 'user_search'`

### Video Generation Flow
1. Select article -> lens -> angle -> Video format + type (presenter/voiceover/kinetic)
2. Storyboard generates `video_structure` with scenes/beats
3. Content route fires-and-forgets to VPS worker (`POST /jobs`)
4. VPS: script expansion -> TTS -> OmniHuman + clip acquisition (parallel) -> FFmpeg crossfade -> Remotion overlays -> upload
5. Frontend polls `content_outputs` for status/progress/stage

### Figma Template Flow
1. Install Figma Community Plugin -> export JSON
2. Upload to `/dashboard/templates/plugin`
3. Edit layer mappings, render test image
4. Templates stored in `figma_templates` bucket with RLS

---

## Reference Documents

- [HISTORY.md](./HISTORY.md) - Version history and session summaries
- [WORKFLOWS.md](./WORKFLOWS.md) - User journeys and content pipeline
- [N8N-INTEGRATION.md](./N8N-INTEGRATION.md) - n8n webhook integration details
- [CLAUDE.md](../CLAUDE.md) - Development guidelines and active priorities
- [README.md](../README.md) - Quick start and basic setup

---

**Architecture Last Reviewed**: February 13, 2026
