# Virya Tech CleanTech Reference Analysis & Audit

**Audit Date:** 2026-12-01  
**Source Workspace Audited:** `d:\Study\Project Wants\Trustgrid\viryacleantech` (`Website/FrontEnd` & root documentation)  
**Target Standalone Application:** `d:\Study\Project Wants\Trustgrid\virya-solar-intelligence` (**Solariq**)

---

## 1. Existing Virya Tech Brand & Visual Design System

Sourced from `Website/FrontEnd/tailwind.config.js`, `Website/FrontEnd/src/styles/index.css`, `Website/FrontEnd/index.html`, and `Website/FrontEnd/src/components/ui/Logo.tsx`.

### 1.1 Color Palette
| Token / Role | Hex Code | Usage in Reference Project |
| :--- | :--- | :--- |
| Primary Background (`bg-ink`) | `#07110f` | Global dark canvas, header scrolled backdrop, theme-color |
| Card / Surface (`bg-white` override) | `#0b1713` | `.card`, `.panel`, `.field`, elevated dark surfaces |
| Subtle Surface (`bg-mist`) | `#0e1d18` | Secondary panels, map bars, disabled inputs |
| Border / Divider (`border-line`) | `#20342c` | Subtle structural 1px borders (`rgba(255,255,255,0.10)` or `#20342c`) |
| Brand Primary (`emerald-500` / `emerald-400`) | `#0FA97A` / `#34D3A2` | Primary CTAs (`bg-emerald-400 text-[#07110f]`), active highlights, focus rings |
| Brand Deep (`emerald-900` / `emerald-950`) | `#064634` / `#03291E` | Deep emerald accents, gradient highlights |
| Brand Soft Text (`text-emerald-600..900` override) | `#73e6a8` | Readable emerald text on dark surfaces |
| Signal Blue (`signal-500` / `sky-500`) | `#1754CF` / `#0EA5E9` | Informational accents, commercial mode badges, secondary links |
| Primary Ink (`text-ink`) | `#edf6f1` | High-contrast off-white headings and body text |
| Muted Ink (`text-ink-muted`) | `#a5b8ae` | Secondary labels, descriptions |
| Faint Ink (`text-ink-faint`) | `#71857a` | Captions, table metadata, placeholders |

### 1.2 Typography & Layout Conventions
- **Font Family:** `Inter` (`400`, `500`, `600`, `700`, `800`), set for both `font-heading` and `font-body` with `ui-sans-serif, system-ui, sans-serif` fallbacks.
- **Grid Background:** Subtle 52px × 52px architectural grid (`linear-gradient(rgba(118, 170, 147, 0.025) 1px, transparent 1px)`).
- **Container & Spacing:** `.shell` max-width `1400px`, responsive horizontal padding (`px-5 sm:px-8 lg:px-10`), section spacing `py-10 sm:py-14 lg:py-16`.
- **Border Radii:** `rounded-lg` (buttons, fields, cards), `rounded-xl` (panels, modals), `rounded-2xl`/`rounded-3xl` (feature cards & modals).
- **Shadows:** `soft: 0 4px 20px -4px rgba(22, 32, 46, 0.08)`, `lift: 0 8px 30px -6px rgba(22, 32, 46, 0.12)`, `glow: 0 18px 50px -20px rgba(15, 169, 122, 0.45)`.
- **Brand Identity:** Virya CleanTech wordmark (`VIRYA CLEANTECH`, sub-label `Clean Technology`, tagline *"Cleaner tomorrow, engineered today."*), geometric lightning/energy `LogoMark` using `from-emerald-500 to-sky-500` gradient.
- **Contact & Legal Entity:** Virya CleanTech (Powered by Algobiz Innovations LLP), Bengaluru, Karnataka 560036 (`connect@viryacleantech.com`, `+91 8317494969`).

---

## 2. Relevant CleanTech Modules & Calculation Methodologies

Sourced from `src/lib/roiCalculations.ts`, `src/pages/RoiCalculatorPage.tsx`, `src/components/solutions/SolutionsRoiCalculators.tsx`, `src/components/solutions/EnergyAssessmentToolkits.tsx`, `src/components/calculator/AutomatedQuoteModal.tsx`, and `src/pages/RenewablesPage.tsx`.

### 2.1 Core Solar & Financial Formulas (Verified in Source)
1. **Consumption Resolution:**
   - If `monthlyUnitsKwh` is provided: `resolvedUnits = monthlyUnitsKwh`.
   - Else: `resolvedUnits = Math.round(monthlyBillInr / activeTariffRate)`.
   - `dailyUnitsKwh = resolvedUnits / 30`.
   - `annualConsumptionKwh = resolvedUnits * 12`.
2. **System Sizing:**
   - Base Indian PV yield assumption: `1,450 kWh / kWp / year` (~`120 kWh / kWp / month`).
   - Auto-calculated capacity: `Math.max(1, Math.round((resolvedUnits / 120) * 10) / 10)` kWp.
   - Residential auto-sizing capped to `[1, 10]` kW unless custom size specified; Commercial floor `>= 10` kW.
3. **Panel Area & Structural Requirements (from `EnergyAssessmentToolkits.tsx` & `RenewablesPage.tsx`):**
   - Rigid TOPCon / Mono PERC (21.5%–23.8% efficiency, 550 Wp, 18–22 kg/m²): `4.5 m² / kWp` (range 4.2–4.8 m²/kWp).
   - Flexible CIGS "Solar Paai" Mats (16.5%–18.5% efficiency, 380 Wp, 2.9 kg/m²): `5.2 m² / kWp` (up to 5.8–6.5 m²/kWp with spacing).
   - Shading adjustment: `effectiveAreaSqm = usableAreaSqm * (1 - shadowObstructionPercent / 100)`.
   - Transformer safe headroom (`EnergyAssessmentToolkits.tsx`): `safeLoadingCapacityKva = transformerRatingKva * 0.85`; `spareHeadroomKw = spareHeadroomKva * 0.9` (0.9 PF); warning triggered when headroom `< 15%`.
4. **Capital Expenditure (Capex):**
   - `solar-rooftop`: `₹52,000 / kW` default (`₹38,000/kWp` slider baseline for larger C&I in `SolutionsRoiCalculators.tsx`).
   - `solar-paai` (Flexible CIGS): `₹64,000 / kW`.
   - Economies of scale: Commercial systems `> 100 kW` apply `0.88x` multiplier (`12%` scale discount).
5. **Annual Generation & Degradation:**
   - Year 1 Generation: `recommendedSizeKw * 1450` kWh (or state irradiance-adjusted yield where configured).
   - Annual PV Degradation: `0.7% / year` (`Math.pow(0.993, year - 1)`).
6. **Tariff Escalation & Multi-Year Projection:**
   - Annual Tariff Escalation: `5% / year` compounding (`Math.pow(1.05, year - 1)`).
   - Bill Without Solar: `annualConsumptionKwh * escalatedTariff`.
   - Units Offset: `Math.min(annualConsumptionKwh, generationThisYear)`.
   - Annual Savings: `(billWithoutSolar - billWithSolar)`.
   - Note: Source `roiCalculations.ts` implements a 25-year projection without explicit annual O&M subtraction. **Solariq Adaptation:** Uses a 20-year standard projection table (with option to inspect 25-year sensitivity), adds explicit configurable annual O&M cost (`₹/kW/yr` with O&M escalation), clearly separates Simple ROI %, Cashflow ROI %, Net Present Value (NPV), Internal Rate of Return (IRR), Simple Payback, and Cumulative Cashflow Payback.
7. **Environmental Impact:**
   - Grid Emission Factor: `0.82 kg CO2 / kWh` (`annualCo2Tonnes = (annualGenYear1 * 0.82) / 1000`). (Note: `CarbonEconomicsPage.tsx` uses `0.78 tCO2/MWh` for CEA weighted average grid export offset; we document `0.82 kg CO2/kWh` as baseline CEA marginal factor and keep it configurable.)
   - Trees Equivalent: `Math.round(annualCo2Tonnes * 45)` trees/year.
8. **Per-Capita Benchmarking:**
   - India National Monthly Benchmark: `105 kWh / person / month` (~`1,255 kWh/capita/year`).
9. **Bill of Quantities (BOQ) Sizing (`generateBoq`):**
   - Rigid modules: `Math.ceil((sizeKw * 1000) / 550)` × 550Wp ALMM Bifacial N-Type TOPCon / Mono PERC.
   - Flexible Solar Paai: `Math.ceil((sizeKw * 1000) / 380)` × 380Wp CIGS mats.
   - String Inverter (`<= 5 kW` single-phase, `> 5 kW` three-phase), HDG Mounting Structure (150 km/h wind rated), IP65 AC/DC DB with Type-II SPD, `sizeKw * 12` meters 1500V DC cabling, 3-Pit Chemical Earthing + LA, Bidirectional Net Meter + Telemetry.

---

## 3. Government Schemes & DISCOM Tariff Dataset

Sourced from `DISCOM_TARIFFS`, `calculatePmSuryaGharSubsidy`, and `calculateCommercialTaxShield` in `src/lib/roiCalculations.ts`.

### 3.1 Verified 15-State DISCOM Dataset
States covered: Karnataka (BESCOM/HESCOM/MESCOM), Maharashtra (MSEDCL/Adani/Tata), Gujarat (UGVCL/DGVCL/PGVCL/Torrent), Tamil Nadu (TANGEDCO), Delhi NCR (BSES/TPDDL), Telangana (TSSPDCL/TSNPDCL), Rajasthan (JVVNL/AVVNL/JdVVNL), Uttar Pradesh (UPPCL/NPCL), Kerala (KSEB), Andhra Pradesh (APCPDCL/APEPDCL/APSPDCL), West Bengal (WBSEDCL/CESC), Haryana (DHBVN/UHBVN), Punjab (PSPCL), Madhya Pradesh (MPPKVVCL), Odisha (TPCODL/TPSODL/TPNODL/TPWODL).
Each entry includes:
- `residentialAvgKwh`, `commercialAvgKwh`, `industrialAvgKwh` (₹/kWh)
- `solarIrradianceHours` (4.7 to 5.7 peak sun hours/day)
- `statePerCapitaAvgKwhMonth`
- `govtScheme` metadata (Central scheme, State scheme, net-metering policy, commercial incentives, GBI where applicable).

### 3.2 Subsidy & Tax Shield Formulas
- **PM Surya Ghar: Muft Bijli Yojana (Residential):**
  - `<= 1 kW`: ₹30,000
  - `<= 2 kW` (above 1 kW): ₹60,000 (note: prorated slab ₹30k/kW up to 2 kW, ₹18k for 3rd kW)
  - `>= 3 kW` (up to 10 kW residential cap): ₹78,000 maximum central DBT
  - **Uttar Pradesh State Top-Up:** Up to ₹30,000 extra (`₹15,000/kW` capped at ₹30,000; 50% at 1 kW = ₹15,000 in source code).
  - **Delhi Solar Policy 2024–2027:** GBI of `₹2.00–₹3.00/kWh` (modeled at ₹2.50/kWh residential, ₹1.00/kWh commercial) for 5 years.
- **Commercial Accelerated Depreciation (Section 32, Income Tax Act):**
  - `40%` Year-1 depreciation write-off.
  - At `26%` effective corporate tax rate (`25% + 4% cess`): `taxShieldInr = Math.round(grossCapexInr * 0.40 * 0.26)` (`10.4%` of Gross Capex).

---

## 4. Existing Technical Architecture, Auth & Integrations

- **Frontend Stack:** React 18, TypeScript, Vite 5, Tailwind CSS 3.4, React Router v6, Lucide icons, Framer Motion, Zod + React Hook Form.
- **Backend / Serverless (`api/`):** Vercel Node.js Serverless Functions (`@vercel/node`, capped at 12 functions on Hobby plan).
- **Authentication:**
  - *Consumer/ROI Portal (`src/context/AuthContext.tsx`):* Client-side `localStorage` auth (`virya_auth_user`, `virya_user_calculations`, `virya_user_quotes`) with demo accounts and lead capture to `/api/leads`.
  - *Controller Portal (`controller/auth.ts`, `api/controller-auth/*`):* Server-side Neon PostgreSQL (`@neondatabase/serverless`), `bcryptjs` (12 rounds), HMAC-SHA256 signed `HttpOnly` cookie (`virya_controller_session`, 8h TTL), same-origin checks.
- **Integrations (`api/_lib/`):**
  - **Google Sheets (`api/_lib/sheets.ts`):** Pure Node `crypto` RS256 Service Account JWT auth against Google Sheets API v4 (`https://sheets.googleapis.com/v4/spreadsheets/...`). Reads/writes Leads, Sessions, Reports, and Traffic Analytics tabs.
  - **Jira Cloud (`api/_lib/jira.ts`):** REST API v3 Basic Auth client creating/querying issues in project `VCT`.
  - **Email (`api/_lib/mailer.ts`):** Resend REST API integration.
  - **Redis (`api/_lib/redis-session.ts`):** Session telemetry caching.
- **Maps (`src/components/RegionalLocator.tsx`):** Google Maps & OpenStreetMap static iframe embeds centered on 10 Indian hubs.

---

## 5. Identified Limitations & Improvements in Solariq

| Area | Limitation in Reference Code | How Solariq Addresses It |
| :--- | :--- | :--- |
| **Data Persistence** | ROI calculations & quotes stored only in browser `localStorage` | Full backend database (`node:sqlite` locally, PostgreSQL/Neon in production) with strict per-user isolation |
| **Authentication** | Consumer ROI auth was client-only `localStorage` | Real backend session auth with `bcryptjs` + HMAC-SHA256 `HttpOnly` cookies (never exposing tokens in URLs or client secrets) |
| **OCR & Bill/BOQ Parsing** | `RoiCalculatorPage.tsx` used a `900ms setTimeout` simulation | Real server/client OCR & document parsing (`tesseract.js`, `pdf-parse`, `xlsx`) with mandatory user confirmation before calculation |
| **Financial Modeling** | 25-yr table lacked annual O&M cost, NPV, IRR, Simple vs Cashflow ROI distinction, and editable escalation/degradation sliders | Configurable 20-year projection (default) with O&M cost, O&M escalation, degradation, tariff escalation, discount rate, IRR, NPV, Simple ROI, and Cashflow Payback |
| **Commercial Site Modeling** | Single gross `sq.ft` field without rooftop vs open-space split or setback factors | Dedicated Option A (Rooftop), Option B (Open Space), and Option C (Combined) with configurable setback/walkway/shading losses |
| **Geospatial / Satellite** | Static iframe embeds for 10 hubs only | Interactive Leaflet map with OSM Nominatim geocoding, Overpass API real building footprints, polygon drawing, area/distance measurement, radius candidate filtering, and transparent provenance labels |
| **AI Chat** | Rule-based widget (`intent.ts`) without project DB context | Persistent multi-conversation AI chat bound to user-selected saved projects, supporting optional OpenAI/Gemini backend keys with honest deterministic fallback |
| **Airtable & Sheets** | Sheets only (hardcoded for site leads/traffic); no Airtable | Full configurable integration hub for Google Sheets, Airtable, and Jira with live connection testing and sync logs |
