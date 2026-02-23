---
title: "News Article Detail Page — Relevance Signals & Concise Extraction"
date: "2026-02-23"
category: "architecture-decisions"
module: "Article Detail Page"
severity: "medium"
tags:
  - "article-detail"
  - "relevance-signals"
  - "ai-extraction"
  - "progressive-disclosure"
  - "client-island-pattern"
related_files:
  - "src/app/dashboard/articles/[id]/page.tsx"
  - "src/lib/ai/article-prompts.ts"
  - "src/components/articles/ExpandableOrigin.tsx"
  - "src/components/articles/ArticleDetailClient.tsx"
---

# News Article Detail Page — Relevance Signals & Concise Extraction

## Problem

Users lacked a quick decision point on the article detail page. The page required reading deep into AI-extracted content to judge whether an article was worth creating content from. Specific issues:

1. **Title**: Raw `title` column displayed wire-service-style headlines, while `deep_research_article` had richer AI-synthesized headings that were never surfaced
2. **News origin**: Truncated via CSS `truncate` class with no way to see the full text
3. **Verbose extraction**: `ARTICLE_EXTRACTION_PROMPT` specified 150-300 words per section (3 sections = 450-900 words total), far more than needed
4. **Duplicate metadata**: Category, region, and date appeared in both the meta row and sidebar
5. **No scan point**: No "signals strip" — users had to read the whole page to assess relevance

## Solution

Five targeted changes to the detail page (`/dashboard/articles/[id]`):

### 1. Title Parsing from `deep_research_article`

Added `parseResearchTitle()` helper that extracts the first markdown heading (`#` or `##`) from the deep research article, with fallback to `title` column:

```typescript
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

**Key decision**: 120-char cap prevents paragraph-length titles from breaking the hero layout. Falls back to raw `title` when deep research is unavailable or the extracted text is too long.

### 2. Expandable News Origin (Client Island)

Created `ExpandableOrigin` — a small client component for expand/collapse toggling inside the server-rendered page:

```typescript
// src/components/articles/ExpandableOrigin.tsx
'use client'

export function ExpandableOrigin({ origin, maxLength = 50 }: ExpandableOriginProps) {
  const [expanded, setExpanded] = useState(false)
  const needsExpansion = origin.length > maxLength

  return (
    <span className="flex items-center gap-1.5 text-sm">
      <Building2 className="h-3.5 w-3.5 text-primary flex-shrink-0" />
      <span className="font-semibold text-foreground">
        {needsExpansion && !expanded ? origin.substring(0, maxLength) + '...' : origin}
      </span>
      {needsExpansion && (
        <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
          className="text-primary text-xs font-medium hover:underline flex-shrink-0">
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </span>
  )
}
```

**Key decision**: Character-count heuristic (50 chars) instead of CSS overflow detection. Simpler, deterministic, no ResizeObserver needed. Most source names ("Reuters", "BBC News") fit under 50; longer strings get the toggle.

### 3. 500-Word AI Extraction Limit

Updated `ARTICLE_EXTRACTION_PROMPT` with explicit constraints:

- Global limit: 500 words across ALL fields
- Per-section: 80-120 words (down from 150-300)
- Paragraph count: 1-2 (down from 2-3)
- Added "concise and information-dense" instruction
- Added "roughly equal length across sections" guidance

**Key decision**: Enforce at prompt level, not frontend truncation. Produces naturally concise content rather than awkward mid-paragraph cuts. Existing cached `article_detail_json` is unaffected — no re-extraction trigger exists.

### 4. Relevance Signals Strip

Replaced the plain meta row (`origin | reading time | date`) with a richer signals strip:

- **Top row**: Trending velocity badge, category pill, region, reading time, date
- **Origin row**: Expandable `ExpandableOrigin` component
- **Hook row**: First sentence of `why_this_matters` from cached `article_detail_json`

Added `extractFirstSentence()` with regex matching + 150-char fallback for cases without terminal punctuation:

```typescript
function extractFirstSentence(text: string | null | undefined): string | null {
  if (!text) return null
  const match = text.match(/^(.+?[.!?])(?:\s+[A-Z]|\s*$)/)
  if (match) return match[1].trim()
  return text.length > 150 ? text.substring(0, 150) + '...' : text
}
```

**Key decision**: Hook only shows when `article_detail_json` is already cached (server-rendered, no reactive update). For uncached articles, the hook is simply absent. The `line-clamp-2` class caps it at 2 visual lines.

### 5. Sidebar Deduplication

Removed from sidebar metadata card:
- Category row (now in signals strip)
- Region row (now in signals strip)
- Published date row (now in signals strip)

Kept: CTA, trending velocity (intentional duplication — sidebar is persistent reference), origin, reading time, source link, share/save actions.

Also extracted `cleanedOrigin` variable once at top of component instead of inline regex in multiple JSX nodes.

## Root Cause

The page was designed as a linear reading experience (hero → summary → full content → sidebar) rather than a decision-making interface. No early signal existed to help users assess relevance without reading deeply. The AI extraction prompt was tuned for thoroughness over scannability.

## Prevention Strategies

### Computed Fields Over Raw Columns
When a richer computed version of a field exists (e.g., `deep_research_article` heading vs. raw `title`), prefer the computed version with a fallback. Establish field hierarchy in the codebase:
- Tier 1: AI-enriched/computed fields
- Tier 2: Raw DB columns (fallback only)

### AI Prompt Word Limits
Every AI prompt should declare explicit word limits. Without them, models default to verbosity. Include per-section targets to prevent lopsided output.

### DRY Metadata Display
Compute display fields once in the server component, pass to all consumers. Never compute the same derived value inline in multiple JSX nodes (e.g., the origin regex was duplicated twice before this fix).

### Progressive Disclosure
Always provide a "signals strip" or decision point above detailed content. Structure: quick-scan badges (2 seconds) → expandable context → full detail below the fold.

### Client Island for Truncated Text
Never use CSS `truncate` without an interaction affordance. If text is cut off, provide a "More" toggle via a small client component. The `ExpandableOrigin` pattern (useState + character heuristic) is reusable for any truncated field.

## Related Documentation

- [Wizard Right Panel Context Redesign](../architecture-decisions/wizard-right-panel-context-redesign.md) — Establishes the callback pattern for cross-panel communication and AnimatePresence, component decomposition strategy
- [Lens Detail Two-Panel Editor Redesign](../ui-bugs/lens-detail-two-panel-editor-redesign.md) — 60/40 two-panel layout, server/client split pattern, card-level actions
- [House Lens Creation UX](../ui-bugs/house-lens-creation-ux-interactive-feedback.md) — Isomorphic utilities, debounced extraction, progressive disclosure patterns
