---
date: 2026-03-21
topic: ai-studio-layout-redesign
---

# AI Videos & Images — Layout Redesign

## Problem Frame

The current /ai-videos and /ai-images pages have layout problems that fight how users actually work:

- **Prompt bar dominates the viewport** — On desktop, the prompt area + settings take ~50% of screen height, leaving little room for the gallery
- **Advanced settings push content off-screen** — Expanding settings pushes the form upward with no clear way to collapse it
- **Gallery requires scrolling to scan** — With 20-50 items, users can't see their generations at a glance
- **The creation → wait → view → refine loop is awkward** — The prompt is at the bottom, results are at the top, and the user bounces between them

The lightbox + refinement chat sidebar is already good and should be preserved. The problem is the **initial page layout** (prompt input area + gallery arrangement).

## Requirements

### R1. Three Layout Options in Figma (Desktop Only)

Produce three distinct layout options as interactive Figma frames for comparison:

**Option A: Optimized Bottom Bar** (evolution of current pattern)
- Compact prompt bar pinned to bottom (~120px collapsed)
- Aspect ratio (icon pills) + duration (segmented control) + frame upload slots always visible inline
- Advanced settings expand in a popover/dropdown anchored to the bar — NOT pushing content
- Gallery fills remaining viewport above, optimized for 20-50 items at a glance
- Reference: Runway, Pika, Sora

**Option B: Left Panel + Right Gallery**
- Fixed left sidebar (~350px) with prompt textarea, frame uploads, and frequently-used settings always visible
- Advanced/rare settings in a collapsible section within the panel
- Gallery grid fills the right ~70% of viewport
- Reference: Kling AI, Leonardo AI

**Option C: Top Prompt + Full Gallery**
- Compact prompt row at top (~80px) with inline settings chips
- Frame uploads and advanced settings in a dropdown/popover from the prompt row
- Entire viewport below is gallery — maximum scan-ability
- Reference: Midjourney, Ideogram

### R2. Frequently-Used Settings Always Accessible

For all three layouts, these settings must be visible or one-click accessible (not buried):
- Aspect ratio (visual icon pills: landscape/portrait/square)
- Duration (segmented control: 5s/10s)
- First frame / last frame upload slots
- Reference image upload
- Generate button with credit cost

These should be tucked behind an "Advanced" toggle:
- Model selection
- Negative prompt
- Seed / motion controls
- Resolution
- Quantity
- Audio toggle
- Watermark

### R3. Gallery Optimized for 20-50 Items

- Reverse-chronological, newest first
- Cards large enough to identify content at a glance without clicking
- Processing items show: spinner + queue position + elapsed time
- Failed items show: error state + retry action
- Completed items: hover-to-preview (video auto-play, image zoom)
- Click opens existing lightbox

### R4. Processing State Visibility

- When generations are in-progress and user scrolls past them, show a floating indicator (e.g., "2 generating..." pill) that anchors to viewport
- Clear visual distinction between pending (queued), processing (active), and completed states

### R5. Video Page May Differ from Image Page

- Each page can use whichever of the three layout patterns fits best
- Video page has more parameters and a heavier refinement loop
- Image page is simpler (fewer settings, faster generation)
- The chosen layouts should feel like siblings (shared design language) even if structurally different

### R6. Preserve Existing Lightbox + Refinement Chat

- The fullscreen lightbox with video/image display is good — keep it
- The refinement chat sidebar within the lightbox is good — keep it
- The "view → refine → regenerate" loop is the primary post-generation workflow (80% of users refine rather than download directly)
- No changes needed to lightbox/refinement UX in this redesign

### R7. Figma Deliverable Format

- Each layout option as a separate Figma frame (desktop viewport: 1440px wide)
- Show two states per layout: (a) default/collapsed and (b) with advanced settings open
- Use existing A47 brand colors (Red #FF3C51, Navy #12122E) and fonts (Saira Semi Condensed headings, Montserrat body)
- Include both the AI Videos and AI Images variants for each layout option
- Total: up to 6 layout frames (3 options x 2 pages), though images and videos may share a pattern

## Scope Boundaries

- **Desktop only** — mobile/tablet responsiveness deferred to implementation
- **Layout and arrangement only** — not a full visual/brand redesign (colors, typography, component styling stay as-is)
- **No API/backend changes** — purely frontend layout restructuring
- **No changes to lightbox or refinement chat** — these are preserved as-is
- **Supersedes** `2026-03-20-ai-studio-visual-redesign-brainstorm.md` for layout decisions (that doc focused on visual polish; this one focuses on structural layout and UX flow)

## Success Criteria

- User can see their prompt input and at least 8-12 gallery items simultaneously on a 1440px desktop screen
- Advanced settings can be accessed and dismissed without losing sight of the gallery
- Processing status is visible even when scrolled away from in-progress items
- The prompt → generate → wait → view → refine flow feels linear and natural, not bouncy

## Key Decisions

- **Three layout options for comparison**: Bottom bar, left panel, and top prompt — all will be mocked in Figma before choosing
- **Different layouts allowed per page**: Video (heavier workflow) and images (simpler) may use different patterns
- **Frequently-used settings surfaced**: Aspect ratio, duration, frame uploads always visible; everything else behind "Advanced"
- **Lightbox + refinement chat preserved**: These work well and are not in scope for change
- **Refinement is the primary loop**: 80% of users refine after viewing, so the view → refine path must be frictionless

## Outstanding Questions

### Deferred to Planning
- [Affects R1][Technical] Exact Figma file/project to create frames in — or should we create a new file?
- [Affects R3][Needs research] Optimal grid column count per layout to show 8-12 items above the fold at 1440px
- [Affects R4][Technical] Best approach for the floating "N generating" indicator — toast, fixed pill, or sidebar badge?

## Next Steps

-> /ce:plan for structured implementation planning, or proceed directly to Figma design generation
