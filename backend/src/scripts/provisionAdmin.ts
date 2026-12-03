/**
 * Secure CLI utility to create or promote a SolarIQ Super Admin / Admin account.
 * Usage:
 *   npm --prefix backend run create-super-admin -- --email admin@viryacleantech.com --password <strong-password> --name "Principal Engineer" --role super_admin
 */
import bcrypt from 'bcryptjs';
import { getDb, newId } from '../db/index.js';
import type { UserRole } from '../middleware/auth.js';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return undefined;
}

async function main() {
  const email = (getArg('--email') || process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = getArg('--password') || process.env.SUPER_ADMIN_PASSWORD || '';
  const fullName = (getArg('--name') || process.env.SUPER_ADMIN_NAME || 'Virya Super Administrator').trim();
  const role = (getArg('--role') || 'super_admin') as UserRole;

  if (!email || !password || password.length < 8) {
    console.error('Usage: --email <email> --password <min 8 chars> [--name "..."] [--role super_admin|admin|engineering_manager|engineer|viewer]');
    process.exit(1);
  }

  const db = await getDb();
  const now = new Date().toISOString();
  const hash = await bcrypt.hash(password, 12);
  const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1 LIMIT 1', [email]);

  if (existing.length > 0) {
    await db.execute(
      'UPDATE users SET full_name = $1, role = $2, password_hash = $3, is_active = 1, updated_at = $4 WHERE id = $5',
      [fullName, role, hash, now, existing[0].id],
    );
    console.log(`Updated existing user ${email} to role=${role} (id=${existing[0].id})`);
  } else {
    const id = newId('usr');
    await db.execute(
      `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
       VALUES ($1,$2,$3,'','Virya CleanTech Operations',$4,'commercial','karnataka-bescom','Bengaluru',$5,'{}',1,$6,$7)`,
      [id, fullName, email, role, hash, now, now],
    );
    console.log(`Created ${role} user ${email} (id=${id})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
