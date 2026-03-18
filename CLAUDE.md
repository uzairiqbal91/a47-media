# A47 Media Workbench

AI-powered content automation platform. News articles into multi-format content (video, audio, text, graphic) via "House Lens" brand voice system.

**Stack**: Next.js 14 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Docs**: [Architecture & File Paths](docs/ARCHITECTURE.md) | [Workspace Model](docs/WORKSPACE-MODEL.md) | [Agent Architecture](docs/AGENT-ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [AI Videos](docs/AI-VIDEOS.md) | [Social Posting](docs/SOCIAL-POSTING.md) | [History](docs/HISTORY.md)

## Quick Start

```bash
npm run dev                 # Dev server (http://localhost:3000)
npm run build              # Production build
vercel ls                  # Check deployment status
```

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates` (`?tab=brand-kit`), `/dashboard/library`, `/dashboard/ai-videos`, `/dashboard/ai-images`, `/dashboard/podcasts`, `/dashboard/brand-rag`, `/dashboard/notifications`, `/dashboard/help`, `/mission-control`, `/w/[workspaceId]`

---

## Critical Gotchas

### Database
- **publishers table**: Query with `.eq('id', user.id)` — NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)`. Handle PGRST116 — `.single()` without filter causes 406.
- **Privacy filters**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for article queries.
- **RLS bypass**: `createServiceClient()` from `/src/lib/supabase/server.ts`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)` to lens queries.
- **Social posting status**: DO NOT read/write `content_outputs.{youtube,tiktok,facebook}_*` columns (dropped 2026-03-12). Use `content_output_posts` table as source of truth.
- **Workspace service client**: Use `createWorkspaceScopedClient(workspaceId, userId)` from `src/lib/workspace/workspace-scoped-client.ts`. Never pass raw `createServiceClient()` to agent tool executors.
- **Agent chat rate limit**: Max 3 concurrent agent tasks per workspace. 10K char message limit. Agent loop max 15 iterations.
- **Cursor pagination**: Content feed uses composite key `(created_at DESC, id DESC)`. Cursor values MUST be validated as ISO timestamp + UUID before interpolation into PostgREST filters (injection prevention).

### TypeScript
- Use `Array.from(new Set())` instead of `[...new Set()]`.
- `design-ref/` excluded in tsconfig — Figma reference code only.

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` — no direct OpenAI SDK.
- **Grok search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix required).
- **JSON extraction**: `parseAIResponse()` has fallback regex for `{...}` / `[...]`.
- **Carousel maxTokens**: Must be 8192+ — at 4096, JSON truncation causes silent data loss via `jsonrepair`.
- **Text limits**: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts` — server-side enforcement after AI generation.

### n8n Webhooks (legacy — stable, no new development)
- `/api/webhook/n8n-images` MUST **await** the fetch (not fire-and-forget) — Vercel kills the function otherwise.
- `imageUrls`/`sourceImageUrls` MUST be JSON arrays, not comma-joined strings.
- Supabase storage URLs MUST include `/public/` segment. Do NOT inject `news.image_scrape_url`.

### AI Videos (safety-critical — full details in [docs/AI-VIDEOS.md](docs/AI-VIDEOS.md))
- **Seedance poll response path**: `data.content.video_url` (NOT `data.output.video_url`).
- **SSRF allowlist**: `ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts` — must include `volces.com`. Uses `hostname === h || hostname.endsWith('.'+h)`.
- **Frame URL validation**: `firstFrameUrl`/`lastFrameUrl` MUST be validated against Supabase storage origin before forwarding to provider.
- **Idempotency guard**: Both webhook and polling use CAS transition `processing → downloading` to claim rows. Only one handler proceeds.
- **Credit billing**: Upfront `deduct_credits` RPC → refund on failure. Rate limits run BEFORE credit deduction.

### Git / Merge Safety
- **After pulling upstream**: Always run `git diff HEAD~1 HEAD --stat` to check scope.
- **Never "accept mine" wholesale** on merge conflicts — inspect each file.

### Figma
- `50mb` body size limit in `next.config.js` applies to **Server Actions only**, NOT API Route Handlers. Use `src/lib/figma/actions.ts` for uploads >4.5MB.
- All routes check `user_templates.user_id = auth.uid()`.

---

## AI System

### Models

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 via OpenRouter |
| Vision (docs/images) | Llama 4 Maverick via OpenRouter |
| Vision (YouTube) | Llama 3.2 90B Vision via OpenRouter |
| Search | Grok 4.1 Fast `:online` |
| TTS (stock) | Qwen3-TTS-Instruct-Flash (DashScope) |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 (Ali/Aisha) |
| TTS (ElevenLabs) | eleven_multilingual_v2 |
| I2V | BytePlus OmniHuman 1.5 |
| T2V | BytePlus Seedance 1.5 via ModelArk |
| T2I | BytePlus Seedream 5.0 Lite (`seedream-5-0-260128`) via ModelArk |
| Vision (enhance-prompt) | Gemini 2.0 Flash via OpenRouter |

### Prompt Files
All importable from `@/lib/ai`: `wizard-prompts.ts`, `carousel-prompts.ts`, `audio-prompts.ts`, `infographic-prompts.ts`, `lens-prompts.ts`, `search-prompts.ts`, `video-storyboard-prompt.ts`, `help-prompts.ts`, `article-prompts.ts`

### Template Selection
- DB query: `status = 'WORKING'` AND `selection_criteria IS NOT NULL`.
- `priority: 1` = highest preference.
- `news_carousel_4`: Only when article has 60-64 word formal quote.

---

## Code Patterns

### Error Handling
- API error responses surface actual error messages (not generic text) — check browser console/network tab.
- Wizard steps show previous valid data alongside error banners (don't gate display on `!error`).

### Server-Side Patterns
- Proxy for n8n webhooks (CORS bypass).
- Use `createServiceClient()` for RLS bypass (service role key).

### Frontend Patterns
- Progressive image loading: poll until ALL expected images arrive (not just first one).
- Three-way polling logic: all present → ready; partial → poll (skip webhook); zero → trigger webhook + poll.

### Design System (Redesign Feb 2026)
- **Brand Colors**: Red (#FF3C51) + Navy (#12122E), mapped to shadcn semantic tokens
- **Fonts**: Saira Semi Condensed (headings, 500/600/700) + Montserrat (body, 400/500/600)
- **Font classes**: `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body
- **Components**: shadcn/ui (Button, Input, Tabs, Separator, Accordion, Badge, Switch, Label)
- **Color tokens**: Use `bg-primary`, `text-primary`, `bg-secondary`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-card`, `border`
- **NEVER use**: `text-neutral-*`, `bg-neutral-*`, `border-neutral-*` hardcoded colors — always use semantic tokens
- **NEVER use**: Glassmorphism (`bg-white/40 backdrop-blur-xl`, etc.) — use `bg-card`, `bg-muted/50`, `bg-background`
- **Dark surfaces**: Inside dark backgrounds (e.g. AudioPlayer), use `bg-white/10`, `bg-white/20` instead of `bg-muted`
- **Error states**: `bg-destructive/5 border-destructive/20 text-destructive`
- **Sidebar**: Navy with `--sidebar-*` tokens, 8 nav items + Help at bottom
- **Card radius**: Dashboard/Sources cards `rounded-[4px]`, others `rounded-lg`

---

## Deployment

- **Vercel team**: a47-media, project: a47-newsroom-platform-andre
- **Auto-deploy**: Push to `main` triggers production
- **Node**: 24.x
- **Constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components

---

## Current Priorities

### 1. Brand Kit Integration (High)
Connect brand assets to content generation: brand colors to AI prompts, brand guidelines in storyboard/content generation, AI avatar to video workflows.

### 2. Multi-Template Support (Medium)
Fix Figma template storage to support multiple templates per user (auto-append template_id to path_prefix OR frontend pre-generates template_id).

### 3. End-to-End Testing (Medium)
Full flow verification: dashboard → lens → article → angles → storyboard → content. All regeneration flows, n8n image generation.

**Recently Completed**: See [docs/HISTORY.md](docs/HISTORY.md) for full changelog.

---

## Active Issues

- **API timeout handling** (P2): Content/storyboard routes missing `maxDuration` export — Vercel may kill long AI calls. Step7 lacks `AbortController`.
- Mobile scroll performance (P3): No virtualization/lazy loading for large content displays. Low priority unless users report lag.
