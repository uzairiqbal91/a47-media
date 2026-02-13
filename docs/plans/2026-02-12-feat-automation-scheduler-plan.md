---
title: "feat: Implement Automation Scheduler"
type: feat
date: 2026-02-12
brainstorm: docs/brainstorms/2026-02-12-automation-scheduler-brainstorm.md
---

# feat: Implement Automation Scheduler

## Overview

Add background execution to the existing automation system so that user-configured automations actually run on schedule. pg_cron triggers a Next.js API route that orchestrates the full content generation pipeline (article selection, angle generation, storyboard, content, image generation) without user interaction, then notifies the user when content is ready.

**What already exists**: Automation CRUD UI + API, content generation pipeline, n8n image generation, notifications table schema.

**What's missing**: The execution route, pg_cron trigger, article selection algorithm, AI angle selection, notification UI, and the glue that connects it all.

## Problem Statement / Motivation

Users can configure automations (schedule, criteria, format) but the "Automation Logic Coming Soon" banner blocks actual execution. This is Priority #1 in CLAUDE.md. Users need automated content generation to reduce manual effort — the entire wizard flow (6 steps) should run hands-free on a schedule.

## Proposed Solution

### Architecture

```
pg_cron (every hour at :00)
  │
  ▼
pg_net HTTP POST → /api/automation/execute
  │                (with X-Automation-Secret header)
  ▼
API Route (uses createServiceClient for RLS bypass):
  1. Query active automations due to run
  2. For each automation (sequential):
     a. Select best article matching criteria
     b. Load user's House Lens
     c. Create run record
     d. Generate angles → AI selects best angle
     e. Generate storyboard
     f. Generate content
     g. Trigger n8n webhook (if carousel format)
     h. Update run status → completed
     i. Insert notification
     j. Update automation stats (last_run_at, run_count)
```

### Implementation Phases

#### Phase 1: Extract Reusable Pipeline Functions

Extract the AI orchestration logic from existing API routes into importable functions that both the wizard routes and automation route can call.

**Create**: `/src/lib/automation/pipeline.ts`

Extract from existing routes:

| Function | Source | What it does |
|----------|--------|-------------|
| `generateAnglesForRun(runId, serviceClient)` | `/src/app/api/runs/[id]/angles/route.ts` lines 22-176 | Fetches run context, calls AI, stores artifact |
| `generateStoryboardForRun(runId, serviceClient)` | `/src/app/api/runs/[id]/storyboard/route.ts` lines 19-217 | Fetches angles, calls AI, stores artifact |
| `generateContentForRun(runId, serviceClient)` | `/src/app/api/runs/[id]/content/route.ts` lines 23-520 | Handles all format types, stores content_output |

Each function should accept an optional `supabaseClient` parameter so the automation route can pass a service client (RLS bypass) while the wizard routes continue using the cookie-based client.

**Create**: `/src/lib/automation/article-selector.ts`

```typescript
export async function selectArticle(
  criteria: SelectionCriteria,
  publisherId: string,
  serviceClient: SupabaseClient
): Promise<NewsArticle | null>
```

Query logic:
- Filter by `source_type = 'editorial'` OR `publisher_id = publisherId`
- Filter by `categories` (if specified): `.in('category', criteria.categories)`
- Filter by `recency_hours`: `.gte('date', cutoffDate)`
- Filter by `min_trending_velocity`: map `low/medium/high` to ordering preference
- Keyword matching: `.or()` with `title.ilike.%keyword%` for each keyword
- Order by: `date DESC` (most recent first), then `trending_velocity` priority
- Limit 1

V1: Simple scoring. No AI costs for article selection.

**Create**: `/src/lib/automation/angle-selector.ts`

```typescript
export async function selectBestAngle(
  angles: AngleMenu,
  lensMarkdown: string
): Promise<number>
```

- Extra AI call (~128 tokens) to select the angle most aligned with House Lens
- Temperature: 0.3 (deterministic)
- Returns zero-based index

#### Phase 2: Create Execution Route

**Create**: `/src/app/api/automation/execute/route.ts`

```typescript
export async function POST(request: NextRequest) {
  // 1. Auth: verify X-Automation-Secret header
  const secret = request.headers.get('x-automation-secret')
  if (secret !== process.env.AUTOMATION_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  // 2. Find automations due to run
  const dueAutomations = await getDueAutomations(serviceClient)

  // 3. Execute each sequentially
  const results = []
  for (const automation of dueAutomations) {
    const result = await executeAutomation(automation, serviceClient)
    results.push(result)
  }

  return NextResponse.json({ success: true, executed: results.length })
}
```

**Scheduling logic** (`getDueAutomations`):
- Query `automations` where `status = 'active'`
- For hourly: run if `last_run_at` is NULL or more than 1 hour ago
- For daily: run if current hour (in user's timezone) matches `schedule_time` hour AND `last_run_at` is NULL or more than 23 hours ago
- Skip if a run is currently in progress (check `runs` table for `status = 'generating'` with `automation_id`)

**Execution logic** (`executeAutomation`):
- Wrap in try/catch — failures create error notification, don't crash the loop
- Skip if no matching article found (no notification, just log)
- Skip if no House Lens configured (create notification: "Set up your House Lens to enable automation")
- On success: create notification with article title, format, and link to content

**Add column**: `automation_id` to `runs` table (nullable FK → automations.id) to track which runs were auto-generated vs. manual.

#### Phase 3: Set Up pg_cron Trigger

**Supabase SQL migration**:

```sql
-- Enable extensions (if not already)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Schedule: run every hour at :00
SELECT cron.schedule(
  'automation-scheduler',
  '0 * * * *',
  $$
  SELECT net.http_post(
    url := current_setting('app.settings.app_url') || '/api/automation/execute',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Automation-Secret', current_setting('app.settings.automation_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
```

**Environment setup**:
- Add `AUTOMATION_SECRET` to `.env.local` and Vercel environment variables
- Configure Supabase `app.settings.automation_secret` and `app.settings.app_url` via `ALTER DATABASE` or Supabase dashboard

#### Phase 4: Notification System UI

**Create**: `/src/app/api/notifications/route.ts`
- `GET`: Fetch notifications for authenticated user, ordered by `created_at DESC`, limit 20
- `PATCH`: Mark notification(s) as read (`is_read = true`)

**Create**: `/src/components/notifications/NotificationBell.tsx`
- Bell icon in dashboard header
- Unread count badge
- Dropdown with recent notifications
- Click notification → navigate to the related run in History

**Modify**: `/src/app/dashboard/layout.tsx`
- Add `<NotificationBell />` to the header/nav

**Modify**: `/src/app/dashboard/automations/page.tsx`
- Remove "Automation Logic Coming Soon" banner (line ~189)
- Add last run status/time to each automation card
- Show link to most recent generated content

#### Phase 5: Edge Cases & Guards

**Duplicate article prevention**:
- Before creating a run, check if the same `news_id` + `automation_id` combination already has a completed run in the last 24 hours
- If yes, skip (don't generate duplicate content for the same article)

**Concurrency guard**:
- At the start of `executeAutomation`, check if there's already a run with `status = 'generating'` for this automation
- If yes, skip (previous run still in progress)

**Missing lens guard**:
- If user has no lens with `is_current = true AND is_definitive = true`, skip and create notification

**No articles guard**:
- If no articles match criteria, skip silently (no notification — this is expected when criteria are narrow)

**API failure handling**:
- Each AI call wrapped in try/catch
- On failure: mark run as `failed`, create error notification, continue to next automation
- V1: No retry (skip to next cycle). V2: Add retry with backoff.

## Technical Considerations

### Auth Pattern
- pg_net calls have no user session — use shared secret + `createServiceClient()`
- All DB operations in the automation route use service client (bypasses RLS)
- Secret stored in Supabase config (`app.settings`) and Vercel env vars

### Performance
- Sequential execution: 50 users x 90s worst case = 75 minutes per hourly cycle
- This fits within the 1-hour window. If it doesn't scale, add pg-boss job queue later.
- Each AI call: 10-30s. Full pipeline per automation: 30-90s.

### Database Changes
- **New column**: `runs.automation_id UUID REFERENCES automations(id)` (nullable)
- **New index**: `idx_runs_automation_id ON runs(automation_id) WHERE automation_id IS NOT NULL`
- **Notification RLS**: SELECT/UPDATE where `publisher_id = auth.uid()`. INSERT via service role only.

### Existing Code Impact
- Existing API routes for angles/storyboard/content need refactoring to extract core logic into importable functions
- The routes themselves become thin wrappers that call the extracted functions with cookie-based auth
- Wizard flow is unaffected — same functions, same behavior

## Acceptance Criteria

### Functional Requirements
- [ ] Active automations execute on their configured schedule (hourly or daily at specified time)
- [ ] Article selection respects all criteria: categories, keywords, trending velocity, recency
- [ ] AI generates angles and auto-selects the best one based on House Lens alignment
- [ ] Full content pipeline runs: angles → storyboard → content → images (for carousel)
- [ ] Generated content appears in user's History (`/dashboard/library`)
- [ ] User receives in-app notification when content is ready
- [ ] Automation stats update: `last_run_at`, `run_count`
- [ ] "Coming Soon" banner removed from automations page

### Edge Case Requirements
- [ ] Gracefully handles: no matching articles, no House Lens, AI failures
- [ ] Does not generate duplicate content for the same article within 24 hours
- [ ] Does not start a new run if previous run is still generating
- [ ] Timezone-aware daily scheduling works correctly

### Non-Functional Requirements
- [ ] pg_cron trigger fires reliably every hour
- [ ] Shared secret auth prevents unauthorized execution
- [ ] Service client used for all DB operations (no RLS issues)
- [ ] Error notifications created for failed runs (not silent failures)

## Dependencies & Risks

| Dependency | Risk | Mitigation |
|-----------|------|-----------|
| pg_cron/pg_net extensions | May not be available on Supabase free tier | Verify extension availability; fallback: external cron service calling the route |
| OpenRouter API | Rate limits or downtime during batch execution | Sequential execution provides natural throttling; error handling per automation |
| Vercel function timeout | Unlikely based on production evidence, but possible under load | Monitor; if needed, add `maxDuration` config or switch to streaming |
| n8n availability | Image generation depends on n8n being up | Fire-and-forget pattern means content is still saved; images arrive later |

## Files to Create/Modify

### New Files
| File | Purpose |
|------|---------|
| `src/lib/automation/pipeline.ts` | Extracted content generation functions |
| `src/lib/automation/article-selector.ts` | Article selection algorithm |
| `src/lib/automation/angle-selector.ts` | AI-driven angle selection |
| `src/lib/automation/scheduler.ts` | getDueAutomations + timezone logic |
| `src/app/api/automation/execute/route.ts` | Main execution endpoint |
| `src/app/api/notifications/route.ts` | Notification CRUD |
| `src/components/notifications/NotificationBell.tsx` | Notification UI |
| `supabase/migrations/XXXXXXX_add_automation_execution.sql` | DB migration |

### Modified Files
| File | Change |
|------|--------|
| `src/app/api/runs/[id]/angles/route.ts` | Extract core logic to pipeline.ts, keep as thin wrapper |
| `src/app/api/runs/[id]/storyboard/route.ts` | Extract core logic to pipeline.ts, keep as thin wrapper |
| `src/app/api/runs/[id]/content/route.ts` | Extract core logic to pipeline.ts, keep as thin wrapper |
| `src/app/dashboard/layout.tsx` | Add NotificationBell component |
| `src/app/dashboard/automations/page.tsx` | Remove "Coming Soon" banner, add run status |
| `src/components/automations/AutomationCard.tsx` | Show last run result |
| `src/types/database.ts` | Add automation_id to Run interface |

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-02-12-automation-scheduler-brainstorm.md`
- Architecture: `docs/ARCHITECTURE.md` (lines 298-321 for automation/notification schemas)
- n8n integration: `docs/N8N-INTEGRATION.md`
- Service client: `src/lib/supabase/server.ts` (lines 38-50)
- Automation CRUD: `src/app/api/automations/route.ts`
- Content pipeline: `src/app/api/runs/[id]/content/route.ts`
- Lens loading: `src/app/dashboard/create/page.tsx` (lines 26-43)

### Key Patterns to Follow
- Versioning: `is_active`/`is_current` flags with `version_number++` (see artifacts/content_outputs)
- Privacy filter: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` on news queries
- n8n webhook: fire-and-forget via `/api/webhook/n8n-images` proxy
- Error handling: surface actual error messages, don't gate display on `!error`
