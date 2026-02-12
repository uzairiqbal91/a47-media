# A47 Media Workbench - Automation Engineer Onboarding Guide

*Created: February 11, 2026*

---

## Executive Summary

**A47 Media Workbench** is an AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content (video scripts, audio podcasts, text articles, graphic carousels). The platform maintains authentic brand voice through a "House Lens" system that captures each publisher's unique editorial perspective.

**Tech Stack**: Next.js 14 + React 18 + TypeScript + Supabase (PostgreSQL) + OpenRouter (Claude Sonnet 4.5) + n8n

---

## High-Level Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend (Next.js)"]
        UI[React Components]
        Wizard[Content Wizard]
        Dashboard[Dashboard]
    end

    subgraph API["API Layer (Next.js API Routes)"]
        LensAPI["/api/lens/*"]
        RunsAPI["/api/runs/*"]
        SearchAPI["/api/search/*"]
        FigmaAPI["/api/figma/*"]
        WebhookAPI["/api/webhook/*"]
        AutoAPI["/api/automations/*"]
    end

    subgraph AI["AI Services"]
        OpenRouter["OpenRouter<br/>(Claude Sonnet 4.5)"]
        Grok["Grok x-ai<br/>(Live Web Search)"]
        Gemini["Gemini<br/>(Infographics)"]
    end

    subgraph External["External Services"]
        n8n["n8n Workflow<br/>(Image Generation)"]
        FigmaBackend["Figma Backend<br/>(Template Rendering)"]
        Scraper["Beautiful Soup<br/>(Web Scraper)"]
    end

    subgraph Database["Supabase"]
        PostgreSQL[(PostgreSQL)]
        Storage[(Storage Buckets)]
        Auth[Supabase Auth]
    end

    UI --> API
    Wizard --> API
    Dashboard --> API

    LensAPI --> OpenRouter
    RunsAPI --> OpenRouter
    SearchAPI --> Grok
    SearchAPI --> Scraper
    FigmaAPI --> FigmaBackend
    WebhookAPI --> n8n

    API --> PostgreSQL
    API --> Storage
    API --> Auth

    n8n --> Storage
    FigmaBackend --> Storage
```

---

## Core Concepts

### 1. House Lens
A publisher's unique editorial DNA captured in 6 sections:
1. **Brand Voice & Personality** - Who they are, credentials, values
2. **Target Audience** - Demographics, psychographics, pain points
3. **Topics Covered** - Themes, subjects, focus areas
4. **Tone & Style** - Writing tone, formality, vocabulary
5. **Editorial Perspective** - Unique angles, worldview
6. **Content Goals** - What content should achieve

The House Lens is applied to all content generation to maintain consistent brand voice.

### 2. Content Generation Pipeline
Articles flow through a 6-step wizard:

```mermaid
flowchart LR
    S1["Step 1<br/>Select Article"] --> S2["Step 2<br/>Select Lens"]
    S2 --> S3["Step 3<br/>Select Format"]
    S3 --> S4["Step 4<br/>Generate Angles"]
    S4 --> S5["Step 5<br/>Review Storyboard"]
    S5 --> S6["Step 6<br/>Generate Content"]

    style S1 fill:#e1f5fe
    style S2 fill:#e1f5fe
    style S3 fill:#e1f5fe
    style S4 fill:#fff3e0
    style S5 fill:#fff3e0
    style S6 fill:#e8f5e9
```

### 3. Output Formats
| Format | Description | Final Output |
|--------|-------------|--------------|
| **Video** | Short-form video scripts | Beat-by-beat storyboard with visuals, narration, timing |
| **Audio** | Podcast/audio content | Segment scripts with sound design cues |
| **Text** | Blog posts/articles | SEO-optimized article structure |
| **Graphic** | Social media carousels | Slide-by-slide copy + n8n-generated images |

---

## Data Flow Diagram

```mermaid
flowchart TB
    subgraph Input["Content Sources"]
        Editorial["A47 Editorial Feed<br/>(n8n automated)"]
        UserSearch["User Keyword Search<br/>(Grok live search)"]
    end

    subgraph NewsTable["news table"]
        NewsDB[(news)]
    end

    subgraph Processing["Content Processing"]
        Wizard["6-Step Wizard"]
        AI["AI Generation<br/>(Claude via OpenRouter)"]
    end

    subgraph Artifacts["Generated Artifacts"]
        Angles["angles"]
        Storyboard["storyboard"]
        Content["content_outputs"]
    end

    subgraph Images["Image Generation"]
        n8n["n8n Workflow"]
        DBTrigger["DB Trigger<br/>on_graphic_image_upload"]
        StorageBucket["Storage: A47/Graphic/"]
    end

    Editorial --> NewsDB
    UserSearch --> NewsDB

    NewsDB --> Wizard
    Wizard --> AI
    AI --> Angles
    AI --> Storyboard
    AI --> Content

    Content -->|graphic format| n8n
    n8n --> StorageBucket
    StorageBucket -->|INSERT trigger| DBTrigger
    DBTrigger -->|update| Content
```

---

## Database Schema Overview

```mermaid
erDiagram
    publishers ||--o{ lenses : owns
    publishers ||--o{ runs : creates
    publishers ||--o{ automations : configures
    publishers ||--o{ brand_kits : has

    lenses ||--o{ lens_versions : has

    news ||--o{ runs : sources
    format_specs ||--o{ runs : defines
    lens_versions ||--o{ runs : applies

    runs ||--o{ artifacts : generates
    runs ||--o{ content_outputs : produces

    templates ||--o{ content_outputs : used_by

    publishers {
        uuid id PK
        uuid user_id FK
        string name
        text bio
    }

    lenses {
        uuid id PK
        uuid publisher_id FK
        string name
    }

    lens_versions {
        uuid id PK
        uuid lens_id FK
        int version_number
        jsonb json_payload
        bool is_current
        bool is_definitive
    }

    news {
        int id PK
        string news_id
        string title
        text summary
        text deep_research_article
        string category
        string source_type
        uuid publisher_id
    }

    runs {
        uuid id PK
        uuid publisher_id FK
        int news_id FK
        uuid lens_version_id FK
        uuid format_spec_id FK
        string status
    }

    artifacts {
        uuid id PK
        uuid run_id FK
        string artifact_type
        jsonb content
        int version_number
        bool is_active
    }

    content_outputs {
        uuid id PK
        uuid run_id FK
        jsonb content
        jsonb carousel_structure
        jsonb carousel_copy
        text[] generated_image_urls
    }

    automations {
        uuid id PK
        uuid publisher_id FK
        string name
        string status
        string schedule_type
        jsonb selection_criteria
    }

    templates {
        uuid id PK
        string name
        string status
        jsonb text_limits
        jsonb selection_criteria
    }
```

---

## n8n Integration (Key for Automation)

### Architecture

```mermaid
sequenceDiagram
    participant UI as Step 6 (UI)
    participant API as /api/webhook/n8n-images
    participant n8n as n8n Workflow
    participant Storage as Supabase Storage
    participant Trigger as DB Trigger
    participant DB as content_outputs

    UI->>API: POST payload (runId, storyboard, etc.)
    API->>n8n: Fire-and-forget POST
    API-->>UI: 200 OK (immediate return)

    Note over UI: UI starts polling content_outputs

    n8n->>n8n: Generate carousel images
    n8n->>Storage: Upload to A47/Graphic/{runId}-*
    Storage->>Trigger: INSERT event
    Trigger->>DB: UPDATE generated_image_urls

    UI->>DB: Poll for images
    DB-->>UI: Return image URLs
```

### Key Points for Automation Engineers

1. **Fire-and-Forget Pattern**: The webhook is non-blocking. UI triggers it and immediately starts polling.

2. **DB Trigger**: Images are tracked via Postgres trigger `on_graphic_image_upload` on `storage.objects`, not via n8n callback.

3. **Webhook Payload Structure**:
```typescript
interface GraphicWebhookPayload {
  runId: string
  newsId: string
  newsTitle: string
  formatSpecName: string
  storyboard: GraphicStructure  // Slide-by-slide content
  narrativeStrategy: string[]
  triggeredAt: string
  lensVersion?: {
    id: string
    versionNumber: number
    jsonPayload: any
    lensName: string
  }
}
```

4. **Webhook URL**: `https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a`

5. **Storage Path Convention**: `A47/Graphic/{runId}-{slideNumber}.png`

---

## Automations System (Current State)

### What Exists
- UI for creating/managing up to 4 automations per user
- Selection criteria configuration (categories, keywords, trending velocity, recency)
- Schedule configuration (hourly or daily with time)
- Format spec selection

### What's Missing (Your Opportunity)
The **execution logic** is not implemented. The automations table stores configurations, but there's no:
- Background job scheduler
- Story selection algorithm
- Auto-triggering of content generation
- Notification on completion/failure

```mermaid
flowchart TB
    subgraph Current["Implemented"]
        UI[Automation UI]
        CRUD[CRUD API]
        DB[(automations table)]
    end

    subgraph Missing["Not Implemented"]
        Scheduler["Job Scheduler<br/>(cron/edge function)"]
        Selector["Story Selection<br/>Algorithm"]
        Generator["Auto Content<br/>Generation"]
        Notifier["Notification<br/>System"]
    end

    UI --> CRUD
    CRUD --> DB

    Scheduler -.->|needs| DB
    Scheduler -.->|triggers| Selector
    Selector -.->|picks article from| NewsDB[(news)]
    Selector -.->|triggers| Generator
    Generator -.->|on complete| Notifier

    style Scheduler stroke-dasharray: 5 5
    style Selector stroke-dasharray: 5 5
    style Generator stroke-dasharray: 5 5
    style Notifier stroke-dasharray: 5 5
```

### Automation Selection Criteria Schema
```typescript
interface SelectionCriteria {
  categories?: string[]           // e.g., ['politics', 'business']
  keywords?: string[]             // e.g., ['AI', 'climate']
  min_trending_velocity?: 'low' | 'medium' | 'high'
  recency_hours?: 6 | 12 | 24 | 48
  source_preferences?: string[]
}
```

---

## AI Integration

### OpenRouter (Primary)
- **Model**: Claude Sonnet 4.5 (`anthropic/claude-sonnet-4.5`)
- **Used for**: Angles, storyboards, content generation, lens creation
- **Retry logic**: 3 attempts with exponential backoff

### Grok (Keyword Search)
- **Model**: `x-ai/grok-4.1-fast:online` (`:online` suffix for live web)
- **Used for**: Real-time web search in Step 1

### Gemini (Infographics)
- **Used for**: AI-generated infographic images (via `@google/genai`)

---

## Key File Paths

### Automation-Relevant
| Path | Purpose |
|------|---------|
| `/src/app/api/automations/` | Automation CRUD APIs |
| `/src/app/api/webhook/n8n-images/route.ts` | n8n webhook proxy |
| `/src/lib/webhooks/n8n.ts` | n8n client utility |
| `/src/types/database.ts` | All TypeScript interfaces |

### AI System
| Path | Purpose |
|------|---------|
| `/src/lib/ai/openrouter.ts` | OpenRouter API client |
| `/src/lib/ai/wizard-prompts.ts` | Content generation prompts |
| `/src/lib/ai/carousel-prompts.ts` | Carousel-specific prompts |
| `/src/lib/ai/search-prompts.ts` | Keyword search prompts |

### Content Pipeline
| Path | Purpose |
|------|---------|
| `/src/app/api/runs/[id]/angles/route.ts` | Generate content angles |
| `/src/app/api/runs/[id]/storyboard/route.ts` | Generate storyboard |
| `/src/app/api/runs/[id]/content/route.ts` | Generate final content |
| `/src/components/wizard/` | 6-step wizard components |

---

## Environment Variables

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=[key]
SUPABASE_SERVICE_ROLE_KEY=[key]  # For bypassing RLS

# AI Services
OPENROUTER_API_KEY=[key]
NEXT_PUBLIC_GEMINI_API_KEY=[key]

# External Services
N8N_GRAPHIC_WEBHOOK_URL=https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a
FIGMA_API_URL=http://72.62.254.27:8200
```

---

## Development Patterns

### Supabase Client Usage
```typescript
// Browser client (respects RLS)
import { createClient } from '@/lib/supabase/client'

// Server client (respects RLS)
import { createClient } from '@/lib/supabase/server'

// Service client (bypasses RLS - use for system operations)
import { createServiceClient } from '@/lib/supabase/server'
```

### API Response Pattern
```typescript
// Success
return NextResponse.json({ success: true, data: result })

// Error
return NextResponse.json({ error: 'Message' }, { status: 400 })
```

### AI Response Parsing
```typescript
import { parseAIResponse } from '@/lib/ai/openrouter'

// Handles markdown code blocks and extracts JSON
const data = parseAIResponse(aiResponse)
```

---

## Quick Start

1. **Clone and install**:
   ```bash
   npm install
   ```

2. **Set up environment**:
   - Copy `.env.example` to `.env.local`
   - Fill in API keys

3. **Run development server**:
   ```bash
   npm run dev
   ```

4. **Key URLs**:
   - Dashboard: `http://localhost:3000/dashboard`
   - Content Wizard: `http://localhost:3000/dashboard/create`
   - Automations: `http://localhost:3000/dashboard/automations`

---

## Current Priorities (for context)

1. **Automation Execution Logic** (High) - Implement the scheduler
2. **Brand Kit Integration** (High) - Connect brand assets to generation
3. **Multi-Template Support** (Medium) - Fix Figma template storage
4. **End-to-End Testing** (Medium) - Verify complete workflows

---

## Questions?

- Check `CLAUDE.md` for active development notes
- Check `ARCHITECTURE.md` for detailed technical specs
- Check `HISTORY.md` for version history and session logs
