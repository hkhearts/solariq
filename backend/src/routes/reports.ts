import { Router } from 'express';
import { getDb } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

reportsRouter.get('/', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT id, project_id, report_number, module_type, title, customer_name, location_label, created_at
       FROM reports WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.user!.id],
    );
    res.json({ reports: rows });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(`SELECT * FROM reports WHERE id = $1 AND user_id = $2 LIMIT 1`, [
      req.params.id,
      req.user!.id,
    ]);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Report not found' });
      return;
    }
    const row = rows[0];
    res.json({
      report: {
        ...row,
        data: JSON.parse(row.report_json || '{}'),
      },
    });
  } catch (err) {
    next(err);
  }
});
