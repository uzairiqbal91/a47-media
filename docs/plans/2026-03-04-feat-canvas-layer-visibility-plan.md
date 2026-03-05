---
title: "feat: Canvas Layer Visibility & Interaction Affordances"
type: feat
status: active
date: 2026-03-04
related: docs/brainstorms/2026-03-04-canvas-layer-visibility-brainstorm.md
---

# Canvas Layer Visibility & Interaction Affordances

## Overview

Add always-visible layer outlines with name labels to the Konva canvas editor, so users can immediately see and interact with all editable text layers — instead of blindly clicking transparent hit areas.

## Problem Statement

The Konva canvas uses `fill="transparent"` on all text layers because text is already baked into the background PNG (rendered by ComfyUI). Users cannot see where text layer boundaries are, must blindly click to discover draggable/resizable zones, and credit layers at the bottom are nearly impossible to find.

## Proposed Solution

Figma-style always-visible outlines with three visual states:

| State | Outline | Fill | Label | Handles |
|-------|---------|------|-------|---------|
| Default | Subtle dashed `rgba(0,115,103,0.15)` | None | Small tag (low opacity) | No |
| Hovered | Brighter dashed `rgba(0,115,103,0.5)` | Very light tint | Brighter tag | No |
| Selected | Solid `#007367` 2px | 8% teal tint | Bold tag | Yes (Transformer) |

## Acceptance Criteria

- [ ] All editable text layers show a subtle dashed outline at all times
- [ ] Each layer has a small name label tag positioned above its top-left corner
- [ ] Hovering a layer brightens the outline and shows a light tint fill
- [ ] Clicking a layer selects it (existing Transformer behavior unchanged)
- [ ] Selected layer shows solid outline + 8% tint + resize handles (existing)
- [ ] Labels use `listening={false}` so they don't steal click events
- [ ] Outline Rects use `listening={false}` so the underlying Text node handles all events
- [ ] `hoveredLayer` state resets on slide switch (key prop on KonvaCanvas)
- [ ] Labels remain readable at any canvas scale (font size compensated by `1/scale`)
- [ ] Labels have a semi-opaque background pill for readability on variable backgrounds
- [ ] Credit layer label at y=1310 doesn't clip below canvas (position label inside boundary if near edge)

## Context

### Key Decisions (from brainstorm)

1. **Always-visible outlines** over toggle or hover-only — best discoverability
2. **Labels always shown** as small tags above each layer outline
3. **Three visual states**: default → hover → selected
4. **Changes confined to `KonvaCanvas.tsx`** — add `hoveredLayer` local state, no prop drilling
5. Outline color uses brand teal `#007367` at varying opacities

### Edge Cases (from spec-flow analysis)

1. **Slide switch**: `hoveredLayer` must reset — solved by adding `key={`${templateId}-${slideIndex}`}` to KonvaCanvas in EditorCanvas.tsx
2. **Label clipping at canvas edges**: Credit layer at y=1310 on a 1350 canvas — position label inside the layer boundary (below top edge) instead of above
3. **Label scaling**: Labels rendered in canvas coordinate space get tiny at display scale — use `fontSize / scale` so labels appear constant size on screen
4. **Overlapping layers**: Outlines help users distinguish overlapping layer boundaries
5. **Touch devices**: No hover state available — outlines are always visible so discovery still works; selected state activates on tap
6. **Shape layers**: Also get outlines + labels (same pattern as text layers)

## MVP

### KonvaCanvas.tsx

Changes to `src/components/carousel-editor/KonvaCanvas.tsx`:

```tsx
// 1. Add hoveredLayer state
const [hoveredLayer, setHoveredLayer] = useState<string | null>(null)

// 2. For each editable layer, render:
//    a. Always-visible outline Rect (default/hover/selected styles)
//    b. Label Tag above the outline
//    c. Existing Text node (transparent, handles events)

// 3. Add onMouseEnter/onMouseLeave to Text nodes:
onMouseEnter={() => {
  setHoveredLayer(def.name)
  // Change cursor
  const stage = stageRef.current
  if (stage) stage.container().style.cursor = 'move'
}}
onMouseLeave={() => {
  setHoveredLayer(null)
  const stage = stageRef.current
  if (stage) stage.container().style.cursor = 'default'
}}

// 4. Outline Rect (rendered BEFORE Text so it's behind):
<Rect
  x={resolved.x}
  y={resolved.y}
  width={resolved.width}
  height={resolved.height}
  stroke={isSelected ? '#007367' : isHovered ? 'rgba(0,115,103,0.5)' : 'rgba(0,115,103,0.15)'}
  strokeWidth={isSelected ? 2 : 1}
  dash={isSelected ? undefined : [6, 3]}
  fill={isSelected ? 'rgba(0,115,103,0.08)' : isHovered ? 'rgba(0,115,103,0.04)' : undefined}
  listening={false}
/>

// 5. Label (Konva Label + Tag + Text):
<Label
  x={resolved.x}
  y={labelY}  // above layer, or inside if near edge
  listening={false}
  scaleX={1 / scale}
  scaleY={1 / scale}
>
  <Tag
    fill="rgba(0,115,103,0.75)"
    cornerRadius={3}
    pointerDirection="down"
    pointerWidth={6}
    pointerHeight={4}
  />
  <Text
    text={def.name}
    fontSize={11}
    fontFamily="Inter"
    fill="#fff"
    padding={3}
  />
</Label>
```

### EditorCanvas.tsx

One-line change to `src/components/carousel-editor/EditorCanvas.tsx`:

```tsx
// Add key prop to reset KonvaCanvas state on slide switch
<KonvaCanvas
  key={`${templateId}-${selectedSlideIndex}`}
  // ... existing props
/>
```

## References

- Brainstorm: `docs/brainstorms/2026-03-04-canvas-layer-visibility-brainstorm.md`
- KonvaCanvas source: `src/components/carousel-editor/KonvaCanvas.tsx`
- EditorCanvas source: `src/components/carousel-editor/EditorCanvas.tsx`
- Template layer defs: `src/lib/carousel/template-layers.ts`
- Konva Label docs: https://konvajs.org/docs/shapes/Label.html
