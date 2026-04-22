---
title: "feat: Template Manifest Sync + Auto-Download"
type: feat
status: active
date: 2026-04-22
brainstorm: docs/brainstorms/2026-04-22-template-manifest-sync-brainstorm.md
---

# Template Manifest Sync + Auto-Download

## Overview

Replace the hardcoded `A47_INTERNAL_TEMPLATES` array AND the `video_templates` Supabase table with a single shared `templates/manifest.json` in the `S-W-Leong/a47-10x-team-plugins` GitHub repo. This manifest becomes the **sole source of truth** for template metadata — what templates exist, what inputs they need, what command to generate, and where their AE assets live.

**Two sources of truth (down from three):**
1. `manifest.json` — template metadata (cards, commands, inputs, download URLs)
2. `SKILL.md` — pipeline execution instructions for Claude

Both live in the same repo, same commit. Push once, everything syncs.

**Immediate deliverables:**
- Weekly Replay card + configure panel (already exists, migrated to manifest)
- Daily Highlight card + configure panel (new — with preview video + sample reel link)

## Problem Statement

Today, template data lives in **three disconnected places** that can drift:

| Source | Location | Updated via |
|--------|----------|-------------|
| `a47-internal-templates.ts` | Website repo (hardcoded) | Code commit + deploy |
| `video_templates` DB table | Supabase (manual) | Dashboard INSERT — easy to forget |
| `SKILL.md` | Plugin repo | Code commit + push |

The `video_templates` DB table was created 2 days ago (Apr 21) as static config — 2 rows that haven't changed. It's effectively a hardcoded array in the wrong place. The FORMAT selector currently shows ALL formats regardless of which card the user selected (see screenshot: clicking "Weekly Replay" still shows "Daily Highlight" in the format picker).

## Verified Current State (Apr 22, 2026)

### Database: `video_templates` table (TO BE REPLACED)
- 2 rows: `news-presenter` (sort 0), `daily-highlight` (sort 1), both `active`
- `news-presenter`: `default_flags: {broll: "ai", layout: "black-bars"}`, `supports_presenter: true`
- `daily-highlight`: `default_flags: {}`, `supports_presenter: false`, `supports_voice: true`
- No migration. Created manually Apr 21. RLS: anon can read, writes blocked.
- **Will be replaced by manifest data — table left in place but unused after migration.**

### Storage: `video_gen_A47/A47/templates/`
- `weekly-replay-template-latest.zip` (12MB) — exists
- `weekly-replay-preview.mp4` (209KB) — exists
- `weekly-replay-preview.jpg` (25KB) — exists
- `daily-highlight-*` — **not yet uploaded**

### Local AE Template: daily-highlight
- **Complete** at `/Users/kenooimh/Documents/ComfyUI/templates/ae_templates/daily-highlight/`:
  - `Daily Highlight.aep` (579KB, Apr 21)
  - `template.json` (5KB)
  - `assets/engaging-stories_main-full.wav` (26MB — BGM, extracted from Apr 13th ZIP)

### Website Component Data Flow (current)
```
InternalTemplatesSection → imports hardcoded A47_INTERNAL_TEMPLATES (1 entry)
  → renders card → on select → InternalTemplateSubSection
    → passes ONLY minUrls/maxUrls to VideoCommandBuilder
      → VideoCommandBuilder queries video_templates DB (2 rows)
      → shows FORMAT selector with ALL formats (wrong — doesn't filter by card)
```

### Plugin Repo
- GitHub: `https://github.com/S-W-Leong/a47-10x-team-plugins` (v0.5.1)
- No `templates/manifest.json` exists yet
- **Currently installed locally** (`local-desktop-app-uploads`), NOT git-backed. `gitCommitSha: none`. Team does NOT auto-get updates on push.
- Needs migration to git-backed marketplace for team to get updates via `/plugin marketplace update`

## Proposed Solution

### Architecture (2 Sources of Truth)

```
S-W-Leong/a47-10x-team-plugins (GitHub)
├── skills/news-video-producer/SKILL.md       (source 1: pipeline instructions)
├── templates/manifest.json                    (source 2: ALL template metadata)
└── .github/workflows/notify-vercel.yml        (auto-deploy trigger)

Supabase Storage (video_gen_A47 bucket — PUBLIC)
├── A47/templates/weekly-replay-template-latest.zip   (12MB, exists)
├── A47/templates/weekly-replay-preview.mp4            (exists)
├── A47/templates/weekly-replay-preview.jpg            (exists)
├── A47/templates/daily-highlight-template-latest.zip  (NEW, ~27MB)
├── A47/templates/daily-highlight-preview.mp4          (NEW)
└── A47/templates/daily-highlight-preview.jpg          (NEW)

A47 Website (a47-newsroom-platform-andre)
├── scripts/fetch-manifest.ts                  (NEW — prebuild script)
├── src/lib/templates/manifest-data.ts          (NEW — generated, also committed as fallback)
├── src/components/video-templates/
│   ├── a47-internal-templates.ts               (MODIFIED — re-exports from manifest-data.ts)
│   ├── InternalTemplateSubSection.tsx          (MODIFIED — passes full template to CommandBuilder)
│   └── VideoCommandBuilder.tsx                 (MODIFIED — reads manifest, not DB)
└── src/app/api/internal-templates/download/    (MODIFIED — resolves storagePath from manifest)

Supabase DB: video_templates table
└── (LEFT IN PLACE but no longer queried — deprecated)
```

### Key Design Decisions

#### Decision 1: 2 Sources of Truth (eliminate DB table)

`VideoCommandBuilder` currently queries the `video_templates` DB table for command, default_flags, and supports_presenter/voice. ALL of this data moves into the manifest. The DB table is left in place (no need to drop it) but is no longer queried.

**What moves from DB to manifest:**

| DB field | Manifest field |
|----------|---------------|
| `slug` | `id` |
| `name` | `name` |
| `description` | `description` |
| `command` | `command` |
| `default_flags` | `defaultFlags` (NEW field) |
| `supports_presenter` | `options.supportsPresenter` |
| `supports_voice` | `options.supportsVoice` |
| `sort_order` | Array order in manifest |

Adding a new template: edit `manifest.json` + `SKILL.md` → push → done. No Supabase step.

#### Decision 2: VideoCommandBuilder reads from manifest, filtered by selected card

After the change:
```
InternalTemplatesSection → imports templates from manifest-data.ts
  → renders card → on select → InternalTemplateSubSection
    → passes the FULL selected template to VideoCommandBuilder
      → VideoCommandBuilder uses THAT template's command, defaultFlags, options
      → NO format selector shown (the card selection IS the format selection)
      → NO DB query
```

This fixes the bug where clicking "Weekly Replay" shows "Daily Highlight" in the format picker.

#### Decision 3: Storage in `video_gen_A47/A47/templates/`

All internal template ZIPs and preview assets stay here. Consistent with weekly-replay. Scales fine at 50+ templates.

#### Decision 4: Password gate is cosmetic (accepted)

Bucket is public. Password is UX friction only.

#### Decision 5: Prebuild script with committed fallback

Build-time fetch from GitHub raw URL. `manifest-data.ts` committed to git as fallback if GitHub is unreachable during build.

### Implementation Phases

#### Phase 1: Prepare & Upload Assets

**Goal:** Get daily-highlight assets into Supabase, create the manifest.

**Tasks:**

- [x] ZIP daily-highlight template (exclude auto-save):
  ```bash
  cd /Users/kenooimh/Documents/ComfyUI/templates/ae_templates/daily-highlight
  zip -r /tmp/daily-highlight-template-latest.zip . \
    -x "Adobe After Effects Auto-Save/*" -x "*.DS_Store"
  ```

- [x] Upload to Supabase: `video_gen_A47/A47/templates/daily-highlight-template-latest.zip`

- [ ] SKIPPED FOR NOW: Generate daily-highlight preview video + thumbnail (will add later). previewVideoUrl/previewImageUrl set to null in manifest.
  - `video_gen_A47/A47/templates/daily-highlight-preview.mp4`
  - `video_gen_A47/A47/templates/daily-highlight-preview.jpg`

- [x] Create `templates/manifest.json` in `S-W-Leong/a47-10x-team-plugins`:

```json
{
  "version": "1.0",
  "templates": [
    {
      "id": "weekly-replay",
      "name": "Weekly Replay",
      "description": "Turn 2-4 articles into a 60-90s recap video with presenter",
      "command": "/video news-presenter",
      "commandTrailingFlags": ["--format weekly-replay"],
      "defaultFlags": {
        "broll": "ai",
        "layout": "black-bars"
      },
      "status": "active",
      "inputs": [
        {
          "key": "urls",
          "type": "url-list",
          "label": "Article URLs",
          "min": 2,
          "max": 4,
          "required": true
        }
      ],
      "options": {
        "supportsPresenter": true,
        "supportsVoice": true
      },
      "assets": {
        "storagePath": "A47/templates/weekly-replay-template-latest.zip",
        "previewVideoUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-preview.mp4",
        "previewImageUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-preview.jpg"
      },
      "previewLinkUrl": "https://www.instagram.com/reels/DWq_F9FDOhP/",
      "previewLinkLabel": "View full reel",
      "tags": ["video", "weekly", "presenter"]
    },
    {
      "id": "daily-highlight",
      "name": "Daily Highlight",
      "description": "30s data-driven stat reel from any article — no presenter needed",
      "command": "/video daily-highlight",
      "commandTrailingFlags": [],
      "defaultFlags": {},
      "status": "active",
      "inputs": [
        {
          "key": "urls",
          "type": "url-list",
          "label": "Article URL",
          "min": 1,
          "max": 1,
          "required": true
        }
      ],
      "options": {
        "supportsPresenter": false,
        "supportsVoice": true
      },
      "assets": {
        "storagePath": "A47/templates/daily-highlight-template-latest.zip",
        "previewVideoUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-preview.mp4",
        "previewImageUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-preview.jpg"
      },
      "previewLinkUrl": null,
      "previewLinkLabel": null,
      "tags": ["video", "daily", "stats"]
    }
  ]
}
```

- [ ] Push manifest to GitHub (AFTER uploads complete)

**Note:** Once daily-highlight has a sample reel on Instagram or similar, update `previewLinkUrl`/`previewLinkLabel` in the manifest.

#### Phase 2: Website Integration

**Goal:** Website reads from manifest. VideoCommandBuilder reads from manifest (not DB). Both template cards work with correct inputs.

**Files to create:**

- [x] `scripts/fetch-manifest.ts` — prebuild script:
  1. Fetches manifest from GitHub raw URL
  2. Validates structure
  3. Maps entries to `DownloadableTemplate` interface (extended with `defaultFlags` and `options`)
  4. Writes `src/lib/templates/manifest-data.ts`
  5. On failure: logs warning, preserves last committed `manifest-data.ts`

- [x] `src/lib/templates/manifest-data.ts` — auto-generated + committed as fallback

- [x] `src/components/video-templates/a47-internal-templates-types.ts` — extracted `DownloadableTemplate` interface, extended with:
  ```typescript
  export interface DownloadableTemplate {
    // ... existing fields ...
    /** Default flags appended to the command (e.g. {broll: "ai", layout: "black-bars"}) */
    defaultFlags?: Record<string, string>
    /** Template capabilities */
    options?: {
      supportsPresenter?: boolean
      supportsVoice?: boolean
    }
  }
  ```

**Files to modify:**

- [x] `package.json` — add `"prebuild": "npx tsx scripts/fetch-manifest.ts"`

- [x] `src/components/video-templates/a47-internal-templates.ts`:
  - Move interface to types file
  - Replace hardcoded array: `export { MANIFEST_TEMPLATES as A47_INTERNAL_TEMPLATES } from '@/lib/templates/manifest-data'`

- [x] `src/components/video-templates/InternalTemplateSubSection.tsx`:
  - Pass the full `DownloadableTemplate` (not just minUrls/maxUrls) to `VideoCommandBuilder`
  - New props: `command`, `commandTrailingFlags`, `defaultFlags`, `options`

- [x] `src/components/video-templates/VideoCommandBuilder.tsx` — **key refactor:**
  - **Remove** the Supabase `video_templates` query (lines 48-73)
  - **Remove** the `templates` state, `selectedFormat` state, format selector UI
  - **Accept** new props: `command`, `commandTrailingFlags`, `defaultFlags`, `supportsPresenter`, `supportsVoice`
  - Build command from props instead of DB data
  - The card selection in `InternalTemplatesSection` IS the format selection — no separate picker needed
  - Presenter/voice selectors shown based on props, not DB `selectedFormat`

- [x] `src/app/api/internal-templates/download/route.ts`:
  - Import templates from `manifest-data.ts` instead of hardcoded array
  - Look up `storagePath` by template ID
  - Construct full public URL: `https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/${storagePath}`

- [ ] Test:
  - `npm run build` succeeds with prebuild step
  - Weekly Replay card: shows 2-4 URL inputs + presenter + voice selectors + correct command with `--format weekly-replay --broll ai --layout black-bars`
  - Daily Highlight card: shows 1 URL input + voice selector only (no presenter) + correct command
  - Download works for both templates
  - **No FORMAT selector shown** (removed — card selection determines format)

#### Phase 3: GitHub Webhook → Vercel Re-deploy

**Goal:** Auto-redeploy website when manifest changes.

**Tasks:**

- [ ] Create Vercel Deploy Hook: Dashboard → A47 project → Settings → Git → Deploy Hooks → `plugin-manifest-update`

- [ ] Create `.github/workflows/notify-vercel.yml` in plugin repo:
  ```yaml
  name: Notify Vercel on manifest change
  on:
    push:
      branches: [master]
      paths:
        - 'templates/manifest.json'
  jobs:
    deploy:
      runs-on: ubuntu-latest
      steps:
        - name: Trigger Vercel Deploy
          run: curl -X POST "${{ secrets.VERCEL_DEPLOY_HOOK_URL }}"
  ```

- [ ] Add `VERCEL_DEPLOY_HOOK_URL` as GitHub repo secret

- [ ] Test: push manifest change → Vercel deploys → new data appears on site

#### Phase 4: Skill Auto-Download

**Goal:** Skill auto-downloads missing AE templates from Supabase.

**Tasks:**

- [ ] Add auto-download check to SKILL.md Step 1 (Parse Input) for AE-based templates:
  ```
  Before proceeding, verify AE template exists locally:
    ls templates/ae_templates/<template-id>/*.aep

  If missing:
  1. Read ../../templates/manifest.json (relative to skill dir in plugin repo)
  2. Find entry matching template ID
  3. curl -L -o /tmp/<id>.zip "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/<storagePath>"
  4. unzip -o /tmp/<id>.zip -d templates/ae_templates/<id>/
  5. Verify *.aep exists
  6. On failure: clean up, show error with manual download fallback
  7. rm /tmp/<id>.zip
  ```

- [ ] Test: remove local daily-highlight folder, run `/video daily-highlight "url"`, verify auto-download + pipeline

#### Phase 5: Manifest Validation (CI Guard)

**Goal:** Catch malformed manifests before they break the website.

**Tasks:**

- [ ] Create `templates/manifest.schema.json` (JSON Schema)
- [ ] Create `.github/workflows/validate-manifest.yml` — runs on PRs touching manifest
- [ ] Schema validates: required fields, valid enums, URL formats

## Acceptance Criteria

### Functional

- [ ] **Weekly Replay** card shows on templates page with preview video, "View full reel" link, 2-4 URL inputs, presenter selector, voice selector
- [ ] **Daily Highlight** card shows with preview video, 1 URL input, voice selector only (no presenter)
- [ ] **No FORMAT selector** — removed; clicking a card determines the format
- [ ] Weekly Replay command output: `/video news-presenter "url1" "url2" ... --format weekly-replay --broll ai --layout black-bars`
- [ ] Daily Highlight command output: `/video daily-highlight "url"`
- [ ] Download ZIP works for both templates (password gate)
- [ ] Skill auto-downloads missing templates
- [ ] GitHub push triggers website redeploy
- [ ] Build succeeds without GitHub (falls back to committed snapshot)

### Quality Gates

- [ ] Weekly Replay works identically to today (no regression except FORMAT selector removal)
- [ ] `npm run build` succeeds
- [ ] `video_templates` DB table left in place but no longer queried by any code

## Plugin Distribution: How the Team Gets Updates

### Current Problem

The plugin is installed locally (`a47-10x-team@local-desktop-app-uploads`) — **not** git-backed. When you push to `S-W-Leong/a47-10x-team-plugins`, nothing happens on team members' machines. Evidence:
- `gitCommitSha: none` in `installed_plugins.json`
- Local version `0.3.7` vs GitHub `0.5.1` — already out of sync

### How Git-Backed Marketplaces Work

Claude Code's plugin system supports git-backed marketplaces. Example: `compound-engineering@every-marketplace` works because:
1. The marketplace repo (`EveryInc/every-marketplace`) is cloned to `~/.claude/plugins/marketplaces/every-marketplace/`
2. Plugins live under `plugins/<plugin-name>/` inside the repo
3. Claude Code tracks `gitCommitSha` and can detect newer commits
4. Running `/plugin marketplace update` pulls latest

### What Needs to Change

The `S-W-Leong/a47-10x-team-plugins` repo already has the right structure (`plugins/a47-10x-team/`). To make it git-backed:

**One-time setup per team member:**
```bash
# 1. Remove the local (non-git) installation
#    (in Claude Code)
/plugin uninstall a47-10x-team@local-desktop-app-uploads

# 2. Add the GitHub repo as a marketplace
/plugin marketplace add S-W-Leong/a47-10x-team-plugins

# 3. Install the plugin from the new git-backed marketplace
/plugin install a47-10x-team@a47-10x-team-plugins
```

**After setup, team members get updates by running:**
```bash
/plugin marketplace update
```

This pulls the latest commits from `S-W-Leong/a47-10x-team-plugins` and updates SKILL.md, manifest.json, agents, and scripts.

### Important: `/plugin marketplace update` is manual

Even with git-backed installation, Claude Code does NOT auto-pull on startup. Team members must run `/plugin marketplace update` to get the latest. This is the same as `compound-engineering@every-marketplace` — it's git-tracked but manually updated.

**Full auto-update flow after setup:**
```
You push to S-W-Leong/a47-10x-team-plugins
  │
  ├── Website: AUTO — GitHub Action → Vercel redeploy → prebuild fetches manifest
  │
  └── Team skill: SEMI-AUTO — team member runs /plugin marketplace update
      Claude Code pulls latest commit → SKILL.md + manifest.json updated locally
```

### Phase 0 (Pre-requisite): Migrate Plugin Installation

Before the manifest sync feature goes live, you and the team should migrate from local to git-backed:

- [ ] Verify `S-W-Leong/a47-10x-team-plugins` has the correct structure: `plugins/a47-10x-team/.claude-plugin/plugin.json`
- [ ] Push the updated README.md (already edited locally — includes Claude Code install instructions + migration path + `/plugin marketplace update` command)
- [ ] Test on your own machine: uninstall local → add marketplace → install from git:
  ```bash
  /plugin uninstall a47-10x-team@local-desktop-app-uploads
  /plugin marketplace add S-W-Leong/a47-10x-team-plugins
  /plugin install a47-10x-team@a47-10x-team-plugins
  ```
- [ ] Verify `/plugin marketplace update` pulls latest changes
- [ ] Verify `manifest.json` at `templates/manifest.json` (repo root, NOT inside `plugins/`) is accessible after installation — the skill reads it via relative path `../../templates/manifest.json`
- [ ] Share install instructions with team (README now documents this under "Setup → Claude Code (CLI)")

## Adding a New Template (Future Workflow)

```
1. Build & test AE template locally
2. Upload ZIP to video_gen_A47/A47/templates/<id>-template-latest.zip
3. Upload preview video + thumbnail
4. Edit manifest.json — add entry with command, defaultFlags, inputs, options, assets
5. Edit SKILL.md — add pipeline instructions
6. Push to GitHub (same commit)
   ├── Website: AUTO — GitHub Action → Vercel redeploy → new card appears
   └── Team skill: team runs /plugin marketplace update → gets new SKILL.md + manifest
7. Done. No Supabase dashboard step.
```

## Risk Analysis

| Risk | Severity | Mitigation |
|------|----------|------------|
| GitHub rate-limited during build | Medium | Committed `manifest-data.ts` fallback; single fetch per build |
| Manifest pushed before ZIP uploaded | Medium | Documented ordering: upload FIRST, push SECOND |
| Malformed manifest | Medium | CI validation (Phase 5); prebuild validates before writing |
| VideoCommandBuilder refactor regression | Medium | Test both templates end-to-end; weekly-replay must produce identical command |
| Orphaned `video_templates` DB table | Low | Left in place, just unused. Can drop later if desired. |
| Team on old plugin version | Medium | Plugin update is manual (`/plugin marketplace update`). Team could run old SKILL.md with new manifest templates. Mitigated: SKILL.md errors are obvious (missing pipeline steps), and skill auto-download handles missing AE files. |
| Plugin marketplace migration breaks team | Medium | Test migration on your machine first. Keep local install as fallback until confirmed working. |

## References

### Internal (verified)

- Brainstorm: `docs/brainstorms/2026-04-22-template-manifest-sync-brainstorm.md`
- Current hardcoded array: `src/components/video-templates/a47-internal-templates.ts` (1 entry)
- Download API: `src/app/api/internal-templates/download/route.ts` (returns downloadUrl from array)
- Command builder: `src/components/video-templates/VideoCommandBuilder.tsx` (queries DB at line 54 — to be replaced)
- Sub-section: `src/components/video-templates/InternalTemplateSubSection.tsx` (passes minUrls/maxUrls only — to be expanded)
- Daily-highlight AE: `/Users/kenooimh/Documents/ComfyUI/templates/ae_templates/daily-highlight/` (complete with BGM)
- SKILL.md: `~/.claude/skills/video/SKILL.md` line 3979 (daily-highlight template)

### External

- Plugin repo: https://github.com/S-W-Leong/a47-10x-team-plugins
- Vercel Deploy Hooks: https://vercel.com/docs/deployments/deploy-hooks
