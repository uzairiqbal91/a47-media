---
title: "feat: Redesign Content Wizard Right Panel"
type: feat
status: active
date: 2026-02-22
deepened: 2026-02-22
origin: docs/brainstorms/2026-02-22-wizard-right-panel-brainstorm.md
---

# feat: Redesign Content Wizard Right Panel

## Enhancement Summary

**Deepened on:** February 22, 2026
**Research agents used:** best-practices-researcher, architecture-strategist, frontend-races-reviewer, performance-oracle, code-simplicity-reviewer, pattern-recognition-specialist, framework-docs-researcher, 4x learnings researchers, Context7 React docs

### Key Improvements from Research
1. **Architecture pivoted from portal to callback pattern** — all 6 reviewers flagged createPortal as over-engineered for sibling panels in the same flex container. Callback approach is simpler, avoids AnimatePresence exit animation bugs with portals, and matches the existing DynamicHub pattern.
2. **Fixed 40/60 split** replaces animated 50/50→40/60 transition — eliminates layout reflow jank during animation for a 10% width change users won't notice.
3. **Auto-save removed** — YAGNI. Current manual save/cancel works. No user request for auto-save.
4. **Single-pass implementation** replaces three phases — this is a UI restructuring of one component's switch cases, not a phased migration.
5. **Existing animation variants** from `src/lib/animations.ts` fully cover all needed animations — no new variants needed.

### New Considerations Discovered
- AnimatePresence exit animations **do not work** with createPortal (framer/motion#2692) — major reason to avoid portals
- Event bubbling in portals follows React tree, not DOM tree — would cause unexpected click propagation
- Component files exceeding 300 lines or 8 useState hooks are decomposition signals (from video studio refactor learnings)
- CSS conditional rendering (`hidden md:block` / `md:hidden`) renders both mobile and desktop layouts in React's tree — for complex steps, consider cost of dual rendering

---

## Overview

Transform the Content Wizard's right panel (DynamicHub) from decorative placeholder cards into an active, contextual content area. All steps use a fixed 40/60 split. Steps 1-3 show context accumulation, Steps 4-6 show master-detail content.

**Origin**: See [brainstorm](../brainstorms/2026-02-22-wizard-right-panel-brainstorm.md) for all design decisions and rationale.

## Problem Statement

The current DynamicHub shows small centered placeholder cards for 4 of 6 steps. Steps 5 (Storyboard) and 6 (Generate Content) — the most complex, content-heavy steps — show static placeholders while all content is crammed into the left panel inside a narrow accordion body. The right 50% of the screen is wasted on the most important steps.

## Proposed Solution

### Architecture: Expanded DynamicHub with Callback Pattern

**Why not portals?** Research revealed 5 independent reasons to avoid createPortal here:
1. Both panels live in the same flex container — no DOM escape needed
2. AnimatePresence exit animations break with portaled content (framer/motion#2692)
3. CSS inheritance breaks across portals (right panel wouldn't inherit left panel styles)
4. Event bubbling follows React tree, not DOM tree — clicks in right panel would bubble to accordion
5. Ref timing race condition on initial render requires extra null-guard plumbing

**Instead, extend the existing DynamicHub pattern.** DynamicHub already has a switch-case on `currentStepId` with per-step rendering. Each step component calls an `onRightPanelUpdate` callback to pass its right-panel content to the parent. ContentWizard renders it in the right panel with AnimatePresence wrapping (no portal complications).

```
ContentWizard.tsx
├── Left Panel (WizardAccordion)
│   └── renderStepContent(stepId) → Step component
│       └── calls onRightPanelUpdate(content) when state changes
└── Right Panel
    └── AnimatePresence mode="wait"
        └── rightPanelContent (from state)
```

### Implementation Pattern

```tsx
// ContentWizard.tsx — parent orchestrator
const [rightPanelContent, setRightPanelContent] = useState<ReactNode>(null)
const [rightPanelKey, setRightPanelKey] = useState<string>('')

const updateRightPanel = useCallback((content: ReactNode, key: string) => {
  setRightPanelContent(content)
  setRightPanelKey(key)
}, [])

// In the layout:
<div className="flex-1 flex overflow-hidden">
  {/* Left Panel */}
  <div className="w-full md:w-[40%] border-r border-border overflow-y-auto">
    <WizardAccordion ... />
  </div>
  {/* Right Panel */}
  <div className="hidden md:flex md:w-[60%] bg-muted/50 overflow-y-auto">
    <AnimatePresence mode="wait">
      <motion.div
        key={rightPanelKey}
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -20 }}
        transition={panelSwap}
        className="w-full"
      >
        {rightPanelContent}
      </motion.div>
    </AnimatePresence>
  </div>
</div>
```

```tsx
// Inside a step component (e.g., Step4GenerateAngles.tsx)
interface Step4Props {
  // ... existing props
  onRightPanelUpdate: (content: ReactNode, key: string) => void
}

function Step4GenerateAngles({ onRightPanelUpdate, ... }: Step4Props) {
  const [selectedAngleIndex, setSelectedAngleIndex] = useState<number | null>(null)
  const [angles, setAngles] = useState<Angle[]>([])

  // Update right panel when selection changes
  useEffect(() => {
    if (angles.length > 0 && selectedAngleIndex !== null) {
      onRightPanelUpdate(
        <AngleDetailView angle={angles[selectedAngleIndex]} />,
        `angle-${selectedAngleIndex}`
      )
    } else if (isGenerating) {
      onRightPanelUpdate(
        <AngleLoadingSkeleton loadingStep={loadingStep} />,
        'angle-loading'
      )
    }
  }, [selectedAngleIndex, angles, isGenerating, loadingStep])

  // Left panel: compact angle list
  return (
    <div className="space-y-3 p-4">
      {angles.map((angle, i) => (
        <CompactAngleItem
          key={i}
          angle={angle}
          isSelected={selectedAngleIndex === i}
          onClick={() => setSelectedAngleIndex(i)}
        />
      ))}
      {/* Version nav + regenerate at bottom */}
    </div>
  )
}
```

### Research Insights: Architecture

**Best practice (React.dev docs):** Portals are for escaping DOM hierarchy constraints (overflow, z-index, stacking contexts). For sibling panels in the same flex container, state lifting is the canonical React pattern.

**Pattern consistency (from codebase analysis):** The Lens QA Wizard uses direct prop passing — `lensData`, `cardSummary`, and `testOutput` state lives in the parent and flows to both panels. The Content Wizard should follow the same pattern, not introduce a second architecture.

**Component decomposition signal (from video studio refactor learnings):** Files exceeding 300 lines or 8 useState hooks need decomposition. Step6ReviewStoryboard (1400 lines) and Step7GenerateContent (1374 lines) clearly exceed these thresholds and should be split regardless of the right panel redesign.

### Fixed 40/60 Split

```tsx
// ContentWizard.tsx — one line, all steps
<div className="w-full md:w-[40%] border-r border-border overflow-y-auto">
<div className="hidden md:flex md:w-[60%] bg-muted/50 overflow-y-auto">
```

No animated transition. No step-aware width computation. The 40% left panel is sufficient for selection lists, TOCs, and control panels. The 60% right panel gives content room to breathe.

### Research Insights: Layout

**Performance finding:** `transition-all` on panel widths triggers layout recalculation on every frame for 300ms. With complex content (storyboard sections, image grids), this causes visible jank. Fixed widths eliminate this entirely.

**Simplicity finding:** A 10% width shift (50→60%) is imperceptible to most users. The visual benefit doesn't justify the code complexity of step-aware conditional widths.

### Mobile Strategy

Desktop-only enhancement. Mobile uses existing CSS `hidden md:flex` — right panel simply doesn't render. Steps detect mobile via CSS classes, not JavaScript:

```tsx
// Inside step components — CSS-only mobile detection
<>
  {/* Desktop: compact list in accordion */}
  <div className="hidden md:block">
    <CompactAngleList ... />
  </div>
  {/* Mobile: full detail cards inline (current behavior) */}
  <div className="md:hidden">
    <FullAngleCards ... />
  </div>
</>
```

No ref-checking, no hooks, no JavaScript detection. Pure CSS conditional rendering.

### Upstream Change Warning

When a user changes article/lens/format and proceeds to Steps 4+, show a warning banner: "Your [article/lens/format] has changed. Angles and storyboard were generated with previous selections. Regenerate to update." User can dismiss or click "Regenerate". Downstream data is NOT auto-cleared. (See brainstorm: resolved Q3.)

---

## Implementation

### Files to Create

- `src/components/wizard/right-panels/AngleDetailView.tsx` — Step 4 right panel content
- `src/components/wizard/right-panels/StoryboardSectionView.tsx` — Step 5 right panel content
- `src/components/wizard/right-panels/ContentOutputView.tsx` — Step 6 right panel content
- `src/components/wizard/right-panels/RecipeCard.tsx` — Steps 2-3 context accumulator

### Files to Modify

- `src/components/wizard/ContentWizard.tsx` — Add `rightPanelContent` state, `onRightPanelUpdate` callback, fixed 40/60 split, AnimatePresence in right panel, fix `bg-[#F9FAFB]` → `bg-muted/50`
- `src/components/wizard/DynamicHub.tsx` — Remove (replaced by direct right panel rendering in ContentWizard)
- `src/components/wizard/Step4GenerateAngles.tsx` — Split into compact list (left) + detail view (right via callback)
- `src/components/wizard/Step6ReviewStoryboard.tsx` — Split into TOC (left) + section detail (right via callback)
- `src/components/wizard/Step7GenerateContent.tsx` — Split into controls (left) + output (right via callback)

### Step-by-Step Tasks

#### Foundation: ContentWizard Layout Changes

**File**: `src/components/wizard/ContentWizard.tsx`

- [x] Add `rightPanelContent` and `rightPanelKey` state
- [x] Add `updateRightPanel` callback, pass to steps via `renderStepContent`
- [x] Change left panel from `md:w-[50%]` to `md:w-[40%]`
- [x] Change right panel from `md:w-[50%]` to `md:w-[60%]`
- [x] Replace DynamicHub with AnimatePresence + `rightPanelContent` rendering
- [x] Add `useEffect` to clear `rightPanelContent` when `currentStepIndex` changes (prevents stale content flash)
- [x] Fix `bg-[#F9FAFB]` → `bg-muted/50`
- [x] Remove DynamicHub import

#### Step 4: Angle List + Detail Split

**Files**: `Step4GenerateAngles.tsx`, new `right-panels/AngleDetailView.tsx`

**Left panel (40%):**
- [ ] Compact radio-style list: title + one-line thesis + engagement badge
- [ ] Version navigation + regenerate controls at bottom
- [ ] Loading state: multi-step progress indicator (existing pattern)
- [ ] Auto-select recommended angle on generation complete (existing)
- [ ] Mobile: render full-detail cards inline via `md:hidden` / `hidden md:block`

**Right panel (60%, via callback):**
- [ ] `AngleDetailView.tsx`: full thesis, rationale, key focus areas, engagement potential, lens alignment
- [ ] Use `sectionCardStagger` + `sectionCardItem` variants from `src/lib/animations.ts` for field entrance
- [ ] Loading: skeleton matching angle detail layout shape
- [ ] Empty state: muted prompt "Select an angle to see details"

**Research Insights: Animations**
- Use existing `panelSwap` transition (0.35s cubic-bezier) for step-level content changes
- Use `sectionCardStagger` (100ms stagger) for field-level progressive reveal within the detail view
- Use `tagStaggerChip` (75ms stagger) for engagement/alignment badges
- All use shared ease curve `[0.23, 1, 0.32, 1]` from `src/lib/animations.ts`

#### Step 5: Storyboard TOC + Detail Split

**Files**: `Step6ReviewStoryboard.tsx`, new `right-panels/StoryboardSectionView.tsx`

This is the most complex restructuring. The file is 1400+ lines — it already exceeds the 300-line decomposition threshold.

**Left panel (40%):**
- [ ] TOC per format type:
  - **Video**: Act titles with beat count badge
  - **Audio**: Segment titles with duration badges
  - **Text**: Section headings (intro, sections, conclusion)
  - **Graphic**: Slide titles with slide number
- [ ] Active section: `bg-primary/10` + `border-l-2 border-primary`
- [ ] Clicking selects section → calls `onRightPanelUpdate` with section detail
- [ ] Version navigation + regenerate at bottom
- [ ] Narrative framework summary (compact)
- [ ] Mobile: render current full storyboard inline via `md:hidden`

**Right panel (60%, via callback):**
- [ ] `StoryboardSectionView.tsx`: selected section in full detail
- [ ] Inline editing with view/edit mode toggle (manual save/cancel — no auto-save)
- [ ] Format-specific fields:
  - Video beat: shot type, visual description, narration, audio notes, on-screen text
  - Audio segment: timing, duration, script, pacing cues, sound design
  - Text section: heading, content outline, SEO notes
  - Graphic slide: headline, body, visual description, layout notes
- [ ] Previous/Next section navigation buttons
- [ ] Loading: skeleton matching section layout shape

**Research Insights: Storyboard Decomposition**
- Extract format-specific TOC renderers as private functions (not separate files) unless they exceed 150 lines
- The detail view component should be a single `StoryboardSectionView.tsx` that accepts a `section` prop and renders format-specific fields via internal switch
- Keep the existing `CollapsibleSection` component for the right panel's field groups

**Research Insights: Edit Flow**
- Keep manual save/cancel (existing pattern). Auto-save was flagged as YAGNI by the simplicity reviewer.
- When user clicks a different TOC item while editing, show a confirmation: "You have unsaved changes. Save or discard?" This is simpler than auto-save and prevents accidental data loss.
- Use existing storyboard save logic — the Supabase update is already implemented in `Step6ReviewStoryboard.tsx`

#### Step 6: Controls + Output Split

**Files**: `Step7GenerateContent.tsx`, new `right-panels/ContentOutputView.tsx`

**Left panel (40%):**
- [x] 6 refinement preset buttons
- [x] Version navigation (Previous/Next)
- [x] Metadata: word count, reading time, format badge
- [x] Actions: Save & View in History, Create Another, Copy to Clipboard
- [x] Carousel: image download controls
- [x] Audio: voice selector + Generate TTS button
- [x] Figma: rendering controls (if template linked)
- [x] Mobile: render everything inline via `md:hidden`

**Right panel (60%, via callback):**
- [x] `ContentOutputView.tsx`: generated content by format:
  - Carousel: slide previews with images, polling progress bar ("X of Y images")
  - Text: formatted article with headings, body, CTA
  - Audio: AudioPlayer + script display
  - Infographic: generated images
- [x] Skeleton loading during generation
- [x] Content updates when refinement completes

**Research Insights: Image Polling**
- Image polling state (`imagePollingState`, `generatedImageUrls`, `pollingElapsed`) stays in Step7. The right panel content is re-rendered via `onRightPanelUpdate` when polling state changes.
- **Race condition warning (from frontend-races reviewer):** If the user navigates away from Step 6 and back, ensure the polling interval is cleaned up on unmount and restarted on remount. The existing `useEffect` cleanup should handle this, but verify the interval ref is properly cleared.
- **Performance note:** Memoize `ContentOutputView` with `React.memo` to prevent re-renders from left panel interactions (refinement button hover states, etc.) propagating to the image grid.

#### Steps 1-3: Context Accumulator

**Files**: new `right-panels/RecipeCard.tsx`, modify `ContentWizard.tsx`

- [x] Step 1: Keep current article summary card (unchanged, call `onRightPanelUpdate` with existing ArticlePreview)
- [x] Step 2: Show article summary + lens preview (enhanced, pushes RecipeCard on lens selection)
- [x] Step 3: `RecipeCard.tsx` — stacked summary of article + format + lens selections
  - Article: headline + one-line summary + category badge
  - Format: name + spec summary
  - Lens: name + brand voice excerpt + tone keywords
  - Empty state prompts for missing selections
- [x] Use `sectionCardStagger` for card entrance animations

---

## Technical Considerations

### State Communication

Each step component receives an `onRightPanelUpdate: (content: ReactNode, key: string) => void` callback. When step state changes (selection, generation complete, loading), the step calls this callback with the new right panel content. ContentWizard stores it in state and renders it in the right panel with AnimatePresence.

**Why this works:** The step component owns its state (angles, storyboard sections, generated content) and decides what to show. The parent just renders whatever it receives. No state lifting, no context, no portal.

**Cleanup on step change:** When `currentStepIndex` changes, ContentWizard must clear `rightPanelContent` immediately — before the new step's `useEffect` fires. Without this, the old step's content briefly flashes during the transition.

```tsx
// ContentWizard.tsx — clear right panel on step change
useEffect(() => {
  setRightPanelContent(null)
  setRightPanelKey(`step-${currentStepIndex}-empty`)
}, [currentStepIndex])
```

This ensures the AnimatePresence exit animation plays on the old content, then the new step's `useEffect` provides fresh content. The empty state between steps is invisible — it renders as an empty right panel for one frame before the new step populates it.

### Animation System

All animations use existing variants from `src/lib/animations.ts`:
- **Step transitions:** `panelSwap` (0.35s, cubic-bezier) — via `AnimatePresence mode="wait"` in ContentWizard
- **Card entrance:** `sectionCardStagger` + `sectionCardItem` (100ms stagger, 0.3s duration)
- **Badge/tag entrance:** `tagStaggerContainer` + `tagStaggerChip` (75ms stagger, 0.2s duration)
- **Field reveal:** `cardFieldStagger` + `cardFieldItem` (150ms stagger, 0.25s duration)
- **Shared ease curve:** `[0.23, 1, 0.32, 1]` — do not create new curves

**Progressive reveal pattern (from learnings):**
```tsx
// During AI generation: skeleton with progress
{isGenerating && (
  <motion.div variants={sectionCardStagger} initial="hidden" animate="visible">
    <SkeletonCard />
    <ProgressSteps currentStep={loadingStep} />
  </motion.div>
)}

// After generation: actual content with same stagger
{!isGenerating && data && (
  <motion.div variants={sectionCardStagger} initial="hidden" animate="visible">
    <ContentCard data={data} />
  </motion.div>
)}
```

### Performance

- **No portal overhead** — removed from architecture
- **No animated width transitions** — fixed 40/60 eliminates layout reflow
- **`React.memo` on right panel components** — prevent re-renders from left panel state changes
- **`AnimatePresence mode="wait"`** queues enter/exit animations — prevents layout thrash during rapid clicking
- **Image polling** — same mechanism, just rendered in the right panel via callback
- **One active step at a time** — accordion only renders active step content, so only one step is calling `onRightPanelUpdate`

### Accessibility

- Left panel lists in Steps 4-5: `role="radiogroup"` with `role="radio"` items
- Right panel container: `role="region"` with `aria-label` matching selected item
- `aria-live="polite"` on right panel so screen readers announce content changes
- Focus stays in left panel on selection change — right panel updates passively
- Keyboard: arrow keys navigate angle/TOC list, Enter selects

### Component Size Guidelines

From video studio refactor learnings:
- **< 300 lines per file** — decompose before merging if exceeded
- **< 8 useState hooks per component** — more indicates decomposition need
- Extract sub-components to separate files only when they have their own hooks/state
- Keep format-specific renderers as private functions within the parent until they exceed ~150 lines

---

## Acceptance Criteria

### Functional Requirements
- [ ] Steps 4-6 right panel shows actual content instead of placeholder cards
- [ ] Step 4: compact angle list on left, full detail on right
- [ ] Step 5: storyboard TOC on left, section detail + editing on right
- [ ] Step 6: refinement controls on left, generated output on right
- [ ] Fixed 40/60 split for all steps
- [ ] All existing functionality preserved (generation, editing, polling, versioning)
- [ ] Mobile behavior unchanged (single panel, right panel hidden)

### Non-Functional Requirements
- [ ] No new API calls — right panel uses same data as left panel
- [ ] Right panel background uses `bg-muted/50` (not hardcoded `bg-[#F9FAFB]`)
- [ ] Loading states show skeleton + progress indicator
- [ ] Animations use existing variants from `src/lib/animations.ts`
- [ ] No new animation curves — use shared `[0.23, 1, 0.32, 1]`
- [ ] Right panel components use `React.memo` for render optimization
- [ ] All files < 300 lines after restructuring

---

## Dependencies & Risks

**Dependencies:**
- None — purely frontend restructuring, no backend changes

**Risks:**
- **Step 5 complexity**: The 1400-line storyboard file needs careful splitting. The 4 format-specific display components (Video, Audio, Text, Graphic) need corresponding TOC extractors. Start with one format, verify the pattern, then apply to the other three.
- **Callback re-render propagation**: If `onRightPanelUpdate` is called with a new ReactNode on every render, it will trigger unnecessary re-renders of ContentWizard. Mitigate by calling it only when state actually changes (inside `useEffect` with proper deps, not in render body).
- **Storyboard edit confirmation**: The "unsaved changes" dialog when switching TOC items adds a modal interaction. Keep it simple — a browser-native `window.confirm()` is sufficient; no need for a custom modal.
- **CSS dual-rendering overhead**: The `hidden md:block` / `md:hidden` pattern for mobile renders both layouts in React's virtual DOM tree (CSS just hides one). For Steps 5-6 with heavy content, this means React reconciles both the compact and full views. Mitigate by wrapping the mobile-only fallback in a lightweight check or accepting the cost — it's only relevant on desktop where resources are plentiful.

---

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-02-22-wizard-right-panel-brainstorm.md](../brainstorms/2026-02-22-wizard-right-panel-brainstorm.md) — Key decisions: hybrid approach (context accumulator + content stage), master-detail for Steps 4-6, no drag-to-reorder, mobile unchanged

### Internal References
- Content Wizard: `src/components/wizard/ContentWizard.tsx`
- DynamicHub (being replaced): `src/components/wizard/DynamicHub.tsx`
- WizardAccordion: `src/components/ui/wizard-accordion.tsx`
- Lens QA Wizard (reference pattern): `src/components/lens/LensQAWizard.tsx`
- Animation utilities: `src/lib/animations.ts`
- Step4 (angles): `src/components/wizard/Step4GenerateAngles.tsx`
- Step5 (storyboard): `src/components/wizard/Step6ReviewStoryboard.tsx`
- Step6 (generate): `src/components/wizard/Step7GenerateContent.tsx`

### Institutional Learnings Applied
- Two-panel layout pattern: `docs/solutions/ui-bugs/lens-detail-two-panel-editor-redesign.md` — card-on-navy styling, AnimatePresence patterns, sub-header structure
- Progressive disclosure: `docs/solutions/ui-bugs/house-lens-creation-ux-interactive-feedback.md` — stagger animation variants, skeleton-to-content reveal pattern, debounce patterns
- Component decomposition: `docs/solutions/security-issues/video-studio-monolith-security-refactor.md` — 300-line/8-hook thresholds, single state container pattern
- Auto-save patterns: `docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md` — debounced save with useRef (available if auto-save needed later)

### Research References
- React createPortal docs (react.dev) — confirmed portals are for DOM escape, not sibling rendering
- Framer Motion AnimatePresence — `mode="wait"` for sequential content swaps
- framer/motion#2692 — portal + AnimatePresence exit animation incompatibility
