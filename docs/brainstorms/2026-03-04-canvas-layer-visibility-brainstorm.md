---
title: Canvas Layer Visibility & Interaction Affordances
type: feat
status: active
date: 2026-03-04
related: docs/brainstorms/2026-03-04-carousel-visual-editor-brainstorm.md
---

# Canvas Layer Visibility & Interaction Affordances

## Problem

The Konva canvas editor uses `fill="transparent"` for all text layers because text is already baked into the background PNG (rendered by ComfyUI). This means:

- Users **cannot see** where text layer boundaries are
- Users must blindly click to discover draggable/resizable zones
- The only visual cue is a dashed outline that appears **after** selecting — but finding the layer to click is the problem
- Credit layers at the bottom are nearly impossible to discover

## What We're Building

**Always-visible layer outlines with labels** — a Figma-style approach where:

1. **All text layers always show** a subtle dashed border outline (low opacity)
2. **Hover** brightens the outline and changes cursor
3. **Click** activates selection with solid border + resize handles (existing behavior)
4. **Layer name labels** (e.g. "headline", "credit", "subtitle") shown as small tags above each outline at all times

### Visual States

| State | Outline | Fill | Label | Handles |
|-------|---------|------|-------|---------|
| Default | Subtle dashed (`rgba(0,115,103,0.15)`) | None | Yes (small tag) | No |
| Hovered | Brighter dashed (`rgba(0,115,103,0.5)`) | Very light tint | Yes (brighter) | No |
| Selected | Solid `#007367` 2px | 8% teal tint | Yes (bold) | Yes (Transformer) |

## Why This Approach

- **Simplest to build** — changes only `KonvaCanvas.tsx`, no new state management
- **Always discoverable** — users can see all editable zones immediately
- **Non-destructive** — outlines don't interfere with the background image preview
- **Familiar pattern** — matches Figma/Canva frame outlines

### Rejected Alternatives

- **Toggle edit mode**: Adds complexity (new state, toolbar button) for no real benefit — users always want to see what's editable
- **Hover-only discovery**: Clean but terrible discoverability — users must "hunt" for layers, especially small ones like credit

## Key Decisions

1. **Always-visible outlines** over toggle or hover-only
2. **Labels always shown** as small tags above each layer outline
3. **Three visual states**: default (subtle) → hover (brighter) → selected (solid + handles)
4. **Changes confined to KonvaCanvas.tsx** — add `hoveredLayer` local state, render outlines for all layers
5. **Use `defaultColor` from TemplateLayerDef** as hint for outline color on dark vs light templates (stretch goal)

## Scope

- Modify `KonvaCanvas.tsx` only
- Add `hoveredLayer` state (local, no prop drilling)
- Render always-visible `Rect` outlines for all editable text layers
- Add `onMouseEnter`/`onMouseLeave` handlers to Text nodes
- Add Konva `Text` or `Label`/`Tag` for layer name badges
- Keep existing Transformer + selection behavior unchanged
