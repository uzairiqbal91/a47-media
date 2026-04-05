# AI Videos Page Design System Alignment

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `/dashboard/ai-videos` to fully align with DESIGN.md — fix all typography, spacing, shadow, color, and component violations while improving layout and removing the compact gallery view.

**Architecture:** Pure visual redesign of 8 existing components + 1 page file. No new files created. Left panel widens to 380px, gallery view toggle removed, credit balance surfaced in gallery header. All hand-rolled controls replaced with shadcn equivalents. All inline SVGs replaced with Lucide icons.

**Tech Stack:** Next.js 14, React 19, TypeScript, Tailwind CSS, shadcn/ui, Lucide React

---

## File Map

| File | Action | Responsibility |
|------|--------|---------------|
| `src/app/dashboard/ai-videos/page.tsx` | Modify | Pass `creditBalance` to `AiVideoStudio` |
| `src/components/ai-videos/AiVideoStudio.tsx` | Modify | Widen left panel, remove view toggle, add credit balance to gallery header, accept `creditBalance` prop |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Modify | Fix typography, replace custom switch with shadcn, replace inline SVGs with Lucide, add section dividers, panel header, primary button shadow |
| `src/components/ai-videos/VideoHistoryList.tsx` | Modify | Remove `compact` prop, remove `viewMode` prop, fix grid gap, improve empty state |
| `src/components/ai-videos/VideoCard.tsx` | Modify | Remove `compact` prop, add card shadows + hover lift, fix typography violations, fix color anti-patterns, add metadata badges |
| `src/components/ai-videos/VideoLightbox.tsx` | Modify | Fix typography violations, replace inline SVGs with Lucide |
| `src/components/ai-videos/VideoRefinementChat.tsx` | Modify | Minor typography fixes |
| `src/components/ai-videos/useRefinementChat.tsx` | Modify | Fix typography violations in `RefinementChatMessages`, replace inline SVGs with Lucide, replace raw buttons with shadcn Button |
| `src/components/ai-videos/HackathonWelcomeOverlay.tsx` | Modify | Align with DESIGN.md tokens |

---

### Task 1: Pass creditBalance through to AiVideoStudio

**Files:**
- Modify: `src/app/dashboard/ai-videos/page.tsx:40-49`
- Modify: `src/components/ai-videos/AiVideoStudio.tsx:39-42` (interface) and `:268-327` (render)

- [ ] **Step 1: Update page.tsx to pass creditBalance**

In `src/app/dashboard/ai-videos/page.tsx`, add `creditBalance` prop to `AiVideoStudio`:

```tsx
// line 44-46: add creditBalance prop
<AiVideoStudio
  initialVideos={(videos ?? []) as AiVideoGeneration[]}
  maxConcurrent={maxConcurrent}
  creditBalance={creditBalance}
/>
```

- [ ] **Step 2: Update AiVideoStudio interface and props**

In `src/components/ai-videos/AiVideoStudio.tsx`, add `creditBalance` to the interface:

```tsx
interface AiVideoStudioProps {
  initialVideos: AiVideoGeneration[]
  maxConcurrent: number
  creditBalance: number | null
}

export function AiVideoStudio({ initialVideos, maxConcurrent, creditBalance }: AiVideoStudioProps) {
```

- [ ] **Step 3: Verify build**

Run: `npx next build 2>&1 | head -30` — or just `npm run dev` and check for type errors. Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/app/dashboard/ai-videos/page.tsx src/components/ai-videos/AiVideoStudio.tsx
git commit -m "feat(ai-videos): pass creditBalance through to AiVideoStudio"
```

---

### Task 2: Remove GalleryViewToggle from AI Videos page

**Files:**
- Modify: `src/components/ai-videos/AiVideoStudio.tsx`
- Modify: `src/components/ai-videos/VideoHistoryList.tsx`
- Modify: `src/components/ai-videos/VideoCard.tsx`

**Note:** GalleryViewToggle is also used by AI Images (`ImageGrid.tsx`, `AiImageStudio.tsx`) — do NOT delete the shared component file.

- [ ] **Step 1: Remove view toggle from AiVideoStudio**

In `src/components/ai-videos/AiVideoStudio.tsx`:

1. Remove these imports:
```tsx
// DELETE this import
import { GalleryViewToggle, getInitialViewMode, persistViewMode, type GalleryViewMode } from '@/components/shared/GalleryViewToggle'
```

2. Remove these state/callback lines (~lines 50, 62-65):
```tsx
// DELETE these lines
const [viewMode, setViewMode] = useState<GalleryViewMode>(getInitialViewMode)

const handleViewModeChange = useCallback((mode: GalleryViewMode) => {
  setViewMode(mode)
  persistViewMode(mode)
}, [])
```

3. Remove the `viewMode` prop from `VideoHistoryList` (~line 316):
```tsx
// REMOVE viewMode={viewMode} from this JSX
<VideoHistoryList
  videos={videos}
  onDelete={handleDelete}
  onRetry={handleRetry}
  onRefine={handleRefine}
  onSubmitRefined={handleSubmitRefined}
  availableSlots={availableSlots}
/>
```

4. Remove the `GalleryViewToggle` from the gallery header (~lines 302-304):
```tsx
// DELETE this block
<div className="ml-auto">
  <GalleryViewToggle mode={viewMode} onChange={handleViewModeChange} />
</div>
```

- [ ] **Step 2: Remove viewMode prop from VideoHistoryList**

In `src/components/ai-videos/VideoHistoryList.tsx`:

1. Remove `GalleryViewMode` import:
```tsx
// DELETE this import
import type { GalleryViewMode } from '@/components/shared/GalleryViewToggle'
```

2. Remove `viewMode` from interface and destructure:
```tsx
interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
  availableSlots: number
  // viewMode REMOVED
}

export function VideoHistoryList({ videos, onDelete, onRetry, onRefine, onSubmitRefined, availableSlots }: VideoHistoryListProps) {
```

3. Remove `compact` prop from `VideoCard`:
```tsx
<VideoCard
  video={video}
  onClick={() => setLightboxIndex(i)}
/>
```

- [ ] **Step 3: Remove compact prop from VideoCard**

In `src/components/ai-videos/VideoCard.tsx`:

1. Remove `compact` from interface:
```tsx
interface Props {
  video: AiVideoGeneration
  onClick: () => void
}
```

2. Update main function signature:
```tsx
export function VideoCard({ video, onClick }: Props) {
```

3. Remove `compact` parameter from all sub-components (`ProcessingCard`, `FailedCard`, `CancelledCard`, `CompletedCard`). Remove all `{!compact && (...)}` conditional blocks — always show the content area. For example, in `ProcessingCard`:

```tsx
function ProcessingCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  // ... (elapsed state unchanged)
  return (
    <div className="rounded-lg overflow-hidden bg-muted cursor-pointer" onClick={onClick}>
      <div className="aspect-video relative animate-pulse bg-muted">
        {/* ... center content unchanged ... */}
      </div>
      <div className="p-2">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
      </div>
    </div>
  )
}
```

Apply the same pattern to `FailedCard`, `CancelledCard`, and `CompletedCard` — remove `compact` param and always render the bottom content area.

- [ ] **Step 4: Verify build**

Run: `npm run dev` — check for type errors. Expected: no errors, page renders without toggle.

- [ ] **Step 5: Commit**

```bash
git add src/components/ai-videos/AiVideoStudio.tsx src/components/ai-videos/VideoHistoryList.tsx src/components/ai-videos/VideoCard.tsx
git commit -m "refactor(ai-videos): remove gallery view toggle, always show detailed view"
```

---

### Task 3: Redesign VideoGeneratorForm — layout, typography, components

This is the largest task. It touches the entire left panel form.

**Files:**
- Modify: `src/components/ai-videos/VideoGeneratorForm.tsx`

**Design system fixes applied:**
- `text-[10px]` → `text-xs` (12px minimum)
- `text-[11px]` → `text-xs`
- Hand-rolled toggle → shadcn `Switch`
- Hand-rolled enhance button → shadcn `Button` variant="outline"
- Inline SVGs → Lucide icons (`Sparkles`, `Zap`, `ImagePlus`, `Volume2`)
- Generate button gets primary shadow from DESIGN.md
- Section dividers between form groups
- Panel header added
- `border-input` on textarea (not `border-border`)

- [ ] **Step 1: Update imports**

Replace the top of `VideoGeneratorForm.tsx` imports section:

```tsx
'use client'

import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react'
import { toast } from 'sonner'
import { Sparkles, Zap, ImagePlus, X as XIcon, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, getDefaultOptions, calculateVideoCreditCost, isSeedanceResolution, type ModelId, type SeedanceResolution } from '@/lib/ai/ai-video-models'
import type { SubmitFormData } from './AiVideoStudio'
```

- [ ] **Step 2: Replace FrameUploadSlot inline SVGs with Lucide**

Replace the empty-state SVG inside `FrameUploadSlot` with Lucide `ImagePlus`, and the close button SVG with Lucide `XIcon`:

```tsx
function FrameUploadSlot({ label, url, isUploading, onUpload, onClear }: FrameUploadSlotProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    await onUpload(file)
    e.target.value = ''
  }

  return (
    <div
      className={cn(
        'relative w-16 h-16 rounded-lg border-2 border-dashed transition-all duration-300',
        url ? 'border-border cursor-default' : 'border-border/50 hover:border-primary/50 cursor-pointer',
        isUploading ? 'opacity-60 pointer-events-none' : ''
      )}
      onClick={() => !url && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleFileChange}
      />
      {isUploading ? (
        <Spinner className="absolute inset-0 m-auto h-4 w-4" />
      ) : url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} className="w-full h-full object-cover rounded-lg" />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClear() }}
            className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive transition-colors"
            aria-label={`Remove ${label}`}
          >
            <XIcon className="h-2.5 w-2.5" />
          </button>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
          <span className="text-xs text-muted-foreground/50 leading-tight text-center">{label}</span>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 3: Rewrite the form JSX (return block)**

Replace the entire `return (...)` block of the `VideoGeneratorForm` component (from `return (` through the closing `)` before the `}`). This is the complete redesigned form:

```tsx
  return (
    <form onSubmit={handleSubmit} className="flex flex-col h-full">
      {/* ── Panel header ── */}
      <div className="px-6 py-4 border-b border-border">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-primary" />
          <h2 className="text-lg font-semibold font-display text-foreground">Video generator</h2>
        </div>
      </div>

      {/* ── ZONE 1: Prompt area ── */}
      <div className="px-6 py-5 border-b border-border">
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-medium text-foreground">
            Describe your video
          </label>
          {promptLength > 0 && (
            <span className={cn(
              'text-xs tabular-nums',
              promptPercentage >= 100 ? 'text-destructive font-medium' :
              promptPercentage >= 90  ? 'text-amber-500' :
              'text-muted-foreground'
            )}>
              {promptLength} / {maxPromptChars}
            </span>
          )}
        </div>
        <textarea
          ref={textareaRef}
          id="prompt"
          rows={3}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="A cinematic aerial shot of a newsroom at night, warm lights glowing through glass windows..."
          className={cn(
            'w-full rounded-lg border px-3 py-2.5 text-sm resize-none',
            'bg-background text-foreground placeholder:text-muted-foreground/60',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'transition-colors',
            promptLength > maxPromptChars ? 'border-destructive' : 'border-input'
          )}
          maxLength={maxPromptChars + 100}
        />

        {/* Enhance prompt button */}
        {prompt.trim().length > 0 && (
          <div className="flex justify-end mt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleEnhancePrompt}
              disabled={isEnhancing || isSubmitting}
              className="gap-1.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary"
            >
              {isEnhancing ? (
                <>
                  <Spinner className="h-3 w-3" />
                  Enhancing...
                </>
              ) : (
                <>
                  <Sparkles className="h-3 w-3" />
                  Enhance prompt
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      {/* ── ZONE 2: Scrollable settings ── */}
      <div className="flex-1 overflow-y-auto min-h-0 px-6 py-5 space-y-5">
        {/* Frame guides */}
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-2 block">Frame guides</label>
          <div className="flex items-start gap-3">
            <FrameUploadSlot
              label="First frame"
              url={firstFrameUrl}
              isUploading={isUploadingFirst}
              onUpload={(file) => handleFrameUpload('first', file)}
              onClear={() => setFirstFrameUrl(null)}
            />
            <FrameUploadSlot
              label="Last frame"
              url={lastFrameUrl}
              isUploading={isUploadingLast}
              onUpload={(file) => handleFrameUpload('last', file)}
              onClear={() => setLastFrameUrl(null)}
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs text-muted-foreground leading-snug">
                Guide start and end motion.
              </p>
            </div>
          </div>
        </div>

        <div className="border-b border-border" />

        {/* Aspect ratio pills */}
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-2 block">Aspect ratio</label>
          <div className="flex flex-wrap gap-1.5">
            {ratioChoices.map((choice, i) => (
              <button key={choice} type="button" onClick={() => handleOptionChange('ratio', choice)}
                className={cn(
                  'flex flex-col items-center gap-0.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-all duration-300 min-w-[40px]',
                  ratioValue === choice
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:border-primary/50 hover:-translate-y-0.5'
                )}>
                <RatioIcon ratio={choice} className="h-4 w-4" />
                <span>{ratioLabels[i]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Duration slider */}
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-2 block">Duration</label>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={selectedModel.options.duration?.min as number ?? 5}
              max={selectedModel.options.duration?.max as number ?? 10}
              step={(selectedModel.options.duration?.step as number | undefined) ?? 1}
              value={durationSec}
              onChange={e => handleOptionChange('duration', Number(e.target.value))}
              className="flex-1 accent-primary h-4"
            />
            <span className="text-xs font-medium text-foreground tabular-nums whitespace-nowrap">
              {durationSec}s <span className="text-muted-foreground/60">/ {frames}f</span>
            </span>
          </div>
        </div>

        {/* Output sound toggle — using shadcn Switch */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
            <label htmlFor="generate-audio" className="text-xs font-medium text-muted-foreground">Output sound</label>
          </div>
          <Switch
            id="generate-audio"
            checked={Boolean(options.generateAudio)}
            onCheckedChange={(checked) => handleOptionChange('generateAudio', checked)}
          />
        </div>

        <div className="border-b border-border" />

        {/* Resolution pills */}
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-2 block">Resolution</label>
          <div className="flex gap-1.5">
            {resolutionChoices.map(choice => (
              <button key={choice} type="button" onClick={() => handleOptionChange('resolution', choice)}
                className={cn(
                  'rounded-[8px] border px-2.5 py-1 text-xs font-medium transition-all duration-300',
                  resolution === choice
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                )}>
                {choice}
              </button>
            ))}
          </div>
        </div>

        {/* Quantity */}
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-2 block">Quantity</label>
          <div className="flex gap-1.5">
            {[1, 2].map(n => (
              <button key={n} type="button" onClick={() => handleOptionChange('quantity', n)}
                className={cn(
                  'rounded-[8px] border px-3 py-1.5 text-xs font-medium transition-all duration-300',
                  quantity === n
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                )}>
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="border-b border-border" />

        {/* Reference image */}
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-2 block">Reference image</label>
          <div className="flex items-start gap-3">
            <FrameUploadSlot
              label="Reference"
              url={referenceImageUrl}
              isUploading={isUploadingRef}
              onUpload={(file) => handleFrameUpload('reference', file)}
              onClear={() => setReferenceImageUrl(null)}
            />
            <p className="text-xs text-muted-foreground leading-snug flex-1">
              Influences visual style without constraining frames.
            </p>
          </div>
        </div>

        {/* Negative prompt */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="negative-prompt" className="text-xs font-medium text-muted-foreground">
              Negative prompt
            </label>
            {negativePrompt.length > 0 && (
              <span className={cn(
                'text-xs tabular-nums',
                negativePrompt.length > maxNegativeChars ? 'text-destructive font-medium' : 'text-muted-foreground'
              )}>
                {negativePrompt.length} / {maxNegativeChars}
              </span>
            )}
          </div>
          <textarea
            id="negative-prompt"
            rows={2}
            value={negativePrompt}
            onChange={e => setNegativePrompt(e.target.value)}
            placeholder="blurry, low quality, watermark..."
            className={cn(
              'w-full rounded-lg border px-3 py-2 text-sm resize-none',
              'bg-background text-foreground placeholder:text-muted-foreground',
              'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              'transition-colors',
              negativePrompt.length > maxNegativeChars ? 'border-destructive' : 'border-input'
            )}
            maxLength={maxNegativeChars + 100}
          />
        </div>
      </div>

      {/* ── ZONE 3: Pinned generate button ── */}
      <div className="px-6 py-4 border-t border-border">
        {availableSlots === 0 && !isSubmitting && (
          <p className="text-xs text-amber-500 mb-2 text-center">All slots in use — wait for a video to finish.</p>
        )}
        <Button
          type="submit"
          disabled={
            isSubmitting ||
            promptLength === 0 ||
            promptLength > maxPromptChars ||
            negativePrompt.length > maxNegativeChars ||
            isUploadingFirst ||
            isUploadingLast ||
            isUploadingRef ||
            availableSlots === 0
          }
          className="w-full gap-1.5 shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)] transition-all duration-300"
        >
          {isSubmitting ? (
            <>
              <Spinner className="h-4 w-4" />
              Generating...
            </>
          ) : (
            <>
              <Zap className="h-4 w-4" />
              Generate x{quantity}
              <span className="text-xs opacity-70">({totalCreditCost} cr)</span>
            </>
          )}
        </Button>
      </div>
    </form>
  )
```

- [ ] **Step 4: Verify the form renders correctly**

Run: `npm run dev` — navigate to `/dashboard/ai-videos`. Expected:
- Panel header says "Video generator" with Zap icon
- Prompt area has proper focus ring (`focus-visible:ring-1 ring-ring`)
- Enhance button is shadcn `Button` with outline variant
- Sound toggle is shadcn `Switch`
- Section dividers visible between groups
- Generate button has red glow shadow
- All text is `text-xs` minimum (no 10px/11px)
- Frame upload slots use Lucide icons

- [ ] **Step 5: Commit**

```bash
git add src/components/ai-videos/VideoGeneratorForm.tsx
git commit -m "refactor(ai-videos): redesign VideoGeneratorForm to align with design system"
```

---

### Task 4: Redesign VideoCard — shadows, hover, typography, metadata

**Files:**
- Modify: `src/components/ai-videos/VideoCard.tsx`

**Design system fixes:**
- Add card shadow: `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]`
- Add hover lift: `hover:-translate-y-1 hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)]`
- `text-[10px]` → `text-xs`
- `text-green-600` → `text-emerald-700`
- `text-green-400` → `text-emerald-500` (won't appear here but fix for consistency)
- Add metadata badges (resolution, duration) below prompt

- [ ] **Step 1: Rewrite the entire VideoCard.tsx**

Replace the entire file content of `src/components/ai-videos/VideoCard.tsx`:

```tsx
'use client'

import { useState, useRef, useEffect } from 'react'
import { Loader2, AlertCircle, X as XIcon, Clock, Maximize } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { timeAgo, formatElapsed } from './utils'
import { cn } from '@/lib/utils'

interface Props {
  video: AiVideoGeneration
  onClick: () => void
}

export function VideoCard({ video, onClick }: Props) {
  if (video.status === 'pending' || video.status === 'processing' || video.status === 'downloading') {
    return <ProcessingCard video={video} onClick={onClick} />
  }
  if (video.status === 'failed') {
    return <FailedCard video={video} onClick={onClick} />
  }
  if (video.status === 'cancelled') {
    return <CancelledCard video={video} onClick={onClick} />
  }
  return <CompletedCard video={video} onClick={onClick} />
}

// ── Shared card wrapper ──

function CardShell({ onClick, className, children }: { onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-lg overflow-hidden bg-card border border-border cursor-pointer',
        'shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]',
        'hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1',
        'transition-all duration-300',
        className
      )}
      onClick={onClick}
    >
      {children}
    </div>
  )
}

// ── Metadata badges ──

function MetadataBadges({ video }: { video: AiVideoGeneration }) {
  const duration = video.options?.duration as number | undefined
  const resolution = video.options?.resolution as string | undefined
  const ratio = video.options?.ratio as string | undefined

  const badges = [
    duration && `${duration}s`,
    resolution,
    ratio,
  ].filter(Boolean)

  if (badges.length === 0) return null

  return (
    <div className="flex items-center gap-1.5 mt-1.5">
      {badges.map((badge) => (
        <span key={badge} className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">
          {badge}
        </span>
      ))}
    </div>
  )
}

// ── Processing Card ──

function ProcessingCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video.created_at])

  return (
    <CardShell onClick={onClick} className="bg-muted border-transparent">
      <div className="aspect-video relative animate-pulse bg-muted">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
          {video.queue_position != null && video.status === 'pending' && (
            <span className="text-xs text-muted-foreground">
              Position {video.queue_position}
            </span>
          )}
          {elapsed && (
            <span className="text-xs text-muted-foreground/60 tabular-nums">
              {elapsed}
            </span>
          )}
        </div>
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
      </div>
    </CardShell>
  )
}

// ── Failed Card ──

function FailedCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  const { label } = categorizeVideoError(video.error_message)

  return (
    <CardShell onClick={onClick} className="bg-destructive/5 border-destructive/20">
      <div className="aspect-video relative flex flex-col items-center justify-center gap-1 p-4">
        <AlertCircle className="h-6 w-6 text-destructive" />
        <p className="text-xs text-destructive text-center line-clamp-2">{label}</p>
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-2 mt-1.5">
          {video.credits_refunded && (
            <span className="text-xs text-emerald-700">Credits refunded</span>
          )}
          <span className="text-xs text-muted-foreground">{timeAgo(video.created_at)}</span>
        </div>
      </div>
    </CardShell>
  )
}

// ── Cancelled Card ──

function CancelledCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  return (
    <CardShell onClick={onClick} className="opacity-60">
      <div className="aspect-video relative flex items-center justify-center bg-muted">
        <XIcon className="h-6 w-6 text-muted-foreground/40" />
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-2 mt-1.5">
          <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">Cancelled</span>
          {video.credits_refunded && (
            <span className="text-xs text-emerald-700">Credits refunded</span>
          )}
        </div>
      </div>
    </CardShell>
  )
}

// ── Completed Card ──

function CompletedCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  const thumbRef = useRef<HTMLVideoElement>(null)
  const [pinnedUrl] = useState(() => video.video_url)

  if (!pinnedUrl) return null

  return (
    <CardShell
      onClick={onClick}
      className="group"
    >
      <div className="aspect-video relative">
        <video
          ref={thumbRef}
          src={pinnedUrl}
          muted
          playsInline
          preload="metadata"
          className="w-full h-full object-cover"
          onMouseEnter={() => { thumbRef.current?.play().catch(() => {}) }}
          onMouseLeave={() => {
            if (thumbRef.current) {
              thumbRef.current.pause()
              thumbRef.current.currentTime = 0
            }
          }}
        />
        {/* Hover overlay */}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-all duration-300 flex items-center justify-center pointer-events-none">
          <svg
            className="h-8 w-8 text-white opacity-0 group-hover:opacity-100 transition-opacity duration-300"
            fill="currentColor"
            viewBox="0 0 24 24"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        </div>
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center justify-between mt-1.5">
          <span className="text-xs text-muted-foreground">{timeAgo(video.created_at)}</span>
        </div>
        <MetadataBadges video={video} />
      </div>
    </CardShell>
  )
}
```

**Note on CompletedCard:** The hover play/pause is moved to `onMouseEnter`/`onMouseLeave` on the `<video>` element itself instead of the parent div, because the parent now has the card shell wrapper. The `group` class on `CardShell` is passed via `className` to enable `group-hover` for the play icon overlay.

- [ ] **Step 2: Verify cards render correctly**

Run: `npm run dev` — navigate to `/dashboard/ai-videos`. Expected:
- Cards have subtle shadow
- Hover on completed card shows lift + enhanced shadow + play overlay
- Failed cards show `text-emerald-700` for "Credits refunded"
- All text is `text-xs` minimum
- Metadata badges (duration, resolution, ratio) appear below prompt on completed cards

- [ ] **Step 3: Commit**

```bash
git add src/components/ai-videos/VideoCard.tsx
git commit -m "refactor(ai-videos): redesign VideoCard with design system shadows, hover lift, and metadata badges"
```

---

### Task 5: Redesign AiVideoStudio gallery header + left panel width

**Files:**
- Modify: `src/components/ai-videos/AiVideoStudio.tsx:268-327` (render block)

- [ ] **Step 1: Update the render block**

In `src/components/ai-videos/AiVideoStudio.tsx`, replace the entire `return (...)` block:

```tsx
  return (
    <div className="flex h-[calc(100vh-80px)] bg-background text-foreground">
      {/* ── LEFT PANEL ── */}
      <div className="w-[380px] flex-shrink-0 border-r border-border flex flex-col bg-card">
        {isRefining && refinementVideo ? (
          <VideoRefinementChat
            video={refinementVideo}
            onComplete={handleRefineComplete}
            onBack={handleRefineBack}
            availableSlots={availableSlots}
          />
        ) : (
          <VideoGeneratorForm
            ref={formRef}
            onSubmit={handleSubmit}
            isSubmitting={isSubmitting}
            prefillData={retryData}
            availableSlots={availableSlots}
          />
        )}
      </div>

      {/* ── RIGHT GALLERY ── */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Gallery header */}
        <div className="sticky top-0 z-10 px-6 py-4 border-b border-border bg-background/95 backdrop-blur-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-semibold text-foreground font-display">
                My videos
              </h2>
              {videos.length > 0 && (
                <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                  {videos.length}
                </span>
              )}
            </div>
            {creditBalance !== null && (
              <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <svg className="h-4 w-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                <span className="font-medium text-foreground">{creditBalance}</span>
                <span>credits</span>
              </div>
            )}
          </div>
        </div>

        {/* Scrollable gallery */}
        <div ref={galleryRef} className="flex-1 overflow-y-auto px-6 py-5">
          <VideoHistoryList
            videos={videos}
            onDelete={handleDelete}
            onRetry={handleRetry}
            onRefine={handleRefine}
            onSubmitRefined={handleSubmitRefined}
            availableSlots={availableSlots}
          />
        </div>

        <FloatingProcessingIndicator
          processingCount={activeJobCount}
          galleryRef={galleryRef}
          processingSelector="[data-processing]"
        />
      </div>
    </div>
  )
```

**Key changes:**
- Left panel: `w-[340px]` → `w-[380px]`, `bg-background` → `bg-card`
- Gallery header: larger heading (`text-lg`), count as badge pill, credit balance display with Zap icon
- Gallery padding: `py-4` → `py-5`
- Gallery header padding: `py-3` → `py-4` for breathing room

- [ ] **Step 2: Replace the Zap SVG with Lucide import**

Add `Zap` to the lucide-react import if not already there. Since the credit display uses an inline SVG for the lightning bolt, replace it with the Lucide `Zap` icon. Add at the top of `AiVideoStudio.tsx`:

```tsx
import { Zap } from 'lucide-react'
```

Then in the credit balance display, replace the inline SVG:
```tsx
<Zap className="h-4 w-4 text-primary" />
```

- [ ] **Step 3: Verify layout**

Run: `npm run dev` — Expected:
- Left panel is wider (380px)
- Left panel has `bg-card` (white) background
- Gallery header shows "My videos" (text-lg) + count badge + credit balance
- No view toggle in gallery header

- [ ] **Step 4: Commit**

```bash
git add src/components/ai-videos/AiVideoStudio.tsx
git commit -m "refactor(ai-videos): widen left panel, redesign gallery header with credit balance"
```

---

### Task 6: Redesign VideoHistoryList empty state + fix grid gap

**Files:**
- Modify: `src/components/ai-videos/VideoHistoryList.tsx`

- [ ] **Step 1: Rewrite the component**

Replace the entire file content:

```tsx
'use client'

import { useState } from 'react'
import { Video } from 'lucide-react'
import { VideoCard } from './VideoCard'
import { VideoLightbox } from './VideoLightbox'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
  availableSlots: number
}

export function VideoHistoryList({ videos, onDelete, onRetry, onRefine, onSubmitRefined, availableSlots }: VideoHistoryListProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center max-w-[400px] mx-auto py-24">
        <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
          <Video className="h-8 w-8 text-primary" />
        </div>
        <h3 className="text-lg font-semibold text-foreground font-display mb-1">Create your first video</h3>
        <p className="text-sm text-muted-foreground font-sans max-w-sm">
          Describe a scene in the panel on the left to generate AI videos. Your creations will appear here.
        </p>
      </div>
    )
  }

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {videos.map((video, i) => (
          <div
            key={video.id}
            {...(['pending', 'processing', 'downloading'].includes(video.status) ? { 'data-processing': '' } : {})}
          >
            <VideoCard
              video={video}
              onClick={() => setLightboxIndex(i)}
            />
          </div>
        ))}
      </div>

      {lightboxIndex !== null && (
        <VideoLightbox
          videos={videos}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onDelete={async (id) => {
            await onDelete(id)
            setLightboxIndex(null)
          }}
          onRetry={(video) => {
            setLightboxIndex(null)
            onRetry(video)
          }}
          onRefine={onRefine}
          onSubmitRefined={(video, prompt, options) => {
            setLightboxIndex(null)
            onSubmitRefined(video, prompt, options)
          }}
          availableSlots={availableSlots}
        />
      )}
    </>
  )
}
```

**Key changes:**
- Empty state: `bg-muted` icon container → `bg-primary/10` with `Video` Lucide icon in `text-primary`
- Empty state: follows DESIGN.md pattern (icon → heading → description → no dead end)
- Grid gap: `gap-4` → `gap-5` per DESIGN.md
- Removed `viewMode` prop and `GalleryViewMode` import

- [ ] **Step 2: Verify empty state**

Run: `npm run dev` — if you have videos, temporarily test by changing `videos.length === 0` to `true` to see the empty state. Expected: primary-colored video icon in a circle, heading in `font-display`, descriptive text.

- [ ] **Step 3: Commit**

```bash
git add src/components/ai-videos/VideoHistoryList.tsx
git commit -m "refactor(ai-videos): redesign empty state and fix grid gap to match design system"
```

---

### Task 7: Fix typography in VideoLightbox

**Files:**
- Modify: `src/components/ai-videos/VideoLightbox.tsx`

The lightbox is a dark overlay so most dark-surface patterns are correct. Main fixes:
- `text-[10px]` → `text-xs`
- `text-[11px]` → `text-xs` (in RefinementPanel)
- Replace inline SVGs in FailedView/CancelledView with Lucide

- [ ] **Step 1: Fix FailedView typography**

In `VideoLightbox.tsx`, find the `FailedView` component (~line 328) and update:

```tsx
function FailedView({ video }: { video: AiVideoGeneration }) {
  const { label, suggestion } = categorizeVideoError(video.error_message)

  return (
    <div className="w-80 bg-destructive/10 border border-destructive/20 rounded-lg flex flex-col items-center justify-center gap-3 text-center p-6">
      <AlertCircle className="h-10 w-10 text-destructive" />
      <p className="text-sm text-destructive font-medium">{label}</p>
      <p className="text-xs text-white/50">{suggestion}</p>
      {video.credits_refunded && (
        <p className="text-xs text-emerald-400">Credits refunded</p>
      )}
    </div>
  )
}
```

Changes: `text-green-400` → `text-emerald-400`

- [ ] **Step 2: Fix CancelledView in the main component**

Find the cancelled view block (~line 205) and replace the inline SVG with Lucide `XIcon`. Also fix `text-green-400`:

```tsx
) : isCancelled ? (
  <div className="w-80 h-52 bg-white/5 border border-white/10 rounded-lg flex flex-col items-center justify-center gap-3 text-center p-6">
    <X className="h-10 w-10 text-white/40" />
    <p className="text-sm text-white/70">Video cancelled</p>
    {video.credits_refunded && (
      <p className="text-xs text-emerald-400">Credits refunded</p>
    )}
  </div>
```

- [ ] **Step 3: Fix ProcessingView typography**

Find the processing view block (~line 192). Change `text-[10px]` → `text-xs`:

The `text-xs text-white/50` for queue position and `text-xs text-white/40` for elapsed are already acceptable. But ensure no `text-[10px]` remains:

```tsx
) : isProcessing ? (
  <div className="w-80 h-52 bg-white/5 border border-white/10 rounded-lg flex flex-col items-center justify-center gap-3 text-center p-6">
    <Loader2 className="h-10 w-10 text-white/60 animate-spin" />
    <p className="text-sm text-white/70">Generating video...</p>
    {video.queue_position != null && video.status === 'pending' && (
      <p className="text-xs text-white/50">Position {video.queue_position} in queue</p>
    )}
    {elapsed && (
      <p className="text-xs text-white/40 tabular-nums">{elapsed}</p>
    )}
  </div>
```

- [ ] **Step 4: Fix the RefinementPanel header typography**

In the `RefinementPanel` component (~line 345), the `text-[10px]` for the truncated prompt:

```tsx
<p className="text-xs text-muted-foreground truncate">{video.prompt}</p>
```

- [ ] **Step 5: Verify lightbox**

Run: `npm run dev` — click a video to open lightbox. Expected:
- No `text-[10px]` anywhere
- `text-emerald-400` for "Credits refunded" on dark surface
- Lucide icons used throughout

- [ ] **Step 6: Commit**

```bash
git add src/components/ai-videos/VideoLightbox.tsx
git commit -m "refactor(ai-videos): fix lightbox typography and color anti-patterns"
```

---

### Task 8: Fix typography in useRefinementChat (RefinementChatMessages)

**Files:**
- Modify: `src/components/ai-videos/useRefinementChat.tsx`

**Fixes:**
- `text-[10px]` → `text-xs` in "Refined prompt" label
- `text-[11px]` → `text-xs` in action buttons
- `text-[10px]` → `text-xs` in max turns warning and slot warning
- Replace inline SVGs in action buttons with Lucide icons
- Replace raw buttons with shadcn `Button`

- [ ] **Step 1: Update imports**

Add Lucide and Button imports at the top:

```tsx
'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Loader2, X, Pencil, Play, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { ChatMessage } from './utils'
import { renderMarkdown } from '@/lib/render-markdown'
```

- [ ] **Step 2: Fix RefinementChatMessages typography and icons**

In the `RefinementChatMessages` component, find and replace:

1. The "Refined prompt" label (around line 333):
```tsx
<p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">Refined prompt</p>
```

2. The "Use this prompt" button (around line 337-345):
```tsx
<Button
  type="button"
  variant="outline"
  size="sm"
  onClick={() => onUsePrompt(msg.refinedPrompt!)}
  className="gap-1 text-xs"
>
  <Pencil className="h-3 w-3" />
  Use this prompt
</Button>
```

3. The "Generate now" button (around line 346-358):
```tsx
<Button
  type="button"
  size="sm"
  onClick={() => onGenerateNow(msg.refinedPrompt!)}
  disabled={availableSlots <= 0}
  className="gap-1 text-xs"
  title={availableSlots <= 0 ? 'No available slots — wait for a video to finish' : undefined}
>
  <Play className="h-3 w-3" />
  Generate now
</Button>
```

4. The slot warning (around line 361-363):
```tsx
{availableSlots <= 0 && (
  <p className="text-xs text-amber-500 mt-1">Max concurrent videos reached — wait for a video to finish before generating.</p>
)}
```

5. The send button (around line 402-420) — replace inline SVGs with Lucide:
```tsx
<button
  type="button"
  onClick={() => onSend(input)}
  disabled={!input.trim() || isTyping}
  className="shrink-0 h-9 w-9 rounded-lg bg-primary text-white flex items-center justify-center hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
>
  {isTyping ? (
    <Loader2 className="h-4 w-4 animate-spin" />
  ) : (
    <Send className="h-4 w-4" />
  )}
</button>
```

- [ ] **Step 3: Verify refinement chat**

Run: `npm run dev` — open a completed video in lightbox, click "Refine". Expected:
- "Refined prompt" label is `text-xs` uppercase
- Action buttons are shadcn `Button` components
- Send button uses Lucide `Send` icon
- No `text-[10px]` or `text-[11px]` anywhere

- [ ] **Step 4: Commit**

```bash
git add src/components/ai-videos/useRefinementChat.tsx
git commit -m "refactor(ai-videos): fix refinement chat typography and replace inline SVGs with Lucide"
```

---

### Task 9: Fix VideoRefinementChat typography

**Files:**
- Modify: `src/components/ai-videos/VideoRefinementChat.tsx`

- [ ] **Step 1: Fix the header typography**

In `VideoRefinementChat.tsx`, find the truncated prompt line (~line 32):

```tsx
// Change from:
<p className="text-[10px] text-muted-foreground truncate">{video.prompt}</p>

// Change to:
<p className="text-xs text-muted-foreground truncate">{video.prompt}</p>
```

Also replace the inline SVG back arrow with Lucide. Update imports:

```tsx
'use client'

import { ChevronLeft } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { useRefinementChat, RefinementChatMessages } from './useRefinementChat'
```

Replace the back button SVG:

```tsx
<button
  type="button"
  onClick={onBack}
  className="p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
  aria-label="Back to form"
>
  <ChevronLeft className="h-4 w-4" />
</button>
```

- [ ] **Step 2: Commit**

```bash
git add src/components/ai-videos/VideoRefinementChat.tsx
git commit -m "refactor(ai-videos): fix refinement chat header typography"
```

---

### Task 10: Align HackathonWelcomeOverlay with design system

**Files:**
- Modify: `src/components/ai-videos/HackathonWelcomeOverlay.tsx`

Minor fixes — this component is already close to DESIGN.md. Fixes:
- Ensure button uses DESIGN.md primary button shadow
- `text-sidebar-muted-foreground` → `text-muted-foreground` (sidebar tokens only for sidebar, per DESIGN.md anti-patterns — but this is a navy Dialog so sidebar tokens are appropriate here). Actually, since this dialog uses `bg-secondary` which IS the sidebar color, the sidebar tokens are correct. Only fix needed is the CTA shadow.

- [ ] **Step 1: Add primary button shadow to CTA**

In `HackathonWelcomeOverlay.tsx`, update the "Start Creating" button (~line 96):

```tsx
<Button
  onClick={handleDismiss}
  className="w-full bg-primary hover:bg-primary/85 text-white font-semibold h-11 shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)] transition-all duration-300"
>
  Start Creating
</Button>
```

- [ ] **Step 2: Commit**

```bash
git add src/components/ai-videos/HackathonWelcomeOverlay.tsx
git commit -m "refactor(ai-videos): add primary button shadow to hackathon overlay CTA"
```

---

### Task 11: Fix LowCreditBanner border radius

**Files:**
- Modify: `src/components/shared/LowCreditBanner.tsx`

- [ ] **Step 1: Fix border radius**

The banner uses `rounded-[4px]` which is an arbitrary value. Per DESIGN.md, badges/pills use `rounded-full` and cards use `rounded-lg`. A banner is most like a card/alert, so use `rounded-lg`:

```tsx
// Change from:
<div className="bg-primary/10 border border-primary/20 rounded-[4px] px-4 py-3 mx-4 mt-2 flex items-center justify-between gap-4">

// Change to:
<div className="bg-primary/10 border border-primary/20 rounded-lg px-4 py-3 mx-4 mt-2 flex items-center justify-between gap-4">
```

- [ ] **Step 2: Commit**

```bash
git add src/components/shared/LowCreditBanner.tsx
git commit -m "refactor(ai-videos): fix LowCreditBanner border radius to match design system"
```

---

### Task 12: Final verification

- [ ] **Step 1: Run the build**

```bash
npm run build 2>&1 | tail -20
```

Expected: Build succeeds with no type errors.

- [ ] **Step 2: Visual verification checklist**

Navigate to `/dashboard/ai-videos` and verify:

1. **Left panel**: 380px wide, white `bg-card`, panel header with "Video generator" + Zap icon
2. **Form sections**: Dividers between frame guides / settings / reference + negative prompt
3. **Prompt textarea**: `focus-visible:ring-1 ring-ring` focus style
4. **Enhance button**: shadcn `Button` outline variant with Sparkles icon
5. **Sound toggle**: shadcn `Switch` component
6. **Generate button**: Red glow shadow, `Zap` icon
7. **Gallery header**: "My videos" (text-lg font-display), count badge, credit balance with Zap icon
8. **No view toggle** in gallery header
9. **Video cards**: Card shadow, hover lift + enhanced shadow, metadata badges
10. **Empty state**: Primary-colored Video icon, heading in font-display
11. **All text**: Minimum `text-xs` (12px) — no 10px or 11px text anywhere
12. **Colors**: No `text-green-*` — all emerald semantic tokens
13. **Icons**: All Lucide — no inline SVGs (except RatioIcon which is a custom visual)

- [ ] **Step 3: Commit final state if any adjustments needed**

If any visual tweaks are needed during verification, apply them and commit:

```bash
git add -A
git commit -m "refactor(ai-videos): final visual polish for design system alignment"
```
