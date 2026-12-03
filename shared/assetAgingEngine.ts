/**
 * Solariq — Deterministic Equipment & Asset Aging Engine
 * Used by both SolarIQ Backend (reports/alerts) and SolarIQ Super Admin UI.
 * Never fabricates missing installation/commissioning/warranty dates.
 */

export type EquipmentType =
  | 'solar_panel'
  | 'inverter'
  | 'battery'
  | 'transformer'
  | 'electrical_equipment'
  | 'solar_installation';

export type AssetStatus = 'active' | 'inactive' | 'maintenance' | 'decommissioned';
export type ConditionStatus = 'excellent' | 'good' | 'fair' | 'poor' | 'critical' | 'unknown';
export type AgingSeverity = 'healthy' | 'monitor' | 'warning' | 'critical' | 'incomplete';
export type WarrantyStatus = 'active' | 'expiring_soon' | 'expired' | 'unknown';

export interface AgingCategoryRule {
  minYears: number;
  maxYears: number | null;
  label: string;
  severity: 'healthy' | 'monitor' | 'warning' | 'critical';
  action: string;
}

export interface AgingRuleConfig {
  id: string;
  equipmentType: EquipmentType;
  manufacturer: string;
  expectedLifespanYears: number;
  warningRemainingYears: number;
  criticalRemainingYears: number;
  maintenanceIntervalMonths: number;
  inspectionIntervalMonths: number;
  categories: AgingCategoryRule[];
}

export interface AssetAgingInput {
  id: string;
  equipmentType: EquipmentType;
  manufacturer?: string;
  installationDate?: string | null;
  commissioningDate?: string | null;
  warrantyExpiryDate?: string | null;
  expectedLifespanYears?: number | null;
  status: AssetStatus;
  conditionStatus: ConditionStatus;
}

export interface AssetAgingAnalysis {
  ageBasis: 'commissioning' | 'installation' | 'missing';
  referenceDateUsed: string | null;
  ageYears: number | null;
  ageMonthsTotal: number | null;
  ageDisplay: string;
  expectedLifespanYears: number;
  remainingUsefulLifeYears: number | null;
  lifecycleProgressPct: number | null;
  ageCategory: string;
  ageSeverity: AgingSeverity;
  warrantyStatus: WarrantyStatus;
  warrantyDaysRemaining: number | null;
  replacementPriority: 'none' | 'plan' | 'soon' | 'immediate' | 'incomplete_data';
  replacementRecommendation: string;
}

export const EQUIPMENT_TYPE_LABELS: Record<EquipmentType, string> = {
  solar_panel: 'Solar Panels / Modules',
  inverter: 'Inverters / PCS',
  battery: 'Battery Storage (BESS)',
  transformer: 'Transformers',
  electrical_equipment: 'Electrical & Switchgear (BOS)',
  solar_installation: 'Complete Solar Plant',
};

export const FALLBACK_AGING_CATEGORIES: AgingCategoryRule[] = [
  { minYears: 0, maxYears: 2, label: 'New', severity: 'healthy', action: 'Standard baseline monitoring' },
  { minYears: 2, maxYears: 5, label: 'Early Lifecycle', severity: 'healthy', action: 'Routine preventive schedule' },
  { minYears: 5, maxYears: 10, label: 'Mid Lifecycle', severity: 'monitor', action: 'Performance & thermal audit' },
  { minYears: 10, maxYears: 15, label: 'Advanced Lifecycle', severity: 'warning', action: 'Component refurbishment review' },
  { minYears: 15, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Evaluate replacement or repowering' },
];

export function selectAgingRule(
  equipmentType: EquipmentType,
  manufacturer: string | undefined,
  rules: AgingRuleConfig[],
): AgingRuleConfig | undefined {
  const mfgNorm = (manufacturer || '').trim().toLowerCase();
  if (mfgNorm) {
    const exact = rules.find(
      (r) => r.equipmentType === equipmentType && r.manufacturer.trim().toLowerCase() === mfgNorm,
    );
    if (exact) return exact;
  }
  return rules.find((r) => r.equipmentType === equipmentType && r.manufacturer.trim() === '');
}

function parseIsoDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function computeAssetAging(
  asset: AssetAgingInput,
  rule?: AgingRuleConfig,
  warrantyWarningDays = 90,
  now = new Date(),
): AssetAgingAnalysis {
  const defaultLifespanByType: Record<EquipmentType, number> = {
    solar_panel: 25,
    inverter: 10,
    battery: 8,
    transformer: 25,
    electrical_equipment: 15,
    solar_installation: 25,
  };

  const expectedLifespanYears =
    asset.expectedLifespanYears && asset.expectedLifespanYears > 0
      ? Number(asset.expectedLifespanYears)
      : rule?.expectedLifespanYears || defaultLifespanByType[asset.equipmentType] || 15;

  const warningRemaining = rule?.warningRemainingYears ?? Math.max(2, expectedLifespanYears * 0.2);
  const criticalRemaining = rule?.criticalRemainingYears ?? Math.max(1, expectedLifespanYears * 0.08);
  const categories = rule?.categories?.length ? rule.categories : FALLBACK_AGING_CATEGORIES;

  // Warranty evaluation
  const warrantyDate = parseIsoDate(asset.warrantyExpiryDate);
  let warrantyStatus: WarrantyStatus = 'unknown';
  let warrantyDaysRemaining: number | null = null;
  if (warrantyDate) {
    const diffDays = Math.ceil((warrantyDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    warrantyDaysRemaining = diffDays;
    if (diffDays < 0) warrantyStatus = 'expired';
    else if (diffDays <= warrantyWarningDays) warrantyStatus = 'expiring_soon';
    else warrantyStatus = 'active';
  }

  // Age evaluation (commissioning date preferred over installation date)
  const commDate = parseIsoDate(asset.commissioningDate);
  const instDate = parseIsoDate(asset.installationDate);
  const ageBasis: 'commissioning' | 'installation' | 'missing' = commDate
    ? 'commissioning'
    : instDate
      ? 'installation'
      : 'missing';
  const refDate = commDate || instDate;

  if (!refDate) {
    return {
      ageBasis: 'missing',
      referenceDateUsed: null,
      ageYears: null,
      ageMonthsTotal: null,
      ageDisplay: 'Unverified (Missing Date)',
      expectedLifespanYears,
      remainingUsefulLifeYears: null,
      lifecycleProgressPct: null,
      ageCategory: 'Unverified Date',
      ageSeverity: 'incomplete',
      warrantyStatus,
      warrantyDaysRemaining,
      replacementPriority: 'incomplete_data',
      replacementRecommendation:
        'Installation and commissioning dates are missing. Update asset metadata or verify commissioning certificate.',
    };
  }

  const msDiff = Math.max(0, now.getTime() - refDate.getTime());
  const ageYearsRaw = msDiff / (1000 * 60 * 60 * 24 * 365.25);
  const ageYears = Number(ageYearsRaw.toFixed(2));
  const ageMonthsTotal = Math.max(0, Math.floor(ageYearsRaw * 12));
  const wholeYears = Math.floor(ageMonthsTotal / 12);
  const remMonths = ageMonthsTotal % 12;
  const ageDisplay = `${wholeYears} yr${wholeYears === 1 ? '' : 's'} ${remMonths} mo${remMonths === 1 ? '' : 's'}`;

  const remainingUsefulLifeYears = Number(Math.max(0, expectedLifespanYears - ageYears).toFixed(2));
  const lifecycleProgressPct = Number(
    Math.min(100, Math.max(0, (ageYears / expectedLifespanYears) * 100)).toFixed(1),
  );

  const matchedCat =
    categories.find(
      (c) => ageYears >= c.minYears && (c.maxYears === null || ageYears < c.maxYears),
    ) || categories[categories.length - 1];

  let replacementPriority: AssetAgingAnalysis['replacementPriority'] = 'none';
  let replacementRecommendation = matchedCat?.action || 'Continue standard O&M inspection cycle.';

  if (
    asset.conditionStatus === 'critical' ||
    remainingUsefulLifeYears <= criticalRemaining ||
    ageYears >= expectedLifespanYears
  ) {
    replacementPriority = 'immediate';
    replacementRecommendation = `Immediate engineering replacement review recommended (${remainingUsefulLifeYears.toFixed(1)} yrs remaining of ${expectedLifespanYears}-yr design life).`;
  } else if (
    asset.conditionStatus === 'poor' ||
    remainingUsefulLifeYears <= warningRemaining
  ) {
    replacementPriority = 'soon';
    replacementRecommendation = `Plan procurement & swap within ${Math.max(0.5, remainingUsefulLifeYears).toFixed(1)} yrs; condition=${asset.conditionStatus}.`;
  } else if (lifecycleProgressPct >= 50) {
    replacementPriority = 'plan';
  }

  return {
    ageBasis,
    referenceDateUsed: refDate.toISOString().slice(0, 10),
    ageYears,
    ageMonthsTotal,
    ageDisplay,
    expectedLifespanYears,
    remainingUsefulLifeYears,
    lifecycleProgressPct,
    ageCategory: matchedCat?.label || 'Active',
    ageSeverity: matchedCat?.severity || 'healthy',
    warrantyStatus,
    warrantyDaysRemaining,
    replacementPriority,
    replacementRecommendation,
  };
}
