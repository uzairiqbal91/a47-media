# Template Manifest Sync — Brainstorm

**Date:** 2026-04-22
**Status:** Draft
**Immediate goal:** Add `daily-highlight` template to website + establish sync pattern

---

## What We're Building

A shared template manifest in the `S-W-Leong/a47-10x-team-plugins` GitHub repo that serves as the single source of truth for which video templates exist, what inputs they require, and where their AE assets live on Supabase.

Both the **website** (A47 platform) and the **skill** (`/video` Claude Code skill) read from this manifest, eliminating mismatch between what users can invoke via the skill vs. what's available on the website.

### The Two Problems Being Solved

1. **Template sync**: When a new template is added to the skill, the website should automatically know about it (and vice versa). Currently, `a47-internal-templates.ts` is hardcoded and must be manually updated separately from SKILL.md.
2. **Template distribution**: AE template files (`.aep`, assets, config) currently require manual ZIP download from the website. The skill should auto-download missing templates from Supabase when a user runs a command.

---

## Why This Approach

**Manifest in the plugin repo** was chosen over Supabase table or convention-based bucket scanning because:

- **Skill-first**: The template author (you) controls the manifest in the same repo as the skill. No database admin needed.
- **Version-controlled**: Git history tracks when templates were added/changed. Input schema changes are reviewable in PRs.
- **Auto-distributed**: Team members who pull the plugin repo automatically get the latest manifest alongside the latest skill.
- **Website consumption**: The A47 site can fetch the manifest from GitHub at build time, replacing the hardcoded `A47_INTERNAL_TEMPLATES` array.

**Why not Supabase table?** Template input schemas (field types, min/max, required flags) are structured data that's awkward to maintain in database rows and impossible to version-control. The skill would also need Supabase credentials at runtime just to discover templates.

**Why not bucket scanning?** Too fragile — no validation, no versioning, and listing bucket contents requires service-role access.

---

## Key Decisions

### 1. Source of truth: Plugin repo manifest
The file `templates/manifest.json` in `S-W-Leong/a47-10x-team-plugins` defines all available templates. Both the website and skill read from it.

### 2. Skill auto-downloads AE templates from Supabase
When a user runs `/video daily-highlight`, the skill checks if `templates/ae_templates/daily-highlight/` exists locally. If not, it downloads the ZIP from the Supabase URL specified in the manifest and extracts it.

### 3. Website replaces hardcoded array with manifest fetch
`a47-internal-templates.ts` will be replaced (or augmented) by fetching `templates/manifest.json` from GitHub at build time. The website dynamically renders input fields based on each template's `inputs` schema.

### 4. Preview assets stay on Supabase
Preview videos (`.mp4`) and thumbnails (`.jpg`) are uploaded to Supabase storage manually. The manifest includes their URLs. These are visual assets that need human judgment — not auto-generated.

### 5. Daily-highlight is the first template to use this pattern
Add it to the manifest, upload its AE ZIP + preview assets to Supabase, update the skill to read the manifest for auto-download, and update the website to consume the manifest.

---

## Template Manifest Schema (Draft)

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
        "downloadUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-template-latest.zip",
        "localPath": "templates/ae_templates/weekly-replay/",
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
        "downloadUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-template-latest.zip",
        "localPath": "templates/ae_templates/daily-highlight/",
        "previewVideoUrl": null,
        "previewImageUrl": null
      },
      "tags": ["video", "daily", "stats"]
    }
  ]
}
```

---

## Data Flow

```
You (template author)
  │
  ├─ 1. Create/test AE template locally
  ├─ 2. ZIP it, upload to Supabase storage
  ├─ 3. Upload preview video/thumbnail to Supabase
  ├─ 4. Add entry to templates/manifest.json in plugin repo
  └─ 5. Push to GitHub (S-W-Leong/a47-10x-team-plugins)
         │
         ├──→ Website (build time)
         │    Fetches manifest from GitHub raw URL
         │    Dynamically renders template cards + input forms
         │    Users browse, select, configure, copy command
         │
         └──→ Skill (runtime)
              Team members pull plugin updates
              User runs /video daily-highlight "url"
              Skill checks local templates/ae_templates/daily-highlight/
              Missing? Downloads ZIP from manifest.assets.downloadUrl
              Extracts, proceeds with pipeline
```

---

## Resolved Questions

### Q1: How does the website fetch the manifest at build time?
**Decision:** Build-time fetch from GitHub raw URL + GitHub webhook triggers Vercel re-deploy.

Flow: Push to `S-W-Leong/a47-10x-team-plugins` → GitHub webhook fires → Vercel re-deploys A47 site → during build, fetches `https://raw.githubusercontent.com/S-W-Leong/a47-10x-team-plugins/master/templates/manifest.json` → new templates appear on website automatically.

Setup needed: Create a Vercel Deploy Hook URL and add it as a GitHub webhook on the plugin repo (trigger on push to master).

### Q2: What happens when the skill runs without internet?
If the AE template is already downloaded locally, it works fine. If it's missing AND there's no internet, the skill should fail gracefully with a message: "Template 'daily-highlight' not found locally. Download it from [website URL] or ensure internet access for auto-download."

### Q3: Should the manifest also drive the SKILL.md template table?
**Decision:** Keep separate (accept minor duplication). SKILL.md and manifest.json are two files in the same repo. You edit both in one commit when adding a template. SKILL.md contains the full pipeline instructions for Claude; manifest.json contains lightweight metadata for the website + auto-download.

### Q4: Password-gated download — does daily-highlight need the same password protection?
**Decision:** Same password gate for all internal templates. All templates share `INTERNAL_TEMPLATE_PASSWORD`.

---

## Workflow Summary

When adding a new template:

1. **Build & test** — Create/test the AE template locally
2. **Edit SKILL.md** — Add pipeline instructions for Claude in the same plugin repo
3. **Edit manifest.json** — Add metadata entry (name, inputs, Supabase URLs)
4. **Upload to Supabase** — ZIP the AE template + upload preview video/thumbnail to `video_gen_A47/A47/templates/`
5. **Push to GitHub** — Single commit with SKILL.md + manifest.json changes
6. **Automatic** — GitHub webhook → Vercel re-deploy → website picks up new template
7. **Automatic** — Team members' plugins auto-update → skill has new template

---

## Scope Boundaries

**In scope (this initiative):**
- Create `templates/manifest.json` in plugin repo
- Add `daily-highlight` entry with correct schema
- Upload daily-highlight AE template ZIP to Supabase
- Update website to read manifest instead of hardcoded array
- Add auto-download logic to skill pipeline

**Out of scope (future):**
- `film` template on website (different input shape — briefs, not URLs)
- CI/CD to validate manifest on push
- Template versioning (v1, v2 of same template)
- Custom user-created templates via the manifest
