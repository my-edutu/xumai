begin;
set local search_path=xum_advanced,pg_catalog;

-- One row per submitted item, retained across revisions; the original payload remains immutable.
create table submission_items (
    assignment_id uuid not null,
    round integer not null,
    kind text not null,
    position integer not null check(position>0),
    detail jsonb not null,
    primary key(kind,assignment_id,round,position),
    foreign key(assignment_id,round) references submission_versions(assignment_id,round)
) partition by list(kind);
create table agent_action_events partition of submission_items for values in ('agent_event');
create table robotics_objects partition of submission_items for values in ('robotics_object');
create table robotics_action_segments partition of submission_items for values in ('robotics_segment');
create table robotics_pose_keypoints partition of submission_items for values in ('robotics_keypoint');
create table robotics_sensor_data partition of submission_items for values in ('robotics_sensor');
create table verification_sources partition of submission_items for values in ('verification_source');
create table synthetic_defects partition of submission_items for values in ('synthetic_defect');
create table annotation_objects partition of submission_items for values in ('annotation_object');
create index source_url on verification_sources ((detail->>'url'));
create index tracked_objects on annotation_objects ((detail->>'track_id'),(detail->>'object_id'));
create index action_by_type on agent_action_events ((detail->>'action_type'));

create function project_submission_items(v submission_versions) returns void
language sql set search_path=pg_catalog,xum_advanced as $$
 insert into submission_items(assignment_id,round,kind,position,detail)
 select v.assignment_id,v.round,m.kind,e.ord,e.item
 from assignments a join tasks t on t.id=a.task_id
 join (values ('agent','events','agent_event'),('robotics','objects','robotics_object'),
   ('robotics','actions','robotics_segment'),('robotics','keypoints','robotics_keypoint'),
   ('robotics','sensors','robotics_sensor'),('verify','sources','verification_source'),
   ('synthetic','defects','synthetic_defect'),('studio','annotations','annotation_object')) m(module,field,kind)
 on m.module=t.module
 cross join lateral (select case when m.module='synthetic' then coalesce(v.payload->m.field,v.payload->'identified_defects')
   else v.payload->m.field end as value) f
 cross join lateral jsonb_array_elements(case jsonb_typeof(f.value) when 'array' then f.value
   when 'object' then jsonb_build_array(f.value) else '[]'::jsonb end) with ordinality e(item,ord)
 where a.id=v.assignment_id
 on conflict do nothing
$$;
create function index_submission_items() returns trigger language plpgsql set search_path=pg_catalog,xum_advanced as $$
begin perform project_submission_items(new); return new; end $$;
create trigger index_items after insert on submission_versions for each row execute function index_submission_items();
select project_submission_items(v) from submission_versions v;

-- Task, review and credential lookups share the task engine's identities and authorization.
create view published_definitions with(security_invoker=true) as
 select tv.*,t.module,t.project_id from task_versions tv join tasks t on t.id=tv.task_id;
create view submitted_records with(security_invoker=true) as
 select v.*,a.task_id,a.task_version,t.project_id,t.module,a.user_id,
   case when a.round=v.round then a.status else 'superseded' end status
 from submission_versions v join assignments a on a.id=v.assignment_id join tasks t on t.id=a.task_id;
do $$
declare m record;
begin
 for m in select * from (values
   ('reason','reasoning_tasks','reasoning_submissions','reasoning_reviews','reasoning_qualifications'),
   ('agent','agent_tasks','agent_sessions','agent_reviews',null),
   ('robotics','robotics_tasks','robotics_recordings','robotics_reviews',null),
   ('code','coding_tasks','coding_submissions','coding_reviews','coding_qualifications'),
   ('verify','verification_tasks','verification_submissions','verification_reviews',null),
   ('shield','safety_tasks','safety_evaluations',null,'safety_qualifications'),
   ('synthetic','synthetic_tasks','synthetic_evaluations','synthetic_reviews',null),
   ('studio','annotation_jobs','annotation_versions','annotation_reviews',null)
 ) as modules(module,task_name,submission_name,review_name,credential_name) loop
   execute format('create view %I with(security_invoker=true) as select * from xum_advanced.tasks where module=%L',m.task_name,m.module);
   execute format('create view %I with(security_invoker=true) as select * from xum_advanced.submitted_records where module=%L',m.submission_name,m.module);
   if m.review_name is not null then
     execute format('create view %I with(security_invoker=true) as select r.* from xum_advanced.reviews r join xum_advanced.assignments a on a.id=r.assignment_id join xum_advanced.tasks t on t.id=a.task_id where t.module=%L',m.review_name,m.module);
   end if;
   if m.credential_name is not null then
     execute format('create view %I with(security_invoker=true) as select * from xum_advanced.credentials where module=%L',m.credential_name,m.module);
   end if;
 end loop;
end $$;

create view reasoning_rubrics with(security_invoker=true) as
 select task_id,version,definition->'rules' rubric from published_definitions where module='reason';
create view agent_environment_templates with(security_invoker=true) as
 select task_id,version,definition->'config' environment from published_definitions where module='agent';
create view agent_artifacts with(security_invoker=true) as
 select s.* from assets s join assignments a on a.id=s.assignment_id join tasks t on t.id=a.task_id where t.module='agent';
create view agent_outcome_checks with(security_invoker=true) as
 select assignment_id,round,payload->'outcome' outcome,checks from agent_sessions;
create view coding_test_cases with(security_invoker=true) as
 select task_id,version,c.ordinality test_number,c.value test_case from published_definitions
 cross join lateral jsonb_array_elements(definition->'rules'->'tests') with ordinality c where module='code';
create view coding_execution_jobs with(security_invoker=true) as select * from code_jobs;
create view coding_test_results with(security_invoker=true) as
 select id job_id,assignment_id,language,passed,failed,feedback from code_jobs where status in ('passed','failed');
create view verification_claims with(security_invoker=true) as
 select task_id,version,definition->'config'->>'claim' claim,definition->'config'->>'effective_date' effective_date
 from published_definitions where module='verify';
create view verification_rubrics with(security_invoker=true) as
 select task_id,version,definition->'rules' rubric from published_definitions where module='verify';
create view safety_policy_versions with(security_invoker=true) as
 select project_id,task_id,version,definition->'config'->>'policy_version' policy_version,
   definition->'config'->>'policy' policy,definition->'config'->'categories' categories from published_definitions where module='shield';
create view safety_policies with(security_invoker=true) as
 select distinct project_id,policy_version,policy from safety_policy_versions;
create view safety_category_ratings with(security_invoker=true) as
 select assignment_id,round,payload->>'category' category,payload->>'severity' severity,payload->>'explanation' explanation from safety_evaluations;
create view safety_escalations with(security_invoker=true) as
 select assignment_id,round,status,checks from safety_evaluations where status='escalated' or payload->>'severity'='critical';
create view synthetic_assets with(security_invoker=true) as
 select task_id,version,g.ordinality candidate_index,g.value candidate from published_definitions
 cross join lateral jsonb_array_elements(definition->'config'->'assets') with ordinality g where module='synthetic';
create view synthetic_generation_metadata with(security_invoker=true) as
 select a.task_id,a.version,a.candidate_index,coalesce(a.candidate->>'model',v.definition->'config'->>'model') model,
 coalesce(a.candidate->>'model_version',v.definition->'config'->>'model_version') model_version,
 coalesce(a.candidate->>'prompt',v.definition->'config'->>'prompt') prompt,
 a.candidate->>'generation_date' generation_date,a.candidate->>'license' license from synthetic_assets a join published_definitions v using(task_id,version);
create view synthetic_corrections with(security_invoker=true) as
 select assignment_id,round,payload->'correction' correction,payload->'modifications' modifications from synthetic_evaluations where payload ?| array['correction','modifications'];
create view annotation_projects with(security_invoker=true) as
 select c.* from campaigns c where exists(select from tasks t where t.project_id=c.project_id and t.module='studio');
create view annotation_assets with(security_invoker=true) as
 select task_id,version,definition->'config'->>'asset_id' asset_id,definition->'config'->>'asset_path' path,definition->'config' config
 from published_definitions where module='studio';
create view annotation_classes with(security_invoker=true) as
 select task_id,version,c.ordinality class_index,c.value label from annotation_assets cross join lateral jsonb_array_elements_text(config->'classes') with ordinality c;
create view annotation_tracks with(security_invoker=true) as
 select assignment_id,round,coalesce(detail->>'track_id',detail->>'object_id') track_id,
 jsonb_agg(detail order by (detail->>'frame')::numeric,position) observations from annotation_objects
 where detail ? 'frame' group by assignment_id,round,coalesce(detail->>'track_id',detail->>'object_id');
create view annotation_exports with(security_invoker=true) as
 select e.* from exports e join datasets d on d.id=e.dataset_id where exists(
 select from jsonb_array_elements(d.records) r where r->>'module'='studio');
do $$
declare rel record;
begin
 for rel in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='xum_advanced' and c.relkind in ('r','p') and (c.oid='submission_items'::regclass or c.relispartition) loop
   execute format('alter table %I enable row level security',rel.relname);
 end loop;
end $$;
revoke all on all tables in schema xum_advanced from public,anon,authenticated,service_role;
revoke all on function project_submission_items(submission_versions),index_submission_items() from public,anon,authenticated,service_role;
create or replace function records(pid uuid,tid uuid default null) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 select coalesce(jsonb_agg(jsonb_build_object(
 'record_id',a.id,'project_id',t.project_id,'module',t.module,'task_id',t.id,'task_type',v.definition->'task_type',
 'task_version',a.task_version,'schema_version','1.0','instructions',v.definition->'instructions','config',v.definition->'config',
 'contributor_id','XUM_'||substr(encode(sha256(convert_to(c.alias_seed::text||a.user_id::text,'UTF8')),'hex'),1,24),
 'language',v.definition->'language','country',cs.country,'data_origin',case t.module when 'synthetic' then 'human_evaluation_of_synthetic' else 'human_generated' end,
 'quality_score',a.quality_score,'quality_report',a.checks,'item_counts',coalesce((select jsonb_object_agg(x.kind,x.n)
    from (select i.kind,count(*) n from submission_items i where i.assignment_id=a.id and i.round=a.round group by i.kind) x),'{}'::jsonb),'validation_status','approved',
 'reviewer_count',(select count(*) from reviews r where r.assignment_id=a.id and r.round=a.round),
 'consent_version',cs.consent_version,'license_version',cs.license_version,'consented_at',cs.agreed_at,
 'created_at',a.submitted_at,'payload',a.payload,'assets',coalesce((select jsonb_agg(jsonb_build_object('kind',s.kind,'path',s.path) order by s.path) from assets s where s.assignment_id=a.id and payload_uses_asset(a.payload,s.path)),'[]'::jsonb)
 ) order by a.id),'[]'::jsonb)
 from assignments a join tasks t on t.id=a.task_id join task_versions v on v.task_id=a.task_id and v.version=a.task_version join campaigns c on c.project_id=t.project_id join consents cs on cs.assignment_id=a.id
 where c.project_id=pid and (tid is null or t.id=tid) and a.status='approved'
$$;

commit;
