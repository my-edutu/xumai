begin;
set local search_path = xum_advanced, pg_catalog;

create function subject() returns text language plpgsql stable set search_path=pg_catalog as $$
declare s text:=auth.jwt()->>'sub';
begin
 if auth.jwt()->>'role' is distinct from 'authenticated' or coalesce(length(s),0)=0 then
   raise exception 'Authentication required' using errcode='28000'; end if;
 return s;
end $$;

create function actor() returns uuid language plpgsql stable set search_path=pg_catalog,xum_advanced as $$
declare s text:=subject(); u uuid;
begin
 if s ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   select id into u from public.users where id=s::uuid and is_active;
 else
   select l.legacy_user_id into u from xum_monetization.contributor_identity_links l join public.users u on u.id=l.legacy_user_id
   where l.clerk_subject=s and l.link_state='verified' and u.is_active;
 end if;
 if u is null then raise exception 'Verified identity required' using errcode='42501'; end if;
 return u;
end $$;

create function staff() returns boolean language sql stable set search_path=pg_catalog,xum_advanced as $$
 select exists(select from staff_grants where subject=xum_advanced.subject() and (expires_at is null or expires_at>now()))
$$;
create function eligible() returns boolean language plpgsql stable set search_path=pg_catalog as $$
begin
 if auth.jwt()->>'sub' !~ '^user_[A-Za-z0-9]+$' then return false; end if;
 return public.get_my_monetization_status_v1()->>'status'='eligible';
end $$;
create function competent(u uuid,t tasks,reviewing boolean default false) returns boolean language sql stable set search_path=pg_catalog,xum_advanced as $$
 select exists(select from credentials c where c.user_id=u and c.module=t.module and c.score>=t.min_score
   and c.competency=t.qualification_required and (not reviewing or c.reviewer))
 and (t.target_country is null or exists(select from xum_monetization.contributor_identity_links l
    where l.legacy_user_id=u and xum_monetization.latest_verified_signal(l.id,'residence_country')=to_jsonb(t.target_country)))
$$;
create function unit_cost(t tasks) returns bigint language sql immutable as $$
 select t.reward_minor+t.review_reward_minor*t.min_reviewers
$$;
create function reserved(pid uuid) returns bigint language sql stable set search_path=pg_catalog,xum_advanced as $$
 select coalesce((select sum(pool_minor) from tasks where project_id=pid),0)
   +coalesce((select sum(a.reserve_minor) from assignments a join tasks t on t.id=a.task_id where t.project_id=pid),0)
$$;
create function sensitive_task(t tasks) returns boolean language sql immutable set search_path=pg_catalog,xum_advanced as $$
 select t.module='shield' or coalesce(t.config->'sensitive'='true'::jsonb,false)
$$;
create function task_card(t tasks, reveal boolean) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 select (to_jsonb(t)-array['rules','created_by','pool_minor','instructions','config','title'])
 || jsonb_build_object('currency',(select currency from campaigns where project_id=t.project_id),
 'title',case when sensitive_task(t) and not reveal then 'Safety evaluation' else t.title end,
 'instructions',case when sensitive_task(t) and not reveal then 'Sensitive material. Read the content warning before accepting.' else t.instructions end,
 'config',case when sensitive_task(t) and not reveal then jsonb_build_object('sensitive',true,'warning',coalesce(t.config->>'warning','This assignment may contain sensitive material.'),'policy_version',t.config->>'policy_version',
     'consent_text',t.config->'consent_text','license_text',t.config->'license_text') else t.config end)
$$;
create function assignment_card(a assignments,t tasks) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 select (to_jsonb(a)-array['user_id','reserve_minor'])||jsonb_build_object('task',task_card(t,true),
 'sensitive_consent',exists(select from consents c where c.assignment_id=a.id and c.sensitive),
 'assets',coalesce((select jsonb_agg(jsonb_build_object('path',s.path,'kind',s.kind)) from assets s where s.assignment_id=a.id and (a.user_id=actor() or staff() or payload_uses_asset(a.payload,s.path))),'[]'::jsonb))
$$;
create function expire_work(pid uuid) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare item record;
begin
 for item in select a.id,a.task_id,a.reserve_minor from assignments a join tasks t on t.id=a.task_id
    where t.project_id=pid and a.expires_at<=now() and a.status in ('assigned','in_progress','revision') for update of a loop
   update assignments set status='expired',reserve_minor=0,revision=revision+1 where id=item.id;
   update tasks set pool_minor=pool_minor+item.reserve_minor where id=item.task_id and status='active' and deadline>now();
 end loop;
 update tasks set status='paused',pool_minor=0 where project_id=pid and status='active' and deadline<=now();
end $$;
create function lock_project(pid uuid) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
begin
 perform 1 from campaigns where project_id=pid for update;
 if not found then raise exception 'Project unavailable' using errcode='PT404'; end if;
 perform expire_work(pid);
end $$;

create function exposure(u uuid,aid uuid,t tasks,consented boolean) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
begin
 if not sensitive_task(t) then return; end if;
 if consented is distinct from true then raise exception 'Sensitive content opt-in required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,1));
 if exists(select from shield_exposures where user_id=u and assignment_id=aid) then return; end if;
 if (select count(*) from shield_exposures where user_id=u and opened_at>now()-interval '24 hours') >=
   least(50,greatest(1,coalesce((t.config->>'daily_exposure_limit')::integer,5))) then
   raise exception 'Daily sensitive content exposure limit reached'; end if;
 insert into shield_exposures(user_id,assignment_id) values(u,aid);
end $$;

-- Independent of withdrawal availability. Held entitlements retain their original currency.
create function post_earning(eid uuid) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare e earnings; bal numeric; tx uuid;
begin
 select * into strict e from earnings where id=eid for update;
 if e.state='credited' or e.usd_amount is null or e.usd_amount<=0
   or not exists(select from xum_monetization.program_controls where singleton and earnings_enabled) then return; end if;
 update public.users set balance=balance+e.usd_amount,total_earned=total_earned+e.usd_amount where id=e.user_id returning balance into strict bal;
 insert into public.transactions(user_id,type,amount,balance_after,description)
 values(e.user_id,'earning',e.usd_amount,bal,'XUM advanced assignment '||e.assignment_id) returning id into tx;
 update earnings set state='credited',transaction_id=tx where id=eid;
end $$;
create function reward(a assignments,t tasks,u uuid,kind_name text,amt bigint) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare c campaigns; eid uuid; usd numeric;
begin
 if amt<=0 then return; end if;
 select * into strict c from campaigns where project_id=t.project_id;
 usd:=case when c.currency='USD' then amt/100.0 else round(public.convert_currency(amt/100.0,c.currency,'USD'),2) end;
 insert into earnings(assignment_id,user_id,kind,amount_minor,currency,usd_amount)
 values(a.id,u,kind_name,amt,c.currency,usd) on conflict(assignment_id,user_id,kind) do nothing returning id into eid;
 if eid is null then return; end if;
 update campaigns set spent_minor=spent_minor+amt where project_id=t.project_id;
 update public.company_wallets set reserved_balance=reserved_balance-amt/100.0,total_spent=total_spent+amt/100.0
 where company_id=c.company_id and currency=c.currency and reserved_balance>=amt/100.0;
 if not found then raise exception 'Escrow reconciliation failed'; end if;
 perform post_earning(eid);
end $$;
create function notify_company(pid uuid,event_name text,details jsonb) returns void language sql set search_path=pg_catalog,xum_advanced as $$
 insert into webhook_events(webhook_id,event,payload)
 select w.id,event_name,details from webhooks w join campaigns c on c.company_id=w.company_id
 where c.project_id=pid and event_name=any(w.events)
$$;
create function finish(a assignments,t tasks,verdict text,note text,score int) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare item record; paid bigint:=0; final_state text;
begin
 if coalesce(length(trim(note)),0)=0 or score is null or score not between 0 and 100 then raise exception 'Score and reason required'; end if;
 case verdict
 when 'revision' then update assignments set status='revision',draft=payload,reason=note,revision=revision+1,
    expires_at=least(t.deadline,now()+interval '48 hours') where id=a.id; return;
 when 'approve' then final_state:='approved';
 when 'reject' then final_state:='rejected';
 else raise exception 'Invalid review decision'; end case;
 if verdict='approve' then perform reward(a,t,a.user_id,'contributor',t.reward_minor); paid:=t.reward_minor; end if;
 for item in select reviewer_id from reviews where assignment_id=a.id and round=a.round order by created_at,reviewer_id limit t.min_reviewers loop
   if not exists(select from earnings e where e.assignment_id=a.id and e.user_id=item.reviewer_id and e.kind='reviewer') then
     perform reward(a,t,item.reviewer_id,'reviewer',t.review_reward_minor); paid:=paid+t.review_reward_minor;
   end if;
 end loop;
 if paid>a.reserve_minor then raise exception 'Reserved reward insufficient'; end if;
 update assignments set status=final_state,reason=note,quality_score=score,reserve_minor=0,revision=revision+1 where id=a.id;
 update tasks set pool_minor=pool_minor+a.reserve_minor-paid where id=t.id and status='active';
 if verdict='approve' then
   perform notify_company(t.project_id,'submission.approved',jsonb_build_object('project_id',t.project_id,'task_id',t.id,'record_id',a.id));
   if (select count(*) from assignments where task_id=t.id and status='approved')>=t.quota then
     update tasks set status='completed',pool_minor=0 where id=t.id;
   end if;
 end if;
end $$;

create function public.advanced_contributor_v1(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,xum_advanced as $$
declare u uuid:=actor(); d jsonb:=p_data; t tasks; a assignments; md modules; idval uuid; pid uuid;
  result jsonb; ok boolean; n int; points int; decision text; note text; val jsonb; amount bigint; idx int; question jsonb;
begin
 if p_action='catalog' then
   ok:=eligible();
   select jsonb_agg(jsonb_build_object('module',m.module,'enabled',m.enabled,'training',m.training,
    'qualified',ok and exists(select from credentials c where c.user_id=u and c.module=m.module and c.score>=80),
    'available',(select count(*) from tasks q where ok and m.enabled and q.module=m.module and q.status='active' and q.deadline>now()
      and q.pool_minor>=unit_cost(q) and competent(u,q) and not exists(select from assignments aa where aa.task_id=q.id and aa.user_id=u and aa.status not in ('expired','cancelled')))) order by m.module)
   into result from modules m; return result;
 elsif p_action='earnings' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',q.title,'module',q.module,'amount_minor',e.amount_minor,'currency',e.currency,'state',e.state,'kind',e.kind) order by aa.created_at desc)
    from earnings e join assignments aa on aa.id=e.assignment_id join tasks q on q.id=aa.task_id where e.user_id=u),'[]');
 elsif p_action='mine' then
   return coalesce((select jsonb_agg(assignment_card(a1,t1) order by a1.created_at desc) from assignments a1 join tasks t1 on t1.id=a1.task_id
     where a1.user_id=u and (d->>'module' is null or t1.module=d->>'module')),'[]');
 elsif p_action in ('training','assess','tasks','reviews') then
   select * into strict md from modules where module=d->>'module' and enabled;
   if p_action='training' then return jsonb_build_object('lesson',md.training,'questions',
     (select jsonb_agg(jsonb_build_object('prompt',q->0,'choices',q->1) order by i) from jsonb_array_elements(md.questions) with ordinality r(q,i)));
   elsif p_action='assess' then
     perform pg_advisory_xact_lock(hashtextextended(u::text||md.module,2));
     if exists(select from assessment_attempts where user_id=u and module=md.module and created_at>now()-interval '5 minutes') then raise exception 'Wait five minutes before another attempt'; end if;
     if jsonb_typeof(d->'answers') is distinct from 'array' or jsonb_array_length(d->'answers')<>jsonb_array_length(md.questions) then raise exception 'Answer every question'; end if;
     n:=0; idx:=0;
     for question in select value from jsonb_array_elements(md.questions) loop
       if d->'answers'->idx=question->2 then n:=n+1; end if; idx:=idx+1;
     end loop;
     points:=100*n/idx;
     insert into assessment_attempts(user_id,module,score) values(u,md.module,points);
     if points>=80 then insert into credentials(user_id,module,score) values(u,md.module,points)
       on conflict(user_id,module,competency) do update set score=greatest(credentials.score,excluded.score); end if;
     return jsonb_build_object('passed',points>=80,'score',points);
   end if;
   if not eligible() then return '[]'; end if;
   if p_action='tasks' then
     for pid in select distinct q.project_id from tasks q join assignments aa on aa.task_id=q.id
       where q.module=md.module and aa.expires_at<=now() and aa.status in ('assigned','in_progress','revision') order by q.project_id
     loop perform lock_project(pid); end loop;
   end if;
   if p_action='tasks' then return coalesce((select jsonb_agg(task_card(q,false) order by q.deadline) from tasks q
     where q.module=md.module and q.status='active' and q.deadline>now() and q.pool_minor>=unit_cost(q) and competent(u,q)
       and not exists(select from assignments aa where aa.task_id=q.id and aa.user_id=u and aa.status not in ('cancelled','expired'))),'[]');
   else return coalesce((select jsonb_agg(case when sensitive_task(q) then jsonb_build_object('id',aa.id,'status',aa.status,'task',task_card(q,false))
        else assignment_card(aa,q)-'draft' end order by aa.submitted_at) from assignments aa join tasks q on q.id=aa.task_id
     where q.module=md.module and aa.status='submitted' and aa.user_id<>u and q.created_by is distinct from u and competent(u,q,true)
       and not exists(select from reviews r where r.assignment_id=aa.id and r.round=aa.round and r.reviewer_id=u)),'[]'); end if;
 end if;
 if p_action='accept' then idval:=(d->>'task_id')::uuid;
 else select task_id into idval from assignments where id=(d->>'assignment_id')::uuid; end if;
 select project_id into pid from tasks where id=idval; perform lock_project(pid);
 select * into strict t from tasks where id=idval;
 if p_action='accept' then
   if t.status<>'active' or not exists(select from modules where module=t.module and enabled)
     or not eligible() or not competent(u,t) or (d->'consent') is distinct from 'true'::jsonb then raise exception 'Task unavailable or qualification and consent required' using errcode='42501'; end if;
   select * into a from assignments where task_id=t.id and user_id=u and status not in ('expired','cancelled');
   if found then return assignment_card(a,t); end if;
   amount:=unit_cost(t);
   if t.pool_minor<amount or (select count(*) from assignments where task_id=t.id and status not in ('rejected','expired','cancelled'))>=t.quota then raise exception 'No funded places available'; end if;
   insert into assignments(task_id,task_version,user_id,reserve_minor,expires_at)
     values(t.id,t.version,u,amount,least(t.deadline,now()+interval '48 hours')) returning * into a;
   perform exposure(u,a.id,t,(d->'sensitive_consent')='true'::jsonb);
   insert into consents select a.id,t.consent_version,t.license_version,sensitive_task(t),now(),
     xum_monetization.latest_verified_signal(l.id,'residence_country')#>>'{}' from xum_monetization.contributor_identity_links l where l.legacy_user_id=u;
   update tasks set pool_minor=pool_minor-amount where id=t.id;
   return assignment_card(a,t);
 end if;
 select * into strict a from assignments where id=(d->>'assignment_id')::uuid for update;
 if p_action in ('review','open_review') then
   if a.user_id=u or t.created_by=u or not eligible() or not competent(u,t,true) then raise exception 'Independent qualified reviewer required' using errcode='42501'; end if;
   select * into val from (select to_jsonb(r) from reviews r where r.assignment_id=a.id and r.round=a.round and r.reviewer_id=u) x;
   if val is not null and p_action='review' and val->>'decision'=d->>'decision' then return jsonb_build_object('status',a.status); end if;
   if a.status<>'submitted' or val is not null then raise exception 'Review closed'; end if;
   perform exposure(u,a.id,t,(d->'sensitive_consent')='true'::jsonb);
   if p_action='open_review' then return (assignment_card(a,t)-'draft')||jsonb_build_object('resource_checks',quality_results(a)); end if;
   decision:=d->>'decision'; note:=d->>'reason'; points:=(d->>'score')::int;
   insert into reviews values(a.id,a.round,u,decision,points,note,now());
   select count(*),count(distinct r.decision)=1,round(avg(score)) into n,ok,points from reviews r where r.assignment_id=a.id and r.round=a.round;
   if decision='escalate' or not ok or (n>=t.min_reviewers and a.checks->>'requires_expert'='true') then
     update assignments set status='escalated',reason='Independent expert decision required' where id=a.id;
   elsif n>=t.min_reviewers then perform finish(a,t,decision,note,points); end if;
   return jsonb_build_object('status',(select status from assignments where id=a.id));
 end if;
 if a.user_id<>u then raise exception 'Assignment unavailable' using errcode='42501'; end if;
 if p_action='recording_quality' then
   select j.result into val from quality_jobs j where j.assignment_id=a.id and j.kind='video' and j.resource=d->>'path';
   if not found then raise exception 'Recording unavailable' using errcode='42501'; end if;
   return jsonb_build_object('status',case when val is null then 'pending' else 'ready' end,'result',val);
 end if;
 if p_action='appeal' then
   if a.status<>'rejected' or not text_value(d->'reason') then raise exception 'Rejected assignment and appeal reason required'; end if;
   insert into appeals(assignment_id,reason) values(a.id,d->>'reason') on conflict(assignment_id) do nothing;
   return jsonb_build_object('status','appealed');
 end if;
 if p_action='submit' and a.payload=d->'payload' and a.status in ('submitted','escalated','approved','rejected') then return assignment_card(a,t); end if;
 if a.status not in ('assigned','in_progress','revision') then raise exception 'Assignment is locked'; end if;
 if p_action='cancel' then
   update assignments set status='cancelled',reserve_minor=0,revision=revision+1 where id=a.id;
   update tasks set pool_minor=pool_minor+a.reserve_minor where id=t.id and status='active'; return '{"status":"cancelled"}';
 end if;
 if not eligible() or not competent(u,t) or not exists(select from modules where module=t.module and enabled) then raise exception 'Qualification or module unavailable' using errcode='42501'; end if;
 if p_action='asset_status' then
   return jsonb_build_object('exists',split_part(d->>'path','/',1)=a.id::text and exists(select from storage.objects where bucket_id='advanced-assets' and name=d->>'path'));
 elsif p_action='asset' then
   if split_part(d->>'path','/',1)<>a.id::text or not exists(select from storage.objects where bucket_id='advanced-assets' and name=d->>'path') then raise exception 'Upload not found'; end if;
   insert into assets values(d->>'path',a.id,d->>'kind',now()) on conflict(path) do nothing; return jsonb_build_object('path',d->>'path');
 elsif p_action in ('run_code','code_status') then
   if t.module<>'code' then raise exception 'Coding assignment required'; end if;
   if p_action='run_code' then
     if coalesce(t.config->>'coding_mode','implementation') not in ('implementation','repository','test_generation') then raise exception 'This assignment uses independent written review'; end if;
     if (d->>'language') is distinct from (t.config->>'language') or not text_value(d->'source') or octet_length(d->>'source')>64000 then raise exception 'Invalid source or language'; end if;
     if t.config->>'coding_mode'='test_generation' then
       if not coding_cases_valid((d->>'source')::jsonb,24) then raise exception 'Supply 1–24 test cases with arguments and an expected value or exception'; end if;
     end if;
     if (select count(*) from code_jobs where assignment_id=a.id and created_at>now()-interval '1 hour')>=50 then raise exception 'Execution rate limit reached'; end if;
     insert into code_jobs(assignment_id,source,language) values(a.id,d->>'source',d->>'language') on conflict do nothing;
   end if;
   return coalesce((select jsonb_build_object('id',j.id,'status',j.status,'passed',j.passed,'failed',j.failed,'feedback',j.feedback) from code_jobs j where j.assignment_id=a.id
      and (p_action<>'code_status' or not d?'job_id' or j.id=(d->>'job_id')::uuid)
      and (p_action='code_status' or j.source=d->>'source') order by j.created_at desc,j.id limit 1),'{"status":"idle"}');
 elsif p_action not in ('save','submit') then raise exception 'Unknown contributor operation'; end if;
 if (d->>'revision')::int is distinct from a.revision then raise exception 'Draft changed on another device. Reload before saving.' using errcode='PT409'; end if;
 if p_action='save' then
   if jsonb_typeof(d->'draft') is distinct from 'object' or pg_column_size(d->'draft')>2000000 then raise exception 'Invalid draft'; end if;
   update assignments set draft=d->'draft',status='in_progress',revision=revision+1 where id=a.id returning * into a;
 else
   val:=checked_payload(t,a,d->'payload');
   update assignments set payload=d->'payload',draft='{}',checks=val,status='submitted',submitted_at=now(),round=round+1,revision=revision+1 where id=a.id returning * into a;
   insert into submission_versions values(a.id,a.round,a.payload,val,now());
 end if;
 return assignment_card(a,t);
end $$;
revoke all on function public.advanced_contributor_v1(text,jsonb) from public,anon;
grant execute on function public.advanced_contributor_v1(text,jsonb) to authenticated;
revoke all on all functions in schema xum_advanced from public,anon,authenticated;
commit;
