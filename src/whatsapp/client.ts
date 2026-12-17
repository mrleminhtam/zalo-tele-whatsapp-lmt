/**
 * Thu thập đơn từ WhatsApp qua Baileys (thư viện không chính thức).
 * - Chỉ ĐỌC: không bao giờ gửi tin vào WhatsApp.
 * - Không bridge nhóm WhatsApp sang Telegram; chỉ ghi đơn + báo vào topic General.
 * - Bật bằng WHATSAPP_ENABLED=1. Đăng nhập lần đầu bằng mã ghép cặp (WHATSAPP_PHONE) hoặc QR.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import path from 'node:path';
import { captureOrderMessage, handleOrderRecall } from '../orders/index.js';
import { textOf, quotedIdOf, senderOf, toSeconds } from './extract.js';
import { useSafeMultiFileAuthState } from './authState.js';
import { computeWhatsAppCatchUpCutoffSec, updateWhatsAppOnline } from '../utils/syncState.js';
import { getFeaturesConfig } from '../features/config.js';

export interface WhatsAppHooks {
  /** Gửi HTML vào topic General của Telegram */
  notify: (html: string) => unknown;
  notifyPhoto?: (png: Buffer, caption: string) => unknown;
  /** Ghi đè số điện thoại ghép cặp (nếu không truyền sẽ đọc từ features.json / .env) */
  phone?: string;
}

let _activeShutdown: (() => void) | null = null;
let _activePhone = '';
let _processHooksBound = false;

export function isWhatsAppRunning(): boolean {
  return _activeShutdown !== null;
}

export function getActiveWhatsAppPhone(): string {
  return _activePhone;
}

export function stopWhatsApp(): void {
  if (_activeShutdown) {
    const fn = _activeShutdown;
    _activeShutdown = null;
    _activePhone = '';
    fn();
  }
}

const waId = (id: string) => `wa:${id}`;

function sendIpc(payload: Record<string, unknown>): void {
  try {
    if (typeof process.send === 'function') process.send(payload);
  } catch { /* ignore when not spawned with IPC */ }
}

function formatLogArgs(args: unknown[]): string {
  return args.map((a) => {
    if (typeof a === 'string') return a;
    if (a instanceof Error) return a.message;
    try { return JSON.stringify(a); } catch { return String(a); }
  }).join(' ').slice(0, 400);
}

function createBaileysLogger(): any {
  const logger: any = {
    level: 'warn',
    child() { return logger; },
    trace() {},
    debug() {},
    info() {},
    warn(...args: unknown[]) {
      const msg = formatLogArgs(args);
      if (msg) console.warn('[WhatsApp]', msg);
    },
    error(...args: unknown[]) {
      const msg = formatLogArgs(args);
      if (msg) console.error('[WhatsApp]', msg);
    },
    fatal(...args: unknown[]) {
      const msg = formatLogArgs(args);
      if (msg) console.error('[WhatsApp]', msg);
    },
  };
  return logger;
}

export async function startWhatsApp(hooks: WhatsAppHooks): Promise<void> {
  // Nếu đang có phiên chạy trước đó, ngắt sạch trước khi mở phiên mới
  stopWhatsApp();

  // Import bằng biến để tsc không bắt buộc phải có gói khi chưa cài
  const pkg = 'baileys';
  let B: any;
  try {
    B = await import(/* @vite-ignore */ pkg);
  } catch {
    console.error('[WhatsApp] Chưa cài gói baileys. Chạy: npm install baileys@7.0.0-rc14');
    sendIpc({ type: 'service', service: 'whatsapp', status: 'error', detail: 'Chưa cài baileys' });
    hooks.notify('⚠️ <b>WhatsApp</b>: Chưa cài gói <code>baileys</code> trên thư mục bot này (chạy <code>npm install baileys@7.0.0-rc14</code> để dùng WhatsApp).');
    return;
  }
  const makeWASocket = B.default?.default ?? B.default ?? B.makeWASocket;
  const { fetchLatestBaileysVersion, makeCacheableSignalKeyStore, Browsers,
    DisconnectReason, normalizeMessageContent, isJidGroup, isJidBroadcast, WAMessageStubType } = B;

  const authDir = process.env.WHATSAPP_AUTH_DIR || path.resolve(process.env.DATA_DIR || 'data', 'whatsapp-auth');
  const phone = (hooks.phone ?? getFeaturesConfig().whatsapp.phone ?? process.env.WHATSAPP_PHONE ?? '').replace(/\D/g, '');
  const waLogger = createBaileysLogger();
  const groupNames = new Map<string, string>();
  let stopped = false;
  let currentSock: any = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connecting = false;
  let retryAttempt = 0;
  let hasNotifiedInitialOpen = false;
  let wasDisconnectedWarned = false;
  let onlineHeartbeat: ReturnType<typeof setInterval> | null = null;
  let catchUpCutoffSec = computeWhatsAppCatchUpCutoffSec();

  const stopHeartbeat = (): void => {
    if (onlineHeartbeat) {
      clearInterval(onlineHeartbeat);
      onlineHeartbeat = null;
    }
  };

  const cleanupSocket = (sock: any): void => {
    if (!sock) return;
    try {
      sock.ev?.removeAllListeners?.('creds.update');
      sock.ev?.removeAllListeners?.('connection.update');
      sock.ev?.removeAllListeners?.('groups.update');
      sock.ev?.removeAllListeners?.('messages.upsert');
      sock.ev?.removeAllListeners?.('messages.update');
    } catch { /* ignore */ }
    try { sock.ws?.close?.(); } catch { /* ignore */ }
    try { sock.end?.(undefined); } catch { /* ignore */ }
  };

  const scheduleReconnect = (delayMs: number): void => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect().catch((e) => console.error('[WhatsApp] Lỗi kết nối lại:', e));
    }, delayMs);
  };

  const browserTuple = process.platform === 'win32'
    ? (Browsers?.windows?.('Chrome') ?? ['Windows', 'Chrome', '131.0.0'])
    : (Browsers?.macOS?.('Chrome') ?? ['Mac OS', 'Chrome', '131.0.0']);

  const connect = async (): Promise<void> => {
    if (stopped || connecting) return;
    connecting = true;
    stopHeartbeat();
    catchUpCutoffSec = computeWhatsAppCatchUpCutoffSec();
    sendIpc({ type: 'service', service: 'whatsapp', status: 'connecting' });
    try {
      cleanupSocket(currentSock);
      currentSock = null;

      const { state, saveCreds } = await useSafeMultiFileAuthState(authDir, B);
      let version: number[] | undefined;
      try { version = (await fetchLatestBaileysVersion()).version; } catch { /* dùng mặc định */ }

      const sock = makeWASocket({
        version,
        browser: browserTuple,
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, waLogger) },
        logger: waLogger,
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
      });
      currentSock = sock;

      sock.ev.on('creds.update', saveCreds);

      let pairingAsked = false;
      sock.ev.on('connection.update', async (u: any) => {
        if (sock !== currentSock) return;

        if (u.qr && !state.creds.registered) {
          if (phone && !pairingAsked) {
            pairingAsked = true;
            try {
              const code = await sock.requestPairingCode(phone);
              console.log(`[WhatsApp] MÃ GHÉP CẶP: ${code}  → WhatsApp > Thiết bị đã liên kết > Liên kết bằng số điện thoại`);
              sendIpc({ type: 'wa_pairing', code });
              hooks.notify(`📱 <b>WhatsApp</b>: mã ghép cặp <code>${code}</code>\nWhatsApp → Thiết bị đã liên kết → Liên kết thiết bị → Liên kết bằng số điện thoại.`);
            } catch (e) { console.error('[WhatsApp] Không lấy được mã ghép cặp:', e); }
          } else if (!phone) {
            sendIpc({ type: 'wa_qr', qr: u.qr });
            try {
              const qrt: any = await import('qrcode-terminal');
              (qrt.default ?? qrt).generate(u.qr, { small: true });
              console.log('[WhatsApp] Quét mã QR ở trên bằng WhatsApp > Thiết bị đã liên kết.');
            } catch { console.log('[WhatsApp] QR:', u.qr); }
          }
        }

        if (u.connection === 'open') {
          retryAttempt = 0;
          updateWhatsAppOnline(Math.floor(Date.now() / 1000), undefined, true);
          stopHeartbeat();
          onlineHeartbeat = setInterval(() => updateWhatsAppOnline(), 30_000);
          console.log('[WhatsApp] Đã kết nối — đang lắng nghe đơn.');
          sendIpc({ type: 'service', service: 'whatsapp', status: 'online', detail: state.creds?.me?.id || '' });
          sendIpc({ type: 'wa_pairing', code: null });
          if (!hasNotifiedInitialOpen || wasDisconnectedWarned) {
            hooks.notify('✅ <b>WhatsApp</b> đã kết nối (chỉ ghi đơn, không gửi tin).');
          }
          hasNotifiedInitialOpen = true;
          wasDisconnectedWarned = false;
        }

        if (u.connection === 'close') {
          stopHeartbeat();
          const err = u.lastDisconnect?.error;
          const code = err?.output?.statusCode ?? err?.statusCode;
          const errMsg = err?.message ? ` (${err.message})` : '';
          cleanupSocket(sock);
          if (currentSock === sock) currentSock = null;

          if (stopped) {
            sendIpc({ type: 'service', service: 'whatsapp', status: 'offline' });
            return;
          }

          if (code === DisconnectReason.loggedOut) {
            console.error(`[WhatsApp] Đã bị đăng xuất (mã 401)${errMsg}. Xoá thư mục ${authDir} và khởi động lại để ghép cặp lại.`);
            sendIpc({ type: 'service', service: 'whatsapp', status: 'error', detail: 'Đã bị đăng xuất (401)' });
            hooks.notify('⚠️ <b>WhatsApp</b> đã bị đăng xuất. Cần ghép cặp lại (bấm Xoá phiên WhatsApp trên Web UI hoặc xoá thư mục whatsapp-auth rồi khởi động lại bot).');
            return;
          }

          if (code === DisconnectReason.connectionReplaced) {
            console.warn(`[WhatsApp] Phiên bị thay thế / xung đột (mã 440)${errMsg} — chờ 30 giây rồi thử lại.`);
            sendIpc({ type: 'service', service: 'whatsapp', status: 'reconnecting', detail: 'Xung đột phiên (440)' });
            if (!wasDisconnectedWarned) {
              wasDisconnectedWarned = true;
              hooks.notify('⚠️ <b>WhatsApp</b> bị ngắt do xung đột phiên (440). Kiểm tra xem có bot khác dùng chung số này không; sẽ thử lại sau 30 giây.');
            }
            scheduleReconnect(30_000);
            return;
          }

          if (code === DisconnectReason.restartRequired) {
            console.log('[WhatsApp] Máy chủ yêu cầu khởi động lại kết nối (mã 515) — kết nối lại sau 2 giây.');
            sendIpc({ type: 'service', service: 'whatsapp', status: 'reconnecting', detail: 'Restart required (515)' });
            scheduleReconnect(2_000);
            return;
          }

          const delay = Math.min(60_000, 5_000 * Math.pow(2, Math.min(retryAttempt, 4)));
          retryAttempt++;
          console.log(`[WhatsApp] Mất kết nối (mã ${code ?? '?'})${errMsg} — thử lại sau ${Math.round(delay / 1000)} giây.`);
          sendIpc({ type: 'service', service: 'whatsapp', status: 'reconnecting', detail: `Mã ${code ?? '?'}` });
          if (retryAttempt >= 3 && !wasDisconnectedWarned) {
            wasDisconnectedWarned = true;
            hooks.notify(`⚠️ <b>WhatsApp</b> mất kết nối liên tục (mã ${code ?? '?'}), đang thử kết nối lại…`);
          }
          scheduleReconnect(delay);
        }
      });

      const groupName = async (jid: string): Promise<string> => {
        const hit = groupNames.get(jid);
        if (hit) return hit;
        try {
          const md = await sock.groupMetadata(jid);
          if (md?.subject) { groupNames.set(jid, md.subject); return md.subject; }
        } catch { /* bỏ qua */ }
        return jid.split('@')[0];
      };
      sock.ev.on('groups.update', (arr: any[]) => {
        for (const g of arr ?? []) if (g.id && g.subject) groupNames.set(g.id, g.subject);
      });

      const handle = async (msg: any, isEdit = false): Promise<void> => {
        const jid: string | undefined = msg?.key?.remoteJid;
        if (!jid || !isJidGroup(jid) || isJidBroadcast(jid) || !msg.key.id) return;
        const content = normalizeMessageContent(msg.message);
        const text = textOf(content);
        if (!text) return;
        const name = await groupName(jid);
        const ts = toSeconds(msg.messageTimestamp);
        const quoted = quotedIdOf(content);
        captureOrderMessage({
          groupName: name,
          sender: senderOf(msg),
          text,
          receivedAt: ts ? new Date(ts * 1000) : new Date(),
          msgIds: [waId(msg.key.id)],
          quotedMsgIds: quoted ? [waId(quoted)] : [],
          source: 'WhatsApp',
          notify: (html: string) => hooks.notify(`💬 <b>WhatsApp · ${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</b>\n${html}`),
        });
        void isEdit;
      };

      sock.ev.on('messages.upsert', async (ev: any) => {
        if (ev.type !== 'notify' && ev.type !== 'append') return;
        const isOfflineAppend = ev.type === 'append';
        if (!isOfflineAppend) updateWhatsAppOnline();

        for (const m of ev.messages ?? []) {
          try {
            if (isOfflineAppend) {
              const jid: string | undefined = m?.key?.remoteJid;
              if (!jid || !isJidGroup(jid) || isJidBroadcast(jid)) continue;
              const ts = toSeconds(m.messageTimestamp);
              if (!ts || ts < catchUpCutoffSec) continue;
              console.log(`[WhatsApp] Đồng bộ bù tin offline (${m.key?.id ?? '?'})`);
            }
            if (m.messageStubType === WAMessageStubType?.REVOKE && m.key?.id) { await handleOrderRecall(waId(m.key.id)); continue; }
            const pm = normalizeMessageContent(m.message)?.protocolMessage;
            if (pm?.type === 0 /* REVOKE */ && pm.key?.id) { await handleOrderRecall(waId(pm.key.id)); continue; }
            await handle(m);
          } catch (e) { console.error('[WhatsApp] Lỗi xử lý tin:', e); }
        }
      });

      sock.ev.on('messages.update', async (arr: any[]) => {
        for (const u of arr ?? []) {
          try {
            const id = u.key?.id;
            if (!id || !u.key?.remoteJid || !isJidGroup(u.key.remoteJid)) continue;
            if (u.update?.messageStubType === WAMessageStubType?.REVOKE) { await handleOrderRecall(waId(id)); continue; }
            // Tin được sửa: coi như thu hồi bản cũ rồi ghi lại bản mới
            const edited = normalizeMessageContent(u.update?.message)?.editedMessage?.message
              ?? u.update?.message?.editedMessage?.message;
            if (edited) {
              await handleOrderRecall(waId(id));
              await handle({ key: u.key, message: edited, pushName: u.update?.pushName, messageTimestamp: Math.floor(Date.now() / 1000) }, true);
            }
          } catch (e) { console.error('[WhatsApp] Lỗi xử lý cập nhật tin:', e); }
        }
      });
    } finally {
      connecting = false;
    }
  };

  const shutdown = (): void => {
    if (stopped) return;
    stopped = true;
    if (_activeShutdown === shutdown) {
      _activeShutdown = null;
      _activePhone = '';
    }
    stopHeartbeat();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    cleanupSocket(currentSock);
    currentSock = null;
    sendIpc({ type: 'service', service: 'whatsapp', status: 'offline' });
  };

  _activeShutdown = shutdown;
  _activePhone = phone;

  if (!_processHooksBound) {
    _processHooksBound = true;
    process.once('SIGINT', () => stopWhatsApp());
    process.once('SIGTERM', () => stopWhatsApp());
    process.on('message', (msg: any) => {
      if (msg?.type === 'shutdown') stopWhatsApp();
    });
  }

  await connect();
}
