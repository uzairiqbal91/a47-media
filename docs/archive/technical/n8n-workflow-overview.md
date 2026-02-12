# n8n Workflow Overview: A47 Editorial News Pipeline

**Workflow Name:** `A47 prod newsV4 prod`
**File:** `n8n_workflows/A47 prod newsV4 prod (1).json`
**Last Updated:** February 12, 2026

---

## Executive Summary

This n8n workflow is the **automated editorial pipeline** that creates `'editorial'` type articles in the `news` table. It runs every 2 hours, ingesting RSS feeds from curated news sources, applying A47's proprietary content filters, generating AI summaries, scraping images, and writing verified articles to Supabase.

**Key Stats:**
- **Trigger Frequency:** Every 2 hours (at :30 past the hour)
- **Input Sources:** ~762 RSS articles per run
- **Output:** Top 48 filtered articles → Supabase `news` table
- **AI Model:** Claude Sonnet 4.5 via OpenRouter
- **Image Scraper:** Beautiful Soup (Python) at `http://72.60.237.157:5002/scrape-images`

---

## Architecture Diagram

```mermaid
flowchart TB
    Trigger[Schedule Trigger<br/>Every 2 hours]

    subgraph Input["📥 Input Stage"]
        GSheet[Google Sheets<br/>NewsSourceConfirmed]
        RSS[RSS Feed Read<br/>~762 articles]
    end

    subgraph Filtering["🔍 Filtering Stage"]
        Filter48h[48-Hour Filter<br/>Recent articles only]
        RemoveDups[Remove Duplicates<br/>By title]
        PrevDups[Remove Previous Duplicates<br/>3-word overlap rule]
        KeywordScore[Keyword Scoring<br/>High-value vs low-value]
        NuclearFilter[Nuclear Filter<br/>Suppress toxic topics]
        Top48[Top 48 Articles<br/>Highest scores]
    end

    subgraph AI["🤖 AI Processing Stage"]
        Summary[Summary Agent<br/>Claude Sonnet 4.5]
        DeepResearch[Deep Research Dossier<br/>Article enrichment]
        ThreeSentence[3-Sentence Summary<br/>Core → Trigger → Horizon]
        Categorize[Categorize<br/>Money & Work / Life & Society]
        GeoTag[Geo Tagging<br/>UAE / MENA / World]
    end

    subgraph Images["🖼️ Image Stage"]
        Scrape[Beautiful Soup Scraper<br/>Extract hero images]
    end

    subgraph Output["💾 Output Stage"]
        CreateRow[Supabase: Create Row<br/>news table]
        UpdateGSheet[Update Google Sheets<br/>Track processed articles]
    end

    Trigger --> GSheet
    GSheet --> RSS
    RSS --> Filter48h
    Filter48h --> RemoveDups
    RemoveDups --> PrevDups
    PrevDups --> KeywordScore
    KeywordScore --> NuclearFilter
    NuclearFilter --> Top48

    Top48 --> DeepResearch
    DeepResearch --> Summary
    Summary --> ThreeSentence
    ThreeSentence --> Categorize
    Categorize --> GeoTag

    Top48 --> Scrape

    GeoTag --> CreateRow
    Scrape --> CreateRow
    CreateRow --> UpdateGSheet

    style Trigger fill:#e1f5fe
    style Summary fill:#fff3e0
    style CreateRow fill:#e8f5e9
```

---

## Detailed Node Breakdown

### 🚀 **Trigger Node**

**Node:** `Schedule Trigger`
**Type:** `n8n-nodes-base.scheduleTrigger`

```json
{
  "rule": {
    "interval": [
      {
        "field": "hours",
        "hoursInterval": 2,
        "triggerAtMinute": 30
      }
    ]
  }
}
```

**Schedule:** Every 2 hours at 30 minutes past (e.g., 00:30, 02:30, 04:30, etc.)

---

### 📥 **Input Stage**

#### 1. Google Sheets Reader
**Node:** `Get row(s) in sheet9`
**Type:** `n8n-nodes-base.googleSheets`

- **Document ID:** `1LkiNb3BtAKNU1DxErxfxOkG3RwF4OjeIZOF4wGCCAqA`
- **Sheet Name:** `NewsSourceConfirmed`
- **Purpose:** Fetches list of curated RSS feed URLs to monitor

#### 2. RSS Feed Reader
**Node:** `RSS Read2`
**Type:** `n8n-nodes-base.rssFeedRead`

- **Input:** RSS URLs from Google Sheets
- **Output:** ~762 raw news articles per run
- **Error Handling:** `continueRegularOutput` (non-blocking failures)

---

### 🔍 **Filtering Stage**

#### 3. Recency Filter
**Node:** `48hours filter2`
**Type:** `n8n-nodes-base.filter`

```javascript
// Filters articles published within last 48 hours
$json.isoDate > new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
```

#### 4. Basic Deduplication
**Node:** `Remove Duplicates2`
**Type:** `n8n-nodes-base.removeDuplicates`

- **Method:** Compare by `title` field
- **Removes:** Exact duplicate titles in current batch

#### 5. Advanced Deduplication
**Node:** `remove previous duplicates2`
**Type:** `n8n-nodes-base.code` (JavaScript)

**Algorithm:** **3-Word Overlap Rule**
```javascript
// If two titles share 3+ significant words (>3 chars, not stop words),
// they're considered duplicates
// Example: "Dubai visa fees" and "New visa fees in Dubai" share 3 words → duplicate
```

**Stop Words Excluded:** `the, and, for, with, that, this, from, about, will, says`

#### 6. Keyword Scoring Engine
**Node:** `Filters based off keywords and freq1`
**Type:** `n8n-nodes-base.code` (JavaScript)

**High-Value Keywords (+50 points each):**
```javascript
['dubai', 'uae', 'emirates', 'bitcoin', 'fed', 'interest rates',
 'hiring', 'salary', 'tax', 'visa', 'mena', 'gcc', 'abu dhabi',
 'cost-of-living', 'inflation', 'mobility', 'real estate', 'startup',
 'incentives', 'trade-offs', 'supply chain', 'energy', 'tourism']
```

**Low-Value Keywords (-100 points each):**
```javascript
['celebrity', 'sports', 'football', 'accident', 'movie', 'concert',
 'religion', 'government criticism', 'protest', 'partisan', 'politics',
 'spectacle', 'outrage', 'drama', 'opinion']
```

**Nuclear Filter (-1000 points):**
- Articles matching "nuclear keywords" (toxic/controversial topics)
- **EXCEPT:** "Safe Harbor" keywords override the penalty
  - Safe Harbor: `tax, visa, salary, interest rates, fed, hiring, inflation`
  - These are "mechanisms" that deserve coverage even in sensitive contexts

**Audit Tags:**
- `SUPPRESSED` — Nuked by nuclear filter
- `RESCUED` — Had nuclear keyword but saved by Safe Harbor
- `CLEAN` — Passed all filters

**Output:** Top 48 highest-scoring articles

---

### 🤖 **AI Processing Stage**

#### 7. Summary Agent (Claude Sonnet 4.5)
**Node:** `Summary agent`
**Type:** `@n8n/n8n-nodes-langchain.agent`
**Model:** `anthropic/claude-sonnet-4.5` via OpenRouter

**System Prompt:**
```
Role: You are the A47 Senior Intelligence Officer.
Your mission is to perform a high-level strategic audit on a provided
"Deep Research Dossier" to extract a first-principles summary and essential metadata.

Intelligence Protocols:

1. Three-Sentence First-Principles Summary:
   - Sentence 1 (Core Event): Primary factual shift in last 48 hours
   - Sentence 2 (The Trigger): Immediate causality—why now?
   - Sentence 3 (The Horizon): Long-term implication or next strategic move

2. Categorization: One of two A47 buckets:
   - Money & Work: Economy, business, markets, jobs, consumer, tech
   - Life & Society: Culture, lifestyle, social shifts, environment

3. Geographical Tagging: Single region:
   - UAE (United Arab Emirates specific)
   - MENA (Middle East and North Africa)
   - World (Global/International)

Output Format:
Summary: [Your 3-sentence summary]
Category: [Money & Work / Life & Society]
Geo Region: [UAE / MENA / World]
```

**User Prompt:**
```
Analyse the enrichment article: {{ $json.lastOutputText }}

Task: Apply the A47 Senior Intelligence Officer audit to the dossier above.
Execute the 3-sentence first-principles summary, assign the correct A47 Category,
and determine the Geo Region. Ensure the summary follows the
"Core Event -> Trigger -> Horizon" framework strictly.
```

**Configuration:**
- `maxIterations: 1` (single-pass, no agent loop)
- Credential: `BlueBolts acc` OpenRouter API key

---

### 🖼️ **Image Stage**

#### 8. Beautiful Soup Image Scraper
**Node:** `Personal Image Scraper Beautiful Soup1`
**Type:** `n8n-nodes-base.httpRequest`

**Endpoint:** `http://72.60.237.157:5002/scrape-images`
**Method:** `POST`

**Request Body:**
```json
{
  "urls": ["{{ $('Update row in sheet3').item.json.sources }}"]
}
```

**Response:**
```json
{
  "results": [
    {
      "images": ["https://example.com/hero-image.jpg", ...]
    }
  ]
}
```

**Aggregation:** Extracts first image from `results[0].images` array

**Error Handling:** `continueRegularOutput` (non-blocking, article proceeds without image)

---

### 💾 **Output Stage**

#### 9. Supabase: Create Row
**Node:** `Create a row`
**Type:** `n8n-nodes-base.supabase`

**Table:** `MAIN news` (maps to `news` table in schema)

**Fields Inserted:**
```javascript
{
  id: {{ $json.id }},                      // Sequential integer from Google Sheets
  date: {{ $json.date }},                  // ISO timestamp
  title: {{ $json.title }},                // Article title
  category: {{ $json.Category }},          // "Money & Work" or "Life & Society"
  summary: {{ $json.summary }},            // 3-sentence AI summary
  sources: {{ $json.sources }},            // JSONB array of source URLs
  editor_approved: TRUE,                   // Auto-approved (editorial feed)
  trending_velocity: {{ $json['trending velocity'] }},  // High/Medium/Low
  news_origin: {{ $json['news origin'] }},  // RSS source name
  image_scrape_url: {{ $json['Image URL'] }},  // Hero image URL
  "Geo region": {{ $json['Geo region'] }}  // UAE / MENA / World
}
```

**Note:** `source_type` defaults to `'editorial'` (column default), not explicitly set

#### 10. Update Google Sheets
**Nodes:** `Update row in sheet3`, `Update row in sheet4`, etc.
**Type:** `n8n-nodes-base.googleSheets`

**Purpose:** Tracks processed articles in Google Sheets to prevent reprocessing

---

## Data Flow Examples

### Example 1: Successful Article Processing

```
1. RSS Feed → "Dubai introduces new visa fees for expats"
2. 48h Filter → ✅ Published yesterday
3. Remove Duplicates → ✅ No exact match
4. Previous Duplicates → ✅ No 3-word overlap with past 6 hours
5. Keyword Scoring:
   - High-value: "dubai" (+50), "visa" (+50), "fees" (+50) = +150
   - Low-value: None
   - Nuclear: None
   - Final Score: 160
6. Top 48 → ✅ Ranked #12
7. AI Summary → 3 sentences generated
8. Category → "Money & Work"
9. Geo Region → "UAE"
10. Image Scrape → Hero image found
11. Supabase → Row created with id=1234
```

### Example 2: Nuclear Filter Suppression

```
1. RSS Feed → "Political party criticizes government tax policy"
2. Keyword Scoring:
   - High-value: "tax" (+50)
   - Nuclear: "political party" detected → -1000 penalty
   - Safe Harbor Check: "tax" keyword found → RESCUED
   - Audit Tag: "RESCUED"
   - Final Score: 60 (instead of -950)
3. Proceeds to AI summary stage
```

### Example 3: Rejected Article

```
1. RSS Feed → "Celebrity spotted at Dubai mall"
2. Keyword Scoring:
   - High-value: "dubai" (+50)
   - Low-value: "celebrity" (-100)
   - Final Score: -40
3. Below Top 48 cutoff → REJECTED
```

---

## Key Nodes Reference

| Node Name | Type | Purpose |
|-----------|------|---------|
| **Schedule Trigger** | Trigger | Runs every 2 hours |
| **Get row(s) in sheet9** | Google Sheets | Fetch RSS sources list |
| **RSS Read2** | RSS Feed | Ingest ~762 articles |
| **Filter3** | Filter | Check RSS URL exists |
| **48hours filter2** | Filter | Recent articles only (48h window) |
| **Remove Duplicates2** | Dedup | Exact title matches |
| **remove previous duplicates2** | Code | 3-word overlap algorithm |
| **Filters based off keywords and freq1** | Code | Keyword scoring engine |
| **Nuclear Filter existing words1** | Code | Toxic topic suppression |
| **All news aggregreate** | Aggregate | Combine all historical titles |
| **Summary agent** | AI Agent | Claude Sonnet 4.5 summary generation |
| **Personal Image Scraper Beautiful Soup1** | HTTP | Scrape hero images |
| **Aggregate** | Aggregate | Extract first image from results |
| **Code in JavaScript1** | Code | Strip markdown, escape quotes |
| **Summary Geo formatting** | Code | Format geo region field |
| **Create a row** | Supabase | INSERT into `news` table |
| **Update row in sheet3/4** | Google Sheets | Track processed articles |
| **Append row in sheet8/9** | Google Sheets | Add new processed rows |

---

## Configuration Details

### Google Sheets Integration
- **Account:** `kenooimh Gsheet acc`
- **Document:** "Content Sheet" (`1LkiNb3BtAKNU1DxErxfxOkG3RwF4OjeIZOF4wGCCAqA`)
- **Sheets Used:**
  - `NewsSourceConfirmed` — RSS source URLs
  - Multiple tracking sheets for processed articles

### OpenRouter Integration
- **Account:** `BlueBolts acc`
- **Model:** `anthropic/claude-sonnet-4.5`
- **Max Iterations:** 1 (no agentic loop)

### Supabase Integration
- **Table:** `MAIN news` (schema: `news`)
- **Credential:** Configured in n8n Supabase node
- **Operation:** `INSERT` (new rows only)

### Beautiful Soup Scraper
- **Endpoint:** `http://72.60.237.157:5002/scrape-images`
- **Protocol:** HTTP POST
- **Timeout:** Standard (appears to be ~30s based on frontend code)

---

## Quality Assurance

### Deduplication Strategy
1. **Level 1:** Exact title match (same batch)
2. **Level 2:** 3-word overlap with historical titles (6-hour window)
3. **Level 3:** Google Sheets tracking (prevents reprocessing)

### Content Curation
- **Strategic Beats:** 23 high-value keywords focused on UAE/MENA business, economy, mobility
- **Red Lines:** 14 low-value keywords (spectacle, partisan content)
- **Nuclear Filter:** Toxic topics suppressed unless "Safe Harbor" mechanism keywords present

### AI Quality Control
- **Framework:** Core Event → Trigger → Horizon (3-sentence structure)
- **Categorization:** Binary choice (Money & Work / Life & Society)
- **Geo Tagging:** Forced single-region selection (UAE / MENA / World)

---

## ID Generation Strategy

### Sequential Integer IDs
```javascript
// Google Sheets formula (likely):
// =MAX(NewsTable!A:A) + 1

// Result: 1, 2, 3, 4, 5... (sequential)
```

**Collision Avoidance:**
- User-searched articles use epoch-based IDs (~1.7 billion range)
- n8n editorial uses low integers (1-999 range)
- **No collision risk** due to non-overlapping ranges

---

## Error Handling

### Non-Blocking Failures
- **RSS Read:** `continueRegularOutput` — if one RSS feed fails, others proceed
- **Image Scraper:** `continueRegularOutput` — article proceeds without image
- **Google Sheets Update:** Failures logged but don't block Supabase insert

### Blocking Failures
- **Supabase Insert:** If this fails, the entire flow stops
- **AI Summary:** If Claude fails, article is skipped

---

## Performance Characteristics

### Throughput
- **Input:** ~762 RSS articles per 2-hour cycle
- **After Filters:** ~48 articles
- **Final Output:** ~48 new rows in `news` table per run
- **Daily Volume:** ~576 articles processed, ~576 inserted

### Latency
- **RSS Fetch:** ~10-30s (parallel)
- **Filtering:** ~5-10s (in-memory)
- **AI Summary:** ~30-60s per article (sequential)
- **Image Scrape:** ~5-15s per article (parallel)
- **Total Runtime:** ~15-30 minutes per cycle

### Cost Estimate
- **OpenRouter (Claude Sonnet 4.5):** ~48 calls × 2 runs/day × 30 days = ~2,880 calls/month
- **Google Sheets API:** ~200 read/write operations per run
- **n8n Hosting:** Self-hosted at `n8n.srv1078519.hstgr.cloud`

---

## Comparison with User-Search Flow

| Aspect | n8n Editorial | User Keyword Search |
|--------|---------------|---------------------|
| **Trigger** | Scheduled (every 2h) | User-initiated |
| **Source** | Curated RSS feeds | Grok live web search |
| **Volume** | 48 articles/run | 1 article/search |
| **AI Model** | Claude Sonnet 4.5 | Grok 4.1 Fast (deep research) + Claude (summary) |
| **ID Range** | 1-999 (sequential) | ~1.7B+ (epoch-based) |
| **source_type** | `'editorial'` | `'user_search'` |
| **Visibility** | Public to all users | Private to owner |
| **Image Source** | Beautiful Soup scrape | Beautiful Soup scrape (same) |
| **Deep Research** | Not included | Grok multi-turn |

---

## Maintenance Notes

### Workflow Updates
- **File Location:** `n8n_workflows/A47 prod newsV4 prod (1).json`
- **Backup Strategy:** Version control via JSON export
- **Update Frequency:** Ad-hoc when filters/keywords change

### Monitoring Checklist
- [ ] Google Sheets quota (reads/writes)
- [ ] OpenRouter API usage (cost tracking)
- [ ] Beautiful Soup scraper uptime (`http://72.60.237.157:5002/`)
- [ ] Supabase storage limits (if images stored)
- [ ] n8n workflow execution logs

### Known Issues
- **Nuclear Filter:** May need periodic tuning as news landscape shifts
- **RSS Sources:** Dead/moved feeds need manual cleanup in Google Sheets
- **Image Scraper:** No fallback if endpoint is down (articles proceed without images)

---

## Future Enhancements

### Suggested Improvements (from Architecture Review)
1. **Circuit Breaker Pattern:** Wrap external service calls (OpenRouter, Beautiful Soup, Supabase)
2. **Retry Logic:** Implement exponential backoff for transient failures
3. **Observability:** Add structured logging to Supabase `audit_logs` table
4. **Rate Limiting:** Implement throttling for OpenRouter API calls
5. **Notification System:** Alert on workflow failures or empty results

### Automation Opportunities
- **Dynamic Keyword Lists:** Store high-value/low-value keywords in Supabase, editable via UI
- **A/B Testing:** Run multiple scoring algorithms in parallel, track which performs best
- **User Feedback Loop:** Allow dashboard users to flag bad articles, feed back into filters

---

## Appendix: Node Connections

```
Schedule Trigger
  └─> Get row(s) in sheet9 (RSS sources)
      └─> RSS Read2
          └─> Filter3 (RSS URL exists)
              └─> 48hours filter2
                  └─> Remove Duplicates2
                      └─> remove previous duplicates2
                          └─> Filters based off keywords and freq1
                              └─> Summary agent (Claude)
                                  └─> Summary Geo formatting
                                      └─> Create a row (Supabase)
                                          └─> Update row in sheet3/4 (tracking)

Parallel Branch for Images:
  remove previous duplicates2
    └─> Personal Image Scraper Beautiful Soup1
        └─> Aggregate (extract first image)
            └─> Merge with Create a row node
```

---

**End of Document**

*For questions or workflow modifications, refer to the n8n canvas at `n8n.srv1078519.hstgr.cloud` or contact the workflow owner.*
