export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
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

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  module_type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  current_step INTEGER NOT NULL DEFAULT 1,
  customer_name TEXT DEFAULT '',
  location_label TEXT DEFAULT '',
  state_key TEXT DEFAULT '',
  system_capacity_kw REAL DEFAULT 0,
  annual_consumption_kwh REAL DEFAULT 0,
  annual_generation_kwh REAL DEFAULT 0,
  annual_savings_inr REAL DEFAULT 0,
  net_investment_inr REAL DEFAULT 0,
  payback_years REAL DEFAULT 0,
  roi_pct REAL DEFAULT 0,
  input_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS uploaded_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_id TEXT,
  asset_id TEXT,
  doc_type TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_path TEXT NOT NULL,
  file_data_b64 TEXT DEFAULT '',
  extracted_json TEXT NOT NULL DEFAULT '{}',
  raw_text TEXT DEFAULT '',
  confidence_score REAL DEFAULT 0,
  ocr_status TEXT NOT NULL DEFAULT 'manual_required',
  preprocessed INTEGER NOT NULL DEFAULT 0,
  user_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  report_number TEXT NOT NULL UNIQUE,
  module_type TEXT NOT NULL,
  title TEXT NOT NULL,
  customer_name TEXT DEFAULT '',
  location_label TEXT DEFAULT '',
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  bound_project_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  context_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'not_configured',
  config_json TEXT NOT NULL DEFAULT '{}',
  last_sync_at TEXT,
  last_error TEXT DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, provider),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS integration_sync_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  project_id TEXT,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- =============================================================================
-- SOLARIQ SUPER ADMIN & ASSET LIFECYCLE TABLES (Controlled Additive Migration)
-- =============================================================================

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_identifier TEXT DEFAULT '',
  portal TEXT NOT NULL DEFAULT 'solariq',
  role TEXT NOT NULL DEFAULT 'user',
  ip_address TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  last_active_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS login_audit_logs (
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

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS aging_rules (
  id TEXT PRIMARY KEY,
  equipment_type TEXT NOT NULL,
  manufacturer TEXT DEFAULT '',
  expected_lifespan_years REAL NOT NULL,
  warning_remaining_years REAL NOT NULL DEFAULT 3,
  critical_remaining_years REAL NOT NULL DEFAULT 1,
  maintenance_interval_months INTEGER NOT NULL DEFAULT 6,
  inspection_interval_months INTEGER NOT NULL DEFAULT 12,
  categories_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(equipment_type, manufacturer)
);

CREATE TABLE IF NOT EXISTS solar_assets (
  id TEXT PRIMARY KEY,
  asset_code TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL,
  project_id TEXT,
  source_document_id TEXT,
  asset_name TEXT NOT NULL,
  equipment_type TEXT NOT NULL,
  manufacturer TEXT DEFAULT '',
  model_number TEXT DEFAULT '',
  serial_number TEXT DEFAULT '',
  rated_capacity_kw REAL DEFAULT 0,
  energy_capacity_kwh REAL DEFAULT 0,
  installation_location TEXT DEFAULT '',
  state_key TEXT DEFAULT '',
  installation_date TEXT,
  commissioning_date TEXT,
  warranty_start_date TEXT,
  warranty_expiry_date TEXT,
  expected_lifespan_years REAL,
  status TEXT NOT NULL DEFAULT 'active',
  condition_status TEXT NOT NULL DEFAULT 'good',
  replacement_cost_inr REAL DEFAULT 0,
  specs_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS maintenance_records (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  project_id TEXT,
  maintenance_type TEXT NOT NULL DEFAULT 'preventive',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  scheduled_date TEXT NOT NULL,
  completed_date TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  technician_name TEXT DEFAULT '',
  cost_inr REAL DEFAULT 0,
  downtime_hours REAL DEFAULT 0,
  document_id TEXT,
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (asset_id) REFERENCES solar_assets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS inspection_records (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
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
  updated_at TEXT NOT NULL,
  FOREIGN KEY (asset_id) REFERENCES solar_assets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS warranty_claims (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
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
  updated_at TEXT NOT NULL,
  FOREIGN KEY (asset_id) REFERENCES solar_assets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS engineering_alerts (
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

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  description TEXT DEFAULT '',
  updated_by TEXT DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_reports_user ON reports(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploaded_documents(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_conv_user ON chat_conversations(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_chat_msg_conv ON chat_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_login_audit_created ON login_audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_assets_type_status ON solar_assets(equipment_type, status);
CREATE INDEX IF NOT EXISTS idx_assets_project ON solar_assets(project_id);
CREATE INDEX IF NOT EXISTS idx_maint_asset_status ON maintenance_records(asset_id, status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_insp_asset_status ON inspection_records(asset_id, status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_alerts_active ON engineering_alerts(resolved, severity, acknowledged);
`;
