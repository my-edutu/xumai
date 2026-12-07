-- Run with psql against a disposable database.
\set ON_ERROR_STOP on
BEGIN;
\ir monetization_test_roles.sql
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
CREATE TABLE public.users (id uuid PRIMARY KEY);
CREATE TABLE public.projects (id uuid PRIMARY KEY, company_id uuid REFERENCES public.users);
CREATE TABLE public.tasks (id uuid PRIMARY KEY, project_id uuid REFERENCES public.projects, title varchar, task_type varchar);
CREATE TABLE public.submissions (id uuid PRIMARY KEY, task_id uuid REFERENCES public.tasks, submission_data jsonb, quality_score numeric, submitted_at timestamptz, status varchar);
\ir ../migrations/20261206035000_legacy_enterprise_export_access.sql
\ir ../../company/supabase/03_dataset_exports.sql
\ir ../migrations/20261206035000_legacy_enterprise_export_access.sql
INSERT INTO public.users VALUES ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.projects VALUES ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001');
INSERT INTO public.tasks VALUES ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000010','Sample','reason');
INSERT INTO public.submissions SELECT gen_random_uuid(),'00000000-0000-0000-0000-000000000011','{}',91,now(),s FROM unnest(array['approved','pending']) s;
SET LOCAL role authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.get_export_data('00000000-0000-0000-0000-000000000010')) <> 1 THEN RAISE 'Expected one approved result'; END IF;
  PERFORM public.request_dataset_export('00000000-0000-0000-0000-000000000010','json');
  BEGIN
    PERFORM public.get_export_data('00000000-0000-0000-0000-000000000010','pending');
    RAISE 'Unapproved results were visible';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
DO $$ BEGIN
  BEGIN
    PERFORM public.get_export_data('00000000-0000-0000-0000-000000000010');
    RAISE 'Another company could read the results';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL role anon;
DO $$ BEGIN
  IF has_function_privilege(current_user, 'public.get_export_data(uuid,varchar)', 'execute')
     OR has_function_privilege(current_user, 'public.request_dataset_export(uuid,varchar,varchar,jsonb)', 'execute') THEN
    RAISE 'Anonymous export access';
  END IF;
END $$;
SET LOCAL role service_role;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.get_export_data('00000000-0000-0000-0000-000000000010')) <> 1 THEN RAISE 'Missing worker result'; END IF;
END $$;
ROLLBACK;
