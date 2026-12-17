import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { loadProjectEnv, type BotSupervisor } from './supervisor.js';
import { saveAdminDmId } from './magicLink.js';
import { buildPanelDmHtml } from './panelReply.js';

const ipv4HttpsAgent = new https.Agent({ family: 4 });
const ipv4HttpAgent = new http.Agent({ family: 4 });

interface TgApiResult<T = unknown> {
  ok: boolean;
  result?: T;
  description?: string;
}

/**
 * Lightweight standby Telegram poller that runs ONLY while the child bot is
 * STOPPED/CRASHED, so Admins can still message `/panel` (or `/panel on`) to
 * the Bot in Telegram to get a 1-tap login link or turn the Bot back ON!
 * Immediately aborts any in-flight `getUpdates` request before the child bot starts.
 */
export class StandbyTelegramPoller {
  private readonly supervisor: BotSupervisor;
  private readonly projectRoot: string;
  private readonly port: number;

  private active = false;
  private disposed = false;
  private currentReq: http.ClientRequest | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private offset = 0;

  constructor(supervisor: BotSupervisor, projectRoot: string, port: number) {
    this.supervisor = supervisor;
    this.projectRoot = projectRoot;
    this.port = port;

    this.supervisor.on('state', (st) => {
      if (this.disposed) return;
      if (st.status === 'stopped' || st.status === 'crashed') {
        this.scheduleResume(1500);
      } else {
        this.pause();
      }
    });
  }

  private getTgConfig(): { apiRoot: string; token: string; groupId: number; password: string; dataDir: string } | null {
    const envMap = loadProjectEnv(this.projectRoot);
    const token = (envMap.TG_TOKEN || process.env.TG_TOKEN || '').trim();
    const groupId = Number((envMap.TG_GROUP_ID || process.env.TG_GROUP_ID || '').trim());
    if (!token || !Number.isSafeInteger(groupId)) return null;
    const useLocal = ['1', 'true', 'yes', 'on'].includes((envMap.LOCAL_BOT_API || '').trim().toLowerCase());
    const apiRoot = (useLocal && envMap.TG_LOCAL_SERVER ? envMap.TG_LOCAL_SERVER.trim() : 'https://api.telegram.org').replace(/\/+$/, '');
    const password = (envMap.WEB_UI_PASSWORD || process.env.WEB_UI_PASSWORD || '').trim();
    const rawData = envMap.DATA_DIR || process.env.DATA_DIR || 'data';
    const dataDir = path.isAbsolute(rawData) ? rawData : path.resolve(this.projectRoot, rawData);
    return { apiRoot, token, groupId, password, dataDir };
  }

  private callTg<T = unknown>(
    apiRoot: string,
    token: string,
    method: string,
    body: Record<string, unknown>,
    trackAsPoll = false,
    timeoutMs = 25_000,
  ): Promise<TgApiResult<T>> {
    return new Promise((resolve, reject) => {
      const target = new URL(`${apiRoot}/bot${token}/${method}`);
      const payload = JSON.stringify(body);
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
          timeout: timeoutMs,
        },
        (res) => {
          let raw = '';
          res.on('data', (d) => { raw += String(d); });
          res.on('end', () => {
            if (trackAsPoll && this.currentReq === req) this.currentReq = null;
            try {
              resolve(JSON.parse(raw) as TgApiResult<T>);
            } catch {
              reject(new Error(`Invalid JSON from Telegram ${method}`));
            }
          });
        },
      );
      if (trackAsPoll) this.currentReq = req;
      req.on('timeout', () => { req.destroy(new Error('timeout')); });
      req.on('error', (err) => {
        if (trackAsPoll && this.currentReq === req) this.currentReq = null;
        reject(err);
      });
      req.write(payload);
      req.end();
    });
  }

  pause(): void {
    this.active = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.currentReq) {
      try { this.currentReq.destroy(); } catch { /* ignore */ }
      this.currentReq = null;
    }
  }

  private scheduleResume(delayMs: number): void {
    if (this.disposed || this.active || this.pollTimer) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      const st = this.supervisor.getState().status;
      if (!this.disposed && (st === 'stopped' || st === 'crashed')) {
        this.active = true;
        void this.loop();
      }
    }, delayMs);
  }

  private async isAdmin(cfg: NonNullable<ReturnType<StandbyTelegramPoller['getTgConfig']>>, userId: number): Promise<boolean> {
    try {
      const res = await this.callTg<{ status?: string }>(cfg.apiRoot, cfg.token, 'getChatMember', {
        chat_id: cfg.groupId,
        user_id: userId,
      }, false, 10_000);
      return res.ok && (res.result?.status === 'creator' || res.result?.status === 'administrator');
    } catch {
      return false;
    }
  }

  private async handleUpdate(cfg: NonNullable<ReturnType<StandbyTelegramPoller['getTgConfig']>>, upd: any): Promise<void> {
    const msg = upd?.message;
    const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
    if (!text) return;
    const m = /^\/(panel|start|webui)(?:@[A-Za-z0-9_]+)?(?:\s+(.*))?$/i.exec(text);
    if (!m) return;
    const cmd = m[1]!.toLowerCase();
    const arg = (m[2] ?? '').trim().toLowerCase();
    const chatId = msg.chat?.id;
    const chatType = msg.chat?.type;
    const fromId = msg.from?.id;
    const threadId = msg.message_thread_id;
    if (!chatId || !fromId) return;

    if (cmd === 'start' && chatType !== 'private') return;
    if (chatType !== 'private' && chatId !== cfg.groupId) return;

    // Immediately hide /panel if typed inside the group
    if (cmd === 'panel' && chatId === cfg.groupId && msg.message_id) {
      void this.callTg(cfg.apiRoot, cfg.token, 'deleteMessage', {
        chat_id: chatId,
        message_id: msg.message_id,
      }).catch(() => undefined);
    }

    if (!await this.isAdmin(cfg, fromId)) return;

    if (cmd === 'panel' && (arg === 'on' || arg === 'start')) {
      saveAdminDmId(cfg.dataDir, fromId);
      await this.callTg(cfg.apiRoot, cfg.token, 'sendMessage', {
        chat_id: fromId,
        text: '▶️ Đang bật lại Bot…',
      }).catch(() => undefined);
      this.pause();
      this.supervisor.start();
      return;
    }

    const html = buildPanelDmHtml({
      projectRoot: this.projectRoot,
      dataDir: cfg.dataDir,
      port: this.port,
      password: cfg.password,
      tunnelUrl: this.supervisor.getState().tunnelUrl,
      botStopped: true,
    });

    const dmRes = await this.callTg(cfg.apiRoot, cfg.token, 'sendMessage', {
      chat_id: fromId,
      text: html,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }).catch(() => ({ ok: false as const }));

    if (dmRes.ok) {
      saveAdminDmId(cfg.dataDir, fromId);
    } else if (chatId === cfg.groupId) {
      const hint = await this.callTg<{ message_id?: number }>(cfg.apiRoot, cfg.token, 'sendMessage', {
        chat_id: cfg.groupId,
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: '🔒 Hãy bấm vào tên Bot → chọn <b>Start</b> (hoặc nhắn <code>/panel</code> trong chat riêng 1-1 với Bot) để nhận link đăng nhập 1 chạm & mật khẩu riêng tư.',
        parse_mode: 'HTML',
      }).catch(() => null);
      if (hint?.ok && hint.result?.message_id) {
        setTimeout(() => {
          void this.callTg(cfg.apiRoot, cfg.token, 'deleteMessage', {
            chat_id: cfg.groupId,
            message_id: hint.result!.message_id,
          }).catch(() => undefined);
        }, 20_000);
      }
    }
  }

  private async loop(): Promise<void> {
    while (this.active && !this.disposed) {
      const cfg = this.getTgConfig();
      if (!cfg) {
        await new Promise(r => setTimeout(r, 5000));
        continue;
      }
      try {
        const res = await this.callTg<any[]>(cfg.apiRoot, cfg.token, 'getUpdates', {
          offset: this.offset,
          timeout: 15,
          allowed_updates: ['message'],
        }, true, 22_000);
        if (!this.active || this.disposed) break;
        if (res.ok && Array.isArray(res.result)) {
          for (const upd of res.result) {
            if (typeof upd?.update_id === 'number') {
              this.offset = upd.update_id + 1;
            }
            await this.handleUpdate(cfg, upd);
            if (!this.active) break;
          }
        }
      } catch {
        if (!this.active || this.disposed) break;
        await new Promise(r => setTimeout(r, 3000));
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
  }
}
