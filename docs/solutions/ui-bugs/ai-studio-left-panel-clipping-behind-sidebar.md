---
title: "AI Studio Left Panel Content Clipped Behind Sidebar and Header"
category: ui-bugs
date: 2026-03-22
tags:
  - layout
  - negative-margins
  - sidebar
  - clipping
  - ai-images
  - ai-videos
severity: high
component:
  - AiImageStudio
  - AiVideoStudio
  - ImagePromptBar
  - VideoGeneratorForm
---

# AI Studio Left Panel Content Clipped Behind Sidebar and Header

## Problem

After restructuring AI Video and Image studios to a horizontal left-panel + right-gallery layout, the left panel content was visually clipped. Every label lost its first 1-2 characters: "Describe your image" → "escribe your image", "Reference image" → "eference image", "Size" → "ize", "Quantity" → "uantity". The "Describe your image" title was also partially hidden behind the top header bar.

## Root Cause

The studio containers used negative margins (`-mx-4 lg:-mx-8 -my-8`) inherited from the previous vertical layout to cancel the dashboard `<main>` padding and create an edge-to-edge appearance. In the old vertical layout this worked because content had its own padding. In the new horizontal layout:

1. `-mx-4 lg:-mx-8` pulled the left panel **behind the 80px sidebar** (`lg:pl-20` on the dashboard wrapper). The panel started at `80px - 32px = 48px` from viewport edge, but the sidebar covered up to 80px. Panel content at `48px + 24px(px-6) = 72px` was still behind the 80px sidebar boundary.
2. `-my-8` pushed the top of Zone 1 (the prompt section) **behind the sticky header bar**, clipping "Describe your image".

## Investigation Steps

1. **First attempt — increase padding from `p-5` to `px-6 py-5`**: Added 4px more horizontal padding. Browser test showed labels at `x=104` with sidebar ending at `x=79` — appeared to have 25px clearance. But the user's actual viewport still showed clipping. The DOM measurement was misleading because the clipping was visual (overflow hidden on parent), not a position issue.

2. **Second attempt — remove horizontal negative margins only**: Changed from `-mx-4 lg:-mx-8 -my-8` to `-my-8`. This fixed the horizontal clipping (labels fully visible), but "Describe your image" at the top was still cut off by the header because `-my-8` pushed the panel up behind the sticky header.

3. **Final fix — remove ALL negative margins**: Removed both `-mx-*` and `-my-8`. The studios now render within their natural content bounds inside the `<main>` padding. All labels fully visible, title visible, no clipping.

## Solution

Remove all negative margins from the studio container. The left-panel layout does not need edge-to-edge bleed.

### Before (broken)
```tsx
<div className="flex h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8 bg-background text-foreground">
```

### After (fixed)
```tsx
<div className="flex h-[calc(100vh-80px)] bg-background text-foreground">
```

Applied to both `AiVideoStudio.tsx` and `AiImageStudio.tsx`.

The left panel uses `px-6 py-5` padding on all three zones (prompt, settings, generate button), which provides comfortable spacing within the `<main>` padding context.

## Why Previous Attempts Failed

| Attempt | Why it failed |
|---------|--------------|
| Increase padding to `px-6` | The panel itself was positioned behind the sidebar; no amount of inner padding fixes a container that starts at the wrong position |
| Remove only `-mx-*` | Fixed horizontal clipping but `-my-8` still pushed content behind the header |

## Key Insight

**Negative margins that cancel parent padding are dangerous in horizontal split layouts.** In a vertical layout (full-width content), `-mx-4 lg:-mx-8` cancels `<main>`'s `px-4 lg:px-8` safely because content flows downward. In a horizontal split layout, the left panel's left edge IS the content boundary — negative margins push it behind fixed UI elements (sidebar, header).

## Prevention

1. **Never use negative margins on horizontal split layouts** where one panel is adjacent to a fixed sidebar. The panel needs to start within the content area, not bleed behind it.
2. **Browser-test with the actual sidebar visible** — DOM measurements (`getBoundingClientRect`) can show correct positions even when content is visually clipped by `overflow: hidden` on a parent.
3. **Test at the user's actual viewport** — the agent-browser viewport (1280x577) didn't reproduce the clipping as clearly as the user's larger screen.

## Related

- [Chat panel width collapse fix](../ui-bugs/chat-panel-width-collapse-wrapper-div.md) — same class of issue: flex layout + sidebar overlap
- [AI Studio horizontal panel layout restructure](../architecture-decisions/ai-studio-horizontal-panel-layout-restructure.md) — the redesign that introduced this bug
