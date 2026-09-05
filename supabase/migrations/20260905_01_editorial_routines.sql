-- ENG-531 (ENG-529 U1) — the daily editorial routine's plan row and its lifecycle.
--
-- NOT APPLIED ANYWHERE YET. Apply with `scripts/eng531-apply-migration.sh` (staging first).
--
-- ─── What this is for ───
--
-- Every morning an unattended run reads a client's feeds and the trending scan and proposes the
-- day's two-to-four pieces. A card shows them; the client keeps / swaps / drops each pick and taps
-- Confirm. At 11:00 client-local an unanswered card confirms ITSELF, except picks the agent flagged
-- as risky, which are held. An execution run then makes and publishes the effective picks.
--
-- Those are three separate pieces of work (a cron, a browser, another cron) joined by a durable
-- row, NOT one long-running agent. `ask_operator` is `headless: 'forbidden'` precisely because a
-- cron must not begin a wait for a human who does not exist; the plan row is what replaces that
-- wait. Which means the whole lifecycle has to be readable FROM THE ROW ALONE — a plan whose state
-- is inferred from an agent task's status is wrong the first time a run dies.
--
-- ─── The claim ───
--
-- `daily_plans (routine_id, plan_date)` UNIQUE is the morning run's claim mechanism, the same shape
-- as `guideline_regen_runs`' one-running index (20260826_02): the run INSERTS first and reads a
-- `23505` as "someone already claimed today", rather than asking "does today's plan exist?" and
-- then writing. Vercel crons are UTC and are not serialised, so two sweeps in the same minute is a
-- normal event, not a fault.
--
-- ─── Two constraints that are not in the plan document, and why they are here ───
--
--   * `editorial_routines_deadline_after_morning` — the deadline is computed as a time on the SAME
--     local date as the morning run (`deadlineAtFor` in src/lib/editorial/time.ts). A routine with
--     a deadline at or before its morning time would produce a card that is already past its
--     deadline the instant it is written, and the sweep would confirm it unread on day one.
--   * `editorial_routines_slot_times_present` — `slotAtFor` needs at least one slot, and a routine
--     with none can propose pieces that can never be scheduled.
--
-- Both refuse a configuration that no surface should offer; if one turns out to block a real client
-- setup, drop it by name rather than working around it in application code.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- editorial_routines — one per workspace. The settings the morning run and the sweep read.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.editorial_routines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- ONE routine per workspace (D2: the setup interview produces one daily routine, not several
  -- automations). The UNIQUE is what makes `upsertRoutine` an upsert rather than a race.
  client_workspace_id uuid NOT NULL UNIQUE REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- The publisher/credit account the routine acts as: the workspace's `created_by` at creation.
  -- Attribution AND the notification target — the morning card's bell row is written against this
  -- user. It is NOT authorisation: every side-effecting route still reauthorises the human actor.
  owner_user_id uuid NOT NULL REFERENCES auth.users(id),

  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'archived')),

  -- Workspaces have no timezone column of their own (only `automations` and `publishers` do), so
  -- the routine carries its own. Asia/Dubai is the home market and the deadline in D14.
  timezone text NOT NULL DEFAULT 'Asia/Dubai',
  morning_time time NOT NULL DEFAULT '08:30',
  deadline_time time NOT NULL DEFAULT '11:00',
  slot_times time[] NOT NULL DEFAULT '{13:00,17:00,21:00}',

  -- D13: three a day is a CAPACITY limit, not a target; four is the playbook's hard cap.
  max_pieces int NOT NULL DEFAULT 3 CHECK (max_pieces BETWEEN 1 AND 4),

  -- §7's second cheap protection: the most an UNREAD day may publish. 0 means silence publishes
  -- nothing, which is a legitimate setting for a client who wants the card to be a real gate.
  silence_cap int NOT NULL DEFAULT 3 CHECK (silence_cap BETWEEN 0 AND 4),

  publish_enabled boolean NOT NULL DEFAULT true,
  platforms text[] NOT NULL DEFAULT '{instagram}',

  -- ENG-482 measured Instagram and TikTok as unreadable without a paid data provider, and LinkedIn
  -- as dating late-2025 content as current. X and Reddit are what work.
  scan_platforms text[] NOT NULL DEFAULT '{x,reddit}',

  format_preferences jsonb NOT NULL DEFAULT '{"prefer_clip_reel": true}'::jsonb,

  -- D9's four topic classes, off by default. U7 ALSO mirrors these into the editorial guideline's
  -- `banned_beats` as lines prefixed `Routine off-limits:` so the writer sees them, but THIS column
  -- is authoritative for the morning run's gates.
  off_limits jsonb NOT NULL DEFAULT
    '{"war_conflict":true,"politics_elections":true,"religion_beyond_practical":true,"private_individuals_crime":true}'::jsonb,

  -- §8: "we have their permission" is true of the accounts A47 has arrangements with and of nobody
  -- else. Footage from outside this list is a human decision, never an automatic fetch.
  -- [{platform, handle, permission_note, added_by, added_at}]
  cleared_footage_accounts jsonb NOT NULL DEFAULT '[]'::jsonb,

  weekend_max_pieces int NOT NULL DEFAULT 2 CHECK (weekend_max_pieces BETWEEN 0 AND 4),

  -- §7's first cheap protection: a pause switch, so "I'm away this week" and "I did not open the
  -- card" are different states. Archiving a workspace already stops its automations; this stops a
  -- routine without touching the workspace.
  paused_at timestamptz,
  paused_by uuid,
  pause_reason text,

  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- Cheap idempotency markers for the two crons. NOT the authority — the plan row's UNIQUE and the
  -- weekly review's UNIQUE are — but they let a sweep skip a routine without a second query.
  last_morning_run_date date,
  last_weekly_review_week date,

  CONSTRAINT editorial_routines_deadline_after_morning CHECK (deadline_time > morning_time),
  CONSTRAINT editorial_routines_slot_times_present CHECK (cardinality(slot_times) >= 1)
);

COMMENT ON TABLE public.editorial_routines IS
  'ENG-531 (ENG-529 U1) — one daily editorial routine per client workspace: when it runs, what it may propose, what silence may publish, and what is off limits. Sources are NOT here; they are rows in workspace_feed_sources.';

CREATE INDEX IF NOT EXISTS editorial_routines_active_idx
  ON public.editorial_routines (client_workspace_id)
  WHERE status = 'active';

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- daily_plans — one per routine per local date. The contract between the three runs.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.daily_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id uuid NOT NULL REFERENCES public.editorial_routines(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- The LOCAL date in `timezone`, never a UTC date. The zone is copied onto the row rather than
  -- read back through the routine, so a client who changes timezone in October does not retroactively
  -- move every past plan's day boundary.
  plan_date date NOT NULL,
  timezone text NOT NULL,

  --   planning   the morning run is in flight (reaper: >20 min old and still here -> failed)
  --   proposed   the card is live and answerable
  --   confirmed  decisions are locked, by a human or by the 11:00 silence sweep
  --   executing  at least one effective piece is being made or scheduled
  --   completed  every effective piece reached a terminal execution state
  --   cancelled  the routine was paused or archived before execution
  --   empty      a thin day: nothing was worth proposing (a real outcome, not a failure)
  --   failed     the morning run itself failed
  status text NOT NULL DEFAULT 'planning'
    CHECK (status IN ('planning', 'proposed', 'confirmed', 'executing', 'completed', 'cancelled', 'empty', 'failed')),

  -- `(routine_id, plan_date)` UNIQUE is permanent, which means a morning run that CRASHED would
  -- otherwise lose the day for good: the failed row holds the claim and no retry can take it. A
  -- `failed` plan that never proposed is reclaimed instead — CAS back to `planning` with this
  -- counter incremented, capped at 3 so a run that fails deterministically stops rather than
  -- burning a scan's vendor cost every minute until midnight.
  attempt int NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 3),

  thin_day boolean NOT NULL DEFAULT false,
  thin_day_reason text,

  -- 'silence' is the record that this day went out UNREAD. §7's third cheap protection depends on
  -- it: the weekly review counts these, and if the number is high then D5 is wrong and we can see it.
  confirmation_kind text CHECK (confirmation_kind IN ('human', 'silence')),
  confirmed_by uuid,
  confirmed_at timestamptz,

  -- Stamped at claim time from the routine's `deadline_time`. Frozen on the row so the sweep reads
  -- one number instead of recomputing timezone maths against a routine that may have been edited.
  deadline_at timestamptz NOT NULL,
  proposed_at timestamptz,
  completed_at timestamptz,

  -- weekday, holiday note, yesterday's output summary, scan summary per platform, candidate counts,
  -- model, cost. Shape: EditorialPlanContext in src/lib/editorial/types.ts.
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  failure_reason text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- THE CLAIM. The morning run inserts and reads 23505 as "already claimed today".
  CONSTRAINT daily_plans_routine_date_unique UNIQUE (routine_id, plan_date)
);

COMMENT ON TABLE public.daily_plans IS
  'ENG-531 (ENG-529 U1) — one day''s editorial plan for one routine. (routine_id, plan_date) UNIQUE is the morning run''s claim: insert first, 23505 means already claimed.';

CREATE INDEX IF NOT EXISTS daily_plans_workspace_date_idx
  ON public.daily_plans (client_workspace_id, plan_date DESC);

-- The 11:00 sweep's index: every card still unanswered whose deadline has passed. `status` is the
-- partial predicate, NOT a leading key column — every row in this index already has that value, so
-- including it would only widen the tuple and stop `deadline_at` ordering the scan.
CREATE INDEX IF NOT EXISTS daily_plans_deadline_sweep_idx
  ON public.daily_plans (deadline_at)
  WHERE status = 'proposed';

-- The reaper's index: a plan left `planning` by a morning run that died is a card that never
-- appears, with nothing on screen saying so.
--
-- Keyed on `updated_at`, not `created_at`, because a plan can ENTER `planning` more than once — a
-- reclaimed attempt (see `attempt`) is a fresh run and deserves its own 20 minutes. On `created_at`
-- the second attempt would inherit the first one's age and be reaped the moment it started.
CREATE INDEX IF NOT EXISTS daily_plans_stale_planning_idx
  ON public.daily_plans (updated_at)
  WHERE status = 'planning';

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- daily_plan_items — the picks, the backups, the rejections, the parked stories.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.daily_plan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.daily_plans(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  --   pick      proposed for today
  --   backup    researched, swappable in for a pick (D8)
  --   rejected  passed over, with the gate that failed (D6 — the audit surface)
  --   parked    worth watching, not today
  kind text NOT NULL CHECK (kind IN ('pick', 'backup', 'rejected', 'parked')),

  -- Ordering WITHIN a kind. Deliberately NOT unique: a backup swapped in INHERITS the position of
  -- the pick it replaced, so two rows legitimately share (plan_id, position) across kinds.
  position int NOT NULL,

  headline text NOT NULL,
  angle text,
  bucket text CHECK (bucket IN ('daily_brief', 'gcc_hustle', 'global_footprint', 'local_flavor')),
  format text CHECK (format IN ('carousel', 'single_card', 'clip_reel', 'video_brief')),
  slide_count int,

  -- The routine's slot the piece publishes in, and that slot resolved to an instant for THIS plan
  -- date in the plan's zone. Both, because the sweep compares an instant while the card shows a
  -- local time, and recomputing one from the other in two places is how they start disagreeing.
  slot_time time,
  slot_at timestamptz,

  -- [{title, url, publisher, published_at, feed_article_id}]. NEVER a social host: a trending-scan
  -- lead is a lead, and `SOCIAL_HOST_SUFFIXES` marks those hosts as LESS trusted, not more.
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- Plain language, in the team's own words — "it costs residents money, both papers carry it, and
  -- it starts before the weekend" — not a score. A client has to be able to DISAGREE with a reason.
  reason text NOT NULL,
  scores jsonb,

  -- §7's narrowing: a risk-flagged pick does NOT auto-publish on silence. It is held, and the
  -- client is told it was held.
  risk_flag boolean NOT NULL DEFAULT false,
  risk_note text,

  -- {facts_available, footage: {status, source_post_url, source_account, credit_line, clip_url,
  --  clip_storage_path, licence_note, supplied_by, supplied_at}}
  material jsonb NOT NULL DEFAULT '{}'::jsonb,

  rejection_gate text,
  rejection_reason text,

  -- The client's answer on the card. NULL means "not answered" and is treated as `keep` at
  -- confirmation — the default is ACTION (§8a: the library's default was that nothing happened).
  decision text CHECK (decision IN ('keep', 'swap', 'drop')),
  swapped_with_item_id uuid REFERENCES public.daily_plan_items(id) ON DELETE SET NULL,
  swapped_from_item_id uuid REFERENCES public.daily_plan_items(id) ON DELETE SET NULL,
  decided_by uuid,
  decided_at timestamptz,

  -- §7: every auto-approved piece is RECORDED as auto-approved. This is the field the weekly
  -- review counts to answer "how many days went out unread".
  auto_approved boolean NOT NULL DEFAULT false,

  execution_status text NOT NULL DEFAULT 'pending'
    CHECK (execution_status IN ('pending', 'held', 'queued', 'making', 'made', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  held_reason text,

  content_output_id uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,

  -- `agent_tasks` carries no automation id and `runs.automation_id` is never stamped by the agent
  -- runner, so the piece has to record its own task. Deliberately NOT a foreign key: a task row can
  -- be pruned, and losing the pointer must not delete the plan item's history.
  agent_task_id uuid,

  -- What was actually produced. A plan that said `clip_reel` and delivered a carousel is a silent
  -- failure of the whole premise (U4's trap), so the mismatch is stored, not inferred.
  format_delivered text,

  made_at timestamptz,
  publish_scheduled_at timestamptz,
  published_at timestamptz,

  -- TEXT, not uuid. `content_output_posts.id` is a uuid today, but the identifier that actually
  -- has to survive here is Post for Me's — `sp_...`, a prefixed string — and settlement records
  -- whichever one it got. A uuid column rejects the vendor id outright, at the end of a publish
  -- that already happened, which is the worst possible moment to lose the pointer to it.
  post_id text,
  published_url text,
  failure_reason text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.daily_plan_items IS
  'ENG-531 (ENG-529 U1) — one line on the morning card: a pick, a backup, a passed-over story with the gate it failed, or a parked one. Effective picks = kind=pick with decision keep/NULL, plus backups with swapped_from_item_id set.';

CREATE INDEX IF NOT EXISTS daily_plan_items_plan_kind_position_idx
  ON public.daily_plan_items (plan_id, kind, position);

-- The execution/publish sweep's index: everything queued or in flight, by the instant it is due.
CREATE INDEX IF NOT EXISTS daily_plan_items_execution_slot_idx
  ON public.daily_plan_items (execution_status, slot_at)
  WHERE execution_status IN ('queued', 'making', 'made', 'scheduled', 'publishing');

CREATE INDEX IF NOT EXISTS daily_plan_items_workspace_idx
  ON public.daily_plan_items (client_workspace_id, created_at DESC);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- daily_plan_events — the audit trail. Every decision, auto-approval, hold, publish and failure.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.daily_plan_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.daily_plans(id) ON DELETE CASCADE,

  -- SET NULL, not CASCADE. This is an AUDIT TRAIL: "the client dropped this pick" and "this piece
  -- was held on silence" are facts about a day, and deleting the item they name must not delete the
  -- record that it happened. The `payload` carries the headline, so a null `item_id` still reads.
  item_id uuid REFERENCES public.daily_plan_items(id) ON DELETE SET NULL,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- proposed, decision_set, confirmed_human, confirmed_silence, held, execution_queued, made,
  -- format_mismatch, scheduled, published, publish_failed, cancelled, footage_supplied, paused,
  -- resumed, … DELIBERATELY NOT A CHECK: later units add event types, and a CHECK here would mean
  -- a migration per new kind of thing that can happen to a plan. The TypeScript union in
  -- src/lib/editorial/types.ts is where the vocabulary is written down.
  event_type text NOT NULL,

  -- 'silence' is its OWN actor, distinct from 'system'. A piece that went out because nobody
  -- answered is not the same event as one a cron produced on a human's recorded instruction, and
  -- the whole of §7's risk acceptance rests on being able to tell them apart afterwards.
  actor_kind text NOT NULL CHECK (actor_kind IN ('human', 'system', 'silence')),
  actor_user_id uuid,

  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.daily_plan_events IS
  'ENG-531 (ENG-529 U1) — append-only audit trail for a daily plan. actor_kind distinguishes a human decision from a cron''s and from the 11:00 silence sweep''s.';

CREATE INDEX IF NOT EXISTS daily_plan_events_plan_created_idx
  ON public.daily_plan_events (plan_id, created_at);

CREATE INDEX IF NOT EXISTS daily_plan_events_item_idx
  ON public.daily_plan_events (item_id, created_at)
  WHERE item_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- editorial_routine_runs — what each run of each routine did. The record U8 reads.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.editorial_routine_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id uuid NOT NULL REFERENCES public.editorial_routines(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- NULL for a run that failed before it could claim a plan (and for a weekly review, which spans
  -- days rather than belonging to one).
  plan_id uuid REFERENCES public.daily_plans(id) ON DELETE SET NULL,

  kind text NOT NULL
    CHECK (kind IN ('morning', 'execution', 'deadline_sweep', 'publish', 'weekly_review')),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'failed', 'skipped')),

  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,

  -- Credits and vendor calls. The trending scan alone is metered before the vendor call at roughly
  -- $0.02-$0.04 and an EMPTY result is charged too, so a routine's standing daily cost is a real
  -- number that has to be recoverable per run (§11 Q1/Q7).
  cost jsonb
);

COMMENT ON TABLE public.editorial_routine_runs IS
  'ENG-531 (ENG-529 U1) — one execution of one routine cron (morning, execution, deadline sweep, publish, weekly review), with its summary and its cost.';

CREATE INDEX IF NOT EXISTS editorial_routine_runs_routine_started_idx
  ON public.editorial_routine_runs (routine_id, started_at DESC);

CREATE INDEX IF NOT EXISTS editorial_routine_runs_plan_idx
  ON public.editorial_routine_runs (plan_id, started_at DESC)
  WHERE plan_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- editorial_weekly_reviews — the Sunday report, one per routine per week.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.editorial_weekly_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id uuid NOT NULL REFERENCES public.editorial_routines(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- MONDAY of the week reported on. `weekStartFor` in src/lib/editorial/time.ts is the one place
  -- that derives it; the UNIQUE below is the weekly cron's claim, the same shape as the plan's.
  week_start date NOT NULL,

  generated_at timestamptz NOT NULL DEFAULT now(),

  -- CUMULATIVE, never a week in isolation (U8's trap). Includes the unread-day count and an
  -- explicit "reach is not available" — Post for Me exposes no analytics, so a report that omits
  -- reach reads like zero reach.
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT editorial_weekly_reviews_routine_week_unique UNIQUE (routine_id, week_start)
);

COMMENT ON TABLE public.editorial_weekly_reviews IS
  'ENG-531 (ENG-529 U1) — one cumulative weekly review per routine per Monday-starting week. (routine_id, week_start) UNIQUE is the weekly cron''s claim.';

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- updated_at
--
-- `public.update_updated_at_column()` already exists in the baseline (it drives `client_workspaces`,
-- `agent_tasks`, `presenters` and six more) and is a plain `NEW.updated_at = now()` trigger, not
-- SECURITY DEFINER, so it needs no privilege work. Reused rather than re-declared: a second copy of
-- one line is how two tables' timestamps start meaning different things.
--
-- DROP-then-CREATE rather than `CREATE OR REPLACE TRIGGER`, so a re-run of this file is a clean
-- no-op on every Postgres version.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

DROP TRIGGER IF EXISTS set_editorial_routines_updated_at ON public.editorial_routines;
CREATE TRIGGER set_editorial_routines_updated_at
  BEFORE UPDATE ON public.editorial_routines
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_daily_plans_updated_at ON public.daily_plans;
CREATE TRIGGER set_daily_plans_updated_at
  BEFORE UPDATE ON public.daily_plans
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_daily_plan_items_updated_at ON public.daily_plan_items;
CREATE TRIGGER set_daily_plan_items_updated_at
  BEFORE UPDATE ON public.daily_plan_items
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- RLS: creator-or-staff READ, service-role writes, nothing else.
--
-- The same shape and the same effective resolution as `agent_task_questions` (20260901_01) and
-- `guideline_regen_runs` (20260826_02). No INSERT/UPDATE/DELETE policy for `authenticated`, on
-- purpose: RLS denies by default, and every write on these tables comes from a cron or an API route
-- running on the service client AFTER it has reauthorised the human actor.
--
-- REVOKE as well as RLS, because RLS does not police TRUNCATE and because these reads reach the
-- browser through routes, never through direct table access.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.editorial_routines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS editorial_routines_creator_or_staff_select ON public.editorial_routines;
CREATE POLICY editorial_routines_creator_or_staff_select
  ON public.editorial_routines FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = editorial_routines.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.editorial_routines FROM anon, authenticated;

ALTER TABLE public.daily_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_plans_creator_or_staff_select ON public.daily_plans;
CREATE POLICY daily_plans_creator_or_staff_select
  ON public.daily_plans FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = daily_plans.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.daily_plans FROM anon, authenticated;

ALTER TABLE public.daily_plan_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_plan_items_creator_or_staff_select ON public.daily_plan_items;
CREATE POLICY daily_plan_items_creator_or_staff_select
  ON public.daily_plan_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = daily_plan_items.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.daily_plan_items FROM anon, authenticated;

ALTER TABLE public.daily_plan_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_plan_events_creator_or_staff_select ON public.daily_plan_events;
CREATE POLICY daily_plan_events_creator_or_staff_select
  ON public.daily_plan_events FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = daily_plan_events.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.daily_plan_events FROM anon, authenticated;

ALTER TABLE public.editorial_routine_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS editorial_routine_runs_creator_or_staff_select ON public.editorial_routine_runs;
CREATE POLICY editorial_routine_runs_creator_or_staff_select
  ON public.editorial_routine_runs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = editorial_routine_runs.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.editorial_routine_runs FROM anon, authenticated;

ALTER TABLE public.editorial_weekly_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS editorial_weekly_reviews_creator_or_staff_select ON public.editorial_weekly_reviews;
CREATE POLICY editorial_weekly_reviews_creator_or_staff_select
  ON public.editorial_weekly_reviews FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = editorial_weekly_reviews.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.editorial_weekly_reviews FROM anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- notifications.type — four new kinds.
--
-- The baseline constraint is `notifications_type_check` and it allows exactly
-- automation_complete | automation_failed | system. The notification bell renders
-- `preview_data.href`, so the deep link into the card goes THERE and not into a new column.
--
-- Dropped BY NAME and re-added, per the house rule. An unrecognised type would otherwise be
-- rejected at insert with a 23514 inside `notifyRoutine`, which is best-effort and swallows its
-- own errors — the morning card would simply never notify anyone and nothing would say why.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY[
    'automation_complete'::text,
    'automation_failed'::text,
    'system'::text,
    'morning_card_ready'::text,
    'morning_card_confirmed'::text,
    'morning_card_held'::text,
    'weekly_review_ready'::text
  ]));

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- Archiving a workspace STOPS its routine, in the database.
--
-- `20260830_01` put this rule in a trigger rather than in the archive route, and gave the reason:
-- `archived_at` has MORE THAN ONE WRITER — `archiveWorkspace()`, hand-run SQL, and any future admin
-- tool. A line in the route holds for the route; a trigger holds for all of them. The routine needs
-- the same protection and more urgently, because a routine that keeps running does not merely spend
-- credits — it PUBLISHES to a client's live Instagram account, unattended, after the client
-- relationship has been ended.
--
-- Extended by CREATE OR REPLACE, keeping the automation body verbatim, so archiving remains ONE
-- trigger on one transition. A second trigger on the same event would be a second thing to remember
-- and a second thing to forget.
--
-- One-way, exactly as before: UNARCHIVING DOES NOT RESUME. Resuming a routine is a decision to
-- start publishing again, and nothing here can know whether the settings on an archived routine are
-- the ones anyone still wants. `setRoutineStatus` refuses to move a routine out of `archived` for
-- the same reason.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.client_workspaces_pause_automations_on_archive()
RETURNS trigger AS $$
BEGIN
  -- ── Unchanged from 20260830_01 ──
  -- `status <> 'paused'` keeps the write to the rows that actually change, so an already-paused
  -- automation's `updated_at` is not disturbed (it would otherwise read as "edited when archived").
  UPDATE public.automations
     SET status = 'paused',
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status <> 'paused';

  -- ── ENG-531: the daily editorial routine ──
  -- ARCHIVED, not paused. A paused routine is one a client means to resume; an archived workspace
  -- has no client to resume it.
  UPDATE public.editorial_routines
     SET status = 'archived',
         paused_at = now(),
         pause_reason = 'workspace archived',
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status <> 'archived';

  -- The SQL twin of `cancelUnexecutedItems`. Items first: the plan's own status is what the item
  -- predicate does NOT depend on, so cancelling plans first would leave the items unreachable
  -- through this join.
  --
  -- `pick` and `backup` only — a rejection is a record of a story we passed over, and "cancelled"
  -- says nothing true about it. Terminal execution states are left alone: a piece that already went
  -- out cannot be un-published by a status column.
  UPDATE public.daily_plan_items i
     SET execution_status = 'cancelled',
         failure_reason = 'workspace archived',
         updated_at = now()
    FROM public.daily_plans p
   WHERE p.id = i.plan_id
     AND p.client_workspace_id = NEW.id
     AND i.kind IN ('pick', 'backup')
     AND i.execution_status NOT IN ('published', 'failed', 'cancelled');

  -- `failure_reason` is only written where there is none: a plan that failed for its own reason and
  -- is then swept up by an archive must keep the reason that explains what happened to it.
  UPDATE public.daily_plans
     SET status = 'cancelled',
         completed_at = now(),
         failure_reason = COALESCE(failure_reason, 'workspace archived'),
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status NOT IN ('completed', 'cancelled', 'empty', 'failed');

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

COMMENT ON FUNCTION public.client_workspaces_pause_automations_on_archive() IS
  'Stops everything a client workspace runs at the moment it is archived: pauses its automations (20260830_01) and archives its editorial routine, cancelling that routine''s unexecuted plans and pieces (ENG-531). One-way by design: unarchiving does not resume. SECURITY DEFINER so the stop lands regardless of which identity performed the archive.';

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project; keep the function out of
-- the Data API (CLAUDE.md / supabase-secdef-default-privileges). Re-asserted here because the
-- REPLACE above re-grants them.
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM anon;
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_pause_automations_on_archive() TO service_role;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. All six tables exist:
--      SELECT table_name FROM information_schema.tables
--       WHERE table_schema = 'public'
--         AND table_name IN ('editorial_routines','daily_plans','daily_plan_items',
--                            'daily_plan_events','editorial_routine_runs','editorial_weekly_reviews')
--       ORDER BY 1;                                                            -> 6 rows
-- 2. RLS is on and each has exactly one SELECT policy.
--    ⚠ Those six policies are INTENTIONALLY INERT while `REVOKE ALL` stands: with no table grant,
--    `authenticated` cannot reach the table at all and the policy is never consulted. That is the
--    house pattern (20260901_01 `agent_task_questions` is identical) — reads reach the browser
--    through service-role routes that reauthorise the actor, never through PostgREST. The policy is
--    kept so that the day a grant is added deliberately, the correct predicate is already in place
--    rather than being written under time pressure.
--      SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--       WHERE n.nspname='public' AND c.relname IN ('editorial_routines','daily_plans',
--         'daily_plan_items','daily_plan_events','editorial_routine_runs','editorial_weekly_reviews');
--                                                                              -> 6 rows, all true
--      SELECT polrelid::regclass, polname, polcmd FROM pg_policy
--       WHERE polrelid::regclass::text LIKE ANY (ARRAY['%editorial_%','%daily_plan%']);
--                                                                              -> 6 rows, all polcmd 'r'
-- 3. anon/authenticated hold NO table privilege on any of the six:
--      SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
--       WHERE table_schema='public' AND grantee IN ('anon','authenticated')
--         AND table_name IN ('editorial_routines','daily_plans','daily_plan_items',
--                            'daily_plan_events','editorial_routine_runs','editorial_weekly_reviews');
--                                                                              -> 0 rows
-- 4. The three unique claims:
--      SELECT conname FROM pg_constraint
--       WHERE conname IN ('editorial_routines_client_workspace_id_key',
--                         'daily_plans_routine_date_unique',
--                         'editorial_weekly_reviews_routine_week_unique');      -> 3 rows
-- 5. The indexes the crons read:
--      SELECT indexname FROM pg_indexes WHERE schemaname='public'
--        AND tablename IN ('editorial_routines','daily_plans','daily_plan_items',
--                          'daily_plan_events','editorial_routine_runs') ORDER BY 1;
--        -> includes daily_plans_deadline_sweep_idx, daily_plans_stale_planning_idx,
--           daily_plan_items_execution_slot_idx, daily_plan_items_plan_kind_position_idx,
--           daily_plan_events_plan_created_idx, editorial_routine_runs_routine_started_idx
-- 6. updated_at triggers on the three mutable tables:
--      SELECT tgname FROM pg_trigger WHERE NOT tgisinternal
--        AND tgname IN ('set_editorial_routines_updated_at','set_daily_plans_updated_at',
--                       'set_daily_plan_items_updated_at');                     -> 3 rows
-- 7. The widened notification types:
--      SELECT pg_get_constraintdef(oid) FROM pg_constraint
--       WHERE conname = 'notifications_type_check';
--        -> lists morning_card_ready, morning_card_confirmed, morning_card_held, weekly_review_ready
--      BEGIN;
--      INSERT INTO public.notifications (publisher_id, type, title, message)
--      VALUES ('<a real auth.users id>','morning_card_ready','t','m');          -> OK
--      INSERT INTO public.notifications (publisher_id, type, title, message)
--      VALUES ('<a real auth.users id>','not_a_type','t','m');                  -> ERROR 23514
--      ROLLBACK;
-- 8. The plan claim really is a claim (ALWAYS-ROLLED-BACK):
--      BEGIN;
--      INSERT INTO public.daily_plans (routine_id, client_workspace_id, plan_date, timezone, deadline_at)
--      VALUES ('<routine>','<ws>','2026-09-05','Asia/Dubai','2026-09-05T07:00:00Z');   -> OK
--      INSERT INTO public.daily_plans (routine_id, client_workspace_id, plan_date, timezone, deadline_at)
--      VALUES ('<routine>','<ws>','2026-09-05','Asia/Dubai','2026-09-05T07:00:00Z');   -> ERROR 23505
--      ROLLBACK;
-- 9. A client cannot write one (ALWAYS-ROLLED-BACK txn under forged claims):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      SET LOCAL ROLE authenticated;
--      SELECT count(*) FROM public.daily_plans;                                 -> ERROR 42501
--      ROLLBACK;
-- 10. `post_id` is TEXT and `attempt` exists with its cap:
--      SELECT column_name, data_type FROM information_schema.columns
--       WHERE table_name='daily_plan_items' AND column_name='post_id';          -> text
--      SELECT column_name, column_default FROM information_schema.columns
--       WHERE table_name='daily_plans' AND column_name='attempt';               -> 1
--      BEGIN;
--      UPDATE public.daily_plans SET attempt = 4 WHERE id = '<plan>';           -> ERROR 23514
--      ROLLBACK;
-- 11. The audit trail SURVIVES its item (ON DELETE SET NULL, not CASCADE):
--      BEGIN;
--      DELETE FROM public.daily_plan_items WHERE id = '<item with events>';
--      SELECT count(*) FROM public.daily_plan_events WHERE plan_id = '<its plan>';  -> unchanged
--      SELECT item_id FROM public.daily_plan_events WHERE plan_id = '<its plan>';   -> NULL for it
--      ROLLBACK;
-- 12. Archiving a workspace stops its routine as well as its automations (ALWAYS-ROLLED-BACK):
--      BEGIN;
--      UPDATE public.client_workspaces SET archived_at = now() WHERE id = '<a live ws with a routine>';
--      SELECT status, pause_reason FROM public.editorial_routines
--       WHERE client_workspace_id = '<ws>';                       -> archived / 'workspace archived'
--      SELECT status FROM public.automations WHERE client_workspace_id = '<ws>';    -> all paused
--      SELECT status FROM public.daily_plans WHERE client_workspace_id = '<ws>'
--        AND status NOT IN ('completed','empty','failed');                          -> all cancelled
--      SELECT execution_status FROM public.daily_plan_items
--       WHERE client_workspace_id = '<ws>' AND kind IN ('pick','backup');
--        -> none left pending/queued/making/made/scheduled/publishing
--      SELECT execution_status FROM public.daily_plan_items
--       WHERE client_workspace_id = '<ws>' AND kind = 'rejected';   -> untouched (still 'pending')
--      ROLLBACK;
-- 13. The archive function is still out of the Data API after the CREATE OR REPLACE:
--      SELECT grantee, privilege_type FROM information_schema.routine_privileges
--       WHERE routine_name = 'client_workspaces_pause_automations_on_archive'
--         AND grantee IN ('anon','authenticated','PUBLIC');                      -> 0 rows
