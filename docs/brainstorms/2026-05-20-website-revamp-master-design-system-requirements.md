---
date: 2026-05-20
topic: website-revamp-master-design-system
---

# A47 Website Revamp + Master Design System

## Summary

Consolidate A47's three design docs into one machine-parseable master at repo-root `DESIGN.md` (produced with the impeccable skills), re-tokenize **both** the marketing site and the product dashboard to the brand spec's values (coral `#ED2740` / navy `#1A1D34`, editorial cream + rust `#B8451E`, Fraunces headlines everywhere), then run the brief's 5-week, 14-page marketing revamp on top. The master is deliverable #1; this doc also captures the full revamp roadmap.

---

## Problem Frame

A47 ships two surfaces — the **product** (`/dashboard`, `/mission-control`, `/w/[workspaceId]`, `/auth`) and the **marketing site** (`a47media.com`, the 14 routes under `src/app/(marketing)/`). Design guidance for them is split across three documents that now disagree:

- `docs/A47_Design_System.md` — the brand spec (dual palette: Brand coral/navy + Editorial cream/rust; Fraunces/Inter/Montserrat). The intended source of truth.
- `DESIGN-MARKETING.md` — the marketing-editorial code system (cream `#FBFAF7`, rust `#B8451E`, Fraunces + Inter).
- `DESIGN.md` (current, root) — the product code system (red `#FF3C51`, navy `#12122E`, Saira Semi Condensed + Montserrat).

The values drift across them: the spec's editorial bg is `#F9FAFB`/`#F4F1EA` but code ships `#FBFAF7`; the spec's brand red is `#ED2740` but the dashboard ships `#FF3C51`. An AI agent has no single authoritative file to read, and "which doc wins" is unresolved. Separately, the marketing site is already built on the newsroom/publisher editorial positioning (component library `@/components/marketing/editorial`) but is **text-heavy / placeholder** — the rich asset pack (hero video, animated agent marks, founder portraits, customer logos, charts, demo) and the brief's motion system are not yet wired in. The cost is incoherent UI generation, brand drift between surfaces, and a marketing site that doesn't yet signal what A47 is to the investors and editors-in-chief who land on it.

---

## Actors

- A1. **AI coding agents** — the primary readers of `DESIGN.md`; they produce UI from it. The doc is optimized for machine parsing (tables, exact values, code blocks).
- A2. **A47 leadership (Andre Teow, Ali Rizvi)** — sign off on the consolidated master and the final design review.
- A3. **Site visitors (YC/a16z investors, editors-in-chief / publisher buyers)** — the marketing site is optimized for a ~2-minute read that signals "serious vertical agency for publishers," not horizontal AI SaaS.
- A4. **Workbench operators** — product dashboard users; affected by the re-tokenization (color + font change), not by any behavioral change.

---

## Requirements

**Consolidated master design system**
- R1. Produce one consolidated master design system at repo-root `DESIGN.md`, machine-parseable (tables over prose, exact values, copy-paste code blocks), with AI coding agents as the primary audience.
- R2. The master is the **union** of the three current sources (brand spec, marketing-editorial, product). Where they conflict, the brand spec (`docs/A47_Design_System.md`) values are canonical.
- R3. The master documents the **dual-palette principle** as its organizing rule: the Brand palette governs product surfaces (dashboard, mission-control, workspaces, auth, plus decks/social); the Editorial palette governs the marketing site. The two never mix within a single composition.
- R4. Product-only content with no brand-spec equivalent — status colors + status dots, sidebar tokens, data-viz palette, component specs (button/card/input/badge/modal/dropdown/tabs/table/toast), loading/empty/error patterns, Lucide iconography, motion tokens, anti-patterns, quick-reference — is carried over from the current `DESIGN.md`, reconciled to the new brand colors.
- R5. The master is produced using the suitable impeccable skill(s); the deliverable is the `DESIGN.md` artifact itself (not a side config file).
- R6. The master is **deliverable #1** and is reviewed by A47 leadership (A2) before any code migration begins.

**Token & font migration (both surfaces)**
- R7. Marketing editorial tokens migrate to spec values: bg `#F9FAFB`, warm/callout `#F4F1EA`, ink `#1A1A1A`, muted `#7A7A7A`, rule `#D0D0D0`, rust `#B8451E`, teal `#0E4A5C` (replacing the current `#FBFAF7` family).
- R8. Product brand tokens migrate to spec values: primary/coral `#ED2740` (from `#FF3C51`), secondary/navy `#1A1D34` (from `#12122E`), plus all dependent tokens (focus ring, sidebar-primary, destructive proximity, etc.).
- R9. Typography unifies on the spec's families across both surfaces: **Fraunces** (headlines/display, product + marketing), **Inter** (body/UI — including product body, migrating from Montserrat), **Montserrat** (kicker/eyebrow). Saira Semi Condensed is removed.
- R10. Both surfaces are visually verified post-migration: the marketing site against the brief; the dashboard for layout/metric fallout from the font swap and for contrast under the new colors.

**Documentation consolidation & cleanup**
- R11. After the master lands and is signed off, delete `DESIGN-MARKETING.md` and `docs/A47_Design_System.md` (no stubs).
- R12. Update this project's `CLAUDE.md` so design references point only to the consolidated `DESIGN.md` (replace duplicated design guidance with a pointer).
- R13. Repoint or annotate references to the deleted docs in `docs/A47_Website_Revamp_Brief.md` (and its `.html` companion, if retained) so they point to `DESIGN.md`.

**Marketing site revamp roadmap**
- R14. `docs/A47_Website_Revamp_Brief.md` is the authoritative page-by-page build spec for all 14 pages; this requirements doc captures the roadmap and does not re-enumerate per-page visuals.
- R15. Build the reusable **global components** from the brief §4: sticky "Book a paid pilot" CTA; nav CTA-label revert + hover fix; footer live-dot + hiring nudge; the a47news.ai iframe pattern (desktop live iframe / mobile static fallback, breakpoint 1024px); the "Watch the demo" modal; customer-logo strip; stat block; agent-identity grid with hover-swap to animated marks.
- R16. Build the reusable **GSAP motion library** from the brief §5: `fadeUpOnScroll`, `countUp`, `drawSVG`-substitute (stroke-dasharray), `parallaxImage`, `pinnedFlow`, `marquee`, plus a `prefers-reduced-motion` wrapper. Use the already-installed `gsap@3.14` (and `motion@12.34` where it fits); free-tier only (no Club GSAP).
- R17. Wire in available assets per the brief: six animated agent marks (`pulse/verify/canvas/editorial/studio/publish anim.mp4`), the 10s hero loop, the demo video (`A47_Demo_Sub.mp4`), the Myco (ICC anthem) + TimeBeam videos, founder portraits (`ali.png`/`andre.png` and `about/`), the two charts, and customer logos (`myco/daman-markets/mena-fintech.svg`).
- R18. Genuinely-missing assets render tasteful **placeholders** and are tracked in a punch-list: per-agent SVG mark size variants (have PNG + animated MP4); video posters + webm fallbacks; browser-chrome customer screenshots (Daman article, MENA homepage); the Timebeam customer logo; designer-build mockups/diagrams (Pulse queue, Verify three-checks, Studio seven-format tiles, config panels, world map, timelines); new charts (`compounding_moat`, `headcount_comparison`); third-party platform logos.
- R19. All motion respects `prefers-reduced-motion: reduce` (end-state renders instantly); videos use the brief's preload strategy (hero `metadata`, demo `none`, marks lazy on view/hover); interactive elements meet WCAG AA + ARIA; the site stays within the brief's performance budget (§7).
- R20. The revamp follows the brief's 5-week phased plan as the roadmap baseline, sequenced **after** Phase 0 (master `DESIGN.md`) and Phase 1 (foundation token/font migration).

---

## Acceptance Examples

- AE1. **Covers R2.** Given the brand spec and current code disagree on a token (e.g., editorial page bg `#F9FAFB` vs `#FBFAF7`), when the master documents that token, the spec value is recorded as canonical and the code is flagged to change.
- AE2. **Covers R5, R3.** Given an AI agent reads only `DESIGN.md`, when it builds a new marketing section, it produces editorial-palette UI (cream/rust/Fraunces) without needing any other doc — and a new dashboard surface comes out in the Brand palette.
- AE3. **Covers R17, R18.** Given a brief-required asset is missing (e.g., a per-agent SVG hero mark), when the page renders, a tasteful placeholder appears in its place and the asset is recorded in the punch-list.
- AE4. **Covers R16, R19.** Given `prefers-reduced-motion: reduce` is set, when a section enters the viewport, its end-state renders immediately with no animation.
- AE5. **Covers R9, R10.** Given the Fraunces font swap ships on the dashboard, when an operator views a heading-dense page, headings render in Fraunces with no overflow/clipping and stat blocks keep tabular-nums alignment (confirmed in QA).

---

## Success Criteria

- An AI agent reading only `DESIGN.md` can produce on-spec UI for either surface, indistinguishable in polish from the live marketing home page (editorial) and the dashboard (product).
- One unified token system ships in code — no dual `marketing-*` vs product token naming, and no remaining references to the two deleted docs.
- Both surfaces verified after migration: the marketing site matches the brief; the dashboard has no font/layout regressions and passes WCAG AA contrast under the new colors.
- `ce-plan` can take this doc plus the brief and plan the build without inventing design values, scope boundaries, or sequencing.

---

## Scope Boundaries

- **Building the 14 pages** — sequenced after the master + migration; this effort defines the system and roadmap and ships only the foundation, not the finished pages.
- **Commissioning the genuinely-missing designer assets** (mockups, browser-chrome screenshots, SVG mark variants, new charts, third-party platform logos) — placeholdered for now.
- **Product dashboard behavior** — only visual tokens/fonts change; no functional or layout-architecture changes.
- **Mobile redesign beyond the brief's responsive specs.**
- **Stale prior-positioning assets** in `public/marketing/{platform,solutions,illustrations}` (corecast/imprint/resonance/ecommerce, etc.) — unused by the current editorial pages; left untouched and flagged for a separate cleanup.
- **Dark mode** — light mode only.

---

## Key Decisions

- **Single consolidated master at root `DESIGN.md`; delete the other two** — one source of truth. The product/marketing separation is now carried by the dual-palette principle inside one doc rather than two scoped files.
- **Brand spec is canonical; code re-tokenized to match across both surfaces** — unifies the brand on the live codebase, accepting that a visible dashboard change ships alongside the marketing revamp.
- **Fraunces everywhere for headlines; Saira dropped** — maximum type consolidation, accepting a more editorial/serif dashboard look (a reversal of the prior "bold & energetic" product north star).
- **Master = union, not a copy of the spec** — product-only system details (status, sidebar, data-viz, components, anti-patterns) are preserved from today's `DESIGN.md`, reconciled to the new brand colors.
- **Missing assets are placeholdered, not blocked on** — build proceeds; gaps tracked in a punch-list.
- **Output order: master `DESIGN.md` first, then the roadmap** — the build follows in phases.

---

## Dependencies / Assumptions

- `gsap@3.14` and `motion@12.34` are already installed; impeccable skills are available in-session.
- `docs/A47_Website_Revamp_Brief.md` is the authoritative page-by-page spec and remains so for per-page visuals; this doc does not duplicate it.
- The marketing site already runs the editorial newsroom positioning (`@/components/marketing/editorial`); the revamp is asset + motion injection, not a rebuild.
- **Assumption (correctable):** product body text migrates Montserrat→Inter to match the spec; A47 may prefer retaining Montserrat for dashboard density.
- Deleting `docs/A47_Design_System.md` is safe because its content is fully absorbed into the master; the Design-System `.html` companion, if it must persist, is regenerated/repointed separately.
- Where the spec is silent (product status colors, sidebar, data-viz), the current `DESIGN.md` governs.
- The renamed founder portraits in `agentic-newstoom/` (`ali.png`, `andre.png`) and the per-agent `* anim.mp4` files (note: Press = `publish anim.mp4`) are the intended assets.

---

## Outstanding Questions

### Deferred to Planning

- [Affects R5][Needs research] Which impeccable skill(s) and in what order best produce the master (`extract` to read live token values, `normalize` to consolidate, `teach-impeccable` to establish persistent guidelines) — validate against their actual in-session behavior.
- [Affects R9, R10][Technical] Font-swap fallout — Fraunces/Inter metrics vs Saira/Montserrat; audit heading-dense dashboard pages for overflow, line-height, and tabular-nums on stat blocks; configure `next/font/google` loading.
- [Affects R8][Needs research] Full dependent-token sweep when brand colors change — focus ring, sidebar-primary, destructive's proximity to the new coral, and chart-palette derivation.
- [Affects R18][Technical] Placeholder strategy — one shared placeholder primitive vs per-asset-type placeholders, and how the punch-list is surfaced.
- [Affects R13][Technical] Whether the Design System `.html` companion still needs to exist post-consolidation, or is retired.
- [Affects R17][Needs research] Asset prep — extracting 3s seamless loops from the Myco/TimeBeam videos, generating posters from video frames, and deriving SVG / size variants from the PNG marks.

---

## Appendix — Visuals

**Doc consolidation (before → after):**

```
docs/A47_Design_System.md   (brand spec — canonical values) ─┐
DESIGN-MARKETING.md         (marketing-editorial system)     ├──►  DESIGN.md   (consolidated master)
DESIGN.md (current)         (product system)                ─┘      └─ delete the other two; update refs
```

**Build roadmap:**

| Phase | Work | Output |
|---|---|---|
| 0 | Consolidated `DESIGN.md` via impeccable skills | Master doc → leadership sign-off |
| 1 | Foundation migration: tokens + fonts (both surfaces), delete old docs, update CLAUDE.md + brief refs | Both surfaces re-tokenized & verified |
| 2 (brief W1) | Global components + motion library + Home + Customers + Company | Highest-traffic pages show the asset pack |
| 3 (brief W2) | How-it-works + the six agent pages | All product pages have animated marks + visuals |
| 4 (brief W3) | News & Publishing, OTT & Streaming, Financial & Trade | Solution pages have customer proof + visuals |
| 5 (brief W4–5) | Contact + global polish + cross-browser/a11y/perf QA + ship | Ship-ready quality |
