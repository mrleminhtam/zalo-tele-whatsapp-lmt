import { parseOrderMessage, buildOrderRows, matchKeywords } from './parser.js';
import { cellValue } from './rowfmt.js';
import { getRules, type OrderRules } from './rules.js';

export interface PreviewCell {
  col: string;
  header: string;
  source: string;
  value: string | number | null;
}

export interface PreviewActionMatch {
  name: string;
  status: string;
}

export interface OrderParsePreview {
  matchedOrder: boolean;
  matchedAction: PreviewActionMatch | null;
  warehouse: string;
  parsedDate: string | null;
  extractedFields: Record<string, string>;
  rowCount: number;
  rows: Array<{
    index: number;
    cells: PreviewCell[];
  }>;
  reason?: string;
}

function formatCellVal(v: string | number | Date | null): string | number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    const d = String(v.getUTCDate()).padStart(2, '0');
    const m = String(v.getUTCMonth() + 1).padStart(2, '0');
    const y = v.getUTCFullYear();
    return `${d}/${m}/${y}`;
  }
  return v;
}

export function previewOrderParse(
  text: string,
  opts: {
    groupName?: string;
    sender?: string;
    source?: string;
    now?: Date;
    rules?: OrderRules;
  } = {},
): OrderParsePreview {
  const rules = opts.rules ?? getRules();
  const now = opts.now ?? new Date();
  const groupName = opts.groupName?.trim() || 'NHOM-01 - KH01 - Khách Hàng Mẫu';
  const sender = opts.sender?.trim() || 'Người báo mẫu';
  const source = opts.source?.trim() || 'Zalo';
  const trimmed = (text ?? '').trim();

  if (!trimmed) {
    return {
      matchedOrder: false,
      matchedAction: null,
      warehouse: '',
      parsedDate: null,
      extractedFields: {},
      rowCount: 0,
      rows: [],
      reason: 'Nội dung tin nhắn trống.',
    };
  }

  const parsed = parseOrderMessage(trimmed, now, rules);
  if (!parsed) {
    const firstLine = trimmed.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
    const act = rules.actions.find((a) => matchKeywords(firstLine, a.keywords, 1) !== null);
    return {
      matchedOrder: false,
      matchedAction: act ? { name: act.name, status: act.status } : null,
      warehouse: '',
      parsedDate: null,
      extractedFields: {},
      rowCount: 0,
      rows: [],
      reason: act
        ? `Không phải tin báo đơn mới, nhưng khớp lệnh reply "${act.name}" → chuyển đơn được reply sang trạng thái "${act.status}".`
        : `Không khớp từ khoá báo đơn (${rules.trigger.keywords.join(', ')}) hoặc chưa có dòng mặt hàng hợp lệ.`,
    };
  }

  const builtRows = buildOrderRows(parsed, groupName, sender, rules, 'test_msg', source);
  const parsedDate = parsed.date
    ? `${String(parsed.date.day).padStart(2, '0')}/${String(parsed.date.month).padStart(2, '0')}/${parsed.date.year}`
    : null;

  const rows = builtRows.map((row, idx) => ({
    index: idx + 1,
    cells: rules.columns.map((c) => ({
      col: c.col,
      header: c.header,
      source: c.source,
      value: formatCellVal(cellValue(row, c.source, rules.defaultStatus)),
    })),
  }));

  return {
    matchedOrder: true,
    matchedAction: null,
    warehouse: parsed.warehouse,
    parsedDate,
    extractedFields: parsed.extra,
    rowCount: rows.length,
    rows,
  };
}
