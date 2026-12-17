import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './paths.js';

export interface SyncStateData {
  whatsapp?: {
    lastOnlineSec?: number;
    updatedAt?: string;
  };
  zalo?: {
    lastOnlineMs?: number;
    updatedAt?: string;
  };
}

const OVERLAP_SEC = 120;
const OVERLAP_MS = OVERLAP_SEC * 1000;

function resolveDataDir(): string {
  const raw = process.env.DATA_DIR?.trim() || 'data';
  return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
}

export function defaultSyncStatePath(): string {
  return path.join(resolveDataDir(), 'sync-state.json');
}

function maxLookbackMs(): number {
  const hours = Number(process.env.SYNC_MAX_LOOKBACK_HOURS || 48);
  const validHours = Number.isFinite(hours) && hours > 0 ? hours : 48;
  return validHours * 3600 * 1000;
}

export function readSyncState(filePath = defaultSyncStatePath()): SyncStateData {
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as SyncStateData;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSyncState(data: SyncStateData, filePath = defaultSyncStatePath()): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.warn('[SyncState] Không lưu được sync-state.json:', err);
  }
}

let lastWaWriteMs = 0;
let lastZaloWriteMs = 0;

export function updateWhatsAppOnline(
  nowSec = Math.floor(Date.now() / 1000),
  filePath = defaultSyncStatePath(),
  force = false,
): void {
  const nowMs = Date.now();
  if (!force && filePath === defaultSyncStatePath() && nowMs - lastWaWriteMs < 15_000) return;
  lastWaWriteMs = nowMs;
  const cur = readSyncState(filePath);
  cur.whatsapp = {
    lastOnlineSec: nowSec,
    updatedAt: new Date(nowSec * 1000).toISOString(),
  };
  writeSyncState(cur, filePath);
}

export function updateZaloOnline(
  nowMs = Date.now(),
  filePath = defaultSyncStatePath(),
  force = false,
): void {
  const wallMs = Date.now();
  if (!force && filePath === defaultSyncStatePath() && wallMs - lastZaloWriteMs < 15_000) return;
  lastZaloWriteMs = wallMs;
  const cur = readSyncState(filePath);
  cur.zalo = {
    lastOnlineMs: nowMs,
    updatedAt: new Date(nowMs).toISOString(),
  };
  writeSyncState(cur, filePath);
}

/**
 * Compute the earliest Unix timestamp (seconds) from which WhatsApp offline
 * ('append') messages should be recovered upon connecting.
 */
export function computeWhatsAppCatchUpCutoffSec(
  nowSec = Math.floor(Date.now() / 1000),
  filePath = defaultSyncStatePath(),
): number {
  const minAllowedSec = nowSec - Math.floor(maxLookbackMs() / 1000);
  const state = readSyncState(filePath);
  const saved = state.whatsapp?.lastOnlineSec;
  if (typeof saved === 'number' && Number.isFinite(saved) && saved > 0) {
    return Math.max(minAllowedSec, Math.min(nowSec, saved) - OVERLAP_SEC);
  }
  // First boot before sync-state.json exists: only accept very recent offline
  // messages (last 5 minutes) so a fresh device pairing never imports old history.
  return Math.max(minAllowedSec, nowSec - 300);
}

/**
 * Compute the earliest Unix timestamp (ms) from which Zalo old_messages should
 * be replayed upon connecting (both on cold start/restart and on auto-reconnect).
 * Returns null only on a brand-new installation with no prior state/msg-map.
 */
export function computeZaloCatchUpCutoffMs(
  nowMs = Date.now(),
  isReconnect = false,
  filePath = defaultSyncStatePath(),
): number | null {
  const minAllowedMs = nowMs - maxLookbackMs();
  const state = readSyncState(filePath);
  const saved = state.zalo?.lastOnlineMs;
  if (typeof saved === 'number' && Number.isFinite(saved) && saved > 0) {
    return Math.max(minAllowedMs, Math.min(nowMs, saved) - OVERLAP_MS);
  }
  if (isReconnect) {
    return Math.max(minAllowedMs, nowMs - 30 * 60_000);
  }
  // Fallback for first boot after upgrade: use msg-map.json mtime if present.
  const dataDir = path.dirname(filePath);
  const msgMapPath = path.join(dataDir, 'msg-map.json');
  try {
    if (fs.existsSync(msgMapPath)) {
      const mtimeMs = fs.statSync(msgMapPath).mtimeMs;
      if (Number.isFinite(mtimeMs) && mtimeMs > 0) {
        return Math.max(minAllowedMs, Math.min(nowMs, Math.floor(mtimeMs)) - OVERLAP_MS);
      }
    }
  } catch { /* ignore */ }
  return null;
}
