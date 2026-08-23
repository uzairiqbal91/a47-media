# Satori layered carousel default — implementation plan

**Date**: 2026-08-17 · **Owner**: Ken · **Branch**: `feat/carousel-default-seedream-pro` (stacks on commits 1–10)
**Decision basis**: live proofs 2026-08-14/17 — GPT Image 2 text-free bg (53s, no fallback, brand refs honored), satori+resvg composite + layered PPTX verified in Canva. Puppeteer CANCELLED, never revive.

## Outcome

Mission-control carousel default = **layered**: GPT Image 2 text-free background + satori-drawn brand
typography + logo layer. Canva export ships the clean background + real text boxes (no flattened
fallback). Seedream 5.0 Pro whole-slide stays as the explicit `ai_reference` option.

## Non-goals

Whole-slide archetype parity with the old HTML CSS (gradients-per-archetype etc. can iterate);
Seedream layer decomposition (phase 2, separate); OCR verify gate (ENG-300).

## Units

### U1 — Compositor: `carousel-satori-compositor.ts` (new)
Per slide: bg buffer (cover-fit 1080×1350 via sharp; solid `theme.background` when absent) → scrim
(font-free SVG, reuse `overlay-slide-text` pattern + archetype `gradientOpacity`) → text items from
`resolveCarouselSlideTextSlots` boxes (headline + highlight_phrase split into ≤3 x-advanced runs via
`MONTSERRAT_ADVANCES`-style metrics; body lines via measured wrap) → `renderAbsoluteTextLayer` →
sharp composite. Logo layer from `theme.brandMarkUrl`, box from **measured** aspect (sharp metadata —
the Canva-squeeze lesson).
*Verify*: unit tests — dims, text lands inside slot boxes (alpha sampling), logo aspect preserved,
empty-copy slide renders bg-only.

### U2 — Brand fonts into satori
Extend the ONE cached font list (`loadOverlayFonts`) with registry faces (Bebas, Saira, Newsreader —
embed as gzip-b64 modules like Montserrat) + workspace-uploaded faces fetched from `brand-fonts`
bucket (`validateFontFile` metadata already yields `{familyName, fontWeight}` = satori's tuple).
**Reentrancy rule**: satori glyph cache corrupts across concurrent renders with different font
lists → wrap all carousel text renders in one in-process mutex; uploaded faces append to the cached
list keyed by sha, never a per-render ad-hoc list. Font resolution mirrors the old `@font-face`
mapping (`headingFamily` category → face); miss → Montserrat, **reported** in the font report,
never silent. Intake stays TTF/OTF-only (already magic-byte enforced).
*Verify*: unit — category mapping table; mutex test (two concurrent renders, distinct faces, no
throw); fallback reported.

### U3 — Rewire `renderHtmlCarouselForRun`
Replace the Puppeteer block (lines ~885–1075) with U1, keeping the surrounding contract byte-for-byte:
same per-slide upload path (`Graphic/{runId}/html-slide-N-*.png`), `saveSlideUrls` progression,
QA snapshot, crash-settles-variant (commit 6 behavior). **Plus**: upload clean bg per slide
(`…-bg.png`) and record `background_url` + `fonts_used` per slide in render metadata. Delete the
puppeteer import; demote `puppeteer` to devDependencies (local harness only). Copy-fit: measured
line counts from U1 metrics replace browser measurement (same `layoutMetrics` shape).
*Verify*: existing render-html tests + new: bg persisted; no puppeteer import (`grep` test);
render succeeds in a proc with no Chrome.

### U4 — Canva export reads the clean bg
`buildEditableCarouselDocument`: for layered variants prefer `renderMetadata.slides[i].background_url`
as the media layer; the `flattened_ai_artwork_used_as_export_fallback` path remains only for
legacy/ai_reference variants. Surface the font report in the export response (ENG-196 spirit).
*Verify*: export test — layered variant yields clean bg + text elements, no flattened warning.

### U5 — Default flip + labels (LAST, after U1–U4 green)
`method ?? 'html_css'` restored at orchestrator/variants fn/route/panel (reverses commit 1's
default); labels: "Layered — GPT Image 2 + editable text — **default**" first, "AI whole-slide —
Seedream 5.0 Pro" second, Compare third; remove Deprecated chip + commit-7 hide (reason gone with
the browser); tool-registration + format-intent descriptions updated; commit-1's comments updated
(the *reason* strings say "needs Chrome" — no longer true).
*Verify*: default-method test flips; panel tests; full suite; `tsc`.

## Sequencing & rollout

U1 → U2 → U3 → U4 → U5, one commit each, suite green between. Default flip is isolated in U5 so
U1–U4 can merge dark (layered path fixed but non-default) if we want prod soak first. No DB
migrations. No env vars. Rollback = revert U5 alone (defaults return to Seedream whole-slide).

## Dependency preflight (verified 2026-08-17)

**ZERO new packages.** `next/og` (satori + resvg bundled) ships inside next 16.2.6 and is already
prod-exercised by `overlay-text-layer`; `sharp` 0.34.5 present; the U2 mutex is a 10-line promise
chain, not a dependency; font embedding uses node `zlib` (b64-gzip modules, existing pattern).
`puppeteer` currently in `dependencies` → demote/remove in U3. Env: only the existing
`OPENROUTER_API_KEY`. No DB, no migrations, no CSP/SSRF changes (no new hosts).

## Risks

- **Satori reentrancy** — mutex (U2); the module's own warning is the spec.
- **Copy-fit parity** — metrics-measured lines vs old browser-measured: golden-file test on 3
  archetypes; accept ±1px-class drift, assert no overflow past slot boxes.
- **Highlight runs** — mid-line accent needs metrics x-advances; if a face lacks metrics coverage,
  fall back to whole-headline foreground (reported), never mis-position.
- **Export contract** — U4 only ADDS a preferred source; legacy variants untouched.
- **GPT bg latency** — 53s/slide serial was the old path's sin; keep the existing per-slide
  concurrency (assets already parallelize) and the 150s budget with explicit gpt-image-2 (commit 10).

## Open questions (default answers unless Ken says otherwise)

1. Eyebrow/kicker line: render when archetype defines it (as today) — yes.
2. Embed Bebas/Saira/Newsreader as b64 modules (~1.5MB gz total) vs storage-fetch: **embed** (env-safe, one-time).
3. Old stuck QA-day variants: separate one-time settle (already offered, awaiting go).
