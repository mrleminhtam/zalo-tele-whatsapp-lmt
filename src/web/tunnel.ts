import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { loadProjectEnv } from './supervisor.js';
import { loadAdminDmIds } from './magicLink.js';
import { buildPanelDmHtml } from './panelReply.js';
import { PROJECT_ROOT } from '../utils/paths.js';

export interface TunnelManagerOptions {
  localPort: number;
  projectRoot?: string;
  cloudflaredBin?: string;
  notifyTelegram?: boolean;
  onUrl?: (url: string | null) => void;
  onLog?: (line: string) => void;
}

const QUICK_TUNNEL_RE = /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/;
const ipv4HttpsAgent = new https.Agent({ family: 4 });
const ipv4HttpAgent = new http.Agent({ family: 4 });

export function resolveCloudflaredBin(explicit?: string): string | null {
  const candidates = [
    explicit?.trim(),
    process.env.CLOUDFLARED_BIN?.trim(),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ].filter((c): c is string => Boolean(c));

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return 'cloudflared';
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function postTelegramMessage(apiRoot: string, token: string, chatId: string, html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const base = apiRoot.replace(/\/+$/, '');
    const target = new URL(`${base}/bot${token}/sendMessage`);
    const payload = JSON.stringify({
      chat_id: Number(chatId),
      text: html,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
    const isHttps = target.protocol === 'https:';
    const lib = isHttps ? https : http;
    const req = lib.request(
      target,
      {
        method: 'POST',
        agent: isHttps ? ipv4HttpsAgent : ipv4HttpAgent,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: 15_000,
      },
      (res) => {
        let body = '';
        res.on('data', (d) => { body += String(d); });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve();
          } else {
            reject(new Error(`Telegram HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
          }
        });
      },
    );
    req.on('timeout', () => { req.destroy(new Error('Telegram request timeout')); });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

export class TunnelManager {
  private readonly localPort: number;
  private readonly projectRoot: string;
  private readonly cloudflaredBin: string | null;
  private readonly notifyTelegram: boolean;
  private readonly onUrl?: (url: string | null) => void;
  private readonly onLog?: (line: string) => void;

  private child: ChildProcess | null = null;
  private stopped = false;
  private retryAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private currentUrl: string | null = null;
  private lastNotifiedUrl: string | null = null;

  constructor(options: TunnelManagerOptions) {
    this.localPort = options.localPort;
    this.projectRoot = options.projectRoot ?? PROJECT_ROOT;
    this.cloudflaredBin = resolveCloudflaredBin(options.cloudflaredBin);
    this.notifyTelegram = options.notifyTelegram ?? true;
    this.onUrl = options.onUrl;
    this.onLog = options.onLog;
  }

  private urlFilePath(): string {
    const envMap = loadProjectEnv(this.projectRoot);
    const rawData = envMap.DATA_DIR || process.env.DATA_DIR || 'data';
    const dataDir = path.isAbsolute(rawData) ? rawData : path.resolve(this.projectRoot, rawData);
    return path.join(dataDir, 'web-tunnel-url.txt');
  }

  private persistUrl(url: string | null): void {
    try {
      const file = this.urlFilePath();
      if (!url) {
        if (existsSync(file)) rmSync(file, { force: true });
        return;
      }
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${url}\n`, 'utf8');
    } catch { /* ignore */ }
  }

  private log(msg: string): void {
    this.onLog?.(`[Tunnel] ${msg}`);
  }

  getUrl(): string | null {
    return this.currentUrl;
  }

  start(): void {
    if (this.stopped || this.child) return;
    const bin = this.cloudflaredBin;
    if (!bin) {
      this.log('Không tìm thấy cloudflared.exe để tạo link từ xa.');
      return;
    }

    const startedAt = Date.now();
    const args = [
      'tunnel',
      '--url', `http://127.0.0.1:${this.localPort}`,
      '--no-autoupdate',
      '--metrics', '127.0.0.1:0',
    ];

    const child = spawn(bin, args, {
      cwd: this.projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.log(`Đang mở kết nối Cloudflare Quick Tunnel cho cổng ${this.localPort}…`);

    const scanChunk = (chunk: Buffer | string): void => {
      const text = chunk.toString();
      const match = QUICK_TUNNEL_RE.exec(text);
      if (match && match[0] !== this.currentUrl) {
        const url = match[0];
        this.currentUrl = url;
        this.retryAttempt = 0;
        this.persistUrl(url);
        this.log(`Link điều khiển từ xa: ${url}`);
        this.onUrl?.(url);
        if (this.notifyTelegram && url !== this.lastNotifiedUrl) {
          this.lastNotifiedUrl = url;
          void this.sendTelegramLinkWithRetry(url);
        }
      }
    };

    child.stdout?.on('data', scanChunk);
    child.stderr?.on('data', scanChunk);

    child.on('error', (err) => {
      this.log(`Lỗi chạy cloudflared: ${err.message}`);
    });

    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      this.currentUrl = null;
      this.persistUrl(null);
      this.onUrl?.(null);
      if (this.stopped) return;

      if (Date.now() - startedAt > 60_000) this.retryAttempt = 0;
      const delayMs = Math.min(60_000, 5_000 * Math.pow(2, Math.min(this.retryAttempt++, 3)));
      this.log(`Tunnel đã đóng (code=${code ?? 'null'}), tự kết nối lại sau ${Math.round(delayMs / 1000)}s…`);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.start();
      }, delayMs);
    });
  }

  private async sendTelegramLinkWithRetry(url: string): Promise<void> {
    const envMap = loadProjectEnv(this.projectRoot);
    const token = (envMap.TG_TOKEN || process.env.TG_TOKEN || '').trim();
    const groupId = (envMap.TG_GROUP_ID || process.env.TG_GROUP_ID || '').trim();
    if (!token || !groupId) return;

    const useLocal = ['1', 'true', 'yes', 'on'].includes((envMap.LOCAL_BOT_API || '').trim().toLowerCase());
    const apiRoot = useLocal && envMap.TG_LOCAL_SERVER ? envMap.TG_LOCAL_SERVER.trim() : 'https://api.telegram.org';
    const folderName = path.basename(this.projectRoot);
    const password = (envMap.WEB_UI_PASSWORD || process.env.WEB_UI_PASSWORD || '').trim();
    const rawData = envMap.DATA_DIR || process.env.DATA_DIR || 'data';
    const dataDir = path.isAbsolute(rawData) ? rawData : path.resolve(this.projectRoot, rawData);
    const adminDmIds = loadAdminDmIds(dataDir);

    const groupHtml = [
      `🌐 <b>Web UI điều khiển Bot (${escapeHtml(folderName)})</b>`,
      `🔗 Link mới: <a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`,
      `<i>Admin nhắn riêng lệnh ẩn <code>/panel</code> cho Bot để nhận link đăng nhập 1 chạm (không cần nhớ mật khẩu).</i>`,
    ].join('\n');

    const delays = [0, 5_000, 15_000, 30_000];
    for (let i = 0; i < delays.length; i++) {
      if (this.stopped || this.currentUrl !== url) return;
      if (delays[i]! > 0) await new Promise(r => setTimeout(r, delays[i]));
      try {
        if (adminDmIds.length > 0) {
          let sentDm = 0;
          for (const adminId of adminDmIds) {
            const dmHtml = buildPanelDmHtml({
              projectRoot: this.projectRoot,
              dataDir,
              port: this.localPort,
              password,
              tunnelUrl: url,
            });
            try {
              await postTelegramMessage(apiRoot, token, String(adminId), dmHtml);
              sentDm++;
            } catch { /* ignore individual DM failure */ }
          }
          if (sentDm > 0) {
            this.log(`Đã gửi link đăng nhập 1 chạm vào chat riêng của ${sentDm} Admin.`);
            return;
          }
        }
        await postTelegramMessage(apiRoot, token, groupId, groupHtml);
        this.log('Đã gửi thông báo link từ xa vào nhóm Telegram.');
        return;
      } catch (err) {
        if (i === delays.length - 1) {
          this.log(`Không gửi được link lên Telegram: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.persistUrl(null);
    const child = this.child;
    this.child = null;
    if (!child || !child.pid) return;

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      child.once('exit', finish);
      if (process.platform === 'win32') {
        execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => finish());
      } else {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
        setTimeout(finish, 1000);
      }
    });
  }
}
