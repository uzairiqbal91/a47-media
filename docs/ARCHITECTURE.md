# A47 Media — Technical Architecture

**Last Updated: August 20, 2026**

## Overview

A47 Media ships **two distinct products in one deployment**:

- The **consumer platform** under `/dashboard/**` is a consumer-facing wrapper around standalone generation tools such as AI Images, AI Videos, and AI Voice, plus their shared media library.
- The **agency operating workbench** under `/mission-control`, `/w/[workspaceId]/**`, and the agent runtime is invite-only for A47's internal team and explicitly whitelisted users. It runs client workspaces, House Lens, agent workflows, automations, approvals, and publishing.

They share authentication, credits, media providers, storage, components, and database infrastructure, but they are separate products with different audiences and journeys.

> **Marketing/architecture boundary:** Pulse, Verify, Canvas, Editorial, Studio, and Press are marketing personas used to describe A47's service outcome. They do not map to six runtime agents, product modules, route groups, or a mandatory execution pipeline. The architecture below documents the real studio pipelines and the single durable WorkflowAgent runtime.

This doc is the **hub**: system-level map, data-model overview, integration inventory, and cross-cutting operational gotchas. Deep domain detail lives in the domain docs below — follow the links instead of duplicating them here.

> **Product boundary:** Story Studio, Reels/Paper Explainer, and AI Avatars were retired on August 20, 2026 and are unsupported. This architecture document still maps their legacy routes, tables, jobs, storage, and integrations because the code remains pending safe removal. A component appearing in this system map does not make it a supported product surface. No feature work, onboarding, marketing, or new routing may target these areas; only incident containment, data preservation, security, and removal work is in scope.

### Documentation map

| Doc | Covers |
|-----|--------|
| [WORKSPACE-MODEL.md](WORKSPACE-MODEL.md) | Client workspaces, `resolveWorkspaceActor` authorization, RLS, onboarding gate, migration/cutover |
| [AGENT-ARCHITECTURE.md](AGENT-ARCHITECTURE.md) | Agent loop, tools, memory, SSE streaming, confidence scorer |
| [AI-VIDEOS.md](AI-VIDEOS.md) | AI video studio: providers (Seedance/Wan/HappyHorse/HeyGen/Gemini Omni Flash), credits, CAS claims, SSRF allowlist |
| [Credit pricing reference](reference/credit-pricing.md) | Current credit packages, product rates, model-aware exceptions, and billing behavior |
| [Video model pricing](reference/video-model-pricing.md) | Video provider costs, margins, and detailed video billing policy |
| [STORY-STUDIO.md](STORY-STUDIO.md) | **Retired legacy reference:** Story Studio removal and incident-safety detail |
| [UGC-REELS.md](UGC-REELS.md) | **Retired legacy reference:** Reels/Paper Explainer removal and incident-safety detail |
| [SOCIAL-POSTING.md](SOCIAL-POSTING.md) | Post for Me (all 6 platforms), workspace-scoped via `client_workspace_id`; `content_output_posts` source of truth |
| [VIDEO-PIPELINE.md](VIDEO-PIPELINE.md) | VPS worker: FFmpeg pipeline, TTS, B-roll acquisition, Remotion overlays |
| [CAROUSEL.md](CAROUSEL.md) | ⚠️ Largely retired (Jul 2026) — only the external n8n bridge routes survive |
| [DESIGN.md](../DESIGN.md) | Single Editorial design system (cream/ink/rust, Fraunces + Inter) — prescriptive for all UI |
| [HISTORY.md](HISTORY.md) | Version history and session summaries |

---

## System Architecture

```mermaid
graph TB
    subgraph "Next.js 16 App (Vercel, App Router, React 19)"
        Marketing["(marketing) — a47media.com"]
        Creator["/dashboard — public creator front<br/>(3 supported AI studio tools + legacy code pending removal)"]
        MC["/mission-control — staff ops"]
        WS["/w/[workspaceId] — client workspace"]
        API["API routes + Server Actions"]
        Cron["/api/cron/* — scheduled jobs"]
    end

    subgraph "Data (Supabase)"
        DB[("PostgreSQL + pgvector<br/>~75 tables, RLS")]
        Storage["Storage buckets<br/>ai_videos, ai-generated-images,<br/>ai_avatars, brand-kit-assets, …"]
        Auth["Supabase Auth"]
    end

    subgraph "LLM / Vision / Search (OpenRouter)"
        Claude["Claude Sonnet 4.5 / Haiku 4.5"]
        Grok["Grok :online (GROK_SEARCH_MODEL)"]
        Vision["Llama 4 Maverick · Gemini 2.5 Flash"]
        GPTImg["GPT Image 2"]
    end

    subgraph "Direct Providers"
        BytePlus["BytePlus — Seedance 2.0 T2V,<br/>Seedream 5.0/Pro T2I, OmniHuman"]
        DashScope["DashScope — Wan 2.7, HappyHorse 1.0,<br/>Qwen3-TTS"]
        HeyGen["HeyGen Avatar IV (I2V)"]
        Eleven["ElevenLabs TTS"]
        Tavily["Tavily (agent research)"]
    end

    subgraph "External Systems"
        Worker["VPS video worker<br/>(FFmpeg/Remotion pipeline)"]
        n8n["n8n — legacy carousel images"]
        PFM["Post for Me — all 6 social platforms"]
        Stripe["Stripe — checkout + webhooks"]
    end

    Marketing --> API
    Creator --> API
    MC --> API
    WS --> API

    API --> DB
    API --> Storage
    API --> Auth
    Cron --> DB

    API --> Claude
    API --> Grok
    API --> Vision
    API --> GPTImg
    Cron --> Claude

    API --> BytePlus
    API --> DashScope
    API --> HeyGen
    API --> Eleven
    API --> Tavily

    API --> Worker
    API --> n8n
    API --> PFM
    API --> Stripe

    BytePlus -. "webhook /api/webhook/byteplus-video" .-> API
    Stripe -. "webhook /api/webhook/stripe" .-> API
    n8n -. "callback /api/webhook/n8n-callback" .-> API
    Worker --> Storage
    n8n --> Storage
```

**Runtime shape**: one Next.js 16 deployment on Vercel (team `a47-media`), one Supabase project (`cfsktcwxalknmohpuocg`), one VPS running the video worker (`/worker`, Express + FFmpeg + Remotion), plus scheduled work through Vercel Cron hitting `/api/cron/*`. All LLM/vision/search goes through OpenRouter; video/image/TTS providers are called direct. Agent chat runs as one durable Vercel WorkflowAgent run per human instruction; see [Durable Agent Runtime](#durable-agent-runtime-workflowagent-jul-2026).

---

## Product Surfaces (post dashboard-consolidation, Jul 2026 — #416/#417)

The deployment contains a consumer product and a restricted agency product. Their shared infrastructure must not be mistaken for a shared product journey (plan `docs/plans/2026-07-21-002-*.md`):

| Surface | Audience | Contents |
|---------|----------|----------|
| `(marketing)` | Public | a47media.com: `/`, `/how-it-works`, `/solutions/*`, `/customers`, `/company`, `/contact`, `/investors`, legal |
| `/dashboard` | Consumer-facing users | Consumer generation platform: supported AI studio tools **AI Videos, AI Images, and AI Voice**, plus their shared media library and supporting account surfaces. Legacy Story Studio, Reels, and AI Avatar routes may remain but are retired and unsupported. |
| `/mission-control` | Internal staff + explicitly whitelisted workbench users | Invite-only cross-client operations dashboard (stat cards, attention queue, agent activity, ops alerts) |
| `/w/[workspaceId]` | Authorized workbench users | Invite-only client workspace: Chat + Feed, Content Library, Brand, Automations, Config tabs; `video/[id]` smart assembly |

**Redirects (replace-don't-delete convention)**:
- `/dashboard/create` → `/dashboard/ai-videos` — the 6-step wizard was retired (#370); the personal-workspace agentic "Create" entry was retired in consolidation (R7). Ad-hoc creative work happens in the standalone studio tools; agentic work lives inside a client workspace.
- `/dashboard/clients` → `/mission-control` (stub kept for bookmarks, R11).
- `/dashboard/brand-rag` → redirect only (Brand RAG removed — see Removed Subsystems).

**Consolidation mechanics worth knowing**: legacy `automations` rows were paused and rebuilt as workspace-scoped agent-driven jobs — the instruction lives in `selection_criteria.instruction`, the workspace's approved brand identity acts as the lens, and `format_spec_id` went nullable (`20260721_workspace_automations.sql`, applied to prod 2026-07-21). `agent_tasks.trigger_type` (`chat | automation | cron`) already admitted `automation`.

---

## Content Pipelines at a Glance

| Pipeline | Surface | Engine | Key tables | Deep doc |
|----------|---------|--------|-----------|----------|
| Agent content (search → angle → storyboard → content) | `/w/[workspaceId]` chat | Agent loop (SSE, `maxDuration=300`), tools in `src/lib/agent/` | `runs`, `artifacts`, `content_outputs`, `agent_tasks`, `agent_conversations`, `agent_messages` | AGENT-ARCHITECTURE.md |
| Agent-native multi-scene video (phase 1) | workspace chat / video assembly | `src/lib/agent/video/` + stitch worker | `runs.storyboard`, `content_outputs`, `ai_video_generations` | AGENT-ARCHITECTURE.md |
| AI Videos (T2V/I2V/R2V) | `/dashboard/ai-videos` | provider routes + webhook/poll CAS | `ai_video_generations` | AI-VIDEOS.md |
| AI Images | `/dashboard/ai-images` | Seedream 5.0 / 5.0 Pro / GPT Image 2 | `ai_image_generations` | this doc (canonical) |
| **Retired legacy: Story Studio** | `/dashboard/story-studio` | Unsupported; code and data remain pending safe removal | `story_projects`, `story_episodes`, `story_scenes`, `story_shots`, `story_shot_references`, `story_reference_assets` | STORY-STUDIO.md |
| **Retired legacy: Reels + Paper Explainer** | `/dashboard/reels` | Unsupported; code and data remain pending safe removal | `ugc_reels` | UGC-REELS.md |
| Podcasts (ENG-243 retirement REVERTED) | `/dashboard/podcasts` + `/api/podcasts/*` — live (#524 was reverted by team direction) | article selection → episode audio; the generate route reads the lens through the shared lens assembly (R27 · #533) | `podcast_episodes`, `podcast_episode_articles` | this doc |
| Classic video pipeline | `/dashboard/video` | VPS worker (Express + FFmpeg + Remotion) | `videos`, `video_types`, `video_overlay_templates`, `presenters`, `video_voices` | VIDEO-PIPELINE.md |
| Feed (articles → clusters → idea cards) | `/dashboard/articles`, workspace feed | crons: `feed-ingest`, `feed-embed`, `feed-cluster`, `feed-build`, `classify-articles` | `feed_articles`, `feed_cluster_centroids`, `feed_idea_cards` | this doc |
| Graphics (Seedream-native) | workspace + studio | `render-native-graphic`, `infographic-image`, server-side text overlays | `content_outputs` | CAROUSEL.md (surviving path) |
| Social publishing | library publish modal + workspace publish dialog | Post for Me (6 platforms) | `social_connections` (workspace-scoped), `content_output_posts` | SOCIAL-POSTING.md |
| Compliance review | workspace (regulated clients) | rulesets + approvals + HMAC audit chain + WORM export | `compliance_*` (9 tables) | this doc |
| Brand identity | workspace Brand tab | brand-kit ingest + research + editorial guidelines | `brand_kits`, `brand_kit_assets`, `brand_kit_ingest_runs`, `brand_research_runs`, `brand_documents`, `brand_memory`, `editorial_guidelines(+_versions)` | WORKSPACE-MODEL.md |

---

## Database Schema

### Core content model

```mermaid
erDiagram
    publishers ||--o{ lenses : "owns"
    publishers ||--o{ brand_kits : "owns"
    publishers ||--o{ automations : "owns"
    publishers ||--o{ notifications : "receives"
    publishers ||--o{ runs : "creates"
    publishers ||--o{ news : "searches (user_search)"
    publishers ||--o{ saved_articles : "saves"
    publishers ||--o{ social_connections : "connects"
    publishers ||--o{ credits : "balance"
    publishers ||--o{ client_workspaces : "created_by"

    lenses ||--o{ lens_versions : "versioned"
    lenses ||--o{ runs : "applies_to"
    news ||--o{ runs : "source_for"
    format_specs ||--o{ runs : "defines_format"
    runs ||--o{ artifacts : "generates"
    runs ||--o{ content_outputs : "produces"
    content_outputs ||--o{ content_output_posts : "posts_to"
    client_workspaces ||--o{ agent_tasks : "runs"
    client_workspaces ||--o{ agent_conversations : "chats"
    client_workspaces ||--o{ editorial_guidelines : "approves"

    publishers {
        uuid id PK "query with .eq('id', user.id)"
        text name
        timestamptz created_at
    }

    lenses {
        uuid id PK
        uuid publisher_id FK
        text name
        timestamptz archived_at "soft-delete — always .is('archived_at', null)"
    }

    lens_versions {
        uuid id PK
        uuid lens_id FK
        int version_number
        jsonb json_payload "6 sections"
        boolean is_current
        boolean is_definitive
    }

    news {
        uuid id PK
        int news_id UK "editorial=sequential, user_search=epoch+random"
        text title
        text source_type "editorial | user_search"
        uuid publisher_id FK "NULL for editorial"
        text search_keyword "user_search only"
    }

    format_specs {
        uuid id PK
        text name
        text category "video | audio | text | graphic"
        jsonb specs
    }

    runs {
        uuid id PK
        uuid publisher_id FK
        int news_id FK
        uuid lens_id FK
        uuid format_spec_id FK
        jsonb storyboard "agent-native video (20260718)"
        text status
    }

    artifacts {
        uuid id PK
        uuid run_id FK
        text artifact_type "angles | storyboard"
        jsonb content
        int version_number
        boolean is_active
    }

    content_outputs {
        uuid id PK
        uuid run_id FK
        jsonb content
        jsonb carousel_structure
        jsonb carousel_copy
        text[] generated_image_urls
        int version_number
        boolean is_current
    }

    content_output_posts {
        uuid id PK
        uuid content_output_id FK
        text platform
        text status "queued|uploading|completed|failed — SOURCE OF TRUTH for posting"
        text external_id
        text url
    }

    social_connections {
        uuid id PK
        uuid publisher_id FK
        text platform "youtube|tiktok|facebook|instagram|x|linkedin"
        boolean connected
        timestamptz expires_at
    }

    automations {
        uuid id PK
        uuid publisher_id FK
        uuid client_workspace_id FK "workspace-scoped since consolidation"
        jsonb selection_criteria "agent jobs carry .instruction"
        uuid format_spec_id FK "NULLABLE since U12 (20260721)"
        text status "legacy rows paused Jul 2026"
    }

    notifications {
        uuid id PK
        uuid publisher_id FK
        text type
        boolean is_read
    }

    credits {
        uuid id PK
        uuid publisher_id "one row per publisher"
        int balance "in supabase_realtime — no sensitive columns"
    }

    client_workspaces {
        uuid id PK
        uuid created_by FK "authorization: created_by = actor OR is_staff(actor)"
        text onboarding_status "onboarding → onboarded (server-managed)"
    }
```

### Domain table groups (full inventory)

Live schema = `supabase/baseline/0001_public_schema.sql` + `supabase/migrations/` (live tree). `migrations-archive/` is historical; `prepared/` is staged-not-applied. Details per domain live in the linked docs.

| Domain | Tables | Doc |
|--------|--------|-----|
| Workspace & agent | `client_workspaces`, `client_workspace_audit_log`, `agent_conversations`, `agent_messages`, `agent_tasks`, `agent_runtime`, `workspace_content_stats`, `workspace_cost_ledger` | WORKSPACE-MODEL.md |
| Brand identity | `brand_kits`, `brand_kit_assets`, `brand_kit_ingest_runs`, `brand_research_runs`, `brand_documents`, `brand_memory`, `editorial_guidelines`, `editorial_guideline_versions` | WORKSPACE-MODEL.md |
| Story Studio (**retired legacy**) | `story_projects`, `story_episodes`, `story_scenes`, `story_shots`, `story_shot_references`, `story_reference_assets` | STORY-STUDIO.md |
| Reels (**retired legacy**) | `ugc_reels` | UGC-REELS.md |
| Video (classic + AI) | `videos`, `video_types`, `video_overlay_templates`, `video_voices`, `video_ae_snapshots`, `video_checkpoint_decisions`, `video_engagement`, `video_post_pipeline_edits`, `video_session_feedback`, `ai_video_generations` | VIDEO-PIPELINE.md / AI-VIDEOS.md |
| Voices + retired avatar legacy | `presenters`, `presenter_backgrounds`, `presenter_composites`, `cloned_voices`, `tts_voices`, `voice_samples`, `ai_avatar_generations` | AI-VIDEOS.md |
| Images | `ai_image_generations` | this doc |
| Feed | `feed_articles`, `feed_cluster_centroids`, `feed_idea_cards` | this doc |
| Podcasts (ENG-243 retirement reverted) | `podcast_episodes`, `podcast_episode_articles` — read and written by the live `/api/podcasts/*` routes | this doc |
| Compliance | `compliance_rulesets`, `compliance_rules`, `compliance_ruleset_snapshots`, `compliance_pieces`, `compliance_approvals`, `compliance_audit_log`, `compliance_audit_chain_head`, `compliance_workspace_config`, `compliance_workspace_approvers` | this doc |
| Billing | `credits`, `credit_transactions` | this doc |
| Social | `social_connections`, `content_output_posts` | SOCIAL-POSTING.md |
| Ops & misc | `ops_alerts`, `api_lease_locks`, `api_keys`, `user_preferences`, `run_articles`, `prompt_versions`, `vid_skill_brand_pack_audit`, `client_interviews`, `agency_leads`, `investor_inquiries` | this doc |

**Dropped (Jul 2026)**: `templates`, `system_templates`, `system_template_layers`, `figma_templates`, `figma_template_layers` (`20260720_drop_figma_template_tables.sql` — the Figma retirement), `document_chunks` (Brand RAG removal). `video_templates` is DEPRECATED (2 rows, no code reads it) but not dropped.

---

## Security & Authorization

```mermaid
graph TB
    subgraph "Authentication"
        Auth["Supabase Auth (email/password + OAuth)"]
        Middleware["src/middleware.ts — @supabase/ssr cookie session refresh"]
    end

    subgraph "Authorization"
        RLS["Row-Level Security on all user tables"]
        Predicate["Workspace predicate (ONE rule):<br/>created_by = actor OR is_staff(actor)<br/>resolveWorkspaceActor()"]
        Onboard["Onboarding gate:<br/>onboarding_status='onboarding' locks workspace<br/>until the Master Lens reaches Definitive → 'onboarded'<br/>(read via isWorkspaceUnlocked, fails closed)"]
    end

    subgraph "Privileged paths"
        Service["createServiceClient() — RLS bypass"]
        SecDef["SECURITY DEFINER RPCs:<br/>REVOKE FROM authenticated, PUBLIC;<br/>GRANT TO service_role only"]
    end

    Auth --> Middleware --> RLS
    RLS --> Predicate
    Predicate --> Onboard
    Service -.-> RLS
    SecDef -.-> RLS
```

- **Workspace authorization — ONE predicate** (`resolveWorkspaceActor()` in `src/lib/workspace/resolve-workspace-actor.ts`): `created_by = actor OR is_staff(actor)`. Every workspace surface gates on it — chat, conversations, messages, ContentFeed, automations, brand kit — and **agent tool executors re-verify it per side-effecting call**, acting as `agent_tasks.triggered_by`, never the creator/service identity. The old `createWorkspaceScopedClient` is DELETED. Full rationale: WORKSPACE-MODEL.md.
- **Onboarding gate** (moved by U9a/ENG-238, 2026-08-05): `client_workspaces.onboarding_status` is server-managed via a `BEFORE INSERT OR UPDATE` trigger (client writes blocked); `onboarding` locks the workspace until its **Master Lens is promoted to Definitive** → `onboarded`. Guideline approval no longer flips it. Both halves of the gate read one predicate, `isWorkspaceUnlocked()`, which **fails CLOSED**. Grandfathered 2026-07-16. Full rationale: WORKSPACE-MODEL.md.
- **Clients-section `SECURITY DEFINER` RPCs**: must `REVOKE … FROM authenticated, PUBLIC` + `GRANT TO service_role` only — otherwise `p_user_id` audit forgery is possible. `REVOKE FROM PUBLIC` alone is insufficient for tables (default privileges re-grant anon/authenticated, including TRUNCATE, which RLS does not police) — assert the grant, not the policy.
- **RLS shape**: owner-scoped CRUD on user tables (`publishers` queried `.eq('id', user.id)` — its `publisher_id` column is always NULL); `news` is `editorial=all, user_search=owner`; `brand_kits` are workspace-scoped since `20260720_brand_kits_workspace_rls.sql` (also keep the `.eq('publisher_id', user.id)` filter + PGRST116 handling on legacy paths).
- **Service role usage** (`createServiceClient()`): webhook handlers, cron jobs, DB-trigger functions, credit deductions, and cross-workspace staff reads after a predicate pre-flight.
- **Realtime exposure**: `credits` and `content_outputs` are in the `supabase_realtime` publication — every column ships to the browser on UPDATE. No sensitive columns on either (see Stress Test & Realtime notes).

---

## House Lens System

The House Lens is the brand-voice filter that turns generic news into masthead-specific content. The **6-section JSON model survives**; the standalone wizard UX does not.

### 6 Fixed Sections (`lens_versions.json_payload`)

1. **Brand Voice & Personality** — who they are, credentials, values, communication style
2. **Target Audience** — demographics, psychographics, pain points, needs
3. **Topics Covered** — themes, subjects, industries, areas of focus
4. **Tone & Style** — writing tone, formality, vocabulary, stylistic preferences
5. **Editorial Perspective** — unique angle, stance on issues, worldview
6. **Content Goals** — what content should achieve, how readers should think/feel/act

### Storage & versioning

- JSON-first in `lens_versions.json_payload`; bidirectional markdown ↔ JSON conversion for AI compatibility; draft → test → refine → definitive workflow. Always filter `.is('archived_at', null)` (soft delete).
- **`is_definitive` is a COLUMN on `lens_versions`, never a payload key.** It used to be duplicated into `json_payload` at generate time; nothing kept the copy in sync (both writers that move the column — `promote_master_to_definitive` and `master-lens-saver`'s sibling-demote — are column-only), so it drifted in both directions on prod, including rows where an unapproved Draft rendered as Definitive. ENG-173 deleted the copy; do not reintroduce it.

### Where lenses live now (Jul 2026)

- Lens authoring happens **per client workspace**: `/dashboard/clients/[workspaceId]/qa-lens` and `…/sample-lens` (with print views), and the workspace **Brand** tab (`/w/[workspaceId]/brand`).
- The agent path **does** read the lens: `loadBrandIdentity` resolves the workspace's lens through `resolveApprovedLensVersion` and puts the whole approved document into the agent's brand document (ENG-235/236, Aug 2026). The brand kit and approved editorial guidelines sit alongside it, not instead of it. Agent-driven automations still write `lens_id = NULL` on the `runs` row — that is about which run a lens version is pinned to, not about whether the agent sees the voice.
- A read-only export of the merged voice exists at `GET /api/v1/clients/[workspaceId]/master-lens.md` (token: `MASTER_LENS_EXPORT_TOKEN`).
- **Removed**: the standalone `/dashboard/lens` wizard + `/api/lens/*` + `src/components/lens/` (retired with the Figma/lens-wizard retirement, #408/#411, Jul 2026).

---

## AI Integration Patterns

```mermaid
graph TB
    subgraph "Primary AI (OpenRouter)"
        Claude[Claude Sonnet 4.5<br/>Default Model]
        ClaudeUse[Agent loop, angles, storyboards,<br/>content, refinement,<br/>lens & guideline generation]
    end

    subgraph "Search AI"
        GrokOnline[Grok :online<br/>GROK_SEARCH_MODEL]
        GrokUse[Live web search<br/>X/Twitter search]
        DeepResearch[Deep research<br/>Multi-turn]
        TavilyS[Tavily — agent research_topic]
    end

    subgraph "Infographic AI (Seedream 5.0)"
        SeedreamField[Seedream 5.0<br/>Text-free visual field]
        OverlayText[Overlay draws text<br/>infographic-image.ts]
    end

    subgraph "Prompt Architecture"
        System[System Prompt<br/>Role & Rules]
        User[User Prompt<br/>Context + Task]
        Response[JSON Response<br/>with parseAIResponse()]
    end

    Claude --> ClaudeUse
    GrokOnline --> GrokUse
    GrokOnline --> DeepResearch
    Claude --> Summarize[Summarization]
    SeedreamField --> OverlayText

    ClaudeUse --> System
    GrokUse --> System
    System --> User
    User --> Response
```

### Model Selection

All LLM/vision/search via OpenRouter; video/image/TTS direct to provider.

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 via OpenRouter |
| Vision (docs/images) | Llama 4 Maverick via OpenRouter |
| Vision (enhance-prompt, extraction) | Gemini 2.5 Flash (`GEMINI_FLASH_MODEL` — never hardcode the string) |
| Search | Grok 4.3 `:online` (`GROK_SEARCH_MODEL` from `@/lib/ai` — never hardcode the string) |
| Web search (enhance-prompt) | Perplexity Sonar via OpenRouter |
| Agent research | Tavily + Grok (`research_topic`) |
| Topic classifier | Claude Haiku 4.5 via OpenRouter |
| TTS (stock) | Qwen3-TTS-Instruct-Flash (DashScope) |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 (Ali/Aisha) |
| TTS (ElevenLabs) | eleven_multilingual_v2 (Ali=Liam, Aisha=Chelsie); retired legacy paper-explainer code also uses **v3 with-timestamps** |
| I2V | HeyGen Engine IV ($0.10/s, 1080x1920) — OmniHuman 1.5 fallback via `PRESENTER_PROVIDER` |
| T2V (Seedance 1.5) | BytePlus `seedance-1-5-pro-251215` — hidden from UI |
| T2V (Seedance 2.0) | BytePlus `dreamina-seedance-2-0-260128` — multimodal refs, 720p only. `seedance-2-0-fast` implemented but `hidden: true` pending BytePlus account activation |
| T2V/I2V/R2V (Wan) | DashScope `wan2.7-{t2v,i2v,r2v}` — poll-only, no webhook |
| T2V/I2V/R2V (HappyHorse) | DashScope `happyhorse-1.0-{t2v,i2v,r2v}` — native audio |
| T2V (Gemini Omni Flash) | SYNCHRONOUS in-request (`maxDuration=300`), reupload before `completed` |
| T2I (Seedream) | BytePlus `seedream-5-0-260128` |
| T2I (Seedream Pro) | BytePlus `dola-seedream-5-0-pro-260628` — AI Images studio only, ≤10 refs, no batch/stream params |
| T2I (GPT Image 2) | OpenAI `openai/gpt-5.4-image-2` via OpenRouter — 280s timeout, 1 image/req |

**Cross-cutting AI gotchas** (details in CLAUDE.md): `parseAIResponse()` has a fallback regex; OpenRouter wraps upstream 429/502 as HTTP 200 + `{"error"}` — check `data.error` before `choices`; carousel maxTokens ≥8192 (4096 → silent `jsonrepair` data loss); call everything through `callOpenRouter()` from `@/lib/ai` — no direct provider SDKs.

### Prompt Organization

`src/lib/ai/` — ~50 modules. The load-bearing groups:

```
src/lib/ai/
├── openrouter.ts              # callOpenRouter(), parseAIResponse()
├── wizard-prompts.ts          # GENERATE_ANGLES, GENERATE_STORYBOARD, GENERATE_CONTENT (agent pipeline)
├── carousel-prompts.ts        # GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY
├── infographic-prompts.ts     # INFOGRAPHIC_FIELD_PROMPT (live) + legacy GENERATE_INFOGRAPHIC_PROMPT
├── lens-prompts.ts            # SAMPLE_EXTRACTION_PROMPT, QA_GENERATION_PROMPT
├── editorial-guideline-prompts.ts  # workspace onboarding guidelines
├── search-prompts.ts          # SEARCH_SYSTEM_PROMPT, DEEP_RESEARCH_SYSTEM
├── research-topic.ts          # agent research_topic (Tavily + Grok)
├── text-prompts.ts            # blog, LinkedIn, newsletter, tweet-thread
├── story-studio/              # beats/script/references/storyboard builders + DRAMA_SUBGENRE_GUIDANCE
├── reel/                      # retired legacy reel + paper-explainer prompts pending removal
├── seedance-prompt-kit.ts     # withConstraintTail() — inline 'Avoid:' negatives, @Image N refs
├── ai-video-providers.ts      # provider registry (Seedance/Wan/HappyHorse/HeyGen/Gemini)
├── heygen-avatar-provider.ts / dashscope-video-provider.ts / gemini-video-provider.ts
├── seedream.ts / gpt-image.ts / dashscope-t2i.ts   # image providers
├── dashscope-tts.ts / elevenlabs-tts.ts / tts-provider.ts
├── embeddings.ts              # generateEmbeddings (feed-embed cron; pgvector — relocated from RAG)
└── index.ts                   # barrel exports
```

---

## Research, Search & Feed

- **Article search** (user-facing): `GET /api/search/news` (editorial + user_search corpus with the privacy filter `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`) and `POST /api/search/topic` (topic research → summarized articles into `news` with `source_type='user_search'`, `news_id = epoch+random` to avoid n8n collisions).
- **Agent research**: `research_topic` tool — Tavily + Grok `:online`, writes cited sources that are later attached to published content (see research-source provenance below).
- **Research-source provenance (in progress, Jul 2026)**: agent content cites its research sources at publish (footnote/caption + a hard gate) across all formats incl. video via optional `article_id`. `content_output_sources` migration `20260721_add_content_output_sources.sql` is in the live tree; the feature wiring landed 2026-07-21. Verify the migration is applied to prod before relying on it.
- **Feed pipeline**: crons `feed-ingest` → `feed-embed` (pgvector embeddings via `src/lib/ai/embeddings.ts`) → `feed-cluster` (`feed_cluster_centroids`) → `feed-build` (`feed_idea_cards`); `classify-articles` tags the corpus (Haiku 4.5). Feed logic in `src/lib/feed/` (`build.ts`, `rank.ts`, `localize.ts`, `sources.ts`).

---

## Credits, Billing & Rate Limits

- **Model**: `credits` (balance per publisher) + `credit_transactions` (ledger). Default signup grant: **30 credits** (`src/lib/credits/constants.ts`). Workspace credits via `src/lib/workspace/init-credits.ts`; spend tracked in `workspace_cost_ledger`.
- **Stripe**: checkout via `POST /api/checkout/session`; webhook `/api/webhook/stripe`; five price tiers (`STRIPE_PRICE_{STARTER,BASIC,STANDARD,PRO,ENTERPRISE}`). SDK pinned (`apiVersion`); live key in Vercel prod env.
- **AI-video spend pattern** (safety-critical — full detail in AI-VIDEOS.md): upfront `deduct_credits` → **refund on failure**; webhook + poll claim via CAS `processing → downloading`; Gemini Omni Flash charges the 10-credit cap upfront and refunds down to observed `outputSeconds`; HeyGen refunds via `refundAvatarCredits`.
- **Rate limiting**: per-user concurrency caps via env (`MAX_USER_CONCURRENT_IMAGES` default 4, `MAX_USER_CONCURRENT_JOBS`, `MAX_GLOBAL_CONCURRENT_JOBS` default 10 for BytePlus, `MAX_HEYGEN_CONCURRENT`, `MAX_USER_HOURLY_AVATARS`, `MAX_STORY_LLM_PER_HOUR`, `MAX_VIDEO_UPLOADS_PER_HOUR`); `src/lib/rateLimit.ts`; long-running generate routes serialize with `withAdvisoryLock` (see Database Operational Gotchas).

---

## Background Jobs (`/api/cron/*`)

All cron routes are Vercel Cron–invoked and gated by `CRON_SECRET`.

| Cron | Purpose |
|------|---------|
| `feed-ingest` / `feed-embed` / `feed-cluster` / `feed-build` | Feed pipeline (ingest → embed → cluster → idea cards) |
| `classify-articles` | Topic classification of the article corpus |
| `automation` | Workspace automation runner (agent-driven; CAS + budget guard since #416) |
| `ai-video-queue` / `ai-video-reupload` / `poll-byteplus` / `poll-dashscope` | Video generation queue drain, provider polling fallback, CDN→Supabase reupload |
| `ai-avatar-reupload` | **Retired legacy:** Avatar video reupload pending safe shutdown/removal |
| `ai-videos-cleanup-uploads` | Orphan upload cleanup (`AI_VIDEOS_ORPHAN_TTL_DAYS`, `AI_VIDEOS_CLEANUP_MAX`) |
| `agent-video-drain` | Drain supported agent-video jobs |
| `story-shot-queue` / `reels-drain` | **Retired legacy:** queue drains retained until safe shutdown/removal |
| `ingest-reconcile` | Reconcile ingestion state |
| `poll-postforme-posts` | Social post status polling (Post for Me) |
| `compliance-audit-anchor` | Anchors the compliance audit hash chain |

---

## Removed Subsystems

Short institutional-memory notes; git history has the full content.

- **6-step content wizard + Runs API (removed Jul 2026)** — `src/components/wizard/`, `src/app/api/runs/**`, `/dashboard/create` flow. Retired in #370; `/dashboard/create` is now a redirect to `/dashboard/ai-videos`. The `runs`/`artifacts`/`content_outputs` data model survives as the agent pipeline's backing store; angle/storyboard/content generation now runs through the agent loop (`src/lib/agent/`, prompts in `wizard-prompts.ts`) and the automation orchestrator (`src/lib/automation/`). `src/lib/wizard/` retains only `format-config.ts` + `serialize-content.ts` for output serialization.
- **Figma template engine (removed Jul 2026)** — the whole Figma integration: `src/lib/figma/`, `src/components/figma/`, `src/app/api/figma/`, the Python Figma backend (`72.62.254.27:8200`), `user_templates` upload flow, Konva `FigmaSlideDisplay`/`CarouselEditor`, and the five DB tables (`templates`, `system_templates(+_layers)`, `figma_templates(+_layers)`), dropped by `20260720_drop_figma_template_tables.sql`. Retired in #408/#411 (191 files, −42k LOC). What survives: the Seedream-native graphics path (`render-native-graphic`, `infographic-image`, server-side text overlays) and two carousel routes kept solely for the external n8n bridge (see below). Historical detail: CAROUSEL.md.
- **Standalone lens wizard (removed Jul 2026)** — `/dashboard/lens`, `/api/lens/*`, `src/components/lens/`. Lens authoring moved into client workspaces (see House Lens System).
- **Social Post Creator (removed Jul 2026)** — the `/api/social-post/*` routes and client-side Konva poster composer; publishing consolidated into the Library publish modal (SOCIAL-POSTING.md).
- **Brand RAG (removed Jul 2026 — extracted from CLAUDE.md)** — `src/lib/rag/**`, the 10 `/api/rag/*` routes, `/api/search/brand`, the 8 `src/components/rag/*` components and the `document_chunks` table are all deleted. It leaked across clients: `searchBrandKnowledge` filtered `{ uid: userId }` — keyed to the **publisher**, not the workspace — so every document a staff member had ever uploaded, for *any* client, was pooled into one index and dropped into whichever client's system prompt was being built. `/dashboard/brand-rag` survives only as a redirect. Two things were **relocated, not deleted** — do not re-delete them: `generateEmbeddings` → `src/lib/ai/embeddings.ts` (the feed-embed cron needs it, and **pgvector stays**: `feed_articles.embedding` + `feed_cluster_centroids.centroid` are live), and the SSRF guard → `src/lib/net/safe-fetch.ts` (`reels/from-url` fetches attacker-supplied URLs through it).

---

## n8n Carousel Bridge (legacy, still live)

The only surviving n8n integration generates carousel slide images for the **external** n8n pipeline:

- `POST /api/webhook/n8n-images` — proxy that MUST `await` the n8n response. `imageUrls`/`sourceImageUrls` MUST be JSON arrays; `sourceImageUrls` needs the `/public/` prefix — never external URLs.
- `POST /api/webhook/n8n-callback` — persists `generated_image_urls` + injects `sourceImageUrls`.
- `POST /api/carousel/[runId]/render-slide` and `/api/carousel/upload-image` — kept solely for this bridge; `render-slide` still proxies to the legacy Figma backend (`FIGMA_API_URL`) and writes to `GraphicEdits/{runId}/` specifically to avoid the storage trigger.
- Fire-and-forget + progressive polling pattern. `generated_image_urls` is maintained two ways: the DB trigger `on_graphic_image_upload()` re-aggregates on storage upload to the `A47` bucket (`Graphic/{run_id}-slide-{N}.png`), and the n8n-callback route also writes the array directly.

---

## Tech Stack Details

### Frontend

| Technology | Version | Purpose |
|------------|---------|---------|
| Next.js | 16.2.6 | App Router, SSR, API routes (dev runs `--webpack` + 8GB heap; Turbopack OOMs on Konva/canvas deps) |
| React | 19.2 | UI components, client state |
| TypeScript | 5.3 | Type safety |
| TailwindCSS | 3.4 | Utility-first styling (+ shadcn/ui new-york, Radix, Lucide) |
| Zustand | 4.5 | Client state management |
| React Query | 5.17 | Server state, caching |
| @xyflow/react | 12.11 | Retired legacy Story Studio node canvas pending removal |
| Konva + react-konva | 10.2 / 19.2 | Carousel/studio canvases (legacy surfaces) |
| GSAP + Framer Motion | — | Marketing motion |
| Vitest | 4.1 | Unit/integration tests (`npm test`, `test:run`, `test:integration`) |

### Backend

| Service | Technology | Purpose |
|---------|-----------|---------|
| Database | Supabase PostgreSQL + pgvector | Primary data store, embeddings |
| Auth | Supabase Auth (`@supabase/ssr`) | Email/password + OAuth, cookie sessions via middleware |
| Storage | Supabase Storage + Volcengine TOS | Media files (`VIDEO_STORAGE_PROVIDER` switches video storage) |
| AI (LLM/vision/search) | OpenRouter | Single gateway — Claude, Grok, Llama, Gemini, Perplexity |
| AI (video) | BytePlus, DashScope, HeyGen, Gemini | Direct provider calls |
| AI (image) | BytePlus Seedream, OpenAI via OpenRouter | Direct + gateway |
| AI (TTS) | DashScope Qwen3, ElevenLabs | Stock + cloned voices |
| Agent research | Tavily | `research_topic` tool |
| Payments | Stripe | Checkout + webhooks |
| Email | Resend | Transactional (investor inquiries, notifications) |
| Social posting | Post for Me | 6 platforms (YouTube/TikTok/Facebook/Instagram/LinkedIn/X) |
| Legacy automation | n8n | Carousel image generation only |
| Video rendering | VPS worker (Express + FFmpeg + Remotion) | Classic pipeline |

### Design System

**Single source of truth: [DESIGN.md](../DESIGN.md)** (prescriptive for all UI). Short version:

- **One Editorial palette** across marketing AND product: cream `#F9FAFB`, ink `#1A1A1A`, **rust `#B8451E` the only saturated accent** (the old coral/navy "brand palette" is retired — logo-export only; teal sparingly as second chart series).
- **Flat, not SaaS**: hairline `border-editorial-rule` borders, no shadows, no glassmorphism, `--radius: 6px`; hover deepens a border. Light mode only.
- **Type**: Fraunces headlines + Inter body.
- Benchmark: `a47media.com`. Marketing posture = magazine; product posture = dense utility, same tokens.

---

## File Structure

```
/src
├── app/
│   ├── (marketing)/               # a47media.com — /, how-it-works, solutions/*, customers,
│   │                              #   company, contact, investors, privacy-policy, terms-of-service
│   ├── api/                       # ~40 route groups — see Component & File Path Index
│   ├── auth/                      # login / signup / callback
│   ├── dashboard/                 # consumer generation platform
│   │   ├── ai-videos/  ai-images/  ai-voice/   # supported AI studio tools
│   │   ├── story-studio/  reels/  ai-avatars/  # retired legacy surfaces pending removal
│   │   ├── video/  video-templates/  templates/  handbook/
│   │   ├── articles/  history/  automations/  notifications/  settings/  help/
│   │   ├── create/                # redirect → /dashboard/ai-videos (#370, consolidation R7)
│   │   ├── clients/               # redirect stub → /mission-control (R11)
│   │   └── brand-rag/             # redirect only (Brand RAG removed)
│   ├── mission-control/           # staff-only cross-client ops dashboard
│   ├── w/[workspaceId]/           # client workspace: page (chat+feed), library, brand,
│   │                              #   automations, config, video/[id] assembly
│   ├── layout.tsx  globals.css  fonts.ts  sitemap.ts  robots.ts  not-found.tsx
├── components/                    # one directory per surface:
│   │                              #   workspace, mission-control, ai-videos, ai-images, ai-voice,
│   │                              #   retired legacy: story-studio, reels, ai-avatars; plus feed, compliance, clients, brand,
│   │                              #   credits, marketing, video, video-assembly, video-templates, voices,
│   │                              #   dashboard, library, articles, history, automations, notifications,
│   │                              #   settings, help, handbook, content-display, auth, shared, ui
├── lib/
│   ├── agent/                     # agent loop, tools, tool-policy, workspace-context, confidence-scorer,
│   │                              #   media-bridge, video/ (agent-native video)
│   ├── ai/                        # providers + prompts (see Prompt Organization)
│   ├── api/                       # advisory-lock + shared API helpers
│   ├── automation/                # orchestrator (prepareRun/routeByFormat), executor, pipeline, scheduler
│   ├── workspace/                 # resolve-workspace-actor, staff-workspace-client, migration,
│   │                              #   cutover-verification, init-credits, provision-personal-workspace
│   ├── brand/                     # brand identity, personal-brand-kit, video-config, known-fonts
│   ├── story-studio/              # retired legacy pending safe removal
│   ├── reel/                      # retired legacy pending safe removal
│   ├── feed/                      # build, rank, localize, sources
│   ├── compliance/                # gate, audit-chain, audit-store, publish-guard, disclaimers
│   ├── credits/                   # constants + credit helpers
│   ├── social/                    # Post for Me client + shared posting helpers
│   ├── clients/  mission-control/  content/  search/  audio/  ingest/  email/
│   ├── net/                       # safe-fetch (SSRF guard — relocated from RAG)
│   ├── storage/                   # video upload, TOS client, completion handler
│   ├── supabase/                  # client.ts (browser), server.ts (server + service role)
│   ├── templates/                 # manifest-data (generated), carousel template helpers, enforceTextLimits
│   ├── webhooks/  validation/  db/  constants/  i18n/  og/  ops/  utils/
│   └── wizard/                    # LEGACY: format-config + serialize-content only
├── middleware.ts                  # Supabase SSR session refresh
└── types/
/worker                            # VPS video worker (Express + FFmpeg + Remotion) — see VIDEO-PIPELINE.md
/scripts                           # fetch-manifest.ts (prebuild), stress-test, lint guards
/supabase
├── baseline/                      # verified schema baseline (0001_public_schema.sql)
├── migrations/                    # live tree
├── migrations-archive/            # historical (DDL archaeology lives here — grep before trusting)
└── prepared/                      # staged, hand-run-by-operator only
```

---

## Integration Endpoints

### External Services

| Service | Endpoint | Purpose |
|---------|----------|---------|
| Supabase | `cfsktcwxalknmohpuocg.supabase.co` | Database + Auth + Storage |
| OpenRouter | `openrouter.ai/api/v1` | All LLM/vision/search |
| BytePlus ModelArk | Seedance/Seedream/OmniHuman | T2V, T2I, I2V |
| DashScope | Wan 2.7, HappyHorse 1.0, Qwen3-TTS | T2V/I2V/R2V, TTS |
| HeyGen | Avatar IV | **Retired legacy Avatar Studio** integration pending removal; verify classic-video ownership before removing shared credentials |
| ElevenLabs | multilingual v2 / v3 with-timestamps | TTS + cloned voices |
| Tavily | API | Agent research |
| Post for Me | `postforme.dev` | YouTube/TikTok/Facebook/Instagram/LinkedIn/X posting |
| Stripe | API + webhook | Billing |
| VPS video worker | `VIDEO_WORKER_URL` | Classic video pipeline |
| VPS stitch worker | `VIDEO_STITCH_WORKER_URL` | Agent-native video stitch |
| n8n | `n8n.srv1078519.hstgr.cloud/webhook/...` | Legacy carousel images |
| YT proxy | `YT_PROXY_URL` | YouTube B-roll fetch (worker) |
| Image scraper | `http://72.60.237.157:5002/scrape-images` | Hero-image scraping (search) |
| Apify | API + webhook | **Retired legacy** `reels/from-url` source scraping pending removal |

### Storage Buckets

| Bucket | Contents | Access |
|--------|----------|--------|
| `ai_videos` | AI-generated videos (permanent home after CDN reupload) | Public read |
| `ai-generated-images` | Supported AI images plus retired legacy story keyframes/references and motion boards pending removal | Public read |
| `ai_avatars` / `ai_avatar_uploads` | **Retired legacy:** generated avatars / user consent uploads pending safe removal | Mixed |
| `brand-kit-assets` | Workspace brand assets | Workspace-scoped |
| `agent-chat-attachments` | Transient agent-chat image uploads (`{workspaceId}/{uuid}.{ext}`; expired by the `chat-attachments-cleanup` cron, default 24h) | **Private, no storage policies** — service-role only behind route checks; previews via server-minted signed URLs. Created BY HAND in the dashboard (public-schema-only migration tree; same precedent as `brand-kit-assets`) |
| `reel-music` | **Retired legacy:** Reel backing tracks pending safe removal | Public read |
| `videos` | Classic pipeline output | Public read |
| `audio-files` | TTS/podcast audio | Public read |
| `avatars` | User profile avatars (`{user_id}/avatar.{ext}`) | User-owned |
| `video_overlay_templates` | Licensed AE `.aep` files | **Private — NEVER public** |
| `video_overlay_previews` | AE template previews | Public read |
| `video_gen_A47` | Internal template ZIPs + previews (`A47/templates/`) | Public read |
| `A47` | n8n carousel output (`Graphic/{run_id}-slide-{N}.png`) | Public read |

---

## Environment Variables

Significant vars actually referenced in code (grouped; test/eval-only vars omitted):

| Group | Variables |
|-------|-----------|
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (+ `SUPABASE_URL`/`SUPABASE_BUCKET` for scripts) |
| AI gateway | `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY` |
| BytePlus | `BYTEPLUS_API_KEY`, `BYTEPLUS_MODELARK_API_KEY`, `ARK_API_KEY` / `ARK_API_KEYS` (multi-account load balancing, N keys = N×10 concurrent), `BYTEPLUS_AK`/`BYTEPLUS_SK` (OmniHuman signing), `BYTEPLUS_WEBHOOK_SECRET` (optional — poll fallback), `MAX_GLOBAL_CONCURRENT_JOBS` (default 10), `MAX_USER_CONCURRENT_JOBS` |
| DashScope | `DASHSCOPE_API_KEY`, `DASHSCOPE_BASE_URL`, `DASHSCOPE_CONCURRENCY` (default 4) |
| HeyGen / retired Avatar Studio | `HEYGEN_API_KEY`, `HEYGEN_PHOTO_ID`(+`_ALI`/`_AISHA`), `PRESENTER_PROVIDER`, `MAX_HEYGEN_CONCURRENT`, `MAX_USER_HOURLY_AVATARS`, `AVATAR_STUDIO_ENABLED`, `AVATAR_CREDITS_PER_SECOND`, `AVATAR_MIN_CREDIT_FLOOR`, `AVATAR_PORTRAIT_CREDITS`; verify classic-video ownership before removing shared credentials |
| ElevenLabs | `ELEVENLABS_API_KEY` |
| Video storage | `VIDEO_STORAGE_PROVIDER`, `TOS_ACCESS_KEY`/`TOS_SECRET_KEY`/`TOS_ENDPOINT`/`TOS_REGION`/`TOS_BUCKET` (Volcengine TOS) |
| VPS workers | `VIDEO_WORKER_URL`/`VIDEO_WORKER_SECRET`, `VIDEO_STITCH_WORKER_URL`/`VIDEO_STITCH_WORKER_SECRET`, `ENABLE_BUNDLE_CACHE`, `SCENE_CONCURRENCY` (default 2), `WHISPER_BIN_PATH`/`WHISPER_MODEL_PATH`/`WHISPER_THREADS`/`WHISPER_TIMEOUT_MS`, `YT_PROXY_URL`/`YT_PROXY_SECRET`, `YOUTUBE_COOKIES_PATH`, `PEXELS_API_KEY`, `STORYBLOCKS_API_KEY`/`STORYBLOCKS_PROJECT_ID`/`STORYBLOCKS_USER_ID`, worker feature flags (`ENABLE_SMART_TIMESTAMPS`, `ENABLE_SMART_TRIM`, `ENABLE_TRANSITION_CLIPS`, `ENABLE_MULTI_ORIENTATION_BROLL`, `ENABLE_SPLIT_DIALOGUE`, `ENABLE_HIGHLIGHT_SNIPPETING`) |
| n8n (legacy) | `N8N_GRAPHIC_WEBHOOK_URL`, `N8N_CALLBACK_SECRET`, `FIGMA_API_URL` (only the surviving `render-slide` bridge route) |
| Retired legacy — Reels | `APIFY_API_KEY`/`APIFY_TOKEN`/`APIFY_WEBHOOK_SECRET`, `PAPER_EXPLAINER_ALLOWED_VOICE_IDS` |
| Social | `POSTFORME_API_KEY`, `POSTFORME_WEBHOOK_SECRET`, `LINKEDIN_CLIENT_ID`/`LINKEDIN_CLIENT_SECRET`/`LINKEDIN_REDIRECT_URI` (confidential-client, no PKCE), `X_CLIENT_ID`/`X_CLIENT_SECRET`/`X_REDIRECT_URI` |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_{STARTER,BASIC,STANDARD,PRO,ENTERPRISE}` |
| Compliance | `COMPLIANCE_AUDIT_HMAC_KEY`(+`_VERSION`, `COMPLIANCE_AUDIT_HMAC_KEYS` rotation), `COMPLIANCE_WORM_{BUCKET,REGION,ACCESS_KEY_ID,SECRET_ACCESS_KEY}` |
| Retired legacy — Story Studio | `MAX_STORY_LLM_PER_HOUR`, `MAX_STORY_PROJECTS`, `MAX_SWAP_FRAME_PER_HOUR` |
| Ops | `CRON_SECRET`, `RESEND_API_KEY`, `GITHUB_TOKEN` (Vercel build; ~90-day expiry breaks all builds), `NEXT_PUBLIC_ADMIN_USER_IDS`, `NEXT_PUBLIC_ADMIN_UPLOAD_PASSWORD`, `INTERNAL_TEMPLATE_PASSWORD` (server-only), `MASTER_LENS_EXPORT_TOKEN`, `INVESTOR_NOTIFY_FROM`/`INVESTOR_NOTIFY_TO`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`/`GOOGLE_PRIVATE_KEY`/`GOOGLE_SHEET_ID` |
| App | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL`, `BASE_URL`, `PUBLIC_BASE_URL`, `MAX_USER_CONCURRENT_IMAGES` (default 4), `MAX_VIDEO_UPLOADS_PER_HOUR`, `AI_VIDEOS_ORPHAN_TTL_DAYS`, `AI_VIDEOS_CLEANUP_MAX` |

---

## Development Workflow

```bash
npm run dev        # :3000 — next dev --webpack with 8GB heap (Turbopack OOMs on Konva/canvas deps)
npm run build      # prebuild fetches template manifest from GitHub first (fails LOUD in CI)
npm test           # Vitest watch; npm run test:run (single: npx vitest run path/to/file.test.ts)
npm run test:integration   # integration config (baseline-seeded schema replay)
npm run lint:rpc-guard     # RPC try/catch guard
npx supabase start # local Supabase (optional)
```

**Deployment**: Vercel team `a47-media`, project `a47-newsroom-platform-andre`; push to `main` auto-deploys; Node 24.x. Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components. `serverActions.bodySizeLimit: 100mb` covers Server Actions ONLY — API routes cap at 4.5MB on Vercel, so large uploads must use a Server Action. Next 16 build fails on any non-handler export from a `route.ts` (tsc misses it — caught at build).

**DDL convention**: migrations are hand-run by the operator, never auto-applied. Stage in `supabase/prepared/`, apply, then graduate into `supabase/migrations/` so the replay/integration harnesses match prod. New server-managed columns need a migration `CREATE OR REPLACE`-ing the relevant guard trigger.

### Typical flows

- **Studio content**: open the tool (`/dashboard/ai-videos` etc.) → configure → submit → insert-first DB row → provider call → webhook/poll completion → CDN reupload → ready.
- **Agent content**: open `/w/[workspaceId]` → chat the instruction → agent loop runs tools (research → angles → storyboard → content) → outputs land in the ContentFeed → approve/publish from the Library.
- **Automation**: create in workspace Automations tab → `cron/automation` executes on schedule as an `agent_tasks` row (`trigger_type='automation'`).

---

## Performance Considerations

### Frontend

- **Code splitting**: route-based (Next.js automatic); the retired legacy Story Studio canvas uses `next/dynamic { ssr:false }` inside a `'use client'` component until removal (Next 16 rule).
- **Caching**: React Query stale-while-revalidate; workspace feed uses cursor pagination (validate ISO timestamp + UUID before interpolating into PostgREST filters — injection risk).
- **Known gap (P3)**: no virtualization for large content lists — mobile scroll perf suffers on big feeds.

### Backend

- **Connection pooling**: Supabase pooler; long routes use the row-lease advisory lock, never session-scoped `pg_advisory_lock` (leaks under PgBouncer — see Database Operational Gotchas).
- **Indexes**: on `publisher_id`, `news_id`, `run_id`, `artifact_type`, workspace FKs; RLS policies ride indexed FKs.
- **AI**: retry with exponential backoff; OpenRouter 200-wrapped errors checked before `choices`; bounded concurrency via env caps; `.in()` queries chunked via `queryInChunks()` (50/batch).

### AI Cost Management (LLM side)

| Operation | Model | Tokens (avg) | Cost |
|-----------|-------|--------------|------|
| Angles | Claude Sonnet 4.5 | ~2K | ~$0.02 |
| Storyboard | Claude Sonnet 4.5 | ~3K | ~$0.03 |
| Content | Claude Sonnet 4.5 | ~4K | ~$0.04 |
| Refinement | Claude Sonnet 4.5 | ~2K | ~$0.02 |
| Research/search | Grok `:online` / Tavily | ~1–5K | ~$0.005–0.025 |

Media generation (video/image/TTS) is provider-metered and credit-gated — see AI-VIDEOS.md for per-provider rates.

---

## Error Handling

- **API shape**: `{ success: true, data }` / `{ error: "message" }`; provider-specific error taxonomy in `src/lib/ai/video-error-categories.ts`; moderation fallback in `src/lib/ai/moderation-fallback.ts`; failed generations reconciled by `reconcile-generation-failure.ts` (credit refund path).
- **Frontend**: banner errors, previous-data persistence (don't hide valid data on error), bounded automatic retry for transient failures, specific messages (no generic "Something went wrong").
- **Database**: PGRST116 → empty state; RLS 403 → auth redirect; constraint 409 → user-friendly message. Inserts that fail on a widened CHECK constraint (23514) must refund credits — see the `ai_image_generations` trap below.

---

## Monitoring & Logging

- **Logger**: `src/lib/utils/logger.ts` — `logger.info/error/warn` with structured context.
- **Ops alerts**: `ops_alerts` table + `/api/mission-control/ops-alerts` surface Mission-Control-level operational alerts (created `20260719_create_ops_alerts.sql`); refund-failure reporting wires into it.
- **Key metrics**: content-generation success rate and duration, AI token usage/error rate, provider completion latency (webhook vs poll), wizard→agent task completion, automation run success.

---

## Active Issues

- **DashScope webhook gap (P2)**: Wan completion relies on 60s polling — may rate-limit at 500+ jobs; prefer Seedance at scale.
- **API timeout (P2)**: `src/app/api/runs/[id]/storyboard/route.ts` lacks a `maxDuration` export — Vercel may kill long AI calls. (Route lives under the automation/orchestrator paths post-wizard-retirement; verify before extending.)
- **List virtualization (P3)**: large feeds scroll poorly on mobile.

---

## Durable Agent Runtime (WorkflowAgent, Jul 2026)

The shipped runtime is Vercel WorkflowAgent. One human instruction creates one durable
`agent_tasks` row and one Workflow run. The browser reconnects by the A47 task ID; vendor run IDs stay
private. Supabase owns conversations, messages, task/audit state, approvals, and the external-effect
ledger, while Workflow owns replayable execution checkpoints and waits.

- **Tool ownership:** read/local-CAS/control tools execute in Workflow steps. Paid or externally
  visible tools cross the effect executor and its compare-and-set ledger before any provider call.
  The default executor is in-process; the same repository can be deployed as an OIDC-isolated
  executor without changing tool contracts.
- **Human approvals:** approval action hashes and wait tokens are derived server-side. Approval is a
  durable Workflow wait, never a browser-held HTTP request. `AGENT_WAIT_TOKEN_SECRET` is required on
  local, Preview, and Production control planes.
- **Authorization:** every side-effecting call re-runs
  `resolveWorkspaceActor(workspaceId, agent_tasks.triggered_by)` and bills/attributes work to that
  human. The service-role client never replaces the workspace and publisher filters.
- **Effect safety:** each model `toolCallId` identifies one parent effect with bounded child
  operations. Provider submission is fenced before contact; ambiguous post-contact failures become
  `indeterminate` and are observed/reconciled rather than blindly retried.
- **Reconnect:** chat streams are scoped to both task and conversation. Disconnect detaches the
  browser only; the explicit Stop endpoint requests cancellation.

Operational setup, secret ownership, reconciliation, rollback, and smoke tests live in
`docs/runbooks/agent-workflow-runtime.md`.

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

### Seedream 5.0 Pro + constraint traps (Jul 2026 — extracted from CLAUDE.md)
- **Seedream 5.0 Pro**: third studio model, logical id `seedream-pro` → DB stores `dola-seedream-5-0-pro-260628` (`SEEDREAM_PRO_MODEL`). Pro's API contract differs from Lite and HARD-ERRORS if called the same way: `sequential_image_generation`/`stream` must be OMITTED, there is no `negative_prompt` param (folded into the prompt as a trailing `Avoid:` line), and refs cap at 10 (`maxReferenceImagesFor()` is the single source of truth — route 400s with remove-N, never silently trims; UI disables Generate). Pro-detection is `model.includes('5-0-pro')` inside `generateSingleImage` — the nine other Seedream consumers are unaffected by construction; do NOT add per-call-site model checks. Pro timeout 180s (measured ~150s with 2 refs); Lite stays 90s with a byte-identical body. AI Images studio ONLY — pipelines stay on Lite ($0.09 vs $0.035/image).
- **`ai_image_generations.model` HAS a CHECK constraint** (`ai_image_generations_model_check`, from archived 20260422 migration — the same trap as the `size` CHECK below): adding any new model value needs a widening migration run manually by Ken or inserts fail 23514 → route 500s "Failed to create image records" (credit correctly refunded). Widened for Pro by `20260720_add_seedream_5_pro_model.sql` (APPLIED 2026-07-20). Verify empirically with a control insert, not by grepping `supabase/migrations/` — the table's DDL history lives in `migrations-archive/` + `baseline/`.
- **DB size constraint**: `ai_image_generations_size_check` includes legacy pixel values — always query `SELECT DISTINCT size FROM ai_image_generations` before adding new CHECK constraint values; undocumented legacy rows (`720x1440`, `1440x720`) exist.
- **Gallery view toggle removed**: AI Images uses the masonry grid only. Do not re-add `GalleryViewToggle` unless `ImageGrid` implements both modes; the old compact/detailed buttons were dead controls.
- **GPT Image 2 size param**: OpenRouter silently ignores OpenAI-native `size: '1024x1536'`. Must use `image_config: { aspect_ratio: '9:16', image_size: '2K' }`. UI/types use aspect ratios (`'1:1'`, `'9:16'`, `'16:9'`), NOT pixel sizes. Seedream still uses `size: '2K'` via BytePlus (unaffected). See `docs/solutions/integration-issues/openrouter-gpt-image-2-size-param-aspect-ratio-fix.md`.

---

## Templates System (Apr 2026)

### A47 Internal Downloadable Templates (manifest-driven)
- **Location**: "A47 Internal Templates" section at top of `/dashboard/templates?tab=video-templates`.
- **Source of truth**: `templates/manifest.json` in private GitHub repo `S-W-Leong/a47-10x-team-plugins`. Prebuild script (`scripts/fetch-manifest.ts`) fetches via GitHub API → writes `src/lib/templates/manifest-data.ts`. Committed snapshot is build-time fallback.
- **Complementary sources**: manifest.json (template metadata) + SKILL.md (pipeline instructions for Claude Code), both in same plugin repo.
- **Types**: `DownloadableTemplate` in `src/components/video-templates/a47-internal-templates-types.ts` — includes `defaultFlags`, `options` (`supportsPresenter`, `supportsVoice`, `supportsBroll`, `supportsMode`, `supportsLipsyncResolution`, `supportsFromScript`, `supportsNoReview`, `supportsNoPremiere`).
- **Re-export**: `a47-internal-templates.ts` is a 2-line re-export from `manifest-data.ts`. NEVER add hardcoded templates.
- **`video_templates` DB table**: DEPRECATED (Apr 22). 2 rows still exist but no code queries them. Created manually Apr 21, no migration. Left in place.
- **Do NOT use the `a47-10x-team` alias** (extracted from CLAUDE.md, Jul 2026) — GitHub's web UI 301-redirects it, but `api.github.com` returns 404 for renames it doesn't know about. PR #221 reverted a switch to the alias after Vercel builds started shipping stale snapshots. Stick with `a47-10x-team-plugins` (verify with `gh api repos/S-W-Leong/a47-10x-team-plugins --jq .full_name`).
- **Prebuild loud-fallback** (extracted from CLAUDE.md, Jul 2026): in CI (`process.env.CI || process.env.VERCEL`), `fetch-manifest.ts` refuses to silent-fallback to the committed snapshot — it `process.exit(1)`s instead. Local dev still falls back so contributors aren't blocked offline. Same rule for handbook docs (`VIDEO_SKILL_USAGE_GUIDE.md`, `VIDEO_EDITOR_ONBOARDING_HANDBOOK.md`).
- **Manifest content hash** (extracted from CLAUDE.md, Jul 2026): `manifest-data.ts` carries a `// Manifest SHA-256: …` header derived from raw manifest text (was wall-clock timestamp), so identical manifests produce identical files — git only diffs when content actually changes.
- **Optional assets** (extracted from CLAUDE.md, Jul 2026): skill-based templates (e.g. `news-presenter`, `film`) have no `assets` block; `fetch-manifest` emits `downloadUrl: ''` and the `/api/internal-templates/download` route returns 404 for them. Do not assume `DownloadableTemplate.downloadUrl` is non-empty.

### VideoCommandBuilder
- Props-driven (no DB query). Accepts `baseCommand`, `trailingFlags`, `defaultFlags`, all `supports*` flags, `minUrls`, `maxUrls`. User selections override `defaultFlags` via merged flags (no duplicates). "Resume from Script Review" section appears in checkpoint mode for templates with `supportsFromScript: true`.
- **Dynamic pipeline flags (Apr–May 2026 — supersedes the old hardcoded pill-selector/toggle list; extracted from CLAUDE.md, Jul 2026)**: pipeline options (B-roll, mode, lipsync, speed, toggles) are rendered dynamically from the `pipelineFlags` array in manifest.json — NOT hardcoded in `VideoCommandBuilder.tsx`. Adding a new flag = edit `manifest.json` only, zero website code changes. Five types supported: `select` (pill buttons), `slider` (Radix Slider), `toggle` (Switch), `number` (number input — `default: null` means auto, flag omitted when empty), `text` (single-line text input — empty/whitespace omits the flag, value is shell-escaped + quoted). Unknown types fail the CI prebuild (loud) so the website stays in sync with the manifest contract.
- **Visibility predicates**: `showWhen` and `hideWhen` (both `{ key, equals }`) gate flags. Hidden flags are also excluded from the emitted command, not just the UI — `--video-model`/`--image-model` disappear when `--broll=none` (PR #218).
- **Flag tooltips**: every pipelineFlag accepts a `description` string that renders as a Tailwind group-hover tooltip on the label (no extra deps).
- **`number` flag constraints**: `min`, `max`, and `step` should be ≥ `1e-6` to avoid JS scientific-notation in emitted commands (e.g., `1e-7` would render as `--flag 1e-7`, which most CLI parsers reject).
- **Unified `flagState`** replaces individual state vars. Shared helpers (`buildUrlParts`, `buildPresenterVoiceParts`, `buildPipelineFlagParts`) used by BOTH main command and resume command — resume includes all pipeline flags. Toggle flags emit flag-only (`--no-review`), select/slider/number emit flag + value (`--speed 1.0`).
- **Current pipelineFlags** (weekly-replay has 11, daily-highlight has 9): `--broll` (select), `--mode` (select), `--lipsync-resolution` (select, weekly-replay only), `--speed` (slider 0.5-2.0), `--no-review` (toggle), `--no-premiere` (toggle, weekly-replay only), plus `--video-model`/`--image-model` gated by `hideWhen`.
- **Adding a new pipeline flag**: edit `manifest.json` `pipelineFlags` array in plugin repo → push → Vercel redeploy → new option appears. See `docs/solutions/integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md`.
- **Slider component**: `src/components/ui/slider.tsx` (shadcn/Radix).
- **Special-cased options**: Presenter, Voice, FromScript keep their own `supports*` booleans (custom UI too complex for generic schema).
- **VoiceSelector hydration**: outer click target is `<div role="button">`, NOT `<button>`. Nesting `<button>` inside `<button>` (favorite icon inside row) is invalid HTML and crashes hydration in Next.js 16 (PR #218).
- **Text-prompt mode**: manifest inputs of `type: 'text-prompt'` (e.g. `film` template) cause `VideoCommandBuilder` to render a `<Textarea>` instead of URL inputs; the trimmed prompt becomes the positional command argument. Text-prompt inputs are always required (must have ≥1 character, or `minLength` if set) — the manifest `required` field has been removed (YAGNI). Newlines are collapsed to spaces during escape.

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

### Video Template Handbook (Apr 29, 2026 — extracted from CLAUDE.md, Jul 2026)
- **Route**: `/dashboard/handbook` — auth-gated (inside dashboard layout, middleware protects it).
- **Two tabs**: "Usage Guide" (`VIDEO_SKILL_USAGE_GUIDE.md`) + "Onboarding Handbook" (`VIDEO_EDITOR_ONBOARDING_HANDBOOK.md`). Both fetched at build time from `S-W-Leong/a47-10x-team-plugins` `docs/` path on `master` (the canonical repo name; `a47-10x-team` is an alias that 301-redirects but isn't durable).
- **Build-time fetch**: `fetch-manifest.ts` fetches both docs via GitHub API → emitted as `USAGE_GUIDE_MARKDOWN` / `ONBOARDING_HANDBOOK_MARKDOWN` string exports in `src/lib/templates/manifest-data.ts`. Update docs in plugin repo → rebuild website. No code change needed.
- **Search**: client-side filter splits on `## ` headings; only sections containing the query are shown. Suggestion pills toggle common queries.
- **GuideRenderer**: `src/components/handbook/GuideRenderer.tsx` — uses Tailwind arbitrary variants (`[&_h2]:...`); does NOT require `@tailwindcss/typography`. Strips YAML frontmatter + leading H1.
- **Entry point**: "Template Handbook" link in the Video Templates tab header only (`/dashboard/templates?tab=video-templates`).

### ZIP download (removed from UI, Jul 2026)
- The Download ZIP button + `DownloadPasswordModal` were removed from `InternalTemplatesSection`. `DownloadPasswordModal.tsx` and `POST /api/internal-templates/download` still exist but are no longer surfaced in the UI.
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
- **OG image**: `src/app/opengraph-image.tsx` (code-generated)
- **Logo wordmark**: `public/a47-logo.png`
- **Metadata**: Title "A47 Media — The agentic newsroom for digital publishers" in `src/app/layout.tsx`
- **Default signup credits**: 30 (`src/lib/credits/constants.ts`)

---

## Stress Test & Realtime Operational Notes

### Stress test cleanup
- `scripts/stress-test/cleanup-safe.ts` — regex-validated cascading delete for test data (use `--dry-run` first).
- **Last run: 2026-03-26** — removed 600 test users (`stress-*@a47-test.local`), 1,596 test videos, 600 credits, 1,132 credit transactions, 600 publishers, storage files. 389 real videos + 48 real images from 27+ real users preserved. Post-cleanup: 0 test artifacts remaining.

### Realtime publication on `credits` (and `content_outputs`)
- `credits` is in `supabase_realtime` (since 2026-04-22, `CreditBalanceProvider` subscribes to each user's own row); `content_outputs` since 2026-07-20 (`20260720_enable_content_outputs_realtime.sql`, so a workspace browser can subscribe to new outputs).
- Every column on UPDATE ships to the owning browser. Do NOT add sensitive columns (`stripe_customer_id`, `admin_note`, `fraud_flag`) without first running `ALTER PUBLICATION supabase_realtime DROP TABLE public.<table>;`.

---

## Database Operational Gotchas (extracted from CLAUDE.md, Jul 2026)

- **Table naming**: 7+ "templates" tables exist. NEVER name a table just `*_templates` — use a domain prefix (`video_`, `figma_`, `podcast_`).
- **publishers**: query with `.eq('id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)` and handle PGRST116 — `.single()` without filter causes 406.
- **Privacy filter for articles**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`.
- **Soft-delete (lenses)**: always add `.is('archived_at', null)`.
- **Advisory locks — row-lease, not pg_advisory_lock**: long-running generate routes use `withAdvisoryLock(client, hashLockKey(scope), work)` from `src/lib/api/advisory-lock.ts`. The underlying primitive is a row-level lease on `api_lease_locks` (PostgREST-pool-safe), NOT `pg_advisory_lock` (session-scoped, leaks under PgBouncer). 360s TTL auto-recovers from worker crashes. Do NOT re-add session-scoped advisory locks even "for low-cost serialization" — the original implementation in `20260512_create_advisory_lock_rpcs.sql` leaked locks until backend recycle.
- **Cursor pagination**: validate cursor as ISO timestamp + UUID before interpolating into PostgREST filters (injection risk).
- **`.in()` URL limit**: use `queryInChunks()` (batch 50 IDs) for large ID sets.
- **`listUsers()` at scale**: breaks beyond ~800 users (pagination bug). Use SQL Editor (`SELECT FROM auth.users`) for bulk queries.
- **RLS bypass**: `createServiceClient()` from `src/lib/supabase/server.ts`.
- **Retired Story Studio/Reels DDL**: do not add product schema. Until removal, all `story_*` DDL is manual-run — probe prod (`pg_proc`) before trusting applied-claims. The same convention applies to legacy `ugc_reels` DDL. Changes are permitted only for incident containment, data preservation, security, or removal.

---

## Reference Documents

- [WORKSPACE-MODEL.md](./WORKSPACE-MODEL.md) — workspaces, authorization, onboarding gate
- [AGENT-ARCHITECTURE.md](./AGENT-ARCHITECTURE.md) — agent loop, tools, streaming, ENG-186 routing
- [SOURCE-FIDELITY.md](./SOURCE-FIDELITY.md) — source verification + publish gates (ENG-90/170/171/176)
- [CONSTRAINT-ENFORCEMENT.md](./CONSTRAINT-ENFORCEMENT.md) — the four lens rules (ENG-250/268/269/270)
- [AI-VIDEOS.md](./AI-VIDEOS.md) — AI video providers, credits, CAS claims
- [STORY-STUDIO.md](./STORY-STUDIO.md) — retired legacy removal/incident reference
- [UGC-REELS.md](./UGC-REELS.md) — retired legacy removal/incident reference
- [SOCIAL-POSTING.md](./SOCIAL-POSTING.md) — Post for Me (6 platforms), workspace-scoped
- [VIDEO-PIPELINE.md](./VIDEO-PIPELINE.md) — VPS worker
- [CAROUSEL.md](./CAROUSEL.md) — carousel (largely retired; n8n bridge survives)
- [HISTORY.md](./HISTORY.md) — version history and session summaries
- [DESIGN.md](../DESIGN.md) — design system (single source of truth)
- [CONCEPTS.md](../CONCEPTS.md) — vocabulary
- [CLAUDE.md](../CLAUDE.md) — development guidelines and safety-critical gotchas
- [docs/solutions/](./solutions/) — past problem writeups; grep before debugging

---

## Component & File Path Index

### Workspace & Agent
- `/src/workflows/agent-turn.ts` — the agent turn, as a Vercel Workflow DevKit workflow (`WorkflowAgent`). Replaced the deleted request-bound `agent-loop.ts` in the 2026-07-23 cutover; `/api/agent/[workspaceId]/chat` and the automation runner both only `dispatchAgentTask`. See [runbook](runbooks/agent-workflow-runtime.md).
- `/src/lib/agent/durable/` — durable turn state: effect ledger (incl. the `indeterminate` state), dispatcher, approvals, cancellation, message store; reconciled by the `/api/cron/agent-reconcile` cron
- `/src/lib/agent/effects/` — typed effect commands + executor and per-domain handlers; runs in-process by default, or against a private executor over Vercel OIDC when `AGENT_EFFECT_EXECUTOR_URL` is set
- `/src/lib/agent/tool-registrations.ts` + `tool-registry-types.ts` + `tool-operation-checkpoints.ts` — the tool registry. `maxCredits`/`timeoutMs` are REQUIRED fields and the checkpoint map is an exhaustive `Record`, so a tool cannot silently omit either
- `/src/lib/agent/agent-tools.ts` + `tool-definitions.ts` + `tool-policy.ts` — tool executors (re-verify `resolveWorkspaceActor` per side-effecting call); `publish_content` is OFF by default (`agent_config.enabledTools`)
- `/src/lib/agent/workspace-context.ts` — workspace system-prompt assembly
- `/src/lib/agent/video/` — agent-native multi-scene video (phase 1)
- `/src/lib/workspace/resolve-workspace-actor.ts` — the ONE authorization predicate
- `/src/lib/workspace/staff-workspace-client.ts` — staff-scoped client after predicate pre-flight
- `/src/components/workspace/` — ChatPanel, ContentFeed, WorkspaceSidebar/Tabs, PublishDialog, ConfidenceBadge
- `/src/components/mission-control/` — ops dashboard components

### Retired legacy: Story Studio

Unsupported; paths remain documented only for incident containment, data preservation, security, and safe removal.
- `/src/lib/story-studio/model-routing.ts` — `routeShot()`: ≥1 reference → HappyHorse R2V, else Seedance I2V; all branches MUST pass `ratio`
- `/src/lib/story-studio/build-graph.ts` — canvas graph (structural-signature rebuilds only)
- `/src/app/api/story-studio/{projects,episodes,scenes,shots,references,subgenre-recipe}` — REST surface
- `/src/components/story-studio/` — wizard + `StoryStudioWorkspace` canvas toggle
- Deep doc: [STORY-STUDIO.md](./STORY-STUDIO.md)

### Retired legacy: UGC Reels

Unsupported; paths remain documented only for incident containment, data preservation, security, and safe removal.
- `/src/lib/reel/submit-reel.ts` — `resolveReelStatus` (ready-gate by STATUS, never `broll_generation_ids !== null`)
- `/src/lib/reel/process-paper-explainer.ts` — isolated two-phase paper-explainer pipeline
- `/src/app/api/reels/` — `route.ts`, `[id]/`, `from-url/`, `paper-explainer/`, `plan/`, `upload-product/`
- Deep doc: [UGC-REELS.md](./UGC-REELS.md)

### AI System
- `/src/lib/ai/index.ts` — barrel re-exports all prompts + utilities
- `/src/lib/ai/openrouter.ts` — `callOpenRouter`, `callOpenRouterVision`, `callOpenRouterImageGen`, `parseAIResponse`; `GROK_SEARCH_MODEL`; vision models `VISION_MODEL` (Llama 4 Maverick), `GEMINI_FLASH_MODEL` / `GEMINI_VIDEO_MODEL` (Gemini 2.5 Flash)

### Template System
- `/src/lib/templates/manifest-data.ts` — GENERATED by prebuild (`scripts/fetch-manifest.ts`); do not hand-edit
- `/src/lib/templates/types.ts` — template types
- (`getTemplatesForCarousel.ts`, `formatTemplatesForPrompt.ts`, `enforceTextLimits.ts` were removed with the Figma/carousel retirement, Jul 2026)

### Search & Research
- `/src/app/api/search/news/route.ts` — article corpus search (privacy filter)
- `/src/app/api/search/topic/route.ts` — topic research → summarized articles into `news`
- `/src/lib/ai/research-topic.ts` — agent `research_topic` (Tavily + Grok)

### Video Pipeline (VPS Worker)
- `/worker/server.ts` — Express server, job queue, FFmpeg pipeline
- `/worker/script-expander.ts` — AI expands storyboard beats → scene instructions
- `/worker/scene-processor.ts` — TTS + I2V/T2I per scene (presenter/voiceover/kinetic modes)
- `/worker/concurrency.ts` — p-queue bounded concurrency + async-mutex render lock
- `/worker/pipeline/clip-acquirer.ts` — B-roll acquisition (YouTube → Pexels → T2I+Ken Burns fallback)
- `/worker/pipeline/smart-timestamp.ts` — AI timestamp selection cascade
- `/worker/pipeline/clip-scorer.ts` — Claude Haiku vision scoring of B-roll candidates
- `/worker/pipeline/visual-orchestrator.ts` — Claude Sonnet narrative-aware B-roll query generation
- `/worker/remotion/` — Remotion compositions + bundle cache
- `/worker/timing-orchestrator.ts` — master timeline (scene offsets, whisper chunks, A/V sync)
- `/worker/pipeline/tts.ts`, `/worker/pipeline/omnihuman.ts`, `/worker/pipeline/byteplus-signer.ts`
- Full reference: [VIDEO-PIPELINE.md](./VIDEO-PIPELINE.md)

### Carousel (legacy n8n bridge only)
- `/src/app/api/carousel/[runId]/render-slide/route.ts` — per-slide render proxy (legacy Figma backend)
- `/src/app/api/carousel/upload-image/route.ts` — slide image upload
- `/src/app/api/webhook/n8n-images/route.ts` + `/src/app/api/webhook/n8n-callback/route.ts` — n8n bridge
- The Konva `CarouselEditor`/`FigmaSlideDisplay` and Seedream template flows are retired — see CAROUSEL.md

### AI Image Studio
- `/src/components/ai-images/AiImageStudio.tsx` — gallery-first orchestrator
- `/src/components/ai-images/ImagePromptBar.tsx` — sticky prompt bar (`forwardRef` + `setPrompt()`)
- `/src/components/ai-images/ImageGrid.tsx` / `ImageLightbox.tsx` — masonry grid + viewer
- `/src/app/api/ai-images/route.ts` — GET (list) + POST (validate → billing → generate → download/reupload)

### Key API Routes
- `/src/app/api/agent/[workspaceId]/chat/route.ts` — SSE agent chat (`maxDuration=300`)
- `/src/app/api/workspaces/` — CRUD + `migrate/` + `cutover-status/`
- `/src/app/api/w/[workspaceId]/` — `brand-kit/`, `brand-doc/`, `onboarding-basics/`, `video/`
- `/src/app/api/content-feed/` — feed + `[id]/review` + `[id]/publish`
- `/src/app/api/mission-control/ops-alerts/` — ops alert surface
- `/src/app/api/ai-videos/` — AI video generation (insert-first pattern)
- `/src/app/api/ai-avatars/` — **retired legacy** avatar generation (HeyGen), pending safe removal
- `/src/app/api/generate-image/` — shared image generation
- `/src/app/api/social/{connect,callback,disconnect,post,webhook}` + `/api/linkedin/` + `/api/x/` — social auth + posting
- `/src/app/api/credits/` + `/api/checkout/session/` + `/api/webhook/stripe/` — billing
- `/src/app/api/webhook/{byteplus-video,apify,n8n-images,n8n-callback,stripe}` — provider callbacks
- `/src/app/api/v1/clients/[workspaceId]/master-lens.md/route.ts` — public master-lens export (`MASTER_LENS_EXPORT_TOKEN`)
- `/src/app/api/automations/[id]/run/route.ts` — manual "Run Now"
- `/src/app/api/help/chat/route.ts` — FAQ chatbot (Claude via OpenRouter)
- `/src/app/api/saved-articles/route.ts` — GET saved list, POST save article

### Automations
- `/src/lib/automation/orchestrator.ts` — `prepareRun()` + `routeByFormat()`
- `/src/lib/automation/agent-runner.ts` — executes an automation as an agent task (`trigger_type='automation'`)
- `/src/lib/automation/pipeline.ts` — angles/storyboard/content generation
- `/src/lib/automation/scheduler.ts` — `getDueAutomations()` for the cron runner
- `/src/lib/automation/authorize-automation.ts` / `notify.ts` / `article-selector.ts` / `angle-selector.ts` — authz, notifications, selection
- `/src/app/api/cron/automation/` — scheduled runner (CAS claim + budget guard since #416)

---

## Resolved Visual System (ENG-194 — extracted from CLAUDE.md, Aug 2026)

> **⚠️ SUPERSEDED BY ENG-241 (2026-08-10). Do not wire `loadResolvedVisualSystem()` as written.**
> It resolves the guideline's §16, and ENG-241 deleted §16 — so `resolveApprovedVisualSystem`
> throws for every guideline written from now on. The cluster never had a production caller (that
> is why §16 was cut), so nothing broke; but the rule below still reads as an instruction, and
> following it today would fail on first call. Its own unit tests stay green because they build
> §16 payloads by hand rather than from the shipped spec — a read site is not a call path.
>
> **The live source of brand visual identity is `brand_kits.visual_identity`** — written by
> `store-visual-identity.ts`, read by `client-image-branding.ts` and `brand-brief.ts`. Whoever
> finishes ENG-194 should point it there. The section below now separates what generation actually
> does from the ENG-194 design intent, which is retained for its provenance and confidence model.

### What generation actually does today

Generation code reads brand visual identity from **`brand_kits.visual_identity`** rather than
independently guessing colours or fonts. It is written by `store-visual-identity.ts` from a vision
pass over the client's own mirrored imagery, and read by `client-image-branding.ts` (the palette
directive folded into image prompts) and `brand-brief.ts` (the visual brief). That is the whole live
path; there is no approval step and no per-token provenance on it.

**Its one known weakness**: `storeVisualIdentityFromIngest` replaces the whole `visual_identity`
object on every ingest, so a hand-corrected value is silently overwritten by the next re-scrape.
Nothing records that a human chose a value. Design around this rather than assuming a correction
sticks.

The client's mirrored reference imagery lives alongside it and IS live:

- The `brand-kit-assets` bucket is **private**: access files through **signed URLs** after
  `resolveWorkspaceActor`.
- Keep its reproducible definition in
  `supabase/infrastructure/20260728_ensure_brand_kit_assets_bucket.sql` — **not** in
  integration migrations, whose replay environment has no `storage` schema.

### The ENG-194 design intent (built, never wired)

Retained because the goals below are still worth having — they are what a successor should deliver,
not instructions to follow now.

`loadResolvedVisualSystem()` was designed to resolve the **current approved guideline** plus
workspace-scoped `brand_kit_assets` and **verified website evidence**, keeping **per-token
provenance and confidence** and **rejecting draft guidance**. The guideline half of that input is
gone: it read §16, ENG-241 deleted §16, and the resolver throws on any guideline written since.
Whoever finishes this should keep the provenance and confidence model and re-source it from
`brand_kits.visual_identity` plus the website/pixel evidence the loader already gathers — **not**
restore a §16 (`editorial-guideline-schema.test.ts` pins the field list and would need a deliberate
edit naming a live reader).

Why this sat undetected is itself documented:
[`docs/solutions/conventions/a-read-site-is-not-a-live-caller.md`](solutions/conventions/a-read-site-is-not-a-live-caller.md).


---

## AI Voice (`/dashboard/ai-voice` — ILMU TTS, Aug 2026, extracted from CLAUDE.md)

Studio for Malaysian BM / Manglish text-to-speech. Plan:
[`docs/plans/2026-08-03-001-feat-ai-voice-studio-plan.md`](plans/2026-08-03-001-feat-ai-voice-studio-plan.md).

### Billed per input character, not per second or word

`calculateVoiceCreditCost` in `src/lib/ai/ai-voice-models.ts` charges **1 credit per 1,500
billable input characters**, rounded up with a floor of 1 credit. The rate is **per-model
configuration**, never a platform constant.

Count billable input characters **server-side**. Character billing matches provider metering and
prices scripts consistently across whitespace-delimited, spaceless, CJK, and mixed-language text;
never derive the charge from a whitespace word count.

### `maxCharsFor` is DERIVED from the time budget, not ILMU's 10k limit

≈**6,077 chars**. Deducting before a synthesis that cannot finish inside
`SYNTHESIS_BUDGET_MS` means **the advertised maximum always charges and always fails**.

Raise `SYNTHESIS_BUDGET_MS` / `maxDuration` and the cap follows. `providerMaxChars` is the
vendor ceiling only.

> Guard it **by mutation**, never by asserting the cap fits the budget — that assertion is
> its own inverse and cannot fail.
> [Writeup](solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)

### `ai_voice_generations.model` has NO CHECK constraint BY DESIGN

Unlike `ai_videos` / `ai_images`, whose CHECKs each produced a forgotten-widening 500.
`ai-voice-models.ts` is the allowlist and the route validates before insert.
**Don't "harden" it back.**

### Refunds use the `refund_voice_credits` RPC

Parameter `p_voice_gen_id`. `refund_credits` and `refund_avatar_credits` each hardcode a
**DIFFERENT table** in their idempotency guard — reuse silently **skips the refund**.
Refund the **stored `credits_charged`**, never a recomputed value.

### New dashboard section = TWO files

1. `src/lib/dashboard/nav-items.ts`
2. `ALLOWED_ROUTES_FOR_GATED_USERS` in `src/lib/constants/feature-gating.ts`

Nav alone renders the link while the client guard bounces gated users
(`full_platform_access = false`, the default) to `/ai-videos`.

### Provider

ILMU (`api.ilmu.ai`, `ILMU_API_KEY`) is **PREPAID org-wide RM credit** — an empty pool fails
**ALL users at once**. Quota-classified failures raise ONE provider-deduped `ops_alerts` row
(`report-provider-quota.ts`).

Failed ILMU requests are never billed by the provider → our refund is a clean full reversal.

Synchronous generate (no webhook/poll). Output MP3 → **private `ai-voice` bucket**, signed
URLs only. Voice previews reuse `voice_samples` (+3 `provider='ilmu'` rows; `voice_id` /
`slug` are **GLOBALLY unique**).
