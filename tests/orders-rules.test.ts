import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_RULES, validateRules, defaultRulesText, applyRulesText, getRules, resetRules, type OrderRules } from '../src/orders/rules.js';
import { parseOrderMessage, buildOrderRows, matchKeywords } from '../src/orders/parser.js';
import { cellValue } from '../src/orders/rowfmt.js';
import { updateStatusByMsgIds, loadOrderRows } from '../src/orders/store.js';
import { renderReport, activeRows } from '../src/orders/report.js';
import { periodFromCode } from '../src/orders/period.js';
import { registerOrderCommands } from '../src/orders/commands.js';

const NOW = new Date(2026, 10, 14, 10, 0, 0);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ordr-'));

test('cấu hình mặc định hợp lệ, file mẫu có hướng dẫn và đọc lại được', () => {
  assert.equal(validateRules(clone(DEFAULT_RULES)).ok, true);
  const text = defaultRulesText();
  assert.ok(text.includes('_huongDan') && text.includes('Bsx[:\\\\s]*'));
  assert.equal(validateRules(JSON.parse(text)).ok, true); // các khoá "_..." bị bỏ qua
});

test('kiểm tra hợp lệ: báo lỗi tiếng Việt rõ ràng', () => {
  const bad = clone(DEFAULT_RULES) as any;
  bad.trigger.keywords = [];
  bad.columns[1].col = 'A'; // trùng cột
  bad.columns[2].source = 'field.khongCo';
  bad.fields = [{ name: 'x y', pattern: '(', scope: 'abc' }];
  bad.actions = [{ name: 'a', keywords: [], status: '' }];
  const r = validateRules(bad);
  assert.equal(r.ok, false);
  const msg = (r as any).errors.join('\n');
  for (const part of ['trigger.keywords', 'trùng cột A', 'field.khongCo', 'fields[1].name', 'fields[1].pattern', 'fields[1].scope', 'actions[1].keywords']) {
    assert.ok(msg.includes(part), part + '\n' + msg);
  }
  assert.equal(validateRules([]).ok, false);
  assert.equal(validateRules(null).ok, false);
});

test('đổi từ khoá báo đơn và thêm trường biển số + cột mới', () => {
  const rules: OrderRules = clone(DEFAULT_RULES);
  rules.trigger.keywords = ['xuất kho', 'báo đơn'];
  rules.fields.push({ name: 'bienSo', scope: 'message', pattern: 'Bsx[:\\s]*([^\\n(]+)', transform: 'upper' });
  rules.columns.push({ col: 'AG', header: 'Biển số xe', source: 'field.bienSo' });
  assert.equal(validateRules(rules).ok, true);

  const msg = 'Báo đơn av2-12.11\nSản phẩm mẫu A (10kg/th) x 10th x 17.5\nBsx: 29a 12345 (Công ty ABC)\nLệnh xuất kho mẫu';
  assert.equal(parseOrderMessage(msg, NOW), null); // luật mặc định không nhận "Báo đơn"
  const p = parseOrderMessage(msg, NOW, rules)!;
  assert.equal(p.extra.bienSo, '29A 12345');
  const row = buildOrderRows(p, 'NHOM-01 - KH01 - Nguyễn Văn A', 'Bạn', rules, '777')[0];
  assert.equal(row.rowId, '777:1');
  assert.equal(row.status, 'Mới');
  assert.equal(cellValue(row, 'field.bienSo'), '29A 12345');
  assert.equal(cellValue(row, 'status', 'Mới'), 'Mới');
  assert.equal(cellValue({ ...row, spec: '' }, 'spec'), null);
});

test('mẫu dòng hàng tự định nghĩa (itemPattern) và trường phạm vi item', () => {
  const rules: OrderRules = clone(DEFAULT_RULES);
  rules.itemPattern = '^(?<name>.+?)\\s*-\\s*(?<qty>\\d+\\s*th)\\s*-\\s*(?<price>[\\d.,]+)(?:\\s*\\[.*\\])?$';
  rules.fields = [{ name: 'ghiChu', scope: 'item', pattern: '\\[(.+?)\\]' }];
  const p = parseOrderMessage('Xuất kho av4-01.11\nGà nguyên con - 20 th - 45,5 [hàng lạnh]\nlinh tinh', NOW, rules)!;
  assert.equal(p.items.length, 1);
  assert.deepEqual(
    { n: p.items[0].name, q: p.items[0].qty, pr: p.items[0].price, g: p.items[0].extra.ghiChu },
    { n: 'Gà nguyên con', q: '20th', pr: 45.5, g: 'hàng lạnh' },
  );
});

test('dòng bỏ qua cấu hình được; từ khoá chịu sai chính tả', () => {
  const rules: OrderRules = clone(DEFAULT_RULES);
  rules.skipLines.push('giao tại');
  const p = parseOrderMessage('Xuất kho av2-12.11\nGiao tại kho B (cổng 2) x 1\nGà (1kg/th) x 1th x 1', NOW, rules)!;
  assert.equal(p.items.length, 1);
  assert.notEqual(matchKeywords('Huỷ đơn nhé anh', ['huỷ đơn', 'hủy'], 1), null);
  assert.notEqual(matchKeywords('hủy', ['huỷ'], 1), null);
  assert.equal(matchKeywords('không huỷ nữa', ['huỷ'], 1), null);
  assert.equal(matchKeywords('Chốt giá nhé', ['chốt'], 1)?.trim(), 'gia nhe');
});

test('đổi trạng thái theo tin được reply; chỉ đúng nhóm; lặp lại vô hại', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'orders.jsonl');
  const rowA = { date: '2026-11-12T00:00:00.000Z', groupName: 'N1', orderName: 'Gà', spec: '', qty: '5th', price: 1, buyer: '', sender: 'a', warehouse: 'AV2', status: 'Mới', rowId: '111:1' };
  const rowB = { ...rowA, groupName: 'N2', rowId: '111:1' }; // cùng mã tin nhưng khác nhóm
  fs.writeFileSync(f, [
    JSON.stringify({ at: new Date().toISOString(), msgIds: ['111', '222'], rows: [rowA, { ...rowA, rowId: '111:2' }] }),
    JSON.stringify({ at: new Date().toISOString(), msgIds: ['111'], rows: [rowB] }),
  ].join('\n') + '\n');

  const changed = updateStatusByMsgIds(['222'], 'N1', 'Đã huỷ', 'Mới', f);
  assert.equal(changed.length, 2);
  assert.ok(changed.every(r => r.status === 'Đã huỷ' && r.groupName === 'N1'));
  const rows = loadOrderRows(f);
  assert.deepEqual(rows.map(r => `${r.groupName}:${r.status}`), ['N1:Đã huỷ', 'N1:Đã huỷ', 'N2:Mới']);
  assert.equal(updateStatusByMsgIds(['222'], 'N1', 'Đã huỷ', 'Mới', f).length, 0); // đã huỷ rồi
  assert.equal(updateStatusByMsgIds(['999'], 'N1', 'Đã chốt', 'Mới', f).length, 0); // reply vào tin lạ
});

test('báo cáo: đơn huỷ không cộng vào tổng nhưng vẫn hiện, có nhãn', () => {
  const mk = (qty: string, status?: string) => ({
    date: new Date(Date.UTC(2026, 10, 12)), groupName: 'N1', orderName: 'Gà', spec: '10kg/th', qty, price: 1,
    buyer: 'X', sender: 'Bạn', warehouse: 'AV2', status, at: new Date(2026, 10, 12, 9),
  });
  const rows = [mk('10th'), mk('5th', 'Đã huỷ'), mk('2th', 'Đã chốt')];
  assert.equal(activeRows(rows, DEFAULT_RULES).length, 2);
  const t = renderReport(rows, periodFromCode('wk', NOW)!, 1, undefined, DEFAULT_RULES);
  assert.ok(t.includes('Tổng: <b>2</b> dòng') && t.includes('12 th'), t);
  assert.ok(t.includes('+1 dòng đã huỷ') && t.includes('❌ Đã huỷ') && t.includes('✅ Đã chốt'), t);
});

test('/orderconfig: gửi file, nhận file hợp lệ / lỗi, reset; chỉ admin; không chuyển file sang Zalo', async () => {
  const dir = tmpDir();
  process.env.ORDER_XLSX_PATH = path.join(dir, 'orders.xlsx');
  process.env.ORDER_RULES_PATH = path.join(dir, 'order-rules.json');

  const h: Record<string, any> = {};
  registerOrderCommands(
    { command: (n, fn) => { h[n] = fn; }, action: () => undefined, on: (e, fn) => { h[e] = fn; } },
    { groupId: -100, topicGroupName: () => undefined, isAdmin: async id => id === 1, now: () => NOW },
  );
  const sent: any[] = [];
  const docs: any[] = [];
  const telegram = {
    sendMessage: async (...a: any[]) => { sent.push(a); },
    sendDocument: async (...a: any[]) => { docs.push(a); },
    getFileLink: async (id: string) => `https://files.test/${id}`,
  };
  const cmd = (text: string, from = 1) => ({ chat: { id: -100 }, from: { id: from }, message: { text }, telegram });

  await h.orderconfig(cmd('/orderconfig', 5)); // không phải admin
  assert.ok(sent.pop()[1].includes('Chỉ admin'));

  await h.orderconfig(cmd('/orderconfig')); // admin → nhận file mặc định
  assert.equal(docs.length, 1);
  assert.equal(docs[0][1].filename, 'order-rules.json');
  assert.ok(fs.existsSync(process.env.ORDER_RULES_PATH));

  const realFetch = globalThis.fetch;
  const upload = async (body: string, from = 1, caption = '/orderconfig') => {
    globalThis.fetch = (async () => new Response(body)) as typeof fetch;
    let nextCalled = false;
    await h.document({ chat: { id: -100 }, from: { id: from }, message: { caption, document: { file_id: 'f1', file_size: body.length } }, telegram }, async () => { nextCalled = true; });
    return nextCalled;
  };
  try {
    // file hợp lệ, có BOM như Notepad hay lưu; đổi từ khoá
    const good = clone(DEFAULT_RULES);
    good.trigger.keywords = ['xuất kho', 'báo đơn'];
    assert.equal(await upload('﻿' + JSON.stringify(good)), false); // không gọi next → không bị chuyển sang Zalo
    assert.ok(sent.pop()[1].includes('Đã áp dụng'));
    assert.deepEqual(getRules().trigger.keywords, ['xuất kho', 'báo đơn']);
    assert.ok(fs.readdirSync(dir).some(f => f.startsWith('order-rules.bak-')));

    // file lỗi: giữ cấu hình cũ
    assert.equal(await upload('{ "trigger": '), false);
    assert.ok(sent.pop()[1].includes('Không đọc được JSON'));
    const broken = clone(good) as any;
    broken.columns = [];
    await upload(JSON.stringify(broken));
    assert.ok(sent.pop()[1].includes('columns'));
    assert.deepEqual(getRules().trigger.keywords, ['xuất kho', 'báo đơn']);

    // người không phải admin; file gửi không kèm /orderconfig thì cho đi tiếp (chuyển sang Zalo như bình thường)
    await upload(JSON.stringify(good), 5);
    assert.ok(sent.pop()[1].includes('Chỉ admin'));
    assert.equal(await upload('x', 1, 'ảnh của khách'), true);
  } finally {
    globalThis.fetch = realFetch;
  }

  await h.orderconfig(cmd('/orderconfig reset'));
  assert.ok(sent.pop()[1].includes('mặc định'));
  assert.deepEqual(getRules().trigger.keywords, ['xuất kho']);

  // Lệnh sửa nhanh qua chat riêng 1-1 (Private DM) + test thử bóc tách
  const dmCmd = (text: string, from = 1) => ({ chat: { id: 999, type: 'private' }, from: { id: from }, message: { text }, telegram });
  await h.orderconfig(dmCmd('/orderconfig keyword xuất kho, đặt hàng'));
  assert.ok(sent.pop()[1].includes('đặt hàng'));
  assert.deepEqual(getRules().trigger.keywords, ['xuất kho', 'đặt hàng']);

  await h.orderconfig(dmCmd('/orderconfig addcol AG | Biển số xe | Bsx[:\\s]*([^\\n(]+)'));
  assert.ok(sent.pop()[1].includes('AG'));
  assert.ok(getRules().columns.some(c => c.col === 'AG' && c.source === 'field.col_AG'));

  await h.orderconfig(dmCmd('/orderconfig test Đặt hàng av2-12.11\nXương ống (10kg/th) x 10th x 17.5\nBsx: 30A 88888'));
  const testReply = sent.pop()[1] as string;
  assert.ok(testReply.includes('Khớp tin báo đơn') && testReply.includes('30A 88888'), testReply);

  void resetRules;
  delete process.env.ORDER_RULES_PATH;
});
