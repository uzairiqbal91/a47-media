---
date: 2026-03-24
topic: homepage-mobile-view
---

# Homepage Mobile View — Figma-Accurate Implementation

## Problem Frame

The homepage was redesigned for desktop but the mobile view doesn't match the Figma mobile design. Mobile visitors see a poorly adapted desktop layout instead of the purpose-built mobile experience designed in Figma.

## Requirements

- R1. **Mobile layout matches Figma exactly** — The homepage at viewport widths below `md:` (768px) must match the Figma mobile design (node `2400:32258`) in layout, spacing, typography, colors, and image placement.
- R2. **Tablet intermediate step** — Between `md:` (768px) and `lg:` (1024px), provide a tablet layout that interpolates between mobile and desktop using best judgment (e.g., 2-column where mobile is 1-column, scaled typography).
- R3. **Mobile header with hamburger menu** — Sticky header with A47 logo + hamburger icon, replacing the desktop navigation. Existing `MobileMenu.tsx` component should be reused/completed.
- R4. **Hero section** — Full-width hero with "The AI engine behind smarter enterprises" headline (48px Saira Bold), subtitle (18px Montserrat Medium), "Get a Demo" CTA button, and the layered illustration below (dashboard mockup + decorative elements). Illustration should be simplified/scaled for mobile viewport.
- R5. **Brands marquee** — "Brands that trust us" heading + horizontally scrolling logo strip at 40% opacity. Existing brand logos reused.
- R6. **Problem statement card** — White rounded card with "More channels. More formats. More markets. Same headcount. A47 closes the gap." text using graduated opacity/size in red → navy. Card has masked platform preview image at bottom.
- R7. **The A47 Platform section** — Pill badge "The A47 Platform" + heading + description + two stacked feature cards (purple "Corecast + Canvas" and pink "Imprint + Resonance") with images, each full-width.
- R8. **"Everything your content operation needs" section** — Pink background, heading with red accent, functional swipeable card carousel showing feature cards (one visible at a time) with pagination dots. Cards contain title, description, outline button, and feature image.
- R9. **"One input. Everything else" section** — Heading + description + radial content format diagram (Article input card in center, format icons — Video, Podcast, Articles, Newsletter, Carousel, Short Post, Long Post — radiating outward with connecting lines). Yellow banner "10x the output. A fraction of the team." at bottom.
- R10. **"Don't take our word for it" stats section** — Light teal background with grid pattern, white card overlay, heading with red accent, description, three stat cards (1,000+, 50,000+, 7), "Visit Live Website" CTA button. Top/bottom gradient fade overlays.
- R11. **"Built by a team that ships" section** — Heading + description + "Meet the Team" link + team photo in rounded card.
- R12. **"See A47 run your content operation" CTA section** — Purple background with grid pattern, "Get Started" pill, heading + description in white card, "Get a Demo" CTA button.
- R13. **Footer** — Gray background, A47 logo + tagline, social icons, email, Solutions/Company link columns, copyright line. Matches Figma footer layout.
- R14. **Reuse existing components** — Maximize reuse of `MarketingHeader`, `MarketingFooter`, `FeatureRow`, `MarketingCTA`, `AnimatedCounter`, and existing assets in `public/marketing/`.

## Scope Boundaries

- Desktop layout must not regress — all changes are additive responsive overrides
- No new pages or routes — only the homepage mobile/tablet responsive styles
- No new marketing copy — all text comes from the Figma design (which matches existing content)
- No backend changes
- Swipeable carousel can use a lightweight library (e.g., Embla Carousel) or CSS scroll-snap — no heavy dependencies

## Success Criteria

- Homepage on a 390-430px viewport visually matches the Figma mobile design
- Tablet (768-1024px) provides a reasonable intermediate layout
- Desktop (1024px+) is unchanged
- Carousel is touch-swipeable on mobile devices
- All existing images/assets are reused where they match the Figma
- Lighthouse mobile performance score does not decrease

## Key Decisions

- **Mobile breakpoint**: Below `md:` (768px) uses Figma mobile layout
- **Tablet breakpoint**: `md:` to `lg:` (768-1024px) uses interpolated layout
- **Carousel implementation**: Functional swipeable carousel (not static)
- **Reuse-first**: Adapt existing components rather than creating new mobile-specific ones

## Deferred to Planning

- [Affects R4][Needs research] Determine which hero illustration assets can be reused vs. need mobile-specific versions
- [Affects R8][Technical] Choose carousel implementation (Embla, CSS scroll-snap, or other)
- [Affects R9][Technical] Determine best approach for the radial content format diagram on mobile — may need simplified SVG or absolute-positioned layout

## Next Steps

→ `/ce:plan` for structured implementation planning
