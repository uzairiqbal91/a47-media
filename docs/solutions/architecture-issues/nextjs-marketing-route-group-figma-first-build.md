---
title: "Marketing website: Route group pattern + Figma-first styling approach"
category: architecture-issues
date: 2026-03-24
severity: medium
tags:
  - nextjs
  - route-groups
  - tailwind
  - figma
  - marketing
  - cal-com
  - csp
  - server-components
affected_components:
  - src/app/(marketing)/
  - src/components/marketing/
  - next.config.js
  - public/marketing/
---

# Marketing Website: Route Group Pattern + Figma-First Styling

## Problem / Context

A47 Media needed a 16-page marketing website that:
- Lives alongside the existing dashboard app without layout interference
- Matches Figma designs pixel-perfectly
- Uses Figma's exact colors/spacing (NOT the existing design system tokens)
- Integrates Cal.com for booking demos

This was the first route group ever created in the codebase.

## Key Patterns & Solutions

### 1. Route Group for Layout Separation

**Pattern**: `src/app/(marketing)/` gives marketing pages their own layout (header + footer) without affecting `/dashboard/*` routes.

**Gotcha — Route conflicts**: When creating a route group, any existing `page.tsx` at the same URL path MUST be deleted first. Three files conflicted:
- `src/app/page.tsx` → `src/app/(marketing)/page.tsx`
- `src/app/privacy-policy/page.tsx` → `src/app/(marketing)/privacy-policy/page.tsx`
- `src/app/terms-of-service/page.tsx` → `src/app/(marketing)/terms-of-service/page.tsx`

Also delete associated content components if they exist (e.g., `src/components/ui/PrivacyPolicy.tsx`).

**Layout hierarchy**: Root `layout.tsx` (fonts + Analytics) → `(marketing)/layout.tsx` (MarketingHeader + MarketingFooter) → individual pages.

### 2. Figma-First Styling (Ignoring Existing Design System)

**When to use**: When the Figma design intentionally diverges from the current design system, and the plan is to rebuild the design system afterward.

**Rules**:
- Use Figma's exact hex values: `bg-[#FF3C51]`, `text-[#12122E]`, `bg-[#FAFAFC]`
- NEVER use semantic tokens: `bg-primary`, `text-foreground`, `bg-muted`
- NEVER use shadcn visual styles (borders, backgrounds, radii from theme)
- DO use shadcn primitives for interactive behavior only (Sheet for drawer, NavigationMenu for accessibility)
- DO use `next/font` (framework-level, not design-system)

**Color palette extracted from Figma**:
```
#FF3C51 — brand red (CTAs, accents)
#12122E — navy (headings, dark sections)
#EAEBF2 — light gray (footer, dividers)
#FAFAFC — page background
#4E5068 — secondary body text
#65677C — nav item text
#FFEEED — light pink sections
#E4F1F3 — light teal sections
#D5BAFF — light purple CTA sections
#FFF6AA — yellow highlights
```

### 3. CSP Updates for Third-Party Embeds (Cal.com)

**Problem**: Cal.com embed silently fails if CSP doesn't allow it. No visible error — just an empty space where the calendar should be.

**Solution**: Add to `next.config.js` CSP:
```javascript
"script-src 'self' ... https://app.cal.com",
"connect-src 'self' ... https://app.cal.com",
"frame-src 'self' https://app.cal.com",
```

**Implementation**: Use `@calcom/embed-react` package in a `'use client'` wrapper component. Never put the embed directly in a Server Component.

```tsx
// src/components/marketing/CalEmbed.tsx
'use client'
import Cal from '@calcom/embed-react'

export function CalEmbed() {
  return (
    <Cal
      calLink="your-org/consultation"
      config={{ layout: 'month_view' }}
      style={{ width: '100%', minHeight: '600px' }}
    />
  )
}
```

### 4. Figma MCP Asset Pipeline

**Critical**: Figma MCP asset URLs expire in ~7 days. Download ALL assets in the first phase before building any pages.

**Workflow**:
1. Use `mcp__figma__get_design_context` to get asset URLs
2. Download immediately with `curl -sL -o public/marketing/...`
3. Organize into: `logos/`, `illustrations/`, `photos/`, `icons/`
4. Reference in code with `next/image` and `/marketing/...` paths

### 5. Server Components by Default for Marketing Pages

All 14 page files are Server Components (no `'use client'`). Interactive pieces are isolated client components:
- `MarketingHeader.tsx` — dropdown state, hover handlers
- `MobileMenu.tsx` — drawer open/close, body scroll lock
- `CalEmbed.tsx` — third-party embed

**Reminder**: Never use `next/dynamic({ ssr: false })` in Server Components — wrap browser-only components in a `'use client'` file first.

### 6. Parallel Page Builds with Subagents

For 6+ pages with similar structures, dispatch subagents in parallel with detailed prompts containing:
- Exact copy text from Figma
- Section structure and order
- Color values for each section
- Link targets
- Mobile responsive instructions

This reduced build time from serial hours to ~2-3 minutes for 6 pages simultaneously.

## Prevention / Best Practices

### Route Group Checklist
Before creating a route group:
1. Search for existing `page.tsx` files at conflicting URL paths
2. Delete or relocate conflicting files BEFORE creating the route group
3. Delete associated content components that are no longer needed
4. Verify build passes after deletion but before creating replacements

### Third-Party Embed CSP Checklist
When adding any third-party embed:
1. Check what domains the embed loads scripts from (inspect network tab)
2. Add to `frame-src` (for iframes)
3. Add to `script-src` (for injected scripts)
4. Add to `connect-src` (for API calls)
5. Test CSP changes against existing dashboard pages to avoid regressions

### Figma-First Styling Discipline
When building pages that should ignore the design system:
1. grep for semantic tokens in marketing files after each phase
2. Never copy patterns from dashboard components (they use semantic tokens)
3. Keep a color palette reference from Figma at the top of the plan
4. Use Tailwind arbitrary values exclusively for colors

## Related Documentation

- `docs/solutions/build-errors/next-dynamic-ssr-false-server-component.md` — Server Component + dynamic import gotcha
- `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md` — flex layout sibling bug (relevant to marketing layout)
- `docs/brainstorms/2026-03-24-marketing-landing-pages-requirements.md` — Requirements document
- `docs/plans/2026-03-24-001-feat-marketing-landing-pages-plan.md` — Implementation plan

## Files Changed

- `src/app/(marketing)/layout.tsx` — Marketing layout with shared header/footer
- `src/app/(marketing)/page.tsx` — Homepage (9 sections)
- `src/app/(marketing)/platform/**` — 6 platform pages
- `src/app/(marketing)/solutions/**` — 3 solutions pages
- `src/app/(marketing)/about/page.tsx` — About Us
- `src/app/(marketing)/contact/page.tsx` — Contact with Cal.com embed
- `src/app/(marketing)/privacy-policy/page.tsx` — Privacy Policy
- `src/app/(marketing)/terms-of-service/page.tsx` — Terms of Service
- `src/components/marketing/MarketingHeader.tsx` — Sticky nav with dropdowns
- `src/components/marketing/MarketingFooter.tsx` — Footer with links and social
- `src/components/marketing/MobileMenu.tsx` — Full-screen mobile drawer
- `src/components/marketing/CalEmbed.tsx` — Cal.com embed wrapper
- `next.config.js` — CSP updates for Cal.com
- `public/marketing/**` — 36 image assets from Figma
