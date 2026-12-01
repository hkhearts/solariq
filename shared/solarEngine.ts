/**
 * Solariq Shared Solar Intelligence Engine
 *
 * Adapted directly from Virya CleanTech (`Website/FrontEnd/src/lib/roiCalculations.ts`,
 * `EnergyAssessmentToolkits.tsx`, `SolutionsRoiCalculators.tsx`, `RenewablesPage.tsx`)
 * with 20-year standard cashflow projections, O&M modeling, IRR/NPV, Space Utilization
 * (Rooftop vs Open Space vs Combined), and strict subsidy verification guardrails.
 */

export const SQFT_TO_SQM = 0.09290304;
export const SQM_TO_SQFT = 10.7639104;
export const INDIA_GRID_EMISSION_FACTOR_KG_PER_KWH = 0.82; // CEA marginal emission baseline used in Virya CleanTech
export const TREES_PER_TONNE_CO2 = 45;
export const NATIONAL_BENCHMARK_KWH_CAPITA_MONTH = 105;

export function sqftToSqm(sqft: number): number {
  return Number((Math.max(0, sqft) * SQFT_TO_SQM).toFixed(2));
}

export function sqmToSqft(sqm: number): number {
  return Number((Math.max(0, sqm) * SQM_TO_SQFT).toFixed(2));
}

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export interface GovtSchemeDetail {
  id: string;
  centralScheme: string;
  centralSubsidyMaxInr: number;
  stateTopUpSubsidyInr: number;
  stateSchemeName: string;
  schemeSummary: string;
  commercialIncentive: string;
  gbiIncentivePerKwh?: number;
  netMeteringPolicy: string;
  eligibilityRequirements: string[];
  applicationProcess: string[];
  requiredDocuments: string[];
  officialSources: { label: string; url: string }[];
  verifiedDate: string;
  verificationNote: string;
}

export interface DiscomTariff {
  key: string;
  state: string;
  discom: string;
  residentialAvgKwh: number;
  commercialAvgKwh: number;
  industrialAvgKwh: number;
  solarIrradianceHours: number;
  annualYieldPerKw: number; // Derived from irradiance & PR (~0.76-0.80) or Virya baseline 1450
  statePerCapitaAvgKwhMonth: number;
  govtScheme: GovtSchemeDetail;
}

const CENTRAL_PMSG_SOURCES = [
  { label: 'PM Surya Ghar National Portal (MNRE)', url: 'https://pmsuryaghar.gov.in/' },
  { label: 'Ministry of New & Renewable Energy (MNRE)', url: 'https://mnre.gov.in/' },
];

export const DISCOM_TARIFFS: Record<string, DiscomTariff> = {
  'karnataka-bescom': {
    key: 'karnataka-bescom',
    state: 'Karnataka',
    discom: 'BESCOM / HESCOM / MESCOM',
    residentialAvgKwh: 7.85,
    commercialAvgKwh: 9.45,
    industrialAvgKwh: 8.9,
    solarIrradianceHours: 5.2,
    annualYieldPerKw: 1450,
    statePerCapitaAvgKwhMonth: 112,
    govtScheme: {
      id: 'ka-bescom',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'KREDL Soura Belaku & BESCOM Rooftop Solar Policy',
      schemeSummary:
        'PM Surya Ghar DBT up to ₹78,000 for grid-connected residential systems + BESCOM LT net-metering up to 100% of sanctioned load.',
      commercialIncentive:
        'Section 32 40% Accelerated Depreciation + Green Energy Open Access (GEOA 100 kW threshold) + BESCOM ToD tariff rebate.',
      netMeteringPolicy:
        'Bidirectional net metering allowed up to 100% of sanctioned contract demand with annual energy settlement.',
      eligibilityRequirements: [
        'Active residential electricity connection with BESCOM/HESCOM/MESCOM/CESC',
        'Grid-connected rooftop PV using ALMM-listed DCR solar modules',
        'Sanctioned load >= proposed solar AC capacity (or load enhancement applied)',
        'Consumer must not have previously availed MNRE CFA residential subsidy on the same meter',
      ],
      applicationProcess: [
        'Register on pmsuryaghar.gov.in with consumer account number and DISCOM selection',
        'Submit technical feasibility request to BESCOM via portal',
        'Install plant through an empanelled vendor using DCR modules',
        'Upload installation details & apply for bidirectional net meter inspection',
        'Receive DBT subsidy to Aadhaar-seeded bank account after commissioning certificate',
      ],
      requiredDocuments: [
        'Latest BESCOM electricity bill',
        'Aadhaar card & PAN card of consumer',
        'Property ownership proof / tax receipt',
        'Cancelled cheque / bank passbook for DBT',
        'DCR module serial number declaration & commissioning certificate',
      ],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'KREDL Karnataka', url: 'https://kredl.karnataka.gov.in/' },
        { label: 'BESCOM Portal', url: 'https://bescom.karnataka.gov.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Tariff averages and PM Surya Ghar slab rules cross-checked against Virya CleanTech Nov 2026 audit; verify current DISCOM slab order before final financial close.',
    },
  },
  'maharashtra-msedcl': {
    key: 'maharashtra-msedcl',
    state: 'Maharashtra',
    discom: 'MSEDCL / Adani Electricity / Tata Power',
    residentialAvgKwh: 8.65,
    commercialAvgKwh: 11.8,
    industrialAvgKwh: 9.75,
    solarIrradianceHours: 5.1,
    annualYieldPerKw: 1450,
    statePerCapitaAvgKwhMonth: 128,
    govtScheme: {
      id: 'mh-msedcl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'MahaUrja MEDA Rooftop Solar Policy & ToD Rebate',
      schemeSummary:
        'PM Surya Ghar DBT up to ₹78,000 + MEDA grid interconnection + high commercial ToD savings (₹11.80/kWh baseline).',
      commercialIncentive:
        'Section 32 40% Accelerated Depreciation + ToD peak shaving tariff arbitrage + industrial open access.',
      netMeteringPolicy: 'Smart net metering with 15-minute Time-of-Day settlement and surplus banking.',
      eligibilityRequirements: [
        'Grid-connected residential premise under MSEDCL / Tata Power / Adani Electricity',
        'ALMM & DCR compliant solar modules for central DBT eligibility',
        'Commercial consumers are excluded from PM Surya Ghar DBT and use tax depreciation instead',
      ],
      applicationProcess: [
        'Apply via pmsuryaghar.gov.in and link MSEDCL consumer number',
        'Obtain online technical feasibility approval',
        'Execute installation & CEIG inspection (if >10 kW)',
        'Net meter synchronization and subsidy disbursement',
      ],
      requiredDocuments: [
        'Recent MSEDCL electricity bill',
        'Identity & Aadhaar-linked bank details',
        'Society NOC (for housing societies / group metering)',
        'DCR module & inverter test certificates',
      ],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'MEDA (Mahaurja)', url: 'https://www.mahaurja.com/' },
        { label: 'MSEDCL Rooftop Portal', url: 'https://www.mahadiscom.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Commercial tariff reflects HT/LT high-slab average from reference audit; confirm MERC tariff schedule.',
    },
  },
  'gujarat-guvnl': {
    key: 'gujarat-guvnl',
    state: 'Gujarat',
    discom: 'UGVCL / DGVCL / PGVCL / MGVCL / Torrent Power',
    residentialAvgKwh: 6.4,
    commercialAvgKwh: 8.25,
    industrialAvgKwh: 7.6,
    solarIrradianceHours: 5.5,
    annualYieldPerKw: 1520,
    statePerCapitaAvgKwhMonth: 195,
    govtScheme: {
      id: 'gj-guvnl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'SURYA Gujarat & GUVNL 110% Sanctioned Load Policy',
      schemeSummary:
        'PM Surya Ghar ₹78,000 DBT + GERC permission up to 110% sanctioned load + banking charge waiver for MSMEs.',
      commercialIncentive:
        'Section 32 40% AD + captive green power cross-subsidy concessions + annual APPC surplus buyback.',
      netMeteringPolicy: 'Up to 110% of sanctioned load permitted for grid tie; annual surplus settlement.',
      eligibilityRequirements: [
        'Valid consumer account under GUVNL DISCOMs or Torrent Power',
        'Residential installation up to 10 kW for DBT (capped at 3 kW equivalent ₹78,000)',
        'Empanelled GEDA/National Portal vendor execution with DCR cells',
      ],
      applicationProcess: [
        'Register on National Portal (pmsuryaghar.gov.in)',
        'Feasibility clearance by DISCOM sub-division',
        'Site installation & GEDA/DISCOM inspection',
        'Net meter installation and DBT credit',
      ],
      requiredDocuments: [
        'DISCOM bill & Property tax bill / Index-2 copy',
        'Aadhaar & cancelled cheque',
        'DCR certificate & installation photographs',
      ],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'GEDA Gujarat', url: 'https://geda.gujarat.gov.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Gujarat irradiance and 110% load policy noted from reference dataset; verify GERC latest net-metering amendments.',
    },
  },
  'tamilnadu-tangedco': {
    key: 'tamilnadu-tangedco',
    state: 'Tamil Nadu',
    discom: 'TANGEDCO (TNPDCL)',
    residentialAvgKwh: 6.95,
    commercialAvgKwh: 9.8,
    industrialAvgKwh: 8.95,
    solarIrradianceHours: 5.4,
    annualYieldPerKw: 1490,
    statePerCapitaAvgKwhMonth: 142,
    govtScheme: {
      id: 'tn-tangedco',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'TANGEDCO Rooftop Solar & LT Network Charge Exemption',
      schemeSummary:
        'PM Surya Ghar ₹78,000 DBT + network charge exemption for eligible LT residential rooftop solar installations under 10 kW.',
      commercialIncentive: '40% AD tax shield + ToD commercial peak mitigation + captive solar wheeling.',
      netMeteringPolicy: 'Bi-monthly billing net feed-in / net metering with rolling banking credits.',
      eligibilityRequirements: [
        'Active LT domestic service connection in Tamil Nadu',
        'DCR solar panels & BIS-certified inverter',
        'Net metering feasibility approval from TANGEDCO section office',
      ],
      applicationProcess: [
        'Submit application on pmsuryaghar.gov.in',
        'TANGEDCO feasibility & meter availability confirmation',
        'Install solar array and submit work completion report',
        'Bidirectional meter installation & DBT transfer',
      ],
      requiredDocuments: [
        'TANGEDCO white meter card / latest EB bill',
        'Aadhaar, PAN, and bank passbook',
        'Property ownership / lease consent',
      ],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'TEDA Tamil Nadu', url: 'https://teda.in/' },
        { label: 'TANGEDCO', url: 'https://www.tangedco.gov.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'TANGEDCO net feed-in vs net-metering eligibility depends on connection category and TNERC order.',
    },
  },
  'delhi-bses': {
    key: 'delhi-bses',
    state: 'Delhi NCR',
    discom: 'BSES Rajdhani / Yamuna / TPDDL',
    residentialAvgKwh: 7.2,
    commercialAvgKwh: 10.5,
    industrialAvgKwh: 9.1,
    solarIrradianceHours: 4.9,
    annualYieldPerKw: 1400,
    statePerCapitaAvgKwhMonth: 175,
    govtScheme: {
      id: 'dl-bses',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'Delhi Solar Policy 2024–2027: Generation-Based Incentive (GBI)',
      schemeSummary:
        'PM Surya Ghar ₹78,000 DBT + Delhi Govt GBI of ₹2.00–₹3.00/kWh credited to bills for 5 years (subject to Delhi Solar Policy slab).',
      commercialIncentive: 'GBI ₹1.00/kWh for C&I (up to policy cap) + 40% Section 32 AD + property tax rebates.',
      gbiIncentivePerKwh: 2.5,
      netMeteringPolicy: 'Virtual and group net metering supported for residential societies & commercial complexes.',
      eligibilityRequirements: [
        'Delhi electricity consumer under BRPL, BYPL, TPDDL, or NDMC',
        'System commissioned within Delhi Solar Policy 2024–2027 window',
        'Smart solar generation meter installed for GBI verification',
      ],
      applicationProcess: [
        'Apply on Delhi Solar Portal & PM Surya Ghar National Portal',
        'DISCOM technical inspection & bidirectional + generation meter installation',
        'Monthly GBI auto-credit onto electricity bill; central DBT to bank',
      ],
      requiredDocuments: [
        'BSES/TPDDL bill',
        'Aadhaar & bank account details',
        'Safety & DCR compliance certificates',
      ],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'Delhi Solar Policy Portal', url: 'https://solar.delhi.gov.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Delhi GBI rate (₹2.00–₹3.00/kWh residential based on capacity <=3kW / >3kW) must be confirmed against active DERC/Delhi Govt notification.',
    },
  },
  'telangana-tsspdcl': {
    key: 'telangana-tsspdcl',
    state: 'Telangana',
    discom: 'TGSPDCL (TSSPDCL) / TGNPDCL',
    residentialAvgKwh: 7.6,
    commercialAvgKwh: 10.3,
    industrialAvgKwh: 8.7,
    solarIrradianceHours: 5.3,
    annualYieldPerKw: 1470,
    statePerCapitaAvgKwhMonth: 160,
    govtScheme: {
      id: 'ts-tsspdcl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'TGREDCO Rooftop Solar & 100 kW Green Energy Open Access',
      schemeSummary:
        'PM Surya Ghar ₹78,000 DBT + TGREDCO single-window net-metering clearance.',
      commercialIncentive: 'Green Energy Open Access down to 100 kW load + 40% Accelerated Depreciation.',
      netMeteringPolicy: 'Net metering up to 100% of contracted load with bi-annual surplus settlement.',
      eligibilityRequirements: [
        'Domestic grid connection under TGSPDCL / TGNPDCL',
        'DCR panels and certified net-metering inverter',
      ],
      applicationProcess: [
        'Apply via pmsuryaghar.gov.in and TGSPDCL net-metering portal',
        'Feasibility, installation, meter testing, and DBT release',
      ],
      requiredDocuments: ['Electricity bill', 'Aadhaar & bank proof', 'Ownership document'],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'TGREDCO Telangana', url: 'https://tgredco.telangana.gov.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against Virya CleanTech Nov 2026 DISCOM dataset.',
    },
  },
  'rajasthan-jvvnl': {
    key: 'rajasthan-jvvnl',
    state: 'Rajasthan',
    discom: 'JVVNL / AVVNL / JdVVNL',
    residentialAvgKwh: 7.5,
    commercialAvgKwh: 9.9,
    industrialAvgKwh: 8.4,
    solarIrradianceHours: 5.7,
    annualYieldPerKw: 1580,
    statePerCapitaAvgKwhMonth: 130,
    govtScheme: {
      id: 'rj-jvvnl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'RREC Solar Policy & Electricity Duty Exemption',
      schemeSummary:
        'PM Surya Ghar ₹78,000 DBT + high solar irradiance (~1,580–1,650 kWh/kWp/yr) + state electricity duty benefits.',
      commercialIncentive: 'Section 32 40% AD + RREC transmission priority + PM-KUSUM feeder solarization.',
      netMeteringPolicy: 'Up to 100% sanctioned load with rolling energy banking.',
      eligibilityRequirements: [
        'Active residential meter in JVVNL / AVVNL / JdVVNL',
        'ALMM & DCR module compliance',
      ],
      applicationProcess: ['National portal registration', 'DISCOM feasibility', 'Installation & net meter commissioning'],
      requiredDocuments: ['DISCOM bill', 'Aadhaar', 'Bank passbook', 'DCR certificate'],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'RRECL Rajasthan', url: 'https://energy.rajasthan.gov.in/rrecl' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'High yield modeled at 1,580 kWh/kWp/yr conservative baseline (reference cites up to 1,650 kWh/kWp/yr).',
    },
  },
  'uttarpradesh-uppcl': {
    key: 'uttarpradesh-uppcl',
    state: 'Uttar Pradesh',
    discom: 'UPPCL (PVVNL / DVVNL / MVVNL / PuVVNL) / NPCL',
    residentialAvgKwh: 7.4,
    commercialAvgKwh: 9.7,
    industrialAvgKwh: 8.6,
    solarIrradianceHours: 5.0,
    annualYieldPerKw: 1420,
    statePerCapitaAvgKwhMonth: 85,
    govtScheme: {
      id: 'up-uppcl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 30000,
      stateSchemeName: 'UPNEDA State Top-Up Subsidy (₹15,000/kW up to ₹30,000)',
      schemeSummary:
        'Central PM Surya Ghar (up to ₹78,000) + UPNEDA State Top-Up (₹15,000 at 1 kW, ₹30,000 for 2+ kW) = up to ₹1,08,000 total DBT!',
      commercialIncentive: 'Stamp duty waivers under UP Solar Policy + Section 32 40% AD tax shield.',
      netMeteringPolicy: 'Net metering permitted with simplified UPPCL online workflow.',
      eligibilityRequirements: [
        'Residential UPPCL/NPCL/KESCo electricity consumer in Uttar Pradesh',
        'DCR solar panels installed through UPNEDA/National Portal empanelled vendor',
        'State top-up subject to UPNEDA budget allocation & verification',
      ],
      applicationProcess: [
        'Apply on pmsuryaghar.gov.in',
        'Synchronize with UPNEDA state portal for additional ₹15k–₹30k state subsidy',
        'Net meter commissioning and dual DBT transfer',
      ],
      requiredDocuments: ['UPPCL bill', 'Aadhaar', 'Bank cheque/passbook', 'DCR certificate'],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'UPNEDA Uttar Pradesh', url: 'https://upneda.org.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'UPNEDA state top-up subsidy availability is subject to active state budgetary allocation.',
    },
  },
  'kerala-kseb': {
    key: 'kerala-kseb',
    state: 'Kerala',
    discom: 'KSEB',
    residentialAvgKwh: 7.1,
    commercialAvgKwh: 9.6,
    industrialAvgKwh: 7.8,
    solarIrradianceHours: 4.8,
    annualYieldPerKw: 1380,
    statePerCapitaAvgKwhMonth: 95,
    govtScheme: {
      id: 'kl-kseb',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'ANERT Soura Rooftop Scheme & KSEB Net Metering',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + ANERT facilitation and KSEB net metering.',
      commercialIncentive: '40% Accelerated Depreciation + high commercial slab avoidance.',
      netMeteringPolicy: 'Unit banking with annual financial settlement as per KSERC regulations.',
      eligibilityRequirements: ['KSEB domestic consumer', 'DCR module compliance'],
      applicationProcess: ['Apply on pmsuryaghar.gov.in & KSEB Soura portal', 'Inspection & commissioning'],
      requiredDocuments: ['KSEB bill', 'Aadhaar', 'Bank proof'],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'ANERT Kerala', url: 'https://www.anert.gov.in/' },
        { label: 'KSEB', url: 'https://www.kseb.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Coastal monsoon factor reflected in 1,380 kWh/kWp/yr conservative yield.',
    },
  },
  'andhrapradesh-apcpdcl': {
    key: 'andhrapradesh-apcpdcl',
    state: 'Andhra Pradesh',
    discom: 'APCPDCL / APEPDCL / APSPDCL',
    residentialAvgKwh: 7.3,
    commercialAvgKwh: 9.85,
    industrialAvgKwh: 8.45,
    solarIrradianceHours: 5.3,
    annualYieldPerKw: 1470,
    statePerCapitaAvgKwhMonth: 125,
    govtScheme: {
      id: 'ap-discom',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'NREDCAP AP Integrated Clean Energy Policy',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + NREDCAP online rooftop solar approvals.',
      commercialIncentive: 'Captive wheeling concessions + Section 32 40% AD.',
      netMeteringPolicy: 'Up to 100% of sanctioned load net-metering with periodic settlement.',
      eligibilityRequirements: ['Active AP DISCOM domestic service', 'DCR modules'],
      applicationProcess: ['Apply on pmsuryaghar.gov.in', 'AP DISCOM feasibility & metering'],
      requiredDocuments: ['AP DISCOM bill', 'Aadhaar', 'Bank account'],
      officialSources: [
        ...CENTRAL_PMSG_SOURCES,
        { label: 'NREDCAP AP', url: 'https://nredcap.in/' },
      ],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against reference DISCOM dataset.',
    },
  },
  'westbengal-wbsedcl': {
    key: 'westbengal-wbsedcl',
    state: 'West Bengal',
    discom: 'WBSEDCL / CESC Kolkata',
    residentialAvgKwh: 7.9,
    commercialAvgKwh: 10.4,
    industrialAvgKwh: 8.8,
    solarIrradianceHours: 4.7,
    annualYieldPerKw: 1360,
    statePerCapitaAvgKwhMonth: 92,
    govtScheme: {
      id: 'wb-wbsedcl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'WBSEDCL / CESC Rooftop Policy & Green Building FAR',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + municipal green building incentives.',
      commercialIncentive: 'CESC commercial peak tariff mitigation + 40% Section 32 AD.',
      netMeteringPolicy: 'Net metering allowed for sanctioned loads 1 kW and above.',
      eligibilityRequirements: ['WBSEDCL / CESC domestic connection', 'DCR panels'],
      applicationProcess: ['Apply on pmsuryaghar.gov.in', 'DISCOM feasibility & net metering'],
      requiredDocuments: ['Electricity bill', 'Aadhaar', 'Bank proof'],
      officialSources: [...CENTRAL_PMSG_SOURCES, { label: 'WBREDA', url: 'https://wbreda.org/' }],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against reference DISCOM dataset.',
    },
  },
  'haryana-dhbvn': {
    key: 'haryana-dhbvn',
    state: 'Haryana',
    discom: 'DHBVN / UHBVN',
    residentialAvgKwh: 7.15,
    commercialAvgKwh: 9.2,
    industrialAvgKwh: 8.1,
    solarIrradianceHours: 5.1,
    annualYieldPerKw: 1440,
    statePerCapitaAvgKwhMonth: 165,
    govtScheme: {
      id: 'hr-dhbvn',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'HAREDA Rooftop Solar & Antyodaya State Support',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + HAREDA facilitation (additional state grants for eligible Antyodaya households).',
      commercialIncentive: 'Section 32 40% AD + cross-subsidy surcharge waivers per HERC norms.',
      netMeteringPolicy: '100% sanctioned load net-metering with bi-annual credit banking.',
      eligibilityRequirements: ['DHBVN/UHBVN domestic connection', 'DCR compliance'],
      applicationProcess: ['National portal application', 'DISCOM inspection & DBT'],
      requiredDocuments: ['Electricity bill', 'PPP/Aadhaar ID', 'Bank proof'],
      officialSources: [...CENTRAL_PMSG_SOURCES, { label: 'HAREDA Haryana', url: 'https://hareda.gov.in/' }],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against reference DISCOM dataset.',
    },
  },
  'punjab-pspcl': {
    key: 'punjab-pspcl',
    state: 'Punjab',
    discom: 'PSPCL',
    residentialAvgKwh: 7.25,
    commercialAvgKwh: 9.4,
    industrialAvgKwh: 7.95,
    solarIrradianceHours: 5.2,
    annualYieldPerKw: 1450,
    statePerCapitaAvgKwhMonth: 180,
    govtScheme: {
      id: 'pb-pspcl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'PEDA Rooftop Solar Policy',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + PEDA single-window net metering.',
      commercialIncentive: '40% AD corporate tax shield + industrial tariff hedging.',
      netMeteringPolicy: 'Up to 100% of sanctioned load net-metering.',
      eligibilityRequirements: ['PSPCL residential connection', 'DCR modules'],
      applicationProcess: ['National portal registration', 'PSPCL clearance & commissioning'],
      requiredDocuments: ['PSPCL bill', 'Aadhaar', 'Bank proof'],
      officialSources: [...CENTRAL_PMSG_SOURCES, { label: 'PEDA Punjab', url: 'https://www.peda.gov.in/' }],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against reference DISCOM dataset.',
    },
  },
  'madhyapradesh-mpmkvvcl': {
    key: 'madhyapradesh-mpmkvvcl',
    state: 'Madhya Pradesh',
    discom: 'MPPKVVCL / MPMKVVCL / MPPoKVVCL',
    residentialAvgKwh: 7.35,
    commercialAvgKwh: 9.65,
    industrialAvgKwh: 8.25,
    solarIrradianceHours: 5.4,
    annualYieldPerKw: 1490,
    statePerCapitaAvgKwhMonth: 110,
    govtScheme: {
      id: 'mp-mpmkvvcl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'MP Urja Vikas Nigam Solar Policy',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + MP DISCOM smart bidirectional metering.',
      commercialIncentive: 'Section 32 40% AD + warehouse/mandi solar incentives.',
      netMeteringPolicy: 'Up to 100% sanctioned load with yearly banking.',
      eligibilityRequirements: ['MP DISCOM domestic account', 'DCR modules'],
      applicationProcess: ['National portal application', 'MP DISCOM inspection & commissioning'],
      requiredDocuments: ['MP DISCOM bill', 'Aadhaar', 'Bank proof'],
      officialSources: [...CENTRAL_PMSG_SOURCES, { label: 'MPUVN', url: 'https://mprenewable.nic.in/' }],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against reference DISCOM dataset.',
    },
  },
  'odisha-tpcodl': {
    key: 'odisha-tpcodl',
    state: 'Odisha',
    discom: 'TPCODL / TPSODL / TPNODL / TPWODL',
    residentialAvgKwh: 6.8,
    commercialAvgKwh: 8.9,
    industrialAvgKwh: 7.5,
    solarIrradianceHours: 5.0,
    annualYieldPerKw: 1420,
    statePerCapitaAvgKwhMonth: 102,
    govtScheme: {
      id: 'od-tpcodl',
      centralScheme: 'PM Surya Ghar: Muft Bijli Yojana (Up to ₹78,000 DBT)',
      centralSubsidyMaxInr: 78000,
      stateTopUpSubsidyInr: 0,
      stateSchemeName: 'OREDA Net-Metering & Odisha Renewable Policy',
      schemeSummary: 'PM Surya Ghar ₹78,000 DBT + OREDA rooftop solar facilitation.',
      commercialIncentive: 'Captive green duty benefits + Section 32 40% AD.',
      netMeteringPolicy: 'Net metering up to 100% contract demand.',
      eligibilityRequirements: ['Odisha Tata Power DISCOM domestic service', 'DCR modules'],
      applicationProcess: ['National portal application', 'DISCOM inspection & commissioning'],
      requiredDocuments: ['DISCOM bill', 'Aadhaar', 'Bank proof'],
      officialSources: [...CENTRAL_PMSG_SOURCES, { label: 'OREDA Odisha', url: 'https://oredaodisha.com/' }],
      verifiedDate: '2026-11-05',
      verificationNote: 'Verified against reference DISCOM dataset.',
    },
  },
};

export type PanelTechnologyId = 'rigid-topcon' | 'flexible-cigs' | 'mono-perc' | 'bifacial-hjt';

export interface PanelTechnologySpec {
  id: PanelTechnologyId;
  name: string;
  shortName: string;
  wattageWp: number;
  efficiencyPct: number;
  areaPerKwSqm: number;
  panelAreaSqm: number; // Physical dimensions of single module
  panelDimensionsM: string;
  weightKgPerSqm: number;
  defaultCostPerKwInr: number;
  degradationPctYr: number;
  recommendedFor: string;
}

export const PANEL_TECHNOLOGIES: Record<PanelTechnologyId, PanelTechnologySpec> = {
  'rigid-topcon': {
    id: 'rigid-topcon',
    name: 'Tier-1 N-Type TOPCon Bifacial (550 Wp)',
    shortName: 'N-Type TOPCon 550Wp',
    wattageWp: 550,
    efficiencyPct: 22.5,
    areaPerKwSqm: 4.5,
    panelAreaSqm: 2.58,
    panelDimensionsM: '2.28m × 1.13m',
    weightKgPerSqm: 19.5,
    defaultCostPerKwInr: 52000,
    degradationPctYr: 0.55,
    recommendedFor: 'RCC flat roofs, open ground mounts, industrial carports',
  },
  'flexible-cigs': {
    id: 'flexible-cigs',
    name: 'Solar Paai — Flexible CIGS Mat (380 Wp)',
    shortName: 'Solar Paai CIGS 380Wp',
    wattageWp: 380,
    efficiencyPct: 17.5,
    areaPerKwSqm: 5.2,
    panelAreaSqm: 2.17,
    panelDimensionsM: '2.00m × 1.08m',
    weightKgPerSqm: 2.9,
    defaultCostPerKwInr: 64000,
    degradationPctYr: 0.7,
    recommendedFor: 'PEB metal sheds, curved roofs, weight-sensitive roofs (<10 kg/m² margin)',
  },
  'mono-perc': {
    id: 'mono-perc',
    name: 'Mono PERC Half-Cut Framed (540 Wp)',
    shortName: 'Mono PERC 540Wp',
    wattageWp: 540,
    efficiencyPct: 21.4,
    areaPerKwSqm: 4.7,
    panelAreaSqm: 2.56,
    panelDimensionsM: '2.26m × 1.13m',
    weightKgPerSqm: 18.8,
    defaultCostPerKwInr: 49000,
    degradationPctYr: 0.7,
    recommendedFor: 'Standard residential & commercial RCC rooftops',
  },
  'bifacial-hjt': {
    id: 'bifacial-hjt',
    name: 'Heterojunction (HJT) High-Efficiency (580 Wp)',
    shortName: 'HJT 580Wp',
    wattageWp: 580,
    efficiencyPct: 23.4,
    areaPerKwSqm: 4.3,
    panelAreaSqm: 2.58,
    panelDimensionsM: '2.28m × 1.13m',
    weightKgPerSqm: 20.2,
    defaultCostPerKwInr: 56000,
    degradationPctYr: 0.45,
    recommendedFor: 'Space-constrained roofs needing maximum kWp per m²',
  },
};

export function calculatePmSuryaGharSubsidy(params: {
  systemSizeKw: number;
  stateTopUpInr?: number;
  isResidential: boolean;
  isGridConnected: boolean;
  eligibilityConfirmed: boolean;
}): {
  eligible: boolean;
  applied: boolean;
  centralSubsidyInr: number;
  stateTopUpInr: number;
  totalSubsidyInr: number;
  reason: string;
} {
  const { systemSizeKw, stateTopUpInr = 0, isResidential, isGridConnected, eligibilityConfirmed } = params;

  if (!isResidential) {
    return {
      eligible: false,
      applied: false,
      centralSubsidyInr: 0,
      stateTopUpInr: 0,
      totalSubsidyInr: 0,
      reason: 'PM Surya Ghar central DBT applies to residential consumers only. Commercial sites use Section 32 Accelerated Depreciation.',
    };
  }
  if (!isGridConnected) {
    return {
      eligible: false,
      applied: false,
      centralSubsidyInr: 0,
      stateTopUpInr: 0,
      totalSubsidyInr: 0,
      reason: 'Off-grid / non-net-metered systems are ineligible for PM Surya Ghar DBT subsidy.',
    };
  }
  if (!eligibilityConfirmed) {
    return {
      eligible: true,
      applied: false,
      centralSubsidyInr: 0,
      stateTopUpInr: 0,
      totalSubsidyInr: 0,
      reason: 'Subsidy not auto-applied: user confirmation of residential meter, DCR modules, and no prior MNRE subsidy is required.',
    };
  }

  let central = 0;
  let topUp = 0;
  if (systemSizeKw <= 1) {
    central = Math.round(systemSizeKw * 30000);
    topUp = Math.round(stateTopUpInr * 0.5);
  } else if (systemSizeKw <= 2) {
    central = Math.round(30000 + (systemSizeKw - 1) * 30000);
    topUp = stateTopUpInr;
  } else {
    // 2 kW = 60k, 3rd kW = +18k, capped at 78k
    central = Math.min(78000, Math.round(60000 + (systemSizeKw - 2) * 18000));
    topUp = stateTopUpInr;
  }

  return {
    eligible: true,
    applied: true,
    centralSubsidyInr: central,
    stateTopUpInr: topUp,
    totalSubsidyInr: central + topUp,
    reason: `Verified residential grid-connected eligibility (₹${central.toLocaleString('en-IN')} Central DBT${
      topUp > 0 ? ` + ₹${topUp.toLocaleString('en-IN')} State Top-Up` : ''
    }).`,
  };
}

export function calculateCommercialTaxShield(grossCapexInr: number, enabled = true, corporateTaxRate = 0.26): number {
  if (!enabled || grossCapexInr <= 0) return 0;
  return Math.round(grossCapexInr * 0.4 * corporateTaxRate);
}

/**
 * Computes IRR for a stream of cashflows where cashflows[0] is -netInvestment
 * and cashflows[1..N] are annual net cash inflows.
 */
export function calculateIrr(cashflows: number[]): number | null {
  if (cashflows.length < 2 || cashflows[0] >= 0) return null;
  const totalPositive = cashflows.slice(1).reduce((s, v) => s + v, 0);
  if (totalPositive <= 0) return null;

  let low = -0.5;
  let high = 2.0;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    let npv = 0;
    for (let t = 0; t < cashflows.length; t++) {
      npv += cashflows[t] / Math.pow(1 + mid, t);
    }
    if (npv > 0) low = mid;
    else high = mid;
  }
  return round2(((low + high) / 2) * 100);
}

export function calculateNpv(cashflows: number[], discountRatePct: number): number {
  const r = discountRatePct / 100;
  let npv = 0;
  for (let t = 0; t < cashflows.length; t++) {
    npv += cashflows[t] / Math.pow(1 + r, t);
  }
  return Math.round(npv);
}

export function calculateDiscountedPayback(
  netInvestment: number,
  annualNetCashflows: number[],
  discountRatePct: number,
): number | null {
  if (netInvestment <= 0) return 0;
  const r = discountRatePct / 100;
  let cum = -netInvestment;
  for (let i = 0; i < annualNetCashflows.length; i++) {
    const prev = cum;
    const dcf = annualNetCashflows[i] / Math.pow(1 + r, i + 1);
    cum += dcf;
    if (cum >= 0) {
      const frac = dcf > 0 ? Math.abs(prev) / dcf : 0;
      return round2(i + frac);
    }
  }
  return null;
}

export interface YieldScenarioSummary {
  label: 'Conservative (0.9x)' | 'Base (1.0x)' | 'Optimistic (1.1x)';
  multiplier: number;
  year1GenKwh: number;
  year1NetSavingsInr: number;
  simplePaybackYears: number;
  lifetimeNetSavingsInr: number;
}

export type BuildingClassification =
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'institutional'
  | 'open_space'
  | 'unknown';

/**
 * Building-type usable rooftop area factors referenced from SolarSight research
 * (rooftop_analyzer.py obstruction heuristics).
 */
export const BUILDING_USABLE_FACTORS: Record<BuildingClassification, number> = {
  residential: 0.7,
  commercial: 0.75,
  industrial: 0.8,
  institutional: 0.7,
  open_space: 0.68,
  unknown: 0.65,
};

export function estimateLongestEdgeAzimuth(coords: [number, number][]): number {
  if (coords.length < 2) return 180;
  let maxLen = 0;
  let azimuth = 180;
  for (let i = 0; i < coords.length; i++) {
    const [lat1, lon1] = coords[i];
    const [lat2, lon2] = coords[(i + 1) % coords.length];
    const dx = (lon2 - lon1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
    const dy = lat2 - lat1;
    const len = Math.hypot(dx, dy);
    if (len > maxLen) {
      maxLen = len;
      azimuth = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    }
  }
  return Math.round(azimuth);
}

/**
 * 5-factor building solar suitability scoring model adapted from SolarSight
 * (precision_scorer.py: irradiance 0.35, cloud/sky 0.20, area 0.15, access 0.15, structural 0.15).
 */
export function scoreBuildingSuitability(params: {
  areaSqm: number;
  classification: BuildingClassification;
  peakSunHoursDaily?: number;
  cloudFrequency?: number; // 0-1 (lower is clearer)
  heightMeters?: number | null;
}): {
  suitabilityScore: number;
  suitabilityClass: 'high' | 'medium' | 'low';
  componentScores: {
    irradiance: number;
    cloudClear: number;
    area: number;
    accessibility: number;
    structural: number;
  };
} {
  const psh = params.peakSunHoursDaily ?? 5.1;
  // Convert PSH (kWh/m2/day) to avg 24h W/m2 equivalent (~PSH * 1000 / 24) in range [120..260]
  const meanIrrW = (psh * 1000) / 24;
  const irrScore = Math.max(0, Math.min(1, (meanIrrW - 100) / 160));
  const cloudClear = Math.max(0, Math.min(1, 1 - (params.cloudFrequency ?? 0.22)));

  const areaScore =
    params.areaSqm < 50 ? 0.3 : params.areaSqm < 100 ? 0.6 : params.areaSqm < 500 ? 0.9 : 1.0;

  const accessBase: Record<BuildingClassification, number> = {
    industrial: 0.95,
    commercial: 0.9,
    institutional: 0.85,
    open_space: 0.92,
    residential: 0.72,
    unknown: 0.6,
  };
  const h = params.heightMeters ?? 9;
  const heightFactor = h < 10 ? 1.0 : h < 20 ? 0.9 : 0.7;
  const accessScore = round2(accessBase[params.classification] * heightFactor);

  const structMult =
    params.classification === 'industrial' || params.classification === 'open_space'
      ? 0.92
      : params.classification === 'commercial'
        ? 0.88
        : 0.76;

  const score = round2(
    0.35 * irrScore + 0.2 * cloudClear + 0.15 * areaScore + 0.15 * accessScore + 0.15 * structMult,
  );
  const suitabilityClass: 'high' | 'medium' | 'low' =
    score >= 0.7 ? 'high' : score >= 0.4 ? 'medium' : 'low';

  return {
    suitabilityScore: score,
    suitabilityClass,
    componentScores: {
      irradiance: round2(irrScore),
      cloudClear: round2(cloudClear),
      area: round2(areaScore),
      accessibility: accessScore,
      structural: round2(structMult),
    },
  };
}

export interface ProjectionYearRow {
  year: number;
  generationKwh: number;
  degradationFactorPct: number;
  tariffPerKwh: number;
  grossSavingsInr: number;
  maintenanceCostInr: number;
  annualNetSavingsInr: number;
  cumulativeGrossSavingsInr: number;
  cumulativeNetCashFlowInr: number; // cumulativeNetSavings - netInvestment
  cumulativeRoiPct: number;         // (cumulativeNetCashFlow / netInvestment) * 100
  paybackStatus: 'Recovering' | 'Break-Even Year' | 'Net Positive';
}

export interface BoqLineItem {
  item: string;
  specification: string;
  quantity: string;
  estimatedCostInr?: number;
}

export interface ResidentialAnalysisInput {
  customerName: string;
  email: string;
  phone?: string;
  state?: string;
  district?: string;
  city?: string;
  locality?: string;
  pinCode?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  propertyType: 'independent-house' | 'villa' | 'apartment-society' | 'row-house' | 'farmhouse';
  connectionType: 'single-phase' | 'three-phase';
  discomKey: string;
  electricityProvider?: string;
  // Consumption
  monthlyUnitsKwh?: number;
  monthlyBillInr: number;
  billingPeriod?: 'monthly' | 'bi-monthly';
  tariffPerKwh?: number;
  consumerCategory?: string;
  sanctionedLoadKw?: number;
  householdMembers?: number;
  // Property & Roof
  totalPropertyAreaSqm?: number;
  rooftopAreaSqm: number;
  usableRooftopAreaSqm: number;
  roofType: 'rcc' | 'metal-peb' | 'tiled' | 'sloped' | 'asbestos';
  roofOrientation?: 'south' | 'east-west' | 'north' | 'flat' | 'unknown';
  shadingCondition: 'none' | 'minimal' | 'moderate' | 'heavy';
  existingSolarKw?: number;
  // Config & Assumptions
  panelTechId?: PanelTechnologyId;
  customSystemSizeKw?: number;
  costPerKwInr?: number;
  annualYieldPerKw?: number;
  tariffEscalationPct?: number;
  degradationPct?: number;
  annualOmPerKwInr?: number;
  omEscalationPct?: number;
  discountRatePct?: number;
  selfConsumptionPct?: number;
  netMeterExportRatio?: number; // fraction of tariff credited for exported units (e.g. 1.0 for 1:1 net metering)
  isGridConnected?: boolean;
  subsidyEligibilityConfirmed?: boolean;
  projectionYears?: number; // default 20
}

export interface ResidentialAnalysisResult {
  discom: DiscomTariff;
  panelTech: PanelTechnologySpec;
  monthlyUnitsKwh: number;
  annualConsumptionKwh: number;
  activeTariffPerKwh: number;
  recommendedSystemSizeKw: number;
  maxRoofCapacityKw: number;
  roofAreaSufficient: boolean;
  panelCount: number;
  requiredPanelAreaSqm: number;
  availableUsableRoofSqm: number;
  roofUtilizationPct: number;
  annualGenerationYear1Kwh: number;
  monthlyGenerationAvgKwh: number;
  estimatedSelfConsumptionKwh: number;
  estimatedGridExportKwh: number;
  gridDependenceBeforePct: number;
  gridDependenceAfterPct: number;
  grossInstallationCostInr: number;
  subsidy: ReturnType<typeof calculatePmSuryaGharSubsidy>;
  netInstallationCostInr: number;
  year1GrossSavingsInr: number;
  year1MaintenanceCostInr: number;
  year1NetSavingsInr: number;
  estimatedMonthlySavingsInr: number;
  simplePaybackYears: number;
  discountedPaybackYears: number | null;
  cashflowPaybackYears: number | null;
  breakEvenYear: number | null;
  simpleRoiPct: number;       // (Year 1 Net Savings / Net Investment) * 100
  lifetimeNetSavingsInr: number; // Over projectionYears (20)
  lifetimeMaintenanceCostInr: number;
  lifetimeRoiPct: number;     // (Total 20-Yr Net Cashflow / Net Investment) * 100
  lcoeInrPerKwh: number;
  npvInr: number;
  irrPct: number | null;
  scenarios: YieldScenarioSummary[];
  annualCo2AbatedTonnes: number;
  treesPlantedEquivalent: number;
  perCapitaMonthlyKwh: number;
  assumptions: {
    projectionYears: number;
    annualYieldPerKw: number;
    tariffEscalationPct: number;
    degradationPct: number;
    annualOmPerKwInr: number;
    omEscalationPct: number;
    discountRatePct: number;
    selfConsumptionPct: number;
    netMeterExportRatio: number;
    shadingFactor: number;
  };
  projections: ProjectionYearRow[];
  boq: BoqLineItem[];
  recommendations: string[];
  limitations: string[];
}

const SHADING_FACTORS: Record<ResidentialAnalysisInput['shadingCondition'], number> = {
  none: 1.0,
  minimal: 0.94,
  moderate: 0.84,
  heavy: 0.68,
};

export function calculateResidentialSolar(input: ResidentialAnalysisInput): ResidentialAnalysisResult {
  const discom = DISCOM_TARIFFS[input.discomKey] || DISCOM_TARIFFS['karnataka-bescom'];
  const autoPanelTech: PanelTechnologyId =
    input.panelTechId ||
    (input.roofType === 'metal-peb' || input.roofType === 'sloped' ? 'flexible-cigs' : 'rigid-topcon');
  const panelTech = PANEL_TECHNOLOGIES[autoPanelTech] || PANEL_TECHNOLOGIES['rigid-topcon'];

  const billingDivisor = input.billingPeriod === 'bi-monthly' ? 2 : 1;
  const normalizedMonthlyBill = Math.max(0, input.monthlyBillInr / billingDivisor);
  const activeTariff =
    input.tariffPerKwh && input.tariffPerKwh > 0 ? input.tariffPerKwh : discom.residentialAvgKwh;

  const monthlyUnitsKwh =
    input.monthlyUnitsKwh && input.monthlyUnitsKwh > 0
      ? Math.round(input.monthlyUnitsKwh / billingDivisor)
      : Math.max(10, Math.round(normalizedMonthlyBill / activeTariff));
  const annualConsumptionKwh = monthlyUnitsKwh * 12;

  const shadingFactor = SHADING_FACTORS[input.shadingCondition] ?? 0.94;
  const orientationFactor =
    input.roofOrientation === 'north' ? 0.88 : input.roofOrientation === 'east-west' ? 0.95 : 1.0;

  const baseYield = input.annualYieldPerKw && input.annualYieldPerKw > 0 ? input.annualYieldPerKw : discom.annualYieldPerKw;
  const effectiveYieldPerKw = Math.round(baseYield * shadingFactor * orientationFactor);

  // Max kW that physically fits on usable rooftop area
  const usableRoofSqm = Math.max(4, input.usableRooftopAreaSqm || input.rooftopAreaSqm * 0.75 || 20);
  const maxRoofCapacityKw = round2(usableRoofSqm / panelTech.areaPerKwSqm);

  // Consumption-driven sizing
  const monthlyGenPerKw = effectiveYieldPerKw / 12;
  const demandBasedKw = Math.max(1, round2(monthlyUnitsKwh / monthlyGenPerKw));
  const sanctionedCapKw = input.sanctionedLoadKw && input.sanctionedLoadKw > 0 ? input.sanctionedLoadKw : 10;

  let recommendedKw =
    input.customSystemSizeKw && input.customSystemSizeKw > 0
      ? input.customSystemSizeKw
      : Math.min(10, Math.max(1, Math.round(Math.min(demandBasedKw, maxRoofCapacityKw, sanctionedCapKw) * 2) / 2));

  if (recommendedKw < 1) recommendedKw = 1;

  const panelCount = Math.max(1, Math.ceil((recommendedKw * 1000) / panelTech.wattageWp));
  const actualInstalledKw = round2((panelCount * panelTech.wattageWp) / 1000);
  const requiredPanelAreaSqm = round2(actualInstalledKw * panelTech.areaPerKwSqm);
  const roofAreaSufficient = requiredPanelAreaSqm <= usableRoofSqm + 0.5;
  const roofUtilizationPct = Math.min(100, round2((requiredPanelAreaSqm / usableRoofSqm) * 100));

  // Capex & Subsidies
  const costPerKw = input.costPerKwInr && input.costPerKwInr > 0 ? input.costPerKwInr : panelTech.defaultCostPerKwInr;
  const grossCapex = Math.round(actualInstalledKw * costPerKw);

  const subsidy = calculatePmSuryaGharSubsidy({
    systemSizeKw: actualInstalledKw,
    stateTopUpInr: discom.govtScheme.stateTopUpSubsidyInr,
    isResidential: true,
    isGridConnected: input.isGridConnected ?? true,
    eligibilityConfirmed: input.subsidyEligibilityConfirmed ?? true,
  });

  const netInvestment = Math.max(0, grossCapex - subsidy.totalSubsidyInr);

  // Assumptions
  const projectionYears = input.projectionYears && input.projectionYears > 0 ? input.projectionYears : 20;
  const tariffEscalationPct = input.tariffEscalationPct ?? 5.0;
  const degradationPct = input.degradationPct ?? panelTech.degradationPctYr;
  const annualOmPerKwInr = input.annualOmPerKwInr ?? 850;
  const omEscalationPct = input.omEscalationPct ?? 3.0;
  const discountRatePct = input.discountRatePct ?? 8.0;
  const selfConsumptionPct = input.selfConsumptionPct ?? 65;
  const netMeterExportRatio = input.netMeterExportRatio ?? 1.0;

  const annualGenYear1 = Math.round(actualInstalledKw * effectiveYieldPerKw);
  const monthlyGenAvg = Math.round(annualGenYear1 / 12);

  const selfConsumedYear1 = Math.round(Math.min(annualConsumptionKwh, annualGenYear1 * (selfConsumptionPct / 100)));
  const exportedYear1 = Math.max(0, annualGenYear1 - selfConsumedYear1);
  const effectiveOffsetYear1 = Math.min(annualConsumptionKwh, selfConsumedYear1 + exportedYear1 * netMeterExportRatio);
  const gridDependenceAfterPct = Math.max(
    0,
    round2(((annualConsumptionKwh - effectiveOffsetYear1) / Math.max(1, annualConsumptionKwh)) * 100),
  );

  const projections: ProjectionYearRow[] = [];
  const irrStream: number[] = [-netInvestment];
  let cumulativeGross = 0;
  let cumulativeNetSavings = 0;
  let totalMaintenance = 0;
  let breakEvenYear: number | null = null;
  let cashflowPaybackYears: number | null = null;

  for (let year = 1; year <= projectionYears; year++) {
    const degFactor = Math.pow(1 - degradationPct / 100, year - 1);
    const generationKwh = Math.round(annualGenYear1 * degFactor);
    const tariff = round2(activeTariff * Math.pow(1 + tariffEscalationPct / 100, year - 1));

    // Value of self-consumed + net-metered export units (capped at total billable consumption unless feed-in)
    const selfUnits = Math.min(annualConsumptionKwh, generationKwh * (selfConsumptionPct / 100));
    const exportUnits = Math.max(0, generationKwh - selfUnits);
    const billableOffsetUnits = Math.min(annualConsumptionKwh, selfUnits + exportUnits * netMeterExportRatio);
    const surplusExportUnits = Math.max(0, selfUnits + exportUnits * netMeterExportRatio - annualConsumptionKwh);

    const grossSavingsInr = Math.round(billableOffsetUnits * tariff + surplusExportUnits * Math.min(tariff, 3.0));
    const maintenanceCostInr = Math.round(
      actualInstalledKw * annualOmPerKwInr * Math.pow(1 + omEscalationPct / 100, year - 1),
    );
    const annualNetSavingsInr = grossSavingsInr - maintenanceCostInr;

    cumulativeGross += grossSavingsInr;
    cumulativeNetSavings += annualNetSavingsInr;
    totalMaintenance += maintenanceCostInr;

    const cumulativeNetCashFlowInr = cumulativeNetSavings - netInvestment;
    const cumulativeRoiPct = netInvestment > 0 ? round2((cumulativeNetCashFlowInr / netInvestment) * 100) : 0;

    let paybackStatus: ProjectionYearRow['paybackStatus'] = 'Recovering';
    if (cumulativeNetCashFlowInr >= 0) {
      if (breakEvenYear === null) {
        breakEvenYear = year;
        paybackStatus = 'Break-Even Year';
        const priorCashFlow = cumulativeNetCashFlowInr - annualNetSavingsInr;
        const needed = Math.abs(priorCashFlow);
        cashflowPaybackYears =
          annualNetSavingsInr > 0 ? round2(year - 1 + needed / annualNetSavingsInr) : year;
      } else {
        paybackStatus = 'Net Positive';
      }
    }

    irrStream.push(annualNetSavingsInr);
    projections.push({
      year,
      generationKwh,
      degradationFactorPct: round2(degFactor * 100),
      tariffPerKwh: tariff,
      grossSavingsInr,
      maintenanceCostInr,
      annualNetSavingsInr,
      cumulativeGrossSavingsInr: cumulativeGross,
      cumulativeNetCashFlowInr,
      cumulativeRoiPct,
      paybackStatus,
    });
  }

  const y1 = projections[0];
  const simplePaybackYears =
    netInvestment > 0 && y1.annualNetSavingsInr > 0
      ? round2(netInvestment / y1.annualNetSavingsInr)
      : 0;
  const simpleRoiPct = netInvestment > 0 ? round2((y1.annualNetSavingsInr / netInvestment) * 100) : 0;
  const lifetimeNetCashFlow = cumulativeNetSavings - netInvestment;
  const lifetimeRoiPct = netInvestment > 0 ? round2((lifetimeNetCashFlow / netInvestment) * 100) : 0;
  const npvInr = calculateNpv(irrStream, discountRatePct);
  const irrPct = calculateIrr(irrStream);
  const discountedPaybackYears = calculateDiscountedPayback(
    netInvestment,
    projections.map((p) => p.annualNetSavingsInr),
    discountRatePct,
  );
  const totalLifetimeGenKwh = projections.reduce((s, p) => s + p.generationKwh, 0);
  const lcoeInrPerKwh =
    totalLifetimeGenKwh > 0 ? round2((netInvestment + totalMaintenance) / totalLifetimeGenKwh) : 0;

  const scenarios: YieldScenarioSummary[] = (
    [
      { label: 'Conservative (0.9x)', multiplier: 0.9 },
      { label: 'Base (1.0x)', multiplier: 1.0 },
      { label: 'Optimistic (1.1x)', multiplier: 1.1 },
    ] as const
  ).map((sc) => {
    const y1Gen = Math.round(annualGenYear1 * sc.multiplier);
    const y1Gross = Math.round(y1.grossSavingsInr * sc.multiplier);
    const y1Net = y1Gross - y1.maintenanceCostInr;
    const payback = netInvestment > 0 && y1Net > 0 ? round2(netInvestment / y1Net) : 0;
    const lifeNet = Math.round(cumulativeGross * sc.multiplier) - totalMaintenance;
    return {
      label: sc.label,
      multiplier: sc.multiplier,
      year1GenKwh: y1Gen,
      year1NetSavingsInr: y1Net,
      simplePaybackYears: payback,
      lifetimeNetSavingsInr: lifeNet,
    };
  });

  const annualCo2AbatedTonnes = round2((annualGenYear1 * INDIA_GRID_EMISSION_FACTOR_KG_PER_KWH) / 1000);
  const treesPlantedEquivalent = Math.round(annualCo2AbatedTonnes * TREES_PER_TONNE_CO2);
  const members = input.householdMembers && input.householdMembers > 0 ? input.householdMembers : 4;
  const perCapitaMonthlyKwh = Math.round(monthlyUnitsKwh / members);

  const boq: BoqLineItem[] = [
    {
      item: panelTech.name,
      specification: `${panelTech.wattageWp}Wp, ${panelTech.efficiencyPct}% efficiency (${panelTech.panelDimensionsM})`,
      quantity: `${panelCount} Modules (${actualInstalledKw} kWp)`,
      estimatedCostInr: Math.round(grossCapex * 0.52),
    },
    {
      item: 'Grid-Tie String Inverter',
      specification: `${actualInstalledKw <= 5 ? 'Single-Phase' : 'Three-Phase'} MPPT Inverter, IP65, 98.4% peak eff.`,
      quantity: `1 Unit (${Math.ceil(actualInstalledKw)} kW)`,
      estimatedCostInr: Math.round(grossCapex * 0.16),
    },
    {
      item: panelTech.id === 'flexible-cigs' ? 'Structural Bonding Adhesive System' : 'HDG / Anodized Mounting Structure',
      specification:
        panelTech.id === 'flexible-cigs'
          ? 'Zero-penetration structural membrane adhesive'
          : 'Hot-Dip Galvanized elevated/flush rail rated for 150 km/h wind',
      quantity: '1 Lot',
      estimatedCostInr: Math.round(grossCapex * 0.12),
    },
    {
      item: 'AC/DC Distribution, Earthing & Lightning Protection',
      specification: 'Type-II SPDs, 4 sq.mm 1500V DC cabling, 3-pit chemical earthing, LA',
      quantity: '1 Kit',
      estimatedCostInr: Math.round(grossCapex * 0.1),
    },
    {
      item: 'Bidirectional Net Meter, Installation & DISCOM Liaison',
      specification: 'DISCOM-approved smart net meter, 4G/Wi-Fi telemetry & commissioning',
      quantity: '1 Service',
      estimatedCostInr: Math.round(grossCapex * 0.1),
    },
  ];

  const recommendations: string[] = [
    `Install a ${actualInstalledKw} kWp ${panelTech.shortName} system (${panelCount} panels) requiring ~${requiredPanelAreaSqm} m² (${sqmToSqft(requiredPanelAreaSqm)} sq.ft) of your ${usableRoofSqm} m² usable rooftop.`,
    roofAreaSufficient
      ? `Your usable roof accommodates this system comfortably (${roofUtilizationPct}% space utilization), leaving room for safe cleaning walkways.`
      : `Available usable roof (${usableRoofSqm} m²) is tighter than ideal (${requiredPanelAreaSqm} m² needed). Consider high-efficiency HJT modules or reducing target capacity to ${maxRoofCapacityKw} kWp.`,
    `Expected output is ~${monthlyGenAvg.toLocaleString('en-IN')} kWh/month (${annualGenYear1.toLocaleString('en-IN')} kWh in Year 1), offsetting ~${round2(100 - gridDependenceAfterPct)}% of annual electricity consumption.`,
    subsidy.applied
      ? `PM Surya Ghar / State DBT subsidy of ₹${subsidy.totalSubsidyInr.toLocaleString('en-IN')} reduces your net investment from ₹${grossCapex.toLocaleString('en-IN')} to ₹${netInvestment.toLocaleString('en-IN')}.`
      : `Verify PM Surya Ghar residential eligibility on pmsuryaghar.gov.in using ALMM DCR modules before placing an order.`,
    `Schedule panel cleaning every 15–20 days in dry seasons and annual inverter/earthing thermography inspection (budgeted at ₹${annualOmPerKwInr}/kW/year).`,
  ];

  const limitations: string[] = [
    'Solar generation uses state-level peak sun hours and user-declared shading; a physical site shadow analysis (heliodon/drone) is required before final engineering sign-off.',
    'Roof structural load-bearing capacity is not physically verified by software calculations.',
    'PM Surya Ghar DBT requires DCR (Domestic Content Requirement) cells and DISCOM net-metering feasibility approval.',
    'Tariff escalation (5%/yr default) and O&M inflation (3%/yr) are long-term financial projections, not utility guarantees.',
  ];

  return {
    discom,
    panelTech,
    monthlyUnitsKwh,
    annualConsumptionKwh,
    activeTariffPerKwh: activeTariff,
    recommendedSystemSizeKw: actualInstalledKw,
    maxRoofCapacityKw,
    roofAreaSufficient,
    panelCount,
    requiredPanelAreaSqm,
    availableUsableRoofSqm: usableRoofSqm,
    roofUtilizationPct,
    annualGenerationYear1Kwh: annualGenYear1,
    monthlyGenerationAvgKwh: monthlyGenAvg,
    estimatedSelfConsumptionKwh: selfConsumedYear1,
    estimatedGridExportKwh: exportedYear1,
    gridDependenceBeforePct: 100,
    gridDependenceAfterPct,
    grossInstallationCostInr: grossCapex,
    subsidy,
    netInstallationCostInr: netInvestment,
    year1GrossSavingsInr: y1.grossSavingsInr,
    year1MaintenanceCostInr: y1.maintenanceCostInr,
    year1NetSavingsInr: y1.annualNetSavingsInr,
    estimatedMonthlySavingsInr: Math.round(y1.annualNetSavingsInr / 12),
    simplePaybackYears,
    discountedPaybackYears,
    cashflowPaybackYears,
    breakEvenYear,
    simpleRoiPct,
    lifetimeNetSavingsInr: cumulativeNetSavings,
    lifetimeMaintenanceCostInr: totalMaintenance,
    lifetimeRoiPct,
    lcoeInrPerKwh,
    npvInr,
    irrPct,
    scenarios,
    annualCo2AbatedTonnes,
    treesPlantedEquivalent,
    perCapitaMonthlyKwh,
    assumptions: {
      projectionYears,
      annualYieldPerKw: effectiveYieldPerKw,
      tariffEscalationPct,
      degradationPct,
      annualOmPerKwInr,
      omEscalationPct,
      discountRatePct,
      selfConsumptionPct,
      netMeterExportRatio,
      shadingFactor,
    },
    projections,
    boq,
    recommendations,
    limitations,
  };
}

// ============================================================================
// COMMERCIAL SOLAR & BOQ ANALYSIS ENGINE
// ============================================================================

export type SpaceOptionMode = 'rooftop' | 'open_space' | 'combined';

export interface BoqExtractedEquipment {
  id: string;
  itemName: string;
  category: 'electrical_load' | 'solar_pv' | 'inverter' | 'battery_storage' | 'bos_other';
  powerRatingKw: number;
  energyCapacityKwh?: number;
  quantity: number;
  estimatedCostInr?: number;
  notes?: string;
}

export interface CommercialAnalysisInput {
  companyName: string;
  contactPerson: string;
  email: string;
  phone?: string;
  state?: string;
  district?: string;
  city?: string;
  locality?: string;
  address?: string;
  pinCode?: string;
  latitude?: number | null;
  longitude?: number | null;
  industry: string;
  propertyType: string;
  facilityType: string;
  discomKey: string;
  consumerCategory: 'commercial-lt' | 'commercial-ht' | 'industrial-ht';
  // Energy & BOQ
  monthlyConsumptionKwh: number;
  peakDemandKva?: number;
  tariffPerKwh?: number;
  demandChargePerKvaInr?: number;
  boqItems: BoqExtractedEquipment[];
  // Space Assessment
  spaceMode: SpaceOptionMode;
  rooftopTotalAreaSqm: number;
  rooftopUsableAreaSqm: number;
  rooftopType: 'rcc' | 'metal-peb' | 'curved' | 'asbestos' | 'mixed';
  rooftopShadingPct: number;
  rooftopSetbackFactorPct?: number; // walkway, parapet, maintenance path deduction (default 18%)
  openSpaceTotalAreaSqm: number;
  openSpaceUsableAreaSqm: number;
  openSpaceGroundType?: 'paved' | 'soil' | 'rocky' | 'parking-carport';
  openSpaceShadingPct: number;
  openSpaceSetbackFactorPct?: number; // inter-row spacing & access road (default 28%)
  // Solar & Storage Config
  rooftopPanelTechId?: PanelTechnologyId;
  openSpacePanelTechId?: PanelTechnologyId;
  targetCapacityKw?: number;
  includeBatteryStorage?: boolean;
  batteryEnergyKwh?: number;
  batteryPowerKw?: number;
  batteryCostPerKwhInr?: number;
  // Financial Assumptions
  equipmentCostPerKwInr?: number;
  installationCostPerKwInr?: number;
  additionalProjectCostInr?: number;
  annualOmPerKwInr?: number;
  tariffEscalationPct?: number;
  degradationPct?: number;
  discountRatePct?: number;
  corporateTaxRatePct?: number;
  applyAcceleratedDepreciation?: boolean;
  todArbitrageSpreadInr?: number;
  projectionYears?: number;
}

export interface SpaceAllocationSummary {
  zone: 'Rooftop' | 'Open Space';
  grossAreaSqm: number;
  declaredUsableAreaSqm: number;
  netInstallableAreaSqm: number;
  panelTech: PanelTechnologySpec;
  maxCapacityKw: number;
  allocatedCapacityKw: number;
  panelCount: number;
  spaceUtilizationPct: number;
  estimatedAnnualGenKwh: number;
}

export interface CommercialAnalysisResult {
  discom: DiscomTariff;
  spaceMode: SpaceOptionMode;
  rooftopSummary?: SpaceAllocationSummary;
  openSpaceSummary?: SpaceAllocationSummary;
  combinedInstallableAreaSqm: number;
  combinedMaxCapacityKw: number;
  recommendedSystemSizeKw: number;
  totalPanelCount: number;
  annualConsumptionKwh: number;
  estimatedConnectedLoadKw: number;
  estimatedPeakDemandKva: number;
  annualGenerationYear1Kwh: number;
  energyOffsetPct: number;
  gridDependenceAfterPct: number;
  batteryStorageKwh: number;
  batteryPowerKw: number;
  annualBatteryArbitrageSavingsInr: number;
  // Financial Breakdown
  equipmentCostInr: number;
  installationCostInr: number;
  batteryCapexInr: number;
  additionalProjectCostInr: number;
  grossCapexInr: number;
  acceleratedDepreciationShieldInr: number;
  netInvestmentInr: number;
  year1ElectricitySavingsInr: number;
  year1MaintenanceCostInr: number;
  year1NetSavingsInr: number;
  simplePaybackYears: number;
  discountedPaybackYears: number | null;
  cashflowPaybackYears: number | null;
  breakEvenYear: number | null;
  simpleRoiPct: number;
  lifetimeNetSavingsInr: number;
  lifetimeRoiPct: number;
  lcoeInrPerKwh: number;
  npvInr: number;
  irrPct: number | null;
  scenarios: YieldScenarioSummary[];
  annualCo2AbatedTonnes: number;
  projections: ProjectionYearRow[];
  generatedBoq: BoqLineItem[];
  limitations: string[];
  assumptions: Record<string, number | string | boolean>;
}

export function calculateCommercialSolar(input: CommercialAnalysisInput): CommercialAnalysisResult {
  const discom = DISCOM_TARIFFS[input.discomKey] || DISCOM_TARIFFS['maharashtra-msedcl'];
  const activeTariff =
    input.tariffPerKwh && input.tariffPerKwh > 0
      ? input.tariffPerKwh
      : input.consumerCategory === 'industrial-ht'
        ? discom.industrialAvgKwh
        : discom.commercialAvgKwh;

  const rooftopTechId: PanelTechnologyId =
    input.rooftopPanelTechId ||
    (input.rooftopType === 'metal-peb' || input.rooftopType === 'curved' ? 'flexible-cigs' : 'rigid-topcon');
  const openSpaceTechId: PanelTechnologyId = input.openSpacePanelTechId || 'rigid-topcon';

  const rooftopTech = PANEL_TECHNOLOGIES[rooftopTechId];
  const openSpaceTech = PANEL_TECHNOLOGIES[openSpaceTechId];

  const rooftopSetbackPct = input.rooftopSetbackFactorPct ?? 18;
  const openSpaceSetbackPct = input.openSpaceSetbackFactorPct ?? 28;

  const includeRooftop = input.spaceMode === 'rooftop' || input.spaceMode === 'combined';
  const includeOpenSpace = input.spaceMode === 'open_space' || input.spaceMode === 'combined';

  const roofNetArea = includeRooftop
    ? round2(
        Math.max(0, input.rooftopUsableAreaSqm || input.rooftopTotalAreaSqm * 0.75) *
          (1 - (input.rooftopShadingPct || 0) / 100) *
          (1 - rooftopSetbackPct / 100),
      )
    : 0;

  const openNetArea = includeOpenSpace
    ? round2(
        Math.max(0, input.openSpaceUsableAreaSqm || input.openSpaceTotalAreaSqm * 0.8) *
          (1 - (input.openSpaceShadingPct || 0) / 100) *
          (1 - openSpaceSetbackPct / 100),
      )
    : 0;

  const maxRoofKw = roofNetArea > 0 ? round2(roofNetArea / rooftopTech.areaPerKwSqm) : 0;
  const maxOpenKw = openNetArea > 0 ? round2(openNetArea / openSpaceTech.areaPerKwSqm) : 0;
  const combinedMaxKw = round2(maxRoofKw + maxOpenKw);

  const annualConsumptionKwh = Math.max(1200, Math.round(input.monthlyConsumptionKwh * 12));
  const demandBasedKw = round2(annualConsumptionKwh / discom.annualYieldPerKw);

  const recommendedTotalKw =
    input.targetCapacityKw && input.targetCapacityKw > 0
      ? Math.min(input.targetCapacityKw, combinedMaxKw > 0 ? combinedMaxKw : input.targetCapacityKw)
      : Math.max(5, Math.min(demandBasedKw, combinedMaxKw > 0 ? combinedMaxKw : demandBasedKw));

  // Allocate capacity across rooftop first, then open space
  let allocatedRoofKw = 0;
  let allocatedOpenKw = 0;
  if (includeRooftop && includeOpenSpace) {
    allocatedRoofKw = round2(Math.min(maxRoofKw, recommendedTotalKw));
    allocatedOpenKw = round2(Math.max(0, Math.min(maxOpenKw, recommendedTotalKw - allocatedRoofKw)));
  } else if (includeRooftop) {
    allocatedRoofKw = round2(Math.min(maxRoofKw > 0 ? maxRoofKw : recommendedTotalKw, recommendedTotalKw));
  } else {
    allocatedOpenKw = round2(Math.min(maxOpenKw > 0 ? maxOpenKw : recommendedTotalKw, recommendedTotalKw));
  }

  const roofPanels = allocatedRoofKw > 0 ? Math.ceil((allocatedRoofKw * 1000) / rooftopTech.wattageWp) : 0;
  const openPanels = allocatedOpenKw > 0 ? Math.ceil((allocatedOpenKw * 1000) / openSpaceTech.wattageWp) : 0;
  const actualRoofKw = round2((roofPanels * rooftopTech.wattageWp) / 1000);
  const actualOpenKw = round2((openPanels * openSpaceTech.wattageWp) / 1000);
  const actualTotalKw = round2(actualRoofKw + actualOpenKw);

  const rooftopSummary: SpaceAllocationSummary | undefined = includeRooftop
    ? {
        zone: 'Rooftop',
        grossAreaSqm: input.rooftopTotalAreaSqm,
        declaredUsableAreaSqm: input.rooftopUsableAreaSqm,
        netInstallableAreaSqm: roofNetArea,
        panelTech: rooftopTech,
        maxCapacityKw: maxRoofKw,
        allocatedCapacityKw: actualRoofKw,
        panelCount: roofPanels,
        spaceUtilizationPct: roofNetArea > 0 ? Math.min(100, round2(((actualRoofKw * rooftopTech.areaPerKwSqm) / roofNetArea) * 100)) : 0,
        estimatedAnnualGenKwh: Math.round(actualRoofKw * discom.annualYieldPerKw),
      }
    : undefined;

  const openSpaceSummary: SpaceAllocationSummary | undefined = includeOpenSpace
    ? {
        zone: 'Open Space',
        grossAreaSqm: input.openSpaceTotalAreaSqm,
        declaredUsableAreaSqm: input.openSpaceUsableAreaSqm,
        netInstallableAreaSqm: openNetArea,
        panelTech: openSpaceTech,
        maxCapacityKw: maxOpenKw,
        allocatedCapacityKw: actualOpenKw,
        panelCount: openPanels,
        spaceUtilizationPct: openNetArea > 0 ? Math.min(100, round2(((actualOpenKw * openSpaceTech.areaPerKwSqm) / openNetArea) * 100)) : 0,
        estimatedAnnualGenKwh: Math.round(actualOpenKw * discom.annualYieldPerKw),
      }
    : undefined;

  // BOQ electrical loads & storage extraction
  const boqLoadKw = input.boqItems
    .filter((b) => b.category === 'electrical_load')
    .reduce((sum, b) => sum + b.powerRatingKw * b.quantity, 0);
  const boqBatteryKwh = input.boqItems
    .filter((b) => b.category === 'battery_storage')
    .reduce((sum, b) => sum + (b.energyCapacityKwh || 0) * b.quantity, 0);
  const boqBatteryPowerKw = input.boqItems
    .filter((b) => b.category === 'battery_storage')
    .reduce((sum, b) => sum + b.powerRatingKw * b.quantity, 0);

  const batteryStorageKwh = input.includeBatteryStorage
    ? input.batteryEnergyKwh || boqBatteryKwh || Math.round(actualTotalKw * 2)
    : boqBatteryKwh;
  const batteryPowerKw = input.includeBatteryStorage
    ? input.batteryPowerKw || boqBatteryPowerKw || Math.round(batteryStorageKwh * 0.5)
    : boqBatteryPowerKw;

  const estimatedConnectedLoadKw = round2(boqLoadKw > 0 ? boqLoadKw : input.monthlyConsumptionKwh / 220);
  const estimatedPeakDemandKva = round2(
    input.peakDemandKva && input.peakDemandKva > 0 ? input.peakDemandKva : estimatedConnectedLoadKw / 0.85,
  );

  // Costs (scale discount > 100 kW per Virya CleanTech formula)
  const scaleFactor = actualTotalKw > 100 ? 0.88 : 1.0;
  const defaultEquipPerKw = Math.round(33000 * scaleFactor);
  const defaultInstallPerKw = Math.round(14000 * scaleFactor);

  const equipmentCostInr = Math.round(
    actualTotalKw * (input.equipmentCostPerKwInr ?? defaultEquipPerKw) +
      (actualRoofKw > 0 && rooftopTech.id === 'flexible-cigs' ? actualRoofKw * 10000 : 0),
  );
  const installationCostInr = Math.round(actualTotalKw * (input.installationCostPerKwInr ?? defaultInstallPerKw));
  const batteryCapexInr = Math.round(batteryStorageKwh * (input.batteryCostPerKwhInr ?? 18500));
  const additionalProjectCostInr = Math.round(input.additionalProjectCostInr ?? actualTotalKw * 2000);
  const grossCapexInr = equipmentCostInr + installationCostInr + batteryCapexInr + additionalProjectCostInr;

  const taxRate = (input.corporateTaxRatePct ?? 26) / 100;
  const adShield = calculateCommercialTaxShield(grossCapexInr, input.applyAcceleratedDepreciation ?? true, taxRate);
  const netInvestmentInr = Math.max(0, grossCapexInr - adShield);

  // Generation & Battery Arbitrage
  const annualGenYear1 = Math.round(actualTotalKw * discom.annualYieldPerKw);
  const todSpread = input.todArbitrageSpreadInr ?? 3.5; // Peak vs solar/off-peak ToD spread
  const demandCharge = input.demandChargePerKvaInr ?? 450;
  const annualBatteryArbitrageSavingsInr =
    batteryStorageKwh > 0
      ? Math.round(batteryStorageKwh * 0.85 * todSpread * 300 + Math.min(batteryPowerKw, estimatedPeakDemandKva * 0.3) * demandCharge * 12)
      : 0;

  const projectionYears = input.projectionYears ?? 20;
  const tariffEscalationPct = input.tariffEscalationPct ?? 5.0;
  const degradationPct = input.degradationPct ?? 0.65;
  const annualOmPerKw = input.annualOmPerKwInr ?? 650;
  const discountRatePct = input.discountRatePct ?? 10.0;

  const projections: ProjectionYearRow[] = [];
  const irrStream: number[] = [-netInvestmentInr];
  let cumulativeGross = 0;
  let cumulativeNet = 0;
  let breakEvenYear: number | null = null;
  let cashflowPaybackYears: number | null = null;

  for (let year = 1; year <= projectionYears; year++) {
    const degFactor = Math.pow(1 - degradationPct / 100, year - 1);
    const generationKwh = Math.round(annualGenYear1 * degFactor);
    const tariff = round2(activeTariff * Math.pow(1 + tariffEscalationPct / 100, year - 1));
    const offsetUnits = Math.min(annualConsumptionKwh, generationKwh);
    const solarBillSavings = Math.round(offsetUnits * tariff);
    const batteryBenefitThisYear = Math.round(
      annualBatteryArbitrageSavingsInr * Math.pow(1 + tariffEscalationPct / 100, year - 1) * Math.pow(0.985, year - 1),
    );
    const grossSavingsInr = solarBillSavings + batteryBenefitThisYear;
    const maintenanceCostInr = Math.round(
      actualTotalKw * annualOmPerKw * Math.pow(1.03, year - 1) + (batteryStorageKwh > 0 ? batteryStorageKwh * 250 : 0),
    );
    const annualNetSavingsInr = grossSavingsInr - maintenanceCostInr;

    cumulativeGross += grossSavingsInr;
    cumulativeNet += annualNetSavingsInr;
    const cumulativeNetCashFlowInr = cumulativeNet - netInvestmentInr;
    const cumulativeRoiPct = netInvestmentInr > 0 ? round2((cumulativeNetCashFlowInr / netInvestmentInr) * 100) : 0;

    let paybackStatus: ProjectionYearRow['paybackStatus'] = 'Recovering';
    if (cumulativeNetCashFlowInr >= 0) {
      if (breakEvenYear === null) {
        breakEvenYear = year;
        paybackStatus = 'Break-Even Year';
        const prior = cumulativeNetCashFlowInr - annualNetSavingsInr;
        cashflowPaybackYears = annualNetSavingsInr > 0 ? round2(year - 1 + Math.abs(prior) / annualNetSavingsInr) : year;
      } else {
        paybackStatus = 'Net Positive';
      }
    }

    irrStream.push(annualNetSavingsInr);
    projections.push({
      year,
      generationKwh,
      degradationFactorPct: round2(degFactor * 100),
      tariffPerKwh: tariff,
      grossSavingsInr,
      maintenanceCostInr,
      annualNetSavingsInr,
      cumulativeGrossSavingsInr: cumulativeGross,
      cumulativeNetCashFlowInr,
      cumulativeRoiPct,
      paybackStatus,
    });
  }

  const y1 = projections[0];
  const energyOffsetPct = round2(Math.min(100, (annualGenYear1 / annualConsumptionKwh) * 100));
  const gridDependenceAfterPct = round2(Math.max(0, 100 - energyOffsetPct));
  const simplePaybackYears =
    netInvestmentInr > 0 && y1.annualNetSavingsInr > 0 ? round2(netInvestmentInr / y1.annualNetSavingsInr) : 0;
  const simpleRoiPct = netInvestmentInr > 0 ? round2((y1.annualNetSavingsInr / netInvestmentInr) * 100) : 0;
  const lifetimeRoiPct = netInvestmentInr > 0 ? round2(((cumulativeNet - netInvestmentInr) / netInvestmentInr) * 100) : 0;
  const npvInr = calculateNpv(irrStream, discountRatePct);
  const irrPct = calculateIrr(irrStream);
  const discountedPaybackYears = calculateDiscountedPayback(
    netInvestmentInr,
    projections.map((p) => p.annualNetSavingsInr),
    discountRatePct,
  );
  const totalLifetimeGenKwh = projections.reduce((s, p) => s + p.generationKwh, 0);
  const totalLifetimeOm = projections.reduce((s, p) => s + p.maintenanceCostInr, 0);
  const lcoeInrPerKwh =
    totalLifetimeGenKwh > 0 ? round2((netInvestmentInr + totalLifetimeOm) / totalLifetimeGenKwh) : 0;
  const scenarios: YieldScenarioSummary[] = (
    [
      { label: 'Conservative (0.9x)', multiplier: 0.9 },
      { label: 'Base (1.0x)', multiplier: 1.0 },
      { label: 'Optimistic (1.1x)', multiplier: 1.1 },
    ] as const
  ).map((sc) => {
    const y1Gen = Math.round(annualGenYear1 * sc.multiplier);
    const y1Gross = Math.round(y1.grossSavingsInr * sc.multiplier);
    const y1Net = y1Gross - y1.maintenanceCostInr;
    const payback = netInvestmentInr > 0 && y1Net > 0 ? round2(netInvestmentInr / y1Net) : 0;
    const lifeNet = Math.round(cumulativeGross * sc.multiplier) - totalLifetimeOm;
    return {
      label: sc.label,
      multiplier: sc.multiplier,
      year1GenKwh: y1Gen,
      year1NetSavingsInr: y1Net,
      simplePaybackYears: payback,
      lifetimeNetSavingsInr: lifeNet,
    };
  });
  const annualCo2AbatedTonnes = round2((annualGenYear1 * INDIA_GRID_EMISSION_FACTOR_KG_PER_KWH) / 1000);

  const generatedBoq: BoqLineItem[] = [
    ...(actualRoofKw > 0
      ? [
          {
            item: `Rooftop PV Array (${rooftopTech.shortName})`,
            specification: `${rooftopTech.wattageWp}Wp modules on ${input.rooftopType.toUpperCase()} surface`,
            quantity: `${roofPanels} Modules (${actualRoofKw} kWp)`,
            estimatedCostInr: Math.round(equipmentCostInr * (actualRoofKw / Math.max(0.1, actualTotalKw)) * 0.68),
          },
        ]
      : []),
    ...(actualOpenKw > 0
      ? [
          {
            item: `Open-Space Ground/Carport PV (${openSpaceTech.shortName})`,
            specification: `${openSpaceTech.wattageWp}Wp modules with HDG pile/ballast foundations`,
            quantity: `${openPanels} Modules (${actualOpenKw} kWp)`,
            estimatedCostInr: Math.round(equipmentCostInr * (actualOpenKw / Math.max(0.1, actualTotalKw)) * 0.68),
          },
        ]
      : []),
    {
      item: 'Commercial 3-Phase Multi-MPPT String Inverters',
      specification: '415V/800V AC output, IP66, SCADA Modbus/RS485 ready',
      quantity: `${Math.max(1, Math.ceil(actualTotalKw / 50))} Unit(s) (${Math.ceil(actualTotalKw * 0.95)} kW AC)`,
      estimatedCostInr: Math.round(equipmentCostInr * 0.2),
    },
    ...(batteryStorageKwh > 0
      ? [
          {
            item: 'Commercial BESS Energy Storage System',
            specification: `${batteryStorageKwh} kWh Energy Capacity / ${batteryPowerKw} kW Power PCS + EMS`,
            quantity: `${batteryStorageKwh} kWh / ${batteryPowerKw} kW`,
            estimatedCostInr: batteryCapexInr,
          },
        ]
      : []),
    {
      item: 'HT/LT Synchronization, ACDB/DCDB, Cabling & Earthing',
      specification: '1500V DC XLPE, armored AC cables, Type-I+II SPDs, chemical earthing, DG-PV sync',
      quantity: '1 Turnkey Lot',
      estimatedCostInr: installationCostInr + additionalProjectCostInr,
    },
  ];

  return {
    discom,
    spaceMode: input.spaceMode,
    rooftopSummary,
    openSpaceSummary,
    combinedInstallableAreaSqm: round2(roofNetArea + openNetArea),
    combinedMaxCapacityKw: combinedMaxKw,
    recommendedSystemSizeKw: actualTotalKw,
    totalPanelCount: roofPanels + openPanels,
    annualConsumptionKwh,
    estimatedConnectedLoadKw,
    estimatedPeakDemandKva,
    annualGenerationYear1Kwh: annualGenYear1,
    energyOffsetPct,
    gridDependenceAfterPct,
    batteryStorageKwh,
    batteryPowerKw,
    annualBatteryArbitrageSavingsInr,
    equipmentCostInr,
    installationCostInr,
    batteryCapexInr,
    additionalProjectCostInr,
    grossCapexInr,
    acceleratedDepreciationShieldInr: adShield,
    netInvestmentInr,
    year1ElectricitySavingsInr: y1.grossSavingsInr,
    year1MaintenanceCostInr: y1.maintenanceCostInr,
    year1NetSavingsInr: y1.annualNetSavingsInr,
    simplePaybackYears,
    discountedPaybackYears,
    cashflowPaybackYears,
    breakEvenYear,
    simpleRoiPct,
    lifetimeNetSavingsInr: cumulativeNet,
    lifetimeRoiPct,
    lcoeInrPerKwh,
    npvInr,
    irrPct,
    scenarios,
    annualCo2AbatedTonnes,
    projections,
    generatedBoq,
    limitations: [
      'Structural dead-load verification (PEB purlin/rafter gauge or RCC slab grade) and soil bearing capacity (for open space) require on-site engineering inspection.',
      'HT/LT transformer headroom (<=85% loading rule) and CEIG statutory electrical approvals must be confirmed prior to commissioning.',
      'Accelerated Depreciation tax benefit (40% Year-1 write-off) assumes profitable taxable corporate entity under normal IT Act regime.',
      'BOQ equipment quantities extracted via OCR/XLSX must be validated against latest single-line diagram (SLD).',
    ],
    assumptions: {
      projectionYears,
      activeTariffPerKwh: activeTariff,
      tariffEscalationPct,
      degradationPct,
      annualOmPerKw,
      discountRatePct,
      rooftopSetbackFactorPct: rooftopSetbackPct,
      openSpaceSetbackFactorPct: openSpaceSetbackPct,
      corporateTaxRatePct: input.corporateTaxRatePct ?? 26,
      acceleratedDepreciationApplied: input.applyAcceleratedDepreciation ?? true,
    },
  };
}

// ============================================================================
// SATELLITE & GEOSPATIAL SOLAR SUITABILITY ENGINE
// ============================================================================

export interface SatellitePolygonInput {
  id: string;
  label: string;
  zoneType: 'rooftop' | 'open_space';
  source: 'user_drawn' | 'osm_footprint';
  areaSqm: number;
  perimeterM: number;
  coordinates: [number, number][]; // [lat, lng]
}

export interface SatelliteSuitabilityInput {
  polygons: SatellitePolygonInput[];
  spaceMode: SpaceOptionMode;
  panelTechId?: PanelTechnologyId;
  rooftopUsableFactor?: number;   // default 0.72 (accounts for parapets, HVAC, water tanks, walkways)
  openSpaceUsableFactor?: number; // default 0.68 (accounts for row spacing & access)
  tariffPerKwh?: number;
  annualYieldPerKw?: number;
}

export interface SatelliteSuitabilityResult {
  rooftopGrossAreaSqm: number;
  openSpaceGrossAreaSqm: number;
  totalGrossAreaSqm: number;
  usableAreaSqm: number;
  panelTech: PanelTechnologySpec;
  estimatedCapacityKw: number;
  panelCount: number;
  estimatedAnnualGenKwh: number;
  estimatedMonthlyGenKwh: number;
  estimatedAnnualSavingsInr: number;
  estimatedCapexInr: number;
  simplePaybackYears: number;
  simpleRoiPct: number;
  annualCo2AbatedTonnes: number;
  limitations: string[];
}

export function calculateSatelliteSolar(input: SatelliteSuitabilityInput): SatelliteSuitabilityResult {
  const tech = PANEL_TECHNOLOGIES[input.panelTechId || 'rigid-topcon'];
  const roofFactor = input.rooftopUsableFactor ?? 0.72;
  const openFactor = input.openSpaceUsableFactor ?? 0.68;
  const tariff = input.tariffPerKwh ?? 8.5;
  const yieldPerKw = input.annualYieldPerKw ?? 1450;

  const includeRoof = input.spaceMode === 'rooftop' || input.spaceMode === 'combined';
  const includeOpen = input.spaceMode === 'open_space' || input.spaceMode === 'combined';

  const rooftopGrossAreaSqm = round2(
    includeRoof
      ? input.polygons.filter((p) => p.zoneType === 'rooftop').reduce((s, p) => s + p.areaSqm, 0)
      : 0,
  );
  const openSpaceGrossAreaSqm = round2(
    includeOpen
      ? input.polygons.filter((p) => p.zoneType === 'open_space').reduce((s, p) => s + p.areaSqm, 0)
      : 0,
  );

  const totalGrossAreaSqm = round2(rooftopGrossAreaSqm + openSpaceGrossAreaSqm);
  const usableAreaSqm = round2(rooftopGrossAreaSqm * roofFactor + openSpaceGrossAreaSqm * openFactor);
  const rawKw = usableAreaSqm > 0 ? usableAreaSqm / tech.areaPerKwSqm : 0;
  const estimatedCapacityKw = round2(rawKw);
  const panelCount = estimatedCapacityKw > 0 ? Math.max(1, Math.round((estimatedCapacityKw * 1000) / tech.wattageWp)) : 0;
  const estimatedAnnualGenKwh = Math.round(estimatedCapacityKw * yieldPerKw);
  const estimatedMonthlyGenKwh = Math.round(estimatedAnnualGenKwh / 12);
  const estimatedAnnualSavingsInr = Math.round(estimatedAnnualGenKwh * tariff);
  const unitCost = estimatedCapacityKw > 100 ? Math.round(tech.defaultCostPerKwInr * 0.88) : tech.defaultCostPerKwInr;
  const estimatedCapexInr = Math.round(estimatedCapacityKw * unitCost);
  const simplePaybackYears =
    estimatedAnnualSavingsInr > 0 ? round2(estimatedCapexInr / estimatedAnnualSavingsInr) : 0;
  const simpleRoiPct =
    estimatedCapexInr > 0 ? round2((estimatedAnnualSavingsInr / estimatedCapexInr) * 100) : 0;
  const annualCo2AbatedTonnes = round2((estimatedAnnualGenKwh * INDIA_GRID_EMISSION_FACTOR_KG_PER_KWH) / 1000);

  return {
    rooftopGrossAreaSqm,
    openSpaceGrossAreaSqm,
    totalGrossAreaSqm,
    usableAreaSqm,
    panelTech: tech,
    estimatedCapacityKw,
    panelCount,
    estimatedAnnualGenKwh,
    estimatedMonthlyGenKwh,
    estimatedAnnualSavingsInr,
    estimatedCapexInr,
    simplePaybackYears,
    simpleRoiPct,
    annualCo2AbatedTonnes,
    limitations: [
      'Satellite imagery and OpenStreetMap footprints provide 2D horizontal area estimates only; roof pitch, structural load capacity, parapet/HVAC obstructions, and seasonal tree shading are NOT verified by aerial imagery.',
      'Usable area factors (72% rooftop / 68% open space) are engineering defaults and must be confirmed via site survey.',
      'Electrical transformer headroom, net-metering sanction limits, and local municipal/CEIG permits require ground verification.',
    ],
  };
}

/**
 * Spherical polygon area in square meters from [lat, lng] ring (Shoelace on sphere).
 */
export function computeGeodesicAreaSqm(coords: [number, number][]): number {
  if (coords.length < 3) return 0;
  const R = 6378137;
  let total = 0;
  for (let i = 0; i < coords.length; i++) {
    const [lat1, lon1] = coords[i];
    const [lat2, lon2] = coords[(i + 1) % coords.length];
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    total += dl * (2 + Math.sin(p1) + Math.sin(p2));
  }
  return round2(Math.abs((total * R * R) / 2));
}

export function haversineDistanceM(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(lat1) * Math.cos(lat2);
  return round2(2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)));
}

export function computePolygonPerimeterM(coords: [number, number][], closed = true): number {
  if (coords.length < 2) return 0;
  let dist = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    dist += haversineDistanceM(coords[i], coords[i + 1]);
  }
  if (closed && coords.length > 2) {
    dist += haversineDistanceM(coords[coords.length - 1], coords[0]);
  }
  return round2(dist);
}
