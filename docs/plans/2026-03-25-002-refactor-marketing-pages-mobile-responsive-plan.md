---
title: "refactor: Marketing pages mobile-first responsive overhaul"
type: refactor
status: active
date: 2026-03-25
deepened: 2026-03-25
origin: docs/brainstorms/2026-03-25-marketing-pages-mobile-responsive-requirements.md
---

# Marketing Pages — Mobile-First Responsive Overhaul

## Overview

Replace hardcoded pixel values across all 14 marketing pages with fluid, responsive Tailwind classes. Establish patterns on the home page first, then propagate to remaining pages in batches. The goal is correct rendering from 320px to 2560px viewports while preserving the current design intent. Includes basic accessibility hardening (focus-visible, prefers-reduced-motion, focus trap verification).

## Problem Frame

Marketing pages were built from fixed-width Figma designs using hardcoded pixel values (`px-[100px]`, `w-[721px]`, `h-[412px]`, `w-[975px]`, etc.). They break on mobile devices, tablets, narrow laptops, and non-standard aspect ratios. (see origin: docs/brainstorms/2026-03-25-marketing-pages-mobile-responsive-requirements.md)

## Requirements Trace

- R1. Max-width container with `mx-auto` centering on wide screens
- R2. Fluid horizontal padding scaling across breakpoints
- R3. Responsive typography scale replacing hardcoded font sizes
- R4. Fluid image containers replacing fixed dimensions
- R5. Mobile-first stacking for all side-by-side layouts
- R6. 44x44px minimum touch targets on mobile
- R7. Home page as reference implementation (first to complete)
- R8–R12. Propagate patterns to platform (6), solutions (3), about, contact, legal pages
- R13–R15. Header/nav minor polish (logo squeeze, touch targets, dropdown overflow)
- R16. Footer responsive stacking
- R17–R18. Impeccable verification passes
- R19. Basic accessibility: focus-visible rings on interactive elements, `prefers-reduced-motion` for parallax/marquee, focus trap verification for mobile menu

## Scope Boundaries

- **In scope**: All 14 marketing pages + header/footer + mobile menu polish + basic a11y hardening
- **Not in scope**: Dashboard pages, auth pages, content changes, new sections, SEO, dark mode, migrating `<img>` to `next/image`, mobile menu UX redesign, full WCAG audit

## Context & Research

### Relevant Code and Patterns

**Shared components** (already partially responsive):
- `src/components/marketing/FeatureRow.tsx` — well-structured, scales 36→48→64px, uses `flex-col lg:flex-row`
- `src/components/marketing/MarketingCTA.tsx` — heading scales, padding responsive
- `src/components/marketing/MarketingFooter.tsx` — `flex-col md:flex-row`, fixed column widths need fluid replacement
- `src/components/marketing/MarketingHeader.tsx` — desktop nav hidden on `lg:`, mobile hamburger works
- `src/components/marketing/MobileMenu.tsx` — body scroll lock, escape key, pinned sign-in
- `src/components/marketing/FeatureCarousel.tsx` — Embla carousel, needs mobile padding check
- `src/components/marketing/AnimatedCounter.tsx` — simple, no responsive issues

**Consistent existing patterns**:
- `px-6 md:px-[100px]` for horizontal padding (used everywhere)
- `text-[36px] md:text-[48px] lg:text-[64px]` for headings
- `flex-col lg:flex-row` for side-by-side layouts
- `max-w-[1571px]` / `max-w-[1371px]` as section containers
- Parallax disabled on mobile via `hidden lg:block`

**Critical issues identified**:
1. **Home page "One Input Everything Else"** — completely separate mobile/desktop layouts with absolute positioning (`w-[1571px] h-[768px]`, `w-[370px] h-[700px]`), plus SVG connecting lines with `viewBox='0 0 1571 768'`
2. **Solutions hero image compositions** — 10+ absolute-positioned layers with pixel coordinates
3. **Media Publishing problem statement** — `w-[975px]`, `w-[875px]` hardcoded inside absolutely-positioned card (`h-[627px]` container, `absolute top-[162px]`) — requires structural rework, not just width token swap
4. **Media Publishing CTA** — `w-[777px]` hardcoded
5. **Footer** — fixed column widths `md:w-[463px]`, `md:w-[136px]` (mobile already `w-full`)
6. **CTA buttons** — `px-[80px]` appears 12+ times across 6 files (home, solutions, platform, MarketingCTA)
7. **Solutions feature sections** — `max-w-[1244px]` containers with no horizontal padding — content touches viewport edges on mobile

**Page similarity batches** (for efficient propagation):
- Batch A: Platform feature pages (content-video, corecast, canvas, social-branding, imprint, resonance) — nearly identical structure
- Batch B: Solution pages (media-publishing, ecommerce-retail, corporate-enterprise) — similar hero + alternating features
- Batch C: Legal pages (privacy, terms) — simple text, minimal work

### Tailwind Config

Standard breakpoints (no custom): `sm:640`, `md:768`, `lg:1024`, `xl:1280`, `2xl:1536`. Brand colors and fonts defined but no custom spacing.

## Key Technical Decisions

- **Inline class pattern over shared component**: Use consistent Tailwind class patterns inline rather than creating a wrapper component — matches existing codebase conventions and avoids unnecessary abstraction for CSS classes
- **Replace `px-[100px]` with fluid scale**: `px-5` (20px mobile) → `sm:px-8` (32px) → `md:px-12` (48px) → `lg:px-24` (96px) — close to original 100px at desktop while scaling down gracefully
- **Typography mapping**: `text-[64px]` → `text-3xl md:text-4xl lg:text-5xl xl:text-6xl` (30px → 36px → 48px → 60px). Typography must not exceed Tailwind's standard scale — no custom `text-[64px]` values. Sizes should feel proportionally scaled, not pixel-perfect to original designs
- **Tiered max-width strategy** (preserves existing visual hierarchy):
  - `max-w-[1571px]` → `max-w-screen-2xl` (1536px) — for wide platform sections, heroes, FeatureRow, MarketingCTA (25+ occurrences). Only 35px narrower than current, negligible visual change on any monitor
  - `max-w-[1371px]` → `max-w-7xl` (1280px) — for standard content sections on home page and solutions heroes (8 occurrences). 91px narrower, acceptable
  - `max-w-[1244px]` → `max-w-6xl` (1152px) — for narrower content like about page and solutions features (6 occurrences). 92px narrower, acceptable
  - **Rationale**: Collapsing all three to `max-w-7xl` (1280px) would shrink the widest tier by 291px — a visible regression on common 1440px monitors. The tiered approach preserves the Figma designer's intentional width hierarchy while standardizing on Tailwind tokens
- **Absolute-positioned compositions — dual strategy**:
  - **Home page "One Input Everything Else"**: Keep the existing dual-layout pattern (`lg:hidden` / `hidden lg:block`) — it's intentional design, not technical debt. Fix each layout to be fluid within its viewport range. The SVG connecting lines (`viewBox='0 0 1571 768'`, 7 `<line>` elements) will auto-scale via SVG viewBox semantics when the parent container becomes fluid — set the SVG to `w-full h-full` and remove fixed dimensions; do not manually convert SVG coordinates
  - **Solutions hero image compositions**: Hide decorative overlay images on mobile (`hidden md:block`), keep only the primary hero image visible and responsive. On tablet+, convert absolute pixel coordinates to percentage-based positioning. "Decorative" = non-essential, layered, positioned absolutely (hero overlays). "Primary" = essential to understanding the section, in normal flow
- **Solutions problem statement structural rework**: The media-publishing problem statement uses `h-[627px]` fixed container with `absolute top-[162px]` card positioning — width replacement alone won't work because text reflow on narrower viewports will exceed the fixed-height container. Convert to relative positioning with `py-*` spacing and auto height. Add `h-auto` with mobile-specific relative positioning below `md:` breakpoint
- **CTA button overflow pattern**: All `px-[80px]` buttons (12+ instances across 6 files) get `w-full sm:w-auto px-8 md:px-12 lg:px-16` — full-width on mobile, auto-width on larger screens
- **CSS-only image scaling**: Use `w-full max-w-*` and `aspect-ratio` instead of fixed `h-[412px] w-[621px]`. No migration to `next/image`

## Open Questions

### Resolved During Planning

- **Container approach**: Inline Tailwind classes, not a shared component (matches codebase conventions)
- **Parallax on mobile**: Existing `hidden lg:block` approach is sufficient — already handles graceful degradation
- **Image strategy**: CSS-only scaling — `next/image` migration is out of scope
- **Solutions dropdown at 1024px**: Not addressing — hover-triggered desktop-only element, edge case not worth the complexity

### Deferred to Implementation

- **"One Input Everything Else" section**: The exact approach (percentage positioning or overflow-hidden wrapper) will depend on visual testing. Acceptance criteria: bubbles must remain within the visual container bounds (no overflow) and maintain approximate proportional spacing at all viewports 1024-2560px. If bubbles overflow or spacing drifts noticeably, escalate to fallback (wrap in `max-w-screen-2xl mx-auto overflow-hidden` with original pixel positioning preserved inside)
- **Solutions hero image compositions**: Per-page visual assessment needed. Acceptance criteria: hide a decorative layer if it would render below 80px on any axis at the current viewport. Keep percentage-scaled layers that remain visually meaningful
- **FeatureCarousel Embla config**: Verify single-slide-per-view on mobile. If cards render narrower than 280px, adjust `slidesToScroll` to 1

## Implementation Units

### Phase 1: Foundation (Home Page)

- [ ] **Unit 1: Shared components — responsive foundation**

  **Goal:** Update the 4 shared marketing components to be fully fluid across all viewports

  **Requirements:** R1, R2, R3, R4, R5, R6, R16

  **Dependencies:** None

  **Files:**
  - Modify: `src/components/marketing/FeatureRow.tsx`
  - Modify: `src/components/marketing/MarketingCTA.tsx`
  - Modify: `src/components/marketing/MarketingFooter.tsx`
  - Modify: `src/components/marketing/FeatureCarousel.tsx`

  **Approach:**
  - **FeatureRow**: Replace `lg:w-[655.5px]` with `lg:w-1/2` or `lg:flex-1`. Replace `md:px-[100px]` with fluid padding scale. Ensure image container uses `w-full` with responsive height
  - **MarketingCTA**: Replace `md:px-[100px]` with fluid padding. Replace `px-[48px] md:px-[80px]` button padding with `w-full sm:w-auto px-8 md:px-12 lg:px-16`. Keep existing `max-w-[1571px]` → `max-w-screen-2xl` per tiered strategy
  - **MarketingFooter**: Replace `md:w-[463px]`, `md:w-[136px]` fixed column widths with `md:flex-1` or percentage-based widths. Replace `md:gap-[98px]` with `md:gap-12 lg:gap-16`. Note: mobile already uses `w-full` — the primary breakage window is 768-900px where the three columns plus gap exceed available width
  - **FeatureCarousel**: Verify card sizing is fluid. Adjust slide padding for mobile if needed

  **Patterns to follow:**
  - Existing `flex-col lg:flex-row` pattern in FeatureRow
  - Existing `px-6` mobile base across all components

  **Verification:**
  - All 4 components render without horizontal overflow at 320px, 768px, 1024px, 1440px, 2560px
  - Footer stacks to single column on mobile with appropriate spacing
  - CTA buttons are full-width and tappable at 320px

- [ ] **Unit 2: Header, mobile menu polish, and basic a11y**

  **Goal:** Fix header logo squeeze on narrow screens, ensure dropdown panels don't overflow, verify mobile menu touch targets, add basic accessibility hardening

  **Requirements:** R6, R13, R14, R15, R19

  **Dependencies:** None (can run parallel with Unit 1)

  **Files:**
  - Modify: `src/components/marketing/MarketingHeader.tsx`
  - Modify: `src/components/marketing/MobileMenu.tsx`

  **Approach:**
  - **Header logo**: Add `min-w-0` or `shrink-0` to logo container to prevent squeeze below 375px. Reduce font size of "Media" text on very small screens if needed
  - **Desktop dropdowns**: In `MarketingHeader.tsx`, replace `absolute right-[100px]` and `right-[128px]` with responsive positioning (`right-6 md:right-12`). Add `max-w-[calc(100vw-2rem)]` to dropdown panels to prevent viewport overflow on 1024-1200px screens
  - **Mobile menu**: Verify each link item has at least `min-h-[44px]` and `py-3` for adequate tap targets. The current `p-[24px]` sections and `px-[16px]` links likely already meet this — verify and adjust if not
  - **Focus-visible**: Add `focus-visible:ring-2 focus-visible:ring-[#FF3C51] focus-visible:outline-none` to all interactive elements in header and footer (buttons, links, nav items)
  - **Focus trap**: Verify MobileMenu traps focus when open — tab should cycle within the menu, not escape to content behind it. If not already trapped, add focus trap logic
  - **Breakpoint transitions**: Verify that (1) open desktop dropdowns close when viewport shrinks below `lg:`, (2) open mobile menu closes or releases body scroll lock when viewport grows above `lg:`
  - **prefers-reduced-motion**: Add `motion-safe:` prefix to marquee animation on home page and any transition/animation classes. Add `@media (prefers-reduced-motion: reduce)` to disable parallax scroll effect

  **Patterns to follow:**
  - Existing `shrink-0` on logo link in MarketingHeader

  **Verification:**
  - Logo renders cleanly at 320px without text overlap
  - Platform dropdown doesn't overflow at 1024px viewport
  - All mobile menu items are tappable with a thumb
  - Tab key cycles through menu items when mobile menu is open (focus trap)
  - Interactive elements show visible focus ring when tabbed to
  - Parallax and marquee animations stop when `prefers-reduced-motion: reduce` is active

- [ ] **Unit 3: Home page — full responsive treatment**

  **Goal:** Make the entire home page responsive: hero, brand marquee, home problem statement, platform cards, feature carousel, "One Input Everything Else", browser mockup, stats, team photo, and CTAs

  **Requirements:** R1, R2, R3, R4, R5, R7, R17, R18

  **Dependencies:** Unit 1 (shared components updated)

  **Files:**
  - Modify: `src/app/(marketing)/page.tsx`

  **Approach:**
  - **Hero**: Replace `max-w-[1571px]` with `max-w-screen-2xl` (per tiered strategy). Replace `md:px-[100px]` with fluid padding. Ensure hero image height scales fluidly (`h-48 sm:h-64 md:h-80 lg:h-[469px]`)
  - **Brand marquee**: Already has mobile/desktop variants — verify the mobile marquee renders well at 320px
  - **Home problem statement card** (distinct from solutions problem statement): Replace `max-w-[370px]` mobile constraint with `max-w-sm` or `w-full px-6`. Note: there are 4 occurrences of `w-[370px]` in the mobile layout (radial container, text container, yellow banner, outer wrapper) — all must be replaced with `w-full max-w-sm`. Replace desktop `max-w-[1371px] h-[557px]` with `max-w-7xl` (per tiered strategy) and auto height. Replace hardcoded font sizes (`text-[35px]`, `text-[43px]`, `text-[47px]`) with responsive scale
  - **Platform cards**: Replace `max-w-[370px] lg:w-[441px]` with fluid widths. Use `grid grid-cols-1 md:grid-cols-2` instead of fixed-width flex items
  - **CTA buttons**: Replace all `px-[80px]` occurrences (3 in this file) with `w-full sm:w-auto px-8 md:px-12 lg:px-16`
  - **"One Input Everything Else"**: Keep the dual-layout pattern — it's intentional design. Two targeted fixes:
    1. *Mobile layout* (`lg:hidden`): Replace all `w-[370px]` occurrences with `w-full max-w-sm mx-auto` and `h-auto`. The inner radial diagram and output cards should use `w-full` with percentage-based gaps instead of fixed pixel sizes
    2. *Desktop layout* (`hidden lg:block`): Replace `w-[1571px] h-[768px]` with `w-full max-w-screen-2xl` and `aspect-[2/1]` or similar. Convert each output bubble's absolute position from pixels to percentages. The SVG connecting lines (`viewBox='0 0 1571 768'`, 7 `<line>` elements) will auto-scale via SVG viewBox — just set the SVG to `w-full h-full` and remove any fixed dimensions. Do NOT manually convert SVG coordinates
    3. *Fallback*: If percentage positioning causes bubbles to overflow or drift noticeably, wrap the desktop layout in a `max-w-screen-2xl mx-auto overflow-hidden` container with original pixel positioning preserved inside — this meets R1 (centered, bounded) while keeping the original composition
  - **Browser mockup**: Replace `h-[549px] w-[984px]` with `w-full max-w-4xl aspect-video`. On mobile (below `md:`), scale down with `max-w-full`
  - **Stats cards**: Replace `w-[348px] lg:w-[363px]` with `w-full` inside a `grid grid-cols-1 md:grid-cols-3 gap-6` layout
  - **Team photo**: Replace `h-[350px] lg:min-h-[477px]` with `h-64 md:h-80 lg:h-[477px]` for smooth scaling
  - **Pink + Purple CTAs**: Already use MarketingCTA component (fixed in Unit 1)
  - **Impeccable verification**: After all sections are updated, run `/impeccable:adapt` at mobile, tablet, desktop, and wide viewports. Run `/impeccable:audit` for a11y check. Fix any issues surfaced

  **Test scenarios:**
  - "One Input" mobile layout at 320px: no horizontal scroll, all 4 `w-[370px]` containers replaced, radial diagram and cards fully visible
  - "One Input" desktop layout at 1024px, 1440px, 1920px: bubbles maintain proportional positions, SVG lines scale correctly
  - Browser mockup at 375px: visible and recognizable
  - Stats cards at 375px: single column, full width, readable
  - CTA buttons at 320px: full-width, tappable, no text truncation

  **Verification:**
  - Home page renders without horizontal overflow at 320px, 768px, 1024px, 1440px, 2560px
  - Home page passes Impeccable adapt and audit checks
  - No critical accessibility issues flagged

### Phase 2: Propagation (Remaining Pages)

- [ ] **Unit 4: Platform pages batch (6 pages)**

  **Goal:** Apply responsive patterns established in Phase 1 to all platform pages

  **Requirements:** R1, R2, R3, R4, R5, R8

  **Dependencies:** Unit 3 (patterns established on home page)

  **Files:**
  - Modify: `src/app/(marketing)/platform/content-video/page.tsx`
  - Modify: `src/app/(marketing)/platform/content-video/corecast/page.tsx`
  - Modify: `src/app/(marketing)/platform/content-video/canvas/page.tsx`
  - Modify: `src/app/(marketing)/platform/social-branding/page.tsx`
  - Modify: `src/app/(marketing)/platform/social-branding/imprint/page.tsx`
  - Modify: `src/app/(marketing)/platform/social-branding/resonance/page.tsx`

  **Approach:**
  - These pages share nearly identical structure (hero + feature grid/rows + CTA). Apply substitutions per tiered strategy:
    - `max-w-[1571px]` → `max-w-screen-2xl` (wide tier)
    - `md:px-[100px]` → fluid padding scale
    - `lg:w-[721px]` → `lg:w-1/2` or `lg:flex-1`
    - `lg:gap-[116px]` → `lg:gap-16 xl:gap-24`
    - Hero image `h-[300px] md:h-[412px] lg:w-[621px]` → `w-full lg:w-1/2` with responsive height
  - `content-video/page.tsx` has 3-column feature grid and use-case grid — ensure these collapse to 1-column on mobile
  - Feature rows already use the updated FeatureRow component from Unit 1
  - **CTA buttons**: Replace all `px-[80px]` occurrences with `w-full sm:w-auto px-8 md:px-12 lg:px-16`

  **Patterns to follow:**
  - Home page hero pattern from Unit 3
  - FeatureRow component (updated in Unit 1)

  **Verification:**
  - All 6 platform pages render without horizontal overflow at 320px
  - Feature grids stack on mobile, spread on desktop
  - Hero sections scale proportionally
  - CTA buttons are full-width and tappable at 320px

- [ ] **Unit 5: Solutions pages batch (3 pages)**

  **Goal:** Fix the most problematic responsive issues in solution pages — hero image compositions, problem statement structural rework, hardcoded widths, missing padding, and CTA overflow

  **Requirements:** R1, R2, R3, R4, R5, R9

  **Dependencies:** Unit 3 (patterns established)

  **Files:**
  - Modify: `src/app/(marketing)/solutions/media-publishing/page.tsx`
  - Modify: `src/app/(marketing)/solutions/ecommerce-retail/page.tsx`
  - Modify: `src/app/(marketing)/solutions/corporate-enterprise/page.tsx`

  **Approach:**
  - **Hero image compositions** (highest risk in this unit): Media-publishing hero has 5+ absolutely positioned decorative layers (`left-[88px] top-0 h-[371px] w-[435px]`, etc.). Strategy:
    1. *Mobile (below `md:`)* — Hide all decorative overlay images (`hidden md:block`). Show only the primary/main hero image as a single responsive `w-full rounded-lg` element. "Decorative" = non-essential, layered, positioned absolutely. "Primary" = essential to understanding the section, in normal flow
    2. *Tablet+ (`md:` and above)* — Convert absolute pixel coordinates to percentage-based positioning within a `relative` container. Example: `left-[88px]` on a ~620px container → `left-[14%]`. Size decorative images with percentage widths (`w-[70%]`) instead of fixed pixels. Hide a decorative layer if it would render below 80px on any axis
    3. *Ecommerce and Corporate heroes* — Same pattern but simpler (fewer layers)
  - **Solutions problem statement** (distinct from home problem statement — different structure): The media-publishing problem statement uses `h-[627px]` fixed container with `absolute top-[162px]` card positioning. Width replacement alone (`w-[975px]` → `max-w-4xl`) won't work because text reflow will exceed the fixed-height container. **Structural rework required**: convert from absolute positioning to relative positioning with `py-*` spacing and `h-auto`. On mobile, the card should flow normally in the document without absolute positioning
  - **CTA headings**: Replace `w-[777px]` with `w-full max-w-3xl`
  - **Feature sections**: Replace `h-[400px]` fixed image heights with `h-64 md:h-80 lg:h-[400px]` for smooth scaling. Replace `gap-[60px]` with `gap-8 lg:gap-16`. Feature section images are always visible (NOT decorative) — they scale responsively at all breakpoints
  - **Feature section padding**: Add `px-6` or fluid padding scale to `max-w-[1244px]` / `max-w-6xl` containers that currently lack horizontal padding — content touches viewport edges on mobile without this
  - **Stats rows**: Already use `flex-col md:flex-row` — verify cards use `flex-1` not fixed widths
  - **Buttons**: Replace all `px-[80px]` with `w-full sm:w-auto px-8 md:px-12 lg:px-16`

  **Test scenarios:**
  - Media-publishing hero at 375px: single hero image visible, no overlapping decorative layers
  - Media-publishing hero at 768px: decorative layers appear, positioned proportionally
  - Media-publishing problem statement at 768px: text wraps within viewport, card height adjusts to content, no horizontal scroll
  - Feature section content at 375px: does not touch viewport edges (padding applied)
  - CTA button at 320px: full-width, tappable, text doesn't truncate

  **Patterns to follow:**
  - Home page hero pattern from Unit 3
  - Platform page patterns from Unit 4

  **Verification:**
  - No horizontal overflow on any solution page at 320px
  - Solutions problem statement cards readable and contained at all viewports — card height adjusts to content
  - Hero images show graceful degradation: full composition on desktop, simplified on mobile
  - Feature section content has comfortable margins on mobile

- [ ] **Unit 6: About, Contact, and Legal pages**

  **Goal:** Apply responsive polish to the remaining 4 pages

  **Requirements:** R1, R2, R3, R4, R5, R10, R11, R12

  **Dependencies:** Unit 3 (patterns established)

  **Files:**
  - Modify: `src/app/(marketing)/about/page.tsx`
  - Modify: `src/app/(marketing)/contact/page.tsx`
  - Modify: `src/app/(marketing)/privacy-policy/page.tsx`
  - Modify: `src/app/(marketing)/terms-of-service/page.tsx`

  **Approach:**
  - **About page**: Replace `max-w-[1244px]` with `max-w-6xl`. Replace `lg:px-[160px]` with fluid padding. Team photo `h-[320px] w-[320px]` → responsive sizing. "What We Do" grid `grid-cols-2 lg:grid-cols-4` already responsive — verify. Built for ME image `lg:w-[592px]` → `lg:w-1/2`
  - **Contact page**: Already mostly responsive (`max-w-[900px]`, `max-w-[700px]`). Replace with `max-w-3xl` / `max-w-2xl`. Verify CalEmbed scales on mobile — if the container constrains the embed, remove `max-w-*` from the embed wrapper on mobile
  - **Legal pages**: Already use `max-w-[800px]`. Replace with `max-w-3xl prose` for proper text readability. Add `leading-relaxed` for mobile reading comfort

  **Verification:**
  - About page team section doesn't overflow on mobile
  - Contact CalEmbed is usable and interactive on mobile
  - Legal text has comfortable line length and spacing on all viewports

- [ ] **Unit 7: Full-site Impeccable verification**

  **Goal:** Run Impeccable adapt and audit passes across all remaining pages, verify one end-to-end mobile navigation flow

  **Requirements:** R17, R18, R19

  **Dependencies:** Units 4, 5, 6

  **Files:**
  - Potentially any marketing page file (if fixes needed)

  **Approach:**
  - Run `/impeccable:adapt` on representative pages from each batch: one platform page, one solution page, about, contact
  - Run `/impeccable:audit` for full accessibility and performance check
  - Fix any issues surfaced
  - Spot-check remaining pages at 320px and 1440px
  - **Mobile navigation flow test**: At 375px viewport, land on home page → open mobile menu → navigate to a solutions page → scroll to CTA → tap through to contact page → verify CalEmbed is tappable. This catches interactive regressions that pure visual checks miss

  **Verification:**
  - All marketing pages pass Impeccable adapt check
  - No critical accessibility issues
  - No horizontal scrollbar on any page at any viewport width (320px to 2560px)
  - Mobile navigation flow completes without blockers

## System-Wide Impact

- **Interaction graph**: Changes are isolated to `src/app/(marketing)/` and `src/components/marketing/` — no impact on dashboard, API routes, or auth flows
- **Error propagation**: N/A — no runtime behavior changes, CSS-only modifications (plus minor a11y attributes)
- **State lifecycle risks**: None — these are static/server-rendered pages with no client state beyond the parallax effect and carousel
- **API surface parity**: N/A
- **Integration coverage**: Visual regression is the primary risk. Impeccable verification (within Units 3 and 7) serves as the integration test equivalent. Mobile nav flow test in Unit 7 covers interactive regressions

## Risks & Dependencies

- **Visual regression on desktop** (Medium): Replacing pixel values may shift desktop layout. Mitigated by: (1) tiered max-width strategy preserves relative sizing intent — widest tier only shrinks 35px, (2) Impeccable verification catches regressions, (3) "design intent over pixel-perfect" decision gives explicit room for minor shifts
- **"One Input" section complexity** (Medium): The dual mobile/desktop implementation with absolute positioning is the hardest section. Two-tier fallback: (1) percentage-based positioning for bubbles, SVG auto-scales via viewBox, (2) if bubbles overflow or drift, wrap in `max-w-screen-2xl mx-auto overflow-hidden` with original pixel positioning inside — this meets R1 while preserving the composition
- **Solutions problem statement structural rework** (Medium): The media-publishing problem statement requires converting from absolute to relative positioning — more invasive than other changes in this plan. Mitigated by clear acceptance criteria: card height must adjust to content, text must not overflow at any viewport
- **Solutions hero compositions** (Medium): Multiple positioned image layers may need per-page visual tuning. Media-publishing is the hardest (5+ layers). Mitigated by the "hide decorative on mobile, percentage on tablet+" strategy with 80px minimum size threshold. Budget extra time for media-publishing specifically
- **Inconsistent max-width migration** (Low): With 44+ occurrences across 14 files, it's easy to miss some or apply the wrong tier. Mitigated by: search-and-replace per tier, then visual verification
- **CalEmbed third-party widget** (Low): The Cal.com embed renders its own iframe with internal responsive logic. Our layout changes only affect the container around it. Verify the container doesn't constrain the embed at mobile widths — if it does, remove `max-w-*` from the embed wrapper on mobile
- **Button overflow on mobile** (Low): CTA buttons with `px-[80px]` (12+ instances across 6 files) could overflow at 320px. Mitigated by `w-full sm:w-auto` pattern applied in Units 1, 3, 4, and 5

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-25-marketing-pages-mobile-responsive-requirements.md](docs/brainstorms/2026-03-25-marketing-pages-mobile-responsive-requirements.md)
- Related code: `src/app/(marketing)/` (all page files), `src/components/marketing/` (all shared components)
- Tailwind config: `tailwind.config.ts` (standard breakpoints, brand colors, custom fonts)
