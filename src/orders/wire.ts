import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerOrderCommands } from './commands.js';
import { config } from '../config.js';
import { store } from '../store.js';
import { requestShutdown } from '../lifecycle.js';
import { PROJECT_ROOT } from '../utils/paths.js';
import { saveAdminDmId } from '../web/magicLink.js';
import { buildPanelDmHtml } from '../web/panelReply.js';
import { initFeatureManager } from '../features/runtime.js';
import { isOrderViewerUser } from '../features/config.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function registerHiddenPanelCommands(bot: any, isAdmin: (userId: number) => Promise<boolean>): void {
  const handleSecretPanel = async (ctx: any, isStartCmd = false): Promise<void> => {
    const chatId = ctx.chat?.id;
    const chatType = ctx.chat?.type;
    const fromId = ctx.from?.id;
    if (!chatId || !fromId) return;

    if (isStartCmd && chatType !== 'private') return;
    if (chatType !== 'private' && chatId !== config.telegram.groupId) return;

    // If /panel was typed inside the shared group, delete the command message immediately!
    if (!isStartCmd && chatId === config.telegram.groupId) {
      await ctx.deleteMessage().catch(() => undefined);
    }

    if (!await isAdmin(fromId)) {
      if (chatType === 'private') {
        if (isStartCmd) {
          if (isOrderViewerUser(ctx.from)) {
            await ctx.reply(
              '👋 <b>Xin chào! Bạn đã được cấp toàn quyền tra cứu & tải file Excel đơn hàng.</b>\n\n' +
                '• Bấm các nút bên dưới để xem thống kê theo kỳ, chuyển trang hoặc tải file Excel.\n' +
                '• Hoặc gõ lệnh <code>/order</code> (hôm nay), <code>/order all</code> (toàn bộ), <code>/order excel</code> (tải ngay Excel).',
              {
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [
                      { text: '📦 Đơn hôm nay', callback_data: 'ord:td:v:1:a' },
                      { text: '📊 Toàn bộ đơn', callback_data: 'ord:all:v:1:a' },
                    ],
                    [
                      { text: '📥 Tải file Excel toàn bộ', callback_data: 'ord:all:x:1:a' },
                    ],
                  ],
                },
              },
            ).catch(() => undefined);
          } else {
            await ctx.reply(
              `👋 Xin chào! Tài khoản của bạn hiện chưa được cấp quyền xem đơn hàng.\n` +
                `🆔 ID Telegram của bạn: <code>${fromId}</code>\n` +
                `<i>Hãy gửi mã ID này cho Admin để được cấp quyền trên Panel.</i>`,
              { parse_mode: 'HTML' },
            ).catch(() => undefined);
          }
        } else {
          await ctx.reply('⛔ Chỉ Admin của nhóm bridge mới có quyền dùng lệnh quản trị này.').catch(() => undefined);
        }
      }
      return;
    }

    const rawText = typeof ctx.message?.text === 'string' ? ctx.message.text.trim() : '';
    const arg = rawText.split(/\s+/)[1]?.toLowerCase() ?? '';
    if (!isStartCmd && (arg === 'off' || arg === 'stop')) {
      saveAdminDmId(config.dataDir, fromId);
      await (bot as any).telegram.sendMessage(
        fromId,
        '⏹ Đang tắt Bot an toàn… (Khi cần bật lại, nhắn <code>/panel on</code> hoặc bấm vào link từ <code>/panel</code>).',
        { parse_mode: 'HTML' },
      ).catch(() => undefined);
      setTimeout(() => { void requestShutdown('Stopped via /panel off', 0); }, 400);
      return;
    }

    const port = Number(process.env.WEB_UI_PORT || 3803);
    const password = (process.env.WEB_UI_PASSWORD || '').trim();
    const html = buildPanelDmHtml({
      projectRoot: PROJECT_ROOT,
      dataDir: config.dataDir,
      port,
      password,
    });

    try {
      await (bot as any).telegram.sendMessage(fromId, html, {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      saveAdminDmId(config.dataDir, fromId);
    } catch {
      if (chatId === config.telegram.groupId) {
        const threadId = ctx.message?.message_thread_id;
        const hint = await ctx.reply(
          '🔒 Hãy bấm vào tên Bot → chọn <b>Start</b> (hoặc nhắn <code>/panel</code> trong chat riêng 1-1 với Bot) để nhận link đăng nhập 1 chạm & mật khẩu riêng tư.',
          { ...(threadId ? { message_thread_id: threadId } : {}), parse_mode: 'HTML' },
        ).catch(() => null);
        if (hint?.message_id) {
          setTimeout(() => {
            void (bot as any).telegram.deleteMessage(chatId, hint.message_id).catch(() => undefined);
          }, 20_000);
        }
      }
    }
  };

  // Hidden commands: NOT registered in setMyCommands menu
  bot.command('panel', (ctx: any) => handleSecretPanel(ctx, false));
  bot.command('start', (ctx: any) => handleSecretPanel(ctx, true));
  bot.command('id', async (ctx: any) => {
    if (ctx.chat?.type !== 'private' && ctx.chat?.id !== config.telegram.groupId) return;
    const uid = ctx.from?.id;
    const uname = ctx.from?.username ? `@${escHtml(ctx.from.username)}` : '(không có username)';
    const threadId = ctx.chat?.type === 'private' ? undefined : ctx.message?.message_thread_id;
    await ctx.reply(
      `🆔 ID Telegram: <code>${uid ?? '?'}</code>\n👤 Username: ${uname}`,
      { ...(threadId ? { message_thread_id: threadId } : {}), parse_mode: 'HTML' },
    ).catch(() => undefined);
  });

  bot.command('webui', async (ctx: any) => {
    if (ctx.chat?.id !== config.telegram.groupId && ctx.chat?.type !== 'private') return;
    if (ctx.chat?.type === 'private') {
      await handleSecretPanel(ctx, false);
      return;
    }
    const threadId = ctx.message?.message_thread_id;
    const replyOpts = threadId ? { message_thread_id: threadId } : {};
    if (!ctx.from?.id || !await isAdmin(ctx.from.id)) {
      await ctx.reply('⛔ Chỉ admin Telegram mới có thể xem link Web UI.', replyOpts);
      return;
    }
    const port = Number(process.env.WEB_UI_PORT || 3803);
    const tunnelFile = path.join(config.dataDir, 'web-tunnel-url.txt');
    let tunnelUrl = '';
    try {
      if (fs.existsSync(tunnelFile)) tunnelUrl = fs.readFileSync(tunnelFile, 'utf8').trim();
    } catch { /* ignore */ }

    const localUrls: string[] = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const addr of list ?? []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          localUrls.push(`http://${addr.address}:${port}`);
        }
      }
    }

    const lines = [
      `🌐 <b>Web UI điều khiển Bot (${escHtml(path.basename(PROJECT_ROOT))})</b>`,
      tunnelUrl
        ? `🔗 Từ xa: <a href="${escHtml(tunnelUrl)}">${escHtml(tunnelUrl)}</a>`
        : '⚠️ <i>Link Cloudflare Quick Tunnel chưa sẵn sàng.</i>',
      ...(localUrls.length ? [`🏠 Mạng nội bộ / VPN: ${localUrls.map(u => `<code>${escHtml(u)}</code>`).join(' · ')}`] : []),
      `<i>Mẹo: Nhắn riêng <code>/panel</code> cho Bot để nhận link đăng nhập 1 chạm (khỏi nhập mật khẩu).</i>`,
    ];
    await ctx.reply(lines.join('\n'), { ...replyOpts, parse_mode: 'HTML', disable_web_page_preview: true });
  });
}

/**
 * Đăng ký lệnh /order và các lệnh ẩn điều khiển Web UI vào bot Telegram.
 */
export function wireOrderCommands(bot: any): void {
  const isAdmin = async (userId: number): Promise<boolean> => {
    try {
      const m = await (bot as any).telegram.getChatMember(config.telegram.groupId, userId);
      return m.status === 'creator' || m.status === 'administrator';
    } catch {
      return false;
    }
  };

  registerOrderCommands(bot, {
    groupId: config.telegram.groupId,
    topicGroupName: (threadId: number) => {
      const s = store as any;
      const entry = typeof s.getEntryByTopic === 'function'
        ? s.getEntryByTopic(threadId)
        : s.all?.().find((e: any) => e.topicId === threadId);
      return entry?.name as string | undefined;
    },
    isAdmin,
  });

  registerHiddenPanelCommands(bot, isAdmin);
  initFeatureManager(bot, isAdmin);
}
