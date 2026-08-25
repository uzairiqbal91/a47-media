---
title: "Weekly-Replay Template Config Had Wrong Command Format — Multi-URL Input Mode Missing"
slug: "weekly-replay-template-config-wrong-command-format"
date: "2026-04-20"
category: "logic-errors"
tags:
  - video-command-builder
  - weekly-replay
  - internal-templates
  - a47-internal-templates
  - VideoCommandBuilder
  - SKILL.md
  - command-format
  - multi-url
symptoms:
  - "Generated command reads '/video weekly-replay \"url\"' — command does not exist"
  - "Only one article URL input shown even though weekly-replay needs 2–4 stories"
  - "Running the generated command fails: slash command '/video weekly-replay' not found"
  - "User gets single-story video instead of a recap of multiple articles"
component: "src/components/video-templates/a47-internal-templates.ts + src/components/video-templates/VideoCommandBuilder.tsx"
---

## Problem

The Weekly Replay internal template config had the wrong base command and no multi-URL support. `VideoCommandBuilder` rendered a single article URL input and generated:

```
/video weekly-replay "https://example.com/article"
```

The correct format per `~/.claude/skills/video/SKILL.md` is:

```
/video news-presenter "url1" "url2" "url3" "url4" --format weekly-replay
```

with **2–4 article URLs** (minimum 2, maximum 4).

## Root Cause

`a47-internal-templates.ts` had:

```ts
{
  id: 'weekly-replay',
  command: '/video weekly-replay',     // ❌ this slash command does not exist
  commandTrailingFlags: [],             // ❌ --format weekly-replay flag missing
  // no minUrls / maxUrls fields        ❌ defaults to single-URL mode
}
```

`VideoCommandBuilder` had no concept of multi-URL input. It always rendered one `<Input>` and placed one URL after the base command. There was no mechanism to enforce a minimum number of articles or render additional URL rows.

The SKILL.md source of truth (line ~3015) specifies:
```
/video news-presenter "url1" "url2" "url3" "url4" --format weekly-replay [--broll ai|youtube]
/video news-presenter "url1" "url2" "url3" --format weekly-replay    # 3 stories
/video news-presenter "url1" "url2" --format weekly-replay            # 2 stories (minimum)
```

If fewer than 2 URLs are provided, SKILL.md says to prompt: "Weekly Replay needs at least 2 articles."

## Fix

**Step 1 — Correct `a47-internal-templates.ts`:**

```ts
// BEFORE
{
  id: 'weekly-replay',
  command: '/video weekly-replay',
  commandTrailingFlags: [],
}

// AFTER
{
  id: 'weekly-replay',
  command: '/video news-presenter',
  commandTrailingFlags: ['--format weekly-replay'],
  minUrls: 2,
  maxUrls: 4,
}
```

Also add `minUrls?` and `maxUrls?` fields to the `DownloadableTemplate` interface:

```ts
export interface DownloadableTemplate {
  // ...existing fields...
  minUrls?: number   // default 1 — minimum article URLs required
  maxUrls?: number   // default 1 — when > 1, shows multi-URL input rows
}
```

**Step 2 — Add multi-URL mode to `VideoCommandBuilder`:**

```tsx
// Props
interface VideoCommandBuilderProps {
  minUrls?: number   // default 1
  maxUrls?: number   // default 1
}

// Derived flags
const isMultiUrl = maxUrls > 1

// State
const [articleUrls, setArticleUrls] = useState<string[]>(['', ''])

// canGenerate gate
const validUrls = isMultiUrl
  ? articleUrls.map(u => u.trim()).filter(Boolean)
  : []
const canGenerate = isMultiUrl
  ? validUrls.length >= minUrls
  : Boolean(articleUrl.trim())

// Command assembly (multi-URL path)
if (isMultiUrl) {
  for (const u of validUrls) {
    parts.push(`"${u.replace(/[\\"`$]/g, c => '\\' + c)}"`)
  }
}
```

UI renders dynamic URL rows with Add story / Remove buttons when `isMultiUrl` is true. "Add story" is disabled when `articleUrls.length >= maxUrls`. Remove is disabled when `articleUrls.length <= minUrls`.

**Resulting command (2-story example):**

```
/video news-presenter \
  "https://example.com/story-1" \
  "https://example.com/story-2" \
  --format weekly-replay
```

**Step 3 — Pass props from `InternalTemplateSubSection`:**

```tsx
<VideoCommandBuilder
  userId={userId}
  baseCommand={template.command}
  trailingFlags={template.commandTrailingFlags}
  minUrls={template.minUrls}
  maxUrls={template.maxUrls}
/>
```

## Prevention

### When adding a new internal template:

1. Read the relevant SKILL.md section for that template **before** writing the config
2. Check: does this template take 1 URL or multiple? Is the base command `/video news-presenter` with a `--format` flag, or a standalone slash command?
3. Add `minUrls` / `maxUrls` if the template requires multiple inputs
4. Do a manual end-to-end test: trigger the command builder, copy the output, and verify it matches SKILL.md exactly

### Gotchas:

- **`/video news-presenter` is the universal base command** — most templates use `--format <name>` as a flag, not a separate slash command. Check SKILL.md before assuming a new slash command exists.
- **SKILL.md is the authority** — the frontend config (`a47-internal-templates.ts`) is a consumer of the skill spec. If they diverge, the spec wins.
- **TypeScript won't catch SKILL.md mismatches** — there is no compile-time link between the config file and the markdown spec. Treat SKILL.md review as a mandatory step when adding or changing templates.

## Related

- `~/.claude/skills/video/SKILL.md` — lines ~3008–3020 (weekly-replay spec)
- `src/components/video-templates/a47-internal-templates.ts` — template config
- `src/components/video-templates/VideoCommandBuilder.tsx` — multi-URL input mode
- `src/components/video-templates/InternalTemplateSubSection.tsx` — passes minUrls/maxUrls
- CLAUDE.md → "A47 Internal Downloadable Templates" → Weekly Replay command format
