# Solariq — Standalone Solar Intelligence Platform (by Virya Tech)

**Solariq** is an independent, full-stack CleanTech solar intelligence, ROI modeling, BOQ analysis, and geospatial rooftop assessment platform built around Virya Tech's design system and CleanTech engineering formulas.

> **Audit Reference:** See [docs/REFERENCE_ANALYSIS.md](docs/REFERENCE_ANALYSIS.md) for the complete technical and visual audit of the Virya CleanTech reference workspace.

---

## 1. Product Architecture & Folder Structure

```text
virya-solar-intelligence/
├── api/
│   └── index.ts                 # Vercel Serverless Function entrypoint wrapping Express app
├── backend/
│   ├── src/
│   │   ├── db/
│   │   │   ├── schema.sql       # Unified SQLite / PostgreSQL schema
│   │   │   └── index.ts         # Dual-driver adapter (node:sqlite locally, Neon PostgreSQL in prod)
│   │   ├── middleware/
│   │   │   └── auth.ts          # HMAC-SHA256 HttpOnly cookie authentication & user isolation
│   │   ├── routes/              # auth, projects, uploads, chat, reports, geo, schemes, integrations
│   │   ├── services/            # ocrService, aiService, geospatialService, integrationsService
│   │   ├── config.ts
│   │   ├── app.ts
│   │   └── server.ts
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/
│   │   ├── components/          # AppLayout, BrandMark, ProjectionCharts
│   │   ├── context/             # AuthContext
│   │   ├── lib/                 # api.ts, utils.ts
│   │   ├── pages/               # Dashboard, Residential, Commercial, Satellite, Chat, Projects, Reports, Schemes, Integrations, Settings, Auth
│   │   ├── styles/              # Virya dark-emerald Tailwind tokens & print report CSS
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── public/favicon.svg
│   ├── index.html
│   ├── tailwind.config.js
│   ├── vite.config.ts
│   └── package.json
├── shared/
│   └── solarEngine.ts           # Single-source-of-truth solar, BOQ, ROI, 20-year cashflow & geodesic engine
├── docs/
│   └── REFERENCE_ANALYSIS.md    # Complete Phase 1 audit documentation
├── tests/
│   ├── solarEngine.test.ts      # Unit tests for solar formulas, subsidies, BOQ & geodesic areas
│   └── api.test.ts              # End-to-end HTTP API & persistence integration tests
├── .env.example
├── .gitignore
├── package.json
└── vercel.json
```

---

## 2. Technology Stack

- **Frontend:** React 18, TypeScript, Vite 5, Tailwind CSS 3.4, React Router v6, Recharts, Leaflet + React-Leaflet, Lucide Icons.
- **Backend:** Node.js 22+, Express 4, Zod validation, Multer uploads, Helmet, Rate Limiter, `bcryptjs`, HMAC-SHA256 `HttpOnly` cookies.
- **OCR & Document Extraction:** `tesseract.js` (images), `pdf-parse` (PDF), `xlsx` (Excel/CSV BOQs).
- **Database:** Built-in `node:sqlite` (`DatabaseSync`) for zero-config local execution; `@neondatabase/serverless` PostgreSQL when `DATABASE_URL` is configured.
- **Geospatial & Satellite:** Leaflet, OpenStreetMap Nominatim (geocoding), Overpass API (2D building & landuse footprints), Esri World Imagery / OpenStreetMap / OpenTopoMap tile layers.

---

## 3. Local Development Setup

### Prerequisites
- Node.js `>= 22.0.0`
- npm `>= 10.0.0`

### Installation & Configuration
```bash
cd virya-solar-intelligence
cp .env.example .env
npm run install:all
```

### Run Locally (Backend API on `:4000` + Frontend Vite on `:5173`)
```bash
npm run dev
```
- **Local Web App URL:** `http://localhost:5173`
- **Local Backend Health Check:** `http://localhost:4000/api/health`
- **Demo Evaluation Credentials:** `demo@solariq.viryacleantech.com` / `SolarIQ2026!` (or click **One-Click Demo Evaluation Sign-In** on `/login`, or register your own account).

---

## 4. Environment Variables

See `.env.example`:
- `SESSION_SECRET`: 32+ byte secret for HMAC-SHA256 cookie signing.
- `DATABASE_URL`: Leave blank locally to use SQLite (`backend/data/solariq.db`); set to a Neon/PostgreSQL URL for production.
- `AI_PROVIDER`: `none` (grounded deterministic engineering mode) | `openai` | `gemini`.
- `OPENAI_API_KEY` / `GEMINI_API_KEY`: Backend-only AI provider keys (never prefixed with `VITE_`).
- `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `SHEETS_SPREADSHEET_ID`, `SHEETS_TAB`: Google Sheets service account export.
- `AIRTABLE_API_KEY`, `AIRTABLE_BASE_ID`, `AIRTABLE_TABLE_NAME`: Airtable REST sync.
- `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY`: Optional Jira issue creation.

---

## 5. Solar Calculation, ROI & 20-Year Projection Methodology

All calculations live in `shared/solarEngine.ts`:
- **Consumption & Sizing:** `monthlyUnits = monthlyUnitsKwh || round(monthlyBill / tariff)`. Default Indian PV yield `1,450 kWh/kWp/yr` (state-specific from `1,360` to `1,580 kWh/kWp/yr`), adjusted by shading and orientation factors.
- **Panel Technology & Area:**
  - Rigid TOPCon 550Wp (`4.5 m²/kWp`, ₹52,000/kW)
  - Solar Paai Flexible CIGS 380Wp (`5.2 m²/kWp`, 2.9 kg/m², ₹64,000/kW)
  - Mono PERC 540Wp (`4.7 m²/kWp`, ₹49,000/kW)
  - HJT 580Wp (`4.3 m²/kWp`, ₹56,000/kW)
- **Residential Subsidies:** PM Surya Ghar DBT (₹30k for 1 kW, ₹60k for 2 kW, ₹78k cap for 3+ kW) + verified State Top-Ups (e.g., UP up to ₹30k). Never applied unless grid-connected residential eligibility is confirmed.
- **Commercial Space & Tax Shield:** Separate Rooftop (default 18% setback deduction) & Open Space (default 25–28% row-spacing deduction) + Combined mode; Section 32 `40%` Accelerated Depreciation at configurable corporate tax rate (`26%` default = `10.4%` Year-1 tax shield); BESS energy (`kWh`) vs inverter power (`kW`) separation.
- **Financial Distinctions:**
  - **Simple ROI (%)**: `(Year 1 Net Savings / Net Investment) × 100`
  - **Simple Payback (yrs)**: `Net Investment / Year 1 Net Savings`
  - **Cashflow Payback & Break-Even Year**: Exact year & fractional month when `Cumulative Net Cash Flow >= 0` (including `5%/yr` tariff escalation, `0.45–0.7%/yr` PV degradation, and `₹650–₹850/kW/yr` O&M escalating `3%/yr`).
  - **IRR (%) & NPV (₹)**: Discounted cashflow metrics over the 20-year horizon.

---

## 6. Testing & Verification

```bash
npm run typecheck
npm run build
npm run test:engine
npm run test:api
```

---

## 7. Known Limitations

1. **OCR Accuracy:** Image OCR (`tesseract.js`) and scanned PDFs depend on image clarity; extracted values are marked unverified until explicitly confirmed by the user.
2. **Satellite Imagery & OSM Footprints:** Public Esri World Imagery and OpenStreetMap Overpass building polygons provide 2D horizontal estimates only. They do **not** verify roof structural load capacity, seasonal shading, electrical transformer headroom, or legal/CEIG permits.
3. **External Integrations:** AI LLM chat, Google Sheets, Airtable, and Jira require valid backend or per-user credentials. Without LLM keys, AI chat operates in transparent deterministic grounding mode using saved database records.
4. **Local SQLite Ephemerality on Serverless:** Vercel serverless functions are stateless; configure `DATABASE_URL` (Neon/PostgreSQL) before deploying to Vercel.
