import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  Home,
  Save,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import {
  DISCOM_TARIFFS,
  PANEL_TECHNOLOGIES,
  calculateResidentialSolar,
  sqftToSqm,
  sqmToSqft,
  type PanelTechnologyId,
  type ResidentialAnalysisInput,
} from '@shared/solarEngine';
import { useAuth } from '@/context/AuthContext';
import { apiRequest, formatInr, formatNumber } from '@/lib/api';
import { ProjectionCharts } from '@/components/ProjectionCharts';

const STEPS = [
  'Customer Info',
  'Electricity & Bill OCR',
  'Property & Rooftop',
  'System Configuration',
  'Solar ROI Metrics',
  '20-Year Projection',
  'Recommendations & Save',
];

export default function ResidentialWizardPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const existingProjectId = searchParams.get('projectId');
  const [projectId, setProjectId] = useState<string | undefined>(existingProjectId || undefined);
  const [step, setStep] = useState(1);
  const [areaUnit, setAreaUnit] = useState<'sqft' | 'sqm'>(user?.preferences?.areaUnit || 'sqft');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Bill Upload / OCR State
  const [uploadingBill, setUploadingBill] = useState(false);
  const [billFileName, setBillFileName] = useState<string | null>(null);
  const [ocrDocumentId, setOcrDocumentId] = useState<string | null>(null);
  const [ocrNote, setOcrNote] = useState<string | null>(null);
  const [ocrMethod, setOcrMethod] = useState<string | null>(null);
  const [ocrRawPreview, setOcrRawPreview] = useState<string>('');
  const [ocrConfirmed, setOcrConfirmed] = useState(true); // true until a file is uploaded, then requires confirmation

  const [form, setForm] = useState<ResidentialAnalysisInput>({
    customerName: user?.fullName || '',
    email: user?.email || '',
    phone: user?.phone || '',
    state: DISCOM_TARIFFS[user?.stateDiscom || 'karnataka-bescom']?.state || 'Karnataka',
    district: '',
    city: user?.city || 'Bengaluru',
    locality: '',
    pinCode: '',
    address: '',
    latitude: null,
    longitude: null,
    propertyType: 'independent-house',
    connectionType: 'single-phase',
    discomKey: user?.stateDiscom || 'karnataka-bescom',
    electricityProvider: DISCOM_TARIFFS[user?.stateDiscom || 'karnataka-bescom']?.discom || 'BESCOM',
    monthlyBillInr: 4500,
    monthlyUnitsKwh: 573,
    billingPeriod: 'monthly',
    tariffPerKwh: 7.85,
    consumerCategory: 'LT-2(a) Domestic',
    sanctionedLoadKw: 5,
    householdMembers: 4,
    totalPropertyAreaSqm: 150,
    rooftopAreaSqm: 95,
    usableRooftopAreaSqm: 65,
    roofType: 'rcc',
    roofOrientation: 'flat',
    shadingCondition: 'minimal',
    existingSolarKw: 0,
    panelTechId: 'rigid-topcon',
    customSystemSizeKw: 0,
    tariffEscalationPct: 5,
    degradationPct: 0.55,
    annualOmPerKwInr: 850,
    omEscalationPct: 3,
    discountRatePct: 8,
    selfConsumptionPct: 65,
    netMeterExportRatio: 1,
    isGridConnected: true,
    subsidyEligibilityConfirmed: true,
    projectionYears: 20,
  });

  const [projectTitle, setProjectTitle] = useState('Residential Rooftop Solar Analysis');

  // Load existing project if resuming draft or inspecting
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
      .catch(() => {
        // Ignore missing ID
      });
  }, [existingProjectId]);

  const result = useMemo(() => calculateResidentialSolar(form), [form]);

  const updateField = <K extends keyof ResidentialAnalysisInput>(key: K, value: ResidentialAnalysisInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleDiscomChange = (key: string) => {
    const discom = DISCOM_TARIFFS[key];
    if (!discom) return;
    setForm((prev) => ({
      ...prev,
      discomKey: key,
      state: discom.state,
      electricityProvider: discom.discom,
      tariffPerKwh: discom.residentialAvgKwh,
    }));
  };

  const handleBillUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBill(true);
    setOcrNote(null);
    setBillFileName(file.name);
    setOcrConfirmed(false);

    try {
      const fd = new FormData();
      fd.append('file', file);
      if (projectId) fd.append('projectId', projectId);

      const resp = await apiRequest<{
        documentId: string;
        fileName: string;
        extracted: {
          consumerName?: string;
          electricityProvider?: string;
          discomKeySuggestion?: string;
          consumerCategory?: string;
          billingPeriod?: string;
          unitsConsumedKwh?: number;
          totalBillAmountInr?: number;
          tariffPerKwh?: number;
          sanctionedLoadKw?: number;
          extractionMethod: string;
          confidenceNote: string;
          rawTextPreview: string;
        };
      }>('/uploads/bill', {
        method: 'POST',
        body: fd,
      });

      const ext = resp.extracted;
      setOcrDocumentId(resp.documentId);
      setOcrMethod(ext.extractionMethod);
      setOcrNote(ext.confidenceNote);
      setOcrRawPreview(ext.rawTextPreview || '');

      setForm((prev) => ({
        ...prev,
        customerName: ext.consumerName || prev.customerName,
        electricityProvider: ext.electricityProvider || prev.electricityProvider,
        discomKey: ext.discomKeySuggestion || prev.discomKey,
        consumerCategory: ext.consumerCategory || prev.consumerCategory,
        monthlyUnitsKwh: ext.unitsConsumedKwh || prev.monthlyUnitsKwh,
        monthlyBillInr: ext.totalBillAmountInr || prev.monthlyBillInr,
        tariffPerKwh: ext.tariffPerKwh || prev.tariffPerKwh,
        sanctionedLoadKw: ext.sanctionedLoadKw || prev.sanctionedLoadKw,
      }));
    } catch (err) {
      setOcrNote(`Upload failed: ${(err as Error).message}`);
      setOcrConfirmed(true);
    } finally {
      setUploadingBill(false);
    }
  };

  const handleConfirmOcr = async () => {
    setOcrConfirmed(true);
    if (ocrDocumentId) {
      await apiRequest(`/uploads/${ocrDocumentId}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          confirmedData: {
            monthlyBillInr: form.monthlyBillInr,
            monthlyUnitsKwh: form.monthlyUnitsKwh,
            tariffPerKwh: form.tariffPerKwh,
            sanctionedLoadKw: form.sanctionedLoadKw,
          },
        }),
      }).catch(() => {});
    }
  };

  const validateStep = (targetStep: number): boolean => {
    setValidationError(null);
    if (step === 1 && targetStep > 1) {
      if (!form.customerName.trim()) {
        setValidationError('Customer name is required.');
        return false;
      }
      if (!form.email.trim() || !form.email.includes('@')) {
        setValidationError('Valid customer email is required.');
        return false;
      }
    }
    if (step === 2 && targetStep > 2) {
      if (!ocrConfirmed) {
        setValidationError('Please review and confirm the extracted bill values before proceeding.');
        return false;
      }
      if (!form.monthlyBillInr || form.monthlyBillInr <= 0) {
        setValidationError('Monthly electricity bill amount must be greater than zero.');
        return false;
      }
    }
    if (step === 3 && targetStep > 3) {
      if (!form.usableRooftopAreaSqm || form.usableRooftopAreaSqm <= 0) {
        setValidationError('Usable rooftop area must be greater than zero.');
        return false;
      }
    }
    return true;
  };

  const goToStep = (next: number) => {
    if (!validateStep(next)) return;
    setStep(next);
  };

  const handleSave = async (status: 'draft' | 'completed') => {
    if (status === 'completed' && !ocrConfirmed) {
      setValidationError('Please confirm OCR-extracted bill fields in Step 2 before finalizing.');
      return;
    }
    setSaving(true);
    setSaveFeedback(null);
    try {
      const title =
        projectTitle.trim() ||
        `${form.customerName || 'Home'} — ${result.recommendedSystemSizeKw} kW Solar`;

      const resp = await apiRequest<{ projectId: string; reportId: string | null; reportNumber: string | null }>(
        '/projects',
        {
          method: 'POST',
          body: JSON.stringify({
            id: projectId,
            moduleType: 'residential',
            title,
            status,
            currentStep: step,
            input: form,
            generateReport: status === 'completed',
          }),
        },
      );
      setProjectId(resp.projectId);
      setSaveFeedback(
        status === 'draft'
          ? 'Draft saved! You can resume anytime from Saved Projects.'
          : `Analysis saved and Report ${resp.reportNumber || ''} generated.`,
      );
      if (status === 'completed' && resp.reportId) {
        setTimeout(() => navigate(`/reports/${resp.reportId}`), 900);
      }
    } catch (err) {
      setValidationError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const areaDisplay = (sqm: number | undefined) => {
    const val = Number(sqm || 0);
    return areaUnit === 'sqft' ? Math.round(sqmToSqft(val)) : Number(val.toFixed(1));
  };

  const parseAreaInput = (val: number) => (areaUnit === 'sqft' ? sqftToSqm(val) : val);

  return (
    <div className="space-y-6">
      {/* Header + Save Draft Bar */}
      <div className="card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Home className="h-4 w-4 text-emerald-400" />
            <span className="badge-emerald">Form 1 • Residential Solar ROI</span>
          </div>
          <input
            type="text"
            value={projectTitle}
            onChange={(e) => setProjectTitle(e.target.value)}
            className="mt-2 bg-transparent text-xl sm:text-2xl font-extrabold text-white border-b border-transparent focus:border-emerald-400 focus:outline-none w-full"
            aria-label="Project Title"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('draft')}
            className="btn-outline text-xs py-2"
          >
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('completed')}
            className="btn-primary text-xs py-2"
          >
            <FileText className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Complete & Generate Report'}
          </button>
        </div>
      </div>

      {/* Progress Stepper */}
      <div className="card p-3 overflow-x-auto">
        <div className="flex items-center gap-1.5 min-w-[700px]">
          {STEPS.map((label, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            return (
              <button
                key={label}
                type="button"
                onClick={() => goToStep(num)}
                className={`flex-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition ${
                  active
                    ? 'bg-emerald-400 text-[#07110f]'
                    : done
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-ink-mist text-ink-muted hover:text-white'
                }`}
              >
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
                    active ? 'bg-[#07110f] text-emerald-400' : 'bg-white/10'
                  }`}
                >
                  {num}
                </span>
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {validationError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {saveFeedback && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{saveFeedback}</span>
        </div>
      )}

      {/* ── STEP 1: CUSTOMER INFORMATION ── */}
      {step === 1 && (
        <div className="card p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-white">Step 1 — Customer &amp; Site Information</h2>
            <p className="text-xs text-ink-muted">Enter residential consumer details and DISCOM jurisdiction</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">Customer Name *</label>
              <input
                type="text"
                className="field"
                value={form.customerName}
                onChange={(e) => updateField('customerName', e.target.value)}
                placeholder="Full Name"
              />
            </div>
            <div>
              <label className="label">Email Address *</label>
              <input
                type="email"
                className="field"
                value={form.email}
                onChange={(e) => updateField('email', e.target.value)}
                placeholder="customer@example.com"
              />
            </div>
            <div>
              <label className="label">Phone (Optional)</label>
              <input
                type="tel"
                className="field"
                value={form.phone || ''}
                onChange={(e) => updateField('phone', e.target.value)}
                placeholder="+91 98860 12345"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label">State &amp; DISCOM *</label>
              <select
                className="field"
                value={form.discomKey}
                onChange={(e) => handleDiscomChange(e.target.value)}
              >
                {Object.values(DISCOM_TARIFFS).map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.state} — {d.discom}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">District</label>
              <input
                type="text"
                className="field"
                value={form.district || ''}
                onChange={(e) => updateField('district', e.target.value)}
                placeholder="Bengaluru Urban"
              />
            </div>
            <div>
              <label className="label">City</label>
              <input
                type="text"
                className="field"
                value={form.city || ''}
                onChange={(e) => updateField('city', e.target.value)}
                placeholder="Bengaluru"
              />
            </div>
            <div>
              <label className="label">PIN Code</label>
              <input
                type="text"
                className="field"
                value={form.pinCode || ''}
                onChange={(e) => updateField('pinCode', e.target.value)}
                placeholder="560036"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">Locality</label>
              <input
                type="text"
                className="field"
                value={form.locality || ''}
                onChange={(e) => updateField('locality', e.target.value)}
                placeholder="Indiranagar / Whitefield"
              />
            </div>
            <div className="md:col-span-2">
              <label className="label">Street Address</label>
              <input
                type="text"
                className="field"
                value={form.address || ''}
                onChange={(e) => updateField('address', e.target.value)}
                placeholder="House No, Street, Landmark"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label">Property Type</label>
              <select
                className="field"
                value={form.propertyType}
                onChange={(e) => updateField('propertyType', e.target.value as any)}
              >
                <option value="independent-house">Independent House</option>
                <option value="villa">Villa / Duplex</option>
                <option value="row-house">Row House</option>
                <option value="apartment-society">Apartment / RWA Common Load</option>
                <option value="farmhouse">Farmhouse</option>
              </select>
            </div>
            <div>
              <label className="label">Connection Type</label>
              <select
                className="field"
                value={form.connectionType}
                onChange={(e) => updateField('connectionType', e.target.value as any)}
              >
                <option value="single-phase">Single Phase (230V)</option>
                <option value="three-phase">Three Phase (415V)</option>
              </select>
            </div>
            <div>
              <label className="label">GPS Latitude (Optional)</label>
              <input
                type="number"
                step="0.0001"
                className="field"
                value={form.latitude ?? ''}
                onChange={(e) => updateField('latitude', e.target.value ? Number(e.target.value) : null)}
                placeholder="12.9716"
              />
            </div>
            <div>
              <label className="label">GPS Longitude (Optional)</label>
              <input
                type="number"
                step="0.0001"
                className="field"
                value={form.longitude ?? ''}
                onChange={(e) => updateField('longitude', e.target.value ? Number(e.target.value) : null)}
                placeholder="77.5946"
              />
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 2: ELECTRICITY CONSUMPTION & BILL OCR ── */}
      {step === 2 && (
        <div className="card p-6 space-y-6">
          <div>
            <h2 className="text-lg font-bold text-white">Step 2 — Electricity Consumption &amp; Bill Upload</h2>
            <p className="text-xs text-ink-muted">
              Upload an electricity bill (PNG, JPG, PDF, TXT) to run OCR extraction, then verify and edit all extracted values.
            </p>
          </div>

          <div className="rounded-xl border border-dashed border-emerald-500/40 bg-emerald-500/5 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <UploadCloud className="h-6 w-6 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">
                  {billFileName ? `Uploaded: ${billFileName}` : 'Upload Electricity Bill (Image or PDF)'}
                </p>
                <p className="text-xs text-ink-muted">
                  Runs Tesseract OCR / PDF text parser on the backend. Extracted values are never treated as verified until confirmed.
                </p>
              </div>
            </div>
            <label className="btn-secondary text-xs cursor-pointer shrink-0">
              {uploadingBill ? 'Extracting...' : 'Choose Bill File'}
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.pdf,.txt"
                onChange={handleBillUpload}
                className="hidden"
              />
            </label>
          </div>

          {ocrNote && (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="badge-sky">Extraction Method: {ocrMethod}</span>
                {ocrConfirmed ? (
                  <span className="badge-emerald">
                    <CheckCircle2 className="h-3 w-3" /> User Confirmed
                  </span>
                ) : (
                  <span className="badge-amber">Unverified — Review &amp; Confirm Below</span>
                )}
              </div>
              <p className="text-xs text-ink-text">{ocrNote}</p>
              {ocrRawPreview && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-sky-400 font-semibold">View raw extracted text snippet</summary>
                  <pre className="mt-2 max-h-32 overflow-y-auto rounded bg-ink p-2.5 font-mono text-[11px] text-ink-muted whitespace-pre-wrap">
                    {ocrRawPreview}
                  </pre>
                </details>
              )}
              {!ocrConfirmed && (
                <button type="button" onClick={handleConfirmOcr} className="btn-primary text-xs py-2">
                  <CheckCircle2 className="h-4 w-4" />
                  Confirm &amp; Verify Extracted Values
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="label">Electricity Provider / DISCOM</label>
              <input
                type="text"
                className="field"
                value={form.electricityProvider || ''}
                onChange={(e) => updateField('electricityProvider', e.target.value)}
              />
            </div>
            <div>
              <label className="label">Consumer Category</label>
              <input
                type="text"
                className="field"
                value={form.consumerCategory || ''}
                onChange={(e) => updateField('consumerCategory', e.target.value)}
                placeholder="LT-2(a) Domestic"
              />
            </div>
            <div>
              <label className="label">Billing Period</label>
              <select
                className="field"
                value={form.billingPeriod}
                onChange={(e) => updateField('billingPeriod', e.target.value as any)}
              >
                <option value="monthly">Monthly</option>
                <option value="bi-monthly">Bi-Monthly (2 Months)</option>
              </select>
            </div>
            <div>
              <label className="label">Bill Amount (₹) *</label>
              <input
                type="number"
                min={100}
                className="field"
                value={form.monthlyBillInr}
                onChange={(e) => updateField('monthlyBillInr', Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label">Units Consumed (kWh)</label>
              <input
                type="number"
                min={0}
                className="field"
                value={form.monthlyUnitsKwh ?? 0}
                onChange={(e) => updateField('monthlyUnitsKwh', Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label">Effective Tariff (₹/kWh)</label>
              <input
                type="number"
                step="0.05"
                min={1}
                className="field"
                value={form.tariffPerKwh ?? result.activeTariffPerKwh}
                onChange={(e) => updateField('tariffPerKwh', Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label">Sanctioned Load (kW)</label>
              <input
                type="number"
                step="0.5"
                min={1}
                className="field"
                value={form.sanctionedLoadKw ?? 5}
                onChange={(e) => updateField('sanctionedLoadKw', Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label">Household Members</label>
              <input
                type="number"
                min={1}
                className="field"
                value={form.householdMembers ?? 4}
                onChange={(e) => updateField('householdMembers', Number(e.target.value))}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 3: PROPERTY & ROOFTOP INFORMATION ── */}
      {step === 3 && (
        <div className="card p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">Step 3 — Property &amp; Rooftop Assessment</h2>
              <p className="text-xs text-ink-muted">Provide dimensions in sq.ft or m² — live conversion applied automatically</p>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-ink-mist p-1 text-xs">
              <button
                type="button"
                onClick={() => setAreaUnit('sqft')}
                className={`rounded-md px-3 py-1 font-semibold ${areaUnit === 'sqft' ? 'bg-emerald-400 text-[#07110f]' : 'text-ink-muted'}`}
              >
                sq.ft
              </button>
              <button
                type="button"
                onClick={() => setAreaUnit('sqm')}
                className={`rounded-md px-3 py-1 font-semibold ${areaUnit === 'sqm' ? 'bg-emerald-400 text-[#07110f]' : 'text-ink-muted'}`}
              >
                m²
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="label">Total Property Area ({areaUnit})</label>
              <input
                type="number"
                min={0}
                className="field"
                value={areaDisplay(form.totalPropertyAreaSqm)}
                onChange={(e) => updateField('totalPropertyAreaSqm', parseAreaInput(Number(e.target.value)))}
              />
              <p className="mt-1 text-[11px] text-ink-faint">
                {areaUnit === 'sqft' ? `≈ ${form.totalPropertyAreaSqm} m²` : `≈ ${Math.round(sqmToSqft(form.totalPropertyAreaSqm || 0))} sq.ft`}
              </p>
            </div>
            <div>
              <label className="label">Total Rooftop Area ({areaUnit})</label>
              <input
                type="number"
                min={0}
                className="field"
                value={areaDisplay(form.rooftopAreaSqm)}
                onChange={(e) => updateField('rooftopAreaSqm', parseAreaInput(Number(e.target.value)))}
              />
              <p className="mt-1 text-[11px] text-ink-faint">
                {areaUnit === 'sqft' ? `≈ ${form.rooftopAreaSqm} m²` : `≈ ${Math.round(sqmToSqft(form.rooftopAreaSqm))} sq.ft`}
              </p>
            </div>
            <div>
              <label className="label">Usable Shadow-Free Roof ({areaUnit}) *</label>
              <input
                type="number"
                min={1}
                className="field"
                value={areaDisplay(form.usableRooftopAreaSqm)}
                onChange={(e) => updateField('usableRooftopAreaSqm', parseAreaInput(Number(e.target.value)))}
              />
              <p className="mt-1 text-[11px] text-emerald-300">
                Max capacity fit: ~{result.maxRoofCapacityKw} kWp ({form.usableRooftopAreaSqm} m²)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label">Rooftop Type</label>
              <select
                className="field"
                value={form.roofType}
                onChange={(e) => updateField('roofType', e.target.value as any)}
              >
                <option value="rcc">RCC Concrete Flat Slab</option>
                <option value="metal-peb">Metal Sheet / PEB Roof</option>
                <option value="tiled">Mangalore / Clay Tiled</option>
                <option value="sloped">Sloped / Curved Roof</option>
                <option value="asbestos">Asbestos Sheet (Restricted)</option>
              </select>
            </div>
            <div>
              <label className="label">Roof Orientation</label>
              <select
                className="field"
                value={form.roofOrientation || 'flat'}
                onChange={(e) => updateField('roofOrientation', e.target.value as any)}
              >
                <option value="flat">Flat (South-tilted mounting)</option>
                <option value="south">South-Facing</option>
                <option value="east-west">East / West</option>
                <option value="north">North-Facing</option>
                <option value="unknown">Unknown</option>
              </select>
            </div>
            <div>
              <label className="label">Shading Conditions</label>
              <select
                className="field"
                value={form.shadingCondition}
                onChange={(e) => updateField('shadingCondition', e.target.value as any)}
              >
                <option value="none">No Shading (100% open sky)</option>
                <option value="minimal">Minimal Shading (6% loss)</option>
                <option value="moderate">Moderate Shading (16% loss)</option>
                <option value="heavy">Heavy Shading (32% loss)</option>
              </select>
            </div>
            <div>
              <label className="label">Existing Solar Installed (kW)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                className="field"
                value={form.existingSolarKw ?? 0}
                onChange={(e) => updateField('existingSolarKw', Number(e.target.value))}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 4: SOLAR SYSTEM CONFIGURATION ── */}
      {step === 4 && (
        <div className="space-y-6">
          <div className="card p-6 space-y-5">
            <h2 className="text-lg font-bold text-white">Step 4 — Solar System Configuration &amp; Subsidy Check</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="label">Panel Technology</label>
                <select
                  className="field"
                  value={form.panelTechId || result.panelTech.id}
                  onChange={(e) => updateField('panelTechId', e.target.value as PanelTechnologyId)}
                >
                  {Object.values(PANEL_TECHNOLOGIES).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (₹{t.defaultCostPerKwInr.toLocaleString('en-IN')}/kW)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Target System Size (kW, 0 = Auto)</label>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  className="field"
                  value={form.customSystemSizeKw ?? 0}
                  onChange={(e) => updateField('customSystemSizeKw', Number(e.target.value))}
                />
                <p className="mt-1 text-[11px] text-ink-faint">Auto-recommended: {result.recommendedSystemSizeKw} kWp</p>
              </div>
              <div>
                <label className="label">Grid Connection Status</label>
                <select
                  className="field"
                  value={form.isGridConnected ? 'grid' : 'offgrid'}
                  onChange={(e) => updateField('isGridConnected', e.target.value === 'grid')}
                >
                  <option value="grid">Grid-Connected (Net Metering)</option>
                  <option value="offgrid">Off-Grid (No Net Metering)</option>
                </select>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-start gap-3">
              <input
                id="pmsg-confirm"
                type="checkbox"
                checked={Boolean(form.subsidyEligibilityConfirmed)}
                onChange={(e) => updateField('subsidyEligibilityConfirmed', e.target.checked)}
                className="mt-1 h-4 w-4 accent-emerald-400"
              />
              <label htmlFor="pmsg-confirm" className="text-xs text-ink-text cursor-pointer">
                <strong className="text-white block">Confirm PM Surya Ghar / State Subsidy Eligibility Conditions</strong>
                I confirm this is a residential grid-connected meter, ALMM DCR modules will be used, and no prior MNRE residential subsidy was claimed on this meter. ({result.subsidy.reason})
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Recommended Capacity</p>
              <p className="mt-1 text-xl font-extrabold text-emerald-300">{result.recommendedSystemSizeKw} kWp</p>
              <p className="text-[11px] text-ink-muted">{result.panelCount} × {result.panelTech.wattageWp}Wp panels</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Roof Area Needed / Avail</p>
              <p className="mt-1 text-xl font-extrabold text-white">
                {result.requiredPanelAreaSqm} / {result.availableUsableRoofSqm} m²
              </p>
              <p className="text-[11px] text-ink-muted">
                {result.roofAreaSufficient ? `${result.roofUtilizationPct}% utilization` : 'Exceeds usable area'}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Est. Monthly / Yr-1 Gen</p>
              <p className="mt-1 text-xl font-extrabold text-sky-400">{formatNumber(result.monthlyGenerationAvgKwh)} kWh/mo</p>
              <p className="text-[11px] text-ink-muted">{formatNumber(result.annualGenerationYear1Kwh)} kWh in Yr 1</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-ink-faint">Net Cost (After Subsidy)</p>
              <p className="mt-1 text-xl font-extrabold text-white">{formatInr(result.netInstallationCostInr)}</p>
              <p className="text-[11px] text-emerald-300">
                Gross {formatInr(result.grossInstallationCostInr)} − {formatInr(result.subsidy.totalSubsidyInr)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 5: SOLAR ROI CALCULATION ── */}
      {step === 5 && (
        <div className="space-y-6">
          <div className="card p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Step 5 — Solar ROI &amp; Adjustable Financial Assumptions</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="label">Tariff Escalation (%/yr)</label>
                <input
                  type="number"
                  step="0.5"
                  className="field"
                  value={form.tariffEscalationPct ?? 5}
                  onChange={(e) => updateField('tariffEscalationPct', Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label">PV Degradation (%/yr)</label>
                <input
                  type="number"
                  step="0.05"
                  className="field"
                  value={form.degradationPct ?? 0.55}
                  onChange={(e) => updateField('degradationPct', Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label">Annual O&amp;M (₹/kW/yr)</label>
                <input
                  type="number"
                  step="50"
                  className="field"
                  value={form.annualOmPerKwInr ?? 850}
                  onChange={(e) => updateField('annualOmPerKwInr', Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label">Discount Rate for NPV (%)</label>
                <input
                  type="number"
                  step="0.5"
                  className="field"
                  value={form.discountRatePct ?? 8}
                  onChange={(e) => updateField('discountRatePct', Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="card p-5">
              <p className="text-xs text-ink-faint">Simple ROI (Year-1 Net / Net Cost)</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-300">{result.simpleRoiPct}%</p>
              <p className="text-xs text-ink-muted">Yr-1 Net Savings: {formatInr(result.year1NetSavingsInr)}</p>
            </div>
            <div className="card p-5">
              <p className="text-xs text-ink-faint">Payback Period (Simple vs Cashflow)</p>
              <p className="mt-1 text-2xl font-extrabold text-white">
                {result.cashflowPaybackYears ?? result.simplePaybackYears} yrs
              </p>
              <p className="text-xs text-ink-muted">
                Simple: {result.simplePaybackYears} yrs | Break-Even: Year {result.breakEvenYear ?? '—'}
              </p>
            </div>
            <div className="card p-5">
              <p className="text-xs text-ink-faint">20-Year Lifetime Net Savings</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-300">{formatInr(result.lifetimeNetSavingsInr)}</p>
              <p className="text-xs text-ink-muted">Cumulative ROI: {result.lifetimeRoiPct}%</p>
            </div>
            <div className="card p-5">
              <p className="text-xs text-ink-faint">Cashflow IRR, NPV &amp; LCOE</p>
              <p className="mt-1 text-2xl font-extrabold text-sky-400">
                {result.irrPct !== null ? `${result.irrPct}% IRR` : '—'} • ₹{result.lcoeInrPerKwh}/kWh
              </p>
              <p className="text-xs text-ink-muted">
                NPV @{result.assumptions.discountRatePct}%: {formatInr(result.npvInr)} • Disc. Payback: {result.discountedPaybackYears ?? '—'} yrs
              </p>
            </div>
          </div>

          {/* 3-Scenario Yield Sensitivity Band */}
          <div className="card p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Yield Sensitivity Scenarios (Conservative / Base / Optimistic)</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {result.scenarios.map((sc) => (
                <div key={sc.label} className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
                  <p className="font-bold text-emerald-300">{sc.label}</p>
                  <p className="text-ink-muted">Yr-1 Gen: <strong className="text-white">{formatNumber(sc.year1GenKwh)} kWh</strong></p>
                  <p className="text-ink-muted">Yr-1 Net Savings: <strong className="text-white">{formatInr(sc.year1NetSavingsInr)}</strong></p>
                  <p className="text-ink-muted">Payback: <strong className="text-white">{sc.simplePaybackYears} yrs</strong> • 20-Yr Net: <strong className="text-emerald-300">{formatInr(sc.lifetimeNetSavingsInr)}</strong></p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 6: 20-YEAR PROJECTION ── */}
      {step === 6 && (
        <div className="space-y-6">
          <ProjectionCharts
            projections={result.projections}
            grossCostInr={result.grossInstallationCostInr}
            subsidyOrTaxShieldInr={result.subsidy.totalSubsidyInr}
            netInvestmentInr={result.netInstallationCostInr}
            subsidyLabel="PM Surya Ghar / State Subsidy"
          />

          <div className="card p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white">20-Year Year-by-Year Financial &amp; Energy Projection</h3>
                <p className="text-xs text-ink-muted">
                  Tariff escalation {result.assumptions.tariffEscalationPct}%/yr • PV degradation {result.assumptions.degradationPct}%/yr • O&amp;M ₹{result.assumptions.annualOmPerKwInr}/kW/yr (+{result.assumptions.omEscalationPct}%/yr)
                </p>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[460px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-ink-surface border-b border-line text-ink-faint uppercase">
                  <tr>
                    <th className="py-2.5 pr-3">Yr</th>
                    <th className="py-2.5 pr-3 text-right">Gen (kWh)</th>
                    <th className="py-2.5 pr-3 text-right">Deg %</th>
                    <th className="py-2.5 pr-3 text-right">Tariff</th>
                    <th className="py-2.5 pr-3 text-right">Gross Savings</th>
                    <th className="py-2.5 pr-3 text-right">O&amp;M</th>
                    <th className="py-2.5 pr-3 text-right">Net Savings</th>
                    <th className="py-2.5 pr-3 text-right">Cum. Net Cash Flow</th>
                    <th className="py-2.5 pr-3 text-right">Cum. ROI</th>
                    <th className="py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/50 font-mono">
                  {result.projections.map((row) => (
                    <tr key={row.year} className="hover:bg-white/[0.02]">
                      <td className="py-2 pr-3 font-bold text-white">Y{row.year}</td>
                      <td className="py-2 pr-3 text-right">{formatNumber(row.generationKwh)}</td>
                      <td className="py-2 pr-3 text-right text-ink-muted">{row.degradationFactorPct}%</td>
                      <td className="py-2 pr-3 text-right">₹{row.tariffPerKwh.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right">{formatInr(row.grossSavingsInr)}</td>
                      <td className="py-2 pr-3 text-right text-ink-muted">{formatInr(row.maintenanceCostInr)}</td>
                      <td className="py-2 pr-3 text-right text-emerald-300">{formatInr(row.annualNetSavingsInr)}</td>
                      <td className={`py-2 pr-3 text-right ${row.cumulativeNetCashFlowInr >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                        {formatInr(row.cumulativeNetCashFlowInr)}
                      </td>
                      <td className="py-2 pr-3 text-right">{row.cumulativeRoiPct}%</td>
                      <td className="py-2 text-right font-sans">
                        <span
                          className={
                            row.paybackStatus === 'Break-Even Year'
                              ? 'badge-amber'
                              : row.paybackStatus === 'Net Positive'
                                ? 'badge-emerald'
                                : 'badge-muted'
                          }
                        >
                          {row.paybackStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 7: RECOMMENDATIONS & SAVE ── */}
      {step === 7 && (
        <div className="space-y-6">
          <div className="card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-emerald-400" />
              <h2 className="text-lg font-bold text-white">Step 7 — Homeowner Recommendations &amp; Final Review</h2>
            </div>
            <ul className="space-y-2.5 text-sm text-ink-text">
              {result.recommendations.map((rec, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{rec}</span>
                </li>
              ))}
            </ul>
            <div className="pt-3 border-t border-line">
              <p className="text-xs font-bold uppercase tracking-wider text-ink-faint mb-2">
                Important Engineering Limitations
              </p>
              <ul className="space-y-1 text-xs text-ink-muted list-disc pl-5">
                {result.limitations.map((lim, i) => (
                  <li key={i}>{lim}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="card p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Ready to save &amp; generate customer report?
              </p>
              <p className="text-xs text-ink-muted">
                Saves inputs, 20-year cashflows, BOQ, and creates a printable 22-section Common Solar Report.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave('completed')}
              className="btn-primary text-sm"
            >
              <FileText className="h-4 w-4" />
              {saving ? 'Generating...' : 'Save & View Full Report'}
            </button>
          </div>
        </div>
      )}

      {/* Step Navigation Footer */}
      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          disabled={step === 1}
          onClick={() => setStep((s) => Math.max(1, s - 1))}
          className="btn-outline text-xs"
        >
          <ArrowLeft className="h-4 w-4" />
          Previous
        </button>
        {step < 7 ? (
          <button type="button" onClick={() => goToStep(step + 1)} className="btn-primary text-xs">
            Next Step
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave('completed')}
            className="btn-primary text-xs"
          >
            Complete &amp; Generate Report
          </button>
        )}
      </div>
    </div>
  );
}
