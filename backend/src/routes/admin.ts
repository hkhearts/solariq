import fs from 'node:fs';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { getDb, logAdminAudit, newId } from '../db/index.js';
import {
  ADMIN_PORTAL_ROLES,
  clearAdminSessionCookie,
  createTrackedAdminSession,
  getClientIp,
  mapUserRow,
  requireRole,
  resolveUserFromRequest,
  type UserRole,
} from '../middleware/auth.js';
import {
  computeAssetAging,
  selectAgingRule,
  type AssetStatus,
  type ConditionStatus,
  type EquipmentType,
} from '../../../shared/assetAgingEngine.js';
import { evaluateEngineeringAlerts, loadAgingRules, loadSystemSettingsMap } from '../services/alertsService.js';
import { parseEngineeringDocument, validateImageMagicBytes } from '../services/ocrService.js';
import { uploadMiddleware } from './uploads.js';

export const adminRouter = Router();

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many administrator login attempts. Please wait 15 minutes before retrying.' },
});

const ALL_VIEW_ROLES: UserRole[] = ['super_admin', 'admin', 'engineering_manager', 'engineer', 'viewer'];
const ENGINEER_WRITE_ROLES: UserRole[] = ['super_admin', 'admin', 'engineering_manager', 'engineer'];
const MANAGER_ROLES: UserRole[] = ['super_admin', 'admin', 'engineering_manager'];
const ADMIN_ONLY_ROLES: UserRole[] = ['super_admin', 'admin'];

const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  user: [],
  viewer: ['overview:read', 'assets:read', 'reports:read', 'aging:read', 'alerts:read'],
  engineer: [
    'overview:read',
    'assets:read',
    'assets:write',
    'maintenance:write',
    'inspections:write',
    'documents:ocr',
    'reports:read',
    'alerts:ack',
  ],
  engineering_manager: [
    'overview:read',
    'assets:read',
    'assets:write',
    'maintenance:write',
    'inspections:write',
    'warranties:write',
    'documents:ocr',
    'aging_rules:write',
    'reports:read',
    'alerts:manage',
  ],
  admin: [
    'overview:read',
    'assets:read',
    'assets:write',
    'assets:delete',
    'maintenance:write',
    'inspections:write',
    'warranties:write',
    'documents:ocr',
    'aging_rules:write',
    'reports:read',
    'alerts:manage',
    'users:manage',
    'audit:read',
    'settings:write',
  ],
  super_admin: ['*'],
};

const EQUIPMENT_TYPES = [
  'solar_panel',
  'inverter',
  'battery',
  'transformer',
  'electrical_equipment',
  'solar_installation',
] as const;

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const assetCreateSchema = z.object({
  assetCode: z.string().trim().max(60).optional(),
  projectId: z.string().trim().nullable().optional(),
  sourceDocumentId: z.string().trim().nullable().optional(),
  assetName: z.string().trim().min(2).max(160),
  equipmentType: z.enum(EQUIPMENT_TYPES),
  manufacturer: z.string().trim().max(120).optional().default(''),
  modelNumber: z.string().trim().max(120).optional().default(''),
  serialNumber: z.string().trim().max(120).optional().default(''),
  ratedCapacityKw: z.number().min(0).optional().default(0),
  energyCapacityKwh: z.number().min(0).optional().default(0),
  installationLocation: z.string().trim().max(200).optional().default(''),
  stateKey: z.string().trim().max(80).optional().default(''),
  installationDate: z.string().trim().nullable().optional(),
  commissioningDate: z.string().trim().nullable().optional(),
  warrantyStartDate: z.string().trim().nullable().optional(),
  warrantyExpiryDate: z.string().trim().nullable().optional(),
  expectedLifespanYears: z.number().min(1).max(60).nullable().optional(),
  status: z.enum(['active', 'inactive', 'maintenance', 'decommissioned']).optional().default('active'),
  conditionStatus: z.enum(['excellent', 'good', 'fair', 'poor', 'critical', 'unknown']).optional().default('good'),
  replacementCostInr: z.number().min(0).optional().default(0),
  specs: z.record(z.unknown()).optional().default({}),
  notes: z.string().trim().max(2000).optional().default(''),
});

const maintenanceSchema = z.object({
  assetId: z.string().min(1),
  projectId: z.string().nullable().optional(),
  maintenanceType: z.enum(['preventive', 'corrective', 'predictive']).default('preventive'),
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(2000).optional().default(''),
  scheduledDate: z.string().trim().min(4),
  completedDate: z.string().trim().nullable().optional(),
  status: z.enum(['scheduled', 'in_progress', 'completed', 'overdue', 'cancelled']).optional().default('scheduled'),
  technicianName: z.string().trim().max(120).optional().default(''),
  costInr: z.number().min(0).optional().default(0),
  downtimeHours: z.number().min(0).optional().default(0),
});

const inspectionSchema = z.object({
  assetId: z.string().min(1),
  projectId: z.string().nullable().optional(),
  inspectionType: z.string().trim().min(2).max(120).default('routine'),
  inspectorName: z.string().trim().max(120).optional().default(''),
  scheduledDate: z.string().trim().min(4),
  inspectionDate: z.string().trim().nullable().optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'failed']).optional().default('pending'),
  overallRating: z.enum(['pending', 'pass', 'minor_defects', 'major_defects', 'critical']).optional().default('pending'),
  defectsFound: z.array(z.string()).optional().default([]),
  findings: z.string().trim().max(2000).optional().default(''),
  recommendations: z.string().trim().max(2000).optional().default(''),
});

const warrantyClaimSchema = z.object({
  assetId: z.string().min(1),
  manufacturer: z.string().trim().max(120).optional().default(''),
  issueDescription: z.string().trim().min(4).max(2000),
  claimStatus: z.enum(['draft', 'submitted', 'in_review', 'approved', 'rejected', 'resolved']).optional().default('submitted'),
  resolutionNotes: z.string().trim().max(2000).optional().default(''),
});

async function logLoginAttempt(params: {
  email: string;
  userId?: string | null;
  success: boolean;
  failureReason?: string;
  ip: string;
  userAgent: string;
}) {
  try {
    const db = await getDb();
    await db.execute(
      `INSERT INTO login_audit_logs (id, email_attempted, user_id, portal, success, failure_reason, ip_address, user_agent, created_at)
       VALUES ($1,$2,$3,'super_admin',$4,$5,$6,$7,$8)`,
      [
        newId('lgn'),
        params.email,
        params.userId || null,
        params.success ? 1 : 0,
        params.failureReason || '',
        params.ip,
        params.userAgent.slice(0, 250),
        new Date().toISOString(),
      ],
    );
  } catch {
    // non-fatal
  }
}

async function enrichAssets(assetRows: any[]) {
  const db = await getDb();
  const [rules, settings, maints, insps, claims] = await Promise.all([
    loadAgingRules(),
    loadSystemSettingsMap(),
    db.query<any>('SELECT asset_id, status, maintenance_type, scheduled_date, completed_date FROM maintenance_records'),
    db.query<any>('SELECT asset_id, status, scheduled_date, inspection_date, overall_rating FROM inspection_records'),
    db.query<any>('SELECT asset_id, claim_status FROM warranty_claims'),
  ]);

  const warrantyDays = Number(settings.warranty_expiry_warning_days ?? 90);
  const now = new Date();

  return assetRows.map((a) => {
    const rule = selectAgingRule(a.equipment_type as EquipmentType, a.manufacturer, rules);
    const aging = computeAssetAging(
      {
        id: a.id,
        equipmentType: a.equipment_type as EquipmentType,
        manufacturer: a.manufacturer,
        installationDate: a.installation_date,
        commissioningDate: a.commissioning_date,
        warrantyExpiryDate: a.warranty_expiry_date,
        expectedLifespanYears: a.expected_lifespan_years ? Number(a.expected_lifespan_years) : null,
        status: a.status as AssetStatus,
        conditionStatus: a.condition_status as ConditionStatus,
      },
      rule,
      warrantyDays,
      now,
    );

    const assetMaints = maints.filter((m) => m.asset_id === a.id);
    const assetInsps = insps.filter((i) => i.asset_id === a.id);
    const assetClaims = claims.filter((c) => c.asset_id === a.id);

    const openMaintenanceCount = assetMaints.filter((m) => ['scheduled', 'in_progress', 'overdue'].includes(m.status)).length;
    const overdueMaintenanceCount = assetMaints.filter((m) => {
      if (m.status === 'overdue') return true;
      if (!['scheduled', 'in_progress'].includes(m.status)) return false;
      const dt = new Date(m.scheduled_date);
      return !Number.isNaN(dt.getTime()) && dt.getTime() < now.getTime();
    }).length;
    const pendingInspectionCount = assetInsps.filter((i) => ['pending', 'in_progress'].includes(i.status)).length;

    let specs: Record<string, unknown> = {};
    try {
      specs = JSON.parse(a.specs_json || '{}');
    } catch {
      specs = {};
    }

    return {
      id: a.id,
      assetCode: a.asset_code,
      ownerUserId: a.owner_user_id,
      projectId: a.project_id,
      sourceDocumentId: a.source_document_id,
      assetName: a.asset_name,
      equipmentType: a.equipment_type,
      manufacturer: a.manufacturer || '',
      modelNumber: a.model_number || '',
      serialNumber: a.serial_number || '',
      ratedCapacityKw: Number(a.rated_capacity_kw || 0),
      energyCapacityKwh: Number(a.energy_capacity_kwh || 0),
      installationLocation: a.installation_location || '',
      stateKey: a.state_key || '',
      installationDate: a.installation_date || null,
      commissioningDate: a.commissioning_date || null,
      warrantyStartDate: a.warranty_start_date || null,
      warrantyExpiryDate: a.warranty_expiry_date || null,
      status: a.status,
      conditionStatus: a.condition_status,
      replacementCostInr: Number(a.replacement_cost_inr || 0),
      specs,
      notes: a.notes || '',
      createdAt: a.created_at,
      updatedAt: a.updated_at,
      aging,
      maintenanceSummary: {
        total: assetMaints.length,
        open: openMaintenanceCount,
        overdue: overdueMaintenanceCount,
        status: overdueMaintenanceCount > 0 ? 'overdue' : openMaintenanceCount > 0 ? 'scheduled' : assetMaints.length > 0 ? 'up_to_date' : 'none',
      },
      inspectionSummary: {
        total: assetInsps.length,
        pending: pendingInspectionCount,
        lastInspectionDate: assetInsps
          .map((i) => i.inspection_date)
          .filter(Boolean)
          .sort()
          .pop() || null,
      },
      warrantyClaimsCount: assetClaims.length,
    };
  });
}

function escapeCsv(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildCsv(headers: string[], rows: Record<string, unknown>[]): string {
  const head = headers.map(escapeCsv).join(',');
  const lines = rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(','));
  return [head, ...lines].join('\r\n');
}

// -----------------------------------------------------------------------------
// 1. SUPER ADMIN AUTHENTICATION & SESSION LIFECYCLE
// -----------------------------------------------------------------------------

adminRouter.post('/auth/login', adminLoginLimiter, async (req, res, next) => {
  try {
    const ip = getClientIp(req);
    const ua = String(req.headers['user-agent'] || '');
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }

    const db = await getDb();
    const emailNorm = parsed.data.email.toLowerCase();
    const rows = await db.query<any>('SELECT * FROM users WHERE email = $1 LIMIT 1', [emailNorm]);
    if (rows.length === 0) {
      await logLoginAttempt({ email: emailNorm, success: false, failureReason: 'unknown_email', ip, userAgent: ua });
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    const row = rows[0];
    const ok = await bcrypt.compare(parsed.data.password, row.password_hash);
    if (!ok) {
      await logLoginAttempt({ email: emailNorm, userId: row.id, success: false, failureReason: 'invalid_password', ip, userAgent: ua });
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    if (row.is_active === 0) {
      await logLoginAttempt({ email: emailNorm, userId: row.id, success: false, failureReason: 'account_disabled', ip, userAgent: ua });
      res.status(403).json({ error: 'This account has been deactivated. Contact a Super Admin.' });
      return;
    }

    const user = mapUserRow(row);
    if (!ADMIN_PORTAL_ROLES.includes(user.role)) {
      await logLoginAttempt({ email: emailNorm, userId: row.id, success: false, failureReason: 'insufficient_role', ip, userAgent: ua });
      res.status(403).json({
        error: 'Access denied: standard SolarIQ user accounts cannot access SolarIQ Super Admin.',
      });
      return;
    }

    const { token, expiresAt } = await createTrackedAdminSession(req, res, user);
    await db.execute('UPDATE users SET last_login_at = $1 WHERE id = $2', [new Date().toISOString(), user.id]);
    await logLoginAttempt({ email: emailNorm, userId: user.id, success: true, ip, userAgent: ua });
    await logAdminAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'admin_login',
      resourceType: 'session',
      ipAddress: ip,
    });

    res.json({
      user,
      token,
      expiresAt,
      permissions: ROLE_PERMISSIONS[user.role] || [],
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/auth/logout', async (req, res, next) => {
  try {
    const user = await resolveUserFromRequest(req, true);
    if (user?.sessionId) {
      const db = await getDb();
      await db.execute('UPDATE user_sessions SET revoked_at = $1 WHERE id = $2', [
        new Date().toISOString(),
        user.sessionId,
      ]);
      await logAdminAudit({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'admin_logout',
        resourceType: 'session',
        resourceId: user.sessionId,
        ipAddress: getClientIp(req),
      });
    }
    clearAdminSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/auth/me', async (req, res, next) => {
  try {
    const user = await resolveUserFromRequest(req, true);
    if (!user || !ADMIN_PORTAL_ROLES.includes(user.role)) {
      res.status(401).json({ authenticated: false, user: null });
      return;
    }
    res.json({
      authenticated: true,
      user,
      permissions: ROLE_PERMISSIONS[user.role] || [],
    });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// 2. ENTERPRISE OVERVIEW & ANALYTICS (100% Real DB Data)
// -----------------------------------------------------------------------------

adminRouter.get('/overview', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const [assetRows, maintRows, inspRows, docRows, projectRows, alertRows, auditRows, userRows] = await Promise.all([
      db.query<any>('SELECT * FROM solar_assets'),
      db.query<any>('SELECT * FROM maintenance_records ORDER BY scheduled_date DESC'),
      db.query<any>('SELECT * FROM inspection_records ORDER BY scheduled_date DESC'),
      db.query<any>('SELECT id, original_name, ocr_status, confidence_score, user_verified, created_at FROM uploaded_documents'),
      db.query<any>('SELECT id, module_type, title, system_capacity_kw, annual_generation_kwh, state_key, status, created_at FROM projects'),
      db.query<any>('SELECT * FROM engineering_alerts WHERE resolved = 0 ORDER BY created_at DESC LIMIT 25'),
      db.query<any>('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 20'),
      db.query<any>('SELECT id, full_name, email, role, category, company, state_discom, city, is_active, last_login_at, created_at FROM users ORDER BY created_at DESC'),
    ]);

    const enrichedAssets = await enrichAssets(assetRows);

    const totalAssets = enrichedAssets.length;
    const totalInstalledKw = Number(
      enrichedAssets.reduce((s, a) => s + Number(a.ratedCapacityKw || 0), 0).toFixed(2),
    );
    const activeInstallations = enrichedAssets.filter((a) => a.status === 'active').length;
    const inactiveInstallations = enrichedAssets.filter((a) => a.status === 'inactive' || a.status === 'decommissioned').length;
    const assetsUnderMaintenance = enrichedAssets.filter((a) => a.status === 'maintenance').length;
    const expiredWarranties = enrichedAssets.filter((a) => a.aging.warrantyStatus === 'expired').length;
    const approachingEndOfLife = enrichedAssets.filter(
      (a) => a.aging.replacementPriority === 'immediate' || a.aging.replacementPriority === 'soon',
    ).length;
    const totalMaintenanceRecords = maintRows.length;
    const pendingInspections = inspRows.filter((i) => ['pending', 'in_progress'].includes(i.status)).length;
    const openEngineeringIssues =
      inspRows.filter((i) => ['major_defects', 'critical'].includes(i.overall_rating)).length +
      enrichedAssets.filter((a) => ['poor', 'critical'].includes(a.conditionStatus)).length;

    const byTypeMap = new Map<string, { type: string; count: number; capacityKw: number }>();
    const byConditionMap = new Map<string, number>();
    const byWarrantyMap = new Map<string, number>();
    const byAgeCatMap = new Map<string, number>();
    const installTrendMap = new Map<string, { month: string; count: number; capacityKw: number }>();

    for (const a of enrichedAssets) {
      const t = a.equipmentType;
      const prevT = byTypeMap.get(t) || { type: t, count: 0, capacityKw: 0 };
      prevT.count += 1;
      prevT.capacityKw = Number((prevT.capacityKw + a.ratedCapacityKw).toFixed(2));
      byTypeMap.set(t, prevT);

      byConditionMap.set(a.conditionStatus, (byConditionMap.get(a.conditionStatus) || 0) + 1);
      byWarrantyMap.set(a.aging.warrantyStatus, (byWarrantyMap.get(a.aging.warrantyStatus) || 0) + 1);
      byAgeCatMap.set(a.aging.ageCategory, (byAgeCatMap.get(a.aging.ageCategory) || 0) + 1);

      const dateRef = a.commissioningDate || a.installationDate || a.createdAt;
      const ym = typeof dateRef === 'string' && dateRef.length >= 7 ? dateRef.slice(0, 7) : 'Unknown';
      const prevM = installTrendMap.get(ym) || { month: ym, count: 0, capacityKw: 0 };
      prevM.count += 1;
      prevM.capacityKw = Number((prevM.capacityKw + a.ratedCapacityKw).toFixed(2));
      installTrendMap.set(ym, prevM);
    }

    const maintTrendMap = new Map<string, { month: string; preventive: number; corrective: number }>();
    for (const m of maintRows) {
      const ym = String(m.scheduled_date || m.created_at || '').slice(0, 7) || 'Unknown';
      const prev = maintTrendMap.get(ym) || { month: ym, preventive: 0, corrective: 0 };
      if (m.maintenance_type === 'corrective') prev.corrective += 1;
      else prev.preventive += 1;
      maintTrendMap.set(ym, prev);
    }

    const totalUsers = userRows.length;
    const activeUsers = userRows.filter((u) => u.is_active !== 0).length;
    const adminStaffCount = userRows.filter((u) => ADMIN_PORTAL_ROLES.includes(u.role)).length;
    const standardUsersCount = userRows.filter((u) => u.role === 'user').length;
    const byRoleMap = new Map<string, number>();
    for (const u of userRows) {
      byRoleMap.set(u.role, (byRoleMap.get(u.role) || 0) + 1);
    }

    res.json({
      kpis: {
        totalAssets,
        totalInstalledKw,
        activeInstallations,
        inactiveInstallations,
        assetsUnderMaintenance,
        expiredWarranties,
        approachingEndOfLife,
        totalMaintenanceRecords,
        pendingInspections,
        openEngineeringIssues,
        solariqProjectsCount: projectRows.length,
        solariqProjectsCapacityKw: Number(
          projectRows.reduce((s, p) => s + Number(p.system_capacity_kw || 0), 0).toFixed(2),
        ),
        unverifiedOcrDocsCount: docRows.filter((d) => !d.user_verified).length,
        activeAlertsCount: alertRows.length,
        totalUsers,
        activeUsers,
        adminStaffCount,
        standardUsersCount,
      },
      distributions: {
        byEquipmentType: Array.from(byTypeMap.values()),
        byCondition: Array.from(byConditionMap.entries()).map(([condition, count]) => ({ condition, count })),
        byWarrantyStatus: Array.from(byWarrantyMap.entries()).map(([status, count]) => ({ status, count })),
        byAgeCategory: Array.from(byAgeCatMap.entries()).map(([category, count]) => ({ category, count })),
        byUserRole: Array.from(byRoleMap.entries()).map(([role, count]) => ({ role, count })),
      },
      trends: {
        installationsByMonth: Array.from(installTrendMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
        maintenanceByMonth: Array.from(maintTrendMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      },
      criticalAlerts: alertRows,
      recentActivities: auditRows,
      recentUsers: userRows.slice(0, 10).map((u) => ({
        id: u.id,
        fullName: u.full_name,
        email: u.email,
        role: u.role,
        category: u.category,
        company: u.company,
        isActive: u.is_active !== 0,
        lastLoginAt: u.last_login_at,
        createdAt: u.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// 3. SOLAR ASSETS CRUD & SYNC FROM SOLARIQ PROJECTS
// -----------------------------------------------------------------------------

adminRouter.get('/assets', requireRole(...ALL_VIEW_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>('SELECT * FROM solar_assets ORDER BY updated_at DESC');
    let items = await enrichAssets(rows);

    const search = String(req.query.search || '').trim().toLowerCase();
    const equipmentType = String(req.query.equipmentType || '').trim();
    const manufacturer = String(req.query.manufacturer || '').trim().toLowerCase();
    const model = String(req.query.model || '').trim().toLowerCase();
    const location = String(req.query.location || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const ageCategory = String(req.query.ageCategory || '').trim();
    const warrantyStatus = String(req.query.warrantyStatus || '').trim();
    const maintenanceStatus = String(req.query.maintenanceStatus || '').trim();

    if (search) {
      items = items.filter((a) =>
        [a.assetCode, a.assetName, a.manufacturer, a.modelNumber, a.serialNumber, a.installationLocation]
          .join(' ')
          .toLowerCase()
          .includes(search),
      );
    }
    if (equipmentType) items = items.filter((a) => a.equipmentType === equipmentType);
    if (manufacturer) items = items.filter((a) => a.manufacturer.toLowerCase().includes(manufacturer));
    if (model) items = items.filter((a) => a.modelNumber.toLowerCase().includes(model));
    if (location) items = items.filter((a) => a.installationLocation.toLowerCase().includes(location));
    if (status) items = items.filter((a) => a.status === status);
    if (ageCategory) items = items.filter((a) => a.aging.ageCategory === ageCategory);
    if (warrantyStatus) items = items.filter((a) => a.aging.warrantyStatus === warrantyStatus);
    if (maintenanceStatus) items = items.filter((a) => a.maintenanceSummary.status === maintenanceStatus);

    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const total = items.length;
    const paged = items.slice((page - 1) * limit, page * limit);

    res.json({ assets: paged, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/assets', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const parsed = assetCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid asset payload.' });
      return;
    }

    const db = await getDb();
    const d = parsed.data;
    const id = newId('ast');
    const now = new Date().toISOString();
    const code = d.assetCode?.trim() || `SLQ-AST-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    await db.execute(
      `INSERT INTO solar_assets (
         id, asset_code, owner_user_id, project_id, source_document_id, asset_name, equipment_type,
         manufacturer, model_number, serial_number, rated_capacity_kw, energy_capacity_kwh,
         installation_location, state_key, installation_date, commissioning_date,
         warranty_start_date, warranty_expiry_date, expected_lifespan_years, status, condition_status,
         replacement_cost_inr, specs_json, notes, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)`,
      [
        id,
        code,
        req.user!.id,
        d.projectId || null,
        d.sourceDocumentId || null,
        d.assetName,
        d.equipmentType,
        d.manufacturer,
        d.modelNumber,
        d.serialNumber,
        d.ratedCapacityKw,
        d.energyCapacityKwh,
        d.installationLocation,
        d.stateKey,
        d.installationDate || null,
        d.commissioningDate || null,
        d.warrantyStartDate || null,
        d.warrantyExpiryDate || null,
        d.expectedLifespanYears || null,
        d.status,
        d.conditionStatus,
        d.replacementCostInr,
        JSON.stringify(d.specs || {}),
        d.notes,
        req.user!.email,
        now,
        now,
      ],
    );

    if (d.sourceDocumentId) {
      await db.execute('UPDATE uploaded_documents SET asset_id = $1 WHERE id = $2', [id, d.sourceDocumentId]);
    }

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'create_asset',
      resourceType: 'solar_asset',
      resourceId: id,
      details: { assetCode: code, assetName: d.assetName, equipmentType: d.equipmentType },
      ipAddress: getClientIp(req),
    });

    const rows = await db.query<any>('SELECT * FROM solar_assets WHERE id = $1 LIMIT 1', [id]);
    const [enriched] = await enrichAssets(rows);
    res.status(201).json({ asset: enriched });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/assets/:id', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const existingRows = await db.query<any>('SELECT * FROM solar_assets WHERE id = $1 LIMIT 1', [req.params.id]);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'Solar asset not found.' });
      return;
    }
    const cur = existingRows[0];
    const b = req.body || {};
    const now = new Date().toISOString();

    await db.execute(
      `UPDATE solar_assets SET
         asset_name = $1, equipment_type = $2, manufacturer = $3, model_number = $4, serial_number = $5,
         rated_capacity_kw = $6, energy_capacity_kwh = $7, installation_location = $8, state_key = $9,
         installation_date = $10, commissioning_date = $11, warranty_start_date = $12, warranty_expiry_date = $13,
         expected_lifespan_years = $14, status = $15, condition_status = $16, replacement_cost_inr = $17,
         notes = $18, updated_at = $19
       WHERE id = $20`,
      [
        b.assetName ?? cur.asset_name,
        b.equipmentType ?? cur.equipment_type,
        b.manufacturer ?? cur.manufacturer,
        b.modelNumber ?? cur.model_number,
        b.serialNumber ?? cur.serial_number,
        b.ratedCapacityKw !== undefined ? Number(b.ratedCapacityKw) : cur.rated_capacity_kw,
        b.energyCapacityKwh !== undefined ? Number(b.energyCapacityKwh) : cur.energy_capacity_kwh,
        b.installationLocation ?? cur.installation_location,
        b.stateKey ?? cur.state_key,
        b.installationDate !== undefined ? b.installationDate : cur.installation_date,
        b.commissioningDate !== undefined ? b.commissioningDate : cur.commissioning_date,
        b.warrantyStartDate !== undefined ? b.warrantyStartDate : cur.warranty_start_date,
        b.warrantyExpiryDate !== undefined ? b.warrantyExpiryDate : cur.warranty_expiry_date,
        b.expectedLifespanYears !== undefined ? b.expectedLifespanYears : cur.expected_lifespan_years,
        b.status ?? cur.status,
        b.conditionStatus ?? cur.condition_status,
        b.replacementCostInr !== undefined ? Number(b.replacementCostInr) : cur.replacement_cost_inr,
        b.notes ?? cur.notes,
        now,
        req.params.id,
      ],
    );

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'update_asset',
      resourceType: 'solar_asset',
      resourceId: String(req.params.id),
      details: { updatedFields: Object.keys(b) },
      ipAddress: getClientIp(req),
    });

    const rows = await db.query<any>('SELECT * FROM solar_assets WHERE id = $1 LIMIT 1', [req.params.id]);
    const [enriched] = await enrichAssets(rows);
    res.json({ asset: enriched });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/assets/:id', requireRole(...ADMIN_ONLY_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    await db.execute('DELETE FROM solar_assets WHERE id = $1', [req.params.id]);
    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'delete_asset',
      resourceType: 'solar_asset',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Derives tracked Solar Assets cleanly from existing SolarIQ projects & commercial BOQs
 * without creating duplicates (matches by project_id + asset_code).
 */
adminRouter.post('/assets/sync-from-projects', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const projects = await db.query<any>('SELECT * FROM projects WHERE status = $1', ['completed']);
    const existingAssets = await db.query<{ project_id: string; asset_code: string }>(
      'SELECT project_id, asset_code FROM solar_assets',
    );
    const existingCodes = new Set(existingAssets.map((a) => a.asset_code));

    let createdCount = 0;
    const now = new Date().toISOString();

    for (const p of projects) {
      const plantCode = `SLQ-PRJ-${p.id.slice(-8).toUpperCase()}`;
      if (!existingCodes.has(plantCode)) {
        const assetId = newId('ast');
        await db.execute(
          `INSERT INTO solar_assets (
             id, asset_code, owner_user_id, project_id, asset_name, equipment_type,
             rated_capacity_kw, installation_location, state_key, installation_date, commissioning_date,
             status, condition_status, replacement_cost_inr, notes, created_by, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,'solar_installation',$6,$7,$8,$9,$10,'active','good',$11,$12,$13,$14,$15)`,
          [
            assetId,
            plantCode,
            p.user_id,
            p.id,
            p.title,
            Number(p.system_capacity_kw || 0),
            p.location_label || '',
            p.state_key || '',
            p.created_at.slice(0, 10),
            p.created_at.slice(0, 10),
            Number(p.net_investment_inr || 0),
            `Synced from SolarIQ ${p.module_type} project (${p.id})`,
            req.user!.email,
            now,
            now,
          ],
        );
        existingCodes.add(plantCode);
        createdCount += 1;
      }

      // Sync Commercial BOQ battery/inverter/solar items if present
      if (p.module_type === 'commercial') {
        try {
          const input = JSON.parse(p.input_json || '{}');
          const boqItems = Array.isArray(input.boqItems) ? input.boqItems : [];
          for (let i = 0; i < boqItems.length; i++) {
            const b = boqItems[i];
            const eqType: EquipmentType =
              b.category === 'battery_storage'
                ? 'battery'
                : b.category === 'inverter'
                  ? 'inverter'
                  : b.category === 'solar_pv'
                    ? 'solar_panel'
                    : 'electrical_equipment';
            const subCode = `${plantCode}-EQ${i + 1}`;
            if (existingCodes.has(subCode)) continue;
            await db.execute(
              `INSERT INTO solar_assets (
                 id, asset_code, owner_user_id, project_id, asset_name, equipment_type,
                 rated_capacity_kw, energy_capacity_kwh, installation_location, state_key,
                 installation_date, commissioning_date, status, condition_status, replacement_cost_inr,
                 notes, created_by, created_at, updated_at
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active','good',$13,$14,$15,$16,$17)`,
              [
                newId('ast'),
                subCode,
                p.user_id,
                p.id,
                String(b.itemName || 'BOQ Equipment'),
                eqType,
                Number(b.powerRatingKw || 0) * Number(b.quantity || 1),
                Number(b.energyCapacityKwh || 0) * Number(b.quantity || 1),
                p.location_label || '',
                p.state_key || '',
                p.created_at.slice(0, 10),
                p.created_at.slice(0, 10),
                Number(b.estimatedCostInr || 0),
                `Derived from Commercial BOQ item #${i + 1}`,
                req.user!.email,
                now,
                now,
              ],
            );
            existingCodes.add(subCode);
            createdCount += 1;
          }
        } catch {
          // ignore malformed project input json
        }
      }
    }

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'sync_assets_from_projects',
      resourceType: 'solar_asset',
      details: { projectsScanned: projects.length, createdCount },
      ipAddress: getClientIp(req),
    });

    res.json({ projectsScanned: projects.length, createdCount });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// 4. ASSET AGING RULES & 12 ENGINEERING REPORTS + EXPORTS
// -----------------------------------------------------------------------------

adminRouter.get('/aging/rules', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const rules = await loadAgingRules();
    res.json({ rules });
  } catch (err) {
    next(err);
  }
});

adminRouter.put('/aging/rules/:id', requireRole(...MANAGER_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const b = req.body || {};
    const now = new Date().toISOString();
    const existing = await db.query<any>('SELECT * FROM aging_rules WHERE id = $1 LIMIT 1', [req.params.id]);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Aging rule not found.' });
      return;
    }

    await db.execute(
      `UPDATE aging_rules SET
         expected_lifespan_years = $1, warning_remaining_years = $2, critical_remaining_years = $3,
         maintenance_interval_months = $4, inspection_interval_months = $5, categories_json = $6,
         updated_by = $7, updated_at = $8
       WHERE id = $9`,
      [
        Number(b.expectedLifespanYears ?? existing[0].expected_lifespan_years),
        Number(b.warningRemainingYears ?? existing[0].warning_remaining_years),
        Number(b.criticalRemainingYears ?? existing[0].critical_remaining_years),
        Number(b.maintenanceIntervalMonths ?? existing[0].maintenance_interval_months),
        Number(b.inspectionIntervalMonths ?? existing[0].inspection_interval_months),
        JSON.stringify(b.categories ?? JSON.parse(existing[0].categories_json || '[]')),
        req.user!.email,
        now,
        req.params.id,
      ],
    );

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'update_aging_rule',
      resourceType: 'aging_rule',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });

    const rules = await loadAgingRules();
    res.json({ rules });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/reports/engineering', requireRole(...ALL_VIEW_ROLES), async (req, res, next) => {
  try {
    const reportType = String(req.query.reportType || 'installation_lifecycle');
    const period = String(req.query.period || 'all'); // 'all' | 'monthly' | 'annual'
    const format = String(req.query.format || 'json'); // 'json' | 'csv'

    const fromDate = String(req.query.fromDate || '');
    const toDate = String(req.query.toDate || '');
    const equipmentType = String(req.query.equipmentType || '');
    const manufacturer = String(req.query.manufacturer || '').toLowerCase();
    const model = String(req.query.model || '').toLowerCase();
    const location = String(req.query.location || '').toLowerCase();
    const status = String(req.query.status || '');
    const ageCategory = String(req.query.ageCategory || '');
    const warrantyStatus = String(req.query.warrantyStatus || '');
    const maintenanceStatus = String(req.query.maintenanceStatus || '');

    const db = await getDb();
    const assetRows = await db.query<any>('SELECT * FROM solar_assets ORDER BY updated_at DESC');
    let assets = await enrichAssets(assetRows);

    // Date range filter (period shortcut or custom)
    const now = new Date();
    let effectiveFrom = fromDate;
    if (!effectiveFrom && period === 'monthly') {
      const m = new Date(now);
      m.setDate(m.getDate() - 30);
      effectiveFrom = m.toISOString().slice(0, 10);
    } else if (!effectiveFrom && period === 'annual') {
      const y = new Date(now);
      y.setFullYear(y.getFullYear() - 1);
      effectiveFrom = y.toISOString().slice(0, 10);
    }

    const filterAssetList = (list: typeof assets) =>
      list.filter((a) => {
        if (equipmentType && a.equipmentType !== equipmentType) return false;
        if (manufacturer && !a.manufacturer.toLowerCase().includes(manufacturer)) return false;
        if (model && !a.modelNumber.toLowerCase().includes(model)) return false;
        if (location && !a.installationLocation.toLowerCase().includes(location)) return false;
        if (status && a.status !== status) return false;
        if (ageCategory && a.aging.ageCategory !== ageCategory) return false;
        if (warrantyStatus && a.aging.warrantyStatus !== warrantyStatus) return false;
        if (maintenanceStatus && a.maintenanceSummary.status !== maintenanceStatus) return false;
        const refD = a.commissioningDate || a.installationDate || a.createdAt.slice(0, 10);
        if (effectiveFrom && refD < effectiveFrom) return false;
        if (toDate && refD > toDate) return false;
        return true;
      });

    let rows: Record<string, unknown>[] = [];
    let columns: string[] = [];

    if (
      [
        'solar_panel_aging',
        'inverter_aging',
        'battery_aging',
        'transformer_aging',
        'electrical_equipment_aging',
        'installation_lifecycle',
        'warranty_expiration',
        'replacement_requirements',
        'asset_health_condition',
      ].includes(reportType)
    ) {
      const typeMap: Record<string, string> = {
        solar_panel_aging: 'solar_panel',
        inverter_aging: 'inverter',
        battery_aging: 'battery',
        transformer_aging: 'transformer',
        electrical_equipment_aging: 'electrical_equipment',
      };
      let filtered = filterAssetList(assets);
      if (typeMap[reportType]) {
        filtered = filtered.filter((a) => a.equipmentType === typeMap[reportType]);
      }
      if (reportType === 'warranty_expiration') {
        filtered = filtered.sort((a, b) => (a.aging.warrantyDaysRemaining ?? 99999) - (b.aging.warrantyDaysRemaining ?? 99999));
      }
      if (reportType === 'replacement_requirements') {
        filtered = filtered.filter((a) =>
          ['immediate', 'soon', 'plan', 'incomplete_data'].includes(a.aging.replacementPriority),
        );
      }

      columns = [
        'assetCode',
        'assetName',
        'equipmentType',
        'manufacturer',
        'modelNumber',
        'serialNumber',
        'location',
        'ratedCapacityKw',
        'installationDate',
        'commissioningDate',
        'ageDisplay',
        'ageYears',
        'expectedLifespanYears',
        'remainingUsefulLifeYears',
        'ageCategory',
        'warrantyExpiryDate',
        'warrantyStatus',
        'status',
        'conditionStatus',
        'replacementPriority',
        'replacementRecommendation',
      ];
      rows = filtered.map((a) => ({
        assetCode: a.assetCode,
        assetName: a.assetName,
        equipmentType: a.equipmentType,
        manufacturer: a.manufacturer || 'Unverified',
        modelNumber: a.modelNumber || 'Unverified',
        serialNumber: a.serialNumber || 'Unverified',
        location: a.installationLocation || 'Unverified',
        ratedCapacityKw: a.ratedCapacityKw,
        installationDate: a.installationDate || 'Missing',
        commissioningDate: a.commissioningDate || 'Missing',
        ageDisplay: a.aging.ageDisplay,
        ageYears: a.aging.ageYears ?? 'N/A',
        expectedLifespanYears: a.aging.expectedLifespanYears,
        remainingUsefulLifeYears: a.aging.remainingUsefulLifeYears ?? 'N/A',
        ageCategory: a.aging.ageCategory,
        warrantyExpiryDate: a.warrantyExpiryDate || 'Missing',
        warrantyStatus: a.aging.warrantyStatus,
        status: a.status,
        conditionStatus: a.conditionStatus,
        replacementPriority: a.aging.replacementPriority,
        replacementRecommendation: a.aging.replacementRecommendation,
      }));
    } else if (reportType === 'preventive_maintenance' || reportType === 'corrective_maintenance') {
      const mType = reportType === 'preventive_maintenance' ? 'preventive' : 'corrective';
      const maintRows = await db.query<any>(
        `SELECT m.*, a.asset_code, a.asset_name, a.equipment_type, a.manufacturer, a.installation_location
         FROM maintenance_records m
         JOIN solar_assets a ON a.id = m.asset_id
         WHERE m.maintenance_type = $1
         ORDER BY m.scheduled_date DESC`,
        [mType],
      );
      const filteredM = maintRows.filter((m) => {
        if (equipmentType && m.equipment_type !== equipmentType) return false;
        if (manufacturer && !String(m.manufacturer || '').toLowerCase().includes(manufacturer)) return false;
        if (location && !String(m.installation_location || '').toLowerCase().includes(location)) return false;
        if (status && m.status !== status) return false;
        if (effectiveFrom && m.scheduled_date < effectiveFrom) return false;
        if (toDate && m.scheduled_date > toDate) return false;
        return true;
      });
      columns = [
        'assetCode',
        'assetName',
        'equipmentType',
        'title',
        'scheduledDate',
        'completedDate',
        'status',
        'technicianName',
        'costInr',
        'downtimeHours',
        'description',
      ];
      rows = filteredM.map((m) => ({
        assetCode: m.asset_code,
        assetName: m.asset_name,
        equipmentType: m.equipment_type,
        title: m.title,
        scheduledDate: m.scheduled_date,
        completedDate: m.completed_date || 'Pending',
        status: m.status,
        technicianName: m.technician_name || 'Unassigned',
        costInr: Number(m.cost_inr || 0),
        downtimeHours: Number(m.downtime_hours || 0),
        description: m.description || '',
      }));
    } else {
      // inspection_history
      const inspRows = await db.query<any>(
        `SELECT i.*, a.asset_code, a.asset_name, a.equipment_type, a.manufacturer, a.installation_location
         FROM inspection_records i
         JOIN solar_assets a ON a.id = i.asset_id
         ORDER BY i.scheduled_date DESC`,
      );
      const filteredI = inspRows.filter((i) => {
        if (equipmentType && i.equipment_type !== equipmentType) return false;
        if (manufacturer && !String(i.manufacturer || '').toLowerCase().includes(manufacturer)) return false;
        if (location && !String(i.installation_location || '').toLowerCase().includes(location)) return false;
        if (status && i.status !== status) return false;
        const d = i.inspection_date || i.scheduled_date;
        if (effectiveFrom && d < effectiveFrom) return false;
        if (toDate && d > toDate) return false;
        return true;
      });
      columns = [
        'assetCode',
        'assetName',
        'equipmentType',
        'inspectionType',
        'inspectorName',
        'scheduledDate',
        'inspectionDate',
        'status',
        'overallRating',
        'findings',
        'recommendations',
      ];
      rows = filteredI.map((i) => ({
        assetCode: i.asset_code,
        assetName: i.asset_name,
        equipmentType: i.equipment_type,
        inspectionType: i.inspection_type,
        inspectorName: i.inspector_name || 'Unassigned',
        scheduledDate: i.scheduled_date,
        inspectionDate: i.inspection_date || 'Pending',
        status: i.status,
        overallRating: i.overall_rating,
        findings: i.findings || '',
        recommendations: i.recommendations || '',
      }));
    }

    if (format === 'csv') {
      const csv = buildCsv(columns, rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="solariq_${reportType}_${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(csv);
      return;
    }

    res.json({
      reportType,
      generatedAt: new Date().toISOString(),
      totalRows: rows.length,
      columns,
      rows,
    });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// 5. MAINTENANCE, INSPECTIONS, WARRANTIES
// -----------------------------------------------------------------------------

adminRouter.get('/maintenance', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT m.*, a.asset_code, a.asset_name, a.equipment_type
       FROM maintenance_records m
       JOIN solar_assets a ON a.id = m.asset_id
       ORDER BY m.scheduled_date DESC, m.created_at DESC`,
    );
    res.json({ records: rows });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/maintenance', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const parsed = maintenanceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid maintenance record.' });
      return;
    }
    const db = await getDb();
    const d = parsed.data;
    const id = newId('mnt');
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO maintenance_records (
         id, asset_id, project_id, maintenance_type, title, description, scheduled_date, completed_date,
         status, technician_name, cost_inr, downtime_hours, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        d.assetId,
        d.projectId || null,
        d.maintenanceType,
        d.title,
        d.description,
        d.scheduledDate,
        d.completedDate || null,
        d.status,
        d.technicianName,
        d.costInr,
        d.downtimeHours,
        req.user!.email,
        now,
        now,
      ],
    );

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'create_maintenance',
      resourceType: 'maintenance_record',
      resourceId: id,
      details: { assetId: d.assetId, title: d.title },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/maintenance/:id', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const curRows = await db.query<any>('SELECT * FROM maintenance_records WHERE id = $1 LIMIT 1', [req.params.id]);
    if (curRows.length === 0) {
      res.status(404).json({ error: 'Maintenance record not found.' });
      return;
    }
    const cur = curRows[0];
    const b = req.body || {};
    const now = new Date().toISOString();

    await db.execute(
      `UPDATE maintenance_records SET status = $1, completed_date = $2, technician_name = $3, cost_inr = $4, downtime_hours = $5, description = $6, updated_at = $7 WHERE id = $8`,
      [
        b.status ?? cur.status,
        b.completedDate !== undefined ? b.completedDate : cur.completed_date,
        b.technicianName ?? cur.technician_name,
        b.costInr !== undefined ? Number(b.costInr) : cur.cost_inr,
        b.downtimeHours !== undefined ? Number(b.downtimeHours) : cur.downtime_hours,
        b.description ?? cur.description,
        now,
        req.params.id,
      ],
    );
    await evaluateEngineeringAlerts();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/inspections', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT i.*, a.asset_code, a.asset_name, a.equipment_type
       FROM inspection_records i
       JOIN solar_assets a ON a.id = i.asset_id
       ORDER BY i.scheduled_date DESC, i.created_at DESC`,
    );
    res.json({ records: rows });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/inspections', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const parsed = inspectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inspection record.' });
      return;
    }
    const db = await getDb();
    const d = parsed.data;
    const id = newId('ins');
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO inspection_records (
         id, asset_id, project_id, inspection_type, inspector_name, scheduled_date, inspection_date,
         status, overall_rating, defects_found_json, findings, recommendations, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        d.assetId,
        d.projectId || null,
        d.inspectionType,
        d.inspectorName,
        d.scheduledDate,
        d.inspectionDate || null,
        d.status,
        d.overallRating,
        JSON.stringify(d.defectsFound || []),
        d.findings,
        d.recommendations,
        req.user!.email,
        now,
        now,
      ],
    );

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'create_inspection',
      resourceType: 'inspection_record',
      resourceId: id,
      details: { assetId: d.assetId, inspectionType: d.inspectionType },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/inspections/:id', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const curRows = await db.query<any>('SELECT * FROM inspection_records WHERE id = $1 LIMIT 1', [req.params.id]);
    if (curRows.length === 0) {
      res.status(404).json({ error: 'Inspection record not found.' });
      return;
    }
    const cur = curRows[0];
    const b = req.body || {};
    const now = new Date().toISOString();

    await db.execute(
      `UPDATE inspection_records SET status = $1, inspection_date = $2, overall_rating = $3, defects_found_json = $4, findings = $5, recommendations = $6, updated_at = $7 WHERE id = $8`,
      [
        b.status ?? cur.status,
        b.inspectionDate !== undefined ? b.inspectionDate : cur.inspection_date,
        b.overallRating ?? cur.overall_rating,
        b.defectsFound ? JSON.stringify(b.defectsFound) : cur.defects_found_json,
        b.findings ?? cur.findings,
        b.recommendations ?? cur.recommendations,
        now,
        req.params.id,
      ],
    );
    await evaluateEngineeringAlerts();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/warranties', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const [assetRows, claimRows] = await Promise.all([
      db.query<any>('SELECT * FROM solar_assets ORDER BY warranty_expiry_date ASC'),
      db.query<any>(
        `SELECT w.*, a.asset_code, a.asset_name FROM warranty_claims w
         JOIN solar_assets a ON a.id = w.asset_id ORDER BY w.submitted_at DESC`,
      ),
    ]);
    const assets = await enrichAssets(assetRows);
    res.json({ assets, claims: claimRows });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/warranties/claims', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const parsed = warrantyClaimSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid warranty claim.' });
      return;
    }
    const db = await getDb();
    const d = parsed.data;
    const id = newId('wcl');
    const claimNumber = `WC-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO warranty_claims (id, asset_id, claim_number, manufacturer, issue_description, claim_status, submitted_at, resolution_notes, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, d.assetId, claimNumber, d.manufacturer, d.issueDescription, d.claimStatus, now, d.resolutionNotes, req.user!.email, now, now],
    );
    res.status(201).json({ id, claimNumber });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/warranties/claims/:id', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const b = req.body || {};
    const now = new Date().toISOString();
    await db.execute(
      `UPDATE warranty_claims SET claim_status = $1, resolution_notes = $2, resolved_at = $3, updated_at = $4 WHERE id = $5`,
      [b.claimStatus || 'in_review', b.resolutionNotes || '', b.claimStatus === 'resolved' ? now : null, now, req.params.id],
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// 6. ENGINEERING DOCUMENTS & OCR CONSOLE
// -----------------------------------------------------------------------------

adminRouter.get('/documents', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT d.id, d.user_id, d.project_id, d.asset_id, d.doc_type, d.original_name, d.mime_type, d.size_bytes,
              d.extracted_json, d.raw_text, d.confidence_score, d.ocr_status, d.preprocessed, d.user_verified, d.created_at,
              u.email as uploaded_by_email
       FROM uploaded_documents d
       LEFT JOIN users u ON u.id = d.user_id
       ORDER BY d.created_at DESC LIMIT 200`,
    );
    res.json({
      documents: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        uploadedByEmail: r.uploaded_by_email || '',
        projectId: r.project_id,
        assetId: r.asset_id,
        docType: r.doc_type,
        originalName: r.original_name,
        mimeType: r.mime_type,
        sizeBytes: Number(r.size_bytes || 0),
        confidenceScore: Number(r.confidence_score || 0),
        ocrStatus: r.ocr_status || 'manual_required',
        preprocessed: Boolean(r.preprocessed),
        userVerified: Boolean(r.user_verified),
        fileUrl: `/api/admin/documents/${r.id}/file`,
        extracted: (() => { try { return JSON.parse(r.extracted_json || '{}'); } catch { return {}; } })(),
        rawText: r.raw_text || '',
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/documents/:id/file', requireRole(...ALL_VIEW_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      'SELECT original_name, mime_type, storage_path, file_data_b64 FROM uploaded_documents WHERE id = $1 LIMIT 1',
      [req.params.id],
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const doc = rows[0];
    let buf: Buffer | null = null;
    if (doc.storage_path && fs.existsSync(doc.storage_path)) {
      buf = fs.readFileSync(doc.storage_path);
    } else if (doc.file_data_b64) {
      buf = Buffer.from(doc.file_data_b64, 'base64');
    }
    if (!buf) {
      res.status(404).json({ error: 'Stored binary unavailable.' });
      return;
    }
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${String(doc.original_name || 'doc').replace(/[^\w.\- ]+/g, '_')}"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/documents/ocr', requireRole(...ENGINEER_WRITE_ROLES), uploadMiddleware.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No document or equipment image uploaded.' });
      return;
    }

    const ext = req.file.originalname.slice(req.file.originalname.lastIndexOf('.')).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'].includes(ext)) {
      const buf = fs.readFileSync(req.file.path);
      if (!validateImageMagicBytes(buf, ext)) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        res.status(400).json({ error: 'Invalid image header/encoding.' });
        return;
      }
    }

    const extracted = await parseEngineeringDocument(req.file.path, req.file.mimetype, req.file.originalname);
    const fileDataB64 = req.file.size <= 4 * 1024 * 1024 ? fs.readFileSync(req.file.path).toString('base64') : '';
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
        typeof req.body?.docType === 'string' && req.body.docType ? req.body.docType : 'equipment_document',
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

    await evaluateEngineeringAlerts();
    res.json({
      documentId: docId,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      fileUrl: `/api/admin/documents/${docId}/file`,
      extracted,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/documents/:id/verify', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>('SELECT * FROM uploaded_documents WHERE id = $1 LIMIT 1', [req.params.id]);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const confirmed = req.body?.confirmedData || {};
    await db.execute('UPDATE uploaded_documents SET user_verified = 1, extracted_json = $1 WHERE id = $2', [
      JSON.stringify({ ...confirmed, verified: true, verifiedAt: new Date().toISOString(), verifiedBy: req.user!.email }),
      req.params.id,
    ]);

    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'verify_ocr_document',
      resourceType: 'uploaded_document',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// 7. ALERTS, USERS & RBAC, AUDIT LOGS, SYSTEM SETTINGS, PROJECTS
// -----------------------------------------------------------------------------

adminRouter.get('/alerts', requireRole(...ALL_VIEW_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const includeResolved = req.query.includeResolved === 'true';
    const severity = String(req.query.severity || '');
    const rows = await db.query<any>(
      includeResolved
        ? 'SELECT * FROM engineering_alerts ORDER BY resolved ASC, acknowledged ASC, created_at DESC'
        : 'SELECT * FROM engineering_alerts WHERE resolved = 0 ORDER BY acknowledged ASC, created_at DESC',
    );
    const filtered = severity ? rows.filter((r) => r.severity === severity) : rows;
    res.json({ alerts: filtered });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/alerts/evaluate', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const summary = await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'evaluate_alerts',
      resourceType: 'engineering_alert',
      details: summary,
      ipAddress: getClientIp(req),
    });
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/alerts/:id/acknowledge', requireRole(...ENGINEER_WRITE_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    await db.execute(
      'UPDATE engineering_alerts SET acknowledged = 1, acknowledged_by = $1, acknowledged_at = $2, updated_at = $3 WHERE id = $4',
      [req.user!.email, new Date().toISOString(), new Date().toISOString(), req.params.id],
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/users', requireRole(...ADMIN_ONLY_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      'SELECT id, full_name, email, phone, company, role, category, state_discom, city, is_active, last_login_at, created_at, updated_at FROM users ORDER BY created_at DESC',
    );
    res.json({
      users: rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        email: r.email,
        phone: r.phone,
        company: r.company,
        role: r.role,
        category: r.category,
        stateDiscom: r.state_discom,
        city: r.city,
        isActive: r.is_active === undefined ? true : Boolean(r.is_active),
        lastLoginAt: r.last_login_at || null,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/users', requireRole(...ADMIN_ONLY_ROLES), async (req, res, next) => {
  try {
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().email(),
      password: z.string().min(8).max(128),
      role: z.enum(['super_admin', 'admin', 'engineering_manager', 'engineer', 'viewer', 'user']),
      company: z.string().trim().max(140).optional().default('Virya CleanTech'),
      city: z.string().trim().max(80).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user payload.' });
      return;
    }

    if (parsed.data.role === 'super_admin' && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only an existing Super Admin can create a Super Admin user.' });
      return;
    }

    const db = await getDb();
    const emailNorm = parsed.data.email.toLowerCase();
    const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1 LIMIT 1', [emailNorm]);
    if (existing.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const now = new Date().toISOString();
    const id = newId('usr');
    const hash = await bcrypt.hash(parsed.data.password, 12);

    await db.execute(
      `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
       VALUES ($1,$2,$3,'',$4,$5,'commercial','karnataka-bescom',$6,$7,'{}',1,$8,$9)`,
      [id, parsed.data.fullName, emailNorm, parsed.data.company, parsed.data.role, parsed.data.city, hash, now, now],
    );

    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'create_user',
      resourceType: 'user',
      resourceId: id,
      details: { email: emailNorm, role: parsed.data.role },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:id', requireRole(...ADMIN_ONLY_ROLES), async (req, res, next) => {
  try {
    const db = await getDb();
    const targetRows = await db.query<any>('SELECT * FROM users WHERE id = $1 LIMIT 1', [req.params.id]);
    if (targetRows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const target = targetRows[0];
    const b = req.body || {};

    if (target.role === 'super_admin' && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only a Super Admin can modify another Super Admin.' });
      return;
    }

    if (b.role === 'super_admin' && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only a Super Admin can assign the super_admin role.' });
      return;
    }

    // Prevent demoting or deactivating the last active Super Admin
    if (target.role === 'super_admin' && ((b.role && b.role !== 'super_admin') || b.isActive === false)) {
      const supers = await db.query<{ count: number | string }>(
        "SELECT COUNT(*) as count FROM users WHERE role = 'super_admin' AND is_active = 1",
      );
      if (Number(supers[0]?.count || 0) <= 1) {
        res.status(400).json({ error: 'Cannot demote or deactivate the sole active Super Admin.' });
        return;
      }
    }

    const nextRole = b.role ?? target.role;
    const nextActive = b.isActive !== undefined ? (b.isActive ? 1 : 0) : target.is_active ?? 1;
    await db.execute('UPDATE users SET role = $1, is_active = $2, updated_at = $3 WHERE id = $4', [
      nextRole,
      nextActive,
      new Date().toISOString(),
      req.params.id,
    ]);

    if (nextActive === 0) {
      await db.execute('UPDATE user_sessions SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL', [
        new Date().toISOString(),
        req.params.id,
      ]);
    }

    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'update_user_role',
      resourceType: 'user',
      resourceId: String(req.params.id),
      details: { previousRole: target.role, nextRole, nextActive },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs', requireRole(...ADMIN_ONLY_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const [loginLogs, adminLogs] = await Promise.all([
      db.query<any>('SELECT * FROM login_audit_logs ORDER BY created_at DESC LIMIT 150'),
      db.query<any>('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 150'),
    ]);
    res.json({ loginLogs, adminLogs });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/settings', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>('SELECT * FROM system_settings ORDER BY key');
    res.json({
      settings: rows.map((r) => ({
        key: r.key,
        value: (() => { try { return JSON.parse(r.value_json); } catch { return r.value_json; } })(),
        description: r.description,
        updatedBy: r.updated_by,
        updatedAt: r.updated_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.put('/settings', requireRole(...ADMIN_ONLY_ROLES), async (req, res, next) => {
  try {
    const updates = req.body?.settings;
    if (!Array.isArray(updates)) {
      res.status(400).json({ error: 'settings array required.' });
      return;
    }
    const db = await getDb();
    const now = new Date().toISOString();
    for (const s of updates) {
      if (!s.key) continue;
      await db.execute(
        'UPDATE system_settings SET value_json = $1, updated_by = $2, updated_at = $3 WHERE key = $4',
        [JSON.stringify(s.value), req.user!.email, now, String(s.key)],
      );
    }
    await evaluateEngineeringAlerts();
    await logAdminAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'update_system_settings',
      resourceType: 'system_setting',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/projects', requireRole(...ALL_VIEW_ROLES), async (_req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT p.id, p.module_type, p.title, p.status, p.customer_name, p.location_label, p.state_key,
              p.system_capacity_kw, p.annual_consumption_kwh, p.annual_generation_kwh,
              p.annual_savings_inr, p.net_investment_inr, p.payback_years, p.roi_pct, p.created_at, p.updated_at,
              u.email as owner_email, u.full_name as owner_name
       FROM projects p
       LEFT JOIN users u ON u.id = p.user_id
       ORDER BY p.updated_at DESC LIMIT 200`,
    );
    res.json({ projects: rows });
  } catch (err) {
    next(err);
  }
});
