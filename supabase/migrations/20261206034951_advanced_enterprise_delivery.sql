begin;
set local search_path=xum_advanced,pg_catalog;

create function campaign_info(c campaigns) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 select (to_jsonb(c)-'alias_seed')||jsonb_build_object('id',c.project_id,'title',p.title,'reserved_minor',reserved(c.project_id))
 from public.projects p where p.id=c.project_id
$$;
create function project_create(company uuid,d jsonb) returns jsonb language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare pid uuid; titleval text:=coalesce(nullif(d->>'title',''),d->>'project_name'); request_brief jsonb;
begin
 if not exists(select from public.company_profiles where id=company) or coalesce(length(trim(titleval)),0)=0 then raise exception 'Verified company and project title required'; end if;
 if (d?'module' and not exists(select from modules where module=d->>'module'))
   or (d?'quantity' and (not score_value(d->'quantity',1,2147483647) or (d->>'quantity')::numeric<>trunc((d->>'quantity')::numeric)))
   or (d?'requirements' and jsonb_typeof(d->'requirements') is distinct from 'object')
   or (d?'include_media' and jsonb_typeof(d->'include_media') is distinct from 'boolean') then
   raise exception 'Invalid campaign brief' using errcode='22023';
 end if;
 request_brief:=jsonb_strip_nulls(jsonb_build_object('module',d->'module','quantity',d->'quantity','task_type',d->'task_type',
   'requirements',d->'requirements','output_format',d->'output_format','include_media',d->'include_media'));
 insert into public.projects(company_id,title,status) values(company,titleval,'draft') returning id into pid;
 insert into campaigns(project_id,company_id,currency,brief) values(pid,company,upper(coalesce(d->>'currency','NGN')),request_brief);
 return jsonb_build_object('id',pid,'status','draft','brief',request_brief);
end $$;
create function task_create(pid uuid,d jsonb,creator uuid) returns jsonb language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare tid uuid;
begin
 if pg_column_size(d)>1500000 then raise exception 'Task configuration too large'; end if;
 insert into tasks(project_id,module,title,task_type,instructions,difficulty,language,target_country,reward_minor,review_reward_minor,
 quota,min_reviewers,min_score,qualification_required,consent_version,license_version,deadline,config,rules,created_by)
 values(pid,d->>'module',d->>'title',d->>'task_type',d->>'instructions',coalesce(d->>'difficulty','intermediate'),
 coalesce(d->>'language','en'),nullif(upper(d->>'target_country'),''),(d->>'reward_minor')::bigint,coalesce((d->>'review_reward_minor')::bigint,0),
 coalesce((d->>'quota')::int,1),coalesce((d->>'min_reviewers')::int,2),coalesce((d->>'min_score')::int,80),coalesce(d->>'qualification_required',''),
 d->>'consent_version',d->>'license_version',(d->>'deadline')::timestamptz,coalesce(d->'config','{}'),coalesce(d->'rules','{}'),creator) returning id into tid;
 return jsonb_build_object('id',tid,'status','draft');
end $$;

create function records(pid uuid,tid uuid default null) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 select coalesce(jsonb_agg(jsonb_build_object(
 'record_id',a.id,'project_id',t.project_id,'module',t.module,'task_id',t.id,'task_type',t.task_type,
 'task_version',a.task_version,'schema_version','1.0','instructions',t.instructions,'config',t.config,
 'contributor_id','XUM_'||substr(encode(sha256(convert_to(c.alias_seed::text||a.user_id::text,'UTF8')),'hex'),1,24),
 'language',t.language,'country',cs.country,'data_origin',case t.module when 'synthetic' then 'human_evaluation_of_synthetic' else 'human_generated' end,
 'quality_score',a.quality_score,'quality_report',a.checks,'validation_status','approved',
 'reviewer_count',(select count(*) from reviews r where r.assignment_id=a.id and r.round=a.round),
 'consent_version',cs.consent_version,'license_version',cs.license_version,'consented_at',cs.agreed_at,
 'created_at',a.submitted_at,'payload',a.payload,'assets',coalesce((select jsonb_agg(jsonb_build_object('kind',s.kind,'path',s.path) order by s.path) from assets s where s.assignment_id=a.id and payload_uses_asset(a.payload,s.path)),'[]'::jsonb)
 ) order by a.id),'[]'::jsonb)
 from assignments a join tasks t on t.id=a.task_id join campaigns c on c.project_id=t.project_id join consents cs on cs.assignment_id=a.id
 where c.project_id=pid and (tid is null or t.id=tid) and a.status='approved'
$$;
create function make_dataset(pid uuid, filter_module text default null) returns jsonb language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare v int; items jsonb; did uuid;
begin
 perform lock_project(pid); items:=records(pid);
 if filter_module is not null then
   if not exists(select from modules where module=filter_module) then raise exception 'Unknown dataset module' using errcode='22023'; end if;
   select coalesce(jsonb_agg(r order by i),'[]'::jsonb) into items
     from jsonb_array_elements(items) with ordinality as rows(r,i) where r->>'module'=filter_module;
 end if;
 if jsonb_array_length(items)=0 then raise exception 'No approved submissions to package'; end if;
 select coalesce(max(version),0)+1 into v from datasets where project_id=pid;
 insert into datasets(project_id,version,records) values(pid,v,items) returning id into did;
 perform notify_company(pid,'dataset.ready',jsonb_build_object('dataset_id',did,'project_id',pid,'version',v));
 return jsonb_build_object('id',did,'project_id',pid,'version',v,'count',jsonb_array_length(items),'status','ready');
end $$;
create function public.advanced_admin_v1(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare d jsonb:=p_data; outval jsonb; pid uuid; tid uuid; eid uuid; a assignments; t tasks; c campaigns; funding_row funding; amount bigint; n int; available bigint; uid uuid;
begin
 if not staff() then raise exception 'Administrator grant required' using errcode='42501'; end if;
 uid:=actor();
 if p_action='overview' then
   return jsonb_build_object(
    'modules',(select jsonb_agg(to_jsonb(m)-'questions' order by module) from modules m),
    'projects',coalesce((select jsonb_agg(campaign_info(c1)) from campaigns c1),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t1) order by created_at desc) from tasks t1),'[]'::jsonb),
    'assignments',coalesce((select jsonb_agg(assignment_card(a1,t1) order by a1.created_at desc) from assignments a1 join tasks t1 on t1.id=a1.task_id),'[]'::jsonb),
    'appeals',coalesce((select jsonb_agg(to_jsonb(ap)) from appeals ap),'[]'::jsonb),
    'companies',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',company_name)) from public.company_profiles),'[]'::jsonb));
 elsif p_action='project' then outval:=project_create((d->>'company_id')::uuid,d); pid:=(outval->>'id')::uuid;
 elsif p_action='flag' then
   update modules set enabled=(d->>'enabled')::boolean where module=d->>'module'; if not found then raise exception 'Unknown module'; end if;
 elsif p_action='credential' then
   insert into credentials(user_id,module,score,reviewer,competency) values((d->>'user_id')::uuid,d->>'module',(d->>'score')::int,coalesce((d->>'reviewer')::boolean,false),coalesce(d->>'competency',''))
   on conflict(user_id,module,competency) do update set score=excluded.score,reviewer=excluded.reviewer,updated_at=now();
 else
   pid:=(d->>'project_id')::uuid;
   if d?'task_id' then select * into strict t from tasks where id=(d->>'task_id')::uuid; pid:=t.project_id; end if;
   if d?'assignment_id' then select * into strict a from assignments where id=(d->>'assignment_id')::uuid; select * into strict t from tasks where id=a.task_id; pid:=t.project_id; end if;
   perform lock_project(pid); select * into strict c from campaigns where project_id=pid;
   if t.id is not null then select * into t from tasks where id=t.id for update; end if;
   if p_action='task' then outval:=task_create(pid,d,uid);
   elsif p_action='fund' then
     amount:=(d->>'amount_minor')::bigint;
     select * into funding_row from funding where reference=d->>'reference';
     if found then
       if funding_row.project_id<>pid or funding_row.amount_minor<>amount then raise exception 'Funding reference already used'; end if;
       return jsonb_build_object('id',funding_row.id);
     end if;
     insert into funding(project_id,reference,amount_minor) values(pid,d->>'reference',amount) returning id into eid;
     update public.company_wallets set available_balance=available_balance-amount/100.0,reserved_balance=reserved_balance+amount/100.0
       where company_id=c.company_id and currency=c.currency and available_balance>=amount/100.0;
     if not found then raise exception 'Insufficient available company wallet balance in project currency'; end if;
     update campaigns set funded_minor=funded_minor+amount where project_id=pid; outval:=jsonb_build_object('id',eid);
   elsif p_action='post_held' then
     n:=0;
     if exists(select from xum_monetization.program_controls where singleton and earnings_enabled) then
       for eid in select e.id from earnings e join assignments aa on aa.id=e.assignment_id join tasks q on q.id=aa.task_id
         where q.project_id=pid and e.state='held' and e.usd_amount>0 order by e.id limit 500 loop
         perform post_earning(eid);
         if exists(select from earnings where id=eid and state='credited') then n:=n+1; end if;
       end loop;
     end if;
     outval:=jsonb_build_object('posted',n,'enabled',coalesce((select earnings_enabled from xum_monetization.program_controls where singleton),false),
       'held',(select count(*) from earnings e join assignments aa on aa.id=e.assignment_id join tasks q on q.id=aa.task_id where q.project_id=pid and e.state='held'));
   elsif p_action='publish' then
     if t.status='active' then return jsonb_build_object('id',t.id,'status','active'); end if;
     if t.status not in ('draft','paused') or t.deadline<=now() or not exists(select from modules where module=t.module and enabled) then raise exception 'Enable the module and use an open task'; end if;
     if t.config->>'origin'='ai_generated' and t.status='draft' then
       if d->'expert_verified' is distinct from 'true'::jsonb then raise exception 'Staff verification of the generated question is required'; end if;
       t.rules:=t.rules||jsonb_build_object('verified_by_expert',true,'verified_by',subject());
       update tasks set rules=t.rules where id=t.id;
     end if;
     perform check_task(t);
     select count(*) into n from assignments where task_id=t.id and status not in ('cancelled','expired','rejected');
     amount:=unit_cost(t)*(t.quota-n);
     if c.funded_minor-c.spent_minor-reserved(pid)<amount then raise exception 'Fund the campaign before publishing'; end if;
     insert into task_versions(task_id,version,definition) values(t.id,t.version,to_jsonb(t)-'pool_minor') on conflict do nothing;
     update tasks set pool_minor=amount,status='active' where id=t.id; outval:=jsonb_build_object('id',t.id,'status','active');
   elsif p_action='pause' then
     update tasks set pool_minor=0,status='paused' where id=t.id and status='active';
   elsif p_action='adjudicate' then
     select * into strict a from assignments where id=a.id for update;
     if a.user_id=uid or exists(select from reviews r where r.assignment_id=a.id and r.reviewer_id=uid and r.round=a.round) then raise exception 'Independent adjudicator required'; end if;
     if a.status='rejected' and exists(select from appeals where assignment_id=a.id and resolved_at is null) then
       if d->>'decision'<>'reject' then
         if (select count(*) from assignments where task_id=t.id and status not in ('rejected','expired','cancelled'))>=t.quota then raise exception 'Increase quota before restoring this assignment'; end if;
         amount:=unit_cost(t); available:=least(amount,t.pool_minor);
         if amount-available>c.funded_minor-c.spent_minor-reserved(pid) then raise exception 'Insufficient appeal reserve'; end if;
         update tasks set pool_minor=pool_minor-available where id=t.id;
         update assignments set reserve_minor=amount where id=a.id returning * into a;
       end if;
       update appeals set resolution=d->>'reason',resolved_by=subject(),resolved_at=now() where assignment_id=a.id;
     elsif a.status<>'escalated' then raise exception 'Open escalation or appeal required'; end if;
     perform finish(a,t,d->>'decision',d->>'reason',(d->>'score')::int);
   elsif p_action='dataset' then outval:=make_dataset(pid,nullif(d->>'module',''));
   else raise exception 'Unknown admin operation'; end if;
 end if;
 insert into audit(actor,action,entity_id) values(subject(),p_action,coalesce(t.id,pid));
 return coalesce(outval,jsonb_build_object('status','ok'));
end $$;

create function tenant_request(company uuid,p_action text,d jsonb) returns jsonb language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare pid uuid; t tasks; ds datasets; ex exports; v jsonb; keyval text; scopeset text[]; eid uuid;
begin
 if p_action='modules' then return (select jsonb_agg(to_jsonb(m)-'questions' order by module) from modules m);
 elsif p_action='projects' then return coalesce((select jsonb_agg(campaign_info(c)) from campaigns c where company_id=company),'[]'::jsonb);
 elsif p_action='project' then return project_create(company,d);
 elsif p_action='mint_key' then
   select array_agg(value) into scopeset from jsonb_array_elements_text(d->'scopes');
   if scopeset is null or not scopeset <@ array['modules:read','projects:write','projects:read','tasks:write','tasks:read','results:read','datasets:write','datasets:read','exports:write','exports:read','webhooks:write'] then raise exception 'Invalid scopes'; end if;
   keyval:='xum_'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
   insert into api_keys(company_id,name,key_hash,scopes) values(company,d->>'name',encode(sha256(convert_to(keyval,'UTF8')),'hex'),scopeset) returning id into eid;
   return jsonb_build_object('id',eid,'key',keyval);
 elsif p_action='revoke_key' then
   update api_keys set active=false where id=(d->>'key_id')::uuid and company_id=company;
   return '{"status":"revoked"}';
 elsif p_action='webhook' then
   if coalesce(d->>'url','') !~ '^https://[^/@[:space:]]+[.][^[:space:]]+' or not text_value(d->'encrypted_secret') then raise exception 'HTTPS URL and encrypted secret required'; end if;
   select array_agg(value) into scopeset from jsonb_array_elements_text(d->'events');
   if scopeset is null or not scopeset <@ array['submission.approved','dataset.ready','export.ready'] then raise exception 'Unknown event subscription'; end if;
   insert into webhooks(company_id,url,events,encrypted_secret) values(company,d->>'url',scopeset,d->>'encrypted_secret') returning id into eid; return jsonb_build_object('id',eid);
 end if;
 case p_action
 when 'task','progress','dataset' then pid:=(d->>'project_id')::uuid;
 when 'get_task','results' then select * into t from tasks where id=(d->>'task_id')::uuid; pid:=t.project_id;
 when 'get_dataset','export' then select * into ds from datasets where id=(d->>'dataset_id')::uuid; pid:=ds.project_id;
 when 'get_export' then select * into ex from exports where id=(d->>'export_id')::uuid; select * into ds from datasets where id=ex.dataset_id; pid:=ds.project_id;
 else raise exception 'Unknown enterprise operation' using errcode='22023'; end case;
 if not exists(select from campaigns where project_id=pid and company_id=company) then raise exception 'Resource unavailable' using errcode='PT404'; end if;
 case p_action
 when 'task' then return task_create(pid,d,company);
 when 'get_task' then return task_card(t,true);
 when 'progress' then return jsonb_build_object('project_id',pid,'brief',(select brief from campaigns where project_id=pid),'tasks',coalesce((
   select jsonb_agg(jsonb_build_object('id',q.id,'module',q.module,'title',q.title,'status',q.status,'quota',q.quota,
    'approved',(select count(*) from assignments aa where aa.task_id=q.id and aa.status='approved'),
    'in_review',(select count(*) from assignments aa where aa.task_id=q.id and aa.status in ('submitted','escalated')))) from tasks q where q.project_id=pid),'[]'::jsonb));
 when 'results' then return jsonb_build_object('records',records(pid,t.id));
 when 'dataset' then return make_dataset(pid,nullif(d->>'module',''));
 when 'get_dataset' then return jsonb_build_object('id',ds.id,'project_id',pid,'version',ds.version,'created_at',ds.created_at,'records',ds.records);
 when 'export' then
   if coalesce(d->>'format','') not in ('jsonl','csv','parquet','coco','voc','yolo','webvtt','custom') then raise exception 'Unsupported export format'; end if;
   if d->>'format' in ('coco','voc','yolo','webvtt','custom') then
     if exists(select from jsonb_array_elements(ds.records) r where r->>'module' is distinct from 'studio') then
       raise exception 'Annotation formats require a Studio dataset' using errcode='PT422';
     end if;
     if d->>'format'='custom' and coalesce(ds.records->0->'config'->'export_columns','{}')='{}' then
       raise exception 'Configure the custom export column mapping' using errcode='PT422';
     end if;
     if exists(select from jsonb_array_elements(ds.records) r, jsonb_array_elements(r->'payload'->'annotations') ann
       where case
       when d->>'format'='webvtt' then ann->>'type' not in ('diarization','transcription','temporal','audio_segment','video_segment')
         or round((ann->>'end_seconds')::numeric*1000)<=round((ann->>'start_seconds')::numeric*1000)
       when d->>'format' in ('coco','voc','yolo') then ann?'frame' or ann?'track_id' or not (
         ann->>'type'='bounding_box' or (ann->>'type'='ocr' and ann?'width') or
         (d->>'format'='coco' and ann->>'type' in ('polygon','segmentation','mask')))
       else false end) then
       raise exception 'Export format is incompatible with this annotation geometry' using errcode='PT422';
     end if;
   end if;
   insert into exports(dataset_id,format) values(ds.id,d->>'format') returning id into eid;
   perform notify_company(pid,'export.ready',jsonb_build_object('export_id',eid,'dataset_id',ds.id));
   return jsonb_build_object('id',eid,'dataset_id',ds.id,'status','ready','format',d->>'format');
 when 'get_export' then return jsonb_build_object('id',ex.id,'dataset_id',ds.id,'project_id',pid,'status','ready','format',ex.format,'version',ds.version,'records',ds.records);
 end case;
end $$;
create function public.advanced_portal_v1(p_action text,p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare u uuid:=actor();
begin
 if not exists(select from public.company_profiles where id=u) then raise exception 'Enterprise identity required' using errcode='42501'; end if;
 if p_action='webhook' then raise exception 'Use the enterprise gateway for secure registration'; end if;
 insert into audit(actor,action) values(subject(),'portal.'||p_action); return tenant_request(u,p_action,p_data);
end $$;
create function public.advanced_enterprise_v1(p_key_hash text,p_action text,p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare k api_keys; scope text;
begin
 select * into k from api_keys where key_hash=p_key_hash and active and (expires_at is null or expires_at>now()) for update;
 if not found then raise exception 'Invalid API key' using errcode='28000'; end if;
 scope:=case p_action when 'modules' then 'modules:read' when 'project' then 'projects:write' when 'progress' then 'projects:read'
 when 'task' then 'tasks:write' when 'get_task' then 'tasks:read' when 'results' then 'results:read' when 'dataset' then 'datasets:write'
 when 'get_dataset' then 'datasets:read' when 'export' then 'exports:write' when 'get_export' then 'exports:read' when 'webhook' then 'webhooks:write' end;
 if scope is null or not scope=any(k.scopes) then raise exception 'API scope required' using errcode='42501'; end if;
 if k.window_start+interval '1 minute'<=clock_timestamp() then k.calls:=0; k.window_start:=clock_timestamp(); end if;
 if k.calls>=k.rate_limit then raise exception 'Rate limit exceeded' using errcode='PT429'; end if;
 update api_keys set window_start=k.window_start,calls=k.calls+1 where id=k.id;
 insert into audit(actor,action) values('key.'||k.id,p_action);
 return tenant_request(k.company_id,p_action,p_data);
end $$;

-- The worker has separate credentials and never receives a contributor session.
create function public.advanced_code_worker_v1(p_action text,p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare j code_jobs; definition jsonb; n int;
begin
 if p_action='claim' then
   select * into j from code_jobs where status='queued' or (status='running' and lease_until<now()) order by created_at for update skip locked limit 1;
   if not found then return 'null'; end if;
 elsif p_action='finish' then
   select * into strict j from code_jobs where id=(p_data->>'id')::uuid and token=(p_data->>'token')::uuid and status='running' and lease_until>now() for update;
 else raise exception 'Unknown code worker operation'; end if;
 select v.definition into strict definition from assignments a join task_versions v on v.task_id=a.task_id and v.version=a.task_version where a.id=j.assignment_id;
 if p_action='claim' then
   update code_jobs set status='running',token=gen_random_uuid(),lease_until=now()+interval '5 minutes' where id=j.id returning * into j;
   return jsonb_build_object('id',j.id,'token',j.token,'source',j.source,'language',j.language,'entry_point',definition->'config'->>'entry_point') ||
     case when definition->'config'->>'coding_mode'='test_generation' then jsonb_build_object('mode','test_generation',
       'reference_source',definition->'rules'->'reference_source','alternatives',definition->'rules'->'alternatives')
       else jsonb_build_object('tests',definition->'rules'->'tests','starter_code',definition->'config'->'starter_code') end;
 elsif p_action='finish' then
   n:=case when definition->'config'->>'coding_mode'='test_generation' then 1+jsonb_array_length(definition->'rules'->'alternatives')
     else jsonb_array_length(definition->'rules'->'tests') end;
   if (p_data->>'passed')::int is null or (p_data->>'passed')::int not between 0 and n then raise exception 'Invalid test result'; end if;
   if p_data?'analysis' and (jsonb_typeof(p_data->'analysis') is distinct from 'object' or pg_column_size(p_data->'analysis')>16000) then raise exception 'Invalid static report'; end if;
   if p_data?'fingerprints' then
     if jsonb_typeof(p_data->'fingerprints') is distinct from 'array' or jsonb_array_length(p_data->'fingerprints')>256 or exists(
       select from jsonb_array_elements_text(p_data->'fingerprints') f where f !~ '^[0-9a-f]{24}$' or f is null) then raise exception 'Invalid code signatures'; end if;
   end if;
   update code_jobs set status=case when (p_data->>'passed')::int=n then 'passed' else 'failed' end,
     static_analysis=p_data->'analysis',fingerprints=array(select distinct f from jsonb_array_elements_text(p_data->'fingerprints') f),
     passed=(p_data->>'passed')::int,failed=n-(p_data->>'passed')::int,feedback=left(p_data->>'feedback',500),token=null,lease_until=null where id=j.id;
   return '{"status":"recorded"}';
 end if; raise exception 'Unknown code worker operation';
end $$;
revoke all on all functions in schema xum_advanced from public,anon,authenticated;
revoke all on function public.advanced_enterprise_v1(text,text,jsonb),public.advanced_code_worker_v1(text,jsonb) from public,anon,authenticated;
grant execute on function public.advanced_enterprise_v1(text,text,jsonb),public.advanced_code_worker_v1(text,jsonb) to service_role;
revoke all on function public.advanced_admin_v1(text,jsonb),public.advanced_portal_v1(text,jsonb) from public,anon;
grant execute on function public.advanced_admin_v1(text,jsonb),public.advanced_portal_v1(text,jsonb) to authenticated;
commit;
