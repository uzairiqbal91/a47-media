---
title: "feat: News Detail Page Improvements"
type: feat
status: completed
date: 2026-02-22
origin: docs/brainstorms/2026-02-22-news-detail-page-improvements-brainstorm.md
---

# feat: News Detail Page Improvements

## Overview

Targeted improvements to the article detail page (`/dashboard/articles/[id]`) to help users quickly decide whether to create content from an article. Five changes: better title sourcing, expandable news origin, concise AI extraction, a relevance signals strip, and sidebar deduplication.

## Problem Statement / Motivation

The detail page currently shows:
- Raw news headlines as titles (often cryptic wire-service style)
- Truncated `news_origin` with no way to see the full text
- AI-extracted content that can exceed 900 words (150-300 per section × 3 sections)
- Duplicate metadata in both the hero area and sidebar
- No quick-scan "decision point" — users must read deep into the page to judge relevance

The goal is: **give users enough context to decide in ~10 seconds whether this article is worth creating content from** (see brainstorm: `docs/brainstorms/2026-02-22-news-detail-page-improvements-brainstorm.md`).

## Proposed Solution

### Change 1: Title from `deep_research_article`

**Files**: `src/app/dashboard/articles/[id]/page.tsx`

Add a `parseResearchTitle()` helper function (server-side, in the page file):
1. If `deep_research_article` is null/empty → fall back to `article.title`
2. Strip leading blank lines and YAML front matter (`---...---` blocks) if present
3. Look for the first ATX heading (`# ...` or `## ...`) — extract the text after `#` symbols
4. If no heading found, take the first non-empty line
5. If the extracted text exceeds 120 characters, fall back to `article.title` (prevents paragraph-length titles)
6. Use parsed title in the hero `<h1>`, `ArticleImage alt`, and `ArticleDetailActions` share title

```typescript
// src/app/dashboard/articles/[id]/page.tsx
function parseResearchTitle(deepResearch: string | null, fallbackTitle: string): string {
  if (!deepResearch?.trim()) return fallbackTitle

  // Strip YAML front matter
  const stripped = deepResearch.replace(/^---[\s\S]*?---\s*/, '').trim()

  // Look for first markdown heading (# or ##)
  const headingMatch = stripped.match(/^#{1,2}\s+(.+)$/m)
  if (headingMatch) {
    const title = headingMatch[1].trim()
    return title.length <= 120 ? title : fallbackTitle
  }

  // Fall back to first non-empty line
  const firstLine = stripped.split('\n').map(l => l.trim()).find(l => l.length > 0)
  if (firstLine && firstLine.length <= 120) return firstLine

  return fallbackTitle
}
```

Usage at line ~92, alongside the other computed values:
```typescript
const displayTitle = parseResearchTitle(article.deep_research_article, article.title)
const cleanedOrigin = article.news_origin
  ? article.news_origin.replace(/\s+on\s+\d{4}-\d{2}-\d{2}.*$/i, '').trim() || 'A47 News Wire'
  : null
```

Then replace `article.title` with `displayTitle` in the hero h1 (lines 132-134, 162-163), the `ArticleImage` alt attribute (line 125), and when passed to `ArticleDetailActions`. Replace the two inline `news_origin` regex calls (lines 187, 272) with `cleanedOrigin`.

### Change 2: Expandable News Origin

**Files**: New client component `src/components/articles/ExpandableOrigin.tsx`, referenced from `page.tsx`

Since the detail page is a server component, create a small client component for the expandable toggle:

```typescript
// src/components/articles/ExpandableOrigin.tsx
'use client'

import { useState } from 'react'
import { Building2 } from 'lucide-react'

interface ExpandableOriginProps {
  origin: string
  maxLength?: number // default 50
}

export function ExpandableOrigin({ origin, maxLength = 50 }: ExpandableOriginProps) {
  const [expanded, setExpanded] = useState(false)
  const needsExpansion = origin.length > maxLength

  return (
    <span className="flex items-center gap-1.5 text-sm">
      <Building2 className="h-3.5 w-3.5 text-primary flex-shrink-0" />
      <span className="font-semibold text-foreground">
        {needsExpansion && !expanded
          ? origin.substring(0, maxLength) + '...'
          : origin}
      </span>
      {needsExpansion && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-primary text-xs font-medium hover:underline flex-shrink-0"
          aria-expanded={expanded}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </span>
  )
}
```

Key decisions:
- Character-count heuristic (50 chars) rather than CSS overflow detection — simpler and deterministic (see brainstorm)
- Always show sanitized origin (date suffix stripped) in both collapsed and expanded states
- "More" button hidden when origin is short enough
- Proper `aria-expanded` for accessibility

### Change 3: 500-Word Limit on AI Extraction

**Files**: `src/lib/ai/article-prompts.ts`

Update `ARTICLE_EXTRACTION_PROMPT` to enforce a global word limit. The 500 words applies to ALL sections combined (see brainstorm: "All AI sections combined"). Add per-section guidance to prevent lopsided output:

```typescript
export const ARTICLE_EXTRACTION_PROMPT = `You are a senior news analyst. Given a research article text, extract structured sections as a JSON object.

Return ONLY valid JSON with these fields:
{
  "publication": "the original publishing outlet name (extract from text, or 'Unknown' if not identifiable)",
  "background_context": "1-2 concise paragraphs of background and context (80-120 words)",
  "what_this_involves": "1-2 concise paragraphs on key developments and players (80-120 words)",
  "why_this_matters": "1-2 concise paragraphs on significance and implications (80-120 words)",
  "infobox_summary": ["4-6 key bullet point facts as strings (10-15 words each)"],
  "verified_sources": [{"name": "Source Name", "url": "https://..."}],
  "pull_quote": "One compelling, verbatim quote (1-2 sentences max)"
}

Rules:
- CRITICAL: Total word count across ALL fields must not exceed 500 words. Aim for roughly equal length across the three paragraph sections.
- Write in clear, professional journalistic prose — concise and information-dense
- For verified_sources, only include sources explicitly mentioned with URLs in the text. If no URLs are present, return an empty array.
- For pull_quote, choose a direct quote if available, otherwise use the most impactful sentence from the text
- For infobox_summary, extract concrete facts, figures, dates, and key takeaways
- Return ONLY the JSON object, no markdown formatting or code blocks`
```

Key changes from current prompt:
- Reduced per-section target from "150-300 words" to "80-120 words"
- Added global 500-word cap instruction
- Added "roughly equal length" guidance
- Added "concise and information-dense" quality instruction
- Reduced paragraph count from "2-3" to "1-2"

**Note**: Existing cached `article_detail_json` is unaffected. There is no re-extraction trigger — the API returns cached data when it exists (line 34 of extract route). This is acceptable per the brainstorm scope.

### Change 4: Relevance Signals Strip

**Files**: `src/app/dashboard/articles/[id]/page.tsx`

Replace the current meta row (lines 182-201) with a richer relevance signals strip. Layout: two rows — top for metadata badges, bottom for the "why this matters" hook.

```tsx
{/* Relevance Signals Strip — replaces meta row */}
<div className="space-y-3 mb-6">
  {/* Top row: badges + metadata */}
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-['Montserrat',sans-serif]">
    {trendingLabel && (
      <Badge
        variant="outline"
        className={
          trendingLabel === 'High'
            ? 'border-primary text-primary bg-primary/5'
            : trendingLabel === 'Medium'
            ? 'border-amber-500 text-amber-600 bg-amber-50'
            : 'border-border text-muted-foreground'
        }
      >
        <TrendingUp className="h-3 w-3 mr-1" />
        {trendingLabel}
      </Badge>
    )}
    {article.category && (
      <Badge variant="secondary" className="font-medium">
        {article.category}
      </Badge>
    )}
    {region && (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Globe className="h-3.5 w-3.5" />
        {region}
      </span>
    )}
    <span className="flex items-center gap-1 text-muted-foreground">
      <BookOpen className="h-3.5 w-3.5" />
      {readingTime} min read
    </span>
    <span className="flex items-center gap-1 text-muted-foreground">
      <Calendar className="h-3.5 w-3.5" />
      {displayDate}
    </span>
  </div>

  {/* Origin row with expandable toggle */}
  {cleanedOrigin && (
    <ExpandableOrigin origin={cleanedOrigin} />
  )}

  {/* Why this matters hook (only when cached data available) */}
  {whyThisMattersHook && (
    <p className="text-sm text-muted-foreground italic leading-relaxed line-clamp-2">
      {whyThisMattersHook}
    </p>
  )}
</div>
```

**"Why this matters" hook extraction** — extract first sentence server-side:

```typescript
function extractFirstSentence(text: string | null): string | null {
  if (!text) return null
  // Match sentence ending with . ! ? followed by space+uppercase or end-of-string
  const match = text.match(/^(.+?[.!?])(?:\s+[A-Z]|\s*$)/)
  if (match) return match[1].trim()
  // Fallback: no punctuation found — return first 150 chars
  return text.length > 150 ? text.substring(0, 150) + '...' : text
}
```

Usage:
```typescript
const whyThisMattersHook = article.article_detail_json
  ? extractFirstSentence(article.article_detail_json.why_this_matters)
  : null
```

Key decisions:
- Hook only shows when `article_detail_json` is already cached (server-rendered, no reactive update). Most articles will have it. For uncached articles, the hook is simply absent — the full section appears below after client-side extraction.
- `line-clamp-2` ensures the hook never exceeds 2 visual lines regardless of sentence length.
- Date is kept in the signals strip (unlike the initial brainstorm omission — SpecFlow analysis flagged this as a UX gap since removing date entirely would prevent users from seeing publication date).

### Change 5: Sidebar Deduplication

**Files**: `src/app/dashboard/articles/[id]/page.tsx`

Remove from the sidebar metadata card (lines 237-315):
- **Category** row (lines 278-284) — shown in signals strip
- **Region** row (lines 286-295) — shown in signals strip
- **Published date** row (lines 297-304) — shown in signals strip

Keep in sidebar:
- `ArticleDetailActions` (Share + Save)
- Trending velocity badge (intentional duplication — sidebar is persistent reference, strip is quick-scan)
- Origin (brief, from sidebar's existing truncated display)
- Reading Time
- Original Source card (unchanged)

## Technical Considerations

- **Server/client boundary**: The page remains a server component. Only `ExpandableOrigin` is a new client component (tiny, no data fetching). This is consistent with the existing pattern where `ArticleDetailClient` is the main client island.
- **No re-extraction mechanism**: Old cached `article_detail_json` will not benefit from the shorter prompt. This is explicitly out of scope per the brainstorm. If needed later, a one-time migration script can null out the column to force re-extraction.
- **Prompt change is non-breaking**: The JSON schema is identical. Only the content length changes. The extract API route's validation logic (lines 70-87) does not check word count.

## Acceptance Criteria

- [x] Title derived from first heading/line of `deep_research_article`, with fallback to `title` column
- [x] Title capped at 120 chars — longer extractions fall back to `title`
- [x] News origin expandable with "More"/"Less" toggle when text > 50 chars
- [x] "More" toggle hidden for short origins (e.g., "Reuters")
- [x] `ARTICLE_EXTRACTION_PROMPT` updated with 500-word global limit and per-section guidance
- [x] Relevance signals strip replaces meta row: trending badge, category pill, region, reading time, date, expandable origin, "why this matters" hook
- [x] "Why this matters" hook shows first sentence of `why_this_matters` (only when cached)
- [x] Hook clamped to 2 visual lines max
- [x] Sidebar: category, region, date rows removed
- [x] Sidebar: CTA, trending, origin, reading time, source link, share/save retained
- [x] No visual regressions on hero with/without image
- [x] Expandable origin has `aria-expanded` attribute

## Implementation Order

1. **Change 3** — Prompt update (`article-prompts.ts`) — standalone, no UI dependencies
2. **Change 5** — Sidebar deduplication (`page.tsx`) — pure subtraction, low risk
3. **Change 1** — Title parsing (`page.tsx`) — server-side only, add `parseResearchTitle()` helper
4. **Change 2** — Expandable origin (`ExpandableOrigin.tsx`) — new client component
5. **Change 4** — Relevance signals strip (`page.tsx`) — depends on changes 1-3, integrates `ExpandableOrigin`

## Files to Modify

| File | Change |
|------|--------|
| `src/lib/ai/article-prompts.ts` | Update prompt with 500-word limit (Change 3) |
| `src/app/dashboard/articles/[id]/page.tsx` | Add `parseResearchTitle()`, `extractFirstSentence()`, replace meta row with signals strip, deduplicate sidebar (Changes 1, 4, 5) |
| `src/components/articles/ExpandableOrigin.tsx` | **New file** — client component for expandable origin toggle (Change 2) |

## Sources & References

- **Origin brainstorm:** [docs/brainstorms/2026-02-22-news-detail-page-improvements-brainstorm.md](docs/brainstorms/2026-02-22-news-detail-page-improvements-brainstorm.md) — Key decisions: title from first heading (free/deterministic), 500-word limit via prompt (not frontend truncation), signals strip replaces meta row, sidebar deduplication
- Current page: `src/app/dashboard/articles/[id]/page.tsx:1-339`
- AI extraction client: `src/components/articles/ArticleDetailClient.tsx:1-233`
- Current prompt: `src/lib/ai/article-prompts.ts:1-20`
- Expandable pattern reference: `src/components/wizard/SearchResultCard.tsx` (isExpanded toggle)
- Existing codebase convention: small client component islands inside server pages (e.g., `ArticleDetailClient`, `ArticleDetailActions`)
