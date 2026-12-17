/* eslint-disable @typescript-eslint/no-explicit-any */
import { config } from '../config.js';
import {
  FEATURE_CATALOG,
  getFeaturesConfig,
  updateFeaturesConfig,
  type FeaturesConfig,
} from './config.js';

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function notifySupervisor(): void {
  try {
    if (typeof process.send === 'function') {
      process.send({ type: 'features_changed_by_bot' });
    }
  } catch { /* ignore */ }
}

let _notifyGroup: ((html: string) => void) | null = null;
let _ipcHookBound = false;
let _syncChain: Promise<void> = Promise.resolve();

/**
 * Đồng bộ trạng thái chạy thực tế của các module (vd: bật/tắt kết nối WhatsApp ngay lập tức
 * mà không cần khởi động lại tiến trình bot Zalo-TG).
 */
export function syncRuntimeFeatures(): Promise<void> {
  _syncChain = _syncChain.then(async () => {
    const cfg = getFeaturesConfig();
    const mod = '../whatsapp/client.js';
    let waClient: any;
    try {
      waClient = await import(/* @vite-ignore */ mod);
    } catch (err) {
      console.error('[Features] Không nạp được module WhatsApp:', err);
      return;
    }

    const notify = _notifyGroup ?? (() => undefined);
    if (cfg.whatsapp.enabled) {
      const desiredPhone = cfg.whatsapp.phone || '';
      const running = Boolean(waClient.isWhatsAppRunning?.());
      const curPhone = String(waClient.getActiveWhatsAppPhone?.() ?? '');
      if (!running || (desiredPhone && desiredPhone !== curPhone)) {
        console.log(`[Features] Bật module WhatsApp${desiredPhone ? ` (SĐT: ${desiredPhone})` : ''}…`);
        await waClient.startWhatsApp({ notify, phone: desiredPhone });
      }
    } else if (waClient.isWhatsAppRunning?.()) {
      console.log('[Features] Tắt module WhatsApp theo cấu hình.');
      waClient.stopWhatsApp();
    }
  }).catch((err) => {
    console.error('[Features] Lỗi đồng bộ tính năng:', err);
  });
  return _syncChain;
}

function renderFeaturesPanel(cfg: FeaturesConfig): {
  text: string;
  markup: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
} {
  const ordIcon = cfg.orders.enabled ? '🟢 ĐANG BẬT' : '⚪ ĐANG TẮT';
  const waIcon = cfg.whatsapp.enabled ? '🟢 ĐANG BẬT' : '⚪ ĐANG TẮT';
  const admIcon = cfg.orders.adminOnly ? '🔒 Chỉ Admin' : '👥 Mọi thành viên nhóm';

  const lines = [
    '🧩 <b>Quản lý Tính năng (Modules)</b>',
    '',
    `1️⃣ <b>${escHtml(FEATURE_CATALOG[0].name)}</b>: <b>${ordIcon}</b>`,
    `   • Quyền xem báo cáo <code>/order</code>: ${admIcon}`,
    `   • <i>${escHtml(FEATURE_CATALOG[0].description)}</i>`,
    '',
    `2️⃣ <b>${escHtml(FEATURE_CATALOG[1].name)}</b>: <b>${waIcon}</b>`,
    `   • SĐT ghép cặp: <code>${escHtml(cfg.whatsapp.phone || 'chưa đặt (quét QR)')}</code>`,
    `   • <i>${escHtml(FEATURE_CATALOG[1].description)}</i>`,
    '',
    '💡 <b>Lệnh nhanh:</b>',
    '• <code>/features orders on</code> | <code>off</code>',
    '• <code>/features whatsapp on [SĐT]</code> | <code>off</code>',
    '• <code>/orderconfig</code> — chỉnh sửa form & quy tắc bóc tách đơn',
  ];

  const inline_keyboard = [
    [
      {
        text: cfg.orders.enabled ? '🟢 Đơn hàng: BẬT (bấm để tắt)' : '⚪ Đơn hàng: TẮT (bấm để bật)',
        callback_data: 'feat:toggle:orders',
      },
    ],
    [
      {
        text: cfg.orders.adminOnly ? '🔒 /order: Chỉ Admin' : '👥 /order: Cả nhóm xem được',
        callback_data: 'feat:toggle:adminOnly',
      },
    ],
    [
      {
        text: cfg.whatsapp.enabled ? '🟢 WhatsApp: BẬT (bấm để tắt)' : '⚪ WhatsApp: TẮT (bấm để bật)',
        callback_data: 'feat:toggle:whatsapp',
      },
    ],
    [
      {
        text: '📋 Cấu hình Form & Quy tắc Đơn (/orderconfig)',
        callback_data: 'ordcfg:menu',
      },
    ],
  ];

  return { text: lines.join('\n'), markup: { inline_keyboard } };
}

export function initFeatureManager(
  bot: any,
  isAdmin: (userId: number) => Promise<boolean>,
): void {
  _notifyGroup = (html: string) => {
    void (bot as any).telegram
      .sendMessage(config.telegram.groupId, html, { parse_mode: 'HTML' })
      .catch((e: unknown) => console.error('[WhatsApp] Gửi Telegram lỗi:', e));
  };

  if (!_ipcHookBound) {
    _ipcHookBound = true;
    process.on('message', (msg: any) => {
      if (msg?.type === 'features_updated') {
        void syncRuntimeFeatures();
      }
    });
  }

  const handleFeaturesCmd = async (ctx: any): Promise<void> => {
    const chatId = ctx.chat?.id;
    const chatType = ctx.chat?.type;
    const fromId = ctx.from?.id;
    if (!chatId || !fromId) return;
    if (chatType !== 'private' && chatId !== config.telegram.groupId) return;

    const threadId: number | undefined = chatType !== 'private' ? ctx.message?.message_thread_id : undefined;
    const replyOpts = {
      ...(threadId ? { message_thread_id: threadId } : {}),
      parse_mode: 'HTML' as const,
    };

    if (!(await isAdmin(fromId))) {
      await ctx.telegram.sendMessage(chatId, '⛔ Chỉ Admin mới được bật/tắt tính năng của Bot.', replyOpts).catch(() => undefined);
      return;
    }

    const rawArgs = String(ctx.message?.text ?? '').replace(/^\/(?:features|modules)(?:@\w+)?/i, '').trim();
    if (rawArgs) {
      const parts = rawArgs.split(/\s+/);
      const target = (parts[0] ?? '').toLowerCase();
      const action = (parts[1] ?? '').toLowerCase();
      const extra = parts.slice(2).join('').replace(/\D/g, '');

      if ((target === 'orders' || target === 'order' || target === 'donhang') && (action === 'on' || action === 'off')) {
        const enabled = action === 'on';
        const next = updateFeaturesConfig({ orders: { enabled } });
        notifySupervisor();
        const view = renderFeaturesPanel(next);
        await ctx.telegram.sendMessage(
          chatId,
          `✅ Đã <b>${enabled ? 'BẬT' : 'TẮT'}</b> tính năng Thu thập Đơn hàng.\n\n${view.text}`,
          { ...replyOpts, reply_markup: view.markup },
        );
        return;
      }

      if ((target === 'whatsapp' || target === 'wa') && (action === 'on' || action === 'off')) {
        const enabled = action === 'on';
        const patch: { enabled: boolean; phone?: string } = { enabled };
        if (extra) patch.phone = extra;
        const next = updateFeaturesConfig({ whatsapp: patch });
        notifySupervisor();
        void syncRuntimeFeatures();
        const view = renderFeaturesPanel(next);
        await ctx.telegram.sendMessage(
          chatId,
          `✅ Đã <b>${enabled ? 'BẬT' : 'TẮT'}</b> kết nối WhatsApp (áp dụng ngay, không cần khởi động lại bot).\n\n${view.text}`,
          { ...replyOpts, reply_markup: view.markup },
        );
        return;
      }
    }

    const cfg = getFeaturesConfig();
    const view = renderFeaturesPanel(cfg);
    await ctx.telegram.sendMessage(chatId, view.text, { ...replyOpts, reply_markup: view.markup });
  };

  bot.command('features', handleFeaturesCmd);
  bot.command('modules', handleFeaturesCmd);

  bot.action(/^feat:toggle:(orders|whatsapp|adminOnly)$/, async (ctx: any) => {
    const msg = ctx.callbackQuery?.message;
    const chatId = msg?.chat?.id;
    const chatType = msg?.chat?.type;
    const fromId = ctx.from?.id;
    if (!chatId || !fromId) return;
    if (chatType !== 'private' && chatId !== config.telegram.groupId) return;

    if (!(await isAdmin(fromId))) {
      await ctx.answerCbQuery('⛔ Chỉ Admin mới được đổi cài đặt này.', { show_alert: true });
      return;
    }

    const key = String(ctx.callbackQuery?.data ?? '').split(':')[2];
    const cur = getFeaturesConfig();
    let next: FeaturesConfig;
    let toast = '';

    if (key === 'orders') {
      const enabled = !cur.orders.enabled;
      next = updateFeaturesConfig({ orders: { enabled } });
      toast = enabled ? '🟢 Đã BẬT Thu thập Đơn hàng' : '⚪ Đã TẮT Thu thập Đơn hàng';
    } else if (key === 'adminOnly') {
      const adminOnly = !cur.orders.adminOnly;
      next = updateFeaturesConfig({ orders: { adminOnly } });
      toast = adminOnly ? '🔒 /order: Chỉ Admin' : '👥 /order: Cả nhóm dùng được';
    } else {
      const enabled = !cur.whatsapp.enabled;
      next = updateFeaturesConfig({ whatsapp: { enabled } });
      void syncRuntimeFeatures();
      toast = enabled ? '🟢 Đã BẬT kết nối WhatsApp' : '⚪ Đã TẮT kết nối WhatsApp';
    }

    notifySupervisor();
    await ctx.answerCbQuery(toast);
    const view = renderFeaturesPanel(next);
    try {
      await ctx.editMessageText(view.text, { parse_mode: 'HTML', reply_markup: view.markup });
    } catch { /* ignore not modified */ }
  });

  // Khởi chạy các module đang bật sau 2.5s để Telegram/Zalo khởi tạo xong trước
  setTimeout(() => {
    void syncRuntimeFeatures();
  }, 2_500);
}
