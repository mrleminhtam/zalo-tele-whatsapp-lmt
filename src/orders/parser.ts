/**
 * Phân tích tin nhắn báo đơn (mặc định "Xuất kho …") thành các dòng cho bảng Excel.
 * Mọi quy tắc lấy từ OrderRules (file order-rules.json), mặc định giống hành vi ban đầu.
 *
 * Ví dụ tin:
 *   Xuất kho av2-12.11
 *   Sản phẩm mẫu A (10kg/th) x 10th x 17.5
 *   Bsx: 29A 12345 (Công ty ABC)
 *   Lệnh xuất kho mẫu
 */
import { DEFAULT_RULES, type OrderRules } from './rules.js';

export interface OrderItem {
  /** Cột "Đơn hàng báo" – tên hàng ghi trong tin */
  name: string;
  /** Cột "Quy cách thùng" – vd "10kg/th" ('' nếu thiếu) */
  spec: string;
  /** Cột "Số lượng" – vd "10th" ('' nếu thiếu) */
  qty: string;
  /** Cột "Đơn giá báo" – vd 17.5 (null nếu thiếu) */
  price: number | null;
  /** Trường tuỳ chỉnh phạm vi "item" */
  extra: Record<string, string>;
}

export interface ParsedOrder {
  /** Cột "Mã kho" – vd "AV2" ('' nếu thiếu) */
  warehouse: string;
  /** Ngày ghi trong nội dung tin (null nếu thiếu/không hợp lệ) */
  date: { day: number; month: number; year: number } | null;
  items: OrderItem[];
  /** Trường tuỳ chỉnh phạm vi "message" và "header" */
  extra: Record<string, string>;
}

export interface OrderRow {
  date: Date | null;
  groupName: string;
  orderName: string;
  spec: string;
  qty: string;
  price: number | null;
  buyer: string;
  sender: string;
  warehouse: string;
  /** Trạng thái đơn (Mới / Đã chốt / Đã huỷ …). Dữ liệu cũ chưa có → coi như trạng thái mặc định */
  status?: string;
  /** Mã dòng duy nhất: "<mã tin Zalo>:<số thứ tự dòng hàng>" */
  rowId?: string;
  /** Giá trị các trường tuỳ chỉnh */
  extra?: Record<string, string>;
  /** Nguồn tin: "Zalo" | "WhatsApp" (dữ liệu cũ chưa có → Zalo) */
  source?: string;
}

/** Bỏ dấu tiếng Việt, về chữ thường. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

function levenshtein(a: string, b: string): number {
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/**
 * Dòng có BẮT ĐẦU bằng một trong các từ khoá không (bỏ dấu, không phân biệt hoa/thường,
 * viết liền/cách đều được, chịu sai chính tả tối đa `tolerance` ký tự với từ khoá dài ≥ 5 ký tự).
 * Trả về phần còn lại của dòng (đã bỏ dấu, chữ thường) hoặc null nếu không khớp.
 */
export function matchKeywords(line: string, keywords: string[], tolerance: number, exclude: string[] = []): string | null {
  const n = normalize(line).replace(/^[^a-z0-9]+/, '');
  const re = /[^\s:,.\-–—]+/g;
  const tokens: { text: string; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(n)) && tokens.length < 4) tokens.push({ text: m[0], end: m.index + m[0].length });
  if (!tokens.length) return null;
  const ex = exclude.map(x => normalize(x).replace(/[^a-z0-9]/g, '')).filter(Boolean);

  for (const kw of keywords) {
    const key = normalize(kw).replace(/[^a-z0-9]/g, '');
    if (!key) continue;
    const tol = key.length < 5 ? 0 : Math.min(tolerance, Math.floor(key.length / 3));
    for (let k = tokens.length; k >= 1; k--) {
      const cand = tokens.slice(0, k).map(t => t.text).join('');
      if (Math.abs(cand.length - key.length) > tol) continue;
      if (ex.some(x => cand.includes(x))) continue;
      if (levenshtein(cand, key) <= tol) return n.slice(tokens[k - 1].end);
    }
  }
  return null;
}

/** Dòng đầu có phải tin báo đơn không (theo rules.trigger). Trả về phần còn lại hoặc null. */
export function matchHeader(firstLine: string, rules: OrderRules = DEFAULT_RULES): string | null {
  return matchKeywords(firstLine, rules.trigger.keywords, rules.trigger.tolerance, rules.trigger.exclude);
}

/* ───────────────────────── Trường tuỳ chỉnh ───────────────────────── */

const reCache = new Map<string, RegExp>();
function re(p: string): RegExp {
  let r = reCache.get(p);
  if (!r) reCache.set(p, (r = new RegExp(p, 'i')));
  return r;
}

function extractFields(rules: OrderRules, scope: 'message' | 'header' | 'item', text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of rules.fields) {
    if (f.scope !== scope) continue;
    const m = re(f.pattern).exec(text);
    if (!m) continue;
    let v = (m[f.group ?? 1] ?? m[0] ?? '').trim().replace(/[\s,;.:]+$/, '');
    if (f.transform === 'upper') v = v.toUpperCase();
    else if (f.transform === 'lower') v = v.toLowerCase();
    if (v) out[f.name] = v;
  }
  return out;
}

/* ───────────────────────── Dòng đầu: mã kho + ngày ───────────────────────── */

function parseHeaderRest(rest: string, now: Date, rules: OrderRules): Pick<ParsedOrder, 'warehouse' | 'date'> {
  let warehouse = '';
  let r = rest;
  const wre = rules.warehousePattern ? re(rules.warehousePattern) : /\b([a-z]{1,4})\s?(\d{1,3})\b/;
  const w = wre.exec(r);
  if (w) {
    warehouse = (rules.warehousePattern ? (w[1] ?? w[0]) : w[1] + w[2]).replace(/\s+/g, '').toUpperCase();
    r = r.slice(0, w.index) + ' ' + r.slice(w.index + w[0].length);
  }

  let date: ParsedOrder['date'] = null;
  const d = r.match(/(\d{1,2})\s*[.\/-]\s*(\d{1,2})(?:\s*[.\/-]\s*(\d{2,4}))?/);
  if (d) {
    const day = Number(d[1]);
    const month = Number(d[2]);
    let year: number;
    if (d[3]) {
      year = Number(d[3]);
      if (year < 100) year += 2000;
    } else {
      // Tin không ghi năm: lấy năm hiện tại; nếu ngày đó rơi vào tương lai xa
      // (vd báo ngày 30.12 trong tháng 1) thì lùi về năm trước.
      year = now.getFullYear();
      const guess = new Date(year, month - 1, day);
      if (guess.getTime() - now.getTime() > 31 * 24 * 3600 * 1000) year -= 1;
    }
    const valid = new Date(Date.UTC(year, month - 1, day));
    if (valid.getUTCFullYear() === year && valid.getUTCMonth() === month - 1 && valid.getUTCDate() === day) {
      date = { day, month, year };
    }
  }
  return { warehouse, date };
}

/* ───────────────────────── Dòng hàng ───────────────────────── */

function isSkipped(line: string, rules: OrderRules): boolean {
  const n = normalize(line).trim();
  return rules.skipLines.some(k => {
    const key = normalize(k).trim();
    return key !== '' && n.startsWith(key) && !/[a-z0-9]/.test(n[key.length] ?? ' ');
  });
}

function parseQty(part: string): { num: number; unit: string; text: string } | null {
  const m = part.trim().match(/^(\d+(?:[.,]\d+)?)\s*([^\d\s]*)/);
  if (!m) return null;
  const num = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(num)) return null;
  const unit = m[2].toLowerCase();
  return { num, unit, text: m[1] + unit };
}

/** Phân tích 1 dòng hàng: mặc định "<tên hàng> (<quy cách>) x <số lượng> x <đơn giá>". */
export function parseItemLine(raw: string, rules: OrderRules = DEFAULT_RULES): OrderItem | null {
  const original = raw.trim().replace(/^[\s\-•*+·]+/, '').replace(/^\d+[.)]\s+/, '');
  if (!original) return null;
  if (isSkipped(original, rules)) return null;
  const extra = extractFields(rules, 'item', original);

  // Người dùng tự định nghĩa mẫu dòng hàng
  if (rules.itemPattern) {
    const m = re(rules.itemPattern).exec(original);
    const g = m?.groups;
    if (!m || !g?.name) return null;
    const q = g.qty ? parseQty(g.qty) : null;
    const price = g.price ? Number(g.price.replace(',', '.')) : NaN;
    return {
      name: g.name.trim(),
      spec: (g.spec ?? '').trim(),
      qty: q ? q.text : (g.qty ?? '').trim(),
      price: Number.isFinite(price) ? price : null,
      extra,
    };
  }

  // Che nội dung trong ngoặc để "x" bên trong không bị tách nhầm
  let spec = '';
  const line = original.replace(/[(\[]([^)\]]*)[)\]]/, (_m, inner: string) => {
    spec = inner.trim();
    return '\u0000';
  });

  const parts = line.split(/(?<=[\s\u0000)\d])[x×]\s*(?=\d)|(?<=\d[a-zA-Z]{1,6})[x×]\s*(?=\d)/i);
  const name = parts[0].replace(/\u0000/g, ' ').replace(/[\s:,;\-–]+$/, '').replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(name)) return null;

  const nums = parts.slice(1).map(parseQty).filter((x): x is NonNullable<typeof x> => x !== null);
  if (!nums.length && !spec) return null; // dòng chữ thường (không có số liệu) → bỏ

  let qty = '';
  let price: number | null = null;
  if (nums.length >= 2) {
    qty = nums[0].text;
    price = nums[1].num;
  } else if (nums.length === 1) {
    const only = nums[0];
    if (only.unit) qty = only.text; // "10th" → số lượng
    else if (/[.,]/.test(only.text)) price = only.num; // "17.5" → đơn giá
    else qty = only.text; // "10" → số lượng
  }
  return { name, spec, qty, price, extra };
}

/**
 * Trả về null nếu tin KHÔNG bắt đầu bằng từ khoá báo đơn hoặc không có dòng hàng nào.
 */
export function parseOrderMessage(text: string, now: Date = new Date(), rules: OrderRules = DEFAULT_RULES): ParsedOrder | null {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;

  const rest = matchHeader(lines[0], rules);
  if (rest === null) return null;

  const head = parseHeaderRest(rest, now, rules);
  const items = lines
    .slice(1)
    .map(l => parseItemLine(l, rules))
    .filter((x): x is OrderItem => x !== null);
  if (!items.length) return null;

  const extra = { ...extractFields(rules, 'message', text), ...extractFields(rules, 'header', lines[0]) };
  return { ...head, items, extra };
}

/** Tên người mua = phần sau dấu "-" cuối cùng của tên nhóm ('' nếu không có dấu "-"). */
export function buyerFromGroupName(groupName: string): string {
  const i = groupName.lastIndexOf('-');
  return i < 0 ? '' : groupName.slice(i + 1).trim();
}

export function buildOrderRows(
  parsed: ParsedOrder,
  groupName: string,
  sender: string,
  rules: OrderRules = DEFAULT_RULES,
  msgId: string = `t${Date.now()}`,
  source: string = 'Zalo',
): OrderRow[] {
  const date = parsed.date ? new Date(Date.UTC(parsed.date.year, parsed.date.month - 1, parsed.date.day)) : null;
  const buyer = buyerFromGroupName(groupName);
  return parsed.items.map((it, i) => ({
    date,
    groupName,
    orderName: it.name,
    spec: it.spec,
    qty: it.qty,
    price: it.price,
    buyer,
    sender,
    warehouse: parsed.warehouse,
    status: rules.defaultStatus,
    rowId: `${msgId}:${i + 1}`,
    source,
    extra: { ...parsed.extra, ...it.extra },
  }));
}
