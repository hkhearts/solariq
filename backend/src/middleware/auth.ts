import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { getDb } from '../db/index.js';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  company: string;
  role: string;
  category: 'residential' | 'commercial';
  stateDiscom: string;
  city: string;
  preferences: Record<string, unknown>;
  createdAt: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function signPayload(payloadB64: string): string {
  return createHmac('sha256', config.sessionSecret).update(payloadB64).digest('base64url');
}

export function createSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + config.sessionTtlSeconds,
    }),
  ).toString('base64url');
  return `${payload}.${signPayload(payload)}`;
}

export function verifySessionToken(token: string): string | null {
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
      exp?: unknown;
    };
    if (typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, userId: string): void {
  const token = createSessionToken(userId);
  res.cookie(config.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: config.sessionTtlSeconds * 1000,
    path: '/',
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
  preferences_json: string;
  created_at: string;
}

export function mapUserRow(row: UserRow): AuthUser {
  let preferences: Record<string, unknown> = {};
  try {
    preferences = JSON.parse(row.preferences_json || '{}');
  } catch {
    preferences = {};
  }
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone || '',
    company: row.company || '',
    role: row.role || 'user',
    category: row.category === 'commercial' ? 'commercial' : 'residential',
    stateDiscom: row.state_discom || 'karnataka-bescom',
    city: row.city || '',
    preferences,
    createdAt: row.created_at,
  };
}

export async function resolveUserFromRequest(req: Request): Promise<AuthUser | null> {
  const token = req.cookies?.[config.sessionCookieName];
  if (!token || typeof token !== 'string') return null;
  const userId = verifySessionToken(token);
  if (!userId) return null;

  const db = await getDb();
  const rows = await db.query<UserRow>('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
  if (rows.length === 0) return null;
  return mapUserRow(rows[0]);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveUserFromRequest(req);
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
