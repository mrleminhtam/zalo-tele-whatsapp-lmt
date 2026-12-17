import fs from 'node:fs';
import path from 'node:path';
import type { OrderRow } from './parser.js';
import { ordersLogPath } from './paths.js';

export interface StoredRow extends OrderRow {
  /** Thời điểm bot nhận tin */
  at: Date;
}

const SENTINEL_MSG_IDS = new Set(['', '0', 'null', 'undefined']);

export function normalizeOrderMsgIds(msgIds: readonly string[] | undefined): string[] {
  if (!msgIds?.length) return [];
  const out: string[] = [];
  for (const raw of msgIds) {
    const s = String(raw ?? '').trim();
    if (!SENTINEL_MSG_IDS.has(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Kiểm tra xem tin nhắn này đã từng được ghi vào orders.jsonl chưa.
 * - Với WhatsApp (`wa:<id>`): mã tin đã là duy nhất.
 * - Với Zalo: mã tin có thể trùng giữa các nhóm khác nhau nên so khớp kèm `groupName`.
 */
export function hasOrderMsgId(
  msgIds: readonly string[] | undefined,
  groupName: string,
  file: string = ordersLogPath(),
): boolean {
  const targetIds = normalizeOrderMsgIds(msgIds);
  if (!targetIds.length) return false;
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  const targetSet = new Set(targetIds);
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as { msgIds?: string[]; rows?: Array<{ groupName?: string }> };
      const entryIds = normalizeOrderMsgIds(e.msgIds);
      const matchedId = entryIds.find(id => targetSet.has(id));
      if (!matchedId) continue;
      if (matchedId.startsWith('wa:')) return true;
      if (!e.rows?.length || e.rows.some(r => r.groupName === groupName)) return true;
    } catch {
      /* bỏ qua dòng hỏng */
    }
  }
  return false;
}

/** Đọc toàn bộ nhật ký đơn hàng. Dòng hỏng bị bỏ qua. */
export function loadOrderRows(file: string = ordersLogPath()): StoredRow[] {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: StoredRow[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as { at: string; rows: Array<Omit<OrderRow, 'date'> & { date: string | null }> };
      const at = new Date(e.at);
      for (const r of e.rows) out.push({ ...r, date: r.date ? new Date(r.date) : null, at });
    } catch {
      /* bỏ qua dòng hỏng */
    }
  }
  return out;
}

/**
 * Xoá khỏi nhật ký mọi tin có mã tin Zalo = msgId (tin bị thu hồi).
 * Chạy đồng bộ (không xen kẽ với appendFileSync của luồng nhận tin).
 * Trả về các dòng order đã xoá.
 */
export function removeLogEntriesByMsgId(msgId: string, file: string = ordersLogPath()): OrderRow[] {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const kept: string[] = [];
  const removed: OrderRow[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as { msgIds?: string[]; rows: Array<Omit<OrderRow, 'date'> & { date: string | null }> };
      if (e.msgIds?.includes(msgId)) {
        for (const r of e.rows) removed.push({ ...r, date: r.date ? new Date(r.date) : null });
        continue;
      }
    } catch {
      /* dòng hỏng: giữ nguyên */
    }
    kept.push(line);
  }
  if (removed.length) {
    const tmp = path.join(path.dirname(file), 'orders.jsonl.tmp');
    fs.writeFileSync(tmp, kept.length ? kept.join('\n') + '\n' : '');
    fs.renameSync(tmp, file);
  }
  return removed;
}

/**
 * Đổi trạng thái các dòng order của (các) tin được reply.
 * `msgIds`: mã tin Zalo của tin được trích dẫn; `groupName`: chỉ áp cho đúng nhóm
 * (mã tin Zalo không duy nhất giữa các nhóm). Trả về các dòng ĐÃ ĐỔI (trạng thái khác trước).
 */
export function updateStatusByMsgIds(
  msgIds: string[],
  groupName: string,
  status: string,
  defaultStatus: string,
  file: string = ordersLogPath(),
): OrderRow[] {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: string[] = [];
  const changed: OrderRow[] = [];
  let dirty = false;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as { msgIds?: string[]; rows: Array<Omit<OrderRow, 'date'> & { date: string | null }> };
      if (e.msgIds?.some(id => msgIds.includes(id))) {
        for (const r of e.rows) {
          if (r.groupName !== groupName) continue;
          if ((r.status || defaultStatus) === status) continue;
          r.status = status;
          dirty = true;
          changed.push({ ...r, date: r.date ? new Date(r.date) : null });
        }
        out.push(JSON.stringify(e));
        continue;
      }
    } catch {
      /* dòng hỏng: giữ nguyên */
    }
    out.push(line);
  }
  if (dirty) {
    const tmp = path.join(path.dirname(file), 'orders.jsonl.tmp');
    fs.writeFileSync(tmp, out.join('\n') + '\n');
    fs.renameSync(tmp, file);
  }
  return changed;
}
