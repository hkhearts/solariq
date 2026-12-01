import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { getDb, logActivity, newId } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { parseCommercialBoq, parseElectricityBill } from '../services/ocrService.js';

export const uploadsRouter = Router();
uploadsRouter.use(requireAuth);

fs.mkdirSync(config.uploadDir, { recursive: true });

const ALLOWED_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.pdf',
  '.xlsx',
  '.xls',
  '.csv',
  '.txt',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadBytes },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      cb(new Error(`Unsupported file extension "${ext}". Allowed: PNG, JPG, WEBP, PDF, XLSX, XLS, CSV, TXT.`));
      return;
    }
    cb(null, true);
  },
});

uploadsRouter.post('/bill', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No electricity bill file uploaded.' });
      return;
    }

    const extracted = await parseElectricityBill(req.file.path, req.file.mimetype, req.file.originalname);
    const db = await getDb();
    const docId = newId('doc');
    await db.execute(
      `INSERT INTO uploaded_documents (id, user_id, project_id, doc_type, original_name, mime_type, size_bytes, storage_path, extracted_json, raw_text, user_verified, created_at)
       VALUES ($1,$2,$3,'electricity_bill',$4,$5,$6,$7,$8,$9,0,$10)`,
      [
        docId,
        req.user!.id,
        typeof req.body?.projectId === 'string' ? req.body.projectId : null,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        req.file.path,
        JSON.stringify(extracted),
        extracted.rawTextPreview,
        new Date().toISOString(),
      ],
    );

    await logActivity(req.user!.id, 'upload_bill', 'document', docId, `Uploaded & parsed electricity bill: ${req.file.originalname}`);
    res.json({ documentId: docId, fileName: req.file.originalname, extracted });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.post('/boq', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No BOQ document uploaded.' });
      return;
    }

    const extracted = await parseCommercialBoq(req.file.path, req.file.mimetype, req.file.originalname);
    const db = await getDb();
    const docId = newId('doc');
    await db.execute(
      `INSERT INTO uploaded_documents (id, user_id, project_id, doc_type, original_name, mime_type, size_bytes, storage_path, extracted_json, raw_text, user_verified, created_at)
       VALUES ($1,$2,$3,'commercial_boq',$4,$5,$6,$7,$8,$9,0,$10)`,
      [
        docId,
        req.user!.id,
        typeof req.body?.projectId === 'string' ? req.body.projectId : null,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        req.file.path,
        JSON.stringify(extracted),
        extracted.rawTextPreview,
        new Date().toISOString(),
      ],
    );

    await logActivity(req.user!.id, 'upload_boq', 'document', docId, `Uploaded & parsed commercial BOQ: ${req.file.originalname}`);
    res.json({ documentId: docId, fileName: req.file.originalname, extracted });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.post('/:id/verify', async (req, res, next) => {
  try {
    const db = await getDb();
    await db.execute(
      `UPDATE uploaded_documents SET user_verified = 1, extracted_json = $1 WHERE id = $2 AND user_id = $3`,
      [JSON.stringify(req.body?.confirmedData || {}), req.params.id, req.user!.id],
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
