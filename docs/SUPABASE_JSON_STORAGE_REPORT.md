# Supabase JSON Data Structure & Complete Storage Report

**Supabase Project:** `Hari's Project` (`tfaguajwlmjygqsomakb`)  
**PostgreSQL JSON Command:** `SELECT public.get_solariq_storage_report_json();`  
**Schema DDL:** [`backend/src/db/supabaseJsonStructure.sql`](../backend/src/db/supabaseJsonStructure.sql)  
**Population Script:** [`backend/src/scripts/populateStructuredJsonStore.ts`](../backend/src/scripts/populateStructuredJsonStore.ts)  
**Live API Endpoint:** `GET /api/projects/json-report` (authenticated)

---

## Live Storage Totals (Verified 2026-12-05)

- **Total Structured JSONB Documents (`public.solariq_structured_json_store`):** **478**
- **Distinct Users / Visitors:** **88**
- **Breakdown by `record_type`:**
  - `form_analysis`: **75**
  - `rooftop_area_location`: **75**
  - `electricity_bill_ocr`: **27**
  - `report_snapshot`: **72**
  - `chat_session`: **93**
  - `asset_lifecycle`: **52**
  - `source_sheet_session`: **84**
- **Portfolio JSONB Aggregations (`form_analysis`):**
  - Total Capacity: **3,370.50 kWp**
  - Total Annual Generation: **4,843,770 kWh/yr**
  - Total Annual Savings: **₹4,62,44,630/yr**
  - Total Usable Rooftop Area: **23,440 m²**
  - Distinct States: **15**
- **Core Relational Table Counts:** `users` (**37**), `projects` (**75**), `uploaded_documents` (**27**), `reports` (**72**), `user_sessions` (**17**), `chat_conversations` (**93**), `chat_messages` (**728**), `solar_assets` (**52**), `engineering_alerts` (**53**), `source_sheet_imports` (**1**), `source_sheet_rows` (**85**).
