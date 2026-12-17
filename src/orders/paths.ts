import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

function resolveProjectDataDir(projectRoot: string): string {
  let raw = 'data';
  const envPath = path.join(projectRoot, '.env');
  if (fs.existsSync(envPath)) {
    try {
      const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
      if (parsed.DATA_DIR?.trim()) raw = parsed.DATA_DIR.trim();
    } catch { /* ignore */ }
  }
  return path.isAbsolute(raw) ? raw : path.resolve(projectRoot, raw);
}

/** File Excel tích luỹ (mặc định: $DATA_DIR/orders.xlsx). */
export function orderXlsxPath(projectRoot?: string): string {
  if (projectRoot) {
    return path.join(resolveProjectDataDir(projectRoot), 'orders.xlsx');
  }
  return path.resolve(process.env.ORDER_XLSX_PATH || path.join(process.env.DATA_DIR || 'data', 'orders.xlsx'));
}

export function orderTemplatePath(projectRoot?: string): string {
  if (projectRoot) {
    return path.resolve(projectRoot, 'templates/order-template.xlsx');
  }
  return path.resolve(process.env.ORDER_TEMPLATE_PATH || 'templates/order-template.xlsx');
}

/**
 * Nhật ký JSONL: mỗi tin "xuất kho" khớp ghi 1 dòng. Đây là nguồn dữ liệu cho /order
 * (đọc nhanh, không bị khoá như file Excel đang mở).
 */
export function ordersLogPath(projectRoot?: string): string {
  return path.join(path.dirname(orderXlsxPath(projectRoot)), 'orders.jsonl');
}

/** File cấu hình quy tắc (form order, từ khoá, hành động huỷ/chốt…). */
export function orderRulesPath(projectRoot?: string): string {
  if (projectRoot && !process.env.ORDER_RULES_PATH) {
    return path.join(path.dirname(orderXlsxPath(projectRoot)), 'order-rules.json');
  }
  return path.resolve(process.env.ORDER_RULES_PATH || path.join(path.dirname(orderXlsxPath()), 'order-rules.json'));
}
