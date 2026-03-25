---
title: "Marketing Pages Mobile Responsive — Fluid Layout Patterns"
date: 2026-03-25
problem_type: best_practice
component: frontend_stimulus
root_cause: config_error
resolution_type: code_fix
severity: medium
category: best-practices
tags:
  - responsive-design
  - tailwind
  - mobile-first
  - figma-to-code
  - server-components
  - accessibility
  - css-transform-scale
  - marketing-pages
summary: >
  Fixed-width Figma designs with hardcoded pixel values broke on mobile viewports.
  Replaced with fluid Tailwind classes, tiered max-width strategy, responsive typography,
  JS-based scaling for fixed-pixel compositions, and extracted client components to preserve
  Server Component performance.
related_files:
  - src/app/(marketing)/page.tsx
  - src/components/marketing/OneInputDesktop.tsx
  - src/components/marketing/ParallaxWrapper.tsx
  - src/components/marketing/FeatureCarousel.tsx
  - src/components/marketing/FeatureRow.tsx
  - src/components/marketing/MarketingCTA.tsx
  - src/components/marketing/MarketingFooter.tsx
  - src/components/marketing/MarketingHeader.tsx
  - src/components/marketing/MobileMenu.tsx
---

# Marketing Pages Mobile Responsive — Fluid Layout Patterns

## Problem

Marketing pages were built from fixed-width Figma designs using hardcoded pixel values (`px-[100px]`, `text-[64px]`, `max-w-[1571px]`, `h-[557px]`, `w-[370px]`). They broke on mobile devices, tablets, narrow laptops, and non-standard aspect ratios.

## Symptoms

- Horizontal scroll on mobile viewports
- CTA buttons overflowed at 320px viewport width
- Images cropped or disappeared on narrow viewports
- Fixed-width compositions (1571px "One Input" diagram) clipped on 1280px desktops
- Problem statement section's absolute-positioned elements cut off when container height changed
- Brand logos too close together on mobile marquee

## What Didn't Work

1. **CSS `transform: scale(min(1, calc(100vw / 1571)))`** — The `min()`/`calc()` combo does not compute correctly as a CSS transform value in browsers.
2. **CSS `zoom: min(1, calc(100vw / 1571))`** — Same issue; `zoom` does not support `calc`/`min` reliably.
3. **Changing `h-[557px]` to `h-auto`** on a container with absolute-positioned children — Broke the composition because absolute children do not contribute to parent height, so the container collapsed.
4. **`aspect-[2/1]` on the "One Input" wrapper** — At narrower viewports, the aspect ratio made height too short, clipping bottom-positioned bubbles.
5. **`overflow-hidden` + `max-w-screen-2xl`** on the wrapper — The inner layout box was still 1571px wide, so right-side bubbles were clipped.
6. **`flex justify-center` with `shrink-0`** on a 1571px element — The flex container could not shrink the item.

## Solution — 7 Reusable Patterns

### Pattern 1: Fluid Padding Scale

Replace all hardcoded horizontal padding with a responsive scale:

```
Before: md:px-[100px]
After:  px-5 sm:px-8 md:px-12 lg:px-24
```

This gives 20px on mobile, 32px on small tablets, 48px on tablets, and 96px on desktop — close to the original 100px while scaling gracefully.

### Pattern 2: Tiered Max-Width Strategy

Preserve the Figma designer's intentional width hierarchy while standardizing on Tailwind tokens:

| Figma Value | Tailwind Token | Actual Width | Use Case |
|-------------|----------------|-------------|----------|
| `max-w-[1571px]` | `max-w-screen-2xl` | 1536px | Wide sections: heroes, FeatureRow, MarketingCTA |
| `max-w-[1371px]` | `max-w-7xl` | 1280px | Standard content sections |
| `max-w-[1244px]` | `max-w-6xl` | 1152px | Narrow content: about page, solutions features |

Collapsing all three to a single value would shrink the widest tier by 291px — a visible regression on 1440px monitors.

### Pattern 3: Responsive Typography

Replace fixed font sizes with a 4-step responsive scale:

```
Before: text-[48px] md:text-[56px] lg:text-[64px]
After:  text-3xl md:text-4xl lg:text-5xl xl:text-6xl leading-tight
```

This maps to 30px → 36px → 48px → 60px. Must not exceed Tailwind's standard scale.

### Pattern 4: CTA Button Pattern

Full-width on mobile, auto-width on larger screens:

```
Before: px-[80px]
After:  w-full sm:w-auto px-8 md:px-12 lg:px-16
```

Add `text-center` when using `w-full` on an inline-flex element.

### Pattern 5: JS Scaling for Fixed Figma Compositions

For sections that MUST retain absolute pixel positioning (complex diagrams, infographics with SVG connecting lines), use a client component that measures the parent and applies `transform: scale()`:

```tsx
'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'

export function ScaledComposition({
  children,
  designWidth = 1571,
  designHeight = 768,
}: {
  children: ReactNode
  designWidth?: number
  designHeight?: number
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    let rafId = 0
    function updateScale() {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        if (!containerRef.current) return
        const parentWidth = containerRef.current.parentElement?.clientWidth ?? window.innerWidth
        setScale(Math.min(1, parentWidth / designWidth))
      })
    }
    updateScale()
    window.addEventListener('resize', updateScale)
    return () => {
      window.removeEventListener('resize', updateScale)
      cancelAnimationFrame(rafId)
    }
  }, [designWidth])

  return (
    <div ref={containerRef} className="mx-auto hidden lg:block"
      style={{ maxWidth: `${designWidth}px`, height: `${designHeight * scale}px` }}>
      <div className={`relative origin-top-left`}
        style={{ width: `${designWidth}px`, height: `${designHeight}px`, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  )
}
```

**Why this works and CSS alternatives don't:**
- CSS `transform: scale()` doesn't change the layout box — `overflow-hidden` still clips at original dimensions
- CSS `zoom` with `calc()`/`min()` doesn't compute in all browsers
- The JS approach measures actual width, sets transform imperatively, AND adjusts container height to match visual size

### Pattern 6: Server Component Extraction

Never put `'use client'` on an entire page for one interactive feature. Extract only the interactive part:

```tsx
// ParallaxWrapper.tsx — 'use client'
export function ParallaxWrapper({ children }) { /* scroll + rAF logic */ }

// page.tsx — Server Component (no 'use client')
export default function HomePage() {
  return <ParallaxWrapper>{/* all static content */}</ParallaxWrapper>
}
```

This keeps the page as a Server Component (streamed HTML, smaller JS bundle).

### Pattern 7: Accessibility Baseline for Marketing Pages

Apply these to every marketing page:

```tsx
// Focus-visible on all interactive elements
className="... focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3C51]"

// Section landmarks
<section aria-labelledby="section-heading">
  <h2 id="section-heading">...</h2>
</section>

// Motion safety
className="motion-safe:animate-[ticker_20s_linear_infinite]"  // CSS
if (prefersReducedMotion) return  // JS parallax

// Touch targets
className="min-h-[44px] ..."  // Mobile links

// Skip navigation (in layout)
<a href="#main-content" className="sr-only focus:not-sr-only ...">Skip to content</a>
<main id="main-content">...</main>

// External links
<a target="_blank" rel="noopener noreferrer">
  Link text<span className="sr-only"> (opens in new tab)</span>
</a>
```

## Why This Works

The fundamental issue was translating fixed-pixel Figma designs to fluid web layouts. Pure CSS approaches failed for complex compositions because browsers cannot reliably compute dynamic scale values in CSS properties like `transform` and `zoom`. The JS-based scaling wrapper solves this by measuring actual container width at runtime and applying `transform: scale()` imperatively, while adjusting container height — necessary because CSS `transform` does not affect layout box dimensions.

The remaining patterns (fluid padding, tiered max-width, responsive typography, full-width buttons) are standard responsive web practices that should be applied from the start instead of hardcoding Figma pixel values.

## Prevention

1. **When building from Figma**, use Tailwind responsive utilities from the start — never use arbitrary pixel values for padding, font sizes, or max-widths.
2. **For absolute-positioned compositions** (complex diagrams, infographics), plan for a JS scaling wrapper from day one.
3. **Never put `'use client'` on a page component** — extract interactive features into dedicated client components.
4. **Establish scales early** — define fluid padding and typography scales in CLAUDE.md or design system section before building pages.
5. **Test at five breakpoints** during development: 320px, 768px, 1024px, 1440px, 2560px.
6. **Containers with absolute children need fixed height** — `h-auto` won't work because absolute children don't contribute to parent height.

## Related Documentation

- [Plan: Marketing pages mobile-first responsive overhaul](../../plans/2026-03-25-002-refactor-marketing-pages-mobile-responsive-plan.md)
- [Figma-to-Next.js workflow](../architecture-decisions/figma-to-nextjs-marketing-pages-workflow.md) — explains why pixel values existed
- [Figma-to-code marketing landing page](../ui-bugs/figma-to-code-marketing-landing-page.md) — original rendering challenges
- [Figma-to-code solutions pages](../integration-issues/figma-to-code-marketing-solutions-pages.md) — visual parity for solutions pages
