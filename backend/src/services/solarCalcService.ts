import {
  DISCOM_TARIFFS,
  INDIA_GRID_EMISSION_FACTOR_KG_PER_KWH,
  SQFT_TO_SQM,
  TREES_PER_TONNE_CO2,
  calculatePmSuryaGharSubsidy,
  round2,
} from '../../../shared/solarEngine.js';
import type { CalculationInputs, CalculationResult } from '../types/chat.js';

const DEFAULT_PERFORMANCE_RATIO = 0.78;
const PANEL_WATTAGE_WP = 550; // Standard 550 Wp monocrystalline / TOPCon commercial & residential panel
const SQM_PER_PANEL_WITH_CLEARANCE = 2.6; // ~2.58 m² module footprint + walk/tilt spacing -> ~4.7 m² per kW (~9-10 m²/kWp total)
const PANEL_GROSS_AREA_SQM_PER_KW = 9.0; // Conservative shadow-free roof allowance (~97 sq ft/kW)

function resolveTurnkeyCostPerKwInr(capacityKw: number, category: 'residential' | 'commercial' | 'industrial'): number {
  if (category !== 'residential' || capacityKw > 15) {
    if (capacityKw >= 100) return 44000;
    if (capacityKw >= 25) return 48000;
    return 52000;
  }
  if (capacityKw <= 3) return 58000;
  if (capacityKw <= 6) return 54000;
  return 51000;
}

export function extractNumericInputsFromMessage(
  message: string,
  prev: CalculationInputs = {},
): { extracted: Partial<CalculationInputs>; hasNewInputs: boolean } {
  const lower = message.toLowerCase();
  const extracted: Partial<CalculationInputs> = {};
  let hasNewInputs = false;

  // Capacity in kW / kWp / MW
  const mwMatch = lower.match(/(\d+(?:,\d+)*(?:\.\d+)?)\s*mw(?:p)?\b/i);
  const kwMatch = lower.match(/(\d+(?:,\d+)*(?:\.\d+)?)\s*(?:kw|kwp)\b/i);
  if (mwMatch) {
    extracted.capacityKw = round2(Number(mwMatch[1].replace(/,/g, '')) * 1000);
    hasNewInputs = true;
  } else if (kwMatch) {
    extracted.capacityKw = round2(Number(kwMatch[1].replace(/,/g, '')));
    hasNewInputs = true;
  }

  // Tariff in ₹ / Rs / INR per unit/kWh
  const tariffMatch =
    lower.match(/(?:tariff|rate|price|electricity rate)\s*(?:is|of|=|:|at)?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)/i) ||
    lower.match(/(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)\s*(?:\/?\s*(?:unit|kwh)|per\s*(?:unit|kwh))/i) ||
    lower.match(/(\d+(?:\.\d+)?)\s*(?:rupees|rs\.?|inr)\s*(?:\/?\s*(?:unit|kwh)|per\s*(?:unit|kwh))/i);
  if (tariffMatch) {
    const val = Number(tariffMatch[1]);
    if (val > 0 && val <= 40) {
      extracted.tariffPerKwh = round2(val);
      hasNewInputs = true;
    }
  }

  // Monthly bill in Rs / ₹
  const billMatch =
    lower.match(/(?:monthly\s*bill|electricity\s*bill|bill)\s*(?:is|of|=|:)?\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]{2,6})/i) ||
    lower.match(/(?:₹|rs\.?|inr)\s*(\d[\d,]{2,6})\s*(?:\/mo|per\s*month|monthly\s*bill)/i);
  if (billMatch) {
    extracted.monthlyBillInr = Number(billMatch[1].replace(/,/g, ''));
    hasNewInputs = true;
  }

  // Rooftop area in sq ft / sq m / acres
  const sqftMatch = lower.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:sq\.?\s*ft|sqft|square\s*feet|sft)\b/i);
  const sqmMatch = lower.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:sq\.?\s*m|sqm|square\s*met(?:er|re)s?|m2|m²)\b/i);
  const acreMatch = lower.match(/(\d+(?:\.\d+)?)\s*acres?\b/i);
  if (sqftMatch) {
    extracted.rooftopAreaSqft = Number(sqftMatch[1].replace(/,/g, ''));
    extracted.rooftopAreaSqm = round2(extracted.rooftopAreaSqft * SQFT_TO_SQM);
    hasNewInputs = true;
  } else if (sqmMatch) {
    extracted.rooftopAreaSqm = Number(sqmMatch[1].replace(/,/g, ''));
    extracted.rooftopAreaSqft = round2(extracted.rooftopAreaSqm / SQFT_TO_SQM);
    hasNewInputs = true;
  } else if (acreMatch) {
    extracted.rooftopAreaSqm = round2(Number(acreMatch[1]) * 4046.86);
    extracted.rooftopAreaSqft = round2(extracted.rooftopAreaSqm / SQFT_TO_SQM);
    hasNewInputs = true;
  }

  // Usable percentage (e.g. "70% usable")
  const usablePctMatch = lower.match(/(\d{2,3})\s*%\s*(?:usable|free|available|shadow[-\s]?free)/i);
  if (usablePctMatch) {
    const pct = Number(usablePctMatch[1]);
    if (pct >= 10 && pct <= 100) {
      extracted.usableRatio = pct / 100;
      hasNewInputs = true;
    }
  }

  // Timeframe preference
  if (/\bmonthly\b/i.test(lower)) extracted.timeframePreference = 'monthly';
  else if (/\bdaily\b/i.test(lower)) extracted.timeframePreference = 'daily';
  else if (/\b(annual|yearly|per\s*year)\b/i.test(lower)) extracted.timeframePreference = 'annual';
  else if (prev.timeframePreference) extracted.timeframePreference = prev.timeframePreference;

  // Facility detection
  if (/\bcricket\s*stadium\b/i.test(lower)) extracted.facilityType = 'cricket stadium';
  else if (/\bfootball\s*stadium\b/i.test(lower)) extracted.facilityType = 'football stadium';
  else if (/\bstadium\b/i.test(lower)) extracted.facilityType = 'stadium';
  else if (/\bhospital\b/i.test(lower)) extracted.facilityType = 'hospital';
  else if (/\bschool|college|university|campus\b/i.test(lower)) extracted.facilityType = 'educational campus';
  else if (/\bshopping\s*mall|mall\b/i.test(lower)) extracted.facilityType = 'shopping mall';
  else if (/\bfactory|warehouse|industrial\b/i.test(lower)) extracted.facilityType = 'industrial facility';

  if (/\b(commercial|mall|hospital|school|stadium|factory|warehouse|office)\b/i.test(lower)) {
    extracted.category = 'commercial';
  } else if (/\b(residential|home|house|apartment|villa)\b/i.test(lower)) {
    extracted.category = 'residential';
  }

  return { extracted, hasNewInputs };
}

export function calculateSolarEstimate(
  rawInputs: CalculationInputs,
  stateDiscomKey = 'karnataka-bescom',
): CalculationResult {
  const discom = DISCOM_TARIFFS[stateDiscomKey] || DISCOM_TARIFFS['karnataka-bescom'];
  const peakSunHours = rawInputs.peakSunHours || discom.solarIrradianceHours || 5.2;
  const performanceRatio = rawInputs.performanceRatio || DEFAULT_PERFORMANCE_RATIO;
  const category = rawInputs.category || (rawInputs.capacityKw && rawInputs.capacityKw > 15 ? 'commercial' : 'residential');

  const usedDefaultTariff = !rawInputs.tariffPerKwh;
  const tariffPerKwh =
    rawInputs.tariffPerKwh ||
    (category === 'commercial' ? discom.commercialAvgKwh : discom.residentialAvgKwh);

  let capacityKw = rawInputs.capacityKw;
  let panelCountEstimate: number | undefined;
  let usableAreaSqm: number | undefined;

  if (!capacityKw && rawInputs.rooftopAreaSqm && rawInputs.rooftopAreaSqm > 0) {
    const usableFraction = rawInputs.usableRatio ?? 0.75;
    usableAreaSqm = round2(rawInputs.rooftopAreaSqm * usableFraction);
    panelCountEstimate = Math.max(1, Math.floor(usableAreaSqm / SQM_PER_PANEL_WITH_CLEARANCE));
    capacityKw = round2((panelCountEstimate * PANEL_WATTAGE_WP) / 1000);
  } else if (!capacityKw && rawInputs.monthlyBillInr && rawInputs.monthlyBillInr > 0) {
    const estMonthlyUnits = rawInputs.monthlyBillInr / tariffPerKwh;
    const monthlyKwhPerKw = (peakSunHours * performanceRatio * 365) / 12;
    capacityKw = Math.max(1, round2(estMonthlyUnits / monthlyKwhPerKw));
  }

  if (!capacityKw || capacityKw <= 0) {
    capacityKw = 5;
  }

  if (!panelCountEstimate) {
    panelCountEstimate = Math.ceil((capacityKw * 1000) / PANEL_WATTAGE_WP);
  }
  if (!usableAreaSqm) {
    usableAreaSqm = round2(capacityKw * PANEL_GROSS_AREA_SQM_PER_KW);
  }

  // Transparent step-by-step physics formulas requested:
  // Daily Generation = Installed Capacity × Peak Sun Hours × Performance Ratio
  const dailyGenerationKwh = round2(capacityKw * peakSunHours * performanceRatio);
  const annualGenerationKwh = Math.round(dailyGenerationKwh * 365);
  const monthlyGenerationKwh = Math.round(annualGenerationKwh / 12);

  const annualSavingsInr = Math.round(annualGenerationKwh * tariffPerKwh);
  const monthlySavingsInr = Math.round(monthlyGenerationKwh * tariffPerKwh);

  const costPerKw = resolveTurnkeyCostPerKwInr(capacityKw, category);
  const grossCostInr = Math.round(capacityKw * costPerKw);

  let subsidyInr = 0;
  if (category === 'residential' && capacityKw <= 15) {
    subsidyInr = calculatePmSuryaGharSubsidy({
      systemSizeKw: capacityKw,
      stateTopUpInr: discom.govtScheme.stateTopUpSubsidyInr,
      isResidential: true,
      isGridConnected: true,
      eligibilityConfirmed: true,
    }).totalSubsidyInr;
  }

  const netCostInr = Math.max(0, grossCostInr - subsidyInr);
  const paybackYears = annualSavingsInr > 0 ? round2(netCostInr / annualSavingsInr) : 0;
  const roiPct = netCostInr > 0 ? round2((annualSavingsInr / netCostInr) * 100) : 0;
  const co2TonnesPerYear = round2((annualGenerationKwh * INDIA_GRID_EMISSION_FACTOR_KG_PER_KWH) / 1000);
  const treesEquivalent = Math.round(co2TonnesPerYear * TREES_PER_TONNE_CO2);

  const assumptions = [
    `Peak Sun Hours (PSH): ${peakSunHours} hrs/day (${discom.state} baseline)`,
    `Performance Ratio (PR): ${Math.round(performanceRatio * 100)}% (accounting for temperature, wiring, and inverter losses)`,
    `Electricity Tariff: ₹${tariffPerKwh}/kWh ${usedDefaultTariff ? `(${discom.state} ${category} average; share your exact ₹/unit tariff to refine)` : '(user-supplied)'}`,
    `Module Assumption: ${PANEL_WATTAGE_WP} Wp high-efficiency mono/TOPCon panels (~${SQM_PER_PANEL_WITH_CLEARANCE} m²/panel including tilt & walkway spacing)`,
  ];

  return {
    capacityKw,
    tariffPerKwh,
    peakSunHours,
    performanceRatio,
    dailyGenerationKwh,
    monthlyGenerationKwh,
    annualGenerationKwh,
    monthlySavingsInr,
    annualSavingsInr,
    grossCostInr,
    subsidyInr,
    netCostInr,
    paybackYears,
    roiPct,
    co2TonnesPerYear,
    treesEquivalent,
    panelCountEstimate,
    usableAreaSqm,
    assumptions,
    usedDefaultTariff,
  };
}

export function formatCalculationResponse(
  inputs: CalculationInputs,
  result: CalculationResult,
  focus: 'daily' | 'monthly' | 'annual' | 'rooftop' | 'full' = 'full',
): string {
  const fmt = (n: number) => Math.round(n).toLocaleString('en-IN');

  if (focus === 'monthly') {
    return `**Estimated Monthly Solar Savings (${result.capacityKw} kW @ ₹${result.tariffPerKwh}/unit)**
- **Daily Generation:** ${result.capacityKw} kW × ${result.peakSunHours} PSH × ${result.performanceRatio} PR = **${result.dailyGenerationKwh} kWh/day**
- **Monthly Generation:** ~**${fmt(result.monthlyGenerationKwh)} kWh/month** (${fmt(result.annualGenerationKwh)} kWh/year)
- **Estimated Monthly Savings:** ${fmt(result.monthlyGenerationKwh)} kWh × ₹${result.tariffPerKwh}/kWh = **₹${fmt(result.monthlySavingsInr)}/month** (~**₹${fmt(result.annualSavingsInr)}/year**)
- **CO2 Offset:** ~${result.co2TonnesPerYear} tonnes/yr (${result.treesEquivalent} trees/yr)

_These values are transparent engineering estimates based on standard PV output formulas._`;
  }

  if (focus === 'rooftop' && inputs.rooftopAreaSqft) {
    return `**Estimated Rooftop Solar Potential (${fmt(inputs.rooftopAreaSqft)} sq.ft / ${result.usableAreaSqm ? Math.round((inputs.rooftopAreaSqm || 0)) : ''} m² total)** _(Estimate)_
- **Assumed Usable Shadow-Free Area (${Math.round((inputs.usableRatio ?? 0.75) * 100)}%):** ~**${result.usableAreaSqm} m²** (~${Math.round((result.usableAreaSqm || 0) * 10.764)} sq.ft)
- **Estimated Panel Quantity:** **~${result.panelCountEstimate} panels** (550 Wp modules @ ~${SQM_PER_PANEL_WITH_CLEARANCE} m²/panel including spacing)
- **Approximate Installed Capacity:** **~${result.capacityKw} kWp**
- **Estimated Generation:** ~**${fmt(result.monthlyGenerationKwh)} kWh/month** (**${fmt(result.annualGenerationKwh)} kWh/year**)
- **Estimated Savings (@ ₹${result.tariffPerKwh}/kWh):** **₹${fmt(result.monthlySavingsInr)}/month** (**₹${fmt(result.annualSavingsInr)}/year**)

If you share your exact shadow-free usable percentage or monthly tariff, I can tighten this estimate.`;
  }

  return `**Estimated Solar Generation & Financial Return (${result.capacityKw} kW System)** _(Estimate)_
- **Daily / Monthly / Annual Generation:** **${result.dailyGenerationKwh} kWh/day** • ~**${fmt(result.monthlyGenerationKwh)} kWh/mo** • **${fmt(result.annualGenerationKwh)} kWh/yr**
- **Estimated Bill Savings (@ ₹${result.tariffPerKwh}/unit):** **₹${fmt(result.monthlySavingsInr)}/month** (**₹${fmt(result.annualSavingsInr)}/year**)
- **Estimated Investment:** Gross ₹${fmt(result.grossCostInr)}${result.subsidyInr > 0 ? ` | PM Surya Ghar Subsidy ₹${fmt(result.subsidyInr)} | Net **₹${fmt(result.netCostInr)}**` : ''}
- **Payback / Annual ROI / CO2 Offset:** **~${result.paybackYears} years** • **${result.roiPct}% ROI** • **${result.co2TonnesPerYear} tCO2/yr**

**Assumptions Used:**
- Formula: \`Daily Generation = ${result.capacityKw} kW × ${result.peakSunHours} Peak Sun Hours × ${result.performanceRatio} PR\`
${result.usedDefaultTariff ? `- Using regional tariff of **₹${result.tariffPerKwh}/unit** — share your exact electricity tariff (e.g., *"My tariff is ₹8"*) to recalculate!` : `- Using your supplied tariff of **₹${result.tariffPerKwh}/unit**.`}`;
}

export function formatCalculationComparison(prev: CalculationResult, current: CalculationResult): string {
  const fmt = (n: number) => Math.round(n).toLocaleString('en-IN');
  const genDiff = Math.abs(current.annualGenerationKwh - prev.annualGenerationKwh);
  const saveDiffMonthly = Math.abs(current.monthlySavingsInr - prev.monthlySavingsInr);
  const saveDiffAnnual = Math.abs(current.annualSavingsInr - prev.annualSavingsInr);

  return `Comparing your **${prev.capacityKw} kW** vs **${current.capacityKw} kW** solar estimates (@ **₹${current.tariffPerKwh}/kWh**):

| Metric | ${prev.capacityKw} kW Option | ${current.capacityKw} kW Option |
|---|---|---|
| **Daily Generation** | ${prev.dailyGenerationKwh} kWh/day | ${current.dailyGenerationKwh} kWh/day |
| **Monthly Generation** | ${fmt(prev.monthlyGenerationKwh)} kWh/mo | ${fmt(current.monthlyGenerationKwh)} kWh/mo |
| **Annual Generation** | ${fmt(prev.annualGenerationKwh)} kWh/yr | ${fmt(current.annualGenerationKwh)} kWh/yr |
| **Monthly Savings** | ₹${fmt(prev.monthlySavingsInr)}/mo | ₹${fmt(current.monthlySavingsInr)}/mo |
| **Annual Savings** | ₹${fmt(prev.annualSavingsInr)}/yr | ₹${fmt(current.annualSavingsInr)}/yr |
| **Estimated Net Cost** | ₹${fmt(prev.netCostInr)} | ₹${fmt(current.netCostInr)} |
| **Payback Period** | ${prev.paybackYears} yrs (${prev.roiPct}% ROI) | ${current.paybackYears} yrs (${current.roiPct}% ROI) |
| **CO2 Offset** | ${prev.co2TonnesPerYear} tCO2/yr | ${current.co2TonnesPerYear} tCO2/yr |

**Difference:** Installing **${current.capacityKw} kW** generates **${fmt(genDiff)} kWh/yr** extra and saves **₹${fmt(saveDiffMonthly)}/month** (**₹${fmt(saveDiffAnnual)}/year**) more than **${prev.capacityKw} kW**.`;
}
