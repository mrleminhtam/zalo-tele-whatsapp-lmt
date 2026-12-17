import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOrderMessage, buildOrderRows, buyerFromGroupName, matchHeader } from '../src/orders/parser.js';

const NOW = new Date(2026, 10, 13, 10, 0, 0); // 13/11/2026

test('tin mẫu của người dùng', () => {
  const p = parseOrderMessage(
    'Xuất kho av2-12.11\nSản phẩm mẫu A (10kg/th) x 10th x 17.5\nBsx: 29A 12345 (Công ty ABC)\nLệnh xuất kho mẫu',
    NOW,
  );
  assert.ok(p);
  assert.equal(p.warehouse, 'AV2');
  assert.deepEqual(p.date, { day: 12, month: 11, year: 2026 });
  assert.deepEqual(p.items, [{ name: 'Sản phẩm mẫu A', spec: '10kg/th', qty: '10th', price: 17.5, extra: {} }]);

  const rows = buildOrderRows(p, 'NHOM-01 - KH01 - Nguyễn Văn A', 'Nhân Viên Kho');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].buyer, 'Nguyễn Văn A');
  assert.equal(rows[0].sender, 'Nhân Viên Kho');
  assert.equal(rows[0].date?.toISOString(), '2026-11-12T00:00:00.000Z');
});

test('thiếu quy cách thùng → để trống', () => {
  const p = parseOrderMessage('Xuất kho av2-12.11\nSản phẩm mẫu A x 10th x 17.5', NOW);
  assert.deepEqual(p?.items[0], { name: 'Sản phẩm mẫu A', spec: '', qty: '10th', price: 17.5, extra: {} });
});

test('thiếu đơn giá / số lượng / mã kho / ngày → để trống', () => {
  assert.deepEqual(
    parseOrderMessage('Xuất kho av2-12.11\nGà nguyên con (15kg/th) x 8th', NOW)?.items[0],
    { name: 'Gà nguyên con', spec: '15kg/th', qty: '8th', price: null, extra: {} },
  );
  const p = parseOrderMessage('Xuất kho\nGà nguyên con (15kg/th) x 8th x 30', NOW);
  assert.equal(p?.warehouse, '');
  assert.equal(p?.date, null);
  assert.equal(parseOrderMessage('Xuất kho av2\nGà (15kg/th) x 17.5', NOW)?.items[0].qty, '');
});

test('nhiều dòng hàng → nhiều dòng Excel', () => {
  const p = parseOrderMessage(
    'Xuất kho av4-02.06\nBa chỉ bò (20kg/th) x 5th x 80.75\n- Nầm bò (10kg/th) x 3th x 60\nBsx: 51C 12345',
    NOW,
  );
  assert.equal(p?.items.length, 2);
  assert.equal(p?.items[1].name, 'Nầm bò');
  assert.equal(p?.warehouse, 'AV4');
});

test('sai chính tả "xuất kho" vẫn nhận', () => {
  for (const h of ['xuat kho', 'XUẤT KHO', 'Xuât kho', 'xuấtkho', 'xuat ko', 'Xuất khô', 'Xuat khoo', 'xuất  kho']) {
    assert.notEqual(matchHeader(h + ' av2-12.11'), null, h);
  }
});

test('tin không bắt đầu bằng "xuất kho" thì bỏ qua', () => {
  for (const t of [
    'Nhập kho av2-12.11\nXương (10kg/th) x 10th x 17.5',
    'Chào anh, hôm nay xuất kho bao nhiêu\nXương (10kg/th) x 10th x 17.5',
    'Xuất khẩu av2\nXương (10kg/th) x 10th x 17.5',
    '',
    'ok',
  ]) assert.equal(parseOrderMessage(t, NOW), null, t);
});

test('xuất kho nhưng không có dòng hàng → bỏ', () => {
  assert.equal(parseOrderMessage('Xuất kho av2-12.11\nĐã xong nhé anh', NOW), null);
});

test('năm: ngày tương lai xa thì lùi năm; ngày ghi sẵn năm thì giữ', () => {
  const jan = new Date(2027, 0, 5);
  assert.equal(parseOrderMessage('Xuất kho av2-30.12\nGà (1kg/th) x 1th x 1', jan)?.date?.year, 2026);
  assert.equal(parseOrderMessage('Xuất kho av2-12.11.2025\nGà (1kg/th) x 1th x 1', NOW)?.date?.year, 2025);
  assert.equal(parseOrderMessage('Xuất kho av2-31.02\nGà (1kg/th) x 1th x 1', NOW)?.date, null);
});

test('tên người mua', () => {
  assert.equal(buyerFromGroupName('NHOM-01 - KH01 - Nguyễn Văn A'), 'Nguyễn Văn A');
  assert.equal(buyerFromGroupName('Không có gạch'), '');
});

test('dấu phẩy thập phân và quy cách có chữ x', () => {
  const p = parseOrderMessage('Xuất kho av2-12.11\nSườn non (10kg x 2) x 4th x 17,5', NOW);
  assert.deepEqual(p?.items[0], { name: 'Sườn non', spec: '10kg x 2', qty: '4th', price: 17.5, extra: {} });
});
