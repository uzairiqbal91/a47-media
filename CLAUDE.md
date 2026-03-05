# A47 Media Workbench

AI-powered content automation platform. News articles into multi-format content (video, audio, text, graphic) via "House Lens" brand voice system.

**Stack**: Next.js 14 + React 18 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Detailed docs**: [Architecture & File Paths](docs/ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel Rendering](docs/CAROUSEL.md) | [History](docs/HISTORY.md)

## Quick Start

```bash
npm run dev                 # Dev server (http://localhost:3000)
npm run build              # Production build
vercel ls                  # Check deployment status
```

**Key URLs**: `/dashboard`, `/dashboard/create`, `/dashboard/templates` (`?tab=brand-kit`), `/dashboard/library`, `/dashboard/help`

---

## Critical Gotchas

### Database
- **publishers table**: Query with `.eq('id', user.id)` -- NOT `.eq('publisher_id', user.id)`. The `publisher_id` column on `publishers` is unused (always NULL).
- **brand_kits**: MUST include `.eq('publisher_id', user.id)`. Handle PGRST116 -- `.single()` without filter causes 406.
- **Privacy filters**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for article queries.
- **RLS bypass**: `createServiceClient()` from `/src/lib/supabase/server.ts`.
- **Soft-delete (lenses)**: Always add `.is('archived_at', null)` to lens queries.

### TypeScript
- Use `Array.from(new Set())` instead of `[...new Set()]`.
- `design-ref/` excluded in tsconfig -- Figma reference code only.

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` -- no direct OpenAI SDK.
- **Grok search**: Model MUST be `x-ai/grok-4.1-fast:online` (`:online` suffix required).
- **JSON extraction**: `parseAIResponse()` has fallback regex for `{...}` / `[...]`.
- **Carousel maxTokens**: Must be 8192+ -- at 4096, JSON truncation causes silent data loss via `jsonrepair`.
- **Text limits**: `enforceTextLimits()` in `src/lib/templates/enforceTextLimits.ts` -- server-side enforcement after AI generation. Char limits > word counts. `buildTemplateLimitsLookup()` feeds per-field limits to copy prompt.

### n8n Webhooks
- **Fire-and-forget**: Step 7 triggers webhook, DB trigger populates `generated_image_urls`, frontend polls.
- **Smart retrigger**: "Check Again" only when zero images (partial = still working).
- **Callback**: `/api/webhook/n8n-callback` accepts `{ runId, imageUrls, sourceImageUrls }`. Auth: `N8N_CALLBACK_SECRET` Bearer token.
- **Do NOT inject `news.image_scrape_url`** -- external URLs unreachable from VPS. Only Seedream URLs from callback.

### Figma
- Body size limit: `50mb` in `next.config.js`.
- All routes check `user_templates.user_id = auth.uid()`.

---

## AI System

### Models

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 via OpenRouter |
| Search | Grok 4.1 Fast `:online` |
| TTS (stock) | Qwen3-TTS-Instruct-Flash (DashScope) |
| TTS (custom) | Qwen3-TTS-VD-2026-01-26 (Ali/Aisha) |
| TTS (ElevenLabs) | eleven_multilingual_v2 |
| I2V | BytePlus OmniHuman 1.5 |

### Prompt Files
All importable from `@/lib/ai`: `wizard-prompts.ts`, `carousel-prompts.ts`, `audio-prompts.ts`, `infographic-prompts.ts`, `lens-prompts.ts`, `search-prompts.ts`, `video-storyboard-prompt.ts`, `help-prompts.ts`, `article-prompts.ts`

### Template Selection
- DB query: `status = 'WORKING'` AND `selection_criteria IS NOT NULL`.
- `priority: 1` = highest preference.
- `news_carousel_4`: Only when article has 60-64 word formal quote.

---

## Design System

- **Colors**: Red (#FF3C51) + Navy (#12122E), mapped to shadcn semantic tokens
- **Fonts**: Saira Semi Condensed (headings, `font-['Saira_Semi_Condensed',sans-serif]`) + Montserrat (body, `font-['Montserrat',sans-serif]`)
- **Components**: shadcn/ui (Button, Input, Tabs, Separator, Accordion, Badge, Switch, Label)
- **Tokens**: `bg-primary`, `text-primary`, `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`
- **NEVER**: `text-neutral-*`, `bg-neutral-*`, glassmorphism (`bg-white/40 backdrop-blur-xl`) -- use `bg-card`, `bg-muted/50`
- **Dark surfaces**: `bg-white/10`, `bg-white/20` (not `bg-muted`)
- **Error states**: `bg-destructive/5 border-destructive/20 text-destructive`
- **Sidebar**: Navy with `--sidebar-*` tokens, 8 nav items + Help at bottom
- **Card radius**: Dashboard/Sources cards `rounded-[4px]`, others `rounded-lg`

---

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `OPENROUTER_API_KEY` | AI (Claude + Grok) |
| `DASHSCOPE_API_KEY` | TTS synthesis |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS (optional) |
| `FIGMA_API_URL` | `http://72.62.254.27:8200` |
| `N8N_GRAPHIC_WEBHOOK_URL` | Image generation |
| `VIDEO_WORKER_URL` | `http://72.62.254.27:3100` |
| `VIDEO_WORKER_SECRET` | Worker auth |
| `PEXELS_API_KEY` | B-roll search (optional) |
| `YT_PROXY_URL` | `http://136.113.202.246:3200` |
| `YT_PROXY_SECRET` | Proxy auth |
| `BYTEPLUS_AK/SK` | OmniHuman 1.5 (VPS) |

---

## Deployment

- **Vercel team**: a47-media, project: a47-newsroom-platform-andre
- **Auto-deploy**: Push to `main` triggers production
- **Node**: 24.x
- **Constraint**: Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components

---

## Current Priorities

1. **Brand Kit Integration** (High): Feed brand assets to AI prompts, connect avatar to video
2. **Multi-Template Support** (Medium): Fix Figma storage for multiple templates per user
3. **End-to-End Testing** (Medium): Full wizard flow + regeneration + n8n image verification

## Active Issues

- n8n download testing: Individual/batch download and ZIP handling need verification
- Mobile scroll performance: Large content may lag
- API timeout handling: Long AI generation needs progress indicators
- Multiple GoTrueClient warning: Cosmetic -- implement singleton pattern
