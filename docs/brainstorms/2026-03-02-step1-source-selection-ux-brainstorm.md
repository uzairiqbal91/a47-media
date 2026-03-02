# Step 1: Source Selection UX Redesign

**Date**: March 2, 2026
**Status**: Locked down, ready for planning
**Scope**: Step 1 of Create Content wizard — source selection flow

---

## Problem Statement

Step 1 currently has three tiles (Browse A47 Articles, Search the Web, Create from Topic) that lead to three separate flows with different UX patterns, state management, and right-panel behaviors. The flow has unnecessary intermediate states (selected confirmation), a confusing distinction between "Search the Web" and "Create from Topic", and state that doesn't persist when navigating between steps.

## Goal

The user needs a **verified, source-backed base content** to create their personalized content from. The UX should minimize decisions and maximize trust through source transparency.

---

## Design Decisions (Locked)

### 1. Two Tiles Instead of Three

Collapse "Search the Web" and "Create from Topic" into a single **"Research & Create"** path.

| Tile | Purpose |
|------|---------|
| **Browse Feed** | Browse A47's curated news feed with search-within-feed |
| **Research & Create** | Smart input: type a topic/query OR paste a URL |

### 2. Left Panel is a Persistent Navigation Anchor (40%)

The left panel shows the two tiles at all times. It **never replaces its content** with article lists, search panels, or detail views. All content interaction happens on the right panel.

**Contextual fill below the tiles:**
- When Browse is active: article count, last updated timestamp
- When Research is active: recent search queries (Google-style)
- During processing: status indicator + elapsed timer, tiles grayed out / inactive

### 3. Right Panel is the Workspace (60%)

All article browsing, searching, detail viewing, and research briefs happen on the right panel.

### 4. Layout Split: 40/60

Maintained across Step 1. Left panel filled contextually to avoid dead space.

### 5. "Create Content" Advances Directly to Step 2

No intermediate "selected" confirmation state. Clicking "Create Content" on any article detail or Research Brief immediately sets `wizardData.article` and calls `nextStep()`.

### 6. State Persistence Across Steps

Each step's view state persists. Going back from Step 2 to Step 1 restores the exact right-panel view the user was on (article detail, Research Brief, etc.). Implementation approach: store right-panel view state in `wizardData` (e.g., `step1View`, `step1DetailArticle`).

### 7. Processing Locks the Left Panel

During research/processing, both tiles on the left panel are grayed out and non-clickable. The user cannot switch between Browse and Research mid-processing.

---

## Flow: Browse Feed

### User Journey

```
1. User clicks [Browse Feed] tile on left panel
2. RIGHT PANEL: Article list with search bar at top
3. User types in search bar → client-side filter by title/summary
4. User clicks an article
5. RIGHT PANEL: Article detail page (replaces article list)
   - Hero image, title, metadata, summary
   - Full article content via ArticleDetailClient
   - [Create Content] button
   - [← Back] arrow
6a. User clicks [Create Content] → advances to Step 2
6b. User clicks [← Back] → returns to article list
```

### Left Panel (unchanged throughout):
```
┌──────────────────────────────────┐
│  Find Your Source                │
│                                  │
│  [Browse Feed]     ← active      │
│  [Research & Create]             │
│                                  │
│  ── Feed Info ──                 │
│  127 articles · Updated 2h ago   │
│                                  │
└──────────────────────────────────┘
```

### Right Panel States:

**State A — Article List:**
```
┌──────────────────────────────────────┐
│  ┌────────────────────────────────┐  │
│  │ 🔍 Search articles...          │  │
│  └────────────────────────────────┘  │
│                                      │
│  Trending News Feed                  │
│                                      │
│  ┌────────────────────────────────┐  │
│  │ [thumb] Article Title           │  │
│  │         Category · 2h ago       │  │
│  ├────────────────────────────────┤  │
│  │ [thumb] Another Article         │  │
│  │         Tech · 5h ago           │  │
│  ├────────────────────────────────┤  │
│  │ ...                             │  │
│  └────────────────────────────────┘  │
│                                      │
│  [Load More]                         │
└──────────────────────────────────────┘
```

**State B — Article Detail:**
```
┌──────────────────────────────────────┐
│  ← Back to list                      │
│                                      │
│  [Hero Image - full width]           │
│                                      │
│  Category · Region · 2h ago          │
│                                      │
│  Article Title                       │
│  ─────────────────────────────       │
│  Summary paragraph...                │
│                                      │
│  ── Full Article ──                  │
│  ArticleDetailClient content...      │
│                                      │
│  ┌──────────────────────────────┐    │
│  │      [Create Content →]      │    │
│  └──────────────────────────────┘    │
└──────────────────────────────────────┘
```

---

## Flow: Research & Create

### User Journey

```
1. User clicks [Research & Create] tile on left panel
2. RIGHT PANEL: Smart input textarea + recent searches below
3. User types query/topic OR pastes a URL, presses Go
4. LEFT PANEL: Both tiles grayed out (inactive)
   RIGHT PANEL: Progressive Research Brief (skeleton → sources → complete)
5. Processing completes
   LEFT PANEL: Tiles re-enabled
   RIGHT PANEL: Completed Research Brief with sources
6a. User clicks [Create Content] → advances to Step 2
6b. User clicks [← Try Different Query] → returns to input (this search added to recents)
```

### Smart Input Auto-Detection (No Manual Toggle)

| Input Pattern | Detection | Backend Behavior |
|---|---|---|
| Starts with `http://`, `https://`, or `www.` | **URL paste** | Scrape that URL + deep research on that specific article |
| Any other text | **Topic/query** | Multi-source web research + synthesis from multiple credible sources |

No keyword-vs-topic distinction. The AI does multi-source research regardless of input length. Longer input gives the AI better targeting context but the pipeline is identical.

### Left Panel (unchanged, except processing state):

**Default:**
```
┌──────────────────────────────────┐
│  Find Your Source                │
│                                  │
│  [Browse Feed]                   │
│  [Research & Create] ← active    │
│                                  │
│  ── Recent Searches ──           │
│  "Dubai restaurant trends"  1h   │
│  "AI regulation EU 2026"    2d   │
│                                  │
└──────────────────────────────────┘
```

**During processing:**
```
┌──────────────────────────────────┐
│  Find Your Source                │
│                                  │
│  [Browse Feed]       ← grayed    │
│  [Research & Create] ← grayed    │
│                                  │
│  ── Researching ──               │
│  "Dubai restaurant trends"       │
│  ⏱ 12s elapsed                   │
│                                  │
└──────────────────────────────────┘
```

### Right Panel States:

**State C — Search Input + Recent Searches:**
```
┌──────────────────────────────────────┐
│                                      │
│  What do you want to create about?   │
│                                      │
│  ┌────────────────────────────────┐  │
│  │ Type a topic, paste a URL,     │  │
│  │ or describe what you want to   │  │
│  │ write about...                 │  │
│  │                                │  │
│  └────────────────────────────────┘  │
│                                      │
│  [Research →]                        │
│                                      │
│  ── Recent ──                        │
│  "Dubai restaurant trends"     1h    │
│  "AI regulation EU 2026"       2d    │
│  "sustainable fashion brands"  3d    │
│                                      │
└──────────────────────────────────────┘
```

**State D — Processing (Progressive Research Brief):**

Phase 1 (0-5s): Searching
```
┌──────────────────────────────────────┐
│  ┌────────────────────────────────┐  │
│  │  🔍 Researching...             │  │
│  │  ████████░░░░░░░░░░░░          │  │
│  │  Searching the web for:        │  │
│  │  "Dubai restaurant trends"     │  │
│  └────────────────────────────────┘  │
│                                      │
│  Research Brief                      │
│  ─────────────                       │
│  Title:        ░░░░░░░░░░░░         │
│  Summary:      ░░░░░░░░░░░░░░░      │
│  Sources:      ░░░░░░░░░░░░         │
│  Key facts:    ░░░░░░░░░░░░         │
└──────────────────────────────────────┘
```

Phase 2 (5-15s): Sources found
```
┌──────────────────────────────────────┐
│  ┌────────────────────────────────┐  │
│  │  📡 Analyzing sources...       │  │
│  │  ████████████░░░░░░░░          │  │
│  └────────────────────────────────┘  │
│                                      │
│  Research Brief                      │
│  ─────────────                       │
│  Title:        ░░░░░░░░░░░░         │
│  Summary:      ░░░░░░░░░░░░░░░      │
│                                      │
│  Sources (3 found):                  │
│  ✓ Reuters        Mar 1, 2026   🔗  │
│  ✓ Bloomberg      Mar 1, 2026   🔗  │
│  ✓ Gulf News      Feb 28, 2026  🔗  │
│                                      │
│  Key facts:    ░░░░░░░░░░░░         │
└──────────────────────────────────────┘
```

Phase 3 (15-25s): Complete
```
┌──────────────────────────────────────┐
│  ┌────────────────────────────────┐  │
│  │  ✓ Research complete            │  │
│  └────────────────────────────────┘  │
│                                      │
│  Research Brief                      │
│  ─────────────                       │
│  Dubai's Restaurant Scene Sees       │
│  30% Growth in Q1 2026              │
│  ─────────────────────────────       │
│  Dubai's hospitality sector is       │
│  experiencing unprecedented growth   │
│  with 30% more restaurant openings   │
│  in Q1 2026 compared to last year... │
│                                      │
│  Key facts:                          │
│  • 30% increase in openings          │
│  • $2.1B investment in F&B sector    │
│  • 450+ new concepts in pipeline     │
│                                      │
│  ── Sourced from ──                  │
│  ✓ Reuters        Mar 1, 2026   🔗  │
│  ✓ Bloomberg      Mar 1, 2026   🔗  │
│  ✓ Gulf News      Feb 28, 2026  🔗  │
│                                      │
│  ┌──────────────────────────────┐    │
│  │      [Create Content →]      │    │
│  └──────────────────────────────┘    │
│      [← Try Different Query]        │
└──────────────────────────────────────┘
```

---

## Research Brief Data Model

The Research Brief maps to the existing `WizardArticle` type (same as News Topic Details). No new data model needed.

```typescript
interface WizardArticle {
  news_id: string                    // Generated safe ID
  title: string                      // Synthesized headline
  summary: string                    // 2-3 sentence summary
  deep_research_article: string      // Full synthesized article (for downstream steps)
  category: string                   // Auto-detected category
  date: string                       // Most recent source date
  source_type: 'user_search' | 'user_topic'  // Provenance tracking
  original_url: string | null        // Set only for URL paste mode
  publisher_id: string               // Owner
  image_scrape_url: string | null    // Hero image if available
  'Geo region': string | null        // Auto-detected
  // Research Brief display fields (surfaced in UI, stored in deep_research_article):
  // - Key facts (3-5 bullet points)
  // - Source URLs with names and dates
}
```

Key facts and source attribution are extracted from the `deep_research_article` content for display in the Research Brief UI. No schema changes required.

---

## Progressive Processing: Implementation Approach

**Two-phase API (recommended over SSE for simplicity):**

- **Phase 1 (fast, 3-5s):** Web search → return source URLs with names and publication dates. Frontend renders the "Sources found" skeleton.
- **Phase 2 (slower, 15-20s):** Deep research + synthesis → return full Research Brief (title, summary, key facts, full article). Frontend fills in remaining fields.

Frontend calls Phase 1, renders sources immediately, then calls Phase 2. No SSE plumbing needed.

---

## State Machine Summary

### Left Panel States
| Context | Content Below Tiles |
|---------|-------------------|
| Browse active | Article count + last updated |
| Research active | Recent search queries |
| Processing | Query text + elapsed timer, tiles grayed out |

### Right Panel States
| State | Trigger | Content |
|-------|---------|---------|
| **Empty** | Initial load (no tile selected) | Tips + recently used articles |
| **A: Article List** | Click Browse Feed | Search bar + paginated article list |
| **B: Article Detail** | Click article in list | Full article detail + [Create Content] + [← Back] |
| **C: Search Input** | Click Research & Create | Textarea + recent searches |
| **D: Processing** | Submit research query | Progressive Research Brief (skeleton → sources → complete) |
| **E: Research Brief** | Processing complete | Complete brief with sources + [Create Content] + [← Try Different Query] |

### Transitions
```
Empty → A (click Browse Feed)
Empty → C (click Research & Create)
A → B (click article)
B → A (click ← Back)
B → Step 2 (click Create Content)
A → C (click Research & Create tile)
C → A (click Browse Feed tile)
C → D (submit query)
D → E (processing complete)
E → C (click ← Try Different Query, search added to recents)
E → Step 2 (click Create Content)
Step 2 → B or E (click back, restores last viewed state)
```

---

## Out of Scope (Future)

- Batch research (queue multiple queries)
- Source preference settings (prefer certain publications)
- Research history page (all past Research Briefs)
- Step 2+ UX redesign (separate brainstorm)
