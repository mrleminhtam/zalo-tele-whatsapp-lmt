import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureOrderMessage, handleOrderRecall } from '../src/orders/index.js';
import { hasOrderMsgId, loadOrderRows } from '../src/orders/store.js';
import {
  computeWhatsAppCatchUpCutoffSec,
  computeZaloCatchUpCutoffMs,
  updateWhatsAppOnline,
  updateZaloOnline,
} from '../src/utils/syncState.js';

test('captureOrderMessage deduplicates replayed WhatsApp and Zalo messages while ignoring sentinel "0" IDs', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'orders-dedup-'));
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = dir;
  try {
    const sample = 'Xuất kho AV2 12.11\nM67 Zakiyah x5th x132';

    // 1. WhatsApp order captured once, duplicate replay skipped
    captureOrderMessage({
      groupName: 'Nhóm WA - Khách A',
      sender: 'An (+84901)',
      text: sample,
      msgIds: ['wa:MSG_1'],
      source: 'WhatsApp',
    });
    captureOrderMessage({
      groupName: 'Nhóm WA - Khách A',
      sender: 'An (+84901)',
      text: sample,
      msgIds: ['wa:MSG_1'],
      source: 'WhatsApp',
    });
    assert.equal(loadOrderRows().length, 1);

    // After recall (or edit recall -> re-add), the same wa:MSG_1 can be recorded again
    await handleOrderRecall('wa:MSG_1');
    assert.equal(loadOrderRows().length, 0);
    captureOrderMessage({
      groupName: 'Nhóm WA - Khách A',
      sender: 'An (+84901)',
      text: sample,
      msgIds: ['wa:MSG_1'],
      source: 'WhatsApp',
    });
    assert.equal(loadOrderRows().length, 1);

    // 2. Zalo messages often share sentinel "0" in msgIds — must NOT false-dedup different messages
    captureOrderMessage({
      groupName: 'K01 - Khách B',
      sender: 'Bình',
      text: sample,
      msgIds: ['1001', '0', '9001'],
    });
    captureOrderMessage({
      groupName: 'K01 - Khách B',
      sender: 'Bình',
      text: sample,
      msgIds: ['1002', '0', '9002'],
    });
    assert.equal(loadOrderRows().length, 3);

    // Replaying exact same Zalo message in same group IS deduplicated
    captureOrderMessage({
      groupName: 'K01 - Khách B',
      sender: 'Bình',
      text: sample,
      msgIds: ['1001', '0', '9001'],
    });
    assert.equal(loadOrderRows().length, 3);

    // Same Zalo msgId in a DIFFERENT group is allowed (Zalo globalMsgId is per-group)
    assert.equal(hasOrderMsgId(['1001', '0'], 'K01 - Khách B'), true);
    assert.equal(hasOrderMsgId(['1001', '0'], 'K02 - Khách C'), false);
  } finally {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('syncState computes WhatsApp and Zalo offline catch-up cutoffs with safety overlap', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sync-state-'));
  const stateFile = path.join(dir, 'sync-state.json');
  try {
    const nowSec = 1_800_000_000;
    const nowMs = nowSec * 1000;

    // Brand-new directory: WhatsApp defaults to 5-min window; Zalo returns null without msg-map.json
    assert.equal(computeWhatsAppCatchUpCutoffSec(nowSec, stateFile), nowSec - 300);
    assert.equal(computeZaloCatchUpCutoffMs(nowMs, false, stateFile), null);

    // Existing install with msg-map.json but no sync-state.json yet falls back to msg-map mtime
    writeFileSync(path.join(dir, 'msg-map.json'), '{}', 'utf8');
    const fallbackCutoff = computeZaloCatchUpCutoffMs(Date.now(), false, stateFile);
    assert.ok(typeof fallbackCutoff === 'number' && fallbackCutoff > 0);

    // Saved checkpoints subtract 120s overlap and cap at max lookback (48h)
    updateWhatsAppOnline(nowSec - 600, stateFile, true);
    assert.equal(computeWhatsAppCatchUpCutoffSec(nowSec, stateFile), nowSec - 720);

    updateZaloOnline(nowMs - 900_000, stateFile, true);
    assert.equal(computeZaloCatchUpCutoffMs(nowMs, false, stateFile), nowMs - 1_020_000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
