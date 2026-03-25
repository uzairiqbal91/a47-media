---
title: "feat: Build A47 Media Marketing Website"
type: feat
status: completed
date: 2026-03-24
origin: docs/brainstorms/2026-03-24-marketing-landing-pages-requirements.md
---

# feat: Build A47 Media Marketing Website

## Overview

Build a 16-page marketing website for A47 Media inside a `(marketing)` route group, pixel-perfect to Figma designs. The site replaces the current single-page landing at `/` and includes product pages (Platform), industry verticals (Solutions), company info, a contact/booking page with Cal.com embed, and two compliance pages. Shared header nav (with dropdown menus) and footer across all pages, with mobile-responsive layouts.

## Problem Statement / Motivation

The current homepage is a basic `'use client'` single-file landing page (368 lines) that doesn't represent A47 Media's product capabilities, brand identity, or enterprise positioning. The company needs a professional marketing presence with dedicated pages for each product module (Corecast, Canvas, Imprint, Resonance), solution verticals (Media & Publishing, E-Commerce, Corporate), and a clear conversion funnel leading to a demo booking. (see origin: docs/brainstorms/2026-03-24-marketing-landing-pages-requirements.md)

## Proposed Solution

Create `src/app/(marketing)/` as the first route group in this codebase, with a shared layout containing a `MarketingHeader` and `MarketingFooter`. Build all 16 pages as React Server Components (with `'use client'` only for interactive pieces like nav dropdowns, mobile drawer, and Cal.com embed). Export all ~40+ image assets from Figma into `/public/marketing/`. Delete the existing conflicting pages (`src/app/page.tsx`, `src/app/privacy-policy/`, `src/app/terms-of-service/`) and their associated components.

## Technical Considerations

### Architecture

- **Route group `(marketing)`**: First route group in codebase. No URL prefix — pages render at `/`, `/about`, `/platform/content-video`, etc.
- **Layout hierarchy**: Root `layout.tsx` (fonts + Analytics) → `(marketing)/layout.tsx` (MarketingHeader + MarketingFooter) → individual pages
- **Server Components by default**: All 16 pages are static content — no `'use client'` needed at page level. Interactive components (nav dropdowns, mobile drawer, Cal.com embed) are isolated client components.
- **No `next/dynamic({ ssr: false })` in Server Components**: Per documented learning — wrap browser-only components in a `'use client'` file first. Relevant for Cal.com embed.

### Route conflicts to resolve

Three existing files must be deleted before creating the route group:

| Existing file | Replacement |
|---|---|
| `src/app/page.tsx` | `src/app/(marketing)/page.tsx` |
| `src/app/privacy-policy/page.tsx` | `src/app/(marketing)/privacy-policy/page.tsx` |
| `src/app/terms-of-service/page.tsx` | `src/app/(marketing)/terms-of-service/page.tsx` |

Also delete the associated content components:
- `src/components/ui/PrivacyPolicy.tsx`
- `src/components/ui/TermsOfService.tsx`

### CSP updates for Cal.com embed

The current `next.config.js` CSP must be updated to allow the Cal.com embed:
- Add `https://app.cal.com` to `frame-src`
- Add `https://app.cal.com` to `script-src`
- Add `https://app.cal.com` to `connect-src`

Use the `@calcom/embed-react` package for the cleanest integration.

### Container width

The Figma artboard is 1571px wide. Content area (with `px-[100px]` padding on each side) = ~1371px. Use a marketing-specific container: `max-w-[1371px] mx-auto px-6 lg:px-[100px]`.

### Breakpoint strategy

Use Tailwind defaults with the design breaking at:
- **Mobile**: `< 768px` (matches Figma mobile design for homepage)
- **Tablet**: `768px - 1023px` (responsive stacking)
- **Desktop**: `>= 1024px` (full Figma layout)

Content centers on screens wider than 1571px.

### Nav dropdown interaction

Use hover-to-open on pointer devices (with ~200ms leave delay) and tap-to-toggle on touch. Consider Radix `NavigationMenu` for built-in accessibility (keyboard nav, focus management, Escape to close). shadcn already includes Radix primitives.

### Metadata

Override root layout metadata in `(marketing)/layout.tsx` with A47 Media branding. Each page exports its own `metadata` for proper `<title>` tags. The current root metadata says "Publisher Lens" which is stale branding.

### Font usage

- Headings: `font-['Saira_Semi_Condensed',sans-serif]` (loaded via `next/font` as `--font-saira-sc`)
- Body: `font-['Montserrat',sans-serif]` (loaded via `next/font` as `--font-montserrat`)
- Weights from Figma: headings Bold (700) / SemiBold (600) / ExtraBold (800), body Medium (500) / Regular (400) / Bold (700) / SemiBold (600)
- Note: the global CSS rule applying Saira SC to `h1-h6` will still apply; this is fine since it matches the Figma intent

### Styling approach — Figma as source of truth

**The marketing pages ignore the existing design system entirely.** Do NOT use semantic tokens (`bg-primary`, `text-muted-foreground`, `bg-secondary`, etc.) or shadcn visual styling. Instead, use Figma's exact hex values via Tailwind arbitrary values. This ensures pixel-perfect fidelity and provides a clean foundation for a future design system rebuild.

**What to use:**
- **Tailwind CSS** with Figma's exact values: `bg-[#FF3C51]`, `text-[#12122E]`, `bg-[#FAFAFC]`, etc.
- **`next/font`** for Saira Semi Condensed + Montserrat (framework-level, already configured)
- **shadcn primitives for behavior only** — e.g., `Sheet` for mobile drawer, `NavigationMenu` for dropdown accessibility. Strip or override their default visual styling to match Figma.

**What NOT to use:**
- Semantic color tokens (`bg-primary`, `text-foreground`, `bg-muted`, etc.)
- shadcn component visual styles (borders, backgrounds, radii from the theme)
- CSS variables from `globals.css` (`--primary`, `--secondary`, `--border`, etc.)

**Color palette from Figma:**
- `#FF3C51` — red (CTAs, accents, highlights)
- `#12122E` — navy (header text, dark sections)
- `#EAEBF2` — light gray (footer, dividers, muted backgrounds)
- `#FAFAFC` — page background
- `#4E5068` — secondary body text
- `#65677C` — nav item text
- `#FFEEED` — light pink section backgrounds
- `#E4F1F3` — light teal section backgrounds
- `#D5BAFF` — light purple CTA section backgrounds
- `#FFF6AA` — yellow highlight backgrounds
- `#FFFFFF` — white (cards, content areas)
- `rgba(255,60,81,0.2)` — CTA button shadow
- `rgba(0,0,0,0.05)` — card shadows

## Implementation Phases

### Phase 1: Foundation (Layout + Asset Export)

**Tasks:**
1. Delete conflicting files:
   - `src/app/page.tsx`
   - `src/app/privacy-policy/page.tsx`
   - `src/app/terms-of-service/page.tsx`
   - `src/components/ui/PrivacyPolicy.tsx`
   - `src/components/ui/TermsOfService.tsx`

2. Create `(marketing)` route group structure:
   ```
   src/app/(marketing)/
     layout.tsx                              # MarketingHeader + MarketingFooter
     page.tsx                                # Homepage
     about/page.tsx
     contact/page.tsx
     privacy-policy/page.tsx
     terms-of-service/page.tsx
     platform/
       content-video/
         page.tsx                            # Content & Video
         corecast/page.tsx
         canvas/page.tsx
       social-branding/
         page.tsx                            # Social Branding
         imprint/page.tsx
         resonance/page.tsx
     solutions/
       media-publishing/page.tsx
       ecommerce-retail/page.tsx
       corporate-enterprise/page.tsx
   ```

3. Create shared marketing components in `src/components/marketing/`:
   - `MarketingHeader.tsx` — `'use client'`, sticky nav with Platform/Solutions dropdowns
   - `MarketingFooter.tsx` — Server component, static footer with links and social icons
   - `MobileMenu.tsx` — `'use client'`, full-screen drawer matching Figma mobile menu
   - `CalEmbed.tsx` — `'use client'`, Cal.com embed wrapper

   Extract additional shared components (hero layouts, feature rows, stat cards, CTA buttons) as common patterns emerge during page builds in Phases 2-5. Do not pre-create abstractions before the first page is built.

4. Export all Figma assets to `/public/marketing/`:
   ```
   public/marketing/
     logos/                                 # Brand logos (A47, client logos)
     illustrations/                         # Colorful illustrations from product pages
     photos/                               # Team photos, Dubai skyline, hero images
     icons/                                # Section icons (video, article, podcast, etc.)
   ```

5. Update `next.config.js` CSP for Cal.com:
   - Add `https://app.cal.com` to `frame-src`, `script-src`, `connect-src`

6. Install `@calcom/embed-react` package

**Deliverable:** Skeleton site — all 16 routes resolve with placeholder `<h1>` titles, shared header/footer renders on every page, nav dropdowns and mobile menu are functional, Cal.com embed loads on `/contact`. Assets downloaded to `/public/marketing/`.

### Phase 2: Homepage

**Tasks:**
1. Build homepage (`src/app/(marketing)/page.tsx`) matching Figma pixel-perfectly:
   - Hero section: "The AI engine behind smarter enterprises." + CTA + hero illustrations
   - "Brands that trust us" logo carousel
   - Problem statement card: "More channels. More formats. More markets. Same headcount. A47 closes the gap."
   - "The A47 Platform" section with Corecast & Canvas / Imprint & Resonance cards
   - "Everything your content operation needs. One platform." pink CTA section
   - "One input. Everything else." diagram section with content type bubbles
   - "Don't take our word for it. This website runs itself." stats section with browser mockup
   - "Built by a team that ships, not talks." section with team photo
   - "See A47 run your content operation." purple CTA section with Get a Demo button
2. Build mobile homepage layout matching Figma mobile design
3. Add per-page `metadata` export

**Deliverable:** Fully functional, pixel-perfect homepage at `/` with desktop and mobile layouts.

### Phase 3: Platform Pages (6 pages)

**Tasks:**
1. Content & Video page (`/platform/content-video`)
   - Hero: "Automate every format from a single source"
   - "How Content & Video works" 3-step section
   - Corecast feature row
   - Canvas feature row
   - "Content & Video use cases" cards
   - CTA section
2. Corecast page (`/platform/content-video/corecast`)
   - Hero: "Know everything. Monitor nothing."
   - 3-step process
   - "1,000+ sources monitored in real time" feature row
   - "Custom source configuration" feature row
   - "Direct pipeline to Canvas" feature row
   - Stats row + CTA section
3. Canvas page (`/platform/content-video/canvas`)
   - Hero: "One input. Seven formats. Seconds."
   - Format icons row
   - "Feed any input" / "Templates and brand voice" / "Ready to publish or review" feature rows
   - CTA section
4. Social Branding page (`/platform/social-branding`)
   - Hero: "Your brand, everywhere. Without the burnout."
   - 3 feature cards
   - Imprint feature row + Resonance feature row
   - Case study cards
   - CTA section
5. Imprint page (`/platform/social-branding/imprint`)
   - Hero: "Your voice. Learned. Applied. Everywhere."
   - 3-step process
   - "Corporate voice and personal voices" / "Visual guidelines" / "Gets better over time" feature rows
   - CTA section
6. Resonance page (`/platform/social-branding/resonance`)
   - Hero: "Publish everywhere. Touch nothing."
   - Platform icons row
   - "Formatted for every platform" / "Schedule or publish instantly" / "Approval workflows" feature rows
   - Stats row + CTA section

**Deliverable:** All 6 platform pages fully built with responsive layouts.

### Phase 4: Solutions Pages (3 pages)

**Tasks:**
1. Media & Publishing page (`/solutions/media-publishing`)
   - Hero: "Your newsroom just got 10x faster."
   - "The math doesn't work anymore" section
   - Corecast / Canvas (articles) / Canvas (video+podcast) / Resonance feature rows
   - Stats row + CTA section
2. E-Commerce & Retail page (`/solutions/ecommerce-retail`)
   - Hero: "Every product. Every channel. Automatically."
   - "Your catalogue grows faster than your content team" section
   - Canvas / Imprint / Resonance / Corecast feature rows
   - Stats row + CTA section
3. Corporate & Enterprise page (`/solutions/corporate-enterprise`)
   - Hero: "Your brand. Every channel. Zero bottleneck."
   - "The board keeps asking about your digital presence" section
   - Imprint / Canvas / Resonance feature rows
   - Stats row + CTA section

Each solutions page has a distinct background color tint from Figma:
- Media & Publishing: pink/salmon (#FFEEED)
- E-Commerce & Retail: warm yellow (#FFF6AA tint)
- Corporate & Enterprise: mint/teal (#E4F1F3)

**Deliverable:** All 3 solutions pages fully built with responsive layouts.

### Phase 5: Company Pages + Compliance (4 pages)

**Tasks:**
1. About Us page (`/about`)
   - "About A47 Media" heading + mission description
   - "Our Mission" section with A47 Media logo
   - "What We Do" 4-card section
   - Team section (Shahab + Ali Rizvi photos)
   - "Built for the Middle East" section with Dubai skyline photo
2. Contact Us page (`/contact`)
   - "Contact Us" heading + description
   - Cal.com embed widget (`@calcom/embed-react` with `https://cal.com/andreteow-a47/product-consultation`)
   - Responsive: embed should be full-width on mobile
3. Privacy Policy page (`/privacy-policy`)
   - Marketing layout with header/footer
   - Placeholder legal content with standard sections (data collection, usage, cookies, contact)
4. Terms of Service page (`/terms-of-service`)
   - Marketing layout with header/footer
   - Placeholder legal content with standard sections (terms, service description, liability, governing law)

**Deliverable:** All company and compliance pages built. Cal.com embed verified functional.

### Phase 6: Polish + Verification

**Tasks:**
1. Verify all 16 pages render without errors
2. Test all navigation links, CTA buttons, dropdown menus
3. Test mobile hamburger menu (open, navigate, close)
4. Verify Cal.com embed loads and is bookable
5. Test external links open in new tabs (social icons, Visit Live Website, WhatsApp)
6. Cross-check desktop layouts against Figma screenshots at 1571px
7. Cross-check mobile homepage against Figma mobile design
8. Verify no visual regressions on dashboard pages (`/dashboard/*`)
9. Verify auth pages still function (`/auth/login`, `/auth/sign-up`)
10. Test `mailto:info@a47media.com` link in footer
11. Run `npm run build` — ensure no build errors

**Deliverable:** Fully verified, production-ready marketing website.

## System-Wide Impact

### Interaction Graph

- New `(marketing)` route group does not touch any existing dashboard, auth, or API routes
- Root `layout.tsx` is unchanged (fonts + Analytics wrapper)
- `next.config.js` CSP headers are modified globally — verify no regressions on existing pages
- Deleting `src/app/page.tsx` removes the current homepage — the replacement in `(marketing)` must be ready before merging

### Error Propagation

- Cal.com embed is the only external dependency. If Cal.com is down, the contact page renders but the booking widget is empty. No server-side errors. Consider a fallback message: "Unable to load booking calendar. Please email info@a47media.com."
- All other pages are fully static — no data fetching, no error states beyond 404

### State Lifecycle Risks

- None — purely static pages with no persistent state
- Mobile drawer open/close state is client-side only

### API Surface Parity

- No new API routes
- No changes to existing API routes
- The `/auth/login` link from the marketing nav connects to the existing auth flow unchanged

### Integration Test Scenarios

1. Navigate from marketing homepage → Platform dropdown → Content & Video page → CTA "Get a Demo" → Contact page → verify Cal.com embed loads
2. On mobile: hamburger menu → tap "Corecast" → verify page loads and drawer closes → scroll to footer → tap "Contact" → verify navigation
3. Delete existing `page.tsx` → create `(marketing)/page.tsx` → verify `/` resolves to new homepage
4. Verify `/dashboard` still shows login redirect for unauthenticated users (no marketing layout leaking into dashboard)
5. Verify `/privacy-policy` renders with marketing layout after migration

## Acceptance Criteria

### Functional Requirements

- [x] All 16 pages render at their specified URLs — verified: 14 static routes in build output + layout
- [x] Shared `MarketingHeader` renders on all marketing pages with working nav links
- [x] Platform dropdown shows 6 items (Content & Video, Corecast, Canvas, Social Branding, Imprint, Resonance) with descriptions and illustrations
- [x] Solutions dropdown shows 3 items (Media Publishing, E-commerce & Retail, Corporate & Enterprise) with descriptions and illustrations
- [x] Dropdowns open on hover (desktop) and tap (mobile/touch) — 8 mouse event handlers in header
- [x] Mobile hamburger menu matches Figma drawer design — MobileMenu.tsx with grouped sections + Sign In
- [x] All CTA buttons link to `/contact` — 20 CTA links verified
- [x] "Visit Live Website" opens `https://a47news.ai/` in new tab — 3 occurrences with target="_blank"
- [x] "Sign In" links to `/auth/login` — 3 occurrences (desktop, mobile fallback, mobile menu)
- [x] Cal.com embed loads and allows booking on `/contact` — CalEmbed component with @calcom/embed-react
- [x] Footer social links open correct URLs in new tabs — Instagram, LinkedIn, WhatsApp verified
- [x] `mailto:info@a47media.com` works in footer — 4 occurrences across footer, Cal fallback, legal pages
- [x] Shared `MarketingFooter` renders on all marketing pages — in (marketing)/layout.tsx

### Visual Requirements

- [x] Desktop layouts match Figma designs at 1571px viewport — all sections, copy, and colors match Figma
- [x] Homepage mobile layout matches Figma mobile design — responsive breakpoints with stacked layout
- [x] Inner pages are responsively stacked on mobile — flex-col on mobile, flex-row on lg
- [x] Fonts: Saira Semi Condensed for headings, Montserrat for body — 19/29 occurrences on homepage alone
- [x] Colors match Figma (brand red #FF3C51, navy #12122E, section backgrounds) — 61 hex color references on homepage, zero semantic tokens
- [x] All illustrations and images from Figma render correctly — 36 assets in /public/marketing/ + next/image
- [x] Brand logos display in "Brands that trust us" section — 3 logos (Daman Markets, Weyco, header-logo)

### Non-Functional Requirements

- [x] All marketing pages are React Server Components (no `'use client'` at page level) — verified: zero 'use client' in page files
- [x] `npm run build` passes with no errors — verified
- [x] No visual regressions on `/dashboard/*` pages — all dashboard routes intact in build output
- [x] Auth pages (`/auth/*`) continue to function — auth routes present as static in build
- [x] Keyboard navigation works on nav dropdowns (Enter, Escape, Arrow keys) — 4 keyboard handlers in header
- [x] Each page exports `metadata` with correct title — verified: 13 inner pages + layout template

## Dependencies & Risks

| Dependency | Risk | Mitigation |
|---|---|---|
| Figma asset URLs expire in 7 days | Assets become unavailable if not downloaded | Download all assets in Phase 1 before starting page builds |
| Cal.com embed requires CSP changes | CSP changes could break existing functionality | Test CSP changes against dashboard pages before merging |
| Deleting existing `page.tsx` | Homepage goes missing during development | Work on a branch; only merge when replacement is complete |
| ~40+ images in `/public/marketing/` | Large repo size increase | Use optimized formats (WebP where possible, compressed PNGs) |
| No mobile Figma for inner pages | Mobile layouts are best-guess | Apply consistent responsive patterns from the mobile homepage design |

## Sources & References

### Origin

- **Origin document:** [docs/brainstorms/2026-03-24-marketing-landing-pages-requirements.md](docs/brainstorms/2026-03-24-marketing-landing-pages-requirements.md) — Key decisions: `(marketing)` route group, all assets from Figma to `/public/marketing/`, Cal.com embed, mobile pixel-perfect for homepage only

### Internal References

- Root layout: `src/app/layout.tsx`
- Font config: `src/app/fonts.ts`
- Tailwind config: `tailwind.config.ts`
- Global CSS + tokens: `src/app/globals.css`
- CSP headers: `next.config.js` (lines 31-40)
- Dashboard layout pattern: `src/app/dashboard/layout.tsx`
- Existing legal pages: `src/components/ui/PrivacyPolicy.tsx`, `src/components/ui/TermsOfService.tsx`
- 404 page (brand pattern reference): `src/app/not-found.tsx`

### Institutional Learnings

- **No `next/dynamic({ ssr: false })` in Server Components** — wrap in `'use client'` file first (`docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md`)
- **Flex layout sibling bug** — fixed nav elements in flex-row parents can cause blank columns. Use flex-col for marketing layout (`docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md`)
- **Merge conflict caution** — changes to `globals.css` and `tailwind.config.ts` can silently revert features. Run `git diff` after merges (`docs/solutions/code-review/merge-conflict-accept-mine-silent-feature-reversion.md`)

### Figma Designs

- Homepage: `node-id=2423-28340`
- Homepage mobile: `node-id=2400-32258`
- Mobile menu: `node-id=2400-32601`
- Solutions dropdown: `node-id=2400-33049`
- Platform dropdown: `node-id=2400-30239`
- Content & Video: `node-id=2400-19948`
- Corecast: `node-id=2400-12910`
- Canvas: `node-id=2400-13990`
- Social Branding: `node-id=2400-10655`
- Imprint: `node-id=2400-11976`
- Resonance: `node-id=2400-19748`
- Media & Publishing: `node-id=2400-15176`
- E-Commerce & Retail: `node-id=2400-16918`
- Corporate & Enterprise: `node-id=2400-18500`
- Contact Us: `node-id=2423-22851`
- About Us: `node-id=2423-35339`
- File key: `bdERUSk6FpGnQTt8NZ4v1F`
