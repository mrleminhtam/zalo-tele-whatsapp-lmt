import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rowMatches } from '../src/orders/rowmatch.js';
import { loadOrderRows, removeLogEntriesByMsgId } from '../src/orders/store.js';
import type { OrderRow } from '../src/orders/parser.js';

const base: OrderRow = {
  date: new Date(Date.UTC(2026, 10, 12)), groupName: 'NHOM-01 - KH01 - Nguyễn Văn A', orderName: 'Sản phẩm mẫu A',
  spec: '10kg/th', qty: '10th', price: 17.5, buyer: 'Nguyễn Văn A', sender: 'Nhân Viên Kho', warehouse: 'AV2',
};
const cellsOf = (r: OrderRow) => (c: number): unknown =>
  [null, r.date, r.groupName, r.orderName, r.spec || null, r.qty || null, r.price, r.buyer, r.sender, r.warehouse || null][c];

test('so khớp dòng Excel', () => {
  assert.ok(rowMatches(cellsOf(base), base));
  assert.ok(rowMatches(cellsOf({ ...base, spec: '', price: null, date: null }), { ...base, spec: '', price: null, date: null }));
  assert.ok(!rowMatches(cellsOf({ ...base, qty: '5th' }), base)); // khác số lượng
  assert.ok(!rowMatches(cellsOf({ ...base, price: 18 }), base)); // khác đơn giá
  assert.ok(!rowMatches(cellsOf({ ...base, date: new Date(Date.UTC(2026, 10, 13)) }), base)); // khác ngày
  assert.ok(!rowMatches(cellsOf({ ...base, price: null }), base));
});

test('thu hồi tin: xoá đúng tin trong nhật ký, giữ tin khác', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ord-')), 'orders.jsonl');
  const at = new Date().toISOString();
  const lines = [
    JSON.stringify({ at, msgIds: ['111', '222'], rows: [base, { ...base, orderName: 'Gà' }] }),
    JSON.stringify({ at, msgIds: ['333'], rows: [{ ...base, qty: '5th' }] }),
    'dòng hỏng{',
    JSON.stringify({ at, rows: [{ ...base, qty: '1th' }] }), // dữ liệu cũ, chưa có msgIds
  ];
  fs.writeFileSync(f, lines.join('\n') + '\n');

  assert.deepEqual(removeLogEntriesByMsgId('999', f), []); // không có gì khớp
  const removed = removeLogEntriesByMsgId('222', f); // khớp bằng 1 trong các mã của tin
  assert.equal(removed.length, 2);
  assert.equal(removed[0].date?.toISOString(), '2026-11-12T00:00:00.000Z');

  const left = loadOrderRows(f);
  assert.deepEqual(left.map(r => r.qty), ['5th', '1th']);
  assert.ok(fs.readFileSync(f, 'utf8').includes('dòng hỏng{'));
  assert.deepEqual(removeLogEntriesByMsgId('222', f), []); // gọi lại: vô hại
  assert.equal(removeLogEntriesByMsgId('x', f + '.none').length, 0);
});
