import { normalize } from './parser.js';
import type { StoredRow } from './store.js';
import { dayNum, dayNumOfLocal, dayNumOfUtc, type DayNum, type Period } from './period.js';
import { DEFAULT_RULES, type OrderRules } from './rules.js';

export const PAGE_SIZE = 8;

/** Ngày tính kỳ báo cáo: ngày ghi trong tin; tin không ghi ngày thì lấy ngày bot nhận. */
export function effectiveDay(r: StoredRow): DayNum {
  return r.date ? dayNumOfUtc(r.date) : dayNumOfLocal(r.at);
}

export function filterRows(rows: StoredRow[], period: Period, groupName?: string): StoredRow[] {
  return rows
    .filter(r => {
      const d = effectiveDay(r);
      if (period.from !== null && d < period.from) return false;
      if (period.to !== null && d > period.to) return false;
      if (groupName !== undefined && r.groupName !== groupName) return false;
      return true;
    })
    .sort((a, b) => effectiveDay(a) - effectiveDay(b) || a.at.getTime() - b.at.getTime());
}

export function fmtNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** "10th" → {num:10, unit:"th"} */
export function splitQty(qty: string): { num: number; unit: string } | null {
  const m = qty.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
  return m ? { num: Number(m[1].replace(',', '.')), unit: normalize(m[2]).trim() } : null;
}

/** "10kg/th" → 10 (kg mỗi thùng) */
export function kgPerBox(spec: string): number | null {
  const m = spec.match(/(\d+(?:[.,]\d+)?)\s*kg/i);
  return m ? Number(m[1].replace(',', '.')) : null;
}

/** Ước tính khối lượng (kg) của 1 dòng: số thùng × kg/thùng, hoặc số kg nếu đơn vị là kg. */
export function rowKg(r: { qty: string; spec: string }): number | null {
  const q = splitQty(r.qty);
  if (!q) return null;
  if (q.unit === 'kg') return q.num;
  const per = kgPerBox(r.spec);
  return per !== null && q.unit.startsWith('th') ? q.num * per : null;
}

export interface Group {
  warehouse: string;
  name: string;
  lines: number;
  qtyByUnit: Record<string, number>;
  kg: number;
}

export function fmtQty(qtyByUnit: Record<string, number>): string {
  const parts = Object.entries(qtyByUnit).map(([u, n]) => `${fmtNum(n)}${u ? ' ' + u : ''}`);
  return parts.length ? parts.join(' + ') : '—';
}

function add(g: { qtyByUnit: Record<string, number>; kg: number }, r: StoredRow): void {
  const q = splitQty(r.qty);
  if (q) g.qtyByUnit[q.unit] = (g.qtyByUnit[q.unit] ?? 0) + q.num;
  g.kg += rowKg(r) ?? 0;
}

/** Gom theo (mã kho, tên hàng). */
export function groupByItem(rows: StoredRow[]): Group[] {
  const map = new Map<string, Group>();
  for (const r of rows) {
    const key = `${r.warehouse}\u0000${normalize(r.orderName)}`;
    let g = map.get(key);
    if (!g) map.set(key, (g = { warehouse: r.warehouse, name: r.orderName, lines: 0, qtyByUnit: {}, kg: 0 }));
    g.lines++;
    add(g, r);
  }
  return [...map.values()].sort((a, b) => b.kg - a.kg || b.lines - a.lines);
}

export function totals(rows: StoredRow[]): { qtyByUnit: Record<string, number>; kg: number } {
  const t = { qtyByUnit: {} as Record<string, number>, kg: 0 };
  for (const r of rows) add(t, r);
  return t;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const fmtDM = (n: DayNum) => `${String(n % 100).padStart(2, '0')}/${String(Math.floor((n % 10000) / 100)).padStart(2, '0')}`;

export function pageCount(rows: StoredRow[]): number {
  return Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
}

export const statusOf = (r: { status?: string }, rules: OrderRules): string => r.status || rules.defaultStatus;

/** Các dòng được cộng vào tổng (loại trạng thái nằm trong rules.excludeFromTotals, vd đơn huỷ). */
export function activeRows(rows: StoredRow[], rules: OrderRules): StoredRow[] {
  return rows.filter(r => !rules.excludeFromTotals.includes(statusOf(r, rules)));
}

/** Nội dung tin nhắn (HTML) cho một trang. */
export function renderReport(rows: StoredRow[], period: Period, page: number, scopeName?: string, rules: OrderRules = DEFAULT_RULES): string {
  const head = [`📦 <b>Đơn xuất kho</b> — ${esc(period.label)}`];
  if (scopeName) head.push(`📍 Nhóm: <b>${esc(cut(scopeName, 60))}</b>`);
  if (!rows.length) return [...head, '', 'Không có đơn nào trong kỳ này.'].join('\n');

  const active = activeRows(rows, rules);
  const skipped = rows.length - active.length;
  const t = totals(active);
  const lines = [...head, ''];
  let sum = `Tổng: <b>${active.length}</b> dòng · <b>${esc(fmtQty(t.qtyByUnit))}</b>${t.kg ? ` · ≈<b>${fmtNum(t.kg)} kg</b>` : ''}`;
  if (skipped) {
    const names = [...new Set(rows.filter(r => !active.includes(r)).map(r => statusOf(r, rules).toLowerCase()))];
    sum += `\n<i>(+${skipped} dòng ${esc(names.join('/'))}, không tính vào tổng)</i>`;
  }
  lines.push(sum);

  const groups = groupByItem(active);
  if (groups.length) {
    lines.push('', '<b>Theo hàng</b>');
    for (const g of groups.slice(0, 8)) {
      lines.push(`• ${g.warehouse ? esc(g.warehouse) + ' · ' : ''}${esc(cut(g.name, 40))} — ${esc(fmtQty(g.qtyByUnit))}${g.kg ? ` (≈${fmtNum(g.kg)} kg)` : ''}`);
    }
    if (groups.length > 8) lines.push(`… và ${groups.length - 8} mặt hàng khác (xem file Excel)`);
  }

  const pages = pageCount(rows);
  const p = Math.min(Math.max(1, page), pages);
  lines.push('', `<b>Chi tiết</b> (trang ${p}/${pages})`);
  rows.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE).forEach((r, i) => {
    const n = (p - 1) * PAGE_SIZE + i + 1;
    const st = statusOf(r, rules);
    const badge = st === rules.defaultStatus ? '' : `${rules.excludeFromTotals.includes(st) ? '❌' : '✅'} ${st}`;
    const main = [fmtDM(effectiveDay(r)), r.warehouse, cut(r.orderName, 40), r.spec, r.qty, r.price === null ? '' : String(r.price), badge]
      .filter(Boolean).map(esc).join(' · ');
    const who = [r.buyer && `👤 ${cut(r.buyer, 30)}`, r.sender && `✍️ ${cut(r.sender, 30)}`].filter(Boolean).map(s => esc(String(s))).join('  ');
    lines.push(`${n}. ${main}${who ? '\n    ' + who : ''}`);
  });

  const text = lines.join('\n');
  return text.length > 4000 ? text.slice(0, 3990) + '…' : text;
}

/** Tên file tải về, vd don-xuat-kho_2026-11-09_den_2026-11-15.xlsx */
export function exportFileName(period: Period, scopeName?: string): string {
  const iso = (n: DayNum) => `${Math.floor(n / 10000)}-${String(Math.floor((n % 10000) / 100)).padStart(2, '0')}-${String(n % 100).padStart(2, '0')}`;
  let range: string;
  if (period.from === null || period.to === null) range = 'tat-ca';
  else if (period.from === period.to) range = iso(period.from);
  else range = `${iso(period.from)}_den_${iso(period.to)}`;
  const scope = scopeName ? '_' + normalize(scopeName).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) : '';
  return `don-xuat-kho_${range}${scope}.xlsx`;
}

export { dayNum };
