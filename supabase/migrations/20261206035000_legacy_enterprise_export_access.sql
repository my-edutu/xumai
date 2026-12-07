-- Apply only where the company export subsystem is installed.
DO $migration$
BEGIN
    IF to_regprocedure('public.request_dataset_export(uuid,character varying,character varying,jsonb)') IS NOT NULL THEN
        EXECUTE $statement$CREATE OR REPLACE FUNCTION public.request_dataset_export(
    p_project_id UUID,
    p_format VARCHAR,
    p_version VARCHAR DEFAULT '1.0',
    p_filters JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
AS $$
DECLARE
    v_export_id UUID;
    v_company_id UUID;
BEGIN
    -- Get company ID from project
    SELECT company_id INTO v_company_id
    FROM public.projects
    WHERE id = p_project_id;

    IF v_company_id IS NULL THEN
        RAISE EXCEPTION 'Project not found';
    END IF;

    -- Verify caller owns the project
    IF v_company_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized: You do not own this project';
    END IF;

    -- Create export record
    INSERT INTO public.dataset_exports (project_id, company_id, version, format, export_filters, status)
    VALUES (p_project_id, v_company_id, p_version, p_format, p_filters, 'pending')
    RETURNING id INTO v_export_id;

    -- Add to queue
    INSERT INTO public.export_queue (export_id, priority)
    VALUES (v_export_id, 5);

    RETURN v_export_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog;$statement$;
        EXECUTE $statement$REVOKE ALL ON FUNCTION public.request_dataset_export(uuid, varchar, varchar, jsonb) FROM PUBLIC, anon;$statement$;
        EXECUTE $statement$GRANT EXECUTE ON FUNCTION public.request_dataset_export(uuid, varchar, varchar, jsonb) TO authenticated;$statement$;
    END IF;
    IF to_regprocedure('public.get_export_data(uuid,character varying)') IS NOT NULL THEN
        EXECUTE $statement$CREATE OR REPLACE FUNCTION public.get_export_data(
    p_project_id UUID,
    p_status VARCHAR DEFAULT 'approved'
)
RETURNS TABLE (
    submission_id UUID,
    task_title VARCHAR,
    task_type VARCHAR,
    submission_data JSONB,
    quality_score DECIMAL,
    submitted_at TIMESTAMP WITH TIME ZONE
)
AS $$
BEGIN
    IF p_status IS DISTINCT FROM 'approved' THEN
        RAISE EXCEPTION 'Only approved results may be exported' USING ERRCODE = '42501';
    END IF;
    IF current_setting('role', true) IS DISTINCT FROM 'service_role'
       AND NOT EXISTS (
           SELECT 1 FROM public.projects p
           WHERE p.id = p_project_id AND p.company_id = auth.uid()
       ) THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT
        s.id,
        t.title,
        t.task_type,
        s.submission_data,
        s.quality_score,
        s.submitted_at
    FROM public.submissions s
    JOIN public.tasks t ON s.task_id = t.id
    WHERE t.project_id = p_project_id
      AND s.status = p_status
    ORDER BY s.submitted_at;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog;$statement$;
        EXECUTE $statement$REVOKE ALL ON FUNCTION public.get_export_data(uuid, varchar) FROM PUBLIC, anon;$statement$;
        EXECUTE $statement$GRANT EXECUTE ON FUNCTION public.get_export_data(uuid, varchar) TO authenticated, service_role;$statement$;
    END IF;
END;
$migration$;
