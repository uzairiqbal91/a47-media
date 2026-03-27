---
date: 2026-03-25
topic: marketing-pages-mobile-responsive
---

# Marketing Pages — Mobile-First Responsive Overhaul

## Problem Frame

All 15 marketing pages were built from fixed-width Figma designs and rely heavily on hardcoded pixel values (`px-[100px]`, `w-[721px]`, `h-[412px]`, etc.). They look acceptable at the exact Figma canvas width but break or degrade on mobile devices, tablets, narrow laptops, and non-standard aspect ratios (e.g., 4:3 projectors). Issues include text overflow, images not scaling, layouts not stacking properly, inadequate touch targets, and inconsistent spacing.

## Requirements

### Foundation (apply globally)

- R1. **Max-width container**: All page sections must use a shared max-width container (e.g., `max-w-7xl mx-auto`) so content centers on wide screens instead of stretching edge-to-edge
- R2. **Fluid horizontal padding**: Replace `px-[100px]` with fluid padding that scales from `px-5` (mobile) through `sm:px-8` / `md:px-12` / `lg:px-24` (desktop) — no fixed pixel padding
- R3. **Responsive typography scale**: Replace hardcoded `text-[64px]`, `text-[48px]` font sizes with a fluid scale using Tailwind breakpoints (e.g., `text-3xl md:text-4xl lg:text-5xl xl:text-6xl`)
- R4. **Fluid image containers**: Replace fixed `w-[721px]`, `h-[412px]` image dimensions with relative sizing (`w-full`, `max-w-*`, aspect-ratio) so images scale with viewport
- R5. **Mobile-first stacking**: All side-by-side layouts (`flex-row`) must stack vertically on mobile (`flex-col`) with appropriate breakpoint to go horizontal (typically `md:` or `lg:`)
- R6. **Touch targets**: All interactive elements (buttons, links, nav items) must meet 44x44px minimum touch target on mobile

### Page Content

- R7. **Home page**: Full responsive treatment — hero, feature sections, carousel, stats, CTA. This is the first page to be completed; patterns established here are propagated to all other pages
- R8. **Platform pages** (4 pages): Apply foundation patterns — hero sections, feature rows, detail sections
- R9. **Solutions pages** (3 pages): Apply foundation patterns — hero sections, industry-specific content blocks
- R10. **About page**: Responsive team section, company info, images
- R11. **Contact page**: Responsive layout around CalEmbed component
- R12. **Legal pages** (privacy, terms): Ensure text content is readable on mobile (max line width, appropriate margins)

### Navigation (minor polish)

- R13. **Header logo**: Ensure logo + "Media" wordmark don't get squeezed on screens below 375px
- R14. **Mobile menu touch targets**: Verify all menu items meet 44px minimum tap height
- R15. **Desktop dropdowns**: Ensure dropdown panels don't overflow viewport on narrower desktop screens (1024-1200px)

### Footer

- R16. **Footer responsive**: 3-column layout must stack to single column on mobile with appropriate spacing

### Quality Verification

- R17. **Impeccable adapt pass**: Run `/impeccable:adapt` on each page after responsive changes to catch remaining breakpoint issues
- R18. **Impeccable audit pass**: Run `/impeccable:audit` on completed pages for accessibility (a11y) and performance checks

## Success Criteria

- All marketing pages render correctly and look intentional on viewports from 320px to 2560px wide
- No horizontal scrollbar on any page at any viewport width
- All text is readable without zooming on mobile (minimum 14px body, 24px headings)
- All interactive elements have adequate touch targets on mobile
- Home page is the reference implementation — all other pages follow its patterns
- Design intent (colors, typography choices, imagery, visual hierarchy) is preserved
- Pages pass Impeccable adapt and audit checks

## Scope Boundaries

- **In scope**: All 15 marketing pages + header/footer + mobile menu polish
- **Not in scope**: Dashboard/app pages, auth pages, marketing page content changes, new components or sections, SEO changes, performance optimization beyond responsive images
- **Not in scope**: Redesigning the mobile menu UX — it works, just needs touch target polish
- **Not in scope**: Dark mode or theme changes

## Key Decisions

- **Fluid over pixel-perfect**: Desktop may look slightly different from Figma (centered max-width containers, breathing room on wide screens) — this is acceptable as long as design intent is preserved
- **Mobile-first priority**: Optimize for 320-767px first, then ensure desktop doesn't break on varying widths
- **Home page as template**: Establish all responsive patterns on the home page, then propagate to remaining pages for consistency
- **Existing Tailwind breakpoints**: Use standard Tailwind breakpoints (`sm:640`, `md:768`, `lg:1024`, `xl:1280`, `2xl:1536`) rather than custom ones
- **Impeccable for verification**: Use the Impeccable plugin (`/impeccable:adapt`, `/impeccable:audit`) to verify each page after changes

## Outstanding Questions

### Deferred to Planning
- [Affects R1][Technical] Should the max-width container be a shared component or just a consistent Tailwind class pattern applied inline?
- [Affects R3][Needs research] What specific Tailwind type scale maps best to the current Figma heading sizes while remaining readable on mobile?
- [Affects R7][Technical] Does the home page parallax effect need adjustment for mobile, or is the existing `hidden lg:block` approach sufficient?
- [Affects R4][Technical] Should images use `next/image` with responsive `sizes` prop, or is CSS-only scaling sufficient given they're already `<img>` tags?

## Next Steps

→ `/ce:plan` for structured implementation planning
