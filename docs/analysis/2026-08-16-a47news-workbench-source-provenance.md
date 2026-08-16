# Why A47 News stories reach the Workbench without sources

*2026-08-16 · decision memo · no code changed*

## Why this exists

A carousel in workspace `xyz-2` produced 1 slide instead of 7. Chasing that led to the article it
was built from, which carried **zero sources** — and then to the finding that this is true of every
editorial article, and that the publish gate therefore treats all of them as needing no sources at
all.

ENG-299 was filed saying the feed "emits factual claims with zero sources", implying it always had.
**That is wrong.** It recorded sources on 100% of stories in March. This memo identifies what
changed, and hands back a decision rather than a patch, because the mechanism turns out to be a
cost dial rather than a defect.

## 1. How a news piece is built

Five stages in `a47-trigger/src/trigger/a47news/fetchNews.js` (`fetchNewsJob`):

| # | Stage | What it does |
|---|---|---|
| 1 | Fetch | RSS feeds pulled per category |
| 2 | Enrich | Sentiment, entities, topics; embedding created |
| 3 | Cluster | Related articles from different outlets grouped into one story |
| 4 | **Research** | An agent turns the cluster into a structured **dossier** |
| 5 | Write | Explainer / Context / Signal agents render the dossier into the piece |

`mapStoryToSupabaseRow()` → `upsertStoryToSupabase()` then upserts into the Workbench's Supabase
`news` table on `news_id`.

**The dossier is the origin of everything downstream.** Both `sources` and `deep_research_article`
derive from it. If the dossier holds no links, nothing later can invent them.

One detail that matters more than it looks: **`source_type` is never set by the writer.**
`mapStoryToSupabaseRow` omits it, and the column default `'editorial'::text` supplies it. The
Workbench's whole trust rule for this feed rests on a database default nobody chose.

## 2. The mechanism — one line

`fetchNews.js:1839`:

```js
function shouldUseDeepResearch(clusterArticles) {
  return (clusterArticles?.length || 0) >= 7
}
```

**≥ 7 articles in the cluster** → `runDeepResearchAgent`
(`intel/a47news/generation/deepResearchAgent.js:53`). Grok `:online`, live web search. Its prompt
asks for *"VERIFIED SOURCES: Numbered list of 5+ Tier-1 live links"*; its schema carries
`verified_sources` and `original_publication.source_link`.

**< 7 articles** → `runLightweightClusterDossier` (`fetchNews.js:1843`). Ten keys, and **no source
field of any kind**.

Nobody decided to stop recording provenance. Sourcing was attached to the expensive branch, and then
the branch stopped firing.

## 3. What the data shows

`story` table, a47news Postgres. Re-run 2026-08-16.

| Month | Stories | Old shape | With a link | Clusters ≥7 | Avg size | Biggest |
|---|---|---|---|---|---|---|
| Mar 2026 | 2,560 | 2,560 | **2,560** | 292 | 4.3 | 31 |
| Apr 2026 | 9,719 | 7,040 | 7,040 | 1,587 | 5.1 | **188** |
| May 2026 | 4,356 | 392 | 394 | 498 | 4.5 | 84 |
| Jun 2026 | 4,298 | 326 | 326 | 328 | 4.4 | 113 |
| Jul 2026 | 4,203 | 0 | **0** | **14** | 3.7 | 14 |
| Aug 2026 | 1,963 | 0 | **0** | **6** | 3.7 | 12 |

Two things to read off it:

**Link presence is not decay — it is exactly which agent ran.** "Old shape" and "with a link" are
the same number every month. May's 392 vs 394 is the only wobble, and it is two rows.

**Clustering collapsed.** April's biggest story pulled together 188 articles; August's biggest pulls
12. Qualifying clusters fell 1,587 → 6. The threshold did not move; the world it measures did.

Separately: `source_map` — the field the newsroom dossier agent asks for, carrying `source`, `url`,
**and which claim each source supports** — has been stored **0 times in 27,103 dossiers**.

## 4. A second, independent break

`deepResearchDossierToMarkdown()` reads **flat** top-level keys:

```
dossier.date          dossier.reporter
dossier.location      dossier.source_link      ← the URL
dossier.primary_source
```

Both dossier shapes nest those one level deeper — `infobox.date`,
`original_publication.source_link`. Only `executive_summary`, `core_narrative` and `background` sit
where the reader looks.

Measured in the Workbench (30 days, re-run 2026-08-16):

| source_type | rows | zero sources | contains a URL | avg length |
|---|---|---|---|---|
| **editorial** | 4,037 | **4,037** | **0** | **737 chars** |
| user_topic | 276 | 0 | 3 | 3,974 chars |
| user_url | 37 | 0 | 0 | 3,390 chars |

737 characters is two paragraphs out of a ten-section dossier. Articles the Workbench researches
itself run **five times longer** and are fully sourced.

Eight fields of real research — timeline, facts, context points, outlook, takeaway, watch_next,
key_number, stakeholders — are produced and then dropped in transit.

**This is independent of the threshold.** Restoring deep research would not recover these fields.

## 5. What it exposes — and the honest number

The Workbench classes these rows `creative` (meaning *"nobody researched this, so there is nothing
to check"*), so `sourcesGateReason` returns `free` and publishing requires no sources.

Reachable through:

| Surface | Filters `editor_approved`? |
|---|---|
| `search_articles` agent tool — `availability: 'default'`, every workspace | ❌ |
| Podcast article selector | ❌ |
| `ArticleCombobox` (video templates) | ❌ |
| Automation selector | ✅ — requires `true`, so matches **zero** rows |

**Actual client use: 5 runs, 2 workspaces. Two were published** — both in *South Era Network* on
2026-07-21, both geopolitical claims, both unsourced. The other three are `xyz-2`, 2026-08-13, still
draft.

**The exposure is availability, not volume.** 4,037 rows reachable; 5 used; 2 published. Anyone
restating this as "4,000 unsourced pieces published" is wrong.

### How the library actually gets reached

From the `xyz-2` conversation, 2026-08-13:

| Time | | |
|---|---|---|
| 08:52:11 | operator | "Create a carousel post about Anthropic's plan to watermark text" |
| 08:53:04 | agent | "First, let me **research this topic** to gather verified information" |
| 08:53:41 | agent | "Let me try with a **more specific research query**" |
| 08:53:51 | agent | "I'm experiencing **technical issues with the research system**. Let me try searching the **article library** instead" |
| 08:58:17 | agent | "Perfect! I found an article about Anthropic implementing invisible watermarks" |

The agent preferred live research, exactly as instructed. It failed twice in 47 seconds, and the
fallback is silently unsourced. **A research outage degrades into a publishable unsourced piece,
with no signal anywhere in the output that a fallback happened.**

This is the same shape as ENG-176 — a pasted URL silently swapped for an invented search. A failure
that looks like a success.

## 6. What is still unexplained

The threshold explains May and June precisely. It does **not** explain either end:

- **March** — only 292 clusters cleared 7, yet all 2,560 stories carried links. Sourcing was not
  gated by the threshold then.
- **July / August** — 14 and 6 clusters *did* clear 7, and produced **zero** links. So the deep
  branch broke too, separately and later.

So there are likely **three** changes, not one. Pre-2026-05-07 history is not in `a47-trigger` (its
first commit is that date); it probably lives in `a47news-nextjs`.

Stated plainly because a memo that reads as solved when it is not is worse than one that names its
holes.

## The decision

The threshold is a **cost dial**, not a bug. Lowering it means paying for deep research on ~4,200
stories a month instead of ~6.

| # | Option | Trade-off |
|---|---|---|
| 1 | Lower or remove the threshold | Restores sourcing at its source. Costs money. |
| 2 | Add a source field to the lightweight schema | Cheap. But sources without live verification are weaker evidence. |
| 3 | Fix the Workbench so unsourced editorial rows are not publishable | Decouples our safety from another team's timeline. Does not improve the feed. |
| 4 | Finish the `feed_articles` migration | The Workbench's own ingest keeps `source_url` by design, is scheduled `0 5 * * *`, and has **0 rows ever**. Needs its own diagnosis first. |

**Recommendation: 3 now, 1 or 4 as the durable answer.**

Option 3 is the only one that removes the exposure without waiting on another team, and it is small.
Options 1 and 4 are the real fixes.

**What would change this recommendation:** the price of deep research at ~4,200 stories/month. If it
is cheap, option 1 is simply correct and the rest is over-thinking. Nobody has priced it.

## Sources for every claim here

- Pipeline + threshold: `a47-trigger/src/trigger/a47news/fetchNews.js` (`fetchNewsJob`,
  `shouldUseDeepResearch:1839`, `runLightweightClusterDossier:1843`,
  `deepResearchDossierToMarkdown`, `mapStoryToSupabaseRow`)
- Deep agent + prompt: `a47-trigger/src/intel/a47news/generation/deepResearchAgent.js:53`
- Workbench consumers: `src/lib/agent/tool-registrations.ts`, `src/lib/automation/article-selector.ts`,
  `src/lib/podcast/article-selector.ts`, `src/components/video-templates/ArticleCombobox.tsx`
- Gate: `src/lib/content/content-class.ts`, `src/lib/content/publish-sources.ts`
- Successor: `src/app/api/cron/feed-ingest/route.ts`, `src/lib/feed/sources.ts`, `vercel.json`
- All tables re-run against prod 2026-08-16.
