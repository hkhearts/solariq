import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import { SQM_TO_SQFT, round2 } from '../../../shared/solarEngine.js';

function safeParseJson(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

async function fetchAllRows<T = Record<string, unknown>>(
  supa: SupabaseClient<any>,
  table: string,
  orderCol?: string,
): Promise<T[]> {
  const all: T[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    let q = supa.from(table).select('*').range(from, from + pageSize - 1);
    if (orderCol) q = q.order(orderCol, { ascending: true });
    const { data, error } = await q;
    if (error) throw new Error(`Failed reading "${table}": ${error.message}`);
    if (!data || data.length === 0) break;
    all.push(...(data as T[]));
    if (data.length < pageSize) break;
  }
  return all;
}

async function batchUpsertJsonStore(
  supa: SupabaseClient<any>,
  docs: Array<Record<string, unknown>>,
): Promise<void> {
  for (let i = 0; i < docs.length; i += 50) {
    const chunk = docs.slice(i, i + 50);
    const { error } = await supa
      .from('solariq_structured_json_store')
      .upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(`Upsert error on solariq_structured_json_store: ${error.message}`);
    }
  }
}

async function main() {
  if (!config.supabase.url || !config.supabase.serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  }

  const supa = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const [projects, docs, reports, convs, msgs, sessions, assets, sheetRows] = await Promise.all([
    fetchAllRows(supa, 'projects'),
    fetchAllRows(supa, 'uploaded_documents'),
    fetchAllRows(supa, 'reports'),
    fetchAllRows(supa, 'chat_conversations'),
    fetchAllRows(supa, 'chat_messages', 'created_at'),
    fetchAllRows(supa, 'user_sessions'),
    fetchAllRows(supa, 'solar_assets'),
    fetchAllRows(supa, 'source_sheet_rows', 'row_number'),
  ]);

  // Index sessions by user_id (latest session) and messages by conversation_id
  const latestSessionByUser = new Map<string, Record<string, unknown>>();
  for (const s of sessions) {
    latestSessionByUser.set(String(s.user_id), s);
  }
  const msgsByConv = new Map<string, Array<Record<string, unknown>>>();
  for (const m of msgs) {
    const cid = String(m.conversation_id);
    if (!msgsByConv.has(cid)) msgsByConv.set(cid, []);
    msgsByConv.get(cid)!.push({
      id: m.id,
      role: m.role,
      content: m.content,
      intent: m.intent || '',
      metadata: safeParseJson(m.metadata_json),
      createdAt: m.created_at,
    });
  }

  const jsonDocs: Array<Record<string, unknown>> = [];

  // 1 & 2. Forms Analysis + Rooftop Area & Location JSON documents
  for (const p of projects) {
    const inp = safeParseJson(p.input_json);
    const res = safeParseJson(p.result_json);
    const modType = String(p.module_type || 'residential');

    const rawRoofSqm =
      Number(inp.usableRooftopAreaSqm ?? inp.rooftopUsableAreaSqm ?? res.availableUsableRoofSqm ?? res.rooftopGrossAreaSqm ?? 0) || 0;
    const rawOpenSqm =
      Number(inp.openSpaceUsableAreaSqm ?? res.openSpaceGrossAreaSqm ?? 0) || 0;

    const areaLocationJson = {
      locationLabel: p.location_label || '',
      city: inp.city || String(p.location_label || '').split(',')[0] || '',
      stateKey: p.state_key || '',
      discomKey: inp.discomKey || p.state_key || '',
      coordinates: inp.coordinates || res.coordinates || null,
      usableRooftopSqm: round2(rawRoofSqm),
      usableRooftopSqft: round2(rawRoofSqm * SQM_TO_SQFT),
      openSpaceSqm: round2(rawOpenSqm),
      roofType: inp.roofType || null,
      shadingCondition: inp.shadingCondition || null,
      suitabilityScore: res.suitabilityScore ?? null,
    };

    const metricsJson = {
      systemCapacityKw: Number(p.system_capacity_kw || 0),
      annualConsumptionKwh: Number(p.annual_consumption_kwh || 0),
      annualGenerationKwh: Number(p.annual_generation_kwh || 0),
      annualSavingsInr: Number(p.annual_savings_inr || 0),
      netInvestmentInr: Number(p.net_investment_inr || 0),
      paybackYears: Number(p.payback_years || 0),
      roiPct: Number(p.roi_pct || 0),
      panelCount: res.panelCount ?? res.totalPanelCount ?? null,
    };

    const userSess = latestSessionByUser.get(String(p.user_id));
    const sessId = userSess ? String(userSess.id) : '';

    jsonDocs.push({
      id: `json_form_${p.id}`,
      user_id: String(p.user_id),
      session_id: sessId,
      record_type: 'form_analysis',
      module_type: modType,
      title: String(p.title || 'Solar Project Form'),
      form_json: inp,
      bill_ocr_json: {},
      area_location_json: areaLocationJson,
      chat_session_json: {},
      metrics_json: metricsJson,
      report_json: res,
      created_at: p.created_at || new Date().toISOString(),
      updated_at: p.updated_at || new Date().toISOString(),
    });

    jsonDocs.push({
      id: `json_area_${p.id}`,
      user_id: String(p.user_id),
      session_id: sessId,
      record_type: 'rooftop_area_location',
      module_type: modType,
      title: `${p.title} — Area & Location`,
      form_json: {},
      bill_ocr_json: {},
      area_location_json: areaLocationJson,
      chat_session_json: {},
      metrics_json: metricsJson,
      report_json: {},
      created_at: p.created_at || new Date().toISOString(),
      updated_at: p.updated_at || new Date().toISOString(),
    });
  }

  // 3. Electricity Bills & Equipment OCR Extractions JSON
  for (const d of docs) {
    const ext = safeParseJson(d.extracted_json);
    const userSess = latestSessionByUser.get(String(d.user_id));
    jsonDocs.push({
      id: `json_bill_${d.id}`,
      user_id: String(d.user_id),
      session_id: userSess ? String(userSess.id) : '',
      record_type: 'electricity_bill_ocr',
      module_type: String(d.doc_type || 'electricity_bill'),
      title: String(d.original_name || 'Uploaded Bill OCR'),
      form_json: {},
      bill_ocr_json: {
        documentId: d.id,
        projectId: d.project_id || null,
        docType: d.doc_type,
        originalName: d.original_name,
        ocrStatus: d.ocr_status,
        confidenceScore: d.confidence_score,
        userVerified: Boolean(d.user_verified),
        extracted: ext,
      },
      area_location_json: {
        locationLabel: ext.location || '',
        usableRooftopSqm: Number(ext.rooftopAreaSqm || 0) || 0,
      },
      chat_session_json: {},
      metrics_json: {
        unitsConsumedKwh: Number(ext.unitsConsumedKwh || 0) || 0,
        monthlyBillInr: Number(ext.monthlyBillInr || 0) || 0,
        tariffPerKwh: Number(ext.tariffPerKwh || 0) || 0,
      },
      report_json: {},
      created_at: d.created_at || new Date().toISOString(),
      updated_at: d.created_at || new Date().toISOString(),
    });
  }

  // 4. Standardized 22-Section Reports Snapshots JSON
  for (const r of reports) {
    const repJson = safeParseJson(r.report_json);
    const userSess = latestSessionByUser.get(String(r.user_id));
    jsonDocs.push({
      id: `json_rep_${r.id}`,
      user_id: String(r.user_id),
      session_id: userSess ? String(userSess.id) : '',
      record_type: 'report_snapshot',
      module_type: String(r.module_type || ''),
      title: `${r.report_number}: ${r.title}`,
      form_json: {},
      bill_ocr_json: {},
      area_location_json: { locationLabel: r.location_label || '' },
      chat_session_json: {},
      metrics_json: {},
      report_json: repJson,
      created_at: r.created_at || new Date().toISOString(),
      updated_at: r.created_at || new Date().toISOString(),
    });
  }

  // 5. Chat Conversations + Session & Message History JSON
  for (const c of convs) {
    const ctx = safeParseJson(c.context_json);
    const convMsgs = msgsByConv.get(String(c.id)) || [];
    const sessId = String(ctx.sessionId || latestSessionByUser.get(String(c.user_id))?.id || '');
    jsonDocs.push({
      id: `json_chat_${c.id}`,
      user_id: String(c.user_id),
      session_id: sessId,
      record_type: 'chat_session',
      module_type: String(ctx.selectedDataset || ctx.lastModuleFilter || 'chatbot'),
      title: String(c.title || 'SolarIQ Chat Session'),
      form_json: {},
      bill_ocr_json: {},
      area_location_json: {},
      chat_session_json: {
        conversationId: c.id,
        userId: c.user_id,
        sessionId: sessId,
        boundProjectId: c.bound_project_id || null,
        status: c.status || 'active',
        context: ctx,
        messageCount: convMsgs.length,
        recentMessages: convMsgs.slice(-15),
      },
      metrics_json: { messageCount: convMsgs.length },
      report_json: {},
      created_at: c.created_at || new Date().toISOString(),
      updated_at: c.updated_at || new Date().toISOString(),
    });
  }

  // 6. Enterprise 52 Solar Assets JSON
  for (const a of assets) {
    const specs = safeParseJson(a.specs_json);
    jsonDocs.push({
      id: `json_asset_${a.id}`,
      user_id: String(a.owner_user_id),
      session_id: '',
      record_type: 'asset_lifecycle',
      module_type: String(a.equipment_type || 'solar_asset'),
      title: `${a.asset_code}: ${a.asset_name}`,
      form_json: specs,
      bill_ocr_json: {},
      area_location_json: {
        installationLocation: a.installation_location || '',
        stateKey: a.state_key || '',
      },
      chat_session_json: {},
      metrics_json: {
        ratedCapacityKw: Number(a.rated_capacity_kw || 0),
        energyCapacityKwh: Number(a.energy_capacity_kwh || 0),
        expectedLifespanYears: Number(a.expected_lifespan_years || 0),
        replacementCostInr: Number(a.replacement_cost_inr || 0),
      },
      report_json: {
        manufacturer: a.manufacturer,
        modelNumber: a.model_number,
        serialNumber: a.serial_number,
        commissioningDate: a.commissioning_date,
        warrantyExpiryDate: a.warranty_expiry_date,
        conditionStatus: a.condition_status,
      },
      created_at: a.created_at || new Date().toISOString(),
      updated_at: a.updated_at || new Date().toISOString(),
    });
  }

  // 7. Existing Google Sheet Sessions (`source_sheet_rows` where row_number > 1)
  for (const sr of sheetRows) {
    if (Number(sr.row_number) <= 1) continue;
    const eff = safeParseJson(sr.effective_row_data);
    const sid = String(eff['Session ID'] || `sheet_row_${sr.row_number}`);
    jsonDocs.push({
      id: `json_sheet_sess_${sr.row_number}`,
      user_id: String(eff['Visitor ID'] || 'virya_website_visitor'),
      session_id: sid,
      record_type: 'source_sheet_session',
      module_type: String(eff['Primary Interest'] || 'solar'),
      title: `Session ${sid} (${eff['City'] || 'Unknown'})`,
      form_json: {
        formStarted: eff['Form Started'] || '',
        formSubmitted: eff['Form Submitted'] || '',
        servicesViewed: eff['Services Viewed'] || '',
      },
      bill_ocr_json: {},
      area_location_json: {
        city: eff['City'] || '',
        region: eff['Region'] || '',
        country: eff['Country'] || '',
        timezone: eff['Timezone'] || '',
      },
      chat_session_json: {
        chatbotOpened: eff['Chatbot Opened'] || '',
        chatbotMessages: eff['Chatbot Messages'] || '0',
        pagesViewed: eff['Pages Viewed'] || '',
        landingPage: eff['Landing Page'] || '',
        device: eff['Device (client)'] || '',
        browser: eff['Browser'] || '',
      },
      metrics_json: {
        pageCount: Number(eff['Page Count'] || 0) || 0,
        activeSeconds: Number(eff['Active Seconds'] || 0) || 0,
        maxScrollPct: Number(eff['Max Scroll %'] || 0) || 0,
      },
      report_json: eff,
      created_at: sr.imported_at || new Date().toISOString(),
      updated_at: sr.imported_at || new Date().toISOString(),
    });
  }

  await batchUpsertJsonStore(supa, jsonDocs);

  // Execute PostgreSQL JSON Command RPC (`get_solariq_storage_report_json`)
  const { data: rpcReport, error: rpcErr } = await supa.rpc('get_solariq_storage_report_json');
  if (rpcErr) {
    throw new Error(`RPC get_solariq_storage_report_json failed: ${rpcErr.message}`);
  }

  console.log('JSON_STORE_POPULATED_COUNT:', jsonDocs.length);
  console.log('SUPABASE_JSON_REPORT:', JSON.stringify(rpcReport, null, 2));
}

main().catch((err) => {
  console.error('POPULATE_JSON_STORE_FAILED:', err);
  process.exit(1);
});
