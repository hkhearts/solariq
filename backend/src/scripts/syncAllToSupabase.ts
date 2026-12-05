import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import { getDb, logActivity, newId } from '../db/index.js';

async function syncAllToSupabase() {
  if (!config.supabase.url || !config.supabase.serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env');
  }

  const db = await getDb();
  const supa = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Ensure at least one seeded sample bill & chat session exist in local DB before pushing to Supabase
  const demoUsers = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'demo@solariq.viryacleantech.com' LIMIT 1`);
  const demoUserId = demoUsers[0]?.id;
  if (demoUserId) {
    const existingDocs = await db.query<{ id: string }>(`SELECT id FROM uploaded_documents WHERE user_id = $1 LIMIT 1`, [demoUserId]);
    if (existingDocs.length === 0) {
      const now = new Date().toISOString();
      await db.execute(
        `INSERT INTO uploaded_documents (
          id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
          storage_path, file_data_b64, extracted_json, raw_text, confidence_score, ocr_status,
          preprocessed, user_verified, created_at
        ) VALUES ($1,$2,$3,NULL,'electricity_bill','bescom_demo_bill.json','application/json',512,'seed/bescom_demo_bill.json','',$4,'BESCOM Consumer Bill 620 kWh Rs 4960',96,'extracted',1,1,$5)`,
        [
          'doc_seed_bescom_001',
          demoUserId,
          'prj_demo_001',
          JSON.stringify({
            provider: 'BESCOM',
            consumerNumber: 'KA-BLR-8824910',
            unitsConsumedKwh: 620,
            monthlyBillInr: 4960,
            tariffPerKwh: 8.0,
            location: 'Bengaluru, Karnataka',
            rooftopAreaSqm: 72,
          }),
          now,
        ],
      );
    }

    const existingConvs = await db.query<{ id: string }>(`SELECT id FROM chat_conversations WHERE user_id = $1 LIMIT 1`, [demoUserId]);
    if (existingConvs.length === 0) {
      const now = new Date().toISOString();
      const convId = 'conv_seed_demo_001';
      await db.execute(
        `INSERT INTO chat_conversations (id, user_id, title, bound_project_id, status, context_json, created_at, updated_at)
         VALUES ($1,$2,'Initial Solar IQ Portfolio Session','prj_demo_001','active',$3,$4,$4)`,
        [
          convId,
          demoUserId,
          JSON.stringify({ userId: demoUserId, conversationId: convId, focusedProjectId: 'prj_demo_001', lastTopic: 'overview' }),
          now,
        ],
      );
      await db.execute(
        `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, intent, metadata_json, created_at)
         VALUES ($1,$2,$3,'user','How many solar projects do we have?','data_retrieval','{}',$4)`,
        [newId('msg'), convId, demoUserId, now],
      );
      await db.execute(
        `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, intent, metadata_json, created_at)
         VALUES ($1,$2,$3,'assistant','You have 50 seeded solar projects across Residential Solar ROI, Commercial BOQ & Storage, and Satellite Geospatial Intelligence.','data_retrieval',$4,$5)`,
        [newId('msg'), convId, demoUserId, JSON.stringify({ mode: 'virya-nlp-assistant', contextUsed: 'Project Count (50)' }), now],
      );
      await logActivity(demoUserId, 'seed_sync', 'system', convId, 'Prepared initial Supabase sync session');
    }
  }

  const tablesInOrder = [
    'users',
    'projects',
    'uploaded_documents',
    'reports',
    'user_sessions',
    'chat_conversations',
    'chat_messages',
    'aging_rules',
    'solar_assets',
    'maintenance_records',
    'inspection_records',
    'warranty_claims',
    'engineering_alerts',
    'system_settings',
  ];

  const results: Record<string, number> = {};
  for (const table of tablesInOrder) {
    const rows = await db.query<Record<string, unknown>>(`SELECT * FROM ${table}`);
    if (rows.length === 0) {
      results[table] = 0;
      continue;
    }

    // Batch upsert in chunks of 50 rows
    for (let i = 0; i < rows.length; i += 50) {
      const chunk = rows.slice(i, i + 50);
      const conflictCol = table === 'system_settings' ? 'key' : 'id';
      const { error } = await supa.from(table).upsert(chunk, { onConflict: conflictCol });
      if (error) {
        throw new Error(`Supabase upsert error on "${table}": ${error.message}`);
      }
    }
    results[table] = rows.length;
  }

  // Verify existing source_sheet_rows count as well
  const { count: sheetRowCount, error: sheetErr } = await supa
    .from('source_sheet_rows')
    .select('*', { count: 'exact', head: true });

  console.log('SUPABASE_SYNC_COMPLETE:', JSON.stringify({ syncedTables: results, existingSourceSheetRows: sheetErr ? null : sheetRowCount }, null, 2));
}

syncAllToSupabase().catch((err) => {
  console.error('SUPABASE_SYNC_FAILED:', err);
  process.exit(1);
});
