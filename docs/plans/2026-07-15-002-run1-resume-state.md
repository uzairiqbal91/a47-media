# A47 Workbench — Resume State (after berita ks Run #1)

*Snapshot: 2026-07-16. Everything below is on a green `main`; production healthy.*

This is the single handoff doc for picking the work back up. In a new session, point me at this file
(or just say "continue the A47 workbench work") and I'll rebuild the task list from here.

## Done (for context)

**berita ks Run #1** walked the whole pipeline: onboard → scrape → visual identity → context-aware chat →
live web research → on-brand Malay post → preview → review → internal dry-run publish.
Merged: **#328–#335** (brand-kit per-client, agent reads visual_identity, format_specs content,
`research_topic`, `GROK_SEARCH_MODEL`, Tavily search, preview-before-review, Stage 3a imagery core).

**#338 — native brand graphics + workspace feed/chat redesign (MERGED 2026-07-16).** Live testing killed
the Figma-template approach; graphics were reimagined as NATIVE generation and the workspace UX was
overhauled. What shipped (supersedes the old "Stage 3b/3c" plan below):
- **Native carousel graphics** — `src/lib/content/render-native-graphic.ts` + `overlay-slide-text.ts`.
  Each slide = a Seedream image conditioned on the client's brand refs (`loadClientImageBranding`) +
  a minimal brand-derived text layer. NO Figma templates / `composeSlideServer`. `pipeline.ts` carousel
  branch is template-free (`figma_template_mode:false`); `routeByFormat` renders inline. Output in
  `generated_image_urls` (compacted) + slide-aligned `carousel_copy.slides[i].content.image_url`.
- **Per-slide retry** (reliable 5/5) + **per-slide regenerate with feedback**
  (`POST /api/content-feed/[id]/regenerate-slide`, UI in `ContentDetailPanel`).
- **Client masthead credit** (`client_workspaces.name`) instead of forced "A47 News".
- **Direct brand-reference upload** (`POST /api/w/[workspaceId]/brand-kit/assets` + BrandSources button;
  `compressToJpeg` generalized). This is #2's Phase 1.
- **Feed UX**: live updates (no refresh; chat-driven `feedRefreshKey`), **chat-scoped feed** (new
  `runs.conversation_id`, threaded `runAgentLoop → executeAgentTool → prepareRun`; Content Library tab =
  all), real thumbnails, confidence badge removed, **inline click-to-view** (`GET
  /api/content-feed/[id]/detail` + `ContentDetailPanel`), scroll fixed on all tabs.
- **Chat de-bloat**: `TOOL_LABELS` friendly phrases, history tool-calls resolve (no stuck spinner),
  "✅ Content ready" completion note.
- **Retired `/dashboard/library`** (self-serve) → per-workspace Content Library tab; nav → `/mission-control`.
- Hardened `content-feed/[id]/review` to `resolveWorkspaceActor` (closes old §4 item 1).
- Migration applied to prod: `runs.conversation_id` (nullable + partial index).

> **VERIFIED (live A/B):** the brand refs DO influence Seedream output, but weakly — Seedream's `image`
> field is loose conditioning AND the scraped assets are busy YouTube thumbnails (faces/text/logos), poor
> style refs. **The lever is reference QUALITY** → upload clean brand photos. The palette/style TEXT
> directive carries most of the brand look today.

**#340 — reference-quality ranking (MERGED).** `loadClientImageBranding` now selects refs by quality:
operator UPLOADS preferred (use only those if any exist); otherwise scraped, with YouTube thumbnails
ranked last. No migration. (Residual: busy *Instagram* posts aren't caught — needs per-image vision
scoring at ingest.)

**#341 — unified `loadBrandIdentity` read layer (MERGED, the #2 read half).** One
`src/lib/brand/brand-identity.ts` → `loadBrandIdentity(workspaceId, serviceClient, { withImageBranding? })`
is the single source both the agent prompt (`buildAgentSystemPrompt`) and the native-graphics path read
(lens + brand kit + visual identity + editorial guideline + palette + masthead; image branding opt-in so
the agent hot path never signs unused URLs). Pure refactor — **byte-for-byte identical prompt**; the
render keeps the RUN-pinned lens for voice. Merged after a review-fix loop (F2 render-lens regression + F4
wasted signing, both fixed & verified). Voice intentionally still deferred.

## Pending work — resume points

### 1. Native-graphics follow-ups  *(from #338)*
- **Reference quality — vision-scoring** (remaining after #340): #340 prefers uploads + de-ranks YouTube,
  but busy *Instagram* posts (text/face-heavy) still slip through. Add a vision pass at ingest that tags
  each `brand_kit_assets` row "usable as style ref" so busy scraped posts are filtered too.
- **Infographic still on Gemini** (no refs) — swap to the native Seedream+refs path like carousels.
- **Transient-failure telemetry / stronger retry** — the per-slide retry is best-effort; no metrics.
- **Realtime for automation/background content** — the feed refresh is chat-driven; cron/automation
  content still needs a refresh (a `content_outputs` realtime publication would cover it).
- **Overlay typography polish** — `overlay-slide-text.ts` uses generic system fonts + a bottom scrim;
  tune to the brand once real uploads are in.

### 2. Consolidate the client "Brand Identity" + retire the legacy per-user brand kit  *(the north-star)*
**Phase 1 direct upload SHIPPED (#338). Read layer SHIPPED (#341).** Remaining = the WRITE/retirement
half + voice:
- **Retire the legacy per-user `brand_kits` path** — migrate its ~15 `.eq('publisher_id', user.id).single()`
  readers (social posting ×5, figma, carousel `render-slide` — which also selects a non-existent
  `logo_url` — avatar, auto-populate, the 2 workspace ownership checks, dashboard) + RLS rewrite. This is
  the big, risky part (self-serve implications); needs its own plan.
- **Voice re-key** (deferred from #341): `resolveAutomationVoice` reads the cloned voice by `publisher_id`,
  so a client run uses whoever-triggered-it's personal voice, not the client's. Add a workspace-scoped
  voice link (migration) + migrate the resolver, then fold `voice` into `loadBrandIdentity`.
- **Lens-version filter** (found in #341 review, small): the `loadBrandIdentity`/`buildAgentSystemPrompt`
  lens query has no `is_current`/`is_definitive` filter and no order → `firstOrSelf` picks an arbitrary
  version (pre-existing; preserved for byte-for-byte). Fixing it changes the prompt, so it's its own PR.

### 3. Make the agent's article search robust
`executeSearchArticles` does a literal `.ilike('title', '%keywords%')` — brittle. Options: treat
generic keywords as no-filter, tokenize/OR, or semantic search over `feed_articles.embedding`. Lower
priority now that the agent prefers `research_topic` (live web) over the library.

### 4. Content-feed publish auth follow-up  *(1 minor; review auth DONE in #338)*
- `POST /api/content-feed/[id]/publish` legacy fallback queries `runs` by the content_output id (wrong;
  should be its run_id) — always 403s the legacy path. Fetch `run_id` or drop the dead fallback.

### 5. Slice 6 — the durable agent runtime  *(the last big infra piece)*
Stand up the durable runtime on the new isolated Trigger project `proj_wmimxjbhngdsmpegozmx` and fix its
six known P0s. See memory `pr310-agent-runtime-not-mergeable` and `trigger-project-collision`.

### 6. Rename 7 legacy migration filenames so the fresh-replay CI actually runs
See memory `ci-fresh-replay-silent-pass` (the job + its REVOKE security probe self-skip and report
SUCCESS). Issue was filed earlier for this.

### 7. (Optional) by-hand berita ks video-style analysis
Analyze berita ks's real Reels/YouTube by hand and fold the video-style profile into their brand.

## Security — confirm before anything else
Two live secrets were pasted in chat earlier and must be rotated if not already: `TRIGGER_SECRET_KEY`
and the password inside `AGENT_RUNTIME_DB_URL`. (The Trigger secret was reportedly updated on Vercel;
confirm the DB password too.)

## How to resume
Open a new session in this repo. The memory `berita-ks-run-and-stage3` auto-loads (run state + Stage 3
resume point). Say e.g. **"continue the A47 workbench work — pick up Stage 3b"**, or point me at this
file. I'll re-establish the task list from the pending sections above.
