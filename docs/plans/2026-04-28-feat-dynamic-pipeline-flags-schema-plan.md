---
title: "feat: Dynamic pipeline flags schema for video templates"
type: feat
status: active
date: 2026-04-28
brainstorm: docs/brainstorms/2026-04-28-dynamic-pipeline-flags-schema-brainstorm.md
---

# feat: Dynamic Pipeline Flags Schema for Video Templates

## Overview

Refactor `VideoCommandBuilder` so pipeline options (B-roll, mode, speed, toggles) render dynamically from a `pipelineFlags` schema in `manifest.json`, eliminating website PRs when new flags are added to the video skill. Ships 3 new options (speed, no-review, no-premiere) as part of the migration.

## Problem Statement

Every new pipeline flag requires changes in **3 places across 2 repos**:
1. `SKILL.md` (plugin repo) -- pipeline execution
2. `manifest.json` (plugin repo) -- `supportsX: true` boolean
3. `VideoCommandBuilder.tsx` (website repo) -- hardcoded UI + command assembly

This creates friction: Shi Wei adds a flag to the skill, but it doesn't appear on the website until someone codes a new pill selector. Three flags (`--speed`, `--no-review`, `--no-premiere`) are already in the manifest but missing from the UI.

## Proposed Solution

Replace boolean `supportsX` flags with a `pipelineFlags` array in `manifest.json` that defines the full UI schema. The website renders options dynamically from this array -- no code changes needed for new flags.

## Technical Approach

### Architecture

```
manifest.json (pipelineFlags array)
    |
    v
fetch-manifest.ts (validates + passes through)
    |
    v
manifest-data.ts (auto-generated TS with typed pipelineFlags)
    |
    v
InternalTemplateSubSection (passes pipelineFlags array)
    |
    v
VideoCommandBuilder (dynamic renderer + unified state)
    |
    v
Generated CLI command (--flag value pairs)
```

### Implementation Phases

#### Phase 1: Types + Manifest Pipeline (foundation)

Update the type system and manifest fetcher to support `pipelineFlags`.

**`src/components/video-templates/a47-internal-templates-types.ts`:**
```typescript
/** A single pipeline flag rendered dynamically in the command builder. */
export type PipelineFlagSelect = {
  key: string
  flag: string          // e.g. "--broll"
  label: string
  type: 'select'
  choices: { value: string; label: string }[]
  default: string
  showWhen?: { key: string; equals: string | boolean }
}

export type PipelineFlagSlider = {
  key: string
  flag: string
  label: string
  type: 'slider'
  min: number
  max: number
  step: number
  default: number
  showWhen?: { key: string; equals: string | boolean }
}

export type PipelineFlagToggle = {
  key: string
  flag: string
  label: string
  type: 'toggle'
  default: boolean
  showWhen?: { key: string; equals: string | boolean }
}

export type PipelineFlag = PipelineFlagSelect | PipelineFlagSlider | PipelineFlagToggle

export interface DownloadableTemplate {
  id: string
  name: string
  description: string
  downloadUrl: string
  command: string
  commandTrailingFlags?: string[]
  defaultFlags?: Record<string, string>   // kept for backward compat fallback
  minUrls?: number
  maxUrls?: number
  options?: {
    supportsPresenter?: boolean
    supportsVoice?: boolean
    supportsFromScript?: boolean
    pipelineFlags?: PipelineFlag[]
  }
  fileSize?: string
  tags?: string[]
  previewVideoUrl?: string
  previewImageUrl?: string
  previewLinkUrl?: string
  previewLinkLabel?: string
}
```

**Removed from `options`:** `supportsBroll`, `supportsMode`, `supportsLipsyncResolution`, `supportsSpeed`, `supportsNoReview`, `supportsNoPremiere`. These are now entries in `pipelineFlags`.

**`scripts/fetch-manifest.ts`:**
- Add `pipelineFlags` to `ManifestTemplate` interface
- Pass through `pipelineFlags` array in `manifestToTypeScript()` via `JSON.stringify(t.options?.pipelineFlags ?? [])`
- Add validation: `showWhen` refs must reference existing `pipelineFlags` keys; flag keys must not collide with `commandTrailingFlags`
- Remove old `supportsBroll` / `supportsMode` / `supportsLipsyncResolution` output (replaced by `pipelineFlags`)

#### Phase 2: Slider UI Component

Install shadcn Slider component:
```bash
npx shadcn@latest add slider
```

This creates `src/components/ui/slider.tsx` (Radix UI primitive). Wrap it with a value display for the speed use case:

```typescript
// Inline in VideoCommandBuilder -- no separate component file needed
// Slider renders with "1.0x" label beside it
```

#### Phase 3: VideoCommandBuilder Refactor (core)

**`src/components/video-templates/VideoCommandBuilder.tsx`:**

##### 3a. Replace individual state with unified flagState

Remove:
```typescript
const [brollMode, setBrollMode] = useState(...)
const [processingMode, setProcessingMode] = useState(...)
const [lipsyncResolution, setLipsyncResolution] = useState(...)
```

Replace with:
```typescript
const pipelineFlags = props.pipelineFlags ?? []

const [flagState, setFlagState] = useState<Record<string, string | number | boolean>>(() => {
  const initial: Record<string, string | number | boolean> = {}
  for (const flag of pipelineFlags) {
    initial[flag.key] = flag.default
  }
  return initial
})

const handleFlagChange = useCallback((key: string, value: string | number | boolean) => {
  setFlagState(prev => ({ ...prev, [key]: value }))
}, [])
```

##### 3b. Replace hardcoded option sections with dynamic renderer

Remove `BROLL_OPTIONS`, `MODE_OPTIONS`, `LIPSYNC_OPTIONS` constants.

Add a render function that switches on `flag.type`:

```typescript
function renderFlag(flag: PipelineFlag) {
  // Check showWhen condition
  if (flag.showWhen) {
    const refValue = flagState[flag.showWhen.key]
    if (refValue !== flag.showWhen.equals) return null
  }

  switch (flag.type) {
    case 'select':
      return (
        <div className="space-y-1.5" key={flag.key}>
          <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
            {flag.label}
          </Label>
          <div className="flex gap-1.5">
            {flag.choices.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleFlagChange(flag.key, opt.value)}
                className={cn(
                  'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                  flagState[flag.key] === opt.value
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )

    case 'toggle':
      return (
        <div className="flex items-center justify-between" key={flag.key}>
          <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
            {flag.label}
          </Label>
          <Switch
            checked={flagState[flag.key] === true}
            onCheckedChange={(checked) => handleFlagChange(flag.key, checked)}
          />
        </div>
      )

    case 'slider':
      return (
        <div className="space-y-1.5" key={flag.key}>
          <div className="flex items-center justify-between">
            <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              {flag.label}
            </Label>
            <span className="text-xs font-mono text-muted-foreground">
              {flagState[flag.key]}x
            </span>
          </div>
          <Slider
            value={[Number(flagState[flag.key])]}
            min={flag.min}
            max={flag.max}
            step={flag.step}
            onValueChange={([val]) => handleFlagChange(flag.key, val)}
          />
        </div>
      )

    default:
      // Unknown type -- skip gracefully, log in dev
      if (process.env.NODE_ENV === 'development') {
        console.warn(`Unknown pipelineFlag type "${(flag as any).type}" for key "${flag.key}"`)
      }
      return null
  }
}
```

Replace the hardcoded options section with:
```tsx
{pipelineFlags.length > 0 && (
  <div className="space-y-4">
    {pipelineFlags.map(renderFlag)}
  </div>
)}
```

##### 3c. Fix command assembly

Replace the manual merge logic with a unified loop:
```typescript
// In the command useMemo:

// Trailing flags (immutable, from template)
parts.push(...trailing)

// Dynamic pipeline flags
for (const flag of pipelineFlags) {
  // Skip if hidden by showWhen
  if (flag.showWhen) {
    const refValue = flagState[flag.showWhen.key]
    if (refValue !== flag.showWhen.equals) continue
  }

  const value = flagState[flag.key]

  if (flag.type === 'toggle') {
    if (value === true) parts.push(flag.flag)
    // false = omit entirely
  } else if (flag.type === 'slider') {
    // Always emit slider value (explicit is better)
    parts.push(`${flag.flag} ${value}`)
  } else {
    // select: always emit
    parts.push(`${flag.flag} ${value}`)
  }
}
```

##### 3d. Fix resume command to inherit pipeline flags

Current resume command only emits `--from-script`. After refactor, it should include presenter, voice, AND all pipeline flags (same as main command). Extract shared flag assembly into a helper used by both `command` and `resumeCommand` useMemos.

##### 3e. Remove old props

Remove from `VideoCommandBuilderProps`:
- `supportsBroll`
- `supportsMode`
- `supportsLipsyncResolution`

Add:
- `pipelineFlags?: PipelineFlag[]`

#### Phase 4: Update InternalTemplateSubSection

**`src/components/video-templates/InternalTemplateSubSection.tsx`:**

Replace individual `supportsX` prop passing with `pipelineFlags`:
```typescript
<VideoCommandBuilder
  baseCommand={template.command}
  trailingFlags={template.commandTrailingFlags}
  defaultFlags={template.defaultFlags}
  minUrls={template.minUrls}
  maxUrls={template.maxUrls}
  supportsPresenter={template.options?.supportsPresenter}
  supportsVoice={template.options?.supportsVoice}
  supportsFromScript={template.options?.supportsFromScript}
  pipelineFlags={template.options?.pipelineFlags}
/>
```

Removed: `supportsBroll`, `supportsMode`, `supportsLipsyncResolution` props.

#### Phase 5: Update manifest.json in plugin repo

Update `templates/manifest.json` in `S-W-Leong/a47-10x-team-plugins`:

**weekly-replay template options:**
```json
"options": {
  "supportsPresenter": true,
  "supportsVoice": true,
  "supportsFromScript": true,
  "pipelineFlags": [
    {
      "key": "broll",
      "flag": "--broll",
      "label": "B-Roll Source",
      "type": "select",
      "choices": [
        { "value": "ai", "label": "AI Generated" },
        { "value": "youtube", "label": "YouTube" },
        { "value": "hybrid", "label": "Hybrid" }
      ],
      "default": "hybrid"
    },
    {
      "key": "mode",
      "flag": "--mode",
      "label": "Processing Mode",
      "type": "select",
      "choices": [
        { "value": "checkpoint", "label": "Checkpoint" },
        { "value": "script", "label": "Script" },
        { "value": "auto", "label": "Auto" }
      ],
      "default": "checkpoint"
    },
    {
      "key": "lipsync-resolution",
      "flag": "--lipsync-resolution",
      "label": "Lipsync Resolution",
      "type": "select",
      "choices": [
        { "value": "720p", "label": "720p" },
        { "value": "1080p", "label": "1080p" }
      ],
      "default": "1080p"
    },
    {
      "key": "speed",
      "flag": "--speed",
      "label": "TTS Speed",
      "type": "slider",
      "min": 0.5,
      "max": 2.0,
      "step": 0.1,
      "default": 1.0
    },
    {
      "key": "no-review",
      "flag": "--no-review",
      "label": "Skip Script Review",
      "type": "toggle",
      "default": false
    },
    {
      "key": "no-premiere",
      "flag": "--no-premiere",
      "label": "Skip Premiere Pro",
      "type": "toggle",
      "default": false
    }
  ]
}
```

**daily-highlight template options:**
```json
"options": {
  "supportsPresenter": false,
  "supportsVoice": true,
  "supportsFromScript": true,
  "pipelineFlags": [
    {
      "key": "broll",
      "flag": "--broll",
      "label": "B-Roll Source",
      "type": "select",
      "choices": [
        { "value": "ai", "label": "AI Generated" },
        { "value": "youtube", "label": "YouTube" },
        { "value": "hybrid", "label": "Hybrid" }
      ],
      "default": "ai"
    },
    {
      "key": "mode",
      "flag": "--mode",
      "label": "Processing Mode",
      "type": "select",
      "choices": [
        { "value": "checkpoint", "label": "Checkpoint" },
        { "value": "script", "label": "Script" },
        { "value": "auto", "label": "Auto" }
      ],
      "default": "checkpoint"
    },
    {
      "key": "speed",
      "flag": "--speed",
      "label": "TTS Speed",
      "type": "slider",
      "min": 0.5,
      "max": 2.0,
      "step": 0.1,
      "default": 1.0
    },
    {
      "key": "no-review",
      "flag": "--no-review",
      "label": "Skip Script Review",
      "type": "toggle",
      "default": false
    }
  ]
}
```

Note: daily-highlight has NO `lipsync-resolution` or `no-premiere` flags (not applicable).

#### Phase 6: Regenerate manifest-data.ts + Test

1. Run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts` to regenerate `manifest-data.ts`
2. Run `npm run dev` and verify:
   - Weekly-replay card: shows B-roll pills, Mode pills, Lipsync pills, Speed slider, Skip Review toggle, Skip Premiere toggle
   - Daily-highlight card: shows B-roll pills, Mode pills, Speed slider, Skip Review toggle (NO lipsync, NO no-premiere)
   - Command output includes all selected flags
   - Toggle flags emit `--no-review` (no value) when toggled on, nothing when off
   - Slider emits `--speed 1.0` (or whatever value)
   - Resume command includes all pipeline flags + `--from-script`
   - Presenter/Voice selectors unchanged
3. Run `npm run build` to verify no type errors

## Acceptance Criteria

### Functional Requirements

- [ ] B-roll, Mode, Lipsync Resolution render from `pipelineFlags` (not hardcoded)
- [ ] Speed slider (0.5-2.0, step 0.1) renders and emits `--speed <value>`
- [ ] Skip Script Review toggle renders and emits `--no-review` when on
- [ ] Skip Premiere Pro toggle renders on weekly-replay only, emits `--no-premiere` when on
- [ ] `showWhen` conditions work (e.g. fromScript only in checkpoint mode)
- [ ] Resume command includes all pipeline flags (not just `--from-script`)
- [ ] Unknown flag types are skipped gracefully (no crash)
- [ ] Empty `pipelineFlags` array renders no options section (backward compat)
- [ ] Command format: toggles emit flag only (`--no-review`), selects/sliders emit flag + value (`--speed 1.0`)

### Non-Functional Requirements

- [ ] No hardcoded option constants (BROLL_OPTIONS, MODE_OPTIONS, LIPSYNC_OPTIONS removed)
- [ ] `npm run build` passes with no type errors
- [ ] Adding a new flag to manifest.json requires zero website code changes

## Dependencies & Risks

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Plugin repo manifest.json update not coordinated | Medium | Update manifest in same session, push both repos |
| shadcn Slider conflicts with existing deps | Low | shadcn components are isolated; check Radix version compat |
| Old committed manifest-data.ts fallback has wrong shape | Low | Regenerate and commit updated fallback as part of PR |
| Resume command regression | Medium | Test resume flow manually: enter script path, verify full flags |

## References

### Internal
- Brainstorm: `docs/brainstorms/2026-04-28-dynamic-pipeline-flags-schema-brainstorm.md`
- Prior brainstorm: `docs/brainstorms/2026-04-22-video-skill-options-command-builder-brainstorm.md`
- Solution: `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md`
- Solution: `docs/solutions/integration-issues/video-command-builder-pipeline-option-pill-selectors.md`

### Key Files (Website)
- `src/components/video-templates/VideoCommandBuilder.tsx` (main refactor target)
- `src/components/video-templates/a47-internal-templates-types.ts` (type changes)
- `src/components/video-templates/InternalTemplateSubSection.tsx` (prop changes)
- `scripts/fetch-manifest.ts` (manifest pipeline)
- `src/lib/templates/manifest-data.ts` (auto-generated)
- `src/components/ui/switch.tsx` (existing -- for toggles)
- `src/components/ui/slider.tsx` (new -- for speed)

### Key Files (Plugin Repo)
- `S-W-Leong/a47-10x-team-plugins/templates/manifest.json`
