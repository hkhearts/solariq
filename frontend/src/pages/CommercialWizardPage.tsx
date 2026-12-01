import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileText,
  Plus,
  Save,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  DISCOM_TARIFFS,
  PANEL_TECHNOLOGIES,
  calculateCommercialSolar,
  sqftToSqm,
  sqmToSqft,
  type BoqExtractedEquipment,
  type CommercialAnalysisInput,
  type PanelTechnologyId,
  type SpaceOptionMode,
} from '@shared/solarEngine';
import { useAuth } from '@/context/AuthContext';
import { apiRequest, formatInr, formatNumber } from '@/lib/api';
import { ProjectionCharts } from '@/components/ProjectionCharts';

const STEPS = [
  'Commercial Profile',
  'BOQ Upload & Review',
  'Site Space Assessment',
  'Solar & Layout Config',
  'Commercial Energy & BESS',
  'Financial Analysis',
  'Executive Report & Save',
];

export default function CommercialWizardPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const existingProjectId = searchParams.get('projectId');
  const [projectId, setProjectId] = useState<string | undefined>(existingProjectId || undefined);
  const [step, setStep] = useState(1);
  const [areaUnit, setAreaUnit] = useState<'sqm' | 'sqft'>('sqm');
  const [projectTitle, setProjectTitle] = useState('Commercial Solar & BOQ Feasibility');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // BOQ Upload / OCR state
  const [uploadingBoq, setUploadingBoq] = useState(false);
  const [boqFileName, setBoqFileName] = useState<string | null>(null);
  const [boqDocId, setBoqDocId] = useState<string | null>(null);
  const [boqNote, setBoqNote] = useState<string | null>(null);
  const [boqRawPreview, setBoqRawPreview] = useState<string>('');
  const [boqConfirmed, setBoqConfirmed] = useState(true);

  const [form, setForm] = useState<CommercialAnalysisInput>({
    companyName: user?.company || '',
    contactPerson: user?.fullName || '',
    email: user?.email || '',
    phone: user?.phone || '',
    state: DISCOM_TARIFFS[user?.stateDiscom || 'maharashtra-msedcl']?.state || 'Maharashtra',
    district: '',
    city: user?.city || 'Pune',
    locality: '',
    address: '',
    pinCode: '',
    latitude: null,
    longitude: null,
    industry: 'Manufacturing & Engineering',
    propertyType: 'Industrial Plant / PEB Shed',
    facilityType: 'Production & Warehousing',
    discomKey: 'maharashtra-msedcl',
    consumerCategory: 'commercial-ht',
    monthlyConsumptionKwh: 12000,
    peakDemandKva: 95,
    tariffPerKwh: 11.8,
    demandChargePerKvaInr: 480,
    boqItems: [
      {
        id: 'boq_init_1',
        itemName: 'Main HVAC Chiller & Air Handling Load',
        category: 'electrical_load',
        powerRatingKw: 45,
        quantity: 1,
      },
      {
        id: 'boq_init_2',
        itemName: 'CNC / Production Line Feeders',
        category: 'electrical_load',
        powerRatingKw: 35,
        quantity: 1,
      },
    ],
    spaceMode: 'combined',
    rooftopTotalAreaSqm: 750,
    rooftopUsableAreaSqm: 600,
    rooftopType: 'metal-peb',
    rooftopShadingPct: 8,
    rooftopSetbackFactorPct: 18,
    openSpaceTotalAreaSqm: 450,
    openSpaceUsableAreaSqm: 360,
    openSpaceGroundType: 'parking-carport',
    openSpaceShadingPct: 10,
    openSpaceSetbackFactorPct: 25,
    rooftopPanelTechId: 'flexible-cigs',
    openSpacePanelTechId: 'rigid-topcon',
    targetCapacityKw: 0,
    includeBatteryStorage: false,
    batteryEnergyKwh: 100,
    batteryPowerKw: 50,
    batteryCostPerKwhInr: 18500,
    tariffEscalationPct: 5,
    degradationPct: 0.65,
    annualOmPerKwInr: 650,
    discountRatePct: 10,
    corporateTaxRatePct: 26,
    applyAcceleratedDepreciation: true,
    todArbitrageSpreadInr: 3.5,
    projectionYears: 20,
  });

  useEffect(() => {
    if (!existingProjectId) return;
    apiRequest<{ project: any }>(`/projects/${existingProjectId}`)
      .then(({ project }) => {
        setProjectId(project.id);
        setProjectTitle(project.title);
        if (project.input && typeof project.input === 'object') {
          setForm((prev) => ({ ...prev, ...project.input }));
        }
        if (project.current_step) setStep(Math.min(7, Math.max(1, project.current_step)));
      })
      .catch(() => {});
  }, [existingProjectId]);

  const result = useMemo(() => calculateCommercialSolar(form), [form]);

  const updateField = <K extends keyof CommercialAnalysisInput>(key: K, value: CommercialAnalysisInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleDiscomChange = (key: string) => {
    const discom = DISCOM_TARIFFS[key];
    if (!discom) return;
    setForm((prev) => ({
      ...prev,
      discomKey: key,
      state: discom.state,
      tariffPerKwh:
        prev.consumerCategory === 'industrial-ht' ? discom.industrialAvgKwh : discom.commercialAvgKwh,
    }));
  };

  const handleBoqUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBoq(true);
    setBoqFileName(file.name);
    setBoqConfirmed(false);
    setBoqNote(null);

    try {
      const fd = new FormData();
      fd.append('file', file);
      if (projectId) fd.append('projectId', projectId);
      const resp = await apiRequest<{
        documentId: string;
        extracted: {
          items: BoqExtractedEquipment[];
          detectedMonthlyKwh?: number;
          detectedPeakDemandKva?: number;
          detectedBatteryKwh?: number;
          detectedBatteryKw?: number;
          extractionMethod: string;
          confidenceNote: string;
          rawTextPreview: string;
        };
      }>('/uploads/boq', { method: 'POST', body: fd });

      setBoqDocId(resp.documentId);
      setBoqNote(`[${resp.extracted.extractionMethod}] ${resp.extracted.confidenceNote}`);
      setBoqRawPreview(resp.extracted.rawTextPreview || '');

      setForm((prev) => ({
        ...prev,
        boqItems: resp.extracted.items.length > 0 ? resp.extracted.items : prev.boqItems,
        monthlyConsumptionKwh: resp.extracted.detectedMonthlyKwh || prev.monthlyConsumptionKwh,
        peakDemandKva: resp.extracted.detectedPeakDemandKva || prev.peakDemandKva,
        includeBatteryStorage: Boolean(resp.extracted.detectedBatteryKwh && resp.extracted.detectedBatteryKwh > 0) || prev.includeBatteryStorage,
        batteryEnergyKwh: resp.extracted.detectedBatteryKwh || prev.batteryEnergyKwh,
        batteryPowerKw: resp.extracted.detectedBatteryKw || prev.batteryPowerKw,
      }));
    } catch (err) {
      setBoqNote(`BOQ extraction failed: ${(err as Error).message}`);
      setBoqConfirmed(true);
    } finally {
      setUploadingBoq(false);
    }
  };

  const confirmBoq = async () => {
    setBoqConfirmed(true);
    if (boqDocId) {
      await apiRequest(`/uploads/${boqDocId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ confirmedData: { boqItems: form.boqItems } }),
      }).catch(() => {});
    }
  };

  const addBoqRow = () => {
    updateField('boqItems', [
      ...form.boqItems,
      {
        id: `boq_${Date.now()}`,
        itemName: 'New Equipment / Load',
        category: 'electrical_load',
        powerRatingKw: 10,
        quantity: 1,
      },
    ]);
  };

  const updateBoqRow = (id: string, patch: Partial<BoqExtractedEquipment>) => {
    updateField(
      'boqItems',
      form.boqItems.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const removeBoqRow = (id: string) => {
    updateField(
      'boqItems',
      form.boqItems.filter((item) => item.id !== id),
    );
  };

  const validateAndGo = (next: number) => {
    setError(null);
    if (step === 1 && next > 1) {
      if (!form.companyName.trim() || !form.contactPerson.trim()) {
        setError('Company name and contact person are required.');
        return;
      }
      if (!form.email.trim() || !form.email.includes('@')) {
        setError('Valid commercial email is required.');
        return;
      }
    }
    if (step === 2 && next > 2 && !boqConfirmed) {
      setError('Please review and confirm your extracted BOQ data before continuing.');
      return;
    }
    setStep(next);
  };

  const handleSave = async (status: 'draft' | 'completed') => {
    if (status === 'completed' && !boqConfirmed) {
      setError('Please confirm BOQ items in Step 2 before completing.');
      return;
    }
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      const title =
        projectTitle.trim() ||
        `${form.companyName || 'Commercial Site'} — ${result.recommendedSystemSizeKw} kW`;
      const resp = await apiRequest<{ projectId: string; reportId: string | null; reportNumber: string | null }>(
        '/projects',
        {
          method: 'POST',
          body: JSON.stringify({
            id: projectId,
            moduleType: 'commercial',
            title,
            status,
            currentStep: step,
            input: form,
            generateReport: status === 'completed',
          }),
        },
      );
      setProjectId(resp.projectId);
      setFeedback(
        status === 'draft'
          ? 'Commercial draft saved.'
          : `Commercial analysis saved & Report ${resp.reportNumber || ''} generated.`,
      );
      if (status === 'completed' && resp.reportId) {
        setTimeout(() => navigate(`/reports/${resp.reportId}`), 900);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const displayArea = (sqm: number) =>
    areaUnit === 'sqft' ? Math.round(sqmToSqft(sqm)) : Number(sqm.toFixed(1));
  const parseArea = (v: number) => (areaUnit === 'sqft' ? sqftToSqm(v) : v);

  return (
    <div className="space-y-6">
      <div className="card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-sky-400" />
            <span className="badge-sky">Form 2 • Commercial Solar &amp; BOQ Analysis</span>
          </div>
          <input
            type="text"
            value={projectTitle}
            onChange={(e) => setProjectTitle(e.target.value)}
            className="mt-2 bg-transparent text-xl sm:text-2xl font-extrabold text-white border-b border-transparent focus:border-sky-400 focus:outline-none w-full"
            aria-label="Commercial Project Title"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" disabled={saving} onClick={() => handleSave('draft')} className="btn-outline text-xs py-2">
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </button>
          <button type="button" disabled={saving} onClick={() => handleSave('completed')} className="btn-primary text-xs py-2">
            <FileText className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Generate Commercial Report'}
          </button>
        </div>
      </div>

      {/* Stepper */}
      <div className="card p-3 overflow-x-auto">
        <div className="flex items-center gap-1.5 min-w-[740px]">
          {STEPS.map((label, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            return (
              <button
                key={label}
                type="button"
                onClick={() => validateAndGo(num)}
                className={`flex-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition ${
                  active
                    ? 'bg-sky-400 text-[#07110f]'
                    : done
                      ? 'bg-sky-500/15 text-sky-400'
                      : 'bg-ink-mist text-ink-muted hover:text-white'
                }`}
              >
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${active ? 'bg-[#07110f] text-sky-400' : 'bg-white/10'}`}>
                  {num}
                </span>
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* STEP 1: COMMERCIAL CUSTOMER PROFILE */}
      {step === 1 && (
        <div className="card p-6 space-y-5">
          <h2 className="text-lg font-bold text-white">Step 1 — Commercial Facility &amp; Customer Information</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">Company / Organization Name *</label>
              <input className="field" value={form.companyName} onChange={(e) => updateField('companyName', e.target.value)} placeholder="Acme Precision Pvt Ltd" />
            </div>
            <div>
              <label className="label">Contact Person *</label>
              <input className="field" value={form.contactPerson} onChange={(e) => updateField('contactPerson', e.target.value)} placeholder="Aditi Sharma" />
            </div>
            <div>
              <label className="label">Work Email *</label>
              <input type="email" className="field" value={form.email} onChange={(e) => updateField('email', e.target.value)} placeholder="facilities@company.com" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label">Phone</label>
              <input className="field" value={form.phone || ''} onChange={(e) => updateField('phone', e.target.value)} placeholder="+91 98450 67890" />
            </div>
            <div>
              <label className="label">Industry Sector</label>
              <input className="field" value={form.industry} onChange={(e) => updateField('industry', e.target.value)} />
            </div>
            <div>
              <label className="label">Commercial Property Type</label>
              <input className="field" value={form.propertyType} onChange={(e) => updateField('propertyType', e.target.value)} />
            </div>
            <div>
              <label className="label">Facility Type</label>
              <input className="field" value={form.facilityType} onChange={(e) => updateField('facilityType', e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label">State &amp; DISCOM</label>
              <select className="field" value={form.discomKey} onChange={(e) => handleDiscomChange(e.target.value)}>
                {Object.values(DISCOM_TARIFFS).map((d) => (
                  <option key={d.key} value={d.key}>{d.state} — {d.discom}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Consumer Tariff Category</label>
              <select className="field" value={form.consumerCategory} onChange={(e) => updateField('consumerCategory', e.target.value as any)}>
                <option value="commercial-lt">Commercial LT</option>
                <option value="commercial-ht">Commercial HT</option>
                <option value="industrial-ht">Industrial HT</option>
              </select>
            </div>
            <div>
              <label className="label">City</label>
              <input className="field" value={form.city || ''} onChange={(e) => updateField('city', e.target.value)} />
            </div>
            <div>
              <label className="label">PIN Code</label>
              <input className="field" value={form.pinCode || ''} onChange={(e) => updateField('pinCode', e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">District / Locality</label>
              <input className="field" value={form.locality || ''} onChange={(e) => updateField('locality', e.target.value)} placeholder="MIDC Chakan / Peenya" />
            </div>
            <div className="md:col-span-2">
              <label className="label">Site Address</label>
              <input className="field" value={form.address || ''} onChange={(e) => updateField('address', e.target.value)} placeholder="Plot No, Industrial Estate, Street" />
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: BOQ UPLOAD & DOCUMENT REVIEW */}
      {step === 2 && (
        <div className="card p-6 space-y-6">
          <div>
            <h2 className="text-lg font-bold text-white">Step 2 — BOQ Document Upload &amp; Structured Review</h2>
            <p className="text-xs text-ink-muted">
              Upload Excel (.xlsx/.xls/.csv), PDF, or scanned images (.png/.jpg). Review, edit, and add missing energy parameters.
            </p>
          </div>

          <div className="rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <UploadCloud className="h-6 w-6 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">
                  {boqFileName ? `Uploaded: ${boqFileName}` : 'Upload Commercial BOQ or Energy Audit Document'}
                </p>
                <p className="text-xs text-ink-muted">Supports XLSX, CSV, PDF, PNG, JPG. Extracted items remain editable before calculations.</p>
              </div>
            </div>
            <label className="btn-secondary text-xs cursor-pointer shrink-0">
              {uploadingBoq ? 'Parsing BOQ...' : 'Upload BOQ File'}
              <input type="file" accept=".xlsx,.xls,.csv,.pdf,.png,.jpg,.jpeg,.webp,.txt" onChange={handleBoqUpload} className="hidden" />
            </label>
          </div>

          {boqNote && (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-white">{boqNote}</p>
                {boqConfirmed ? (
                  <span className="badge-emerald"><CheckCircle2 className="h-3 w-3" /> Confirmed</span>
                ) : (
                  <button type="button" onClick={confirmBoq} className="btn-primary text-xs py-1.5">
                    Confirm Extracted BOQ
                  </button>
                )}
              </div>
              {boqRawPreview && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-sky-400">View raw parsed snippet</summary>
                  <pre className="mt-2 max-h-32 overflow-y-auto rounded bg-ink p-2 text-[11px] font-mono text-ink-muted whitespace-pre-wrap">
                    {boqRawPreview}
                  </pre>
                </details>
              )}
            </div>
          )}

          {/* Missing/Mandatory Energy Baseline Parameters */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 rounded-xl border border-line bg-ink-mist p-4">
            <div>
              <label className="label">Monthly Consumption (kWh) *</label>
              <input type="number" min={100} className="field" value={form.monthlyConsumptionKwh} onChange={(e) => updateField('monthlyConsumptionKwh', Number(e.target.value))} />
            </div>
            <div>
              <label className="label">Peak Demand (kVA)</label>
              <input type="number" min={1} className="field" value={form.peakDemandKva ?? 0} onChange={(e) => updateField('peakDemandKva', Number(e.target.value))} />
            </div>
            <div>
              <label className="label">Energy Tariff (₹/kWh)</label>
              <input type="number" step="0.05" className="field" value={form.tariffPerKwh ?? Number(result.assumptions.activeTariffPerKwh)} onChange={(e) => updateField('tariffPerKwh', Number(e.target.value))} />
            </div>
            <div>
              <label className="label">Demand Charge (₹/kVA/mo)</label>
              <input type="number" className="field" value={form.demandChargePerKvaInr ?? 480} onChange={(e) => updateField('demandChargePerKvaInr', Number(e.target.value))} />
            </div>
          </div>

          {/* Editable BOQ Table */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Structured Equipment &amp; Load Schedule</h3>
              <button type="button" onClick={addBoqRow} className="btn-outline text-xs py-1.5 px-3">
                <Plus className="h-3.5 w-3.5" /> Add Equipment Row
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-ink-faint uppercase">
                    <th className="py-2 pr-2">Equipment / Component</th>
                    <th className="py-2 pr-2">Category</th>
                    <th className="py-2 pr-2">Power (kW)</th>
                    <th className="py-2 pr-2">Storage (kWh)</th>
                    <th className="py-2 pr-2">Qty</th>
                    <th className="py-2 pr-2">Est. Cost (₹)</th>
                    <th className="py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/50">
                  {form.boqItems.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-2 min-w-[200px]">
                        <input
                          className="field py-1.5 text-xs"
                          value={row.itemName}
                          onChange={(e) => updateBoqRow(row.id, { itemName: e.target.value })}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <select
                          className="field py-1.5 text-xs"
                          value={row.category}
                          onChange={(e) => updateBoqRow(row.id, { category: e.target.value as any })}
                        >
                          <option value="electrical_load">Electrical Load</option>
                          <option value="solar_pv">Solar PV</option>
                          <option value="inverter">Inverter / PCS</option>
                          <option value="battery_storage">Battery Storage</option>
                          <option value="bos_other">BOS / Other</option>
                        </select>
                      </td>
                      <td className="py-2 pr-2 w-24">
                        <input
                          type="number"
                          className="field py-1.5 text-xs"
                          value={row.powerRatingKw}
                          onChange={(e) => updateBoqRow(row.id, { powerRatingKw: Number(e.target.value) })}
                        />
                      </td>
                      <td className="py-2 pr-2 w-24">
                        <input
                          type="number"
                          className="field py-1.5 text-xs"
                          value={row.energyCapacityKwh ?? 0}
                          onChange={(e) => updateBoqRow(row.id, { energyCapacityKwh: Number(e.target.value) || undefined })}
                        />
                      </td>
                      <td className="py-2 pr-2 w-20">
                        <input
                          type="number"
                          min={1}
                          className="field py-1.5 text-xs"
                          value={row.quantity}
                          onChange={(e) => updateBoqRow(row.id, { quantity: Number(e.target.value) })}
                        />
                      </td>
                      <td className="py-2 pr-2 w-28">
                        <input
                          type="number"
                          className="field py-1.5 text-xs"
                          value={row.estimatedCostInr ?? 0}
                          onChange={(e) => updateBoqRow(row.id, { estimatedCostInr: Number(e.target.value) || undefined })}
                        />
                      </td>
                      <td className="py-2 text-right">
                        <button type="button" onClick={() => removeBoqRow(row.id)} className="p-1.5 text-ink-faint hover:text-rose-400">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: SITE SPACE ASSESSMENT (ROOFTOP / OPEN SPACE / COMBINED) */}
      {step === 3 && (
        <div className="card p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">Step 3 — Site Space Assessment</h2>
              <p className="text-xs text-ink-muted">Model Rooftop, Open Space, or Combined deployment with configurable setback factors</p>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-ink-mist p-1 text-xs">
              <button type="button" onClick={() => setAreaUnit('sqm')} className={`rounded-md px-3 py-1 font-semibold ${areaUnit === 'sqm' ? 'bg-sky-400 text-[#07110f]' : 'text-ink-muted'}`}>m²</button>
              <button type="button" onClick={() => setAreaUnit('sqft')} className={`rounded-md px-3 py-1 font-semibold ${areaUnit === 'sqft' ? 'bg-sky-400 text-[#07110f]' : 'text-ink-muted'}`}>sq.ft</button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(
              [
                { id: 'rooftop', title: 'Option A — Rooftop Only', desc: 'Factory PEB shed or RCC building roof' },
                { id: 'open_space', title: 'Option B — Open Space Only', desc: 'Ground-mount or parking solar carports' },
                { id: 'combined', title: 'Option C — Combined Rooftop + Open Space', desc: 'Calculate zones separately & aggregate' },
              ] as Array<{ id: SpaceOptionMode; title: string; desc: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateField('spaceMode', opt.id)}
                className={`rounded-xl border p-4 text-left transition ${
                  form.spaceMode === opt.id
                    ? 'border-sky-400 bg-sky-500/15'
                    : 'border-line bg-ink-mist hover:border-white/25'
                }`}
              >
                <p className="text-xs font-bold text-white">{opt.title}</p>
                <p className="mt-1 text-[11px] text-ink-muted">{opt.desc}</p>
              </button>
            ))}
          </div>

          {(form.spaceMode === 'rooftop' || form.spaceMode === 'combined') && (
            <div className="rounded-xl border border-line bg-ink-mist p-5 space-y-4">
              <h3 className="text-sm font-bold text-emerald-300">Zone A — Rooftop Parameters</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div>
                  <label className="label">Total Roof ({areaUnit})</label>
                  <input type="number" className="field" value={displayArea(form.rooftopTotalAreaSqm)} onChange={(e) => updateField('rooftopTotalAreaSqm', parseArea(Number(e.target.value)))} />
                </div>
                <div>
                  <label className="label">Usable Roof ({areaUnit})</label>
                  <input type="number" className="field" value={displayArea(form.rooftopUsableAreaSqm)} onChange={(e) => updateField('rooftopUsableAreaSqm', parseArea(Number(e.target.value)))} />
                </div>
                <div>
                  <label className="label">Roof Construction</label>
                  <select className="field" value={form.rooftopType} onChange={(e) => updateField('rooftopType', e.target.value as any)}>
                    <option value="metal-peb">PEB Metal Shed</option>
                    <option value="rcc">RCC Concrete Slab</option>
                    <option value="curved">Curved Roof</option>
                    <option value="asbestos">Asbestos (Restricted)</option>
                    <option value="mixed">Mixed</option>
                  </select>
                </div>
                <div>
                  <label className="label">Roof Shading (%)</label>
                  <input type="number" min={0} max={80} className="field" value={form.rooftopShadingPct} onChange={(e) => updateField('rooftopShadingPct', Number(e.target.value))} />
                </div>
                <div>
                  <label className="label">Walkway/Setback (%)</label>
                  <input type="number" min={5} max={50} className="field" value={form.rooftopSetbackFactorPct ?? 18} onChange={(e) => updateField('rooftopSetbackFactorPct', Number(e.target.value))} />
                </div>
              </div>
            </div>
          )}

          {(form.spaceMode === 'open_space' || form.spaceMode === 'combined') && (
            <div className="rounded-xl border border-line bg-ink-mist p-5 space-y-4">
              <h3 className="text-sm font-bold text-sky-400">Zone B — Open Space Parameters</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div>
                  <label className="label">Total Open Area ({areaUnit})</label>
                  <input type="number" className="field" value={displayArea(form.openSpaceTotalAreaSqm)} onChange={(e) => updateField('openSpaceTotalAreaSqm', parseArea(Number(e.target.value)))} />
                </div>
                <div>
                  <label className="label">Usable Open Area ({areaUnit})</label>
                  <input type="number" className="field" value={displayArea(form.openSpaceUsableAreaSqm)} onChange={(e) => updateField('openSpaceUsableAreaSqm', parseArea(Number(e.target.value)))} />
                </div>
                <div>
                  <label className="label">Ground / Surface Type</label>
                  <select className="field" value={form.openSpaceGroundType || 'parking-carport'} onChange={(e) => updateField('openSpaceGroundType', e.target.value as any)}>
                    <option value="parking-carport">Parking Lot (Solar Carport)</option>
                    <option value="soil">Compacted Soil / Yard</option>
                    <option value="paved">Paved Concrete Yard</option>
                    <option value="rocky">Rocky Terrain</option>
                  </select>
                </div>
                <div>
                  <label className="label">Shading (%)</label>
                  <input type="number" min={0} max={80} className="field" value={form.openSpaceShadingPct} onChange={(e) => updateField('openSpaceShadingPct', Number(e.target.value))} />
                </div>
                <div>
                  <label className="label">Row Spacing/Access (%)</label>
                  <input type="number" min={10} max={60} className="field" value={form.openSpaceSetbackFactorPct ?? 25} onChange={(e) => updateField('openSpaceSetbackFactorPct', Number(e.target.value))} />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 4: SOLAR PANEL CONFIGURATION */}
      {step === 4 && (
        <div className="space-y-6">
          <div className="card p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Step 4 — Solar Layout &amp; Module Configuration</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(form.spaceMode === 'rooftop' || form.spaceMode === 'combined') && (
                <div>
                  <label className="label">Rooftop Panel Tech</label>
                  <select className="field" value={form.rooftopPanelTechId || 'flexible-cigs'} onChange={(e) => updateField('rooftopPanelTechId', e.target.value as PanelTechnologyId)}>
                    {Object.values(PANEL_TECHNOLOGIES).map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {(form.spaceMode === 'open_space' || form.spaceMode === 'combined') && (
                <div>
                  <label className="label">Open Space Panel Tech</label>
                  <select className="field" value={form.openSpacePanelTechId || 'rigid-topcon'} onChange={(e) => updateField('openSpacePanelTechId', e.target.value as PanelTechnologyId)}>
                    {Object.values(PANEL_TECHNOLOGIES).map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="label">Target Capacity Override (kWp, 0=Auto)</label>
                <input type="number" min={0} className="field" value={form.targetCapacityKw ?? 0} onChange={(e) => updateField('targetCapacityKw', Number(e.target.value))} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {result.rooftopSummary && (
              <div className="card p-5 space-y-2">
                <span className="badge-emerald">Zone A: Rooftop</span>
                <p className="text-xl font-extrabold text-white">{result.rooftopSummary.allocatedCapacityKw} kWp</p>
                <p className="text-xs text-ink-muted">
                  Net Installable Area: {result.rooftopSummary.netInstallableAreaSqm} m² • {result.rooftopSummary.panelCount} modules • {result.rooftopSummary.spaceUtilizationPct}% space utilization
                </p>
              </div>
            )}
            {result.openSpaceSummary && (
              <div className="card p-5 space-y-2">
                <span className="badge-sky">Zone B: Open Space</span>
                <p className="text-xl font-extrabold text-white">{result.openSpaceSummary.allocatedCapacityKw} kWp</p>
                <p className="text-xs text-ink-muted">
                  Net Installable Area: {result.openSpaceSummary.netInstallableAreaSqm} m² • {result.openSpaceSummary.panelCount} modules • {result.openSpaceSummary.spaceUtilizationPct}% space utilization
                </p>
              </div>
            )}
            <div className="card p-5 space-y-2 border-emerald-500/35">
              <span className="badge-amber">Combined Plant Summary</span>
              <p className="text-xl font-extrabold text-emerald-300">{result.recommendedSystemSizeKw} kWp</p>
              <p className="text-xs text-ink-muted">
                {result.totalPanelCount} Total Modules • Max Site Potential: {result.combinedMaxCapacityKw} kWp ({result.combinedInstallableAreaSqm} m² net)
              </p>
            </div>
          </div>
        </div>
      )}

      {/* STEP 5: COMMERCIAL ENERGY & BESS STORAGE */}
      {step === 5 && (
        <div className="space-y-6">
          <div className="card p-6 space-y-5">
            <h2 className="text-lg font-bold text-white">Step 5 — Commercial Energy Demand &amp; Battery Storage (BESS)</h2>
            <div className="flex items-center gap-3 rounded-xl border border-line bg-ink-mist p-4">
              <input
                id="bess-toggle"
                type="checkbox"
                checked={Boolean(form.includeBatteryStorage)}
                onChange={(e) => updateField('includeBatteryStorage', e.target.checked)}
                className="h-4 w-4 accent-sky-400"
              />
              <label htmlFor="bess-toggle" className="text-sm font-semibold text-white cursor-pointer">
                Include Commercial Battery Energy Storage (BESS) for Peak Demand Shaving &amp; ToD Arbitrage
              </label>
            </div>

            {form.includeBatteryStorage && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="label">Energy Capacity (kWh)</label>
                  <input type="number" className="field" value={form.batteryEnergyKwh ?? 100} onChange={(e) => updateField('batteryEnergyKwh', Number(e.target.value))} />
                  <p className="mt-1 text-[11px] text-ink-faint">Stored energy volume (kWh)</p>
                </div>
                <div>
                  <label className="label">Inverter Power Rating (kW)</label>
                  <input type="number" className="field" value={form.batteryPowerKw ?? 50} onChange={(e) => updateField('batteryPowerKw', Number(e.target.value))} />
                  <p className="mt-1 text-[11px] text-ink-faint">Discharge power rate (kW)</p>
                </div>
                <div>
                  <label className="label">BESS Capex (₹/kWh)</label>
                  <input type="number" className="field" value={form.batteryCostPerKwhInr ?? 18500} onChange={(e) => updateField('batteryCostPerKwhInr', Number(e.target.value))} />
                </div>
                <div>
                  <label className="label">Peak vs Off-Peak Spread (₹/kWh)</label>
                  <input type="number" step="0.2" className="field" value={form.todArbitrageSpreadInr ?? 3.5} onChange={(e) => updateField('todArbitrageSpreadInr', Number(e.target.value))} />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Annual Energy Demand</p>
              <p className="mt-1 text-xl font-extrabold text-white">{formatNumber(result.annualConsumptionKwh)} kWh</p>
              <p className="text-[11px] text-ink-muted">Est. Peak: {result.estimatedPeakDemandKva} kVA</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Solar Generation (Yr 1)</p>
              <p className="mt-1 text-xl font-extrabold text-emerald-300">{formatNumber(result.annualGenerationYear1Kwh)} kWh</p>
              <p className="text-[11px] text-ink-muted">Energy Offset: {result.energyOffsetPct}%</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Grid Dependence After Solar</p>
              <p className="mt-1 text-xl font-extrabold text-sky-400">{result.gridDependenceAfterPct}%</p>
              <p className="text-[11px] text-ink-muted">{result.annualCo2AbatedTonnes} tCO₂/yr abated</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Storage (Energy / Power)</p>
              <p className="mt-1 text-xl font-extrabold text-white">
                {result.batteryStorageKwh} kWh / {result.batteryPowerKw} kW
              </p>
              <p className="text-[11px] text-emerald-300">
                ToD + Demand Benefit: {formatInr(result.annualBatteryArbitrageSavingsInr)}/yr
              </p>
            </div>
          </div>
        </div>
      )}

      {/* STEP 6: COMMERCIAL FINANCIAL ANALYSIS */}
      {step === 6 && (
        <div className="space-y-6">
          <div className="card p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Step 6 — Commercial Capex, Tax Shield &amp; Financial Assumptions</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="label">Tariff Escalation (%/yr)</label>
                <input type="number" step="0.5" className="field" value={form.tariffEscalationPct ?? 5} onChange={(e) => updateField('tariffEscalationPct', Number(e.target.value))} />
              </div>
              <div>
                <label className="label">Annual O&amp;M (₹/kW/yr)</label>
                <input type="number" step="50" className="field" value={form.annualOmPerKwInr ?? 650} onChange={(e) => updateField('annualOmPerKwInr', Number(e.target.value))} />
              </div>
              <div>
                <label className="label">Corporate Tax Rate (%)</label>
                <input type="number" step="1" className="field" value={form.corporateTaxRatePct ?? 26} onChange={(e) => updateField('corporateTaxRatePct', Number(e.target.value))} />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.applyAcceleratedDepreciation)}
                    onChange={(e) => updateField('applyAcceleratedDepreciation', e.target.checked)}
                    className="h-4 w-4 accent-emerald-400"
                  />
                  Apply 40% Accelerated Depreciation
                </label>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-line">
              <div>
                <p className="text-xs text-ink-faint">Equipment + EPC + BOS</p>
                <p className="text-lg font-bold text-white">{formatInr(result.grossCapexInr)}</p>
              </div>
              <div>
                <p className="text-xs text-ink-faint">Sec. 32 40% AD Tax Shield</p>
                <p className="text-lg font-bold text-sky-400">{formatInr(result.acceleratedDepreciationShieldInr)}</p>
              </div>
              <div>
                <p className="text-xs text-ink-faint">Net Investment</p>
                <p className="text-lg font-bold text-emerald-300">{formatInr(result.netInvestmentInr)}</p>
              </div>
              <div>
                <p className="text-xs text-ink-faint">Payback / IRR / LCOE</p>
                <p className="text-lg font-bold text-white">
                  {result.cashflowPaybackYears ?? result.simplePaybackYears} yrs • {result.irrPct ?? '—'}% IRR • ₹{result.lcoeInrPerKwh}/kWh
                </p>
                <p className="text-[11px] text-ink-muted">Disc. Payback: {result.discountedPaybackYears ?? '—'} yrs</p>
              </div>
            </div>
          </div>

          <ProjectionCharts
            projections={result.projections}
            grossCostInr={result.grossCapexInr}
            subsidyOrTaxShieldInr={result.acceleratedDepreciationShieldInr}
            netInvestmentInr={result.netInvestmentInr}
            subsidyLabel="40% Accelerated Depreciation Shield"
          />
        </div>
      )}

      {/* STEP 7: EXECUTIVE REPORT PREVIEW & SAVE */}
      {step === 7 && (
        <div className="card p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-4">
            <div>
              <h2 className="text-lg font-bold text-white">Step 7 — Commercial Solar &amp; BOQ Report Ready</h2>
              <p className="text-xs text-ink-muted">
                Review the generated engineering BOQ and save to open the full 22-section printable PDF Commercial Report.
              </p>
            </div>
            <button type="button" disabled={saving} onClick={() => handleSave('completed')} className="btn-primary text-xs">
              <FileText className="h-4 w-4" />
              {saving ? 'Generating...' : 'Save & Open Full Report'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-faint uppercase">
                  <th className="py-2 pr-3">Engineered BOQ Item</th>
                  <th className="py-2 pr-3">Specification</th>
                  <th className="py-2 pr-3">Quantity</th>
                  <th className="py-2 text-right">Est. Capex</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {result.generatedBoq.map((b, i) => (
                  <tr key={i}>
                    <td className="py-2.5 pr-3 font-semibold text-white">{b.item}</td>
                    <td className="py-2.5 pr-3 text-ink-muted">{b.specification}</td>
                    <td className="py-2.5 pr-3 font-mono text-emerald-300">{b.quantity}</td>
                    <td className="py-2.5 text-right font-mono text-white">{b.estimatedCostInr ? formatInr(b.estimatedCostInr) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Footer Nav */}
      <div className="flex items-center justify-between pt-2">
        <button type="button" disabled={step === 1} onClick={() => setStep((s) => Math.max(1, s - 1))} className="btn-outline text-xs">
          <ArrowLeft className="h-4 w-4" /> Previous
        </button>
        {step < 7 ? (
          <button type="button" onClick={() => validateAndGo(step + 1)} className="btn-primary text-xs">
            Next Step <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button type="button" disabled={saving} onClick={() => handleSave('completed')} className="btn-primary text-xs">
            Complete &amp; Open Report
          </button>
        )}
      </div>
    </div>
  );
}
