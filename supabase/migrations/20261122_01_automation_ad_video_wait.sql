-- ENG-2243 — an ad automation refused by the "videos at once" limit waits and tries again.
--
-- An account makes at most MAX_USER_CONCURRENT_JOBS (2) videos at once. When five Reel automations ran
-- at the same minute on one account, the third to fifth were refused and lost (14 times, 19–22 Nov).
-- Now the cron keeps such a run waiting and tries it again every few minutes, for up to an hour.
--
--   ad_wait_started_at  when the waiting run first tried. Its idempotency key is built from this,
--                       so every retry reuses the first attempt's key and can never charge twice.
--   ad_wait_next_at     when the cron tries it next. NULL = not waiting. The cron claims a retry by
--                       moving this forward with a compare-and-set.
--   last_run_note       the plain line the automation card shows about the last ad run that did not
--                       start (waiting gave up, out of usage, ...). NULL after a run starts.
--
-- All three default NULL, so no automation changes behaviour until a run is refused. Not billing.

alter table public.automations
  add column if not exists ad_wait_started_at timestamptz(3),
  add column if not exists ad_wait_next_at timestamptz(3),
  add column if not exists last_run_note text;

-- Millisecond precision, the same as the JavaScript timestamps the code writes and compares. The code
-- ends a wait only where ad_wait_started_at equals the run's own time. With microseconds, a value
-- written by SQL (now()) would never equal its JavaScript copy, the wait would never end, and the
-- give-up bell would repeat every few minutes (seen on staging, 22 Nov). Also fixes a database that
-- already has the columns from the first version of this file.
alter table public.automations
  alter column ad_wait_started_at type timestamptz(3),
  alter column ad_wait_next_at type timestamptz(3);

-- The cron reads waiting rows every minute; almost every row is NULL here.
create index if not exists automations_ad_wait_next_at_idx
  on public.automations (ad_wait_next_at)
  where ad_wait_next_at is not null;

comment on column public.automations.ad_wait_started_at is
  'ENG-2243: first attempt of an ad run waiting for a free video slot (its run key). NULL = not waiting.';
comment on column public.automations.ad_wait_next_at is
  'ENG-2243: when the cron next tries an ad run waiting for a free video slot. NULL = not waiting.';
comment on column public.automations.last_run_note is
  'ENG-2243: why the last ad run did not start, shown on the automation card. NULL after a run starts.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'automations'
--      AND column_name IN ('ad_wait_started_at', 'ad_wait_next_at', 'last_run_note');
