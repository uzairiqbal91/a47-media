---
title: "Template manifest sync — single JSON replaces hardcoded array + DB table"
date: 2026-04-22
module: video-templates
severity: medium
tags:
  - template-management
  - source-of-truth
  - plugin-integration
  - prebuild-script
  - config-drift
symptoms:
  - "Website template list and plugin SKILL.md could drift out of sync"
  - "Adding a new template required editing 3 disconnected places (TS array, Supabase DB, SKILL.md)"
  - "FORMAT selector in VideoCommandBuilder loaded all formats from DB regardless of selected template"
root_cause: "Three independent sources of truth (hardcoded TS array, Supabase video_templates table, SKILL.md) with no automated sync mechanism"
related_components:
  - "src/components/video-templates/a47-internal-templates.ts"
  - "src/components/video-templates/VideoCommandBuilder.tsx"
  - "src/components/video-templates/InternalTemplateSubSection.tsx"
  - "src/app/api/internal-templates/download/route.ts"
  - "scripts/fetch-manifest.ts"
  - "S-W-Leong/a47-10x-team-plugins/templates/manifest.json"
---

# Template Manifest Sync — Single JSON Replaces Hardcoded Array + DB Table

## Problem

The A47 website's video template configuration was fragmented across three disconnected sources:

1. **Hardcoded TypeScript array** (`a47-internal-templates.ts`) — template cards: name, description, preview URLs, download URL
2. **Supabase `video_templates` DB table** — queried at runtime by `VideoCommandBuilder` for command format, `defaultFlags`, `supportsPresenter`/`supportsVoice`
3. **SKILL.md** in plugin repo — pipeline instructions for Claude (which templates exist, how to execute them)

Adding a template required manual updates in all three. They drifted:
- The FORMAT selector in `VideoCommandBuilder` queried the DB and showed ALL formats regardless of which template card the user clicked (e.g., clicking "Weekly Replay" showed "Daily Highlight" as a format option)
- Website could list a template the skill couldn't run, or vice versa
- The DB table had no migration — created manually, no version control

## Root Cause

No single authoritative source owned template metadata. Each consumer maintained its own copy with no build-time or runtime validation that they agreed. The `VideoCommandBuilder` compounded this by fetching format options from Supabase independently of the parent component's template selection.

## Solution

A **manifest-driven architecture** reducing 3 sources to 2: `manifest.json` (template metadata) + `SKILL.md` (pipeline instructions), both in the same Git repo (`S-W-Leong/a47-10x-team-plugins`), updated in the same commit.

### Architecture

```
Plugin Repo (S-W-Leong/a47-10x-team-plugins)
  ├── templates/manifest.json              ← single source of truth for metadata
  └── skills/news-video-producer/SKILL.md  ← pipeline instructions for Claude

Website Repo (a47-newsroom-platform-andre)
  ├── scripts/fetch-manifest.ts            ← prebuild: fetches manifest via GitHub API
  ├── src/lib/templates/manifest-data.ts   ← auto-generated TS module (committed as fallback)
  ├── src/components/video-templates/
  │   ├── a47-internal-templates-types.ts  ← DownloadableTemplate interface
  │   ├── a47-internal-templates.ts        ← 2-line re-export from manifest-data
  │   ├── VideoCommandBuilder.tsx          ← props-driven, no DB query
  │   └── InternalTemplateSubSection.tsx   ← passes full template props down
  └── package.json                         ← prebuild step
```

### Key Changes

**1. Manifest schema** (`templates/manifest.json`):
```json
{
  "id": "daily-highlight",
  "name": "Daily Highlight",
  "command": "/video daily-highlight",
  "commandTrailingFlags": [],
  "defaultFlags": {},
  "inputs": [{ "key": "urls", "type": "url-list", "min": 1, "max": 1 }],
  "options": { "supportsPresenter": false, "supportsVoice": true },
  "assets": { "storagePath": "A47/templates/daily-highlight-template-latest.zip" }
}
```

**2. Prebuild script** (`scripts/fetch-manifest.ts`):
- Fetches manifest from GitHub API with `GITHUB_TOKEN` auth (repo is private)
- Validates structure, maps to `DownloadableTemplate` interface
- Writes `src/lib/templates/manifest-data.ts`
- Falls back to committed snapshot if fetch fails (offline builds, token expiry)

**3. Template array replaced** (`a47-internal-templates.ts`):
```typescript
// Before: 39 lines of hardcoded template objects
// After:
export type { DownloadableTemplate } from './a47-internal-templates-types'
export { MANIFEST_TEMPLATES as A47_INTERNAL_TEMPLATES } from '@/lib/templates/manifest-data'
```

**4. VideoCommandBuilder refactored** — accepts `defaultFlags`, `supportsPresenter`, `supportsVoice` as props. No DB query. No FORMAT selector. Presenter/voice selectors conditionally rendered:
```tsx
// InternalTemplateSubSection passes full template props:
<VideoCommandBuilder
  baseCommand={template.command}
  trailingFlags={template.commandTrailingFlags}
  defaultFlags={template.defaultFlags}
  supportsPresenter={template.options?.supportsPresenter}
  supportsVoice={template.options?.supportsVoice}
  minUrls={template.minUrls}
  maxUrls={template.maxUrls}
/>
```

**5. Download API** — resolves `downloadUrl` from manifest data instead of hardcoded array.

### Data Flow After Fix

```
manifest.json pushed to GitHub
  → GitHub Action triggers Vercel redeploy
  → prebuild script fetches manifest via GitHub API (GITHUB_TOKEN auth)
  → writes manifest-data.ts
  → website builds with new templates
  → user selects card → InternalTemplateSubSection passes props → VideoCommandBuilder shows correct inputs
```

## Design Decisions

| Decision | Rationale |
|----------|-----------|
| Build-time fetch, not runtime | No latency or failure modes in production; changes deploy with next build |
| Committed snapshot fallback | Offline builds work; last known good state always available |
| Props over DB query in VideoCommandBuilder | Card selection already determines template — no need for separate DB round-trip |
| `supportsPresenter`/`supportsVoice` as explicit booleans | Component renders selectors only when template supports them |
| Manifest in plugin repo, not website repo | Template authors own metadata alongside SKILL.md; website consumes as dependency |
| GitHub API (not raw.githubusercontent.com) | Supports private repos with Bearer token auth |
| Password gate is cosmetic (accepted) | Bucket is public; password is UX friction only, not real security |

## Prevention: Adding a New Template

**Order matters — assets first, manifest second:**

1. Upload AE template ZIP to `video_gen_A47/A47/templates/<id>-template-latest.zip`
2. Upload preview video + thumbnail to same folder
3. Verify uploads accessible (open URLs in browser)
4. Edit `templates/manifest.json` — add entry with all fields
5. Edit `SKILL.md` — add pipeline instructions
6. Commit both in the **same commit** (prevents one deploying without the other)
7. Push → website auto-redeploys, team gets update via `/plugin marketplace update`

## Gotchas

### GitHub token expiry
The `GITHUB_TOKEN` on Vercel is a classic PAT that expires. Set a calendar reminder. If expired, builds fall back to the committed snapshot — see `docs/reference/github-token-setup-for-manifest-fetch.md`.

> ⚠️ **Updated 2026-05-07** — The original framing here ("no outage, just stale data") understated the failure mode. Stale data IS an invisible outage: new templates don't appear, repo renames cause permanent staleness, and operators get no signal. PR #220 implemented loud-fallback in CI so token-expiry-class failures now fail the build instead of shipping silently. See [`../best-practices/loud-fallback-ci-build-time-external-fetches.md`](../best-practices/loud-fallback-ci-build-time-external-fetches.md).

### Manifest pushed before assets uploaded
If you push `manifest.json` with a new template before uploading the ZIP to Supabase, the website will show a template card whose download 404s. Always upload assets first.

### `video_templates` DB table still exists
The table is orphaned — left in place but no longer queried. Don't read from it; the data is stale. If confused, the manifest is the source of truth.

### Plugin repo is private
The prebuild script uses `api.github.com` with `Accept: application/vnd.github.v3.raw` and `Authorization: Bearer` header. `raw.githubusercontent.com` returns 404 for private repos.

### SKILL.md and manifest.json must stay in sync
Both describe which templates exist, but serve different purposes (metadata vs pipeline instructions). Always update both in the same commit.

### BGM files must be in the AE template ZIP
The `engaging-stories_main-full.wav` file was missing from the local daily-highlight `assets/` folder. Template ZIPs must include all embedded audio — AE shows SMPTE bars for missing footage.

## Related Documentation

- Brainstorm: `docs/brainstorms/2026-04-22-template-manifest-sync-brainstorm.md`
- Plan: `docs/plans/2026-04-22-feat-template-manifest-sync-auto-download-plan.md`
- Token setup: `docs/reference/github-token-setup-for-manifest-fetch.md`
- Prior template feature: `docs/brainstorms/2026-04-17-a47-internal-downloadable-templates-brainstorm.md`
- Presenter/voice registry: `docs/solutions/integration-issues/presenter-voice-registry-command-builder-skill-integration.md`
- CLAUDE.md sections: "A47 Internal Downloadable Templates" (line 130), "Presenter & Voice Registry" (line 105)

## PR

- Website: andreteow/a47-newsroom-platform-andre#206
- Plugin repo: `S-W-Leong/a47-10x-team-plugins` commit `102afd9`
