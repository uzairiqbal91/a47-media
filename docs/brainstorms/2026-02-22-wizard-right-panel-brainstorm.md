# Brainstorm: Content Wizard Right Panel Redesign

**Date**: February 22, 2026
**Status**: Draft
**Related**: Content Wizard (`/src/components/wizard/ContentWizard.tsx`), Lens QA Wizard pattern (`/src/components/lens/LensQAWizard.tsx`)

---

## What We're Building

Redesign the Content Wizard's right panel (DynamicHub) to be actively useful rather than decorative. Currently the right panel shows small placeholder cards throughout most of the 6-step wizard — storyboard and generated content are entirely crammed into the left panel.

**Design philosophy**: Hybrid approach.
- **Steps 1-3** (Select Source, Select Format, House Lens): Right panel acts as a **context accumulator** — building up a summary of selections as the user progresses.
- **Steps 4-6** (Story Angles, Storyboard, Generate): Right panel becomes the **main content stage** — showing detailed previews, editable content, and generated output.

---

## Key Decisions

### Layout & Split Ratio

- **Steps 1-3**: 50/50 split
- **Steps 4-6**: 40/60 split (right-heavy, right becomes the main stage)
- Smooth animated transition when crossing from Step 3 to Step 4
- Mobile: Right panel remains hidden (`md:` breakpoint); all content stays accessible in the left panel on mobile

### Loading States (Steps 4-6)

- Skeleton placeholders matching expected output shape
- Multi-step progress indicator (like current angle generation: "Analyzing article, Generating options, Scoring, Finalizing")
- Content fades in as it arrives, replacing skeletons progressively

---

## Step-by-Step Design

### Step 1 — Select Source

| Left Panel | Right Panel |
|---|---|
| Article browse grid / keyword search UI (current) | Simple article summary card (current approach, kept simple) |

**Notes**: Keep Step 1 essentially unchanged for this iteration. AI insights were considered but deferred — the current article summary card is sufficient. The real value of the redesign starts at Step 2.

**Empty state**: Before an article is selected, show a subtle prompt: "Select an article to continue" with a muted icon. Minimal but intentional — not a decorated placeholder.

### Step 2 — Select Format

| Left Panel | Right Panel |
|---|---|
| Format cards grouped by category (current) | Static format layout sketch for selected/hovered format |

**Right panel details**:
- Pre-built visual diagrams for each format type showing structural blueprint:
  - **Carousel**: Slide thumbnail grid showing layout positions
  - **Video**: Timeline visualization with acts/segments
  - **Audio**: Waveform/segment timeline with duration markers
  - **Text**: Document outline layout (headline, sections, CTA)
  - **Infographic**: Visual hierarchy preview
- Updates instantly on hover or selection — no API calls needed
- Shows format specs (duration, word count, slide count) alongside the visual
- Implementation format (HTML/CSS vs SVG) deferred to planning phase

**Empty state**: Before a format is selected, show a neutral prompt: "Choose a format to see its structure". When the article was already selected in Step 1, show the article summary card compactly at the top (context starts accumulating).

### Step 3 — House Lens

| Left Panel | Right Panel |
|---|---|
| Lens card grid (current) | Accumulated selections "recipe card" |

**Right panel details**:
- Stacked summary of all selections so far:
  1. **Article**: Headline + one-line summary + category badge
  2. **Format**: Format name + structure sketch thumbnail
  3. **Lens**: Lens name + brand voice excerpt + tone keywords
- Visual treatment: Clean card stack or vertical timeline
- This is the "pre-flight checklist" before AI generation begins in Step 4

**Empty state**: Before a lens is selected, show the article + format selections already accumulated, with a prompt: "Apply a House Lens to complete your setup".

### Step 4 — Story Angles

| Left Panel | Right Panel |
|---|---|
| Compact angle title list (radio-style selection) | Full detail of selected angle |

**Right panel details**:
- When an angle is selected on the left, the right shows:
  - Full thesis statement
  - Rationale (why this angle works)
  - Key focus areas (bullet list)
  - Engagement potential indicator (high/medium/low)
  - Lens alignment score (strong/moderate)
- Left panel simplifies from current bulky cards to a lean selectable list (title + one-line summary + engagement badge)
- Version navigation and regenerate controls stay on the left
- **This is where the split transitions from 50/50 to 40/60**

### Step 5 — Storyboard (Master-Detail Pattern)

| Left Panel | Right Panel |
|---|---|
| Compact storyboard outline (clickable section list) | Full section detail + inline editing |

**Right panel details**:
- **Left panel becomes a table of contents**:
  - Section/beat titles as clickable list items
  - Active section highlighted
  - Version navigation + regenerate controls at the bottom
- **Right panel is the editing workspace**:
  - Selected section shown in full detail
  - Inline editing with toggle (view mode / edit mode)
  - Format-specific fields (video: shot type, narration, etc. | audio: timing, script | text: heading, outline | graphic: headline, body, layout)
  - Save/cancel edit controls
  - Previous/next section navigation within the right panel
- No drag-to-reorder — keep it simple with a clickable list only

### Step 6 — Generate Content

| Left Panel | Right Panel |
|---|---|
| Refinement controls + actions | Generated content output |

**Right panel details** — the generated content is the star:
- **Carousel**: Slide previews with images (progressive loading, polling progress bar)
- **Text**: Formatted article with headings, body, CTA
- **Audio**: Audio player + script display
- **Infographic**: Generated images with download controls
- Metadata bar: word count, reading time, format badge

**Left panel becomes the control panel**:
- 6 refinement presets (Shorter, Longer, Casual, Formal, Add Data, More Story)
- Version navigation (previous/next)
- Save & View in History
- Create Another
- Copy to clipboard
- Figma rendering controls (if template linked)
- Image download controls (individual + batch)

---

## Migration Strategy

Incremental rollout — each step's right panel can be redesigned independently:

1. **Phase 1**: Steps 4-6 (highest impact — currently showing static placeholders)
2. **Phase 2**: Steps 1-3 (context accumulator — enhancement, not a fix)
3. **Phase 3**: Polish — layout shift animation (50/50 to 40/60), skeleton loading, cross-step transitions

---

## Resolved Questions

1. **AI insights in Step 1**: Skipped for this iteration. Keep Step 1 simple with the current article summary card.
2. **Storyboard section reordering**: No — scope creep. Clickable list only for now.
3. **Format sketch implementation format**: Deferred to planning phase.
