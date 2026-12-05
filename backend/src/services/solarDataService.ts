import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import { getDb } from '../db/index.js';
import type { AuthUser } from '../middleware/auth.js';

export type ProjectModuleType = 'residential' | 'commercial' | 'satellite';

export interface NormalizedSolarProject {
  id: string;
  moduleType: ProjectModuleType;
  title: string;
  status: string;
  customerName: string;
  locationLabel: string;
  stateKey: string;
  systemCapacityKw: number;
  annualConsumptionKwh: number;
  annualGenerationKwh: number;
  annualSavingsInr: number;
  netInvestmentInr: number;
  grossCostInr: number;
  paybackYears: number;
  roiPct: number;
  usableRooftopSqm: number | null;
  openSpaceSqm: number | null;
  panelCount: number | null;
  panelTechName: string;
  monthlyBillInr: number | null;
  updatedAt: string;
  rawInput: Record<string, unknown>;
  rawResult: Record<string, unknown>;
}

export interface UploadedDocSummary {
  id: string;
  docType: string;
  originalName: string;
  ocrStatus: string;
  confidenceScore: number;
  userVerified: boolean;
  projectId: string | null;
  extracted: Record<string, unknown>;
  createdAt: string;
}

export interface ModuleAggregate {
  count: number;
  totalCapacityKw: number;
  avgCapacityKw: number;
  totalGenerationKwh: number;
  avgGenerationKwh: number;
  totalConsumptionKwh: number;
  totalSavingsInr: number;
  totalNetInvestmentInr: number;
  totalRooftopAreaSqm: number;
  rooftopRecordsCount: number;
}

export interface WebsiteSessionsInsights {
  available: boolean;
  totalRows: number;
  uniqueVisitors: number;
  chatbotInteractions: number;
  formsStarted: number;
  formsSubmitted: number;
  topInterests: Array<{ label: string; count: number }>;
  topCities: Array<{ label: string; count: number }>;
  topDevices: Array<{ label: string; count: number }>;
  sourceSheetName: string;
}

export interface UnifiedSolarDataset {
  userProfile: {
    id: string;
    name: string;
    role: string;
    category: string;
    stateDiscom: string;
    city: string;
  };
  projects: NormalizedSolarProject[];
  byModule: Record<ProjectModuleType, ModuleAggregate>;
  totals: {
    projectCount: number;
    reportsCount: number;
    documentsCount: number;
    enterpriseAssetsCount: number;
    enterpriseAssetsCapacityKw: number;
    totalCapacityKw: number;
    avgCapacityKw: number;
    totalGenerationKwh: number;
    avgGenerationKwh: number;
    totalConsumptionKwh: number;
    avgConsumptionKwh: number;
    totalSavingsInr: number;
    avgSavingsInr: number;
    totalNetInvestmentInr: number;
    avgPaybackYears: number;
    avgRoiPct: number;
    totalRooftopAreaSqm: number;
    avgRooftopAreaSqm: number;
    rooftopRecordsCount: number;
    missingRooftopCount: number;
    totalPanelsCount: number;
  };
  documents: UploadedDocSummary[];
  websiteSessionsInsights: WebsiteSessionsInsights;
}

function safeJsonParse(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractRooftopSqm(
  moduleType: ProjectModuleType,
  inp: Record<string, unknown>,
  res: Record<string, unknown>,
): number | null {
  if (moduleType === 'residential') {
    const v = Number(inp.usableRooftopAreaSqm ?? res.availableUsableRoofSqm ?? inp.rooftopAreaSqm ?? 0);
    return v > 0 ? round2(v) : null;
  }
  if (moduleType === 'commercial') {
    const v = Number(inp.rooftopUsableAreaSqm ?? inp.rooftopTotalAreaSqm ?? 0);
    return v > 0 ? round2(v) : null;
  }
  const v = Number(res.rooftopGrossAreaSqm ?? res.usableAreaSqm ?? 0);
  return v > 0 ? round2(v) : null;
}

function extractOpenSpaceSqm(
  moduleType: ProjectModuleType,
  inp: Record<string, unknown>,
  res: Record<string, unknown>,
): number | null {
  if (moduleType === 'commercial') {
    const v = Number(inp.openSpaceUsableAreaSqm ?? inp.openSpaceTotalAreaSqm ?? 0);
    return v > 0 ? round2(v) : null;
  }
  if (moduleType === 'satellite') {
    const v = Number(res.openSpaceGrossAreaSqm ?? 0);
    return v > 0 ? round2(v) : null;
  }
  return null;
}

function computeModuleAggregate(items: NormalizedSolarProject[]): ModuleAggregate {
  const count = items.length;
  if (count === 0) {
    return {
      count: 0,
      totalCapacityKw: 0,
      avgCapacityKw: 0,
      totalGenerationKwh: 0,
      avgGenerationKwh: 0,
      totalConsumptionKwh: 0,
      totalSavingsInr: 0,
      totalNetInvestmentInr: 0,
      totalRooftopAreaSqm: 0,
      rooftopRecordsCount: 0,
    };
  }
  const totalCapacityKw = round2(items.reduce((s, p) => s + p.systemCapacityKw, 0));
  const totalGenerationKwh = Math.round(items.reduce((s, p) => s + p.annualGenerationKwh, 0));
  const totalConsumptionKwh = Math.round(items.reduce((s, p) => s + p.annualConsumptionKwh, 0));
  const totalSavingsInr = Math.round(items.reduce((s, p) => s + p.annualSavingsInr, 0));
  const totalNetInvestmentInr = Math.round(items.reduce((s, p) => s + p.netInvestmentInr, 0));
  const roofItems = items.filter((p) => p.usableRooftopSqm !== null && p.usableRooftopSqm > 0);
  const totalRooftopAreaSqm = round2(roofItems.reduce((s, p) => s + (p.usableRooftopSqm || 0), 0));

  return {
    count,
    totalCapacityKw,
    avgCapacityKw: round2(totalCapacityKw / count),
    totalGenerationKwh,
    avgGenerationKwh: Math.round(totalGenerationKwh / count),
    totalConsumptionKwh,
    totalSavingsInr,
    totalNetInvestmentInr,
    totalRooftopAreaSqm,
    rooftopRecordsCount: roofItems.length,
  };
}

/**
 * Unified data-access layer querying all three SolarIQ project modules
 * (Residential ROI, Commercial BOQ & Storage, Satellite Geospatial),
 * plus reports, OCR documents, and linked enterprise assets.
 */
export async function loadUnifiedSolarDataset(user: AuthUser): Promise<UnifiedSolarDataset> {
  const db = await getDb();

  const [projectRowsInit, docRowsInit, reportCountRows, assetRows] = await Promise.all([
    db.query<any>(
      `SELECT id, module_type, title, status, customer_name, location_label, state_key,
              system_capacity_kw, annual_consumption_kwh, annual_generation_kwh,
              annual_savings_inr, net_investment_inr, payback_years, roi_pct,
              input_json, result_json, updated_at
       FROM projects WHERE user_id = $1 ORDER BY updated_at DESC`,
      [user.id],
    ),
    db.query<any>(
      `SELECT id, doc_type, original_name, ocr_status, confidence_score, user_verified, project_id, extracted_json, created_at
       FROM uploaded_documents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [user.id],
    ),
    db.query<{ count: number | string }>(`SELECT COUNT(*) as count FROM reports WHERE user_id = $1`, [user.id]),
    db.query<{ count: number | string; kw: number | string }>(
      `SELECT COUNT(*) as count, COALESCE(SUM(rated_capacity_kw), 0) as kw FROM solar_assets WHERE owner_user_id = $1`,
      [user.id],
    ),
  ]);

  let projectRows = projectRowsInit;
  let docRows = docRowsInit;

  // Serverless hydration: if running with ephemeral local SQLite and Supabase is configured, pull user's cloud rows if local has fewer
  if (db.driver === 'sqlite' && config.supabase.url && config.supabase.serviceRoleKey && projectRows.length === 0) {
    try {
      const supaHydrate = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const [{ data: supaPrjs }, { data: supaDocs }] = await Promise.all([
        supaHydrate
          .from('projects')
          .select(
            'id, module_type, title, status, customer_name, location_label, state_key, system_capacity_kw, annual_consumption_kwh, annual_generation_kwh, annual_savings_inr, net_investment_inr, payback_years, roi_pct, input_json, result_json, updated_at',
          )
          .eq('user_id', user.id)
          .order('updated_at', { ascending: false }),
        supaHydrate
          .from('uploaded_documents')
          .select('id, doc_type, original_name, ocr_status, confidence_score, user_verified, project_id, extracted_json, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);
      if (Array.isArray(supaPrjs) && supaPrjs.length > 0) projectRows = supaPrjs;
      if (Array.isArray(supaDocs) && supaDocs.length > 0) docRows = supaDocs;
    } catch {
      // Safe fallback to local DB rows
    }
  }

  const projects: NormalizedSolarProject[] = projectRows.map((row) => {
    const moduleType = (['residential', 'commercial', 'satellite'].includes(row.module_type)
      ? row.module_type
      : 'residential') as ProjectModuleType;
    const rawInput = safeJsonParse(row.input_json);
    const rawResult = safeJsonParse(row.result_json);

    const panelCountRaw =
      rawResult.panelCount ?? rawResult.totalPanelCount ?? null;
    const panelCount = panelCountRaw !== null ? Number(panelCountRaw) : null;

    const panelTechObj = (rawResult.panelTech ||
      (rawResult.rooftopSummary as Record<string, unknown> | undefined)?.panelTech ||
      (rawResult.openSpaceSummary as Record<string, unknown> | undefined)?.panelTech) as
      | Record<string, unknown>
      | undefined;
    const panelTechName = panelTechObj?.name ? String(panelTechObj.name) : 'Solar PV Array';

    const grossCostInr = Number(
      rawResult.grossInstallationCostInr ?? rawResult.grossCapexInr ?? rawResult.estimatedCapexInr ?? row.net_investment_inr ?? 0,
    );

    const monthlyBillRaw = rawInput.monthlyBillInr !== undefined ? Number(rawInput.monthlyBillInr) : null;

    return {
      id: row.id,
      moduleType,
      title: String(row.title || 'Untitled Solar Project'),
      status: String(row.status || 'completed'),
      customerName: String(row.customer_name || ''),
      locationLabel: String(row.location_label || ''),
      stateKey: String(row.state_key || ''),
      systemCapacityKw: Number(row.system_capacity_kw || 0),
      annualConsumptionKwh: Number(row.annual_consumption_kwh || 0),
      annualGenerationKwh: Number(row.annual_generation_kwh || 0),
      annualSavingsInr: Number(row.annual_savings_inr || 0),
      netInvestmentInr: Number(row.net_investment_inr || 0),
      grossCostInr,
      paybackYears: Number(row.payback_years || 0),
      roiPct: Number(row.roi_pct || 0),
      usableRooftopSqm: extractRooftopSqm(moduleType, rawInput, rawResult),
      openSpaceSqm: extractOpenSpaceSqm(moduleType, rawInput, rawResult),
      panelCount,
      panelTechName,
      monthlyBillInr: monthlyBillRaw && monthlyBillRaw > 0 ? monthlyBillRaw : null,
      updatedAt: String(row.updated_at || ''),
      rawInput,
      rawResult,
    };
  });

  const byModule: Record<ProjectModuleType, ModuleAggregate> = {
    residential: computeModuleAggregate(projects.filter((p) => p.moduleType === 'residential')),
    commercial: computeModuleAggregate(projects.filter((p) => p.moduleType === 'commercial')),
    satellite: computeModuleAggregate(projects.filter((p) => p.moduleType === 'satellite')),
  };

  const count = projects.length;
  const totalCapacityKw = round2(projects.reduce((s, p) => s + p.systemCapacityKw, 0));
  const totalGenerationKwh = Math.round(projects.reduce((s, p) => s + p.annualGenerationKwh, 0));
  const consProjects = projects.filter((p) => p.annualConsumptionKwh > 0);
  const totalConsumptionKwh = Math.round(consProjects.reduce((s, p) => s + p.annualConsumptionKwh, 0));
  const totalSavingsInr = Math.round(projects.reduce((s, p) => s + p.annualSavingsInr, 0));
  const totalNetInvestmentInr = Math.round(projects.reduce((s, p) => s + p.netInvestmentInr, 0));
  const paybackProjects = projects.filter((p) => p.paybackYears > 0);
  const avgPaybackYears = paybackProjects.length
    ? round2(paybackProjects.reduce((s, p) => s + p.paybackYears, 0) / paybackProjects.length)
    : 0;
  const roiProjects = projects.filter((p) => p.roiPct > 0);
  const avgRoiPct = roiProjects.length
    ? round2(roiProjects.reduce((s, p) => s + p.roiPct, 0) / roiProjects.length)
    : 0;
  const roofProjects = projects.filter((p) => p.usableRooftopSqm !== null && p.usableRooftopSqm > 0);
  const totalRooftopAreaSqm = round2(roofProjects.reduce((s, p) => s + (p.usableRooftopSqm || 0), 0));
  const totalPanelsCount = projects.reduce((s, p) => s + (p.panelCount || 0), 0);

  const documents: UploadedDocSummary[] = docRows.map((d) => ({
    id: d.id,
    docType: String(d.doc_type || 'document'),
    originalName: String(d.original_name || ''),
    ocrStatus: String(d.ocr_status || 'manual_required'),
    confidenceScore: Number(d.confidence_score || 0),
    userVerified: Boolean(d.user_verified),
    projectId: d.project_id || null,
    extracted: safeJsonParse(d.extracted_json),
    createdAt: String(d.created_at || ''),
  }));

  // Safely read existing Virya CleanTech Google Sheets / Supabase session insights (`source_sheet_rows`) when present
  let websiteSessionsInsights: WebsiteSessionsInsights = {
    available: false,
    totalRows: 0,
    uniqueVisitors: 0,
    chatbotInteractions: 0,
    formsStarted: 0,
    formsSubmitted: 0,
    topInterests: [],
    topCities: [],
    topDevices: [],
    sourceSheetName: 'Sessions',
  };

  let sheetRowsData: Array<{ sheet_name: string; effective_row_data: Record<string, unknown> }> = [];

  if (db.driver === 'postgres') {
    try {
      sheetRowsData = await db.query<{ sheet_name: string; effective_row_data: Record<string, unknown> }>(
        `SELECT sheet_name, effective_row_data FROM public.source_sheet_rows WHERE row_number > 1 ORDER BY row_number ASC LIMIT 250`,
      );
    } catch {
      sheetRowsData = [];
    }
  } else if (config.supabase.url && config.supabase.serviceRoleKey) {
    try {
      const supa = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data } = await supa
        .from('source_sheet_rows')
        .select('sheet_name, effective_row_data')
        .gt('row_number', 1)
        .order('row_number', { ascending: true })
        .limit(250);
      if (Array.isArray(data)) {
        sheetRowsData = data as Array<{ sheet_name: string; effective_row_data: Record<string, unknown> }>;
      }
    } catch {
      sheetRowsData = [];
    }
  }

  if (sheetRowsData.length > 0) {
    const visitors = new Set<string>();
    const interests = new Map<string, number>();
    const cities = new Map<string, number>();
    const devices = new Map<string, number>();
    let chatCount = 0;
    let formStarted = 0;
    let formSubmitted = 0;
    const isTruthyFlag = (v: unknown) => ['true', 'yes', '1'].includes(String(v || '').trim().toLowerCase());

    for (const r of sheetRowsData) {
      const d = r.effective_row_data || {};
      const vid = String(d['Visitor ID'] || '').trim();
      if (vid) visitors.add(vid);
      if (Number(d['Chatbot Messages'] || 0) > 0 || isTruthyFlag(d['Chatbot Opened'])) {
        chatCount += 1;
      }
      if (isTruthyFlag(d['Form Started'])) formStarted += 1;
      if (isTruthyFlag(d['Form Submitted'])) formSubmitted += 1;
      const interest = String(d['Primary Interest'] || '').trim();
      if (interest) interests.set(interest, (interests.get(interest) || 0) + 1);
      const city = String(d['City'] || '').trim();
      if (city) cities.set(city, (cities.get(city) || 0) + 1);
      const dev = String(d['Device (client)'] || '').trim();
      if (dev) devices.set(dev, (devices.get(dev) || 0) + 1);
    }

    const topEntries = (m: Map<string, number>) =>
      [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([label, count]) => ({ label, count }));

    websiteSessionsInsights = {
      available: true,
      totalRows: sheetRowsData.length,
      uniqueVisitors: visitors.size,
      chatbotInteractions: chatCount,
      formsStarted: formStarted,
      formsSubmitted: formSubmitted,
      topInterests: topEntries(interests),
      topCities: topEntries(cities),
      topDevices: topEntries(devices),
      sourceSheetName: String(sheetRowsData[0].sheet_name || 'Sessions'),
    };
  }

  return {
    userProfile: {
      id: user.id,
      name: user.fullName,
      role: user.role,
      category: user.category,
      stateDiscom: user.stateDiscom,
      city: user.city,
    },
    projects,
    byModule,
    totals: {
      projectCount: count,
      reportsCount: Number(reportCountRows[0]?.count || 0),
      documentsCount: documents.length,
      enterpriseAssetsCount: Number(assetRows[0]?.count || 0),
      enterpriseAssetsCapacityKw: round2(Number(assetRows[0]?.kw || 0)),
      totalCapacityKw,
      avgCapacityKw: count ? round2(totalCapacityKw / count) : 0,
      totalGenerationKwh,
      avgGenerationKwh: count ? Math.round(totalGenerationKwh / count) : 0,
      totalConsumptionKwh,
      avgConsumptionKwh: consProjects.length ? Math.round(totalConsumptionKwh / consProjects.length) : 0,
      totalSavingsInr,
      avgSavingsInr: count ? Math.round(totalSavingsInr / count) : 0,
      totalNetInvestmentInr,
      avgPaybackYears,
      avgRoiPct,
      totalRooftopAreaSqm,
      avgRooftopAreaSqm: roofProjects.length ? round2(totalRooftopAreaSqm / roofProjects.length) : 0,
      rooftopRecordsCount: roofProjects.length,
      missingRooftopCount: count - roofProjects.length,
      totalPanelsCount,
    },
    documents,
    websiteSessionsInsights,
  };
}

export interface DatasetFieldMeta {
  key: string;
  label: string;
  description: string;
  dataType: 'string' | 'number' | 'date' | 'json';
  unit: string;
  availableCount: number;
}

export interface DatasetCatalogEntry {
  projectKey: ProjectModuleType | 'ocr_documents';
  projectName: string;
  datasetName: string;
  description: string;
  recordCount: number;
  dateRange: { earliest: string | null; latest: string | null };
  supportedAggregations: string[];
  relationships: string[];
  fields: DatasetFieldMeta[];
}

export interface DatasetMetadataCatalog {
  generatedAt: string;
  totalProjects: number;
  totalDocuments: number;
  totalReports: number;
  datasets: DatasetCatalogEntry[];
}

/**
 * Dynamically inspects connected datasets across Residential, Commercial, Satellite,
 * and OCR documents without hardcoding record counts or category metrics.
 */
export function discoverDatasetMetadata(dataset: UnifiedSolarDataset): DatasetMetadataCatalog {
  const makeModuleEntry = (
    moduleKey: ProjectModuleType,
    projectName: string,
    datasetName: string,
    description: string,
  ): DatasetCatalogEntry => {
    const rows = dataset.projects.filter((p) => p.moduleType === moduleKey);
    const dates = rows.map((r) => r.updatedAt).filter(Boolean).sort();

    const baseFields: DatasetFieldMeta[] = [
      {
        key: 'capacity',
        label: 'Solar Capacity',
        description: 'Installed or recommended DC system power capacity under standard test conditions',
        dataType: 'number',
        unit: 'kWp (or kW)',
        availableCount: rows.filter((r) => r.systemCapacityKw > 0).length,
      },
      {
        key: 'generation',
        label: 'Energy Generation (Year 1)',
        description: 'Estimated annual and monthly solar electricity generated by the PV array',
        dataType: 'number',
        unit: 'kWh/yr',
        availableCount: rows.filter((r) => r.annualGenerationKwh > 0).length,
      },
      {
        key: 'consumption',
        label: 'Energy Consumption',
        description: 'Recorded annual grid electricity demand before solar offset',
        dataType: 'number',
        unit: 'kWh/yr',
        availableCount: rows.filter((r) => r.annualConsumptionKwh > 0).length,
      },
      {
        key: 'rooftop_area',
        label: 'Usable Rooftop Area',
        description: 'Shadow-free usable roof space available for mounting solar panels',
        dataType: 'number',
        unit: 'm² (convertible to sq.ft)',
        availableCount: rows.filter((r) => (r.usableRooftopSqm || 0) > 0).length,
      },
      {
        key: 'panel_count',
        label: 'Module / Panel Count',
        description: 'Estimated or billed number of PV panels and selected module chemistry',
        dataType: 'number',
        unit: 'panels',
        availableCount: rows.filter((r) => (r.panelCount || 0) > 0).length,
      },
      {
        key: 'financials',
        label: 'Investment, Savings & Payback',
        description: 'Net CAPEX investment, Year-1 utility bill savings, payback duration, and simple ROI',
        dataType: 'number',
        unit: '₹ (INR), years, %',
        availableCount: rows.filter((r) => r.netInvestmentInr > 0 || r.annualSavingsInr > 0).length,
      },
    ];

    if (moduleKey === 'commercial') {
      baseFields.push({
        key: 'open_space',
        label: 'Open Ground / Carport Area',
        description: 'Usable open ground or elevated parking structure space combined with rooftop PV',
        dataType: 'number',
        unit: 'm²',
        availableCount: rows.filter((r) => (r.openSpaceSqm || 0) > 0).length,
      });
    }

    return {
      projectKey: moduleKey,
      projectName,
      datasetName,
      description,
      recordCount: rows.length,
      dateRange: {
        earliest: dates[0] || null,
        latest: dates[dates.length - 1] || null,
      },
      supportedAggregations: ['count', 'sum', 'average', 'min', 'max', 'rank', 'compare'],
      relationships: [
        'Linked to Reports table (1-to-many standardized 22-section JSON & printable PDF reports)',
        'Linked to Uploaded Documents (electricity bills & BOQ sheets parsed via OCR)',
        'Linked to Enterprise Solar Assets (asset inventory & aging tracker)',
      ],
      fields: baseFields,
    };
  };

  const docDates = dataset.documents.map((d) => d.createdAt).filter(Boolean).sort();
  const docEntry: DatasetCatalogEntry = {
    projectKey: 'ocr_documents',
    projectName: 'OCR Electricity Bills & Equipment Uploads',
    datasetName: 'Parsed Document Extractions',
    description: 'OCR-extracted tariff rates, billing units, consumer numbers, and inverter/panel nameplates',
    recordCount: dataset.documents.length,
    dateRange: {
      earliest: docDates[0] || null,
      latest: docDates[docDates.length - 1] || null,
    },
    supportedAggregations: ['count', 'list', 'confidence_filter'],
    relationships: ['Optional link to Residential or Commercial SolarIQ project records'],
    fields: [
      {
        key: 'doc_type',
        label: 'Document Category',
        description: 'Classification of uploaded file (electricity bill, BOQ sheet, nameplate)',
        dataType: 'string',
        unit: 'category',
        availableCount: dataset.documents.length,
      },
      {
        key: 'ocr_confidence',
        label: 'OCR Confidence Score',
        description: 'Automated extraction confidence and user verification flag',
        dataType: 'number',
        unit: '%',
        availableCount: dataset.documents.length,
      },
    ],
  };

  return {
    generatedAt: new Date().toISOString(),
    totalProjects: dataset.totals.projectCount,
    totalDocuments: dataset.totals.documentsCount,
    totalReports: dataset.totals.reportsCount,
    datasets: [
      makeModuleEntry(
        'residential',
        'Project 1 — Residential Solar ROI',
        'Home & Domestic Rooftop Installations',
        'Household electricity bills, PM Surya Ghar DBT eligibility, usable rooftop area, and 20-year savings.',
      ),
      makeModuleEntry(
        'commercial',
        'Project 2 — Commercial BOQ & Storage',
        'Commercial & Industrial Solar + BESS Systems',
        'Factory/office/institutional load profiles, Section 32 accelerated depreciation, BOM/BOQ, and battery backup.',
      ),
      makeModuleEntry(
        'satellite',
        'Project 3 — Satellite Geospatial Intelligence',
        'GIS Rooftop Polygons & Suitability Surveys',
        'Geodesic roof outlines, azimuth suitability scores, shading assumptions, and LCOE capacity surveys.',
      ),
      docEntry,
    ],
  };
}
