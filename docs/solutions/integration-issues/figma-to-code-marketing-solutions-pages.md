---
title: "Marketing Solutions Pages: Figma-to-Code Visual Parity Fix"
category: integration-issues
date: 2026-03-24
tags:
  - figma
  - figma-mcp
  - marketing
  - solutions-pages
  - ui-parity
  - tailwind
  - next-image
  - asset-pipeline
severity: medium
components:
  - src/app/(marketing)/solutions/media-publishing/page.tsx
  - src/app/(marketing)/solutions/ecommerce-retail/page.tsx
  - src/app/(marketing)/solutions/corporate-enterprise/page.tsx
related_docs:
  - docs/solutions/architecture-decisions/figma-to-nextjs-marketing-pages-workflow.md
  - docs/solutions/integration-issues/figma-to-code-marketing-pages.md
  - docs/solutions/ui-bugs/figma-to-code-marketing-landing-page.md
  - docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md
---

# Marketing Solutions Pages: Figma-to-Code Visual Parity Fix

## Problem

The three marketing Solutions pages (Media & Publishing, E-Commerce & Retail, Corporate & Enterprise) had substantial visual deviations from their Figma source-of-truth designs. Pages were originally built from approximate descriptions rather than directly from Figma, so colors, typography, layout structure, copy, and imagery all diverged from the intended designs.

**Key discrepancies across all 3 pages:**

| Element | Code Had | Figma Specified |
|---------|----------|-----------------|
| Hero bg (Media) | `#FFEEED` | `#FFD5C8` |
| Hero bg (E-com) | `#FFF6E6` | `#FFE4B3` |
| Hero bg (Corp) | `#E4F1F3` | `#C8F0D8` |
| Hero CTA button | Red filled (`#FF3C51`) | Navy outlined (`bg-[#F5F6FC] border-[#12122E]`) |
| All illustrations | Gray placeholder boxes | Real Figma-exported illustrations |
| Problem sections | Plain text block | White card + shadow on grid-pattern background |
| Feature headings | 28-40px mixed sizes | 64px Saira SemiCondensed Bold consistently |
| Stats cards | Colored background cards | White cards with shadow on gradient-fade background |
| CTA sections | Generic purple `#D5BAFF` | Page-themed color + grid pattern + white text boxes |
| Copy text | Approximate / paraphrased | Exact Figma copy verbatim |

## Root Cause

No systematic design-to-code pipeline was used for these pages. They were built from verbal descriptions and memory, leading to accumulated drift across every visual dimension.

## Solution

### Step 1: Figma MCP Design Extraction

Used `mcp__figma__get_design_context` with `fileKey` and `nodeId` extracted from each Figma URL:

- Media & Publishing: `nodeId=2400:15176`
- E-Commerce & Retail: `nodeId=2400:16918`
- Corporate & Enterprise: `nodeId=2400:18500`

This returned exact code references (colors, spacing, typography, layout), screenshots, and temporary asset download URLs.

### Step 2: Asset Download Pipeline

Downloaded 20 illustration PNGs from Figma's temporary asset URLs (7-day expiry) and organized them:

```
public/marketing/solutions/
├── media-publishing/       # 9 files
│   ├── hero-main.png       # Layered hero composition (4 images)
│   ├── hero-top-left.png
│   ├── hero-bottom-right.png
│   ├── hero-rectangle.png
│   ├── grid-pattern.png    # 24px repeating grid
│   ├── corecast.png
│   ├── canvas-articles.png
│   ├── canvas-video.png
│   └── resonance.png
├── ecommerce-retail/       # 6 files
│   ├── hero.png
│   ├── grid-pattern.png
│   ├── canvas.png
│   ├── imprint.png
│   ├── resonance.png
│   └── corecast.png
└── corporate-enterprise/   # 5 files
    ├── hero.png
    ├── grid-pattern.png
    ├── imprint.png
    ├── canvas.png
    └── resonance.png
```

Assets downloaded via curl from Figma MCP temporary URLs:
```bash
curl -sL "https://www.figma.com/api/mcp/asset/{asset-id}" -o filename.png
```

### Step 3: Page Rewrites

All 3 pages rewritten to match Figma exactly. Key patterns used:

**Hero section** — Each page has a unique theme color:
```tsx
{/* Media: #FFD5C8, E-com: #FFE4B3, Corp: #C8F0D8 */}
<section className="bg-[#FFD5C8]">
  <div className="mx-auto flex max-w-[1371px] items-center gap-4 px-[100px] py-[80px]">
    {/* Left text (w-[721px]) + Right illustration (w-[621px]) */}
  </div>
</section>
```

**Navy outlined CTA button** (replaces red filled):
```tsx
<Link
  href="/contact"
  className="inline-flex items-center justify-center rounded-[8px] border border-[#12122E] bg-[#F5F6FC] px-[80px] py-3 font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-[#12122E] shadow-[0px_10px_15px_-3px_rgba(175,176,188,0.2),0px_4px_6px_-4px_rgba(175,176,188,0.2)]"
>
  Get a Publishing Audit
</Link>
```

**Problem statement card on grid background** (Media page has fade; E-com/Corp are simpler white cards):
```tsx
<div className="relative h-[627px] overflow-hidden bg-[#FFEEED]">
  <div className="absolute inset-0 opacity-10"
    style={{ backgroundImage: 'url(.../grid-pattern.png)', backgroundSize: '24px 24px' }} />
  <div className="absolute left-1/2 top-[162px] -translate-x-1/2">
    <div className="rounded-[10px] bg-white py-8 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
      {/* heading + description */}
    </div>
  </div>
  <div className="absolute bottom-0 h-[168px] w-full bg-gradient-to-b from-transparent to-[#FAFAFC]" />
</div>
```

**Feature sections** — 64px Saira Bold headings, alternating text/image layout, themed illustration boxes:
```tsx
<div className="flex items-center justify-center gap-[60px] py-8">
  <div className="flex flex-1 flex-col gap-6 text-black">
    <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.77px]">
      Corecast: Source monitoring & verification
    </h2>
    <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">...</p>
  </div>
  <div className="flex flex-1 h-[400px] items-center justify-center overflow-hidden rounded-[10px] bg-[#FFEEED]">
    <Image src="/marketing/solutions/media-publishing/corecast.png" width={291} height={291} />
  </div>
</div>
```

**Stats section** — White cards on gradient-fade themed background:
```tsx
<section style={{
  backgroundImage: 'linear-gradient(180deg, rgba(255,228,179,0) 0%, #FFE4B3 20%, #FFE4B3 80%, rgba(255,228,179,0) 100%)'
}}>
  <div className="flex gap-6">
    <div className="flex-1 rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
      {/* stat card content */}
    </div>
  </div>
</section>
```

**CTA section** — Themed bg + grid pattern + navy pill + white text boxes + red button:
```tsx
<section className="relative overflow-hidden px-[100px] py-[80px]">
  <div className="pointer-events-none absolute inset-0" aria-hidden="true">
    <div className="absolute inset-0 bg-[#FFBFC6]" />
    <div className="absolute inset-0 opacity-10"
      style={{ backgroundImage: 'url(.../grid-pattern.png)', backgroundSize: '24px 24px' }} />
  </div>
  <div className="relative flex flex-col items-center gap-6">
    <div className="rounded-[20px] bg-[#12122E] px-6 py-2">
      <span className="text-white font-bold">Get Started</span>
    </div>
    <div className="bg-white px-[29px] py-2">
      <h2>CTA heading on white background</h2>
    </div>
    <Link className="bg-[#FF3C51] text-white ...">Get a Demo</Link>
  </div>
</section>
```

### Step 4: Verification

- TypeScript compilation: passed (zero errors)
- `next.config.js` image config: wildcard `**` hostname — local images work with `next/image`

## Page-Specific Differences

While all 3 pages share the same structural pattern, they differ in:

| Aspect | Media & Publishing | E-Commerce & Retail | Corporate & Enterprise |
|--------|-------------------|--------------------|-----------------------|
| Theme color | `#FFD5C8` / `#FFEEED` / `#FFBFC6` | `#FFE4B3` | `#C8F0D8` |
| Hero image | Layered composition (4 absolute-positioned images) | Single full illustration | Single full illustration |
| Problem section | Grid bg + white card + fade gradient | Simple white card centered | Simple white card centered |
| Feature count | 4 (Corecast, Canvas Articles, Canvas Video, Resonance) | 4 (Canvas, Imprint, Resonance, Corecast) | 3 (Imprint, Canvas, Resonance) |
| Feature bg | `bg-[#FAFAFC]` (gray) | `bg-[#FAFAFC]` (gray) | `bg-white` |
| CTA bg | `#FFBFC6` | `#FFE4B3` | `#C8F0D8` |
| CTA heading | "See how Resonance distributes your content." | "See how we can help you Brand" | "See how A47 would transform your company." |

## Prevention

### Always Use Figma MCP First
Never build marketing pages from descriptions. The workflow is:
1. Get Figma frame URL
2. Run `get_design_context` to extract exact specs
3. Download and commit all assets before writing JSX
4. Map Figma values directly to Tailwind classes
5. Use Figma copy text verbatim — do not paraphrase

### Design Fidelity Checklist
Before marking a marketing page complete:
- [ ] Background colors match Figma hex values exactly
- [ ] Typography: correct font family, weight, size, line-height per element
- [ ] All images exported from Figma and committed (no placeholders)
- [ ] Copy text matches Figma verbatim
- [ ] Button styles match (fill vs outline, colors, shadows)
- [ ] Card treatments match (shadow, border-radius, padding)
- [ ] Section spacing matches Figma padding/gap values
- [ ] Side-by-side screenshot comparison done at desktop width
