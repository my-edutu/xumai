begin;
set local search_path=xum_advanced,pg_catalog;
create table quality_jobs (
 id uuid primary key default gen_random_uuid(), assignment_id uuid not null references assignments,
 kind text not null check(kind in ('source','video')), resource text not null, round int not null,
 token uuid, lease_until timestamptz, attempts int not null default 0, result jsonb, created_at timestamptz not null default now(),
 unique(assignment_id,kind,resource,round)
);
alter table quality_jobs enable row level security;
revoke all on quality_jobs from public,anon,authenticated,service_role;
create index quality_work on quality_jobs(created_at) where result is null;
create function queue_quality() returns trigger language plpgsql set search_path=pg_catalog,xum_advanced as $$
begin
 if tg_table_name='assets' then
  if new.kind='video' then insert into quality_jobs(assignment_id,kind,resource,round) values(new.assignment_id,'video',new.path,0); end if;
 elsif exists(select from assignments a join tasks t on t.id=a.task_id where a.id=new.assignment_id and t.module='verify') then
  insert into quality_jobs(assignment_id,kind,resource,round)
   select distinct new.assignment_id,'source',v->>'url',new.round from jsonb_array_elements(new.payload->'sources') v;
 end if;
 return new;
end $$;
create trigger inspect_asset after insert on assets for each row execute function queue_quality();
create trigger inspect_sources after insert on submission_versions for each row execute function queue_quality();

create function public.advanced_quality_worker_v1(p_action text,p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare j quality_jobs;
begin
 if p_action='claim' then
  select * into j from quality_jobs where result is null and (lease_until is null or lease_until<now())
   order by created_at for update skip locked limit 1;
  if not found then return 'null'; end if;
  update quality_jobs set token=gen_random_uuid(),lease_until=now()+interval '5 minutes',attempts=attempts+1 where id=j.id returning * into j;
  return jsonb_build_object('id',j.id,'token',j.token,'resource',j.resource,'kind',j.kind);
 elsif p_action='finish' then
  if jsonb_typeof(p_data->'result') is distinct from 'object' then raise exception 'Inspection result required'; end if;
  update quality_jobs set result=p_data->'result',token=null,lease_until=null where id=(p_data->>'id')::uuid and
   token=(p_data->>'token')::uuid and lease_until>now() and result is null;
  if not found then raise exception 'Inspection lease expired'; end if;
  return '{"status":"recorded"}';
 end if; raise exception 'Unknown quality operation';
end $$;
create function quality_results(a assignments) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'resource',resource,'result',result) order by created_at),'[]'::jsonb) from quality_jobs
 where assignment_id=a.id and (round=a.round or (kind='video' and resource=a.payload->>'video_path'))
$$;
create function guard_media_approval() returns trigger language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare t tasks; info jsonb;
begin
 if new.status<>'approved' then return new; end if;
 select * into strict t from tasks where id=new.task_id;
 if t.module='robotics' then
  select result into info from quality_jobs where assignment_id=new.id and kind='video' and resource=new.payload->>'video_path';
  if info is null then raise exception 'Video inspection pending' using errcode='PT409'; end if;
  if not score_value(info->'width',coalesce((t.config->>'minimum_width')::numeric,1),32768)
    or not score_value(info->'height',coalesce((t.config->>'minimum_height')::numeric,1),32768)
    or least((info->>'width')::numeric,(info->>'height')::numeric)<coalesce(rtrim(t.config->>'video_resolution','p')::int,1) then
      raise exception 'Video resolution falls below the task requirement' using errcode='22023';
  end if;
  if info->'decodable' is distinct from 'true'::jsonb or
   not score_value(info->'duration_seconds',coalesce((t.config->>'minimum_duration_seconds')::numeric,0.01),coalesce((t.config->>'maximum_duration_seconds')::numeric,86400))
   or abs((info->>'duration_seconds')::numeric-(new.payload->>'duration_seconds')::numeric)>1 then
     raise exception 'Recording duration or media verification failed. Return for revision.' using errcode='22023'; end if;
 elsif t.module='verify' and exists(select from quality_jobs where assignment_id=new.id and round=new.round and result is null) then
  raise exception 'Source accessibility check pending' using errcode='PT409';
 end if;
 new.checks:=new.checks||jsonb_build_object('resource_checks',quality_results(new));
 return new;
end $$;
create trigger verify_resources before update of status on assignments for each row when (new.status='approved' and old.status<>'approved') execute function guard_media_approval();
revoke all on all functions in schema xum_advanced from public,anon,authenticated;
revoke all on function public.advanced_quality_worker_v1(text,jsonb) from public,anon,authenticated;
grant execute on function public.advanced_quality_worker_v1(text,jsonb) to service_role;
commit;
