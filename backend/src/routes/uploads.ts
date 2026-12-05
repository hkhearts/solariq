import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { getDb, logActivity, newId } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { upsertSupabaseDocumentRow, upsertSupabaseStructuredJsonRow } from '../services/supabaseChatStore.js';
import {
  parseCommercialBoq,
  parseElectricityBill,
  parseEngineeringDocument,
  validateImageMagicBytes,
} from '../services/ocrService.js';

export const uploadsRouter = Router();
uploadsRouter.use(requireAuth);

fs.mkdirSync(config.uploadDir, { recursive: true });

const ALLOWED_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
  '.pdf',
  '.xlsx',
  '.xls',
  '.csv',
  '.txt',
]);

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']);
const ADMIN_READ_ROLES = new Set(['super_admin', 'admin', 'engineering_manager', 'engineer', 'viewer']);
const MAX_DB_PERSIST_BYTES = 4 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(config.uploadDir, { recursive: true });
    cb(null, config.uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

export const uploadMiddleware = multer({
  storage,
  limits: { fileSize: config.maxUploadBytes },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      cb(
        new Error(
          `Unsupported file extension "${ext}". Allowed: PNG, JPG, JPEG, WEBP, BMP, TIFF, PDF, XLSX, XLS, CSV, TXT.`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

function serializeFileBase64(filePath: string, sizeBytes: number): string {
  if (sizeBytes > MAX_DB_PERSIST_BYTES) return '';
  try {
    return fs.readFileSync(filePath).toString('base64');
  } catch {
    return '';
  }
}

function validateUploadedFile(file: Express.Multer.File): string | null {
  const ext = path.extname(file.originalname).toLowerCase();
  if (IMAGE_EXTS.has(ext)) {
    const buf = fs.readFileSync(file.path);
    if (!validateImageMagicBytes(buf, ext)) {
      return `The uploaded file (${file.originalname}) does not match a valid ${ext.toUpperCase()} image header.`;
    }
  }
  return null;
}

function formatUploadResponse(row: any) {
  let extracted: Record<string, unknown> = {};
  try {
    extracted = JSON.parse(row.extracted_json || '{}');
  } catch {
    extracted = {};
  }
  return {
    id: row.id,
    userId: row.user_id,
    projectId: row.project_id,
    assetId: row.asset_id,
    docType: row.doc_type,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes || 0),
    confidenceScore: Number(row.confidence_score || 0),
    ocrStatus: row.ocr_status || 'manual_required',
    preprocessed: Boolean(row.preprocessed),
    userVerified: Boolean(row.user_verified),
    fileUrl: `/api/uploads/${row.id}/file`,
    extracted,
    rawText: row.raw_text || '',
    createdAt: row.created_at,
  };
}

uploadsRouter.get('/', async (req, res, next) => {
  try {
    const db = await getDb();
    const isAdminViewer = ADMIN_READ_ROLES.has(req.user!.role);
    const rows = isAdminViewer
      ? await db.query<any>(
          `SELECT id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
                  extracted_json, raw_text, confidence_score, ocr_status, preprocessed, user_verified, created_at
           FROM uploaded_documents ORDER BY created_at DESC LIMIT 200`,
        )
      : await db.query<any>(
          `SELECT id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
                  extracted_json, raw_text, confidence_score, ocr_status, preprocessed, user_verified, created_at
           FROM uploaded_documents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
          [req.user!.id],
        );
    res.json({ documents: rows.map(formatUploadResponse) });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.get('/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
              extracted_json, raw_text, confidence_score, ocr_status, preprocessed, user_verified, created_at
       FROM uploaded_documents WHERE id = $1 LIMIT 1`,
      [req.params.id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Uploaded document not found.' });
      return;
    }
    const doc = rows[0];
    if (doc.user_id !== req.user!.id && !ADMIN_READ_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'Access denied to this document.' });
      return;
    }
    res.json({ document: formatUploadResponse(doc) });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.get('/:id/file', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT id, user_id, original_name, mime_type, storage_path, file_data_b64
       FROM uploaded_documents WHERE id = $1 LIMIT 1`,
      [req.params.id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Uploaded file not found.' });
      return;
    }
    const doc = rows[0];
    if (doc.user_id !== req.user!.id && !ADMIN_READ_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'Access denied to this file.' });
      return;
    }

    let fileBuffer: Buffer | null = null;
    if (doc.storage_path && fs.existsSync(doc.storage_path)) {
      fileBuffer = fs.readFileSync(doc.storage_path);
    } else if (doc.file_data_b64) {
      fileBuffer = Buffer.from(doc.file_data_b64, 'base64');
    }

    if (!fileBuffer) {
      res.status(404).json({ error: 'Original file content is unavailable on storage.' });
      return;
    }

    const safeName = String(doc.original_name || 'document').replace(/[^\w.\-() ]+/g, '_');
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(fileBuffer);
  } catch (err) {
    next(err);
  }
});

uploadsRouter.post('/bill', uploadMiddleware.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No electricity bill file uploaded.' });
      return;
    }

    const invalidErr = validateUploadedFile(req.file);
    if (invalidErr) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      res.status(400).json({ error: invalidErr });
      return;
    }

    const extracted = await parseElectricityBill(req.file.path, req.file.mimetype, req.file.originalname);
    const fileDataB64 = serializeFileBase64(req.file.path, req.file.size);
    const db = await getDb();
    const docId = newId('doc');
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO uploaded_documents (
         id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
         storage_path, file_data_b64, extracted_json, raw_text, confidence_score, ocr_status,
         preprocessed, user_verified, created_at
       ) VALUES ($1,$2,$3,$4,'electricity_bill',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,0,$15)`,
      [
        docId,
        req.user!.id,
        typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null,
        typeof req.body?.assetId === 'string' && req.body.assetId ? req.body.assetId : null,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        req.file.path,
        fileDataB64,
        JSON.stringify(extracted),
        extracted.rawTextPreview,
        extracted.confidenceScore,
        extracted.ocrStatus,
        extracted.preprocessed ? 1 : 0,
        now,
      ],
    );

    await Promise.all([
      upsertSupabaseStructuredJsonRow({
        id: `json_bill_${docId}`,
        userId: req.user!.id,
        sessionId: req.user!.sessionId || '',
        recordType: 'electricity_bill_ocr',
        moduleType: 'electricity_bill',
        title: req.file.originalname,
        billOcrJson: {
          documentId: docId,
          docType: 'electricity_bill',
          originalName: req.file.originalname,
          ocrStatus: extracted.ocrStatus,
          confidenceScore: extracted.confidenceScore,
          extracted,
        },
        metricsJson: {
          unitsConsumedKwh: Number(extracted.unitsConsumedKwh || 0),
          totalBillAmountInr: Number(extracted.totalBillAmountInr || 0),
          tariffPerKwh: Number(extracted.tariffPerKwh || 0),
        },
      }),
      upsertSupabaseDocumentRow({
      id: docId,
      user_id: req.user!.id,
      project_id: typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null,
      asset_id: typeof req.body?.assetId === 'string' && req.body.assetId ? req.body.assetId : null,
      doc_type: 'electricity_bill',
      original_name: req.file.originalname,
      mime_type: req.file.mimetype,
      size_bytes: req.file.size,
      storage_path: req.file.path,
      file_data_b64: fileDataB64,
      extracted_json: JSON.stringify(extracted),
      raw_text: extracted.rawTextPreview,
      confidence_score: extracted.confidenceScore,
      ocr_status: extracted.ocrStatus,
      preprocessed: extracted.preprocessed ? 1 : 0,
      user_verified: 0,
      created_at: now,
    }),
    ]);

    await logActivity(req.user!.id, 'upload_bill', 'document', docId, `Uploaded & parsed electricity bill: ${req.file.originalname}`);
    res.json({
      documentId: docId,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      fileUrl: `/api/uploads/${docId}/file`,
      extracted,
    });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.post('/boq', uploadMiddleware.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No BOQ document uploaded.' });
      return;
    }

    const invalidErr = validateUploadedFile(req.file);
    if (invalidErr) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      res.status(400).json({ error: invalidErr });
      return;
    }

    const extracted = await parseCommercialBoq(req.file.path, req.file.mimetype, req.file.originalname);
    const fileDataB64 = serializeFileBase64(req.file.path, req.file.size);
    const db = await getDb();
    const docId = newId('doc');
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO uploaded_documents (
         id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
         storage_path, file_data_b64, extracted_json, raw_text, confidence_score, ocr_status,
         preprocessed, user_verified, created_at
       ) VALUES ($1,$2,$3,$4,'commercial_boq',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,0,$15)`,
      [
        docId,
        req.user!.id,
        typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null,
        typeof req.body?.assetId === 'string' && req.body.assetId ? req.body.assetId : null,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        req.file.path,
        fileDataB64,
        JSON.stringify(extracted),
        extracted.rawTextPreview,
        extracted.confidenceScore,
        extracted.ocrStatus,
        extracted.preprocessed ? 1 : 0,
        now,
      ],
    );

    await upsertSupabaseDocumentRow({
      id: docId,
      user_id: req.user!.id,
      project_id: typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null,
      asset_id: typeof req.body?.assetId === 'string' && req.body.assetId ? req.body.assetId : null,
      doc_type: 'commercial_boq',
      original_name: req.file.originalname,
      mime_type: req.file.mimetype,
      size_bytes: req.file.size,
      storage_path: req.file.path,
      file_data_b64: fileDataB64,
      extracted_json: JSON.stringify(extracted),
      raw_text: extracted.rawTextPreview,
      confidence_score: extracted.confidenceScore,
      ocr_status: extracted.ocrStatus,
      preprocessed: extracted.preprocessed ? 1 : 0,
      user_verified: 0,
      created_at: now,
    });

    await logActivity(req.user!.id, 'upload_boq', 'document', docId, `Uploaded & parsed commercial BOQ: ${req.file.originalname}`);
    res.json({
      documentId: docId,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      fileUrl: `/api/uploads/${docId}/file`,
      extracted,
    });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.post('/equipment', uploadMiddleware.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No equipment image or engineering document uploaded.' });
      return;
    }

    const invalidErr = validateUploadedFile(req.file);
    if (invalidErr) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      res.status(400).json({ error: invalidErr });
      return;
    }

    const docType =
      typeof req.body?.docType === 'string' && req.body.docType.trim()
        ? req.body.docType.trim()
        : 'equipment_document';

    const extracted = await parseEngineeringDocument(req.file.path, req.file.mimetype, req.file.originalname);
    const fileDataB64 = serializeFileBase64(req.file.path, req.file.size);
    const db = await getDb();
    const docId = newId('doc');
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO uploaded_documents (
         id, user_id, project_id, asset_id, doc_type, original_name, mime_type, size_bytes,
         storage_path, file_data_b64, extracted_json, raw_text, confidence_score, ocr_status,
         preprocessed, user_verified, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,0,$16)`,
      [
        docId,
        req.user!.id,
        typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null,
        typeof req.body?.assetId === 'string' && req.body.assetId ? req.body.assetId : null,
        docType,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        req.file.path,
        fileDataB64,
        JSON.stringify(extracted),
        extracted.rawTextPreview,
        extracted.confidenceScore,
        extracted.ocrStatus,
        extracted.preprocessed ? 1 : 0,
        now,
      ],
    );

    await upsertSupabaseDocumentRow({
      id: docId,
      user_id: req.user!.id,
      project_id: typeof req.body?.projectId === 'string' && req.body.projectId ? req.body.projectId : null,
      asset_id: typeof req.body?.assetId === 'string' && req.body.assetId ? req.body.assetId : null,
      doc_type: docType,
      original_name: req.file.originalname,
      mime_type: req.file.mimetype,
      size_bytes: req.file.size,
      storage_path: req.file.path,
      file_data_b64: fileDataB64,
      extracted_json: JSON.stringify(extracted),
      raw_text: extracted.rawTextPreview,
      confidence_score: extracted.confidenceScore,
      ocr_status: extracted.ocrStatus,
      preprocessed: extracted.preprocessed ? 1 : 0,
      user_verified: 0,
      created_at: now,
    });

    await logActivity(
      req.user!.id,
      'upload_equipment_doc',
      'document',
      docId,
      `Uploaded & OCR-parsed engineering document: ${req.file.originalname}`,
    );

    res.json({
      documentId: docId,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      fileUrl: `/api/uploads/${docId}/file`,
      extracted,
    });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.post('/:id/verify', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      'SELECT id, user_id, extracted_json FROM uploaded_documents WHERE id = $1 LIMIT 1',
      [req.params.id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const existing = rows[0];
    if (existing.user_id !== req.user!.id && !['super_admin', 'admin', 'engineering_manager', 'engineer'].includes(req.user!.role)) {
      res.status(403).json({ error: 'Insufficient permissions to verify this document.' });
      return;
    }

    let previousExtracted: Record<string, unknown> = {};
    try {
      previousExtracted = JSON.parse(existing.extracted_json || '{}');
    } catch {
      previousExtracted = {};
    }

    const merged = {
      ...previousExtracted,
      ...(req.body?.confirmedData && typeof req.body.confirmedData === 'object' ? req.body.confirmedData : {}),
      verified: true,
      verifiedAt: new Date().toISOString(),
      verifiedBy: req.user!.email,
    };

    await db.execute(
      `UPDATE uploaded_documents SET user_verified = 1, extracted_json = $1 WHERE id = $2`,
      [JSON.stringify(merged), req.params.id],
    );

    await logActivity(req.user!.id, 'verify_document', 'document', req.params.id, `Verified OCR fields for document ${req.params.id}`);
    res.json({ ok: true, extracted: merged });
  } catch (err) {
    next(err);
  }
});

uploadsRouter.delete('/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>('SELECT id, user_id, storage_path FROM uploaded_documents WHERE id = $1 LIMIT 1', [
      req.params.id,
    ]);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (rows[0].user_id !== req.user!.id && !['super_admin', 'admin'].includes(req.user!.role)) {
      res.status(403).json({ error: 'Cannot delete another user document.' });
      return;
    }

    if (rows[0].storage_path && fs.existsSync(rows[0].storage_path)) {
      try { fs.unlinkSync(rows[0].storage_path); } catch { /* ignore */ }
    }
    await db.execute('DELETE FROM uploaded_documents WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
