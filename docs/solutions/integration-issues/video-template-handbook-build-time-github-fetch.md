---
title: "Video Template Handbook — Auth-Gated Page with Build-Time GitHub Doc Fetch"
problem_type: feature
component: handbook
severity: low
symptoms:
  - "No centralised, auth-gated reference for video template usage and onboarding"
  - "Per-template guide pages abandoned due to maintenance overhead"
  - "Handbook docs previously inaccessible inside dashboard"
tags:
  - handbook
  - documentation
  - markdown
  - github-api
  - prebuild
  - fetch-manifest
  - server-component
  - tailwind
  - auth-gated
  - next-js
  - video-templates
related_files:
  - src/app/dashboard/handbook/page.tsx
  - src/components/handbook/GuideRenderer.tsx
  - src/lib/templates/manifest-data.ts
  - scripts/fetch-manifest.ts
  - src/app/dashboard/templates/page.tsx
date: "2026-04-29"
status: resolved
---

# Video Template Handbook — Auth-Gated Page with Build-Time GitHub Doc Fetch

## Overview

A handbook page at `/dashboard/handbook` renders two full markdown docs pulled from a private GitHub repo at build time. Auth-gated via the dashboard middleware. Client-side search filters by `##` section. No CMS, no database, no runtime API calls.

**Related doc:** `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md` — covers the broader manifest fetch architecture this builds on.

---

## Architecture

| Layer | What |
|-------|------|
| Source of truth | `S-W-Leong/a47-10x-team-plugins` — `docs/VIDEO_SKILL_USAGE_GUIDE.md` + `docs/VIDEO_EDITOR_ONBOARDING_HANDBOOK.md` |
| Fetch | `scripts/fetch-manifest.ts` prebuild script — GitHub Contents API with PAT |
| Storage | Written as string exports in `src/lib/templates/manifest-data.ts` |
| Auth | Dashboard layout (`src/app/dashboard/layout.tsx`) + middleware redirect |
| Render | `GuideRenderer` server component — Tailwind arbitrary variants |
| Search | Client-side section filter on `##` headings |

---

## Solution

### 1. Fetching Docs from GitHub API at Build Time

Added `fetchDoc()` helper to `scripts/fetch-manifest.ts`:

```typescript
const docUrl = (filename: string) =>
  `https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/docs/${filename}?ref=master`

async function fetchDoc(filename: string): Promise<string | null> {
  try {
    const res = await fetch(docUrl(filename), {
      headers: { ...headers, Accept: 'application/vnd.github.v3+json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return null
    const data = await res.json()
    // GitHub API returns base64-encoded content — always decode
    return Buffer.from(data.content, 'base64').toString('utf-8')
  } catch {
    return null
  }
}

const [usageGuideMarkdown, onboardingHandbookMarkdown] = await Promise.all([
  fetchDoc('VIDEO_SKILL_USAGE_GUIDE.md'),
  fetchDoc('VIDEO_EDITOR_ONBOARDING_HANDBOOK.md'),
])
```

Exported from `manifest-data.ts`:
```typescript
export const USAGE_GUIDE_MARKDOWN: string | null = "..."
export const ONBOARDING_HANDBOOK_MARKDOWN: string | null = "..."
```

If fetch fails, the build uses the last committed snapshot of `manifest-data.ts` as a fallback (same pattern as manifest fetch).

### 2. Auth-Gating via Route Group

Dashboard routes are protected by middleware (`src/middleware.ts`) — any page under `src/app/dashboard/` redirects unauthenticated users to `/auth/login` automatically.

- **Wrong:** `src/app/(marketing)/handbook/page.tsx` — public, no auth
- **Correct:** `src/app/dashboard/handbook/page.tsx` — protected automatically

**Remove `generateStaticParams`** when moving pages from marketing to dashboard. Dashboard pages are dynamically rendered per-request. `generateStaticParams` runs at build time without a user session and is incompatible with auth-gated routes.

### 3. GuideRenderer Without `@tailwindcss/typography`

`@tailwindcss/typography` is not installed in this project. `prose-*` classes silently do nothing. Use Tailwind arbitrary child-element variants instead:

```tsx
// src/components/handbook/GuideRenderer.tsx
// NO 'use client' — server component is correct, no interactivity needed

export function GuideRenderer({ markdown }: { markdown: string }) {
  const content = markdown
    .replace(/^---[\s\S]*?---\n*/, '')  // strip YAML frontmatter
    .replace(/^#\s+.+\n*/, '')          // strip leading H1 (page has its own heading)

  return (
    <div className="
      [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:border-b [&_h2]:border-border [&_h2]:pb-1
      [&_h3]:text-base [&_h3]:font-medium [&_h3]:text-foreground [&_h3]:mt-5 [&_h3]:mb-2
      [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-muted-foreground [&_p]:mb-4
      [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-4
      [&_li]:text-sm [&_li]:text-muted-foreground
      [&_strong]:text-foreground [&_strong]:font-semibold
      [&_table]:w-full [&_table]:text-sm [&_table]:mb-6 [&_table]:border-collapse
      [&_th]:text-left [&_th]:font-semibold [&_th]:py-2.5 [&_th]:px-4 [&_th]:border [&_th]:border-border
      [&_td]:py-2.5 [&_td]:px-4 [&_td]:border [&_td]:border-border [&_td]:text-muted-foreground
      [&_code]:text-xs [&_code]:bg-muted [&_code]:rounded [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono
      [&_pre]:bg-muted [&_pre]:rounded-lg [&_pre]:p-4 [&_pre]:mb-4 [&_pre]:overflow-x-auto
    ">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  )
}
```

### 4. Client-Side Section Search

Splits markdown on `##` headings, filters matching sections, rejoins:

```typescript
function filterMarkdown(markdown: string, query: string): string {
  if (!query.trim()) return markdown
  const q = query.toLowerCase()
  const sections = markdown.split(/(?=^## )/m)  // lookahead keeps ## at section start
  const matched = sections.filter((s) => s.toLowerCase().includes(q))
  return matched.length ? matched.join('\n') : ''
}
```

Suggestion pills are hardcoded to common terms (`'Daily Highlight'`, `'B-Roll'`, `'cost'`, `'script review'`, etc.). Click toggles query; active pill highlighted in primary colour.

### 5. Entry Point (Video Templates Tab Only)

Link added inside `TabsContent value="video-templates"` in `src/app/dashboard/templates/page.tsx` so it only appears on that tab:

```tsx
import { BookOpen } from 'lucide-react'

// Inside <TabsContent value="video-templates">
<div className="flex items-center justify-end">
  <Link
    href="/dashboard/handbook"
    className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
  >
    <BookOpen className="w-4 h-4" />
    Template Handbook
  </Link>
</div>
```

---

## Gotchas & Prevention

### `prose-*` classes silently no-op without the typography plugin
Check `tailwind.config.ts` plugins array AND `package.json` before using `prose-*`. If the plugin isn't installed, use `[&_h2]:...` arbitrary variants. Add a comment next to any `prose` usage: `{/* requires @tailwindcss/typography */}`.

### Stale `.next` cache after moving route files
Moving files between route groups leaves compiled artefacts at the old path. TypeScript shows phantom errors pointing at deleted files. Fix: `rm -rf .next` before next `npm run dev`. Treat any TS error pointing at a line that looks correct as a signal to nuke the cache first.

### `generateStaticParams` incompatible with dashboard routes
This export runs at build time without a session. Remove it when moving any page from `(marketing)` into `dashboard`. Grep `src/app/dashboard` for `generateStaticParams` as a pre-deploy check.

### GitHub API returns base64-encoded content
`data.content` from the Contents API is base64 with embedded newlines — always decode with `Buffer.from(data.content, 'base64').toString('utf-8')`. Alternative: use `Accept: application/vnd.github.v3.raw` to get plain text directly.

### Internal links break silently on route moves
Before moving a route, run `grep -r '"/handbook"' src/` (or the old path). Check `href`, `router.push`, `redirect()`, `Link`, breadcrumbs. Next.js does not warn about broken `href` values at build time.

### Renamed exports break consumers at runtime
When replacing an export name (e.g. `GETTING_STARTED_MARKDOWN` → `USAGE_GUIDE_MARKDOWN`), grep all consumers first. TypeScript named exports will surface the breakage immediately — avoid barrel `export *` re-exports which obscure stale import sites.

---

## Update Workflow

When SW updates either doc in the plugin repo:

```bash
GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts
# Verify manifest-data.ts has new content, then commit + PR
```

No code changes needed — just re-run the prebuild script. The next `npm run build` on Vercel also fetches fresh docs automatically (GITHUB_TOKEN set as Vercel env var).

---

## Related Docs

- `docs/solutions/integration-issues/template-manifest-sync-consolidation-prebuild-pipeline.md` — manifest fetch architecture
- `docs/solutions/integration-issues/manifest-template-preview-video-multi-system-integration.md` — adding previews to manifest
- `docs/reference/github-token-setup-for-manifest-fetch.md` — PAT setup for Vercel
