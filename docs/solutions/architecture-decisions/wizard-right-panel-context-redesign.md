---
title: "Content Wizard Right Panel Redesign — From Static Placeholders to Contextual UI"
category: architecture-decisions
tags:
  - wizard
  - right-panel
  - react-patterns
  - component-decomposition
  - callbacks-vs-portals
  - layout
  - AnimatePresence
module: Content Creation Wizard
symptom: "Right panel displayed static, non-functional placeholder cards (DynamicHub) that didn't contribute to the user workflow; large step components (1374-1416 lines) crammed all content into the left panel"
root_cause: "Initial wizard implementation separated left-panel content from right-panel decoration without establishing a communication pattern between steps and the right panel container"
severity: medium
date: 2026-02-22
pr: https://github.com/andreteow/a47-newsroom-platform-andre/pull/33
branch: feat/wizard-right-panel-redesign
---

# Content Wizard Right Panel Redesign

## Problem

The Content Wizard at `/dashboard/create` had a 6-step flow where:

- The **right panel** showed static placeholder cards via a `DynamicHub` component — purely decorative, no functional content
- **All meaningful content** was crammed into the left panel
- Step components were monolithic: Step7 (1374 lines), Step6 (1416 lines), Step4 (603 lines)
- The UI was crowded on the left, empty on the right

## Investigation

Three approaches were evaluated for cross-panel communication:

### 1. React Context + createPortal (Rejected)

Steps would use `createPortal()` to render into a right-panel `<div ref>` via shared context.

**Problems found:**
- Portal ref is `null` on first render — requires callback ref + useState workaround
- CSS inheritance breaks across portals (inherits from DOM parent, not React parent)
- Event bubbling follows React tree, not DOM tree — clicks in portaled content bubble to source parent
- AnimatePresence cannot wrap `createPortal()` — known framer-motion issue [#2692](https://github.com/framer/motion/issues/2692). Exit animations don't fire on portaled content.
- Zero portal precedent in the codebase — introduces a new pattern

### 2. Animated Width Transition 50/50 → 40/60 (Rejected)

Panels would animate width on step transition.

**Problems found:**
- `width` is a layout-triggering CSS property — forces reflow on every animation frame
- Text rewraps progressively during animation ("typewriter reflow" effect)
- Scroll positions jump as content reflows
- Complexity for minimal visual benefit

### 3. Callback Pattern with Fixed Split (Chosen)

Steps call `onRightPanelUpdate(content, key)` to push ReactNode to parent ContentWizard, which renders it in a fixed 40/60 layout.

## Root Cause

The original DynamicHub was designed as a passive progress indicator, not an active content area. When the wizard steps grew to 600-1400 lines, all display content stayed in the left panel because there was no mechanism for steps to project content into the right panel.

## Solution

### Core Pattern: Parent-Owned Right Panel with Child-Driven Content

```tsx
// ContentWizard (parent) owns right panel state
const [rightPanelContent, setRightPanelContent] = useState<React.ReactNode>(null)
const [rightPanelKey, setRightPanelKey] = useState<string>('')

const handleRightPanelUpdate = useCallback((content: React.ReactNode, key: string) => {
  setRightPanelContent(content)
  setRightPanelKey(key)
}, [])

// Layout: fixed 40/60 split
<div className="flex h-full">
  <div className="w-full md:w-[40%] border-r overflow-y-auto">
    <StepComponent onRightPanelUpdate={handleRightPanelUpdate} />
  </div>
  <div className="hidden md:flex md:w-[60%] overflow-y-auto">
    <AnimatePresence mode="wait">
      <motion.div key={rightPanelKey} ...>
        {rightPanelContent}
      </motion.div>
    </AnimatePresence>
  </div>
</div>
```

```tsx
// Child step pushes content via useEffect
useEffect(() => {
  if (onRightPanelUpdate) {
    onRightPanelUpdate(
      <AngleDetailView angle={selectedAngle} />,
      `step4-angle-${selectedAngle.id}`
    )
  }
}, [selectedAngle, onRightPanelUpdate])
```

### Step-by-Step Content Mapping

| Step | Left Panel (controls) | Right Panel (display) |
|------|----------------------|----------------------|
| 1. Article | Browse/search tiles | RecipeCard (article preview) |
| 2. Lens | Lens selection grid | RecipeCard (article + lens) |
| 3. Format | Format category grid | RecipeCard (article + lens + format) |
| 4. Angles | Compact radio list | AngleDetailView (thesis, description, tags) |
| 5. Storyboard | Table of contents | StoryboardSectionView (inline editing) |
| 6. Content | Generation controls, refinement presets | ContentOutputView (infographic/carousel/text/audio) |

### Component Decomposition

Steps were split by extracting **display content** to right-panel components while keeping **business logic and controls** in the step.

**New files created:**
- `src/components/wizard/right-panels/RecipeCard.tsx` (137 lines) — Progressive context accumulator
- `src/components/wizard/right-panels/AngleDetailView.tsx` (128 lines) — Angle detail display
- `src/components/wizard/right-panels/StoryboardSectionView.tsx` (589 lines) — Section with inline editing
- `src/components/wizard/right-panels/ContentOutputView.tsx` (269 lines) — Format-specific content display

**Deleted:**
- `src/components/wizard/DynamicHub.tsx` — Replaced entirely by direct right panel rendering

### Mobile Handling

CSS-only detection — no JavaScript media queries or ref-based checks:

```tsx
{/* Right panel hidden on mobile */}
<div className="hidden md:flex md:w-[60%]">{rightPanelContent}</div>

{/* Mobile fallback renders content inline */}
<div className="md:hidden">{/* Compact mobile view */}</div>
```

### Animation

AnimatePresence with `mode="wait"` in ContentWizard. The `key` prop changes trigger exit → enter animations. Same key = in-place update (no animation).

All right-panel components wrapped in `React.memo` to prevent unnecessary re-renders.

## Key Decisions Summary

| Decision | Chosen | Rejected | Why |
|----------|--------|----------|-----|
| Cross-panel comm | Callbacks | Portals, Context | Simpler; no ref timing, CSS, event bubbling issues |
| Panel widths | Fixed 40/60 | Animated 50→40/60 | No text reflow; no complexity |
| Mobile detection | CSS `hidden md:block` | Ref availability check | Reliable; no JS; no hydration issues |
| Auto-save | Not implemented | Debounced auto-save | YAGNI; manual save/cancel works fine |

## Prevention Strategies

### 1. Callbacks > Context > Portals for Cross-Panel Communication

When both panels live in the same flex/grid container, use callbacks. Portals are for DOM hierarchy escape (modals, tooltips), not sibling communication. Context is for deeply nested consumers, not two siblings.

**Decision checklist:**
- Parent owns the visual container? → Callbacks
- Content must escape `overflow:hidden` or stacking context? → Portals
- 3+ nested components consuming same data? → Context

### 2. Never Animate Layout Properties for Content Panels

`width`, `height`, `padding`, `margin` trigger browser reflow on every frame. Text inside reflowing containers rewraps progressively.

**Instead:** Fixed dimensions + opacity/transform transitions. Or instant snap (no animation).

### 3. CSS-First Mobile Detection

Use `hidden md:block` / `md:hidden` for responsive show/hide. Only use JS `matchMedia` when you need to run code on breakpoint change, not just hide/show DOM.

### 4. Component Decomposition Signals

Extract a component when:
- Parent JSX shrinks by 50+ lines
- The extracted piece has its own internal state
- It can be wrapped in `React.memo` for performance benefit
- The parent file exceeds ~300 lines

Keep inline when:
- Component is < 30 lines of JSX
- It requires 5+ props flowing in and out
- It's trivially simple and extraction adds indirection

### 5. YAGNI for Automatic Features

Before adding auto-save, auto-complete, real-time sync:
1. Did a user request this? (No → skip)
2. What's the manual alternative? (If acceptable → skip)
3. What complexity does it add? (Debounce, conflicts, retry, undo)
4. Can a simpler solution solve 80%? (Usually yes)

## Related Documentation

- [Lens Detail Two-Panel Editor Redesign](../ui-bugs/lens-detail-two-panel-editor-redesign.md) — Established the 60/40 two-panel pattern with navy right panel
- [House Lens Creation UX Interactive Feedback](../ui-bugs/house-lens-creation-ux-interactive-feedback.md) — Progressive disclosure pattern, stagger animations, debounced tag extraction
- [Video Studio Monolith Security Refactor](../security-issues/video-studio-monolith-security-refactor.md) — Component decomposition from 1700-line monolith, 300-line/8-hook limits
- [Settings Command Center](../ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md) — Debounced auto-save pattern with useRef + UPSERT

## Files Changed

**Created:**
- `src/components/wizard/right-panels/RecipeCard.tsx`
- `src/components/wizard/right-panels/AngleDetailView.tsx`
- `src/components/wizard/right-panels/StoryboardSectionView.tsx`
- `src/components/wizard/right-panels/ContentOutputView.tsx`

**Modified:**
- `src/components/wizard/ContentWizard.tsx` — 40/60 split, right panel state, AnimatePresence
- `src/components/wizard/Step1SelectArticle.tsx` — Wired RecipeCard
- `src/components/wizard/Step2SelectLens.tsx` — Wired RecipeCard
- `src/components/wizard/Step3SelectFormat.tsx` — Wired RecipeCard
- `src/components/wizard/Step4GenerateAngles.tsx` — Split into compact list + AngleDetailView
- `src/components/wizard/Step6ReviewStoryboard.tsx` — Split into TOC + StoryboardSectionView
- `src/components/wizard/Step7GenerateContent.tsx` — Split into controls + ContentOutputView

**Deleted:**
- `src/components/wizard/DynamicHub.tsx`
