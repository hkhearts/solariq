import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSpreadsheet, ArrowRight } from 'lucide-react';
import { apiRequest } from '@/lib/api';

interface ReportSummary {
  id: string;
  project_id: string;
  report_number: string;
  module_type: string;
  title: string;
  customer_name: string;
  location_label: string;
  created_at: string;
}

export default function ReportsPage() {
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ reports: ReportSummary[] }>('/reports')
      .then((r) => setReports(r.reports))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div className="card p-5">
        <h1 className="text-xl font-extrabold text-ink-text flex items-center gap-2">
          <FileSpreadsheet className="h-5 w-5 text-signal-600 dark:text-emerald-400" />
          Generated Solar Intelligence Reports
        </h1>
        <p className="text-xs text-ink-muted">
          Standardized 22-section customer and executive reports across Residential, Commercial, and Satellite modules.
        </p>
      </div>

      <div className="card p-5">
        {loading ? (
          <p className="text-sm text-ink-muted text-center py-8">Loading reports...</p>
        ) : reports.length === 0 ? (
          <p className="text-sm text-ink-muted text-center py-10">
            No reports generated yet. Complete an analysis in Residential, Commercial, or Satellite Intelligence to generate one.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {reports.map((rep) => (
              <Link
                key={rep.id}
                to={`/reports/${rep.id}`}
                className="card-muted p-4 hover:border-signal-600/50 transition flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">{rep.report_number}</span>
                    <span className="badge-muted uppercase">{rep.module_type}</span>
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-ink-text">{rep.title}</h3>
                  <p className="mt-1 text-xs text-ink-muted">
                    {rep.customer_name || 'Client'} • {rep.location_label || 'India'}
                  </p>
                </div>
                <div className="flex items-center justify-between text-[11px] text-ink-faint pt-2 border-t border-line">
                  <span>{new Date(rep.created_at).toLocaleDateString('en-IN')}</span>
                  <span className="text-signal-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1">
                    Open Report <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
