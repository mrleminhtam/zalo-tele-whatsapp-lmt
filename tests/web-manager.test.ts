import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { BotSupervisor } from '../src/web/supervisor.js';
import { createWebServer } from '../src/web/server.js';
import { createMagicToken } from '../src/web/magicLink.js';

function createTempBotEnv(): { dir: string; entry: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ztg-mgr-test-'));
  mkdirSync(path.join(dir, 'data', 'whatsapp-auth'), { recursive: true });
  writeFileSync(path.join(dir, '.env'), 'DATA_DIR=./data\nWHATSAPP_ENABLED=1\nWHATSAPP_PHONE=84901234567\n', 'utf8');
  writeFileSync(path.join(dir, 'data', 'whatsapp-auth', 'creds.json'), JSON.stringify({ registered: true, me: { id: '84901234567:4@s.whatsapp.net' } }), 'utf8');
  const entry = path.join(dir, 'dummy-bot.mjs');
  writeFileSync(entry, `
    process.send?.({ type: 'service', service: 'telegram', status: 'online' });
    console.log('[Dummy] started');
    const t = setInterval(() => {}, 1000);
    process.on('message', (m) => {
      if (m?.type === 'shutdown') {
        clearInterval(t);
        console.log('[Dummy] shutting down');
        process.exit(0);
      }
    });
  `, 'utf8');
  return { dir, entry };
}

test('BotSupervisor and WebServer handle auth, start, status, stop, and reset-auth', async () => {
  const { dir, entry } = createTempBotEnv();
  const supervisor = new BotSupervisor({ projectRoot: dir, entryScript: entry, echoToConsole: false });
  const server = createWebServer(supervisor, { password: 'secret-pass', requireAuth: true });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated API access is rejected
    const unauth = await fetch(`${baseUrl}/api/status`);
    assert.equal(unauth.status, 401);

    // Wrong password fails
    const badLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // 1-Tap Magic Link: passive GET (e.g. Telegram link preview crawler) must NOT burn the token
    const magicTok = createMagicToken('secret-pass');
    const previewGet = await fetch(`${baseUrl}/?autologin=${encodeURIComponent(magicTok)}`);
    assert.equal(previewGet.status, 200);

    // Real browser POST consumes the one-time token and sets session cookie
    const magicLogin = await fetch(`${baseUrl}/api/magic-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: magicTok }),
    });
    assert.equal(magicLogin.status, 200);
    assert.ok((magicLogin.headers.get('set-cookie') ?? '').startsWith('ztg_session='));

    // Replaying the same magic token a second time is rejected (401)
    const replayMagic = await fetch(`${baseUrl}/api/magic-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: magicTok }),
    });
    assert.equal(replayMagic.status, 401);

    // Correct password returns session cookie
    const goodLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'secret-pass' }),
    });
    assert.equal(goodLogin.status, 200);
    const cookie = goodLogin.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(cookie.startsWith('ztg_session='));

    // Start bot
    const startRes = await fetch(`${baseUrl}/api/bot/start`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(startRes.status, 200);

    // Wait briefly for IPC online update
    await new Promise((r) => setTimeout(r, 400));
    const stRes = await fetch(`${baseUrl}/api/status`, { headers: { Cookie: cookie } });
    const st = await stRes.json() as any;
    assert.equal(st.status, 'running');
    assert.equal(st.services.telegram.status, 'online');
    assert.equal(st.whatsappRegistered, true);

    // Cannot reset WA auth while running with WhatsApp module enabled
    const conflictRes = await fetch(`${baseUrl}/api/whatsapp/reset-auth`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(conflictRes.status, 409);

    // Features API: read and dynamically toggle WhatsApp OFF & Orders adminOnly ON while bot is running
    const featGet = await (await fetch(`${baseUrl}/api/features`, { headers: { Cookie: cookie } })).json() as any;
    assert.equal(featGet.ok, true);
    assert.equal(featGet.config.orders.enabled, true);
    assert.equal(featGet.config.whatsapp.enabled, true);

    const featPost = await (await fetch(`${baseUrl}/api/features`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        orders: { enabled: true, adminOnly: true },
        whatsapp: { enabled: false, phone: '84912345678' },
      }),
    })).json() as any;
    assert.equal(featPost.ok, true);
    assert.equal(featPost.config.whatsapp.enabled, false);
    assert.equal(featPost.config.whatsapp.phone, '84912345678');
    assert.equal(featPost.state.whatsappEnabled, false);

    // Order Rules API: fetch defaults, save custom trigger + Regex field + column, and test-parse live
    const rulesGet = await (await fetch(`${baseUrl}/api/orders/rules`, { headers: { Cookie: cookie } })).json() as any;
    assert.equal(rulesGet.ok, true);
    assert.deepEqual(rulesGet.rules.trigger.keywords, ['xuất kho']);

    const nextRules = JSON.parse(JSON.stringify(rulesGet.rules));
    nextRules.trigger.keywords = ['xuất kho', 'lên đơn'];
    nextRules.fields.push({ name: 'bienSo', scope: 'message', pattern: 'Bsx[:\\s]*([^\\n(]+)', transform: 'upper' });
    nextRules.columns.push({ col: 'AG', header: 'Biển số xe', source: 'field.bienSo' });

    const saveRulesRes = await fetch(`${baseUrl}/api/orders/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ rules: nextRules }),
    });
    assert.equal(saveRulesRes.status, 200);
    const savedRules = await saveRulesRes.json() as any;
    assert.equal(savedRules.ok, true);
    assert.deepEqual(savedRules.rules.trigger.keywords, ['xuất kho', 'lên đơn']);

    const testParseRes = await (await fetch(`${baseUrl}/api/orders/test-parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        text: 'Lên đơn av2-12.11\nXương ống (10kg/th) x 10th x 17.5\nBsx: 29a 12345 (cty A)',
        groupName: 'NHOM-01 - Công ty A',
        sender: 'Admin',
      }),
    })).json() as any;
    assert.equal(testParseRes.ok, true);
    assert.equal(testParseRes.preview.matchedOrder, true);
    assert.equal(testParseRes.preview.rowCount, 1);
    const agCell = testParseRes.preview.rows[0].cells.find((c: any) => c.col === 'AG');
    assert.equal(agCell.value, '29A 12345');

    const resetRulesRes = await (await fetch(`${baseUrl}/api/orders/rules/reset`, {
      method: 'POST',
      headers: { Cookie: cookie },
    })).json() as any;
    assert.equal(resetRulesRes.ok, true);
    assert.deepEqual(resetRulesRes.rules.trigger.keywords, ['xuất kho']);

    // Stop bot gracefully
    const stopRes = await fetch(`${baseUrl}/api/bot/stop`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(stopRes.status, 200);
    const stAfter = await (await fetch(`${baseUrl}/api/status`, { headers: { Cookie: cookie } })).json() as any;
    assert.equal(stAfter.status, 'stopped');

    // Now resetting WA auth succeeds
    const resetRes = await fetch(`${baseUrl}/api/whatsapp/reset-auth`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(existsSync(path.join(dir, 'data', 'whatsapp-auth')), false);
  } finally {
    await supervisor.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
