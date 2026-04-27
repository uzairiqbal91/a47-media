# A47 Media Workbench - Technical Architecture

**Last Updated: March 18, 2026**

## Overview

A47 Media Workbench is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content (video, audio, text, graphic) while maintaining authentic brand voice through the “House Lens” system.

**Core Philosophy**: Human-in-the-loop AI assistance where AI augments creativity, humans maintain control, and brand voice is sacred.

See also: [Workspace Model](WORKSPACE-MODEL.md) | [Agent Architecture](AGENT-ARCHITECTURE.md) | [Social Posting](SOCIAL-POSTING.md) | [Video Pipeline](VIDEO-PIPELINE.md) | [Carousel Rendering](CAROUSEL.md)

## Mission Control (added Mar 2026)

Agent-centric agency operations platform. Operators manage 3-5 clients via per-client AI agents.

**New Routes (coexist with `/dashboard/`)**:
- `/mission-control` — cross-workspace dashboard (stat cards, attention queue, agent activity)
- `/w/[workspaceId]` — workspace detail (Chat + Feed, Content Library, Brand, Automations, Config tabs)
- `/w/[workspaceId]/video/[id]` — smart video assembly (scene strip, preview, reorder, re-render)

**New API Routes**:
- `/api/workspaces/*` — CRUD, migrate, cutover-status
- `/api/agent/[workspaceId]/chat` — SSE streaming agent chat (maxDuration=300)
- `/api/content-feed` — paginated feed with cursor pagination
- `/api/content-feed/[id]/review` — approve/reject
- `/api/content-feed/[id]/publish` — publish to social platforms
- `/api/w/[workspaceId]/video/[id]/*` — assembly, reorder, render

**New Libraries**:
- `src/lib/workspace/` — types, scoped client, migration, verification, credits
- `src/lib/agent/` — agent loop, tools, workspace context, confidence scorer
- `src/lib/automation/orchestrator.ts` — extracted `prepareRun()` + `routeByFormat()`

**New Components**:
- `src/components/workspace/` — ChatPanel, ChatMessage, ContentFeed, ContentFeedItem, WorkspaceSidebar, WorkspaceTabs, WorkspaceProvider, CreateWorkspaceDialog, PublishDialog, RejectDialog, ConfidenceBadge
- `src/components/mission-control/` — MissionControlDashboard, MissionControlHeader
- `src/components/video-assembly/` — SmartAssembly, SceneCard

---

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

    publishers ||--o{ social_connections : "connects"
    content_outputs ||--o{ content_output_posts : "posts_to"
    publishers ||--o{ content_output_posts : "publishes"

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

    social_connections {
        uuid id PK
        uuid publisher_id FK
        text platform "youtube|tiktok|facebook|x|instagram|linkedin"
        boolean connected
        text platform_user_id
        text platform_username
        timestamptz connected_at
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    content_output_posts {
        uuid id PK
        uuid publisher_id FK
        uuid content_output_id FK
        text platform
        text method
        text status "queued|uploading|completed|failed"
        text external_id
        text url
        text error_message
        jsonb payload
        timestamptz created_at
        timestamptz updated_at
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
| Primary Content Gen | Claude Sonnet 4.5 | High-quality text, JSON output, context understanding |
| Keyword Search | Grok 4.1 Fast `:online` | Live web search, X/Twitter integration, real-time data |
| Deep Research | Grok 4.1 Fast | Multi-turn conversation, detailed analysis |
| Summarization | Claude Sonnet 4.5 | Quality synthesis, editorial voice |
| Infographics | Gemini 3 Pro Image Preview | Image generation, text overlays |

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

### Design System (Redesign Feb 2026)

- **Brand Colors**: Red (#FF3C51) + Navy (#12122E), mapped to shadcn semantic tokens
- **Fonts**: Saira Semi Condensed (headings, 500/600/700 weights) + Montserrat (body, 400/500/600)
- **Font classes**: Use `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body
- **Components**: shadcn/ui (Button, Input, Tabs, Separator, Accordion, Badge, Switch, Label) — no more LegacyButton
- **Color tokens**: Use `bg-primary`, `text-primary`, `bg-secondary`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-card`, `border` (no raw `bg-brand`/`text-brand`)
- **NEVER use**: `text-neutral-*`, `bg-neutral-*`, `border-neutral-*` hardcoded colors — always use semantic tokens
- **NEVER use**: Glassmorphism (`bg-white/40 backdrop-blur-xl`, `bg-white/60`, `bg-white/80`) — use `bg-card`, `bg-muted/50`, `bg-background`
- **Dark surfaces**: Inside dark backgrounds (e.g. AudioPlayer), use `bg-white/10`, `bg-white/20` instead of `bg-muted`
- **Error states**: `bg-destructive/5 border-destructive/20 text-destructive`
- **Sidebar**: Navy with `--sidebar-*` tokens, 8 nav items + Help at bottom
- **Card radius**: Dashboard/Sources cards `rounded-[4px]`, others `rounded-lg`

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
│   ├── api/                           # API Routes
│   │   ├── runs/[id]/                # Content generation
│   │   │   ├── angles/route.ts
│   │   │   ├── storyboard/route.ts
│   │   │   └── content/
│   │   │       ├── route.ts
│   │   │       ├── refine/route.ts
│   │   │       └── images/route.ts
│   │   ├── lens/                     # Lens generation
│   │   ├── search/                   # Keyword search
│   │   │   ├── keyword/route.ts     # Grok live search
│   │   │   └── process/route.ts     # Deep research + store
│   │   ├── figma/                    # Figma integration
│   │   ├── webhook/                  # n8n webhooks
│   │   ├── brand-kit/               # Brand Kit CRUD
│   │   ├── automations/             # Automation CRUD
│   │   └── notifications/           # Notifications
│   ├── dashboard/                    # Dashboard pages
│   │   ├── page.tsx                 # Dashboard home
│   │   ├── create/page.tsx          # Content wizard
│   │   ├── library/page.tsx         # Articles + History
│   │   ├── lens/                    # Lens management
│   │   ├── templates/               # Template management
│   │   ├── brand-kit/page.tsx      # Brand Kit
│   │   ├── automations/            # Automations
│   │   ├── settings/page.tsx       # Settings
│   │   └── help/page.tsx           # Help
│   ├── auth/                        # Auth pages
│   └── page.tsx                     # Landing page
├── components/
│   ├── wizard/                      # Content wizard (6 steps)
│   │   ├── ContentWizard.tsx       # Main orchestrator
│   │   ├── Step1SelectArticle.tsx  # Article + search
│   │   ├── Step2SelectLens.tsx
│   │   ├── Step3SelectFormat.tsx
│   │   ├── Step4GenerateAngles.tsx
│   │   ├── Step6ReviewStoryboard.tsx  # (was Step 5)
│   │   ├── Step7GenerateContent.tsx   # (was Step 6)
│   │   ├── KeywordSearchPanel.tsx
│   │   ├── SearchResultCard.tsx
│   │   └── ProcessingOverlay.tsx
│   ├── dashboard/                   # Dashboard components
│   ├── lens/                        # Lens components
│   ├── figma/                       # Figma components
│   ├── history/                     # History display
│   ├── brand-kit/                   # Brand Kit form
│   ├── automations/                 # Automation components
│   ├── notifications/               # Notification bell
│   └── ui/                          # Reusable UI
├── lib/
│   ├── ai/                          # AI integration
│   │   ├── openrouter.ts           # callOpenRouter()
│   │   ├── wizard-prompts.ts
│   │   ├── carousel-prompts.ts
│   │   ├── infographic-prompts.ts
│   │   ├── lens-prompts.ts
│   │   ├── search-prompts.ts
│   │   ├── text-prompts.ts         # Text format prompts (blog, LinkedIn, newsletter, tweets)
│   │   └── index.ts                # Barrel exports
│   ├── supabase/
│   │   ├── client.ts               # Browser client
│   │   └── server.ts               # Server client + service role
│   ├── templates/
│   │   ├── getTemplatesForCarousel.ts
│   │   └── formatTemplatesForPrompt.ts
│   ├── figma/                       # Figma integration
│   ├── lens/                        # Lens utilities
│   ├── webhooks/                    # n8n webhooks
│   └── utils/
│       ├── logger.ts                # Logging utility
│       └── cn.ts                    # Class name merge
└── types/
    ├── database.ts                  # DB types
    ├── brand-kit.ts                 # Brand Kit types
    ├── text-content.ts              # Text format content types
    └── index.ts                     # Barrel exports
```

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

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anonymous key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role (RLS bypass) |
| `OPENROUTER_API_KEY` | AI (Claude + Grok) |
| `DASHSCOPE_API_KEY` | TTS synthesis + Wan 2.6 T2I |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS (optional) |
| `FIGMA_API_URL` | `http://72.62.254.27:8200` |
| `N8N_GRAPHIC_WEBHOOK_URL` | Image generation |
| `N8N_CALLBACK_SECRET` | Webhook auth |
| `VIDEO_WORKER_URL` | `http://72.62.254.27:3100` |
| `VIDEO_WORKER_SECRET` | Worker auth |
| `PEXELS_API_KEY` | B-roll search (optional) |
| `YT_PROXY_URL` | `http://136.113.202.246:3200` |
| `YT_PROXY_SECRET` | Proxy auth |
| `BYTEPLUS_AK/SK` | OmniHuman 1.5 (VPS) |
| `ARK_API_KEYS` | Comma-separated BytePlus API keys for multi-account load balancing (N keys = N×10 concurrent). Falls back to single-key env vars if unset. |
| `BYTEPLUS_MODELARK_API_KEY` | Seedance 1.5 T2V + Seedream T2I (single-account fallback; read first, falls back to `BYTEPLUS_API_KEY`) |
| `BYTEPLUS_WEBHOOK_SECRET` | BytePlus webhook auth token (optional — polling fallback if unset) |
| `MAX_GLOBAL_CONCURRENT_JOBS` | Global BytePlus concurrent limit (default: 10). Queue buffers excess. |
| `MAX_USER_CONCURRENT_IMAGES` | Per-user concurrent image gen limit (default: 4) |
| `YOUTUBE_CLIENT_ID/SECRET/REDIRECT_URI` | YouTube OAuth |
| `TIKTOK_CLIENT_KEY/SECRET/REDIRECT_URI` | TikTok OAuth |
| `FACEBOOK_APP_ID/SECRET/REDIRECT_URI` | Facebook OAuth |
| `INSTAGRAM_APP_ID/SECRET/REDIRECT_URI` | Instagram OAuth |
| `LINKEDIN_CLIENT_ID/SECRET/REDIRECT_URI` | LinkedIn OAuth |
| `X_CLIENT_ID/SECRET/REDIRECT_URI` | X/Twitter OAuth |
| `ENABLE_BUNDLE_CACHE` | Remotion bundle cache (default: true) (VPS) |
| `SCENE_CONCURRENCY` | Parallel scene processing limit (default: 2) (VPS) |
| `DASHSCOPE_CONCURRENCY` | DashScope API call limit (default: 4) (VPS) |
| `STRIPE_SECRET_KEY` | Stripe API secret key |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret |
| `STRIPE_PRICE_STARTER` | Stripe Price ID for Starter tier |
| `STRIPE_PRICE_BASIC` | Stripe Price ID for Basic tier |
| `STRIPE_PRICE_STANDARD` | Stripe Price ID for Standard tier |
| `STRIPE_PRICE_PRO` | Stripe Price ID for Pro tier |
| `STRIPE_PRICE_ENTERPRISE` | Stripe Price ID for Enterprise tier |
| `NEXT_PUBLIC_SITE_URL` | `https://a47.app` |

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

## Future Enhancements

### High Priority

1. **Automation Execution**: Background job scheduler for automated content
2. **Brand Kit Integration**: Feed brand assets to AI prompts
3. **Multi-Template Support**: Fix Figma template storage for multiple templates
4. **End-to-End Testing**: Comprehensive workflow verification

### Medium Priority

- **Video Generation**: Integrate video synthesis API
- **Audio Generation**: Text-to-speech with brand voice
- **Batch Processing**: Generate multiple pieces simultaneously
- **Analytics Dashboard**: Content performance tracking

### Low Priority

- **Mobile App**: React Native companion app
- **Browser Extension**: Quick content generation from any page
- **API Webhooks**: Notify external systems on content completion

---

## Reference Documents

- [HISTORY.md](./HISTORY.md) - Version history and session summaries
- [WORKFLOWS.md](./WORKFLOWS.md) - User journeys and content pipeline
- [N8N-INTEGRATION.md](./N8N-INTEGRATION.md) - n8n webhook integration details
- [CLAUDE.md](../CLAUDE.md) - Development guidelines and active priorities
- [README.md](../README.md) - Quick start and basic setup

---

## Component & File Path Index

### Core Wizard (6-step flow, 40/60 split layout)
- `/src/components/wizard/ContentWizard.tsx` — Main orchestrator (40% left controls, 60% right panel)
- `/src/components/wizard/Step1SelectArticle.tsx` — Two-tile layout: Browse A47 Articles + Search the Web
- `/src/components/wizard/Step6ReviewStoryboard.tsx` — TOC left, section detail right panel
- `/src/components/wizard/Step7GenerateContent.tsx` — Controls left, ContentOutputView right panel
- `/src/components/wizard/right-panels/RecipeCard.tsx` — Steps 1-3 context accumulator (article + lens + format)
- `/src/components/wizard/right-panels/AngleDetailView.tsx` — Step 4 angle detail display
- `/src/components/wizard/right-panels/StoryboardSectionView.tsx` — Step 5 section detail with inline editing
- `/src/components/wizard/right-panels/ContentOutputView.tsx` — Step 6-7 content output display

### AI System
- `/src/lib/ai/index.ts` — Barrel re-exports all prompts + utilities
- `/src/lib/ai/openrouter.ts` — callOpenRouter, callOpenRouterVision, callOpenRouterImageGen, parseAIResponse. Vision models: VISION_MODEL (Llama 4 Maverick), YOUTUBE_VISION_MODEL (Llama 3.2 90B, exported)

### Template System
- `/src/lib/templates/getTemplatesForCarousel.ts` — Runtime DB query with selection_criteria
- `/src/lib/templates/formatTemplatesForPrompt.ts` — Format templates for AI (human-readable + JSON)
- `/src/lib/templates/enforceTextLimits.ts` — Server-side text limit enforcement + `buildTemplateLimitsLookup()` helper

### Keyword Search
- `/src/app/api/search/keyword/route.ts` — Grok live search + URL verification
- `/src/app/api/search/process/route.ts` — Scrape + deep research + summarize + INSERT into news
- `/src/components/wizard/KeywordSearchPanel.tsx` — Search UI (input → results → processing)
- `/src/components/wizard/SearchResultCard.tsx` — Expandable cards with executive summary

### Figma Integration
- `/src/lib/figma/` — types, api, template-storage, content-mapper, actions (Server Action for large uploads)
- `/src/components/figma/` — UI components for template editing/rendering
- `/src/app/api/figma/` — Proxy routes with ownership checks (to `http://72.62.254.27:8200`)

### Video Pipeline (VPS Worker)
- `/worker/server.ts` — Express server, job queue, FFmpeg pipeline
- `/worker/script-expander.ts` — AI expands storyboard beats → scene instructions
- `/worker/scene-processor.ts` — TTS + I2V/T2I per scene (presenter/voiceover/kinetic modes)
- `/worker/concurrency.ts` — p-queue bounded concurrency + async-mutex render lock
- `/worker/pipeline/clip-acquirer.ts` — B-roll acquisition (YouTube → Pexels → T2I+Ken Burns fallback)
- `/worker/pipeline/smart-timestamp.ts` — AI timestamp selection cascade
- `/worker/pipeline/clip-scorer.ts` — Claude Haiku vision scoring of B-roll candidates
- `/worker/pipeline/visual-orchestrator.ts` — Claude Sonnet narrative-aware B-roll query generation
- `/worker/types.ts` — VideoTypeConfig, SceneInstruction, OverlayIntent types
- `/worker/remotion/` — Remotion compositions (captions, text cards, overlays)
- `/worker/remotion/render.ts` — 3 render functions. Per-render UUID dirs for parallel safety.
- `/worker/remotion/bundle-cache.ts` — Webpack bundle caching (saves 15-30s/render)
- `/worker/timing-orchestrator.ts` — Master timeline: scene offsets, whisper word chunks, A/V sync
- `/worker/pipeline/tts.ts` — TTS synthesis with multi-model routing
- `/worker/pipeline/omnihuman.ts` — BytePlus OmniHuman 1.5 API client
- `/worker/pipeline/byteplus-signer.ts` — HMAC-SHA256 request signing

### Carousel Editor (Live Text Rendering)
- `/src/components/carousel-editor/CarouselEditor.tsx` — Main editor orchestrator (text-free BG fetch, Konva canvas)
- `/src/components/carousel-editor/KonvaCanvas.tsx` — Konva slide canvas (baked + live text mode). React.memo + RAF-batched fontSize.
- `/src/components/carousel/SeedreamImageField.tsx` — 3-tab image selector: Current | AI Generate | Upload Your Own
- `/src/lib/carousel/template-layers.ts` — Template layer definitions for Konva (1080x1350 coordinate space)
- `/src/app/api/carousel/[runId]/render-slide/route.ts` — Per-slide re-render (VPS ComfyUI proxy)
- `/src/app/api/carousel/[runId]/save-overrides/route.ts` — Save carousel copy edits
- `/src/app/api/webhook/n8n-callback/route.ts` — n8n callback: persists `generated_image_urls` + injects `sourceImageUrls`

### AI Image Studio
- `/src/components/ai-images/AiImageStudio.tsx` — Gallery-first layout orchestrator
- `/src/components/ai-images/ImagePromptBar.tsx` — Sticky prompt bar with `forwardRef` + `setPrompt()` handle
- `/src/components/ai-images/ImageGrid.tsx` — CSS masonry grid
- `/src/components/ai-images/ImageLightbox.tsx` — Full-screen viewer with keyboard nav
- `/src/lib/ai/ai-image-models.ts` — Types, constants, SSRF guard
- `/src/app/api/ai-images/route.ts` — GET (list) + POST (validate → billing → generate → download/reupload)
- Per-user concurrency: max 4. Daily rate limit: 20/day. Storage: `ai-generated-images` bucket.

### Key API Routes
- `/src/app/api/runs/[id]/content/refine/route.ts` — Content refinement (6 presets)
- `/src/app/api/runs/[id]/content/route.ts` — Content generation (carousel/infographic/video/text/audio)
- `/src/app/api/runs/[id]/storyboard/route.ts` — Storyboard generation (video-aware)
- `/src/app/api/webhook/n8n-images/route.ts` — n8n image generation proxy
- `/src/app/api/saved-articles/route.ts` — GET saved list, POST save article
- `/src/app/api/automations/[id]/run/route.ts` — Manual "Run Now" trigger
- `/src/app/api/help/chat/route.ts` — FAQ chatbot (Claude via OpenRouter)

### Automations
- `/src/components/automations/ScheduleAutomationWizard.tsx` — 5-step wizard
- `/src/lib/automation/executor.ts` — executeAutomation(), updateAutomationStats(), createNotification()
- `/src/lib/automation/pipeline.ts` — generateAnglesForRun, generateStoryboardForRun, generateContentForRun
- `/src/lib/automation/scheduler.ts` — getDueAutomations() for cron-like scheduling

---

## AI Images Implementation (Apr 2026)

### Models
- **Two models**: Seedream 5.0 (BytePlus) + GPT Image 2 (`openai/gpt-5.4-image-2` via OpenRouter). Dropdown selector in `ImageModelSelector.tsx`.
- **DB columns**: `model` (`seedream-5-0-260128` | `gpt-image-2`) and `quality` (`low`/`medium`/`high`, NULL for Seedream) on `ai_image_generations`.

### GPT Image 2
- **Timeout**: 270s fetch timeout, 2 attempts (retries on 429/502/503). OpenRouter streams whitespace keep-alive then delivers full JSON body after 120-170s. `AbortSignal.timeout` counts from `fetch()` call, NOT body start.
- **OpenRouter 200-status errors**: Wraps upstream OpenAI errors (429, 502) in HTTP 200 with `{"error": {...}}` in body. Code checks `data.error` before `choices` — surfaces actual error code + user-friendly hint. Auto-retries transient errors.
- **Batch limit**: 1 image per request (backend enforced). Single generation fills the time budget.
- **Quality/size**: `low`/`medium`/`high`, `1024x1024`/`1024x1536`/`1536x1024`. All combos ~140-170s.
- **Content policy**: Refuses real political figures in sensitive contexts, returns text refusal instead of image. Error message surfaces refusal reason to the user.
- **Reference images**: Up to 10 input images (OpenAI limit). Downloaded from Supabase → converted to base64 data URIs server-side (OpenAI can't pull Supabase URLs directly).
- **Enhance prompt**: Not wired up for GPT Image 2 (Seedream only).

### Reference uploads
- **Hard size limit**: 4.5MB per file (Vercel API route platform constraint). Frontend shows toast on overage. `MAX_REFERENCE_IMAGE_SIZE` in code says 10MB but Vercel wins.
- **Seedream**: up to 14 refs, URL passed as `image` field directly.
- **GPT Image 2**: base64 data URIs in messages array.

### Limits & guards
- **Vercel maxDuration**: 300s on `/api/ai-images` route (was 120s — GPT Image 2 needs it).
- **Per-user concurrency**: `MAX_USER_CONCURRENT_IMAGES` env var (default 4).
- **Credit cost**: 1 credit per image regardless of model/quality. Credits are the natural rate limiter.
- **SSRF guard**: `isAllowedImageHost()` in `ai-image-models.ts`.
- **Enhance prompt SSRF**: `IMAGE_URL_PREFIX` in `enhance-prompt/route.ts` must use bucket name `ai-generated-images` (not `ai_images`).

### Files
- `src/lib/ai/gpt-image.ts` — provider wrapper + base64 validation
- `src/lib/ai/image-storage.ts` — shared upload
- `src/components/ai-images/ImageModelSelector.tsx` — dropdown
- Solution doc: `docs/solutions/integration-issues/openrouter-gpt-image-2-timeout-and-db-migration.md`

---

## Templates System (Apr 2026)

### A47 Internal Downloadable Templates (manifest-driven)
- **Location**: "A47 Internal Templates" section at top of `/dashboard/templates?tab=video-templates`.
- **Source of truth**: `templates/manifest.json` in private GitHub repo `S-W-Leong/a47-10x-team-plugins`. Prebuild script (`scripts/fetch-manifest.ts`) fetches via GitHub API → writes `src/lib/templates/manifest-data.ts`. Committed snapshot is build-time fallback.
- **Complementary sources**: manifest.json (template metadata) + SKILL.md (pipeline instructions for Claude Code), both in same plugin repo.
- **Types**: `DownloadableTemplate` in `src/components/video-templates/a47-internal-templates-types.ts` — includes `defaultFlags`, `options` (`supportsPresenter`, `supportsVoice`, `supportsBroll`, `supportsMode`, `supportsLipsyncResolution`, `supportsFromScript`, `supportsNoReview`, `supportsNoPremiere`).
- **Re-export**: `a47-internal-templates.ts` is a 2-line re-export from `manifest-data.ts`. NEVER add hardcoded templates.
- **`video_templates` DB table**: DEPRECATED (Apr 22). 2 rows still exist but no code queries them. Created manually Apr 21, no migration. Left in place.

### VideoCommandBuilder
- Props-driven (no DB query). Accepts `baseCommand`, `trailingFlags`, `defaultFlags`, all `supports*` flags, `minUrls`, `maxUrls`.
- Pipeline pill selectors: B-roll Source (AI/YouTube/Hybrid), Processing Mode (Checkpoint/Auto), Lipsync Resolution (720p/1080p).
- Boolean toggles: Skip Review (`--no-review`), Skip Premiere (`--no-premiere`).
- User selections override `defaultFlags` via merged flags (no duplicates).
- "Resume from Script Review" section appears in checkpoint mode for templates with `supportsFromScript: true`.

### Workflow
- **Adding a template**: Edit `manifest.json` + `SKILL.md` in plugin repo → push → GitHub Action triggers Vercel redeploy → prebuild fetches manifest → new card. No website code change. No Supabase step. See `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md`.
- **Prebuild auth**: Plugin repo is private. `GITHUB_TOKEN` (classic PAT, `repo` scope) required on Vercel. Without it, falls back to committed snapshot. Guide: `docs/reference/github-token-setup-for-manifest-fetch.md`.
- **Adding previews**: Download source → `ffmpeg -vf "scale=480:-2" -crf 28 -an -t 5 -movflags +faststart` for MP4 + first-frame JPG → upload to `video_gen_A47/A47/templates/<id>-preview.{mp4,jpg}` → update `manifest.json` `assets.previewVideoUrl`/`previewImageUrl` + `previewLinkUrl` → push to plugin repo → re-run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts`.

### Storage upload gotcha
- `.env.local` has new-format key (`sb_secret_...`) which is rejected by storage API ("Invalid Compact JWS"). Use JWT-format `SUPABASE_SERVICE_ROLE_KEY` from `/Users/kenooimh/Documents/ComfyUI/.env`.

### Repo conventions
- Single repo `S-W-Leong/a47-10x-team-plugins` (canonical, formerly `a47-10x-team`). Local clone at `~/Documents/a47-10x-team/`.
- **SKILL.md edit flow**: Source of truth is `~/.claude/skills/video/SKILL.md` (live, runs locally). NEVER edit the repo copy directly — use `/sync-video-plugin` to merge live → repo with sanitization. Repo copy at `~/Documents/a47-10x-team/plugins/a47-10x-team/skills/video/` is the adapted version (personal paths removed, Film template stripped).
- **Manifest edit flow**: Edit `templates/manifest.json` in `~/Documents/a47-10x-team/` → commit to `feat/news-video-producer` → PR to master → merge → re-run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts`. Build-time fetch reads `?ref=master` only.

### Components & flow
- `InternalTemplatesSection.tsx` → `InternalTemplateCard.tsx` (selectable, hover-to-play preview) + `InternalTemplateSubSection.tsx` → `VideoCommandBuilder.tsx`.
- User selects card → sub-section expands with Article URL(s) + Presenter (if supported) + Voice (if supported) + generated command.

### Active templates
- `weekly-replay`: 2-4 URLs, all options enabled.
- `daily-highlight`: 1 URL, voice + mode + broll + from-script + no-review (no presenter/lipsync/no-premiere).
- Both have hover-to-play preview videos + "View full reel" Instagram links.
- **Layout flag removed**: `--layout black-bars` removed from `defaultFlags` — irrelevant with native 1080x1920 HeyGen output.

### ZIP download
- `DownloadPasswordModal.tsx` → `POST /api/internal-templates/download` validates password server-side → returns `{ downloadUrl }` from manifest data.
- Password env: `INTERNAL_TEMPLATE_PASSWORD` (current: `a47media`). NEVER `NEXT_PUBLIC_`.
- Storage: ZIPs + previews in public bucket `video_gen_A47/A47/templates/`. Password is cosmetic friction (bucket is public).

### Video Templates tab visibility
- Overlay/Caption/Intro/Outro catalog and Article combobox are HIDDEN. Only `InternalTemplatesSection` + admin upload shown.
- **Admin overlay upload**: `VideoTemplateCatalog` renders a password-gated "Upload Overlay Template (Admin)" accordion (admin user IDs only). Password env: `NEXT_PUBLIC_ADMIN_UPLOAD_PASSWORD` (current: `admin`).

### Env vars
- `INTERNAL_TEMPLATE_PASSWORD=a47media`
- `NEXT_PUBLIC_ADMIN_UPLOAD_PASSWORD=admin`
- `GITHUB_TOKEN=<classic PAT>` (Vercel build only)

---

## AE Template Catalog (Video Overlay Templates)

- **Page**: `/dashboard/templates?tab=video-templates` (tab under Templates).
- **Table**: `video_overlay_templates` (renamed from `ae_templates` to avoid contamination with 8 other "templates" tables).
- **Storage (split buckets)**:
  - `video_overlay_templates` (private) — licensed `.aep` files. NEVER public.
  - `video_overlay_previews` (public) — preview images/videos.
- **API**: `POST /api/ae-templates` — admin-gated via `NEXT_PUBLIC_ADMIN_USER_IDS` env, service_role for writes, anon client with RLS for reads.
- **Upload flow**: Drag `.aep` → optional `scan_ae_template` JSON paste auto-fills metadata → `.aep` to private bucket, preview to public bucket → service_role INSERT.
- **Command generator**: `/video news-presenter --overlay <template>` with shell-escaped URLs (C3 security fix).
- **Preview video**: Hover-to-play. Thumbnail PNG overlay with `group-hover/card:opacity-0` fade (`poster` attr doesn't work after first play). Preview generation: `ffmpeg -i render.mp4 -vf "scale=480:-2" -crf 28 -an -t 5 preview.mp4`.

---

## Branding & Meta
- **Favicon**: `src/app/favicon.ico` (32x32), `src/app/icon.png` (32x32), `src/app/apple-icon.png` (180x180)
- **OG image**: `src/app/opengraph-image.png` — static 1200x630 hero from Figma landing page
- **Logo wordmark**: `public/a47-logo.png` — "A47 Media" text logo (red A47, navy Media)
- **Metadata**: Title "A47 Media - AI Video Studio" in `src/app/layout.tsx`
- **Default signup credits**: 30 (`src/lib/credits/constants.ts`)

---

## Stress Test & Realtime Operational Notes

### Stress test cleanup
- `scripts/stress-test/cleanup-safe.ts` — regex-validated cascading delete for test data (use `--dry-run` first).
- **Last run: 2026-03-26** — removed 600 test users (`stress-*@a47-test.local`), 1,596 test videos, 600 credits, 1,132 credit transactions, 600 publishers, storage files. 389 real videos + 48 real images from 27+ real users preserved. Post-cleanup: 0 test artifacts remaining.

### Realtime publication on `credits`
- `credits` table is in `supabase_realtime` publication as of 2026-04-22 (`CreditBalanceProvider` subscribes to each user's own row).
- Every column on UPDATE ships to the owning browser. Do NOT add sensitive columns (`stripe_customer_id`, `admin_note`, `fraud_flag`) without first running `ALTER PUBLICATION supabase_realtime DROP TABLE public.credits;`.

---

**Architecture Last Reviewed**: March 18, 2026
