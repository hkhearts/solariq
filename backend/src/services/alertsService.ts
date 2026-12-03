import { getDb, newId } from '../db/index.js';
import {
  computeAssetAging,
  selectAgingRule,
  type AgingRuleConfig,
  type AssetStatus,
  type ConditionStatus,
  type EquipmentType,
} from '../../../shared/assetAgingEngine.js';

interface RawAlertCandidate {
  alertKey: string;
  alertType: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  thresholdRule: string;
}

export async function loadSystemSettingsMap(): Promise<Record<string, any>> {
  const db = await getDb();
  const rows = await db.query<{ key: string; value_json: string }>('SELECT key, value_json FROM system_settings');
  const map: Record<string, any> = {};
  for (const r of rows) {
    try {
      map[r.key] = JSON.parse(r.value_json);
    } catch {
      map[r.key] = r.value_json;
    }
  }
  return map;
}

export async function loadAgingRules(): Promise<AgingRuleConfig[]> {
  const db = await getDb();
  const rows = await db.query<any>('SELECT * FROM aging_rules ORDER BY equipment_type, manufacturer');
  return rows.map((r) => {
    let categories = [];
    try {
      categories = JSON.parse(r.categories_json || '[]');
    } catch {
      categories = [];
    }
    return {
      id: r.id,
      equipmentType: r.equipment_type as EquipmentType,
      manufacturer: r.manufacturer || '',
      expectedLifespanYears: Number(r.expected_lifespan_years || 15),
      warningRemainingYears: Number(r.warning_remaining_years || 3),
      criticalRemainingYears: Number(r.critical_remaining_years || 1),
      maintenanceIntervalMonths: Number(r.maintenance_interval_months || 6),
      inspectionIntervalMonths: Number(r.inspection_interval_months || 12),
      categories,
    };
  });
}

/**
 * Evaluates live DB entities against configured thresholds without raising false alerts
 * when dates are absent; upserts alerts by alert_key and resolves cleared conditions.
 */
export async function evaluateEngineeringAlerts(): Promise<{ createdOrUpdated: number; resolvedCount: number }> {
  const db = await getDb();
  const settings = await loadSystemSettingsMap();
  const rules = await loadAgingRules();

  const warrantyDays = Number(settings.warranty_expiry_warning_days ?? 90);
  const ocrThreshold = Number(settings.ocr_manual_verification_threshold ?? 75);
  const maintGraceDays = Number(settings.maintenance_overdue_grace_days ?? 7);
  const inspGraceDays = Number(settings.inspection_overdue_grace_days ?? 14);
  const now = new Date();
  const nowIso = now.toISOString();

  const candidates: RawAlertCandidate[] = [];

  // 1. Evaluate Solar Assets (Aging, Warranty, Condition, Incomplete Dates)
  const assets = await db.query<any>('SELECT * FROM solar_assets');
  for (const a of assets) {
    if (a.status === 'decommissioned') continue;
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

    if (aging.ageBasis === 'missing') {
      candidates.push({
        alertKey: `asset_missing_dates_${a.id}`,
        alertType: 'incomplete_asset_record',
        severity: 'info',
        title: `Missing installation/commissioning date: ${a.asset_name}`,
        message: `${a.asset_code} (${a.equipment_type}) has no installation or commissioning date. Lifecycle age cannot be verified.`,
        entityType: 'solar_asset',
        entityId: a.id,
        thresholdRule: 'requires installation_date or commissioning_date',
      });
    } else if (aging.remainingUsefulLifeYears !== null && aging.remainingUsefulLifeYears <= 0) {
      candidates.push({
        alertKey: `asset_eol_${a.id}`,
        alertType: 'end_of_life',
        severity: 'critical',
        title: `Exceeded expected lifespan: ${a.asset_name}`,
        message: `${a.asset_code} is ${aging.ageDisplay} old vs ${aging.expectedLifespanYears} yr design lifespan.`,
        entityType: 'solar_asset',
        entityId: a.id,
        thresholdRule: `age >= ${aging.expectedLifespanYears}y`,
      });
    } else if (
      aging.remainingUsefulLifeYears !== null &&
      aging.remainingUsefulLifeYears <= (rule?.criticalRemainingYears ?? 1)
    ) {
      candidates.push({
        alertKey: `asset_eol_approaching_${a.id}`,
        alertType: 'end_of_life_approaching',
        severity: 'warning',
        title: `Approaching end of useful life: ${a.asset_name}`,
        message: `${a.asset_code} has ${aging.remainingUsefulLifeYears} yr(s) remaining useful life.`,
        entityType: 'solar_asset',
        entityId: a.id,
        thresholdRule: `remaining <= ${rule?.criticalRemainingYears ?? 1}y`,
      });
    }

    if (aging.warrantyStatus === 'expired') {
      candidates.push({
        alertKey: `warranty_expired_${a.id}`,
        alertType: 'warranty_expired',
        severity: 'warning',
        title: `Warranty expired: ${a.asset_name}`,
        message: `${a.asset_code} warranty expired on ${a.warranty_expiry_date}.`,
        entityType: 'solar_asset',
        entityId: a.id,
        thresholdRule: 'warranty_expiry_date < today',
      });
    } else if (aging.warrantyStatus === 'expiring_soon') {
      candidates.push({
        alertKey: `warranty_expiring_${a.id}`,
        alertType: 'warranty_expiring_soon',
        severity: 'warning',
        title: `Warranty expires in ${aging.warrantyDaysRemaining}d: ${a.asset_name}`,
        message: `${a.asset_code} warranty expires on ${a.warranty_expiry_date}.`,
        entityType: 'solar_asset',
        entityId: a.id,
        thresholdRule: `within ${warrantyDays} days`,
      });
    }

    if (a.condition_status === 'critical' || a.condition_status === 'poor') {
      candidates.push({
        alertKey: `condition_${a.condition_status}_${a.id}`,
        alertType: 'condition_review',
        severity: a.condition_status === 'critical' ? 'critical' : 'warning',
        title: `Equipment condition ${a.condition_status}: ${a.asset_name}`,
        message: `${a.asset_code} marked as ${a.condition_status} condition and requires engineering review.`,
        entityType: 'solar_asset',
        entityId: a.id,
        thresholdRule: `condition in ('poor','critical')`,
      });
    }
  }

  // 2. Maintenance Overdue
  const maints = await db.query<any>(
    `SELECT m.*, a.asset_name, a.asset_code FROM maintenance_records m
     JOIN solar_assets a ON a.id = m.asset_id
     WHERE m.status IN ('scheduled', 'in_progress', 'overdue')`,
  );
  for (const m of maints) {
    const sched = new Date(m.scheduled_date);
    if (!Number.isNaN(sched.getTime())) {
      const overdueDays = Math.floor((now.getTime() - sched.getTime()) / (1000 * 60 * 60 * 24));
      if (overdueDays > maintGraceDays) {
        candidates.push({
          alertKey: `maint_overdue_${m.id}`,
          alertType: 'maintenance_overdue',
          severity: m.maintenance_type === 'corrective' ? 'critical' : 'warning',
          title: `Maintenance overdue (${overdueDays}d): ${m.title}`,
          message: `Scheduled ${m.scheduled_date} for ${m.asset_code} (${m.asset_name}) is ${overdueDays} days overdue.`,
          entityType: 'maintenance_record',
          entityId: m.id,
          thresholdRule: `grace ${maintGraceDays}d`,
        });
      }
    }
  }

  // 3. Pending Inspections
  const insps = await db.query<any>(
    `SELECT i.*, a.asset_name, a.asset_code FROM inspection_records i
     JOIN solar_assets a ON a.id = i.asset_id
     WHERE i.status IN ('pending', 'in_progress')`,
  );
  for (const i of insps) {
    const sched = new Date(i.scheduled_date);
    if (!Number.isNaN(sched.getTime())) {
      const overdueDays = Math.floor((now.getTime() - sched.getTime()) / (1000 * 60 * 60 * 24));
      if (overdueDays > inspGraceDays) {
        candidates.push({
          alertKey: `insp_pending_${i.id}`,
          alertType: 'inspection_pending',
          severity: 'warning',
          title: `Inspection pending (${overdueDays}d): ${i.inspection_type}`,
          message: `Inspection scheduled ${i.scheduled_date} for ${i.asset_code} (${i.asset_name}) awaits completion.`,
          entityType: 'inspection_record',
          entityId: i.id,
          thresholdRule: `grace ${inspGraceDays}d`,
        });
      }
    }
  }

  // 4. Unverified / Low-confidence OCR Documents
  const docs = await db.query<any>('SELECT * FROM uploaded_documents WHERE user_verified = 0');
  for (const d of docs) {
    const conf = Number(d.confidence_score || 0);
    if (conf < ocrThreshold || d.ocr_status !== 'success') {
      candidates.push({
        alertKey: `ocr_verify_${d.id}`,
        alertType: 'ocr_verification_required',
        severity: d.ocr_status === 'failed' ? 'warning' : 'info',
        title: `OCR manual verification needed: ${d.original_name}`,
        message: `Document confidence ${conf}% (${d.ocr_status}). Review extracted values against original file.`,
        entityType: 'uploaded_document',
        entityId: d.id,
        thresholdRule: `confidence < ${ocrThreshold}% or unverified`,
      });
    }
  }

  const activeKeys = new Set(candidates.map((c) => c.alertKey));

  for (const c of candidates) {
    const existing = await db.query<{ id: string }>(
      'SELECT id FROM engineering_alerts WHERE alert_key = $1 LIMIT 1',
      [c.alertKey],
    );
    if (existing.length > 0) {
      await db.execute(
        `UPDATE engineering_alerts
         SET severity = $1, title = $2, message = $3, threshold_rule = $4, resolved = 0, resolved_at = NULL, updated_at = $5
         WHERE id = $6`,
        [c.severity, c.title, c.message, c.thresholdRule, nowIso, existing[0].id],
      );
    } else {
      await db.execute(
        `INSERT INTO engineering_alerts (id, alert_key, alert_type, severity, title, message, entity_type, entity_id, threshold_rule, acknowledged, resolved, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,$10,$11)`,
        [
          newId('alt'),
          c.alertKey,
          c.alertType,
          c.severity,
          c.title,
          c.message,
          c.entityType,
          c.entityId,
          c.thresholdRule,
          nowIso,
          nowIso,
        ],
      );
    }
  }

  // Auto-resolve previously active alerts whose underlying issue is now fixed
  const openAlerts = await db.query<{ id: string; alert_key: string }>(
    'SELECT id, alert_key FROM engineering_alerts WHERE resolved = 0',
  );
  let resolvedCount = 0;
  for (const a of openAlerts) {
    if (!activeKeys.has(a.alert_key)) {
      await db.execute('UPDATE engineering_alerts SET resolved = 1, resolved_at = $1, updated_at = $2 WHERE id = $3', [
        nowIso,
        nowIso,
        a.id,
      ]);
      resolvedCount += 1;
    }
  }

  return { createdOrUpdated: candidates.length, resolvedCount };
}
