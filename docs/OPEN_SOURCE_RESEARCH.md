# Open-Source Solar Intelligence Repository Research

**Research Date:** 2026-12-01  
**Target Product:** Solariq (`virya-solar-intelligence`) by Virya Tech

---

## 1. Executive Summary

Five open-source solar and geospatial repositories were audited across READMEs, architecture docs, licenses, dependency manifests, and source modules. Rather than blindly cloning or creating monolithic dependencies on Python/Streamlit/Ruby stacks, **Solariq** selectively adapts their strongest, legally compatible methodologies into a unified, independently deployable TypeScript + React + Node.js platform.

---

## 2. Repository Audit Matrix

| # | Repository | Primary Stack | License | Core Strengths | Compatibility & Decision |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | [tanisheesh/SolarSight](https://github.com/tanisheesh/SolarSight) | Python, Streamlit, GeoPandas, GEE, Folium | **GPL-3.0** | Multi-mirror Overpass rooftop extraction (`way` + `relation`), building classification, longest-edge azimuth estimation, building-type usable area ratios (`0.70`/`0.75`/`0.80`), 5-factor suitability scoring (`High`/`Medium`/`Low` + priority rank), GeoJSON/CSV export, building comparison | **Concepts Adapted (Clean-Room TypeScript)** — GPL-3.0 prohibits copying source code verbatim into non-GPL apps; all algorithms & multi-mirror OSM extraction patterns are cleanly re-implemented in TypeScript. |
| 2 | [deepanshgandhi/Watts-Up](https://github.com/deepanshgandhi/Watts-Up) | TypeScript + Python FastAPI, SegFormer, NASA POWER, Gemini | **No License Specified** | Anonymous NASA POWER climatology API (`ALLSKY_SFC_SW_DWN` peak sun hours & `T2M` temp), obstacle-based shading/soiling model, 0–100 Solar Score, Gemini bill text extraction fallback | **API & Methodology Referenced** — Integrated live anonymous NASA POWER climatology API (`power.larc.nasa.gov`) and deterministic obstacle/soiling logic without copying un-licensed source code. |
| 3 | [Divyadhole/solar-roi-calculator](https://github.com/Divyadhole/solar-roi-calculator) | Python, Streamlit, Pandas, SciPy | **No License Specified** | LCOE (`Net Cost / Lifetime Production kWh`), Discounted Payback Period, 2D IRR Sensitivity Matrix (Tariff vs. Capex/W), Tornado swing analysis | **Financial Formulas Adapted** — Added LCOE (`₹/kWh`), Discounted Payback Period, and 2D Tariff × Capex Sensitivity Matrix to Solariq's financial engine. |
| 4 | [jlourencoo/solar-intelligence-platform](https://github.com/jlourencoo/solar-intelligence-platform) | Python, Polars, Prophet, Chronos, N-HiTS, MLflow | **Apache-2.0** (Permissive) | Low / Base / High (`×0.9` / `×1.0` / `×1.1`) yield scenario bands, anomaly degradation risk awareness, annualized ROI extrapolation | **Scenario Methodology Adopted** — Integrated Conservative (`0.9×`), Base (`1.0×`), and Optimistic (`1.1×`) financial & generation scenario bands. |
| 5 | [solectrus/solectrus](https://github.com/solectrus/solectrus) | Ruby on Rails, ViewComponent, InfluxDB, Stimulus | **AGPL-3.0** | Self-hosted real-time inverter/battery telemetry dashboard, amortization progress UI, daily energy-balance cards | **Rejected for Code Reuse** — AGPL-3.0 network copyleft is incompatible; InfluxDB live-telemetry stack is out of scope for pre-installation feasibility modeling. |

---

## 3. Detailed Repository Findings

### 3.1 `tanisheesh/SolarSight` (GPL-3.0)
- **Inspected Modules:** `README.md`, `building_detection/osm_integration.py`, `building_detection/building_extractor.py`, `building_detection/cv_detection.py`, `rooftop_analysis/rooftop_analyzer.py`, `rooftop_analysis/panel_optimizer.py`, `rooftop_analysis/shading_calculator.py`, `precision_analysis/precision_scorer.py`, `suitability_analysis/scoring.py`, `streamlit_app/_pages/data_extraction.py`, `streamlit_app/_pages/building_explorer.py`, `data_extraction/sentinel2_extractor.py`, `data_extraction/modis_extractor.py`.
- **Key Findings on Rooftop Data & Extraction Tools:**
  - **OSM Rooftop Extractor (`osm_integration.py`):** Queries **3 Overpass mirrors** (`overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru/osm/tools/overpass/api/interpreter`) to mitigate public Overpass timeouts. Parses both `way` polygons and `relation` multipolygons (buildings with internal courtyards), extracts `height` and `building:levels`, and classifies buildings into `residential`, `commercial`, `industrial`, and `institutional` using OSM tags and footprint area thresholds (`> 5,000 m²` commercial, `> 1,000 m²` institutional).
  - **CV Building Detection (`cv_detection.py`):** Uses Sentinel-2 Red (`B4`) and NIR (`B8`) bands to compute NDVI (`(NIR - Red) / (NIR + Red)`), thresholding `< 0.2` for built-up masks combined with Canny edge detection (`skimage`) and morphological cleanup.
  - **Rooftop Geometry & Usable Ratios (`rooftop_analyzer.py`):**
    - Estimates roof azimuth from the **longest polygon exterior edge** (`arctan2(dx, dy) % 360`).
    - Applies building-type usable area factors: `residential: 0.70`, `commercial: 0.75`, `industrial: 0.80`, `institutional: 0.70`, `unknown: 0.65`.
  - **Suitability Scoring & Ranking (`precision_scorer.py`):** Computes a 5-factor weighted score:
    - `solar_irradiance` (`0.35`), `cloud_frequency` (`0.20`), `rooftop_area` (`0.15`), `accessibility` (`0.15`), `structural_quality` (`0.15`).
    - Classifies sites into **High (`>= 0.70`)**, **Medium (`>= 0.40`)**, and **Low (`< 0.40`)** tiers with numeric Priority Ranks.
  - **Building Explorer & Export (`building_explorer.py`):** Supports searching, filtering by class/type, sorting by priority rank/area/kWh, and side-by-side comparison of up to 4 buildings.
- **Technical Limitations Identified:**
  - Requires heavy Python GIS runtime (`geopandas`, `rasterio`, `GDAL`, `shapely`) plus authenticated Google Earth Engine (`earthengine-api`) service credentials for Sentinel-2/MODIS rasters.
  - Noticeably, `streamlit_app/_pages/data_extraction.py` falls back to synthetic random matrices (`np.random.rand`) for MODIS preview in demo mode — **explicitly rejected** in Solariq to uphold our strict no-fabricated-data rule.
  - Longest-edge azimuth and building-type structural proxies are 2D heuristics, not verified 3D LiDAR/structural audits.

### 3.2 `deepanshgandhi/Watts-Up` (No Explicit License)
- **Inspected Modules:** `README.md`, `algorithm.md`, `business_logic/solar_calculations.py`, `business_logic/financial_analysis.py`, `business_logic/bill_extractor.py`.
- **Reusable Concepts:**
  - **NASA POWER Climatology API:** Free, anonymous REST endpoint (`https://power.larc.nasa.gov/api/temporal/climatology/point`) returning `ALLSKY_SFC_SW_DWN` (peak sun hours `kWh/m²/day`) and `T2M` (2m ambient temperature °C) with coordinate-rounded caching (3 decimal places).
  - **Obstacle & Soiling Modeling:** Explicit deterministic penalties for chimneys, skylights, HVAC units, and nearby trees.
  - **Multi-Source Architecture:** Clean separation between user-drawn polygons (high confidence) and automated estimation (lower confidence).
- **Rejected Approaches:**
  - US-specific EIA retail rate API & 30% US Federal ITC (replaced with Virya Tech's verified Indian 15-state DISCOM tariffs, PM Surya Ghar DBT, and Section 32 40% Accelerated Depreciation).
  - SegFormer PyTorch inference dependency (too heavy for Vercel serverless; replaced with OSM Overpass + interactive Leaflet polygon drawing).

### 3.3 `Divyadhole/solar-roi-calculator` (No Explicit License)
- **Inspected Modules:** `README.md`, `src/financial_model.py`, `src/sensitivity.py`.
- **Reusable Financial Metrics:**
  - **Discounted Payback Period:** Year when cumulative discounted cashflows (`netCF / (1 + WACC)^year`) turn positive.
  - **Levelized Cost of Energy (LCOE):** `Net Investment / Total 20-Year Generation (kWh)` (or discounted equivalent).
  - **2D Sensitivity Stress-Test Matrix:** Evaluates IRR / Payback sensitivity across variations in electricity tariff (`-20%` to `+20%`) and Capex (`-15%` to `+15%`).

### 3.4 `jlourencoo/solar-intelligence-platform` (Apache-2.0)
- **Inspected Modules:** `README.md`, `RESULTS.md`.
- **Reusable Concepts:**
  - **Conservative / Base / Optimistic Scenario Bands:** `0.9×`, `1.0×`, `1.1×` yield sensitivity to quantify weather/soiling variance on payback and lifetime savings.
- **Rejected Approaches:**
  - PyTorch/Chronos/N-HiTS/MLflow 15-minute sensor forecasting stack (requires historical smart-meter datasets rather than pre-construction site feasibility).

### 3.5 `solectrus/solectrus` (AGPL-3.0)
- **Inspected Modules:** `README.md`, directory tree (`app/components/amortization/*`).
- **Decision:** **Rejected for any code reuse** due to AGPL-3.0 copyleft and Ruby/InfluxDB architecture; reviewed strictly for amortization & energy-balance KPI presentation inspiration.

---

## 4. Integration Strategy in Solariq

| Capability | Source Inspiration | Implementation in Solariq |
| :--- | :--- | :--- |
| **3-Mirror Overpass Building & Multipolygon Extractor** | `SolarSight` (`osm_integration.py`) | [geospatialService.ts](file:///d:/Study/Project%20Wants/Trustgrid/virya-solar-intelligence/backend/src/services/geospatialService.ts) — Queries `overpass-api.de`, `overpass.kumi.systems`, and `maps.mail.ru` mirror; parses `way` + `relation` multipolygons, `height`, `levels`, classification, and longest-edge roof azimuth. |
| **Live Satellite Solar Resource (Irradiance & Temp)** | `Watts-Up` (`solar_data.py`) | [geospatialService.ts](file:///d:/Study/Project%20Wants/Trustgrid/virya-solar-intelligence/backend/src/services/geospatialService.ts) — Queries anonymous NASA POWER Climatology API (`ALLSKY_SFC_SW_DWN`, `T2M`) with coordinate caching and clear attribution. |
| **Per-Building Suitability Scoring, Ranking & Compare** | `SolarSight` (`precision_scorer.py`, `rooftop_analyzer.py`, `building_explorer.py`) | [solarEngine.ts](file:///d:/Study/Project%20Wants/Trustgrid/virya-solar-intelligence/shared/solarEngine.ts) & [SatelliteDashboardPage.tsx](file:///d:/Study/Project%20Wants/Trustgrid/virya-solar-intelligence/frontend/src/pages/SatelliteDashboardPage.tsx) — Building-type usable area factors, 5-factor suitability score (`High`/`Medium`/`Low`), priority rank, side-by-side up-to-4 building comparator, and GeoJSON / CSV rooftop data export. |
| **LCOE, Discounted Payback & Sensitivity Matrix** | `solar-roi-calculator` + `solar-intelligence-platform` | [solarEngine.ts](file:///d:/Study/Project%20Wants/Trustgrid/virya-solar-intelligence/shared/solarEngine.ts) — Computes `lcoeInrPerKwh`, `discountedPaybackYears`, `scenarios` (`Conservative 0.9×`, `Base 1.0×`, `Optimistic 1.1×`), and 2D Tariff × Capex sensitivity matrix. |
