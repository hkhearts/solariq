import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { getDb, logActivity, newId } from '../db/index.js';
import {
  clearSessionCookie,
  mapUserRow,
  requireAuth,
  resolveUserFromRequest,
  setSessionCookie,
} from '../middleware/auth.js';

export const authRouter = Router();

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  email: z.string().trim().email('Valid email address required').max(160),
  phone: z.string().trim().max(30).optional().default(''),
  company: z.string().trim().max(140).optional().default(''),
  category: z.enum(['residential', 'commercial']).default('residential'),
  stateDiscom: z.string().trim().max(60).optional().default('karnataka-bescom'),
  city: z.string().trim().max(80).optional().default(''),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email address required'),
  password: z.string().min(1, 'Password is required'),
});

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  company: z.string().trim().max(140).optional(),
  category: z.enum(['residential', 'commercial']).optional(),
  stateDiscom: z.string().trim().max(60).optional(),
  city: z.string().trim().max(80).optional(),
  preferences: z.record(z.unknown()).optional(),
});

authRouter.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
      return;
    }

    const db = await getDb();
    const emailNorm = parsed.data.email.toLowerCase();
    const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1 LIMIT 1', [emailNorm]);
    if (existing.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const now = new Date().toISOString();
    const userId = newId('usr');
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);

    await db.execute(
      `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'user', $6, $7, $8, $9, $10, $11, $12)`,
      [
        userId,
        parsed.data.fullName,
        emailNorm,
        parsed.data.phone,
        parsed.data.company,
        parsed.data.category,
        parsed.data.stateDiscom,
        parsed.data.city,
        passwordHash,
        JSON.stringify({ areaUnit: 'sqft', currency: 'INR', defaultProjectionYears: 20 }),
        now,
        now,
      ],
    );

    const rows = await db.query<any>('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
    const user = mapUserRow(rows[0]);
    setSessionCookie(res, user.id);
    await logActivity(user.id, 'register', 'user', user.id, 'Registered Solariq account');

    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email and password are required' });
      return;
    }

    const db = await getDb();
    const emailNorm = parsed.data.email.toLowerCase();
    const rows = await db.query<any>('SELECT * FROM users WHERE email = $1 LIMIT 1', [emailNorm]);
    if (rows.length === 0) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const row = rows[0];
    const match = await bcrypt.compare(parsed.data.password, row.password_hash);
    if (!match) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = mapUserRow(row);
    setSessionCookie(res, user.id);
    await logActivity(user.id, 'login', 'user', user.id, 'Signed in to Solariq');
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', async (req, res, next) => {
  try {
    const user = await resolveUserFromRequest(req);
    if (!user) {
      res.status(200).json({ authenticated: false, user: null });
      return;
    }
    res.json({ authenticated: true, user });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/profile', requireAuth, async (req, res, next) => {
  try {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update' });
      return;
    }

    const user = req.user!;
    const db = await getDb();
    const nextPrefs = parsed.data.preferences
      ? { ...user.preferences, ...parsed.data.preferences }
      : user.preferences;
    const now = new Date().toISOString();

    await db.execute(
      `UPDATE users
       SET full_name = $1, phone = $2, company = $3, category = $4, state_discom = $5, city = $6, preferences_json = $7, updated_at = $8
       WHERE id = $9`,
      [
        parsed.data.fullName ?? user.fullName,
        parsed.data.phone ?? user.phone,
        parsed.data.company ?? user.company,
        parsed.data.category ?? user.category,
        parsed.data.stateDiscom ?? user.stateDiscom,
        parsed.data.city ?? user.city,
        JSON.stringify(nextPrefs),
        now,
        user.id,
      ],
    );

    const rows = await db.query<any>('SELECT * FROM users WHERE id = $1 LIMIT 1', [user.id]);
    await logActivity(user.id, 'update_profile', 'user', user.id, 'Updated user profile & application preferences');
    res.json({ user: mapUserRow(rows[0]) });
  } catch (err) {
    next(err);
  }
});
