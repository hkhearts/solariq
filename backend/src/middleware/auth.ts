import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { getDb, newId } from '../db/index.js';
import { setUserSessionCache } from '../services/redisSessionStore.js';
import { fetchSupabaseUserByEmailOrId, upsertSupabaseSession, verifySupabaseJwt } from '../services/supabaseChatStore.js';

export type UserRole =
  | 'user'
  | 'viewer'
  | 'engineer'
  | 'engineering_manager'
  | 'admin'
  | 'super_admin';

export const ADMIN_PORTAL_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'engineering_manager',
  'engineer',
  'viewer',
];

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  company: string;
  role: UserRole;
  category: 'residential' | 'commercial';
  stateDiscom: string;
  city: string;
  isActive: boolean;
  preferences: Record<string, unknown>;
  createdAt: string;
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface VerifiedToken {
  sub: string;
  jti?: string;
  portal?: 'solariq' | 'super_admin';
  exp: number;
}

function signPayload(payloadB64: string): string {
  return createHmac('sha256', config.sessionSecret).update(payloadB64).digest('base64url');
}

export function createSessionToken(
  userId: string,
  options?: { jti?: string; portal?: 'solariq' | 'super_admin'; ttlSeconds?: number },
): string {
  const ttl = options?.ttlSeconds ?? config.sessionTtlSeconds;
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      jti: options?.jti,
      portal: options?.portal || 'solariq',
      iat: nowSec,
      exp: nowSec + ttl,
    }),
  ).toString('base64url');
  return `${payload}.${signPayload(payload)}`;
}

export function verifySessionTokenDetailed(token: string): VerifiedToken | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  try {
    const expected = Buffer.from(signPayload(payloadB64), 'base64url');
    const actual = Buffer.from(sig, 'base64url');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: unknown;
      jti?: unknown;
      portal?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      sub: parsed.sub,
      jti: typeof parsed.jti === 'string' ? parsed.jti : undefined,
      portal: parsed.portal === 'super_admin' ? 'super_admin' : 'solariq',
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): string | null {
  return verifySessionTokenDetailed(token)?.sub ?? null;
}

export function setSessionCookie(res: Response, userId: string, sessionId?: string): void {
  const token = createSessionToken(userId, {
    jti: sessionId,
    portal: 'solariq',
    ttlSeconds: config.sessionTtlSeconds,
  });
  res.cookie(config.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: config.sessionTtlSeconds * 1000,
    path: '/',
  });
}

export async function createTrackedUserSession(
  req: Request,
  res: Response,
  user: AuthUser,
): Promise<{ sessionId: string; expiresAt: string }> {
  const sessionId = newId('sess');
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + config.sessionTtlSeconds * 1000).toISOString();
  const db = await getDb();

  await db.execute(
    `INSERT INTO user_sessions (id, user_id, session_identifier, portal, role, ip_address, user_agent, status, last_active_at, expires_at, created_at)
     VALUES ($1,$2,$3,'solariq',$4,$5,$6,'active',$7,$8,$9)`,
    [
      sessionId,
      user.id,
      sessionId,
      user.role,
      getClientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 250),
      now,
      expiresAt,
      now,
    ],
  );

  await Promise.all([
    setUserSessionCache({ userId: user.id, sessionId, activeConversationId: null }),
    upsertSupabaseSession({
      id: sessionId,
      userId: user.id,
      sessionIdentifier: sessionId,
      expiresAt,
      status: 'active',
    }),
  ]);

  setSessionCookie(res, user.id, sessionId);
  return { sessionId, expiresAt };
}

export async function revokeTrackedSessionFromRequest(req: Request): Promise<void> {
  const token = extractTokenFromRequest(req, false);
  if (!token) return;
  const verified = verifySessionTokenDetailed(token);
  if (!verified?.jti) return;
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute(
    `UPDATE user_sessions SET revoked_at = $1, status = 'revoked', last_active_at = $1 WHERE id = $2 AND user_id = $3`,
    [now, verified.jti, verified.sub],
  );
  await upsertSupabaseSession({
    id: verified.jti,
    userId: verified.sub,
    sessionIdentifier: verified.jti,
    expiresAt: now,
    status: 'revoked',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessionCookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
  });
}

export async function createTrackedAdminSession(
  req: Request,
  res: Response,
  user: AuthUser,
): Promise<{ token: string; expiresAt: string; sessionId: string }> {
  const sessionId = newId('sess');
  const ttl = config.adminSessionTtlSeconds;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const token = createSessionToken(user.id, {
    jti: sessionId,
    portal: 'super_admin',
    ttlSeconds: ttl,
  });

  const db = await getDb();
  await db.execute(
    `INSERT INTO user_sessions (id, user_id, portal, role, ip_address, user_agent, expires_at, created_at)
     VALUES ($1,$2,'super_admin',$3,$4,$5,$6,$7)`,
    [
      sessionId,
      user.id,
      user.role,
      getClientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 250),
      expiresAt,
      new Date().toISOString(),
    ],
  );

  res.cookie(config.adminSessionCookieName, token, {
    httpOnly: true,
    sameSite: config.isProd ? 'none' : 'lax',
    secure: config.isProd,
    maxAge: ttl * 1000,
    path: '/',
  });

  return { token, expiresAt, sessionId };
}

export function clearAdminSessionCookie(res: Response): void {
  res.clearCookie(config.adminSessionCookieName, {
    httpOnly: true,
    sameSite: config.isProd ? 'none' : 'lax',
    secure: config.isProd,
    path: '/',
  });
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '';
}

interface UserRow {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  company: string;
  role: string;
  category: string;
  state_discom: string;
  city: string;
  is_active?: number;
  preferences_json: string;
  created_at: string;
}

const VALID_ROLES = new Set<UserRole>([
  'user',
  'viewer',
  'engineer',
  'engineering_manager',
  'admin',
  'super_admin',
]);

export function mapUserRow(row: UserRow, sessionId?: string): AuthUser {
  let preferences: Record<string, unknown> = {};
  try {
    preferences = JSON.parse(row.preferences_json || '{}');
  } catch {
    preferences = {};
  }
  const role: UserRole = VALID_ROLES.has(row.role as UserRole) ? (row.role as UserRole) : 'user';
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone || '',
    company: row.company || '',
    role,
    category: row.category === 'commercial' ? 'commercial' : 'residential',
    stateDiscom: row.state_discom || 'karnataka-bescom',
    city: row.city || '',
    isActive: row.is_active === undefined ? true : Boolean(row.is_active),
    preferences,
    createdAt: row.created_at,
    sessionId,
  };
}

function extractTokenFromRequest(req: Request, preferAdmin = false): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }

  if (preferAdmin) {
    const adminCookie = req.cookies?.[config.adminSessionCookieName];
    if (typeof adminCookie === 'string' && adminCookie) return adminCookie;
  }

  const userCookie = req.cookies?.[config.sessionCookieName];
  if (typeof userCookie === 'string' && userCookie) return userCookie;

  const fallbackAdminCookie = req.cookies?.[config.adminSessionCookieName];
  if (typeof fallbackAdminCookie === 'string' && fallbackAdminCookie) return fallbackAdminCookie;

  return null;
}

export async function resolveUserFromRequest(req: Request, preferAdmin = false): Promise<AuthUser | null> {
  const token = extractTokenFromRequest(req, preferAdmin);
  if (!token) return null;

  const verified = verifySessionTokenDetailed(token);
  const db = await getDb();

  if (!verified) {
    // Support Supabase Auth JWT Bearer tokens when Supabase is configured
    const supaUser = await verifySupabaseJwt(token);
    if (!supaUser?.email) return null;
    const byEmail = await db.query<UserRow>('SELECT * FROM users WHERE email = $1 LIMIT 1', [
      supaUser.email.toLowerCase(),
    ]);
    if (byEmail.length === 0) return null;
    const mapped = mapUserRow(byEmail[0], `supa_${supaUser.id.slice(0, 12)}`);
    return mapped.isActive ? mapped : null;
  }

  // Enforce revocation & expiration on tracked user / admin sessions
  if (verified.jti) {
    const sessions = await db.query<{ revoked_at: string | null; expires_at: string }>(
      'SELECT revoked_at, expires_at FROM user_sessions WHERE id = $1 AND user_id = $2 LIMIT 1',
      [verified.jti, verified.sub],
    );
    if (sessions.length > 0) {
      const sess = sessions[0];
      if (sess.revoked_at) return null;
      if (new Date(sess.expires_at).getTime() <= Date.now()) return null;
    } else if (!config.supabase.url) {
      return null;
    }
  }

  let rows = await db.query<UserRow>('SELECT * FROM users WHERE id = $1 LIMIT 1', [verified.sub]);
  if (rows.length === 0) {
    const supaUser = await fetchSupabaseUserByEmailOrId({ id: verified.sub });
    if (supaUser) {
      rows = [supaUser as unknown as UserRow];
    }
  }
  if (rows.length === 0) return null;
  const user = mapUserRow(rows[0], verified.jti);
  if (!user.isActive) return null;
  return user;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveUserFromRequest(req, false);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await resolveUserFromRequest(req, true);
      if (!user) {
        res.status(401).json({ error: 'Administrator authentication required.' });
        return;
      }
      if (!allowedRoles.includes(user.role)) {
        res.status(403).json({
          error: `Access denied. Required role: ${allowedRoles.join(' or ')}. Current role: ${user.role}.`,
        });
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}
