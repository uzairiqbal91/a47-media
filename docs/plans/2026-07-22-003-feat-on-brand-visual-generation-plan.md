---
title: On-Brand Visual Generation - Plan
type: feat
date: 2026-07-22
topic: on-brand-visual-generation
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# On-Brand Visual Generation - Plan

## Goal Capsule

- **Objective:** Make the single-page graphic clean and reliable — no text clipping, no collisions with background motifs, no gibberish text in AI backgrounds, no glyph tofu — while staying on-brand. This is the "centerpiece" tranche of the on-brand-visual-generation epic.
- **This plan's scope:** Implementation Units and Definition of Done cover **R1–R6 only** (the graphic-quality centerpiece). R7–R22 (reference blending, agent-chat image upload, reference delete/management, ingest tools) are a **separate implementation-ready plan** — `docs/plans/2026-07-22-004-feat-references-and-ingest-plan.md` — intended to run in parallel with this one.
- **Product authority:** Andre Teow (Linear ENG-30 / ENG-41 graphic-quality slice — reframed after investigation).
- **Parallel-execution seam:** This plan and plan 004 both touch `src/lib/content/infographic-image.ts` (and `src/lib/content/render-native-graphic.ts`) but in different functions — this plan owns the *layout/overlay/prompt* sections; plan 004 owns the *brand-reference-loading* call site. Land this plan first, then rebase 004.
- **Open blockers:** None. The layout engine already exists (`computeInfographicLayout`/`layoutAtScale`); this is an extend-not-rebuild change.

**Product Contract preservation:** Product Contract unchanged. This plan's Implementation Units scope to R1–R6; R7–R22 remain in the Product Contract as validated product intent and are implemented by plan 004 (see Scope Boundaries → Deferred to Follow-Up Work).

**Reframe note:** Investigation overturned the original issue framing. n8n is dead — carousel/graphic generation is native Seedream. Native generation *already* consumes brand references via `loadBrandIdentity` (palette/style prompt + up to 4 ranked images), and the brand-kit link→image ingest pipeline already exists. So "generation ignores references" is largely already wired; the real problems are (a) single-page graphic *composition* quality, (b) the ad-hoc↔brand blending is unbuilt (the agent's generate path can't accept an ad-hoc reference), and (c) no delete/management for references.

---

## Product Contract

### Summary

Deliver on-brand, clean visual generation. Rework the single-page graphic pipeline to a deterministic layout over a genuinely-abstract AI background so text can't clip, collide, render gibberish, or tofu. Guarantee brand essence in every agent-generated visual via an always-on brand style prompt, while an ad-hoc chat attachment takes the reference-image slots when present. Add delete/management for brand references, image attachment in the agent chat, and two agent ingest tools — read an image at a URL, and analyze/"watch" a YouTube/Instagram video.

### Problem Frame

Clients judge the product on how its visuals look, and today the single-page graphic looks unprofessional: verified examples show text clipping off the right edge, icons colliding with headings, the AI rendering literal objects and gibberish text into logos, empty placeholder rings, and missing-glyph "tofu" on non-Latin text. The root cause is a two-stage mismatch — Seedream generates a busy background of literal objects where abstract zones were requested, and a separate text-overlay step places text without knowing where those objects landed.

Separately, publishers can't steer the look. Native generation already injects the client's brand references, so with no attachment the output should already reflect the brand kit. But there is no way to say "make it like *this*" in the moment: the agent chat is text-only, and the agent's generate path accepts no ad-hoc reference at all. There is also no way to delete or manage the brand references that have accumulated, and no way for the agent to learn from an external image or video the user points at.

### Key Decisions

- **Deterministic layout over a freeform AI background.** For single-page graphics, the AI generates only a clean, genuinely-abstract background; text and element placement become deterministic so clipping, collisions, gibberish logos, and tofu are structurally impossible. Trades some creative variety for the reliability a client-facing surface needs.
- **Brand essence is prompt-level and always on; ad-hoc images own the reference slots.** The client's `visual_identity` style prompt (palette, mood, composition, photography style) is applied to every agent-generated visual as the guaranteed essence. When a chat attachment is present, the ad-hoc image(s) take the reference-image slots (priority, same role); brand-kit reference images fill the slots only when there is no attachment.
- **Reuse Apify + Gemini native video for ENG-38, not a new vendor or self-hosted stack.** Apify is already integrated (brand-kit ingest). Gemini "watches" video (frames + audio) natively through the existing OpenRouter gateway — YouTube by URL directly, Instagram by Apify-download → base64. This sidesteps YouTube's datacenter-IP blocking of yt-dlp and adds no core vendor. Supadata and self-hosted yt-dlp+Whisper are rejected.
- **Image-URL vision reuses the existing OpenRouter VLM; external media is re-hosted first.** No OSS image model is added. Because Pinterest hotlinks 403, Instagram URLs expire, and the SSRF guard gates outbound fetches, an external image is re-hosted into own-storage before the VLM (or Seedream) sees it.
- **Everything stays client-workspace-scoped.** The Brand RAG feature was removed for leaking across clients precisely because its index was publisher-keyed. All reference storage and indexing here is keyed to `client_workspace_id` from day one (the existing `brand_kit_assets` already is).
- **Video analysis is ephemeral; its frames are promotable.** The transcript/structure/style analysis lives in the conversation and feeds script/content generation; separately, the user can promote representative frames of the analyzed video into references (ad-hoc, or saved to the brand kit).

### Requirements

**Single-page graphic quality (centerpiece)**

- R1. Single-page graphics render with no text clipped at any edge.
- R2. Text never collides with or is obscured by background elements, icons, or motifs.
- R3. No gibberish or fake text is rendered into the AI background or into logos/badges.
- R4. All text renders with correct glyphs — no missing-glyph "tofu". The gap is non-Latin scripts and symbol glyphs (the satori text layer embeds a Latin-only font with no fallback); Latin-script languages including Bahasa Malaysia already render correctly and must continue to.
- R5. Text and element placement is deterministic over a genuinely-abstract AI background, so R1–R3 hold by construction rather than by chance.
- R6. The graphic reflects the client's `visual_identity` (palette, mood, composition).

**Reference blending**

- R7. The client's `visual_identity` style prompt is applied to every agent-generated visual as an always-on brand essence, regardless of any attachment.
- R8. When a chat attachment is present, the ad-hoc image(s) occupy the reference-image slots (priority, up to the model cap); brand-kit reference images occupy the slots only when no attachment is present.
- R9. R7–R8 apply across all agent-generated visuals — carousels, single-page graphics, and images.
- R10. The agent's generate path accepts an ad-hoc reference image (it accepts none today).

**Agent-chat image upload (ENG-37)**

- R11. A user can attach one or more images in the agent chat input.
- R12. An attached image conditions the current generation, is stored transiently, workspace-scoped, in own-storage (so it passes the reference SSRF/own-storage guard).
- R13. A user can optionally promote an attached image into the client's brand kit, making it a durable reference.
- R14. Uploads exceeding the API body cap (4.5MB on Vercel) are handled via a Server Action, not an API route.

**Reference management**

- R15. A user can view the client's brand references.
- R16. A user can delete a brand reference; deletion affects future generations only — already-generated content keeps its rendered image unchanged.
- R17. A user can toggle whether a reference is usable/selected for generation.

**Ingest tools (ENG-38)**

- R18. An agent tool can read an image at a URL as context; the external image is re-hosted into own-storage and SSRF-checked before the vision model reads it.
- R19. An agent tool can analyze/"watch" a YouTube or Instagram video — returning a transcript plus a structural/style breakdown (hook, pacing, composition) — via Apify + Gemini native video through OpenRouter.
- R20. The video analysis is ephemeral (returned into the conversation/task, workspace-scoped) and feeds the agent's script/content generation.
- R21. A user can promote representative frames from an analyzed video into references — ad-hoc for the current generation, or saved to the brand kit.
- R22. Both tools register in the agent tool registry and join the default enabled-tool set (not gated).

### Key Flows

- F1. Generate with no attachment
  - **Trigger:** User asks the agent to make a carousel/graphic with no image attached.
  - **Outcome:** Generation uses the brand-kit reference images + the always-on brand style prompt → output looks like the brand kit.
  - **Covered by:** R6, R7, R8, R9.

- F2. Generate with an attachment
  - **Trigger:** User attaches an image in chat and asks for a carousel/graphic.
  - **Steps:** The ad-hoc image fills the reference slots; the brand style prompt is still applied; brand-kit reference images are not in the slots this time.
  - **Outcome:** Output follows the attachment's look while keeping the brand feel via the style prompt.
  - **Covered by:** R7, R8, R10, R11, R12.

- F3. Analyze a reel and reuse it
  - **Trigger:** User points the agent at an Instagram reel / YouTube video.
  - **Steps:** The tool returns transcript + structure/style; the agent drafts a script "like this"; the user promotes a representative frame into references.
  - **Outcome:** On-style script generated; a promoted frame is available as an ad-hoc or brand-kit reference.
  - **Covered by:** R19, R20, R21.

- F4. Prune references
  - **Trigger:** User deletes an accumulated brand reference.
  - **Outcome:** The next generation excludes it; previously generated posts are unchanged.
  - **Covered by:** R15, R16.

### Acceptance Examples

- AE1. **Covers R7, R8.** Given a client with a brand kit and no chat attachment, when a carousel is generated, then brand-kit reference images and the brand style prompt are both used.
- AE2. **Covers R7, R8, R10.** Given a chat attachment is present, when a visual is generated, then the ad-hoc image occupies the reference slots, the brand style prompt is still applied, and brand-kit reference images are not in the slots.
- AE3. **Covers R1, R2, R5.** Given a single-page graphic with a long headline and many sections, when generated, then no text is clipped at any edge and no text card overlaps a background icon/motif so as to be obscured.
- AE3b. **Covers R4.** Given section text containing symbol glyphs and/or a non-Latin script, when generated, then those glyphs render (no tofu); a Bahasa-Malaysia headline (Latin) continues to render correctly.
- AE4. **Covers R16.** Given an approved past post and a brand reference that fed it, when that reference is deleted, then the next generation excludes it and the past post's stored image is unchanged.
- AE5. **Covers R19, R20, R21.** Given an Instagram reel URL, when analyzed, then a transcript + structural breakdown is returned into the conversation, and a promoted frame becomes available as an ad-hoc reference.
- AE6. **Covers R18.** Given a Pinterest image URL, when the image-URL vision tool runs, then the image is re-hosted into own-storage (not hotlinked) and a style description is returned.

### Scope Boundaries

#### Deferred for later

- **ENG-30 studio brand-injection / adherence** — auto-injecting brand identity into the manual AI-Images studio and strengthening model adherence. The centerpiece and reference-blending cover the felt on-brand pain on the agent paths; the manual studio stays user-refs-only.
- **ENG-41 beyond consumption** — AI "north-star" exemplar generation, inspiration ingestion by social-post URL and by handle/profile auto-pull, and the editable visual style-guide UI. The ingest→`visual_identity` half and native consumption already exist.
- **Durable video-analysis store** — persisting each analysis as a reusable, citable source artifact (analyses are ephemeral this sprint).
- **Profile/channel-wide auto-analysis** — analyzing an entire account's recent output as one operation (the video tool takes a given video/reel URL).
- **Vendor/stack roads not taken** — Supadata (duplicates Apify), and self-hosted yt-dlp+Whisper on the worker (YouTube blocks datacenter IPs in 2026).

#### Deferred to Follow-Up Work

- **R7–R22 are implemented by a separate plan** — `docs/plans/2026-07-22-004-feat-references-and-ingest-plan.md` (reference blending, agent-chat image upload, reference delete/management, image-URL vision + video-analysis tools). They stay in this plan's Product Contract as validated intent but carry no Implementation Unit here. The two plans run in parallel; see the parallel-execution seam in the Goal Capsule.

### Dependencies / Assumptions

- **Native generation already consumes brand references.** `render-native-graphic.ts` and `infographic-image.ts` call `loadBrandIdentity(..., {withImageBranding:true})` → `client-image-branding.ts` reads `brand_kits.visual_identity` (→ prompt) + `brand_kit_assets` (→ up to 4 ranked Seedream reference images). The blending work extends this call site, it does not build it.
- **The agent's generate path accepts no ad-hoc reference today** — `generate_full_pipeline` takes modality only. R10 is net-new plumbing from the chat attachment through to the native generation call.
- **Apify is already integrated** (brand-kit ingest via `/api/brand-kits/[id]/ingest` → `/api/webhook/apify`); the video/image ingest reuses that client.
- **Gemini native video is reachable through OpenRouter** via the `video_url` content type, with a provider split: AI-Studio provider accepts a public YouTube URL directly; Vertex provider needs a base64 data URL (for a downloaded Instagram reel).
- **SSRF guard + own-storage rule.** External images/URLs are re-hosted into own-storage and pass `safe-fetch` before use as a reference or vision input; the allowlist currently recognizes only Instagram/Facebook (Pinterest/YouTube need handling).
- **Storage exists and is workspace-scoped** — private `brand-kit-assets` bucket + `brand_kit_assets` table keyed on `client_workspace_id`; the transient attachment store must be workspace-scoped too.
- **The messy-graphic pipeline is the native path** (`render-native-graphic` / `infographic-image` via the run orchestrator), shared across the product; n8n/ComfyUI paths are dead legacy with no in-repo callers.
- **Glyph tofu** is a known serverless-font fallback issue; the fix must embed/serve the fonts used by the typesetting step, including non-Latin coverage.

### Open Questions

**Resolve before / during planning**

- **YouTube frame-capture feasibility.** Promoting frames from an analyzed YouTube video (R21) needs the video bytes, which are hard to obtain (yt-dlp is blocked on datacenter IPs). Instagram frames are available via the Apify MP4. Decide whether YouTube frame-promotion is supported, limited (e.g. thumbnail only), or deferred.
- **Instagram ToS/copyright read.** A quick internal read on scraping/ingesting third-party Instagram media before shipping the IG leg. Public/logged-out is the defensible posture, but it remains a contract + GDPR/copyright matter.

**Deferred to planning**

- Which Apify actors (transcript-returning vs metadata-only) and the exact model/version + length/size limits for Gemini native video vs a typical reel/long video.
- The deterministic-layout mechanism for the centerpiece (template/layout engine vs constrained-generation + reserved zones) — chosen after reading the current render/typesetting code.
- Reference-slot cap semantics when an attachment carries more images than the cap (native path currently uses 4 with ranking).

### Sources / Research

- `docs/ARCHITECTURE.md:518` — Brand RAG removal: leaked because `searchBrandKnowledge` filtered `{uid: userId}` (publisher-keyed, pooled all clients). The workspace-scoping requirement (R-level constraint) traces here.
- `render-native-graphic.ts:124`, `infographic-image.ts:145` — call `loadBrandIdentity(..., {withImageBranding:true})`; `client-image-branding.ts:34,45-65` — selects/ranks ≤4 `brand_kit_assets` (excludes `is_usable=false`, prefers operator uploads, else cleanest by `text_density`, YouTube last) and feeds `referenceImageUrls` + `paletteDirective`.
- `src/lib/agent/tool-definitions.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/tool-policy.ts` — tool registry; `generate_full_pipeline` takes modality only (no reference param); new tools join the default set unless added to `GATED_TOOLS`.
- `src/components/workspace/ChatPanel.tsx:613`, `src/app/api/agent/[workspaceId]/chat/route.ts:43-53` — agent chat is text-only (`{message:string}`); ENG-37 is net-new.
- `src/app/api/ai-images/route.ts:103-274`, `src/lib/ai/seedream.ts:59-80`, `src/lib/ai/ai-image-models.ts` — the studio ref-forwarding pattern + model caps (Seedream 14 / Pro 10 / GPT 10; `MAX_REFERENCE_IMAGE_SIZE`).
- `src/lib/net/safe-fetch.ts` — SSRF guard (denylist + IG/FB social router; `downloadImageAsBase64`, 5MB cap); Pinterest/YouTube not recognized.
- `supabase/migrations/20260715_brand_kit_ingest.sql`, `..._visual_identity.sql`; `src/lib/ingest/mirror-images.ts`, `store-visual-identity.ts`, `visual-identity.ts` — the existing workspace-scoped ingest → `visual_identity` pipeline; no delete path (only avatar/logo have delete).
- Verified DB example (messy graphic): `content_outputs.infographic_image` rows — prompts request "abstract zones, NO text" yet outputs show gibberish logos, colliding icons, clipped text, tofu. n8n/ComfyUI confirmed to have zero in-repo callers.
- Research dossiers (scratch, for the planner): `/tmp/compound-engineering/ce-brainstorm/sprint3-multimodal/` — `investigation.md`, `oss-research.md`, `video-analysis-research.md`, and `graphic-render-investigation.md` (the render-pipeline findings this plan is built on).
- `src/lib/content/infographic-image.ts` — `computeInfographicLayout()`/`layoutAtScale()` (`:288-422`, the existing deterministic layout engine: title + budgeted cards + adaptive scale-down + `droppedSections` fit-guard + legibility scrims), `overlayInfographicText()` (`:428`, sharp cover-crop + satori glyph layer + `sharp(base).composite(...).png()` at `:511`), storage to the `infographics` bucket (`:216-219`), self-bounded timeout (`:90-91,197-200`).
- `src/lib/content/overlay-text-layer.tsx:22,40-101` — satori `ImageResponse` glyph render with an embedded Latin-only Montserrat and no fallback (the tofu source; the old librsvg system-font tofu is already fixed at `:5-9`).
- `src/lib/ai/infographic-prompts.ts:16,28-31,43,51` — `INFOGRAPHIC_FIELD_PROMPT`; the "N stacked horizontal zones … ABSOLUTE RULE: NO text" lines; zones/motifs are free text from the storyboard's `visual_description` (no structured coordinate model).
- `src/lib/content/render-native-graphic.ts:124` — the `loadBrandIdentity` call site (the plan-004 seam; not modified here). `src/intel/pipeline.ts:487` — sole active caller. `src/app/api/cron/automation/route.ts:27` — `maxDuration = 300`. `src/types/database.ts:598` — `layout_notes` exists but is unused.
- `docs/solutions/integration-issues/next-og-opengraph-image-satori-fonts-and-asset-bundling.md` — the governing learning for satori fonts + asset bundling (follow it for the font-fallback unit).

---

## Planning Contract

### Key Technical Decisions

- **KTD1 — Extend the existing layout engine; do not rebuild.** `computeInfographicLayout()`/`layoutAtScale()` already compute deterministic text-block geometry with adaptive scale-down and an overflow fit-guard, and the composite is server-side sharp + next/og satori. The root defect is that the engine is **image-blind** — it positions text from text+canvas math and never accounts for where Seedream drew motifs/icons, so text lands on top of them. The fix hardens this engine, not a new one.
- **KTD2 — Text robustness via opaque zone masking + tightened fit-guards, not vision-based placement.** Rather than analyzing the generated background to find calm regions (heavier, and still probabilistic), make each text block's card/scrim fully opaque over its own rectangle so whatever the background drew underneath (motifs, gibberish logos) is masked, and tighten the fit-guards so text can never overflow its card horizontally or vertically. Deterministic and cheap.
- **KTD3 — Add a font fallback chain to the satori glyph layer.** The embedded Montserrat is Latin-only with no fallback, so non-Latin scripts and symbol glyphs tofu. Add fallback font(s) covering the needed ranges, per the satori-fonts solution doc. Latin (incl. Bahasa Malaysia) already renders and must be preserved.
- **KTD4 — Background-prompt hardening is a secondary lever with residual risk.** The gibberish-text-in-logos and literal-object clutter come from the generative model ignoring the soft "NO text/logos" rule. Strengthen the prompt's suppression and feed the layout's reserved text-zone rectangles into the prompt as "keep-calm" regions. This reduces but cannot guarantee zero junk in *exposed* background areas (areas not under a text card); masking (KTD2) is what makes the under-text case reliable.
- **KTD5 — Card/scrim styling honors the client palette.** The `visual_identity` palette is already loaded on this path; ensure the deterministic card/scrim/accent colors derive from it so the masked layout still reads on-brand (R6).

### High-Level Technical Design

The two-stage pipeline and where each unit's fix lands:

```mermaid
flowchart TB
  S[Storyboard sections + visual_description] --> P[INFOGRAPHIC_FIELD_PROMPT]
  P -->|U4 harden: suppress literal text/logos, pass reserved zone rects| BG[Seedream abstract background]
  S --> L[computeInfographicLayout / layoutAtScale]
  L -->|U1 tighten fit-guards: no horizontal/vertical clip| Z[Deterministic text-zone rects]
  BG --> O[overlayInfographicText - sharp + satori]
  Z --> O
  O -->|U2 opaque cards mask bg under text| C[Composite]
  O -->|U3 satori font fallback: no tofu| C
  Z -->|U5 palette from visual_identity| C
  C --> ST[infographics bucket -> infographic_image jsonb]
```

### Sequencing

U1 (fit-guards) and U3 (fonts) are independent and can land first. U2 (masking) builds on U1's zone rects. U4 (prompt) is independent but its "reserved zones" input depends on U1/U2 exposing the rects. U5 (palette) is a small styling pass over U2's cards.

### Assumptions

- The masked-card approach is visually acceptable — text sits on opaque brand-colored cards over the abstract background, rather than directly on the raw background. This is already the current design (legibility scrims); the change is making the masking reliable, not introducing a new look.
- The render path has no existing layout unit tests, so characterization coverage (capturing current geometry) precedes changing the fit-guards.

---

## Implementation Units

### U1. Tighten layout fit-guards so text never clips

- **Goal:** Text blocks never overflow their card horizontally or vertically; overflow is wrapped, scaled, or dropped via the existing `droppedSections` path (R1).
- **Requirements:** R1, R5.
- **Dependencies:** none.
- **Files:** `src/lib/content/infographic-image.ts` (`computeInfographicLayout`/`layoutAtScale` ~`:288-422`), `src/lib/content/infographic-image.test.ts` (add).
- **Approach:** Audit where text width/height is budgeted per card and why the verified examples clipped at the right edge (text measured at a scale that doesn't match the render, or width budget excluding padding). Enforce a hard content rectangle per block: measure at the chosen scale, then wrap/scale-down/ellipsize/drop so the rendered text always fits inside the card with padding. Confirm `droppedSections` reliably catches the remainder.
- **Execution note:** Add characterization tests capturing current layout geometry for a few storyboards before changing the fit logic, so regressions in spacing are visible.
- **Patterns to follow:** the existing scale-down ladder (1→0.65) and `droppedSections` in the same file.
- **Test scenarios:**
  - `Covers AE3.` A section with a very long headline scales/wraps so no glyph crosses the card's right/bottom padding boundary.
  - A storyboard with more sections than fit drops the overflow into `droppedSections` rather than rendering off-canvas.
  - A short-text storyboard is unchanged (no regression in the common case).
  - Boundary: a single word longer than the card width ellipsizes or scales rather than overflowing.
- **Verification:** Regenerating the verified DB examples (Lim Guan Eng, Chelsea) shows no clipped text.

### U2. Opaque zone masking so text never collides with background motifs

- **Goal:** Each text block's card fully masks the background rectangle beneath it, so motifs/icons/gibberish the model drew under text are hidden and never collide visually (R2, R5).
- **Requirements:** R2, R5.
- **Dependencies:** U1 (uses the finalized text-zone rects).
- **Files:** `src/lib/content/infographic-image.ts` (`overlayInfographicText` ~`:428-511`, the scrim/card SVG), `src/lib/content/infographic-image.test.ts`.
- **Approach:** Make each card/scrim a fully opaque (or high-opacity, brand-palette) rectangle covering its text block's rect before the satori glyph layer composites on top, so whatever Seedream drew underneath does not show through where text sits. Keep the abstract background visible only in the gutters between cards. Ensure card rects derive from the same geometry U1 finalizes.
- **Patterns to follow:** the existing legibility-scrim composition in `overlayInfographicText`; `sharp(base).composite(...)` ordering at `:511`.
- **Test scenarios:**
  - `Covers AE3.` A card rectangle in the composite fully covers its region (a bright motif placed under a card is not visible in the output).
  - Gutters between cards still show the background (the graphic isn't a flat block).
  - Card colors derive from the client palette (ties to U5).
- **Verification:** In a regenerated example, no icon/motif overlaps readable text; under-text background is masked.

### U3. Font fallback for non-Latin and symbol glyphs

- **Goal:** No glyph renders as tofu; non-Latin scripts and symbols resolve via a fallback font while Latin (incl. Bahasa Malaysia) is unchanged (R4).
- **Requirements:** R4.
- **Dependencies:** none.
- **Files:** `src/lib/content/overlay-text-layer.tsx` (`:22,40-101`), font asset(s) added under the repo's font location, per the satori-fonts solution doc.
- **Approach:** Add one or more fallback fonts to satori's `fonts` list covering the glyph ranges that currently tofu (symbols and the non-Latin scripts the product serves). Follow `docs/solutions/integration-issues/next-og-opengraph-image-satori-fonts-and-asset-bundling.md` for bundling the font bytes into the serverless function (the known failure mode is the font not being bundled).
- **Execution note:** Verify the fonts are actually bundled in the built function, not just present in the repo (the solution doc's core lesson).
- **Test scenarios:**
  - `Covers AE3b.` A string with symbol glyphs / a non-Latin script renders those glyphs (no tofu box) in the output PNG.
  - A Bahasa-Malaysia (Latin) headline still renders identically.
  - The fallback fonts are present in the bundled function output.
- **Verification:** A symbol/non-Latin test graphic renders every glyph.

### U4. Harden the background prompt against text, logos, and literal objects

- **Goal:** Reduce the model rendering gibberish text, fake logos, and literal objects into the abstract background (R3).
- **Requirements:** R3.
- **Dependencies:** U1/U2 (to pass the reserved text-zone rectangles as keep-calm regions).
- **Files:** `src/lib/ai/infographic-prompts.ts` (`INFOGRAPHIC_FIELD_PROMPT` `:16,43,51`).
- **Approach:** Strengthen the suppression language (no text, no letters/numbers, no logos/badges, no literal branded objects), and inject the layout's reserved text-zone rectangles as explicit "keep these regions low-complexity" guidance so motifs cluster in the gutters. Frame as best-effort — the residual risk (exposed-area junk) is documented, and U2's masking is the reliability backstop for the under-text case.
- **Patterns to follow:** the existing zone/motif prompt structure in the same file; the Seedream prompt-kit constraints referenced in project docs.
- **Test scenarios:**
  - The generated prompt string includes the strengthened suppression clauses and the reserved-zone guidance.
  - A regenerated example shows fewer literal objects/gibberish in exposed background areas than the baseline (qualitative, reviewed against the stored examples).
  - `Test expectation:` model-output adherence is probabilistic — assert the prompt content, not a guarantee of a clean model output.
- **Verification:** Prompt carries the constraints; exposed-area clutter is visibly reduced.

### U5. Card/scrim styling from the client palette

- **Goal:** The deterministic cards/scrims/accents use the client's `visual_identity` palette so the masked layout still reads on-brand (R6).
- **Requirements:** R6.
- **Dependencies:** U2.
- **Files:** `src/lib/content/infographic-image.ts` (card/scrim color derivation).
- **Approach:** Derive card background, scrim, and accent colors from the already-loaded `visual_identity` palette rather than fixed defaults, with a legibility contrast guard so text stays readable on the chosen card color.
- **Test scenarios:**
  - Given a client palette, the composited cards use palette-derived colors.
  - Contrast guard: a low-contrast palette pairing still yields readable text (fallback to a legible variant).
- **Verification:** A regenerated example reads as the client's brand rather than generic defaults.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit tests | `npx vitest run src/lib/content/infographic-image.test.ts` | U1, U2, U5 |
| Full test run | `npm run test:run` | all |
| Build + font bundling | `npm run build` (confirm fallback fonts land in the built function) | U3 |
| Visual smoke | Regenerate the verified DB examples (Lim Guan Eng, Chelsea) + a symbol/non-Latin case; confirm no clip / collision / tofu / masked junk | U1–U5 |

---

## Definition of Done

- Single-page graphics render with no text clipped at any edge and no text obscured by background motifs (R1, R2, R5).
- The background prompt is hardened against text/logos/literal objects, with the residual-risk caveat documented; under-text junk is masked by opaque cards (R3).
- Non-Latin and symbol glyphs render via the satori fallback chain; Latin/Bahasa-Malaysia unchanged; fonts confirmed bundled (R4).
- Cards/scrims read on-brand from the client palette with a contrast guard (R6).
- Regenerating the two verified messy examples produces clean output; `npm run test:run` and `npm run build` are green.
