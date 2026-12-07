-- Requires the disposable advanced_seed.sql identities.
\set ON_ERROR_STOP on
begin;
set local role authenticated;
set local request.jwt.claims='{"role":"authenticated","sub":"user_company"}';
select public.advanced_portal_v1('project','{"title":"Model QA","currency":"NGN"}')->>'id' as pid \gset
select public.advanced_portal_v1('task',jsonb_build_object(
  'project_id',:'pid','module','reason','title','Arithmetic','task_type','math','instructions','Calculate a total.',
  'reward_minor',100,'consent_version','1','license_version','1','deadline',now()+interval '1 day',
  'config','{"question":"What is 1+2?","private_note":"keep internal"}'::jsonb,
  'rules','{"expected_answer":3}'::jsonb))->>'id' as tid \gset
select set_config('xumtest.tid',:'tid',true), set_config('xumtest.pid',:'pid',true);
do $$ begin
  begin
    perform public.advanced_model_input_v1(current_setting('xumtest.tid')::uuid,'lab','question_draft');
    raise 'Sent without project authorization';
  exception when insufficient_privilege then null; end;
end $$;
select public.advanced_model_permission_v1(:'pid','lab','question_draft','agreement-1');
do $$ declare result jsonb; begin
  result:=public.advanced_model_input_v1(current_setting('xumtest.tid')::uuid,'lab','question_draft');
  if result->'input'->>'question'<>'What is 1+2?' or result::text like '%private_note%' or result::text like '%expected_answer%'
    then raise 'Incorrect provider context'; end if;
end $$;
set local request.jwt.claims='{"role":"authenticated","sub":"user_elsewhere"}';
do $$ begin
  begin
    perform public.advanced_model_input_v1(current_setting('xumtest.tid')::uuid,'lab','question_draft');
    raise 'Cross-tenant provider access';
  exception when insufficient_privilege then null; end;
  begin
    perform public.advanced_model_permission_v1(current_setting('xumtest.pid')::uuid,'other','ocr','agreement');
    raise 'Cross-tenant grant';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims='{"role":"authenticated","sub":"user_company"}';
select public.advanced_model_permission_v1(:'pid','lab','question_draft',null);
do $$ begin
  begin
    perform public.advanced_model_input_v1(current_setting('xumtest.tid')::uuid,'lab','question_draft');
    raise 'Revoked grant accepted';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
