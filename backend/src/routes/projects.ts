import { Router } from 'express';
import { z } from 'zod';
import { getDb, logActivity, newId } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import {
  fetchSupabaseStorageReportJson,
  upsertSupabaseProjectRow,
  upsertSupabaseReportRow,
  upsertSupabaseStructuredJsonRow,
} from '../services/supabaseChatStore.js';
import {
  SQM_TO_SQFT,
  calculateCommercialSolar,
  calculateResidentialSolar,
  calculateSatelliteSolar,
  round2,
} from '../../../shared/solarEngine.js';

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

const saveProjectSchema = z.object({
  id: z.string().optional(),
  moduleType: z.enum(['residential', 'commercial', 'satellite']),
  title: z.string().trim().min(2).max(160),
  status: z.enum(['draft', 'completed']).default('completed'),
  currentStep: z.number().int().min(1).max(7).default(1),
  input: z.record(z.unknown()),
  generateReport: z.boolean().optional().default(true),
});

function buildComputedResult(moduleType: 'residential' | 'commercial' | 'satellite', input: Record<string, unknown>) {
  if (moduleType === 'residential') {
    const res = calculateResidentialSolar(input as any);
    return {
      customerName: String(input.customerName || 'Residential Customer'),
      locationLabel: [input.city, res.discom.state].filter(Boolean).join(', ') || res.discom.state,
      stateKey: res.discom.key,
      capacityKw: res.recommendedSystemSizeKw,
      annualConsumptionKwh: res.annualConsumptionKwh,
      annualGenerationKwh: res.annualGenerationYear1Kwh,
      annualSavingsInr: res.year1NetSavingsInr,
      netInvestmentInr: res.netInstallationCostInr,
      paybackYears: res.cashflowPaybackYears ?? res.simplePaybackYears,
      roiPct: res.simpleRoiPct,
      result: res,
    };
  }
  if (moduleType === 'commercial') {
    const res = calculateCommercialSolar(input as any);
    return {
      customerName: String(input.companyName || input.contactPerson || 'Commercial Client'),
      locationLabel: [input.city, res.discom.state].filter(Boolean).join(', ') || res.discom.state,
      stateKey: res.discom.key,
      capacityKw: res.recommendedSystemSizeKw,
      annualConsumptionKwh: res.annualConsumptionKwh,
      annualGenerationKwh: res.annualGenerationYear1Kwh,
      annualSavingsInr: res.year1NetSavingsInr,
      netInvestmentInr: res.netInvestmentInr,
      paybackYears: res.cashflowPaybackYears ?? res.simplePaybackYears,
      roiPct: res.simpleRoiPct,
      result: res,
    };
  }

  const res = calculateSatelliteSolar(input as any);
  return {
    customerName: String(input.siteName || 'Geospatial Site'),
    locationLabel: String(input.locationLabel || `${input.latitude ?? ''}, ${input.longitude ?? ''}`),
    stateKey: String(input.discomKey || 'karnataka-bescom'),
    capacityKw: res.estimatedCapacityKw,
    annualConsumptionKwh: 0,
    annualGenerationKwh: res.estimatedAnnualGenKwh,
    annualSavingsInr: res.estimatedAnnualSavingsInr,
    netInvestmentInr: res.estimatedCapexInr,
    paybackYears: res.simplePaybackYears,
    roiPct: res.simpleRoiPct,
    result: res,
  };
}

export function buildUnifiedReportPayload(params: {
  reportNumber: string;
  moduleType: 'residential' | 'commercial' | 'satellite';
  title: string;
  customerName: string;
  locationLabel: string;
  input: Record<string, unknown>;
  result: any;
  createdAt: string;
}) {
  const { reportNumber, moduleType, title, customerName, locationLabel, input, result, createdAt } = params;

  const isRes = moduleType === 'residential';
  const isCom = moduleType === 'commercial';

  return {
    reportNumber,
    reportTitle: `${title} — Solar Intelligence Analysis Report`,
    moduleType,
    generatedAt: createdAt,
    customerOrSiteInfo: {
      name: customerName,
      email: String(input.email || ''),
      phone: String(input.phone || ''),
      company: String(input.companyName || ''),
      propertyType: String(input.propertyType || input.facilityType || input.spaceMode || ''),
    },
    location: {
      label: locationLabel,
      address: String(input.address || ''),
      city: String(input.city || ''),
      district: String(input.district || ''),
      state: String(result?.discom?.state || input.state || ''),
      pinCode: String(input.pinCode || ''),
      coordinates:
        input.latitude && input.longitude ? `${Number(input.latitude).toFixed(5)}, ${Number(input.longitude).toFixed(5)}` : 'Not specified',
      discom: result?.discom ? `${result.discom.state} — ${result.discom.discom}` : String(input.discomKey || 'N/A'),
    },
    executiveSummary: isRes
      ? `Recommended ${result.recommendedSystemSizeKw} kWp solar PV installation (${result.panelCount} panels) generating ~${result.annualGenerationYear1Kwh.toLocaleString('en-IN')} kWh in Year 1. Net investment of ₹${result.netInstallationCostInr.toLocaleString('en-IN')} yields Year-1 net savings of ₹${result.year1NetSavingsInr.toLocaleString('en-IN')} with payback in ${result.cashflowPaybackYears ?? result.simplePaybackYears} years.`
      : isCom
        ? `Commercial ${result.spaceMode.replace('_', ' ')} solar design of ${result.recommendedSystemSizeKw} kWp (${result.totalPanelCount} modules${result.batteryStorageKwh > 0 ? ` + ${result.batteryStorageKwh} kWh / ${result.batteryPowerKw} kW BESS` : ''}) delivering ${result.energyOffsetPct}% energy offset. Net investment after tax shield: ₹${result.netInvestmentInr.toLocaleString('en-IN')} with ${result.cashflowPaybackYears ?? result.simplePaybackYears}-year payback.`
        : `Satellite geospatial assessment covering ${result.totalGrossAreaSqm} m² gross (${result.usableAreaSqm} m² estimated usable) indicates potential for ~${result.estimatedCapacityKw} kWp (${result.panelCount} panels) generating ~${result.estimatedAnnualGenKwh.toLocaleString('en-IN')} kWh/year.`,
    energyConsumption: {
      monthlyKwh: isRes ? result.monthlyUnitsKwh : isCom ? Math.round(result.annualConsumptionKwh / 12) : null,
      annualKwh: isRes || isCom ? result.annualConsumptionKwh : null,
      peakDemandKva: isCom ? result.estimatedPeakDemandKva : null,
      tariffPerKwh: isRes ? result.activeTariffPerKwh : isCom ? result.assumptions?.activeTariffPerKwh : input.tariffPerKwh ?? 8.5,
    },
    solarRecommendation: {
      systemCapacityKw: isRes ? result.recommendedSystemSizeKw : isCom ? result.recommendedSystemSizeKw : result.estimatedCapacityKw,
      panelCount: isRes ? result.panelCount : isCom ? result.totalPanelCount : result.panelCount,
      panelTechnology: isRes
        ? result.panelTech?.name
        : isCom
          ? result.rooftopSummary?.panelTech?.name || result.openSpaceSummary?.panelTech?.name
          : result.panelTech?.name,
      spaceBreakdown: isCom
        ? {
            rooftop: result.rooftopSummary || null,
            openSpace: result.openSpaceSummary || null,
          }
        : isRes
          ? {
              requiredRoofSqm: result.requiredPanelAreaSqm,
              usableRoofSqm: result.availableUsableRoofSqm,
              utilizationPct: result.roofUtilizationPct,
            }
          : {
              rooftopGrossSqm: result.rooftopGrossAreaSqm,
              openSpaceGrossSqm: result.openSpaceGrossAreaSqm,
              usableSqm: result.usableAreaSqm,
            },
      boq: isRes ? result.boq : isCom ? result.generatedBoq : [],
    },
    financialSummary: {
      grossCostInr: isRes ? result.grossInstallationCostInr : isCom ? result.grossCapexInr : result.estimatedCapexInr,
      subsidyOrTaxShieldInr: isRes ? result.subsidy?.totalSubsidyInr : isCom ? result.acceleratedDepreciationShieldInr : 0,
      subsidyNote: isRes
        ? result.subsidy?.reason
        : isCom
          ? 'Section 32 40% Accelerated Depreciation (at configured corporate tax rate)'
          : 'Subsidies/tax shields require site category verification',
      netInvestmentInr: isRes ? result.netInstallationCostInr : isCom ? result.netInvestmentInr : result.estimatedCapexInr,
      year1SavingsInr: isRes ? result.year1NetSavingsInr : isCom ? result.year1NetSavingsInr : result.estimatedAnnualSavingsInr,
      simpleRoiPct: result.simpleRoiPct,
      lifetimeRoiPct: result.lifetimeRoiPct ?? null,
      simplePaybackYears: result.simplePaybackYears,
      cashflowPaybackYears: result.cashflowPaybackYears ?? null,
      breakEvenYear: result.breakEvenYear ?? null,
      lifetimeNetSavingsInr: result.lifetimeNetSavingsInr ?? null,
      irrPct: result.irrPct ?? null,
      npvInr: result.npvInr ?? null,
    },
    projections: result.projections || [],
    recommendations: result.recommendations || [
      'Proceed with on-site structural and electrical inspection before EPC contracting.',
      'Validate latest DISCOM net-metering and CEIG/sanctioned load norms.',
    ],
    assumptions: result.assumptions || {},
    limitations: result.limitations || [],
    dataSources: [
      'Virya CleanTech Reference Engineering Formulas & 15-State DISCOM Tariff Dataset (verified 2026-11-05)',
      ...(moduleType === 'satellite'
        ? ['OpenStreetMap Nominatim & Overpass API (2D horizontal building footprints)', 'Esri World Imagery / OSM Tile Layers']
        : ['User-confirmed consumption, site area, and document extraction inputs']),
    ],
  };
}

projectsRouter.get('/dashboard', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const db = await getDb();

    const projects = await db.query<any>(
      `SELECT id, module_type, title, status, current_step, customer_name, location_label, state_key,
              system_capacity_kw, annual_consumption_kwh, annual_generation_kwh, annual_savings_inr,
              net_investment_inr, payback_years, roi_pct, created_at, updated_at
       FROM projects WHERE user_id = $1 ORDER BY updated_at DESC`,
      [userId],
    );

    const reports = await db.query<any>(
      `SELECT id, project_id, report_number, module_type, title, customer_name, location_label, created_at
       FROM reports WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [userId],
    );

    const chats = await db.query<any>(
      `SELECT id, title, bound_project_id, updated_at FROM chat_conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 6`,
      [userId],
    );

    const activities = await db.query<any>(
      `SELECT id, action, entity_type, entity_id, summary, created_at FROM activity_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 12`,
      [userId],
    );

    const completed = projects.filter((p) => p.status === 'completed');
    const summary = {
      totalProjects: projects.length,
      completedProjects: completed.length,
      draftProjects: projects.length - completed.length,
      residentialCount: projects.filter((p) => p.module_type === 'residential').length,
      commercialCount: projects.filter((p) => p.module_type === 'commercial').length,
      satelliteCount: projects.filter((p) => p.module_type === 'satellite').length,
      totalCapacityKw: Number(projects.reduce((s, p) => s + Number(p.system_capacity_kw || 0), 0).toFixed(2)),
      totalAnnualConsumptionKwh: Math.round(projects.reduce((s, p) => s + Number(p.annual_consumption_kwh || 0), 0)),
      totalAnnualGenerationKwh: Math.round(projects.reduce((s, p) => s + Number(p.annual_generation_kwh || 0), 0)),
      totalEstimatedAnnualSavingsInr: Math.round(projects.reduce((s, p) => s + Number(p.annual_savings_inr || 0), 0)),
    };

    res.json({ summary, projects, reports, chats, activities });
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/json-report', async (_req, res, next) => {
  try {
    const supabaseJsonReport = await fetchSupabaseStorageReportJson();
    if (supabaseJsonReport) {
      res.json({ source: 'supabase_rpc:get_solariq_storage_report_json', report: supabaseJsonReport });
      return;
    }
    const db = await getDb();
    const [projRows, docRows, repRows, convRows, msgRows, sessRows, assetRows] = await Promise.all([
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM projects'),
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM uploaded_documents'),
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM reports'),
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM chat_conversations'),
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM chat_messages'),
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM user_sessions'),
      db.query<{ c: number }>('SELECT COUNT(*) as c FROM solar_assets'),
    ]);
    res.json({
      source: `local_${db.driver}_fallback`,
      report: {
        generated_at: new Date().toISOString(),
        core_table_row_counts: {
          projects: Number(projRows[0]?.c || 0),
          uploaded_documents: Number(docRows[0]?.c || 0),
          reports: Number(repRows[0]?.c || 0),
          chat_conversations: Number(convRows[0]?.c || 0),
          chat_messages: Number(msgRows[0]?.c || 0),
          user_sessions: Number(sessRows[0]?.c || 0),
          solar_assets: Number(assetRows[0]?.c || 0),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/', async (req, res, next) => {
  try {
    const db = await getDb();
    const moduleFilter = typeof req.query.module === 'string' ? req.query.module : '';
    const rows = moduleFilter
      ? await db.query<any>(
          `SELECT * FROM projects WHERE user_id = $1 AND module_type = $2 ORDER BY updated_at DESC`,
          [req.user!.id, moduleFilter],
        )
      : await db.query<any>(`SELECT * FROM projects WHERE user_id = $1 ORDER BY updated_at DESC`, [req.user!.id]);

    res.json({
      projects: rows.map((r) => ({
        ...r,
        input: JSON.parse(r.input_json || '{}'),
        result: JSON.parse(r.result_json || '{}'),
      })),
    });
  } catch (err) {
    next(err);
  }
});

projectsRouter.get('/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(`SELECT * FROM projects WHERE id = $1 AND user_id = $2 LIMIT 1`, [
      req.params.id,
      req.user!.id,
    ]);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const r = rows[0];
    const reportRows = await db.query<any>(
      `SELECT id, report_number, created_at FROM reports WHERE project_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`,
      [r.id, req.user!.id],
    );
    res.json({
      project: {
        ...r,
        input: JSON.parse(r.input_json || '{}'),
        result: JSON.parse(r.result_json || '{}'),
        latestReportId: reportRows[0]?.id || null,
        latestReportNumber: reportRows[0]?.report_number || null,
      },
    });
  } catch (err) {
    next(err);
  }
});

projectsRouter.post('/', async (req, res, next) => {
  try {
    const parsed = saveProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project payload' });
      return;
    }

    const { id, moduleType, title, status, currentStep, input, generateReport } = parsed.data;
    const userId = req.user!.id;
    const db = await getDb();
    const now = new Date().toISOString();

    const computed =
      status === 'completed' || Object.keys(input).length > 2
        ? buildComputedResult(moduleType, input)
        : {
            customerName: String(input.customerName || input.companyName || ''),
            locationLabel: String(input.city || input.state || ''),
            stateKey: String(input.discomKey || ''),
            capacityKw: 0,
            annualConsumptionKwh: 0,
            annualGenerationKwh: 0,
            annualSavingsInr: 0,
            netInvestmentInr: 0,
            paybackYears: 0,
            roiPct: 0,
            result: {},
          };

    let projectId = id;
    let isUpdate = false;
    if (projectId) {
      const existing = await db.query<{ id: string }>(
        'SELECT id FROM projects WHERE id = $1 AND user_id = $2 LIMIT 1',
        [projectId, userId],
      );
      if (existing.length > 0) isUpdate = true;
      else projectId = undefined;
    }

    if (!projectId) projectId = newId('prj');

    if (isUpdate) {
      await db.execute(
        `UPDATE projects SET
          title = $1, status = $2, current_step = $3, customer_name = $4, location_label = $5,
          state_key = $6, system_capacity_kw = $7, annual_consumption_kwh = $8, annual_generation_kwh = $9,
          annual_savings_inr = $10, net_investment_inr = $11, payback_years = $12, roi_pct = $13,
          input_json = $14, result_json = $15, updated_at = $16
         WHERE id = $17 AND user_id = $18`,
        [
          title,
          status,
          currentStep,
          computed.customerName,
          computed.locationLabel,
          computed.stateKey,
          computed.capacityKw,
          computed.annualConsumptionKwh,
          computed.annualGenerationKwh,
          computed.annualSavingsInr,
          computed.netInvestmentInr,
          computed.paybackYears,
          computed.roiPct,
          JSON.stringify(input),
          JSON.stringify(computed.result),
          now,
          projectId,
          userId,
        ],
      );
    } else {
      await db.execute(
        `INSERT INTO projects (
          id, user_id, module_type, title, status, current_step, customer_name, location_label,
          state_key, system_capacity_kw, annual_consumption_kwh, annual_generation_kwh,
          annual_savings_inr, net_investment_inr, payback_years, roi_pct, input_json, result_json,
          created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [
          projectId,
          userId,
          moduleType,
          title,
          status,
          currentStep,
          computed.customerName,
          computed.locationLabel,
          computed.stateKey,
          computed.capacityKw,
          computed.annualConsumptionKwh,
          computed.annualGenerationKwh,
          computed.annualSavingsInr,
          computed.netInvestmentInr,
          computed.paybackYears,
          computed.roiPct,
          JSON.stringify(input),
          JSON.stringify(computed.result),
          now,
          now,
        ],
      );
    }

    let reportId: string | null = null;
    let reportNumber: string | null = null;
    if (status === 'completed' && generateReport) {
      reportId = newId('rep');
      reportNumber = `SLQ-${moduleType.slice(0, 3).toUpperCase()}-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const reportPayload = buildUnifiedReportPayload({
        reportNumber,
        moduleType,
        title,
        customerName: computed.customerName,
        locationLabel: computed.locationLabel,
        input,
        result: computed.result,
        createdAt: now,
      });

      await db.execute(
        `INSERT INTO reports (id, user_id, project_id, report_number, module_type, title, customer_name, location_label, report_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          reportId,
          userId,
          projectId,
          reportNumber,
          moduleType,
          title,
          computed.customerName,
          computed.locationLabel,
          JSON.stringify(reportPayload),
          now,
        ],
      );
    }

    const rawRoofSqm =
      Number(
        (input as Record<string, unknown>).usableRooftopAreaSqm ??
          (input as Record<string, unknown>).rooftopUsableAreaSqm ??
          (computed.result as Record<string, unknown>).availableUsableRoofSqm ??
          (computed.result as Record<string, unknown>).rooftopGrossAreaSqm ??
          0,
      ) || 0;
    const rawOpenSqm =
      Number(
        (input as Record<string, unknown>).openSpaceUsableAreaSqm ??
          (computed.result as Record<string, unknown>).openSpaceGrossAreaSqm ??
          0,
      ) || 0;
    const areaLocJson = {
      locationLabel: computed.locationLabel,
      city: (input as Record<string, unknown>).city || computed.locationLabel.split(',')[0] || '',
      stateKey: computed.stateKey,
      coordinates: (input as Record<string, unknown>).coordinates || (computed.result as Record<string, unknown>).coordinates || null,
      usableRooftopSqm: round2(rawRoofSqm),
      usableRooftopSqft: round2(rawRoofSqm * SQM_TO_SQFT),
      openSpaceSqm: round2(rawOpenSqm),
    };
    const metricsJson = {
      systemCapacityKw: computed.capacityKw,
      annualConsumptionKwh: computed.annualConsumptionKwh,
      annualGenerationKwh: computed.annualGenerationKwh,
      annualSavingsInr: computed.annualSavingsInr,
      netInvestmentInr: computed.netInvestmentInr,
      paybackYears: computed.paybackYears,
      roiPct: computed.roiPct,
    };

    await Promise.all([
      upsertSupabaseStructuredJsonRow({
        id: `json_form_${projectId}`,
        userId,
        sessionId: req.user!.sessionId || '',
        recordType: 'form_analysis',
        moduleType,
        title,
        formJson: input,
        areaLocationJson: areaLocJson,
        metricsJson,
        reportJson: computed.result as Record<string, unknown>,
      }),
      upsertSupabaseStructuredJsonRow({
        id: `json_area_${projectId}`,
        userId,
        sessionId: req.user!.sessionId || '',
        recordType: 'rooftop_area_location',
        moduleType,
        title: `${title} — Area & Location`,
        areaLocationJson: areaLocJson,
        metricsJson,
      }),
      upsertSupabaseProjectRow({
        id: projectId,
        user_id: userId,
        module_type: moduleType,
        title,
        status,
        current_step: currentStep,
        customer_name: computed.customerName,
        location_label: computed.locationLabel,
        state_key: computed.stateKey,
        system_capacity_kw: computed.capacityKw,
        annual_consumption_kwh: computed.annualConsumptionKwh,
        annual_generation_kwh: computed.annualGenerationKwh,
        annual_savings_inr: computed.annualSavingsInr,
        net_investment_inr: computed.netInvestmentInr,
        payback_years: computed.paybackYears,
        roi_pct: computed.roiPct,
        input_json: JSON.stringify(input),
        result_json: JSON.stringify(computed.result),
        created_at: now,
        updated_at: now,
      }),
      ...(reportId && reportNumber
        ? [
            upsertSupabaseReportRow({
              id: reportId,
              user_id: userId,
              project_id: projectId,
              report_number: reportNumber,
              module_type: moduleType,
              title,
              customer_name: computed.customerName,
              location_label: computed.locationLabel,
              report_json: JSON.stringify(
                buildUnifiedReportPayload({
                  reportNumber,
                  moduleType,
                  title,
                  customerName: computed.customerName,
                  locationLabel: computed.locationLabel,
                  input,
                  result: computed.result,
                  createdAt: now,
                }),
              ),
              created_at: now,
            }),
          ]
        : []),
    ]);

    await logActivity(
      userId,
      isUpdate ? 'update_project' : 'create_project',
      'project',
      projectId,
      `${status === 'draft' ? 'Saved draft' : 'Completed'} ${moduleType} analysis: ${title} (${computed.capacityKw} kWp)`,
    );

    res.status(isUpdate ? 200 : 201).json({
      projectId,
      reportId,
      reportNumber,
      computed: computed.result,
    });
  } catch (err) {
    next(err);
  }
});

projectsRouter.delete('/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    await db.execute('DELETE FROM projects WHERE id = $1 AND user_id = $2', [req.params.id, req.user!.id]);

    await logActivity(req.user!.id, 'delete_project', 'project', req.params.id, 'Deleted saved analysis project');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
