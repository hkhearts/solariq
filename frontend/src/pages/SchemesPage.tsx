import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, ExternalLink, Landmark, ShieldCheck } from 'lucide-react';
import { apiRequest, formatInr } from '@/lib/api';

interface StatePolicy {
  key: string;
  state: string;
  discom: string;
  residentialAvgKwh: number;
  commercialAvgKwh: number;
  industrialAvgKwh: number;
  solarIrradianceHours: number;
  annualYieldPerKw: number;
  scheme: {
    centralScheme: string;
    centralSubsidyMaxInr: number;
    stateTopUpSubsidyInr: number;
    stateSchemeName: string;
    schemeSummary: string;
    commercialIncentive: string;
    netMeteringPolicy: string;
    eligibilityRequirements: string[];
    applicationProcess: string[];
    requiredDocuments: string[];
    officialSources: Array<{ label: string; url: string }>;
    verifiedDate: string;
    verificationNote: string;
  };
}

export default function SchemesPage() {
  const [central, setCentral] = useState<any[]>([]);
  const [states, setStates] = useState<StatePolicy[]>([]);
  const [selectedKey, setSelectedKey] = useState('karnataka-bescom');
  const [checkCat, setCheckCat] = useState<'residential' | 'commercial'>('residential');
  const [checkKw, setCheckKw] = useState(3);
  const [confirmedGrid, setConfirmedGrid] = useState(true);
  const [eligibilityResult, setEligibilityResult] = useState<any>(null);

  useEffect(() => {
    apiRequest<{ centralSchemes: any[]; states: StatePolicy[] }>('/schemes').then((res) => {
      setCentral(res.centralSchemes);
      setStates(res.states);
    });
  }, []);

  const selectedState = states.find((s) => s.key === selectedKey) || states[0];

  const runEligibilityCheck = async () => {
    const res = await apiRequest('/schemes/check-eligibility', {
      method: 'POST',
      body: JSON.stringify({
        discomKey: selectedKey,
        category: checkCat,
        systemSizeKw: checkKw,
        isGridConnected: confirmedGrid,
        eligibilityConfirmed: confirmedGrid,
        grossCapexInr: checkKw * (checkCat === 'residential' ? 52000 : 47000),
      }),
    });
    setEligibilityResult(res);
  };

  return (
    <div className="space-y-6">
      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-extrabold text-ink-text flex items-center gap-2">
              <Landmark className="h-5 w-5 text-signal-600 dark:text-emerald-400" />
              Government Solar Schemes, Subsidies &amp; Policy Directory
            </h1>
            <p className="text-xs text-ink-muted">
              Central MNRE &amp; 15-State DISCOM policies with verification dates, official portals, and eligibility rules.
            </p>
          </div>
          <span className="badge-emerald">
            <Calendar className="h-3.5 w-3.5" /> Dataset Verified: 2026-11-05
          </span>
        </div>
      </div>

      {/* Central Schemes */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {central.map((c) => (
          <div key={c.id} className="card p-5 flex flex-col justify-between gap-3">
            <div>
              <span className="badge-sky">{c.sector}</span>
              <h2 className="mt-2 text-sm font-bold text-ink-text">{c.name}</h2>
              <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-300 font-medium">{c.subsidyStructure}</p>
              <ul className="mt-3 space-y-1 text-[11px] text-ink-muted list-disc pl-4">
                {(c.eligibility || []).map((e: string, i: number) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
            <div className="pt-3 border-t border-line flex items-center justify-between text-[11px]">
              <span className="text-ink-faint">Verified: {c.verifiedDate}</span>
              <a href={c.officialUrl} target="_blank" rel="noreferrer" className="text-signal-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1 hover:underline">
                Official Portal <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        ))}
      </div>

      {/* State Selector + Interactive Eligibility Checker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 card p-5 space-y-4">
          <h3 className="text-sm font-bold text-ink-text">State &amp; Eligibility Checker</h3>
          <div>
            <label className="label">Select State / DISCOM</label>
            <select className="field" value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)}>
              {states.map((s) => (
                <option key={s.key} value={s.key}>{s.state} — {s.discom}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Category</label>
              <select className="field" value={checkCat} onChange={(e) => setCheckCat(e.target.value as any)}>
                <option value="residential">Residential</option>
                <option value="commercial">Commercial</option>
              </select>
            </div>
            <div>
              <label className="label">Capacity (kW)</label>
              <input type="number" min={1} max={1000} className="field" value={checkKw} onChange={(e) => setCheckKw(Number(e.target.value))} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-text cursor-pointer">
            <input type="checkbox" checked={confirmedGrid} onChange={(e) => setConfirmedGrid(e.target.checked)} className="h-4 w-4 accent-emerald-400" />
            Grid-connected &amp; eligible criteria confirmed
          </label>
          <button type="button" onClick={runEligibilityCheck} className="btn-primary w-full text-xs">
            <ShieldCheck className="h-4 w-4" /> Verify Eligible Incentive
          </button>

          {eligibilityResult && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs space-y-1">
              {eligibilityResult.subsidy ? (
                <>
                  <p className="font-bold text-emerald-700 dark:text-emerald-300">
                    Total Verified Subsidy: {formatInr(eligibilityResult.subsidy.totalSubsidyInr)}
                  </p>
                  <p className="text-ink-text">{eligibilityResult.subsidy.reason}</p>
                </>
              ) : (
                <p className="font-bold text-signal-700 dark:text-signal-300">
                  Est. Section 32 Tax Shield: {formatInr(eligibilityResult.taxShieldInr)}
                </p>
              )}
              <p className="text-[10px] text-ink-faint">Verified: {eligibilityResult.verifiedDate}</p>
            </div>
          )}
        </div>

        {/* Selected State Details */}
        {selectedState && (
          <div className="lg:col-span-8 card p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-4">
              <div>
                <span className="badge-emerald">{selectedState.state}</span>
                <h2 className="mt-2 text-lg font-bold text-ink-text">{selectedState.scheme.stateSchemeName}</h2>
                <p className="text-xs text-ink-muted">{selectedState.discom}</p>
              </div>
              <div className="text-right text-xs font-mono">
                <p className="text-ink-text">Res: ₹{selectedState.residentialAvgKwh}/kWh • Com: ₹{selectedState.commercialAvgKwh}/kWh</p>
                <p className="text-emerald-700 dark:text-emerald-300">Yield: {selectedState.annualYieldPerKw} kWh/kWp/yr</p>
              </div>
            </div>

            <p className="text-sm text-ink-text">{selectedState.scheme.schemeSummary}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl border border-line bg-ink-mist p-4 space-y-2">
                <h4 className="font-bold text-ink-text">Eligibility Requirements</h4>
                <ul className="space-y-1 text-ink-muted">
                  {selectedState.scheme.eligibilityRequirements.map((r, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-line bg-ink-mist p-4 space-y-2">
                <h4 className="font-bold text-ink-text">Required Documentation</h4>
                <ul className="list-disc pl-4 space-y-1 text-ink-muted">
                  {selectedState.scheme.requiredDocuments.map((doc, i) => (
                    <li key={i}>{doc}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="rounded-xl border border-line bg-ink-mist p-4 text-xs space-y-2">
              <h4 className="font-bold text-ink-text">Application Process &amp; Net Metering Policy</h4>
              <p className="text-signal-700 dark:text-signal-300">{selectedState.scheme.netMeteringPolicy}</p>
              <ol className="list-decimal pl-4 space-y-1 text-ink-muted">
                {selectedState.scheme.applicationProcess.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line text-xs">
              <p className="text-ink-faint max-w-xl">{selectedState.scheme.verificationNote}</p>
              <div className="flex flex-wrap gap-2">
                {selectedState.scheme.officialSources.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-outline py-1 px-2.5 text-[11px]"
                  >
                    {src.label} <ExternalLink className="h-3 w-3" />
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
