import { createSign } from 'node:crypto';
import { config } from '../config.js';
import { getDb, newId } from '../db/index.js';

export type IntegrationProvider = 'google_sheets' | 'airtable' | 'jira';

export interface IntegrationConfigRecord {
  provider: IntegrationProvider;
  enabled: boolean;
  status: 'not_configured' | 'configured' | 'connected' | 'error';
  config: Record<string, string>;
  maskedConfig: Record<string, string>;
  lastSyncAt: string | null;
  lastError: string;
  updatedAt: string;
}

function maskSecret(val: string | undefined): string {
  if (!val) return '';
  if (val.length <= 8) return '••••••••';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
}

function buildMaskedConfig(provider: IntegrationProvider, cfg: Record<string, string>): Record<string, string> {
  if (provider === 'google_sheets') {
    return {
      clientEmail: cfg.clientEmail || '',
      hasPrivateKey: cfg.privateKey ? 'Configured (RSA Private Key)' : '',
      spreadsheetId: cfg.spreadsheetId || '',
      sheetTab: cfg.sheetTab || 'Solariq_Projects',
    };
  }
  if (provider === 'airtable') {
    return {
      apiKeyMasked: maskSecret(cfg.apiKey),
      hasApiKey: cfg.apiKey ? 'Configured' : '',
      baseId: cfg.baseId || '',
      tableName: cfg.tableName || 'Solariq Projects',
    };
  }
  return {
    baseUrl: cfg.baseUrl || '',
    email: cfg.email || '',
    apiTokenMasked: maskSecret(cfg.apiToken),
    hasApiToken: cfg.apiToken ? 'Configured' : '',
    projectKey: cfg.projectKey || 'VCT',
  };
}

function getEnvDefaults(provider: IntegrationProvider): Record<string, string> {
  if (provider === 'google_sheets') {
    return {
      clientEmail: config.integrations.googleClientEmail,
      privateKey: config.integrations.googlePrivateKey,
      spreadsheetId: config.integrations.sheetsSpreadsheetId,
      sheetTab: config.integrations.sheetsTab,
    };
  }
  if (provider === 'airtable') {
    return {
      apiKey: config.integrations.airtableApiKey,
      baseId: config.integrations.airtableBaseId,
      tableName: config.integrations.airtableTableName,
    };
  }
  return {
    baseUrl: config.integrations.jiraBaseUrl,
    email: config.integrations.jiraEmail,
    apiToken: config.integrations.jiraApiToken,
    projectKey: config.integrations.jiraProjectKey,
  };
}

function isProviderConfigured(provider: IntegrationProvider, cfg: Record<string, string>): boolean {
  if (provider === 'google_sheets') {
    return Boolean(cfg.clientEmail && cfg.privateKey && cfg.spreadsheetId);
  }
  if (provider === 'airtable') {
    return Boolean(cfg.apiKey && cfg.baseId && cfg.tableName);
  }
  return Boolean(cfg.baseUrl && cfg.email && cfg.apiToken && cfg.projectKey);
}

export async function listUserIntegrations(userId: string): Promise<IntegrationConfigRecord[]> {
  const db = await getDb();
  const rows = await db.query<{
    provider: IntegrationProvider;
    enabled: number;
    status: string;
    config_json: string;
    last_sync_at: string | null;
    last_error: string;
    updated_at: string;
  }>('SELECT * FROM integrations WHERE user_id = $1', [userId]);

  const providers: IntegrationProvider[] = ['google_sheets', 'airtable', 'jira'];
  return providers.map((provider) => {
    const row = rows.find((r) => r.provider === provider);
    const envCfg = getEnvDefaults(provider);
    let storedCfg: Record<string, string> = {};
    if (row) {
      try {
        storedCfg = JSON.parse(row.config_json || '{}');
      } catch {
        storedCfg = {};
      }
    }
    const mergedCfg = { ...envCfg, ...Object.fromEntries(Object.entries(storedCfg).filter(([, v]) => Boolean(v))) };
    const configured = isProviderConfigured(provider, mergedCfg);

    return {
      provider,
      enabled: row ? Boolean(row.enabled) : configured,
      status: row
        ? (row.status as IntegrationConfigRecord['status'])
        : configured
          ? 'configured'
          : 'not_configured',
      config: mergedCfg,
      maskedConfig: buildMaskedConfig(provider, mergedCfg),
      lastSyncAt: row?.last_sync_at || null,
      lastError: row?.last_error || '',
      updatedAt: row?.updated_at || new Date().toISOString(),
    };
  });
}

export async function saveUserIntegration(
  userId: string,
  provider: IntegrationProvider,
  enabled: boolean,
  updates: Record<string, string>,
): Promise<IntegrationConfigRecord> {
  const existingList = await listUserIntegrations(userId);
  const existing = existingList.find((i) => i.provider === provider);
  const nextConfig = { ...(existing?.config || {}) };
  for (const [k, v] of Object.entries(updates)) {
    if (typeof v === 'string' && v.trim() !== '') {
      nextConfig[k] = k === 'privateKey' ? v.replace(/\\n/g, '\n') : v.trim();
    }
  }

  const configured = isProviderConfigured(provider, nextConfig);
  const status = configured ? 'configured' : 'not_configured';
  const now = new Date().toISOString();
  const db = await getDb();

  const existingRows = await db.query<{ id: string }>(
    'SELECT id FROM integrations WHERE user_id = $1 AND provider = $2 LIMIT 1',
    [userId, provider],
  );

  if (existingRows.length > 0) {
    await db.execute(
      `UPDATE integrations SET enabled = $1, status = $2, config_json = $3, last_error = '', updated_at = $4 WHERE id = $5`,
      [enabled ? 1 : 0, status, JSON.stringify(nextConfig), now, existingRows[0].id],
    );
  } else {
    await db.execute(
      `INSERT INTO integrations (id, user_id, provider, enabled, status, config_json, last_sync_at, last_error, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NULL, '', $7)`,
      [newId('int'), userId, provider, enabled ? 1 : 0, status, JSON.stringify(nextConfig), now],
    );
  }

  const updated = (await listUserIntegrations(userId)).find((i) => i.provider === provider)!;
  return updated;
}

// ----------------------------------------------------------------------------
// Google Sheets RS256 Service Account Token (reusing Virya CleanTech pattern)
// ----------------------------------------------------------------------------
function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function getGoogleAccessToken(clientEmail: string, privateKey: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );

  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = base64url(signer.sign(privateKey));
  const assertion = `${header}.${claims}.${signature}`;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Google OAuth failed (${resp.status}): ${text.slice(0, 200)}`);
  }

  const data = (await resp.json()) as { access_token: string };
  return data.access_token;
}

export async function testIntegrationConnection(
  userId: string,
  provider: IntegrationProvider,
): Promise<{ ok: boolean; status: IntegrationConfigRecord['status']; message: string }> {
  const list = await listUserIntegrations(userId);
  const item = list.find((i) => i.provider === provider)!;
  const db = await getDb();
  const now = new Date().toISOString();

  if (!isProviderConfigured(provider, item.config)) {
    return {
      ok: false,
      status: 'not_configured',
      message: `${provider} credentials are incomplete. Please provide the required configuration fields.`,
    };
  }

  try {
    if (provider === 'google_sheets') {
      const token = await getGoogleAccessToken(item.config.clientEmail, item.config.privateKey);
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        item.config.spreadsheetId,
      )}?fields=properties.title`;
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Sheets API HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
      const meta = (await resp.json()) as { properties?: { title?: string } };
      await updateIntegrationStatus(db, userId, provider, 'connected', '', now);
      return {
        ok: true,
        status: 'connected',
        message: `Connected to Google Spreadsheet "${meta.properties?.title || item.config.spreadsheetId}".`,
      };
    }

    if (provider === 'airtable') {
      const url = `https://api.airtable.com/v0/${encodeURIComponent(item.config.baseId)}/${encodeURIComponent(
        item.config.tableName,
      )}?maxRecords=1`;
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${item.config.apiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Airtable API HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
      await updateIntegrationStatus(db, userId, provider, 'connected', '', now);
      return {
        ok: true,
        status: 'connected',
        message: `Connected to Airtable Base ${item.config.baseId} / Table "${item.config.tableName}".`,
      };
    }

    // Jira
    const auth = Buffer.from(`${item.config.email}:${item.config.apiToken}`).toString('base64');
    const url = `${item.config.baseUrl.replace(/\/$/, '')}/rest/api/3/project/${encodeURIComponent(
      item.config.projectKey,
    )}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) throw new Error(`Jira API HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
    const proj = (await resp.json()) as { name?: string };
    await updateIntegrationStatus(db, userId, provider, 'connected', '', now);
    return {
      ok: true,
      status: 'connected',
      message: `Connected to Jira project "${proj.name || item.config.projectKey}".`,
    };
  } catch (err) {
    const msg = (err as Error).message;
    await updateIntegrationStatus(db, userId, provider, 'error', msg, null);
    return { ok: false, status: 'error', message: msg };
  }
}

async function updateIntegrationStatus(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  provider: IntegrationProvider,
  status: string,
  lastError: string,
  lastSyncAt: string | null,
) {
  const now = new Date().toISOString();
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM integrations WHERE user_id = $1 AND provider = $2 LIMIT 1',
    [userId, provider],
  );
  if (rows.length > 0) {
    await db.execute(
      `UPDATE integrations SET status = $1, last_error = $2, last_sync_at = COALESCE($3, last_sync_at), updated_at = $4 WHERE id = $5`,
      [status, lastError, lastSyncAt, now, rows[0].id],
    );
  } else {
    await db.execute(
      `INSERT INTO integrations (id, user_id, provider, enabled, status, config_json, last_sync_at, last_error, updated_at)
       VALUES ($1, $2, $3, 1, $4, '{}', $5, $6, $7)`,
      [newId('int'), userId, provider, status, lastSyncAt, lastError, now],
    );
  }
}

export async function syncProjectToIntegration(
  userId: string,
  provider: IntegrationProvider,
  project: {
    id: string;
    title: string;
    module_type: string;
    customer_name: string;
    location_label: string;
    system_capacity_kw: number;
    annual_consumption_kwh: number;
    annual_generation_kwh: number;
    annual_savings_inr: number;
    net_investment_inr: number;
    payback_years: number;
    roi_pct: number;
    created_at: string;
  },
): Promise<{ ok: boolean; message: string }> {
  const list = await listUserIntegrations(userId);
  const item = list.find((i) => i.provider === provider)!;
  const db = await getDb();
  const now = new Date().toISOString();

  if (!isProviderConfigured(provider, item.config)) {
    const msg = `${provider} is not configured. Configure credentials in Integration Settings first.`;
    await recordSyncLog(db, userId, provider, project.id, 'failed', msg);
    return { ok: false, message: msg };
  }

  try {
    if (provider === 'google_sheets') {
      const token = await getGoogleAccessToken(item.config.clientEmail, item.config.privateKey);
      const tab = (item.config.sheetTab || 'Solariq_Projects').replace(/'/g, "''");
      const range = encodeURIComponent(`'${tab}'!A:L`);
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        item.config.spreadsheetId,
      )}/values/${range}:append?valueInputOption=USER_ENTERED`;

      const rowValues = [
        project.id,
        project.created_at,
        project.module_type,
        project.title,
        project.customer_name,
        project.location_label,
        project.system_capacity_kw,
        project.annual_consumption_kwh,
        project.annual_generation_kwh,
        project.net_investment_inr,
        project.annual_savings_inr,
        project.payback_years,
      ];

      const resp = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [rowValues] }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Sheets append HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
      const msg = `Exported "${project.title}" to Google Sheets (${item.config.sheetTab}).`;
      await updateIntegrationStatus(db, userId, provider, 'connected', '', now);
      await recordSyncLog(db, userId, provider, project.id, 'success', msg);
      return { ok: true, message: msg };
    }

    if (provider === 'airtable') {
      const url = `https://api.airtable.com/v0/${encodeURIComponent(item.config.baseId)}/${encodeURIComponent(
        item.config.tableName,
      )}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${item.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: {
            'Project ID': project.id,
            Title: project.title,
            Module: project.module_type,
            Customer: project.customer_name,
            Location: project.location_label,
            'Capacity (kW)': project.system_capacity_kw,
            'Annual Savings (INR)': project.annual_savings_inr,
            'Net Investment (INR)': project.net_investment_inr,
            'Payback (Years)': project.payback_years,
            'Simple ROI (%)': project.roi_pct,
          },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw new Error(`Airtable create HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
      const msg = `Synced "${project.title}" to Airtable table "${item.config.tableName}".`;
      await updateIntegrationStatus(db, userId, provider, 'connected', '', now);
      await recordSyncLog(db, userId, provider, project.id, 'success', msg);
      return { ok: true, message: msg };
    }

    // Jira issue creation
    const auth = Buffer.from(`${item.config.email}:${item.config.apiToken}`).toString('base64');
    const url = `${item.config.baseUrl.replace(/\/$/, '')}/rest/api/3/issue`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          project: { key: item.config.projectKey },
          summary: `[Solariq ${project.module_type.toUpperCase()}] ${project.title} (${project.system_capacity_kw} kWp)`,
          issuetype: { name: 'Task' },
          labels: ['solariq', project.module_type],
          description: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: `Customer: ${project.customer_name} | Location: ${project.location_label} | Capacity: ${project.system_capacity_kw} kWp | Net Investment: ₹${project.net_investment_inr.toLocaleString('en-IN')} | Yr-1 Savings: ₹${project.annual_savings_inr.toLocaleString('en-IN')} | Payback: ${project.payback_years} yrs`,
                  },
                ],
              },
            ],
          },
        },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) throw new Error(`Jira create issue HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
    const created = (await resp.json()) as { key?: string };
    const msg = `Created Jira tracking issue ${created.key || ''} for "${project.title}".`;
    await updateIntegrationStatus(db, userId, provider, 'connected', '', now);
    await recordSyncLog(db, userId, provider, project.id, 'success', msg);
    return { ok: true, message: msg };
  } catch (err) {
    const msg = (err as Error).message;
    await updateIntegrationStatus(db, userId, provider, 'error', msg, null);
    await recordSyncLog(db, userId, provider, project.id, 'failed', msg);
    return { ok: false, message: msg };
  }
}

async function recordSyncLog(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  provider: IntegrationProvider,
  projectId: string,
  status: 'success' | 'failed',
  message: string,
) {
  await db.execute(
    `INSERT INTO integration_sync_logs (id, user_id, provider, project_id, status, message, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId('syn'), userId, provider, projectId, status, message, new Date().toISOString()],
  );
}
