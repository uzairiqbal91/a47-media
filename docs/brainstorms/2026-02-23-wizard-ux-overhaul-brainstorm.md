# Wizard UX Overhaul Brainstorm

**Date:** 2026-02-23
**Status:** Reviewed
**Author:** Andre + Claude

---

## What We're Building

A comprehensive UX overhaul of the 6-step content creation wizard, focusing on the left/right panel split (40/60) to create a cleaner, more purposeful experience for social media managers and editors at digital publishing companies.

The core principle: **left panel = brief controls/navigation, right panel = rich detail/preview**.

---

## Key Decisions

### Step Order Change
**Old:** Source → Format → Lens → Angles → Storyboard → Generate
**New:** Source → Lens → Format → Angles → Storyboard → Generate

Rationale: Brand voice (Lens) should inform format choice. An editor thinks "what voice am I using?" before "what format do I need?"

### Storyboard Step Scope (Format-Dependent)
- **Text:** Skip storyboard (current behavior, unchanged)
- **Graphics:** Skip storyboard (new — templates already define structure, storyboard is redundant)
- **Audio:** Keep storyboard (lightweight auto-generated segment outline, editable)
- **Video:** Keep storyboard (essential — scenes, narration, timing need preview before expensive rendering)

### Auto-Save Behavior
- Content auto-saves to library immediately on generation
- Every version (including refinements) is saved
- Library shows latest version; all versions accessible from history
- No explicit "Save" button needed — removes cognitive overhead

---

## Step-by-Step Design

### Step 1: Select Source

**Left Panel — Two entry points (unchanged layout):**
- Two dashed-border tiles: "Browse A47 Articles" and "Search the Web"
- Search the Web: keyword input + search button (current UI preserved)

**Right Panel — Three states:**

**State A: Browse Articles (new)**
- Compact list format (not dashboard grid) optimized for 60% panel width
- Each row: small thumbnail + headline + category chip + date
- Scrollable, shows ~8-10 articles without scrolling
- Search/filter bar at top of the list
- Click article → article detail view replaces the list in the right panel
- Article detail shows: full title, hero image, AI-extracted sections (Background, What This Involves, Pull Quote, Why This Matters), Key Facts, Verified Sources
- Two buttons at bottom of detail: "Create Content" (primary) and "Back" (ghost, returns to list)
- "Create Content" → right panel transitions to News Summary Card

**State B: Search the Web (new)**
- User types keyword and clicks Search on left panel
- Search results appear on RIGHT panel (moved from current left panel placement)
- Results as expandable cards: title, source, date, relevance score, summary
- **Single selection only** — radio buttons instead of checkboxes (max 1 article)
- "Process Article" button at bottom
- Processing → loading skeleton on right panel (consistent with other step skeletons)
- Processing complete → article detail view appears (same as Browse detail above)
- "Create Content" button → News Summary Card
- "Back" button → returns to search results (results preserved in state)

**State C: News Summary Card (consistent endpoint)**
- Whether from Browse or Search, selecting an article always ends at the same summary card
- Shows: title, category, date, hero image, brief summary, key metadata
- This is the "you've picked this article" confirmation before proceeding

### Step 2: House Lens (moved from Step 3 to Step 2)

**Left Panel:**
- Title: "Select Your House Lens"
- Simple list of lens titles with DNA icons
- Each item: icon (colored) + lens name only (no summary, no audience, no tone chips)
- Selected state: primary border highlight + checkmark
- Clicking a lens title = selection

**Right Panel:**
- Full lens detail card for the selected lens
- Shows: lens name, audience, tone, topic chips, full summary text, brand voice details
- Sections from the lens JSON payload: Brand Voice, Core Values, Content Strategy, Formatting Rules, Content Signals, Tone
- Animated entry (staggered card animation, consistent with other right panels)

### Step 3: Select Format (moved from Step 2 to Step 3, new two-step design)

**Left Panel — Category Selection:**
- Title: "Select Output Format"
- Four large category cards in a vertical stack or 2x2 grid:
  1. Audio (speaker icon)
  2. Text (document icon)
  3. Graphics (image icon)
  4. Video (film icon)
- Each card: icon + category name + brief description (e.g., "Carousels, infographics, and quote cards")
- Selected state: primary border + filled background
- Video category: additional video type selector appears below (presenter/voiceover/kinetic)

**Right Panel — Sub-format Selection:**
- Shows sub-formats for the selected category with descriptions
- **Graphics:** Carousel 10, Carousel 7, Carousel 5, Infographic, Quote Card, Single-page Carousel
- **Audio:** Short Audio (1-3 min segment)
- **Text:** Article, Twitter Thread, LinkedIn Post (if applicable)
- **Video:** (sub-format determined by video type selection on left)
- Each sub-format card: name, brief description, metadata chips (duration/word count/slide count)
- Click to select → highlighted state

### Step 4: Story Angle (minimal changes)

**Left Panel — Simplified:**
- Angle cards show ONLY:
  - Radio selection indicator
  - Angle title (bold, truncated)
  - Recommended star icon (if applicable)
- **Removed:** summary/thesis text from left panel cards (moved to right panel detail)
- "Generate Different Angles" button + version navigation at bottom

**Right Panel — Unchanged:**
- `AngleDetailView` with full angle detail
- Title + badges, thesis, engagement/alignment cards, key focus areas, rationale

### Step 5: Storyboard (Audio + Video only; skipped for Text + Graphics)

**Left Panel — Sticky TOC Navigation:**
- Section titles with small timing/count badges
  - Video: "Act 1 · 3 beats · 25s", "Act 2 · 4 beats · 35s", "Retention Hooks"
  - Audio: "Intro · 15s", "Segment 1 · 45s", "Wrap-up · 20s"
- Active section highlights as user scrolls right panel (scroll-spy)
- Click to smooth-scroll right panel to that section
- Regenerate button + version navigation at bottom
- "Approve & Generate" primary button

**Right Panel — Full Scrollable Storyboard:**
- One continuous scrollable page (NOT paginated sections)
- All sections rendered sequentially with clear section headers
- Inline editing: click "Edit" on any field to modify
- Section separators with anchors (for TOC jump-nav)
- Scroll-spy integration: reports active section back to left panel TOC

### Step 6: Generate (simplified controls + auto-save)

**Left Panel — Minimal Controls:**
- Refinement presets (if applicable):
  - Standard: Shorter, Longer, More Casual, More Formal, Add Data, More Story
  - Infographic: Bolder Colors, Simpler Layout, More Detail
- Audio: voice picker grid (if audio format)
- "Regenerate Content" button
- Version navigation (Prev/Next + "Version X of Y")
- **Download button** (primary, full-width) — downloads output to computer
  - Graphics: downloads images
  - Audio: downloads audio file
  - Video: downloads video file
  - Text: downloads as TXT file
- **"Done" button** (primary, below download) — navigates to Library showing the new content

**Removed from left panel:**
- "Save & View in History" (replaced by auto-save + "Done")
- "Create Another" button
- "Copy" button
- "Back" button

**Right Panel — Format-Specific Output:**
- **Text:** Rendered article/thread content (scrollable)
- **Graphics:** Carousel slideshow / infographic image(s) with navigation
- **Audio:** Audio player with waveform + download
- **Video:** Video player (9:16 aspect) with playback controls
- Loading state: centered spinner with animated progress text (consistent with current)

---

## Why This Approach

1. **Left = control, right = content** — consistent mental model across all 6 steps. Left is always brief navigation/selection; right is always the detailed view. Users learn the pattern once.

2. **Reduced cognitive load** — removing summary text from angle cards, removing redundant buttons from generate step, auto-saving content. Each simplification removes a decision the user doesn't need to make.

3. **Format-aware flow** — skipping storyboard for text AND graphics eliminates 33-50% of steps for the most common use cases. Social media managers producing carousels shouldn't wait through a storyboard for template-driven content.

4. **Lens-first thinking** — moving lens before format matches editorial workflow: "who is our audience?" comes before "what format should we use?" Brand voice informs format choice.

5. **Scrollable storyboard** — continuous scroll with TOC jump-nav matches how editors work in Google Docs, Notion, and script editing tools. Paginated sections break context.

---

## Resolved Questions

1. **Search loading state:** Left panel Search button shows "Searching..." state (disabled + spinner). Right panel shows loading skeleton simultaneously. Dual feedback.

2. **Format sub-category descriptions:** Use cases + specs. Each sub-format card shows a brief use case (e.g., "Best for: LinkedIn thought leadership") plus technical specs (slide count, word count, duration).

3. **Storyboard editing:** Per-field editing. Click directly on any text field to edit it in-place, like editing a Google Doc. Natural and frictionless.

4. **"Done" button destination:** Navigates to the specific content's detail/history page, showing the output they just created.

5. **Mobile experience:** Deferred to a separate iteration. Desktop-first for this overhaul. Current mobile behavior (inline rendering) preserved as-is.

6. **Run record creation timing:** Create the `run` database record AFTER Format selection (Step 3) when all three inputs are available (article + lens + format). The Lens step (Step 2) operates purely client-side.

7. **Graphics storyboard skip mechanism:** Auto-generate the storyboard/graphic_structure silently (without user review), then feed it to n8n for image generation. The user never sees the storyboard step, but the backend still produces the artifact needed for the webhook.

8. **Back navigation / state invalidation:** When a user goes back to a previous step and changes their selection, show a confirmation dialog: "Changing your [lens/format/etc.] will reset your [angles/storyboard/content]. Continue?" If confirmed, clear all downstream data. User must regenerate from that point forward.

9. **RecipeCard context accumulator:** Removed entirely. The left panel accordion already shows completed step labels with the user's selection (e.g., "Source: [article title]", "Lens: [lens name]"). No separate context card needed.

10. **Auto-save and library clutter:** No draft/published distinction. Everything saves to library as-is. Users can delete unwanted entries from the library. Keeps the system simple.

11. **Format selection pattern exception:** The two-level format selection (categories on left, sub-formats on right) is an intentional exception to the "left = control, right = detail" pattern. The interactive right panel is acceptable for this step because format selection benefits from the visual space.

12. **Article browsing pagination:** Compact article list in the right panel uses infinite scroll (load more on scroll) with the same 9-article batch size as the dashboard.

13. **In-panel article detail:** Reuses the existing AI-extracted sections from `ArticleDetailClient.tsx` (Background, What This Involves, Pull Quote, Why This Matters). The extraction API call runs on-demand when a user clicks an article.

14. **Preselected article/lens flows:** If a user arrives via `/dashboard/create?article=X`, Step 1 shows the News Summary Card (State C) immediately. If lens is also preselected, Step 2 shows the lens as pre-selected. The user can still change either by interacting with the step.

15. **Credit system:** Preserved as-is. The "Insufficient Credits" banner and credit checks remain on the Generate step. No changes to credit logic in this overhaul.

16. **Download behavior per format:**
    - Graphics (carousel): Downloads all slide images as a batch (ZIP if multiple)
    - Graphics (infographic): Downloads the single infographic image
    - Audio: Downloads the audio file (MP3/WAV)
    - Video: Downloads the video file (MP4)
    - Text: Downloads as a plain TXT file (new capability)
