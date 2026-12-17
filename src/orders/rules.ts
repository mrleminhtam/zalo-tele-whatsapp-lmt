import fs from 'node:fs';
import path from 'node:path';
import { orderRulesPath } from './paths.js';

/* ───────────────────────── Kiểu dữ liệu cấu hình ───────────────────────── */

export interface FieldRule {
  /** Tên trường (chữ, số, gạch dưới). Dùng trong cột: "source": "field.<name>" */
  name: string;
  /** Biểu thức chính quy (không phân biệt hoa/thường) */
  pattern: string;
  /** Tìm trong: toàn bộ tin (message) / dòng đầu (header) / từng dòng hàng (item) */
  scope: 'message' | 'header' | 'item';
  /** Nhóm lấy giá trị (mặc định 1, nếu pattern không có nhóm thì lấy cả đoạn khớp) */
  group?: number;
  transform?: 'upper' | 'lower' | 'trim';
}

export interface ColumnRule {
  /** Cột Excel, vd "A", "AD" */
  col: string;
  /** Tiêu đề (chỉ ghi vào dòng 3 nếu ô tiêu đề đang trống) */
  header: string;
  /** Nguồn dữ liệu: xem SOURCES hoặc "field.<tên trường>" */
  source: string;
  hidden?: boolean;
}

export interface ActionRule {
  name: string;
  /** Tin reply bắt đầu bằng một trong các từ khoá này thì kích hoạt */
  keywords: string[];
  /** Trạng thái gán cho đơn được reply */
  status: string;
  /** Hành động phản hồi tin nhắn (tùy chọn, không cần AI):
   *  - 'none': chỉ đổi trạng thái Excel
   *  - 'echo_strip_price': gửi lại y hệt đơn hàng nhưng xóa giá
   *  - 'template': gửi theo mẫu replyTemplate
   */
  replyMode?: 'none' | 'echo_strip_price' | 'template';
  replyTemplate?: string;
  targetGroupId?: string;
}

export interface OrderRules {
  version: 1;
  trigger: { keywords: string[]; tolerance: number; exclude: string[] };
  skipLines: string[];
  warehousePattern?: string;
  itemPattern?: string;
  fields: FieldRule[];
  columns: ColumnRule[];
  defaultStatus: string;
  actions: ActionRule[];
  excludeFromTotals: string[];
}

export const SOURCES = [
  'date', 'groupName', 'orderName', 'spec', 'qty', 'price',
  'buyer', 'sender', 'warehouse', 'status', 'rowId', 'source',
] as const;

export const DEFAULT_RULES: OrderRules = {
  version: 1,
  trigger: { keywords: ['xuất kho'], tolerance: 2, exclude: ['khẩu'] },
  skipLines: ['bsx', 'bks', 'biển số', 'xe', 'lệnh', 'tài xế', 'lái xe', 'sđt', 'dt', 'ghi chú', 'note', 'người nhận', 'nơi nhận'],
  fields: [
    {
      name: 'sauBienSo',
      scope: 'message',
      pattern: '(?:biển\\s*số(?:\\s*xe)?|bsx|bks)\\s*[:\\-]?\\s*[A-Z0-9.\\-]+(?:\\s+[0-9.\\-]+)?\\s*[(\\-]?\\s*([^)\\n]+)',
      transform: 'trim',
    },
  ],
  columns: [
    { col: 'A', header: 'Ngày báo đơn', source: 'date' },
    { col: 'B', header: 'Tên nhóm Zalo', source: 'groupName' },
    { col: 'C', header: 'Đơn hàng báo', source: 'orderName' },
    { col: 'D', header: 'Quy cách thùng', source: 'spec' },
    { col: 'E', header: 'Số lượng', source: 'qty' },
    { col: 'F', header: 'Đơn giá báo', source: 'price' },
    { col: 'G', header: 'Tên người mua xuất hóa đơn', source: 'field.sauBienSo' },
    { col: 'H', header: 'Người báo lệnh', source: 'sender' },
    { col: 'I', header: 'Mã kho', source: 'warehouse' },
    { col: 'AD', header: 'Trạng thái', source: 'status' },
    { col: 'AE', header: 'Mã dòng (hệ thống, đừng xoá)', source: 'rowId', hidden: true },
    { col: 'AF', header: 'Nguồn', source: 'source' },
  ],
  defaultStatus: 'Mới',
  actions: [
    { name: 'huy', keywords: ['huỷ đơn', 'hủy đơn', 'huỷ', 'hủy'], status: 'Đã huỷ' },
    { name: 'chot', keywords: ['chốt đơn', 'ok chốt', 'đã chốt', 'chốt'], status: 'Đã chốt' },
  ],
  excludeFromTotals: ['Đã huỷ'],
};

/** Nội dung hướng dẫn nằm ngay trong file (các khoá bắt đầu bằng "_" bị bỏ qua khi đọc). */
const HELP = {
  gioiThieu: 'File cấu hình bot "Xuất kho → Excel". Sửa bằng Notepad (lưu UTF-8), rồi gửi lại cho bot kèm chú thích /orderconfig.',
  trigger: 'keywords: từ khoá mở đầu tin báo đơn (chấp nhận gõ sai tối đa "tolerance" ký tự). exclude: từ làm tin KHÔNG tính là báo đơn.',
  skipLines: 'Dòng bắt đầu bằng các chữ này sẽ không bị coi là dòng hàng (biển số xe, lệnh…).',
  warehousePattern: 'Tuỳ chọn. Biểu thức chính quy tìm mã kho trong dòng đầu (lấy nhóm 1). Mặc định: chữ + số như av2, AV 4.',
  itemPattern: 'Tuỳ chọn. Biểu thức chính quy cho 1 dòng hàng, dùng nhóm đặt tên (?<name>…)(?<spec>…)(?<qty>…)(?<price>…). Bỏ trống = dùng cách đọc mặc định "tên (quy cách) x số lượng x đơn giá".',
  fields: 'Thêm trường dữ liệu riêng. scope: "message" (cả tin) | "header" (dòng đầu) | "item" (mỗi dòng hàng). Xem ví dụ ở mục _viDu_themCotBienSoXe bên dưới (copy vào fields và columns để dùng).',
  columns: 'Mỗi phần tử = 1 cột Excel. source: ' + SOURCES.join(', ') + ', hoặc field.<tên trường>. Cột mới chỉ áp cho dòng ghi từ giờ trở đi. Đừng đổi cột rowId và status nếu muốn bot còn tìm được dòng để huỷ/chốt/xoá.',
  actions: 'Reply (trả lời) vào đúng tin xuất kho bằng từ khoá ở đây thì đơn đổi sang "status". Thêm hành động mới bằng cách thêm 1 phần tử.',
  excludeFromTotals: 'Các trạng thái KHÔNG cộng vào tổng của /order (vd đơn huỷ).',
};

/* ───────────────────────── Kiểm tra hợp lệ ───────────────────────── */

export type ValidateResult = { ok: true; rules: OrderRules } | { ok: false; errors: string[] };

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const strList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function checkRegex(p: unknown, where: string, errors: string[]): void {
  if (!isStr(p)) { errors.push(`${where}: phải là chuỗi biểu thức chính quy`); return; }
  try { new RegExp(p, 'i'); } catch (e) { errors.push(`${where}: biểu thức lỗi (${(e as Error).message})`); }
}

export function validateRules(raw: unknown): ValidateResult {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['Nội dung file phải là một đối tượng JSON { ... }'] };
  }
  const o = raw as Record<string, any>;

  const t = o.trigger;
  if (typeof t !== 'object' || t === null) errors.push('Thiếu "trigger"');
  else {
    if (!strList(t.keywords) || !t.keywords.length) errors.push('trigger.keywords: cần ít nhất 1 từ khoá (chuỗi)');
    if (!Number.isInteger(t.tolerance) || t.tolerance < 0 || t.tolerance > 3) errors.push('trigger.tolerance: số nguyên 0–3');
    if (t.exclude !== undefined && !Array.isArray(t.exclude)) errors.push('trigger.exclude: phải là danh sách');
  }
  if (!strList(o.skipLines ?? [])) errors.push('skipLines: phải là danh sách chuỗi');
  if (o.warehousePattern !== undefined) checkRegex(o.warehousePattern, 'warehousePattern', errors);
  if (o.itemPattern !== undefined) checkRegex(o.itemPattern, 'itemPattern', errors);

  const fieldNames = new Set<string>();
  if (!Array.isArray(o.fields ?? [])) errors.push('fields: phải là danh sách');
  else (o.fields ?? []).forEach((f: any, i: number) => {
    const w = `fields[${i + 1}]`;
    if (!f || typeof f.name !== 'string' || !/^[A-Za-z0-9_]+$/.test(f.name)) errors.push(`${w}.name: chỉ chữ không dấu, số, gạch dưới`);
    else if (fieldNames.has(f.name)) errors.push(`${w}.name: trùng tên "${f.name}"`);
    else fieldNames.add(f.name);
    checkRegex(f?.pattern, `${w}.pattern`, errors);
    if (!['message', 'header', 'item'].includes(f?.scope)) errors.push(`${w}.scope: message | header | item`);
    if (f?.group !== undefined && (!Number.isInteger(f.group) || f.group < 0 || f.group > 9)) errors.push(`${w}.group: số 0–9`);
    if (f?.transform !== undefined && !['upper', 'lower', 'trim'].includes(f.transform)) errors.push(`${w}.transform: upper | lower | trim`);
  });

  if (!Array.isArray(o.columns) || !o.columns.length) errors.push('columns: cần ít nhất 1 cột');
  else {
    const seen = new Set<string>();
    o.columns.forEach((c: any, i: number) => {
      const w = `columns[${i + 1}]`;
      if (!c || typeof c.col !== 'string' || !/^[A-Z]{1,3}$/.test(c.col)) errors.push(`${w}.col: chữ cái viết hoa như A, AD`);
      else if (seen.has(c.col)) errors.push(`${w}.col: trùng cột ${c.col}`);
      else seen.add(c.col);
      if (!isStr(c?.header)) errors.push(`${w}.header: cần tiêu đề`);
      const src = c?.source;
      const okSource = typeof src === 'string' && ((SOURCES as readonly string[]).includes(src) || (src.startsWith('field.') && fieldNames.has(src.slice(6))));
      if (!okSource) errors.push(`${w}.source: "${src}" không hợp lệ (dùng ${SOURCES.join(', ')} hoặc field.<tên trường đã khai báo>)`);
    });
  }

  if (!isStr(o.defaultStatus)) errors.push('defaultStatus: cần một chuỗi (vd "Mới")');
  if (!Array.isArray(o.actions ?? [])) errors.push('actions: phải là danh sách');
  else (o.actions ?? []).forEach((a: any, i: number) => {
    const w = `actions[${i + 1}]`;
    if (!isStr(a?.name)) errors.push(`${w}.name: cần tên`);
    if (!strList(a?.keywords) || !a.keywords.length) errors.push(`${w}.keywords: cần ít nhất 1 từ khoá`);
    if (!isStr(a?.status)) errors.push(`${w}.status: cần trạng thái`);
    if (a?.replyMode !== undefined && !['none', 'echo_strip_price', 'template'].includes(a.replyMode)) {
      errors.push(`${w}.replyMode: none | echo_strip_price | template`);
    }
  });
  if (!strList(o.excludeFromTotals ?? [])) errors.push('excludeFromTotals: phải là danh sách chuỗi');

  if (errors.length) return { ok: false, errors };
  const rules: OrderRules = {
    version: 1,
    trigger: { keywords: o.trigger.keywords, tolerance: o.trigger.tolerance, exclude: o.trigger.exclude ?? [] },
    skipLines: o.skipLines ?? [],
    warehousePattern: o.warehousePattern,
    itemPattern: o.itemPattern,
    fields: o.fields ?? [],
    columns: o.columns,
    defaultStatus: o.defaultStatus,
    actions: o.actions ?? [],
    excludeFromTotals: o.excludeFromTotals ?? [],
  };
  return { ok: true, rules };
}

/* ───────────────────────── Đọc / ghi file (nạp nóng) ───────────────────────── */

let cache: { file: string; mtime: number; rules: OrderRules } | null = null;
let lastBad = '';

/** Quy tắc đang dùng. Sửa file là có hiệu lực ngay, không cần khởi động lại bot. */
export function getRules(projectRoot?: string): OrderRules {
  const file = orderRulesPath(projectRoot);
  try {
    const st = fs.statSync(file);
    if (cache && cache.file === file && cache.mtime === st.mtimeMs) return cache.rules;
    const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    const v = validateRules(JSON.parse(text));
    if (v.ok) {
      cache = { file, mtime: st.mtimeMs, rules: v.rules };
      lastBad = '';
      return v.rules;
    }
    const key = `${file}:${st.mtimeMs}`;
    if (lastBad !== key) { lastBad = key; console.error('[Orders] order-rules.json không hợp lệ, dùng bản trước đó:', v.errors.join('; ')); }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      const key = `${file}:err:${String(err)}`;
      if (lastBad !== key) { lastBad = key; console.error('[Orders] Không đọc được order-rules.json, dùng bản trước đó:', err); }
    }
  }
  return (cache && cache.file === file ? cache.rules : null) ?? DEFAULT_RULES;
}

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

function backupExisting(file: string): string | null {
  if (!fs.existsSync(file)) return null;
  const bak = path.join(path.dirname(file), `order-rules.bak-${stamp()}.json`);
  fs.copyFileSync(file, bak);
  return path.basename(bak);
}

/** Ví dụ thêm cột "Biển số xe" lấy từ dòng "Bsx: ..." (chỉ để tham khảo, không có tác dụng). */
const EXAMPLE = {
  fields: [{ name: 'bienSo', scope: 'message', pattern: 'Bsx[:\\s]*([^\\n(]+)', transform: 'upper' }],
  columns: [{ col: 'AG', header: 'Biển số xe', source: 'field.bienSo' }],
};

export function defaultRulesText(): string {
  return JSON.stringify({ _huongDan: HELP, '_viDu_themCotBienSoXe': EXAMPLE, ...DEFAULT_RULES }, null, 2) + '\n';
}

/** Đảm bảo file cấu hình tồn tại (tạo bản mặc định nếu chưa có). Trả về đường dẫn. */
export function ensureRulesFile(projectRoot?: string): string {
  const file = orderRulesPath(projectRoot);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, defaultRulesText());
  }
  return file;
}

export type ApplyResult =
  | { ok: true; rules: OrderRules; backup: string | null }
  | { ok: false; errors: string[] };

/** Kiểm tra object cấu hình và lưu xuống order-rules.json (có sao lưu bản cũ). */
export function applyRulesObject(obj: unknown, projectRoot?: string): ApplyResult {
  const v = validateRules(obj);
  if (!v.ok) return v;
  const file = orderRulesPath(projectRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backup = backupExisting(file);
  const toSave = (typeof obj === 'object' && obj !== null && '_huongDan' in (obj as Record<string, unknown>))
    ? obj
    : { _huongDan: HELP, '_viDu_themCotBienSoXe': EXAMPLE, ...v.rules };
  fs.writeFileSync(file, JSON.stringify(toSave, null, 2) + '\n');
  cache = null;
  return { ok: true, rules: v.rules, backup };
}

/** Kiểm tra nội dung file gửi lên; hợp lệ mới ghi (có sao lưu bản cũ). */
export function applyRulesText(rawText: string, projectRoot?: string): ApplyResult {
  let obj: unknown;
  try {
    obj = JSON.parse(rawText.replace(/^﻿/, ''));
  } catch (e) {
    return { ok: false, errors: [`Không đọc được JSON: ${(e as Error).message}. Hay gặp: thiếu dấu phẩy, thừa dấu phẩy cuối dòng, quên đóng ngoặc/nháy.`] };
  }
  const v = validateRules(obj);
  if (!v.ok) return v;
  const file = orderRulesPath(projectRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backup = backupExisting(file);
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  cache = null;
  return { ok: true, rules: v.rules, backup };
}

export function resetRules(projectRoot?: string): { backup: string | null } {
  const file = orderRulesPath(projectRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backup = backupExisting(file);
  fs.writeFileSync(file, defaultRulesText());
  cache = null;
  return { backup };
}
