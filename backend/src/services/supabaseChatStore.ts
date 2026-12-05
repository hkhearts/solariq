import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import type { ChatHistoryTurn, ChatIntent, ConversationContext } from '../types/chat.js';

let adminClient: SupabaseClient | null = null;
let authClient: SupabaseClient | null = null;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSupabaseConfigured(): boolean {
  return Boolean(config.supabase.url && (config.supabase.serviceRoleKey || config.supabase.anonKey));
}

export function getSupabaseStatus() {
  return {
    configured: isSupabaseConfigured(),
    hasUrl: Boolean(config.supabase.url),
    hasAnonKey: Boolean(config.supabase.anonKey),
    hasServiceRoleKey: Boolean(config.supabase.serviceRoleKey),
    tables: [
      'users',
      'projects',
      'uploaded_documents',
      'reports',
      'user_sessions',
      'chat_conversations',
      'chat_messages',
      'solar_assets',
      'profiles',
      'conversations',
      'messages',
    ],
    note: isSupabaseConfigured()
      ? 'Connected to Supabase Auth & permanent PostgreSQL storage with RLS.'
      : 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set; using local/Postgres Solariq tables with user isolation.',
  };
}

function getAdminClient(): SupabaseClient | null {
  if (!config.supabase.url || !config.supabase.serviceRoleKey) return null;
  if (!adminClient) {
    adminClient = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}

function getAuthClient(): SupabaseClient | null {
  if (!config.supabase.url || !config.supabase.anonKey) return null;
  if (!authClient) {
    authClient = createClient(config.supabase.url, config.supabase.anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return authClient;
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 120 * (i + 1)));
      }
    }
  }
  throw lastErr;
}

export async function syncSupabaseAuthRegister(params: {
  email: string;
  password: string;
  fullName: string;
}): Promise<{ supabaseUserId?: string; accessToken?: string }> {
  const client = getAuthClient() || getAdminClient();
  if (!client) return {};
  try {
    const admin = getAdminClient();
    if (admin) {
      const created = await admin.auth.admin.createUser({
        email: params.email,
        password: params.password,
        email_confirm: true,
        user_metadata: { display_name: params.fullName },
      });
      const supaId = created.data?.user?.id;
      if (supaId) {
        await upsertSupabaseProfile({ id: supaId, email: params.email, displayName: params.fullName });
        return { supabaseUserId: supaId };
      }
    }
    const signUp = await client.auth.signUp({
      email: params.email,
      password: params.password,
      options: { data: { display_name: params.fullName } },
    });
    if (signUp.data?.user?.id) {
      await upsertSupabaseProfile({
        id: signUp.data.user.id,
        email: params.email,
        displayName: params.fullName,
      });
      return {
        supabaseUserId: signUp.data.user.id,
        accessToken: signUp.data.session?.access_token,
      };
    }
  } catch (err) {
    console.warn('[SolarIQ Supabase Auth Register Sync]', (err as Error).message);
  }
  return {};
}

export async function syncSupabaseAuthLogin(params: {
  email: string;
  password: string;
}): Promise<{ supabaseUserId?: string; accessToken?: string }> {
  const client = getAuthClient();
  if (!client) return {};
  try {
    const res = await client.auth.signInWithPassword({
      email: params.email,
      password: params.password,
    });
    if (res.data?.user?.id) {
      return {
        supabaseUserId: res.data.user.id,
        accessToken: res.data.session?.access_token,
      };
    }
  } catch (err) {
    console.warn('[SolarIQ Supabase Auth Login Sync]', (err as Error).message);
  }
  return {};
}

export async function verifySupabaseJwt(token: string): Promise<{ id: string; email?: string } | null> {
  const client = getAdminClient() || getAuthClient();
  if (!client) return null;
  try {
    const res = await client.auth.getUser(token);
    if (res.data?.user) {
      return { id: res.data.user.id, email: res.data.user.email || undefined };
    }
  } catch {
    return null;
  }
  return null;
}

export async function upsertSupabaseProfile(params: {
  id: string;
  email: string;
  displayName: string;
}): Promise<void> {
  const admin = getAdminClient();
  if (!admin || !UUID_REGEX.test(params.id)) return;
  try {
    await withRetry(async () => {
      await admin.from('profiles').upsert(
        { id: params.id, email: params.email, display_name: params.displayName },
        { onConflict: 'id' },
      );
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Profile Upsert]', (err as Error).message);
  }
}

export async function upsertSupabaseUserRow(row: Record<string, unknown>): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  try {
    await withRetry(async () => {
      await admin.from('users').upsert(row, { onConflict: 'id' });
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase User Upsert]', (err as Error).message);
  }
}

export async function fetchSupabaseUserByEmailOrId(params: {
  email?: string;
  id?: string;
}): Promise<Record<string, unknown> | null> {
  const admin = getAdminClient();
  if (!admin) return null;
  try {
    const q = admin.from('users').select('*').limit(1);
    const { data } = params.id ? await q.eq('id', params.id) : await q.eq('email', (params.email || '').toLowerCase());
    return Array.isArray(data) && data.length > 0 ? (data[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function upsertSupabaseSession(params: {
  id: string;
  userId: string;
  sessionIdentifier: string;
  portal?: string;
  role?: string;
  ipAddress?: string;
  userAgent?: string;
  expiresAt: string;
  revokedAt?: string | null;
  status?: 'active' | 'expired' | 'revoked';
}): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  const now = new Date().toISOString();
  try {
    await withRetry(async () => {
      await admin.from('user_sessions').upsert(
        {
          id: params.id,
          user_id: params.userId,
          session_identifier: params.sessionIdentifier,
          portal: params.portal || 'solariq',
          role: params.role || 'user',
          ip_address: params.ipAddress || '',
          user_agent: params.userAgent || '',
          status: params.status || 'active',
          last_active_at: now,
          expires_at: params.expiresAt,
          revoked_at: params.revokedAt ?? null,
          created_at: now,
        },
        { onConflict: 'id' },
      );
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Session Upsert]', (err as Error).message);
  }
}

export async function upsertSupabaseConversation(params: {
  id: string;
  userId: string;
  title: string;
  boundProjectId?: string | null;
  status?: 'active' | 'archived' | 'cleared';
  contextJson?: ConversationContext;
  createdAt?: string;
  updatedAt?: string;
}): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  const now = params.updatedAt || new Date().toISOString();
  try {
    await withRetry(async () => {
      await admin.from('chat_conversations').upsert(
        {
          id: params.id,
          user_id: params.userId,
          title: params.title,
          bound_project_id: params.boundProjectId ?? null,
          status: params.status || 'active',
          context_json: JSON.stringify(params.contextJson || {}),
          created_at: params.createdAt || now,
          updated_at: now,
        },
        { onConflict: 'id' },
      );
      if (UUID_REGEX.test(params.userId)) {
        await admin.from('conversations').upsert(
          {
            id: params.id,
            user_id: params.userId,
            title: params.title,
            bound_project_id: params.boundProjectId ?? null,
            status: params.status || 'active',
            context_json: params.contextJson || {},
            ...(params.createdAt ? { created_at: params.createdAt } : {}),
            updated_at: now,
          },
          { onConflict: 'id' },
        );
      }
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Conversation Upsert]', (err as Error).message);
  }
}

export async function insertSupabaseMessageWithRetry(params: {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  intent?: ChatIntent | string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  const now = params.createdAt || new Date().toISOString();
  try {
    await withRetry(async () => {
      await admin.from('chat_messages').upsert(
        {
          id: params.id,
          conversation_id: params.conversationId,
          user_id: params.userId,
          role: params.role,
          content: params.content,
          intent: params.intent || '',
          metadata_json: JSON.stringify(params.metadata || {}),
          created_at: now,
        },
        { onConflict: 'id' },
      );
      if (UUID_REGEX.test(params.userId)) {
        await admin.from('messages').upsert(
          {
            id: params.id,
            conversation_id: params.conversationId,
            user_id: params.userId,
            role: params.role,
            content: params.content,
            intent: params.intent || '',
            metadata: params.metadata || {},
            created_at: now,
          },
          { onConflict: 'id' },
        );
      }
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Message Upsert]', (err as Error).message);
  }
}

export async function loadSupabaseConversationMessages(params: {
  conversationId: string;
  userId: string;
}): Promise<ChatHistoryTurn[] | null> {
  const admin = getAdminClient();
  if (!admin) return null;
  try {
    const { data, error } = await admin
      .from('chat_messages')
      .select('role, content, intent, created_at')
      .eq('conversation_id', params.conversationId)
      .eq('user_id', params.userId)
      .order('created_at', { ascending: true })
      .limit(40);
    if (!error && data && data.length > 0) {
      return data.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: String(m.content || ''),
        intent: (m.intent || undefined) as ChatIntent | undefined,
        createdAt: String(m.created_at || ''),
      }));
    }
    if (UUID_REGEX.test(params.userId)) {
      const rlsRes = await admin
        .from('messages')
        .select('role, content, intent, created_at')
        .eq('conversation_id', params.conversationId)
        .eq('user_id', params.userId)
        .order('created_at', { ascending: true })
        .limit(40);
      if (!rlsRes.error && rlsRes.data) {
        return rlsRes.data.map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: String(m.content || ''),
          intent: (m.intent || undefined) as ChatIntent | undefined,
          createdAt: String(m.created_at || ''),
        }));
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadSupabaseUserConversations(userId: string): Promise<Array<Record<string, unknown>>> {
  const admin = getAdminClient();
  if (!admin) return [];
  try {
    const { data } = await admin
      .from('chat_conversations')
      .select('id, user_id, title, bound_project_id, status, context_json, created_at, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(30);
    return Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}

export async function upsertSupabaseProjectRow(row: Record<string, unknown>): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  try {
    await withRetry(async () => {
      await admin.from('projects').upsert(row, { onConflict: 'id' });
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Project Upsert]', (err as Error).message);
  }
}

export async function upsertSupabaseReportRow(row: Record<string, unknown>): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  try {
    await withRetry(async () => {
      await admin.from('reports').upsert(row, { onConflict: 'id' });
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Report Upsert]', (err as Error).message);
  }
}

export async function upsertSupabaseDocumentRow(row: Record<string, unknown>): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  try {
    await withRetry(async () => {
      await admin.from('uploaded_documents').upsert(row, { onConflict: 'id' });
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Document Upsert]', (err as Error).message);
  }
}

export async function upsertSupabaseStructuredJsonRow(row: {
  id: string;
  userId: string;
  sessionId?: string;
  recordType:
    | 'form_analysis'
    | 'electricity_bill_ocr'
    | 'rooftop_area_location'
    | 'report_snapshot'
    | 'chat_session'
    | 'asset_lifecycle'
    | 'source_sheet_session';
  moduleType?: string;
  title: string;
  formJson?: Record<string, unknown>;
  billOcrJson?: Record<string, unknown>;
  areaLocationJson?: Record<string, unknown>;
  chatSessionJson?: Record<string, unknown>;
  metricsJson?: Record<string, unknown>;
  reportJson?: Record<string, unknown>;
}): Promise<void> {
  const admin = getAdminClient();
  if (!admin) return;
  const now = new Date().toISOString();
  try {
    await withRetry(async () => {
      await admin.from('solariq_structured_json_store').upsert(
        {
          id: row.id,
          user_id: row.userId,
          session_id: row.sessionId || '',
          record_type: row.recordType,
          module_type: row.moduleType || '',
          title: row.title,
          form_json: row.formJson || {},
          bill_ocr_json: row.billOcrJson || {},
          area_location_json: row.areaLocationJson || {},
          chat_session_json: row.chatSessionJson || {},
          metrics_json: row.metricsJson || {},
          report_json: row.reportJson || {},
          updated_at: now,
        },
        { onConflict: 'id' },
      );
    });
  } catch (err) {
    console.warn('[SolarIQ Supabase Structured JSON Upsert]', (err as Error).message);
  }
}

export async function fetchSupabaseStorageReportJson(): Promise<Record<string, unknown> | null> {
  const admin = getAdminClient();
  if (!admin) return null;
  try {
    const { data, error } = await admin.rpc('get_solariq_storage_report_json');
    if (error || !data) return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}
