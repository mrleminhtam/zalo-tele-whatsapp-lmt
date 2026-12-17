import type { OrderRow } from './parser.js';

/** Giá trị ghi vào ô Excel cho một nguồn dữ liệu ("source" trong cấu hình cột). null = để trống. */
export function cellValue(row: OrderRow, source: string, defaultStatus = ''): string | number | Date | null {
  let v: unknown;
  switch (source) {
    case 'date': v = row.date; break;
    case 'groupName': v = row.groupName; break;
    case 'orderName': v = row.orderName; break;
    case 'spec': v = row.spec; break;
    case 'qty': v = row.qty; break;
    case 'price': v = row.price; break;
    case 'buyer': v = row.buyer; break;
    case 'sender': v = row.sender; break;
    case 'warehouse': v = row.warehouse; break;
    case 'status': v = row.status || defaultStatus; break;
    case 'rowId': v = row.rowId; break;
    case 'source': v = row.source || 'Zalo'; break;
    default:
      v = source.startsWith('field.') ? row.extra?.[source.slice(6)] : undefined;
  }
  if (v === undefined || v === null || v === '') return null;
  return v as string | number | Date;
}
