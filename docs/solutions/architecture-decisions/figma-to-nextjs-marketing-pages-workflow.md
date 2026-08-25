---
title: "Figma-to-Next.js Workflow: Pixel-Perfect Marketing Pages"
category: architecture-decisions
date: 2026-03-24
tags:
  - figma
  - figma-mcp
  - next.js
  - marketing-pages
  - pixel-perfect
  - asset-management
  - tailwind
  - image-cropping
  - layout-adaptation
severity: informational
component: marketing/about-us
problem_type: workflow-documentation
---

# Figma-to-Next.js Workflow: Pixel-Perfect Marketing Pages

## Problem

Converting a Figma design to pixel-perfect Next.js code requires bridging the gap between Figma's absolute-positioned, fixed-dimension output and a real production layout with max-widths, shared components, and responsive containers. The raw Figma MCP output is a **reference, not production code**.

## Repeatable 4-Step Workflow

### Step 1: Figma MCP Analysis

Use `mcp__figma__get_design_context` with `fileKey` and `nodeId` extracted from the Figma URL.

**URL format**: `figma.com/design/:fileKey/:fileName?node-id=:nodeId`

**Critical**: Convert `-` to `:` in the `nodeId` before passing to the MCP tool (e.g., `2423-35339` → `2423:35339`).

The tool returns:
- Reference React + Tailwind code
- Temporary asset download URLs (7-day TTL)
- A screenshot for visual comparison

Keep the screenshot open throughout — it is the ground truth for visual validation.

### Step 2: Download Assets Immediately

Figma MCP returns temporary URLs in the form `https://www.figma.com/api/mcp/asset/{uuid}`. They **expire in 7 days**.

```bash
mkdir -p public/marketing/about
curl -sL "https://www.figma.com/api/mcp/asset/{uuid}" -o public/marketing/about/photo.png
file public/marketing/about/photo.png   # verify correct file type
```

Asset types to expect: team photos (PNG), logos (SVG), background pattern tiles (small PNG), environment images (PNG).

### Step 3: Adapt Figma Output to Project

Apply these adaptations systematically:

**Font family naming** — Figma outputs a format that doesn't match Tailwind convention:
```tsx
// ❌ Figma output
font-['Saira_SemiCondensed:Bold']

// ✅ Project convention
font-['Saira_Semi_Condensed',sans-serif] font-bold
```

**Fixed widths that overflow containers** — Figma uses absolute pixel widths:
```tsx
// ❌ Overflows max-w-[1244px] parent
<div className="w-[1571px]">

// ✅ Let content flow naturally
<div className="w-full">
```

**Card sizing** — When count × card-width + gaps exceeds container, scale down:
```tsx
// ❌ 4 × 312px + gaps > 1244px container
<div className="w-[312px]">

// ✅ Scaled to fit
<div className="w-[220px]">
```

**Image handling** — Use Next.js `Image` component:
```tsx
import Image from 'next/image'

<div className="relative h-[320px] w-[320px] overflow-hidden rounded-full">
  <Image src="/marketing/about/photo.png" alt="Name" fill className="object-cover" />
</div>
```

**Shared layout** — Do NOT include header/footer in the page file. The marketing `layout.tsx` provides `MarketingHeader` and `MarketingFooter`.

**Background pattern tiles** — Dot-grid backgrounds use a tiling PNG:
```tsx
<div className="absolute inset-0 bg-[length:24px_24px] bg-left-top opacity-10 mix-blend-multiply"
  style={{ backgroundImage: "url('/marketing/about/grid-pattern.png')" }}
/>
```

### Step 4: Fix Portrait Image Cropping

`fill` + `object-cover` crops aggressively on tall portrait photos (e.g., 853×1280). Figma's original code contains precise positioning values — use them.

Figma output for a problematic portrait:
```
left: 12.26%, top: 6.72%, width: 75.49%, height: 113.28%
```

Translation — use explicit `width`/`height` with absolute positioning:
```tsx
// ❌ Crops too much for tall portraits
<Image src="/marketing/ali.png" alt="Ali" fill className="object-cover" />

// ✅ Precise positioning from Figma values
<Image
  src="/marketing/ali.png"
  alt="Ali"
  width={242}
  height={362}
  className="absolute left-1/2 top-[7%] -translate-x-1/2"
/>
```

The `top-[7%]` maps from Figma's `top: 6.72%`. The `width`/`height` props control rendered image size within the clipping circle.

## Root Cause

Figma designs use absolute pixel positioning and fixed dimensions. The Figma MCP generates reference code mirroring those absolute values literally. Production layouts add constraints — `max-width` containers, shared headers/footers — that the Figma output does not account for.

## Pre-Flight Checklist

- [ ] Identify the layout wrapper's max-width and existing header/footer
- [ ] Flag every hardcoded pixel width wider than the layout's max-width
- [ ] Download ALL assets to `/public/` before writing any JSX
- [ ] Verify font class syntax against `CLAUDE.md` or `tailwind.config.ts`
- [ ] Confirm image aspect ratios vs. container shapes (especially circles)

## Common Pitfalls

| Pitfall | Prevention |
|---------|-----------|
| Fixed width overflow (`w-[1571px]` in `max-w-[1244px]`) | Replace with `w-full` or `max-w-*` |
| Portrait cropping in circles | Use explicit `width`/`height` + absolute positioning, not `object-cover` |
| Font syntax mismatch (`FontName:Weight`) | Copy syntax from project config, never from Figma output |
| Asset URL expiration (7 days) | Download to `/public/` first, reference local paths only |
| Duplicated header/footer | Read `layout.tsx` before coding; only build page body content |
| Cards exceeding container | Calculate total width (count × card-width + gaps) vs. container |

## Verification After Implementation

- [ ] No horizontal scrollbar at 1440px, 1280px, 1024px widths
- [ ] Images not cropped at unintended points (check faces, logos)
- [ ] DevTools confirms correct `font-family` computed values
- [ ] Network tab shows zero 404s/403s on image requests
- [ ] Header and footer each appear exactly once in the DOM

## Cross-References

- [`docs/solutions/ui-bugs/figma-to-code-marketing-landing-page.md`](../ui-bugs/figma-to-code-marketing-landing-page.md) — Landing page Figma conversion, hero image composition, SVG rendering bugs
- [`docs/solutions/integration-issues/figma-to-code-marketing-pages.md`](../integration-issues/figma-to-code-marketing-pages.md) — MCP limitations for complex illustrations, REST API fallback, color themes per route
- [`docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md`](../architecture-issues/nextjs-marketing-route-group-figma-first-build.md) — Route group pattern, Figma-first styling discipline, Server Components by default
