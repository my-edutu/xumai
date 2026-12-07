-- Advanced task definitions extend existing enterprise projects and contributor identities.
begin;
create schema if not exists xum_advanced;
revoke all on schema xum_advanced from public, anon, authenticated;
set local search_path = xum_advanced, pg_catalog;

create table modules (
  module text primary key, training text not null, enabled boolean not null default false,
  questions jsonb not null check (jsonb_typeof(questions)='array')
);
insert into modules(module,training,questions) values
('reason','State the final answer with units. Show verifiable steps and check them against the rubric.',
 '[["What verifies a numerical answer?",["An independent calculation","Length of the answer","A confidence score"],0],["If two methods disagree, what should you do?",["Average them","Check assumptions and intermediate steps","Submit the shorter method"],1]]'),
('verify','Check dated primary sources. Quote the evidence and explain how it supports the verdict.',
 '[["Which evidence best supports a dated claim?",["A popular opinion","A related headline","A dated primary record"],2],["What if evidence is inconclusive?",["Select insufficient evidence and explain","Guess the likely verdict","Omit the source"],0]]'),
('synthetic','Compare each candidate against the generation prompt and rubric. Preserve model provenance and identify defects.',
 '[["What identifies a generated sample?",["File size","Its model and generation provenance","A human review"],1],["When both candidates fail, choose",["The brighter one","The first candidate","Both rejected"],2]]'),
('studio','Use the original asset coordinate system. Keep class names consistent and retain the tracking ID across frames.',
 '[["Which coordinate system should an export use?",["Original asset pixels","Window pixels","Zoomed canvas pixels"],0],["What links one tracked object across frames?",["Frame index alone","A persistent track ID","A new label each frame"],1]]'),
('code','Use the assigned language and entry point. Exercise boundary cases and explain your change. Hidden checks run in isolation.',
 '[["Which test exercises a boundary?",["Repeat the example","Use a random name","Check the empty input"],2],["Where should contributor code execute?",["An isolated, resource-limited runtime","In the API server","In a database trigger"],0]]'),
('shield','Read the versioned project policy before evaluating. Use evidence, grade severity and escalate critical concerns. You may skip an assignment.',
 '[["What governs an evaluation?",["Personal preference","The assigned policy version","The most recent comment"],1],["How should critical cases be handled?",["Approve immediately","Ignore context","Escalate for expert adjudication"],2]]'),
('agent','Use only the supplied demonstration application and synthetic data. Capture actions and verify the result against the goal.',
 '[["What belongs in the event stream?",["Actions inside the consented demo workspace","All browser tabs","Private messages"],0],["How are two correct workflows evaluated?",["By identical click paths","By their resulting state","By the fastest time"],1]]'),
('robotics','Read the recording guide and obtain consent. Keep objects and hands visible and label each action using the video timebase.',
 '[["What defines a valid action segment?",["A filename","Its upload time","A label with valid start and end times"],2],["Before capturing another person, obtain",["Their permission for the stated use","A sharper image","A longer recording"],0]]');

create table staff_grants (
  subject text primary key, granted_by text not null, expires_at timestamptz
);
create table credentials (
  user_id uuid not null references public.users, module text not null references modules,
  score smallint not null check(score between 0 and 100), reviewer boolean not null default false,
  competency text not null default '', updated_at timestamptz not null default now(),
  primary key(user_id,module,competency)
);
create table assessment_attempts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users,
  module text not null references modules, score smallint not null, created_at timestamptz not null default now()
);
create index assessment_history on assessment_attempts(user_id,module,created_at desc);
create table campaigns (
  project_id uuid primary key references public.projects on delete restrict,
  company_id uuid not null references public.company_profiles on delete restrict,
  currency text not null check(currency in ('USD','NGN','EUR','GBP','GHS','KES','ZAR')),
  brief jsonb not null default '{}' check(jsonb_typeof(brief)='object'),
  alias_seed uuid not null default gen_random_uuid(), funded_minor bigint not null default 0,
  spent_minor bigint not null default 0 check(spent_minor between 0 and funded_minor)
);
create table funding (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references campaigns,
  reference text not null unique check(length(reference) between 6 and 160),
  amount_minor bigint not null check(amount_minor>0)
);
create table tasks (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references campaigns,
  module text not null references modules, title text not null check(length(trim(title)) between 1 and 255),
  task_type text not null check(length(trim(task_type)) between 1 and 100), instructions text not null check(length(trim(instructions))>0),
  difficulty text not null check(difficulty in ('beginner','intermediate','advanced','expert')),
  language text not null check(length(language) between 2 and 35), target_country text check(target_country ~ '^[A-Z]{2}$'),
  reward_minor bigint not null check(reward_minor between 1 and 1000000000),
  review_reward_minor bigint not null default 0 check(review_reward_minor between 0 and 1000000000),
  min_reviewers smallint not null check(min_reviewers between 1 and 10), min_score smallint not null check(min_score between 0 and 100),
  qualification_required text not null default '', quota int not null check(quota between 1 and 1000000),
  deadline timestamptz not null, consent_version text not null check(length(trim(consent_version))>0),
  license_version text not null check(length(trim(license_version))>0), config jsonb not null check(jsonb_typeof(config)='object'),
  rules jsonb not null check(jsonb_typeof(rules)='object'), version integer not null default 1,
  status text not null default 'draft' check(status in ('draft','active','paused','completed')),
  pool_minor bigint not null default 0 check(pool_minor>=0), created_by uuid references public.users,
  created_at timestamptz not null default now()
);
create index task_feed on tasks(module,status,deadline);
create index tasks_project on tasks(project_id);
create table task_versions (
  task_id uuid references tasks, version int not null, definition jsonb not null,
  published_at timestamptz not null default now(), primary key(task_id,version)
);
create table assignments (
  id uuid primary key default gen_random_uuid(), task_id uuid not null, task_version integer not null,
  user_id uuid not null references public.users, status text not null default 'assigned'
    check(status in ('assigned','in_progress','submitted','escalated','revision','rejected','approved','cancelled','expired')),
  revision integer not null default 0, round integer not null default 0, draft jsonb not null default '{}',
  payload jsonb, reason text, quality_score numeric check(quality_score between 0 and 100), checks jsonb,
  reserve_minor bigint not null check(reserve_minor>=0),
  created_at timestamptz not null default now(), expires_at timestamptz not null, submitted_at timestamptz,
  foreign key(task_id,task_version) references task_versions
);
create unique index assignment_once on assignments(task_id,user_id) where status not in ('cancelled','expired');
create index assignment_owner on assignments(user_id,status);
create index assignment_lookup on assignments(task_id,status);
create table consents (
  assignment_id uuid primary key references assignments, consent_version text not null, license_version text not null,
  sensitive boolean not null, agreed_at timestamptz not null default now(), country text
);
create table assets (
  path text primary key, assignment_id uuid not null references assignments, kind text not null,
  created_at timestamptz not null default now()
);
create index assets_assignment on assets(assignment_id);
create table submission_versions (
  assignment_id uuid not null references assignments, round int not null, payload jsonb not null, checks jsonb not null,
  submitted_at timestamptz not null default now(), primary key(assignment_id,round)
);
create table reviews (
  assignment_id uuid not null references assignments, round int not null, reviewer_id uuid not null references public.users,
  decision text not null check(decision in ('approve','reject','revision','escalate')), score int not null check(score between 0 and 100),
  reason text not null check(length(trim(reason))>0), created_at timestamptz not null default now(),
  primary key(assignment_id,round,reviewer_id)
);
create table shield_exposures (
  user_id uuid not null references public.users, assignment_id uuid not null references assignments,
  opened_at timestamptz not null default now(), primary key(user_id,assignment_id)
);
create table appeals (
  id uuid primary key default gen_random_uuid(), assignment_id uuid not null unique references assignments, reason text not null,
  resolution text, resolved_by text, created_at timestamptz not null default now(), resolved_at timestamptz
);
create table earnings (
  id uuid primary key default gen_random_uuid(), assignment_id uuid not null references assignments,
  user_id uuid not null references public.users, kind text not null check(kind in ('contributor','reviewer')),
  amount_minor bigint not null check(amount_minor>0), currency text not null, usd_amount numeric(14,2),
  state text not null default 'held' check(state in ('held','credited')), transaction_id uuid unique references public.transactions,
  unique(assignment_id,user_id,kind), check((state='credited')=(transaction_id is not null))
);
create table code_jobs (
  id uuid primary key default gen_random_uuid(), assignment_id uuid not null references assignments, source text not null,
  language text not null, status text not null default 'queued' check(status in ('queued','running','passed','failed')),
  token uuid, lease_until timestamptz, passed integer, failed integer, feedback text,
  created_at timestamptz not null default now()
);
create unique index code_source_once on code_jobs(assignment_id,language,md5(source));
create index code_queue on code_jobs(status,created_at);
create table datasets (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references campaigns,
  version integer not null, records jsonb not null, created_at timestamptz not null default now(), unique(project_id,version)
);
create table exports (
  id uuid primary key default gen_random_uuid(), dataset_id uuid not null references datasets, format text not null,
  created_at timestamptz not null default now()
);
create table api_keys (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.company_profiles,
  name text not null, key_hash text not null unique, scopes text[] not null, active boolean not null default true,
  expires_at timestamptz, window_start timestamptz not null default now(), calls int not null default 0,
  rate_limit int not null default 120 check(rate_limit>0)
);
create table webhooks (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.company_profiles,
  url text not null, events text[] not null, encrypted_secret text not null, created_at timestamptz not null default now()
);
create table webhook_events (
  id uuid primary key default gen_random_uuid(), webhook_id uuid not null references webhooks, event text not null,
  payload jsonb not null, created_at timestamptz not null default now(), attempts int not null default 0,
  next_attempt timestamptz default now(), token uuid, delivered_at timestamptz
);
create table audit (
  id bigint generated always as identity primary key, actor text not null, action text not null, entity_id uuid,
  happened_at timestamptz not null default now()
);
do $$ declare t record; begin
 for t in select tablename from pg_tables where schemaname='xum_advanced' loop
   execute format('alter table xum_advanced.%I enable row level security',t.tablename);
 end loop;
end $$;
revoke all on all tables in schema xum_advanced from public, anon, authenticated, service_role;
alter default privileges in schema xum_advanced revoke execute on functions from public;
commit;
