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

  const [projectRows, docRows, reportCountRows, assetRows] = await Promise.all([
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
  };
}
