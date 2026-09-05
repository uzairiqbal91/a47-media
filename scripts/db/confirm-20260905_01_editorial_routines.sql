-- Read-back probes for `supabase/migrations/20260905_01_editorial_routines.sql` (ENG-531).
--
--   ./scripts/db/apply-migration.sh supabase/migrations/20260905_01_editorial_routines.sql \
--       confirm scripts/db/confirm-20260905_01_editorial_routines.sql
--
-- READ-ONLY. The transactional probes (the claim's 23505, the RLS 42501, the archive trigger) live
-- in the migration's own `-- Verify` footer, because each of them writes inside a rolled-back
-- transaction and needs real ids pasted in — this file must be safe to run against production
-- unattended.

\echo '── tables ──'
select table_name from information_schema.tables
 where table_schema = 'public'
   and table_name in ('editorial_routines','daily_plans','daily_plan_items',
                      'daily_plan_events','editorial_routine_runs','editorial_weekly_reviews')
 order by 1;

\echo '── rls on, one policy each ──'
select c.relname || ' rls=' || c.relrowsecurity || ' policies=' ||
       (select count(*) from pg_policy p where p.polrelid = c.oid)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('editorial_routines','daily_plans','daily_plan_items',
                     'daily_plan_events','editorial_routine_runs','editorial_weekly_reviews')
 order by 1;

\echo '── anon/authenticated grants (expect: none) ──'
select coalesce(string_agg(distinct table_name || ':' || grantee, ', '), 'none (correct)')
  from information_schema.role_table_grants
 where table_schema = 'public'
   and grantee in ('anon','authenticated')
   and table_name in ('editorial_routines','daily_plans','daily_plan_items',
                      'daily_plan_events','editorial_routine_runs','editorial_weekly_reviews');

\echo '── the three unique claims ──'
select conname from pg_constraint
 where conname in ('editorial_routines_client_workspace_id_key',
                   'daily_plans_routine_date_unique',
                   'editorial_weekly_reviews_routine_week_unique')
 order by 1;

\echo '── indexes ──'
select indexname from pg_indexes
 where schemaname = 'public'
   and tablename in ('editorial_routines','daily_plans','daily_plan_items',
                     'daily_plan_events','editorial_routine_runs')
 order by 1;

\echo '── column shapes that were got wrong once ──'
select table_name || '.' || column_name || ' ' || data_type
  from information_schema.columns
 where table_schema = 'public'
   and (table_name, column_name) in (('daily_plan_items','post_id'), ('daily_plans','attempt'));

\echo '── the audit trail outlives its item (expect: SET NULL) ──'
select conname || ' ' ||
       case confdeltype when 'n' then 'SET NULL' when 'c' then 'CASCADE' else confdeltype::text end
  from pg_constraint
 where conrelid = 'public.daily_plan_events'::regclass
   and contype = 'f';

\echo '── updated_at triggers ──'
select tgname from pg_trigger
 where not tgisinternal
   and tgname in ('set_editorial_routines_updated_at','set_daily_plans_updated_at',
                  'set_daily_plan_items_updated_at')
 order by 1;

\echo '── the widened notification CHECK ──'
select pg_get_constraintdef(oid) from pg_constraint where conname = 'notifications_type_check';

\echo '── the archive trigger now stops routines too ──'
select case when pg_get_functiondef(oid) like '%editorial_routines%' then 'extended (correct)'
            else 'NOT EXTENDED — routines will keep publishing for archived workspaces' end
  from pg_proc
 where proname = 'client_workspaces_pause_automations_on_archive';

\echo '── and is still out of the Data API (expect: 0) ──'
select count(*) from information_schema.routine_privileges
 where routine_name = 'client_workspaces_pause_automations_on_archive'
   and grantee in ('anon','authenticated','PUBLIC');
