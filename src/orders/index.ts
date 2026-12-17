import fs from 'node:fs';
import path from 'node:path';
import { parseOrderMessage, buildOrderRows, matchKeywords } from './parser.js';
import { appendOrderRows, removeOrderRows, setStatusInXlsx } from './excel.js';
import { ordersLogPath } from './paths.js';
import { hasOrderMsgId, removeLogEntriesByMsgId, updateStatusByMsgIds } from './store.js';
import { getRules, type OrderRules } from './rules.js';
import { isFeatureEnabled } from '../features/config.js';

export interface OrderCapture {
  /** Tên nhóm Zalo (= tên topic, không có biểu tượng 👥) */
  groupName: string;
  /** Tên người gửi (đúng chuỗi zalo-tg in đầu tin, vd "Nhân Viên Kho") */
  sender: string;
  /** Nội dung tin text */
  text: string;
  receivedAt?: Date;
  /** Các mã tin Zalo của tin này (msgId, realMsgId, cliMsgId) — để xoá/đổi trạng thái dòng sau này */
  msgIds?: string[];
  /** Mã tin Zalo được trích dẫn (nếu tin này là reply) — dùng cho huỷ/chốt đơn */
  quotedMsgIds?: string[];
  /** Nguồn tin (mặc định "Zalo"; tin WhatsApp truyền "WhatsApp") */
  source?: string;
  /** Gửi thông báo vào topic (HTML) */
  notify?: (html: string) => unknown;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Gọi cho mỗi tin text từ Zalo. Không chặn luồng bridge: mọi lỗi chỉ log.
 *  - Tin bắt đầu bằng từ khoá báo đơn → ghi dòng order.
 *  - Tin reply một đơn bằng từ khoá huỷ/chốt → đổi trạng thái đơn đó.
 *  - Tin khác → bỏ qua.
 */
export function captureOrderMessage(cap: OrderCapture): void {
  try {
    if (!isFeatureEnabled('orders')) return;
    const rules = getRules();
    const parsed = parseOrderMessage(cap.text, cap.receivedAt ?? new Date(), rules);
    if (!parsed) {
      void applyAction(cap, rules);
      return;
    }
    const msgIds = (cap.msgIds ?? []).map(String).filter(Boolean);
    if (hasOrderMsgId(msgIds, cap.groupName)) {
      console.log(`[Orders] Bỏ qua đơn trùng mã tin (${msgIds[0] ?? '?'}) từ "${cap.groupName}"`);
      return;
    }
    const rows = buildOrderRows(parsed, cap.groupName, cap.sender, rules, msgIds[0], cap.source ?? 'Zalo');

    // Nhật ký JSONL: nguồn dữ liệu cho lệnh /order, đồng thời là bản dự phòng
    // khi file Excel đang mở (Windows khoá file) thì vẫn không mất dòng nào
    try {
      const log = ordersLogPath();
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), msgIds, rows }) + '\n');
    } catch (err) {
      console.error('[Orders] Không ghi được nhật ký dự phòng:', err);
    }

    void appendOrderRows(rows).then(() =>
      console.log(`[Orders] +${rows.length} dòng từ "${cap.groupName}"`),
    );
  } catch (err) {
    console.error('[Orders] Lỗi xử lý tin xuất kho:', err);
  }
}

/** Reply vào đúng tin xuất kho bằng từ khoá huỷ/chốt (cấu hình trong rules.actions). */
async function applyAction(cap: OrderCapture, rules: OrderRules): Promise<void> {
  try {
    const quoted = (cap.quotedMsgIds ?? []).map(String).filter(Boolean);
    if (!quoted.length || !rules.actions.length) return;
    const firstLine = cap.text.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? '';
    const action = rules.actions.find(a => matchKeywords(firstLine, a.keywords, 1) !== null);
    if (!action) return;

    const rows = updateStatusByMsgIds(quoted, cap.groupName, action.status, rules.defaultStatus);
    if (!rows.length) return; // reply vào tin không phải đơn, hoặc đơn đã ở trạng thái này
    const inExcel = await setStatusInXlsx(rows, action.status);
    console.log(`[Orders] "${action.name}": ${rows.length} dòng → ${action.status} (Excel: ${inExcel})`);

    const icon = rules.excludeFromTotals.includes(action.status) ? '❌' : '✅';
    const warn = inExcel < rows.length ? '\n⚠️ <i>Không cập nhật được trạng thái trong file Excel (đang mở hoặc đã sửa tay), hãy kiểm tra lại.</i>' : '';
    // Chờ một chút để tin "huỷ/chốt" của khách hiện trong topic trước thông báo của bot
    setTimeout(() => {
      void Promise.resolve(cap.notify?.(`${icon} Đã chuyển <b>${rows.length}</b> dòng order sang <b>${esc(action.status)}</b>.${warn}`)).catch(() => undefined);
    }, 1200);
  } catch (err) {
    console.error('[Orders] Lỗi xử lý huỷ/chốt đơn:', err);
  }
}

/**
 * Tin Zalo bị thu hồi → xoá các dòng order sinh ra từ tin đó (nhật ký + file Excel).
 * Gọi lại nhiều lần với cùng mã tin là an toàn (lần sau không còn gì để xoá).
 */
export async function handleOrderRecall(msgId: string): Promise<{ removed: number; excelMissing: boolean }> {
  try {
    if (!isFeatureEnabled('orders') || !msgId) return { removed: 0, excelMissing: false };
    const rows = removeLogEntriesByMsgId(String(msgId));
    if (!rows.length) return { removed: 0, excelMissing: false };
    const inExcel = await removeOrderRows(rows);
    console.log(`[Orders] Tin ${msgId} bị thu hồi: xoá ${rows.length} dòng (Excel: ${inExcel})`);
    return { removed: rows.length, excelMissing: inExcel < rows.length };
  } catch (err) {
    console.error('[Orders] Lỗi xoá order của tin thu hồi:', err);
    return { removed: 0, excelMissing: false };
  }
}
