---
title: "ChatPanel collapsed to narrow strip due to wrapper div missing width"
category: ui-bugs
date: 2026-03-18
tags: [css, layout, flexbox, workspace, chat-panel]
modules: [ChatPanel, ChatPanelWrapper]
---

## Problem

The workspace chat panel rendered as an unusable narrow strip (~50px wide). Text wrapped on every word, input was cut off, and scrolling was impossible.

## Root Cause

`ChatPanel` used `w-[38%]` to size itself, but `ChatPanelWrapper` (its parent) was a plain `<div>` with no width constraint. In a flex layout, percentage-width children need a parent with a defined size. The wrapper collapsed to content width, and `38% of nothing` made the chat panel tiny.

```tsx
// ChatPanelWrapper (before)
<div className={isOnChatTab ? '' : 'hidden'}>
  <ChatPanel />  {/* w-[38%] of an unsized parent = collapsed */}
</div>
```

## Solution

Move the width to the wrapper and make ChatPanel fill its container:

```tsx
// ChatPanelWrapper (after)
<div className={isOnChatTab ? 'w-[38%] flex-shrink-0' : 'hidden'}>
  <ChatPanel />  {/* w-full h-full — fills wrapper */}
</div>

// ChatPanel root div
<div className="w-full h-full bg-card border-r ...">
```

## Prevention

- When using percentage widths (`w-[38%]`, `w-1/3`, etc.), ensure the parent has a defined width. In flexbox, this usually means the parent needs either a fixed width or `flex-shrink-0`.
- If a wrapper div exists purely for show/hide toggling, it must pass through the size constraints to its children.
