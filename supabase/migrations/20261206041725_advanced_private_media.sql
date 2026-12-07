begin;
insert into storage.buckets (id,name,public) values ('advanced-assets','advanced-assets',false),('advanced-inputs','advanced-inputs',false)
 on conflict(id) do nothing;
do $$ begin
 if exists(select from storage.buckets where id in ('advanced-assets','advanced-inputs') and public) then raise exception 'Advanced media requires private buckets'; end if;
end $$;
create function public.advanced_media_allowed_v1(bucket text,path text,writing boolean) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,xum_advanced as $$
declare u uuid; idval uuid; task_row tasks; assn assignments; reviewer boolean;
begin
 if bucket not in ('advanced-inputs','advanced-assets') or path !~* '^[0-9a-f-]{36}/[a-zA-Z0-9_./-]+$' or path like '%..%' then return false; end if;
 begin u:=actor(); idval:=split_part(path,'/',1)::uuid; exception when invalid_text_representation or insufficient_privilege then return false; end;
 if bucket='advanced-inputs' then
   if not exists(select from campaigns where project_id=idval) then return false; end if;
   if staff() or exists(select from campaigns where project_id=idval and company_id=u) then return true; end if;
   if writing then return false; end if;
   return exists(select from tasks t join assignments a on a.task_id=t.id where t.project_id=idval
     and (path in (t.config->>'asset_path',t.config->>'path',t.config->>'input_path',t.config->>'source_path',
       t.config->>'input_asset_path',t.config->>'input_media_path') or
       jsonb_path_exists(t.config,'$.**.path ? (@ == $path)',jsonb_build_object('path',path)) or
       jsonb_path_exists(t.config,'$.**.input_path ? (@ == $path)',jsonb_build_object('path',path)))
     and (a.user_id=u and a.status not in ('expired','cancelled') or
       a.status='submitted' and eligible() and competent(u,t,true) and t.created_by is distinct from u
       and (not sensitive_task(t) or exists(select from shield_exposures where assignment_id=a.id and user_id=u))));
 end if;
 select * into assn from assignments where id=idval;
 if not found then return false; end if;
 if writing then return assn.user_id=u and assn.status in ('assigned','in_progress','revision') and assn.expires_at>now(); end if;
 if assn.user_id=u or staff() then return true; end if;
 select * into strict task_row from tasks where id=assn.task_id;
 if not payload_uses_asset(assn.payload,path) then return false; end if;
 if not exists(select from assets where assets.path=advanced_media_allowed_v1.path and assignment_id=assn.id) then return false; end if;
 return (assn.status='approved' and exists(select from campaigns where project_id=task_row.project_id and company_id=u)) or
   (assn.status='submitted' and task_row.created_by is distinct from u and eligible() and competent(u,task_row,true)
     and (not sensitive_task(task_row) or exists(select from shield_exposures where assignment_id=assn.id and user_id=u)));
end $$;
revoke all on function public.advanced_media_allowed_v1(text,text,boolean) from public,anon;
grant execute on function public.advanced_media_allowed_v1(text,text,boolean) to authenticated;
create policy advanced_media_insert on storage.objects for insert to authenticated
 with check(bucket_id in ('advanced-assets','advanced-inputs') and public.advanced_media_allowed_v1(bucket_id,name,true));
create policy advanced_media_read on storage.objects for select to authenticated
 using(bucket_id in ('advanced-assets','advanced-inputs') and public.advanced_media_allowed_v1(bucket_id,name,false));
-- Existing permissive bucket policies must not allow overwrite or cross-tenant access.
create policy advanced_guard_read on storage.objects as restrictive for select to public
 using(case when bucket_id in ('advanced-assets','advanced-inputs') then
   case when current_user='authenticated' then public.advanced_media_allowed_v1(bucket_id,name,false) else false end else true end);
create policy advanced_guard_insert on storage.objects as restrictive for insert to public
 with check(case when bucket_id in ('advanced-assets','advanced-inputs') then
   case when current_user='authenticated' then public.advanced_media_allowed_v1(bucket_id,name,true) else false end else true end);
create policy advanced_immutable_update on storage.objects as restrictive for update to public
 using(bucket_id not in ('advanced-assets','advanced-inputs')) with check(bucket_id not in ('advanced-assets','advanced-inputs'));
create policy advanced_immutable_delete on storage.objects as restrictive for delete to public using(bucket_id not in ('advanced-assets','advanced-inputs'));

create function public.advanced_webhook_worker_v1(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare ev webhook_events; hook webhooks;
begin
 if p_action='claim' then
   select * into ev from webhook_events where delivered_at is null and next_attempt<=now() and attempts<8 order by next_attempt for update skip locked limit 1;
   if not found then return 'null'; end if;
   update webhook_events set token=gen_random_uuid(),attempts=attempts+1,next_attempt=now()+interval '2 minutes' where id=ev.id returning * into ev;
   select * into strict hook from webhooks where id=ev.webhook_id;
   return jsonb_build_object('id',ev.id,'token',ev.token,'url',hook.url,'encrypted_secret',hook.encrypted_secret,
     'body',jsonb_build_object('id',ev.id,'event',ev.event,'timestamp',ev.created_at,'data',ev.payload));
 elsif p_action='finish' then
   update webhook_events set delivered_at=case when p_data->'delivered'='true'::jsonb then now() end,
    next_attempt=now()+interval '1 minute'*power(2,attempts),token=null
    where id=(p_data->>'id')::uuid and token=(p_data->>'token')::uuid;
   if not found then raise exception 'Webhook lease expired'; end if;
   return '{"status":"recorded"}';
 end if; raise exception 'Unknown webhook worker operation';
end $$;
revoke all on function public.advanced_webhook_worker_v1(text,jsonb) from public,anon,authenticated;
grant execute on function public.advanced_webhook_worker_v1(text,jsonb) to service_role;
commit;
