# Automation Scheduler

**Last Updated: February 23, 2026**

Technical documentation for the background automation system that generates content on a schedule without human intervention.

---

## Overview

The automation scheduler runs the same content generation pipeline as the manual wizard (article → lens → angles → storyboard → content), but fully automated. Users configure automations with selection criteria, a House Lens, an output format, and a schedule. The system finds matching articles, uses AI to select the best angle, and generates publish-ready content — notifying the user when done.

---

## Architecture

```
Vercel Cron (every 1 min)
    │
    ▼
GET /api/cron/automation
    │
    ├─ getDueAutomations()          ← scheduler.ts
    │
    └─ for each due automation:
         │
         ├─ Resolve House Lens      ← automation.lens_id → lenses + lens_versions
         ├─ selectArticle()         ← article-selector.ts
         ├─ Create run record       ← runs table (status: 'generating')
         ├─ generateAnglesForRun()  ← pipeline.ts → Claude Sonnet 4.5
         ├─ selectBestAngle()       ← angle-selector.ts → Claude Sonnet 4.5
         ├─ generateStoryboardForRun()
         ├─ generateContentForRun() ← handles text/audio/video/carousel/infographic
         ├─ triggerN8nImageGeneration() (carousel only, fire-and-forget)
         ├─ synthesizeAudioForRun()    (audio only, non-fatal)
         ├─ createNotification()    ← notifications table
         └─ updateAutomationStats() ← last_run_at, next_run_at, run_count
```

### Key Files

| File | Purpose |
|------|---------|
| `src/app/api/cron/automation/route.ts` | Cron endpoint, calls `executeAutomation()` for each due automation |
| `src/app/api/automations/[id]/run/route.ts` | Manual "Run Now" endpoint (ownership + race guard) |
| `src/lib/automation/pipeline.ts` | Execution orchestrator + content generation pipeline (single file) |
| `src/lib/automation/scheduler.ts` | Determines which automations are due to run |
| `src/lib/automation/article-selector.ts` | Selects the best article matching user criteria |
| `src/lib/automation/angle-selector.ts` | AI-driven angle selection using House Lens |
| `src/lib/automation/index.ts` | Barrel re-exports |
| `vercel.json` | Cron schedule definition (`* * * * *`) |

---

## Trigger: Vercel Cron

Configured in `vercel.json`:

```json
{
  "crons": [
    {
      "path": "/api/cron/automation",
      "schedule": "* * * * *"
    }
  ]
}
```

Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically. The endpoint validates this before proceeding. All database operations use `createServiceClient()` (service role) to bypass RLS.

---

## Scheduling Logic

**File**: `src/lib/automation/scheduler.ts`

`getDueAutomations()` queries all automations with `status = 'active'` and filters in-memory:

### Hourly Automations
- Runs if `last_run_at` is `NULL` (never run) or more than **1 hour ago**

### Daily Automations
- Skipped if `last_run_at` is within the last **23 hours** (prevents double-runs)
- Checks if the current hour and minute in the user's **IANA timezone** match `schedule_time`
- Uses `Intl.DateTimeFormat` for timezone conversion, falls back to UTC on invalid timezone
- The 1-minute cron interval ensures automations are picked up within a minute of their scheduled time

---

## Article Selection

**File**: `src/lib/automation/article-selector.ts`

`selectArticle()` builds a Supabase query with progressive filtering, then uses AI to pick the most relevant article.

### Query Filters (applied in order)

1. **Privacy**: `.or('source_type.eq.editorial,publisher_id.eq.${publisherId}')` — editorial articles visible to all, user-searched articles only to their owner
2. **Editor-approved**: `.eq('editor_approved', true)`
3. **Categories**: `.in('category', criteria.categories)` if categories are specified
4. **Recency**: `.gte('date', cutoff)` based on `recency_hours` (6/12/24/48)
5. **Trending velocity**: `.in('trending_velocity', allowed)` based on minimum velocity threshold
6. **Limit**: Top 20 candidates, ordered by `date DESC`

### AI Semantic Scoring

If a **topic description** is set (or legacy keywords exist), `scoreArticlesByRelevance()` sends the 20 candidate article summaries to Claude Sonnet 4.5 (temperature 0.3) along with the topic description and House Lens markdown. The AI scores each article 0-10 for relevance, considering:

- Direct topical match (highest weight)
- Thematic relevance (related issues, consequences, context)
- Audience alignment from the brand voice profile
- Timeliness and newsworthiness

The highest-scoring article above the **threshold of 5** is selected. If no article scores above the threshold, `selectArticle()` returns `null` and the automation is skipped.

**Topic resolution**: Prefers `topic_description` (free-text). Falls back to `keywords.join(', ')` for legacy automations — no data migration needed.

**Graceful fallback**: If the AI call fails (network error, malformed response, etc.), falls back to the most recent article rather than failing the automation run.

If no topic description or keywords are specified, returns the most recent article.

---

## House Lens Resolution

Each automation stores a `lens_id` referencing the user's chosen House Lens. At execution time, the system:

1. Checks `automation.lens_id` is set — fails with notification if missing
2. Queries the specific lens by ID with its current, definitive version:
   ```
   lenses.eq('id', automation.lens_id)
     → lens_versions (is_current=true, is_definitive=true)
   ```
3. Fails with notification if the lens was deleted or has no definitive version

This ensures each automation uses the exact lens the user selected, even if the user has multiple lenses.

---

## Angle Selection

**File**: `src/lib/automation/angle-selector.ts`

In the manual wizard, the user picks an angle. In automation, AI picks it:

1. `generateAnglesForRun()` generates 3-5 angles via Claude Sonnet 4.5 (temperature 0.8)
2. `selectBestAngle()` makes a lightweight AI call (temperature 0.3) that evaluates all angles against the House Lens markdown
3. Returns the zero-based index of the best-matching angle
4. Falls back to index 0 if the AI response is invalid
5. Short-circuits to index 0 if only one angle was generated (no AI call needed)

---

## Content Generation Pipeline

**File**: `src/lib/automation/pipeline.ts`

The pipeline handles three format branches:

### Infographic
- Generates an AI image prompt from the storyboard's `graphic_structure`
- Calls `callOpenRouterImageGen()` (Gemini) to produce the image
- Uploads to Supabase Storage (`infographics` bucket)

### Carousel (5/7/10 slides, Quote Card, Single-page)
Two-step generation:
1. **Structure**: Selects templates from DB, assigns one per slide based on content signals
2. **Copy**: Generates text for each slide respecting strict word/character limits from template `text_limits`

### Text / Audio / Video
Single-pass generation using `GENERATE_CONTENT` system prompt with the approved storyboard.

### Post-Generation
- **Carousels**: Fire-and-forget n8n webhook for graphic rendering (DB trigger `on_graphic_image_upload` auto-populates `generated_image_urls`)
- **Audio**: `synthesizeAudioForRun()` calls Qwen3-TTS for speech synthesis (non-fatal — script content is still usable if TTS fails)
- **All formats**: Run marked as `completed`, `completed_at` timestamp set

---

## Guard Rails

### In-Progress Guard
Before executing, checks if a run with `status = 'generating'` already exists for this automation. Skips if so (prevents parallel runs of the same automation).

### Duplicate Article Guard
Checks if the selected article (`news_id`) was already used by **this specific automation** in the last 24 hours. Failed runs (`status = 'failed'`) are excluded so the same article can be retried. Different automations can freely use the same article — the guard is scoped per `automation_id`.

### Recency Guard ("Run Now" only)
The manual trigger returns 409 if `last_run_at` is within the last 2 minutes. Prevents accidental double-runs when the cron just executed.

### Failed Run Recovery
If the pipeline throws at any point after the run record is created, the run is marked `status = 'failed'` with the error in `skip_reason`. This unblocks the in-progress guard and allows retrying the same article. `updateAutomationStats` is always called (even on failure) to prevent infinite retry loops on persistent errors.

### Run Status Lifecycle
```
Automation: generating → completed (success) | failed (error)
Wizard:     generating → complete (storyboard approved) → completed (content done)
```

---

## Notifications

All outcomes produce a notification in the `notifications` table:

| Outcome | Type | Example Message |
|---------|------|----------------|
| Success | `automation_complete` | "New Carousel 10 content ready: 'Article Title'" |
| No lens | `automation_failed` | "Edit this automation to select a House Lens." |
| Lens deleted | `automation_failed` | "The selected House Lens may have been deleted." |
| Pipeline error | `automation_failed` | Actual error message |
| No matching articles | `system` | "No articles matched your topic/criteria..." |
| Duplicate article | `system` | "Article 'Title' was already used in the last 24 hours." |

Notifications are **best-effort** — insert failures are logged but don't block the automation.

---

## Stats Tracking

After each execution cycle (success, skip, or failure), `updateAutomationStats()` updates:

- `last_run_at`: Current timestamp
- `next_run_at`: Estimated next run (`+1 hour` for hourly, `+24 hours` for daily)
- `run_count`: Incremented by 1
- `updated_at`: Current timestamp

---

## Database Schema

### automations table

| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `publisher_id` | UUID | FK to publishers |
| `name` | TEXT | User-defined name |
| `status` | TEXT | `'active'` or `'paused'` |
| `schedule_type` | TEXT | `'hourly'` or `'daily'` |
| `schedule_time` | TEXT | HH:MM:SS for daily schedules |
| `timezone` | TEXT | IANA timezone string |
| `selection_criteria` | JSONB | Categories, topic description, velocity, recency |
| `format_spec_id` | UUID | FK to format_specs |
| `lens_id` | UUID | FK to lenses |
| `last_run_at` | TIMESTAMPTZ | Last execution timestamp |
| `next_run_at` | TIMESTAMPTZ | Estimated next execution |
| `run_count` | INTEGER | Total executions |

### selection_criteria JSONB structure

```json
{
  "categories": ["Technology", "Business"],
  "topic_description": "AI startups and venture capital funding rounds",
  "min_trending_velocity": "medium",
  "recency_hours": 24
}
```

Legacy automations may still have `keywords: string[]` instead of `topic_description`. At runtime, keywords are auto-joined into a comma-separated string and used as the topic for AI scoring. No data migration is required.

### Related tables
- **runs**: Links via `automation_id` column (added by migration). Automated runs have `automation_id` set; manual wizard runs have it `NULL`.
- **notifications**: Links via `related_automation_id`. RLS allows users to read/update their own; inserts are service-role only.

---

## UI: Automation Form

**File**: `src/components/automations/AutomationForm.tsx`

The form collects:
1. **Name** — free text
2. **Schedule** — hourly or daily (with time picker + timezone selector for daily)
3. **Story Selection Criteria** — categories (toggle chips), topic description (free-text textarea, 500 char max), trending velocity (dropdown), recency window (dropdown)
4. **House Lens** — dropdown of user's definitive lenses (required)
5. **Output Format** — dropdown grouped by format type (required)

Validation requires: name, a House Lens, and an output format. Categories and topic description are optional filters.

### Pages
- **Create**: `/dashboard/automations/create` (redirects to `/dashboard/automations/wizard`)
- **Edit**: `/dashboard/automations/[id]`

### API Routes
- `POST /api/automations` — Create (validates `format_spec_id` and `lens_id` ownership)
- `PATCH /api/automations/[id]` — Update (validates ownership of automation, format spec, and lens)
- `DELETE /api/automations/[id]` — Delete (ownership check)
- `GET /api/automations` — List user's automations (joins `format_specs` and `lenses`)
- `GET /api/automations/[id]` — Single automation detail

New automations start with `status: 'active'`. Maximum 4 automations per user.
