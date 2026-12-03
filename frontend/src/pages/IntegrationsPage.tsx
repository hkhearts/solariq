import { useEffect, useState } from 'react';
import { CheckCircle2, PlugZap, RefreshCw, Send, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/api';

interface IntegrationItem {
  provider: 'google_sheets' | 'airtable' | 'jira';
  enabled: boolean;
  status: 'not_configured' | 'configured' | 'connected' | 'error';
  maskedConfig: Record<string, string>;
  lastSyncAt: string | null;
  lastError: string;
}

interface SyncLog {
  id: string;
  provider: string;
  project_id: string;
  status: string;
  message: string;
  created_at: string;
}

interface ProjectOption {
  id: string;
  title: string;
  module_type: string;
}

export default function IntegrationsPage() {
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Editable credential forms (never prefilled with raw secrets)
  const [sheetsForm, setSheetsForm] = useState({
    clientEmail: '',
    privateKey: '',
    spreadsheetId: '',
    sheetTab: 'Solariq_Projects',
  });
  const [airtableForm, setAirtableForm] = useState({
    apiKey: '',
    baseId: '',
    tableName: 'Solariq Projects',
  });
  const [jiraForm, setJiraForm] = useState({
    baseUrl: '',
    email: '',
    apiToken: '',
    projectKey: 'VCT',
  });

  const loadAll = async () => {
    const [intResp, projResp] = await Promise.all([
      apiRequest<{ integrations: IntegrationItem[]; logs: SyncLog[] }>('/integrations'),
      apiRequest<{ projects: ProjectOption[] }>('/projects'),
    ]);
    setItems(intResp.integrations);
    setLogs(intResp.logs);
    setProjects(projResp.projects);
    if (!selectedProjectId && projResp.projects.length > 0) {
      setSelectedProjectId(projResp.projects[0].id);
    }

    const gs = intResp.integrations.find((i) => i.provider === 'google_sheets');
    if (gs) {
      setSheetsForm((p) => ({
        ...p,
        clientEmail: gs.maskedConfig.clientEmail || '',
        spreadsheetId: gs.maskedConfig.spreadsheetId || '',
        sheetTab: gs.maskedConfig.sheetTab || 'Solariq_Projects',
      }));
    }
    const at = intResp.integrations.find((i) => i.provider === 'airtable');
    if (at) {
      setAirtableForm((p) => ({
        ...p,
        baseId: at.maskedConfig.baseId || '',
        tableName: at.maskedConfig.tableName || 'Solariq Projects',
      }));
    }
    const jr = intResp.integrations.find((i) => i.provider === 'jira');
    if (jr) {
      setJiraForm((p) => ({
        ...p,
        baseUrl: jr.maskedConfig.baseUrl || '',
        email: jr.maskedConfig.email || '',
        projectKey: jr.maskedConfig.projectKey || 'VCT',
      }));
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const saveProvider = async (provider: 'google_sheets' | 'airtable' | 'jira', config: Record<string, string>) => {
    setBusyProvider(provider);
    setBanner(null);
    try {
      await apiRequest(`/integrations/${provider}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: true, config }),
      });
      await loadAll();
      setBanner({ ok: true, text: `Saved ${provider.replace('_', ' ')} configuration.` });
    } catch (err) {
      setBanner({ ok: false, text: (err as Error).message });
    } finally {
      setBusyProvider(null);
    }
  };

  const testProvider = async (provider: 'google_sheets' | 'airtable' | 'jira') => {
    setBusyProvider(provider);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(`/integrations/${provider}/test`, {
        method: 'POST',
      });
      setBanner({ ok: res.ok, text: res.message });
      await loadAll();
    } catch (err) {
      setBanner({ ok: false, text: (err as Error).message });
      await loadAll();
    } finally {
      setBusyProvider(null);
    }
  };

  const syncProject = async (provider: 'google_sheets' | 'airtable' | 'jira') => {
    if (!selectedProjectId) {
      setBanner({ ok: false, text: 'Select a saved project to sync first.' });
      return;
    }
    setBusyProvider(provider);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/integrations/${provider}/sync/${selectedProjectId}`,
        { method: 'POST' },
      );
      setBanner({ ok: res.ok, text: res.message });
      await loadAll();
    } catch (err) {
      setBanner({ ok: false, text: (err as Error).message });
      await loadAll();
    } finally {
      setBusyProvider(null);
    }
  };

  const renderStatusBadge = (status: IntegrationItem['status']) => {
    if (status === 'connected') return <span className="badge-emerald">Connected</span>;
    if (status === 'configured') return <span className="badge-sky">Configured (Untested)</span>;
    if (status === 'error') return <span className="badge-amber">Connection Error</span>;
    return <span className="badge-muted">Not Configured</span>;
  };

  return (
    <div className="space-y-6">
      <div className="card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-ink-text flex items-center gap-2">
            <PlugZap className="h-5 w-5 text-signal-600 dark:text-emerald-400" />
            External Integrations (Google Sheets, Airtable &amp; Jira)
          </h1>
          <p className="text-xs text-ink-muted">
            Credentials are stored server-side only and never exposed in browser bundles. Connections are tested live against upstream APIs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-ink-muted">Project to Sync:</label>
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="field py-1.5 text-xs w-56"
          >
            <option value="">-- Select Saved Project --</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                [{p.module_type}] {p.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border p-3.5 text-xs flex items-center gap-2 ${
            banner.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {banner.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Google Sheets */}
        {(() => {
          const item = items.find((i) => i.provider === 'google_sheets');
          return (
            <div className="card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-text">Google Sheets</h2>
                {item && renderStatusBadge(item.status)}
              </div>
              <p className="text-xs text-ink-muted">
                Service Account JWT export for solar analyses, customer data, and ROI summaries. Share the target sheet with the service account email as Editor.
              </p>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="label">Service Account Client Email</label>
                  <input className="field text-xs" value={sheetsForm.clientEmail} onChange={(e) => setSheetsForm({ ...sheetsForm, clientEmail: e.target.value })} placeholder="service@project.iam.gserviceaccount.com" />
                </div>
                <div>
                  <label className="label">
                    RSA Private Key {item?.maskedConfig.hasPrivateKey ? `(${item.maskedConfig.hasPrivateKey})` : ''}
                  </label>
                  <textarea rows={2} className="field text-xs font-mono" value={sheetsForm.privateKey} onChange={(e) => setSheetsForm({ ...sheetsForm, privateKey: e.target.value })} placeholder="Paste PEM private key to set or update" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="label">Spreadsheet ID</label>
                    <input className="field text-xs" value={sheetsForm.spreadsheetId} onChange={(e) => setSheetsForm({ ...sheetsForm, spreadsheetId: e.target.value })} placeholder="13hYacqr..." />
                  </div>
                  <div>
                    <label className="label">Worksheet Tab</label>
                    <input className="field text-xs" value={sheetsForm.sheetTab} onChange={(e) => setSheetsForm({ ...sheetsForm, sheetTab: e.target.value })} />
                  </div>
                </div>
              </div>
              {item?.lastError && <p className="text-[11px] text-rose-600 dark:text-rose-300">Error: {item.lastError}</p>}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-line">
                <button type="button" disabled={busyProvider === 'google_sheets'} onClick={() => saveProvider('google_sheets', sheetsForm)} className="btn-outline text-xs py-1.5 px-3">Save</button>
                <button type="button" disabled={busyProvider === 'google_sheets'} onClick={() => testProvider('google_sheets')} className="btn-secondary text-xs py-1.5 px-3">
                  <RefreshCw className="h-3.5 w-3.5" /> Test
                </button>
                <button type="button" disabled={busyProvider === 'google_sheets'} onClick={() => syncProject('google_sheets')} className="btn-primary text-xs py-1.5 px-3">
                  <Send className="h-3.5 w-3.5" /> Sync Project
                </button>
              </div>
            </div>
          );
        })()}

        {/* Airtable */}
        {(() => {
          const item = items.find((i) => i.provider === 'airtable');
          return (
            <div className="card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-text">Airtable</h2>
                {item && renderStatusBadge(item.status)}
              </div>
              <p className="text-xs text-ink-muted">
                Sync solar project records, customer details, capacity, and ROI metrics into an Airtable base &amp; table via Personal Access Token.
              </p>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="label">
                    Personal Access Token {item?.maskedConfig.apiKeyMasked ? `(${item.maskedConfig.apiKeyMasked})` : ''}
                  </label>
                  <input type="password" className="field text-xs" value={airtableForm.apiKey} onChange={(e) => setAirtableForm({ ...airtableForm, apiKey: e.target.value })} placeholder="pat..." />
                </div>
                <div>
                  <label className="label">Base ID</label>
                  <input className="field text-xs" value={airtableForm.baseId} onChange={(e) => setAirtableForm({ ...airtableForm, baseId: e.target.value })} placeholder="appXXXXXXXXXXXXXX" />
                </div>
                <div>
                  <label className="label">Table Name</label>
                  <input className="field text-xs" value={airtableForm.tableName} onChange={(e) => setAirtableForm({ ...airtableForm, tableName: e.target.value })} />
                </div>
              </div>
              {item?.lastError && <p className="text-[11px] text-rose-600 dark:text-rose-300">Error: {item.lastError}</p>}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-line">
                <button type="button" disabled={busyProvider === 'airtable'} onClick={() => saveProvider('airtable', airtableForm)} className="btn-outline text-xs py-1.5 px-3">Save</button>
                <button type="button" disabled={busyProvider === 'airtable'} onClick={() => testProvider('airtable')} className="btn-secondary text-xs py-1.5 px-3">
                  <RefreshCw className="h-3.5 w-3.5" /> Test
                </button>
                <button type="button" disabled={busyProvider === 'airtable'} onClick={() => syncProject('airtable')} className="btn-primary text-xs py-1.5 px-3">
                  <Send className="h-3.5 w-3.5" /> Sync Project
                </button>
              </div>
            </div>
          );
        })()}

        {/* Jira Cloud (Optional Virya Ecosystem Workflow) */}
        {(() => {
          const item = items.find((i) => i.provider === 'jira');
          return (
            <div className="card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-text">Jira Cloud (Optional)</h2>
                {item && renderStatusBadge(item.status)}
              </div>
              <p className="text-xs text-ink-muted">
                Create installation follow-up and site survey tasks inside Virya Tech&rsquo;s Jira workflow (optional; not required for core use).
              </p>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="label">Atlassian Base URL</label>
                  <input className="field text-xs" value={jiraForm.baseUrl} onChange={(e) => setJiraForm({ ...jiraForm, baseUrl: e.target.value })} placeholder="https://your-org.atlassian.net" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="label">Jira Account Email</label>
                    <input className="field text-xs" value={jiraForm.email} onChange={(e) => setJiraForm({ ...jiraForm, email: e.target.value })} />
                  </div>
                  <div>
                    <label className="label">Project Key</label>
                    <input className="field text-xs" value={jiraForm.projectKey} onChange={(e) => setJiraForm({ ...jiraForm, projectKey: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className="label">
                    Jira API Token {item?.maskedConfig.apiTokenMasked ? `(${item.maskedConfig.apiTokenMasked})` : ''}
                  </label>
                  <input type="password" className="field text-xs" value={jiraForm.apiToken} onChange={(e) => setJiraForm({ ...jiraForm, apiToken: e.target.value })} placeholder="Paste Atlassian API token" />
                </div>
              </div>
              {item?.lastError && <p className="text-[11px] text-rose-600 dark:text-rose-300">Error: {item.lastError}</p>}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-line">
                <button type="button" disabled={busyProvider === 'jira'} onClick={() => saveProvider('jira', jiraForm)} className="btn-outline text-xs py-1.5 px-3">Save</button>
                <button type="button" disabled={busyProvider === 'jira'} onClick={() => testProvider('jira')} className="btn-secondary text-xs py-1.5 px-3">
                  <RefreshCw className="h-3.5 w-3.5" /> Test
                </button>
                <button type="button" disabled={busyProvider === 'jira'} onClick={() => syncProject('jira')} className="btn-primary text-xs py-1.5 px-3">
                  <Send className="h-3.5 w-3.5" /> Create Issue
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Sync Logs */}
      <div className="card p-5 space-y-3">
        <h3 className="text-sm font-bold text-ink-text">Synchronization History</h3>
        {logs.length === 0 ? (
          <p className="text-xs text-ink-faint">No synchronization events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-faint uppercase">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Provider</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-ink-muted">
                      {new Date(l.created_at).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-ink-text">{l.provider}</td>
                    <td className="py-2 pr-3">
                      <span className={l.status === 'success' ? 'badge-emerald' : 'badge-amber'}>{l.status}</span>
                    </td>
                    <td className="py-2 text-ink-text">{l.message}</td>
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
