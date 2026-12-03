import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { apiRequest, formatInr, formatNumber } from '@/lib/api';
import { ProjectionCharts } from '@/components/ProjectionCharts';

export default function ReportDetailPage() {
  const { id } = useParams();
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    apiRequest<{ report: any }>(`/reports/${id}`)
      .then((res) => setReport(res.report))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="card p-8 text-sm text-ink-muted">Loading report...</div>;
  if (!report) return <div className="card p-8 text-sm text-rose-700 dark:text-rose-300">Report not found.</div>;

  const d = report.data;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${d.reportNumber || 'solariq-report'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Action Header */}
      <div className="no-print card p-4 flex flex-wrap items-center justify-between gap-3">
        <Link to="/reports" className="btn-outline text-xs py-2">
          <ArrowLeft className="h-4 w-4" /> Back to Reports
        </Link>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={exportJson} className="btn-outline text-xs py-2">
            <Download className="h-4 w-4" /> Export JSON
          </button>
          <button type="button" onClick={() => window.print()} className="btn-primary text-xs py-2">
            <Printer className="h-4 w-4" /> Print / Save as PDF
          </button>
        </div>
      </div>

      {/* Common 22-Section Standardized Report Sheet */}
      <article className="print-report card p-6 sm:p-10 space-y-8">
        {/* 1-4: Title, Customer/Site, Location, Date */}
        <header className="border-b border-line pb-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-700 dark:text-emerald-400">
              1. Report Title • Solariq by Virya Tech
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-ink-text">{d.reportTitle}</h1>
            <p className="mt-2 text-xs text-ink-muted">
              <strong className="text-ink-text">2. Customer / Site:</strong> {d.customerOrSiteInfo?.name}
              {d.customerOrSiteInfo?.company ? ` (${d.customerOrSiteInfo.company})` : ''}
              {d.customerOrSiteInfo?.email ? ` • ${d.customerOrSiteInfo.email}` : ''}
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              <strong className="text-ink-text">3. Location:</strong> {d.location?.label} • DISCOM: {d.location?.discom} • GPS: {d.location?.coordinates}
            </p>
          </div>
          <div className="sm:text-right text-xs space-y-1">
            <span className="inline-block rounded border border-line bg-ink-mist px-2.5 py-1 font-mono font-bold text-ink-text">
              {d.reportNumber}
            </span>
            <p className="text-ink-muted">
              <strong className="text-ink-text">4. Analysis Date:</strong>{' '}
              {new Date(d.generatedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            </p>
            <p className="uppercase text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">Module: {d.moduleType}</p>
          </div>
        </header>

        {/* 5: Executive Summary */}
        <section className="space-y-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">5. Executive Summary</h2>
          <p className="text-sm leading-relaxed">{d.executiveSummary}</p>
        </section>

        {/* 6-16: Core Metrics Grid (Explicitly Numbered) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">6. Energy Consumption</p>
            <p className="text-base font-extrabold text-ink-text">
              {d.energyConsumption?.annualKwh ? `${formatNumber(d.energyConsumption.annualKwh)} kWh/yr` : 'Area-Based Assessment'}
            </p>
            <p className="text-ink-muted">
              {d.energyConsumption?.monthlyKwh ? `~${formatNumber(d.energyConsumption.monthlyKwh)} kWh/mo` : 'No consumption meter input'} • Tariff: ₹{Number(d.energyConsumption?.tariffPerKwh || 0).toFixed(2)}/kWh
            </p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">7. Solar Installation Recommendation</p>
            <p className="text-sm font-bold text-ink-text">{d.solarRecommendation?.panelTechnology || 'Tier-1 Solar PV Array'}</p>
            <p className="text-ink-muted">Module type: {d.moduleType.toUpperCase()}</p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">8. Estimated System Capacity &amp; 9. Panel Count</p>
            <p className="text-base font-extrabold text-emerald-700 dark:text-emerald-300">
              {d.solarRecommendation?.systemCapacityKw} kWp • {d.solarRecommendation?.panelCount} Panels
            </p>
            <p className="text-ink-muted">Sized against usable space &amp; energy profile</p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">10. Energy Generation (Yr 1)</p>
            <p className="text-base font-extrabold text-signal-700 dark:text-signal-300">
              {formatNumber(d.projections?.[0]?.generationKwh || report.annual_generation_kwh || 0)} kWh/yr
            </p>
            <p className="text-ink-muted">
              ~{formatNumber(Math.round((d.projections?.[0]?.generationKwh || report.annual_generation_kwh || 0) / 12))} kWh/month avg
            </p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">11. Energy Savings</p>
            <p className="text-base font-extrabold text-emerald-700 dark:text-emerald-300">{formatInr(d.financialSummary?.year1SavingsInr)} / yr (Yr 1)</p>
            <p className="text-ink-muted">
              {d.financialSummary?.lifetimeNetSavingsInr ? `20-Yr Net: ${formatInr(d.financialSummary.lifetimeNetSavingsInr)}` : 'Estimated Year-1 value'}
            </p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">12. Installation Costs &amp; 13. Subsidies</p>
            <p className="text-base font-extrabold text-ink-text">Gross: {formatInr(d.financialSummary?.grossCostInr)}</p>
            <p className="text-signal-700 dark:text-signal-300">Verified Incentive: {formatInr(d.financialSummary?.subsidyOrTaxShieldInr)}</p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">14. Net Investment</p>
            <p className="text-base font-extrabold text-ink-text">{formatInr(d.financialSummary?.netInvestmentInr)}</p>
            <p className="text-ink-muted">{d.financialSummary?.subsidyNote}</p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">15. ROI (Simple vs Cashflow)</p>
            <p className="text-base font-extrabold text-emerald-700 dark:text-emerald-300">{d.financialSummary?.simpleRoiPct}% Yr-1 Simple ROI</p>
            <p className="text-ink-muted">
              {d.financialSummary?.irrPct ? `20-Yr IRR: ${d.financialSummary.irrPct}%` : 'Standard ROI basis'}
              {d.financialSummary?.lifetimeRoiPct ? ` • 20-Yr ROI: ${d.financialSummary.lifetimeRoiPct}%` : ''}
            </p>
          </div>

          <div className="rounded-lg border border-line bg-ink-mist p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-ink-faint">16. Payback Period</p>
            <p className="text-base font-extrabold text-ink-text">
              {d.financialSummary?.cashflowPaybackYears ?? d.financialSummary?.simplePaybackYears} Years
            </p>
            <p className="text-ink-muted">
              Simple: {d.financialSummary?.simplePaybackYears} yrs
              {d.financialSummary?.breakEvenYear ? ` • Break-Even: Year ${d.financialSummary.breakEvenYear}` : ''}
            </p>
          </div>
        </section>

        {/* BOQ / Space Details */}
        {Array.isArray(d.solarRecommendation?.boq) && d.solarRecommendation.boq.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Bill of Quantities (Estimated Engineering Scope)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-ink-faint uppercase">
                    <th className="py-2 pr-3">Component</th>
                    <th className="py-2 pr-3">Specification</th>
                    <th className="py-2 pr-3">Quantity</th>
                    <th className="py-2 text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/50">
                  {d.solarRecommendation.boq.map((b: any, idx: number) => (
                    <tr key={idx}>
                      <td className="py-2 pr-3 font-semibold">{b.item}</td>
                      <td className="py-2 pr-3 text-ink-muted">{b.specification}</td>
                      <td className="py-2 pr-3 font-mono">{b.quantity}</td>
                      <td className="py-2 text-right font-mono">{b.estimatedCostInr ? formatInr(b.estimatedCostInr) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* 17-18: 20-Year Projection & Charts */}
        {Array.isArray(d.projections) && d.projections.length > 0 && (
          <>
            <section className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                17–18. 20-Year Financial &amp; Generation Visualizations
              </h2>
              <ProjectionCharts
                projections={d.projections}
                grossCostInr={d.financialSummary.grossCostInr}
                subsidyOrTaxShieldInr={d.financialSummary.subsidyOrTaxShieldInr}
                netInvestmentInr={d.financialSummary.netInvestmentInr}
              />
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                20-Year Cashflow Schedule
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-line text-ink-faint uppercase">
                      <th className="py-1.5 pr-2">Yr</th>
                      <th className="py-1.5 pr-2 text-right">Gen (kWh)</th>
                      <th className="py-1.5 pr-2 text-right">Tariff</th>
                      <th className="py-1.5 pr-2 text-right">Gross Savings</th>
                      <th className="py-1.5 pr-2 text-right">O&amp;M</th>
                      <th className="py-1.5 pr-2 text-right">Net Savings</th>
                      <th className="py-1.5 pr-2 text-right">Cum. Net Cash Flow</th>
                      <th className="py-1.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/40 font-mono">
                    {d.projections.map((row: any) => (
                      <tr key={row.year}>
                        <td className="py-1.5 pr-2 font-bold">Y{row.year}</td>
                        <td className="py-1.5 pr-2 text-right">{formatNumber(row.generationKwh)}</td>
                        <td className="py-1.5 pr-2 text-right">₹{Number(row.tariffPerKwh).toFixed(2)}</td>
                        <td className="py-1.5 pr-2 text-right">{formatInr(row.grossSavingsInr)}</td>
                        <td className="py-1.5 pr-2 text-right">{formatInr(row.maintenanceCostInr)}</td>
                        <td className="py-1.5 pr-2 text-right">{formatInr(row.annualNetSavingsInr)}</td>
                        <td className="py-1.5 pr-2 text-right">{formatInr(row.cumulativeNetCashFlowInr)}</td>
                        <td className="py-1.5 text-right font-sans">{row.paybackStatus}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {/* 19-22: Recommendations, Assumptions, Limitations, Data Sources */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-line text-xs">
          <div className="space-y-2">
            <h3 className="font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">19. Recommendations</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(d.recommendations || []).map((r: string, i: number) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            <h3 className="pt-3 font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">20. Engineering Assumptions</h3>
            <div className="rounded-lg border border-line bg-ink-mist p-3 space-y-1.5">
              {Object.entries(d.assumptions || {}).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-3 border-b border-line/40 last:border-0 pb-1 last:pb-0">
                  <span className="text-ink-muted capitalize">{k.replace(/([A-Z])/g, ' $1').trim()}</span>
                  <span className="font-mono font-semibold text-ink-text">{String(v)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <h3 className="font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">21. Limitations &amp; Verification Notice</h3>
            <ul className="list-disc pl-4 space-y-1 text-ink-muted">
              {(d.limitations || []).map((l: string, i: number) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
            <h3 className="pt-3 font-bold uppercase tracking-wider text-signal-700 dark:text-signal-300">22. Data Sources</h3>
            <ul className="list-disc pl-4 space-y-1 text-ink-muted">
              {(d.dataSources || []).map((s: string, i: number) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        </section>
      </article>
    </div>
  );
}
