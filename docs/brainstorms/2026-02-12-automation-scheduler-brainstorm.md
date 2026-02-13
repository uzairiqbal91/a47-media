# Automation Scheduler Architecture

**Date**: February 12, 2026
**Status**: Brainstorm complete
**Scope**: Automation scheduler for scheduled content generation
**Out of scope**: Replacing n8n (curation pipeline + image generation stay as-is)

---

## What We're Building

A background automation system where users schedule recurring content generation jobs. The system selects articles matching user-defined criteria, runs the full AI content pipeline (angles, storyboard, content), triggers n8n for image generation, and notifies the user when content is ready for review.

### User Flow
1. User configures automation: schedule (hourly/daily), timezone, selection criteria (categories, keywords, trending velocity, recency)
2. System triggers at the scheduled time
3. AI selects best matching article from `news` table
4. AI generates angle using the user's House Lens
5. AI generates storyboard and content
6. n8n webhook triggered for graphic image generation (existing flow)
7. Results saved to `content_outputs` (appears in History)
8. In-app notification tells the user content is ready

### Existing Infrastructure
- **UI already exists**: `/dashboard/automations` has full CRUD for automation preferences
- **DB schema exists**: `automations` table with `schedule_type`, `schedule_time`, `timezone`, `selection_criteria`, `format_spec_id`
- **AI pipeline exists**: API routes for angles, storyboard, and content generation are working in production on Vercel
- **n8n image generation exists**: Fire-and-forget webhook + DB trigger pattern

---

## Why This Approach

### Architecture: pg_cron + Next.js API Route

```
pg_cron (Supabase, runs every hour)
  |
  v
pg_net HTTP POST → /api/automation/execute
  |
  v
API route:
  1. Query automations table for jobs due to run
  2. For each automation:
     a. Query news with user's selection_criteria
     b. Load user's House Lens from brand_kits
     c. Call AI: generate angles (reuse existing logic)
     d. Call AI: generate storyboard (reuse existing logic)
     e. Call AI: generate content (reuse existing logic)
     f. Trigger n8n webhook for images (existing fire-and-forget)
     g. Insert into notifications table
  3. Update automation.last_run_at + increment run_count
```

### Why pg_cron + API route (not alternatives)

| Considered | Why not |
|-----------|---------|
| **Supabase Edge Functions** | Unnecessary — API routes work fine on Vercel with no timeout issues (confirmed in production) |
| **Separate Worker service** | Over-engineering — no timeout constraints to work around, no need for separate infrastructure |
| **Vercel Cron** | Hobby plan limits to 1 daily cron job. pg_cron has no limits and supports hourly schedules |
| **n8n for orchestration** | Would require passing all user context (House Lens, selection criteria) to n8n. Content generation logic already lives in Next.js API routes — n8n would just be a middleman |
| **Chained Edge Functions** | Built around a timeout problem that doesn't exist. Adds state machine complexity for no benefit |

### Key insight that simplified everything
The AI content generation pipeline (30-90s of sequential AI calls) **already works on Vercel Hobby** without timeout issues. No special streaming, Edge Runtime, or timeout configuration is needed. This eliminates the need for a separate execution layer.

---

## Key Decisions

### 1. Scope: Automation only, keep n8n
- n8n continues handling news curation (RSS pipeline) and image generation (webhook)
- Only the automation scheduler is new
- Can revisit n8n replacement later if maintenance burden increases

### 2. Execution: Reuse existing API route logic
- The content generation pipeline (angles, storyboard, content) already works
- New `/api/automation/execute` route orchestrates the full flow per automation
- No code duplication — import and call the same functions the wizard uses

### 3. Triggering: pg_cron via Supabase
- `pg_cron` schedules a recurring job (e.g., every hour at :00)
- `pg_net` makes an HTTP POST to the API route
- API route checks which automations are due based on `schedule_type`, `schedule_time`, and `timezone`
- No new infrastructure required — pg_cron is a Supabase extension

### 4. Scheduling: Hourly/daily (existing schema)
- Matches the existing `automations.schedule_type` enum: `'hourly' | 'daily'`
- Daily automations run at `schedule_time` in the user's `timezone`
- Hourly automations run every hour
- No complex cron expressions needed

### 5. Notifications: In-app only (V1)
- INSERT into a `notifications` table when content is ready
- Dashboard shows notification badge/bell
- Email notifications can be layered on later as a user preference

### 6. No new infrastructure
- No Redis, no separate Worker, no Edge Functions
- pg_cron (already in Supabase) + one new API route + one new notifications table

---

## Open Questions

1. **Article selection algorithm**: How to rank articles when multiple match the criteria? Simple scoring (recency + trending velocity) or AI-driven selection?
2. **Conflict handling**: What if two automations for the same user select the same article? Skip, or generate with different formats/angles?
3. **Failure strategy**: If an AI call fails mid-pipeline, retry the whole run or skip until next cycle?
4. **Rate limiting**: If 50 users all have hourly automations, that's 50 sequential pipeline runs per hour (~50-75 minutes of AI calls). Should the dispatcher run automations in parallel (faster but higher API costs) or sequentially (slower but predictable)?
5. **pg_net auth**: How to authenticate the pg_net HTTP call to the API route? Options: shared secret in headers, Supabase service role token, or IP allowlist.
6. **Notification table schema**: What fields? `(id, user_id, type, title, body, link, read, created_at)`?

---

## Migration Path (Future)

If the platform scales beyond what this simple architecture handles:

1. **Multiple users with hourly schedules**: Add a job queue (pg-boss, uses PostgreSQL) for concurrency control
2. **Need to replace n8n**: Migrate curation pipeline into a new API route or background job
3. **Move to AWS**: API route logic moves to ECS/Lambda, pg_cron replaced by EventBridge, Supabase replaced by RDS
4. **Need Worker service**: Extract backend logic into a separate service when Next.js becomes the bottleneck

The current design doesn't prevent any of these — it's the simplest thing that works now with a clear upgrade path.
