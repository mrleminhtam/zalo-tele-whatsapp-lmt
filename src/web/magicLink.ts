import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_MAGIC_TTL_MS = 10 * 60 * 1000; // 10 minutes

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * Create an HMAC-signed one-time login token valid for `ttlMs` (default 10 min).
 * Stateless to issue so both WebManager and the child bot can generate tokens
 * using `WEB_UI_PASSWORD` from `.env`.
 */
export function createMagicToken(password: string, ttlMs = DEFAULT_MAGIC_TTL_MS): string {
  const exp = Date.now() + ttlMs;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', `ztg-magic:${password}`).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

/**
 * Verify and consume a one-time magic token.
 * Once consumed, `nonce` is stored in `usedNonces` until expiration so the link cannot be reused.
 */
export function consumeMagicToken(
  token: string | undefined,
  password: string,
  usedNonces: Map<string, number>,
): boolean {
  if (!token || !password) return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  if (!expStr || !nonce || !sig) return false;

  const now = Date.now();
  for (const [k, expiry] of usedNonces) {
    if (expiry < now) usedNonces.delete(k);
  }

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now) return false;
  if (usedNonces.has(nonce)) return false;

  const expected = crypto.createHmac('sha256', `ztg-magic:${password}`).update(`${expStr}.${nonce}`).digest('hex');
  if (!safeEqualHex(sig, expected)) return false;

  usedNonces.set(nonce, exp);
  return true;
}

export function buildMagicUrl(baseUrl: string, password: string, ttlMs = DEFAULT_MAGIC_TTL_MS): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (!password) return cleanBase;
  const tok = createMagicToken(password, ttlMs);
  return `${cleanBase}/?autologin=${encodeURIComponent(tok)}`;
}

/** Remember verified Admin Telegram user IDs who have opened a private DM with this bot. */
export function loadAdminDmIds(dataDir: string): number[] {
  const file = path.join(dataDir, 'admin-dm-ids.json');
  try {
    if (!fs.existsSync(file)) return [];
    const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(arr)) return [];
    return arr.map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
  } catch {
    return [];
  }
}

export function saveAdminDmId(dataDir: string, userId: number): void {
  if (!Number.isSafeInteger(userId) || userId <= 0) return;
  const file = path.join(dataDir, 'admin-dm-ids.json');
  try {
    const existing = loadAdminDmIds(dataDir);
    if (existing.includes(userId)) return;
    existing.push(userId);
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(existing, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch { /* ignore */ }
}
