import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  DISCOM_TARIFFS,
  calculateCommercialTaxShield,
  calculatePmSuryaGharSubsidy,
} from '../../../shared/solarEngine.js';

export const schemesRouter = Router();
schemesRouter.use(requireAuth);

schemesRouter.get('/', (_req, res) => {
  const states = Object.values(DISCOM_TARIFFS).map((d) => ({
    key: d.key,
    state: d.state,
    discom: d.discom,
    residentialAvgKwh: d.residentialAvgKwh,
    commercialAvgKwh: d.commercialAvgKwh,
    industrialAvgKwh: d.industrialAvgKwh,
    solarIrradianceHours: d.solarIrradianceHours,
    annualYieldPerKw: d.annualYieldPerKw,
    scheme: d.govtScheme,
  }));

  res.json({
    centralSchemes: [
      {
        id: 'pm-surya-ghar',
        name: 'PM Surya Ghar: Muft Bijli Yojana',
        sector: 'Residential Grid-Connected Rooftop Solar',
        subsidyStructure: '₹30,000 for 1 kW | ₹60,000 for 2 kW | ₹78,000 max DBT for 3 kW to 10 kW',
        officialUrl: 'https://pmsuryaghar.gov.in/',
        verifiedDate: '2026-11-05',
        eligibility: [
          'Indian residential electricity consumer with active grid connection',
          'Uses ALMM-approved DCR (Domestic Content Requirement) solar modules',
          'Applied via National Portal prior to commissioning and DISCOM net-meter inspection',
        ],
      },
      {
        id: 'section-32-ad',
        name: 'Section 32 — 40% Accelerated Depreciation (Income Tax Act)',
        sector: 'Commercial & Industrial Solar Capital Asset',
        subsidyStructure: '40% Year-1 asset depreciation write-off (~10.4% effective tax shield at 26% corporate tax rate)',
        officialUrl: 'https://www.incometax.gov.in/',
        verifiedDate: '2026-11-05',
        eligibility: [
          'Tax-paying commercial or industrial business owning the solar PV asset on its balance sheet',
          'System commissioned for >=180 days in fiscal year for full 40% Year-1 claim (20% if <180 days)',
        ],
      },
      {
        id: 'geoa-100kw',
        name: 'Green Energy Open Access (GEOA) — 100 kW Threshold',
        sector: 'Commercial & Industrial Open Access',
        subsidyStructure: 'Allows C&I facilities >=100 kW contract demand to procure off-site captive/group-captive solar power',
        officialUrl: 'https://mnre.gov.in/',
        verifiedDate: '2026-11-05',
        eligibility: ['Contracted demand >= 100 kW (single or aggregated connection per state SERC GEOA adoption)'],
      },
    ],
    states,
  });
});

schemesRouter.post('/check-eligibility', (req, res) => {
  const {
    discomKey = 'karnataka-bescom',
    category = 'residential',
    systemSizeKw = 3,
    isGridConnected = true,
    eligibilityConfirmed = true,
    grossCapexInr = 156000,
  } = req.body || {};

  const discom = DISCOM_TARIFFS[discomKey] || DISCOM_TARIFFS['karnataka-bescom'];
  if (category === 'residential') {
    const resSubsidy = calculatePmSuryaGharSubsidy({
      systemSizeKw: Number(systemSizeKw),
      stateTopUpInr: discom.govtScheme.stateTopUpSubsidyInr,
      isResidential: true,
      isGridConnected: Boolean(isGridConnected),
      eligibilityConfirmed: Boolean(eligibilityConfirmed),
    });
    res.json({ category, discom: discom.state, subsidy: resSubsidy, verifiedDate: discom.govtScheme.verifiedDate });
    return;
  }

  const taxShield = calculateCommercialTaxShield(Number(grossCapexInr), Boolean(eligibilityConfirmed));
  res.json({
    category,
    discom: discom.state,
    taxShieldInr: taxShield,
    verifiedDate: discom.govtScheme.verifiedDate,
  });
});
