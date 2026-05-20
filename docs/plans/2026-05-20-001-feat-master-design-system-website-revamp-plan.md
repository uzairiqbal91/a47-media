---
date: 2026-05-20
type: feat
status: completed
origin: docs/brainstorms/2026-05-20-website-revamp-master-design-system-requirements.md
---

# feat: A47 Master Design System + Website Revamp Foundation

## Summary

Consolidate A47's three design docs into one machine-parseable master at repo-root `DESIGN.md` (produced with the impeccable skills), re-tokenize **both** the marketing site and the product dashboard to the brand spec (coral `#ED2740` / navy `#1A1D34`, editorial `#F9FAFB`/`#F4F1EA`/rust `#B8451E`, Fraunces headlines everywhere), delete the superseded docs, and stand up the reusable revamp foundation (global components + GSAP motion library + asset wiring). The brief's Week-1 pages (Home, Customers, Company) are built as the proving ground; the remaining 11 pages are phased follow-up against the brief.

---

## Problem Frame

Design guidance is split across three drifting documents — the brand spec (`docs/A47_Design_System.md`), the marketing-editorial code system (`DESIGN-MARKETING.md`), and the product code system (`DESIGN.md`) — with conflicting token values (editorial bg `#FBFAF7` in code vs `#F9FAFB` in spec; product red `#FF3C51` vs spec `#ED2740`). An AI agent has no single authoritative file to read. Separately, the marketing site already runs the editorial newsroom positioning (`src/components/marketing/editorial/`) but is text-heavy: the rich asset pack (hero video, six animated agent marks, founder portraits, customer logos, demo) and the brief's motion system are unwired. Research confirmed `gsap` is installed with **zero usage** while `motion` (Framer Motion) is **already used in ~20 files**, brand colors are duplicated across four token families plus a hardcoded Tailwind-config copy, and Saira drives the product via a token mapping + a global heading rule (not 141 hand-edited files). This plan resolves the doc fragmentation, unifies the brand on the live codebase, and builds the foundation the page revamp rides on.

This plan builds from the origin requirements doc (origin: `docs/brainstorms/2026-05-20-website-revamp-master-design-system-requirements.md`).

---

## Actors

- A1. **AI coding agents** — primary readers of `DESIGN.md`; produce UI from it.
- A2. **A47 leadership (Andre, Ali)** — sign off on the consolidated master and final design review.
- A3. **Site visitors (investors, editors-in-chief)** — the marketing site optimizes for their ~2-minute read.
- A4. **Workbench operators** — dashboard users; affected by the re-tokenization (visual only, no behavior change).

---

## Key Technical Decisions

- **Re-tokenize by repointing, not rewriting usages.** The product heading font swaps Saira→Fraunces by changing what the `font-display` Tailwind token maps to **and** the global `h1–h6` rule — not by editing the ~307 `font-display` usages across 141 files. Body Montserrat→Inter swaps via the `sans` mapping + the `<body>` className. (origin: R9)
- **Leave the carousel's self-hosted fonts untouched.** The self-hosted `@font-face` `Saira SemiCondensed Carousel` / `Montserrat Carousel` faces (loaded from `public/fonts/carousel/*.ttf`) have a downstream ComfyUI/render-parity contract and are out of scope for the UI font swap.
- **Brand-color migration touches every copy.** Coral/navy live in four places: `--a47-*` and `--marketing-*` (raw hex in `globals.css`), the shadcn HSL semantics (`--primary`/`--secondary`/`--ring`/`--sidebar-*`), **and** hardcoded hex in `tailwind.config.ts` `colors.a47`. All must change together; the config copy will not follow a `:root` edit.
- **HSL rounding caveat.** shadcn tokens are HSL triplets; converting `#ED2740`/`#1A1D34` to HSL introduces minor rounding. Keep brand/editorial *raw-hex* tokens as hex for exact values (per learnings: `docs/solutions/best-practices/2026-03-25-marketing-design-tokens-extraction.md`).
- **Staged token cleanup.** Change values to spec + dedupe the brand-color copies now; **defer removing** the superseded `--marketing-*` family until a usage audit confirms it is dead (avoids breaking the two legacy legal pages / any stale references).
- **Motion = GSAP only where ScrollTrigger is required; Framer Motion for the rest.** `motion` (Framer) is already used in ~20 files, so `pinnedFlow` (and any scrub-driven recipe) uses GSAP + ScrollTrigger (+ `@gsap/react` for `useGSAP` cleanup), while `countUp`, `fadeUpOnScroll`, `marquee`, and `parallaxImage` are built on the already-installed Framer Motion — one primary animation runtime the team knows. All GSAP code lives in `'use client'` components with an SSR guard and registers ScrollTrigger once. (Brief §5 writes every recipe in GSAP — a brief convenience, not a binding library mandate.)
- **Reduced motion is layered.** `globals.css` already zeroes animation/transition durations under `prefers-reduced-motion: reduce`; the GSAP wrapper additionally short-circuits to end-state in JS (GSAP timelines aren't CSS transitions).
- **iframe needs CSP + client wrapper.** Add `https://a47news.ai` to `frame-src` in `next.config.js`; the iframe lives in a `'use client'` wrapper; CSP is **not enforced in `next dev`** — verify on a Vercel preview (learnings: `elevenlabs-voice-preview-csp-media-src-blocked.md`). Local video already passes `media-src 'self'`.
- **Master doc via impeccable skills.** Use `impeccable:extract` to read live token values (ground truth) and `impeccable:normalize` to consolidate, then author `DESIGN.md` as the union (spec canonical for conflicts; product-only system content preserved). Validate exact skill behavior at execution — the deliverable is the `DESIGN.md` artifact regardless of which skill produces it.

---

## Migration Touch-Map

| Concern | Where it lives today | Change |
|---|---|---|
| Editorial palette | `--editorial-*` raw hex in `src/app/globals.css` | bg `#FBFAF7`→`#F9FAFB`; align muted/rule/teal/callout to spec; keep rust `#B8451E` |
| Brand coral/navy | `--a47-*` + `--marketing-*` (hex) + `--primary`/`--secondary` (HSL) in `globals.css`; `colors.a47` (hex) in `tailwind.config.ts` | coral `#FF3C51`→`#ED2740`; navy `#12122E`→`#1A1D34`; sweep `--ring`, `--sidebar-primary`, `--accent` |
| Product heading font | `font-display`→`--font-saira-sc` mapping in `tailwind.config.ts`; global `h1–h6 { var(--font-saira-sc) }` in `globals.css` | repoint both to `--font-fraunces` |
| Product body font | `sans`→`--font-montserrat`; `<body>` Montserrat className in `src/app/layout.tsx` | repoint to `--font-inter`; kicker/eyebrow also **Inter** 600 (resolved); Montserrat retired from the UI type system unless a distinct base role survives |
| Carousel fonts | self-hosted `@font-face` in `globals.css` (`/fonts/carousel/*.ttf`) | **no change** |
| iframe CSP | `frame-src` in `next.config.js` (lacks a47news.ai) | add `https://a47news.ai` |

---

## Unit Dependency Graph

```mermaid
graph TD
  U1[U1 Master DESIGN.md] --> U6[U6 Doc cleanup]
  U2[U2 Brand color tokens] --> U5[U5 Visual verification]
  U3[U3 Editorial tokens] --> U5
  U4[U4 Typography swap] --> U5
  U1 --> U2
  U7[U7 GSAP motion lib] --> U13[U13 Home]
  U8[U8 Sticky CTA / nav / footer] --> U13
  U9[U9 Live-newsroom iframe] --> U13
  U10[U10 Demo modal] --> U13
  U11[U11 Logo strip / stats / agent grid] --> U13
  U12[U12 Placeholder primitive + punch-list] --> U13
  U5 --> U13
  U13 --> U14[U14 Customers]
  U13 --> U15[U15 Company]
  U9 --> U14
  U11 --> U14
```

---

## Implementation Units

### U1. Author the consolidated master `DESIGN.md`

**Goal:** Produce one machine-parseable master design system at repo root that supersedes all three current docs.
**Requirements:** R1, R2, R3, R4, R5, R6.
**Dependencies:** none.
**Files:** `DESIGN.md` (rewrite root), reads `docs/A47_Design_System.md`, `DESIGN-MARKETING.md`, current `DESIGN.md`, `src/app/globals.css`, `tailwind.config.ts`, `src/app/fonts.ts`.
**Approach:** Use `impeccable:extract` to capture live token values and `impeccable:normalize` to consolidate, then author the union. Spec values are canonical for conflicts (record the *spec* value, flag code to change). Document the dual-palette principle as the organizing rule (Brand palette → product surfaces; Editorial palette → marketing). Carry over product-only system content with no spec equivalent (status colors + dots, sidebar tokens, data-viz palette, component specs, loading/empty/error patterns, Lucide iconography, motion tokens, anti-patterns, quick-reference), reconciled to the new brand colors. **Resolve the kicker-font conflict** in the master: lock kicker/eyebrow to **Inter** 600 (the spec §4.3 value and the brief's consistent usage), overriding the requirements doc's "Montserrat (kicker)"; Montserrat is retained only if a distinct UI-base role survives, otherwise retired from the UI type system. Structure for AI agents: tables, exact values, copy-paste code blocks. This is deliverable #1 → A47 leadership sign-off before code migration (U2–U5) begins.
**Patterns to follow:** the current `DESIGN.md` and `DESIGN-MARKETING.md` structure (tables, token→Tailwind→usage columns).
**Execution note:** Pause for leadership (A2) sign-off after this unit and before U2.
**Test scenarios:** `Test expectation: none -- documentation artifact; validated by AE1/AE2 review on completion (an agent reading only DESIGN.md produces on-spec UI for each surface) and leadership sign-off, both before U2 begins.`
**Verification:** A single `DESIGN.md` exists at root containing brand + editorial + product systems with spec-canonical values; an agent reading only it can identify which palette/fonts apply to each surface.

### U2. Re-tokenize brand colors (coral/navy) across all copies

**Goal:** Migrate product brand colors to the spec everywhere they are defined.
**Requirements:** R8.
**Dependencies:** U1.
**Files:** `src/app/globals.css` (`--a47-*`, `--marketing-*` brand entries, `--primary`/`--secondary`/`--accent`/`--ring`, `--sidebar-primary`/`--sidebar-ring`), `tailwind.config.ts` (`colors.a47` hardcoded hex).
**Approach:** coral `#FF3C51`→`#ED2740`, navy `#12122E`→`#1A1D34`. Update raw-hex copies directly; convert the new hex to HSL for the shadcn triplets (`--primary`, `--secondary`, `--ring`, `--accent`, `--sidebar-primary`, `--sidebar-ring`) and verify the converted HSL renders the intended hex. Leave the `.dark` block as-is (light mode only). Do **not** remove `--marketing-*` here (staged — see the Deferred to Follow-Up Work section).
**Patterns to follow:** existing HSL-triplet format in `globals.css`; the namespace separation documented in `docs/solutions/best-practices/2026-03-25-marketing-design-tokens-extraction.md`.
**Test scenarios:** `Test expectation: none -- token value change; behavior verified visually in U5.`
**Verification:** No `#FF3C51`/`#12122E` remain as active product brand values; dashboard primary/secondary surfaces render the new coral/navy; focus rings and sidebar active states track the new coral.

### U3. Re-tokenize the editorial palette to spec values

**Goal:** Align the marketing editorial tokens to the spec.
**Requirements:** R7.
**Dependencies:** U1.
**Files:** `src/app/globals.css` (`--editorial-*`).
**Approach:** bg `#FBFAF7`→`#F9FAFB`; align muted/rule/teal/callout to spec values; keep rust `#B8451E` (already matches). Editorial tokens are raw hex (no HSL conversion). The `.theme-editorial` wrapper and `editorial-*` Tailwind classes inherit automatically.
**Patterns to follow:** existing `--editorial-*` hex block.
**Test scenarios:** `Test expectation: none -- token value change; behavior verified visually in U5.`
**Verification:** Marketing pages render on the spec's warm off-white; rust CTAs and eyebrows unchanged; no raw-Tailwind color regressions.

### U4. Typography migration — Fraunces everywhere, Saira removed (UI)

**Goal:** Unify both surfaces on Fraunces (headlines) + Inter (body/UI) + Montserrat (kicker), removing the UI Saira.
**Requirements:** R9.
**Dependencies:** U1.
**Files:** `tailwind.config.ts` (`fontFamily.display`→`var(--font-fraunces)`, `fontFamily.sans`→`var(--font-inter)`), `src/app/globals.css` (global `h1–h6` rule → Fraunces), `src/app/layout.tsx` (`<body>` className → Inter), `src/app/fonts.ts` (drop the UI Saira loader — only after the ordering step below confirms zero `--font-saira-sc` consumers), and the **five** arbitrary `font-["Saira_Semi_Condensed",sans-serif]` usages: `ContentFeedItem.tsx`, `TemplateAssigner.tsx`, `Step3SelectFormat.tsx` (×2), `MissionControlDashboard.tsx` (confirm exact paths via the grep gate).
**Approach:** Repoint tokens rather than edit usages — `font-display` (~307 usages) and the global heading rule both flip to Fraunces by changing the mapping. Kicker/eyebrow uses **Inter** 600 (resolved in U1), not Montserrat. **Loader-removal ordering (required):** (1) repoint `font-display` + the global `h1–h6` rule + the five arbitrary usages to Fraunces, (2) grep-confirm zero remaining `--font-saira-sc` references, (3) only then remove the Saira loader from `fonts.ts`/`layout.tsx` — removing it earlier drops those consumers to system sans. **Constrained `font-display` slots** (tabs, badges, breadcrumbs, sidebar nav, table column headers, dropdown triggers) need a defined overflow fallback under Fraunces' wider metrics — a size cap, a per-slot Saira-retain override, or redesign; enumerate them for the U5 walk. **Do not touch** the self-hosted carousel `@font-face` faces. Confirm `next/font/google` exposes the variables the new mappings reference.
**Patterns to follow:** existing `next/font/google` setup in `src/app/fonts.ts`; `.theme-editorial` heading rule.
**Test scenarios:**
- Covers AE5. Given the Fraunces swap is live, when a heading-dense dashboard page renders, headings are Fraunces with no overflow/clipping (visual QA in U5).
- Constrained slots (tabs, badges, breadcrumbs, table headers) render without truncation/wrapping regression under Fraunces, or use their defined fallback.
- `Test expectation: none for the mapping change itself -- metric fallout is verified in U5.`
**Verification:** All product + marketing headings render Fraunces; product body renders Inter; kicker/eyebrow render Inter; carousel rendering is unchanged; `grep -rn 'Saira_Semi_Condensed' src` (excluding the carousel family) returns zero UI references.

### U5. Visual-regression verification of both surfaces

**Goal:** Confirm the token + font migration ships no regressions on either surface.
**Requirements:** R10, plus AE5.
**Dependencies:** U2, U3, U4.
**Files:** none (verification); capture findings in the punch-list (`docs/marketing-revamp-asset-punchlist.md`, created in U12 — or inline notes if U12 not yet landed).
**Approach:** Walk heading-dense dashboard pages (`/dashboard/**`, `/mission-control`) plus the **constrained `font-display` slots** enumerated in U4 (tabs, badges, breadcrumbs, table headers) for Fraunces metric fallout (line-height, truncation, stat tabular-nums alignment). Also walk the two legacy legal pages (`/privacy-policy`, `/terms-of-service`) — they use `font-display` against the retained `--marketing-navy`, an untested combination. Walk the marketing pages for the editorial bg change. Run the Saira grep gate (`grep -rn 'Saira_Semi_Condensed' src`, excluding the carousel family → expect zero UI hits) and re-grep `globals.css` for the `@font-face` carousel blocks to confirm a merge didn't drop them (learnings: `merge-conflict-accept-mine-silent-feature-reversion.md`).
**Patterns to follow:** the responsive type-scale + tiered max-width patterns in `docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md`.
**Test scenarios:**
- Covers AE5. Heading-dense dashboard pages render without clipped/overflowing Fraunces headings.
- Contrast — the three coral small-text pairings (14px white labels on coral primary buttons, 14px coral text links on white, the coral focus ring at ≥3px / 3:1) each pass WCAG AA, with a remediation path (16px size bump or a navy outline on coral buttons) if any fail. New navy surfaces keep AA for white text.
- Stat blocks keep tabular-nums alignment after the font swap.
**Verification:** Both surfaces reviewed; any retune (leading, size steps) applied; no contrast regressions; carousel `@font-face` intact.

### U6. Documentation consolidation & cleanup

**Goal:** Make `DESIGN.md` the only design doc and repoint references.
**Requirements:** R11, R12, R13.
**Dependencies:** U1 (and after U5 sign-off).
**Files:** delete `DESIGN-MARKETING.md` and `docs/A47_Design_System.md`; update `CLAUDE.md` (replace duplicated design guidance with a pointer to `DESIGN.md`); update references in `docs/A47_Website_Revamp_Brief.md` (verified: no Design System `.html` companion exists in the repo — nothing to retire there).
**Approach:** Delete only after U1 content is confirmed to fully absorb the two docs. **Repoint first, delete second:** grep the repo for links to the deleted filenames — including `docs/A47_Website_Revamp_Brief.md`, which references `A47_Design_System.md` and is read by the deferred follow-up plans — and repoint them to `DESIGN.md` in this same unit *before* removing the files, so no live doc points at a dead path. The master is markdown; no Design System `.html` companion exists in the repo (verified). **`--marketing-*` audit:** grep `globals.css` + `src/` for `--marketing-*` *color* token consumers; if the family is dead (only `--a47-*` aliases remain) remove it here, otherwise list each live reference in the punch-list as the named exit condition for the deferred removal.
**Patterns to follow:** existing CLAUDE.md "Reference docs" pointer style.
**Test scenarios:** `Test expectation: none -- doc deletion + reference repointing; verified by grep for dangling references.`
**Verification:** Only `DESIGN.md` remains; no repo reference (the brief included) resolves to a deleted file; `CLAUDE.md` points to `DESIGN.md`; the `--marketing-*` family is either removed or its surviving consumers are listed in the punch-list with an exit condition.

### U7. GSAP motion library

**Goal:** Build the brief's reusable, reduced-motion-safe GSAP/ScrollTrigger utilities.
**Requirements:** R16, plus AE4.
**Dependencies:** none (can run parallel to U1–U6).
**Files:** `src/components/marketing/motion/` (`pinnedFlow.tsx` (GSAP); `fadeUpOnScroll.tsx`, `countUp.tsx`, `drawOnScroll.tsx`, `parallax.tsx`, `marquee.tsx` (Framer Motion); `index.ts`), `__tests__/components/marketing/motion/countUp.test.ts`, `__tests__/components/marketing/motion/reduced-motion.test.ts`, `package.json` (add `@gsap/react` for the ScrollTrigger recipe). Reuse the existing `src/hooks/useReducedMotion.ts` — do **not** create a new one.
**Approach:** Implement the brief §5 recipes split by runtime: `pinnedFlow` (ScrollTrigger pin + scrub) — and any scrub-driven recipe — uses **GSAP**; `fadeUpOnScroll`, `countUp` (thousands separator, once-per-session), `drawOnScroll` (stroke-dasharray substitute), `parallaxImage`, `marquee` use the already-installed **Framer Motion** (`useInView`, `useMotionValue`, `animate`). All `'use client'`. GSAP code registers ScrollTrigger once, guards SSR (no `window` at module scope), and cleans up via `useGSAP`/`gsap.context().revert()`. Reuse the existing `src/hooks/useReducedMotion.ts` to short-circuit every utility (GSAP and Framer) to end-state under `prefers-reduced-motion: reduce` — do not fork a second hook. Consult the `gsap-skills` plugin (`gsap-scrolltrigger`, `gsap-react`) for the GSAP recipe at execution.
**Patterns to follow:** the App-Router GSAP gotchas surfaced in research; the existing global reduced-motion block in `globals.css`.
**Execution note:** Start with a failing test for the reduced-motion short-circuit and the countUp formatting contract.
**Test scenarios:**
- Covers AE4. Given `prefers-reduced-motion: reduce`, when a `fadeUpOnScroll` element mounts, it renders at end-state (opacity 1, y 0) with no tween scheduled.
- countUp formats with thousands separator (50,000+, not 50000+) and stops at the target value.
- countUp does not re-animate on a second scroll-into-view in the same session.
- SSR guard: importing a motion utility module does not reference `window` at module scope.
**Verification:** Each utility animates on scroll in a demo, honors reduced-motion, and cleans up on unmount with no ScrollTrigger leaks.

### U8. Global chrome — sticky CTA, nav, footer

**Goal:** Ship the brief §4 global components.
**Requirements:** R15.
**Dependencies:** U7 (fade in/out).
**Files:** `src/components/marketing/StickyCTA.tsx` (new, `'use client'`), `src/components/marketing/MarketingHeader.tsx` (CTA label "Book a pilot"→"Book a paid pilot"; nav-link rust underline-on-hover), `src/components/marketing/MarketingFooter.tsx` (live a47news.ai pulsing dot + tooltip; conditional "We're hiring →" link), `__tests__/components/marketing/StickyCTA.test.tsx`.
**Approach:** Sticky CTA appears when `scrollY > heroHeight`, hides within 200px of footer, top-right desktop / bottom-center mobile, links to `CAL_BOOKING_URL`; fade 200ms. On mobile the bottom-center button uses `bottom: calc(1rem + env(safe-area-inset-bottom))` to clear iOS/Android system UI, with a ≥44×44px touch target (bump the height if the 14px padding falls short of 44px). Footer dot is a lightweight CSS pulse.
**Patterns to follow:** existing `MarketingHeader`/`MarketingFooter` and the `editorial` component tokens; `CAL_BOOKING_URL` from `constants.ts`.
**Test scenarios:**
- Covers (R15). Sticky CTA is hidden above hero height, visible after scrolling past hero, hidden again near footer.
- Sticky CTA has `aria-label` and links to the Cal booking URL.
**Verification:** CTA shows/hides at the right scroll positions on desktop and mobile; nav label/hover updated; footer dot pulses with tooltip.

### U9. Live a47news.ai newsroom iframe pattern

**Goal:** Embed the live newsroom (desktop) with a mobile static fallback.
**Requirements:** R15, R19.
**Dependencies:** U7 (scale-in).
**Files:** `src/components/marketing/LiveNewsroom.tsx` (new, `'use client'`), `next.config.js` (add `https://a47news.ai` to `frame-src`), placeholder screenshot under `public/marketing/` for the mobile fallback.
**Approach:** Desktop (≥1024px) renders the lazy-loaded sandboxed iframe (`loading="lazy"`, `sandbox="allow-scripts allow-same-origin"`, pointer-events disabled, wrapped in an `<a target="_blank">`) with a pulsing LIVE badge; mobile renders a static screenshot + "Visit the live newsroom →". Scale-in 0.98→1.0 on scroll-into-view. **Failure fallback:** on iframe `error` or no `load` within ~5s, swap to the static screenshot with a non-pulsing dot and a "Visit a47news.ai →" link so the desktop "live proof" section degrades gracefully instead of showing white. CSP not enforced in `next dev` — verify on a Vercel preview; confirm a47news.ai permits being framed AND confirm its canonical serving host (apex vs `www`/CDN) so the `frame-src` entry matches.
**Patterns to follow:** the CSP/iframe blueprint in `docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md`; CalEmbed's `'use client'` wrapper.
**Test scenarios:**
- Covers (R15). Below 1024px the component renders the static fallback + visit link, not the iframe.
- At/above 1024px the iframe renders lazily with the LIVE badge and the wrapping external anchor.
- `frame-src` in `next.config.js` includes `https://a47news.ai`.
**Verification:** On a Vercel preview, the desktop iframe loads live stories from the confirmed canonical host, and both the mobile fallback and the desktop error/timeout fallback show the screenshot; clicking either opens a47news.ai in a new tab.

### U10. "Watch the demo" modal

**Goal:** Ship the brief §4.5 demo modal.
**Requirements:** R15, R19.
**Dependencies:** U7.
**Files:** `src/components/marketing/DemoModal.tsx` (new, `'use client'`), `__tests__/components/marketing/DemoModal.test.tsx`.
**Approach:** Trigger is a secondary "Watch the demo (90s) →" link; modal is a full-screen overlay, video centered ≤1280px, native controls, sound on, `preload="none"` until open; closes on Esc / click-outside / X; traps focus; pauses on close; uses `agentic-newstoom/A47_Demo_Sub.mp4` with a poster (generated in U12). **Loading/error states:** poster stays visible until `canplay`; a lightweight control skeleton (editorial-rule bars) shows while buffering; a centered spinner shows on mid-play rebuffer; on a fatal load error, show the poster plus a "Watch on YouTube →" link (the brief's 4K fallback).
**Patterns to follow:** accessible dialog focus-trap conventions; editorial tokens.
**Test scenarios:**
- Covers (R19). Modal traps focus when open; Esc closes; click-outside closes; video pauses on close.
- Trigger uses `preload="none"` until the modal opens (video not requested on page load).
**Verification:** Modal opens with sound, plays the demo, is keyboard-accessible, and does not load the video until invoked.

### U11. Logo strip, stat block, agent grid (asset-aware upgrades)

**Goal:** Upgrade the editorial primitives to use real assets + motion.
**Requirements:** R15, R17.
**Dependencies:** U7, U12.
**Files:** `src/components/marketing/editorial/LogoStrip.tsx` (text wordmarks → `<Image>` SVGs), `src/components/marketing/editorial/ThreeStatBlock.tsx` (wire `countUp`), `src/components/marketing/editorial/SixAgentGrid.tsx` (static mark → hover-swap to animated mark), `src/components/marketing/editorial/constants.ts` (logo/mark asset paths).
**Approach:** LogoStrip uses `public/marketing/logos/{myco,daman-markets,mena-fintech}.svg` (monochrome) + placeholder for Timebeam; staggered fade-in. ThreeStatBlock numbers count up on scroll. SixAgentGrid cards show the static PNG mark, swapping to the per-agent `* anim.mp4` (Press = `publish anim.mp4`) on hover (desktop) / autoplay (mobile), lazy-loaded on view. **States:** the static mark stays until the video's `canplay` fires, then crossfades (≈300ms); on MP4 load failure the card silently keeps the static mark (no error UI); on mobile a single IntersectionObserver drives a staggered play queue capped at ~2 concurrent videos to avoid browser throttling.
**Patterns to follow:** existing `LogoStrip`/`ThreeStatBlock`/`SixAgentGrid` APIs; `EmbeddedChart`'s `next/image` usage.
**Test scenarios:**
- Covers (R17). LogoStrip renders SVG images for the three logos with a placeholder for Timebeam.
- Agent grid lazy-requests the animated mark only on view/hover, not on initial load.
**Verification:** Logos render as images; stats count up once on scroll; agent marks animate on hover/mobile without eager video loading.

### U12. Shared placeholder primitive + asset punch-list + asset prep

**Goal:** Provide a tasteful placeholder for missing assets and track them; prep available media.
**Requirements:** R18, R17.
**Dependencies:** none.
**Files:** `src/components/marketing/AssetPlaceholder.tsx` (new), `docs/marketing-revamp-asset-punchlist.md` (new), prepped derivatives under `public/marketing/agentic-newstoom/` (3s loops from `Myco.mp4`/`TimeBeam.mp4`, posters from `10 Sec Video.mp4`/`A47_Demo_Sub.mp4`).
**Approach:** One on-brand `AssetPlaceholder` (editorial tokens, labeled, sized to the slot) used wherever a brief-required asset is missing (SVG mark variants, browser-chrome customer screenshots, Timebeam logo, designer-build mockups/diagrams, `compounding_moat`/`headcount_comparison` charts, third-party platform logos). Punch-list records each missing asset + where it's used. Asset prep: extract loops/posters via ffmpeg at execution; SVG/size variants of marks deferred (use PNG + animated MP4 now).
**Patterns to follow:** editorial component tokens.
**Test scenarios:**
- Covers AE3. Given a required asset path is missing/empty, when a section renders, `AssetPlaceholder` displays at the slot's dimensions and the asset is listed in the punch-list.
**Verification:** Missing assets render the placeholder (no broken images); punch-list enumerates every gap with its usage location.

### U13. Home page revamp (proving ground)

**Goal:** Apply the full brief §6.1 treatment to the home page.
**Requirements:** R14, R17, R19, R20.
**Dependencies:** U5, U7, U8, U9, U10, U11, U12.
**Files:** `src/app/(marketing)/page.tsx`, plus any new hero/section client wrappers under `src/components/marketing/`.
**Approach:** Hero 10s loop video (autoplay/muted/loop, poster fallback, data-saver → poster) with cream scrim + H1/subhead/three CTAs (Book a paid pilot / Watch the demo / See it run live); proof-strip logos; problem-section chart with line-draw; six-agent grid (animated hover); stat counters; live a47news.ai iframe; founder portraits (`agentic-newstoom/ali.png`/`andre.png`); final CTA. Follow brief preload strategy; placeholders for any missing visuals.
**Patterns to follow:** the brief §6.1; existing home composition; the new motion + global components (U7–U12).
**Test scenarios:**
- Covers AE4. With reduced motion, hero/section animations render end-state; counters show final values immediately.
- Covers AE3. Any missing home asset renders the placeholder, not a broken element.
- Hero video falls back to poster under data-saver / `prefers-reduced-data`.
**Verification:** Home matches the brief §6.1 acceptance list; performs within the brief §7 budget on 4G; reduced-motion and data-saver paths verified.

### U14. Customers page revamp

**Goal:** Apply the brief §6.12 treatment.
**Requirements:** R14, R17, R18.
**Dependencies:** U13, U9, U11.
**Files:** `src/app/(marketing)/customers/page.tsx`, supporting client wrappers.
**Approach:** Four customer cards with logo + scope + outcome + representative visual (Myco/TimeBeam video loops; Daman/MENA browser-chrome screenshot placeholders); world-map placeholder for anonymized engagements; stats + live iframe (reused U9/U11); headcount comparison chart placeholder. Reuse the editorial primitives and motion.
**Patterns to follow:** brief §6.12; `NAMED_PARTNERS` data; reused components.
**Test scenarios:**
- Covers AE3. Daman/MENA screenshots and the headcount chart render placeholders until supplied.
- Each customer card renders logo + scope + outcome + a visual (real or placeholder).
**Verification:** Customers page matches brief §6.12 acceptance; placeholders stand in cleanly; reused iframe/stats work.

### U15. Company page revamp

**Goal:** Apply the brief §6.13 treatment.
**Requirements:** R14, R17.
**Dependencies:** U13.
**Files:** `src/app/(marketing)/company/page.tsx`, supporting wrappers.
**Approach:** Founder portrait cards (swap to `agentic-newstoom/ali.png`/`andre.png`); why-now line-art icon placeholders; Dubai–KL map placeholder; "what we believe" declarations styled large with staggered fade-in.
**Patterns to follow:** brief §6.13; existing company composition; reused motion + placeholder.
**Test scenarios:**
- Covers AE3. Why-now icons and the Dubai–KL map render placeholders until supplied.
**Verification:** Company page matches brief §6.13 acceptance; founder portraits high-quality; placeholders on-brand.

---

## Phased Delivery

| Phase | Units | Gate |
|---|---|---|
| 0 — Master doc | U1 | Leadership sign-off before U2 |
| 1 — Foundation migration | U2, U3, U4, U5, U6 | Both surfaces verified; docs consolidated |
| 2 — Revamp infrastructure | U7, U8, U9, U10, U11, U12 | Components + motion demoable; CSP verified on Vercel preview; **a47news.ai confirmed framing-permissive** (else the iframe ships the universal static fallback) |
| 3 — Week-1 pages | U13, U14, U15 | Brief §6.1/§6.12/§6.13 acceptance met |
| Follow-up plans (this brief, deferred) | How A47 Works + 6 agent pages (brief §6.2–6.8); 3 solution pages (§6.9–6.11); Contact (§6.14) | Their own plans, built on this foundation + supplied assets |

---

## Scope Boundaries

- **The remaining 11 pages** (How A47 Works + 6 agent pages, 3 solution pages, Contact) — laid out as phased follow-up against `docs/A47_Website_Revamp_Brief.md`, not built in this plan.
- **Product dashboard behavior** — only visual tokens/fonts change; no functional/layout-architecture changes.
- **Carousel self-hosted fonts** — untouched (ComfyUI render-parity contract).
- **Dark mode** — `.dark` block left as-is; light mode only.

### Deferred to Follow-Up Work

- **Removing the superseded `--marketing-*` token family** — defer until a usage audit confirms it's dead (the two legacy legal pages still use `font-display`/legacy classes).
- **SVG + size variants of the agent marks** — use PNG + animated MP4 now; derive SVG/size variants later.
- **Commissioning the designer-build assets** — mockups/diagrams (Pulse queue, Verify three-checks, Studio seven-format tiles, config panels, world map, timelines), browser-chrome customer screenshots, Timebeam logo, `compounding_moat`/`headcount_comparison` charts, third-party platform logos. Placeholdered now.
- **Stale prior-positioning assets** in `public/marketing/{platform,solutions,illustrations}` — separate cleanup.

---

## Risk Analysis & Mitigation

- **Broad product re-skin blast radius (Fraunces + new colors on the live dashboard).** Mitigation: token-level repoint (no per-file edits), dedicated visual-regression pass (U5) on heading-dense pages and contrast before ship.
- **Silent CSP failures (iframe/media work in `next dev` but break on Vercel).** Mitigation: verify the iframe and any media on a Vercel preview, inspect the Network tab (not just console); confirm a47news.ai permits framing.
- **Merge reversion of font/token blocks in `globals.css`** (documented prior incident). Mitigation: after any rebase, grep for the `@font-face` carousel blocks and the migrated token values to confirm survival.
- **HSL rounding shifting the brand color** on shadcn tokens. Mitigation: verify the converted HSL renders the intended hex; keep raw-hex tokens as hex.
- **Removing a token family that's still referenced.** Mitigation: staged cleanup — change values now, audit before removing `--marketing-*`.
- **GSAP greenfield (no repo precedent).** Mitigation: follow the `gsap-skills` plugin guidance + the App-Router cleanup pattern; isolate in `'use client'` with SSR guard.

---

## Dependencies / Assumptions

- `gsap@3.14` and `motion@12.34` (Framer, already used in ~20 files) are installed; `@gsap/react` to be added (U7) for the ScrollTrigger recipe only; impeccable + gsap-skills available in-session.
- `docs/A47_Website_Revamp_Brief.md` is the authoritative per-page spec; this plan does not duplicate it.
- The marketing site already runs the editorial positioning (`src/components/marketing/editorial/`); this is asset + motion injection, not a rebuild.
- **Assumption (correctable):** product body migrates Montserrat→Inter; A47 may prefer retaining Montserrat for dashboard density.
- Deleting `docs/A47_Design_System.md` is safe because U1 fully absorbs it; no `.html` companion exists in the repo to retire.
- Where the spec is silent (product status/sidebar/data-viz), the current `DESIGN.md` content governs in the master.
- Tests live in top-level `__tests__/` mirroring source paths; new tests follow that convention (Vitest).

---

## Outstanding Questions

### Deferred to Implementation

- [Affects U1][Needs research] Confirm exact `impeccable:extract`/`normalize` behavior in-session and whether `teach-impeccable` adds value; the deliverable is `DESIGN.md` regardless.
- [Affects U4, U5][Technical] Extent of Fraunces metric retune on dense dashboard pages (line-height, size steps) — known only after the swap renders.
- [Affects U2][Technical] Exact HSL conversions for `#ED2740`/`#1A1D34` and the dependent-token sweep list (ring/accent/sidebar) — finalize against live rendering.
- [Affects U12][Technical] ffmpeg recipes for 3s loops + posters; whether posters come from a chosen frame or a designer still.
- [Affects U9][Needs research] Confirm a47news.ai sends framing-permissive headers (no `X-Frame-Options: DENY` / restrictive `frame-ancestors`).
