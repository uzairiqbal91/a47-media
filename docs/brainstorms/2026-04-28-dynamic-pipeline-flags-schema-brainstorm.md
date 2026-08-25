# Dynamic Pipeline Flags Schema

**Date:** 2026-04-28
**Status:** Brainstorm complete
**Branch:** `feat/video-templates-edit`

## What We're Building

Refactor the video template command builder so pipeline options (B-roll, mode, speed, toggles, etc.) are **rendered dynamically from manifest.json** instead of hardcoded in `VideoCommandBuilder.tsx`. This eliminates the need for a website PR every time a new flag is added to SKILL.md.

### Immediate deliverables
- 3 new options appear in the UI: `--speed` (slider), `--no-review` (toggle), `--no-premiere` (toggle)
- Existing options (B-roll, Mode, Lipsync Resolution) migrate to the same dynamic system
- New Slider UI component (shadcn)

### Architectural outcome
- Adding a new pipeline flag = edit `manifest.json` + `SKILL.md` in plugin repo only
- Website auto-renders the option on next deploy (zero code changes)

## Why This Approach

**Problem:** Every new flag requires changes in 3 places across 2 repos:
1. `SKILL.md` (plugin repo) -- teach pipeline the flag
2. `manifest.json` (plugin repo) -- add `supportsX: true`
3. `VideoCommandBuilder.tsx` (website repo) -- hardcode UI widget + flag assembly

**Solution:** Make `manifest.json` define option schemas (type, choices, defaults, conditions). The website renders them generically.

## Source of Truth

```
S-W-Leong/a47-10x-team-plugins/
  SKILL.md              -> pipeline execution logic (how flags are handled)
  templates/manifest.json -> UI option schemas + template metadata (what users see)
       |
  /sync-video-plugin pushes local edits -> repo
       |
  Vercel redeploy -> fetch-manifest.ts pulls -> website renders dynamically
```

## Key Decisions

### 1. One PR -- dynamic refactor (not split)
Build the dynamic renderer. The 3 new options come for free once the schema is in place. No throwaway hardcoded code.

### 2. `pipelineFlags` replaces boolean `supportsX` fields
The `options` object becomes:
```json
{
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

**Removed:** `supportsBroll`, `supportsMode`, `supportsLipsyncResolution`, `supportsSpeed`, `supportsNoReview`, `supportsNoPremiere`
**Kept:** `supportsPresenter`, `supportsVoice`, `supportsFromScript` (custom UI components)

### 3. Type system: `select | toggle | slider`
- **select** -- pill button group (existing pattern). For 2-4 discrete choices.
- **toggle** -- Switch component (already in `src/components/ui/switch.tsx`). For boolean `--no-*` flags.
- **slider** -- New component (add via shadcn). For numeric ranges like speed 0.5-2.0.

### 4. Manifest defines conditional visibility via `showWhen`
```json
{
  "key": "from-script",
  "flag": "--from-script",
  "label": "Resume from Script",
  "type": "text",
  "placeholder": "output/video/slug/script_review.docx",
  "showWhen": { "key": "mode", "equals": "checkpoint" }
}
```
Builder evaluates `showWhen` at render time. If the referenced key's current value doesn't match, the option is hidden. Supports single `equals` check only (no complex logic).

**Note:** `fromScript` could migrate into `pipelineFlags` with `type: "text"` + `showWhen` since the resume command generation can be handled by a special case on the `text` type. But the resume command section has unique behavior (generates a *separate* command). Decision: migrate it into pipelineFlags with a `"resumeCommand": true` flag that triggers the secondary command block.

### 5. Slider UI -- shadcn Slider component
Install via `npx shadcn@latest add slider`. Renders with current value display (e.g. "1.0x"). Emits the numeric value as a string in the command (`--speed 1.0`).

### 6. Command assembly -- unified loop
Replace the current manual `if supportsBroll / if supportsMode / ...` blocks with a single loop over `pipelineFlags`:
```
for each flag in pipelineFlags:
  if showWhen condition met (or no showWhen):
    if toggle and value is true: append flag.flag (no value)
    if toggle and value is false: skip
    if select/slider and value !== default: append flag.flag + value
    (or always append -- TBD whether defaults are emitted)
```

**Decision: Always emit the flag value** (even if it matches default). Explicit is better -- the command is self-documenting and doesn't depend on SKILL.md's default matching.

**Exception:** Toggle flags with `default: false` and current value `false` are omitted (no `--no-review` when not toggled).

## What Stays Special-Cased

| Component | Why |
|-----------|-----|
| **PresenterSelector** | Custom image grid, dual-bucket upload, HeyGen talking photo IDs, system vs custom slug logic |
| **VoiceSelector** | Custom list with audio preview, ElevenLabs ID resolution via `/api/video-voices/[slug]/resolve` |

These have rich, interactive UIs that can't be expressed as a simple select/toggle/slider schema. They keep their `supportsPresenter` / `supportsVoice` booleans.

## Files to Change (Website Repo)

| File | Change |
|------|--------|
| `a47-internal-templates-types.ts` | Add `PipelineFlag` union type, add `pipelineFlags` to `options`, remove old `supportsX` booleans |
| `fetch-manifest.ts` | Pass through `pipelineFlags` array from manifest (currently only maps booleans) |
| `manifest-data.ts` | Auto-regenerated |
| `VideoCommandBuilder.tsx` | Replace hardcoded option sections with dynamic renderer. Remove BROLL_OPTIONS/MODE_OPTIONS/LIPSYNC_OPTIONS constants. Add generic state management for N flags. |
| `InternalTemplateSubSection.tsx` | Pass `pipelineFlags` array instead of individual `supportsX` props |
| `src/components/ui/slider.tsx` | New file -- shadcn Slider component |

## Files to Change (Plugin Repo)

| File | Change |
|------|--------|
| `templates/manifest.json` | Replace boolean options with `pipelineFlags` array schema |

## Backward Compatibility

- The committed `manifest-data.ts` fallback will be updated as part of this PR (re-run fetch-manifest after manifest.json changes)
- Old consumers: none -- only this website reads the manifest
- `defaultFlags` field on DownloadableTemplate can be removed (defaults now live inside each pipelineFlag)

## Open Questions

*None -- all resolved during brainstorm.*
