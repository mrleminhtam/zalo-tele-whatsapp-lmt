import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PROJECT_ROOT } from '../utils/paths.js';

export interface FeatureMeta {
  id: 'orders' | 'whatsapp' | string;
  name: string;
  description: string;
}

/**
 * Danh mục các tính năng mở rộng (Modules).
 * Khi thêm tính năng mới cho bot trong tương lai, chỉ cần khai báo thêm tại đây.
 */
export const FEATURE_CATALOG: readonly FeatureMeta[] = [
  {
    id: 'orders',
    name: 'Thu thập Đơn hàng → Excel',
    description: 'Tự động bắt tin báo đơn, huỷ/chốt, thu hồi từ nhóm chat để ghi Excel & báo cáo /order.',
  },
  {
    id: 'whatsapp',
    name: 'Kết nối WhatsApp (Đọc đơn)',
    description: 'Liên kết số phụ WhatsApp ở chế độ chỉ đọc để gom đơn từ nhóm WhatsApp về chung bảng.',
  },
];

export interface FeaturesConfig {
  version: 1;
  orders: {
    enabled: boolean;
    adminOnly: boolean;
    viewers: string;
  };
  whatsapp: {
    enabled: boolean;
    phone: string;
  };
  extensions: Record<string, { enabled: boolean; settings?: Record<string, unknown> }>;
}

function readEnvFile(projectRoot: string): Record<string, string> {
  const envPath = path.join(projectRoot, '.env');
  if (!fs.existsSync(envPath)) return {};
  try {
    return dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  } catch {
    return {};
  }
}

export function resolveFeaturesDataDir(projectRoot = PROJECT_ROOT): string {
  const envRaw = projectRoot === PROJECT_ROOT
    ? (process.env.DATA_DIR?.trim() || readEnvFile(projectRoot).DATA_DIR || 'data')
    : (readEnvFile(projectRoot).DATA_DIR || 'data');
  return path.isAbsolute(envRaw) ? envRaw : path.resolve(projectRoot, envRaw);
}

export function featuresConfigPath(projectRoot = PROJECT_ROOT): string {
  return path.join(resolveFeaturesDataDir(projectRoot), 'features.json');
}

function defaultFromEnv(projectRoot = PROJECT_ROOT): FeaturesConfig {
  const fileEnv = readEnvFile(projectRoot);
  const get = (k: string): string =>
    (projectRoot === PROJECT_ROOT ? process.env[k] : undefined) ?? fileEnv[k] ?? '';

  return {
    version: 1,
    orders: {
      enabled: get('ORDER_EXCEL_ENABLED').trim() !== '0',
      adminOnly: get('ORDER_ADMIN_ONLY').trim() === '1',
      viewers: get('ORDER_VIEWERS').trim(),
    },
    whatsapp: {
      enabled: get('WHATSAPP_ENABLED').trim() === '1',
      phone: get('WHATSAPP_PHONE').replace(/\D/g, ''),
    },
    extensions: {},
  };
}

function normalizeFeatures(raw: unknown, fallback: FeaturesConfig): FeaturesConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const o = raw as Record<string, any>;
  return {
    version: 1,
    orders: {
      enabled: typeof o.orders?.enabled === 'boolean' ? o.orders.enabled : fallback.orders.enabled,
      adminOnly: typeof o.orders?.adminOnly === 'boolean' ? o.orders.adminOnly : fallback.orders.adminOnly,
      viewers: typeof o.orders?.viewers === 'string' ? o.orders.viewers.trim() : fallback.orders.viewers,
    },
    whatsapp: {
      enabled: typeof o.whatsapp?.enabled === 'boolean' ? o.whatsapp.enabled : fallback.whatsapp.enabled,
      phone: typeof o.whatsapp?.phone === 'string'
        ? o.whatsapp.phone.replace(/\D/g, '')
        : fallback.whatsapp.phone,
    },
    extensions: (o.extensions && typeof o.extensions === 'object' && !Array.isArray(o.extensions))
      ? o.extensions
      : {},
  };
}

let _cache: { file: string; mtimeMs: number; cfg: FeaturesConfig } | null = null;

export function getFeaturesConfig(projectRoot = PROJECT_ROOT): FeaturesConfig {
  const file = featuresConfigPath(projectRoot);
  try {
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (_cache && _cache.file === file && _cache.mtimeMs === st.mtimeMs) {
        return _cache.cfg;
      }
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const cfg = normalizeFeatures(parsed, defaultFromEnv(projectRoot));
      _cache = { file, mtimeMs: st.mtimeMs, cfg };
      return cfg;
    }
  } catch { /* fall back to env */ }
  return defaultFromEnv(projectRoot);
}

export function saveFeaturesConfig(next: FeaturesConfig, projectRoot = PROJECT_ROOT): FeaturesConfig {
  const file = featuresConfigPath(projectRoot);
  const normalized = normalizeFeatures(next, defaultFromEnv(projectRoot));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  _cache = null;
  return normalized;
}

export function updateFeaturesConfig(
  patch: {
    orders?: Partial<FeaturesConfig['orders']>;
    whatsapp?: Partial<FeaturesConfig['whatsapp']>;
    extensions?: Record<string, { enabled: boolean; settings?: Record<string, unknown> }>;
  },
  projectRoot = PROJECT_ROOT,
): FeaturesConfig {
  const cur = getFeaturesConfig(projectRoot);
  const merged: FeaturesConfig = {
    version: 1,
    orders: {
      ...cur.orders,
      ...(patch.orders ?? {}),
    },
    whatsapp: {
      ...cur.whatsapp,
      ...(patch.whatsapp ?? {}),
      ...(patch.whatsapp?.phone !== undefined ? { phone: patch.whatsapp.phone.replace(/\D/g, '') } : {}),
    },
    extensions: {
      ...cur.extensions,
      ...(patch.extensions ?? {}),
    },
  };
  return saveFeaturesConfig(merged, projectRoot);
}

export function isFeatureEnabled(id: 'orders' | 'whatsapp' | string, projectRoot = PROJECT_ROOT): boolean {
  if (id === 'orders' && process.env.ORDER_EXCEL_ENABLED === '0') return false;
  const cfg = getFeaturesConfig(projectRoot);
  if (id === 'orders') return cfg.orders.enabled;
  if (id === 'whatsapp') return cfg.whatsapp.enabled;
  return Boolean(cfg.extensions[id]?.enabled);
}

export function parseOrderViewerTokens(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed === '*') return ['*'];
  const tokens: string[] = [];
  for (const seg of trimmed.split(/[,;\r\n]+/)) {
    const beforeLabel = seg.split(/[:\-]/)[0]?.trim() ?? '';
    if (!beforeLabel) continue;
    for (const part of beforeLabel.split(/\s+/)) {
      const clean = part.trim().replace(/^@/, '').toLowerCase();
      if (clean) tokens.push(clean);
    }
  }
  return tokens;
}

export function isOrderViewerUser(
  user: { id?: number | string; username?: string } | number | string | undefined,
  projectRoot = PROJECT_ROOT,
): boolean {
  if (user === undefined || user === null) return false;
  const cfgViewers = getFeaturesConfig(projectRoot).orders.viewers;
  const envViewers = projectRoot === PROJECT_ROOT ? (process.env.ORDER_VIEWERS ?? '') : '';
  // Prefer features.json live value; if empty, also fall back to process.env.ORDER_VIEWERS
  const raw = (cfgViewers || envViewers).trim();
  if (!raw) return false;
  const tokens = parseOrderViewerTokens(raw);
  if (tokens.includes('*')) return true;

  const uid = typeof user === 'object' ? user.id : user;
  const uname = typeof user === 'object' && user.username ? user.username.trim().replace(/^@/, '').toLowerCase() : '';

  if (uid !== undefined && uid !== null && tokens.includes(String(uid).trim().toLowerCase())) {
    return true;
  }
  if (uname && tokens.includes(uname)) {
    return true;
  }
  return false;
}
