import { config } from '../config.js';
import {
  BUILDING_USABLE_FACTORS,
  computeGeodesicAreaSqm,
  computePolygonPerimeterM,
  estimateLongestEdgeAzimuth,
  round2,
  scoreBuildingSuitability,
  type BuildingClassification,
} from '../../../shared/solarEngine.js';

export interface GeocodeSearchResult {
  displayName: string;
  latitude: number;
  longitude: number;
  city?: string;
  district?: string;
  state?: string;
  postcode?: string;
  country?: string;
  source: 'OpenStreetMap Nominatim';
}

export interface NasaPowerSolarResource {
  latitude: number;
  longitude: number;
  peakSunHoursDaily: number;
  annualIrradianceKwhSqm: number;
  avgAmbientTempC: number | null;
  derivedYieldPerKw: number; // peakSunHoursDaily * 365 * 0.78 PR
  providerStatus: 'live' | 'fallback';
  source: string;
  note: string;
}

export interface BuildingFootprint {
  id: string;
  osmType: 'way' | 'relation';
  osmId: number;
  name: string;
  buildingType: string;
  classification: BuildingClassification;
  zoneType: 'rooftop' | 'open_space';
  heightMeters: number | null;
  levels: number | null;
  estimatedAzimuthDeg: number;
  usableAreaFactor: number;
  usableAreaSqm: number;
  suitabilityScore: number;
  suitabilityClass: 'high' | 'medium' | 'low';
  priorityRank: number;
  coordinates: [number, number][]; // [lat, lng]
  areaSqm: number;
  perimeterM: number;
  center: [number, number];
  source: 'OpenStreetMap Overpass API';
}

// Polite in-memory caches + 1-req/sec Nominatim throttle
const searchCache = new Map<string, { expires: number; data: GeocodeSearchResult[] }>();
const footprintCache = new Map<string, { expires: number; data: BuildingFootprint[] }>();
const nasaCache = new Map<string, { expires: number; data: NasaPowerSolarResource }>();
let lastNominatimCall = 0;

async function throttleNominatim() {
  const now = Date.now();
  const wait = Math.max(0, 1050 - (now - lastNominatimCall));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimCall = Date.now();
}

export async function geocodeSearch(query: string): Promise<{
  results: GeocodeSearchResult[];
  providerStatus: 'live' | 'unavailable';
  note?: string;
}> {
  const clean = query.trim();
  if (!clean) return { results: [], providerStatus: 'live' };

  const cacheKey = clean.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return { results: cached.data, providerStatus: 'live' };
  }

  try {
    await throttleNominatim();
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(
      clean,
    )}`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': config.geo.userAgent,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) {
      return {
        results: [],
        providerStatus: 'unavailable',
        note: `Nominatim returned HTTP ${resp.status}. You can enter GPS latitude/longitude directly.`,
      };
    }

    const raw = (await resp.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
      address?: Record<string, string>;
    }>;

    const results: GeocodeSearchResult[] = raw.map((item) => ({
      displayName: item.display_name,
      latitude: Number(item.lat),
      longitude: Number(item.lon),
      city: item.address?.city || item.address?.town || item.address?.village,
      district: item.address?.state_district || item.address?.county,
      state: item.address?.state,
      postcode: item.address?.postcode,
      country: item.address?.country,
      source: 'OpenStreetMap Nominatim',
    }));

    searchCache.set(cacheKey, { expires: Date.now() + 1000 * 60 * 30, data: results });
    return { results, providerStatus: 'live' };
  } catch (err) {
    return {
      results: [],
      providerStatus: 'unavailable',
      note: `Geocoding request failed (${(err as Error).message}). Enter coordinates directly on the map.`,
    };
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<GeocodeSearchResult | null> {
  try {
    await throttleNominatim();
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${lat}&lon=${lng}`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': config.geo.userAgent,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const item = (await resp.json()) as {
      display_name?: string;
      lat?: string;
      lon?: string;
      address?: Record<string, string>;
    };
    if (!item.display_name) return null;
    return {
      displayName: item.display_name,
      latitude: Number(item.lat || lat),
      longitude: Number(item.lon || lng),
      city: item.address?.city || item.address?.town || item.address?.village,
      district: item.address?.state_district || item.address?.county,
      state: item.address?.state,
      postcode: item.address?.postcode,
      country: item.address?.country,
      source: 'OpenStreetMap Nominatim',
    };
  } catch {
    return null;
  }
}

/**
 * Fetches live anonymous climatology irradiance & temperature from NASA POWER
 * (methodology referenced from Watts-Up solar_data.py).
 */
export async function fetchNasaPowerSolarResource(
  lat: number,
  lng: number,
): Promise<NasaPowerSolarResource> {
  const latR = Number(lat.toFixed(3));
  const lngR = Number(lng.toFixed(3));
  const cacheKey = `${latR},${lngR}`;
  const cached = nasaCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return cached.data;
  }

  try {
    const url = `https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=ALLSKY_SFC_SW_DWN,T2M&community=RE&longitude=${lngR}&latitude=${latR}&format=JSON`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': config.geo.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = (await resp.json()) as {
      properties?: {
        parameter?: {
          ALLSKY_SFC_SW_DWN?: { ANN?: number };
          T2M?: { ANN?: number };
        };
      };
    };

    const psh = Number(json.properties?.parameter?.ALLSKY_SFC_SW_DWN?.ANN);
    const t2m = Number(json.properties?.parameter?.T2M?.ANN);

    if (!Number.isFinite(psh) || psh <= 0) throw new Error('Invalid irradiance reading');

    const annualIrr = Math.round(psh * 365);
    // Standard PV Performance Ratio ~0.78 -> annual kWh/kWp
    const derivedYieldPerKw = Math.round(psh * 365 * 0.78);
    const result: NasaPowerSolarResource = {
      latitude: latR,
      longitude: lngR,
      peakSunHoursDaily: round2(psh),
      annualIrradianceKwhSqm: annualIrr,
      avgAmbientTempC: Number.isFinite(t2m) ? round2(t2m) : null,
      derivedYieldPerKw,
      providerStatus: 'live',
      source: 'NASA POWER Climatology API (ALLSKY_SFC_SW_DWN, T2M)',
      note: `Live NASA POWER satellite climatology at (${latR}, ${lngR}): ${round2(psh)} kWh/m²/day peak sun hours (${derivedYieldPerKw} kWh/kWp/yr @ 0.78 PR).`,
    };
    nasaCache.set(cacheKey, { expires: Date.now() + 1000 * 60 * 60 * 12, data: result });
    return result;
  } catch (err) {
    return {
      latitude: latR,
      longitude: lngR,
      peakSunHoursDaily: 5.1,
      annualIrradianceKwhSqm: 1862,
      avgAmbientTempC: null,
      derivedYieldPerKw: 1450,
      providerStatus: 'fallback',
      source: 'Virya CleanTech India Baseline (NASA POWER unavailable)',
      note: `NASA POWER request fell back to India baseline (${(err as Error).message}). Using 5.1 kWh/m²/day (~1,450 kWh/kWp/yr).`,
    };
  }
}

function classifyOsmFootprint(
  buildingTag: string | undefined,
  isOpenSpace: boolean,
  areaSqm: number,
): BuildingClassification {
  if (isOpenSpace) return 'open_space';
  const t = (buildingTag || 'yes').toLowerCase();
  if (/house|residential|apartments|detached|terrace|bungalow|dormitory/.test(t)) return 'residential';
  if (/commercial|retail|office|shop|mall|hotel|supermarket/.test(t)) return 'commercial';
  if (/industrial|warehouse|factory|manufacture|shed|hangar/.test(t)) return 'industrial';
  if (/school|hospital|university|government|public|college|civic/.test(t)) return 'institutional';
  if (areaSqm > 5000) return 'commercial';
  if (areaSqm > 1000) return 'institutional';
  return 'residential';
}

function parseOptionalNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.toLowerCase().replace(/m|ft/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export async function fetchBuildingFootprints(
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<{
  footprints: BuildingFootprint[];
  solarResource: NasaPowerSolarResource;
  providerStatus: 'live' | 'unavailable';
  note: string;
}> {
  const safeRadius = Math.max(50, Math.min(1500, Math.round(radiusMeters)));
  const solarResource = await fetchNasaPowerSolarResource(lat, lng);

  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)},${safeRadius}`;
  const cached = footprintCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return {
      footprints: cached.data,
      solarResource,
      providerStatus: 'live',
      note: `Loaded ${cached.data.length} cached OpenStreetMap footprint(s) within ${safeRadius}m.`,
    };
  }

  // Convert center + radius to fast bounding box
  const latDelta = safeRadius / 111320;
  const lonDelta = safeRadius / (111320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const minLat = (lat - latDelta).toFixed(6);
  const minLon = (lng - lonDelta).toFixed(6);
  const maxLat = (lat + latDelta).toFixed(6);
  const maxLon = (lng + lonDelta).toFixed(6);
  const bbox = `${minLat},${minLon},${maxLat},${maxLon}`;

  type OsmElement = {
    type: 'node' | 'way' | 'relation';
    id: number;
    lat?: number;
    lon?: number;
    nodes?: number[];
    tags?: Record<string, string>;
    geometry?: Array<{ lat: number; lon: number }>;
    members?: Array<{ role?: string; ref?: number; type?: string; geometry?: Array<{ lat: number; lon: number }> }>;
  };

  let data: { elements?: OsmElement[] } | null = null;
  let sourceLabel: 'OpenStreetMap Overpass API' | 'OpenStreetMap Core Map API' = 'OpenStreetMap Core Map API';
  let lastErr = '';

  // 1. Fast path for <= 600m radius: OSM Core API /api/0.6/map.json (avoids overloaded Overpass mirrors)
  if (safeRadius <= 600) {
    try {
      const osmMapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${minLon},${minLat},${maxLon},${maxLat}`;
      const resp = await fetch(osmMapUrl, {
        headers: { 'User-Agent': config.geo.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(9000),
      });
      if (resp.ok) {
        const raw = (await resp.json()) as { elements?: OsmElement[] };
        const nodeMap = new Map<number, { lat: number; lon: number }>();
        for (const el of raw.elements || []) {
          if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
            nodeMap.set(el.id, { lat: el.lat, lon: el.lon });
          }
        }
        const resolvedWays: OsmElement[] = [];
        for (const el of raw.elements || []) {
          if (
            el.type === 'way' &&
            el.tags &&
            (el.tags.building || el.tags.amenity === 'parking' || /commercial|industrial/.test(el.tags.landuse || '')) &&
            Array.isArray(el.nodes)
          ) {
            const geom = el.nodes
              .map((nid) => nodeMap.get(nid))
              .filter((pt): pt is { lat: number; lon: number } => Boolean(pt));
            if (geom.length >= 3) {
              resolvedWays.push({ ...el, geometry: geom });
            }
          }
        }
        data = { elements: resolvedWays };
      } else {
        lastErr = `OSM Map API HTTP ${resp.status}`;
      }
    } catch (err) {
      lastErr = (err as Error).message;
    }
  }

  // 2. Fallback or large radius (>600m): 3 Overpass mirrors
  if (!data) {
    sourceLabel = 'OpenStreetMap Overpass API';
    const query = `[out:json][timeout:15];
(
  way["building"](${bbox});
  way["amenity"="parking"](${bbox});
  way["landuse"~"commercial|industrial"](${bbox});
);
out body geom qt 140;`;

    const endpoints = [
      config.geo.overpassUrl,
      'https://overpass.kumi.systems/api/interpreter',
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    ];

    for (const endpoint of endpoints) {
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': config.geo.userAgent,
          },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(10000),
        });
        if (!resp.ok) {
          lastErr = `HTTP ${resp.status}`;
          continue;
        }
        data = (await resp.json()) as { elements?: OsmElement[] };
        break;
      } catch (err) {
        lastErr = (err as Error).message;
      }
    }
  }

  if (!data) {
    return {
      footprints: [],
      solarResource,
      providerStatus: 'unavailable',
      note: `All OpenStreetMap rooftop endpoints timed out or failed (${lastErr}). Manual polygon drawing & NASA POWER resource data remain active.`,
    };
  }

  const rawFootprints: Omit<BuildingFootprint, 'priorityRank'>[] = [];

  for (const el of data.elements || []) {
    let coords: [number, number][] = [];
    if (el.type === 'way' && el.geometry && el.geometry.length >= 3) {
      coords = el.geometry.map((pt) => [pt.lat, pt.lon]);
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      const outer = el.members.find((m) => m.role === 'outer' && Array.isArray(m.geometry) && m.geometry.length >= 3);
      if (outer?.geometry) {
        coords = outer.geometry.map((pt) => [pt.lat, pt.lon]);
      }
    }

    if (coords.length < 3) continue;
    const areaSqm = computeGeodesicAreaSqm(coords);
    if (areaSqm < 15) continue;

    const isBuilding = Boolean(el.tags?.building);
    const classification = classifyOsmFootprint(el.tags?.building, !isBuilding, areaSqm);
    const usableAreaFactor = BUILDING_USABLE_FACTORS[classification];
    const usableAreaSqm = round2(areaSqm * usableAreaFactor);
    const heightMeters = parseOptionalNumber(el.tags?.height);
    const levels = parseOptionalNumber(el.tags?.['building:levels']);
    const estimatedAzimuthDeg = estimateLongestEdgeAzimuth(coords);

    const scored = scoreBuildingSuitability({
      areaSqm,
      classification,
      peakSunHoursDaily: solarResource.peakSunHoursDaily,
      heightMeters,
    });

    const sumLat = coords.reduce((s, c) => s + c[0], 0);
    const sumLng = coords.reduce((s, c) => s + c[1], 0);

    rawFootprints.push({
      id: `osm_${el.type}_${el.id}`,
      osmType: el.type === 'relation' ? 'relation' : 'way',
      osmId: el.id,
      name: el.tags?.name || (isBuilding ? `${classification.toUpperCase()} #${el.id}` : `Open Parcel #${el.id}`),
      buildingType: el.tags?.building || el.tags?.amenity || el.tags?.landuse || 'structure',
      classification,
      zoneType: isBuilding ? 'rooftop' : 'open_space',
      heightMeters,
      levels: levels !== null ? Math.round(levels) : null,
      estimatedAzimuthDeg,
      usableAreaFactor,
      usableAreaSqm,
      suitabilityScore: scored.suitabilityScore,
      suitabilityClass: scored.suitabilityClass,
      coordinates: coords,
      areaSqm: round2(areaSqm),
      perimeterM: computePolygonPerimeterM(coords, true),
      center: [
        round2((sumLat / coords.length) * 10000) / 10000,
        round2((sumLng / coords.length) * 10000) / 10000,
      ],
      source: sourceLabel as any,
    });
  }

  // Sort by suitability score desc, then usable area desc, and assign Priority Rank
  const footprints: BuildingFootprint[] = rawFootprints
    .sort((a, b) => b.suitabilityScore - a.suitabilityScore || b.usableAreaSqm - a.usableAreaSqm)
    .map((fp, idx) => ({ ...fp, priorityRank: idx + 1 }));

  footprintCache.set(cacheKey, { expires: Date.now() + 1000 * 60 * 15, data: footprints });
  return {
    footprints,
    solarResource,
    providerStatus: 'live',
    note:
      footprints.length > 0
        ? `Retrieved & scored ${footprints.length} OpenStreetMap footprint(s) within ${safeRadius}m (ranked by 5-factor SolarSight suitability model + NASA POWER ${solarResource.peakSunHoursDaily} PSH).`
        : `No mapped OpenStreetMap footprints found within ${safeRadius}m. Use the polygon draw tool to trace rooftops or open spaces manually.`,
  };
}
