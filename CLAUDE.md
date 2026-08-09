# A47 Media

*Last Updated: August 9, 2026*

The **agentic newsroom for digital publishers**: six AI agents run a publisher's content operation — source to verified, on-brand, multi-format story, in the masthead's voice via the "House Lens" system, no editors in the loop.

**Stack**: Next.js 16 (App Router) · React 19 · TypeScript · Supabase · OpenRouter (Claude Sonnet 4.5)

> **Docs**: [Design](DESIGN.md) · [Architecture](docs/ARCHITECTURE.md) · [Workspaces](docs/WORKSPACE-MODEL.md) · [Agent](docs/AGENT-ARCHITECTURE.md) · [Agent Runtime](docs/runbooks/agent-workflow-runtime.md) · [Source Fidelity](docs/SOURCE-FIDELITY.md) · [Constraints](docs/CONSTRAINT-ENFORCEMENT.md) · [AI Videos](docs/AI-VIDEOS.md) · [Story Studio](docs/STORY-STUDIO.md) · [Reels](docs/UGC-REELS.md) · [Social](docs/SOCIAL-POSTING.md) · [History](docs/HISTORY.md)
> **[`docs/solutions/`](docs/solutions/)** — past problem writeups; **grep before debugging**. Vocabulary: [`CONCEPTS.md`](CONCEPTS.md).

## How to talk to Andre (ALWAYS ON — every response)

Andre is **not technical** and reads with ADHD. Apply the **`/i-have-adhd:i-have-adhd` skill** (full output shape) to every explanation and status update; it never lapses mid-session. Off only on "stop adhd mode".

- **Plain English** — gloss every technical term on first use: "migration (a one-off script that changes the database's shape)".
- **First line = the next action.** No preamble, no recap, no closers; suppress tangents; end with ONE next action.
- **Number multi-step work** (cap 5) and **restate state every turn**: "Step 3 of 5 done: … Next: …". Give concrete time estimates and a testable win.

## Quick Start

```bash
npm run dev      # :3000 — --webpack + 8GB heap (Turbopack OOMs on Figma/Konva deps)
npm run build    # `prebuild` fetches the manifest from GitHub first
npm run test:run # Vitest — one file: npx vitest run path/to/file.test.ts
```

**Key URLs**: `/dashboard` (+`/ai-videos`, `/ai-images`, `/ai-avatars`, `/ai-voice`, `/story-studio`, `/reels`), `/mission-control`, `/w/[workspaceId]`, `/(marketing)`. Signup credits: 30.

## Critical Gotchas

### Database ([Architecture](docs/ARCHITECTURE.md))
- **Table naming**: never plain `*_templates` — domain prefix (`video_`, `figma_`, `podcast_`).
- **publishers**: `.eq('id', user.id)` (`publisher_id` is always NULL). **brand_kits**: also `.eq('publisher_id', user.id)` + handle PGRST116. **Articles**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`. **Lenses**: `.is('archived_at', null)`.
- **`lens_versions.is_definitive` is the COLUMN and the only source of truth** — the `json_payload` duplicate is DELETED (ENG-173). Do NOT reintroduce it.
- **Advisory locks**: `withAdvisoryLock` row-lease only — NEVER `pg_advisory_lock` (leaks under PgBouncer).
- **Cursor pagination**: validate ISO timestamp + UUID before interpolating (injection). **`.in()`**: `queryInChunks()` (50/batch). **RLS bypass**: `createServiceClient()`. **`credits` is in `supabase_realtime`** — no sensitive columns.
- **Visual generation must consume `loadResolvedVisualSystem()`** (ENG-194) — never guess brand colours/fonts.

### Authorization & publishing ([Workspaces](docs/WORKSPACE-MODEL.md) · [Social](docs/SOCIAL-POSTING.md))
- **ONE predicate**: `created_by = actor OR is_staff(actor)` via `resolveWorkspaceActor()`. Tool executors re-verify it per side-effecting call, acting as `agent_tasks.triggered_by` — never the service identity.
- **Clients-section `SECURITY DEFINER` RPCs**: `REVOKE … FROM authenticated, PUBLIC` + `GRANT TO service_role` only, else `p_user_id` audit forgery.
- **SIX publish surfaces, all gated**: `social/post`, `linkedin/post-{text,image,multi-image}`, `x/post`, `social/wordpress/publish` (the missed one). Each calls `blockedByApprovalGate` on server-owned `output.client_workspace_id`, never a request field.
- **Onboarding gate**: read `onboarding_status` ONLY via `isWorkspaceUnlocked()` (fails CLOSED); sole writer `markMasterDefinitive`. **`publish_content` is OFF by default** (enforced twice). **LinkedIn OAuth**: confidential-client only. **Social status truth**: `content_output_posts`.

### Source fidelity — the publish gates (**[full details](docs/SOURCE-FIDELITY.md)**)
- **The writer reads the string the gate judges** (ENG-170): `sv.excerpt`, never a second fetch. `selectCitedSurvivors` runs ONCE and feeds both the writer and `news.sources` — never re-filter or re-cap one side.
- **A pasted URL IS the source** (ENG-176): an unreadable one yields **no content at all**. Do NOT restore a search fallback — the run still looks successful while citing an invented query.
- **The social-host exemption is adapter-gated, not trust-gated**: only X has a reader. Widen by adding an adapter, never a host. Social-only cited set → `factual_unverified`, never `creative`.
- **`ClaimCheckResult.overridable` is true ONLY for a COMPLETED adverse verdict** — never a judge failure or skip. The agent may never self-acknowledge; the server recomputes `body_hash`. Judge is **Opus 5**, whose 60s timeout means every calling surface declares a larger `maxDuration`. Detection is ~98.5%, **not 100%**.

### Constraint enforcement — LIVE on all workspaces (**[full details](docs/CONSTRAINT-ENFORCEMENT.md)**)
- Wired at the **writer ARTICLE seam ONLY**, via the whole-piece annotation loop — **never** the Haiku span-rewriter. `SHIPPED_SLOP_CONFIG.detectOnly` holds all 31; do NOT narrow it.
- **The switch is a CONJUNCTION, both halves fail closed**: `CONSTRAINT_ENFORCEMENT_ENABLED === 'true'` AND `CONSTRAINT_ENFORCEMENT_WORKSPACES` names the workspace (prod = `'*'`, a deployed config, not a code default).
- **Every decline writes a record** (ENG-269) — do NOT re-add a call-site gate. `declarationLoadFailed` is an explicit flag, never inferred from `declaration === undefined`.
- **Unconfirmed workspaces get `HOUSE_DEFAULT_CONSTRAINTS`** (both `forbid*` FALSE) — never hold a client to a rule it never agreed to.
- **The fidelity comparator must not fire on a sentence split** (ENG-270) — that is the loop's own repair. Do NOT restore either comparator arm to its broad form.

### AI integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` — no direct provider SDKs.
- **Grok search**: `GROK_SEARCH_MODEL` from `@/lib/ai` (`:online` required) — never hardcode it.
- **`parseAIResponse()` has fallback regex. OpenRouter wraps upstream 429/502 as 200 + `{"error"}`** — check `data.error` before `choices`.
- **Carousel maxTokens 8192+** (4096 → silent `jsonrepair` data loss). **Text limits**: `enforceTextLimits()`.

### Durable agent runtime ([runbook](docs/runbooks/agent-workflow-runtime.md) · [agent](docs/AGENT-ARCHITECTURE.md))
- **Vercel Workflow DevKit, NOT Trigger.dev** — zero `@trigger.dev` imports here. WorkflowAgent is the ONLY chat runtime; do NOT reintroduce a request-bound loop or a runtime flag.
- **Side-effecting work goes through the durable effect ledger.** `indeterminate` is NOT `failed` — the cron escalates for a human and never refunds.
- **`idempotencyKey` ≠ exactly-once**, and **no remaining-budget gate exists**: `registration.timeoutMs` binds only the isolated-executor HTTP path, not the default embedded one.
- **Routing reuses the EXISTING generators** (ENG-186) — never add parallel ones, never store chain-of-thought.

### Media pipelines (safety-critical — [AI Videos](docs/AI-VIDEOS.md) · [Story Studio](docs/STORY-STUDIO.md) · [Reels](docs/UGC-REELS.md))
- **New provider = SSRF allowlist + `media-src` + `connect-src`** — a miss fails silently. New model = manual widening migration or inserts 500; never hardcode model IDs.
- **Credits**: upfront `deduct_credits` → refund on failure; webhook + poll claim via CAS `processing → downloading`. **Always the model-specific refund RPC** (`refund_credits` / `refund_avatar_credits` / `refund_voice_credits`) — each hardcodes a different table in its idempotency guard, so reuse silently no-ops.
- **Kling**: **HTTP 200 with a non-zero body `code` is a failure**; over-limit re-queues with the charge held, NEVER refunds. Always `klingSubmitOptionsFromStored()`. The webhook leg is **unproven**.
- **Story Studio**: all `story_*` DDL is manual-run (probe `pg_proc` first); delete = ARCHIVE; re-render must null `video_generation_id` on **both** paths or the reconciler silently re-charges.
- **Reels**: ready-gate by STATUS, never `broll_generation_ids !== null` (defaults to `'{}'`). **AI Voice**: bill server-side via `billableWords`, never `countWords` (CJK/spaceless drains the shared prepaid pool).

### TypeScript / build
- `Array.from(new Set())`, not `[...new Set()]`. **`sharp` stays 0.34.5** — 0.35.0's exports map breaks the `next build` type-check repo-wide.
- **Next 16 build fails on any non-handler export from `route.ts`** (tsc does not catch it). No `next/dynamic` with `{ ssr: false }` in Server Components.
- **Uploads**: `serverActions.bodySizeLimit: 100mb` covers Server Actions ONLY — API routes cap at 4.5MB on Vercel.
- **n8n**: `/api/webhook/n8n-images` must `await` the response; `imageUrls`/`sourceImageUrls` MUST be JSON arrays; `sourceImageUrls` needs `/public/`.
- **Manifest** lives in `S-W-Leong/a47-10x-team-plugins`, never the `a47-10x-team` alias (404s). Vercel's `GITHUB_TOKEN` expires ~90d and breaks all builds.

### Git / merge safety
- After pulling upstream, `git diff HEAD~1 HEAD --stat`; never "accept mine" wholesale (recovery: `git show HEAD~1:<file>`).
- **A red `main` is a stop-the-line condition.** Proving "I didn't cause this" answers ownership, not safety — compare failing test **names** against `main`, then file or fix untracked reds. Path filters omitting `src/**` on suites that import `src/` turn gates into silent skips.

## AI Models

All LLM/vision/search via OpenRouter. Full roster: [ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Role | Model |
|------|-------|
| Primary | Sonnet 4.5 · classifier: Haiku 4.5 · **claim-check judge: Opus 5** |
| Search | `GROK_SEARCH_MODEL` (Grok `:online`) · enhance: Perplexity Sonar |
| Vision | Llama 4 Maverick (docs) · Gemini 2.5 Flash (`GEMINI_FLASH_MODEL`) |
| TTS | Qwen3-TTS · ElevenLabs multilingual v2 · ILMU `ilmu-tts-v2` |
| Video | Seedance 2.0 · Wan 2.7 / HappyHorse 1.1 · Kling 3.0/Turbo/Omni/Motion · HeyGen IV |
| Image | GPT Image 2 → Nano Banana Pro → Seedream 5.0 ladder (Pro = studio only) |

## Design System

All visual decisions follow [DESIGN.md](DESIGN.md); voice/strategy in [PRODUCT.md](PRODUCT.md). Benchmark: `a47media.com`.

- **One editorial palette**: cream `#F9FAFB`, ink `#1A1A1A`, **rust `#B8451E` the only saturated accent** (coral/navy = logo-export only).
- **Flat, not SaaS**: hairline `border-editorial-rule` borders, no shadows, `--radius: 6px`, hover deepens a border. Fraunces headlines + Inter body.

## Deployment

**Vercel** team `a47-media`, project `a47-newsroom-platform-andre`; push to `main` auto-deploys. **Node 24.x**.

## Active Issues

- **BytePlus webhook secret (P1)**: leaked via stored row `options` on 6,715 rows — **still needs rotating**.
- **DashScope webhook gap (P2)**: Wan completion relies on 60s polling; prefer Seedance at scale.
- **API timeout (P2)**: `src/app/api/runs/[id]/storyboard/route.ts` lacks a `maxDuration` export.
