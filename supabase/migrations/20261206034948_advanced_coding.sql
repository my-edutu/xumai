begin;
set local search_path=xum_advanced,pg_catalog;

alter table code_jobs add column static_analysis jsonb, add column fingerprints text[];
create index code_job_fingerprints on code_jobs using gin(fingerprints) where status='passed';

-- Compare only previously submitted source from other people in this campaign.
-- No identifiers, code, or fingerprints are returned to a contributor or client.
create function code_similarity(j code_jobs) returns jsonb language sql stable set search_path=pg_catalog,xum_advanced as $$
 with matches as (
   select prior.fingerprints,cardinality(array(select unnest(j.fingerprints) intersect select unnest(prior.fingerprints))) shared
   from code_jobs prior join assignments other on other.id=prior.assignment_id join tasks ot on ot.id=other.task_id
   join assignments current_assignment on current_assignment.id=j.assignment_id join tasks t on t.id=current_assignment.task_id
   where prior.status='passed' and prior.language=j.language and prior.fingerprints && j.fingerprints
     and cardinality(j.fingerprints)>=12 and cardinality(prior.fingerprints)>=12 and other.user_id<>current_assignment.user_id
     and t.project_id=ot.project_id and other.status in ('submitted','approved','escalated')
     and other.payload->>'source'=prior.source
 ), scores as (select shared,shared::numeric/greatest(cardinality(j.fingerprints),cardinality(fingerprints)) score from matches where shared>=12)
 select jsonb_build_object('matching_fraction',coalesce(round(max(score),3),0),'review_suggested',coalesce(max(score)>=0.8,false)) from scores
$$;
revoke all on function code_similarity(code_jobs) from public,anon,authenticated;

-- Public examples and private expectations use the same JSON call convention.
create function coding_cases_valid(cases jsonb, max_cases int) returns boolean language plpgsql immutable
set search_path=pg_catalog as $$
declare c jsonb;
begin
 if jsonb_typeof(cases) is distinct from 'array' then return false; end if;
 if jsonb_array_length(cases) not between 1 and max_cases then return false; end if;
 for c in select value from jsonb_array_elements(cases) loop
   if jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(c->'args') is distinct from 'array'
      or (c ? 'expected')=(c ? 'expected_error')
      or (c ? 'expected_error' and (jsonb_typeof(c->'expected_error') is distinct from 'string' or coalesce(c->>'expected_error','') !~ '^[a-zA-Z_][a-zA-Z_0-9]{0,79}$')) then return false; end if;
 end loop;
 return true;
end $$;

create function check_code_task(c jsonb,r jsonb) returns void language plpgsql immutable set search_path=pg_catalog,xum_advanced as $$
declare mode text:=coalesce(c->>'coding_mode','implementation'); v jsonb;
begin
 if c ?| array['reference_source','alternatives','tests','rules'] then raise exception 'Keep protected implementations and grading cases in validation rules'; end if;
 if c?'starter_code' and (jsonb_typeof(c->'starter_code')<>'string' or octet_length(c->>'starter_code')>64000) then raise exception 'Source must be text of at most 64,000 bytes'; end if;
 if (c->>'language' in ('python','javascript')) is not true then raise exception 'Choose a supported programming language'; end if;
 if mode in ('implementation','repository','test_generation') and
    coalesce(c->>'entry_point','') !~ '^[A-Za-z_][A-Za-z0-9_]{0,79}$' then raise exception 'Provide a valid entry point'; end if;
 case mode
 when 'implementation','repository' then
   if not coding_cases_valid(r->'tests',100) then raise exception 'Supply 1–100 protected test cases with arguments and one expected result'; end if;
   if mode='repository' and not coalesce(c->'repository'->>'url' ~ '^https://[^/?#@[:space:]]+/[^?#[:space:]]+$'
      and c->'repository'->>'commit' ~ '^([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$'
      and length(trim(c->'repository'->>'file'))>0 and length(trim(c->'repository'->>'license'))>0
      and length(trim(c->'repository'->>'issue'))>0 and length(trim(c->>'starter_code'))>0
      and octet_length(c->>'starter_code')<=64000
      and c->'repository'->>'git_blob' ~ '^([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$'
      and c->'repository'->>'source_sha256'=encode(sha256(convert_to(c->>'starter_code','UTF8')),'hex'),false)
      then raise exception 'Include the authorized repository, full commit, source path, usage permission, issue and pinned source'; end if;
 when 'review','documentation' then
   if coalesce(length(trim(c->>'starter_code')),0)=0 then raise exception 'Provide the source to review or document'; end if;
 when 'comparison' then
   if jsonb_typeof(c->'candidates') is distinct from 'array' or jsonb_array_length(c->'candidates')<>2 then raise exception 'Provide two code candidates'; end if;
   for v in select value from jsonb_array_elements(c->'candidates') loop
     if coalesce(v->>'id','') !~ '^[A-Za-z0-9_-]{1,50}$' or v->>'id'='tie' or jsonb_typeof(v->'source') is distinct from 'string' or octet_length(v->>'source')>64000 or coalesce(length(trim(v->>'source')),0)=0 then raise exception 'Provide a distinct candidate ID and source'; end if;
   end loop;
   if c->'candidates'->0->>'id'=c->'candidates'->1->>'id' then raise exception 'Code candidate IDs must be distinct'; end if;
 when 'test_generation' then
   if jsonb_typeof(r->'reference_source') is distinct from 'string' or coalesce(length(trim(r->>'reference_source')),0)=0 or octet_length(r->>'reference_source')>64000
     or jsonb_typeof(r->'alternatives') is distinct from 'array' or jsonb_array_length(r->'alternatives') not between 1 and 8
     then raise exception 'Supply a reference implementation and one to eight alternative implementations'; end if;
   for v in select value from jsonb_array_elements(r->'alternatives') loop
     if jsonb_typeof(v) is distinct from 'string' or trim(v#>>'{}')='' or octet_length(v#>>'{}')>64000 or v#>>'{}'=r->>'reference_source'
       then raise exception 'Each alternative must be a distinct implementation to test'; end if;
   end loop;
 else raise exception 'Unknown coding deliverable';
 end case;
end $$;

create function code_submission_checks(c jsonb,aid uuid,p jsonb) returns jsonb language plpgsql stable set search_path=pg_catalog,xum_advanced as $$
declare mode text:=coalesce(c->>'coding_mode','implementation'); fields text[]:=array['language','explanation']; v jsonb; j code_jobs;
 target jsonb; line integer; lines integer; ok boolean:=true; cases jsonb; evidence jsonb:='{}';
begin
 if p->>'language' is distinct from c->>'language' or jsonb_typeof(p->'explanation') is distinct from 'string' or trim(p->>'explanation')='' then raise exception 'Include the task language and your reasoning'; end if;
 case mode
 when 'implementation','test_generation','repository' then
   fields:=array_append(fields,'source');
   select * into j from code_jobs where assignment_id=aid and language=p->>'language' and source=p->>'source' and status='passed';
   if not found then raise exception 'Run the grader on this version and pass the required checks'; end if;
   evidence:=jsonb_build_object('passed',j.passed,'failed',j.failed);
   if j.static_analysis is not null then
     evidence:=evidence||jsonb_build_object('static_analysis',j.static_analysis,'similarity',code_similarity(j));
   end if;
   if mode='test_generation' then
     fields:=array_append(fields,'test_cases');cases:=(p->>'source')::jsonb;
     ok:=coding_cases_valid(cases,24) and p->'test_cases' is not distinct from cases;
   end if;
 when 'documentation' then
   fields:=fields||array['summary','parameters','return_value','example'];
   foreach v in array array[p->'summary',p->'parameters',p->'return_value',p->'example'] loop
     ok:=ok and jsonb_typeof(v)='string' and length(trim(v#>>'{}'))>0;
   end loop;
 when 'review' then
   fields:=fields||array['verdict','findings'];
   if jsonb_typeof(p->'findings') is distinct from 'array' then raise exception 'Supply the review findings list'; end if;
   lines:=cardinality(string_to_array(c->>'starter_code',E'\n'));
   ok:=p->>'verdict' in ('approve','request_changes') and jsonb_array_length(p->'findings')<=50
       and (p->>'verdict'='approve' or jsonb_array_length(p->'findings')>0);
   for v in select value from jsonb_array_elements(p->'findings') loop
     if jsonb_typeof(v->'line') is distinct from 'number' or v->>'line' !~ '^[1-9][0-9]{0,6}$' then raise exception 'Use a line number from the provided source'; end if;
     line:=(v->>'line')::integer;
     ok:=ok and line<=lines and v->>'severity' in ('low','medium','high') and
         jsonb_typeof(v->'finding')='string' and length(trim(v->>'finding'))>0 and
         jsonb_typeof(v->'recommendation')='string' and length(trim(v->>'recommendation'))>0
         and (v-array['line','severity','finding','recommendation'])='{}'::jsonb;
   end loop;
 when 'comparison' then
   fields:=fields||array['preferred','assessments'];
   ok:=p->>'preferred' in (c->'candidates'->0->>'id',c->'candidates'->1->>'id','tie') and jsonb_typeof(p->'assessments')='object';
   target:=p->'assessments';
   for v in select value from jsonb_array_elements(c->'candidates') loop
     ok:=ok and jsonb_typeof(target->(v->>'id'))='string' and length(trim(target->>(v->>'id')))>0;
     target:=target-(v->>'id');
   end loop;
   ok:=ok and target='{}'::jsonb;
 else raise exception 'Unknown coding deliverable';
 end case;
 if ok is distinct from true or p-fields<>'{}'::jsonb then raise exception 'Check the required fields and the supplied source for this coding assignment' using errcode='22023'; end if;
 return jsonb_build_object('mode',mode)||evidence;
end $$;
revoke all on function coding_cases_valid(jsonb,int),check_code_task(jsonb,jsonb),code_submission_checks(jsonb,uuid,jsonb) from public,anon,authenticated;
commit;
