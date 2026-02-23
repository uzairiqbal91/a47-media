# AI-Powered Article Scoring for Automations

**Date**: 2026-02-23
**Status**: Brainstorm
**Area**: Automation Pipeline — Article Selection

---

## What We're Building

Replace the current keyword-based article matching in automations with two improvements:

1. **Natural language topic input** — Instead of adding discrete keyword chips, users type a free-text description of what stories they want (e.g., "US-China trade policy and how tariffs affect Southeast Asian supply chains"). More expressive, captures nuance, simpler UI.

2. **AI-powered relevance scoring** — Instead of substring matching, send candidate articles + the user's topic description + House Lens context to Claude for semantic scoring. This solves the gap where "Trump tariffs" wouldn't match "White House trade levies on Chinese imports."

Category chips remain as an optional hard DB-level pre-filter alongside the natural language input.

## Why This Approach

- **Natural language > keywords**. Users shouldn't have to decompose their intent into discrete terms. "Articles about AI regulation in the EU" is clearer and more powerful than `["AI", "regulation", "EU"]`.
- **Full replacement** of substring matching. One code path, consistently smart. No fallback complexity.
- **Keywords + House Lens** context sent to the AI. The lens's topics, audience, and editorial perspective help distinguish genuinely relevant articles from tangential mentions.
- **DB pre-filters preserved**. Categories, recency_hours, and min_trending_velocity still narrow the pool at the database level. Cheap objective filters stay cheap; AI handles the semantic judgment.
- **Skip gracefully** when no articles score above threshold. Notify user "no relevant articles found" — don't waste credits on low-quality runs.

## Key Decisions

### 1. Natural language replaces keywords, categories stay
- **Topic input**: Single text field replacing the keyword chip UI. Stored as `topic_description` (string) instead of `keywords` (string[]).
- **Categories**: Stay as toggle chips — they map directly to the `news.category` column for fast DB filtering.
- Step 4 of the wizard becomes: category chips (optional) + a text area ("Describe the stories you want this automation to find").

### 2. Single batch AI call, not per-article
Send all candidate articles (up to 20, already filtered by DB) in one AI call. Return an array of scores. One API call per automation run, not 20.

### 3. Scoring schema
Ask AI to return:
```json
{
  "scores": [
    { "index": 0, "score": 8, "reason": "Directly discusses US-China trade policy and tariff escalation" },
    { "index": 1, "score": 2, "reason": "Mentions trade briefly in unrelated tech context" }
  ]
}
```
- Score: 0-10 scale
- Reason: Short justification (useful for debugging, could surface in notifications later)

### 4. Minimum threshold: score >= 5
Below 5 = skip. Prevents generating content about marginally related articles. Threshold could be configurable per automation later, but hardcode for v1.

### 5. Model choice
Use Claude Sonnet 4.5 via OpenRouter (same as all other AI calls). Low temperature (0.3) since this is a judgment call, not creative generation. Max tokens ~512 (scores are small).

### 6. Prompt structure
System prompt: "You are an editorial relevance scorer. Given candidate articles, a publisher's topic description, and their brand voice profile, score each article 0-10 for relevance."

User prompt includes:
- Topic description (natural language string)
- House Lens markdown (from `lensDataToMarkdown`)
- Array of article candidates (title + summary only — not full deep_research_article, to keep tokens low)

### 7. Follows existing pattern
Mirrors `selectBestAngle()` in `angle-selector.ts`: lightweight AI call, structured JSON response, low temperature, `parseAIResponse()` for extraction.

## Scope

### Data model changes
- `automations` table: Add `topic_description` (text, nullable) column. Deprecate `keywords` usage in `selection_criteria` JSONB (or migrate to new column).
- `SelectionCriteria` type: Add `topic_description?: string`, keep `keywords?: string[]` for backward compat during migration.

### Files to modify
- `src/lib/automation/article-selector.ts` — Replace keyword scoring block (lines 66-92) with AI scoring call using `topic_description`
- `src/lib/automation/pipeline.ts` — Pass lens markdown to `selectArticle()` (currently only passes `criteria` and `publisherId`)
- `src/components/automations/ScheduleAutomationWizard.tsx` — Replace keyword chip UI (Step 4) with a text area for topic description
- `src/types/database.ts` — Update `SelectionCriteria` type

### Files to create
- None — logic stays in `article-selector.ts`

### What stays the same
- DB query with category/recency/velocity filters
- No-topic path still returns most recent article
- Duplicate article guard in `pipeline.ts`
- All downstream pipeline steps (angles, storyboard, content)

## Open Questions

1. **Token cost per run**: With 20 articles x (title + summary), prompt is roughly ~2-3K tokens input + ~500 output. At Sonnet 4.5 pricing, this is negligible per run. Worth confirming.
2. **Should the score/reason be logged on the run record?** Could help users understand why a particular article was chosen. Not blocking for v1 but would be useful.
3. **Should "no topic" path also benefit from AI?** Currently returns newest article blindly. Could use lens-only scoring to pick the most brand-relevant article. Separate enhancement.
4. **Migration**: Existing automations with `keywords` — auto-convert to `topic_description` by joining keywords with commas? Or leave as-is and support both during transition?
