---
title: Marketing Landing Pages - Figma-to-React Pixel-Perfect Rendering Challenges
category: ui-bugs
date: 2026-03-24
tags:
  - figma-to-code
  - css-positioning
  - svg-rendering
  - layout-composition
  - tailwind
  - next-image
severity: medium
component:
  - Hero section image composition
  - "One Input, Everything Else" content bubbles with connector lines
  - Problem statement section (woman on circle with chart overlay)
symptoms:
  - "Hero: images not centered, z-ordering issues, content clipping with overflow-hidden"
  - "Content bubbles: SVG line elements rendered as gray stripes; bubble backgrounds stretched; icons floating outside circles"
  - "Woman section: image cropping percentages not matching Figma via object-cover"
  - "Secondary: brand logos stretched, gradient fades wrong, CTA text wrapping"
related:
  - docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md
  - docs/solutions/integration-issues/figma-mcp-html-capture-per-page-split.md
  - docs/plans/2026-03-24-001-feat-marketing-landing-pages-plan.md
---

# Marketing Landing Pages: Figma-to-Code Rendering Challenges

## Overview

Building the A47 Media marketing site from a Figma design file required ~10 iterations to achieve pixel-perfect fidelity. Three sections proved especially challenging due to fundamental differences between how Figma composes layouts vs. how CSS renders them. This document captures each challenge, the failed approaches, and the working solutions.

---

## Challenge 1: Hero Image Composition

### Symptom

Hero images (man celebrating, UI mockups, AI icon, red arrow) were not centered on the page, had wrong z-ordering, and the man's head was clipped at the top.

### Root Cause

Figma uses a **CSS Grid overlay** where all 5 elements occupy the same grid cell (`col-1, row-1`) with different `margin-left` / `margin-top` values. This grid auto-sizes to ~1026px based on the widest element. The initial implementation used arbitrary `calc(50% +/- offset)` absolute positioning that didn't match Figma's grid-based composition model.

The man's photo container had `overflow-hidden` with `h-[469px]`, which clipped the top of his head since the image was shifted with `left-[-9.55%]` for cropping.

### Investigation Steps (What Didn't Work)

1. **calc(50%) positioning** - Images off-center because offsets didn't account for Figma's grid auto-sizing
2. **Flattened composite PNG** - Exported the entire composition as one image, but lost the arrow and AI icon SVGs (they didn't render in the export)
3. **Arbitrary absolute positions** - Eyeballed positions instead of extracting exact Figma values

### Working Solution

Extract exact Figma grid margins and use them as absolute positions within a **fixed-width centered container** matching the grid's auto-sized width (1026px):

```tsx
<div className="relative mx-auto mt-[40px] h-[469px] w-[1026px]">
  {/* Layer 1: Arrow flow - ml-619 from Figma */}
  <img src="/marketing/illustrations/arrow-flow.svg"
    className="absolute top-[37px] left-[619px] h-[202px] w-[304px]" />

  {/* Layer 2: Curved arrow - ml-227 */}
  <div className="absolute top-[138px] left-[227px] h-[271px] w-[799px] overflow-hidden">
    <img src="/marketing/illustrations/arrow-group.svg" className="h-full w-full" />
  </div>

  {/* Layer 3: AI icon - ml-704 */}
  <img src="/marketing/illustrations/ai-icon.svg"
    className="absolute top-[11px] left-[704px] h-[188px] w-[188px]" />

  {/* Layer 4: UI mockup - ml-0 */}
  <Image src="/marketing/photos/hero-ui-design.png"
    className="absolute top-[14px] left-0 h-[455px] w-[455px] object-cover" />

  {/* Layer 5: Man photo - ml-200, z-10 to be topmost */}
  <div className="absolute top-[-30px] left-[200px] z-10 h-[499px] w-[704px]">
    <Image src="/marketing/photos/hero-main.png"
      className="absolute top-0 left-[-9.55%] h-full w-[119.18%] max-w-none object-contain object-bottom"
      priority />
  </div>
</div>
```

### Key Insight

**Figma's CSS Grid overlay != simple absolute positioning.** The correct approach is to extract the exact `margin-left` and `margin-top` values from each grid cell item and use them as `left` and `top` in absolute positioning within a container whose width matches the Figma grid's auto-calculated width.

For the head clipping: increase container height by 30px (`h-[499px]`) and offset up with `top-[-30px]`. Use `object-contain object-bottom` instead of `object-cover` to preserve the full image including the head.

---

## Challenge 2: "One Input, Everything Else" Section

### Symptom

Connecting lines between the center card and content bubbles rendered as **gray vertical stripes**. Bubble backgrounds appeared as **huge stretched ovals**. Icons floated outside their circles instead of being centered inside them.

### Root Cause

Three distinct failures:

1. **Gray stripes**: Figma exported line assets as SVGs. Placing them in `h-0` containers with CSS rotation transforms caused browsers to stretch/tile them vertically (zero-height SVG rendering bug).
2. **Stretched ovals**: Ellipse SVG backgrounds used negative CSS insets (e.g., `inset-[-4%_-23%_-42%_-23%]`) that expanded far beyond container bounds, making small circles into massive ellipses.
3. **Icons outside bubbles**: Icons were absolutely positioned independently of their ellipse backgrounds, so they didn't stay centered within the circles.

### Investigation Steps (What Didn't Work)

1. **SVG images in h-0 rotated containers** - Rendered as gray vertical stripes (browser SVG bug with zero height)
2. **Pure CSS divs with bg-color and rotation** - Lines misaligned at wrong angles
3. **SVG viewBox with `<line>` elements** - Lines worked, but ellipse backgrounds with negative insets still rendered as huge stretched ovals
4. **Flattened composite PNG** - Text labels baked into image, big gap between heading and graphic, not maintainable
5. **Ellipse SVGs with `overflow-hidden`** - Still rendered incorrectly due to the SVG's own internal coordinate system

### Working Solution

Replace ellipse SVGs + separate icons with **simple white circle divs** containing centered icons. Use **inline SVG with viewBox** for connecting lines:

```tsx
{/* Bubbles: white circles with shadow + centered icons */}
<div className="absolute top-[186px] left-[282px] flex h-[132px] w-[132px]
  items-center justify-center rounded-full bg-white
  shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
  <img src="/marketing/icons/play.svg" className="h-[56px] w-[56px]" />
</div>
<div className="absolute top-[329px] left-[316px]
  font-['Montserrat'] text-[20px] font-bold">Video</div>

{/* Lines: SVG viewBox matching section dimensions */}
<svg viewBox="0 0 1571 768" fill="none"
  className="pointer-events-none absolute inset-0">
  <line x1="507" y1="306" x2="414" y2="252" stroke="#DADBE5" strokeWidth="1.5" />
  <line x1="507" y1="412" x2="283" y2="458" stroke="#DADBE5" strokeWidth="1.5" />
  {/* ... more lines from card edges to bubble centers */}
</svg>
```

### Key Insight

1. **Never place SVG images in zero-height containers** - browsers cannot reliably render SVGs when the container has `h-0`.
2. **Don't use Figma's negative-inset ellipse backgrounds** - they work in Figma's renderer but not in browsers. Use CSS `rounded-full bg-white shadow` instead.
3. **Use inline `<svg viewBox>` for connecting lines** - the viewBox dimensions should match the section's pixel dimensions (1571x768). Use `<line>` elements with exact coordinates calculated from the card edges to bubble centers.
4. **Keep text labels as separate HTML elements** - never bake them into images.

---

## Challenge 3: Problem Statement (Woman on Circle)

### Symptom

The right-side image composition (woman standing in front of a green circle with chart overlay and purple semicircle) looked completely different from the Figma design.

### Root Cause

The Figma API exports **individual layers separately**, not composed visuals. The main image (`platform-preview.png`) needed extreme cropping that CSS `object-cover` couldn't replicate. In Figma, the image was displayed at **233.24% of its container width** and offset **-91.39% to the left** - these are percentage-based transforms that `object-cover` + `object-position` cannot express.

### Working Solution

Replicate the exact Figma cropping percentages using inline styles:

```tsx
<div className="absolute top-0 left-[662px] h-[557px] w-[708px] overflow-hidden">
  <Image
    src="/marketing/photos/platform-preview.png"
    width={1652} height={929}
    className="absolute max-w-none"
    style={{
      width: '233.24%',
      height: '166.77%',
      left: '-91.39%',
      top: '-5.83%'
    }}
  />
</div>
```

### Key Insight

When Figma exports images with complex cropping, extract the **exact percentage values** from the Figma design context output. These values are the ratio of image dimensions to container dimensions. Use inline `style` with percentage-based `width`, `height`, `left`, `top` instead of trying to approximate with `object-cover` + `object-position`.

Formula: If Figma shows `w-[X%] left-[Y%]`, these are `(source_width / container_width * 100)%` and the offset to show the correct portion.

---

## Secondary Issues & Fixes

### Brand Logos Stretched Horizontally
**Cause**: SVG files without intrinsic aspect ratios. Using `h-[59px] w-auto` caused stretching because the SVG had no viewBox-based aspect ratio.
**Fix**: Use explicit width AND height from Figma with absolute positioning:
```tsx
<div className="absolute top-[9px] left-0 h-[59px] w-[207px]">
  <img src="/marketing/logos/daman-markets.svg" className="h-full w-full" />
</div>
```

### Teal Section Gradient Missing Midpoint
**Cause**: Figma's `from-1/2` gradient stop means "hold the starting color for 50% before transitioning". Missing `from-50%` in Tailwind.
**Fix**: Add `from-50%` to gradient classes:
```tsx
{/* Top: solid page bg for 50%, then fades to transparent */}
<div className="bg-gradient-to-b from-[#FAFAFC] from-50% to-transparent" />
{/* Bottom: transparent for 50%, then fades to page bg */}
<div className="bg-gradient-to-b from-transparent from-50% to-[#FAFAFC]" />
```

### Purple CTA Title Wrapping to Two Lines
**Cause**: Container max-width too narrow for 64px text at full width.
**Fix**: Remove `max-w-[777px]` constraint and add `whitespace-nowrap`.

### Asset Format Mismatch
**Cause**: Figma API exported ~38 assets as SVGs with `.png` extension.
**Fix**: Batch validate and rename:
```bash
find public/marketing -name "*.png" -exec sh -c \
  'file "$1" | grep -q "SVG" && mv "$1" "${1%.png}.svg"' _ {} \;
```

---

## Prevention Checklist for Future Figma-to-Code Projects

### Before Writing Code
- [ ] Download ALL assets before writing any component code
- [ ] Validate MIME types vs. file extensions (`file -b` on all assets)
- [ ] Rename incorrectly-formatted files (SVGs with .png extension)
- [ ] Export reference screenshots at target viewport width

### During Implementation
- [ ] Extract exact pixel values from Figma design context (don't eyeball)
- [ ] For grid overlays: use container width matching Figma's auto-sized grid
- [ ] SVGs: always set explicit `width` and `height` attributes
- [ ] Images with complex crops: use inline style percentages, not object-cover
- [ ] Logos: constrain BOTH width AND height to prevent stretching
- [ ] Gradients: use explicit `from-50%` for midpoint stops
- [ ] Never use `h-0` containers for SVG elements

### Testing
- [ ] Screenshot at exact Figma viewport width (1571px) and compare
- [ ] Check SVG rendering on Safari (different from Chrome)
- [ ] Verify no clipping on images with overflow-hidden containers
- [ ] Test hover animations on all interactive elements

---

## Cross-References

- [Marketing Route Group Architecture](../architecture-issues/nextjs-marketing-route-group-figma-first-build.md) - Route group pattern, Figma-first styling discipline
- [Figma MCP HTML Capture Guide](../integration-issues/figma-mcp-html-capture-per-page-split.md) - Per-page asset export technique
- [Marketing Landing Pages Plan](../../plans/2026-03-24-001-feat-marketing-landing-pages-plan.md) - Original implementation plan
