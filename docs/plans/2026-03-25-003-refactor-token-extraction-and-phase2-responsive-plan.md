---
title: "refactor: Minimal token extraction + Phase 2 responsive overhaul"
type: refactor
status: active
date: 2026-03-25
origin: docs/plans/2026-03-25-002-refactor-marketing-pages-mobile-responsive-plan.md
---

# Minimal Token Extraction + Phase 2 Responsive Overhaul

## Overview

Two sequential workstreams: (1) Map the 8 most-used marketing hex colors to semantic Tailwind classes and apply to the home page as reference. (2) Propagate responsive patterns + tokens to the remaining 13 marketing pages in one pass per page.

## Problem Frame

The Phase 1 audit scored Theming at 1/4 — 50+ hardcoded hex values with zero semantic token usage on marketing pages. The original Figma-first build doc said "NEVER use semantic tokens on marketing pages," but that decision predates the responsive overhaul. Without tokens, every future color change requires find-and-replace across 14 files. Phase 2 responsive work is pending on 13 pages. Doing both in a single pass avoids touching each page twice.

## Requirements Trace

- R1. Map the 8 most-used marketing hex colors to Tailwind classes that reference CSS variables
- R2. Apply token classes to the home page as the reference implementation
- R3. Propagate responsive patterns (see origin plan Units 4-7) to all 13 remaining pages
- R4. Apply semantic token classes to all 13 pages during the responsive pass
- R5. Maintain visual parity — the pages must look identical after token swap
- R6. Full-site verification at 320px, 768px, 1024px, 1440px, 2560px
- R7. Accessibility: verify focus-visible rings, prefers-reduced-motion, and focus trap on all new/modified pages (carried from origin plan R19)

## Scope Boundaries

- **In scope**: Token mapping for the 8 core marketing colors, home page token application, Phase 2 responsive + token pass on 13 pages, full-site verification
- **Not in scope**: Dark mode, full design system extraction, dashboard pages, new components, `next/image` migration, page-specific accent colors (e.g., `#F4EDFF` purple bg, `#FFEEED` pink bg, `#E4F1F3` teal bg — these are section-specific and don't warrant tokens)

## Context & Research

### Token Mapping — Current State

CSS variables already exist in `globals.css` and `tailwind.config.ts`:

| Hex | Occurrences (home page) | Existing CSS Variable | Existing Tailwind Class | Proposed Usage |
|-----|------------------------|----------------------|------------------------|----------------|
| `#FF3C51` | 17 | `--primary` (353 100% 62%) | `bg-primary`, `text-primary` | All red buttons, red accent text |
| `#12122E` | 7 | `--secondary` (240 44% 13%) | `bg-secondary`, `text-secondary` | Navy text, navy backgrounds |
| `#FAFAFC` | 5 | `--background` (210 20% 98%) | `bg-background` | Page background |
| `#EAEBF2` | 5 | `--muted` (240 6% 93%) | `bg-muted` | Section backgrounds (hero, footer) |
| `#F5F6FC` | 11 | `--input-background` (240 5% 95%) | `bg-input-background` (needs adding) | Input fields, light cards |
| `#4E5068` | 4 | `--muted-foreground` (240 5% 47%) | `text-muted-foreground` | Secondary body text |
| `#DADBE5` | 7 | None | Needs new `--marketing-border` | SVG lines, dividers |
| `#7D7F91` | 3 | None | Needs new `--marketing-muted` | Placeholder text, tertiary text |

### What Needs Adding to Config

Only 2 new variables needed (the other 6 already have matching tokens):

1. `--marketing-border` for `#DADBE5` — used in SVG connector lines and dividers
2. `--marketing-muted` for `#7D7F91` — used in placeholder text and tertiary labels

These can be added as marketing-specific CSS variables in `globals.css` and extended in `tailwind.config.ts`.

### HSL Accuracy Check

Before applying tokens, verify that the existing HSL values produce visually identical colors to the original hex values. The critical ones:
- `--muted: 240 6% 93%` should equal `#EAEBF2` — close but may be slightly off (EAEBF2 is HSL 229 14% 93%)
- `--background: 210 20% 98%` should equal `#FAFAFC` — close but FAFAFC is HSL 240 20% 98%

If any mismatch is visible, adjust the HSL values in `globals.css` to match the exact Figma hex. Visual parity (R5) takes priority.

### Phase 2 File Inventory (from research)

| Batch | Files | Lines | `px-[100px]` | `max-w-[1571px]` | `px-[80px]` |
|-------|-------|-------|-------------|-----------------|------------|
| Platform (6) | 6 pages | 940 | 13 | 19 | 3 |
| Solutions (3) | 3 pages | 846 | 1 | 0 | 6 |
| Other (4) | 4 pages | 448 | 0 | 0 | 0 |
| **Total** | **13** | **2,234** | **14** | **19** | **9** |

### Responsive Patterns Reference

All 7 patterns documented in `docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md`:
1. Fluid padding: `px-5 sm:px-8 md:px-12 lg:px-24`
2. Tiered max-width: `max-w-screen-2xl` / `max-w-7xl` / `max-w-6xl`
3. Responsive typography: `text-3xl md:text-4xl lg:text-5xl xl:text-6xl`
4. CTA buttons: `w-full sm:w-auto px-8 md:px-12 lg:px-16`
5. JS scaling for fixed compositions
6. Server Component extraction
7. Accessibility baseline

### Institutional Learnings

- **Origin plan Units 4-7**: Detailed approach per page batch (see origin doc)
- **Solutions pages are highest risk**: Media-publishing has 5+ absolute-positioned hero layers, problem statement needs structural rework from absolute to relative positioning
- **Platform pages are straightforward**: Nearly identical structure, mostly substitution-based

## Key Technical Decisions

- **Override "never use semantic tokens" rule**: The original Figma-first doc prohibited semantic tokens on marketing pages. This was appropriate during initial build (matching Figma exactly) but creates maintenance debt. The responsive overhaul already changed the pixel values — switching to tokens at the same time is the right moment.
- **Only tokenize the 8 most-used colors**: Page-specific accent backgrounds (`#F4EDFF`, `#FFEEED`, `#E4F1F3`, `#D5BAFF`, `#FFF6AA`) remain as inline hex values. They're intentional per-section colors, not candidates for tokens.
- **Adjust HSL values if needed**: If existing `--muted` or `--background` HSL values don't visually match the Figma hex, adjust the HSL in `globals.css` rather than creating new variables. Visual parity is non-negotiable.
- **Token + responsive in one pass**: Each page gets both responsive Tailwind classes AND token replacements in a single edit, avoiding a second pass.

## Open Questions

### Resolved During Planning

- **Which colors to tokenize?**: The 8 most-used (see mapping table). Section-specific accents stay as hex.
- **Add new CSS variables or reuse existing?**: Reuse 6 existing tokens, add 2 new marketing-specific ones.
- **Phase 2 batching**: Same as origin plan — platform pages (6), solutions pages (3), other pages (4), then verification.

### Deferred to Implementation

- **HSL accuracy**: Need to verify `--muted` and `--background` HSL values match Figma hex visually. If not, adjust HSL values.
- **Solutions hero compositions**: Per-page visual assessment needed to decide which decorative layers to hide on mobile vs. convert to percentage positioning.
- **CalEmbed responsiveness**: Need to verify the Cal.com embed scales on mobile in the contact page.

## Implementation Units

### Part A: Token Extraction

- [ ] **Unit 1: Add marketing CSS variables and verify token mapping**

  **Goal:** Add the 2 missing CSS variables, verify existing token HSL values match Figma hex, and ensure Tailwind config exposes all 8 colors as classes.

  **Requirements:** R1, R5

  **Dependencies:** None

  **Files:**
  - Modify: `src/app/globals.css`
  - Modify: `tailwind.config.ts`

  **Approach:**
  - Add `--marketing-border: #DADBE5` and `--marketing-muted: #7D7F91` to `:root` in `globals.css`
  - Add corresponding entries in `tailwind.config.ts` under `extend.colors` (e.g., `'marketing-border': 'var(--marketing-border)'`, `'marketing-muted': 'var(--marketing-muted)'`)
  - Verify HSL accuracy: convert `#EAEBF2` to HSL and compare with `--muted: 240 6% 93%`. If different, update the HSL value. Same for `#FAFAFC` vs `--background`.
  - Do NOT add `--input-background` to Tailwind if it's already there — check first

  **Patterns to follow:**
  - Existing `--a47-red`, `--a47-navy` pattern in `globals.css`
  - Existing `a47.red`, `a47.navy` pattern in `tailwind.config.ts`

  **Verification:**
  - `npx tsc --noEmit` passes
  - `bg-marketing-border` and `text-marketing-muted` classes are available in Tailwind
  - All 8 token classes produce the correct colors (visual check on home page)

- [ ] **Unit 2: Apply tokens to home page (reference implementation)**

  **Goal:** Replace the 8 hardcoded hex values with semantic token classes throughout the home page. This becomes the reference for Phase 2 propagation.

  **Requirements:** R2, R5

  **Dependencies:** Unit 1

  **Files:**
  - Modify: `src/app/(marketing)/page.tsx`

  **Approach:**
  - Global replacements within the file:
    - `bg-[#FF3C51]` → `bg-primary`, `text-[#FF3C51]` → `text-primary`
    - `bg-[#12122E]` / `text-[#12122E]` → `bg-secondary` / `text-secondary`
    - `bg-[#FAFAFC]` → `bg-background`
    - `bg-[#EAEBF2]` → `bg-muted`
    - `bg-[#F5F6FC]` → appropriate token class
    - `text-[#4E5068]` → `text-muted-foreground`
    - `stroke="#DADBE5"` in SVG → uses CSS variable (may need inline style with `var(--marketing-border)`)
    - `text-[#7D7F91]` → `text-marketing-muted`
  - Do NOT replace section-specific accent colors (`#FFEEED`, `#F4EDFF`, `#E4F1F3`, `#D5BAFF`, `#FFF6AA`)
  - Do NOT replace rgba() values or opacity variants (e.g., `rgba(255,60,81,0.2)` shadows)
  - SVG `stroke` attributes can't use Tailwind classes — use `stroke="var(--marketing-border)"` or keep as hex if simpler

  **Verification:**
  - Home page looks visually identical to before (pixel-perfect comparison at 1440px)
  - No remaining `bg-[#FF3C51]`, `text-[#12122E]`, `bg-[#FAFAFC]`, `bg-[#EAEBF2]`, `text-[#4E5068]`, `text-[#7D7F91]` in the file (except inside rgba/shadow values)

### Part B: Phase 2 Responsive + Token Propagation

- [ ] **Unit 3: Platform pages batch (6 pages)**

  **Goal:** Apply responsive patterns AND token replacements to all 6 platform pages in one pass.

  **Requirements:** R3, R4, R5, R6

  **Dependencies:** Unit 2 (reference implementation established)

  **Files:**
  - Modify: `src/app/(marketing)/platform/content-video/page.tsx`
  - Modify: `src/app/(marketing)/platform/content-video/corecast/page.tsx`
  - Modify: `src/app/(marketing)/platform/content-video/canvas/page.tsx`
  - Modify: `src/app/(marketing)/platform/social-branding/page.tsx`
  - Modify: `src/app/(marketing)/platform/social-branding/imprint/page.tsx`
  - Modify: `src/app/(marketing)/platform/social-branding/resonance/page.tsx`

  **Approach:**
  - These pages share nearly identical structure (hero + feature grid/rows + CTA)
  - Responsive substitutions per origin plan Unit 4:
    - `max-w-[1571px]` → `max-w-screen-2xl` (19 occurrences)
    - `md:px-[100px]` → fluid padding scale (13 occurrences)
    - `lg:w-[721px]` → `lg:w-1/2` or `lg:flex-1`
    - `lg:gap-[116px]` → `lg:gap-16 xl:gap-24`
    - Hero image heights → responsive scale
    - CTA `px-[80px]` → `w-full sm:w-auto px-8 md:px-12 lg:px-16` (3 occurrences)
  - Token substitutions (same 8-color mapping as home page):
    - All `bg-[#FF3C51]`, `text-[#12122E]`, etc. → semantic tokens
  - `content-video/page.tsx` has 3-column feature grid and use-case grid — ensure mobile stacking
  - Feature rows already use the updated FeatureRow component from Phase 1

  **Patterns to follow:**
  - Home page (Unit 2) as the token reference
  - FeatureRow component (already updated in Phase 1)
  - Origin plan Unit 4 approach

  **Verification:**
  - All 6 pages render without horizontal overflow at 320px
  - Feature grids stack on mobile, spread on desktop
  - Hero sections scale proportionally
  - CTA buttons full-width and tappable at 320px
  - No hardcoded hex values for the 8 core colors remain

- [ ] **Unit 4: Solutions pages batch (3 pages)**

  **Goal:** Fix the most complex responsive issues (hero compositions, problem statement structural rework) AND apply tokens. This is the highest-risk unit.

  **Requirements:** R3, R4, R5, R6

  **Dependencies:** Unit 2 (reference implementation)

  **Files:**
  - Modify: `src/app/(marketing)/solutions/media-publishing/page.tsx`
  - Modify: `src/app/(marketing)/solutions/ecommerce-retail/page.tsx`
  - Modify: `src/app/(marketing)/solutions/corporate-enterprise/page.tsx`

  **Approach:**
  - **Hero image compositions** (highest risk):
    - Mobile (below `md:`): hide decorative overlay images (`hidden md:block`), show only primary hero image. "Decorative" = non-essential, layered, positioned absolutely. "Primary" = essential to understanding the section, in normal flow
    - Tablet+ (`md:` and above): convert absolute pixel coordinates to percentage-based positioning. Hide a decorative layer if it would render below 80px on any axis at the current viewport
    - Media-publishing is hardest (5+ layers) — budget extra time
    - **Feature section images are always visible (NOT decorative)** — they scale responsively at all breakpoints
  - **Solutions problem statement structural rework** (media-publishing):
    - Convert from `h-[627px]` fixed container with `absolute top-[162px]` to relative positioning with `py-*` spacing and `h-auto`
    - `w-[975px]` → `w-full max-w-4xl`, `w-[875px]` → `w-full max-w-3xl`
  - **Feature sections**: `h-[400px]` → `h-64 md:h-80 lg:h-[400px]`, replace `gap-[60px]` with `gap-8 lg:gap-16`, add `px-6` padding to `max-w-6xl` containers
  - **Stats rows**: Already use `flex-col md:flex-row` — verify cards use `flex-1` not fixed widths
  - **CTA headings**: `w-[777px]` → `w-full max-w-3xl`
  - **Buttons**: 6 `px-[80px]` → responsive pattern
  - Token substitutions: same 8-color mapping

  **Patterns to follow:**
  - Home page problem statement mobile composition (from Phase 1 fixes)
  - Origin plan Unit 5 approach

  **Test scenarios:**
  - Media-publishing hero at 375px: single hero image visible, no overlapping decorative layers
  - Media-publishing hero at 768px: decorative layers appear, positioned proportionally
  - Media-publishing problem statement at 768px: text wraps within viewport, card height adjusts to content, no horizontal scroll
  - Feature section content at 375px: does not touch viewport edges (padding applied)
  - CTA button at 320px: full-width, tappable, text doesn't truncate

  **Verification:**
  - No horizontal overflow on any solution page at 320px
  - Problem statement cards readable, height adjusts to content
  - Hero images: full composition on desktop, simplified on mobile
  - Feature section content has comfortable margins on mobile
  - Stats row cards use flex-1 not fixed widths

- [ ] **Unit 5: About, Contact, Legal pages (4 pages)**

  **Goal:** Apply responsive polish and tokens to the remaining 4 pages. Lowest risk.

  **Requirements:** R3, R4, R5, R6

  **Dependencies:** Unit 2 (reference implementation)

  **Files:**
  - Modify: `src/app/(marketing)/about/page.tsx`
  - Modify: `src/app/(marketing)/contact/page.tsx`
  - Modify: `src/app/(marketing)/privacy-policy/page.tsx`
  - Modify: `src/app/(marketing)/terms-of-service/page.tsx`

  **Approach:**
  - **About page**: `max-w-[1244px]` → `max-w-6xl`, `lg:px-[160px]` → fluid padding, team photo `h-[320px] w-[320px]` → responsive sizing, "Built for ME" image `lg:w-[592px]` → `lg:w-1/2`. Verify "What We Do" grid (`grid-cols-2 lg:grid-cols-4`) renders correctly — it's already responsive but needs verification
  - **Contact page**: `max-w-[900px]` → `max-w-3xl`, `max-w-[700px]` → `max-w-2xl`, verify CalEmbed scales on mobile. If the container constrains the embed, remove `max-w-*` from the embed wrapper on mobile
  - **Legal pages**: `max-w-[800px]` → `max-w-3xl prose`, add `leading-relaxed` for mobile reading comfort. The `prose` class gives proper text readability styling
  - Token substitutions on all 4 pages

  **Patterns to follow:**
  - Home page as token reference
  - Origin plan Unit 6 approach

  **Verification:**
  - About team section doesn't overflow on mobile
  - About "What We Do" grid stacks correctly on mobile
  - Contact CalEmbed usable and interactive on mobile
  - Legal text comfortable line length on all viewports

- [ ] **Unit 6: Full-site verification**

  **Goal:** Run verification passes across all 14 marketing pages, verify one end-to-end mobile navigation flow, confirm accessibility baseline.

  **Requirements:** R5, R6, R7

  **Dependencies:** Units 3, 4, 5

  **Files:**
  - Potentially any marketing page file (if fixes needed)

  **Approach:**
  - Run `/impeccable:adapt` on representative pages: `content-video/page.tsx` (platform), `media-publishing/page.tsx` (solutions), `about/page.tsx`, `contact/page.tsx`
  - Run `/impeccable:audit` for full accessibility check including R7 (focus-visible, prefers-reduced-motion, focus trap)
  - Fix any issues surfaced
  - Spot-check remaining pages at 320px and 1440px
  - **Mobile navigation flow test**: At 375px, land on home → open mobile menu → navigate to solution page → scroll to CTA → tap to contact → verify CalEmbed tappable
  - **Token consistency check**: grep all 14 marketing page files for remaining hardcoded instances of the 8 core hex colors — none should remain (except in rgba/shadow values and section-specific accents)

  **Verification:**
  - All marketing pages pass adapt check
  - No critical accessibility issues
  - No horizontal scrollbar on any page at any viewport (320px-2560px)
  - Mobile navigation flow completes without blockers
  - Zero remaining hardcoded core-8 hex values across all marketing pages

## System-Wide Impact

- **Interaction graph**: Changes isolated to `src/app/(marketing)/`, `src/components/marketing/`, `globals.css`, and `tailwind.config.ts`. No impact on dashboard, API routes, or auth.
- **Error propagation**: N/A — CSS-only changes plus 2 new CSS variables.
- **State lifecycle risks**: None — static/server-rendered pages.
- **API surface parity**: N/A.
- **Integration coverage**: Visual regression is the primary risk. Impeccable verification (Unit 6) serves as the integration test. Token accuracy verified by visual comparison.

## Risks & Dependencies

- **HSL color mismatch** (Medium): Existing `--muted` and `--background` HSL values may not perfectly match the Figma hex values. Mitigated by visual comparison in Unit 1 and adjusting HSL values if needed.
- **Solutions hero compositions** (Medium): Media-publishing has 5+ absolute-positioned layers. Mitigated by "hide decorative on mobile, percentage on tablet+" strategy with per-page visual assessment.
- **Solutions problem statement structural rework** (Medium): Converting from absolute to relative positioning is more invasive. Mitigated by clear acceptance criteria (card height adjusts to content, no overflow).
- **SVG stroke attributes** (Low): Can't use Tailwind classes for SVG `stroke`. May need to keep hex in SVG or use CSS variable via inline style.
- **Visual regression on desktop** (Low): Token swap should be visually identical, but HSL rounding could introduce subtle shifts. Mitigated by Impeccable verification.

## Sources & References

- **Origin plan:** [docs/plans/2026-03-25-002-refactor-marketing-pages-mobile-responsive-plan.md](docs/plans/2026-03-25-002-refactor-marketing-pages-mobile-responsive-plan.md) (Units 4-7)
- **Responsive patterns:** [docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md](docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md)
- **Original Figma-first decision:** [docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md](docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md)
- Related code: `src/app/globals.css`, `tailwind.config.ts`, `src/app/(marketing)/`
