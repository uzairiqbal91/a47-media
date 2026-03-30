---
title: "Refine Prompt UI: Frame Picker Two-Step Flow + Collapsed Prompt Card"
type: ui-feature
category: ui-bugs
tags: [react, jsx, video-refinement, frame-picker, conversational-ui, ux]
components: [useRefinementChat, VideoRefinementChat, VideoLightbox, AiVideoStudio]
related_files:
  - src/components/ai-videos/useRefinementChat.tsx
  - src/components/ai-videos/VideoRefinementChat.tsx
  - src/components/ai-videos/VideoLightbox.tsx
  - src/components/ai-videos/AiVideoStudio.tsx
  - src/components/ai-videos/capture-frame.ts
  - src/app/api/ai-videos/refine-prompt/route.ts
date: 2026-03-26
status: complete
---

# Refine Prompt UI: Frame Picker Two-Step Flow + Collapsed Prompt Card

## Problem Symptoms

1. **JSX parse errors** after edit: "Expected corresponding closing tag for JSX fragment", `')' expected`, `Cannot find name 'div'` — around 12 TypeScript errors in `useRefinementChat.tsx`.
2. **Frame thumbnails too small / horizontal** — original 120×68px horizontal strip, hard to evaluate visual quality.
3. **Full raw prompt shown inline** — 500–1500 character generation prompts overwhelming the chat panel.

---

## Root Cause

### JSX Structural Bug

The Edit tool replaced the inner content of a `{msg.role === 'assistant' && msg.refinedPrompt && (` conditional block but cut off mid-replacement. The new code added a `<>` fragment wrapper inside a nested `{(...) && (` conditional, but the old closing tags (`</div>`, `)}`, `</div>`, `</div>`) remained. This left:

- `</>` fragment never closed (closed with `</div>` instead)
- One `)}` missing for the `msg.refinedPrompt &&` outer conditional
- Extra `</div>` where `)}` was needed

### UX Issues

- Frame thumbnails in `flex flex-wrap` with fixed pixels lacked visual weight for evaluation
- Full prompt pasted inline creates information overload; the API already returns a 1–2 sentence `explanation` in `data.explanation` (stored as `msg.content`) — perfect for default display

---

## Fix 1: JSX Closing Tag Structure

When nesting `<>` fragment inside a `{expr && (...)}` conditional inside another `{expr && (...)}` conditional, the closing order must be strictly inside-out:

```
{msg.role === 'assistant' && msg.refinedPrompt && (    ← opens
  <div className="space-y-2">                          ← opens
    {(selectedFrameIndex !== null || ...) && (         ← opens
      <>                                               ← opens
        ...content...
      </>                                              ← closes fragment FIRST
    )}                                                 ← closes inner conditional
  </div>                                               ← closes div
)}                                                     ← closes outer conditional
```

The orphaned tags were replaced:

```diff
- </div>   ← was trying to close fragment with wrong tag
- )}
- </div>
- </div>
+ </>       ← properly closes <> fragment (20 spaces indent)
+ )}        ← closes {(selectedFrameIndex !== null...) && (
+ </div>    ← closes space-y-2 div
+ )}        ← closes {msg.role === 'assistant' && msg.refinedPrompt && (
+ </div>    ← closes max-w-[90%] div
+ </div>    ← closes message container
```

**Key rule**: Count your open JSX expressions and tags. Each `{expr && (` needs a matching `)}`. Each `<>` needs `</>`. Close them in reverse order of opening.

---

## Fix 2: Frame Thumbnails — One Per Row, Full Width

```diff
- <div className="flex gap-1.5 flex-wrap">
-   <button style={{ width: 120, height: 68 }} ...>
+ <div className="flex flex-col gap-2">
+   <button className="relative w-full rounded-md overflow-hidden border-2 border-transparent hover:border-primary/60 transition-colors aspect-video" ...>
```

- `flex flex-col` → vertical stack, one frame per row
- `w-full aspect-video` → fills container width at 16:9 ratio (no hardcoded pixels)
- Added frame number badge: `<span className="absolute bottom-1 left-1 bg-black/50 text-white text-[9px] px-1 rounded">{idx + 1}</span>`

---

## Fix 3: Collapsed Prompt Card with Expand Toggle

The API already returns `explanation` (1–2 sentences) alongside `refinedPrompt`. It's stored as `msg.content`. Use that as the default visible text; hide the full prompt behind a toggle.

### State (inside `RefinementChatMessages`)

```typescript
const [expandedPrompts, setExpandedPrompts] = useState<Set<number>>(new Set())

function toggleExpand(idx: number) {
  setExpandedPrompts(prev => {
    const next = new Set(prev)
    next.has(idx) ? next.delete(idx) : next.add(idx)
    return next
  })
}
```

### Card JSX

```tsx
<div className="bg-muted/50 border border-border rounded-lg px-3 py-2 space-y-1.5">
  {/* Explanation — always visible */}
  <p className="text-xs text-foreground leading-relaxed">{msg.content}</p>

  {/* Toggle */}
  <button
    type="button"
    onClick={() => toggleExpand(i)}
    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
  >
    {expandedPrompts.has(i) ? (
      <>Hide full prompt <ChevronUp className="h-3 w-3" /></>
    ) : (
      <>View full prompt <ChevronDown className="h-3 w-3" /></>
    )}
  </button>

  {/* Expandable full prompt */}
  {expandedPrompts.has(i) && (
    <div className="border-t border-border pt-1.5">
      <p className="text-[10px] text-muted-foreground leading-relaxed max-h-32 overflow-y-auto">
        {msg.refinedPrompt}
      </p>
    </div>
  )}
</div>
```

Import: `import { Loader2, ChevronDown, ChevronUp } from 'lucide-react'`

---

## Fix 4: onSelectFrame Type — Use null, Not -1

The "Change" (deselect) button previously called `onSelectFrame(-1)` as a magic reset value. Since `selectedFrameIndex` is typed `number | null`, use `null` explicitly:

```diff
- onSelectFrame: (idx: number) => void
+ onSelectFrame: (idx: number | null) => void

- onClick={() => onSelectFrame(-1)}
+ onClick={() => onSelectFrame(null)}
```

---

## Data Flow Summary

```
API returns { refinedPrompt, explanation }
  → msg.content = explanation  (shown by default)
  → msg.refinedPrompt = full prompt  (hidden, expandable)
  → captureFrames(video.video_url) triggered → capturedFrames state

Frame picker (Step 1):
  → User picks frame → selectedFrameIndex set → picker collapses to badge
  → User clicks "Skip" → onGenerateNow(prompt) without frameBase64

Generate (Step 2):
  → onGenerateNow(prompt, frameBase64?)
  → VideoRefinementChat/VideoLightbox thread frameBase64 up to AiVideoStudio
  → base64ToFile() + POST /api/ai-videos/upload-frame → referenceImageUrl
  → handleSubmit({ ...options, referenceImageUrl })
```

---

## Prevention

- **When editing JSX with nested conditionals**: prefer replacing the entire block (from opening `{` to closing `)}`) rather than inner content only — ensures matching tags.
- **Verify with `npx tsc --noEmit`** after edits to catch JSX structural errors before testing in browser.
- **`msg.content` for explanation**: the `explanation` field from `refine-prompt/route.ts` is already the human-readable summary — use it as default chat text, not the raw prompt.

---

## References

- Frame capture utility: `src/components/ai-videos/capture-frame.ts`
- API explanation field: `src/app/api/ai-videos/refine-prompt/route.ts:206-209`
- Plan: `docs/plans/2026-03-26-feat-refine-prompt-ui-improvements-plan.md`
- Frame picker plan: `docs/plans/2026-03-26-feat-frame-picker-reference-image-plan.md`
