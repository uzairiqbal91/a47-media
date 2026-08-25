---
title: "feat: Homepage Mobile View — Figma-Accurate Responsive Implementation"
type: feat
status: active
date: 2026-03-24
origin: docs/brainstorms/2026-03-24-homepage-mobile-view-requirements.md
---

# Homepage Mobile View — Figma-Accurate Responsive Implementation

## Overview

The homepage was redesigned for desktop but has zero mobile responsiveness — every section uses hardcoded pixel widths and absolute positioning. Mobile visitors see a broken layout. This plan adds mobile (<768px) and tablet (768–1024px) responsive layouts matching the Figma mobile design (node `2400:32258`), without regressing the desktop view.

## Problem Statement

The homepage at `src/app/(marketing)/page.tsx` is a pixel-perfect desktop layout with no breakpoint classes. All 9 sections use hardcoded widths (e.g., `w-[1571px]`, `w-[1026px]`, `w-[721px]`) and absolute positioning. On a 390px mobile viewport, content overflows, overlaps, and is unusable.

## Proposed Solution

Add responsive Tailwind classes to each section, restructuring layouts for mobile/tablet while preserving desktop. Install Embla Carousel for the swipeable feature cards. Wire up the existing `MobileMenu.tsx` component. Disable parallax on mobile.

### Key Decisions (carried from origin)

- **Mobile**: below `md:` (768px) — matches Figma exactly
- **Tablet**: `md:` to `lg:` (768–1024px) — interpolated layout
- **Desktop**: `lg:` and above — unchanged (see origin: docs/brainstorms/2026-03-24-homepage-mobile-view-requirements.md)
- **Carousel**: Functional swipeable (Embla Carousel — shadcn default, lightweight)
- **Reuse-first**: Adapt existing components, not new mobile-specific ones

### SpecFlow Gap Resolutions

| Gap | Resolution |
|-----|-----------|
| **Carousel card data (R8)** | Cards are derived from Figma mobile design: 3 cards — (1) "Automate every format from a single source" with content/video image, (2) "Match your brand voice across every channel" with brand image, (3) "Publish everywhere, automatically" with distribution image. On desktop, keep current simple CTA layout; carousel is mobile/tablet only. |
| **"One Input" radial diagram (R9)** | On mobile, use the same absolute-positioned layout from Figma but scaled to fit 370px width. The Figma mobile design already provides a mobile-specific arrangement of the icons with connecting lines — replicate that layout. |
| **MobileMenu duplication** | Complete `MobileMenu.tsx` as canonical. Fix "Corecase" typo, add missing nav items (Solutions, About, Contact). Replace inline `MobileMenuFallback` in `MarketingHeader.tsx`. |
| **Hero illustration** | Figma mobile shows a simplified composition at ~370px width with the dashboard mockup as the primary image and decorative elements repositioned. Use existing assets, re-position for mobile viewport. |
| **Parallax on mobile** | Disable below 768px via `window.matchMedia('(min-width: 768px)')` check. |
| **Brands marquee** | Mobile: horizontal CSS scroll with `ticker` animation (already in tailwind config). Desktop: keep static layout. |
| **`whitespace-nowrap` overflow** | Remove `whitespace-nowrap` on mobile; heading wraps naturally. Use `MarketingCTA` component for sections 5 and 9 per R14. |

## Technical Approach

### Architecture

All changes are in the `(marketing)` route group. No new routes, no backend changes.

**Files to modify:**
- `src/app/(marketing)/page.tsx` — main target, all 9 sections
- `src/components/marketing/MarketingHeader.tsx` — wire up MobileMenu.tsx
- `src/components/marketing/MobileMenu.tsx` — complete as canonical mobile nav
- `src/components/marketing/MarketingFooter.tsx` — minor tweaks if needed (already mostly responsive)

**Files to add:**
- `src/components/marketing/FeatureCarousel.tsx` — new `'use client'` component for R8 swipeable carousel

**Dependencies to add:**
- `embla-carousel-react` — lightweight carousel (~3.5KB gzip)

**Styling approach** (per institutional learnings):
- Marketing pages use Figma-first hardcoded hex values (`bg-[#FF3C51]`, `text-[#12122E]`), NOT semantic tokens
- Font classes: `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body

### Implementation Phases

#### Phase 1: Foundation (Header, Menu, Parallax)

**Tasks:**
1. Install `embla-carousel-react`
2. Complete `MobileMenu.tsx`:
   - Fix typo line 84: "Corecase" → "Corecast"
   - Add missing nav items: Solutions dropdown (Media & Publishing, E-commerce & Retail, Corporate & Enterprise), About, Contact
   - Ensure body scroll lock, escape key handler, slide-in animation are working
   - Match Figma mobile menu if specified, otherwise match existing `MobileMenuFallback` content
3. Update `MarketingHeader.tsx`:
   - Replace inline `MobileMenuFallback` with `<MobileMenu />` import
   - Ensure sticky header works at `h-[79px]` on mobile (matches Figma)
4. Add `matchMedia` guard to parallax scroll handler in `page.tsx`:
   ```tsx
   // Inside useEffect, before setting up scroll listener
   const isDesktop = window.matchMedia('(min-width: 768px)').matches;
   if (!isDesktop) return; // skip parallax on mobile
   ```

**Success criteria:**
- [ ] Hamburger menu opens/closes with body scroll lock
- [ ] All nav items present and functional
- [ ] Parallax disabled on mobile
- [ ] Desktop header unchanged

#### Phase 2: Hero + Brands (R4, R5)

**Tasks:**
1. **Hero section** — Add responsive classes:
   - Mobile: full-width, `px-4`, centered text, `text-[48px]` Saira Bold headline, `text-[18px]` Montserrat subtitle, `gap-[32px]` between elements
   - Illustration: scale to viewport width, center horizontally, simplify layering (hide small decorative elements below `lg:`)
   - CTA button: `w-[240px]` centered
   - Tablet: interpolated sizing, 2-column hints where appropriate
   - Desktop: unchanged (existing hardcoded layout behind `lg:` prefixes)

2. **Brands marquee** (R5):
   - Mobile: horizontal scrolling strip using CSS `overflow-x: auto` with `scroll-snap-x` or Tailwind `ticker` animation, logos at `w-[150px] h-[62px]`, `opacity-40`
   - Heading: `text-[32px]` Saira Bold centered
   - Desktop: keep existing static layout behind `lg:` breakpoint

**Success criteria:**
- [ ] Hero text readable at 390px, image composition matches Figma
- [ ] Brand logos scroll horizontally on mobile
- [ ] Desktop layout unchanged

#### Phase 3: Problem Card + Platform Section (R6, R7)

**Tasks:**
1. **Problem statement card** (R6):
   - Mobile: single-column, text above image, `w-full` card with `rounded-[10px]`
   - Graduated text: scale fonts for mobile (35px → 47px Saira, graduated opacity in red tones, final line in navy `#4E5068`)
   - Platform preview image: masked, positioned at bottom of card
   - Desktop: unchanged behind `lg:`

2. **The A47 Platform section** (R7):
   - Mobile: stack cards vertically (`flex-col`), each full-width
   - Pill badge: `bg-[#EAEBF2] rounded-[20px] px-6 py-2` centered
   - Heading: `text-[48px]` Saira Bold centered
   - Feature cards: purple (`bg-[#F4EDFF]`) and pink (`bg-[#FFEEED]`), each with `h-[220px]` image area + title + subtitle, full-width, `rounded-[10px]`
   - Desktop: side-by-side behind `lg:`

**Success criteria:**
- [ ] Problem card text readable, graduated styling matches Figma
- [ ] Platform cards stack vertically on mobile
- [ ] Desktop layout unchanged

#### Phase 4: Feature Carousel (R8) — New Component

**Tasks:**
1. Create `src/components/marketing/FeatureCarousel.tsx`:
   ```tsx
   'use client'
   // Embla Carousel with:
   // - 3 cards (data from Figma design)
   // - Pagination dots (active: bg-[#FF9DA8] w-[30px], inactive: bg-white w-[10px])
   // - Touch swipe support
   // - One card visible at a time
   ```

2. Card data (from Figma node `2400:32258`):
   - Card 1: "Automate every format from a single source" / "A monitoring and generation engine that turns one source into seven content formats." / Button: "Explore Content & Video" / Image: content generation mockup
   - Card 2: (derive from Figma — likely brand voice card)
   - Card 3: (derive from Figma — likely distribution card)

3. Each card structure: white `rounded-[10px]` with `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]`, `px-8 py-12`, title (32px Saira Bold), description (16px Montserrat Medium), outline button (navy border), feature image (`bg-[#F8F3FF] rounded-[10px] h-[202px]`)

4. Integration in `page.tsx`:
   - Mobile/tablet: render `<FeatureCarousel />` inside the pink `bg-[#FFEEED]` section
   - Desktop (`lg:` and up): keep existing simple CTA layout
   - Use `hidden lg:block` / `block lg:hidden` pattern

**Success criteria:**
- [ ] Carousel swipes on touch devices
- [ ] Pagination dots update on swipe
- [ ] Desktop shows existing layout, not carousel

#### Phase 5: "One Input" Diagram + Stats (R9, R10)

**Tasks:**
1. **"One Input. Everything Else." section** (R9):
   - Mobile: replicate Figma mobile layout — heading + description at top, then the radial diagram at ~370px width
   - Diagram: use absolute positioning matching Figma mobile coordinates (the Figma design already provides mobile-specific positions for each icon bubble and connecting line)
   - Icon bubbles: white circles with shadows, icons inside, labels below/above
   - Connecting lines: use `<img>` tags for line SVGs, positioned per Figma
   - Input card: centered URL input mockup card
   - Yellow banner: `bg-[#FFF6AA]` full-width strip, `text-[24px]` Saira Bold
   - Desktop: unchanged behind `lg:`

2. **Stats section** (R10):
   - Mobile: `bg-[#E4F1F3]` with grid pattern background, white card overlay
   - Heading: `text-[48px]` Saira Bold with red accent, centered
   - Three stat cards stacked vertically: `bg-[#FAFAFC] rounded-[10px] px-6 py-4 w-[348px]` centered
   - AnimatedCounter reused for stat numbers (1,000+, 50,000+, 7)
   - "Visit Live Website" CTA: full-width red button
   - Top/bottom gradient fade overlays
   - Desktop: unchanged behind `lg:`

**Success criteria:**
- [ ] Diagram legible at 390px, icons and lines match Figma mobile layout
- [ ] Stats cards stack vertically, counters animate on scroll
- [ ] Desktop layout unchanged

#### Phase 6: Team, CTA, Footer (R11, R12, R13)

**Tasks:**
1. **"Built by a team that ships"** (R11):
   - Mobile: stack vertically — heading + description + "Meet the Team" link above, team photo below
   - Photo: full-width `rounded-[10px]`, `h-[350px]` with `object-cover`
   - Use responsive pattern similar to `FeatureRow` (stacks on mobile, side-by-side on desktop)
   - Desktop: unchanged behind `lg:`

2. **Purple CTA section** (R12):
   - Refactor to use `MarketingCTA` component (per R14), which already has responsive padding and font sizing
   - If `MarketingCTA` props don't cover the "Get Started" pill badge + white content card pattern, add the mobile layout inline with responsive classes
   - Mobile: `bg-[#D5BAFF]` with grid pattern, stacked content, wrapping headline
   - Desktop: unchanged

3. **Footer** (R13):
   - `MarketingFooter.tsx` is already mostly responsive (`flex-col` on mobile)
   - Verify against Figma: logo + tagline + social icons, email, Solutions/Company columns, copyright
   - Minor adjustments if spacing or font sizes don't match Figma

**Success criteria:**
- [ ] Team section stacks vertically on mobile
- [ ] CTA heading wraps properly, no horizontal overflow
- [ ] Footer matches Figma mobile layout
- [ ] Desktop layout unchanged for all three sections

#### Phase 7: Tablet Interpolation + Polish (R2)

**Tasks:**
1. Add `md:` breakpoint overrides across all sections:
   - Hero: slightly larger text than mobile, illustration starts to expand
   - Platform cards: 2-column grid (`md:grid-cols-2`)
   - Carousel: potentially show 2 cards instead of 1
   - Stats: 3-column grid (`md:grid-cols-3`)
   - Team: side-by-side at tablet width
   - Footer: 2-column layout for link columns

2. Test at key viewport widths: 390px, 430px, 768px, 900px, 1024px, 1280px
3. Verify no content overflow, no layout breaks at any width
4. Verify `MarketingHeader` dropdown behavior on tablet (touch vs hover)

**Success criteria:**
- [ ] Tablet provides a reasonable intermediate layout at 768–1024px
- [ ] No layout breaks between breakpoints
- [ ] Desktop layout identical to current at 1024px+

## System-Wide Impact

- **Interaction graph**: Changes are isolated to the `(marketing)` route group. No callbacks, middleware, or observers affected. The parallax `useEffect` is modified (disabled on mobile) but the hook itself remains the same.
- **Error propagation**: No API calls or data fetching. All content is static/hardcoded. No error states to handle beyond image loading.
- **State lifecycle risks**: None — no persistent state. Carousel state is local to the `FeatureCarousel` component.
- **API surface parity**: N/A — no API changes.
- **Integration test scenarios**: Visual regression testing at mobile/tablet/desktop breakpoints.

## Acceptance Criteria

### Functional Requirements

- [ ] Homepage at 390–430px viewport matches Figma mobile design (node `2400:32258`)
- [ ] All 9 homepage sections have proper mobile layouts
- [ ] Hamburger menu opens/closes with all nav items, body scroll locked
- [ ] Feature carousel is touch-swipeable with working pagination dots
- [ ] Brand logos scroll horizontally on mobile
- [ ] AnimatedCounter works on mobile (intersection observer)
- [ ] All CTA buttons link to correct destinations (`/contact` for "Get a Demo", external for "Visit Live Website")
- [ ] Tablet (768–1024px) provides interpolated layout
- [ ] Desktop (1024px+) layout is identical to current — zero regression

### Non-Functional Requirements

- [ ] Lighthouse mobile performance score does not decrease
- [ ] No horizontal scrollbar on any mobile viewport (320–768px)
- [ ] Parallax disabled on mobile for performance
- [ ] Embla Carousel adds <5KB to bundle
- [ ] Images use existing assets from `public/marketing/` — no new downloads needed

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| Embla Carousel bundle size | Already ~3.5KB gzip, well within budget |
| Hero illustration legibility at 390px | Use Figma mobile-specific composition, not scaled desktop |
| "One Input" diagram complexity | Follow Figma mobile layout exactly — it already provides mobile positions |
| Parallax jank on iOS Safari | Disable entirely below 768px |
| Flex layout blank column bug (learning #2) | Ensure mobile header is inside column-direction flex child, not a sibling |

## Sources & References

### Origin

- **Origin document:** [docs/brainstorms/2026-03-24-homepage-mobile-view-requirements.md](docs/brainstorms/2026-03-24-homepage-mobile-view-requirements.md) — Key decisions: mobile below 768px, tablet 768–1024px interpolated, functional swipeable carousel, reuse-first approach.

### Internal References

- Homepage: `src/app/(marketing)/page.tsx`
- Header: `src/components/marketing/MarketingHeader.tsx`
- Mobile menu: `src/components/marketing/MobileMenu.tsx`
- Footer: `src/components/marketing/MarketingFooter.tsx`
- FeatureRow pattern: `src/components/marketing/FeatureRow.tsx`
- MarketingCTA: `src/components/marketing/MarketingCTA.tsx`
- AnimatedCounter: `src/components/marketing/AnimatedCounter.tsx`
- Fonts: `src/app/fonts.ts`
- Tailwind config: `tailwind.config.ts`
- Assets: `public/marketing/`

### Institutional Learnings

- Figma-first styling: hardcoded hex, not semantic tokens (`docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md`)
- Flex layout blank column bug on mobile (`docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md`)
- Figma-to-code workflow: fixed widths → `w-full`, font naming conventions (`docs/solutions/architecture-decisions/figma-to-nextjs-marketing-pages-workflow.md`)
- Hero composition patterns: percentage-based positioning, SVG height bug (`docs/solutions/ui-bugs/figma-to-code-marketing-landing-page.md`)

### Figma

- Mobile design: `https://www.figma.com/design/bdERUSk6FpGnQTt8NZ4v1F/Media-Platorm--Rafia-Copy-?node-id=2400-32258`
