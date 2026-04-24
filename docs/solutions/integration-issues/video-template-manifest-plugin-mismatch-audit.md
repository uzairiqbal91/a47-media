---
title: Video template manifest vs plugin SKILL.md mismatch audit and fix
date: 2026-04-24
category: integration-issues
tags: [video-pipeline, manifest, skill-md, template-sync, command-builder, b-roll, flags, source-of-truth]
severity: medium
component: video-templates, manifest, skill, VideoCommandBuilder
symptoms:
  - "--no-review and --no-premiere flags supported by plugin but missing from website UI"
  - "daily-highlight template marked supportsBroll false despite pipeline supporting --broll ai|youtube|hybrid"
  - "SKILL.md daily-highlight example incorrectly showed --presenter ali flag"
  - "Edits made to repo copy of SKILL.md instead of live copy causing sync confusion"
  - "CLAUDE.md documented a47-10x-team and a47-10x-team-plugins as two separate repos (they are one)"
root_cause: Multiple sources of truth (manifest.json, SKILL.md, website types, CLAUDE.md) drifted out of sync due to lack of automated validation between plugin capabilities and website UI exposure, compounded by unclear sync direction (live skill to repo, not repo to live)
---

# Video Template Manifest vs Plugin SKILL.md Mismatch Audit

## Root Cause

The A47 website's video template command builder drifted out of sync with the video pipeline plugin (SKILL.md) across multiple layers of indirection:

```
~/.claude/skills/video/SKILL.md  (live, source of truth)
  -> /sync-video-plugin
~/Documents/a47-10x-team/plugins/.../SKILL.md  (repo, adapted copy)
  -> git push + PR merge
templates/manifest.json  (template metadata)
  -> fetch-manifest.ts (prebuild, reads ?ref=master)
src/lib/templates/manifest-data.ts  (website snapshot)
  -> VideoCommandBuilder.tsx  (UI)
```

With no automated validation between layers, flags supported by the plugin (`--no-review`, `--no-premiere`) were never surfaced in the website UI. Additionally, `daily-highlight` had incorrect metadata: `supportsBroll` was `false` when it actually uses AI-generated background visuals (Seedream -> Wan I2V).

## Investigation Steps

1. **Parallel research** of A47 website templates (manifest, VideoCommandBuilder) vs plugin repo (SKILL.md flags) revealed flag-by-flag mismatches.

2. **Repo naming confusion**: `a47-10x-team` was renamed to `a47-10x-team-plugins` on GitHub. They are the SAME repo with a redirect. CLAUDE.md incorrectly documented them as two separate repos.

3. **Edited wrong SKILL.md**: Initially edited the repo copy instead of the live copy at `~/.claude/skills/video/`. The sync flow is live -> repo via `/sync-video-plugin`, never repo -> live.

4. **Stale manifest from branch targeting**: After pushing manifest changes to `feat/news-video-producer`, `fetch-manifest.ts` returned old values because it reads `?ref=master`. Changes needed to be merged first.

5. **B-roll terminology confusion**: `daily-highlight` had `supportsBroll: false`, which was wrong. It uses "background B-roll" (animated clips during narration via Seedream -> Wan I2V), distinct from "presenter B-roll" (split-screen with talking head). The ambiguity caused the original metadata to be set incorrectly.

## Solution

### manifest.json (Plugin repo, PRs #8 + #9 merged)

- Added `supportsNoReview: true` to both templates
- Added `supportsNoPremiere: true` to `weekly-replay` only
- Fixed `daily-highlight`: `supportsBroll: true` with `defaultFlags: {"broll": "ai"}`

### VideoCommandBuilder.tsx (Website)

Added "Skip Review" and "Skip Premiere" toggle buttons:

```tsx
// Boolean flags (no value)
if (supportsNoReview && noReview) {
  parts.push('--no-review')
}
if (supportsNoPremiere && noPremiere) {
  parts.push('--no-premiere')
}
```

Toggle UI uses the same pill-button pattern as existing options, rendered conditionally based on `supportsNoReview` / `supportsNoPremiere` props.

### Type definitions (a47-internal-templates-types.ts)

```typescript
options?: {
  // ... existing fields ...
  supportsNoReview?: boolean
  supportsNoPremiere?: boolean
}
```

### fetch-manifest.ts

- Added `supportsNoReview` and `supportsNoPremiere` to `ManifestTemplate` type and code generator
- Reverted URL to canonical repo name (`a47-10x-team-plugins`)

### SKILL.md (both live and repo copies)

Fixed `daily-highlight` invocation:
```diff
- /video daily-highlight "<article_url>" [--presenter ali] [--voice liam] [--no-review] [--from-script <path>]
+ /video daily-highlight "<article_url>" [--broll ai|youtube|hybrid] [--voice liam] [--mode checkpoint|auto] [--no-review] [--from-script <path>]
```

### CLAUDE.md

- Corrected "two repos" to "single repo (renamed)"
- Added SKILL.md edit flow documentation
- Added manifest edit flow documentation
- Fixed daily-highlight template description (supports B-roll)

## Key Files Changed

| File | Repo | Change |
|------|------|--------|
| `templates/manifest.json` | plugin | New options + B-roll fix |
| `plugins/.../skills/video/SKILL.md` | plugin | Daily-highlight invocation fix |
| `~/.claude/skills/video/SKILL.md` | local | Same invocation fix (source of truth) |
| `VideoCommandBuilder.tsx` | website | Toggle buttons for new flags |
| `a47-internal-templates-types.ts` | website | Extended DownloadableTemplate interface |
| `InternalTemplateSubSection.tsx` | website | Pass new props |
| `fetch-manifest.ts` | website | New fields + URL fix |
| `manifest-data.ts` | website | Regenerated snapshot |
| `CLAUDE.md` | website | Corrected docs |

## Prevention Strategies

### 1. Manifest-SKILL.md Flag Verification
When adding or changing template features, always cross-check both manifest.json and SKILL.md. The manifest controls what the website UI exposes; SKILL.md controls what the pipeline processes. A mismatch means users can request features the pipeline ignores, or the pipeline supports features users cannot access.

### 2. SKILL.md Edit Direction Is Live-to-Repo Only
The canonical SKILL.md lives at `~/.claude/skills/video/SKILL.md`. The repo copy is a downstream snapshot. Editing the repo copy directly will be overwritten on next `/sync-video-plugin` run. Always edit the live copy first, then sync.

### 3. Manifest Changes Require Master Merge Before Effect
`fetch-manifest.ts` reads from `?ref=master`. Changes on feature branches are invisible to website builds until merged. Plan accordingly.

### 4. Audit Capabilities From Pipeline Code, Not Manifest
The manifest is metadata that can be wrong. When auditing template capabilities, read the actual SKILL.md pipeline steps to determine ground truth.

### 5. Post-Merge Snapshot Verification
After any manifest PR merges, run `fetch-manifest.ts` and inspect the snapshot. Confirm flag values match expectations.

## Checklist for Future Template Changes

- [ ] Read SKILL.md flags to confirm what the pipeline actually supports
- [ ] Update manifest.json with correct `supports*` flags and `defaultFlags`
- [ ] Edit SKILL.md at `~/.claude/skills/video/SKILL.md` (live copy, NOT repo copy)
- [ ] Run `/sync-video-plugin` to propagate to repo
- [ ] Merge manifest PR to master
- [ ] Run `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts` and verify snapshot
- [ ] Test on dev server: confirm UI shows correct options for each template

## Related Documentation

- [template-manifest-sync-consolidation-prebuild-pipeline.md](template-manifest-sync-consolidation-prebuild-pipeline.md) -- Manifest architecture
- [manifest-prebuild-generator-schema-drift-strips-fields.md](manifest-prebuild-generator-schema-drift-strips-fields.md) -- Previous bug where prebuild silently dropped fields
- [video-command-builder-pipeline-option-pill-selectors.md](video-command-builder-pipeline-option-pill-selectors.md) -- Pill selector UI pattern
- [presenter-voice-registry-command-builder-skill-integration.md](presenter-voice-registry-command-builder-skill-integration.md) -- Presenter/voice registry
- Brainstorm: `docs/brainstorms/2026-04-24-video-template-plugin-mismatch-audit-brainstorm.md`
