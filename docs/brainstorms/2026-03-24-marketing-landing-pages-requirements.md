---
date: 2026-03-24
topic: marketing-landing-pages
---

# Marketing Landing Pages — Full Website Build

## Problem Frame

A47 Media needs a professional, pixel-perfect marketing website to present the platform to prospective enterprise clients. The current root page is a basic single-page landing that doesn't reflect the product's capabilities or brand. The Figma designs cover 14 designed pages + 2 compliance pages, forming a complete marketing site with product pages, solution verticals, company info, and a contact/booking flow.

## Requirements

- R1. Create a `(marketing)` route group with its own layout (shared header nav + footer), separate from the dashboard layout
- R2. Build 16 pages matching Figma designs pixel-perfectly (colors, typography, copy, layout, illustrations, spacing):

  | Page | URL |
  |------|-----|
  | Homepage | `/` |
  | Content & Video | `/platform/content-video` |
  | Corecast | `/platform/content-video/corecast` |
  | Canvas | `/platform/content-video/canvas` |
  | Social Branding | `/platform/social-branding` |
  | Imprint | `/platform/social-branding/imprint` |
  | Resonance | `/platform/social-branding/resonance` |
  | Media & Publishing | `/solutions/media-publishing` |
  | E-Commerce & Retail | `/solutions/ecommerce-retail` |
  | Corporate & Enterprise | `/solutions/corporate-enterprise` |
  | About Us | `/about` |
  | Contact Us | `/contact` |
  | Privacy Policy | `/privacy-policy` |
  | Terms of Service | `/terms-of-service` |

- R3. Sticky header nav with:
  - A47 Media logo (left)
  - Platform dropdown (hover/click) — shows Content & Video, Corecast, Canvas, Social Branding, Imprint, Resonance with descriptions and illustrations
  - Solutions dropdown (hover/click) — shows Media Publishing, E-commerce & Retail, Corporate & Enterprise with descriptions and illustrations
  - About link → `/about`
  - Contact link → `/contact`
  - Sign In button → `/auth/login`
- R4. Mobile responsive hamburger menu matching the Figma mobile menu drawer (full-screen, grouped by Platform sections, Sign In at bottom)
- R5. Homepage mobile layout matching the Figma mobile homepage design
- R6. Other inner pages: responsive using consistent patterns (stacked columns, adjusted typography) — no specific mobile Figma provided
- R7. Footer on all pages with:
  - A47 Media logo + tagline
  - Social icons: Instagram (`https://www.instagram.com/a47news.ai/`), LinkedIn (`https://www.linkedin.com/company/a47-news-network/`), WhatsApp (`https://wa.me/971568652225`)
  - Solutions links, Company links
  - Email: `info@a47media.com`
  - © 2026 A47 Media
- R8. Contact page embeds Cal.com widget: `https://cal.com/andreteow-a47/product-consultation`
- R9. All CTA buttons ("Get a Demo", "Get a Brand Audit", "Get an Enterprise Roadmap", "Get a Retail Roadmap", "Get a Publishing Audit", etc.) link to `/contact`
- R10. "Visit Live Website" button links to `https://a47news.ai/`
- R11. "Brands that trust us" logos exported from Figma and stored in `/public/marketing/`
- R12. All illustrations and images exported from Figma, stored in `/public/marketing/`
- R13. Privacy Policy and Terms of Service pages use consistent marketing layout with placeholder legal content
- R14. Fonts: Saira Semi Condensed (headings) + Montserrat (body) — already configured in the project design system

## Success Criteria

- All 16 pages render and are navigable
- Desktop layout matches Figma designs at 1571px viewport width
- Homepage mobile layout matches Figma mobile design
- All links, CTAs, and navigation work correctly
- Cal.com embed loads and is functional on contact page
- Nav dropdowns open/close properly on desktop; hamburger menu works on mobile
- No visual regressions to existing dashboard pages

## Scope Boundaries

- **In scope**: Static marketing pages, navigation, responsive layout, asset export, Cal.com embed
- **Out of scope**: Backend/API work, authentication changes, dashboard modifications, SEO/meta tags optimization, analytics integration, animations/transitions beyond what's shown in Figma, CMS integration
- **Privacy Policy / ToS**: Placeholder content only — real legal copy to be provided later

## Key Decisions

- **Route group `(marketing)`**: Keeps marketing layout cleanly separated from dashboard layout with no conditional logic
- **Figma is the sole design source of truth**: Marketing pages ignore the existing design system (no semantic tokens, no shadcn visual styling). Use Figma's exact hex values via Tailwind arbitrary values. shadcn primitives used only for behavior (Sheet, NavigationMenu). After marketing pages are complete, a new platform design system will be developed from the Figma files.
- **Asset storage**: All Figma illustrations/images exported and stored in `/public/marketing/` for pixel-perfect match
- **Cal.com over Calendly**: Contact page uses Cal.com embed per user preference
- **Mobile strategy**: Pixel-perfect for homepage (has Figma), responsive patterns for inner pages (no Figma)

## Dependencies / Assumptions

- Figma asset URLs from MCP are temporary (7 days) — assets must be downloaded and stored locally during implementation
- Cal.com embed works via standard iframe/script embed
- Existing Tailwind CSS + shadcn/ui setup in the project is sufficient — no new UI library needed
- Saira Semi Condensed and Montserrat fonts are already configured

## Outstanding Questions

### Deferred to Planning
- [Affects R12][Technical] Determine the best approach for exporting and organizing ~40+ image assets from Figma (SVG vs PNG, naming conventions, folder structure)
- [Affects R3][Technical] Decide whether nav dropdowns should be hover-triggered (desktop) with click fallback, or click-only
- [Affects R5][Technical] Determine breakpoint strategy for mobile/tablet/desktop transitions
- [Affects R13][Needs research] Find appropriate placeholder legal content structure for Privacy Policy and Terms of Service

## Next Steps

→ `/ce:plan` for structured implementation planning
