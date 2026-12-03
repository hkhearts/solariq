import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { config } from './config.js';
import { getDb } from './db/index.js';
import { authRouter } from './routes/auth.js';
import { projectsRouter } from './routes/projects.js';
import { uploadsRouter } from './routes/uploads.js';
import { chatRouter } from './routes/chat.js';
import { reportsRouter } from './routes/reports.js';
import { geoRouter } from './routes/geo.js';
import { schemesRouter } from './routes/schemes.js';
import { integrationsRouter } from './routes/integrations.js';
import { adminRouter } from './routes/admin.js';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (
          origin === config.frontendUrl ||
          origin === config.adminFrontendUrl ||
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:') ||
          origin.endsWith('.vercel.app')
        ) {
          return cb(null, true);
        }
        return cb(new Error(`Origin ${origin} not allowed by SolarIQ CORS policy`));
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '4mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/api/health', async (_req, res) => {
    try {
      const db = await getDb();
      await db.query('SELECT 1');
      res.json({
        ok: true,
        service: 'solariq-backend',
        database: db.driver,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({ ok: false, error: (err as Error).message });
    }
  });

  app.use('/api/auth', authLimiter, authRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/geo', geoRouter);
  app.use('/api/schemes', schemesRouter);
  app.use('/api/integrations', integrationsRouter);
  app.use('/api/admin', adminRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `File upload error: ${err.message}` });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    const status = message.includes('Unsupported file extension') ? 400 : 500;
    if (status === 500) {
      console.error('[Solariq API Error]', err);
    }
    res.status(status).json({ error: message });
  });

  return app;
}

export default createApp();
