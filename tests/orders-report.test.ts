import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePeriodArgs, periodFromCode } from '../src/orders/period.js';
import { filterRows, renderReport, groupByItem, rowKg, exportFileName, pageCount } from '../src/orders/report.js';
import { loadOrderRows, type StoredRow } from '../src/orders/store.js';
import { registerOrderCommands } from '../src/orders/commands.js';

const NOW = new Date(2026, 10, 13, 10, 0, 0); // Thứ Sáu 13/11/2026

const row = (o: Partial<StoredRow>): StoredRow => ({
  date: new Date(Date.UTC(2026, 10, 12)), groupName: 'NHOM-01 - KH01 - Nguyễn Văn A',
  orderName: 'Sản phẩm mẫu A', spec: '10kg/th', qty: '10th', price: 17.5,
  buyer: 'Nguyễn Văn A', sender: 'Nhân Viên Kho', warehouse: 'AV2',
  at: new Date(2026, 10, 13, 9, 0, 0), ...o,
});

test('kỳ: hôm nay / tuần / tháng / năm', () => {
  assert.deepEqual([periodFromCode('td', NOW)?.from, periodFromCode('td', NOW)?.to], [20261113, 20261113]);
  const wk = periodFromCode('wk', NOW)!;
  assert.deepEqual([wk.from, wk.to], [20261109, 20261115]); // T2 9/11 → CN 15/11
  const pw = periodFromCode('pw', NOW)!;
  assert.deepEqual([pw.from, pw.to], [20261102, 20261108]);
  const pm = periodFromCode('pm', NOW)!;
  assert.deepEqual([pm.from, pm.to], [20261001, 20261031]);
  assert.deepEqual([periodFromCode('yr', NOW)!.from, periodFromCode('yr', NOW)!.to], [20260101, 20261231]);
  assert.deepEqual([periodFromCode('pm', new Date(2026, 0, 5))!.from, periodFromCode('pm', new Date(2026, 0, 5))!.to], [20251201, 20251231]);
  assert.equal(periodFromCode('all', NOW)!.from, null);
  assert.equal(periodFromCode('bậy', NOW), null);
});

test('tham số /order', () => {
  const c = (s: string) => parsePeriodArgs(s, NOW)?.code;
  assert.equal(c(''), 'td');
  assert.equal(c('hôm qua'), 'yd');
  assert.equal(c('Tuần'), 'wk');
  assert.equal(c('tháng trước'), 'pm');
  assert.equal(c('tất cả'), 'all');
  assert.equal(c('12.11'), 'r20261112-20261112');
  assert.equal(c('12/11/2025'), 'r20251112-20251112');
  assert.equal(c('01.11-12.11'), 'r20261101-20261112');
  assert.equal(c('01.11 - 12.11'), 'r20261101-20261112');
  assert.equal(c('tháng 10'), 'r20261001-20261031');
  assert.equal(c('10.2026'), 'r20261001-20261031');
  assert.equal(c('năm 2025'), 'r20250101-20251231');
  assert.equal(c('31.02'), undefined);
  assert.equal(c('12.11-01.11'), undefined);
  assert.equal(c('linh tinh'), undefined);
});

test('lọc theo kỳ và theo nhóm; tin không ghi ngày dùng ngày nhận', () => {
  const rows = [
    row({}),
    row({ date: new Date(Date.UTC(2026, 9, 30)) }),
    row({ date: null, at: new Date(2026, 10, 13, 8, 0, 0) }),
    row({ groupName: 'K999 - B1 - Khác', buyer: 'Khác' }),
  ];
  assert.equal(filterRows(rows, periodFromCode('mo', NOW)!).length, 3);
  assert.equal(filterRows(rows, periodFromCode('td', NOW)!).length, 1);
  assert.equal(filterRows(rows, periodFromCode('all', NOW)!).length, 4);
  assert.equal(filterRows(rows, periodFromCode('all', NOW)!, 'K999 - B1 - Khác').length, 1);
});

test('khối lượng và gom nhóm', () => {
  assert.equal(rowKg({ qty: '10th', spec: '10kg/th' }), 100);
  assert.equal(rowKg({ qty: '25kg', spec: '' }), 25);
  assert.equal(rowKg({ qty: '10th', spec: '' }), null);
  const g = groupByItem([row({}), row({ qty: '5th' }), row({ warehouse: 'AV4' })]);
  assert.equal(g.length, 2);
  assert.deepEqual(g.find(x => x.warehouse === 'AV2')?.qtyByUnit, { th: 15 });
  assert.equal(g.find(x => x.warehouse === 'AV2')?.kg, 150);
});

test('hiển thị: escape HTML, phân trang, kỳ rỗng', () => {
  const rows = Array.from({ length: 20 }, (_, i) => row({ orderName: `Hàng <b>${i}</b> & co` }));
  const t = renderReport(rows, periodFromCode('mo', NOW)!, 2);
  assert.ok(t.includes('trang 2/3') && t.includes('Tổng: <b>20</b> dòng'));
  assert.ok(!t.includes('<b>5</b>') && t.includes('&lt;b&gt;'));
  assert.ok(t.length <= 4000);
  assert.equal(pageCount(rows), 3);
  assert.ok(renderReport([], periodFromCode('td', NOW)!, 1).includes('Không có đơn'));
});

test('tên file tải về', () => {
  assert.equal(exportFileName(periodFromCode('wk', NOW)!), 'don-xuat-kho_2026-11-09_den_2026-11-15.xlsx');
  assert.equal(exportFileName(parsePeriodArgs('12.11', NOW)!), 'don-xuat-kho_2026-11-12.xlsx');
  assert.equal(exportFileName(periodFromCode('all', NOW)!, 'NHOM-01 - KH01 - Nguyễn Văn A'), 'don-xuat-kho_tat-ca_nhom-01-kh01-nguyen-van-a.xlsx');
});

test('đọc nhật ký JSONL, bỏ dòng hỏng', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ord-')), 'orders.jsonl');
  const r = row({});
  fs.writeFileSync(f, JSON.stringify({ at: r.at.toISOString(), rows: [r] }) + '\nhỏng{\n');
  const out = loadOrderRows(f);
  assert.equal(out.length, 1);
  assert.equal(out[0].date?.toISOString(), '2026-11-12T00:00:00.000Z');
  assert.equal(loadOrderRows(f + '.none').length, 0);
});

test('lệnh /order và nút bấm (bot giả)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ord-'));
  process.env.ORDER_XLSX_PATH = path.join(dir, 'orders.xlsx');
  const r = row({});
  fs.writeFileSync(path.join(dir, 'orders.jsonl'), JSON.stringify({ at: r.at.toISOString(), rows: [r, row({ groupName: 'K999 - B1 - Khác' })] }) + '\n');

  const handlers: { command?: (c: any) => Promise<void>; action?: (c: any) => Promise<void> } = {};
  registerOrderCommands(
    { command: (_n, fn) => { if (_n === 'order') handlers.command = fn as never; }, action: (_re, fn) => { handlers.action = fn as never; }, on: () => undefined },
    { groupId: -100, topicGroupName: t => (t === 7 ? r.groupName : undefined), isAdmin: async id => id === 1, now: () => NOW },
  );

  const sent: any[] = [];
  const telegram = { sendMessage: async (...a: any[]) => { sent.push(a); }, sendDocument: async () => {} };
  const mk = (text: string, thread?: number, from = 5) => ({ chat: { id: -100 }, from: { id: from }, message: { text, message_thread_id: thread }, telegram });

  await handlers.command!(mk('/order@botname tuan'));
  assert.ok(sent[0][1].includes('Tổng: <b>2</b> dòng'));
  assert.ok(sent[0][2].reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === 'ord:wk:x:1:a'));

  await handlers.command!(mk('/order tuan', 7)); // trong topic khách → chỉ nhóm đó
  assert.ok(sent[1][1].includes('Tổng: <b>1</b> dòng') && sent[1][1].includes('📍 Nhóm'));
  assert.equal(sent[1][2].message_thread_id, 7);

  await handlers.command!(mk('/order linh tinh'));
  assert.ok(sent[2][1].includes('/order 01.11-12.11'));

  await handlers.command!(mk('/order other chat')); // sai group: bỏ qua
  const before = sent.length;
  await handlers.command!({ ...mk('/order'), chat: { id: -999 } });
  assert.equal(sent.length, before);

  // nút bấm: chuyển kỳ → editMessageText
  let edited = '';
  let answered = '';
  await handlers.action!({
    from: { id: 5 }, telegram,
    callbackQuery: { data: 'ord:all:v:1:a', message: { chat: { id: -100 } } },
    answerCbQuery: async (t = '') => { answered = t; },
    editMessageText: async (t: string) => { edited = t; },
  });
  assert.ok(edited.includes('Tất cả') && edited.includes('Tổng: <b>2</b> dòng'));

  // chế độ chỉ admin
  process.env.ORDER_ADMIN_ONLY = '1';
  sent.length = 0;
  await handlers.command!(mk('/order', undefined, 5));
  assert.ok(sent[0][1].includes('Chỉ admin'));
  await handlers.command!(mk('/order tuan', undefined, 1));
  assert.ok(sent[1][1].includes('Tổng:'));
  delete process.env.ORDER_ADMIN_ONLY;
  void answered;
});
