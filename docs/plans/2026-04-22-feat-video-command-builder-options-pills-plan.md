---
title: "feat: Add configurable options to VideoCommandBuilder"
type: feat
status: completed
date: 2026-04-22
brainstorm: docs/brainstorms/2026-04-22-video-skill-options-command-builder-brainstorm.md
---

# feat: Add Configurable Options to VideoCommandBuilder

## Overview

Upgrade `VideoCommandBuilder` to let users visually select B-roll mode, processing mode, and lipsync resolution via pill selectors. Selections override manifest `defaultFlags` and reflect in the generated `/video` command so Claude Code runs it correctly.

## Problem Statement

Currently, options like `--broll ai` and `--layout black-bars` are hardcoded in the manifest's `defaultFlags` and silently appended to every command. Users have no visibility into these options and can't change them without manually editing the command after copying.

## Proposed Solution

Add three pill selector rows inside `VideoCommandBuilder`, between Presenter/Voice and the Generated Command section. Each selector is conditionally rendered based on template `options` flags from the manifest.

## Acceptance Criteria

- [x] B-roll mode pill selector (AI / YouTube / Hybrid) shown for templates with `supportsBroll: true`
- [x] Processing mode pill selector (Checkpoint / Auto) shown for templates with `supportsMode: true`
- [x] Lipsync resolution pill selector (720p / 1080p) shown for templates with `supportsLipsyncResolution: true`
- [x] Pill styling matches AI Video Studio pattern (`border-primary bg-primary/10 text-primary` active state)
- [x] Generated command reflects user selections (overrides `defaultFlags`)
- [x] Default values: B-roll from `defaultFlags.broll` or `hybrid`, Processing mode = `checkpoint`, Lipsync = `1080p`
- [x] `daily-highlight` template shows none of the new options (all `false`)
- [x] `weekly-replay` template shows all three options
- [x] Labels use uppercase tracking-wide muted-foreground style (matching existing Presenter/Voice labels)
- [x] No duplicate flags in generated command (user selection replaces, not appends)

## Implementation Plan

### Step 1: Extend `DownloadableTemplate` type

**File:** `src/components/video-templates/a47-internal-templates-types.ts`

Add three new optional booleans to the `options` interface:

```typescript
options?: {
  supportsPresenter?: boolean
  supportsVoice?: boolean
  supportsBroll?: boolean
  supportsMode?: boolean
  supportsLipsyncResolution?: boolean
}
```

### Step 2: Update manifest.json in plugins repo

**File:** `templates/manifest.json` in `S-W-Leong/a47-10x-team-plugins`

Add the new options flags to each template:

```json
{
  "id": "weekly-replay",
  "options": {
    "supportsPresenter": true,
    "supportsVoice": true,
    "supportsBroll": true,
    "supportsMode": true,
    "supportsLipsyncResolution": true
  }
}
```

```json
{
  "id": "daily-highlight",
  "options": {
    "supportsPresenter": false,
    "supportsVoice": true,
    "supportsBroll": false,
    "supportsMode": false,
    "supportsLipsyncResolution": false
  }
}
```

Then run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts` to regenerate `manifest-data.ts`.

### Step 3: Pass new props through InternalTemplateSubSection

**File:** `src/components/video-templates/InternalTemplateSubSection.tsx`

Add three new props to the `VideoCommandBuilder` call:

```tsx
<VideoCommandBuilder
  baseCommand={template.command}
  trailingFlags={template.commandTrailingFlags}
  defaultFlags={template.defaultFlags}
  minUrls={template.minUrls}
  maxUrls={template.maxUrls}
  supportsPresenter={template.options?.supportsPresenter}
  supportsVoice={template.options?.supportsVoice}
  supportsBroll={template.options?.supportsBroll}
  supportsMode={template.options?.supportsMode}
  supportsLipsyncResolution={template.options?.supportsLipsyncResolution}
/>
```

### Step 4: Upgrade VideoCommandBuilder

**File:** `src/components/video-templates/VideoCommandBuilder.tsx`

This is the main work. Four sub-changes:

#### 4a. Add props and state

```typescript
interface VideoCommandBuilderProps {
  // ... existing props ...
  supportsBroll?: boolean
  supportsMode?: boolean
  supportsLipsyncResolution?: boolean
}
```

```typescript
const [brollMode, setBrollMode] = useState(
  defaultFlags?.broll ?? 'hybrid'
)
const [processingMode, setProcessingMode] = useState('checkpoint')
const [lipsyncResolution, setLipsyncResolution] = useState('1080p')
```

#### 4b. Render pill selector section

Insert between the Presenter/Voice grid and the Generated Command section. Use the exact pill classes from `VideoGeneratorForm.tsx`:

```tsx
{(supportsBroll || supportsMode || supportsLipsyncResolution) && (
  <div className="space-y-4">
    {supportsBroll && (
      <div className="space-y-1.5">
        <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
          B-Roll Source
        </Label>
        <div className="flex gap-1.5">
          {[
            { value: 'ai', label: 'AI Generated' },
            { value: 'youtube', label: 'YouTube' },
            { value: 'hybrid', label: 'Hybrid' },
          ].map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setBrollMode(opt.value)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                brollMode === opt.value
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:border-primary/50'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    )}

    {supportsMode && (
      <div className="space-y-1.5">
        <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
          Processing Mode
        </Label>
        <div className="flex gap-1.5">
          {[
            { value: 'checkpoint', label: 'Checkpoint' },
            { value: 'auto', label: 'Auto' },
          ].map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setProcessingMode(opt.value)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                processingMode === opt.value
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:border-primary/50'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    )}

    {supportsLipsyncResolution && (
      <div className="space-y-1.5">
        <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
          Lipsync Resolution
        </Label>
        <div className="flex gap-1.5">
          {[
            { value: '720p', label: '720p' },
            { value: '1080p', label: '1080p' },
          ].map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setLipsyncResolution(opt.value)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                lipsyncResolution === opt.value
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:border-primary/50'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    )}
  </div>
)}
```

#### 4c. Update command generation

The key detail: user selections must **override** `defaultFlags`, not duplicate them. Replace the current `defaultFlags` iteration with a merged approach:

```typescript
const command = useMemo(() => {
  // ... existing URL + presenter + voice logic ...

  // Trailing flags from template (e.g. --format weekly-replay)
  parts.push(...trailing)

  // Merge defaultFlags with user overrides
  const mergedFlags = { ...flags }

  // User-controlled options override defaults
  if (supportsBroll) {
    mergedFlags.broll = brollMode
  }
  if (supportsMode) {
    mergedFlags.mode = processingMode
  }
  if (supportsLipsyncResolution) {
    mergedFlags['lipsync-resolution'] = lipsyncResolution
  }

  // Emit all merged flags
  for (const [key, val] of Object.entries(mergedFlags)) {
    parts.push(`--${key} ${val}`)
  }

  return parts.join(' \\\n  ')
}, [/* add brollMode, processingMode, lipsyncResolution, supportsBroll, supportsMode, supportsLipsyncResolution to deps */])
```

#### 4d. Import `cn` utility

If not already imported, add:
```typescript
import { cn } from '@/lib/utils'
```

### Step 5: Verify end-to-end

1. Select `weekly-replay` template card
2. Confirm all 3 pill selector rows appear below Presenter/Voice
3. Change B-roll to "YouTube", mode to "Auto", lipsync to "720p"
4. Confirm generated command shows:
   ```
   /video news-presenter \
     "url1" \
     "url2" \
     --format weekly-replay \
     --broll youtube \
     --layout black-bars \
     --mode auto \
     --lipsync-resolution 720p
   ```
5. Select `daily-highlight` template card
6. Confirm NO pill selectors appear (only Voice)
7. Confirm generated command has no `--broll`, `--mode`, or `--lipsync-resolution` flags

## Files to Modify

| File | Change |
|------|--------|
| `src/components/video-templates/a47-internal-templates-types.ts` | Add 3 boolean options to interface |
| `src/components/video-templates/InternalTemplateSubSection.tsx` | Pass 3 new props to VideoCommandBuilder |
| `src/components/video-templates/VideoCommandBuilder.tsx` | Props, state, pills UI, command generation |
| `templates/manifest.json` (plugins repo) | Add `supportsBroll`, `supportsMode`, `supportsLipsyncResolution` per template |
| `src/lib/templates/manifest-data.ts` | Auto-regenerated by fetch-manifest.ts |

## Dependencies & Risks

- **Low risk**: Pure frontend change, no DB/API changes, no new dependencies
- **Two-repo workflow**: Manifest changes in `a47-10x-team-plugins`, code changes in `a47-newsroom-platform-andre`. Must push manifest first, then run `fetch-manifest.ts`
- **Fallback**: If manifest hasn't been updated yet, the new `options` flags will be `undefined`, and `supportsBroll ?? false` means pills won't show — graceful degradation

## References

- Brainstorm: `docs/brainstorms/2026-04-22-video-skill-options-command-builder-brainstorm.md`
- Pill pattern source: `src/components/ai-videos/VideoGeneratorForm.tsx:780-805` (aspect ratio pills)
- Manifest sync doc: `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md`
- Design system: `DESIGN.md` (pill styling, spacing, color tokens)
