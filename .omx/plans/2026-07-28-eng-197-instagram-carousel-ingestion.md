# ENG-197 — Preserve Instagram carousel slides during Brand Assets ingestion

## Outcome

When a staff member ingests an Instagram profile, every valid slide exposed by the existing Apify profile actor is mirrored immediately into the private `brand-kit-assets` bucket, remains content-deduplicated, and retains enough source metadata to reconstruct and display the original carousel in slide order.

This stage does **not** add browser automation, user cookies, or a new scraping vendor. If a real actor response does not expose child slides, the ingest must report that limitation explicitly; authenticated scraping remains a separate Stage B security/product decision.

## Confirmed current state

- The actor boundary already accepts `latestPosts[].images[]` in `src/lib/ingest/schemas.ts:15-25`.
- The collector discards all but one image per post with `post.displayUrl ?? post.images?.[0]` in `src/lib/ingest/collect-images.ts:33-42`.
- Mirroring already protects expiring CDN URLs, limits each download to 15 seconds/8 MB, stores by SHA-1 in a private bucket, and tolerates per-image failures in `src/lib/ingest/mirror-images.ts:53-181`.
- `brand_kit_assets` is intentionally unique on `(brand_kit_id, sha1)` in `supabase/migrations/20260715_brand_kit_ingest.sql:83-114`; carousel membership therefore cannot live only on the asset row because one deduplicated image can appear in multiple source posts.
- Both the Apify webhook and lost-webhook reconciler independently map collected images into `mirrorAll` in `src/app/api/webhook/apify/route.ts:102-151` and `src/app/api/cron/ingest-reconcile/route.ts:119-163`.
- The Brand Assets API flattens the latest 40 assets in `src/app/api/w/[workspaceId]/brand-kit/assets/route.ts:39-121`, and the UI renders a flat grid in `src/components/workspace/BrandSources.tsx:451-515`.

## Design decision

Keep `brand_kit_assets` as the deduplicated physical-image record and add a separate provenance/membership table:

`brand_kit_asset_sources`

- `id uuid primary key`
- `brand_kit_id uuid not null`
- `asset_id uuid not null`
- `ingest_run_id uuid`
- `source_type text`
- `source_post_url text`
- `source_post_key text`
- `source_url text`
- `source_timestamp timestamptz`
- `caption text`
- `slide_index integer`
- `slide_count integer`
- `created_at timestamptz`

Uniqueness: `(ingest_run_id, source_post_key, slide_index, source_url)`.

The physical asset continues to deduplicate on SHA-1. A source row is still written when the physical asset already exists, so repeated bytes retain every post/slide membership. Direct uploads do not require a source row.

`source_post_key` is deterministic: use the canonical post URL when present; otherwise hash stable post fields plus the post ordinal. This avoids treating all URL-less actor rows as one carousel.

## Implementation plan

### 1. Lock the actor contract with sanitized fixtures

Files:

- Add `src/lib/ingest/__tests__/fixtures/instagram-profile-single.json`
- Add `src/lib/ingest/__tests__/fixtures/instagram-profile-carousel.json`
- Update `src/lib/ingest/__tests__/mirror-images.test.ts:198-239`
- Update `src/lib/ingest/schemas.ts:15-25` only if the real response exposes a different child-media field

Actions:

1. Capture sanitized rows from a real public-profile Apify dataset already produced by the configured actor.
2. Include one single-image post, one multi-slide post, `displayUrl`, `images[]`, post URL, timestamp, and caption.
3. Add collector tests proving:
   - every `images[]` entry is emitted in order;
   - `displayUrl` is not duplicated when it is also slide 0;
   - a single-image post remains one image;
   - malformed posts remain row-local skips;
   - URL dedupe never erases distinct source membership metadata.

Stop condition: fixture-backed tests fail against the current one-image collector for the expected reason.

### 2. Return structured post/slide provenance from the collector

Files:

- Update `src/lib/ingest/collect-images.ts:10-75`
- Update `src/lib/ingest/schemas.ts:15-25` if fixture evidence requires it

Extend `CollectedImage` with nullable source metadata:

- `sourcePostUrl`
- `sourcePostKey`
- `sourceTimestamp`
- `slideIndex`
- `slideCount`

Rules:

1. Avatar/logo and YouTube records keep carousel fields null.
2. For Instagram, prefer `post.images` when non-empty and append `displayUrl` only when it is not already present.
3. Preserve actor order and use zero-based `slideIndex`.
4. Keep URL-level duplicate downloads out of one run, but retain all membership records for later persistence. Implement this explicitly as “unique mirror inputs + source occurrences,” not as one lossy array filter.

Stop condition: fixture tests prove exact ordered output for single and carousel posts.

### 3. Add normalized source membership without weakening asset dedupe

Files:

- Add `supabase/migrations/20260728_brand_kit_asset_sources.sql`
- Mirror the final DDL into the repo’s canonical schema location if this repository’s migration policy requires a matching `supabase/baseline/*` change
- Update `src/lib/ingest/mirror-images.ts:34-181`
- Add migration assertions/comments for grants and RLS

Actions:

1. Create `brand_kit_asset_sources` with foreign keys to kit, asset, and ingest run.
2. Enable RLS; revoke writes from `anon` and `authenticated`; allow the same staff read posture as `brand_kit_assets`; service role remains the only writer.
3. Change asset persistence to return the existing or newly inserted asset ID. Do not swallow `23505` without resolving the existing row.
4. Upsert a source membership after the asset ID is known.
5. Keep uploads and promoted generated images working without a source row.
6. Ensure deleting a physical asset cascades its source memberships.

Stop condition: a duplicate SHA-1 produces one asset row and two distinct source memberships when it occurs in two post/slide positions.

### 4. Bound mirroring concurrency and make partial completion explicit

Files:

- Update `src/lib/ingest/mirror-images.ts:159-181`
- Update `src/app/api/webhook/apify/route.ts:102-151`
- Update `src/app/api/cron/ingest-reconcile/route.ts:119-163`
- Extend `brand_kit_ingest_runs` in the migration if dedicated image counters/status are needed

Actions:

1. Replace the sequential loop with a dependency-free worker pool of concurrency 4.
2. Cap one profile ingest at 60 unique image downloads. Preserve complete carousels in recency order; never truncate midway through a carousel. If the next carousel would exceed the cap, skip that entire post and record truncation.
3. Return `attempted`, `mirrored`, `reused`, `skipped`, and `truncated` counts from the shared mirror pipeline.
4. Use one shared orchestration helper from both webhook and reconciler so recovery cannot drift.
5. Mark the run `completed` only when no download/persistence failures occurred; otherwise record a terminal partial outcome. Because the current status check only allows `running|ingesting|completed|failed`, add `partial` rather than disguising missing slides as complete.
6. Store an operator-readable `failure_reason`/summary for partial runs while retaining successfully mirrored assets.

Budget rationale: concurrency 4 × 15-second download timeout keeps 60 attempted downloads within the existing 300-second webhook/reconciler ceiling in the pathological timeout case, with headroom for Supabase writes and scoring.

Stop condition: concurrency never exceeds 4, an individual failure does not cancel siblings, no carousel is half-ingested due solely to the cap, and both entry points produce identical status/count semantics.

### 5. Return grouped carousel metadata from the Brand Assets API

Files:

- Update `src/app/api/w/[workspaceId]/brand-kit/assets/route.ts:39-121`
- Update `src/app/api/w/[workspaceId]/brand-kit/assets/route.test.ts`

Actions:

1. Query source memberships for the selected asset IDs or use a relational Supabase select.
2. Preserve the existing flat `assets` response for compatibility.
3. Add `source` metadata to each asset and a `carousels` collection grouped by `(ingestRunId, sourcePostKey)`.
4. Sort slides by `slideIndex`, and groups by source timestamp/created time descending.
5. Keep private-bucket signing batched and tenant authorization unchanged.
6. Raise or paginate the flat 40-row limit so a legitimate carousel is not silently split out of the response.

Stop condition: one API response proves a multi-slide post is grouped and ordered while legacy upload and YouTube rows remain valid.

### 6. Render carousel groups in Brand Sources

Files:

- Update `src/components/workspace/BrandSources.tsx:24-121`
- Update `src/components/workspace/BrandSources.tsx:451-515`
- Update `src/components/workspace/__tests__/BrandSources-manage.test.tsx`

Actions:

1. Render multi-slide Instagram posts as a labelled group with slide count and ordered thumbnails.
2. Keep single images, logos, YouTube thumbnails, and direct uploads in the existing flat asset treatment.
3. Preserve per-asset usable toggle and delete behavior.
4. Link a grouped slide to the source post URL, not the expiring child CDN URL.
5. Show partial/truncated run status clearly in the existing run banner.

Stop condition: component tests prove ordered grouping, legacy flat assets, and management controls all coexist.

### 7. Update repository guidance and run verification

Files:

- Update `CLAUDE.md` with the new invariant: asset bytes dedupe in `brand_kit_assets`; post/slide provenance lives in `brand_kit_asset_sources`.

Verification:

1. Targeted collector/mirror tests.
2. Brand Assets route tests.
3. BrandSources component tests.
4. Reconciler/webhook parity tests.
5. TypeScript/build check using the repository’s existing scripts.
6. Local dev smoke test with a real public Instagram profile:
   - run ingest;
   - confirm private storage objects;
   - confirm one asset per SHA-1;
   - confirm every exposed slide has membership;
   - confirm grouped UI order;
   - confirm no rendering reads the expiring `source_url`.

Stop condition: all targeted tests pass, build/type validation passes or has a documented unrelated baseline failure, and one real public-profile ingest demonstrates the full carousel path.

## Explicit non-goals / dependencies

- No Instagram cookies or user-browser takeover in ENG-197.
- No Selenium/Scrapling runtime in the Vercel application.
- No new package unless real actor fixtures prove the current Apify actor cannot return child slides.
- No change to image/carousel content generation; this ticket improves source asset ingestion and provenance.
- ENG-194 can consume the richer asset pool after this lands, but ENG-197 does not depend on ENG-194 or the Mission Control runtime.

## Manual release gates

These gates override the normal “implementation complete → open PR” workflow for ENG-197:

1. **Do not create or reopen a pull request until Ken has inspected the local/dev result and explicitly agreed that the change is ready for production review.**
2. `supabase/migrations/20260728_brand_kit_asset_sources.sql` is a **manual SQL migration**. Code must not attempt to apply it automatically.
3. Before requesting production review, test the migration and the complete carousel path against a non-production/local or dev Supabase environment.
4. Production readiness requires Ken’s explicit approval after the real-carousel acceptance evidence is available.

## Risk controls

- Third-party URLs still pass through `safeFetch`; redirect-hop SSRF protection remains mandatory.
- The private bucket and signed-URL display path remain unchanged.
- Actor captions remain untrusted data and must not be interpolated into a model prompt without the existing trust-boundary wrapping.
- Schema rollout is backward compatible: source metadata is additive, and existing asset readers continue using `brand_kit_assets`.
- If the actor omits children in production, surface a measurable “actor returned cover only” outcome rather than silently claiming complete ingestion.
