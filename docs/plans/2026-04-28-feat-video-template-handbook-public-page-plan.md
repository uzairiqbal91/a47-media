---
title: "feat: Public Video Template Handbook Page"
type: feat
status: active
date: 2026-04-28
brainstorm: docs/brainstorms/2026-04-28-video-template-handbook-page-brainstorm.md
---

# feat: Public Video Template Handbook Page

## Overview

Build a public (no-auth) handbook at `/handbook` giving end-user publishers clear, user-friendly guides for each video template. Guide content lives as **markdown files in the skill directory** alongside pipeline reference files — syncing to the plugin repo via `/sync-video-plugin`, fetched at build time.

Page structure: a catalog hub (`/handbook`) → individual guide pages (`/handbook/[templateId]`). Scales cleanly from 2 templates to 10+. Linked from template cards via "View Guide."

**Audience**: End-user publishers — non-technical dashboard users, not CLI operators.

---

## Problem Statement / Motivation

1. The existing `VIDEO_EDITOR_ONBOARDING_HANDBOOK.md` (v4.0, 18 parts) is a markdown file invisible to dashboard users
2. Real user feedback (Apr 14 onboarding session): B-roll options were confusing, non-technical editors didn't know what options meant
3. No public showcase of what templates produce — prospects can't evaluate the platform before signing up
4. Previous plan stored guide content as structured JSON in `manifest.json` — painful to write, no automated link to skill updates

---

## Proposed Solution

### Architecture (updated)

```
~/.claude/skills/video/
├─ SKILL.md                           (pipeline routing)
└─ references/
    ├─ templates/
    │   ├─ weekly-replay.md           (pipeline reference, internal)
    │   └─ daily-highlight.md         (pipeline reference, internal)
    ├─ guides/                        ← NEW: user-facing markdown guides
    │   ├─ weekly-replay.md           authored by Ken/team, plain language
    │   └─ daily-highlight.md
    └─ shared/...
```

```
/sync-video-plugin (syncs ENTIRE skill dir)
        │
        ▼
plugin repo: S-W-Leong/a47-10x-team-plugins
  ├─ manifest.json             (template metadata)
  └─ references/guides/        (user guide markdown files)
        │
        ▼ (fetch-manifest.ts, build time)
        │
        ├─ manifest.json → template ids, names, flags, preview URLs
        └─ references/guides/{id}.md → guideMarkdown field (raw markdown string)
                │
                ▼
    manifest-data.ts (generated)
    MANIFEST_TEMPLATES[].guideMarkdown?: string
                │
                ▼
    /handbook         (catalog page — all templates as cards)
    /handbook/[id]    (individual guide page — renders markdown)
    /handbook/getting-started
                ▲
                │
    InternalTemplateCard → "View Guide →" link
```

### Why This Is Better Than Structured JSON

| | Structured JSON (previous) | Markdown files (new) |
|---|---|---|
| Writing experience | Escaped quotes, no line breaks | Natural prose, full markdown |
| PR diffs | Unreadable JSON strings | Readable text diffs |
| Synced with skill updates? | Manual (separate repo, no trigger) | ✅ Same `/sync-video-plugin` run |
| Scales to 10+ templates? | ✅ | ✅ |
| Requires complex type system? | Yes (7 nested interfaces) | No (`guideMarkdown?: string`) |
| Prose structure enforced? | Yes (rigid schema) | Convention-based (markdown headings) |

### Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Auth | Public (no auth) | Doubles as marketing/sales showcase |
| Route | `/handbook` + `/handbook/[id]` in `(marketing)` group | Hub-and-spoke scales to any number of templates |
| Content source | Markdown files in skill dir (synced via `/sync-video-plugin`) | Guide updates happen in the same workflow as skill updates |
| Content format | Raw markdown string on `DownloadableTemplate.guideMarkdown` | Simple type, rich rendering |
| Markdown renderer | `react-markdown` + `remark-gfm` | Renders markdown safely without raw HTML injection |
| Template without guide | Omitted from handbook, build warning | Allows shipping templates before guides are written |
| Getting Started | Separate `references/guides/getting-started.md` file | Fetched directly, not tied to any template in manifest |
| Page structure | Catalog hub → individual guide pages | Tabs break at 5+ templates; URL-per-guide enables deep-links and per-page SEO |
| "View Guide" link | Opens in new tab | Preserves dashboard selection state |
| CTA back to dashboard | "Try this template" per guide page | Prevents dead-end UX |
| FAQ JSON-LD | Optional — add later | Guide is markdown; headings give structure, no schema required now |

---

## Technical Approach

### Phase 1: Fetch Guide Markdown at Build Time

Minimal changes to `scripts/fetch-manifest.ts`:

#### 1a. Add `guideMarkdown` field to types

**File: `src/components/video-templates/a47-internal-templates-types.ts`**

```typescript
export interface DownloadableTemplate {
  // ... all existing fields unchanged ...
  guideMarkdown?: string  // NEW: raw markdown string from references/guides/{id}.md
}
```

That's the only type change needed — no nested guide interface system.

#### 1b. Update `ManifestTemplate` in `scripts/fetch-manifest.ts`

Add `guideMarkdown?: string` to the `ManifestTemplate` interface (lines 19-56).

#### 1c. Update `manifestToTypeScript()` in `scripts/fetch-manifest.ts`

Add one line to the emit block:

```typescript
guideMarkdown: ${t.guideMarkdown ? JSON.stringify(t.guideMarkdown) : 'undefined'},
```

#### 1d. Fetch guide files per template after fetching manifest

In `fetch-manifest.ts`, after the existing manifest fetch, add a guide fetch loop:

```typescript
const guideBaseUrl = (id: string) =>
  `https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/references/guides/${id}.md?ref=master`

for (const template of manifest.templates) {
  const guideRes = await fetch(guideBaseUrl(template.id), { headers })
  if (guideRes.ok) {
    const data = await guideRes.json()
    template.guideMarkdown = Buffer.from(data.content, 'base64').toString('utf-8')
    console.log(`[fetch-manifest] Loaded guide for ${template.id}`)
  } else {
    console.warn(`[fetch-manifest] WARNING: no guide found for template "${template.id}" at references/guides/${template.id}.md — omitted from /handbook`)
  }
}
```

#### 1e. Fetch getting-started guide separately

```typescript
const gettingStartedRes = await fetch(
  `https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/references/guides/getting-started.md?ref=master`,
  { headers }
)
const gettingStartedMarkdown = gettingStartedRes.ok
  ? Buffer.from((await gettingStartedRes.json()).content, 'base64').toString('utf-8')
  : null
```

Add `GETTING_STARTED_MARKDOWN` as a second export in the generated `manifest-data.ts`:

```typescript
export const GETTING_STARTED_MARKDOWN: string | null = ${JSON.stringify(gettingStartedMarkdown)}
```

#### 1f. Create the guide markdown files in skill directory

**`~/.claude/skills/video/references/guides/weekly-replay.md`** — see Content Model below
**`~/.claude/skills/video/references/guides/daily-highlight.md`** — see Content Model below
**`~/.claude/skills/video/references/guides/getting-started.md`** — Getting Started for new users

Run `/sync-video-plugin` to push these files to the plugin repo under `references/guides/`.

**PREREQUISITE — update `/sync-video-plugin` first.** The current sync skill (Step 4) only rsyncs `references/templates/` and `references/shared/`. It does NOT sync `references/guides/`. Add this line to Step 4 of `~/.claude/skills/sync-video-plugin/SKILL.md` alongside the existing rsync commands:

```bash
# User-facing guide files (for /handbook)
mkdir -p $SKILL_DIR/references/guides
rsync -a ~/.claude/skills/video/references/guides/ $SKILL_DIR/references/guides/
```

Without this one-time update, guide files will NOT be synced to the plugin repo.

**Verification**: `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts` → inspect `manifest-data.ts` for `guideMarkdown` fields.

---

### Phase 2: Handbook Pages

#### 2a. Handbook catalog page

**File: `src/app/(marketing)/handbook/page.tsx`**

```
src/app/(marketing)/handbook/
├─ page.tsx                  (catalog — list of all templates)
└─ [templateId]/
    └─ page.tsx              (individual guide — renders markdown)
```

Catalog page (server component):
- Imports `MANIFEST_TEMPLATES`, `GETTING_STARTED_MARKDOWN` from `manifest-data.ts`
- Renders template cards (name, description, preview thumbnail, "View Guide →" button)
- Shows "Getting Started" card first
- Templates without `guideMarkdown` shown as "Guide coming soon" (grayed out, no link)

```typescript
export const metadata: Metadata = {
  title: 'Video Template Handbook | A47 Media',
  description: 'Step-by-step guides for creating AI-powered news videos.',
}
```

#### 2b. Individual guide page

**File: `src/app/(marketing)/handbook/[templateId]/page.tsx`**

```typescript
// Static generation — no dynamic rendering needed
export async function generateStaticParams() {
  return MANIFEST_TEMPLATES
    .filter(t => t.guideMarkdown)
    .map(t => ({ templateId: t.id }))
}

export async function generateMetadata({ params }) {
  const template = MANIFEST_TEMPLATES.find(t => t.id === params.templateId)
  return {
    title: `${template?.name ?? 'Template'} Guide | A47 Media`,
    description: template?.description,
  }
}
```

Renders:
- Back link to `/handbook`
- Template name + description header
- `<GuideRenderer markdown={template.guideMarkdown} />`
- "Try this template →" CTA (links to `/dashboard/templates?tab=video-templates`)

#### 2c. Getting Started page

**File: `src/app/(marketing)/handbook/getting-started/page.tsx`**

Same pattern as individual guide page but uses `GETTING_STARTED_MARKDOWN`.

**Route safety note:** `/handbook/getting-started` is a static route that takes precedence over `/handbook/[templateId]` in Next.js App Router. This means no template can have the id `getting-started` or it will be unreachable. Currently no templates use this id and it's unlikely, but the `[templateId]` page should still guard against it with `notFound()` if the found template has no `guideMarkdown`.

#### 2d. Markdown renderer component

**File: `src/components/handbook/GuideRenderer.tsx`**

```tsx
// Server component — NO 'use client'. react-markdown works server-side.
// This keeps the markdown parser and full guide text out of the client bundle.
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

export function GuideRenderer({ markdown }: { markdown: string }) {
  return (
    <div className="prose prose-slate max-w-none
      prose-h2:text-xl prose-h2:font-semibold prose-h2:mt-8
      prose-h3:text-base prose-h3:font-medium
      prose-ul:list-disc prose-ol:list-decimal
      prose-a:text-primary prose-a:underline">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
    </div>
  )
}
```

**Important:** This MUST be a server component (no `'use client'`). `react-markdown` works in React Server Components. Marking it `'use client'` would ship the markdown parser (~50-80KB) and full guide text to the browser — wasteful for static content.

Check if `react-markdown` and `remark-gfm` are already installed (`grep "react-markdown" package.json`). If not, `npm install react-markdown remark-gfm`.

#### 2e. Template card on catalog page

**File: `src/components/handbook/HandbookTemplateCard.tsx`**

Displays:
- Template `previewImageUrl` thumbnail (if present)
- Template `name` + `description`
- "View Guide →" link to `/handbook/{id}` (or grayed "Guide coming soon" if no `guideMarkdown`)
- Template category badge (e.g., "News Presenter", "Stat Reel")

---

### Phase 3: Dashboard Integration

#### 3a. Add "View Guide" link to `InternalTemplateCard`

**File: `src/components/video-templates/InternalTemplateCard.tsx`**

```tsx
{template.guideMarkdown && (
  <a
    href={`/handbook/${template.id}`}
    target="_blank"
    rel="noopener noreferrer"
    onClick={(e) => e.stopPropagation()}
    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
  >
    View Guide
    <ExternalLink className="w-3 h-3" />
  </a>
)}
```

Only shown when guide markdown exists. Opens in new tab.

---

## Content Model: What Goes in Each Guide Markdown File

These are the user-facing sections. Written in plain English — no pipeline internals, no flag names unless unavoidable.

### Standard sections (each guide should have these)

```markdown
# [Template Name]

> One sentence: what this template produces and who it's for.

## What it makes

[2-3 sentences describing the output video — duration, format, what the viewer sees.
Example: "A 50-90 second news recap with an AI presenter covering 2-4 stories,
with B-roll footage behind the presenter."]

## When to use it

[Bullet points: ideal scenarios, frequency of use, content type it suits best]

## What you need

[Numbered list of inputs required before starting:
1. **Article URLs** — [what kind, how many, any requirements]
2. **[Other input]** — [detail]
]

## Step by step

1. [Go to...] — [brief detail]
2. [Choose your...] — [brief detail]
3. ...

## Your options explained

### B-Roll Source
[What B-roll is in plain English. Three choices:]
- **AI-generated** — [when to use, cost note, quality]
- **YouTube** — [when to use, copyright note, cost]
- **Mixed** — [default recommendation]

### [Other user-visible option]
[Similar plain-English explanation]

## Cost & time

| | Approximate |
|---|---|
| AI B-roll | ~$X.XX per video |
| YouTube B-roll | ~$X.XX per video |
| Time to complete | ~X-X minutes |

## Tips for best results

- [Tip 1 — concrete and actionable]
- [Tip 2]
- ...

## Example outputs

- [Label](URL) — [brief description]

## FAQ

**How long does it take?**
[Answer]

**Can I edit the script before generation?**
[Answer]

**[Common question from the onboarding session]**
[Answer]
```

### What to OMIT from user guides (pipeline-internal only)

- Flag names (`--broll`, `--mode`, `--presenter`) — describe the option in UI terms
- Model names (Seedream 5.0, Wan 2.7) — say "AI image generation" instead
- API providers (BytePlus, DashScope, ElevenLabs)
- Session JSON schema, AE template paths, engine config
- Pipeline step numbers (Step 6W, etc.)
- Error handling and retry behavior

The test: **"Would a non-technical Instagram editor understand this?"** If not, abstract it.

---

## Guide Content Update Workflow

Guide files live in the skill directory alongside pipeline files. The update workflow has **three human verification gates** before anything goes live.

```
Step 1: Edit locally
  ~/.claude/skills/video/references/guides/<template>.md   ← user guide
  (optionally also: references/templates/<template>.md     ← pipeline behavior)

Step 2: Sync skill files to plugin repo
  /sync-video-plugin
  → copies entire references/ dir → PR → merge to plugin repo master
  → Guide files travel with pipeline files automatically

Step 3: Fetch updated guides into website repo
  GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts
  → regenerates src/lib/templates/manifest-data.ts with fresh guideMarkdown

Step 4: Verify locally (HUMAN GATE 1)
  npm run dev → visit localhost:3000/handbook/<template>
  → Check markdown renders correctly, content is accurate
  → If broken: fix the guide markdown, go back to Step 1

Step 5: Commit + PR to website repo (HUMAN GATE 2)
  git add src/lib/templates/manifest-data.ts
  git commit -m "docs: update handbook guide content"
  → Create PR to andreteow/a47-newsroom-platform-andre

Step 6: Review + merge (HUMAN GATE 3)
  → PR review (Andre or Ken)
  → Merge to main → Vercel auto-deploys
  → Vercel build is final safety net (fails if rendering breaks)
```

**Three gates:** local preview (Step 4), PR review (Step 6), Vercel build (Step 6).

**No automatic propagation.** Guide content only reaches production through an explicit PR to the website repo. This is the same workflow already used for manifest metadata updates — guide content rides along in `manifest-data.ts`.

**The sync gap is closed.** Pipeline files and guide files live side by side in `~/.claude/skills/video/references/`. When you update option behavior in `references/templates/weekly-replay.md`, `references/guides/weekly-replay.md` is one directory away. One `/sync-video-plugin` run pushes both.

---

## Acceptance Criteria

### Functional Requirements

- [ ] `/handbook` loads without authentication (public route, marketing layout)
- [ ] Catalog page shows all templates with `guideMarkdown` as clickable cards
- [ ] Templates without `guideMarkdown` shown as "Guide coming soon" (not linked)
- [ ] `/handbook/weekly-replay` renders the Weekly Replay guide in markdown
- [ ] `/handbook/daily-highlight` renders the Daily Highlight guide in markdown
- [ ] `/handbook/getting-started` renders the Getting Started guide
- [ ] Guides render markdown correctly: headings, lists, bold, tables, links
- [ ] "Try this template" CTA links to `/dashboard/templates?tab=video-templates`
- [ ] `InternalTemplateCard` shows "View Guide" link for templates with `guideMarkdown`
- [ ] "View Guide" opens `/handbook/{id}` in a new browser tab
- [ ] 404 page for unknown template IDs (Next.js handles via `notFound()`)

### Non-Functional Requirements

- [ ] Each `/handbook/[id]` page has unique SEO metadata (title, description)
- [ ] Pages statically generated at build time (`generateStaticParams`)
- [ ] Responsive: catalog cards stack on mobile, guide prose readable at all widths
- [ ] Accessible: prose headings form logical hierarchy (h1 page > h2 section > h3 subsection)
- [ ] Markdown rendered safely via `react-markdown` (no raw HTML from untrusted sources)

### Build Pipeline

- [ ] `fetch-manifest.ts` fetches `references/guides/{id}.md` for each template
- [ ] `fetch-manifest.ts` fetches `references/guides/getting-started.md`
- [ ] Missing guide file logs a warning but does not fail the build
- [ ] `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts` → `manifest-data.ts` contains `guideMarkdown` for both templates
- [ ] Guide markdown files exist in `~/.claude/skills/video/references/guides/` and have been synced to plugin repo

### Content

- [ ] `weekly-replay.md` guide covers: what it makes, what you need, options (B-roll, mode, presenter), cost, tips, FAQ
- [ ] `daily-highlight.md` guide covers: what it makes, what you need, stat fields explained, B-roll, tips, FAQ
- [ ] `getting-started.md` covers: account setup, where to find templates, how to trigger a video, understanding credits

---

## Risks (Re-assessed)

> **Legend:** ✅ Actually mitigated — ⚠️ Partially mitigated — ❌ Not mitigated (accepted risk)

---

### Risk 1 — Schema drift: `guideMarkdown` field silently dropped ⚠️

**What happens:** `manifestToTypeScript()` is a hand-rolled string template. Adding `guideMarkdown` to the interface without adding it to the emit block drops it silently.

**Mitigation:** `guideMarkdown` is a plain string — emit it as `JSON.stringify(t.guideMarkdown ?? null)`. No subfields to track. Reduced from 3-place to 1-place change. Verification command: `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts && grep -c 'guideMarkdown' src/lib/templates/manifest-data.ts` must return > 0.

**Is it really mitigated?** ⚠️ Partially. Still requires one manual emit line. Catch it with the verification command.

---

### Risk 2 — `gettingStarted` export is a new pattern ⚠️

**What happens:** `manifestToTypeScript()` currently returns one export. Adding `GETTING_STARTED_MARKDOWN` means a second export — changes the function's return string.

**Mitigation:** The plan specifies the exact change: append a second `export const GETTING_STARTED_MARKDOWN` line to the return string. Bounded, concrete.

**Is it really mitigated?** ⚠️ Partially. Straightforward once you know it needs to happen. Named explicitly here.

---

### Risk 3 — Skill/guide sync gap ✅ (now mitigated)

**Previous status:** ❌ Two separate repos, manual checklist only.

**New status:** ✅ Guide files live in `~/.claude/skills/video/references/guides/`. Same `/sync-video-plugin` run that syncs pipeline files also syncs guide files. Physical co-location makes updating both the natural workflow.

---

### Risk 4 — Prose in JSON is painful ✅ (eliminated)

**Previous status:** ❌ Accepted trade-off.

**New status:** ✅ Guides are `.md` files. Full markdown, no escaping, readable PR diffs.

---

### Risk 5 — Template without guide silently omitted from handbook ⚠️

**Mitigation:** `console.warn` in `fetch-manifest.ts` when guide file not found. Catalog page shows "Guide coming soon" card so the template is still visible to users.

**Is it really mitigated?** ⚠️ Warning visible in Vercel build logs; doesn't fail the build (intentional — lets you ship a template before its guide is written).

---

### Risk 6 — Local dev shows stale guide content without `GITHUB_TOKEN` ⚠️

**Mitigation:** Committed `manifest-data.ts` fallback includes guide markdown once the first guide-aware snapshot is committed. Stale but not empty.

---

### Risk 7 — Cumulative guide drift over time ⚠️ (reduced from ❌)

**Previous status:** ❌ No mechanism, no enforcement.

**New status:** ⚠️ Physical co-location significantly reduces accidental drift. Still requires discipline when pipeline behavior changes.

---

### Risk Summary (Updated)

| Risk | Severity | Status |
|------|----------|--------|
| 1. Schema drift | High | ⚠️ Reduced to 1 place; catch with verification command |
| 2. `gettingStarted` new export | High | ⚠️ Now fully specified in plan |
| 3. Skill/guide sync gap | High | ✅ Eliminated — guide files in same skill directory |
| 4. Prose in JSON painful | Medium | ✅ Eliminated — markdown files |
| 5. Template without guide silently omitted | Low | ⚠️ Build warning + "coming soon" state |
| 6. Stale local snapshot | Low | ⚠️ Diminishes after first guide commit |
| 7. Cumulative drift over time | High (long-term) | ⚠️ Reduced — co-location helps, not eliminated |

---

## File Changes Summary

| File | Action | Description |
|------|--------|-------------|
| `~/.claude/skills/sync-video-plugin/SKILL.md` | Edit | Add `rsync` for `references/guides/` (Step 4) |
| `~/.claude/skills/video/references/guides/weekly-replay.md` | **New** | User guide for Weekly Replay template |
| `~/.claude/skills/video/references/guides/daily-highlight.md` | **New** | User guide for Daily Highlight template |
| `~/.claude/skills/video/references/guides/getting-started.md` | **New** | General onboarding guide |
| `src/components/video-templates/a47-internal-templates-types.ts` | Edit | Add `guideMarkdown?: string` to `DownloadableTemplate` |
| `scripts/fetch-manifest.ts` | Edit | Add guide fetch loop, `guideMarkdown` emit, `GETTING_STARTED_MARKDOWN` export |
| `src/lib/templates/manifest-data.ts` | Auto-generated | Includes `guideMarkdown` and `GETTING_STARTED_MARKDOWN` after fetch |
| `src/app/(marketing)/handbook/page.tsx` | **New** | Public catalog page (list of templates) |
| `src/app/(marketing)/handbook/[templateId]/page.tsx` | **New** | Individual guide page (renders markdown) |
| `src/app/(marketing)/handbook/getting-started/page.tsx` | **New** | Getting Started guide page |
| `src/components/handbook/GuideRenderer.tsx` | **New** | `react-markdown` wrapper with prose styles |
| `src/components/handbook/HandbookTemplateCard.tsx` | **New** | Template card on catalog page |
| `src/components/video-templates/InternalTemplateCard.tsx` | Edit | Add "View Guide" link |
| `package.json` | Edit (if needed) | Add `react-markdown` + `remark-gfm` if not already present |

---

## Implementation Order

0. **Update `/sync-video-plugin`** — add `rsync` line for `references/guides/` (one-time prerequisite)
1. **Create guide markdown files** in `~/.claude/skills/video/references/guides/` — content first, so you have something to test with
2. **Run `/sync-video-plugin`** to push guide files to plugin repo
3. **Phase 1**: Update `a47-internal-templates-types.ts` + `fetch-manifest.ts` — run verification command
4. **Phase 2**: Build handbook pages — catalog shell first, then `GuideRenderer`, then individual pages
5. **Phase 3**: Add "View Guide" link to `InternalTemplateCard`

---

## References & Research

- Brainstorm: `docs/brainstorms/2026-04-28-video-template-handbook-page-brainstorm.md`
- Existing handbook: `~/Documents/a47-10x-team/docs/VIDEO_EDITOR_ONBOARDING_HANDBOOK.md` (v4.0, content source)
- Onboarding session: `~/Documents/a47-10x-team/docs/meeting_2026-04-14_editor_onboarding_session.md` (user feedback)
- Manifest architecture: `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md`
- Schema drift gotcha: `docs/solutions/integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md`
- Marketing layout: `src/app/(marketing)/layout.tsx`
- Template types: `src/components/video-templates/a47-internal-templates-types.ts`
- Template card: `src/components/video-templates/InternalTemplateCard.tsx`
- Fetch script: `scripts/fetch-manifest.ts`
- Weekly Replay pipeline reference: `~/.claude/skills/video/references/templates/weekly-replay.md`
- Daily Highlight pipeline reference: `~/.claude/skills/video/references/templates/daily-highlight.md`
