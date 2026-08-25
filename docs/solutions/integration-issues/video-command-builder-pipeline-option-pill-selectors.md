---
title: "VideoCommandBuilder: Configurable Pipeline Options via Pill Selectors"
date: "2026-04-22"
category: "integration-issues"
tags:
  - video-templates
  - ui-enhancement
  - pipeline-configuration
  - command-builder
affected_components:
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/components/video-templates/a47-internal-templates.ts
  - src/components/video-templates/InternalTemplateSubSection.tsx
severity: medium
status: completed
---

# VideoCommandBuilder: Configurable Pipeline Options via Pill Selectors

## Problem

Video skill templates had hardcoded options in `defaultFlags` that users couldn't modify. Flags like `--broll ai` and `--layout black-bars` were silently appended to every generated command, with no visibility or control for users.

## Root Cause

The `VideoCommandBuilder` component accepted `trailingFlags` as a flat string array and emitted them verbatim. There was no concept of user-configurable options — the manifest determined everything, and the UI had no mechanism to let users override individual flags.

## Solution

### 1. Type Extension

Extended `DownloadableTemplate` with `defaultFlags` and an `options` object declaring template capabilities:

```typescript
// a47-internal-templates.ts
options?: {
  supportsPresenter?: boolean
  supportsVoice?: boolean
  supportsBroll?: boolean       // B-roll Source pills
  supportsMode?: boolean        // Processing Mode pills
  supportsLipsyncResolution?: boolean  // Lipsync Resolution pills
  supportsFromScript?: boolean  // Resume from Script section
}
```

### 2. Pill Selectors

Three pill selector rows using the same Tailwind pattern as AI Video Studio:

- **B-Roll Source**: AI Generated / YouTube / Hybrid
- **Processing Mode**: Checkpoint / Auto
- **Lipsync Resolution**: 720p / 1080p

Active state: `border-primary bg-primary/10 text-primary`
Inactive state: `border-border bg-background text-muted-foreground hover:border-primary/50`

Each row conditionally rendered via `{supportsX && (...)}`.

### 3. Flag Merging (No Duplicates)

User selections override `defaultFlags` via merge — not append:

```typescript
const mergedFlags = { ...flags }
if (supportsBroll) mergedFlags.broll = brollMode
if (supportsMode) mergedFlags.mode = processingMode
if (supportsLipsyncResolution) mergedFlags['lipsync-resolution'] = lipsyncResolution

for (const [key, val] of Object.entries(mergedFlags)) {
  parts.push(`--${key} ${val}`)
}
```

### 4. Resume from Script

Templates with `supportsFromScript: true` show a dashed-border section below the generated command. Only visible when `processingMode === 'checkpoint'`. User pastes the `script_review.docx` path to generate a `--from-script` resume command.

### 5. Layout Flag Removed

`--layout black-bars` removed from weekly-replay `defaultFlags`. HeyGen Engine IV outputs native 1080x1920 — full-frame, no letterboxing needed. The `--layout` flag is now irrelevant.

### 6. Template Configuration

| Template | Presenter | Voice | B-Roll | Mode | Lipsync | From-Script |
|----------|-----------|-------|--------|------|---------|-------------|
| weekly-replay | Yes | Yes | Yes | Yes | Yes | Yes |
| daily-highlight | No | Yes | No | Yes | No | Yes |

## Prevention

- When adding new templates, always declare which `options.supports*` flags apply. Undeclared flags default to `false` — selectors won't render.
- When adding new pipeline flags to the video skill, extend the `options` interface and add a corresponding pill selector row in `VideoCommandBuilder`.
- Test that `defaultFlags` values are properly overridden (not duplicated) by checking the generated command output.

## Related Documents

- Brainstorm: `docs/brainstorms/2026-04-22-video-skill-options-command-builder-brainstorm.md`
- Plan: `docs/plans/2026-04-22-feat-video-command-builder-options-pills-plan.md`
- Presenter/Voice Registry: `docs/solutions/integration-issues/presenter-voice-registry-command-builder-skill-integration.md`
- HeyGen Migration (layout context): `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-migration.md`
