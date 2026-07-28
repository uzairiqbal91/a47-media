# ENG-41 — Instagram-Derived Visual System and Deterministic Carousel Rendering

## Requirements Summary

Use each workspace's own recent Instagram/Brand Assets imagery to derive an approved visual system, then render carousels and single-page infographics with exact production typography over real, workspace-owned, AI-generated, or template-only visuals.

The Memphis carousel workflow is a reference for the rendering stack and separation of concerns only:

- structured slide copy;
- real-image-first covers;
- deterministic HTML/CSS-like composition;
- exact text rendered separately from imagery;
- safe margins and auto-fit;
- source and licensing provenance;
- human review.

Ken's colours, fonts, wordmark, five-slide copy framework, and other brand-specific tokens must not enter the A47 implementation.

### Product outcome

For each workspace:

1. Existing Brand Assets ingestion collects up to 30 recent Instagram posts.
2. A deterministic selector chooses up to 12 usable, text-light, recent references.
3. Extraction produces semantic colours, typography characteristics, layout tendencies, image treatment, and confidence/provenance.
4. The operator reviews these inferred values in Editorial Guideline §16 and approves the guideline.
5. Production generation resolves the approved §16 into renderable design tokens.
6. A media policy chooses a real/workspace image, an AI-generated text-free visual, or a template-only field.
7. A deterministic compositor places exact copy, sources, logo, and page furniture.
8. The artifact records the approved version, analysis run, media origin, references, recipe, and provider.

### Locked decisions

- Approved Editorial Guideline §16 is the canonical production style.
- Raw `brand_kits.visual_identity` is onboarding/draft extraction output only.
- Do not create a second style approval/version system.
- Production words are rendered by A47, not by the image model.
- Complete AI-generated lettering may remain an explicit creative mode, but is not the unattended default.
- Real, rights-cleared imagery is preferred for factual people/event/product covers.
- AI imagery is generated text-free and used when a suitable real/workspace asset is unavailable or the requested treatment is illustrative.
- Instagram carousels render at 1080×1350 (4:5), with an optional 2× working raster.
- Reuse existing private Supabase storage, `brand_kit_assets`, `brand_kit_ingest_runs`, guideline versioning, graphics queues, and workspace authorization.
- No new Supabase bucket or Supabase worker.

## Existing Foundations to Reuse

- Instagram profile ingestion, 30 recent results: `src/lib/ingest/apify.ts:105`.
- Instagram post schema: `src/lib/ingest/schemas.ts:15`.
- Image mirroring: `src/lib/ingest/mirror-images.ts`.
- Visual extraction: `src/lib/ingest/visual-identity.ts:39`.
- Extraction storage: `src/lib/ingest/store-visual-identity.ts:23`.
- Text-density scoring: `src/lib/ingest/score-brand-asset.ts:29`.
- Website colours/font hints: `src/lib/ingest/website.ts`.
- Guideline §16 fields: `src/lib/clients/editorial-guideline-schema.ts:1158`.
- Research-to-§16 mapping: `src/lib/clients/guideline-research.ts:85`.
- Guideline editing, approval, rollback, and version history: `src/lib/clients/editorial-guideline-persistence.ts`.
- Unified workspace brand load: `src/lib/brand/brand-identity.ts:241`.
- Workspace reference selection: `src/lib/content/client-image-branding.ts:42`.
- Native carousel generation: `src/lib/content/render-native-graphic.ts:231`.
- Sharp/Satori-side infographic typesetting: `src/lib/content/infographic-image.ts:498`.
- Durable infographic queue: `src/lib/content/graphics-queue.ts:466`.

## Visual Style Token Contract

The approved §16 resolver produces a strict `ResolvedVisualSystem` rather than free-form prompt prose.

### Colour tokens

- `background.primary`
- `background.secondary`
- `surface.card`
- `text.primary`
- `text.secondary`
- `accent.primary`
- `accent.secondary` when evidence supports it
- `border`
- `overlay`
- contrast preference: `light_on_dark | dark_on_light | mixed`
- per-token confidence and source evidence

Colour extraction must combine:

1. verified website CSS colours when available;
2. deterministic pixel sampling across selected Instagram assets;
3. clustering/normalization of near-identical colours;
4. a saturation-aware accent pass so a low-share accent is not discarded;
5. operator review before production approval.

An LLM may assign semantic roles to measured colours, but it must not invent hex values.

### Typography tokens

- `source`: `website_css | uploaded_guideline | operator | image_inference | fallback`
- `exact_family`: only populated when verified from CSS, an uploaded guideline/font, Figma metadata, or operator input
- `inferred_class`: serif, sans, grotesk, geometric, humanist, slab, display, handwritten, monospace
- `mapped_family`: a licensed/available A47 font chosen from the renderer font registry
- headline/body/accent weights
- size ratio and hierarchy
- line-height tendency
- letter-spacing tendency
- casing preference
- alignment preference
- maximum text density
- confidence and source evidence

Flattened Instagram pixels cannot establish an exact font family reliably. Image analysis may infer characteristics, but exact-family claims require a verifiable source. Low-confidence inference maps deterministically to the nearest available licensed font and remains marked `INFERRED` until approved.

### Layout and treatment tokens

- canvas/aspect ratio
- safe margins
- grid tendency
- headline width and placement
- image-to-text ratio
- whitespace/density
- card radius, border, shadow, and fill treatment
- divider and shape treatment
- text-on-image versus separate-panel preference
- photography/illustration treatment
- crop/framing preference
- texture/background treatment
- logo/credit placement
- explicit do/don't rules

Each token group records:

- confidence;
- selected supporting asset IDs;
- source post URLs/timestamps where available;
- extractor/model/prompt version;
- operator confirmation marker.

## Work Breakdown

### ENG-194 / U1 — Extraction, approval, and provenance

#### U1.1 Deterministic asset selection

Select analysis inputs in this order:

1. current workspace/brand kit;
2. `kind = image`;
3. `is_usable != false`;
4. known-clean/text-light before text-heavy;
5. Instagram before YouTube thumbnails for equal quality;
6. newest source post first;
7. stable asset-ID tie-break;
8. maximum 12.

Store the exact ordered asset IDs used.

#### U1.2 Deterministic colour analysis

Add server-side pixel analysis using the existing `sharp` dependency:

- resize samples to a bounded analysis raster;
- quantize/cluster dominant colours;
- remove transparent pixels and near-black/near-white noise when inappropriate;
- run a second saturation-ranked accent pass;
- aggregate across assets;
- emit measured colours and pixel/support shares.

#### U1.3 Typography and layout inference

Extend the current extraction schema beyond a single typography sentence:

- consume verified website CSS font hints first;
- accept uploaded guideline/operator-confirmed families;
- use vision to infer typography class, hierarchy, casing, spacing, alignment, and density;
- map unverified visual inference to the renderer's licensed font registry;
- never label a visually inferred family as exact.

Vision also infers layout/treatment tokens and cites supporting asset IDs.

#### U1.4 Analysis history

Add a minimal analysis-history/provenance record containing:

- workspace, brand kit, and ingest run;
- selected asset IDs and source metadata;
- deterministic colour measurements;
- inferred typography/layout result;
- extractor/model/prompt versions;
- status/failure reason;
- timestamps and creator.

Do not duplicate asset storage or guideline versioning.

#### U1.5 Guideline integration and approval

Expand §16 from free-form fields into renderer-relevant editable fields while retaining backward compatibility.

- New findings create/update a draft guideline version.
- Existing approved §16 stays active.
- Operator edits transition inferred markers to confirmed markers.
- Existing guideline approval activates the new visual system.
- Reanalysis failure or an unapproved refresh never changes production.

### ENG-195 / U2 — Media policy and deterministic renderer

#### U2.1 Canonical approved-style resolver

Add one workspace-scoped resolver that returns:

- approval state;
- exact guideline/version ID;
- normalized `ResolvedVisualSystem`;
- analysis run/provenance;
- stale state;
- explicit fallback reason.

Production callers use approved §16 or fail closed/use a documented unbranded fallback.

#### U2.2 Media selection policy

Choose one media route per slide:

1. `REAL_SOURCE_ASSET` — rights-cleared factual/news image;
2. `WORKSPACE_ASSET_DIRECT` — explicitly selected brand/product/person asset;
3. `AI_TEXT_FREE_VISUAL` — generated illustration/photo field using approved style and references;
4. `TEMPLATE_ONLY` — approved colours/shapes/texture without a source image;
5. `AI_COMPLETE_ARTWORK` — explicit opt-in only, never unattended default.

Record the chosen route and reason codes.

Style references and subject/content references remain distinct. An Instagram brand reference must not be mistaken for the story subject.

#### U2.3 Parameterized layout recipes

Port Memphis concepts, not its brand tokens, into TypeScript renderer recipes:

- `photo_cover`;
- `editorial_fact`;
- `quote_or_stat`;
- `decode`;
- `action`;
- a generic content recipe for non-five-slide carousels.

Recipes consume `ResolvedVisualSystem` tokens. Start with 4:5 output and allow variable slide counts/roles.

Use the existing server-compatible Sharp/Satori composition stack where practical. Do not depend on a local Chrome path, local cookies, runtime Google Font fetches, Python subprocesses, or raw HTML in user-authored copy.

#### U2.4 Exact text composition

The compositor owns:

- headline and body;
- quote/stat punctuation;
- sources and dates;
- logo/credit;
- slide numbering;
- CTA/sign-off.

Add:

- font embedding from an allowlisted registry;
- safe-zone measurement;
- deterministic wrapping;
- minimum font-size thresholds;
- auto-fit result metadata;
- contrast validation;
- rejection when copy cannot fit above the minimum size.

#### U2.5 Generation and queue integration

Wire the same style and recipe contract into:

- native carousel render;
- per-slide regeneration;
- queued infographic generation;
- infographic retry.

Freeze at artifact creation:

- approved guideline version;
- resolved style tokens;
- analysis run;
- layout recipe/version;
- ordered style and content asset IDs;
- media route/reasons;
- provider/model/prompt policy.

A later scrape or approval cannot change an already queued/running artifact.

### ENG-196 / U3 — Evaluation and release gate

Build a versioned offline corpus containing:

- three or more distinct Instagram-derived brand systems;
- dark/light and photo/illustration-heavy brands;
- exact website font available;
- only visually inferred font available;
- low-confidence font inference fallback;
- consistent feed;
- mixed/rebranded feed;
- text-heavy feed;
- sparse/private profile;
- manual uploads plus Instagram;
- real-image cover;
- AI text-free visual;
- template-only fallback;
- stale analysis awaiting approval;
- cross-workspace negative fixtures;
- repeated runs.

Score:

- semantic colour adherence;
- font source/confidence correctness;
- typography hierarchy and legibility;
- layout/composition adherence;
- image treatment;
- exact copy reproduction;
- overflow and minimum font size;
- contrast;
- media-route correctness;
- provenance completeness;
- repeated-run stability;
- approval enforcement;
- cross-workspace leakage;
- operator accept/reject.

## Acceptance Criteria

1. No Ken-specific colour, font, wordmark, copy framework, or layout token is present in the production defaults or extracted workspace result.
2. Existing Instagram ingestion supplies up to 30 recent posts without a second scraper or asset store.
3. Analysis selects at most 12 current-workspace usable assets in a stable, tested order.
4. Every colour hex in the extracted palette is traceable to deterministic CSS or pixel measurement.
5. Near-identical sampled colours are normalized and a low-share saturated accent can be retained.
6. An exact font family is emitted only from CSS, uploaded guideline/font metadata, Figma/operator input, or another verifiable source.
7. Image-only font analysis emits characteristics and confidence, then maps to an available licensed font; it never claims visual inference is exact.
8. Each typography/layout token group links to supporting asset IDs and analysis metadata.
9. Production style resolves from the current approved §16 and exact guideline-version ID.
10. Raw `visual_identity` or a newly reanalysed draft cannot override an approved production style.
11. A new scrape or asset mutation can mark analysis stale without changing the active approved style.
12. Every carousel production word is rendered by the deterministic compositor and byte-equivalent to the approved slide copy after normalization.
13. Default carousel output is 1080×1350 and every slide in one artifact has identical dimensions.
14. Text never ships clipped; copy that would fall below the configured minimum font size fails validation for revision.
15. Contrast checks meet the configured WCAG-oriented threshold for production text/background pairs.
16. A factual cover uses a rights-cleared real/workspace image when available; otherwise the stored media reason explains the AI or template fallback.
17. AI-generated default visuals contain no required production lettering.
18. Carousel regeneration and infographic retries retain the frozen approved style, recipe, assets, and provenance.
19. No foreign workspace guideline, analysis, font asset, image asset, or signed URL reaches a prompt, compositor, provider, artifact, or evaluation record.
20. Release requires zero approval bypass, zero cross-workspace leakage, exact-copy tests passing, and operator review for every corpus style/media-route combination.

## Verification

### Unit

- palette quantization, normalization, and accent selection fixtures;
- font evidence/confidence rules;
- visual-system schema parsing;
- approved-style precedence;
- deterministic asset selection;
- token-to-recipe snapshots;
- wrapping, auto-fit, minimum-size, and contrast checks;
- media-route reason codes.

### Integration

- Instagram ingest → asset selection → analysis history → guideline draft;
- guideline edit/approval → canonical resolver;
- resolver → carousel/infographic compositor;
- real/workspace/AI/template media routes;
- artifact provenance persistence;
- stale reanalysis preserving approved production;
- queue retry and slide regeneration.

### Security

- cross-workspace asset/font/style selection;
- signing and storage-path ownership;
- service-role route authorization;
- malicious scraped captions and image-prompt injection;
- raw HTML/script strings in slide copy rendered as text, never executed.

### Visual/E2E

- fixed corpus renders at 1080×1350;
- pixel/dimension snapshots for deterministic layers;
- OCR/exact-copy comparison of final renders;
- operator blind comparison against the source Instagram system;
- baseline comparison against current AI-complete-lettering output.

### Observability

- analysis and render states;
- extractor/model/recipe versions;
- confidence and fallback reasons;
- fit scale/minimum font size;
- media route;
- provider/model;
- latency and cost where available.

## Risks and Mitigations

- **Exact font cannot be recovered from pixels:** enforce evidence tiers and licensed-font mapping; require operator confirmation for exact-family claims.
- **Pixel palette is dominated by photography rather than design tokens:** combine CSS evidence, cross-post frequency, text/graphic-region sampling, and saturation-aware accent extraction.
- **Mixed/rebranded feed produces incoherent tokens:** detect low consensus, mark stale/needs validation, and keep the last approved version active.
- **Parameterized recipes flatten distinctive brands:** allow multiple recipe families and make layout tokens/approved do-don't rules first-class; evaluate per dimension.
- **Real-image licensing is unclear:** require provenance/licensing state; uncertain assets cannot enter unattended production.
- **AI background contains junk text:** prompt text-free, OCR-check exposed regions, retry or fall back to template-only.
- **Renderer depends on unavailable fonts:** embed allowlisted font files and record the resolved fallback.
- **Scope expands into all media:** keep this release to carousels and single-page infographics; video motion style remains separate.

## Implementation Sequence

1. Lock `ResolvedVisualSystem`, font evidence tiers, media-route reason codes, and artifact provenance contracts.
2. Add deterministic palette extraction and deterministic asset-selection tests.
3. Extend typography/layout inference and analysis-history persistence.
4. Expand §16 editing fields and connect safe reanalysis to existing guideline versioning/approval.
5. Implement the canonical approved-style resolver.
6. Implement parameterized 4:5 renderer recipes and exact-text validation.
7. Add the real/workspace/AI/template media policy.
8. Replace the unattended carousel AI-lettering default while retaining explicit complete-artwork opt-in.
9. Integrate frozen provenance into carousel regeneration and infographic queue/retry.
10. Build and run the corpus, compare against the current baseline, and enforce release gates.

## Stop Condition

ENG-41 is complete when multiple workspaces can derive materially different approved visual systems from their own Brand Assets; exact production copy is rendered deterministically in 4:5 carousels and infographics; the correct real/workspace/AI/template media route is explainable; every artifact is reproducible from frozen provenance; and the release corpus passes approval, isolation, exact-copy, legibility, and operator-review gates.
