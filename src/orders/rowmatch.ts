import type { OrderRow } from './parser.js';

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Dòng Excel (đọc qua getCell(cột 1..9)) có đúng là dòng `row` mà bot đã ghi không.
 * So sánh cả 9 cột, bỏ khoảng trắng đầu/cuối.
 */
export function rowMatches(cell: (col: number) => unknown, row: OrderRow): boolean {
  const c1 = cell(1);
  const cellDate = c1 instanceof Date ? day(c1) : c1 == null || c1 === '' ? null : `?${String(c1)}`;
  if (cellDate !== (row.date ? day(row.date) : null)) return false;

  const text: Array<[number, string]> = [
    [2, row.groupName], [3, row.orderName], [4, row.spec], [5, row.qty],
    [7, row.buyer], [8, row.sender], [9, row.warehouse],
  ];
  for (const [col, want] of text) {
    const v = cell(col);
    if ((v == null ? '' : String(v)).trim() !== want.trim()) return false;
  }

  const p = cell(6);
  if (p == null || p === '') return row.price === null;
  return row.price !== null && Number(p) === row.price;
}
