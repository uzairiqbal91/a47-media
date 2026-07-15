# A47 Workbench — Resume State (after berita ks Run #1)

*Snapshot: 2026-07-15. Everything below is on a green `main`; production healthy.*

This is the single handoff doc for picking the work back up. In a new session, point me at this file
(or just say "continue the A47 workbench work") and I'll rebuild the task list from here.

## Done this session (for context)

**berita ks Run #1 is complete end-to-end** — first real client walked the whole pipeline: onboard →
scrape Instagram (13 imgs) → visual identity extracted → context-aware chat → **live web research** →
produced an on-brand Malay news post → preview → review → internal dry-run publish (0 external posts).

Merged: **#328** brand-kit per-client · **#329** agent reads visual_identity · **#330** agent content
generation (format_specs) · **#331** web-search generation (`research_topic`) · **#332** Grok model
deprecation → `GROK_SEARCH_MODEL` (grok-4.3) · **#333** Tavily search backend (primary; Grok fallback) ·
**#334** preview-before-review button · **#335** Stage 3a (client-branded imagery core).
(Web search now runs on Tavily; `TAVILY_API_KEY` is in Vercel prod.)

## Pending work — resume points

### 1. Stage 3b / 3c — the agent produces on-brand GRAPHICS  *(in progress; highest continuity)*
- **3a DONE (#335):** `loadClientImageBranding(workspaceId)` (`src/lib/content/client-image-branding.ts`)
  turns `brand_kits.visual_identity` palette + `brand_kit_assets` photos into a Seedream palette
  directive + reference-image URLs; wired into the Seedream renderer `render-figma-slides`.
- **3b (NOT built):** route the AGENT's carousel path — `generate_full_pipeline` → `routeByFormat` →
  `generateContentForRun` (`src/lib/automation/pipeline.ts`), today TEXT-ONLY and pointed at a dead n8n
  webhook — to the `render-figma-slides` Seedream renderer, plus template selection (agent picks none).
  Also: agent path hardcodes `brandContext=''` in `orchestrator.ts`.
- **3c:** a client-branded template instead of the forced "A47 News" credit/template.
- Constraints: carousels support Seedream refs; infographics use Gemini (no refs — would need a
  GPT Image 2 / Seedream swap). Do NOT reuse the Story Studio GPT ref path (`isOwnGeneratedImageUrl`
  rejects workspace-keyed brand assets).

### 2. Consolidate the client "Brand Identity" + retire the legacy per-user brand kit  *(the north-star)*
Unify everything the agent knows about a client — visual identity + assets + editorial guideline +
voice + **direct uploads** — into one Brand Identity it reads, and retire the legacy per-user
`brand_kits` path (migrate its readers first: social posting, carousels, figma, which read
`.eq('publisher_id', user.id).single()`). Add direct file upload of brand references (today scrape-only).

### 3. Make the agent's article search robust
`executeSearchArticles` does a literal `.ilike('title', '%keywords%')` — brittle. Options: treat
generic keywords as no-filter, tokenize/OR, or semantic search over `feed_articles.embedding`. Lower
priority now that the agent prefers `research_topic` (live web) over the library.

### 4. Content-feed review/publish auth follow-ups  *(2 minor)*
- `POST /api/content-feed/[id]/review` authorizes with a bare workspace-existence check, not
  `resolveWorkspaceActor` (leans on RLS). Align it.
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
