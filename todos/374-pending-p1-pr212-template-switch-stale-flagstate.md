---
name: PR #212 — Template switch leaves stale flagState
description: Switching between internal templates leaves VideoCommandBuilder's flagState populated with the previous template's keys/defaults, producing NaN.0x slider readouts and `--speed undefined` in the generated command.
type: bug
status: pending
priority: p1
issue_id: 374
tags:
  - code-review
  - pr-212
  - bug
  - react
  - templates
dependencies: []
---

# PR #212 — Template switch leaves stale flagState

## Problem Statement

`VideoCommandBuilder.tsx:67-73` initialises `flagState` via a lazy `useState(() => ...)` from the `pipelineFlags` prop. The lazy initialiser only fires once per component instance. When the user switches templates in the internal templates UI, `<InternalTemplateSubSection template={selectedTemplate}/>` is re-rendered with new props but **without a `key`**, so React reuses the same `VideoCommandBuilder` instance — and `flagState` retains the *previous* template's flag keys.

User-visible effects (verified via repro path):

1. Open `/dashboard/templates`, expand "A47 Internal Templates".
2. Select template A (e.g. `daily-highlight` — 4 flags: broll, mode, speed, no-review).
3. Select template B (e.g. `weekly-replay` — 6 flags: includes lipsync-resolution + no-premiere).
4. The two new flag keys (`lipsync-resolution`, `no-premiere`) are not in `flagState` → slider readout shows `NaN.0x` (line 285: `Number(undefined).toFixed(1)`), and `buildPipelineFlagParts` emits `--lipsync-resolution undefined` into the copied command (line 167).
5. Reverse-direction also leaves orphan keys in memory; cosmetic, but a `mode` value collision across templates with different `choices` could leak invalid values.

## Findings

- File: `src/components/video-templates/VideoCommandBuilder.tsx:67-73` — lazy initialiser
- File: `src/components/video-templates/InternalTemplateSubSection.tsx:30` — no `key` prop
- File: `src/components/video-templates/InternalTemplatesSection.tsx:61` — callsite where the key should be applied
- Surfaced by: performance-oracle (P2 in agent's report; promoted to P1 here because the command output is wrong)
- Same component already had a related precedent in PR #210 (`docs/solutions/integration-issues/video-command-builder-memoization-and-manifest-filesize-schema-drift.md`).

## Proposed Solutions

### Option A — Add `key={template.id}` (recommended)
**Change**: `InternalTemplatesSection.tsx:61` → `<InternalTemplateSubSection key={selectedTemplate.id} template={selectedTemplate} />`

- **Pros**: One-line fix. Resets all per-template state (URL inputs, presenter, voice, fromScript) on switch — almost certainly the desired UX. Idiomatic React.
- **Cons**: Drops in-progress URL/presenter selection if the user toggles between templates. Likely fine because templates are largely independent; users don't expect cross-template state to persist.
- **Effort**: Small (1 line).
- **Risk**: Low.

### Option B — Sync `flagState` to `pipelineFlags` via `useEffect`
Watch `pipelineFlags` reference; when it changes, re-derive `flagState` from defaults.

- **Pros**: Preserves URL/presenter/voice across template switches.
- **Cons**: More code, more bug surface, and the URL field for a different template usually isn't valid anyway. Effects-on-derived-state is a known footgun.
- **Effort**: Small-Medium.
- **Risk**: Low-Medium.

## Recommended Action

Option A. Add `key={selectedTemplate.id}` on the `<InternalTemplateSubSection>` element in `InternalTemplatesSection.tsx`.

## Technical Details

- Affected files:
  - `src/components/video-templates/InternalTemplatesSection.tsx` (1 line change)
- No DB changes.
- No API changes.

## Acceptance Criteria

- [ ] Switching from `daily-highlight` to `weekly-replay` shows the slider value as `1.0x` (the new default) — never `NaN.0x`.
- [ ] Switching from `weekly-replay` to `daily-highlight` and copying the command emits no `--lipsync-resolution undefined` or `--no-premiere undefined`.
- [ ] Toggling templates resets URL inputs (intended UX).

## Work Log

- 2026-04-28 — Filed during PR #212 review (compound-engineering review pipeline).

## Resources

- PR #212: https://github.com/andreteow/a47-newsroom-platform-andre/pull/212
- Solution doc precedent: `docs/solutions/integration-issues/video-command-builder-memoization-and-manifest-filesize-schema-drift.md`
