import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Circle as LeafletCircle,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Download,
  FileText,
  Layers,
  MapPin,
  Pencil,
  Plus,
  Ruler,
  Save,
  Search,
  Sun,
  Trash2,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useTheme } from '@/context/ThemeContext';
import {
  DISCOM_TARIFFS,
  PANEL_TECHNOLOGIES,
  calculateSatelliteSolar,
  computeGeodesicAreaSqm,
  computePolygonPerimeterM,
  haversineDistanceM,
  round2,
  sqmToSqft,
  type PanelTechnologyId,
  type SatellitePolygonInput,
  type SpaceOptionMode,
} from '@shared/solarEngine';
import { apiRequest, formatInr, formatNumber } from '@/lib/api';

// Fix default Leaflet marker icon paths in Vite bundles
const markerIcon = new L.Icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

interface OsmFootprint {
  id: string;
  name: string;
  buildingType: string;
  classification: string;
  zoneType: 'rooftop' | 'open_space';
  heightMeters: number | null;
  levels: number | null;
  estimatedAzimuthDeg: number;
  usableAreaFactor: number;
  usableAreaSqm: number;
  suitabilityScore: number;
  suitabilityClass: 'high' | 'medium' | 'low';
  priorityRank: number;
  coordinates: [number, number][];
  areaSqm: number;
  perimeterM: number;
  center: [number, number];
  source: string;
}

interface NasaSolarResource {
  peakSunHoursDaily: number;
  annualIrradianceKwhSqm: number;
  avgAmbientTempC: number | null;
  derivedYieldPerKw: number;
  providerStatus: 'live' | 'fallback';
  source: string;
  note: string;
}

interface GeocodeItem {
  displayName: string;
  latitude: number;
  longitude: number;
  city?: string;
  state?: string;
  postcode?: string;
}

const MAP_LAYERS = {
  satellite: {
    label: 'Satellite / Aerial (Esri World Imagery)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, USDA, USGS',
    termsNote: 'Public Esri World Imagery basemap for visual site context; resolution & capture date vary by region.',
  },
  osm: {
    label: 'OpenStreetMap Standard',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    termsNote: 'Community-maintained OpenStreetMap street & building vector tiles.',
  },
  topo: {
    label: 'OpenTopoMap Terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors, SRTM | Style: © OpenTopoMap',
    termsNote: 'Topographic elevation contours for slope & terrain screening.',
  },
} as const;

function MapViewportController({ center, zoom }: { center: [number, number]; zoom: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, zoom, { animate: true });
  }, [center, zoom, map]);
  return null;
}

function MapInteractionHandler({
  toolMode,
  onAddPoint,
}: {
  toolMode: 'pan' | 'draw' | 'measure';
  onAddPoint: (latlng: [number, number]) => void;
}) {
  useMapEvents({
    click(e) {
      if (toolMode === 'draw' || toolMode === 'measure') {
        onAddPoint([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
      }
    },
  });
  return null;
}

export default function SatelliteDashboardPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const existingProjectId = searchParams.get('projectId');

  const [projectId, setProjectId] = useState<string | undefined>(existingProjectId || undefined);
  const [siteName, setSiteName] = useState('Bengaluru Industrial & Rooftop Site');
  const [searchQuery, setSearchQuery] = useState('Peenya Industrial Area, Bengaluru');
  const [searchResults, setSearchResults] = useState<GeocodeItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [geoProviderNote, setGeoProviderNote] = useState<string | null>(null);

  const [center, setCenter] = useState<[number, number]>([13.0285, 77.5197]);
  const [zoom, setZoom] = useState(17);
  const [latInput, setLatInput] = useState('13.0285');
  const [lngInput, setLngInput] = useState('77.5197');

  const [mapLayer, setMapLayer] = useState<keyof typeof MAP_LAYERS>('satellite');
  const [tileErrorCount, setTileErrorCount] = useState(0);

  // Interactive Tools
  const [toolMode, setToolMode] = useState<'pan' | 'draw' | 'measure'>('pan');
  const [drawZoneType, setDrawZoneType] = useState<'rooftop' | 'open_space'>('rooftop');
  const [draftPoints, setDraftPoints] = useState<[number, number][]>([]);
  const [measurePoints, setMeasurePoints] = useState<[number, number][]>([]);

  // Analysis Config & Polygons
  const [selectedPolygons, setSelectedPolygons] = useState<SatellitePolygonInput[]>([]);
  const [spaceMode, setSpaceMode] = useState<SpaceOptionMode>('combined');
  const [panelTechId, setPanelTechId] = useState<PanelTechnologyId>('rigid-topcon');
  const [discomKey, setDiscomKey] = useState('karnataka-bescom');
  const [tariffPerKwh, setTariffPerKwh] = useState(9.45);
  const [rooftopUsableFactor, setRooftopUsableFactor] = useState(0.72);
  const [openSpaceUsableFactor, setOpenSpaceUsableFactor] = useState(0.68);

  // Radius & OSM Footprints + NASA POWER Solar Resource
  const [radiusM, setRadiusM] = useState<number>(250);
  const [footprints, setFootprints] = useState<OsmFootprint[]>([]);
  const [solarResource, setSolarResource] = useState<NasaSolarResource | null>(null);
  const [footprintStatus, setFootprintStatus] = useState<string | null>(null);
  const [loadingFootprints, setLoadingFootprints] = useState(false);
  const [minAreaFilter, setMinAreaFilter] = useState<number>(50);
  const [typeFilter, setTypeFilter] = useState<'all' | 'rooftop' | 'open_space'>('all');
  const [suitabilityFilter, setSuitabilityFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all');
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const { isDark } = useTheme();

  useEffect(() => {
    if (!existingProjectId) return;
    apiRequest<{ project: any }>(`/projects/${existingProjectId}`)
      .then(({ project }) => {
        setProjectId(project.id);
        setSiteName(project.title);
        const inp = project.input || {};
        if (inp.latitude && inp.longitude) {
          setCenter([Number(inp.latitude), Number(inp.longitude)]);
          setLatInput(String(inp.latitude));
          setLngInput(String(inp.longitude));
        }
        if (Array.isArray(inp.polygons)) setSelectedPolygons(inp.polygons);
        if (inp.spaceMode) setSpaceMode(inp.spaceMode);
        if (inp.panelTechId) setPanelTechId(inp.panelTechId);
        if (inp.radiusM) setRadiusM(inp.radiusM);
        if (inp.tariffPerKwh) setTariffPerKwh(inp.tariffPerKwh);
      })
      .catch(() => {});
  }, [existingProjectId]);

  useEffect(() => {
    apiRequest<{ solarResource: NasaSolarResource }>(`/geo/solar-resource?lat=${center[0]}&lng=${center[1]}`)
      .then((res) => setSolarResource(res.solarResource))
      .catch(() => {});
  }, [center]);

  const effectiveYieldPerKw =
    solarResource?.providerStatus === 'live'
      ? solarResource.derivedYieldPerKw
      : DISCOM_TARIFFS[discomKey]?.annualYieldPerKw || 1450;

  const solarResult = useMemo(
    () =>
      calculateSatelliteSolar({
        polygons: selectedPolygons,
        spaceMode,
        panelTechId,
        rooftopUsableFactor,
        openSpaceUsableFactor,
        tariffPerKwh,
        annualYieldPerKw: effectiveYieldPerKw,
      }),
    [selectedPolygons, spaceMode, panelTechId, rooftopUsableFactor, openSpaceUsableFactor, tariffPerKwh, effectiveYieldPerKw],
  );

  const filteredFootprints = useMemo(
    () =>
      footprints.filter((f) => {
        if (f.areaSqm < minAreaFilter) return false;
        if (typeFilter !== 'all' && f.zoneType !== typeFilter) return false;
        if (suitabilityFilter !== 'all' && f.suitabilityClass !== suitabilityFilter) return false;
        return true;
      }),
    [footprints, minAreaFilter, typeFilter, suitabilityFilter],
  );

  const radiusClusterStats = useMemo(() => {
    const bldgs = filteredFootprints.filter((f) => f.zoneType === 'rooftop');
    const opens = filteredFootprints.filter((f) => f.zoneType === 'open_space');
    const totalBldgSqm = round2(bldgs.reduce((s, f) => s + f.areaSqm, 0));
    const totalOpenSqm = round2(opens.reduce((s, f) => s + f.areaSqm, 0));
    const totalUsableSqm = round2(filteredFootprints.reduce((s, f) => s + (f.usableAreaSqm || f.areaSqm * 0.72), 0));
    const potentialKw = round2(totalUsableSqm / PANEL_TECHNOLOGIES[panelTechId].areaPerKwSqm);
    const annualKwh = Math.round(potentialKw * effectiveYieldPerKw);
    const annualSavingsInr = Math.round(annualKwh * tariffPerKwh);
    const capexInr = Math.round(potentialKw * PANEL_TECHNOLOGIES[panelTechId].defaultCostPerKwInr);
    return {
      buildingCount: bldgs.length,
      openSpaceCount: opens.length,
      totalBldgSqm,
      totalOpenSqm,
      potentialKw,
      annualKwh,
      annualSavingsInr,
      capexInr,
    };
  }, [filteredFootprints, panelTechId, effectiveYieldPerKw, tariffPerKwh]);

  const measureDistanceM = useMemo(() => {
    if (measurePoints.length < 2) return 0;
    let total = 0;
    for (let i = 0; i < measurePoints.length - 1; i++) {
      total += haversineDistanceM(measurePoints[i], measurePoints[i + 1]);
    }
    return round2(total);
  }, [measurePoints]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setGeoProviderNote(null);
    try {
      const resp = await apiRequest<{ results: GeocodeItem[]; providerStatus: string; note?: string }>(
        `/geo/search?q=${encodeURIComponent(searchQuery)}`,
      );
      setSearchResults(resp.results);
      if (resp.note) setGeoProviderNote(resp.note);
      if (resp.results.length > 0) {
        const first = resp.results[0];
        setCenter([first.latitude, first.longitude]);
        setLatInput(String(first.latitude.toFixed(5)));
        setLngInput(String(first.longitude.toFixed(5)));
        setZoom(18);
      }
    } catch (err) {
      setGeoProviderNote((err as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const applyGpsCoords = () => {
    const lat = Number(latInput);
    const lng = Number(lngInput);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      setCenter([lat, lng]);
      setZoom(18);
    }
  };

  const scanRadiusFootprints = async () => {
    setLoadingFootprints(true);
    setFootprintStatus(null);
    try {
      const resp = await apiRequest<{
        footprints: OsmFootprint[];
        solarResource?: NasaSolarResource;
        providerStatus: string;
        note: string;
      }>(`/geo/footprints?lat=${center[0]}&lng=${center[1]}&radius=${radiusM}`);
      setFootprints(resp.footprints);
      if (resp.solarResource) setSolarResource(resp.solarResource);
      setFootprintStatus(resp.note);
      setCompareIds([]);
    } catch (err) {
      setFootprintStatus(`Footprint query failed: ${(err as Error).message}`);
    } finally {
      setLoadingFootprints(false);
    }
  };

  const toggleCompare = (id: string) => {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 4 ? [...prev, id] : prev,
    );
  };

  const exportGeoJson = () => {
    const fc = {
      type: 'FeatureCollection',
      metadata: {
        exportedAt: new Date().toISOString(),
        center,
        radiusM,
        solarResource,
      },
      features: filteredFootprints.map((fp) => ({
        type: 'Feature',
        properties: {
          id: fp.id,
          name: fp.name,
          classification: fp.classification,
          priorityRank: fp.priorityRank,
          suitabilityScore: fp.suitabilityScore,
          suitabilityClass: fp.suitabilityClass,
          areaSqm: fp.areaSqm,
          usableAreaSqm: fp.usableAreaSqm,
          estimatedAzimuthDeg: fp.estimatedAzimuthDeg,
          estimatedCapacityKw: round2(fp.usableAreaSqm / PANEL_TECHNOLOGIES[panelTechId].areaPerKwSqm),
        },
        geometry: {
          type: 'Polygon',
          coordinates: [fp.coordinates.map(([lat, lng]) => [lng, lat])],
        },
      })),
    };
    const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `solariq-rooftops-${center[0].toFixed(3)}-${center[1].toFixed(3)}.geojson`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const headers = [
      'PriorityRank',
      'ID',
      'Name',
      'Classification',
      'SuitabilityClass',
      'SuitabilityScore',
      'AreaSqm',
      'UsableAreaSqm',
      'AzimuthDeg',
      'EstCapacityKw',
      'EstAnnualKwh',
    ];
    const rows = filteredFootprints.map((fp) => {
      const kw = round2(fp.usableAreaSqm / PANEL_TECHNOLOGIES[panelTechId].areaPerKwSqm);
      const kwh = Math.round(kw * effectiveYieldPerKw);
      return [
        fp.priorityRank,
        fp.id,
        `"${fp.name.replace(/"/g, '""')}"`,
        fp.classification,
        fp.suitabilityClass,
        fp.suitabilityScore,
        fp.areaSqm,
        fp.usableAreaSqm,
        fp.estimatedAzimuthDeg,
        kw,
        kwh,
      ].join(',');
    });
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `solariq-rooftops-${center[0].toFixed(3)}-${center[1].toFixed(3)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleMapClickPoint = (pt: [number, number]) => {
    if (toolMode === 'draw') {
      setDraftPoints((prev) => [...prev, pt]);
    } else if (toolMode === 'measure') {
      setMeasurePoints((prev) => [...prev, pt]);
    }
  };

  const finishPolygon = () => {
    if (draftPoints.length < 3) return;
    const areaSqm = computeGeodesicAreaSqm(draftPoints);
    const perimeterM = computePolygonPerimeterM(draftPoints, true);
    const newPoly: SatellitePolygonInput = {
      id: `poly_${Date.now()}`,
      label: `${drawZoneType === 'rooftop' ? 'Drawn Rooftop' : 'Drawn Open Space'} #${selectedPolygons.length + 1}`,
      zoneType: drawZoneType,
      source: 'user_drawn',
      areaSqm,
      perimeterM,
      coordinates: draftPoints,
    };
    setSelectedPolygons((prev) => [...prev, newPoly]);
    setDraftPoints([]);
    setToolMode('pan');
  };

  const toggleOsmFootprintSelection = (fp: OsmFootprint) => {
    const exists = selectedPolygons.some((p) => p.id === fp.id);
    if (exists) {
      setSelectedPolygons((prev) => prev.filter((p) => p.id !== fp.id));
    } else {
      setSelectedPolygons((prev) => [
        ...prev,
        {
          id: fp.id,
          label: fp.name,
          zoneType: fp.zoneType,
          source: 'osm_footprint',
          areaSqm: fp.areaSqm,
          perimeterM: fp.perimeterM,
          coordinates: fp.coordinates,
        },
      ]);
    }
  };

  const handleSaveSatelliteProject = async (generateReport = true) => {
    setSaving(true);
    setSaveMessage(null);
    try {
      const resp = await apiRequest<{ projectId: string; reportId: string | null; reportNumber: string | null }>(
        '/projects',
        {
          method: 'POST',
          body: JSON.stringify({
            id: projectId,
            moduleType: 'satellite',
            title: siteName.trim() || `Satellite Site (${center[0].toFixed(4)}, ${center[1].toFixed(4)})`,
            status: 'completed',
            currentStep: 1,
            generateReport,
            input: {
              siteName,
              locationLabel: searchQuery || `${center[0].toFixed(4)}, ${center[1].toFixed(4)}`,
              latitude: center[0],
              longitude: center[1],
              radiusM,
              polygons: selectedPolygons,
              spaceMode,
              panelTechId,
              discomKey,
              tariffPerKwh,
              rooftopUsableFactor,
              openSpaceUsableFactor,
            },
          }),
        },
      );
      setProjectId(resp.projectId);
      setSaveMessage(
        resp.reportNumber
          ? `Satellite analysis saved & Report ${resp.reportNumber} created.`
          : 'Satellite analysis saved to project history.',
      );
      if (generateReport && resp.reportId) {
        setTimeout(() => navigate(`/reports/${resp.reportId}`), 900);
      }
    } catch (err) {
      setSaveMessage(`Save error: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const chartData = [
    { name: 'Selected Rooftop', area: solarResult.rooftopGrossAreaSqm },
    { name: 'Selected Open Space', area: solarResult.openSpaceGrossAreaSqm },
    { name: 'Usable Solar Area', area: solarResult.usableAreaSqm },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Save */}
      <div className="card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-emerald-400" />
            <span className="badge-emerald">Form 3 • Satellite Solar Intelligence</span>
          </div>
          <input
            type="text"
            value={siteName}
            onChange={(e) => setSiteName(e.target.value)}
            className="mt-2 bg-transparent text-xl sm:text-2xl font-extrabold text-ink-text border-b border-transparent focus:border-signal-600 focus:outline-none w-full"
            aria-label="Site Name"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={saving} onClick={() => handleSaveSatelliteProject(false)} className="btn-outline text-xs py-2">
            <Save className="h-3.5 w-3.5" /> Save Site Analysis
          </button>
          <button type="button" disabled={saving} onClick={() => handleSaveSatelliteProject(true)} className="btn-primary text-xs py-2">
            <FileText className="h-3.5 w-3.5" /> Save &amp; Export Report
          </button>
        </div>
      </div>

      {saveMessage && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{saveMessage}</span>
        </div>
      )}

      {/* Search, GPS & Map Controls Bar */}
      <div className="card p-4 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <form onSubmit={handleSearch} className="lg:col-span-5 flex gap-2">
            <div className="flex-1">
              <label className="label">Search Address / City / PIN (OSM Nominatim)</label>
              <div className="relative">
                <Search className="absolute left-3 top-3 h-4 w-4 text-ink-faint" />
                <input
                  type="text"
                  className="field pl-9"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Address, locality, city, or PIN code"
                />
              </div>
            </div>
            <button type="submit" disabled={searching} className="btn-primary self-end py-2.5 text-xs">
              {searching ? '...' : 'Locate'}
            </button>
          </form>

          <div className="lg:col-span-4 grid grid-cols-3 gap-2">
            <div>
              <label className="label">Latitude</label>
              <input className="field text-xs" value={latInput} onChange={(e) => setLatInput(e.target.value)} />
            </div>
            <div>
              <label className="label">Longitude</label>
              <input className="field text-xs" value={lngInput} onChange={(e) => setLngInput(e.target.value)} />
            </div>
            <button type="button" onClick={applyGpsCoords} className="btn-outline self-end py-2.5 text-xs">
              Go GPS
            </button>
          </div>

          <div className="lg:col-span-3">
            <label className="label">Imagery / Map Layer</label>
            <select
              className="field text-xs"
              value={mapLayer}
              onChange={(e) => {
                setMapLayer(e.target.value as any);
                setTileErrorCount(0);
              }}
            >
              {Object.entries(MAP_LAYERS).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </div>
        </div>

        {searchResults.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {searchResults.map((r, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setCenter([r.latitude, r.longitude]);
                  setLatInput(r.latitude.toFixed(5));
                  setLngInput(r.longitude.toFixed(5));
                  setZoom(18);
                }}
                className="rounded-lg border border-line bg-ink-mist px-2.5 py-1 text-[11px] text-ink-muted hover:border-signal-600 hover:text-ink-text truncate max-w-xs"
              >
                {r.displayName}
              </button>
            ))}
          </div>
        )}

        {geoProviderNote && (
          <p className="text-xs text-amber-700 dark:text-amber-300">{geoProviderNote}</p>
        )}
      </div>

      {/* Main Split: Interactive Map (Left) + Solar Intelligence Panel (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Map + Drawing Toolbar */}
        <div className="xl:col-span-8 space-y-4">
          <div className="card p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setToolMode('pan')}
                className={`btn text-xs py-1.5 px-3 ${toolMode === 'pan' ? 'bg-signal-600 text-white' : 'bg-ink-mist text-ink-muted hover:text-ink-text'}`}
              >
                <Layers className="h-3.5 w-3.5" /> Pan / Inspect
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('draw');
                  setMeasurePoints([]);
                }}
                className={`btn text-xs py-1.5 px-3 ${toolMode === 'draw' ? 'bg-signal-600 text-white' : 'bg-ink-mist text-ink-muted hover:text-ink-text'}`}
              >
                <Pencil className="h-3.5 w-3.5" /> Draw Area Polygon
              </button>
              {toolMode === 'draw' && (
                <select
                  value={drawZoneType}
                  onChange={(e) => setDrawZoneType(e.target.value as any)}
                  className="field py-1 px-2 text-xs w-auto"
                >
                  <option value="rooftop">Zone: Rooftop</option>
                  <option value="open_space">Zone: Open Space</option>
                </select>
              )}
              {draftPoints.length >= 3 && (
                <button type="button" onClick={finishPolygon} className="btn-secondary text-xs py-1.5 px-3">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Finish Polygon ({draftPoints.length} pts)
                </button>
              )}
              {draftPoints.length > 0 && (
                <button type="button" onClick={() => setDraftPoints([])} className="btn-danger text-xs py-1.5 px-2.5">
                  Cancel
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setToolMode(toolMode === 'measure' ? 'pan' : 'measure');
                  setDraftPoints([]);
                }}
                className={`btn text-xs py-1.5 px-3 ${toolMode === 'measure' ? 'bg-signal-600 text-white' : 'bg-ink-mist text-ink-muted hover:text-ink-text'}`}
              >
                <Ruler className="h-3.5 w-3.5" /> Measure Distance
              </button>
              {measurePoints.length > 0 && (
                <span className="badge-sky font-mono">
                  {measureDistanceM} m ({measurePoints.length} pts)
                  <button type="button" onClick={() => setMeasurePoints([])} className="ml-1 underline">clear</button>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={radiusM}
                onChange={(e) => setRadiusM(Number(e.target.value))}
                className="field py-1.5 px-2.5 text-xs w-28"
                aria-label="Analysis Radius"
              >
                <option value={100}>100 m radius</option>
                <option value={250}>250 m radius</option>
                <option value={500}>500 m radius</option>
                <option value={1000}>1 km radius</option>
              </select>
              <button
                type="button"
                disabled={loadingFootprints}
                onClick={scanRadiusFootprints}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                <MapPin className="h-3.5 w-3.5" />
                {loadingFootprints ? 'Scanning OSM...' : 'Scan Buildings in Radius'}
              </button>
            </div>
          </div>

          <div className="card overflow-hidden relative">
            {tileErrorCount > 5 && (
              <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between">
                <span>Live imagery tiles failed to load (offline or rate-limited). Switch layer or draw using GPS coordinates.</span>
                <button type="button" onClick={() => setMapLayer('osm')} className="underline font-semibold">
                  Try OSM Layer
                </button>
              </div>
            )}
            <div className="h-[460px] w-full">
              <MapContainer center={center} zoom={zoom} className="h-full w-full z-10">
                <MapViewportController center={center} zoom={zoom} />
                <MapInteractionHandler toolMode={toolMode} onAddPoint={handleMapClickPoint} />
                <TileLayer
                  key={mapLayer}
                  url={MAP_LAYERS[mapLayer].url}
                  attribution={MAP_LAYERS[mapLayer].attribution}
                  maxZoom={20}
                  eventHandlers={{
                    tileerror: () => setTileErrorCount((c) => c + 1),
                  }}
                />
                <Marker position={center} icon={markerIcon}>
                  <Popup>
                    <div className="text-xs text-slate-900">
                      <strong>{siteName}</strong>
                      <br />
                      {center[0].toFixed(5)}, {center[1].toFixed(5)}
                    </div>
                  </Popup>
                </Marker>

                <LeafletCircle
                  center={center}
                  radius={radiusM}
                  pathOptions={{ color: '#0EA5E9', weight: 1.5, fillColor: '#0EA5E9', fillOpacity: 0.06, dashArray: '4 4' }}
                />

                {/* Fetched OSM Footprints */}
                {filteredFootprints.map((fp) => {
                  const isSelected = selectedPolygons.some((p) => p.id === fp.id);
                  return (
                    <Polygon
                      key={fp.id}
                      positions={fp.coordinates}
                      pathOptions={{
                        color: isSelected ? '#34D3A2' : fp.zoneType === 'rooftop' ? '#fbbf24' : '#38bdf8',
                        weight: isSelected ? 3 : 1.5,
                        fillOpacity: isSelected ? 0.35 : 0.14,
                      }}
                      eventHandlers={{
                        click: () => {
                          if (toolMode === 'pan') toggleOsmFootprintSelection(fp);
                        },
                      }}
                    >
                      <Popup>
                        <div className="text-xs text-slate-900 space-y-1">
                          <p className="font-bold">{fp.name}</p>
                          <p>Type: {fp.buildingType} ({fp.zoneType})</p>
                          <p>Est. Footprint: {fp.areaSqm} m² ({Math.round(sqmToSqft(fp.areaSqm))} sq.ft)</p>
                          <p className="text-[10px] text-slate-500">Source: OpenStreetMap Overpass API</p>
                          <button
                            type="button"
                            onClick={() => toggleOsmFootprintSelection(fp)}
                            className="mt-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white"
                          >
                            {isSelected ? 'Remove from Analysis' : 'Select for Solar Analysis'}
                          </button>
                        </div>
                      </Popup>
                    </Polygon>
                  );
                })}

                {/* User-drawn Polygons */}
                {selectedPolygons
                  .filter((p) => p.source === 'user_drawn')
                  .map((p) => (
                    <Polygon
                      key={p.id}
                      positions={p.coordinates}
                      pathOptions={{
                        color: p.zoneType === 'rooftop' ? '#34D3A2' : '#0EA5E9',
                        weight: 2.5,
                        fillOpacity: 0.3,
                      }}
                    />
                  ))}

                {/* Active Draft Polygon */}
                {draftPoints.length >= 2 && (
                  <Polygon
                    positions={draftPoints}
                    pathOptions={{ color: '#34D3A2', dashArray: '5 5', weight: 2, fillOpacity: 0.2 }}
                  />
                )}

                {/* Measure Polyline */}
                {measurePoints.length >= 2 && (
                  <Polyline positions={measurePoints} pathOptions={{ color: '#38BDF8', weight: 3 }} />
                )}
              </MapContainer>
            </div>

            <div className="border-t border-line bg-ink-mist px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
              <span>{MAP_LAYERS[mapLayer].termsNote}</span>
              <span className="font-mono text-ink-text">
                {center[0].toFixed(5)}°N, {center[1].toFixed(5)}°E
              </span>
            </div>
          </div>

          {footprintStatus && (
            <div className="rounded-xl border border-signal-600/30 bg-signal-600/10 p-3 text-xs text-signal-700 dark:text-signal-300">
              {footprintStatus}
            </div>
          )}
        </div>

        {/* Right Analytics & Configuration Column */}
        <div className="xl:col-span-4 space-y-4">
          {/* NASA POWER Live Solar Resource Card */}
          {solarResource && (
            <div className="card p-4 space-y-2 border-signal-600/30">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-signal-700 dark:text-signal-300 flex items-center gap-1.5">
                  <Sun className="h-3.5 w-3.5" />
                  Solar Resource (NASA POWER)
                </h3>
                <span className={solarResource.providerStatus === 'live' ? 'badge-emerald' : 'badge-amber'}>
                  {solarResource.providerStatus === 'live' ? 'Live Satellite' : 'Fallback'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg border border-line bg-ink-mist p-2">
                  <p className="text-[10px] text-ink-faint">Peak Sun Hrs</p>
                  <p className="font-mono font-bold text-ink-text">{solarResource.peakSunHoursDaily} h/d</p>
                </div>
                <div className="rounded-lg border border-line bg-ink-mist p-2">
                  <p className="text-[10px] text-ink-faint">Spec. Yield</p>
                  <p className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{solarResource.derivedYieldPerKw} kWh</p>
                </div>
                <div className="rounded-lg border border-line bg-ink-mist p-2">
                  <p className="text-[10px] text-ink-faint">Ambient Temp</p>
                  <p className="font-mono font-bold text-ink-text">
                    {solarResource.avgAmbientTempC !== null ? `${solarResource.avgAmbientTempC}°C` : '—'}
                  </p>
                </div>
              </div>
              <p className="text-[10px] text-ink-faint">{solarResource.source}</p>
            </div>
          )}

          {/* Site Configuration */}
          <div className="card p-4 space-y-3">
            <h3 className="text-sm font-bold text-ink-text">Space &amp; Solar Model Settings</h3>
            <div className="grid grid-cols-3 gap-1.5">
              {(['rooftop', 'open_space', 'combined'] as SpaceOptionMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSpaceMode(m)}
                  className={`rounded-lg border py-1.5 text-[11px] font-semibold capitalize ${
                    spaceMode === m ? 'border-signal-600 bg-signal-600/10 text-signal-700 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-300' : 'border-line bg-ink-mist text-ink-muted'
                  }`}
                >
                  {m.replace('_', ' ')}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Panel Tech</label>
                <select className="field text-xs py-2" value={panelTechId} onChange={(e) => setPanelTechId(e.target.value as PanelTechnologyId)}>
                  {Object.values(PANEL_TECHNOLOGIES).map((t) => (
                    <option key={t.id} value={t.id}>{t.shortName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">State / Tariff (₹/kWh)</label>
                <input
                  type="number"
                  step="0.1"
                  className="field text-xs py-2"
                  value={tariffPerKwh}
                  onChange={(e) => setTariffPerKwh(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="roof-usable-factor">Roof Usable Factor</label>
                <input
                  id="roof-usable-factor"
                  type="number"
                  step="0.01"
                  min="0.2"
                  max="0.95"
                  className="field text-xs py-2"
                  value={rooftopUsableFactor}
                  onChange={(e) => setRooftopUsableFactor(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label">State Irradiance</label>
                <select className="field text-xs py-2" value={discomKey} onChange={(e) => setDiscomKey(e.target.value)}>
                  {Object.values(DISCOM_TARIFFS).map((d) => (
                    <option key={d.key} value={d.key}>{d.state} ({d.annualYieldPerKw})</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Selected Areas KPI Summary */}
          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-ink-text">Selected Site Solar Potential</h3>
              <span className="badge-emerald">{selectedPolygons.length} Zone(s)</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-line bg-ink-mist p-2.5">
                <p className="text-ink-faint">Gross / Usable Area</p>
                <p className="font-mono font-bold text-ink-text mt-0.5">
                  {solarResult.totalGrossAreaSqm} / {solarResult.usableAreaSqm} m²
                </p>
              </div>
              <div className="rounded-lg border border-line bg-ink-mist p-2.5">
                <p className="text-ink-faint">Est. Capacity &amp; Panels</p>
                <p className="font-mono font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {solarResult.estimatedCapacityKw} kWp ({solarResult.panelCount})
                </p>
              </div>
              <div className="rounded-lg border border-line bg-ink-mist p-2.5">
                <p className="text-ink-faint">Est. Annual Gen</p>
                <p className="font-mono font-bold text-signal-700 dark:text-signal-300 mt-0.5">
                  {formatNumber(solarResult.estimatedAnnualGenKwh)} kWh/yr
                </p>
              </div>
              <div className="rounded-lg border border-line bg-ink-mist p-2.5">
                <p className="text-ink-faint">Est. Savings &amp; Payback</p>
                <p className="font-mono font-bold text-ink-text mt-0.5">
                  {formatInr(solarResult.estimatedAnnualSavingsInr)}/yr • {solarResult.simplePaybackYears}y
                </p>
              </div>
            </div>

            {/* Selected Polygon List */}
            {selectedPolygons.length > 0 ? (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pt-1">
                {selectedPolygons.map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-lg border border-line bg-ink-mist px-2.5 py-1.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink-text">{p.label}</p>
                      <p className="text-[10px] text-ink-faint">
                        {p.areaSqm} m² • {p.source === 'user_drawn' ? 'User-Drawn' : 'Sourced (OSM)'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPolygons((prev) => prev.filter((x) => x.id !== p.id))}
                      className="text-ink-faint hover:text-rose-500 p-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-ink-faint">
                Click &ldquo;Draw Area Polygon&rdquo; on the map or &ldquo;Scan Buildings in Radius&rdquo; and click any footprint to select sites.
              </p>
            )}
          </div>

          {/* Area Breakdown Chart */}
          <div className="card p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-ink-muted mb-2">Area Comparison (m²)</h3>
            <div className="h-36">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#263349' : '#E2E8F0'} />
                  <XAxis dataKey="name" stroke={isDark ? '#94A3B8' : '#64748B'} fontSize={10} />
                  <YAxis stroke={isDark ? '#94A3B8' : '#64748B'} fontSize={10} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#111827' : '#FFFFFF',
                      borderColor: isDark ? '#263349' : '#E2E8F0',
                      color: isDark ? '#F8FAFC' : '#172033',
                      fontSize: '11px',
                      borderRadius: '8px',
                    }}
                  />
                  <Bar dataKey="area" fill={isDark ? '#10B981' : '#059669'} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Radius Cluster & Candidate Sites Panel */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-ink-text">
              Radius Site Cluster Analysis ({radiusM}m around {center[0].toFixed(4)}, {center[1].toFixed(4)})
            </h2>
            <p className="text-xs text-ink-muted">
              Calculated strictly from retrieved OpenStreetMap footprints within radius (subject to OSM building coverage).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="text-ink-muted">Min Area (m²):</label>
            <input
              type="number"
              min={0}
              value={minAreaFilter}
              onChange={(e) => setMinAreaFilter(Number(e.target.value))}
              className="field w-20 py-1 text-xs"
            />
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as any)}
              className="field w-36 py-1 text-xs"
            >
              <option value="all">All Sites</option>
              <option value="rooftop">Buildings Only</option>
              <option value="open_space">Open Spaces Only</option>
            </select>
            <select
              value={suitabilityFilter}
              onChange={(e) => setSuitabilityFilter(e.target.value as any)}
              className="field w-36 py-1 text-xs"
            >
              <option value="all">All Suitability</option>
              <option value="high">High Tier</option>
              <option value="medium">Medium Tier</option>
              <option value="low">Low Tier</option>
            </select>
            {filteredFootprints.length > 0 && (
              <>
                <button type="button" onClick={exportGeoJson} className="btn-outline py-1 px-2.5 text-[11px]">
                  <Download className="h-3 w-3" /> GeoJSON
                </button>
                <button type="button" onClick={exportCsv} className="btn-outline py-1 px-2.5 text-[11px]">
                  <Download className="h-3 w-3" /> CSV
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
          <div className="rounded-lg border border-line bg-ink-mist p-3">
            <p className="text-ink-faint">Identified Buildings</p>
            <p className="text-lg font-bold text-ink-text">{radiusClusterStats.buildingCount}</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-mist p-3">
            <p className="text-ink-faint">Open Spaces</p>
            <p className="text-lg font-bold text-ink-text">{radiusClusterStats.openSpaceCount}</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-mist p-3">
            <p className="text-ink-faint">Total Roof Area</p>
            <p className="text-lg font-bold text-ink-text">{formatNumber(radiusClusterStats.totalBldgSqm)} m²</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-mist p-3">
            <p className="text-ink-faint">Cluster Solar Potential</p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{formatNumber(radiusClusterStats.potentialKw, 1)} kWp</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-mist p-3">
            <p className="text-ink-faint">Est. Annual Gen</p>
            <p className="text-lg font-bold text-signal-700 dark:text-signal-300">{formatNumber(radiusClusterStats.annualKwh)} kWh</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-mist p-3">
            <p className="text-ink-faint">Est. Cluster Investment</p>
            <p className="text-lg font-bold text-ink-text">{formatInr(radiusClusterStats.capexInr)}</p>
          </div>
        </div>

        {filteredFootprints.length > 0 && (
          <div className="overflow-x-auto max-h-64">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-ink-faint uppercase sticky top-0 bg-ink-surface">
                <tr>
                  <th className="py-2 pr-2">Rank</th>
                  <th className="py-2 pr-3">Candidate Site</th>
                  <th className="py-2 pr-3">Class</th>
                  <th className="py-2 pr-3">Suitability</th>
                  <th className="py-2 pr-3 text-right">Footprint / Usable</th>
                  <th className="py-2 pr-3 text-right">Azimuth</th>
                  <th className="py-2 pr-3 text-right">Est. Potential</th>
                  <th className="py-2 pr-2 text-center">Compare</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {filteredFootprints.slice(0, 40).map((fp) => {
                  const isSelected = selectedPolygons.some((p) => p.id === fp.id);
                  const isCompared = compareIds.includes(fp.id);
                  const usable = fp.usableAreaSqm || round2(fp.areaSqm * 0.72);
                  const estKw = round2(usable / PANEL_TECHNOLOGIES[panelTechId].areaPerKwSqm);
                  return (
                    <tr key={fp.id}>
                      <td className="py-2 pr-2 font-mono text-ink-muted">#{fp.priorityRank}</td>
                      <td className="py-2 pr-3 font-medium text-ink-text">
                        {fp.name}
                        <span className="block text-[10px] text-ink-faint">{fp.source}</span>
                      </td>
                      <td className="py-2 pr-3">
                        <span className={fp.zoneType === 'rooftop' ? 'badge-emerald' : 'badge-sky'}>
                          {fp.classification || fp.buildingType}
                        </span>
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={
                            fp.suitabilityClass === 'high'
                              ? 'badge-emerald'
                              : fp.suitabilityClass === 'medium'
                                ? 'badge-amber'
                                : 'badge-muted'
                          }
                        >
                          {fp.suitabilityClass.toUpperCase()} ({(fp.suitabilityScore * 100).toFixed(0)}%)
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {fp.areaSqm} / <span className="text-emerald-700 dark:text-emerald-300">{usable} m²</span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-ink-muted">{fp.estimatedAzimuthDeg}°</td>
                      <td className="py-2 pr-3 text-right font-mono text-emerald-700 dark:text-emerald-300">{estKw} kWp</td>
                      <td className="py-2 pr-2 text-center">
                        <input
                          type="checkbox"
                          checked={isCompared}
                          onChange={() => toggleCompare(fp.id)}
                          aria-label={`Compare ${fp.name}`}
                          className="h-3.5 w-3.5 accent-signal-600"
                        />
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => toggleOsmFootprintSelection(fp)}
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold ${
                            isSelected ? 'bg-signal-600 text-white' : 'border border-line text-ink-muted hover:text-ink-text'
                          }`}
                        >
                          <Plus className="h-3 w-3" />
                          {isSelected ? 'Selected' : 'Add'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Side-by-Side Building Comparator (up to 4 buildings, SolarSight Building Explorer concept) */}
        {compareIds.length > 0 && (
          <div className="rounded-xl border border-sky-500/30 bg-ink-mist p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-signal-700 dark:text-signal-300">
                Side-by-Side Building Comparison ({compareIds.length}/4 Selected)
              </h3>
              <button type="button" onClick={() => setCompareIds([])} className="text-[11px] text-ink-muted underline">
                Clear comparison
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {compareIds.map((cid) => {
                const b = footprints.find((f) => f.id === cid);
                if (!b) return null;
                const kw = round2((b.usableAreaSqm || b.areaSqm * 0.72) / PANEL_TECHNOLOGIES[panelTechId].areaPerKwSqm);
                const kwh = Math.round(kw * effectiveYieldPerKw);
                return (
                  <div key={b.id} className="rounded-lg border border-line bg-ink-surface p-3 space-y-1">
                    <p className="font-bold text-ink-text truncate">#{b.priorityRank} {b.name}</p>
                    <p className="text-[11px] text-ink-muted capitalize">{b.classification} • {b.suitabilityClass} ({Math.round(b.suitabilityScore * 100)}%)</p>
                    <p className="font-mono text-emerald-700 dark:text-emerald-300 font-bold">{kw} kWp • {formatNumber(kwh)} kWh/yr</p>
                    <p className="text-[11px] text-ink-faint">Roof: {b.areaSqm} m² • Usable: {b.usableAreaSqm} m² • Azimuth: {b.estimatedAzimuthDeg}°</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Provenance & Limitation Banner */}
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200 space-y-1">
          <p className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Geospatial Data Provenance &amp; Engineering Limitations
          </p>
          <ul className="list-disc pl-5 space-y-0.5 text-amber-900/80 dark:text-amber-100/80">
            {solarResult.limitations.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
