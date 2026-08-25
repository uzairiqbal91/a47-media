# AE Template Catalog — Website Integration Brainstorm

**Date:** 2026-04-14
**Author:** Ken
**Status:** Ready for planning

## What We're Building

A new wizard step in the content creation flow that lets editors **browse, preview, and select After Effects templates** for AI news video generation. The output is a clipboard-ready `/video` command that editors paste into their local Claude Code terminal.

## Why This Approach

- **Editors currently can't self-serve** — only Ken can configure which AE templates are used
- **Local generation is required** — Premiere Pro + After Effects must run on the editor's machine
- **Clipboard command is the bridge** — the website selects templates, Claude Code executes locally
- **Supabase-backed catalog** — single source of truth for available templates, same infra as rest of platform

## Key Decisions

1. **New wizard step, not a separate page** — template selection is part of the content creation flow, not a standalone tool
2. **Category-based grid UI** — templates grouped by role (overlay, caption, intro, outro) with single-select per category
3. **Command generator output** — produces `/video news-presenter` command (single unified skill, distributed via team plugin zip)
4. **New flags needed on the skill**: `--overlay`, `--caption-style`, `--intro`, `--outro` — these do NOT exist yet. Must be added to `~/.claude/skills/video/SKILL.md` then synced via `/sync-video-plugin`
5. **Service client for API** — public read via service client (templates are not user-scoped), RLS restricts writes to service_role
6. **React Query for data fetching** — matches existing patterns, 5min stale time for catalog data
7. **Font warning display** — aggregate required fonts from selected templates, show prominently since editors need them installed locally
8. **AE templates auto-downloaded from Supabase** — the `/video` skill checks `~/.ae_template_cache/<id>/`, downloads `.aep` + assets from Supabase `ae_templates` bucket on first use, caches locally. Editors don't manually download.

## Skill Distribution Context

- **Master skill**: `~/.claude/skills/video/SKILL.md` (Ken's, has both Film + News-Presenter)
- **Team plugin**: distributed via `a47-10x-team-cowork.zip` (Cowork upload)
- **Sync tool**: `/sync-video-plugin` — merges changes, sanitizes paths, rebuilds zip
- **Editor invocation**: `/video news-presenter "<topic or URL>" [flags]`
- **Existing flags**: `--mode`, `--presenter`, `--voice`, `--format`, `--layout`, `--broll`, `--lipsync-resolution`, `--no-premiere`, `--preflight`

## Scope

### In v1 — Website
- `ae_templates` Supabase table + RLS (previews/thumbnails only — .aep files stay in zip)
- `GET /api/ae-templates` with category/tag filtering
- TypeScript types (`AeTemplate`, `VideoTemplateSelection`)
- `StepSelectVideoTemplates` wizard step with category grids
- `VideoCommandGenerator` with clipboard copy (outputs `/video news-presenter` command)
- Integration into `ContentWizard.tsx` step array
- Font warning component

### In v1 — Skill Side (Ken's separate work)
- Add `--overlay`, `--caption-style`, `--intro`, `--outro` flags to master SKILL.md
- Implement flag handling in pipeline steps
- Run `/sync-video-plugin` to update team plugin + rebuild zip
- Distribute updated zip to editors

### Not in v1
- Template preview videos (hover playback)
- Usage analytics
- Custom field value editing in wizard
- Real-time pipeline progress
- Server-side generation
- Template marketplace

## Open Questions

None — resolved during brainstorm.

## Resolved Questions

1. **Command format?** → `/video news-presenter` (single unified skill, NOT separate `/news-video-producer`)
2. **Where do .aep files live?** → Supabase `ae_templates` bucket. Skill auto-downloads + caches locally at `~/.ae_template_cache/<id>/`. Not pre-bundled in zip.
3. **Template flags exist?** → No. `--overlay`, `--caption-style`, `--intro`, `--outro` must be added to SKILL.md (separate from website work).

## Reference

Full implementation brief: project root `CLAUDE.md` (Section: AE Template Catalog)
