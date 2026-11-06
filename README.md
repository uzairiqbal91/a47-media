# A47 Media Workbench

*Last Updated: October 26, 2026*

The **agentic newsroom for digital publishers**. A47 runs a publisher's content operation on a team of AI agents — source to verified, on-brand, multi-format story (video, audio, text, graphic) in the masthead's voice via the "House Lens" brand-voice system, with no editors in the loop. The supported self-serve generation tools are **AI Videos, AI Images, Audio Studio, and Power Studio**. Personal media tools are also available through MCP.

> **Product retirement — August 20, 2026:** Story Studio, Reels (including Paper Explainer), and AI Avatars are retired and unsupported. Their dashboard routes redirect to `/dashboard`, and their product components and dedicated APIs have been removed. Historical media/data contracts and shared helpers used by active agent video remain. Do not onboard users, route new product work to them, fix or extend them as features, or describe them as part of the current product. Only incident containment, data preservation, security work, and removal work are in scope.

**Stack**: Next.js 16 (App Router) + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **New here?** Read **[AGENTS.md](AGENTS.md)** for the concise agent operating contract, then use **[docs/README.md](docs/README.md)** as the documentation map.

---

## 🚀 Quick Start

```bash
npm install

# Set up .env.local (see Environment Variables below)

npm run dev      # Dev server on :3000 — Turbopack + 8GB heap, with the local Workflow UI
npm run build    # next build
```

Node 24.x. Deployed on Vercel (team `a47-media`, project `a47-newsroom-platform-andre`); push to `main` auto-deploys.

### Public documentation

Customer documentation is owned by [A47-AI/a47media-docs-public](https://github.com/A47-AI/a47media-docs-public), with its own [Vercel project](https://vercel.com/a47-media/a47media-docs-public) targeting **https://docs.a47media.com**. This site is independent of the platform deployment. Build settings are configured; GitHub connection, domain attachment, and first deployment remain pending. See that repo's README for build commands, deployment setup, and current rollout status.

The typical local layout is sibling checkouts (`a47-newsroom-platform-andre/` or this `sw-worktree/`, beside `a47media-docs-public/`). This is a working convenience: builds must work independently, without sibling imports, symlinks, or shared environment files. Internal `docs/engineering/`, `docs/solutions/`, and the private team guide in `docs/onboarding/` remain here.

The first public articles were seeded from the former in-app FAQs; the docs repo preserves that initial snapshot’s provenance. The unused FAQ, search UI, and help-only fact renderers have been removed from this app. Public articles are maintained independently, with no live sync. Product code, schemas, and tests remain authoritative for capabilities, prices, and limits.

For every user-facing change, update affected in-app help in the platform PR and public articles in a linked docs PR, or explain why each needs no update. Link both PRs to the same Linear issue, verify the instructions and affected screenshots, and publish docs after the matching product behavior is released. Docs-only corrections can ship independently. Do not overwrite edited public articles with an unreviewed re-export.

---

## 🧭 Product Shape

A47 is **two products sharing one editorial design language**:

- **Marketing site** (`src/app/(marketing)/**`) — serves `a47media.com`: homepage, how-it-works, solutions, customers, company, investors, legal.
- **Product** — gated behind auth, split into two tiers by the `publishers.is_staff` flag (dashboard-consolidation refactor, Jul 2026 — the old `full_platform_access` flag is dormant):

  **Creator tier (every signed-in user)** — supported self-serve AI studio tools for ad-hoc work:
  | Tool | Route |
  |---|---|
  | AI Videos (multi-provider T2V/I2V/R2V) | `/dashboard/ai-videos` |
  | AI Images (multi-model T2I) | `/dashboard/ai-images` |
  | Audio Studio (Voiceover; Sound Scene and Music for enabled users) | `/dashboard/ai-audio` |
  | Power Studio (desktop canvas, templates, connected image/video blocks) | `/dashboard/power-studio` |
  | API keys and MCP connection instructions | `/dashboard/settings?tab=api` |
  | Settings, Help, Notifications | `/dashboard/settings`, `/dashboard/help`, `/dashboard/notifications` |

  Help Center links at `/dashboard/help` permanently redirect to `https://docs.a47media.com/` before dashboard authentication. The login screen links directly to the public docs. The former Help Center page also redirects for client navigation. Public help answers are maintained in the docs repository; this app retains only the compatibility redirect. Verify model capabilities, prices, and MCP tools against their product registries when updating public articles. Update workflow instructions alongside feature changes. Power Studio finishing tools appear only when enabled; MCP client configurations and the downloadable A47 Generate skill are maintained in Settings → API & MCP.

  **Staff tier (`is_staff = true`, adds)** — the agentic newsroom:
  | Surface | Route | What it is |
  |---|---|---|
  | Mission Control | `/mission-control` | Staff cockpit: roster of client workspaces (gated to Master-Lens **Definitive**), ops/exception queues, onboarding (`/mission-control/onboard/[workspaceId]` — intake, then the live build board, then the go-live receipt), and the archived-clients list (`/mission-control/archived`) |
  | Client workspace | `/w/[workspaceId]` | Per-client agentic surface — Chat + content Feed, plus tabs: Library, Brand Setup, Automations, Agent Config |
  | Client detail (lens/compliance) | `/dashboard/clients/[workspaceId]/…` | Master/Sample/QA Lens versioning, editorial-guideline approvals, and the compliance gate for regulated workspaces |

Workspace access follows **one predicate** — `created_by = actor OR is_staff(actor)` — for both reads and writes (see [critical invariants](docs/engineering/critical-invariants.md)).

> **Retired redirect stubs:** `/dashboard/ai-avatars`, `/dashboard/story-studio`, and `/dashboard/reels` redirect to `/dashboard`. Historical media remains readable through the library; shared helpers are retained where live video features import them. Existing redirect stubs remain: `/dashboard/create` (the 6-step content wizard, #370) → `/dashboard/ai-videos`; `/dashboard/brand-rag` (cross-client leak) → `/dashboard`; `/dashboard/history` → `/mission-control`; the top-level Clients roster → `/mission-control`; dashboard-level Automations → `/dashboard/ai-videos` (automations now live inside each client workspace). **Fully removed**: the Figma template engine, the standalone House Lens UI (the lens *data model* lives on in client workspaces), Brand RAG (`src/lib/rag`, `/api/rag/*`), and the template handbook / video-templates surface (`/dashboard/handbook`, `/dashboard/templates`, `/dashboard/video-templates`, `/api/video-voices`, `scripts/fetch-manifest.ts`). **The standalone podcast surface is NOT removed**: the ENG-243 retirement (#524) was reverted by team direction — `/dashboard/podcasts` and `/api/podcasts/*` are live, and the podcast generate route reads the lens through the shared lens assembly (R27 · #533). The pipeline's **audio formats** — Audio Short, Audio Essay and Podcast (2-person) — are live content-pipeline formats separate from that page.

---

## 📁 Project Structure

```
src/
├── app/
│   ├── (marketing)/        # a47media.com — homepage, solutions, how-it-works, customers, investors, legal
│   ├── auth/               # login, sign-up, password reset, OAuth callbacks
│   ├── dashboard/          # Creator studio tools + staff client-detail routes
│   │   ├── ai-videos/ ai-images/ ai-audio/   # supported studio tools
│   │   ├── ai-voice/                       # redirects to Audio Studio Voiceover
│   │   ├── ai-avatars/ story-studio/ reels/  # retired redirects to /dashboard
│   │   ├── clients/[workspaceId]/   # staff: master/sample/qa lens, approvals, compliance
│   │   ├── help/ settings/ notifications/ articles/
│   │   └── (redirect stubs: create, brand-rag, history, automations)
│   ├── mission-control/    # staff cockpit + onboarding flow
│   ├── w/[workspaceId]/    # per-client agentic workspace (chat, feed, library, brand, automations, config)
│   └── api/                # see API groups below
├── components/
│   ├── dashboard/          # two-tier nav (DashboardNav / NavSheetContent, keyed on is_staff)
│   ├── mission-control/    # roster, exception queue, ops alerts, onboarding
│   ├── clients/            # Master/Sample/QA lens, version history
│   ├── compliance/         # approval queue, config form
│   ├── workspace/          # WorkspaceTabs, persistent ChatPanel, content feed
│   ├── automations/        # workspace-scoped automation cards + create dialog
│   ├── ai-videos/ ai-images/ ai-voice/ audio-studio/
│   ├── marketing/editorial/  # editorial component library (marketing surface)
│   ├── articles/ help/ handbook/
│   └── ui/                 # shadcn/ui (new-york) primitives
├── lib/
│   ├── ai/                 # OpenRouter client + all prompts (seedance-prompt-kit, carousel, etc.)
│   ├── agent/              # agentic tool executors, tool-policy, agent video pipeline
│   ├── automation/         # agent-driven automation engine (orchestrator, scheduler, selectors, notify)
│   ├── lens/               # lens data model (parser, QA templates, types)
│   ├── story-studio/ clip-reel/ # shared media helpers used by active video/content paths
│   ├── credits/            # deduct/refund RPCs + constants
│   ├── workspace/          # resolveWorkspaceActor (the single access predicate)
│   ├── net/                # safe-fetch SSRF guard
│   ├── api/                # advisory-lock (row-lease) helper
│   ├── templates/          # plugin manifest + text-limit enforcement
│   └── supabase/           # RLS-aware server + browser clients, createServiceClient
└── types/                  # TypeScript types by domain

docs/
├── engineering/            # current architecture and engineering references
├── solutions/              # searchable problem writeups (plugin-managed)
├── README.md               # documentation map and lifecycle policy
└── catalog.json            # machine-readable canonical document catalog

AGENTS.md     # concise cross-tool operating contract for coding agents
CLAUDE.md     # Claude Code compatibility shim importing AGENTS.md
README.md     # this file
```

**Key conventions**:
- All AI prompts live in `/src/lib/ai/*.ts` (code is source of truth, not docs).
- All LLM/vision/search/image/video calls route through **OpenRouter** via `callOpenRouter()` — no direct provider SDKs (there is no `openai` npm dependency; OpenRouter is called with `OPENROUTER_API_KEY` + fetch). Exceptions are the media providers reached directly by contract: DashScope, BytePlus, HeyGen, ElevenLabs, Gemini Developer API.
- RLS enabled on all tables; use `createServiceClient()` for admin operations.
- `@/` path alias maps to `src/`.

---

## 🔧 API Route Groups (`src/app/api/`)

| Group | Purpose |
|---|---|
| `agent` | Per-workspace agentic chat — conversations, messages, active runs |
| `automations` | Automation CRUD, run, toggle, run history |
| `ai-videos` / `ai-images` / `ai-voice` | Supported studio generation CRUD, uploads, enhance/refine |
| `audio-scenes` | Flagged Sound Scene generation, owned references, private assets, status, and deletion |
| `clients` | Client-workspace mgmt — brand research, editorial guidelines, master/sample/QA lens versioning, compliance config |
| `compliance` | Compliance queue + per-piece submit/approve/reject/retract |
| `content-feed` / `feed` | Workspace content feed — detail, publish, review, regenerate |
| `mission-control` | Ops alerts |
| `workspaces` / `w` | Workspace CRUD/migrate; per-workspace brand-doc, brand-kit, onboarding basics, video pipeline. `/w/[id]/brand` is the Brand Book (Voice · Rules · Look · Sound & Video); `/w/[id]/brand/print` is its printable edition |
| `credits` / `checkout` | Credit balance + transactions; Stripe checkout |
| `video-generation` / `video-voices` / `presenters` / `voices` | HeyGen integration + voice/presenter catalog |
| `carousel` / `generate-image` | Carousel slide rendering; `generate-image` is closed (410, ENG-1140) — use `v1/ai-images` |
| `social` / `linkedin` / `x` | Social connect/callback/disconnect/post + OAuth; per-client WordPress publish (`social/wordpress`) |
| `search` / `articles` / `saved-articles` | News + topic search, article extraction |
| `cron` | Scheduled jobs — feed ingest/embed/cluster, queue drains, polling, cleanup, audit anchoring |
| `webhook` | Inbound — apify, byteplus-video, n8n callbacks, n8n-images, stripe |

---

## 🎯 Core Features

**Agentic newsroom** (staff, per client workspace):
- **Mission Control** — roster of client workspaces gated to Master-Lens Definitive state, ops/exception queues, Add-Client onboarding.
- **Client onboarding lifecycle** — a two-minute intake starts every generation at once; a live build board reports each step honestly (done · working · waiting on you · needs input · failed · unknown · not applicable); the receipt's one click records the review and is the ONLY thing that takes a workspace live. After that, every adjustment happens in the Brand Book (`/w/[workspaceId]/brand`) — a chaptered, PDF-exportable document — never back in onboarding.
- **House Lens system** — Master / Sample / QA lens versioning per client, promoted to Definitive to make a workspace production-eligible.
- **Agentic chat + content feed** — the agent produces multi-format content inside the workspace; runs surface in a live feed.
- **Automations** — agent-driven, workspace-scoped scheduled content generation with article/angle selection, client-scoped management, failure notifications.
- **Compliance gate** — regulated workspaces route content through mandatory disclaimer injection, advisory rule-check, forced independent human approval, a pinned approved artifact re-checked at publish, and a hash-chained audit log.
- **Research-source provenance** — agent content cites its research sources at publish (footnote/caption) behind a hard publish gate.
- **Source verification + claim check** (ENG-90, Jul 2026) — verify-before-writer research, a server-managed `content_class` publish gate that refuses unverified factual pieces, and a publish-time claim check judging the shipping body (fail-closed; `CLAIM_CHECK_ENABLED` kill switch).
- **Source-photo heroes** — article hero images use real source photos with a per-client watermark (no AI-generated heroes).

**Supported self-serve AI studio** (every user):
- **AI Videos** — multi-provider T2V/I2V/R2V (Seedance 2.0, Wan 2.7, HappyHorse 1.0, Gemini Omni Flash) with credit billing and webhook + polling reconciliation.
- **AI Images** — multi-model T2I (Seedream 5.0 + Pro, GPT Image 2.5 Flare and Sunburst via OpenRouter, Nano Banana) with reference uploads and aspect-ratio config.
- **Audio Studio** — Voiceover retains character billing at `/dashboard/ai-audio?mode=voiceover`; `/dashboard/ai-voice` redirects there. Sound Scene is the default for enabled users and bills requested duration through its own generation records and durable workflow. Music is an allowlisted mode for standalone songs or instrumental background tracks. It bills one credit for a 30-second clip or two for a longer track and provides MP3 downloads. Image and timing capabilities are independently feature-gated; timing uses 100-millisecond start/end dialogue windows.

**Retired legacy media:** AI Avatars, Story Studio, and Reels/Paper Explainer are unsupported and excluded from the product. Their historical data and media-library contracts remain; legacy-named helpers with live agent-video consumers are shared runtime code.

**Platform**:
- **Credit system** — atomic upfront deduction (Postgres RPC), idempotent refunds, cap-and-reconcile billing, Realtime balance sync.
- **Video worker pipeline** — VPS worker (TTS, HeyGen Engine IV with OmniHuman fallback, FFmpeg, Remotion overlays, B-roll acquisition) + a separate stitch worker for multi-scene assembly.
- **Carousel** — dynamic template selection, live Konva text rendering, per-slide re-render via VPS ComfyUI.
- **In-app publishing** — post outputs to YouTube/TikTok/Facebook/X/Instagram and LinkedIn via Post for Me, plus a per-client WordPress connector (workspace-scoped, SSRF-guarded), with poll-based status reconciliation. Note: the client-workspace content-feed publish is a deliberate internal dry run — real outward posting is switched on per client (see `docs/solutions/conventions/content-feed-publish-dry-run-vs-shipped-social-posting.md`).
- **Personalized news feed** — Postgres FTS + pgvector clustering + interest classification (Claude Haiku via OpenRouter).
- **Internal templates / plugin manifest** — GitHub-driven manifest fetched at build; video command builder with dynamic pipeline flags; downloadable AE templates.

---

## 🗄️ Database (Supabase / Postgres)

**Key tables**: `publishers` (accounts; `is_staff` gates the staff tier), `lenses` / `lens_versions` (brand voice), `client_workspaces` (onboarding lifecycle), `news` (editorial + user-searched articles), `runs` / `artifacts` / `content_outputs` (generation pipeline), `content_output_posts` + `social_connections` (publishing), `ai_video_generations` / `ai_image_generations` (studio), `compliance_pieces` + audit tables (regulated), `credits`, `automations`, `notifications`. Legacy `story_*`, `ugc_reels`, and avatar-generation tables remain for retired features pending safe removal; their presence does not imply product support.

**Patterns**: RLS on all tables (service role for admin ops); artifact versioning (`is_active`, `is_definitive`, `version_number`); pgvector on `feed_articles.embedding` + `feed_cluster_centroids.centroid`; several tables carry **server-managed columns** (onboarding status, approval attribution, generated-asset state) enforced at the DB boundary, not the app route. Many `story_*` and downloadable-template migrations are **hand-run** against production, then graduated onto the schema baseline — see [critical invariants](docs/engineering/critical-invariants.md) before writing DDL.

---

## 🔑 Environment Variables

Create `.env.local`. The headline groups (see code for the full set, including feature flags and concurrency limits):

```env
# Supabase / storage
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_BUCKET=

# AI / research (all LLM via OpenRouter; Gemini + Tavily direct)
OPENROUTER_API_KEY=
GEMINI_API_KEY=            # server-side (NOT NEXT_PUBLIC)
# Music mode is off until a small creator allowlist is configured.
AUDIO_STUDIO_MUSIC_ENABLED=false
AUDIO_STUDIO_MUSIC_ALLOWLIST=  # comma-separated user UUIDs; * alone opens to all signed-in users
TAVILY_API_KEY=

# Video providers — DashScope (Wan/HappyHorse) + BytePlus (Seedance/Seedream) + TOS storage
DASHSCOPE_API_KEY=
ARK_API_KEY=
BYTEPLUS_AK=
BYTEPLUS_SK=
TOS_ACCESS_KEY=
TOS_SECRET_KEY=
TOS_BUCKET=

# Retired legacy avatar integration — retained only until safe removal
HEYGEN_API_KEY=

# Video workers (VPS)
VIDEO_WORKER_URL=
VIDEO_WORKER_SECRET=
VIDEO_STITCH_WORKER_URL=
VIDEO_STITCH_WORKER_SECRET=
VIDEO_STORAGE_PROVIDER=      # tos | supabase

# Social / publishing
POSTFORME_API_KEY=
POSTFORME_WEBHOOK_SECRET=
# Self-hosted Postiz (optional). When both are set, Newsroom uses Postiz.
POSTIZ_BASE_URL=
POSTIZ_API_KEY=
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
X_CLIENT_ID=
X_CLIENT_SECRET=

# n8n graphics
N8N_GRAPHIC_WEBHOOK_URL=
N8N_CALLBACK_SECRET=

# Stripe (credits)
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=

# Compliance (optional HMAC signing + WORM audit storage)
# HMAC is optional. Gate transitions persist a plain audit row without this key.
COMPLIANCE_AUDIT_HMAC_KEY=
COMPLIANCE_WORM_BUCKET=

# Build (Vercel)
GITHUB_TOKEN=               # classic PAT, repo scope — optional GitHub fetches (e.g. font catalog seed)
CRON_SECRET=
```

See [critical invariants](docs/engineering/critical-invariants.md) for provider and media-billing safety constraints.

**Analytics.** Vercel Analytics (page views) and Google Analytics 4 both run from the root layout. The GA tag renders only when `VERCEL_ENV=production`, so previews and local dev never report. The measurement ID, the event vocabulary (`login`, `sign_up`, `contact_request`, `demo_booked`) and the `user_id` / `account_type` (staff vs client) identity live in `src/lib/analytics/gtag.ts`; adding an event means calling `trackEvent` from a client component. The CSP in `next.config.js` must keep the `googletagmanager.com` / `google-analytics.com` hosts or the tag is blocked silently.

---

## 💻 Development

```bash
npm run dev              # localhost:3000 (Turbopack + 8GB heap) + local Workflow UI
npm run dev:webpack      # Same setup with Webpack for bundler troubleshooting
npm run build            # next build + OCR/FFmpeg packaging and trace guard
npm test                 # Vitest (watch)
npm run test:run         # Vitest (single pass) — run one file: npx vitest run path/to/file.test.ts
npm run test:integration # Vitest against a real Postgres (schema baseline)
npm run lint:rpc-guard   # custom guard: RPC try/catch usage
npm run lint:bloat       # tracked Git files: generated output and media size
```

Development uses Turbopack on the pinned Next.js version. For app-only development use `npm run dev:app`; `npm run dev:app:webpack` keeps the Webpack fallback available. If you need to reset the compiler cache, stop the server and remove only `.next/dev/cache`. Local Workflow records live in `.next/workflow-data` and should be retained.

There is **no `npm run lint`**. Static checks are `lint:rpc-guard`, `lint:bloat`, and `docs:check`; production builds also run `lint:server-traces` to keep repo docs/mockups out of server packages and preserve OCR/FFmpeg runtime files. Tests live in `__tests__/`, `scripts/`, and `src/`. Unit tests run as two Vitest projects: `*.test.tsx` screen tests (plus the `.ts` files listed in `vitest.dom-files.ts`) run in jsdom, and everything else runs in plain Node. A `.ts` test that fails with "document is not defined" belongs on that list. CI gates include unit tests, real Postgres tests, migrations replay, static guards, and the Vercel build.

The bloat guard reads tracked Git blobs, so local caches do not fail it. Generated output must stay untracked. Media over 5 MiB needs an owner, reason, and maximum byte count in `scripts/lint/repo-bloat-exceptions.json`; remove an exception when its asset is deleted or falls below the limit. Static guards run on every PR so output accidentally committed outside normal source folders is still checked.

> The **Trigger.dev deployment** GitHub check is environmental (this repo has no Trigger.dev config) — non-blocking, ignore it for merge-safety.

---

## 🤖 Compound Engineering Workflow

This project uses [Every's Compound Engineering](https://every.to/guides/compound-engineering) plugin (enabled in `.claude/settings.json`, alongside the Karpathy coding-guidelines skill).

```bash
/workflows:plan       # structured implementation plan (spawns research agents)
/workflows:work       # implement plan in an isolated branch with auto-testing
/workflows:review     # specialized reviewers (security, performance, architecture)
/workflows:compound   # document the solution to docs/solutions/ for future reuse
```

**Best practices**: plan first and review the final PR; grant the agent tests/logs/deploys; keep `AGENTS.md` concise and the critical invariants current; use `/workflows:compound` after solving tricky issues (RLS policies, provider integrations). Coding posture follows the [karpathy-guidelines](https://github.com/forrestchang/andrej-karpathy-skills) — think before coding, simplicity first, surgical changes.

---

## 📚 Documentation

**Actively maintained**:
1. **[AGENTS.md](AGENTS.md)** — concise cross-tool operating contract for coding agents.
2. **[docs/README.md](docs/README.md)** — current documentation map and lifecycle policy.
3. **[docs/engineering/](docs/engineering/)** — current architecture, critical invariants, runbooks, and engineering references.
4. **[docs/solutions/](docs/solutions/)** — searchable problem writeups by category.

---

## 🤝 Support

- **Agent operating contract**: [AGENTS.md](AGENTS.md)
- **Technical issues**: open a GitHub issue or ask the team.

**License**: Private and proprietary.
