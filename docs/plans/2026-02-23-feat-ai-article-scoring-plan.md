---
title: "feat: AI-Powered Article Scoring for Automations"
type: feat
date: 2026-02-23
brainstorm: docs/brainstorms/2026-02-23-ai-article-scoring-brainstorm.md
---

# feat: AI-Powered Article Scoring for Automations

## Overview

Replace the brittle keyword substring matching in automation article selection with:
1. **Natural language topic input** — Users describe what stories they want in free text instead of adding keyword chips
2. **AI-powered semantic scoring** — Claude scores candidate articles against the topic description + House Lens for relevance

This ensures "Trump tariffs" matches articles about "White House trade levies on Chinese imports."

## Problem Statement

The current `article-selector.ts` uses `title.includes(keyword)` substring matching. This fails for:
- Synonyms ("tariffs" vs "trade levies")
- Contextual relevance ("AI regulation" vs "European Commission's new tech rules")
- Nuanced topics ("how trade policy affects Southeast Asian supply chains")

When no keyword literally appears, `selectArticle()` returns null and the automation skips — even when highly relevant articles exist.

## Proposed Solution

### Data flow (new)

```
User types topic description
        ↓
DB pre-filters (category, recency, velocity) → 20 candidates
        ↓
AI scores each article (title + summary) against topic + House Lens
        ↓
Pick highest scoring article (threshold ≥ 5) or skip
        ↓
Continue pipeline (angles → storyboard → content)
```

### Backward compatibility

Existing automations with `keywords: string[]` in their JSONB are handled at runtime: if `topic_description` is not set but `keywords` exists, auto-join keywords into a sentence (e.g., `["AI", "regulation", "EU"]` → `"AI, regulation, EU"`) and use that for AI scoring. No data migration needed.

## Technical Approach

### Phase 1: Type + Article Selector (Backend)

**1a. Update `SelectionCriteria` type**

```typescript
// src/types/database.ts:408-414
export interface SelectionCriteria {
  categories?: string[]
  keywords?: string[]              // kept for backward compat (legacy)
  topic_description?: string       // NEW: natural language topic input
  min_trending_velocity?: TrendingVelocityFilter
  recency_hours?: RecencyHours
  source_preferences?: string[]
}
```

**1b. Update `selectArticle()` signature and logic**

```typescript
// src/lib/automation/article-selector.ts

export async function selectArticle(
  criteria: SelectionCriteria,
  publisherId: string,
  client: SupabaseClient,
  lensMarkdown?: string           // NEW parameter
): Promise<NewsArticle | null> {
  // ... existing DB filters (categories, recency, velocity) unchanged ...

  const { data: articles } = await query

  if (!articles || articles.length === 0) return null

  // Resolve topic: prefer topic_description, fall back to keywords join
  const topic = criteria.topic_description
    || (criteria.keywords?.length ? criteria.keywords.join(', ') : null)

  // No topic: return most recent (existing behavior)
  if (!topic) return articles[0] as NewsArticle

  // AI scoring
  try {
    return await scoreArticlesByRelevance(articles, topic, lensMarkdown || '')
  } catch (err) {
    console.error('[ArticleSelector] AI scoring failed, falling back to most recent:', err)
    return articles[0] as NewsArticle  // graceful fallback
  }
}
```

**1c. New `scoreArticlesByRelevance()` function** (same file)

Follows `selectBestAngle()` pattern from `angle-selector.ts`:

```typescript
async function scoreArticlesByRelevance(
  articles: any[],
  topicDescription: string,
  lensMarkdown: string
): Promise<NewsArticle | null> {
  const systemPrompt = `You are an editorial relevance scorer. Given candidate news articles, a publisher's topic description, and their brand voice profile, score each article 0-10 for relevance to the topic.

Consider:
- Direct topical match (highest weight)
- Thematic relevance (related issues, consequences, context)
- Audience alignment from the brand voice profile
- Timeliness and newsworthiness

Respond with ONLY a JSON object:
{"scores": [{"index": 0, "score": 8, "reason": "brief justification"}, ...]}`

  const articleSummaries = articles.map((a, i) => ({
    index: i,
    title: a.title || '(Untitled)',
    summary: a.summary || a.deep_research_article?.slice(0, 200) || '(No summary)',
  }))

  const userPrompt = `## Topic Description
<topic>${topicDescription}</topic>

## Publisher Brand Voice
${lensMarkdown || '(No lens defined)'}

## Candidate Articles
${JSON.stringify(articleSummaries, null, 2)}

Score each article 0-10 for relevance to the topic description above.`

  const response = await callOpenRouter(systemPrompt, userPrompt, {
    temperature: 0.3,
    maxTokens: 512,
  })

  const parsed = parseAIResponse(response)
  const scores: Array<{ index: number; score: number; reason: string }> = parsed.scores || []

  // Find highest scoring article above threshold
  const THRESHOLD = 5
  const valid = scores
    .filter(s => typeof s.index === 'number' && s.index >= 0 && s.index < articles.length)
    .filter(s => typeof s.score === 'number' && s.score >= THRESHOLD)
    .sort((a, b) => b.score - a.score)

  if (valid.length === 0) return null

  const best = valid[0]
  console.log(`[ArticleSelector] AI selected article index ${best.index} (score: ${best.score}): ${best.reason}`)

  return articles[best.index] as NewsArticle
}
```

Key design choices:
- **Topic wrapped in `<topic>` delimiters** — mitigates prompt injection from user input
- **Summary fallback** — uses first 200 chars of `deep_research_article` if `summary` is null
- **Graceful on malformed response** — filters for valid indices and numeric scores; returns null if nothing passes
- **AI failure = fallback to most recent article** — does not crash the automation run

### Phase 2: Pipeline Reorder

**2a. Move lens fetch before article selection in `executeAutomation()`**

Currently in `pipeline.ts`, the order is:
1. Select article (line 1002)
2. Fetch lens (line 1059)

New order:
1. Fetch lens (moved up)
2. Select article (with `lensMarkdown` parameter)

```typescript
// src/lib/automation/pipeline.ts — executeAutomation()

// Step 1: Load House Lens (moved before article selection)
if (!automation.lens_id) { /* ... existing guard ... */ }
const { data: lensData, error: lensError } = await client /* ... existing query ... */
if (lensError || !lensData) { /* ... existing guard ... */ }
const lensVersion = lensData.lens_versions[0]
const lensMarkdown = lensVersion.json_payload
  ? lensDataToMarkdown(lensVersion.json_payload)
  : '(No creator lens defined)'

// Step 2: Select article (now with lens context)
const article = await selectArticle(
  automation.selection_criteria,
  automation.publisher_id,
  client,
  lensMarkdown  // NEW
)
```

**2b. Update notification text**

```typescript
// pipeline.ts line 1014
// Old: 'No articles matched your keyword criteria in the selected time period.'
// New:
message: criteria.topic_description
  ? 'No articles matched your topic criteria in the selected time period.'
  : 'No articles matched your criteria in the selected time period.',
```

### Phase 3: Wizard UI

**3a. Update `WizardData` type**

```typescript
// src/components/automations/ScheduleAutomationWizard.tsx
interface WizardData {
  // Step 4: Topics
  categories: string[]
  topic_description: string  // replaces keywords: string[]
  // ...
}
```

**3b. Replace keyword chip UI with textarea in `renderTopicsStep()`**

Replace lines 562-601 (keyword input + pills) with:

```tsx
{/* Topic Description */}
<div>
  <Label className="text-sm font-semibold text-foreground mb-2 block">
    Topic Description
  </Label>
  <textarea
    value={wizardData.topic_description}
    onChange={e => updateField('topic_description', e.target.value)}
    placeholder="Describe the stories you want this automation to find, e.g. 'US-China trade policy and how tariffs affect Southeast Asian supply chains'"
    maxLength={500}
    rows={3}
    className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none font-['Montserrat',sans-serif]"
  />
  <p className="text-xs text-muted-foreground mt-1 text-right">
    {wizardData.topic_description.length}/500
  </p>
</div>
```

Remove: `keywordInput` state, `addKeyword()`, `removeKeyword()` callbacks.

**3c. Update Step 5 Confirm display**

Replace keyword badges in the "Story Criteria" section with topic text display:

```tsx
{wizardData.topic_description ? (
  <p className="text-sm text-foreground">{wizardData.topic_description}</p>
) : wizardData.categories.length > 0 ? (
  <div className="flex flex-wrap gap-2">
    {wizardData.categories.map(c => <Badge key={c} variant="outline">{c}</Badge>)}
  </div>
) : (
  <p className="text-sm text-muted-foreground">All articles (no filter)</p>
)}
```

**3d. Update wizard page persistence**

```typescript
// src/app/dashboard/automations/wizard/page.tsx line 139-142
selection_criteria: {
  categories: data.categories.length > 0 ? data.categories : undefined,
  topic_description: data.topic_description?.trim() || undefined,
},
```

### Phase 4: AutomationForm (Edit)

**4a. Update `AutomationForm.tsx`**

Replace keyword state + UI (lines 94-97, 106-114, 149, 305-331) with the same textarea pattern:

```typescript
const [topicDescription, setTopicDescription] = useState<string>(
  automation?.selection_criteria.topic_description
    || (automation?.selection_criteria.keywords?.join(', ') || '')  // backward compat
)
```

This auto-migrates existing keyword-based automations to a readable topic string when the user opens the edit form.

## Acceptance Criteria

- [x] Automations with a topic description use AI scoring to select articles
- [x] Automations with legacy keywords auto-convert to topic string at runtime (no data migration)
- [x] Automations with no topic/keywords return most recent article (unchanged)
- [x] AI scoring failure gracefully falls back to most recent article (no run failure)
- [x] Category, recency, and velocity DB filters still apply before AI scoring
- [x] Wizard Step 4 shows a textarea instead of keyword chips
- [x] AutomationForm (edit) shows textarea, pre-filled from topic_description or legacy keywords
- [x] Confirm step displays topic description text instead of keyword badges
- [x] Notification text says "topic criteria" instead of "keyword criteria"
- [x] Topic description capped at 500 characters in UI
- [x] AI prompt wraps user input in delimiters to mitigate prompt injection

## Files to Modify

| File | Change |
|------|--------|
| `src/types/database.ts` | Add `topic_description?: string` to `SelectionCriteria` |
| `src/lib/automation/article-selector.ts` | Replace substring matching with AI scoring call |
| `src/lib/automation/pipeline.ts` | Reorder lens fetch before article selection; pass `lensMarkdown`; update notification text |
| `src/components/automations/ScheduleAutomationWizard.tsx` | Replace keyword chips with textarea |
| `src/components/automations/AutomationForm.tsx` | Replace keyword chips with textarea |
| `src/app/dashboard/automations/wizard/page.tsx` | Change `keywords` → `topic_description` in persistence payload |

No new files. No database migration (JSONB column accepts any shape).

## Dependencies & Risks

- **AI call adds latency**: ~2-5 seconds per automation run for the scoring call. Acceptable given runs already take 30-60 seconds for content generation.
- **AI call adds cost**: ~2-3K input + ~500 output tokens per run. Negligible vs content generation calls. No separate credit deduction for v1.
- **OpenRouter outage**: Graceful fallback to most recent article prevents automation failures.
- **Prompt injection**: Topic description wrapped in `<topic>` delimiters and treated as data in the system prompt.

## Future Considerations (Not in Scope)

- Store AI scoring results (score + reason) on the run record for audit trail
- Lens-only scoring for "no topic" path (pick most brand-relevant article)
- Configurable score threshold per automation
- Live web search on trigger (Grok `:online`) for fresh article discovery

## References

- Brainstorm: [2026-02-23-ai-article-scoring-brainstorm.md](../brainstorms/2026-02-23-ai-article-scoring-brainstorm.md)
- Pattern reference: `src/lib/automation/angle-selector.ts` (selectBestAngle)
- Current article selector: `src/lib/automation/article-selector.ts`
- Pipeline orchestrator: `src/lib/automation/pipeline.ts`
