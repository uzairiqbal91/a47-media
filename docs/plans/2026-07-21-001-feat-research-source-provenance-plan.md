---
title: Research-source provenance on agent content (footnotes + caption sources + publish gate)
date: 2026-07-21
status: in-progress
owner: andre
---

## Implementation status (2026-07-21)

**Done + tested (text / carousel / image / audio — the `generate_full_pipeline` formats):**
- `supabase/migrations/20260721_add_content_output_sources.sql` — `sources` + `research_derived`
  columns + a `BEFORE INSERT OR UPDATE` server-managed guard. **Not yet hand-applied to prod.**
- `src/lib/content/sources.ts` (+ `.test.ts`, 15 tests) — normalize / footnote / compact-caption
  fallback / platform limits.
- `src/lib/content/publish-sources.ts` (+ `.test.ts`, 10 tests) — `applyCaptionSources` (per-format
  append + fit-gate) and `sourcesGateReason` (existence gate).
- `pipeline.ts` — selects `news.sources`, unions multi-article sources, persists
  `sources`/`research_derived` on every output at the shared insert funnel.
- `/api/social/post/route.ts` — appends sources to the shipping caption (full footnote for text,
  compact block for AV/graphic sized to the platform limit), pre-screens + posts the sourced caption
  to LinkedIn / X / Post-for-Me, and **blocks (422) a research-derived piece with no attachable
  sources**. `extractCaption` now also resolves `carousel_copy.caption`.
- `executePublishContent` (agent tool) — existence gate via `sourcesGateReason`.
- Refinement vs original plan: text footnotes are appended **at publish** (single robust path;
  `content_outputs.content` is a per-format JSON object, so mutating the right nested body field at
  generation was fragile), not at generation. The persisted `sources` array is the source of truth.

**Done + tested — video / avatar (`generate_video`, `generate_avatar`):** these paths are
prompt/script-driven with no inherent article linkage, so an **optional `article_id`** was added to
both tool schemas (mirroring `generate_full_pipeline`). When the agent passes the research article's
`news_id`, `resolveArticleSources` loads `news.sources` and the video/avatar `content_outputs` row is
stamped `sources` + `research_derived=true` via the media bridge (`createStoryboardFeedItem`,
`linkGenerationToWorkspace`, `submitSingleScene`). At publish, `/api/social/post` appends the compact
caption block and gates exactly as for the pipeline formats. A creative video with no `article_id`
stays `research_derived=false` → publishes freely. Files: `tool-definitions.ts`, `agent-tools.ts`
(`resolveArticleSources` + 3 call sites), `media-bridge.ts`, `video/submit-single-scene.ts`.

**Behavioral note:** for a research-backed video to cite, the agent must pass `article_id` to
`generate_video`/`generate_avatar` (the tool descriptions now instruct this). Same shape as the
`generate_full_pipeline(article_id)` flow.

**Remaining before merge:** hand-apply the migration to prod (Ken) + probe the guard both ways;
live-smoke a research→publish across a text and a non-text format on a tight platform (X domains
fallback).

---

# Research-source provenance on agent-produced content

## Goal

Every piece of content produced via the Mission Control agent that was **derived
from research** must carry its research sources with it when published, so the
operator/client and the audience can see how the content is grounded and trust
it isn't hallucinated:

- **Text formats** → a `Sources` footnote list appended to the end of the body.
- **Video / graphic (carousel, image) / audio** → a `Sources:` block appended to
  the accompanying caption/description (NOT burned into the media).
- **Hard publish gate** (research-derived content only): a research-derived piece
  cannot publish without its sources present.

## Confirmed scope decisions (2026-07-21)

| Decision | Choice |
|---|---|
| Surface | On **published content** — text footnotes + sources in the outgoing caption/description |
| Non-text placement | In the **accompanying caption text** only (not rendered onto the asset) |
| Enforcement | **Hard publish gate**, scoped to **research-derived content only** (creative / user-fact content with no research step publishes freely) |
| Rollout | **Agent-produced, new content only** — no backfill of existing `content_outputs` |
| Citation format | Plain **appended `Sources` list** (`1. Publication — URL`), no inline `[n]` markers |
| Tight-limit platforms (X ~280) | **Compact fallback**: full `Publication — URL` where room allows; fall back to domains only (`reuters.com, bloomberg.com`) and truncate the source count to fit |

## Current-state facts (verified)

- **Sources exist** on `news.sources jsonb` (array of `{ url, title, source_name, published_date? }`,
  capped at 5), written by `researchTopicToArticle` (`src/lib/ai/research-topic.ts`).
  `runs.news_id → news` is the link from a run to its research.
- **Chat UI already renders citation chips** (`ChatMessage.tsx` `Citations`), and the
  `research_topic` tool carries `sources` back into the tool result
  (`agent-tools.ts:203-208`). This is chat-only — nothing lands on the artifact.
- **`generateContentForRun`** (`src/lib/automation/pipeline.ts:380`) is the single
  producer for text/carousel/audio/infographic. Its `news` select **omits `sources`**
  (pipeline.ts:396-398), and the multi-article audio path selects from `news` without
  `sources` too (pipeline.ts:693-695). Insert payloads: carousel branch ~594, text/audio
  branch further down; all funnel to one `.insert(insertPayload)`.
- **Video** is produced separately by `generate_video` (`src/lib/agent/video/*`), storing
  scenes inside `content_outputs.content` jsonb; captions live as scene `script`/`narration`/`caption`.
- **`content_outputs` has NO sources/citations column.** Provenance is not persisted.
- **Publish path**: `publish_content` tool → `executePublishContent` (agent-tools.ts:130) and
  the UI both POST `/api/social/post`. That route already runs a compliance chokepoint
  `assertPublishAllowed` (`src/lib/compliance/publish-guard.ts:69`) right after computing
  `captionToPublish = extractCaption(output, payload)` (route.ts:69-78). `extractCaption`
  (route.ts:252) does NOT read `carousel_copy.caption` today.

## Design

### 1. Persist provenance on the artifact (migration)

New migration `supabase/migrations/20260721_add_content_output_sources.sql`:

```sql
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS research_derived boolean NOT NULL DEFAULT false;
```

- `sources`: normalized array `{ url, title, source_name, published_date? }` copied from the
  run's research at generation time.
- `research_derived`: the gate signal. `true` when the run's research produced ≥1 source
  (i.e. `news.sources` non-empty on the run's article, or any multi-article source). Decouples
  "this piece needed sources" from "sources happen to be empty" so the gate can fail loud on a
  research piece whose sources went missing (a bug), while never blocking genuinely
  source-less creative content.
- `content_outputs` is client-writable under RLS via the workspace predicate; these two columns
  are **server-managed** (written only by the service-role pipeline). Follow the established
  `content_outputs` guard pattern (cf. `20260719`/`20260720` block-client-writes migrations) —
  add a `BEFORE UPDATE` guard that pins `sources`/`research_derived` to their stored values for
  non-service writers. **Verify both ways** (forged client UPDATE → blocked; service-role write →
  succeeds), per the SET-ROLE false-negative gotcha in CLAUDE.md.
- **DDL is hand-run** on Supabase (Ken) — do not `apply_migration` from MCP. Probe prod after.

### 2. Shared source-formatting util

New `src/lib/content/sources.ts`:

- `type Source = { url: string; title?: string; source_name?: string; published_date?: string }`
- `normalizeSources(raw: unknown): Source[]` — coerce/dedupe by URL, drop entries without a valid
  http(s) URL, cap at 5.
- `formatSourceFootnote(sources): string` — the text-body footer:
  `\n\n---\nSources:\n1. Reuters — https://…\n2. Bloomberg — https://…`
- `formatSourceCaption(sources, { maxChars }): string` — caption block with compact fallback:
  - Full form `Sources:\n1. Reuters — https://…` when it fits `maxChars`.
  - Else domains-only `Sources: reuters.com, bloomberg.com`, truncating the count to fit; if even
    one domain won't fit, return `''` (caller decides — see gate).
- `hostnameOf(url)` — reuse the `sourceHostname` logic already in `ChatMessage.tsx` (extract to util,
  have the component import it so there's one implementation).
- Platform caption limits table (X ~280, others generous) so callers pass the right `maxChars`.

Unit-tested (Vitest): footnote shape, full vs domains fallback boundary, dedupe/cap, empty input.

### 3. Flow sources into generation + persist them

In `generateContentForRun` (`pipeline.ts`):

- Add `sources` to the `news!runs_news_id_fkey (...)` select (line ~396) and to the multi-article
  `news` select (line ~694).
- Compute `const sources = normalizeSources(news?.sources)` and `research_derived = sources.length > 0`
  (multi-article: union across all articles).
- **Text branches**: append `formatSourceFootnote(sources)` to the produced body string before it's
  written into `content` (free-form text at ~672, fixed-spec text/audio fallback, and audio script
  text). Keep it out of any field that must stay machine-parseable (e.g. don't append to a TTS-only
  script field — audio sources go in the caption, not the spoken track). For audio the footnote is
  N/A on the spoken script; audio provenance rides the caption at publish (step 5).
- **Carousel**: leave `carousel_copy.caption` as authored by the model; sources are appended at
  publish (step 5) so the compact/limit logic is applied per-platform. (Do NOT hard-append here —
  a 2200-char cap + per-platform limits are better handled at emit time.)
- Add `sources` and `research_derived` to **every** `insertPayload`.

Rationale for "persist on artifact + emit at publish" rather than baking sources into stored caption:
the same output can post to multiple platforms with different char limits, so the compact/domains
decision must happen per-publish, not once at generation. The persisted `sources` array is the
single source of truth; text bodies get the footnote inline (single canonical rendering, no
per-platform limit), captions get the per-platform compact form.

### 4. Video path

`generate_video` (`src/lib/agent/video/*`) writes `content_outputs` directly. Mirror step 3:
select the run's `news.sources`, persist `sources` + `research_derived` on the video
`content_outputs` row. No footnote inside scenes (spoken narration stays clean); provenance rides
the caption at publish.

### 5. Emit sources into the outgoing caption + wire extractCaption

In `/api/social/post/route.ts`:

- Extend `extractCaption` to also fall back to `carousel_copy.caption` (currently missing) so
  carousel/graphic captions resolve server-side.
- After computing `captionToPublish` (route.ts:69), if `output.research_derived` and the caption does
  not already contain a `Sources` block, append `formatSourceCaption(output.sources, { maxChars })`
  where `maxChars = platformCaptionLimit(platform) - caption.length`. Use the appended caption for
  the actual post (and for the compliance pre-screen). Text formats already carry the footnote in the
  body, so for text posts the caption is the body — do not double-append (detect existing `Sources:`).
- Thread the sources-appended caption through the LinkedIn (`/api/linkedin/*`) and X (`/api/x/post`)
  delegated routes too, so every platform posts the provenance. (X's 280 splitter will naturally push
  a compact/domains sources line into the thread tail.)

### 6. Hard publish gate (research-derived only), defense-in-depth

New helper in `src/lib/compliance/publish-guard.ts` (or a sibling `source-gate.ts`):
`assertSourcesPresentForPublish(output, captionToPublish)`:

- No-op unless `output.research_derived === true`.
- Blocks (typed error, mapped to HTTP 4xx like `publishBlockedToHttp`) when the piece is
  research-derived but `output.sources` is empty, OR the caption/body that will actually ship
  contains no `Sources` block after step 5's append (e.g. sources couldn't fit and produced `''`).
- Enforced in **two** places (repo convention):
  1. `/api/social/post` POST, beside `assertPublishAllowed` (route.ts:72).
  2. `executePublishContent` in `agent-tools.ts` — re-check before it calls the route, so the model
     gets an actionable tool error ("this piece is research-derived but has no attachable sources;
     regenerate or attach sources before publishing") instead of a silent 4xx.

## Files touched

- `supabase/migrations/20260721_add_content_output_sources.sql` (new, hand-run)
- `src/lib/content/sources.ts` (new) + `src/lib/content/sources.test.ts` (new)
- `src/lib/automation/pipeline.ts` (select + append footnote + persist)
- `src/lib/agent/video/*` (persist sources on video output)
- `src/app/api/social/post/route.ts` (`extractCaption`, caption append, gate)
- `src/app/api/linkedin/*`, `src/app/api/x/post` (thread appended caption)
- `src/lib/compliance/publish-guard.ts` (or `source-gate.ts`) — gate helper
- `src/lib/agent/agent-tools.ts` (`executePublishContent` re-check)
- `src/components/workspace/ChatMessage.tsx` (import shared `hostnameOf`)

## Test plan

- Vitest: `sources.ts` (footnote/caption/fallback/dedupe/limit boundary), gate helper
  (research-derived + empty → block; not research-derived → allow; sources present → allow).
- Manual: agent run with `research_topic` → text (footnote in body), carousel (caption has sources on
  publish), audio + video (caption has sources); confirm X compacts to domains; confirm a creative
  no-research run publishes freely; confirm a research run with sources stripped is blocked in both
  the tool and the route.

## Open risks / notes

- `news.sources` caps at 5 — footnote/caption inherit that. Fine.
- Multi-article audio: union sources across all covered articles (may exceed 5 → cap after union).
- Existing rows default `research_derived=false` → never retroactively gated (matches "new only").
- Do not append sources into TTS spoken script or video narration — provenance is caption-only for AV.
