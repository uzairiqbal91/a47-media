-- Run against an isolated database with the Sound Scene migrations applied.
begin;
create function pg_temp.check_alert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %', message; end if; end;
$$;
insert into credits(publisher_id,balance) values ('55555555-5555-4555-8555-555555555555',20);
select public.create_audio_scene_generation('66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',
 '77777777-7777-4777-8777-777777777777','text','test','[]',30,'[]','{}','seed-audio-1.0','66666666-6666-4666-8666-666666666666',1);
select public.claim_audio_scene_generation('66666666-6666-4666-8666-666666666666','test-run');
select public.mark_audio_scene_indeterminate('66666666-6666-4666-8666-666666666666','test-run');
update audio_scene_generations set updated_at=now()-interval '30 minutes' where id='66666666-6666-4666-8666-666666666666';
select pg_temp.check_alert((select count(*)=1 from claim_stale_audio_scene_indeterminate_alerts(now()-interval '15 minutes',1)), 'claims one old indeterminate row');
select pg_temp.check_alert((select count(*)=0 from claim_stale_audio_scene_indeterminate_alerts(now()-interval '15 minutes',1)), 'second claim is empty');
select pg_temp.check_alert((select status='indeterminate' and not credits_refunded from audio_scene_generations where id='66666666-6666-4666-8666-666666666666'), 'claim preserves uncertain outcome and charge');
select pg_temp.check_alert(not has_function_privilege('authenticated','claim_stale_audio_scene_indeterminate_alerts(timestamptz,integer)','execute'), 'browser cannot claim alerts');
select pg_temp.check_alert(not has_function_privilege('anon','claim_stale_audio_scene_indeterminate_alerts(timestamptz,integer)','execute'), 'anonymous cannot claim alerts');
select pg_temp.check_alert(has_function_privilege('service_role','claim_stale_audio_scene_indeterminate_alerts(timestamptz,integer)','execute'), 'service role can claim alerts');
select pg_temp.check_alert(not has_column_privilege('authenticated','audio_scene_generations','indeterminate_alerted_at','select'), 'alert metadata is private');
select public.resolve_indeterminate_audio_scene('66666666-6666-4666-8666-666666666666','66666666-6666-4666-8666-666666666666','retry-confirmed-not-accepted','evidence','55555555-5555-4555-8555-555555555555');
select pg_temp.check_alert((select count(*)=0 from claim_stale_audio_scene_indeterminate_alerts(now()+interval '1 day',25)), 'queued retry is not alerted');
select public.claim_audio_scene_generation('66666666-6666-4666-8666-666666666666','retry-run');
select pg_temp.check_alert((select count(*)=0 from claim_stale_audio_scene_indeterminate_alerts(now()+interval '1 day',25)), 'generating is not alerted');
select public.mark_audio_scene_indeterminate('66666666-6666-4666-8666-666666666666','retry-run');
update audio_scene_generations set indeterminate_alerted_at=now()-interval '1 minute' where id='66666666-6666-4666-8666-666666666666';
select pg_temp.check_alert((select count(*)=1 from claim_stale_audio_scene_indeterminate_alerts(now()+interval '1 day',25)), 'new indeterminate episode can alert');
rollback;
