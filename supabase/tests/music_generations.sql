-- Run only against an isolated database with the Music migration applied.
begin;
create function pg_temp.music_assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %', message; end if; end;
$$;

insert into auth.users(id) values ('55555555-5555-4555-8555-555555555551');
insert into public.credits(publisher_id, balance)
values ('55555555-5555-4555-8555-555555555551', 5);

select public.create_music_generation(
  '66666666-6666-4666-8666-666666666661', '55555555-5555-4555-8555-555555555551',
  'song', 'full', 'Bright indie pop', 'provided', 'My own chorus');
select pg_temp.music_assert((select balance = 3 from public.credits
  where publisher_id = '55555555-5555-4555-8555-555555555551'), 'full Song costs two credits');

select public.create_music_generation(
  '66666666-6666-4666-8666-666666666661', '55555555-5555-4555-8555-555555555551',
  'song', 'full', 'Bright indie pop', 'provided', 'My own chorus');
select pg_temp.music_assert((select balance = 3 from public.credits
  where publisher_id = '55555555-5555-4555-8555-555555555551'), 'identical retry does not charge');

do $$ begin
  perform public.create_music_generation(
    '66666666-6666-4666-8666-666666666661', '55555555-5555-4555-8555-555555555551',
    'song', 'full', 'Bright indie pop', 'provided', 'Changed chorus');
  raise exception 'Expected idempotency conflict';
exception when others then
  if sqlerrm = 'Expected idempotency conflict' then raise; end if;
end $$;

select public.fail_music_generation('66666666-6666-4666-8666-666666666661', null, 'content_policy');
select public.refund_music_credits('66666666-6666-4666-8666-666666666661',
  '55555555-5555-4555-8555-555555555551');
select public.refund_music_credits('66666666-6666-4666-8666-666666666661',
  '55555555-5555-4555-8555-555555555551');
select pg_temp.music_assert((select balance = 5 from public.credits
  where publisher_id = '55555555-5555-4555-8555-555555555551'), 'refund restores exact balance once');
select pg_temp.music_assert((select count(*) = 1 from public.credit_transactions
  where dedupe_id = '66666666-6666-4666-8666-666666666661' and type = 'deduction'), 'one debit');
select pg_temp.music_assert((select count(*) = 1 from public.credit_transactions
  where dedupe_id = '66666666-6666-4666-8666-666666666661' and type = 'refund'), 'one refund');

select public.create_music_generation(
  '66666666-6666-4666-8666-666666666662', '55555555-5555-4555-8555-555555555551',
  'background', 'clip', 'Soft ambient pads', null, null);
select public.bind_music_workflow_run('66666666-6666-4666-8666-666666666662', 'lost-run');
select pg_temp.music_assert(public.bind_music_workflow_run(
  '66666666-6666-4666-8666-666666666662', 'recovery-run'),
  'queued generation can be rebound after a lost workflow');
select pg_temp.music_assert((select workflow_run_id = 'recovery-run' from public.music_generations
  where id = '66666666-6666-4666-8666-666666666662'), 'new run owns queued generation');
select pg_temp.music_assert(public.claim_music_generation(
  '66666666-6666-4666-8666-666666666662', 'recovery-run'), 'one workflow claims Music');
select pg_temp.music_assert(not public.claim_music_generation(
  '66666666-6666-4666-8666-666666666662', 'recovery-run'), 'claim cannot replay paid work');
select public.mark_music_indeterminate('66666666-6666-4666-8666-666666666662', 'recovery-run', null);
update public.music_generations set updated_at = now() - interval '30 minutes'
  where id = '66666666-6666-4666-8666-666666666662';
select pg_temp.music_assert((select count(*) = 1 from public.claim_stale_music_indeterminate_alerts(
  now() - interval '15 minutes', 25)), 'uncertain Music generates one alert');
select pg_temp.music_assert((select count(*) = 0 from public.claim_stale_music_indeterminate_alerts(
  now() - interval '15 minutes', 25)), 'uncertain Music alert is claimed once');
select pg_temp.music_assert((select balance = 4 from public.credits
  where publisher_id = '55555555-5555-4555-8555-555555555551'), 'unknown outcome keeps charge');
select public.resolve_indeterminate_music('66666666-6666-4666-8666-666666666662',
  'refund-confirmed-nondelivery', 'operator inspected provider log',
  '55555555-5555-4555-8555-555555555551');
select pg_temp.music_assert((select balance = 5 from public.credits
  where publisher_id = '55555555-5555-4555-8555-555555555551'), 'confirmed nondelivery refunds once');

select pg_temp.music_assert(not has_function_privilege('authenticated',
  'create_music_generation(uuid,uuid,text,text,text,text,text)', 'execute'), 'browser cannot charge');
select pg_temp.music_assert(not has_function_privilege('authenticated',
  'refund_music_credits(uuid,uuid)', 'execute'), 'browser cannot refund');
select pg_temp.music_assert(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (
    p.proname like '%music%' and p.proname in (
      'create_music_generation', 'bind_music_workflow_run', 'claim_music_generation',
      'record_music_interaction', 'complete_music_generation', 'fail_music_generation',
      'mark_music_indeterminate', 'refund_music_credits', 'resolve_indeterminate_music',
      'claim_stale_music_indeterminate_alerts'))
    and (has_function_privilege('authenticated', p.oid, 'execute')
      or has_function_privilege('anon', p.oid, 'execute'))
), 'browser roles cannot execute any Music RPC');
select pg_temp.music_assert(not has_column_privilege('authenticated', 'music_generations',
  'output_path', 'select'), 'browser cannot read private path');
select pg_temp.music_assert(not has_column_privilege('authenticated', 'music_generations',
  'interaction_id', 'select'), 'browser cannot read Google ID');

insert into auth.users(id) values ('55555555-5555-4555-8555-555555555552');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-4555-8555-555555555552"}', true);
select pg_temp.music_assert((select count(*) = 0 from public.music_generations),
  'another owner cannot read Music or lyrics');
select set_config('request.jwt.claims', '{"sub":"55555555-5555-4555-8555-555555555551"}', true);
select pg_temp.music_assert((select count(*) = 1 from public.music_generations
  where provided_lyrics = 'My own chorus'), 'owner can read provided lyrics');
reset role;

rollback;
