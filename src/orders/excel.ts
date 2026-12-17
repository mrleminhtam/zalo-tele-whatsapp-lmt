import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { OrderRow } from './parser.js';
import { orderXlsxPath, orderTemplatePath, ordersLogPath } from './paths.js';
import { activeRows, groupByItem, fmtQty, fmtNum } from './report.js';
import { loadOrderRows, type StoredRow } from './store.js';
import { rowMatches } from './rowmatch.js';
import { cellValue } from './rowfmt.js';
import { getRules, type ColumnRule, type OrderRules } from './rules.js';

const HEADER_ROW = 3; // dòng 3 là tiêu đề
const FIRST_DATA_ROW = 4; // dữ liệu từ dòng 4

export { orderXlsxPath };
const templatePath = orderTemplatePath;

/** Ghi tuần tự để 2 việc xảy ra cùng lúc không đè file của nhau. */
let queue: Promise<void> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>, fallback: T, what: string): Promise<T> {
  let result: T = fallback;
  const run = queue.then(async () => { result = await job(); });
  queue = run.catch(err => { console.error(`[Orders] ${what} thất bại:`, err); });
  return run.then(() => result, () => fallback);
}

const DEFAULT_BOT_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const;

/** Đồng bộ tiêu đề tất cả cột theo đúng cấu hình hiện tại (kể cả sửa tiêu đề cột cũ, thêm/xoá cột, ẩn/hiện cột). */
function ensureHeaders(ws: ExcelJS.Worksheet, columns: ColumnRule[]): void {
  const headerRow = ws.getRow(HEADER_ROW);
  const configuredCols = new Set(columns.map(c => c.col.toUpperCase()));

  // Lấy style mẫu từ một ô tiêu đề có sẵn trong template (ưu tiên cột B để không dính numFmt ngày của cột A)
  const sampleStyle = headerRow.getCell('B').style;

  // Nếu người dùng đã xoá một trong các cột mặc định A..I khỏi cấu hình thì xoá tiêu đề cũ của cột đó
  for (const defCol of DEFAULT_BOT_COLS) {
    if (!configuredCols.has(defCol)) {
      headerRow.getCell(defCol).value = null;
    }
  }

  for (const c of columns) {
    const cell = headerRow.getCell(c.col);
    const wasEmpty = cell.value === null || cell.value === undefined || cell.value === '';
    if (wasEmpty) {
      try {
        const left = headerRow.getCell(Math.max(1, ws.getColumn(c.col).number - 1));
        const baseStyle = (left && left.style && Object.keys(left.style).length ? left.style : sampleStyle) || {};
        const { numFmt: _ignoreFmt, ...visualStyle } = baseStyle as ExcelJS.Style & { numFmt?: string };
        cell.style = { ...visualStyle };
      } catch { /* không copy được định dạng thì thôi */ }
    }
    cell.value = c.header;
    ws.getColumn(c.col).hidden = Boolean(c.hidden);
  }
  headerRow.commit();
}

function writeRow(ws: ExcelJS.Worksheet, r: number, item: OrderRow, rules: OrderRules, styleRowNo: number): void {
  const row = ws.getRow(r);
  const styleSrc = ws.getRow(styleRowNo);
  for (const c of rules.columns) {
    const cell = row.getCell(c.col);
    const val = cellValue(item, c.source, rules.defaultStatus);
    const srcStyle = styleSrc.getCell(c.col).style || {};
    cell.style = { ...srcStyle };
    if (val instanceof Date) {
      if (!cell.numFmt || cell.numFmt === '@') cell.numFmt = 'dd/mm/yyyy';
    } else if (typeof val === 'string' && cell.numFmt && /[dmy]/i.test(cell.numFmt)) {
      cell.numFmt = '@';
    }
    cell.value = val;
  }
  row.commit();
}

function isEmptyRow(ws: ExcelJS.Worksheet, r: number, rules: OrderRules): boolean {
  const row = ws.getRow(r);
  for (const c of rules.columns) {
    const v = row.getCell(c.col).value;
    if (v !== null && v !== undefined && v !== '') return false;
  }
  return true;
}

/** Tìm dòng Excel của một order: theo cột "rowId" nếu có, không thì so khớp nội dung (dữ liệu cũ). */
function findRow(ws: ExcelJS.Worksheet, item: OrderRow, rules: OrderRules): number {
  const idCol = rules.columns.find(c => c.source === 'rowId');
  if (item.rowId && idCol) {
    for (let r = ws.rowCount; r >= FIRST_DATA_ROW; r--) {
      const v = ws.getRow(r).getCell(idCol.col).value;
      if (v !== null && v !== undefined && String(v) === item.rowId) return r;
    }
  }
  for (let r = ws.rowCount; r >= FIRST_DATA_ROW; r--) {
    const row = ws.getRow(r);
    if (rowMatches(c => row.getCell(c).value, item)) return r;
  }
  return 0;
}

async function saveAtomic(wb: ExcelJS.Workbook, file: string): Promise<void> {
  // Ghi ra file tạm rồi đổi tên để không hỏng file nếu bị ngắt giữa chừng
  const tmp = file + '.tmp';
  await wb.xlsx.writeFile(tmp);
  fs.renameSync(tmp, file);
}

/* ───────────────────────── Ghi thêm dòng ───────────────────────── */

export function appendOrderRows(rows: OrderRow[]): Promise<void> {
  return enqueue(() => doAppend(rows), undefined, 'Ghi Excel');
}

async function doAppend(rows: OrderRow[]): Promise<void> {
  const rules = getRules();
  const file = orderXlsxPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  // File chưa có (lần đầu, hoặc bạn đã xoá để làm lại): tạo từ mẫu rồi ghi lại TOÀN BỘ nhật ký
  // orders.jsonl (đã gồm cả dòng đang xử lý) nên không mất và không bị ghi trùng.
  const fresh = !fs.existsSync(file);
  if (fresh) {
    fs.copyFileSync(templatePath(), file);
    const all = loadOrderRows();
    if (all.length) rows = all;
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  ensureHeaders(ws, rules.columns);

  let r = FIRST_DATA_ROW;
  while (!isEmptyRow(ws, r, rules)) r++;
  for (const item of rows) {
    writeRow(ws, r, item, rules, Math.max(FIRST_DATA_ROW, r - 1)); // định dạng ô giống dòng liền trước
    r++;
  }
  await saveAtomic(wb, file);
}

/* ───────────────────────── Xoá dòng (tin bị thu hồi) ───────────────────────── */

/** Trả về số dòng đã xoá khỏi file Excel. */
export function removeOrderRows(rows: OrderRow[]): Promise<number> {
  return enqueue(() => doRemove(rows), 0, 'Xoá dòng Excel');
}

async function doRemove(rows: OrderRow[]): Promise<number> {
  const file = orderXlsxPath();
  if (!fs.existsSync(file)) return 0;
  const rules = getRules();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];

  let removed = 0;
  for (const item of rows) {
    const r = findRow(ws, item, rules);
    if (r) { ws.spliceRows(r, 1); removed++; }
  }
  if (removed) await saveAtomic(wb, file);
  return removed;
}

/* ───────────────────────── Đổi trạng thái (huỷ / chốt) ───────────────────────── */

/** Ghi trạng thái mới vào cột "status". Trả về số dòng đã cập nhật trong Excel. */
export function setStatusInXlsx(rows: OrderRow[], status: string): Promise<number> {
  return enqueue(() => doSetStatus(rows, status), 0, 'Cập nhật trạng thái Excel');
}

async function doSetStatus(rows: OrderRow[], status: string): Promise<number> {
  const file = orderXlsxPath();
  if (!fs.existsSync(file)) return 0;
  const rules = getRules();
  const statusCol = rules.columns.find(c => c.source === 'status');
  if (!statusCol) return 0;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  ensureHeaders(ws, rules.columns);

  let done = 0;
  for (const item of rows) {
    const r = findRow(ws, item, rules);
    if (r) { ws.getRow(r).getCell(statusCol.col).value = status; done++; }
  }
  if (done) await saveAtomic(wb, file);
  return done;
}

/* ───────────────────────── Đồng bộ lại file orders.xlsx khi đổi cấu hình cột ───────────────────────── */

/** Dựng lại file orders.xlsx trên đĩa từ template + orders.jsonl theo đúng tiêu đề & thứ tự cột mới nhất. */
export function rebuildOrderXlsx(projectRoot?: string): Promise<void> {
  return enqueue(() => doRebuild(projectRoot), undefined, 'Đồng bộ tiêu đề & cột Excel');
}

async function doRebuild(projectRoot?: string): Promise<void> {
  const file = orderXlsxPath(projectRoot);
  const logFile = ordersLogPath(projectRoot);
  if (!fs.existsSync(file) && !fs.existsSync(logFile)) return;

  const rules = getRules(projectRoot);
  const tpl = templatePath(projectRoot);
  if (!fs.existsSync(tpl)) return;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const allRows = loadOrderRows(logFile);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tpl);
  const ws = wb.worksheets[0];
  ensureHeaders(ws, rules.columns);
  allRows.forEach((item, i) => writeRow(ws, FIRST_DATA_ROW + i, item, rules, Math.max(FIRST_DATA_ROW, FIRST_DATA_ROW + i - 1)));
  await saveAtomic(wb, file);
}

/* ───────────────────────── File xuất cho /order ───────────────────────── */

/** Tạo file Excel (trong bộ nhớ): Sheet1 theo mẫu + sheet "Tổng hợp" (không tính đơn bị loại). */
export async function buildExportXlsx(rows: StoredRow[]): Promise<Buffer> {
  const rules = getRules();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templatePath());
  const ws = wb.worksheets[0];
  ensureHeaders(ws, rules.columns);
  rows.forEach((item, i) => writeRow(ws, FIRST_DATA_ROW + i, item, rules, FIRST_DATA_ROW));

  const whHeader = rules.columns.find(c => c.source === 'warehouse')?.header || 'Mã kho';
  const nameHeader = rules.columns.find(c => c.source === 'orderName')?.header || 'Đơn hàng báo';
  const qtyHeader = rules.columns.find(c => c.source === 'qty')?.header || 'Số lượng';

  const sum = wb.addWorksheet('Tổng hợp');
  sum.columns = [
    { header: whHeader, key: 'wh', width: 14 },
    { header: nameHeader, key: 'name', width: 36 },
    { header: 'Số dòng', key: 'lines', width: 10 },
    { header: qtyHeader, key: 'qty', width: 16 },
    { header: 'Ước tính (kg)', key: 'kg', width: 16 },
  ];
  sum.getRow(1).font = { bold: true };
  for (const g of groupByItem(activeRows(rows, rules))) {
    sum.addRow({ wh: g.warehouse || null, name: g.name, lines: g.lines, qty: fmtQty(g.qtyByUnit), kg: g.kg ? Number(fmtNum(g.kg)) : null });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
