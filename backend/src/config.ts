import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(rootDir, '.env') });
dotenv.config({ path: path.join(rootDir, '.env.local') });

const isVercel = Boolean(process.env.VERCEL);

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production' || isVercel,
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  adminFrontendUrl: process.env.ADMIN_FRONTEND_URL || 'http://localhost:5174',
  sessionSecret:
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
      ? process.env.SESSION_SECRET
      : 'solariq-local-dev-secret-key-please-override-in-production-32bytes',
  sessionCookieName: 'solariq_session',
  adminSessionCookieName: 'solariq_admin_session',
  sessionTtlSeconds: 7 * 24 * 60 * 60, // 7 days
  adminSessionTtlSeconds: 12 * 60 * 60, // 12 hours for privileged sessions
  superAdminEmail: process.env.SUPER_ADMIN_EMAIL || '',
  superAdminPassword: process.env.SUPER_ADMIN_PASSWORD || '',
  superAdminName: process.env.SUPER_ADMIN_NAME || 'Virya Super Administrator',
  databaseUrl: process.env.DATABASE_URL || '',
  supabase: {
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  },
  redis: {
    url: process.env.REDIS_URL || '',
    upstashRestUrl: process.env.UPSTASH_REDIS_REST_URL || '',
    upstashRestToken: process.env.UPSTASH_REDIS_REST_TOKEN || '',
    ttlSeconds: Math.max(60, Number(process.env.REDIS_TTL_SECONDS || 3600)),
  },
  sqlitePath: process.env.SQLITE_PATH
    ? path.resolve(rootDir, process.env.SQLITE_PATH)
    : isVercel
      ? path.join(os.tmpdir(), 'solariq.db')
      : path.join(rootDir, 'backend', 'data', 'solariq.db'),
  uploadDir: isVercel ? path.join(os.tmpdir(), 'solariq-uploads') : path.join(rootDir, 'backend', 'uploads'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024,
  ai: {
    provider: (process.env.AI_PROVIDER || 'none').toLowerCase() as 'openai' | 'gemini' | 'none',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  },
  geo: {
    userAgent:
      process.env.GEOCODER_USER_AGENT ||
      'Solariq-ViryaTech-SolarIntelligence/1.0 (connect@viryacleantech.com)',
    overpassUrl: process.env.OVERPASS_API_URL || 'https://overpass-api.de/api/interpreter',
  },
  integrations: {
    googleClientEmail: process.env.GOOGLE_CLIENT_EMAIL || '',
    googlePrivateKey: (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    sheetsSpreadsheetId: process.env.SHEETS_SPREADSHEET_ID || '',
    sheetsTab: process.env.SHEETS_TAB || 'Solariq_Projects',
    airtableApiKey: process.env.AIRTABLE_API_KEY || '',
    airtableBaseId: process.env.AIRTABLE_BASE_ID || '',
    airtableTableName: process.env.AIRTABLE_TABLE_NAME || 'Solariq Projects',
    jiraBaseUrl: process.env.JIRA_BASE_URL || '',
    jiraEmail: process.env.JIRA_EMAIL || '',
    jiraApiToken: process.env.JIRA_API_TOKEN || '',
    jiraProjectKey: process.env.JIRA_PROJECT_KEY || 'VCT',
  },
};
