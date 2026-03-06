---
title: "News table schema audit and redundancy analysis"
date: "2026-03-06"
category: "database-issues"
tags:
  - supabase
  - news-table
  - legacy-columns
  - schema-cleanup
  - n8n-pipeline
  - type-mismatches
severity: "low"
component: "public.news table / src/types/database.ts"
symptom: "29-column news table with 5 legacy unused columns, type mismatches between DB schema and TypeScript interfaces, no documentation on column purposes or pipeline stages"
root_cause: "Organic schema growth from n8n pipeline iterations without periodic cleanup; original columns replaced by newer AI generation steps; bigint id superseded by UUID news_id; string data stored in jsonb columns; display-format inconsistencies"
status: "documented"
---

# News Table Schema Audit

## Problem Statement

The `news` table in Supabase had 29 columns with no documentation on what each column does, where data originates, which features consume them, or which columns are redundant. This created:

- Uncertainty about which columns to use when building new features
- Legacy columns accumulating without cleanup (5 identified)
- Type mismatches between TypeScript interfaces and actual database schema
- No clarity on which n8n pipeline stage populates which columns

## Investigation Approach

1. **Schema introspection**: Queried `information_schema.columns` to get all 29 column definitions with types, defaults, and nullability.
2. **Sample data analysis**: `SELECT * FROM news LIMIT 2` to understand actual data formats (e.g., `sources` stores plain strings despite `jsonb` type).
3. **Full codebase search**: Explored 20+ files across server components, client components, lib functions, and API routes that SELECT from `news`.
4. **Write-path confirmation**: Confirmed zero INSERT/UPDATE operations in the main codebase. All writes happen via the n8n pipeline (editorial) and `/api/search/process` + `/api/search/topic` routes (user articles).
5. **User clarification**: Asked about pipeline stages, user article insertion flows, and legacy column origins.

## Solution

Created `docs/NEWS-TABLE.md` with comprehensive documentation:

- **Full column reference** (29 columns) with types, defaults, descriptions, and data format examples from real data
- **Pipeline stage mapping** showing which n8n stage populates which columns (7 stages: scrape -> summarize -> deep research -> Sonar verify -> Grok verify -> differential audit -> editorial approval)
- **Usage matrix** mapping 14+ files to the specific columns they read
- **Redundancy analysis** categorizing columns as Essential (11), Supporting (12), or Legacy (5)
- **Type definition documentation** noting mismatches between TypeScript interfaces and actual DB data
- **3 consolidation opportunities** identified

## Key Findings

### Legacy Columns (Safe to Remove)

| Column | Why It's Legacy |
|--------|----------------|
| `id` (bigint) | Sequential ID from pipeline. `news_id` (UUID) is the actual PK. Zero app references. |
| `explainer` | Replaced by `deep_research_article`. Zero app references. |
| `context` | NULL in all rows. Zero app references. |
| `signal` | NULL in all rows. Zero app references. |
| `podcast_text` | NULL in all rows. Podcast system uses `deep_research_article` directly. |

### Type Mismatches

| Issue | DB Reality | TypeScript Expectation |
|-------|-----------|----------------------|
| `sources` | `jsonb` column storing plain URL strings | `any[]` (expects array) |
| `trending_velocity` | Capitalized with evidence: `"High [Rapid post-WGS...]"` | `'high' \| 'medium' \| 'low'` (lowercase enum) |
| `Geo region` | Column name with space (requires double-quoting) | `geo_region` (no space, snake_case) |

### Most Valuable Column

`deep_research_article` is the most consumed column after `news_id` and `title`. It's the full-length AI-researched article (1,000-3,000+ words in markdown) that feeds into: content generation, automation pipelines, podcast article selection, video storyboards, and angle generation.

### Consolidation Opportunities

1. **`blurb` vs `summary`**: Similar purpose. Could truncate `summary` instead of storing separate `blurb`.
2. **Verification columns**: `sonar_pro_check` + `grok_check` + `sonar_vs_grok` could merge into single `verification_json` JSONB column.
3. **`specific_time` vs `date`**: Text ISO timestamp duplicates the `timestamptz` `date` column with more precision. Use `date` with full precision instead.

## Prevention Strategies

### Keep Documentation in Sync

- **Migration-triggered updates**: Every migration altering the `news` table must include a comment block documenting the column's purpose, pipeline stage, and expected data shape. CI check can enforce this.
- **Quarterly schema audit**: Compare `information_schema.columns` against `docs/NEWS-TABLE.md`. File issues for any drift.

### Best Practices for New Columns

Before adding a column, document in the PR:
1. What pipeline stage populates it?
2. What reads it? (name the specific file/component)
3. What is the exact data shape? (not just `jsonb` -- what's inside?)
4. Does an existing column already serve this purpose?

Naming conventions:
- `snake_case` only (no spaces like `"Geo region"`)
- Boolean columns: `is_` or `has_` prefix
- Timestamps: `_at` suffix
- URLs: `_url` or `_urls` suffix

### Type Safety

- Run `supabase gen types typescript` in CI to catch drift between DB schema and TypeScript types
- Use Zod schemas at API boundaries to validate actual data shapes (catches "jsonb stores strings" bugs)
- Maintain a single `src/types/news.ts` that re-exports generated types with application-level refinements

### Schema Change Checklist

```
- [ ] Checked column reference doc -- no existing column serves this purpose
- [ ] Column name follows snake_case naming conventions
- [ ] Data type is the narrowest correct type
- [ ] Nullability and default value documented with rationale
- [ ] At least one consuming feature identified
- [ ] NEWS-TABLE.md updated with new column
- [ ] TypeScript types updated to match
```

## Related Documentation

- **Primary reference**: [`docs/NEWS-TABLE.md`](../../NEWS-TABLE.md) -- full column reference, pipeline stages, usage matrix, redundancy analysis
- **Architecture**: [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) -- contains news table schema diagram and content generation flow
- **Type definitions**: `src/types/database.ts` (NewsArticle interface), `src/types/wizard.ts` (WizardArticle interface)
- **CLAUDE.md**: Database gotchas section (privacy filters, publisher_id querying)
- **Related solution**: [`docs/solutions/architecture-decisions/news-article-detail-page-ui-improvements.md`](../architecture-decisions/news-article-detail-page-ui-improvements.md) -- UI patterns for displaying news table data
- **Brainstorm**: `docs/brainstorms/2026-03-06-news-table-insertion-flow-brainstorm.md` -- analysis of article insertion paths
