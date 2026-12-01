import { Router } from 'express';
import { z } from 'zod';
import { getDb, logActivity } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import {
  listUserIntegrations,
  saveUserIntegration,
  syncProjectToIntegration,
  testIntegrationConnection,
  type IntegrationProvider,
} from '../services/integrationsService.js';

export const integrationsRouter = Router();
integrationsRouter.use(requireAuth);

const providerParamSchema = z.enum(['google_sheets', 'airtable', 'jira']);

integrationsRouter.get('/', async (req, res, next) => {
  try {
    const list = await listUserIntegrations(req.user!.id);
    const db = await getDb();
    const logs = await db.query<any>(
      `SELECT id, provider, project_id, status, message, created_at
       FROM integration_sync_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25`,
      [req.user!.id],
    );

    res.json({
      integrations: list.map((i) => ({
        provider: i.provider,
        enabled: i.enabled,
        status: i.status,
        maskedConfig: i.maskedConfig,
        lastSyncAt: i.lastSyncAt,
        lastError: i.lastError,
        updatedAt: i.updatedAt,
      })),
      logs,
    });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.put('/:provider', async (req, res, next) => {
  try {
    const prov = providerParamSchema.safeParse(req.params.provider);
    if (!prov.success) {
      res.status(400).json({ error: 'Unsupported integration provider' });
      return;
    }

    const enabled = Boolean(req.body?.enabled ?? true);
    const configUpdates = (req.body?.config && typeof req.body.config === 'object' ? req.body.config : {}) as Record<
      string,
      string
    >;

    const saved = await saveUserIntegration(req.user!.id, prov.data as IntegrationProvider, enabled, configUpdates);
    await logActivity(req.user!.id, 'configure_integration', 'integration', prov.data, `Updated ${prov.data} integration configuration`);

    res.json({
      integration: {
        provider: saved.provider,
        enabled: saved.enabled,
        status: saved.status,
        maskedConfig: saved.maskedConfig,
        lastSyncAt: saved.lastSyncAt,
        lastError: saved.lastError,
      },
    });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/:provider/test', async (req, res, next) => {
  try {
    const prov = providerParamSchema.safeParse(req.params.provider);
    if (!prov.success) {
      res.status(400).json({ error: 'Unsupported integration provider' });
      return;
    }

    const result = await testIntegrationConnection(req.user!.id, prov.data);
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/:provider/sync/:projectId', async (req, res, next) => {
  try {
    const prov = providerParamSchema.safeParse(req.params.provider);
    if (!prov.success) {
      res.status(400).json({ error: 'Unsupported integration provider' });
      return;
    }

    const db = await getDb();
    const rows = await db.query<any>(`SELECT * FROM projects WHERE id = $1 AND user_id = $2 LIMIT 1`, [
      req.params.projectId,
      req.user!.id,
    ]);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const result = await syncProjectToIntegration(req.user!.id, prov.data, rows[0]);
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    next(err);
  }
});
