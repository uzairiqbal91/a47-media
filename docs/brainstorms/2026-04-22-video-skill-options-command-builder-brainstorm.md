# Video Skill Options — Command Builder Upgrade

**Date**: 2026-04-22
**Status**: Brainstorm complete

## What We're Building

Upgrade the existing `VideoCommandBuilder` component to expose configurable video skill options as visual pill selectors. Currently, options like B-roll mode and layout are hardcoded in `defaultFlags` from the manifest — users can't change them. After this change, users visually pick their preferences and the generated `/video` command reflects their choices.

### Options to Add

| Option | Values | Default | Templates |
|--------|--------|---------|-----------|
| **B-roll mode** | AI / YouTube / Hybrid | Per manifest (e.g., `ai` for weekly-replay) | news-presenter, weekly-replay |
| **Processing mode** | Checkpoint / Auto | Checkpoint | news-presenter, weekly-replay |
| **Lipsync resolution** | 720p / 1080p | 1080p | news-presenter, weekly-replay |

### Options NOT Added (decided)

| Option | Reason |
|--------|--------|
| Layout (black-bars/split) | User chose not to expose |
| Format preset | Template card selection already serves this purpose |
| Film template options (model, shots, ref image, draft) | Film template not in manifest yet |

## Why This Approach

1. **Upgrade existing component** — `VideoCommandBuilder` already handles URL input, presenter/voice selection, and command generation. Adding pill selectors is a natural extension, not a new component.
2. **Manifest-driven visibility** — The `DownloadableTemplate.options` interface already controls `supportsPresenter` / `supportsVoice`. We extend this with `supportsBroll`, `supportsMode`, `supportsLipsyncResolution` flags. Templates that don't support an option simply don't show it.
3. **Pill selectors** — Consistent with the AI Video Studio's aspect ratio/resolution pills. One-click, visual, clean. Brand teal highlight on active pill.
4. **Command output** — Selected options override `defaultFlags` in the generated command. If user picks the same value as the default, the flag can be omitted (cleaner command) or always included (explicit).

## Key Decisions

1. **Scope**: Video Skill templates only (not AI Video Studio — it already has its own options UI)
2. **Location**: Inside existing `VideoCommandBuilder`, between Presenter/Voice and Generated Command
3. **UI pattern**: Horizontal pill selectors (like AI Videos aspect ratio pills)
4. **Visibility**: Template-driven — each template declares which options it supports via manifest `options` field
5. **Lipsync default**: 1080p (not 720p)
6. **Command format**: Options emit as `--broll ai`, `--mode auto`, `--lipsync-resolution 1080p`

## Implementation Shape

### Manifest Changes (manifest.json in plugins repo)

Extend `options` field per template:

```json
{
  "id": "weekly-replay",
  "options": {
    "supportsPresenter": true,
    "supportsVoice": true,
    "supportsBroll": true,
    "supportsMode": true,
    "supportsLipsyncResolution": true
  },
  "defaultFlags": {
    "broll": "ai",
    "layout": "black-bars"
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

### Type Changes (a47-internal-templates-types.ts)

```typescript
options?: {
  supportsPresenter?: boolean
  supportsVoice?: boolean
  supportsBroll?: boolean
  supportsMode?: boolean
  supportsLipsyncResolution?: boolean
}
```

### VideoCommandBuilder Changes

1. Accept new props: `supportsBroll`, `supportsMode`, `supportsLipsyncResolution`
2. Add state: `brollMode`, `processingMode`, `lipsyncResolution`
3. Initialize defaults from `defaultFlags` (B-roll) or hardcoded (mode=checkpoint, lipsync=1080p)
4. Render pill selector rows conditionally
5. Override `defaultFlags` in command output with user selections

### Command Output Examples

**Weekly Replay with defaults:**
```
/video news-presenter \
  "https://example.com/article1" \
  "https://example.com/article2" \
  --format weekly-replay \
  --broll ai \
  --layout black-bars \
  --mode checkpoint \
  --lipsync-resolution 1080p
```

**Weekly Replay with user overrides:**
```
/video news-presenter \
  "https://example.com/article1" \
  "https://example.com/article2" \
  --presenter aisha \
  --voice <voice-id> \
  --format weekly-replay \
  --broll youtube \
  --layout black-bars \
  --mode auto \
  --lipsync-resolution 720p
```

## Option Details

### B-Roll Mode
- **AI**: Seedream 5.0 generates scene images, Wan 2.7 I2V animates them. Consistent quality, costs credits.
- **YouTube**: yt-dlp fetches real footage from YouTube. Free, variable quality, search-dependent.
- **Hybrid** (default for most): YouTube first, falls back to AI if search score < 3.0. Best balance.

### Processing Mode
- **Checkpoint** (default): Interactive pipeline with approval gates — script review, B-roll selection, final review. User controls quality.
- **Auto**: Full pipeline, no interaction. Auto-approves everything. Fast, hands-off.

### Lipsync Resolution
- **720p**: Faster HeyGen generation, lower quality.
- **1080p** (default): Higher quality lip-sync, slightly slower.

## Open Questions

*None — all resolved during brainstorming.*

## Files to Modify

1. `templates/manifest.json` (in `S-W-Leong/a47-10x-team-plugins` repo) — add new `options` flags
2. `src/components/video-templates/a47-internal-templates-types.ts` — extend `options` interface
3. `src/components/video-templates/VideoCommandBuilder.tsx` — add pill selectors + state + command output
4. `src/components/video-templates/InternalTemplateSubSection.tsx` — pass new props through
5. `src/lib/templates/manifest-data.ts` — auto-generated, will update on next `fetch-manifest.ts` run
6. `scripts/fetch-manifest.ts` — no changes needed (passes through all fields)
