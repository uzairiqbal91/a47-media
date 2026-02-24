# News Detail Page Improvements

**Date**: 2026-02-22
**Status**: Brainstorm
**Goal**: Give users enough context to quickly decide whether to create content from an article

---

## What We're Building

Targeted improvements to the news article detail page (`/dashboard/articles/[id]`) focusing on better title sourcing, expandable news origin, concise content, and a streamlined layout with relevance signals.

### Changes

**1. Title from deep_research_article**
- Parse the first markdown heading (`# ...`) or first line from the `deep_research_article` column
- Fall back to the existing `title` column if `deep_research_article` is empty/null
- This gives a more descriptive, research-quality title vs. the raw news headline

**2. Expandable news origin**
- Currently `news_origin` truncates via CSS in the meta row, cutting off mid-text
- Add a "More" toggle button that expands to show the full origin text
- Collapse back on second click
- Keep it inline within the relevance signals strip (see #4)

**3. 500-word limit on AI-extracted content**
- Update `ARTICLE_EXTRACTION_PROMPT` in `/src/lib/ai/article-prompts.ts` to instruct AI to keep total output across ALL sections under 500 words
- Sections affected: Background & Context, What This Involves, Pull Quote, Why This Matters, Key Facts
- Existing cached `article_detail_json` will remain unchanged; new extractions will respect the limit
- No frontend truncation needed — enforce at the prompt level

**4. Relevance signals strip (replaces current meta row)**
- Replace the current meta row (origin | reading time | date) with a richer relevance signals strip
- Contents: trending velocity badge, category pill, region, reading time, and a 1-line "why this matters" hook
- The "why this matters" hook can come from the `article_detail_json.why_this_matters` field (first sentence)
- News origin moves here too, with expandable behavior
- Positioned between summary and AI-extracted sections

**5. Sidebar deduplication**
- Remove info already displayed in the hero area: category, region, date
- Sidebar retains: Create Content CTA, trending velocity, origin (brief), reading time, source link, share/save actions
- Reduces visual noise and redundancy

---

## Why This Approach

- **Parse title from markdown**: Zero AI cost, instant, deterministic. The deep research article's first heading is already a well-crafted title since it was produced by the research AI
- **Prompt-level word limit**: Produces naturally concise content rather than awkward frontend truncation. New articles get better content; existing articles can be re-extracted over time
- **Relevance signals strip**: Gives users a 3-second scan point to decide if the article is worth reading further — directly serves the goal of "enough context to decide"
- **Sidebar deduplication**: Cleaner layout, less cognitive load, keeps the sidebar focused on actions (create, share, save, visit source)

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Title source | First heading/line from `deep_research_article` | Free, deterministic, already high-quality text |
| Word limit enforcement | AI prompt update | Cleaner output vs. frontend truncation |
| Word limit scope | All AI sections combined (500 words) | Keeps the whole detail page scannable |
| Relevance signals placement | Replaces current meta row | One consolidated info strip, no duplicate rows |
| Sidebar approach | Keep sidebar, remove duplicates | Sidebar is useful for actions; just remove redundant metadata |
| Expandable news origin | Inline "More" toggle in relevance strip | Simple, no modal or accordion overhead |

---

## Scope

### In Scope
- Title parsing logic (with fallback)
- Expandable news origin component
- `ARTICLE_EXTRACTION_PROMPT` update (500-word instruction)
- Relevance signals strip replacing meta row
- Sidebar metadata deduplication

### Out of Scope
- Re-extracting all existing `article_detail_json` entries (they'll update naturally on next extraction)
- Mobile-specific layout changes
- `ArticleTabs` component (exists but unused — leave as-is)
- Source credibility indicators (`sonar_vs_grok` — deferred)
- Collapsible accordion sections for AI content (not selected)

---

## Open Questions

None — all key decisions resolved during brainstorm.
