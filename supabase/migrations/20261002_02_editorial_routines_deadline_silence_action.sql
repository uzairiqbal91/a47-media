-- ENG-1007 — "If nobody approves by the deadline: post it / don't post it", per routine.
--
-- Until now silence at the deadline always confirmed the day (D5): the picks nobody answered were
-- approved automatically and went out at their posting times. Asad and Andre (1 Oct call) asked for
-- a client to be able to say "if I don't approve it, it is not approved".
--
--   publish  today's behaviour, unchanged — silence approves the day (risk-flagged picks and the
--            `silence_cap` narrowing still hold what they held before)
--   hold     silence approves nothing — every pick still waiting at the deadline is HELD with
--            `held_reason = 'no_approval'` and nothing is made or posted
--
-- NOT NULL DEFAULT 'publish', so every existing routine reads `publish` and behaves exactly as it
-- did. The rule lives in `decideConfirmation` (`src/lib/editorial/plan-store.ts`); the value is
-- written only through `upsertRoutine`, which sends a column only when the patch names it.
--
-- A CHECK-constrained text, not an enum, for the reason `20260914_02` gives: a third value is a
-- one-line migration.

alter table public.editorial_routines
  add column if not exists deadline_silence_action text not null default 'publish';

alter table public.editorial_routines
  drop constraint if exists editorial_routines_deadline_silence_action_check;
alter table public.editorial_routines
  add constraint editorial_routines_deadline_silence_action_check
  check (deadline_silence_action in ('publish', 'hold'));

comment on column public.editorial_routines.deadline_silence_action is
  'ENG-1007: what the deadline does with picks nobody approved. publish = approve them automatically (the default, D5); hold = hold every one of them with held_reason no_approval, so nothing nobody approved is made or posted.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type, is_nullable, column_default
--     FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'editorial_routines'
--      AND column_name = 'deadline_silence_action';
--   -- expected: text, NO, 'publish'::text
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname = 'editorial_routines_deadline_silence_action_check';
--   -- expected: CHECK ((deadline_silence_action = ANY (ARRAY['publish'::text, 'hold'::text])))
--   SELECT deadline_silence_action, count(*) FROM public.editorial_routines GROUP BY 1;
--   -- expected: only 'publish' on the day it is applied (every routine keeps today's behaviour)
