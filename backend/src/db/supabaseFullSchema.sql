-- =============================================================================
-- VIRYA TECH / SOLARIQ — COMPLETE SUPABASE POSTGRESQL SCHEMA + JSON VIEWS + RLS
-- Preserves existing `source_sheet_imports` & `source_sheet_rows` tables.
-- Stores: forms JSON, electricity bill OCR JSON, area & location records,
-- 50 seeded solar projects & assets, reports, sessions, and AI chat history.
-- =============================================================================

-- 1. Core Users & Role-Based Profiles
CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT DEFAULT '',
  company TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  category TEXT NOT NULL DEFAULT 'residential',
  state_discom TEXT NOT NULL DEFAULT 'karnataka-bescom',
  city TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Three Integrated Solar Projects (Forms, Rooftop/Open Area, Location, Calculations)
CREATE TABLE IF NOT EXISTS public.projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  module_type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  current_step INTEGER NOT NULL DEFAULT 1,
  customer_name TEXT DEFAULT '',
  location_label TEXT DEFAULT '',
  state_key TEXT DEFAULT '',
  system_capacity_kw DOUBLE PRECISION DEFAULT 0,
  annual_consumption_kwh DOUBLE PRECISION DEFAULT 0,
  annual_generation_kwh DOUBLE PRECISION DEFAULT 0,
  annual_savings_inr DOUBLE PRECISION DEFAULT 0,
  net_investment_inr DOUBLE PRECISION DEFAULT 0,
  payback_years DOUBLE PRECISION DEFAULT 0,
  roi_pct DOUBLE PRECISION DEFAULT 0,
  input_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user_module ON public.projects (user_id, module_type, updated_at DESC);

-- 3. Uploaded Electricity Bills, BOQ & Equipment OCR JSON Extractions
CREATE TABLE IF NOT EXISTS public.uploaded_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_id TEXT,
  asset_id TEXT,
  doc_type TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_path TEXT NOT NULL,
  file_data_b64 TEXT DEFAULT '',
  extracted_json TEXT NOT NULL DEFAULT '{}',
  raw_text TEXT DEFAULT '',
  confidence_score DOUBLE PRECISION DEFAULT 0,
  ocr_status TEXT NOT NULL DEFAULT 'manual_required',
  preprocessed INTEGER NOT NULL DEFAULT 0,
  user_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploaded_docs_user ON public.uploaded_documents (user_id, created_at DESC);

-- 4. Standardized 22-Section Reports
CREATE TABLE IF NOT EXISTS public.reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  report_number TEXT NOT NULL UNIQUE,
  module_type TEXT NOT NULL,
  title TEXT NOT NULL,
  customer_name TEXT DEFAULT '',
  location_label TEXT DEFAULT '',
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 5. Session Tracking & Conversation Chat History (per User ID & Session ID)
CREATE TABLE IF NOT EXISTS public.user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_identifier TEXT DEFAULT '',
  portal TEXT NOT NULL DEFAULT 'solariq',
  role TEXT NOT NULL DEFAULT 'user',
  ip_address TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  last_active_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON public.user_sessions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.chat_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  bound_project_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  context_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_conv_user ON public.chat_conversations (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_msg_conv ON public.chat_messages (conversation_id, created_at ASC);

-- 6. Integrations, Audit & Enterprise Super Admin Tables
CREATE TABLE IF NOT EXISTS public.integrations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'not_configured',
  config_json TEXT NOT NULL DEFAULT '{}',
  last_sync_at TEXT,
  last_error TEXT DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, provider)
);

CREATE TABLE IF NOT EXISTS public.integration_sync_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  project_id TEXT,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.login_audit_logs (
  id TEXT PRIMARY KEY,
  email_attempted TEXT NOT NULL,
  user_id TEXT,
  portal TEXT NOT NULL,
  success INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT DEFAULT '',
  ip_address TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.aging_rules (
  id TEXT PRIMARY KEY,
  equipment_type TEXT NOT NULL,
  manufacturer TEXT DEFAULT '',
  expected_lifespan_years DOUBLE PRECISION NOT NULL,
  warning_remaining_years DOUBLE PRECISION NOT NULL DEFAULT 3,
  critical_remaining_years DOUBLE PRECISION NOT NULL DEFAULT 1,
  maintenance_interval_months INTEGER NOT NULL DEFAULT 6,
  inspection_interval_months INTEGER NOT NULL DEFAULT 12,
  categories_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(equipment_type, manufacturer)
);

CREATE TABLE IF NOT EXISTS public.solar_assets (
  id TEXT PRIMARY KEY,
  asset_code TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_id TEXT,
  source_document_id TEXT,
  asset_name TEXT NOT NULL,
  equipment_type TEXT NOT NULL,
  manufacturer TEXT DEFAULT '',
  model_number TEXT DEFAULT '',
  serial_number TEXT DEFAULT '',
  rated_capacity_kw DOUBLE PRECISION DEFAULT 0,
  energy_capacity_kwh DOUBLE PRECISION DEFAULT 0,
  installation_location TEXT DEFAULT '',
  state_key TEXT DEFAULT '',
  installation_date TEXT,
  commissioning_date TEXT,
  warranty_start_date TEXT,
  warranty_expiry_date TEXT,
  expected_lifespan_years DOUBLE PRECISION,
  status TEXT NOT NULL DEFAULT 'active',
  condition_status TEXT NOT NULL DEFAULT 'good',
  replacement_cost_inr DOUBLE PRECISION DEFAULT 0,
  specs_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.maintenance_records (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES public.solar_assets(id) ON DELETE CASCADE,
  project_id TEXT,
  maintenance_type TEXT NOT NULL DEFAULT 'preventive',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  scheduled_date TEXT NOT NULL,
  completed_date TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  technician_name TEXT DEFAULT '',
  cost_inr DOUBLE PRECISION DEFAULT 0,
  downtime_hours DOUBLE PRECISION DEFAULT 0,
  document_id TEXT,
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.inspection_records (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES public.solar_assets(id) ON DELETE CASCADE,
  project_id TEXT,
  inspection_type TEXT NOT NULL DEFAULT 'routine',
  inspector_name TEXT DEFAULT '',
  scheduled_date TEXT NOT NULL,
  inspection_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  overall_rating TEXT DEFAULT 'pending',
  defects_found_json TEXT NOT NULL DEFAULT '[]',
  findings TEXT DEFAULT '',
  recommendations TEXT DEFAULT '',
  document_id TEXT,
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.warranty_claims (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES public.solar_assets(id) ON DELETE CASCADE,
  claim_number TEXT NOT NULL UNIQUE,
  manufacturer TEXT DEFAULT '',
  issue_description TEXT NOT NULL,
  claim_status TEXT NOT NULL DEFAULT 'submitted',
  submitted_at TEXT NOT NULL,
  resolved_at TEXT,
  resolution_notes TEXT DEFAULT '',
  document_id TEXT,
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.engineering_alerts (
  id TEXT PRIMARY KEY,
  alert_key TEXT NOT NULL UNIQUE,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  threshold_rule TEXT DEFAULT '',
  acknowledged INTEGER NOT NULL DEFAULT 0,
  acknowledged_by TEXT,
  acknowledged_at TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  description TEXT DEFAULT '',
  updated_by TEXT DEFAULT '',
  updated_at TEXT NOT NULL
);

-- 7. Supabase Auth + Row-Level Security (RLS) Chatbot Tables
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.conversations (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New Solar Analysis Chat',
  bound_project_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'cleared')),
  context_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON public.conversations (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON public.messages (conversation_id, created_at ASC);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "conversations_select_own" ON public.conversations;
CREATE POLICY "conversations_select_own" ON public.conversations FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "conversations_insert_own" ON public.conversations;
CREATE POLICY "conversations_insert_own" ON public.conversations FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "conversations_update_own" ON public.conversations;
CREATE POLICY "conversations_update_own" ON public.conversations FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "conversations_delete_own" ON public.conversations;
CREATE POLICY "conversations_delete_own" ON public.conversations FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "messages_select_own" ON public.messages;
CREATE POLICY "messages_select_own" ON public.messages FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "messages_insert_own" ON public.messages;
CREATE POLICY "messages_insert_own" ON public.messages FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "messages_delete_own" ON public.messages;
CREATE POLICY "messages_delete_own" ON public.messages FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- 8. Structured JSON Views for Forms, Area & Location, Bills OCR, and Session Insights
CREATE OR REPLACE VIEW public.solariq_project_forms_location_v AS
SELECT
  p.id AS project_id,
  p.user_id,
  p.module_type,
  p.title,
  p.customer_name,
  p.location_label,
  p.state_key,
  p.system_capacity_kw,
  p.annual_generation_kwh,
  p.annual_savings_inr,
  p.input_json::jsonb AS form_input_json,
  p.result_json::jsonb AS calculation_result_json,
  COALESCE(
    (p.input_json::jsonb ->> 'usableRooftopAreaSqm')::double precision,
    (p.input_json::jsonb ->> 'rooftopUsableAreaSqm')::double precision,
    (p.result_json::jsonb ->> 'rooftopGrossAreaSqm')::double precision,
    0
  ) AS usable_rooftop_sqm,
  p.updated_at
FROM public.projects p;

CREATE OR REPLACE VIEW public.solariq_bills_ocr_v AS
SELECT
  d.id AS document_id,
  d.user_id,
  d.project_id,
  d.doc_type,
  d.original_name,
  d.ocr_status,
  d.confidence_score,
  d.user_verified,
  d.extracted_json::jsonb AS extracted_bill_json,
  d.created_at
FROM public.uploaded_documents d;

CREATE OR REPLACE VIEW public.solariq_chat_sessions_v AS
SELECT
  c.id AS conversation_id,
  c.user_id,
  c.title,
  c.bound_project_id,
  c.status,
  c.context_json::jsonb AS session_context_json,
  (SELECT COUNT(*) FROM public.chat_messages m WHERE m.conversation_id = c.id) AS message_count,
  c.updated_at
FROM public.chat_conversations c;

CREATE OR REPLACE VIEW public.virya_sessions_insights_v AS
SELECT
  r.row_number,
  r.sheet_name,
  r.effective_row_data ->> 'Session ID' AS session_id,
  r.effective_row_data ->> 'Visitor ID' AS visitor_id,
  r.effective_row_data ->> 'Primary Interest' AS primary_interest,
  r.effective_row_data ->> 'Services Viewed' AS services_viewed,
  r.effective_row_data ->> 'City' AS city,
  r.effective_row_data ->> 'Country' AS country,
  r.effective_row_data ->> 'Device (client)' AS device,
  r.effective_row_data ->> 'Form Started' AS form_started,
  r.effective_row_data ->> 'Form Submitted' AS form_submitted,
  r.effective_row_data ->> 'Chatbot Opened' AS chatbot_opened,
  r.effective_row_data ->> 'Chatbot Messages' AS chatbot_messages,
  r.imported_at
FROM public.source_sheet_rows r
WHERE r.row_number > 1;

-- Enable strict Row Level Security on internal Solariq tables (backend accesses via service_role)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uploaded_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solar_assets ENABLE ROW LEVEL SECURITY;
