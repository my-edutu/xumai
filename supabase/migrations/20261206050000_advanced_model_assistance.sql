begin;
set local search_path = xum_advanced, pg_catalog;

create table model_authorizations (
  project_id uuid not null references campaigns,
  provider text not null check (provider ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  capability text not null check(capability in ('question_draft','preliminary_review','vision','transcription',
    'similarity','pose','segmentation','ocr','moderation')),
  agreement text not null check(length(trim(agreement)) between 1 and 250),
  authorized_by uuid not null references public.users,
  authorized_at timestamptz not null default now(),
  primary key(project_id,provider,capability)
);
alter table model_authorizations enable row level security;
revoke all on model_authorizations from public, anon, authenticated, service_role;

-- Consent is controlled by the owning enterprise through its verified session.
create function public.advanced_model_permission_v1(p_project uuid,p_provider text,p_capability text,p_agreement text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare owner_id uuid:=actor();
begin
 if not exists(select from campaigns where project_id=p_project and company_id=owner_id) then
   raise exception 'Campaign unavailable' using errcode='42501'; end if;
 if p_agreement is null then
   delete from model_authorizations where project_id=p_project and provider=p_provider and capability=p_capability;
 else
   insert into model_authorizations(project_id,provider,capability,agreement,authorized_by)
   values(p_project,p_provider,p_capability,p_agreement,owner_id)
   on conflict(project_id,provider,capability) do update set agreement=excluded.agreement,
     authorized_by=excluded.authorized_by,authorized_at=now();
 end if;
 insert into audit(actor,action,entity_id) values(subject(),
   concat(case when p_agreement is null then 'provider.revoke.' else 'provider.authorize.' end,p_provider,'.',p_capability),p_project);
 return jsonb_build_object('authorized',p_agreement is not null);
end $$;

create function public.advanced_model_input_v1(p_task uuid,p_provider text,p_capability text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare t tasks; owner_id uuid:=actor(); path text; input jsonb;
begin
 select tasks.* into t from tasks join campaigns using(project_id)
   where tasks.id=p_task and (campaigns.company_id=owner_id or staff());
 if t.id is null or not exists(select from model_authorizations where project_id=t.project_id
    and provider=p_provider and capability=p_capability) then
    raise exception 'Campaign permission required for this provider and use' using errcode='42501'; end if;
 -- Send only task materials. Hidden checks, reviews, identities and payment records stay in XUM.
 input:=jsonb_strip_nulls(jsonb_build_object('module',t.module,'instructions',t.instructions,
   'language',t.language,'question',t.config->'question','claim',t.config->'claim','prompt',t.config->'prompt',
   'classes',t.config->'classes','policy',t.config->'policy','policy_version',t.config->'policy_version'));
 if p_capability in ('vision','transcription','pose','segmentation','ocr') then
   path:=t.config->>'asset_path';
   if path is null or split_part(path,'/',1)<>t.project_id::text or path like '%..%'
      or not exists(select from storage.objects where bucket_id='advanced-inputs' and name=path) then
     raise exception 'An input asset from this campaign is required' using errcode='22023'; end if;
 end if;
 insert into audit(actor,action,entity_id) values(subject(),'provider.request.'||p_provider||'.'||p_capability,t.id);
 return jsonb_build_object('input',input,'asset_path',path);
end $$;
revoke all on function public.advanced_model_permission_v1(uuid,text,text,text),
 public.advanced_model_input_v1(uuid,text,text) from public,anon;
grant execute on function public.advanced_model_permission_v1(uuid,text,text,text),
 public.advanced_model_input_v1(uuid,text,text) to authenticated;
commit;
