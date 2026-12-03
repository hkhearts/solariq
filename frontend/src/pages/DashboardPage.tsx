import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Building2,
  FileSpreadsheet,
  FolderKanban,
  Home,
  MapPin,
  MapPinned,
  MessageSquareText,
  Sparkles,
  Sun,
  Zap,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiRequest, formatInr, formatNumber } from '@/lib/api';

interface DashboardData {
  summary: {
    totalProjects: number;
    completedProjects: number;
    draftProjects: number;
    residentialCount: number;
    commercialCount: number;
    satelliteCount: number;
    totalCapacityKw: number;
    totalAnnualConsumptionKwh: number;
    totalAnnualGenerationKwh: number;
    totalEstimatedAnnualSavingsInr: number;
  };
  projects: Array<{
    id: string;
    module_type: string;
    title: string;
    status: string;
    customer_name: string;
    location_label: string;
    system_capacity_kw: number;
    annual_savings_inr: number;
    payback_years: number;
    updated_at: string;
  }>;
  reports: Array<{
    id: string;
    report_number: string;
    module_type: string;
    title: string;
    created_at: string;
  }>;
  chats: Array<{
    id: string;
    title: string;
    updated_at: string;
  }>;
  activities: Array<{
    id: string;
    action: string;
    summary: string;
    created_at: string;
  }>;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<DashboardData>('/projects/dashboard')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const summary = data?.summary;
  const locationGroups = (data?.projects || []).reduce<Record<string, { count: number; kw: number }>>((acc, p) => {
    const loc = p.location_label || 'Unspecified';
    if (!acc[loc]) acc[loc] = { count: 0, kw: 0 };
    acc[loc].count += 1;
    acc[loc].kw += Number(p.system_capacity_kw || 0);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      {/* Welcome & Quick Actions */}
      <div className="card p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div>
          <span className="badge-emerald">Solar Intelligence Workspace</span>
          <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-ink-text">
            Welcome back, {user?.fullName?.split(' ')[0] || 'Engineer'}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Unified workspace for Residential ROI, Commercial BOQ &amp; Storage sizing, and Geospatial Satellite analysis.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link to="/residential" className="btn-primary text-xs">
            <Home className="h-4 w-4" />
            New Residential Analysis
          </Link>
          <Link to="/commercial" className="btn-secondary text-xs">
            <Building2 className="h-4 w-4" />
            New Commercial Analysis
          </Link>
          <Link to="/satellite" className="btn-outline text-xs">
            <MapPinned className="h-4 w-4 text-signal-600 dark:text-signal-400" />
            New Satellite Analysis
          </Link>
          <Link to="/chat" className="btn-outline text-xs">
            <MessageSquareText className="h-4 w-4 text-emerald-600 dark:text-emerald-300" />
            Ask AI
          </Link>
          <Link to="/reports" className="btn-outline text-xs">
            <FileSpreadsheet className="h-4 w-4" />
            View Reports
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
          Failed to load dashboard: {error}
        </div>
      )}

      {/* KPI Strip — strictly from real DB records */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Saved Solar Capacity</p>
            <Sun className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-ink-text">
            {loading ? '—' : `${formatNumber(summary?.totalCapacityKw, 1)} kWp`}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Across {summary?.totalProjects ?? 0} saved project(s) ({summary?.completedProjects ?? 0} completed, {summary?.draftProjects ?? 0} draft)
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Analyzed Consumption</p>
            <Zap className="h-4 w-4 text-signal-600 dark:text-signal-400" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-ink-text">
            {loading ? '—' : `${formatNumber(summary?.totalAnnualConsumptionKwh)} kWh/yr`}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Est. Generation: {formatNumber(summary?.totalAnnualGenerationKwh)} kWh/yr
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Estimated Yr-1 Savings</p>
            <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-emerald-700 dark:text-emerald-300">
            {loading ? '—' : formatInr(summary?.totalEstimatedAnnualSavingsInr)}
          </p>
          <p className="mt-1 text-xs text-ink-muted">Sum of active saved analyses</p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Module Breakdown</p>
            <FolderKanban className="h-4 w-4 text-ink-muted" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border border-line bg-ink-mist p-2">
              <p className="text-sm font-bold text-ink-text">{summary?.residentialCount ?? 0}</p>
              <p className="text-[10px] text-ink-faint">Res.</p>
            </div>
            <div className="rounded-lg border border-line bg-ink-mist p-2">
              <p className="text-sm font-bold text-signal-700 dark:text-signal-300">{summary?.commercialCount ?? 0}</p>
              <p className="text-[10px] text-ink-faint">Comm.</p>
            </div>
            <div className="rounded-lg border border-line bg-ink-mist p-2">
              <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">{summary?.satelliteCount ?? 0}</p>
              <p className="text-[10px] text-ink-faint">Sat.</p>
            </div>
          </div>
        </div>
      </div>

      {/* Empty State or Data Grids */}
      {!loading && data && data.projects.length === 0 ? (
        <div className="card p-8 sm:p-10 text-center space-y-4">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
            <Sun className="h-6 w-6" />
          </div>
          <h2 className="text-xl font-bold text-ink-text">No saved solar analyses yet</h2>
          <p className="mx-auto max-w-xl text-sm text-ink-muted">
            Your dashboard only displays verified calculations saved to your account—never placeholder numbers.
            Start a Residential, Commercial BOQ, or Satellite Geospatial workflow to populate your portfolio.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
            <Link to="/residential" className="btn-primary text-xs">
              Start Residential ROI
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/commercial" className="btn-secondary text-xs">
              Start Commercial BOQ
            </Link>
            <Link to="/satellite" className="btn-outline text-xs">
              Open Satellite Map
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Saved Projects Table */}
          <div className="xl:col-span-8 card p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-ink-text">Recent Solar Analyses</h2>
                <p className="text-xs text-ink-muted">Click any project to resume editing or inspect results</p>
              </div>
              <Link to="/projects" className="text-xs font-semibold text-signal-700 dark:text-emerald-300 hover:underline">
                View all →
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-ink-faint uppercase">
                    <th className="pb-2.5 pr-3">Project</th>
                    <th className="pb-2.5 pr-3">Module</th>
                    <th className="pb-2.5 pr-3">Location</th>
                    <th className="pb-2.5 pr-3 text-right">Capacity</th>
                    <th className="pb-2.5 pr-3 text-right">Yr-1 Savings</th>
                    <th className="pb-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {(data?.projects || []).slice(0, 7).map((proj) => (
                    <tr key={proj.id} className="hover:bg-ink-mist/60 transition-colors">
                      <td className="py-3 pr-3 font-medium text-ink-text">
                        <Link
                          to={`/${proj.module_type}?projectId=${proj.id}`}
                          className="hover:text-signal-700 dark:hover:text-emerald-300"
                        >
                          {proj.title}
                        </Link>
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={
                            proj.module_type === 'commercial'
                              ? 'badge-sky'
                              : proj.module_type === 'satellite'
                                ? 'badge-amber'
                                : 'badge-emerald'
                          }
                        >
                          {proj.module_type}
                        </span>
                      </td>
                      <td className="py-3 pr-3 text-ink-muted">{proj.location_label || '—'}</td>
                      <td className="py-3 pr-3 text-right font-mono text-ink-text">
                        {formatNumber(proj.system_capacity_kw, 1)} kWp
                      </td>
                      <td className="py-3 pr-3 text-right font-mono text-emerald-700 dark:text-emerald-300">
                        {formatInr(proj.annual_savings_inr)}
                      </td>
                      <td className="py-3 text-right">
                        <span className={proj.status === 'completed' ? 'badge-emerald' : 'badge-muted'}>
                          {proj.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right Column: Locations, Reports, Chats, Activity */}
          <div className="xl:col-span-4 space-y-6">
            <div className="card p-5">
              <h3 className="text-sm font-bold text-ink-text flex items-center gap-2 mb-3">
                <MapPin className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Projects by Location
              </h3>
              <div className="space-y-2">
                {Object.entries(locationGroups).map(([loc, info]) => (
                  <div key={loc} className="flex items-center justify-between rounded-lg border border-line bg-ink-mist px-3 py-2 text-xs">
                    <span className="truncate text-ink-text font-medium">{loc}</span>
                    <span className="font-mono text-emerald-700 dark:text-emerald-300 shrink-0">
                      {info.count} • {formatNumber(info.kw, 1)} kWp
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-ink-text flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-signal-600 dark:text-signal-400" />
                  Saved Reports
                </h3>
                <Link to="/reports" className="text-xs text-signal-700 dark:text-emerald-300 hover:underline">
                  All
                </Link>
              </div>
              {data?.reports.length ? (
                <div className="space-y-2">
                  {data.reports.slice(0, 4).map((r) => (
                    <Link
                      key={r.id}
                      to={`/reports/${r.id}`}
                      className="block rounded-lg border border-line bg-ink-mist px-3 py-2 hover:border-signal-600/40"
                    >
                      <p className="truncate text-xs font-semibold text-ink-text">{r.title}</p>
                      <p className="text-[11px] font-mono text-ink-faint">{r.report_number}</p>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink-faint">Complete an analysis to generate a report.</p>
              )}
            </div>

            <div className="card p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-ink-text flex items-center gap-2">
                  <MessageSquareText className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Recent AI Conversations
                </h3>
                <Link to="/chat" className="text-xs text-signal-700 dark:text-emerald-300 hover:underline">
                  Open Chat
                </Link>
              </div>
              {data?.chats.length ? (
                <div className="space-y-2">
                  {data.chats.slice(0, 4).map((c) => (
                    <Link
                      key={c.id}
                      to={`/chat?conversationId=${c.id}`}
                      className="block truncate rounded-lg border border-line bg-ink-mist px-3 py-2 text-xs text-ink-text hover:border-signal-600/40"
                    >
                      {c.title}
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink-faint">No AI chat history yet.</p>
              )}
            </div>

            <div className="card p-5">
              <h3 className="text-sm font-bold text-ink-text flex items-center gap-2 mb-3">
                <Activity className="h-4 w-4 text-ink-muted" />
                Recent Activity
              </h3>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {(data?.activities || []).slice(0, 6).map((a) => (
                  <div key={a.id} className="border-l-2 border-emerald-500/40 pl-2.5 py-0.5">
                    <p className="text-xs text-ink-text">{a.summary}</p>
                    <p className="text-[10px] text-ink-faint">
                      {new Date(a.created_at).toLocaleString('en-IN')}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
