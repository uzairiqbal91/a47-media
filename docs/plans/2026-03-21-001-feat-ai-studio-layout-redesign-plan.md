---
title: "feat: AI Videos & Images Layout Redesign — Three Figma Options"
type: feat
status: active
date: 2026-03-21
origin: docs/brainstorms/2026-03-21-ai-studio-layout-redesign-requirements.md
---

# feat: AI Videos & Images Layout Redesign — Three Figma Options

## Overview

Redesign the layout of `/dashboard/ai-videos` and `/dashboard/ai-images` to optimize for the actual user workflow: **prompt → generate → wait → view → refine (80%) / download (20%)**. The current bottom-bar layout wastes viewport on the prompt area, hides advanced settings poorly, and makes the gallery hard to scan.

The deliverable is **Figma frames** (via Figma MCP) showing three layout options at 1440px desktop. After stakeholder review, one layout per page will be selected for implementation.

## Problem Statement / Motivation

(see origin: `docs/brainstorms/2026-03-21-ai-studio-layout-redesign-requirements.md`)

- Prompt bar + settings consume ~50% of viewport, leaving insufficient gallery space
- Advanced settings expand upward with no clear dismiss affordance
- Gallery requires scrolling to scan 20-50 items
- The creation → wait → view → refine loop is spatially awkward (prompt at bottom, results at top)
- Video and image pages have different workflow complexity but use the same layout pattern

## Proposed Solution

Create three distinct layout options in Figma for comparison. Video and image pages may adopt different layouts since video has a heavier parameter/refinement workflow.

### Layout Option A: Optimized Bottom Bar

**Pattern**: Gallery above, compact prompt bar pinned to bottom (~100-120px collapsed)
**Reference**: Runway, Pika, Sora

```
+----------------------------------------------------------+
|  Header: "My Videos" + count                    [credits] |
+----------------------------------------------------------+
|                                                            |
|   Gallery Grid (fills viewport, ~75% of screen height)    |
|   4 cols at 1440px, aspect-video cards                    |
|   Processing items: shimmer + queue position + elapsed    |
|                                                            |
|                        [2 generating... pill]  ← floating |
+----------------------------------------------------------+
|  [📷][📷] Describe your video...  [⬜⬛🔲] [5s|10s] [▶ Generate · 3cr] |
|  ↳ Advanced ▾ (popover anchored to bar, overlays gallery) |
+----------------------------------------------------------+
```

**Key design decisions:**
- Frame upload slots (first/last frame) as compact 32x32 thumbnails inline with prompt
- Aspect ratio as icon pills, duration as segmented control — all in the bar
- Advanced settings in a **popover/dropdown** anchored to the bar (NOT expanding the bar)
- Reference image upload in the popover, not the main bar
- Generate button with credit cost always visible at far right

**Video-specific**: Aspect ratio pills + duration segmented control + frame upload slots
**Image-specific**: Aspect ratio pills + reference image thumbnail + size dropdown

### Layout Option B: Left Panel + Right Gallery

**Pattern**: Fixed left sidebar (~340px) for all creation controls, gallery fills right
**Reference**: Kling AI, Leonardo AI

```
+----------------------------------------------------------+
|  Header: "My Videos" + count                    [credits] |
+----------+-----------------------------------------------+
|          |                                               |
| Prompt   |   Gallery Grid (fills right area)             |
| textarea |   3 cols at ~860px available width            |
|          |   aspect-video cards                          |
| ──────── |                                               |
| Settings |             [2 generating... pill]  ← floating|
| (always  |                                               |
|  visible)|                                               |
| ──────── |                                               |
| Advanced |                                               |
| (toggle) |                                               |
| ──────── |                                               |
| [▶ Generate · 3cr]                                       |
+----------+-----------------------------------------------+
```

**Key design decisions:**
- Left panel scrolls independently if settings overflow
- Frequently-used settings always visible (no toggle needed)
- Advanced settings in a collapsible section within the panel
- Frame uploads as larger slots (64x64) with drag-and-drop feel
- Panel uses `flex-shrink-0 w-[340px]` (per CSS learning: percentage widths need parent with defined width)

**Video-specific**: Prompt + frame uploads + aspect ratio + duration + model selector visible. Negative prompt, seed, resolution, quantity, audio behind "Advanced"
**Image-specific**: Prompt + reference image + aspect ratio + size visible. Negative prompt, watermark behind "Advanced"

### Layout Option C: Top Prompt + Full Gallery

**Pattern**: Compact prompt row at top (~80px), entire viewport below is gallery
**Reference**: Midjourney, Ideogram

```
+----------------------------------------------------------+
|  Header: "My Videos" + count                    [credits] |
+----------------------------------------------------------+
| [📷][📷] Describe your video... [⬜⬛🔲] [5s|10s] [⚙] [▶ Generate] |
+----------------------------------------------------------+
|                                                            |
|   Gallery Grid (fills remaining viewport, ~80% height)    |
|   4 cols at 1440px, aspect-video cards                    |
|                                                            |
|   Maximum gallery visibility — most scannable option       |
|                                                            |
|                        [2 generating... pill]  ← floating |
+----------------------------------------------------------+
```

**Key design decisions:**
- Single-row prompt with inline chips for aspect ratio + duration
- Gear icon opens a **dropdown panel** below the prompt row (overlays gallery top)
- Frame uploads and reference image accessible via the gear dropdown
- Smallest prompt area = maximum gallery real estate
- Trade-off: less prompt text visible (single line vs multiline)

**Video-specific**: Inline chips for aspect ratio + duration. Frame uploads + advanced in dropdown.
**Image-specific**: Inline chips for aspect ratio + size. Reference image + advanced in dropdown.

## Technical Approach

### Phase 1: Figma Design Generation

Use the Figma MCP `generate_figma_design` tool to create the layout frames. Per institutional learning, **split into individual per-page HTML files at 1440x900px** — the Figma MCP chokes on multi-frame HTML documents.

#### Frames to produce (12 total):

**AI Videos (6 frames):**
1. Option A — Default (gallery with ~25 items + compact bottom bar)
2. Option A — Advanced settings popover open
3. Option B — Default (left panel + gallery with ~25 items)
4. Option B — Advanced settings expanded in panel
5. Option C — Default (top prompt + full gallery with ~25 items)
6. Option C — Settings dropdown open

**AI Images (6 frames):**
7. Option A — Default (masonry gallery + compact bottom bar)
8. Option A — Advanced settings popover open
9. Option B — Default (left panel + masonry gallery)
10. Option B — Advanced settings expanded in panel
11. Option C — Default (top prompt + full masonry gallery)
12. Option C — Settings dropdown open

#### Design specifications per frame:

- **Viewport**: 1440 x 900px
- **Sidebar**: 80px navy (#12122E) strip on left (collapsed state)
- **Header**: 80px height, white background
- **Content area**: 1360px wide x 740px tall (after sidebar + header)
- **Brand colors**: Red #FF3C51 (primary/accent), Navy #12122E (sidebar/dark surfaces)
- **Fonts**: Saira Semi Condensed for headings (600 weight), Montserrat for body (400/500)
- **Card radius**: `4px` for gallery cards (per design system), `12px` for prompt bar/panels
- **Gallery cards**: Show mix of completed (thumbnail), processing (shimmer + spinner), and failed (red error state) items
- **Processing indicator**: Floating pill "2 generating..." in top-right of gallery area

#### HTML template structure per frame:

Each frame is a self-contained HTML file with inline Tailwind CSS that renders the layout at exactly 1440x900. The Figma MCP converts this to a Figma frame.

```
design-ref/ai-studio-redesign/
├── video-option-a-default.html
├── video-option-a-settings.html
├── video-option-b-default.html
├── video-option-b-settings.html
├── video-option-c-default.html
├── video-option-c-settings.html
├── image-option-a-default.html
├── image-option-a-settings.html
├── image-option-b-default.html
├── image-option-b-settings.html
├── image-option-c-default.html
└── image-option-c-settings.html
```

### Phase 2: Stakeholder Review

Present the Figma frames for comparison. Annotate each option with:
- Pros/cons for the specific page (video vs image)
- Gallery item count visible above the fold
- Settings accessibility score (clicks to reach each setting)
- How it handles the key contradictions (see below)

### Phase 3: Implementation (after selection)

Deferred to a separate plan after layout selection. Will follow the established component decomposition pattern: `page.tsx` (server auth + data) → client orchestrator (state) → child components.

## Technical Considerations

### Layout-Specific Contradictions to Address in Figma

1. **Option A (Bottom Bar) — settings overflow**: At ~1200px content width (1440 - 80 sidebar - 160 padding), the bar must fit: prompt input (~400px) + frame uploads (~80px) + aspect ratio (~120px) + duration (~100px) + generate button (~140px) = ~840px minimum. Feasible but tight. Image page is simpler (fewer inline controls).

2. **Option B (Left Panel) — gallery width**: 340px panel leaves ~860px for gallery. At 3 columns with gap, each card is ~270px wide × ~152px tall (16:9). Visible above fold: ~3 cols × 4 rows = 12 items. Acceptable for the 20-50 range.

3. **Option C (Top Prompt) — prompt capacity**: Single-line prompt limits visible text. Need a "expand" affordance or auto-expand on focus. Trade-off for maximum gallery space.

### CSS Implementation Gotchas (from institutional learnings)

- **Never use `createPortal`** for panel communication — CSS inheritance breaks, AnimatePresence fails (see origin: `wizard-right-panel-context-redesign.md`)
- **Never animate panel widths** — triggers reflow on every frame. Use fixed splits.
- **Percentage widths need parent with defined width** + `flex-shrink-0` (see origin: `chat-panel-width-collapse-wrapper-div.md`)
- **React.Fragment siblings in flex-row** cause mobile layout breaks (see origin: `mobile-sidebar-blank-column-flex-layout.md`)
- **If adopting Left Panel (Option B)**, use the callback pattern: parent owns panel state via `useState<ReactNode>`, children call `onRightPanelUpdate(content, key)`, parent wraps in `AnimatePresence mode="wait"`. Fixed splits (40/60 or 60/40) preferred.

### Existing Behavior Preserved

These behaviors are already implemented and must NOT regress:
- Video card 3-state rendering: processing/failed/cancelled with error categorization labels and credit refund badges
- Image card 3-state rendering: processing/failed/completed with hover overlay actions
- SSRF validation on frame/reference URLs
- Rate limits: max 4 concurrent images, 20/day per user
- Credit billing: upfront deduction with refund on failure
- Hooks ordering (no early returns before hooks — P1 fix from PR #121)
- Soft-delete rate limiting counts submissions not surviving rows

### Settings Inventory

**AI Videos — Always Visible:**
| Setting | Control Type | Approx Width |
|---------|-------------|-------------|
| Aspect ratio | Icon pills (landscape/portrait/square) | 120px |
| Duration | Segmented control (5s/10s) | 100px |
| First frame upload | Thumbnail slot (32-64px) | 40-70px |
| Last frame upload | Thumbnail slot (32-64px) | 40-70px |
| Generate button | Button with credit cost | 140px |

**AI Videos — Advanced (behind toggle):**
Model selection, negative prompt, seed, resolution, quantity, audio toggle, reference image, motion controls

**AI Images — Always Visible:**
| Setting | Control Type | Approx Width |
|---------|-------------|-------------|
| Aspect ratio / size | Dropdown or pills | 100px |
| Reference image | Thumbnail slot | 50px |
| Batch count | Small dropdown (×1-×4) | 60px |
| Generate button | Button with remaining quota | 160px |

**AI Images — Advanced (behind toggle):**
Negative prompt, watermark toggle

### Gallery Grid Specifications

**AI Videos** (uniform grid, 16:9 aspect ratio):
- Option A/C: `grid-cols-4` at 1440px → ~4 cols × 3.5 rows visible = ~14 items above fold
- Option B: `grid-cols-3` at ~860px → ~3 cols × 3.5 rows = ~10-12 items above fold

**AI Images** (masonry layout, mixed aspect ratios):
- Option A/C: `columns-4` at full width → ~16-20 items visible
- Option B: `columns-3` at ~860px → ~12-15 items visible

### Floating Processing Indicator

- Position: Top-right corner of gallery area, `fixed` or `sticky`
- Trigger: Appears when any processing item scrolls out of viewport
- Content: "[spinner] N generating..." pill with `bg-card/90 backdrop-blur border shadow-lg`
- Click: Scrolls to top of gallery
- Z-index: Below lightbox (`z-50`), above gallery (`z-20`)

### Empty State

When gallery has zero items:
- Centered illustration + "Generate your first video/image" CTA
- Prompt area remains in its standard position per layout
- Optional: example prompts as clickable chips

## Acceptance Criteria

### Figma Deliverables
- [ ] 12 Figma frames generated (6 video + 6 image, 2 states each across 3 options)
- [ ] Each frame at 1440 x 900px with 80px sidebar + 80px header
- [ ] A47 brand colors (#FF3C51 red, #12122E navy) and fonts (Saira Semi Condensed, Montserrat) applied
- [ ] Gallery shows mix of completed, processing, and failed item states
- [ ] Floating "N generating" indicator visible in at least one state per option
- [ ] Settings popover/dropdown/panel clearly shown in the "settings open" state
- [ ] Frame uploads and reference image slots visible in the appropriate contexts

### Layout Quality
- [ ] Each option shows at least 8-12 gallery items visible above the fold (R3)
- [ ] Prompt input area consumes no more than 20% of viewport in collapsed state
- [ ] Advanced settings can be opened and dismissed without losing gallery visibility (R4)
- [ ] Frequently-used settings (aspect ratio, duration, frame uploads) accessible without any toggle (R2)

### Annotations
- [ ] Each option annotated with pros/cons for video vs image use
- [ ] Gallery item count above the fold noted per option
- [ ] Key trade-offs documented (prompt space vs gallery space vs settings accessibility)

## Dependencies & Risks

### Dependencies
- Figma MCP tools (`generate_figma_design`) must be accessible and working
- A47 Figma workspace must be available for frame creation

### Risks
- **Figma MCP throughput**: Each `generate_figma_design` call takes 20-30+ seconds and may fail on complex HTML. Mitigation: keep HTML simple, split into individual files, retry on failure.
- **Font rendering in Figma**: Custom fonts (Saira Semi Condensed, Montserrat) may not render correctly in Figma MCP. Mitigation: use web-safe fallbacks in HTML, annotate correct fonts in the Figma frames.
- **Layout Option A (Bottom Bar) may be infeasible** for video page due to horizontal space constraints. Mitigation: the Figma mockup will expose this — it's better to discover it now than during implementation.

## Success Metrics

- Stakeholder selects a layout per page within one review cycle
- Selected layout shows measurable improvement: 2-3x more gallery items visible above fold vs current design
- User flow from prompt → generate → view → refine requires no spatial "jumping" (linear top-to-bottom or left-to-right flow)

## Sources & References

### Origin
- **Origin document:** [docs/brainstorms/2026-03-21-ai-studio-layout-redesign-requirements.md](docs/brainstorms/2026-03-21-ai-studio-layout-redesign-requirements.md) — Key decisions: three layout options for comparison, different layouts allowed per page, frequently-used settings surfaced, lightbox preserved, refinement is the primary loop (80% refine vs 20% download)

### Internal References
- Component structure: `src/components/ai-videos/AiVideoStudio.tsx`, `src/components/ai-images/AiImageStudio.tsx`
- Design tokens: `src/app/globals.css` (CSS variables), `tailwind.config.ts` (font families, brand colors)
- Dashboard shell: `src/app/dashboard/layout.tsx` (sidebar 80px, header 80px, content padding)
- Layout pattern precedent: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
- CSS gotchas: `docs/solutions/ui-bugs/chat-panel-width-collapse-wrapper-div.md`, `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md`
- P1 fixes to preserve: `docs/solutions/code-review/ai-image-studio-pr121-p1-p2-fixes.md`
- Figma MCP workflow: `docs/solutions/integration-issues/figma-mcp-html-capture-per-page-split.md`
- Previous visual redesign brainstorm (superseded): `docs/brainstorms/2026-03-20-ai-studio-visual-redesign-brainstorm.md`

### External References
- Competitor UX research: Runway (chat mode), Pika, Sora, Kling AI, Leonardo AI, Midjourney, Ideogram, Hailuo
- Layout patterns: Bottom Bar (Runway/Pika/Sora), Left Panel (Kling/Leonardo), Top Prompt (Midjourney/Ideogram)
