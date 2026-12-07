-- For an empty disposable PostgreSQL database without GoTrue/Storage installed.
\set ON_ERROR_STOP on
\ir monetization_test_roles.sql
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
 select case when auth.jwt()->>'sub' ~* '^[0-9a-f-]{36}$' then (auth.jwt()->>'sub')::uuid end
$$;
create schema storage;
create table storage.buckets(id text primary key,name text not null,public boolean default false);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets,name text not null,metadata jsonb,unique(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert,update,delete on storage.objects to authenticated;
\ir ../00_schema.sql
\ir ../03_business_logic.sql
\ir ../../company/supabase/company_schema.sql
\ir ../16_payment_infrastructure_v2.sql
\ir ../19_multi_currency_support.sql
\ir ../migrations/202610130001_monetization_phase2_foundation.sql
\ir ../migrations/202610130002_monetization_verified_admin_apis.sql
\ir ../migrations/202610130003_qualification_assessments.sql
\ir ../migrations/202610130004_withdrawal_freeze.sql

-- Local Storage HTTP fixture inserts with the authenticated caller's real storage.objects RLS policy.
create function public.xum_test_store_object(p_bucket text,p_name text,p_size bigint) returns void
language sql security invoker as $$
  insert into storage.objects(bucket_id,name,metadata) values(p_bucket,p_name,jsonb_build_object('size',p_size));
$$;
revoke all on function public.xum_test_store_object(text,text,bigint) from public;
grant execute on function public.xum_test_store_object(text,text,bigint) to authenticated;
