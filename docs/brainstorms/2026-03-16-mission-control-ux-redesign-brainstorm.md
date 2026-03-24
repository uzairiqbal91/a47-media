# Mission Control: A47 Media Workbench UX Redesign

**Date**: 2026-03-16
**Status**: Brainstorm
**Author**: Andre + Claude

---

## What We're Building

A ground-up UX redesign of the A47 Media Workbench, transforming it from a SaaS-oriented content wizard into an **AI-native agency operations platform** — "Mission Control" for internal operators who manage multiple client content pipelines simultaneously.

### The Business Context

A47 operates as a **service-as-software agency**, not a SaaS. Clients pay $3,000-4,000/month for content outcomes (published posts, videos, articles), not access to a tool. The platform's users are internal operators — account-based generalists managing 3-5 clients each (~50 content pieces/client/month), plus a specialized video editing team.

The goal: **100x efficiency** — one operator produces what previously required an entire content team.

### The Problem with the Current UX

The current platform is designed for a single user creating one content piece at a time through a 6-7 step wizard (select article → lens → format → angles → storyboard → generate). For an operator producing 250+ pieces/month across 5 clients, this is:

1. **Too many manual steps** — wizard is fine for 1 piece, tedious for 50
2. **Too slow per piece** — AI generation wait times compound at scale
3. **No client context switching** — lens-based differentiation is implicit, not structured
4. **No batch operations** — everything is one-at-a-time
5. **No autonomous production** — AI assists but doesn't drive

---

## Why This Approach

### Chosen: "Mission Control" — Agent-Centric Dashboard

The entire UX centers around **OpenClaw-style AI agents** — one per client — that autonomously research, generate, and assemble content. Operators interact via chat and review via content feeds. The platform becomes a supervision and quality control layer over autonomous AI agents.

**Why not Workspace + Feed (Approach B)?** Too incremental. Keeps the old paradigm (structured UI with AI assist) instead of inverting it (AI drives, human supervises). Won't achieve the 100x efficiency target.

**Why not Conversational-First (Approach C)?** Pure chat doesn't scale for reviewing 50+ pieces. Operators need visual overview and batch controls alongside conversational interaction.

### Inspiration: OpenClaw Agent Framework

OpenClaw (247K+ GitHub stars) provides the architectural pattern:
- **SOUL.md per agent** → maps to A47's House Lens (brand voice/identity)
- **File-based memory** → agent learns client preferences over time
- **Multi-step agentic loops** → research → angles → storyboard → generate → publish
- **Chat-based interaction** → natural language commands trigger complex pipelines
- **Heartbeats/cron** → agents proactively produce content on schedule

A47 already has the building blocks (House Lens, brand kits, content pipeline, automations). The redesign wires them into an agent-driven architecture.

---

## Key Decisions

### 1. Client Model: Formal Workspaces

Each client gets a **Client Workspace** that bundles:
- House Lens (brand voice/identity — the "SOUL" of the agent)
- Brand Kit (colors, logos, visual guidelines)
- Templates (Figma templates assigned to this client)
- Social Accounts (connected OAuth platforms for this client)
- Content Library (all produced content, organized by format/status)
- Automations (scheduled content production rules)
- Agent Configuration (autonomy level, preferred formats, topic areas)

**Navigation**: Sidebar lists clients. Click a client → enter their workspace. Global "Mission Control" home shows all agents across all clients.

### 2. Home Screen: Agent Activity Log

When an operator logs in, they see **Mission Control** — a real-time dashboard showing:
- All client agents and their current status (generating, awaiting review, publishing, idle, failed)
- Items needing attention: flagged for review, failed generations, low-confidence outputs
- Summary stats: content produced today, items pending review, upcoming scheduled posts
- Quick-action buttons: jump into any client workspace

```
┌─────────────────────────────────────────────────────────────┐
│  MISSION CONTROL                           [+ New Client]   │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ⚡ NEEDS ATTENTION (7)                                     │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Client B: 5 items awaiting review (3 low-confidence) │   │
│  │ Client D: Video generation failed — quota exceeded   │   │
│  │ Client A: 1 post flagged — sensitive topic detected  │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                             │
│  🤖 AGENT ACTIVITY                                          │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 🟢 Fashion Brand X    Generating 3 IG carousels      │   │
│  │ 🟡 News Publisher Y   Awaiting review (5 articles)   │   │
│  │ 🟢 Fast Food Chain Z  Publishing to TikTok           │   │
│  │ 🔵 Fitness Brand W    Idle — next run in 2h          │   │
│  │ 🔴 Client D           Failed — see above             │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                             │
│  📊 TODAY: 23 produced | 12 approved | 8 published | 3 pending│
└─────────────────────────────────────────────────────────────┘
```

### 3. Client Workspace: Chat + Feed Split

Each client workspace has a **two-panel layout**:

**Left: Agent Chat** (~35-40% width)
- Natural language interface to command the client's AI agent
- Examples: "Generate 5 Instagram posts about our new spring collection", "Create a video script about the CEO interview", "What trending topics are relevant to us this week?"
- Agent responds with status updates, content previews, and questions
- Message history persisted per client
- Voice note support (future: messaging app integration via Telegram/WhatsApp)

**Right: Content Feed** (~60-65% width)
- Chronological feed of all content produced by the agent
- Each item shows: thumbnail/preview, format badge, confidence score, status
- Inline actions: Approve, Edit, Reject, Regenerate, Schedule, Publish
- Filter by: format, status (draft/review/approved/published), confidence level, date
- Expand any item for full preview and editing

```
┌──────────────────┬────────────────────────────────────────┐
│  🤖 Agent Chat    │  📋 Content Feed          [Filter ▾]  │
│                  │                                        │
│  You: Create 5   │  ┌────────────────────────────────┐   │
│  posts about     │  │ [IG Carousel] Spring Lookbook  │   │
│  spring launch   │  │ ⚠️ 72% confidence — review      │   │
│                  │  │ [Approve] [Edit] [Reject]      │   │
│  Agent: I'll     │  └────────────────────────────────┘   │
│  research spring │  ┌────────────────────────────────┐   │
│  trends and      │  │ [IG Post] New Arrivals         │   │
│  create posts    │  │ ✅ 94% confidence — auto-approved│   │
│  matching your   │  │ Scheduled: Mar 17, 10:00 AM    │   │
│  brand voice...  │  └────────────────────────────────┘   │
│                  │  ┌────────────────────────────────┐   │
│  ✅ 5 posts ready │  │ [Video] BTS Spring Shoot       │   │
│  3 auto-approved │  │ 🎬 Smart assembly ready         │   │
│  2 need review   │  │ [Preview] [Edit Assembly]      │   │
│                  │  └────────────────────────────────┘   │
│                  │                                        │
│ [Type message...]│  [Load more...]                        │
└──────────────────┴────────────────────────────────────────┘
```

### 4. Content Production: Autopilot + Manual Hybrid

**Autopilot mode** (recurring/predictable content):
- Agent runs on schedule (via automations/cron)
- Monitors trending topics, curates articles, selects angles, generates storyboard, produces content
- Pushes to feed with confidence scores
- High-confidence items auto-approve; low-confidence items flagged for review

**Manual mode** (reactive/custom content):
- Operator types a request in agent chat
- Agent executes the full pipeline: research → angles → storyboard → generate
- Results appear in the content feed
- Operator can intervene at any step via chat ("Use a different angle", "Make the tone more casual")

The current 6-step wizard is **absorbed into the agent pipeline**. The steps still exist (article selection, lens application, angle generation, storyboard, content generation) but they're automated. The operator only intervenes when needed.

### 5. Quality Control: Confidence-Based Auto-Approve

Each content piece gets a **confidence score** based on:
- Brand voice alignment (measured against House Lens)
- Format adherence (meets template/format specs)
- Content quality signals (grammar, coherence, factual consistency)
- Novelty vs. established patterns (new topics = lower confidence)

**Thresholds** (configurable per client):
- 90%+ → Auto-approve, schedule for publishing
- 70-89% → Flagged for review, appears with warning in feed
- <70% → Held as draft, operator must explicitly approve or regenerate

**Feed-style review**: Operator scrolls through items needing attention. For each:
- Quick-approve (one click)
- Inline edit (modify caption, swap image, adjust copy)
- Reject with reason (agent learns from rejection patterns)
- Regenerate with guidance ("make it shorter", "different angle")

### 6. Video Workflow: Smart Assembly

For the specialized video editing team:

1. **Agent generates raw AI video clips** per storyboard scene (Seedance 1.5, Wan 2.6)
2. **Platform auto-assembles** clips in storyboard order with:
   - Brand intro/outro from template
   - Auto-generated captions (Whisper)
   - Lower thirds, logo bugs from brand kit
   - Background music from library
3. **Operator previews assembled video** in a scene-by-scene view
4. **Swap/regenerate individual scenes** without redoing the whole video
5. **Adjust timing, reorder scenes** via simple drag interface
6. **Re-render** final video with changes
7. **Export** to NLE (Premiere/CapCut) for final polish if needed, or publish directly

This builds on the existing Remotion/FFmpeg pipeline — the key UX addition is the **scene-level review and swap interface**.

### 7. Publishing: Direct + Export

**Direct publish**:
- Platform connects to client social accounts (existing OAuth integrations)
- Operator (or auto-approve) triggers publish to selected platforms
- Content adapts per platform (aspect ratio, character limits, hashtags)

**Export packages**:
- ZIP download with: final assets + captions + hashtags + scheduling notes
- For clients who manage their own posting via Buffer/Hootsuite/native

### 8. Navigation Structure

```
┌─────────────┐
│  A47 LOGO   │
├─────────────┤
│ ⚡ Mission   │ ← Home: agent activity log across all clients
│   Control   │
├─────────────┤
│ 🏢 CLIENTS  │
│  Client A   │ ← Click → Client A workspace (chat + feed)
│  Client B   │
│  Client C   │
│  Client D   │
│  + Add      │
├─────────────┤
│ ⚙️ Settings  │ ← Team settings, billing, integrations
│ ❓ Help      │
└─────────────┘
```

**Within a Client Workspace** (tabs or sub-nav):
- **Chat + Feed** (default view)
- **Content Library** (all produced content, searchable/filterable)
- **Brand Setup** (lens, brand kit, templates, social accounts)
- **Automations** (scheduled production rules)
- **Agent Config** (autonomy level, confidence thresholds, preferred formats)

### 9. Agent Architecture (High-Level)

Each client agent has:
- **Identity**: House Lens (brand voice) + Brand Kit (visual identity)
- **Memory**: Content history, performance data, operator corrections, client preferences
- **Capabilities**: Research, write, generate images, generate video, schedule, publish
- **Autonomy level**: Configurable confidence thresholds per client
- **Triggers**: Chat commands, scheduled automations, trending topic detection
- **Learning**: Adjusts based on operator approvals/rejections over time

The agent is not a separate service — it's the existing A47 pipeline (OpenRouter AI → storyboard → content generation) wrapped in an agentic loop that can be triggered by chat or automation, with memory and confidence scoring added.

### 10. Messaging Integration (Phase 2)

In-app chat is the primary interface. Future integration with Telegram/WhatsApp allows operators to:
- Send quick commands on the go ("@ClientA generate 3 posts about the sale")
- Receive notifications when items need review
- Quick-approve from mobile

---

## Resolved Questions

1. **Agent memory persistence**: **Hybrid — curated memory + RAG**. Curated memory (OpenClaw MEMORY.md style) for key decisions, operator corrections, and client preferences. RAG (vector store) over past content, brand docs, and performance data for richer context retrieval. Both feed into every generation.

2. **Multi-operator collaboration**: **Not relevant for initial redesign**. Each operator currently owns their clients. Cross-operator collaboration deferred to future phase.

3. **Client onboarding flow**: **Agent-assisted onboarding**. Operator creates workspace, then chats with the agent: "Here's the client's website and social profiles." Agent scrapes, infers brand voice, proposes a House Lens, and helps configure the workspace. Faster than manual setup, and the agent starts learning the client immediately.

4. **Confidence scoring implementation**: **Open — to be designed during planning phase**. Likely a combination of LLM self-assessment + rule-based checks against brand guidelines + format compliance validation. Central to the auto-approve system.

5. **Video editors' workflow**: **Work within client workspaces**. Video editors enter the relevant client workspace and filter the content feed by video format. Same UX as account generalists but focused on video items. No separate Video Studio page needed.

6. **Existing feature migration map**:
   - Content Wizard (6-step) → **Replaced** by agent chat pipeline
   - Dashboard (article browsing) → **Replaced** by Mission Control
   - Library → **Merged** into client workspace Content Library tab
   - House Lens → **Merged** into client workspace Brand Setup tab
   - AI Videos → **Merged** into client workspace (smart assembly within content feed)
   - Carousel Editor → **Merged** as inline editor within content feed items
   - Automations → **Merged** into client workspace Automations tab
   - Templates/Brand Kit → **Merged** into client workspace Brand Setup tab
   - Brand Knowledge (RAG) → **Merged** into client workspace Brand Setup (per-client)
   - Figma integration → **Stays** as part of Brand Setup within workspaces
   - Settings → **Stays global** (team settings, billing, integrations)
   - Help/FAQ → **Stays global**
   - Notifications → **Stays global**

---

## Architecture Review Findings

### Critical: Data Model Must Be Designed First

The current schema uses `publisher_id = auth.uid()` as ownership key on **every table** (lenses, runs, brand_kits, automations, social_connections, content_outputs, ai_video_generations). The workspace model requires:

1. New `client_workspaces` table
2. New `client_workspace_members` table (operator-to-workspace mapping, supports video editors accessing workspaces they don't own)
3. `client_workspace_id` FK added to every existing content table
4. **Complete RLS policy rewrite** — current `auth.uid() = publisher_id` must become join-based policies through workspace membership
5. Data migration strategy (create "default workspace" per existing user, reassign all data)

**This is the foundation everything depends on. Design schema before any frontend work.**

### Critical: Agent Chat Architecture Not Specified

The chat interface requires:
- `agent_messages` table (workspace_id, role, content, metadata, linked runs)
- **Supabase Realtime** subscriptions for sub-second chat updates (polling won't work for chat UX)
- Agent execution model: LLM function-calling wrapper over existing API routes, not a new backend
- Streaming progress for multi-step pipelines ("Researching...", "Generating angles...", "Creating content...")
- Concurrent cross-client job handling (one operator, 5 agents)

### Recommended: Define Agent Tools Explicitly

Rather than parsing arbitrary natural language, define a function-calling interface:
- `search_articles(keywords, filters)`
- `generate_content(article_id, format, options)`
- `regenerate_content(content_output_id, feedback)`
- `schedule_publish(content_output_id, platform, time)`
- `update_brand_voice(changes)`

Map these to existing API routes. The agent becomes a thin LLM function-calling layer over the existing backend.

### Recommended: Rule-Based Confidence Scoring for V1

Skip LLM self-assessment (unreliable). Score based on:
- Text limit compliance
- Format spec adherence (all required fields present)
- Lens keyword overlap (TF-IDF against lens json_payload)
- Historical approval rate for similar format+lens combinations

Deterministic, fast, debuggable. LLM-based scoring can be layered in later.

### Content Feed: New Fields Needed

`content_outputs` currently has no review status. Need:
- `review_status`: draft | pending_review | approved | rejected | published
- `confidence_score`: numeric
- `reviewed_by`: UUID
- `reviewed_at`: timestamp
- `rejection_reason`: text

### Missing User Journeys to Address in Planning

1. **Error recovery in agent chat** — agent fails mid-pipeline, what does operator see?
2. **Client offboarding** — archive/delete workspace when client churns
3. **Content versioning in feed** — regenerate with different angle, does old version stay visible?
4. **Cross-client bulk operations** — approve items from multiple clients at once from Mission Control
5. **Notification when switching contexts** — operator in Client B, Client A's content ready. Badge on sidebar?
6. **Rate limiting per agent** — one operator's 5 agents could consume entire API quota
7. **Mid-pipeline intervention via chat** — "use a different angle" requires structured choice flows, not just free text

---

## Scope & Timeline

**Timeline**: ~3 months realistic (the architecture review flags 1-2 months as aggressive given schema migration + RLS rewrite + agent chat + confidence scoring)

**Revised phasing** (separates structural change from intelligence):

- **Phase 1 (Weeks 1-4): Workspace Foundation**
  - Schema design: `client_workspaces`, `client_workspace_members`, FK additions
  - RLS policy rewrite for all tables
  - Data migration (default workspace per existing user)
  - Navigation shell: sidebar with client list, Mission Control home
  - Client workspace pages (brand setup, content library, automations)

- **Phase 2 (Weeks 5-8): Content Feed + Review Workflow**
  - Content feed with review statuses (draft/review/approved/published)
  - Inline approve/reject/edit/regenerate actions
  - Rule-based confidence scoring
  - Auto-approve thresholds per workspace
  - Feed filters by format, status, confidence

- **Phase 3 (Weeks 9-12): Agent Chat + Autonomy**
  - `agent_messages` table + Supabase Realtime
  - Agent function-calling interface over existing pipeline
  - Chat UI (left panel in workspace)
  - Streaming progress for multi-step pipelines
  - Smart video assembly (scene-level review/swap)

- **Phase 4 (Weeks 13-14): Polish + Publishing**
  - Direct publish + export packages
  - Agent-assisted client onboarding
  - Cross-client Mission Control refinements
  - Edge cases (error recovery, versioning, notifications)

**Out of scope (Future phases)**:
- Post-publish analytics
- Messaging app integration (Telegram/WhatsApp)
- Agent learning from approval/rejection patterns
- Client-facing portal for content approval
- LLM-based confidence scoring
- Cross-agent content dedup
