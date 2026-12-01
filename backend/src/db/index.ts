import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { neon } from '@neondatabase/serverless';
import { config } from '../config.js';
import { SCHEMA_SQL } from './schemaSql.js';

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

let dbInstance: DbAdapter | null = null;
let initPromise: Promise<DbAdapter> | null = null;

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;
  if (!initPromise) {
    initPromise = (async () => {
      const adapter = config.databaseUrl ? createPostgresAdapter() : createSqliteAdapter();
      const statements = SCHEMA_SQL
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      for (const stmt of statements) {
        await adapter.execute(stmt);
      }

      await seedDemoAccount(adapter);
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
    `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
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
