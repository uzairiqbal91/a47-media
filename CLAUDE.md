# A47 Media Workbench

AI-powered content automation platform. News articles into multi-format content (video, audio, text, graphic) via "House Lens" brand voice system.

**Stack**: Next.js 14 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Reference docs**: [Architecture & File Paths](docs/ARCHITECTURE.md) | [Workspace Model](docs/WORKSPACE-MODEL.md) | [Agent Architecture](docs/AGENT-ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [AI Videos](docs/AI-VIDEOS.md) | [Social Posting](docs/SOCIAL-POSTING.md) | [History](docs/HISTORY.md)

## Quick Start

```bash
npm run dev                 # Dev server (http://localhost:3000)
npm run build              # Production build
```

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates` (`?tab=brand-kit`), `/dashboard/library`, `/dashboard/ai-videos`, `/dashboard/ai-images`, `/dashboard/help`, `/mission-control`, `/w/[workspaceId]`, `/(marketing)` (landing page, solutions, platform, about, contact)

### Branding & Meta
- **Favicon**: `src/app/favicon.ico` (32x32), `src/app/icon.png` (32x32), `src/app/apple-icon.png` (180x180) — all from A47 logo
- **OG image**: `src/app/opengraph-image.png` — static 1200x630 hero from Figma landing page design
- **Logo wordmark**: `public/a47-logo.png` — "A47 Media" text logo (red A47, navy Media) from Figma
- **Metadata**: Title "A47 Media - AI Video Studio" in `src/app/layout.tsx`
- **Default signup credits**: 30 (in `src/lib/credits/constants.ts`)

---

## Critical Gotchas

### Database
- **publishers table**: Query with `.eq('id', user.id)` -- NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)`. Handle PGRST116 -- `.single()` without filter causes 406.
- **Privacy filters**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for article queries.
- **RLS bypass**: `createServiceClient()` from `/src/lib/supabase/server.ts`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)` to lens queries.
- **Social posting status**: DO NOT read/write `content_outputs.{youtube,tiktok,facebook}_*` columns (dropped on 2026-03-12). Use `content_output_posts` table as source of truth.
- **LinkedIn OAuth env**: Requires `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI` (points to `/dashboard/settings/linkedin-callback`).
- **Workspace model**: `client_workspaces` table — single-owner (`created_by = auth.uid()`). See [Workspace Model](docs/WORKSPACE-MODEL.md).
- **Workspace service client**: Use `createWorkspaceScopedClient(workspaceId, userId)` from `src/lib/workspace/workspace-scoped-client.ts`. Never pass raw `createServiceClient()` to agent tool executors.
- **Agent chat rate limit**: Max 3 concurrent agent tasks per workspace. 10K char message limit. Agent loop max 15 iterations.
- **Cursor pagination**: Content feed uses composite key `(created_at DESC, id DESC)`. Cursor values MUST be validated as ISO timestamp + UUID before interpolation into PostgREST filters (injection prevention).
- **`.in()` URL length limit**: Supabase `.in('col', ids)` encodes as URL query params. Use `queryInChunks()` pattern (batch at 50 IDs) for large ID sets.
- **`listUsers()` at scale**: Admin `listUsers({ perPage: N })` returns "Database error" beyond ~800 users (pagination bug). Never use for bulk queries — use SQL Editor (`SELECT FROM auth.users`) instead.
- **Stress test cleanup**: `scripts/stress-test/cleanup-safe.ts` — regex-validated cascading delete for test data (use `--dry-run` to verify first).

### TypeScript
- Use `Array.from(new Set())` instead of `[...new Set()]`.
- `design-ref/` excluded in tsconfig -- Figma reference code only.

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` -- no direct OpenAI SDK.
- **Grok search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix required).
- **JSON extraction**: `parseAIResponse()` has fallback regex for `{...}` / `[...]`.
- **Carousel maxTokens**: Must be 8192+ -- at 4096, JSON truncation causes silent data loss via `jsonrepair`.
- **Text limits**: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts` -- server-side enforcement after AI generation.

### n8n Webhooks
- **Awaited fetch**: `/api/webhook/n8n-images` sends payload to n8n with `callbackSecret` and **awaits** the response — Vercel kills the function before n8n receives it otherwise.
- **Smart retrigger**: "Check Again" only when zero images (partial = still working).
- **n8n callback arrays**: `imageUrls` and `sourceImageUrls` MUST be JSON arrays, not comma-joined strings.
- **sourceImageUrls must use `/public/`**: Supabase storage URLs must include `/public/` segment.
- **Do NOT inject `news.image_scrape_url`** -- external URLs unreachable from VPS. Only Seedream URLs from callback.

### AI Videos (safety-critical only — full details in [AI-VIDEOS.md](docs/AI-VIDEOS.md))
- **Seedance poll response path**: `data.content.video_url` (NOT `data.output.video_url`).
- **SSRF allowlist**: `ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts` — must include `volces.com` (Seedance) and `oss-accelerate.aliyuncs.com` (DashScope). Uses `hostname === h || hostname.endsWith('.'+h)`. DashScope uses variable subdomains (`dashscope-{hash}.oss-accelerate.aliyuncs.com`) — use base domain wildcarding.
- **CSP for new providers**: When adding a video provider, update THREE places: (1) SSRF allowlist in `ai-video-providers.ts`, (2) `media-src` in `next.config.js`, (3) `connect-src` in `next.config.js`. Missing any one causes silent failure.
- **DashScope media types**: I2V requires `media[].type = 'first_frame'`, R2V requires `'reference_image'` — NOT `'image'`.
- **DashScope no webhook**: Poll-only. Server cron `/api/cron/poll-dashscope` (every 60s) is the primary completion mechanism. **TODO**: Evaluate scale impact — at 500+ concurrent Wan jobs, polling may hit DashScope rate limits.
- **Prompt enhancement gating**: Seedance uses our Claude Sonnet enhance button. Wan models use DashScope's native `prompt_extend` (default true). Never both — causes double enhancement. See `docs/solutions/integration-issues/dual-prompt-enhancement-seedance-wan-gating.md`.
- **Negative prompt**: Supported by all models (Seedance + all Wan). Passed via `input.negative_prompt` for DashScope, `req_params.negative_prompt` for Seedance. Max 500 chars.
- **Frame URL validation**: `firstFrameUrl`/`lastFrameUrl` MUST be validated against Supabase storage origin before forwarding to provider.
- **Credit billing**: Upfront `deduct_credits` RPC → refund on failure. 402 response for insufficient credits.
- **Idempotency guard**: Both webhook and polling use CAS transition `processing → downloading` to claim the row. Only one handler proceeds.
- **Immediate CDN serve (Mar 24, 2026)**: On completion, `video_url` is set to provider CDN URL immediately (user sees video instantly). Background cron (`/api/cron/ai-video-reupload`) reuploads to Supabase every 60s. `provider_video_url` stores original CDN URL permanently. `reupload_status`: NULL → pending → uploading → completed/failed. CDN URL TTL: ~24h (both BytePlus and DashScope). Queue slot freed instantly. URL pinning in `VideoCard`/`VideoLightbox` prevents playback restart during URL swap. Emergency rollback: `scripts/emergency-reupload.ts`. Test results: [cdn-immediate-serve-test-results.md](docs/solutions/performance-issues/cdn-immediate-serve-test-results.md).

### AI Images (safety-critical only — full details in [ARCHITECTURE.md](docs/ARCHITECTURE.md))
- **Seedream `image` parameter**: Reference image URL passed as `image` field in API body.
- **Per-user concurrency**: Max 4 active images. `MAX_USER_CONCURRENT_IMAGES` env var (default 4).
- **Credit cost**: 1 credit per image. Credits are the natural rate limiter (daily rate limit removed).
- **SSRF guard**: `isAllowedImageHost()` in `ai-image-models.ts`.

### Git / Merge Safety
- **After pulling upstream**: Always run `git diff HEAD~1 HEAD --stat` to check scope.
- **Never "accept mine" wholesale** on merge conflicts — inspect each file.
- **Recovery**: `git show HEAD~1:<file>` to get pre-merge version.

### Figma
- Body size limit: `50mb` in `next.config.js` applies to **Server Actions only**, NOT API Route Handlers. Vercel's hard limit for API routes is 4.5MB.
- **Large uploads (>4.5MB)**: Use the Server Action in `src/lib/figma/actions.ts` instead of the API route.

---

## AI Models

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
| T2V (Seedance) | BytePlus Seedance 1.5 via ModelArk |
| T2V (Wan) | DashScope wan2.7-t2v (poll-only, no webhook) |
| I2V (Wan) | DashScope wan2.7-i2v (media type: `first_frame`) |
| R2V (Wan) | DashScope wan2.7-r2v (media type: `reference_image`) |
| T2I (Seedream) | BytePlus Seedream 5.0 Lite (`seedream-5-0-260128`) |
| Vision (enhance-prompt) | Gemini 2.0 Flash via OpenRouter |
| Topic classifier | Claude Haiku 4.5 via OpenRouter |
| Web search (enhance-prompt) | Perplexity Sonar via OpenRouter |

---

## Design System (Redesign Feb 2026)

- **Brand Colors**: Red (#FF3C51) + Navy (#12122E), mapped to shadcn semantic tokens
- **Fonts**: Saira Semi Condensed (headings, 500/600/700) + Montserrat (body, 400/500/600)
- **Font classes**: `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body
- **Components**: shadcn/ui (Button, Input, Tabs, Separator, Accordion, Badge, Switch, Label)
- **Color tokens**: Use `bg-primary`, `text-primary`, `bg-secondary`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-card`, `border`
- **NEVER use**: `text-neutral-*`, `bg-neutral-*`, `border-neutral-*` hardcoded colors — always use semantic tokens
- **NEVER use**: Glassmorphism (`bg-white/40 backdrop-blur-xl`, `bg-white/60`, `bg-white/80`) — use `bg-card`, `bg-muted/50`, `bg-background`
- **Dark surfaces**: Inside dark backgrounds, use `bg-white/10`, `bg-white/20` instead of `bg-muted`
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

## Active Issues

- **DashScope webhook gap** (P2): DashScope API has NO webhook support — completion relies on server-side polling cron (60s). At scale (500+ concurrent Wan jobs), could hit DashScope rate limits. Evaluate: smart backoff, longer poll intervals, multi-key rotation for DashScope, or cap concurrent Wan jobs. For hackathon-scale, prefer Seedance (has webhooks + multi-account keys).
- **API timeout handling** (P2): Content/storyboard routes missing `maxDuration` export — Vercel may kill long AI calls.
- Mobile scroll performance (P3): No virtualization/lazy loading for large content displays.
