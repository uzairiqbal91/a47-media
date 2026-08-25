---
title: "feat: AE Template Catalog — Standalone Page MVP"
type: feat
status: active
date: 2026-04-14
brainstorm: docs/brainstorms/2026-04-14-ae-template-catalog-brainstorm.md
---

# feat: AE Template Catalog — Standalone Page MVP

## Overview

A standalone `/dashboard/video-templates` page where editors browse AE templates, select one per category, pick an article (combobox: search existing OR paste URL), and copy a `/video news-presenter` command to their clipboard. Includes a simple upload form for Ken to register new templates.

**Why standalone instead of wizard step:** The `/video` skill doesn't support `--overlay` / `--caption-style` flags yet, the clipboard-to-terminal workflow is unproven, and the wizard UX is uncertain. A standalone page lets us test the concept independently — if it works, we promote it to a wizard step later.

## Problem Statement

Editors have no visibility into available AE templates and no way to self-serve template selection. Ken must configure every video run manually. This page unblocks testing of the template catalog concept without coupling it to the content creation wizard.

## Proposed Solution

```
┌─────────────────────────────────────────────────────────────┐
│  /dashboard/video-templates                                  │
│                                                              │
│  ┌─ Article ────────────────────────────────────────────┐   │
│  │  [Search articles or paste URL...              ▼]    │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ── Overlay Style (required) ───────────────────────────    │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐                  │
│  │ [thumb]  │  │ [thumb]  │  │ [thumb]  │                  │
│  │ Party    │  │ Stat     │  │ News     │                  │
│  │ Story    │  │ Callout  │  │ Banner   │                  │
│  │ 15s  ✅  │  │ 0.5s     │  │ 5s       │                  │
│  └──────────┘  └──────────┘  └──────────┘                  │
│                                                              │
│  ── Caption Style (required) ───────────────────────────    │
│  ┌──────────┐  ┌──────────┐                                 │
│  │ Word     │  │ Minimal  │                                 │
│  │ Highlight│  │ Caption  │                                 │
│  │ ✅       │  │          │                                 │
│  └──────────┘  └──────────┘                                 │
│                                                              │
│  ── Intro (optional) ──────────────────────────────────     │
│  ── Outro (optional) ──────────────────────────────────     │
│                                                              │
│  ⚠ Required Fonts: Impact, MyriadPro-Regular                │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ /video news-presenter \                               │   │
│  │   "https://example.com/article" \                     │   │
│  │   --overlay party-instagram-story \                   │   │
│  │   --caption-style word_highlight_caption \            │   │
│  │   --broll ai --layout black-bars                      │   │
│  └──────────────────────────────────────────────────────┘   │
│  [ 📋 Copy to Clipboard ]                                   │
│                                                              │
│  ─── Admin ─────────────────────────────────────────────    │
│  [ + Upload Template ] (Ken only, collapsible)              │
└─────────────────────────────────────────────────────────────┘
```

## Technical Approach

### Architecture

```
/dashboard/video-templates (page.tsx — server component, auth check)
    └── VideoTemplateCatalog.tsx (client component)
            ├── ArticleCombobox — search Supabase news table OR paste URL
            ├── TemplateCategoryGrid × 4 categories — card grids
            ├── FontWarningBanner — aggregated font requirements
            ├── VideoCommandBlock — generated command + clipboard copy
            └── TemplateUploadForm — Ken-only, upload .aep + metadata
                    └── POST /api/ae-templates (upload API route)

Supabase:
    ae_templates table (catalog metadata)
    ae_templates bucket (storage: .aep files, previews, thumbnails)
```

**Client-side reads** — templates are public-read via RLS. No API route needed for fetching.
**Server-side writes** — upload form POSTs to `/api/ae-templates` which uses `createServiceClient()`.

### ERD

```mermaid
erDiagram
    ae_templates {
        text id PK "e.g. party-instagram-story"
        text name "Display name"
        text description "Card description"
        text category "overlay|caption|transition|intro|outro"
        text[] tags "GIN indexed"
        text preview_url "Full-size preview"
        text thumbnail_url "400x300 grid card"
        jsonb dimensions "{width, height}"
        real duration "seconds"
        real fps
        jsonb fields "editable text/footage fields"
        text[] fonts_required "PostScript names"
        text source "custom|MotionElements|Envato"
        text aep_bucket_path "path in ae_templates bucket"
        bigint file_size_bytes
        text content_hash "SHA256"
        integer schema_version "default 1"
        text status "active|deprecated|draft"
        timestamptz created_at
        timestamptz updated_at
    }
```

### Implementation Phases

#### Phase 1: Database + Types + Storage

**Effort:** Small

1. **Create `ae_templates` table** via Supabase SQL Editor

    ```sql
    CREATE TABLE ae_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT NOT NULL DEFAULT 'overlay',
      tags TEXT[] DEFAULT '{}',
      preview_url TEXT,
      thumbnail_url TEXT,
      dimensions JSONB NOT NULL DEFAULT '{}',
      duration REAL,
      fps REAL,
      fields JSONB DEFAULT '{}',
      fonts_required TEXT[] DEFAULT '{}',
      source TEXT DEFAULT 'custom',
      aep_bucket_path TEXT NOT NULL,
      file_size_bytes BIGINT,
      content_hash TEXT,
      schema_version INTEGER DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE INDEX idx_ae_templates_category ON ae_templates(category);
    CREATE INDEX idx_ae_templates_status ON ae_templates(status);
    CREATE INDEX idx_ae_templates_tags ON ae_templates USING GIN(tags);

    -- RLS: public read for active templates, service_role writes
    ALTER TABLE ae_templates ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Public read active templates"
      ON ae_templates FOR SELECT
      USING (status = 'active');
    ```

    > **Gotcha (from docs/solutions):** GIN index required for `tags` array column. PostgREST overlap syntax uses curly braces: `.overlaps('tags', tagList)`.

2. **Create `ae_templates` storage bucket** — public bucket for previews/thumbnails and .aep files. Structure: `<template-id>/file.aep`, `<template-id>/preview.png`, `<template-id>/thumbnail.png`.

3. **TypeScript types** — `src/types/ae-template.ts`

    ```typescript
    export type AeTemplateCategory = 'overlay' | 'caption' | 'transition' | 'intro' | 'outro'
    export type AeTemplateStatus = 'active' | 'deprecated' | 'draft'

    export interface AeTemplateField {
      type: 'text' | 'footage'
      default: string
      max_chars?: number
      required?: boolean
    }

    export interface AeTemplate {
      id: string
      name: string
      description: string | null
      category: AeTemplateCategory
      tags: string[]
      preview_url: string | null
      thumbnail_url: string | null
      dimensions: { width: number; height: number }
      duration: number | null
      fps: number | null
      fields: Record<string, AeTemplateField>
      fonts_required: string[]
      source: string
      aep_bucket_path: string
      file_size_bytes: number | null
      content_hash: string | null
      schema_version: number
      status: AeTemplateStatus
      created_at: string
      updated_at: string
    }

    export interface VideoTemplateSelection {
      overlayTemplateId: string | null
      captionStyleId: string | null
      introTemplateId: string | null
      outroTemplateId: string | null
    }
    ```

4. **Re-export** from `src/types/index.ts`: `export * from './ae-template'`

**Files:**
- `src/types/ae-template.ts` (new)
- `src/types/index.ts` (edit — add re-export)

#### Phase 2: Page + Template Catalog UI

**Effort:** Medium

1. **Page route** — `src/app/dashboard/video-templates/page.tsx`

    Server component. Auth check (redirect if not logged in). Renders the client component.

    ```typescript
    // src/app/dashboard/video-templates/page.tsx
    import { createClient } from '@/lib/supabase/server'
    import { redirect } from 'next/navigation'
    import VideoTemplateCatalog from './VideoTemplateCatalog'

    export default async function VideoTemplatesPage() {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) redirect('/auth/login')
      return <VideoTemplateCatalog userId={user.id} />
    }
    ```

2. **`VideoTemplateCatalog.tsx`** — main client component (`'use client'`)

    **Data fetching:** `useEffect` + `createClient()` from `@/lib/supabase/client`. Fetch all active templates once, group by category client-side.

    **Layout:** Single column, scrollable. Sections:
    - Article combobox (top)
    - Category grids (overlay, caption, intro, outro)
    - Font warning banner (conditionally visible)
    - Command block (visible when article + required templates selected)
    - Upload form (collapsible, bottom)

    **Selection state:** `useState` per category, all local. No wizardData dependency.

3. **Article combobox** — `ArticleCombobox.tsx`

    Combo input: type to search articles from Supabase `news` table (debounced 300ms, limit 10 results), OR paste a raw URL. Dropdown shows matching article titles + source. Selecting sets `articleUrl` state. Pasting a URL directly also works.

    Query: `supabase.from('news').select('id, title, url, source').ilike('title', '%search%').limit(10)`

    Privacy filter: `.or('source_type.eq.editorial,publisher_id.eq.${userId}')` (from CLAUDE.md gotcha).

4. **Template cards** — inline in `VideoTemplateCatalog.tsx` (can extract later)

    Follow Step3SelectFormat card pattern:
    ```
    <button> with rounded-xl
    Selected: bg-primary/5 border-2 border-primary
    Unselected: bg-background/60 border border-border hover:bg-muted/50
    ```

    Content: thumbnail image (or `Film` icon placeholder if null), name, duration badge (`text-xs bg-muted rounded-full px-2 py-0.5`), checkmark when selected.

    Grid: `grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4`

5. **Category sections** — overline label per group:

    ```
    text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 font-sans
    ```

    Categories: Overlay Style (required), Caption Style (required), Intro (optional), Outro (optional). Empty categories show "No templates available" muted text.

6. **Font warning banner** — aggregates `fonts_required` from all selected templates, deduplicates. `AlertTriangle` icon + font list + "Install via Adobe Creative Cloud" instruction. Only visible when fonts are required.

**Files:**
- `src/app/dashboard/video-templates/page.tsx` (new)
- `src/app/dashboard/video-templates/VideoTemplateCatalog.tsx` (new)
- `src/app/dashboard/video-templates/ArticleCombobox.tsx` (new)

#### Phase 3: Command Generator

**Effort:** Small

1. **`VideoCommandBlock`** — inline section in `VideoTemplateCatalog.tsx`

    Visible when: article URL is set AND overlay + caption are selected.

    **Command format:**
    ```
    /video news-presenter "<article_url>" \
      --overlay <overlay_id> \
      --caption-style <caption_id> \
      [--intro <intro_id>] \
      [--outro <outro_id>] \
      --broll ai \
      --layout black-bars
    ```

    Only include flags for non-null selections.

2. **Clipboard copy** — `navigator.clipboard.writeText(command)` with success toast ("Copied! Paste this in Claude Code to start.").

    **Fallback:** If clipboard API fails, render command in a `<textarea readOnly className="select-all">` with instruction text.

3. **Styling:** Monospace code block (`font-mono text-sm bg-muted/50 rounded-lg p-4 border`), copy button below.

**Files:**
- Part of `VideoTemplateCatalog.tsx`

#### Phase 4: Template Upload Form

**Effort:** Medium

1. **Upload API route** — `src/app/api/ae-templates/route.ts`

    ```typescript
    // POST — upload new template (service_role, admin only)
    export async function POST(request: NextRequest) {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

      // TODO: Admin check (hardcode Ken's user ID or use a role field)

      const formData = await request.formData()
      const aepFile = formData.get('aep_file') as File
      const previewFile = formData.get('preview_file') as File | null
      const metadata = JSON.parse(formData.get('metadata') as string)

      const serviceClient = await createServiceClient()

      // 1. Generate template ID from name (kebab-case)
      const id = metadata.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

      // 2. Upload .aep to storage
      const aepPath = `${id}/${aepFile.name}`
      await serviceClient.storage.from('ae_templates').upload(aepPath, aepFile)

      // 3. Upload preview if provided
      let previewUrl = null
      if (previewFile) {
        const previewPath = `${id}/preview.png`
        await serviceClient.storage.from('ae_templates').upload(previewPath, previewFile)
        previewUrl = serviceClient.storage.from('ae_templates').getPublicUrl(previewPath).data.publicUrl
      }

      // 4. Insert row
      const { data, error } = await serviceClient.from('ae_templates').insert({
        id,
        name: metadata.name,
        description: metadata.description,
        category: metadata.category,
        tags: metadata.tags || [],
        preview_url: previewUrl,
        thumbnail_url: previewUrl, // same for v1
        dimensions: metadata.dimensions || {},
        duration: metadata.duration,
        fps: metadata.fps,
        fonts_required: metadata.fonts_required || [],
        source: metadata.source || 'custom',
        aep_bucket_path: aepPath,
        file_size_bytes: aepFile.size,
      }).select().single()

      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ template: data })
    }
    ```

    > **Gotcha (from CLAUDE.md):** Vercel API route body limit is 4.5MB. AE templates can be 10-50MB. Use **Server Action** (50MB limit via `next.config.js`) or **direct Supabase storage upload from client** (no size limit). Recommend: upload .aep directly to Supabase storage from client, then POST metadata-only to API route.

    **Revised approach:** Client uploads .aep + preview directly to Supabase storage bucket via `supabase.storage.from('ae_templates').upload(...)`, then POSTs metadata (name, category, tags, bucket path) to the API route. This avoids the 4.5MB limit.

2. **`TemplateUploadForm.tsx`** — collapsible section at bottom of page

    Fields:
    - Name (text input, required)
    - Category (select dropdown: overlay, caption, transition, intro, outro)
    - Tags (comma-separated text input)
    - Duration (number input, seconds)
    - FPS (number input)
    - Fonts required (comma-separated text input)
    - Source (select: custom, MotionElements, Envato)
    - .aep file (file input, required)
    - Preview image (file input, optional)

    On submit:
    1. Upload .aep to storage → get bucket path
    2. Upload preview to storage → get public URL
    3. POST metadata to `/api/ae-templates`
    4. Refresh template list
    5. Show success toast

3. **Admin gating:** Collapsible section, only visible to authorized users. For v1, can hardcode check or use a simple env var / Supabase field. Not a blocker — Ken is the only one with the page open during testing.

**Files:**
- `src/app/api/ae-templates/route.ts` (new)
- `src/app/dashboard/video-templates/TemplateUploadForm.tsx` (new)

### Navigation

Add link to the dashboard sidebar. Existing sidebar is in `src/components/layout/` — add entry:

```typescript
{ name: 'Video Templates', href: '/dashboard/video-templates', icon: Film }
```

**Files:**
- Sidebar component (edit — add nav item)

## Acceptance Criteria

### Functional Requirements

- [ ] `ae_templates` table exists with RLS policy (public read for active)
- [ ] `ae_templates` storage bucket exists (public)
- [ ] `/dashboard/video-templates` page loads with auth check
- [ ] Article combobox: search existing articles by title, or paste raw URL
- [ ] Template cards grouped by category (overlay, caption, intro, outro)
- [ ] Cards show thumbnail (or placeholder), name, duration badge
- [ ] Single-select per category; overlay + caption required for command
- [ ] Selected card shows green border + checkmark
- [ ] Font warning banner shows when selected templates require fonts
- [ ] Command generator shows correct `/video news-presenter` command
- [ ] Copy to clipboard works with success toast
- [ ] Clipboard fallback (textarea) when clipboard API unavailable
- [ ] Upload form: upload .aep + preview + metadata → creates template row
- [ ] Newly uploaded template appears in catalog immediately
- [ ] Sidebar link to Video Templates page

### Non-Functional Requirements

- [ ] Template fetch < 1s (small catalog)
- [ ] .aep upload handles files up to 50MB (direct-to-storage, not via API route)
- [ ] Follows design system tokens (DESIGN.md)
- [ ] No new dependencies (uses existing Supabase client, lucide-react)

## Dependencies & Prerequisites

| Dependency | Status | Owner |
|-----------|--------|-------|
| `ae_templates` Supabase table | TODO | Ken (SQL Editor) |
| `ae_templates` storage bucket | TODO | Ken (Supabase dashboard) |
| Seed 2-3 test templates | TODO | Ken (upload form or SQL) |
| `--overlay` etc. flags on `/video` skill | TODO (separate, not blocking) | Ken |

**Can build and test the full page without skill flags.** The command generator produces the correct command — editors just can't execute it until the skill is updated. This is acceptable for the testing phase.

## Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| .aep files exceed 4.5MB API limit | High | Upload fails | Direct-to-storage upload from client (no API route for files) |
| Command approach feels clunky to editors | Medium | Low adoption | Testing phase — get feedback, pivot if needed |
| No templates seeded | High initially | Empty page | Upload form is part of v1; Ken can seed immediately |
| Skill flags don't exist yet | Known | Command doesn't execute | Acceptable for testing — validates UX separately |

## Edge Cases

- **No templates for a category**: Show "No templates available" muted text. Required categories (overlay/caption) without templates = command section hidden with explanation.
- **Template with no thumbnail**: Placeholder with Lucide `Film` icon + template name.
- **Article search returns nothing**: User can always paste a raw URL as fallback.
- **Duplicate template ID on upload**: Supabase PK constraint fails — show "Template ID already exists" error.
- **Large .aep upload on slow connection**: Show upload progress bar (Supabase storage supports `onUploadProgress`).

## Future: Promote to Wizard Step

If this standalone page validates well:
1. Extract template selection UI into `StepSelectVideoTemplates.tsx`
2. Add `videoTemplateSelection` to `WizardData`
3. Register as new step in `ContentWizard.tsx` after format selection
4. Move command generator into Step6GenerateContent
5. Keep standalone page as admin tool for template management

## References

### Internal
- Brainstorm: `docs/brainstorms/2026-04-14-ae-template-catalog-brainstorm.md`
- Step3 card pattern: `src/components/wizard/Step3SelectFormat.tsx`
- Supabase client pattern: `src/lib/supabase/client.ts` + `src/lib/supabase/server.ts`
- GIN index pattern: `docs/solutions/best-practices/interest-personalized-feed-architecture.md`
- Body size limit gotcha: CLAUDE.md (Figma section — 50MB Server Actions, 4.5MB API routes)
- Privacy filter: CLAUDE.md (`.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`)

### Skill Side (separate work, not blocking)
- Master skill: `~/.claude/skills/video/SKILL.md`
- Sync tool: `~/.claude/skills/sync-video-plugin/SKILL.md`
