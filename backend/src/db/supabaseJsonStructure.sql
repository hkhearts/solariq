-- =============================================================================
-- VIRYA TECH / SOLARIQ — NATIVE JSONB DATA STRUCTURE & JSON REPORT RPC
-- Stores structured JSONB documents for:
--   1. Solar Forms & Calculations (Residential, Commercial, Satellite)
--   2. Electricity Bills & Equipment OCR Extractions
--   3. Area & Geographic Location Metadata (Rooftop m²/sqft, Open Space, DISCOM)
--   4. Chat Sessions & User Context (scoped by user_id & session_id)
--   5. Reports, Enterprise Assets, and Pre-existing Google Sheet Sessions
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.solariq_structured_json_store (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  record_type TEXT NOT NULL CHECK (
    record_type IN (
      'form_analysis',
      'electricity_bill_ocr',
      'rooftop_area_location',
      'report_snapshot',
      'chat_session',
      'asset_lifecycle',
      'source_sheet_session'
    )
  ),
  module_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  form_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  bill_ocr_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  area_location_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  chat_session_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- B-tree + GIN indexes for fast relational filtering and native Postgres JSONB queries
CREATE INDEX IF NOT EXISTS idx_solariq_json_user_type
  ON public.solariq_structured_json_store (user_id, record_type, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_solariq_json_session
  ON public.solariq_structured_json_store (session_id);
CREATE INDEX IF NOT EXISTS idx_solariq_json_form_gin
  ON public.solariq_structured_json_store USING gin (form_json);
CREATE INDEX IF NOT EXISTS idx_solariq_json_area_gin
  ON public.solariq_structured_json_store USING gin (area_location_json);
CREATE INDEX IF NOT EXISTS idx_solariq_json_metrics_gin
  ON public.solariq_structured_json_store USING gin (metrics_json);

-- Enable Row Level Security (backend service_role bypasses RLS cleanly; authenticated users isolated by user_id)
ALTER TABLE public.solariq_structured_json_store ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "solariq_json_select_own" ON public.solariq_structured_json_store;
CREATE POLICY "solariq_json_select_own"
  ON public.solariq_structured_json_store
  FOR SELECT TO authenticated
  USING (auth.uid()::text = user_id);

-- Native PostgreSQL JSON Command RPC returning a comprehensive structured JSONB storage report
CREATE OR REPLACE FUNCTION public.get_solariq_storage_report_json()
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT jsonb_build_object(
    'generated_at', NOW(),
    'database', 'supabase_postgresql',
    'project_ref', 'tfaguajwlmjygqsomakb',
    'structured_json_store_summary', (
      SELECT jsonb_build_object(
        'total_json_documents', COUNT(*),
        'distinct_users', COUNT(DISTINCT user_id),
        'counts_by_record_type', COALESCE((
          SELECT jsonb_object_agg(record_type, cnt)
          FROM (
            SELECT record_type, COUNT(*) AS cnt
            FROM public.solariq_structured_json_store
            GROUP BY record_type
          ) t
        ), '{}'::jsonb),
        'counts_by_module_type', COALESCE((
          SELECT jsonb_object_agg(module_key, cnt)
          FROM (
            SELECT COALESCE(NULLIF(module_type, ''), 'unscoped') AS module_key, COUNT(*) AS cnt
            FROM public.solariq_structured_json_store
            GROUP BY COALESCE(NULLIF(module_type, ''), 'unscoped')
          ) m
        ), '{}'::jsonb)
      )
      FROM public.solariq_structured_json_store
    ),
    'portfolio_aggregates_from_jsonb', (
      SELECT jsonb_build_object(
        'form_records_count', COUNT(*),
        'total_capacity_kw', ROUND(COALESCE(SUM((metrics_json ->> 'systemCapacityKw')::numeric), 0), 2),
        'total_annual_generation_kwh', ROUND(COALESCE(SUM((metrics_json ->> 'annualGenerationKwh')::numeric), 0), 0),
        'total_annual_savings_inr', ROUND(COALESCE(SUM((metrics_json ->> 'annualSavingsInr')::numeric), 0), 0),
        'total_usable_rooftop_sqm', ROUND(COALESCE(SUM((area_location_json ->> 'usableRooftopSqm')::numeric), 0), 2),
        'distinct_states', COUNT(DISTINCT (area_location_json ->> 'stateKey'))
      )
      FROM public.solariq_structured_json_store
      WHERE record_type = 'form_analysis'
    ),
    'core_table_row_counts', jsonb_build_object(
      'users', (SELECT COUNT(*) FROM public.users),
      'projects', (SELECT COUNT(*) FROM public.projects),
      'uploaded_documents', (SELECT COUNT(*) FROM public.uploaded_documents),
      'reports', (SELECT COUNT(*) FROM public.reports),
      'user_sessions', (SELECT COUNT(*) FROM public.user_sessions),
      'chat_conversations', (SELECT COUNT(*) FROM public.chat_conversations),
      'chat_messages', (SELECT COUNT(*) FROM public.chat_messages),
      'solar_assets', (SELECT COUNT(*) FROM public.solar_assets),
      'engineering_alerts', (SELECT COUNT(*) FROM public.engineering_alerts),
      'source_sheet_imports', (SELECT COUNT(*) FROM public.source_sheet_imports),
      'source_sheet_rows', (SELECT COUNT(*) FROM public.source_sheet_rows)
    ),
    'sample_documents_by_type', jsonb_build_object(
      'form_analysis', (
        SELECT row_to_json(s)::jsonb FROM (
          SELECT id, user_id, module_type, title, form_json, area_location_json, metrics_json
          FROM public.solariq_structured_json_store
          WHERE record_type = 'form_analysis'
          ORDER BY updated_at DESC LIMIT 1
        ) s
      ),
      'electricity_bill_ocr', (
        SELECT row_to_json(s)::jsonb FROM (
          SELECT id, user_id, title, bill_ocr_json
          FROM public.solariq_structured_json_store
          WHERE record_type = 'electricity_bill_ocr'
          ORDER BY updated_at DESC LIMIT 1
        ) s
      ),
      'rooftop_area_location', (
        SELECT row_to_json(s)::jsonb FROM (
          SELECT id, user_id, module_type, title, area_location_json, metrics_json
          FROM public.solariq_structured_json_store
          WHERE record_type = 'rooftop_area_location'
          ORDER BY updated_at DESC LIMIT 1
        ) s
      ),
      'chat_session', (
        SELECT row_to_json(s)::jsonb FROM (
          SELECT id, user_id, session_id, title, chat_session_json
          FROM public.solariq_structured_json_store
          WHERE record_type = 'chat_session'
          ORDER BY updated_at DESC LIMIT 1
        ) s
      ),
      'source_sheet_session', (
        SELECT row_to_json(s)::jsonb FROM (
          SELECT id, user_id, session_id, title, report_json
          FROM public.solariq_structured_json_store
          WHERE record_type = 'source_sheet_session'
          ORDER BY updated_at DESC LIMIT 1
        ) s
      )
    )
  );
$$;

NOTIFY pgrst, 'reload schema';
