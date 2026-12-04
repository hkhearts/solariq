import {
  DISCOM_TARIFFS,
  calculateCommercialSolar,
  calculateResidentialSolar,
  calculateSatelliteSolar,
  type CommercialAnalysisInput,
  type PanelTechnologyId,
  type ResidentialAnalysisInput,
  type SatelliteSuitabilityInput,
} from '../../../shared/solarEngine.js';
import { buildUnifiedReportPayload } from '../routes/projects.js';

export interface MinimalDbAdapter {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<void>;
}

const STATE_CITIES: Array<{ stateKey: string; city: string; lat: number; lng: number }> = [
  { stateKey: 'karnataka-bescom', city: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  { stateKey: 'maharashtra-msedcl', city: 'Pune', lat: 18.5204, lng: 73.8567 },
  { stateKey: 'gujarat-ugvcl', city: 'Ahmedabad', lat: 23.0225, lng: 72.5714 },
  { stateKey: 'telangana-tsspdcl', city: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  { stateKey: 'tamilnadu-tangedco', city: 'Chennai', lat: 13.0827, lng: 80.2707 },
  { stateKey: 'delhi-brpl', city: 'New Delhi', lat: 28.6139, lng: 77.209 },
  { stateKey: 'rajasthan-jvvnl', city: 'Jaipur', lat: 26.9124, lng: 75.7873 },
  { stateKey: 'kerala-kseb', city: 'Kochi', lat: 9.9312, lng: 76.2673 },
  { stateKey: 'up-uppcl', city: 'Noida', lat: 28.5355, lng: 77.391 },
  { stateKey: 'westbengal-wbsedcl', city: 'Kolkata', lat: 22.5726, lng: 88.3639 },
  { stateKey: 'haryana-dhbvn', city: 'Gurugram', lat: 28.4595, lng: 77.0266 },
  { stateKey: 'punjab-pspcl', city: 'Ludhiana', lat: 30.901, lng: 75.8573 },
  { stateKey: 'mp-mpmkvvcl', city: 'Indore', lat: 22.7196, lng: 75.8577 },
  { stateKey: 'ap-apspdcl', city: 'Vijayawada', lat: 16.5062, lng: 80.648 },
  { stateKey: 'odisha-tpnodl', city: 'Bhubaneswar', lat: 20.2961, lng: 85.8245 },
];

const EQUIP_SPECS = [
  { type: 'solar_panel', mfg: 'Tata Power Solar', model: 'TP440M Mono-PERC', kw: 50, kwh: 0, life: 25, cost: 2150000 },
  { type: 'solar_panel', mfg: 'Waaree Energies', model: 'WSMD-545 TOPCon', kw: 120, kwh: 0, life: 25, cost: 4920000 },
  { type: 'solar_panel', mfg: 'Adani Solar', model: 'AS-M144-550 Bifacial', kw: 85, kwh: 0, life: 25, cost: 3570000 },
  { type: 'inverter', mfg: 'Sungrow', model: 'SG50CX-P2', kw: 50, kwh: 0, life: 10, cost: 340000 },
  { type: 'inverter', mfg: 'SMA Solar', model: 'Sunny Tripower CORE1', kw: 60, kwh: 0, life: 10, cost: 480000 },
  { type: 'battery', mfg: 'Luminous / BYD LFP', model: 'LFP-100KWH-HV', kw: 25, kwh: 100, life: 8, cost: 1750000 },
  { type: 'meter', mfg: 'ABB', model: 'A44 3P4W Net Meter', kw: 75, kwh: 0, life: 10, cost: 68000 },
  { type: 'mounting_structure', mfg: 'Pennar Industries', model: 'HDG-15DEG-PEB', kw: 100, kwh: 0, life: 20, cost: 620000 },
  { type: 'transformer', mfg: 'Kirloskar Electric', model: 'KEC-250KVA-DT', kw: 250, kwh: 0, life: 20, cost: 790000 },
] as const;

const CUSTOMER_NAMES = [
  'Ramesh Kulkarni', 'Priya Deshmukh', 'Arjun Mehta', 'Sneha Iyer', 'Karthik Subramanian',
  'Neha Agarwal', 'Suresh Nair', 'Divya Patel', 'Vikramaditya Joshi', 'Pooja Verma',
  'Rajeshwari Rao', 'Manish Tiwari', 'Kavita Sharma', 'Deepak Bansal', 'Meera Menon',
  'Siddharth Gupta', 'Anjali Choudhary', 'Harish Reddy', 'Nandini Krishnan', 'Gaurav Malhotra',
  'Lakshmi Narayanan', 'Prakash Hegde', 'Swati Saxena', 'Rohan Chatterjee', 'Bhavna Joshi',
  'Tarun Kapoor', 'Shruti Bhatia', 'Ashok Kumar', 'Pallavi Deshpande', 'Vivek Sinha',
];

const COMMERCIAL_COMPANIES = [
  'Acme Precision Engineering Pvt Ltd', 'Deccan Cold Chain Logistics', 'Navaratna Textiles Mill',
  'Kaveri Multi-Specialty Hospital', 'Vindhya Auto Components', 'Sahyadri Agro Processing',
  'Coromandel Packaging Works', 'Surya Pharma Formulations', 'Indus Tech Park Phase II',
  'Malwa Dairy Cooperative', 'Konkan Marine Exports', 'Narmada Paper & Pulp Co.',
];

export async function seed50AssetsAndProjects(db: MinimalDbAdapter): Promise<void> {
  const now = new Date().toISOString();

  // ── 1. Ensure 50 Super Admin Solar Assets ──────────────────────────────────
  const existingAssetRows = await db.query<{ id: string }>("SELECT id FROM solar_assets WHERE id LIKE 'ast_demo_%'");
  const existingAssetIds = new Set(existingAssetRows.map((r) => r.id));

  for (let i = 1; i <= 50; i++) {
    const id = `ast_demo_${String(i).padStart(3, '0')}`;
    if (existingAssetIds.has(id)) continue;

    const spec = EQUIP_SPECS[(i - 1) % EQUIP_SPECS.length];
    const loc = STATE_CITIES[(i - 1) % STATE_CITIES.length];
    const yearOffset = (i * 3) % 14; // 0..13 years old -> commissioning years 2013..2026
    const commYear = 2026 - yearOffset;
    const monthStr = String(((i - 1) % 12) + 1).padStart(2, '0');
    const dayStr = String(((i * 3) % 27) + 1).padStart(2, '0');
    const commDate = `${commYear}-${monthStr}-${dayStr}`;
    const instDate = `${commYear}-${monthStr}-${String(Math.max(1, Number(dayStr) - 3)).padStart(2, '0')}`;
    const warrantyYears = spec.type === 'solar_panel' ? 25 : spec.type === 'mounting_structure' ? 15 : 5;
    const wExpYear = commYear + warrantyYears;
    const wExpDate = `${wExpYear}-${monthStr}-${dayStr}`;

    const isOld = yearOffset >= spec.life - 1;
    const status = i % 9 === 0 ? 'maintenance' : i % 19 === 0 ? 'inactive' : 'active';
    const condition = isOld ? (i % 2 === 0 ? 'poor' : 'fair') : yearOffset <= 3 ? 'excellent' : 'good';
    const kwScaled = Number((spec.kw * (0.8 + ((i % 5) * 0.15))).toFixed(1));
    const costScaled = Math.round(spec.cost * (0.85 + ((i % 5) * 0.12)));

    await db.execute(
      `INSERT INTO solar_assets (
         id, asset_code, owner_user_id, asset_name, equipment_type, manufacturer, model_number, serial_number,
         rated_capacity_kw, energy_capacity_kwh, installation_location, state_key, installation_date,
         commissioning_date, warranty_start_date, warranty_expiry_date, status, condition_status,
         replacement_cost_inr, specs_json, notes, created_by, created_at, updated_at
       ) VALUES ($1,$2,'usr_demo_solariq',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'{}','Seeded 50-asset enterprise portfolio','system',$19,$20)`,
      [
        id,
        `SLQ-${loc.city.slice(0, 3).toUpperCase()}-${String(i).padStart(3, '0')}`,
        `${loc.city} ${spec.mfg.split(' ')[0]} ${spec.type.replace('_', ' ')} #${i}`,
        spec.type,
        spec.mfg,
        spec.model,
        `SN-${commYear}-${String(10000 + i * 137)}`,
        kwScaled,
        spec.kwh,
        `Industrial Zone ${((i - 1) % 5) + 1}, ${loc.city}`,
        loc.stateKey,
        instDate,
        commDate,
        commDate,
        wExpDate,
        status,
        condition,
        costScaled,
        now,
        now,
      ],
    );
  }

  // Ensure rich maintenance, inspection, warranty & alert records for the 50 assets
  const existingMaint = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM maintenance_records');
  if (Number(existingMaint[0]?.count || 0) < 12) {
    const existingMIds = new Set(
      (await db.query<{ id: string }>("SELECT id FROM maintenance_records WHERE id LIKE 'mnt_demo_%'")).map((r) => r.id),
    );
    for (let i = 1; i <= 15; i++) {
      const mId = `mnt_demo_${String(i).padStart(3, '0')}`;
      if (existingMIds.has(mId)) continue;
      const astId = `ast_demo_${String(((i * 3 - 1) % 50) + 1).padStart(3, '0')}`;
      const isOverdue = i % 4 === 1;
      const isDone = i % 4 === 2;
      const mType = i % 3 === 0 ? 'corrective' : 'preventive';
      const schedDate = isOverdue ? '2026-11-10' : isDone ? '2026-10-18' : '2026-12-22';
      const compDate = isDone ? '2026-10-19' : null;
      const mStatus = isOverdue ? 'overdue' : isDone ? 'completed' : 'scheduled';
      await db.execute(
        `INSERT INTO maintenance_records (id, asset_id, maintenance_type, title, description, scheduled_date, completed_date, technician_name, cost_inr, status, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'system',$11,$12)`,
        [
          mId,
          astId,
          mType,
          `${mType === 'corrective' ? 'Corrective Repair' : 'Preventive PM'} — Asset #${i}`,
          'Scheduled thermal scan, DC string torque & SPD health audit',
          schedDate,
          compDate,
          i % 2 === 0 ? 'Vikram Nair' : 'Ananya Rao',
          8500 + i * 950,
          mStatus,
          now,
          now,
        ],
      );
    }
  }

  const existingInsp = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM inspection_records');
  if (Number(existingInsp[0]?.count || 0) < 10) {
    const existingIIds = new Set(
      (await db.query<{ id: string }>("SELECT id FROM inspection_records WHERE id LIKE 'insp_demo_%'")).map((r) => r.id),
    );
    for (let i = 1; i <= 12; i++) {
      const iId = `insp_demo_${String(i).padStart(3, '0')}`;
      if (existingIIds.has(iId)) continue;
      const astId = `ast_demo_${String(((i * 4 - 1) % 50) + 1).padStart(3, '0')}`;
      const pending = i % 3 === 2;
      const rating = i % 5 === 1 ? 'major_defects' : i % 2 === 0 ? 'excellent' : 'good';
      await db.execute(
        `INSERT INTO inspection_records (id, asset_id, inspection_type, inspector_name, scheduled_date, inspection_date, overall_rating, findings, recommendations, status, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'system',$11,$12)`,
        [
          iId,
          astId,
          i % 2 === 0 ? 'thermal' : 'routine',
          i % 2 === 0 ? 'Vikram Nair' : 'Ananya Rao',
          pending ? '2026-12-18' : '2026-11-12',
          pending ? null : '2026-11-12',
          rating,
          rating === 'major_defects' ? 'Elevated busbar thermal delta >18°C under peak load' : 'Normal operating telemetry and insulation resistance',
          rating === 'major_defects' ? 'Schedule corrective lug tightening and fan replacement' : 'Continue 6-month PM interval',
          pending ? 'pending' : 'completed',
          now,
          now,
        ],
      );
    }
  }

  // ── 2. Ensure 50 SolarIQ Projects & 50 Reports for Demo User ───────────────
  const existingPrjRows = await db.query<{ id: string }>("SELECT id FROM projects WHERE id LIKE 'prj_demo_%'");
  const existingPrjIds = new Set(existingPrjRows.map((r) => r.id));
  const existingRepRows = await db.query<{ id: string }>("SELECT id FROM reports WHERE id LIKE 'rep_demo_%'");
  const existingRepIds = new Set(existingRepRows.map((r) => r.id));

  const techIds: PanelTechnologyId[] = ['rigid-topcon', 'mono-perc', 'flexible-cigs'];

  for (let i = 1; i <= 50; i++) {
    const prjId = `prj_demo_${String(i).padStart(3, '0')}`;
    const repId = `rep_demo_${String(i).padStart(3, '0')}`;
    if (existingPrjIds.has(prjId) && existingRepIds.has(repId)) continue;

    const loc = STATE_CITIES[(i - 1) % STATE_CITIES.length];
    const discom = DISCOM_TARIFFS[loc.stateKey] || DISCOM_TARIFFS['karnataka-bescom'];
    const panelTechId = techIds[(i - 1) % techIds.length];

    let moduleType: 'residential' | 'commercial' | 'satellite';
    let title: string;
    let customerName: string;
    let inputObj: Record<string, unknown>;
    let resultObj: Record<string, unknown>;
    let capacityKw = 0;
    let annualConsumption = 0;
    let annualGeneration = 0;
    let annualSavings = 0;
    let netInvestment = 0;
    let paybackYears = 0;
    let roiPct = 0;
    let commonReport: ReturnType<typeof buildUnifiedReportPayload>;

    if (i <= 30) {
      // 30 Residential Electricity Bill & Solar ROI Projects
      moduleType = 'residential';
      customerName = CUSTOMER_NAMES[(i - 1) % CUSTOMER_NAMES.length];
      const monthlyBillInr = 2100 + (i * 380);
      const monthlyUnitsKwh = Math.round(monthlyBillInr / discom.residentialAvgKwh);
      const usableRoofSqm = 32 + (i % 10) * 9;
      const input: ResidentialAnalysisInput = {
        customerName,
        email: `demo+res${i}@solariq.viryacleantech.com`,
        phone: `+91 98${String(10000000 + i * 314159).slice(0, 8)}`,
        discomKey: loc.stateKey,
        city: loc.city,
        propertyType: i % 2 === 0 ? 'independent-house' : 'villa',
        connectionType: monthlyBillInr > 5000 ? 'three-phase' : 'single-phase',
        monthlyBillInr,
        monthlyUnitsKwh,
        tariffPerKwh: discom.residentialAvgKwh,
        rooftopAreaSqm: Math.round(usableRoofSqm * 1.2),
        usableRooftopAreaSqm: usableRoofSqm,
        roofType: i % 3 === 0 ? 'metal-peb' : 'rcc',
        shadingCondition: 'minimal',
        panelTechId,
        isGridConnected: true,
        subsidyEligibilityConfirmed: true,
      };
      const res = calculateResidentialSolar(input);
      title = `${loc.city} Home Bill ${monthlyBillInr.toLocaleString('en-IN')} Solar ROI (#${i})`;
      inputObj = input as unknown as Record<string, unknown>;
      resultObj = res as unknown as Record<string, unknown>;
      capacityKw = res.recommendedSystemSizeKw;
      annualConsumption = res.annualConsumptionKwh;
      annualGeneration = res.annualGenerationYear1Kwh;
      annualSavings = res.year1NetSavingsInr;
      netInvestment = res.netInstallationCostInr;
      paybackYears = res.cashflowPaybackYears ?? res.simplePaybackYears;
      roiPct = res.simpleRoiPct;
      commonReport = buildUnifiedReportPayload({
        reportNumber: `SLQ-RES-2026-${String(i).padStart(3, '0')}`,
        moduleType: 'residential',
        title,
        customerName,
        locationLabel: `${loc.city}, ${discom.state}`,
        input: inputObj,
        result: res,
        createdAt: now,
      });
    } else if (i <= 42) {
      // 12 Commercial BOQ & Storage Projects
      moduleType = 'commercial';
      const idx = i - 31;
      customerName = COMMERCIAL_COMPANIES[idx % COMMERCIAL_COMPANIES.length];
      const monthlyKwh = 6500 + idx * 2400;
      const rooftopSqm = 450 + idx * 110;
      const input: CommercialAnalysisInput = {
        companyName: customerName,
        contactPerson: CUSTOMER_NAMES[idx % CUSTOMER_NAMES.length],
        email: `ops${idx + 1}@enterprise-demo.in`,
        discomKey: loc.stateKey,
        city: loc.city,
        industry: 'Manufacturing & Logistics',
        propertyType: 'Industrial Facility',
        facilityType: 'PEB Shed & Utility Campus',
        consumerCategory: 'commercial-ht',
        monthlyConsumptionKwh: monthlyKwh,
        peakDemandKva: Math.round(monthlyKwh / 180),
        tariffPerKwh: discom.commercialAvgKwh,
        boqItems: [
          {
            id: `boq_${i}_1`,
            itemName: 'Main HT Panel & HVAC Chiller Load',
            category: 'electrical_load',
            powerRatingKw: Math.round(monthlyKwh / 220),
            quantity: 1,
          },
        ],
        spaceMode: idx % 3 === 0 ? 'combined' : 'rooftop',
        rooftopTotalAreaSqm: Math.round(rooftopSqm * 1.25),
        rooftopUsableAreaSqm: rooftopSqm,
        rooftopType: 'metal-peb',
        rooftopShadingPct: 6,
        openSpaceTotalAreaSqm: idx % 3 === 0 ? 400 : 0,
        openSpaceUsableAreaSqm: idx % 3 === 0 ? 320 : 0,
        openSpaceShadingPct: 5,
        rooftopPanelTechId: panelTechId,
        openSpacePanelTechId: 'rigid-topcon',
        includeBatteryStorage: idx % 2 === 0,
        batteryEnergyKwh: idx % 2 === 0 ? 100 : 0,
        batteryPowerKw: idx % 2 === 0 ? 50 : 0,
        applyAcceleratedDepreciation: true,
      };
      const com = calculateCommercialSolar(input);
      title = `${customerName.split(' ').slice(0, 2).join(' ')} ${com.recommendedSystemSizeKw} kWp BOQ (#${i})`;
      inputObj = input as unknown as Record<string, unknown>;
      resultObj = com as unknown as Record<string, unknown>;
      capacityKw = com.recommendedSystemSizeKw;
      annualConsumption = com.annualConsumptionKwh;
      annualGeneration = com.annualGenerationYear1Kwh;
      annualSavings = com.year1NetSavingsInr;
      netInvestment = com.netInvestmentInr;
      paybackYears = com.cashflowPaybackYears ?? com.simplePaybackYears;
      roiPct = com.simpleRoiPct;
      commonReport = buildUnifiedReportPayload({
        reportNumber: `SLQ-COM-2026-${String(i).padStart(3, '0')}`,
        moduleType: 'commercial',
        title,
        customerName,
        locationLabel: `${loc.city}, ${discom.state}`,
        input: inputObj,
        result: com,
        createdAt: now,
      });
    } else {
      // 8 Satellite Rooftop & Open Space Projects
      moduleType = 'satellite';
      const idx = i - 43;
      customerName = `${loc.city} Solar Campus Cluster #${idx + 1}`;
      const roofArea = 380 + idx * 145;
      const input: SatelliteSuitabilityInput = {
        spaceMode: idx % 2 === 0 ? 'combined' : 'rooftop',
        panelTechId,
        tariffPerKwh: discom.commercialAvgKwh,
        polygons: [
          {
            id: `poly_${i}_a`,
            label: `${loc.city} Main Roof Building`,
            zoneType: 'rooftop',
            areaSqm: roofArea,
            perimeterM: Math.round(Math.sqrt(roofArea) * 4),
            source: 'osm_footprint',
            coordinates: [
              [loc.lat, loc.lng],
              [loc.lat + 0.0003, loc.lng],
              [loc.lat + 0.0003, loc.lng + 0.0003],
              [loc.lat, loc.lng + 0.0003],
            ],
          },
        ],
      };
      const sat = calculateSatelliteSolar(input);
      title = `Satellite Survey: ${customerName}`;
      inputObj = {
        ...input,
        siteName: customerName,
        latitude: loc.lat + idx * 0.004,
        longitude: loc.lng + idx * 0.004,
        discomKey: loc.stateKey,
      } as unknown as Record<string, unknown>;
      resultObj = sat as unknown as Record<string, unknown>;
      capacityKw = sat.estimatedCapacityKw;
      annualConsumption = 0;
      annualGeneration = sat.estimatedAnnualGenKwh;
      annualSavings = sat.estimatedAnnualSavingsInr;
      netInvestment = sat.estimatedCapexInr;
      paybackYears = sat.simplePaybackYears;
      roiPct = sat.estimatedCapexInr > 0 ? Number(((sat.estimatedAnnualSavingsInr / sat.estimatedCapexInr) * 100).toFixed(1)) : 0;
      commonReport = buildUnifiedReportPayload({
        reportNumber: `SLQ-SAT-2026-${String(i).padStart(3, '0')}`,
        moduleType: 'satellite',
        title,
        customerName,
        locationLabel: `${loc.city}, ${discom.state}`,
        input: inputObj,
        result: sat,
        createdAt: now,
      });
    }

    if (!existingPrjIds.has(prjId)) {
      await db.execute(
        `INSERT INTO projects (
           id, user_id, module_type, title, status, customer_name, location_label, state_key,
           system_capacity_kw, annual_consumption_kwh, annual_generation_kwh, annual_savings_inr,
           net_investment_inr, payback_years, roi_pct, input_json, result_json, created_at, updated_at
         ) VALUES ($1,'usr_demo_solariq',$2,$3,'completed',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          prjId,
          moduleType,
          title,
          customerName,
          `${loc.city}, ${discom.state}`,
          loc.stateKey,
          capacityKw,
          annualConsumption,
          annualGeneration,
          annualSavings,
          netInvestment,
          paybackYears,
          roiPct,
          JSON.stringify(inputObj),
          JSON.stringify(resultObj),
          now,
          now,
        ],
      );
    }

    if (!existingRepIds.has(repId)) {
      await db.execute(
        `INSERT INTO reports (
           id, project_id, user_id, report_number, module_type, title, customer_name, location_label, report_json, created_at
         ) VALUES ($1,$2,'usr_demo_solariq',$3,$4,$5,$6,$7,$8,$9)`,
        [
          repId,
          prjId,
          commonReport.reportNumber,
          moduleType,
          title,
          customerName,
          `${loc.city}, ${discom.state}`,
          JSON.stringify(commonReport),
          now,
        ],
      );
    }
  }
}
