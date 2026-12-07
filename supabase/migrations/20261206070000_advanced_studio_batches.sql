begin;
set local search_path=xum_advanced,pg_catalog;

create table studio_batches (
 project_id uuid not null references campaigns,
 reference text not null check(length(trim(reference)) between 1 and 120),
 template jsonb not null,
 primary key(project_id,reference)
);
create table studio_batch_assets (
 project_id uuid not null, reference text not null, asset_id text not null,
 asset jsonb not null, task_id uuid not null unique references tasks,
 primary key(project_id,reference,asset_id),
 foreign key(project_id,reference) references studio_batches
);
alter table studio_batches enable row level security;
alter table studio_batch_assets enable row level security;
revoke all on studio_batches,studio_batch_assets from public,anon,authenticated,service_role;

-- The caller has already resolved the company or staff identity and its campaign.
create function studio_import(pid uuid,d jsonb,creator uuid) returns jsonb language plpgsql
set search_path=pg_catalog,xum_advanced as $$
declare ref text:=d->>'batch_reference'; templ jsonb:=d->'template'; original jsonb; row_asset jsonb;
 cfg jsonb; aid text; object_path text; old studio_batch_assets; tid uuid;
 added int:=0; reused int:=0; ids jsonb:='[]'; kind text; file_label text;
begin
 if jsonb_typeof(d->'batch_reference') is distinct from 'string' or length(trim(ref)) not between 1 and 120
    or jsonb_typeof(templ) is distinct from 'object' or templ->>'module' is distinct from 'studio'
    or not list_value(templ->'config'->'classes') or not text_value(templ->'title')
    or jsonb_typeof(d->'assets') is distinct from 'array' then raise exception 'Supply a batch reference, a Studio task template, its classes and an asset list' using errcode='22023'; end if;
 if jsonb_array_length(d->'assets') not between 1 and 100 or octet_length(d::text)>1800000 then raise exception 'Send between one and 100 assets per request' using errcode='22023';end if;
 if exists(select from jsonb_array_elements(templ->'config'->'classes') c
    group by c having not text_value(c) or (c#>>'{}') ~ '[[:cntrl:]]' or count(*)>1)
    then raise exception 'Use unique, nonempty annotation class names' using errcode='22023'; end if;
 perform lock_project(pid);
 insert into studio_batches values(pid,ref,templ) on conflict do nothing;
 select template into strict original from studio_batches where project_id=pid and reference=ref;
 if original<>templ then raise exception 'This batch already uses different task settings' using errcode='PT409'; end if;
 for row_asset in select value from jsonb_array_elements(d->'assets') loop
   aid:=row_asset->>'asset_id'; object_path:=row_asset->>'asset_path'; kind:=coalesce(row_asset->>'media_type','image');
   if jsonb_typeof(row_asset) is distinct from 'object' or not text_value(row_asset->'asset_id') or length(aid)>250
      or not text_value(row_asset->'asset_path') or split_part(object_path,'/',1)<>pid::text or object_path !~ '^[0-9a-f-]{36}/[a-zA-Z0-9_./-]+$' or position('..' in object_path)>0 or position('//' in object_path)>0
      or kind not in ('image','video','audio') or row_asset-array['asset_id','asset_path','media_type','file_name','image_width','image_height','duration_seconds']<>'{}'::jsonb
      then raise exception 'Invalid Studio asset identifier, medium or campaign path' using errcode='22023'; end if;
   file_label:=coalesce(row_asset->>'file_name',regexp_replace(object_path,'^.*/',''));
   if (row_asset?'file_name' and not text_value(row_asset->'file_name')) or length(file_label) not between 1 and 255
      or file_label in ('.','..') or file_label ~ '[/:[:cntrl:]]' or strpos(file_label,chr(92))>0
      then raise exception 'Use a media filename without folders or control characters' using errcode='22023'; end if;
   if kind in ('image','video') and not (score_value(row_asset->'image_width',1,100000) and score_value(row_asset->'image_height',1,100000)
      and row_asset->>'image_width' ~ '^[1-9][0-9]*$' and row_asset->>'image_height' ~ '^[1-9][0-9]*$') then raise exception 'Include the original image or video dimensions'; end if;
   if kind in ('video','audio') and not score_value(row_asset->'duration_seconds',0.001,86400) then raise exception 'Include the media duration';end if;
   select * into old from studio_batch_assets where project_id=pid and reference=ref and asset_id=aid;
   if found then
     if old.asset<>row_asset then raise exception 'Asset % already refers to different input or metadata',aid using errcode='PT409';end if;
     reused:=reused+1;tid:=old.task_id;
   else
     if not exists(select from storage.objects where bucket_id='advanced-inputs' and name=object_path) then
       raise exception 'Campaign input for % is missing',aid using errcode='22023';end if;
     cfg:=templ->'config'||row_asset||jsonb_build_object('media_type',kind,'file_name',file_label,'inputs',jsonb_build_array(jsonb_build_object('path',object_path)));
     tid:=(task_create(pid,templ||jsonb_build_object('title',left(templ->>'title',145)||' · '||left(aid,105),'config',cfg),creator)->>'id')::uuid;
     insert into studio_batch_assets values(pid,ref,aid,row_asset,tid);
     added:=added+1;
   end if;
   ids:=ids||jsonb_build_array(jsonb_build_object('asset_id',aid,'task_id',tid));
 end loop;
 return jsonb_build_object('batch_reference',ref,'created',added,'existing',reused,'tasks',ids);
end $$;

-- A project lock serializes imports, reservations and releases. Check available
-- funds once per chunk; a failure rolls back every publication in that chunk.
create function publish_task_set(pid uuid,ids uuid[],expert_verified boolean) returns int language plpgsql
set search_path=pg_catalog,xum_advanced as $$
declare t tasks; available bigint; occupied int; amount bigint; published int:=0;
begin
 perform lock_project(pid);
 select funded_minor-spent_minor-reserved(pid) into strict available from campaigns where project_id=pid;
 for t in select * from tasks where project_id=pid and id=any(ids) order by id for update loop
   if t.status='active' then continue; end if;
   if t.status not in ('draft','paused') or t.deadline<=now() or not exists(select from modules where module=t.module and enabled) then raise exception 'Enable the module and use an open task'; end if;
   if t.config->>'origin'='ai_generated' and t.status='draft' then
     if expert_verified is not true then raise exception 'Staff verification of the generated question is required'; end if;
     t.rules:=t.rules||jsonb_build_object('verified_by_expert',true,'verified_by',subject());
     update tasks set rules=t.rules where id=t.id;
   end if;
   perform check_task(t);
   select count(*) into occupied from assignments where task_id=t.id and status not in ('cancelled','expired','rejected');
   amount:=unit_cost(t)*(t.quota-occupied);
   if available<amount then raise exception 'Fund the campaign before publishing'; end if;
   insert into task_versions(task_id,version,definition) values(t.id,t.version,to_jsonb(t)-'pool_minor') on conflict do nothing;
   update tasks set pool_minor=amount,status='active' where id=t.id;
   published:=published+1; available:=available-amount;
 end loop;
 return published;
end $$;

create function studio_publish(pid uuid,d jsonb) returns jsonb language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare ids uuid[]; n int; remaining int; ref text:=d->>'batch_reference';
begin
 perform lock_project(pid);
 if not exists(select from studio_batches where project_id=pid and reference=ref) then raise exception 'Unknown Studio batch' using errcode='PT404';end if;
 select array(select b.task_id from studio_batch_assets b join tasks t on t.id=b.task_id
   where b.project_id=pid and b.reference=ref and t.status='draft' order by b.asset_id limit 100) into ids;
 n:=publish_task_set(pid,ids,d->'expert_verified'='true'::jsonb);
 select count(*) into remaining from studio_batch_assets b join tasks t on t.id=b.task_id where b.project_id=pid and b.reference=ref and t.status='draft';
 return jsonb_build_object('batch_reference',ref,'published',n,'remaining',remaining);
end $$;
revoke all on function studio_import(uuid,jsonb,uuid),publish_task_set(uuid,uuid[],boolean),studio_publish(uuid,jsonb) from public,anon,authenticated,service_role;
-- Use a deadline and UUID cursor so accepting an offer between pages cannot shift the next page.
create index advanced_offer_cursor on tasks(module,deadline,id) where status='active';
create function public.advanced_task_page_v1(p_module text,p_limit int,p_after jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare uid uuid:=actor(); pid uuid; after_time timestamptz; after_id uuid;
begin
 if p_limit is null or p_limit not between 1 and 101 then raise exception 'Invalid page size' using errcode='22023'; end if;
 if p_after is not null and p_after<>'null'::jsonb then
   after_time:=(p_after->>'deadline')::timestamptz;
   after_id:=(p_after->>'id')::uuid;
   if after_time is null or after_id is null then raise exception 'Invalid task cursor' using errcode='22023';end if;
 end if;
 if not eligible() or not exists(select from modules where module=p_module and enabled) then return '[]';end if;
 for pid in select distinct q.project_id from tasks q join assignments a on a.task_id=q.id
   where q.module=p_module and a.expires_at<=now() and a.status in ('assigned','in_progress','revision') order by q.project_id
 loop perform lock_project(pid);end loop;
 return coalesce((select jsonb_agg(task_card(page.entry,false) order by (page.entry).deadline,(page.entry).id) from (
   select q as entry from tasks q where q.module=p_module and q.status='active' and q.deadline>now()
   and (after_id is null or (q.deadline,q.id)>(after_time,after_id))
   and q.pool_minor>=unit_cost(q) and competent(uid,q)
   and not exists(select from assignments a where a.task_id=q.id and a.user_id=uid and a.status not in ('cancelled','expired'))
   order by q.deadline,q.id limit p_limit) page),'[]'::jsonb);
end $$;
revoke all on function public.advanced_task_page_v1(text,int,jsonb) from public,anon,service_role;
grant execute on function public.advanced_task_page_v1(text,int,jsonb) to authenticated;

create or replace function public.advanced_admin_v1(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare d jsonb:=p_data; outval jsonb; pid uuid; tid uuid; eid uuid; a assignments; t tasks; c campaigns; funding_row funding; amount bigint; n int; available bigint; uid uuid;
begin
 if not staff() then raise exception 'Administrator grant required' using errcode='42501'; end if;
 uid:=actor();
 if p_action='overview' then
   return jsonb_build_object(
    'modules',(select jsonb_agg(to_jsonb(m)-'questions' order by module) from modules m),
    'projects',coalesce((select jsonb_agg(campaign_info(c1)) from campaigns c1),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc,page.id) from (
      select q.* from tasks q order by q.created_at desc,q.id
      limit (case when d?'task_limit' then greatest(1,least(100,(d->>'task_limit')::int)) end)
      offset greatest(0,coalesce((d->>'task_offset')::int,0))) page),'[]'::jsonb),
    'task_count',(select count(*) from tasks),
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
   if p_action='task' then
     outval:=case when d?'batch_reference' then studio_import(pid,d,uid) else task_create(pid,d,uid) end;
   elsif p_action='studio_publish' then outval:=studio_publish(pid,d);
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
     if t.id is null then raise exception 'Task ID required'; end if;
     perform publish_task_set(pid,array[t.id],d->'expert_verified'='true'::jsonb);
     outval:=jsonb_build_object('id',t.id,'status','active');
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
create or replace function tenant_request(company uuid,p_action text,d jsonb) returns jsonb language plpgsql set search_path=pg_catalog,xum_advanced as $$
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
 when 'task' then return case when d?'batch_reference' then studio_import(pid,d,company) else task_create(pid,d,company) end;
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
commit;
