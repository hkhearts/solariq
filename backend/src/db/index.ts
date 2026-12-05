import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { neon } from '@neondatabase/serverless';
import pg from 'pg';
import { config } from '../config.js';
import { SCHEMA_SQL } from './schemaSql.js';
import { seed50AssetsAndProjects } from './seed50DemoData.js';

const require = createRequire(import.meta.url);

export interface DbAdapter {
  driver: 'sqlite' | 'postgres';
  query<T = Record<string, unknown>>(sqlText: string, params?: unknown[]): Promise<T[]>;
  execute(sqlText: string, params?: unknown[]): Promise<void>;
}

/** Converts `$1, $2` Postgres placeholders to `?` for SQLite when needed. */
function toSqlitePlaceholders(sqlText: string): string {
  return sqlText.replace(/\$(\d+)/g, '?');
}

function createSqliteAdapter(): DbAdapter {
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  fs.mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
  const db = new DatabaseSync(config.sqlitePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  return {
    driver: 'sqlite',
    async query<T = Record<string, unknown>>(sqlText: string, params: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(toSqlitePlaceholders(sqlText));
      const rows = stmt.all(...(params as (string | number | null | Uint8Array)[])) as T[];
      return rows;
    },
    async execute(sqlText: string, params: unknown[] = []): Promise<void> {
      if (params.length === 0 && sqlText.includes(';')) {
        db.exec(sqlText);
        return;
      }
      const stmt = db.prepare(toSqlitePlaceholders(sqlText));
      stmt.run(...(params as (string | number | null | Uint8Array)[]));
    },
  };
}

function createPostgresAdapter(): DbAdapter {
  // Use @neondatabase/serverless for Neon HTTP endpoints and pg Pool for Supabase / standard PostgreSQL
  const isNeonHost = config.databaseUrl.includes('neon.tech');
  if (isNeonHost) {
    const sql = neon(config.databaseUrl);
    return {
      driver: 'postgres',
      async query<T = Record<string, unknown>>(sqlText: string, params: unknown[] = []): Promise<T[]> {
        const rows = (await (sql as unknown as { query: (q: string, p: unknown[]) => Promise<T[]> }).query(
          sqlText,
          params,
        )) as T[];
        return rows;
      },
      async execute(sqlText: string, params: unknown[] = []): Promise<void> {
        await (sql as unknown as { query: (q: string, p: unknown[]) => Promise<unknown> }).query(sqlText, params);
      },
    };
  }

  const isLocal = config.databaseUrl.includes('localhost') || config.databaseUrl.includes('127.0.0.1');
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 5,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });

  return {
    driver: 'postgres',
    async query<T = Record<string, unknown>>(sqlText: string, params: unknown[] = []): Promise<T[]> {
      const res = await pool.query(sqlText, params);
      return res.rows as T[];
    },
    async execute(sqlText: string, params: unknown[] = []): Promise<void> {
      await pool.query(sqlText, params);
    },
  };
}

async function ensureColumn(
  adapter: DbAdapter,
  table: string,
  column: string,
  definitionSql: string,
): Promise<void> {
  if (adapter.driver === 'sqlite') {
    const cols = await adapter.query<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!cols.some((c) => c.name === column)) {
      await adapter.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definitionSql}`);
    }
    return;
  }

  await adapter.execute(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definitionSql}`);
}

let dbInstance: DbAdapter | null = null;
let initPromise: Promise<DbAdapter> | null = null;

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;
  if (!initPromise) {
    initPromise = (async () => {
      const adapter = config.databaseUrl ? createPostgresAdapter() : createSqliteAdapter();
      // Strip SQL line comments before splitting statements so comment lines don't become empty/broken chunks
      const cleanedSql = SCHEMA_SQL
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n');
      const statements = cleanedSql
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      for (const stmt of statements) {
        await adapter.execute(stmt);
      }

      // Safe additive column migrations for pre-existing local/prod databases
      await ensureColumn(adapter, 'users', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
      await ensureColumn(adapter, 'users', 'last_login_at', 'TEXT');
      await ensureColumn(adapter, 'chat_conversations', 'context_json', "TEXT NOT NULL DEFAULT '{}'");
      await ensureColumn(adapter, 'chat_conversations', 'status', "TEXT NOT NULL DEFAULT 'active'");
      await ensureColumn(adapter, 'chat_messages', 'intent', "TEXT NOT NULL DEFAULT ''");
      await ensureColumn(adapter, 'user_sessions', 'session_identifier', "TEXT DEFAULT ''");
      await ensureColumn(adapter, 'user_sessions', 'status', "TEXT NOT NULL DEFAULT 'active'");
      await ensureColumn(adapter, 'user_sessions', 'last_active_at', 'TEXT');
      await ensureColumn(adapter, 'uploaded_documents', 'asset_id', 'TEXT');
      await ensureColumn(adapter, 'uploaded_documents', 'file_data_b64', "TEXT DEFAULT ''");
      await ensureColumn(adapter, 'uploaded_documents', 'confidence_score', 'REAL DEFAULT 0');
      await ensureColumn(adapter, 'uploaded_documents', 'ocr_status', "TEXT NOT NULL DEFAULT 'manual_required'");
      await ensureColumn(adapter, 'uploaded_documents', 'preprocessed', 'INTEGER NOT NULL DEFAULT 0');

      await seedDemoAccount(adapter);
      await seedConfiguredSuperAdmin(adapter);
      await seedDefaultAgingRules(adapter);
      await seedDefaultSystemSettings(adapter);
      await seedDemoSuperAdminUsersAndPortfolio(adapter);
      await seed50AssetsAndProjects(adapter);

      dbInstance = adapter;
      return adapter;
    })();
  }
  return initPromise;
}

async function seedDemoAccount(db: DbAdapter): Promise<void> {
  const demoEmail = 'demo@solariq.viryacleantech.com';
  const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1 LIMIT 1', [
    demoEmail,
  ]);
  if (existing.length > 0) return;

  const now = new Date().toISOString();
  const passwordHash = await bcrypt.hash('SolarIQ2026!', 10);
  await db.execute(
    `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $13)`,
    [
      'usr_demo_solariq',
      'Ramesh Kumar (Virya Demo)',
      demoEmail,
      '+91 98860 12345',
      'Virya CleanTech Evaluation',
      'user',
      'residential',
      'karnataka-bescom',
      'Bengaluru',
      passwordHash,
      JSON.stringify({ areaUnit: 'sqft', currency: 'INR', defaultProjectionYears: 20 }),
      now,
      now,
    ],
  );
}

/**
 * Seeds or updates a Super Admin ONLY when SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD
 * are explicitly supplied via backend environment variables (never hardcoded).
 */
async function seedConfiguredSuperAdmin(db: DbAdapter): Promise<void> {
  const email = config.superAdminEmail.trim().toLowerCase();
  const password = config.superAdminPassword;
  if (!email || !password || password.length < 8) return;

  const existing = await db.query<{ id: string; role: string }>(
    'SELECT id, role FROM users WHERE email = $1 LIMIT 1',
    [email],
  );
  const now = new Date().toISOString();
  if (existing.length > 0) {
    if (existing[0].role !== 'super_admin') {
      await db.execute('UPDATE users SET role = $1, is_active = 1, updated_at = $2 WHERE id = $3', [
        'super_admin',
        now,
        existing[0].id,
      ]);
    }
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await db.execute(
    `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
     VALUES ($1, $2, $3, '', 'Virya CleanTech Operations', 'super_admin', 'commercial', 'karnataka-bescom', 'Bengaluru', $4, $5, 1, $6, $7)`,
    [
      newId('usr'),
      config.superAdminName,
      email,
      passwordHash,
      JSON.stringify({ areaUnit: 'sqm', currency: 'INR', defaultProjectionYears: 25 }),
      now,
      now,
    ],
  );
}

async function seedDefaultAgingRules(db: DbAdapter): Promise<void> {
  const existing = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM aging_rules');
  if (Number(existing[0]?.count || 0) > 0) return;

  const now = new Date().toISOString();
  const defaults = [
    {
      id: 'rule_solar_panel',
      equipmentType: 'solar_panel',
      expectedLifespanYears: 25,
      warningRemainingYears: 5,
      criticalRemainingYears: 2,
      maintenanceIntervalMonths: 6,
      inspectionIntervalMonths: 12,
      categories: [
        { minYears: 0, maxYears: 2, label: 'New', severity: 'healthy', action: 'Baseline flash-test & EL tracking' },
        { minYears: 2, maxYears: 5, label: 'Early Lifecycle', severity: 'healthy', action: 'Standard semi-annual visual & thermal check' },
        { minYears: 5, maxYears: 12, label: 'Mid Lifecycle', severity: 'monitor', action: 'Annual IV-curve & string insulation check' },
        { minYears: 12, maxYears: 20, label: 'Advanced Lifecycle', severity: 'warning', action: 'Degradation audit & PID screening' },
        { minYears: 20, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Evaluate module repowering / replacement' },
      ],
    },
    {
      id: 'rule_inverter',
      equipmentType: 'inverter',
      expectedLifespanYears: 10,
      warningRemainingYears: 2.5,
      criticalRemainingYears: 1,
      maintenanceIntervalMonths: 6,
      inspectionIntervalMonths: 6,
      categories: [
        { minYears: 0, maxYears: 2, label: 'New', severity: 'healthy', action: 'Firmware & MPPT log audit' },
        { minYears: 2, maxYears: 5, label: 'Early Lifecycle', severity: 'healthy', action: 'Cooling fan & SPD preventive check' },
        { minYears: 5, maxYears: 8, label: 'Mid Lifecycle', severity: 'monitor', action: 'DC capacitor & thermal contact inspection' },
        { minYears: 8, maxYears: 10, label: 'Advanced Lifecycle', severity: 'warning', action: 'Budget inverter overhaul / spare procurement' },
        { minYears: 10, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Schedule inverter replacement' },
      ],
    },
    {
      id: 'rule_battery',
      equipmentType: 'battery',
      expectedLifespanYears: 8,
      warningRemainingYears: 2,
      criticalRemainingYears: 0.75,
      maintenanceIntervalMonths: 3,
      inspectionIntervalMonths: 6,
      categories: [
        { minYears: 0, maxYears: 1.5, label: 'New', severity: 'healthy', action: 'SoH & cell balancing check' },
        { minYears: 1.5, maxYears: 3.5, label: 'Early Lifecycle', severity: 'healthy', action: 'Quarterly BMS & thermal audit' },
        { minYears: 3.5, maxYears: 6, label: 'Mid Lifecycle', severity: 'monitor', action: 'Capacity fade test (<80% SoH check)' },
        { minYears: 6, maxYears: 8, label: 'Advanced Lifecycle', severity: 'warning', action: 'Plan BESS cell module swap' },
        { minYears: 8, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Replace battery bank / BMS overhaul' },
      ],
    },
    {
      id: 'rule_transformer',
      equipmentType: 'transformer',
      expectedLifespanYears: 25,
      warningRemainingYears: 5,
      criticalRemainingYears: 2,
      maintenanceIntervalMonths: 6,
      inspectionIntervalMonths: 12,
      categories: [
        { minYears: 0, maxYears: 3, label: 'New', severity: 'healthy', action: 'Annual oil BDV / IR baseline' },
        { minYears: 3, maxYears: 8, label: 'Early Lifecycle', severity: 'healthy', action: 'Routine bushing, silica gel & oil check' },
        { minYears: 8, maxYears: 15, label: 'Mid Lifecycle', severity: 'monitor', action: 'Dissolved gas analysis (DGA)' },
        { minYears: 15, maxYears: 22, label: 'Advanced Lifecycle', severity: 'warning', action: 'Winding resistance & tap changer overhaul' },
        { minYears: 22, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Major transformer refurbishment / replacement' },
      ],
    },
    {
      id: 'rule_electrical_equipment',
      equipmentType: 'electrical_equipment',
      expectedLifespanYears: 15,
      warningRemainingYears: 3,
      criticalRemainingYears: 1,
      maintenanceIntervalMonths: 6,
      inspectionIntervalMonths: 12,
      categories: [
        { minYears: 0, maxYears: 2, label: 'New', severity: 'healthy', action: 'Torque & earthing resistance check' },
        { minYears: 2, maxYears: 5, label: 'Early Lifecycle', severity: 'healthy', action: 'Thermography & breaker trip test' },
        { minYears: 5, maxYears: 10, label: 'Mid Lifecycle', severity: 'monitor', action: 'Switchgear & SPD replacement check' },
        { minYears: 10, maxYears: 15, label: 'Advanced Lifecycle', severity: 'warning', action: 'Busbar & cable insulation audit' },
        { minYears: 15, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Replace legacy switchgear / BOS' },
      ],
    },
    {
      id: 'rule_solar_installation',
      equipmentType: 'solar_installation',
      expectedLifespanYears: 25,
      warningRemainingYears: 5,
      criticalRemainingYears: 2,
      maintenanceIntervalMonths: 6,
      inspectionIntervalMonths: 12,
      categories: [
        { minYears: 0, maxYears: 2, label: 'New', severity: 'healthy', action: 'Performance Ratio (PR) warranty verification' },
        { minYears: 2, maxYears: 5, label: 'Early Lifecycle', severity: 'healthy', action: 'Routine structural & PR tracking' },
        { minYears: 5, maxYears: 10, label: 'Mid Lifecycle', severity: 'monitor', action: 'Mid-life plant audit & inverter readiness' },
        { minYears: 10, maxYears: 15, label: 'Advanced Lifecycle', severity: 'warning', action: 'Inverter repowering & string health audit' },
        { minYears: 15, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Plant repowering / decommissioning review' },
      ],
    },
  ];

  for (const r of defaults) {
    await db.execute(
      `INSERT INTO aging_rules (id, equipment_type, manufacturer, expected_lifespan_years, warning_remaining_years, critical_remaining_years, maintenance_interval_months, inspection_interval_months, categories_json, updated_by, updated_at)
       VALUES ($1,$2,'',$3,$4,$5,$6,$7,$8,'system',$9)`,
      [
        r.id,
        r.equipmentType,
        r.expectedLifespanYears,
        r.warningRemainingYears,
        r.criticalRemainingYears,
        r.maintenanceIntervalMonths,
        r.inspectionIntervalMonths,
        JSON.stringify(r.categories),
        now,
      ],
    );
  }
}

async function seedDefaultSystemSettings(db: DbAdapter): Promise<void> {
  const existing = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM system_settings');
  if (Number(existing[0]?.count || 0) > 0) return;

  const now = new Date().toISOString();
  const settings = [
    {
      key: 'warranty_expiry_warning_days',
      value: 90,
      description: 'Generate warning alert when an asset warranty expires within this many days',
    },
    {
      key: 'ocr_manual_verification_threshold',
      value: 75,
      description: 'Minimum OCR confidence percentage before requiring explicit human verification',
    },
    {
      key: 'maintenance_overdue_grace_days',
      value: 7,
      description: 'Days past scheduled maintenance date before flagging overdue alert',
    },
    {
      key: 'inspection_overdue_grace_days',
      value: 14,
      description: 'Days past scheduled inspection date before raising pending inspection alert',
    },
  ];

  for (const s of settings) {
    await db.execute(
      `INSERT INTO system_settings (key, value_json, description, updated_by, updated_at) VALUES ($1,$2,$3,'system',$4)`,
      [s.key, JSON.stringify(s.value), s.description, now],
    );
  }
}

async function seedDemoSuperAdminUsersAndPortfolio(db: DbAdapter): Promise<void> {
  const now = new Date().toISOString();

  // 1. Ensure demo Super Admin & engineering staff accounts exist
  const staffAccounts = [
    {
      id: 'usr_demo_superadmin',
      fullName: 'Virya Super Admin (Demo)',
      email: 'superadmin@solariq.viryacleantech.com',
      pass: 'AdminSolarIQ2026!',
      role: 'super_admin',
      company: 'Virya CleanTech HQ',
      city: 'Bengaluru',
    },
    {
      id: 'usr_demo_manager',
      fullName: 'Ananya Rao (Eng. Manager)',
      email: 'manager@solariq.viryacleantech.com',
      pass: 'ManagerSolarIQ2026!',
      role: 'engineering_manager',
      company: 'Virya CleanTech Operations',
      city: 'Pune',
    },
    {
      id: 'usr_demo_engineer',
      fullName: 'Vikram Nair (Field Engineer)',
      email: 'engineer@solariq.viryacleantech.com',
      pass: 'EngineerSolarIQ2026!',
      role: 'engineer',
      company: 'Virya CleanTech Field Ops',
      city: 'Hyderabad',
    },
  ];

  for (const acc of staffAccounts) {
    const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1 LIMIT 1', [acc.email]);
    if (existing.length === 0) {
      const hash = await bcrypt.hash(acc.pass, 10);
      await db.execute(
        `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
         VALUES ($1,$2,$3,'+91 80 4123 9000',$4,$5,'commercial','karnataka-bescom',$6,$7,$8,1,$9,$10)`,
        [
          acc.id,
          acc.fullName,
          acc.email,
          acc.company,
          acc.role,
          acc.city,
          hash,
          JSON.stringify({ areaUnit: 'sqm', currency: 'INR', defaultProjectionYears: 25 }),
          now,
          now,
        ],
      );
    }
  }

  // 2. Populate baseline solar assets, aging, maintenance, inspections, warranties & alerts ONLY if empty
  const existingAssets = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM solar_assets');
  if (Number(existingAssets[0]?.count || 0) === 0) {
    const assets = [
    {
      id: 'ast_demo_001',
      code: 'SLQ-BLR-001',
      name: 'Bengaluru Tech Park Rooftop Array',
      type: 'solar_panel',
      mfg: 'Tata Power Solar',
      model: 'TP440M Mono-PERC',
      serial: 'TPS-2019-88412',
      kw: 50,
      kwh: 0,
      loc: 'Whitefield, Bengaluru',
      state: 'karnataka-bescom',
      inst: '2019-06-01',
      comm: '2019-06-15',
      wStart: '2019-06-15',
      wExp: '2044-06-15',
      status: 'active',
      cond: 'good',
      cost: 2150000,
    },
    {
      id: 'ast_demo_002',
      code: 'SLQ-PUN-002',
      name: 'Pune Chakan Central String Inverter #1',
      type: 'inverter',
      mfg: 'Sungrow',
      model: 'SG50CX-P2',
      serial: 'SG-2016-19044',
      kw: 50,
      kwh: 0,
      loc: 'Chakan MIDC, Pune',
      state: 'maharashtra-msedcl',
      inst: '2016-03-28',
      comm: '2016-04-10',
      wStart: '2016-04-10',
      wExp: '2021-04-10',
      status: 'maintenance',
      cond: 'poor',
      cost: 340000,
    },
    {
      id: 'ast_demo_003',
      code: 'SLQ-AHM-003',
      name: 'Sanand Industrial TOPCon Shed Array',
      type: 'solar_panel',
      mfg: 'Waaree Energies',
      model: 'WSMD-545 TOPCon',
      serial: 'WRE-2023-44210',
      kw: 120,
      kwh: 0,
      loc: 'Sanand GIDC, Ahmedabad',
      state: 'gujarat-ugvcl',
      inst: '2023-03-10',
      comm: '2023-03-20',
      wStart: '2023-03-20',
      wExp: '2048-03-20',
      status: 'active',
      cond: 'excellent',
      cost: 4920000,
    },
    {
      id: 'ast_demo_004',
      code: 'SLQ-HYD-004',
      name: 'HITEC City Peak-Shaving BESS Bank',
      type: 'battery',
      mfg: 'Luminous / BYD LFP',
      model: 'LFP-100KWH-HV',
      serial: 'BYD-2020-77105',
      kw: 25,
      kwh: 100,
      loc: 'Madhapur, Hyderabad',
      state: 'telangana-tsspdcl',
      inst: '2020-01-04',
      comm: '2020-01-12',
      wStart: '2020-01-12',
      wExp: '2027-01-15',
      status: 'active',
      cond: 'fair',
      cost: 1750000,
    },
    {
      id: 'ast_demo_005',
      code: 'SLQ-CHN-005',
      name: 'Sriperumbudur HT Bi-Directional Net Meter',
      type: 'meter',
      mfg: 'ABB',
      model: 'A44 3P4W',
      serial: 'ABB-2014-05192',
      kw: 75,
      kwh: 0,
      loc: 'Sriperumbudur, Chennai',
      state: 'tamilnadu-tangedco',
      inst: '2014-07-25',
      comm: '2014-08-05',
      wStart: '2014-08-05',
      wExp: '2019-08-05',
      status: 'active',
      cond: 'poor',
      cost: 68000,
    },
    {
      id: 'ast_demo_006',
      code: 'SLQ-DEL-006',
      name: 'Okhla Phase-III Galvanized MMS Structure',
      type: 'mounting_structure',
      mfg: 'Pennar Industries',
      model: 'HDG-15DEG-PEB',
      serial: 'PNR-2021-60318',
      kw: 100,
      kwh: 0,
      loc: 'Okhla Phase III, New Delhi',
      state: 'delhi-brpl',
      inst: '2021-10-20',
      comm: '2021-11-01',
      wStart: '2021-11-01',
      wExp: '2036-11-01',
      status: 'active',
      cond: 'good',
      cost: 620000,
    },
  ];

  for (const a of assets) {
    await db.execute(
      `INSERT INTO solar_assets (
         id, asset_code, owner_user_id, asset_name, equipment_type, manufacturer, model_number, serial_number,
         rated_capacity_kw, energy_capacity_kwh, installation_location, state_key, installation_date,
         commissioning_date, warranty_start_date, warranty_expiry_date, status, condition_status,
         replacement_cost_inr, specs_json, notes, created_by, created_at, updated_at
       ) VALUES ($1,$2,'usr_demo_solariq',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'{}','Seeded enterprise baseline asset','system',$19,$20)`,
      [
        a.id, a.code, a.name, a.type, a.mfg, a.model, a.serial,
        a.kw, a.kwh, a.loc, a.state, a.inst, a.comm, a.wStart, a.wExp,
        a.status, a.cond, a.cost, now, now,
      ],
    );
  }

  const maints = [
    ['mnt_demo_001', 'ast_demo_002', 'corrective', 'IGBT Thermal Derating & Cooling Fan Overhaul', 'Replace degraded DC bus fan bank and inspect SPD module', '2026-11-20', null, 'Vikram Nair', 18500, 'overdue'],
    ['mnt_demo_002', 'ast_demo_001', 'preventive', 'Semi-Annual Array Cleaning & IV Curve Check', 'Module wash and thermal hotspot scan', '2026-10-15', '2026-10-16', 'Vikram Nair', 9200, 'completed'],
    ['mnt_demo_003', 'ast_demo_004', 'preventive', 'BESS Cell Balancing & BMS Firmware Audit', 'Quarterly SoH calibration and thermal check', '2026-12-20', null, 'Ananya Rao', 14000, 'scheduled'],
  ];
  for (const m of maints) {
    await db.execute(
      `INSERT INTO maintenance_records (id, asset_id, maintenance_type, title, description, scheduled_date, completed_date, technician_name, cost_inr, status, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'system',$11,$12)`,
      [...m, now, now],
    );
  }

  const inspections = [
    ['insp_demo_001', 'ast_demo_002', 'thermal', 'Vikram Nair', '2026-11-18', '2026-11-18', 'major_defects', 'Inverter heatsink reaching 78C under 85% load; warranty expired', 'Schedule inverter replacement or full fan/capacitor overhaul', 'completed'],
    ['insp_demo_002', 'ast_demo_005', 'commissioning_audit', 'Ananya Rao', '2026-12-12', null, 'good', 'Scheduled 12-year accuracy calibration check', 'Verify CT burden and net metering pulse log', 'pending'],
    ['insp_demo_003', 'ast_demo_003', 'routine', 'Vikram Nair', '2026-10-28', '2026-10-28', 'excellent', 'Zero micro-cracks or PID signatures; PR 82.4%', 'Continue semi-annual preventive cleaning', 'completed'],
  ];
  for (const ins of inspections) {
    await db.execute(
      `INSERT INTO inspection_records (id, asset_id, inspection_type, inspector_name, scheduled_date, inspection_date, overall_rating, findings, recommendations, status, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'system',$11,$12)`,
      [...ins, now, now],
    );
  }
  }

  const hasDemoAsset = await db.query<{ id: string }>("SELECT id FROM solar_assets WHERE id = 'ast_demo_004' LIMIT 1");
  if (hasDemoAsset.length > 0) {
    const existingClaims = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM warranty_claims');
    if (Number(existingClaims[0]?.count || 0) === 0) {
      await db.execute(
        `INSERT INTO warranty_claims (id, asset_id, claim_number, manufacturer, issue_description, claim_status, submitted_at, resolution_notes, created_by, created_at, updated_at)
         VALUES ('wcl_demo_001','ast_demo_004','WC-2026-409','Luminous / BYD LFP','Module #3 cell voltage imbalance > 65mV under discharge','submitted','2026-11-14','OEM RMA ticket opened prior to 2027-01-15 warranty expiry','system',$1,$2)`,
        [now, now],
      );
    }

    const existingAlerts = await db.query<{ count: number | string }>('SELECT COUNT(*) as count FROM engineering_alerts');
    if (Number(existingAlerts[0]?.count || 0) === 0) {
      const alerts = [
        ['alt_demo_001', 'demo_eol_ast_demo_002', 'end_of_life', 'critical', 'Inverter End-of-Life & Expired Warranty: Pune Chakan SG50CX', 'Asset exceeded 10-year expected lifespan (10.6 yrs) with major thermal defects and expired warranty.', 'solar_asset', 'ast_demo_002', 'expected_lifespan_years >= 10'],
        ['alt_demo_002', 'demo_eol_ast_demo_005', 'end_of_life', 'critical', 'Net Meter Replacement Due: Sriperumbudur ABB A44', 'Meter age (12.3 yrs) exceeds 10-year lifecycle threshold. Schedule replacement.', 'solar_asset', 'ast_demo_005', 'expected_lifespan_years >= 10'],
        ['alt_demo_003', 'demo_war_ast_demo_004', 'warranty_expiring', 'warning', 'Warranty Expiring Soon: HITEC City 100kWh BESS', 'Manufacturer warranty expires 2027-01-15 (within 45 days). Complete RMA claim WC-2026-409.', 'solar_asset', 'ast_demo_004', 'warranty_expiry_warning_days <= 90'],
      ];
      for (const al of alerts) {
        await db.execute(
          `INSERT INTO engineering_alerts (id, alert_key, alert_type, severity, title, message, entity_type, entity_id, threshold_rule, acknowledged, resolved, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,$10,$11)`,
          [...al, now, now],
        );
      }
    }
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export async function logActivity(
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
): Promise<void> {
  try {
    const db = await getDb();
    await db.execute(
      `INSERT INTO activity_logs (id, user_id, action, entity_type, entity_id, summary, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [newId('act'), userId, action, entityType, entityId, summary, new Date().toISOString()],
    );
  } catch {
    // Non-fatal activity log failure
  }
}

export async function logAdminAudit(params: {
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<void> {
  try {
    const db = await getDb();
    await db.execute(
      `INSERT INTO admin_audit_logs (id, actor_user_id, actor_email, actor_role, action, resource_type, resource_id, details_json, ip_address, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        newId('aud'),
        params.actorUserId,
        params.actorEmail,
        params.actorRole,
        params.action,
        params.resourceType,
        params.resourceId || '',
        JSON.stringify(params.details || {}),
        params.ipAddress || '',
        new Date().toISOString(),
      ],
    );
  } catch {
    // Non-fatal audit failure
  }
}
