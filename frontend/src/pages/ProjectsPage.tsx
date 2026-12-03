import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, FolderKanban, MessageSquareText, Search, Trash2 } from 'lucide-react';
import { apiRequest, formatInr, formatNumber } from '@/lib/api';

interface ProjectRecord {
  id: string;
  module_type: 'residential' | 'commercial' | 'satellite';
  title: string;
  status: 'draft' | 'completed';
  customer_name: string;
  location_label: string;
  system_capacity_kw: number;
  annual_generation_kwh: number;
  annual_savings_inr: number;
  net_investment_inr: number;
  payback_years: number;
  updated_at: string;
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [filterModule, setFilterModule] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    apiRequest<{ projects: ProjectRecord[] }>('/projects')
      .then((res) => setProjects(res.projects))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this saved analysis project?')) return;
    await apiRequest(`/projects/${id}`, { method: 'DELETE' });
    setProjects((prev) => prev.filter((p) => p.id !== id));
  };

  const filtered = projects.filter((p) => {
    if (filterModule !== 'all' && p.module_type !== filterModule) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        p.title.toLowerCase().includes(q) ||
        p.customer_name.toLowerCase().includes(q) ||
        p.location_label.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-ink-text flex items-center gap-2">
            <FolderKanban className="h-5 w-5 text-signal-600 dark:text-emerald-400" />
            Saved Projects &amp; Analysis History
          </h1>
          <p className="text-xs text-ink-muted">Resume drafts, open workflows, or launch AI Analyst bound to a specific project</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-ink-faint" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects..."
              className="field pl-9 py-2 text-xs w-52"
            />
          </div>
          <select
            value={filterModule}
            onChange={(e) => setFilterModule(e.target.value)}
            className="field py-2 text-xs w-40"
          >
            <option value="all">All Modules</option>
            <option value="residential">Residential ROI</option>
            <option value="commercial">Commercial BOQ</option>
            <option value="satellite">Satellite Intelligence</option>
          </select>
        </div>
      </div>

      <div className="card p-5">
        {loading ? (
          <p className="text-sm text-ink-muted py-6 text-center">Loading projects...</p>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-sm font-semibold text-ink-text">No matching projects found</p>
            <p className="text-xs text-ink-muted">Start a new Residential, Commercial, or Satellite analysis.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-faint uppercase">
                  <th className="py-2.5 pr-3">Title &amp; Customer</th>
                  <th className="py-2.5 pr-3">Module</th>
                  <th className="py-2.5 pr-3">Location</th>
                  <th className="py-2.5 pr-3 text-right">Capacity</th>
                  <th className="py-2.5 pr-3 text-right">Net Capex</th>
                  <th className="py-2.5 pr-3 text-right">Yr-1 Savings</th>
                  <th className="py-2.5 pr-3 text-right">Payback</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-ink-mist/60 transition-colors">
                    <td className="py-3 pr-3">
                      <p className="font-semibold text-ink-text">{p.title}</p>
                      <p className="text-[11px] text-ink-faint">{p.customer_name || '—'} • {p.status}</p>
                    </td>
                    <td className="py-3 pr-3">
                      <span className={p.module_type === 'commercial' ? 'badge-sky' : p.module_type === 'satellite' ? 'badge-amber' : 'badge-emerald'}>
                        {p.module_type}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-ink-muted">{p.location_label || '—'}</td>
                    <td className="py-3 pr-3 text-right font-mono">{formatNumber(p.system_capacity_kw, 1)} kWp</td>
                    <td className="py-3 pr-3 text-right font-mono">{formatInr(p.net_investment_inr)}</td>
                    <td className="py-3 pr-3 text-right font-mono text-emerald-700 dark:text-emerald-300">{formatInr(p.annual_savings_inr)}</td>
                    <td className="py-3 pr-3 text-right font-mono">{p.payback_years} yrs</td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/${p.module_type}?projectId=${p.id}`}
                          className="btn-outline py-1 px-2 text-[11px]"
                        >
                          <ExternalLink className="h-3 w-3" /> Open
                        </Link>
                        <Link
                          to={`/chat?projectId=${p.id}`}
                          className="btn-secondary py-1 px-2 text-[11px]"
                        >
                          <MessageSquareText className="h-3 w-3" /> AI
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDelete(p.id)}
                          className="btn-danger py-1 px-2 text-[11px]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
