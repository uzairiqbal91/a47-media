# A47 Media Workbench

*Last Updated: May 8, 2026*

AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice through the "House Lens" system.

**Stack**: Next.js 16 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

---

## 🚀 Quick Start

```bash
# Install dependencies
npm install

# Set up .env.local (see Environment Variables below)

# Run development server
npm run dev
```

**→ New developers**: Read [CLAUDE.md](CLAUDE.md) first for critical patterns and gotchas

---

## 📁 Project Structure

```
src/
├── app/                    # Next.js 16 App Router
│   ├── api/               # API routes (runs, search, figma, webhook, automations, ai-videos, ai-images, rag, help)
│   ├── auth/              # Authentication pages
│   └── dashboard/         # Main application pages (create, library, ai-videos, ai-images, brand-rag, handbook, templates, video-templates, ...)
├── components/            # React components
│   ├── wizard/            # 6-step content creation wizard (40/60 split layout)
│   │   └── right-panels/  # Step-specific right panel views
│   ├── automations/       # Automation wizard & cards
│   ├── articles/          # Article detail components
│   ├── help/              # FAQ chatbot widget
│   ├── figma/             # Figma template integration
│   ├── lens/              # House Lens management
│   └── ui/                # Reusable UI components (shadcn/ui)
├── lib/                   # Core utilities
│   ├── ai/               # AI prompts & OpenRouter client
│   ├── automation/        # Automation execution engine (scheduler, pipeline, selectors)
│   ├── templates/         # Template selection & formatting
│   ├── figma/             # Figma backend integration
│   ├── supabase/          # Database clients (server & browser)
│   └── utils/            # Shared utilities
└── types/                # TypeScript type definitions

worker/                    # VPS video worker (separate deployment)
├── server.ts             # Express server, job queue, FFmpeg pipeline
├── scene-processor.ts    # TTS + I2V/T2I per scene
├── remotion/             # Remotion video overlay compositions
└── pipeline/             # DashScope API clients

docs/                      # Documentation
├── plans/                # Implementation plans (living documents)
├── solutions/            # Documented solutions (searchable)
├── brainstorms/          # Feature brainstorm documents
└── archive/              # Historical reference (may be outdated)

CLAUDE.md                  # AI assistant context (actively maintained)
README.md                  # This file (actively maintained)
```

**Key conventions**:
- API routes use Next.js App Router conventions
- All AI prompts live in `/src/lib/ai/*.ts` (not docs)
- Types organized by domain in `/src/types/`
- RLS-aware Supabase clients in `/src/lib/supabase/`

---

## 📚 Documentation

**Actively maintained** (kept current with best effort):
1. **[CLAUDE.md](CLAUDE.md)** - AI assistant context, critical gotchas, project patterns
2. **[README.md](README.md)** - This file (project overview)
3. **[docs/HISTORY.md](docs/HISTORY.md)** - Session logs, resolved issues, version history

**Historical reference only** (archived, may be outdated):
- **[docs/archive/](docs/archive/)** - 23 archived docs (architecture, onboarding, workflows, PRD, design specs, etc.)
  - Useful for historical context, but **not actively maintained**
  - **For current implementation**: Read the codebase and CLAUDE.md
  - **AI prompts**: See `/src/lib/ai/*.ts` (code is source of truth, not archived docs)

---

## 🔑 Environment Variables

Create `.env.local`:

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key

# AI
OPENROUTER_API_KEY=your_openrouter_key
NEXT_PUBLIC_GEMINI_API_KEY=your_gemini_key

# n8n
N8N_GRAPHIC_WEBHOOK_URL=your_webhook_url
N8N_CALLBACK_SECRET=your_secret

# Figma Backend
FIGMA_API_URL=http://figma-backend:8200

# Video Worker (VPS)
VIDEO_WORKER_URL=http://video-worker:3100
VIDEO_WORKER_SECRET=your_worker_secret

# Audio (DashScope)
DASHSCOPE_API_KEY=your_dashscope_key
```

See [CLAUDE.md](CLAUDE.md) for detailed setup and project-specific patterns.

---

## 🎯 Core Features

**Content Creation Workflow** (6 steps):
1. Select article (browse A47 feed or search web via Grok)
2. Choose House Lens (brand voice profile)
3. Pick format (video, audio, text, graphic)
4. Generate angles (AI creates 3-5 perspectives)
5. Review storyboard (format-specific, inline editing)
6. Generate content (refinement presets available)

**Key Capabilities**:
- House Lens System - Define brand voice across 6 structured sections
- Multi-Format Output - Video, audio, text, graphic generation
- Video Automation - VPS worker pipeline (TTS, HeyGen Engine IV talking head with OmniHuman fallback, FFmpeg, Remotion overlays, B-roll acquisition with YouTube/Pexels/T2I fallback chain)
- AI Videos - Multi-provider T2V/I2V/R2V (Seedance 2.0, Wan 2.7, HappyHorse 1.0) with credit-based billing and webhook + polling reconciliation
- AI Images - Multi-model T2I (Seedream, GPT Image 2 via OpenRouter) with reference uploads and aspect-ratio config
- Brand RAG - Document ingest, vector storage, brand news discovery, and synthesis (`/dashboard/brand-rag`)
- Internal Templates / Plugin Manifest - GitHub-driven manifest fetched at build, video command builder with dynamic pipeline flags, downloadable AE templates
- Video Template Handbook - Auth-gated `/dashboard/handbook` rendering Usage Guide + Onboarding Handbook from the plugin repo
- Keyword Web Search - Grok live search + deep research + summarization
- Personalized News Feed - Postgres FTS + interest classification (Claude Haiku via OpenRouter)
- Carousel Generation - Dynamic template selection from database
- Carousel Editor - Live text rendering (Konva), banner text editing, user image upload, per-slide re-render via VPS ComfyUI
- Figma Template Integration - Upload JSON, edit layers, render images
- Automations - Scheduled content generation with article/angle selection
- Help & Onboarding - FAQ chatbot, documentation, onboarding checklist
- Credit System - Per-generation credit tracking with Realtime balance sync
- Progressive Image Loading - n8n generates images with real-time progress
- Version Control - Track and compare multiple content versions
- In-app Publishing (Library) - Post video outputs to YouTube/TikTok/Facebook/X/Instagram and text-only posts to LinkedIn via Post for Me, with poll-based status reconciliation

---

## 🗄️ Database

**Key tables**:
- `publishers`, `lenses`, `lens_versions` - User accounts & brand voice
- `news` - Source articles (editorial + user-searched, uses `source_type`)
- `runs`, `artifacts`, `content_outputs` - Content generation pipeline
- `social_connections`, `content_output_posts` - Social integrations (connect state + per-output post status)
- `templates`, `user_templates` - Carousel templates & Figma ownership
- `video_types` - Video mode configs (presenter, voiceover, kinetic)
- `brand_kits`, `automations`, `notifications`, `credits` - Supporting features

**Important patterns**:
- RLS enabled on all tables (service role key for admin operations)
- Artifact versioning with `is_active`, `is_definitive`, `version_number`
- Carousel uses `carousel_structure` + `carousel_copy` JSONB columns
- Lens data stored as JSON in `json_payload` column

See [CLAUDE.md](CLAUDE.md) for current patterns and constraints.

---

## 💻 Development

```bash
npm run dev      # Development server (localhost:3000)
npm run build    # Production build
npm run lint     # Run ESLint
```

**Deployment**: Vercel (recommended)

**Contributing**: Use Compound Engineering workflows (`/workflows:plan` → `/workflows:work` → `/workflows:review` → `/workflows:compound`)

---

## 🤖 Compound Engineering Workflow

This project uses [Every's Compound Engineering](https://every.to/guides/compound-engineering) plugin for AI-assisted development.

### Core Commands

**Primary workflow** (Plan → Work → Review → Compound):

```bash
/workflows:plan       # Create structured implementation plan (spawns 3 research agents)
/workflows:work       # AI implements plan in isolated branch with auto-testing
/workflows:review     # Run 14+ specialized reviewers (security, performance, architecture)
/workflows:compound   # Document solution for future reuse (searchable metadata)
```

**Quick automation**:
```bash
/lfg                  # Full pipeline: plan → work → review → deploy
```

**Supporting commands**:
```bash
/brainstorm          # Clarify fuzzy requirements before planning
/triage              # Filter review findings by priority
```

### Best Practices

- **Plan first**: Approve approach before implementation, review only final PR
- **Agent-native**: Grant AI access to tests, logs, deployments (full capabilities)
- **Document patterns**: Maintain `CLAUDE.md` with preferences and gotchas
- **Trust systems**: Use automated safety nets (tests, CI/CD) over manual gates
- **80/20 allocation**: 80% planning & review, 20% coding & documentation

### Project-Specific Notes

- `CLAUDE.md` contains project context and critical gotchas
- `docs/HISTORY.md` tracks resolved issues and patterns
- Review agents understand Next.js 16, Supabase RLS, and TypeScript patterns
- Use `/workflows:compound` after solving tricky issues (e.g., RLS policies, n8n integration)

---

## 📖 Learning Path

**If you're new**:
1. Read [CLAUDE.md](CLAUDE.md) - Critical gotchas, patterns, project context
2. Explore the codebase structure (see [Project Structure](#-project-structure) above)
3. Review [HISTORY.md](docs/HISTORY.md) - Understand resolved issues & evolution
4. Try `/workflows:brainstorm` and `/workflows:plan` - Practice Compound Engineering workflow
5. Check `docs/archive/` for historical context (onboarding, architecture, workflows) - useful but may be outdated

**If you're building features**:
- Check [HISTORY.md](docs/HISTORY.md) for patterns and resolved issues
- Review [CLAUDE.md](CLAUDE.md) for critical constraints (RLS, n8n, etc.)
- Use `/workflows:compound` to document your solutions
- Explore existing code in `/src` for implementation patterns

**If you're working with AI**:
- All prompts in `/src/lib/ai/*.ts` (code is source of truth, not docs)
- Template selection logic in `/src/lib/templates/`
- Carousel generation in `/src/lib/ai/carousel-prompts.ts`

---

## 🤝 Support

- **Project context & patterns**: [CLAUDE.md](CLAUDE.md)
- **Historical reference**: [docs/HISTORY.md](docs/HISTORY.md) and `docs/archive/`
- **Development workflow**: Use Compound Engineering (`/workflows:*` commands)
- **Technical issues**: Open GitHub issue or ask the team

**License**: Private and proprietary
