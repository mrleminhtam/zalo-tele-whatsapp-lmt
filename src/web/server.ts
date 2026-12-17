import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import type { BotSupervisor, LogEntry, SupervisorSnapshot } from './supervisor.js';
import { renderWebUiHtml } from './ui.js';
import { consumeMagicToken } from './magicLink.js';
import { loadAiConfig, saveAiConfig, testAiProfile } from '../ai/provider.js';
import { loadThreads } from '../ai/provider.js';
import {
  FEATURE_CATALOG,
  getFeaturesConfig,
  updateFeaturesConfig,
  type FeaturesConfig,
} from '../features/config.js';
import {
  SOURCES,
  applyRulesObject,
  applyRulesText,
  ensureRulesFile,
  getRules,
  resetRules,
  validateRules,
} from '../orders/rules.js';
import { previewOrderParse } from '../orders/preview.js';
import { rebuildOrderXlsx } from '../orders/excel.js';

export interface WebServerOptions {
  host?: string;
  port?: number;
  password?: string;
  requireAuth?: boolean;
}

interface FailBucket {
  count: number;
  resetAt: number;
}

const COOKIE_NAME = 'ztg_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILS = 10;

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk: Buffer | string) => {
      raw += chunk.toString();
      if (raw.length > 262_144) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!raw.trim()) { resolve({}); return; }
      try { resolve(JSON.parse(raw) as Record<string, unknown>); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function getAccessibleUrls(port: number): string[] {
  const urls = [`http://127.0.0.1:${port}`];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const addr of list ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

export function createWebServer(supervisor: BotSupervisor, options: WebServerOptions = {}): http.Server {
  const password = options.password ?? '';
  const requireAuth = options.requireAuth ?? Boolean(password);
  const signingSecret = crypto.randomBytes(32);
  const failBuckets = new Map<string, FailBucket>();
  const usedMagicNonces = new Map<string, number>();

  const signToken = (exp: number): string => {
    const payload = String(exp);
    const sig = crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
    return `${payload}.${sig}`;
  };

  const verifyToken = (token: string | undefined): boolean => {
    if (!token) return false;
    const [expStr, sig] = token.split('.');
    if (!expStr || !sig) return false;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp < Date.now()) return false;
    const expectedSig = crypto.createHmac('sha256', signingSecret).update(expStr).digest('hex');
    return safeEqual(sig, expectedSig);
  };

  const isAuthenticated = (req: IncomingMessage): boolean => {
    if (!requireAuth) return true;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ') && password && safeEqual(authHeader.slice(7), password)) {
      return true;
    }
    const cookies = parseCookies(req.headers.cookie);
    return verifyToken(cookies[COOKIE_NAME]);
  };

  const sseClients = new Set<ServerResponse>();
  const broadcast = (event: string, data: unknown): void => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try { client.write(frame); } catch { sseClients.delete(client); }
    }
  };

  const onLog = (entry: LogEntry) => broadcast('log', entry);
  const onState = (st: SupervisorSnapshot) => broadcast('state', st);
  const onCleared = () => broadcast('logs_cleared', {});

  supervisor.on('log', onLog);
  supervisor.on('state', onState);
  supervisor.on('logs_cleared', onCleared);

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';

    if (method === 'GET' && urlPath === '/api/health') {
      sendJson(res, 200, { ok: true, status: supervisor.getState().status });
      return;
    }

    if (method === 'POST' && urlPath === '/api/login') {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const bucket = failBuckets.get(ip);
      if (bucket && bucket.resetAt > now && bucket.count >= MAX_FAILS) {
        sendJson(res, 429, { error: 'Thử sai quá nhiều lần. Vui lòng đợi 5 phút.' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const input = typeof body.password === 'string' ? body.password : '';
        if (!requireAuth || (password && safeEqual(input, password))) {
          failBuckets.delete(ip);
          const exp = now + SESSION_TTL_MS;
          const token = signToken(exp);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
          });
          res.end(JSON.stringify({ ok: true }));
        } else {
          const nextCount = (!bucket || bucket.resetAt <= now) ? 1 : bucket.count + 1;
          failBuckets.set(ip, { count: nextCount, resetAt: now + RATE_WINDOW_MS });
          sendJson(res, 401, { error: 'Mật khẩu không đúng' });
        }
      } catch {
        sendJson(res, 400, { error: 'Yêu cầu không hợp lệ' });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/magic-login') {
      try {
        const body = await readJsonBody(req);
        const rawTok = typeof body.token === 'string' ? body.token : '';
        if (!requireAuth || consumeMagicToken(rawTok, password, usedMagicNonces)) {
          const exp = Date.now() + SESSION_TTL_MS;
          const sessionTok = signToken(exp);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(sessionTok)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
          });
          res.end(JSON.stringify({ ok: true }));
        } else {
          sendJson(res, 401, { error: 'Link đăng nhập 1 chạm đã hết hạn hoặc đã được dùng. Hãy nhắn /panel cho Bot để lấy link mới.' });
        }
      } catch {
        sendJson(res, 400, { error: 'Yêu cầu không hợp lệ' });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/logout') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (method === 'GET' && urlPath === '/') {
      const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
      const autoToken = parsedUrl.searchParams.get('autologin');
      if (autoToken) {
        // Serve lightweight JS POST handoff so Telegram/OS link-preview crawlers
        // performing passive GET requests never burn the one-time token.
        const safeJsonTok = JSON.stringify(autoToken);
        const handoffHtml = `<!doctype html><html lang="vi"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Đang đăng nhập…</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090e1a;color:#eef2ff;font-family:system-ui,sans-serif;padding:16px;text-align:center}.box{max-width:360px;background:#11192d;border:1px solid #23304e;border-radius:14px;padding:24px}button{margin-top:12px;padding:10px 16px;border-radius:10px;border:0;background:#38bdf8;color:#071324;font-weight:700;cursor:pointer}.err{color:#f87171;margin-top:10px;font-size:13px}</style></head><body><div class="box"><div id="msg">🔐 Đang tự động đăng nhập Web UI…</div><div id="err" class="err"></div><button id="go" style="display:none">Mở trang đăng nhập</button></div><script>(async()=>{try{const r=await fetch('/api/magic-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:${safeJsonTok}})});const d=await r.json();if(r.ok){location.replace('/');return;}document.getElementById('msg').textContent='Không thể đăng nhập tự động';document.getElementById('err').textContent=d.error||'Link không hợp lệ';const b=document.getElementById('go');b.style.display='inline-block';b.onclick=()=>location.replace('/');}catch{document.getElementById('err').textContent='Lỗi kết nối';}})();</script></body></html>`;
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(handoffHtml);
        return;
      }
      const html = renderWebUiHtml(requireAuth, isAuthenticated(req), supervisor.getState().projectRoot);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (!isAuthenticated(req)) {
      sendJson(res, 401, { error: 'Chưa đăng nhập' });
      return;
    }

    const projRoot = supervisor.getState().projectRoot;
    const projDataDir = supervisor.getState().dataDir;

    if (method === 'GET' && urlPath === '/api/ai-config') {
      sendJson(res, 200, { ok: true, config: loadAiConfig(projRoot) });
      return;
    }

    if (method === 'POST' && urlPath === '/api/ai-config') {
      try {
        const body = await readJsonBody(req);
        if (body && body.config) {
          saveAiConfig(body.config as any, projRoot);
          sendJson(res, 200, { ok: true });
        } else {
          sendJson(res, 400, { error: 'Thiếu config' });
        }
      } catch (e: any) {
        sendJson(res, 400, { error: e?.message || 'Lỗi lưu AI config' });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/ai-test') {
      try {
        const body = await readJsonBody(req);
        const result = await testAiProfile(body?.profile as any);
        sendJson(res, 200, result);
      } catch (e: any) {
        sendJson(res, 400, { ok: false, message: e?.message || 'Lỗi test AI' });
      }
      return;
    }

    if (method === 'GET' && urlPath === '/api/threads') {
      sendJson(res, 200, { threads: loadThreads(projDataDir) });
      return;
    }

    if (method === 'GET' && urlPath === '/api/order-viewers') {
      const viewers = getFeaturesConfig(projRoot).orders.viewers || process.env.ORDER_VIEWERS || '';
      sendJson(res, 200, { viewers });
      return;
    }

    if (method === 'POST' && urlPath === '/api/order-viewers') {
      try {
        const body = await readJsonBody(req);
        const viewers = String(body?.viewers ?? '').trim();
        process.env.ORDER_VIEWERS = viewers;
        updateFeaturesConfig({ orders: { viewers } }, projRoot);
        const envPath = `${projRoot}/.env`;
        let envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        if (/^ORDER_VIEWERS=.*$/m.test(envText)) {
          envText = envText.replace(/^ORDER_VIEWERS=.*$/m, `ORDER_VIEWERS=${viewers}`);
        } else {
          envText = (envText.endsWith('\n') || envText === '' ? envText : envText + '\n') + `ORDER_VIEWERS=${viewers}\n`;
        }
        fs.writeFileSync(envPath, envText, 'utf8');
        sendJson(res, 200, { ok: true, viewers });
      } catch (e: any) {
        sendJson(res, 400, { error: e?.message || 'Lỗi lưu ORDER_VIEWERS' });
      }
      return;
    }

    if (method === 'GET' && urlPath === '/api/status') {
      sendJson(res, 200, supervisor.getState());
      return;
    }

    if (method === 'GET' && urlPath === '/api/logs') {
      sendJson(res, 200, supervisor.getLogs());
      return;
    }

    if (method === 'GET' && urlPath === '/api/logs/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(supervisor.getState())}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { /* ignore */ }
      }, 25_000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    if (method === 'POST' && urlPath === '/api/bot/start') {
      const started = supervisor.start();
      sendJson(res, 200, { ok: started, status: supervisor.getState().status });
      return;
    }

    if (method === 'POST' && urlPath === '/api/bot/stop') {
      await supervisor.stop();
      sendJson(res, 200, { ok: true, status: supervisor.getState().status });
      return;
    }

    if (method === 'POST' && urlPath === '/api/bot/restart') {
      await supervisor.restart();
      sendJson(res, 200, { ok: true, status: supervisor.getState().status });
      return;
    }

    if (method === 'POST' && urlPath === '/api/bot/auto-restart') {
      try {
        const body = await readJsonBody(req);
        supervisor.setAutoRestart(Boolean(body.enabled));
        sendJson(res, 200, { ok: true, autoRestart: supervisor.getState().autoRestart });
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON' });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/logs/clear') {
      supervisor.clearLogs();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'POST' && urlPath === '/api/whatsapp/reset-auth') {
      const result = supervisor.resetWhatsAppAuth();
      sendJson(res, result.ok ? 200 : 409, result);
      return;
    }

    const projectRoot = supervisor.getProjectRoot();

    if (method === 'GET' && urlPath === '/api/features') {
      sendJson(res, 200, {
        ok: true,
        catalog: FEATURE_CATALOG,
        config: getFeaturesConfig(projectRoot),
      });
      return;
    }

    if (method === 'POST' && urlPath === '/api/features') {
      try {
        const body = await readJsonBody(req);
        const patch: {
          orders?: Partial<FeaturesConfig['orders']>;
          whatsapp?: Partial<FeaturesConfig['whatsapp']>;
          extensions?: FeaturesConfig['extensions'];
        } = {};
        if (body.orders && typeof body.orders === 'object' && !Array.isArray(body.orders)) {
          const o = body.orders as Record<string, unknown>;
          patch.orders = {};
          if (typeof o.enabled === 'boolean') patch.orders.enabled = o.enabled;
          if (typeof o.adminOnly === 'boolean') patch.orders.adminOnly = o.adminOnly;
        }
        if (body.whatsapp && typeof body.whatsapp === 'object' && !Array.isArray(body.whatsapp)) {
          const w = body.whatsapp as Record<string, unknown>;
          patch.whatsapp = {};
          if (typeof w.enabled === 'boolean') patch.whatsapp.enabled = w.enabled;
          if (typeof w.phone === 'string') patch.whatsapp.phone = w.phone;
        }
        if (body.extensions && typeof body.extensions === 'object' && !Array.isArray(body.extensions)) {
          patch.extensions = body.extensions as FeaturesConfig['extensions'];
        }
        const config = updateFeaturesConfig(patch, projectRoot);
        supervisor.notifyFeaturesUpdated();
        sendJson(res, 200, { ok: true, config, state: supervisor.getState() });
      } catch {
        sendJson(res, 400, { ok: false, error: 'Dữ liệu cấu hình không hợp lệ' });
      }
      return;
    }

    if (method === 'GET' && urlPath === '/api/orders/rules') {
      try {
        const file = ensureRulesFile(projectRoot);
        const rawText = fs.readFileSync(file, 'utf8');
        sendJson(res, 200, {
          ok: true,
          rules: getRules(projectRoot),
          rawText,
          sources: SOURCES,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err as Error)?.message ?? err) });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/orders/rules') {
      try {
        const body = await readJsonBody(req);
        const result = typeof body.rawText === 'string'
          ? applyRulesText(body.rawText, projectRoot)
          : (body.rules !== undefined ? applyRulesObject(body.rules, projectRoot) : null);

        if (!result) {
          sendJson(res, 400, { ok: false, errors: ['Thiếu dữ liệu rules hoặc rawText'] });
          return;
        }
        if (!result.ok) {
          sendJson(res, 400, { ok: false, errors: result.errors });
          return;
        }
        await rebuildOrderXlsx(projectRoot).catch((e) => console.warn('[Orders] rebuildOrderXlsx lỗi:', e));
        const rawText = fs.readFileSync(ensureRulesFile(projectRoot), 'utf8');
        supervisor.logSystem(
          `Đã lưu quy tắc đơn hàng mới từ Web Panel (${result.rules.columns.length} cột, từ khoá: ${result.rules.trigger.keywords.join(', ')})`,
        );
        sendJson(res, 200, {
          ok: true,
          rules: result.rules,
          backup: result.backup,
          rawText,
        });
      } catch {
        sendJson(res, 400, { ok: false, errors: ['Yêu cầu JSON không hợp lệ'] });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/orders/rules/reset') {
      try {
        const { backup } = resetRules(projectRoot);
        await rebuildOrderXlsx(projectRoot).catch((e) => console.warn('[Orders] rebuildOrderXlsx lỗi:', e));
        const rawText = fs.readFileSync(ensureRulesFile(projectRoot), 'utf8');
        supervisor.logSystem('Đã khôi phục quy tắc đơn hàng về mặc định từ Web Panel.');
        sendJson(res, 200, {
          ok: true,
          rules: getRules(projectRoot),
          backup,
          rawText,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err as Error)?.message ?? err) });
      }
      return;
    }

    if (method === 'POST' && urlPath === '/api/orders/test-parse') {
      try {
        const body = await readJsonBody(req);
        const text = typeof body.text === 'string' ? body.text : '';
        let rules = getRules(projectRoot);

        if (typeof body.rawText === 'string' && body.rawText.trim()) {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(body.rawText.replace(/^﻿/, ''));
          } catch (e) {
            sendJson(res, 400, { ok: false, errors: [`JSON không hợp lệ: ${(e as Error).message}`] });
            return;
          }
          const v = validateRules(parsedJson);
          if (!v.ok) {
            sendJson(res, 400, { ok: false, errors: v.errors });
            return;
          }
          rules = v.rules;
        } else if (body.rules && typeof body.rules === 'object') {
          const v = validateRules(body.rules);
          if (!v.ok) {
            sendJson(res, 400, { ok: false, errors: v.errors });
            return;
          }
          rules = v.rules;
        }

        const preview = previewOrderParse(text, {
          groupName: typeof body.groupName === 'string' ? body.groupName : undefined,
          sender: typeof body.sender === 'string' ? body.sender : undefined,
          source: typeof body.source === 'string' ? body.source : undefined,
          rules,
        });
        sendJson(res, 200, { ok: true, preview });
      } catch {
        sendJson(res, 400, { ok: false, errors: ['Yêu cầu test không hợp lệ'] });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  server.on('close', () => {
    supervisor.off('log', onLog);
    supervisor.off('state', onState);
    supervisor.off('logs_cleared', onCleared);
    for (const client of sseClients) {
      try { client.end(); } catch { /* ignore */ }
    }
    sseClients.clear();
  });

  return server;
}
