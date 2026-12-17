import fs from 'node:fs';
import { loadOrderRows } from './store.js';
import {
  SOURCES,
  getRules,
  ensureRulesFile,
  applyRulesObject,
  applyRulesText,
  resetRules,
  type OrderRules,
} from './rules.js';
import { parsePeriodArgs, periodFromCode, type Period } from './period.js';
import { filterRows, renderReport, pageCount, exportFileName } from './report.js';
import { previewOrderParse } from './preview.js';
import { getFeaturesConfig, isFeatureEnabled, updateFeaturesConfig, isOrderViewerUser } from '../features/config.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ctx = any;
interface BotLike {
  command: (name: string, fn: (ctx: Ctx) => void | Promise<unknown>) => unknown;
  action: (re: RegExp, fn: (ctx: Ctx) => void | Promise<unknown>) => unknown;
  on: (event: string, fn: (ctx: Ctx, next: () => Promise<unknown>) => void | Promise<unknown>) => unknown;
}

export interface OrderCommandDeps {
  /** ID supergroup đang bridge */
  groupId: number;
  /** Tên nhóm Zalo ứng với topic (undefined nếu là General / không có mapping) */
  topicGroupName: (threadId: number) => string | undefined;
  /** Kiểm tra admin; chỉ dùng khi ORDER_ADMIN_ONLY=1 hoặc cho /orderconfig */
  isAdmin: (userId: number) => Promise<boolean>;
  now?: () => Date;
}

const HELP =
  '📦 <b>/order</b> — xem & tải đơn xuất kho\n\n' +
  '<code>/order</code> — hôm nay\n' +
  '<code>/order homqua</code> · <code>tuan</code> · <code>tuantruoc</code> · <code>thang</code> · <code>thangtruoc</code> · <code>nam</code> · <code>all</code>\n' +
  '<code>/order 12.11</code> — một ngày\n' +
  '<code>/order 01.11-12.11</code> — khoảng ngày\n' +
  '<code>/order thang 10</code> hoặc <code>/order 10.2026</code> — một tháng\n' +
  '<code>/order nam 2025</code> — một năm\n' +
  '<code>/order excel</code> — tải ngay file Excel toàn bộ đơn (hoặc <code>/order excel thang</code>)\n\n' +
  'Dùng trong topic của một nhóm khách thì chỉ hiện đơn của nhóm đó (có nút chuyển sang tất cả nhóm).\n\n' +
  '⚙️ <code>/orderconfig</code> — quản lý form order, cột Excel & quy tắc huỷ/chốt (chỉ admin)\n' +
  '🧩 <code>/features</code> — bật/tắt module Thu thập đơn & WhatsApp (chỉ admin)';

const ORDERCONFIG_HELP =
  '📖 <b>Lệnh sửa nhanh Form & Quy tắc Đơn (/orderconfig)</b>\n\n' +
  '• <code>/orderconfig view</code> — xem tổng quan quy tắc hiện tại\n' +
  '• <code>/orderconfig on</code> | <code>off</code> — bật/tắt thu thập đơn\n' +
  '• <code>/orderconfig keyword xuất kho, báo đơn</code> — đổi từ khoá mở đầu đơn\n' +
  '• <code>/orderconfig tolerance 2</code> — độ sai chính tả cho phép (0–3)\n' +
  '• <code>/orderconfig exclude khẩu</code> — từ loại trừ (<code>clear</code> để xoá hết)\n' +
  '• <code>/orderconfig skip bsx, bks, tài xế, sđt</code> — dòng bỏ qua\n' +
  '• <code>/orderconfig status Mới</code> — trạng thái mặc định đơn mới\n' +
  '• <code>/orderconfig action giao | đã giao, giao xong | Đã giao</code> — thêm/sửa lệnh reply\n' +
  '• <code>/orderconfig delaction giao</code> — xoá lệnh reply\n' +
  '• <code>/orderconfig addcol AG | Biển số xe | Bsx[:\\s]*([^\\n(]+)</code> — thêm/sửa cột Excel (nguồn có sẵn hoặc Regex)\n' +
  '• <code>/orderconfig delcol AG</code> — xoá cột Excel\n' +
  '• <code>/orderconfig test &lt;tin mẫu&gt;</code> (hoặc reply vào 1 tin nhắn) — test bóc tách thử\n' +
  '• <code>/orderconfig file</code> — tải file <code>order-rules.json</code>\n' +
  '• <code>/orderconfig reset</code> — khôi phục mặc định\n\n' +
  '💡 <i>Bạn cũng có thể chỉnh bằng giao diện trực quan trên Web Panel (nhắn <code>/panel</code> để mở 1 chạm).</i>';

/** callback_data: ord:<code>:<v|x>:<page>:<t|a> */
const cb = (code: string, act: 'v' | 'x', page: number, scope: 't' | 'a') => `ord:${code}:${act}:${page}:${scope}`;
const escH = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function notifySupervisorFeatures(): void {
  try {
    if (typeof process.send === 'function') process.send({ type: 'features_changed_by_bot' });
  } catch { /* ignore */ }
}

function splitList(raw: string): string[] {
  return raw.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
}

function renderOrderConfigOverview(rules: OrderRules, enabled: boolean): string {
  const cols = rules.columns
    .map((c) => `<code>${escH(c.col)}</code>:${escH(c.header)} <i>(${escH(c.source)})</i>`)
    .join(' · ');
  const acts = rules.actions.length
    ? rules.actions.map((a) => `• <b>${escH(a.name)}</b> [${escH(a.keywords.join(', '))}] → <b>${escH(a.status)}</b>`).join('\n')
    : '• <i>(không có)</i>';
  const fields = rules.fields.length
    ? rules.fields.map((f) => `• <code>field.${escH(f.name)}</code> (${f.scope}): <code>${escH(f.pattern)}</code>`).join('\n')
    : '• <i>(chưa khai báo trường Regex riêng)</i>';

  return [
    `📋 <b>Cấu hình Form & Quy tắc Đơn hàng</b>`,
    `Trạng thái module: <b>${enabled ? '🟢 ĐANG BẬT' : '⚪ ĐANG TẮT'}</b>`,
    '',
    `🔑 <b>Từ khoá mở đầu:</b> ${escH(rules.trigger.keywords.join(', '))} <i>(sai số: ${rules.trigger.tolerance})</i>`,
    `🚫 <b>Từ loại trừ:</b> ${rules.trigger.exclude.length ? escH(rules.trigger.exclude.join(', ')) : '<i>(không)</i>'}`,
    `⏭ <b>Dòng bỏ qua:</b> ${rules.skipLines.length ? escH(rules.skipLines.join(', ')) : '<i>(không)</i>'}`,
    `🏷 <b>Trạng thái mặc định:</b> <b>${escH(rules.defaultStatus)}</b> <i>(không cộng tổng: ${escH(rules.excludeFromTotals.join(', ') || 'không')})</i>`,
    '',
    `📊 <b>Cột Excel (${rules.columns.length}):</b>\n${cols}`,
    '',
    `🔍 <b>Trường Regex riêng (${rules.fields.length}):</b>\n${fields}`,
    '',
    `↩️ <b>Lệnh Reply đơn (${rules.actions.length}):</b>\n${acts}`,
    '',
    `<i>Gõ <code>/orderconfig help</code> để xem các lệnh sửa nhanh hoặc mở <code>/panel</code> để sửa trên Web.</i>`,
  ].join('\n');
}

function orderConfigKeyboard(enabled: boolean) {
  return {
    inline_keyboard: [
      [
        {
          text: enabled ? '🟢 Thu thập đơn: BẬT (bấm để tắt)' : '⚪ Thu thập đơn: TẮT (bấm để bật)',
          callback_data: 'ordcfg:toggle',
        },
      ],
      [
        { text: '📋 Xem chi tiết', callback_data: 'ordcfg:menu' },
        { text: '📖 Lệnh sửa nhanh', callback_data: 'ordcfg:help' },
      ],
      [
        { text: '⬇️ Tải file JSON', callback_data: 'ordcfg:file' },
        { text: '♻️ Khôi phục mặc định', callback_data: 'ordcfg:reset_ask' },
      ],
    ],
  };
}

function keyboard(period: Period, page: number, pages: number, scope: 't' | 'a', hasTopic: boolean) {
  const b = (text: string, code: string) => ({ text: code === period.code ? `• ${text}` : text, callback_data: cb(code, 'v', 1, scope) });
  const rows: Array<Array<{ text: string; callback_data: string }>> = [
    [b('Hôm nay', 'td'), b('Hôm qua', 'yd'), b('Tuần này', 'wk'), b('Tuần trước', 'pw')],
    [b('Tháng này', 'mo'), b('Tháng trước', 'pm'), b('Năm nay', 'yr'), b('Tất cả', 'all')],
  ];
  if (pages > 1) {
    rows.push([
      { text: '◀', callback_data: cb(period.code, 'v', Math.max(1, page - 1), scope) },
      { text: `${page}/${pages}`, callback_data: cb(period.code, 'v', page, scope) },
      { text: '▶', callback_data: cb(period.code, 'v', Math.min(pages, page + 1), scope) },
    ]);
  }
  const last: Array<{ text: string; callback_data: string }> = [
    { text: '⬇️ Tải Excel', callback_data: cb(period.code, 'x', 1, scope) },
  ];
  if (period.code !== 'all') {
    last.push({ text: '📥 Excel Tất cả', callback_data: cb('all', 'x', 1, scope) });
  }
  if (hasTopic) {
    const other = scope === 't' ? 'a' : 't';
    last.push({ text: scope === 't' ? '🌐 Tất cả nhóm' : '📍 Nhóm này', callback_data: cb(period.code, 'v', 1, other) });
  }
  rows.push(last);
  return { inline_keyboard: rows };
}

export function registerOrderCommands(bot: BotLike, deps: OrderCommandDeps): void {
  const now = () => (deps.now ? deps.now() : new Date());
  const adminOnly = () => process.env.ORDER_ADMIN_ONLY === '1' || getFeaturesConfig().orders.adminOnly;

  const canUseOrder = async (
    from: { id?: number; username?: string } | undefined,
    isPrivate: boolean,
  ): Promise<boolean> => {
    if (isOrderViewerUser(from)) return true;
    if (from?.id !== undefined && (await deps.isAdmin(from.id))) return true;
    if (!isPrivate && !adminOnly()) return true;
    return false;
  };

  function build(period: Period, page: number, scope: 't' | 'a', threadId: number | undefined) {
    const topicName = threadId !== undefined ? deps.topicGroupName(threadId) : undefined;
    const effScope: 't' | 'a' = scope === 't' && topicName ? 't' : 'a';
    const rows = filterRows(loadOrderRows(), period, effScope === 't' ? topicName : undefined);
    const pages = pageCount(rows);
    const p = Math.min(Math.max(1, page), pages);
    return {
      rows,
      topicName: effScope === 't' ? topicName : undefined,
      text: renderReport(rows, period, p, effScope === 't' ? topicName : undefined, getRules()),
      markup: keyboard(period, p, pages, effScope, topicName !== undefined),
    };
  }

  bot.command('order', async (ctx: Ctx) => {
    const isPrivate = ctx.chat?.type === 'private';
    if (!isPrivate && ctx.chat?.id !== deps.groupId) {
      console.warn(`[Orders] bỏ qua /order: chat ${ctx.chat?.id} khác group bridge ${deps.groupId}`);
      return;
    }
    const targetChatId: number = isPrivate ? ctx.chat.id : deps.groupId;
    const threadId: number | undefined = isPrivate ? undefined : ctx.message?.message_thread_id;
    const opts = threadId ? { message_thread_id: threadId } : {};
    try {
      await handleOrderCommand(ctx, targetChatId, threadId, opts, isPrivate);
    } catch (err) {
      console.error('[Orders] /order lỗi:', err);
      await ctx.telegram
        .sendMessage(targetChatId, `⚠️ Lỗi /order: ${String((err as Error)?.message ?? err).slice(0, 300)}`, opts)
        .catch(() => undefined);
    }
  });

  async function handleOrderCommand(
    ctx: Ctx,
    targetChatId: number,
    threadId: number | undefined,
    opts: object,
    isPrivate = false,
  ): Promise<void> {
    if (!(await canUseOrder(ctx.from, isPrivate))) {
      const msg = isPrivate
        ? `⛔ Tài khoản của bạn chưa được cấp quyền dùng /order.\n🆔 ID Telegram của bạn: <code>${ctx.from?.id ?? '?'}</code> (gửi ID này cho Admin để được cấp quyền trên Panel).`
        : '⛔ Chỉ admin Telegram hoặc tài khoản được cấp quyền mới dùng được /order.';
      await ctx.telegram.sendMessage(targetChatId, msg, { ...opts, parse_mode: 'HTML' });
      return;
    }
    const args = String(ctx.message?.text ?? '').replace(/^\/order(?:@\w+)?/i, '').trim();
    if (/^(excel|xlsx|tai|tải|file)(?:\s|$)/i.test(args)) {
      const subArg = args.replace(/^(excel|xlsx|tai|tải|file)\s*/i, '').trim() || 'all';
      const exPeriod = parsePeriodArgs(subArg, now()) ?? periodFromCode('all', now())!;
      const topicName = threadId !== undefined ? deps.topicGroupName(threadId) : undefined;
      const built = build(exPeriod, 1, topicName ? 't' : 'a', threadId);
      if (!built.rows.length) {
        await ctx.telegram.sendMessage(targetChatId, `📭 Kỳ <b>${escH(exPeriod.label)}</b> chưa có đơn hàng nào để xuất Excel.`, { ...opts, parse_mode: 'HTML' });
        return;
      }
      const { buildExportXlsx } = await import('./excel.js');
      const buf = await buildExportXlsx(built.rows);
      await ctx.telegram.sendDocument(
        targetChatId,
        { source: buf, filename: exportFileName(exPeriod, built.topicName) },
        {
          ...opts,
          caption: `📦 ${exPeriod.label}${built.topicName ? ' — ' + built.topicName : ''}: ${built.rows.length} dòng`,
        },
      );
      return;
    }
    const period = /^(help|\?|huongdan)$/i.test(args) ? null : parsePeriodArgs(args, now());
    if (!period) {
      await ctx.telegram.sendMessage(targetChatId, HELP, { ...opts, parse_mode: 'HTML' });
      return;
    }
    const topicName = threadId !== undefined ? deps.topicGroupName(threadId) : undefined;
    const { text, markup } = build(period, 1, topicName ? 't' : 'a', threadId);
    const prefix = !isFeatureEnabled('orders')
      ? '⚪ <i>Lưu ý: Tính năng tự động thu thập đơn mới đang TẮT (/features để bật lại).</i>\n\n'
      : '';
    await ctx.telegram.sendMessage(targetChatId, prefix + text, { ...opts, parse_mode: 'HTML', reply_markup: markup });
  }

  /* ───────────── /orderconfig: xem, sửa nhanh, test thử & gửi file cấu hình quy tắc ───────────── */

  const sendCfg = (ctx: Ctx, targetChatId: number, text: string, threadId: number | undefined, extra: object = {}) =>
    ctx.telegram.sendMessage(targetChatId, text, { ...(threadId ? { message_thread_id: threadId } : {}), parse_mode: 'HTML', ...extra });

  const sendRulesDoc = async (ctx: Ctx, targetChatId: number, threadId: number | undefined) => {
    const file = ensureRulesFile();
    const r = getRules();
    const enabled = isFeatureEnabled('orders');
    await ctx.telegram.sendDocument(
      targetChatId,
      { source: fs.readFileSync(file), filename: 'order-rules.json' },
      {
        ...(threadId ? { message_thread_id: threadId } : {}),
        caption:
          `⚙️ Cấu hình đơn hàng hiện tại (${enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}).\n` +
          `• Từ khoá: ${r.trigger.keywords.join(', ')} | Cột Excel: ${r.columns.length}\n` +
          '• Cách 1: Bấm nút bên dưới hoặc gõ /orderconfig help để sửa nhanh bằng lệnh.\n' +
          '• Cách 2: Sửa trên giao diện Web (/panel).\n' +
          '• Cách 3: Sửa file này bằng Notepad rồi gửi lại kèm chú thích /orderconfig.',
        reply_markup: orderConfigKeyboard(enabled),
      },
    );
  };

  bot.command('ai', async (ctx: Ctx) => {
    const isPrivate = ctx.chat?.type === 'private';
    if (!isPrivate && ctx.chat?.id !== deps.groupId) return;
    const targetChatId: number = isPrivate ? ctx.chat.id : deps.groupId;
    const threadId: number | undefined = isPrivate ? undefined : ctx.message?.message_thread_id;
    if (!(ctx.from?.id !== undefined && (await deps.isAdmin(ctx.from.id)))) {
      await sendCfg(ctx, targetChatId, '⛔ Chỉ admin Telegram mới dùng được lệnh /ai.', threadId);
      return;
    }
    const arg = String(ctx.message?.text ?? '').replace(/^\/ai(?:@\w+)?/i, '').trim().toLowerCase();
    const { loadAiConfig, saveAiConfig, loadThreads } = await import('../ai/provider.js');
    const cfg = loadAiConfig();

    // Nếu gõ trong một Topic cụ thể -> bật/tắt riêng cho nhóm/DM đó
    if (threadId !== undefined) {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const topicsFile = path.join(process.cwd(), 'data', 'topics.json');
      let topicInfo: { zaloId: string; type: number; name: string } | undefined;
      try {
        if (fs.existsSync(topicsFile)) {
          const raw = JSON.parse(fs.readFileSync(topicsFile, 'utf8'));
          topicInfo = raw?.topics?.[String(threadId)];
        }
      } catch {}
      if (!topicInfo?.zaloId) {
        await sendCfg(ctx, targetChatId, '⚠️ Không tìm thấy thông tin nhóm/người dùng Zalo của topic này.', threadId);
        return;
      }
      const isGrp = topicInfo.type === 1;
      const target = isGrp ? cfg.group : cfg.dm;
      const label = `${topicInfo.name || topicInfo.zaloId} (${topicInfo.zaloId})`;
      if (arg === 'on' || arg === 'bat' || arg === '1') {
        cfg.enabled = true;
        if (target.mode === 'off') target.mode = 'whitelist';
        if (!target.whitelist.some((t) => t.id === topicInfo!.zaloId)) {
          target.whitelist.push({ id: topicInfo.zaloId, name: topicInfo.name || topicInfo.zaloId });
        }
        if ('blacklist' in target) target.blacklist = target.blacklist.filter((t) => t.id !== topicInfo!.zaloId);
        saveAiConfig(cfg);
        await sendCfg(ctx, targetChatId, `🟢 Đã BẬT AI Auto-Reply cho ${isGrp ? 'nhóm' : 'DM'}: ${label}`, threadId);
      } else if (arg === 'off' || arg === 'tat' || arg === '0') {
        target.whitelist = target.whitelist.filter((t) => t.id !== topicInfo!.zaloId);
        if ('blacklist' in target && target.mode === 'all' && !target.blacklist.some((t) => t.id === topicInfo!.zaloId)) {
          target.blacklist.push({ id: topicInfo.zaloId, name: topicInfo.name || topicInfo.zaloId });
        }
        saveAiConfig(cfg);
        await sendCfg(ctx, targetChatId, `⚪ Đã TẮT AI Auto-Reply cho ${isGrp ? 'nhóm' : 'DM'}: ${label}`, threadId);
      } else {
        const inList = target.whitelist.some((t) => t.id === topicInfo!.zaloId);
        const isBlacklisted = 'blacklist' in target && target.blacklist.some((t) => t.id === topicInfo!.zaloId);
        const isOn = cfg.enabled && (target.mode === 'all' ? !isBlacklisted : (target.mode === 'whitelist' && inList));
        await sendCfg(ctx, targetChatId, `🤖 AI Auto-Reply tại ${label}: ${isOn ? '🟢 ĐANG BẬT' : '⚪ ĐANG TẮT'}\nDùng /ai on hoặc /ai off tại đây để bật/tắt riêng.`, threadId);
      }
      return;
    }

    if (arg === 'on' || arg === 'bat' || arg === '1') {
      cfg.enabled = true;
      saveAiConfig(cfg);
      await sendCfg(ctx, targetChatId, '🟢 Đã BẬT AI Auto-Reply.', threadId);
    } else if (arg === 'off' || arg === 'tat' || arg === '0') {
      cfg.enabled = false;
      saveAiConfig(cfg);
      await sendCfg(ctx, targetChatId, '⚪ Đã TẮT AI Auto-Reply.', threadId);
    } else {
      await sendCfg(
        ctx,
        targetChatId,
        `🤖 AI Auto-Reply hiện đang: ${cfg.enabled ? '🟢 BẬT' : '⚪ TẮT'}\nDùng:\n• /ai on — Bật\n• /ai off — Tắt`,
        threadId,
      );
    }
  });

  bot.command('orderconfig', async (ctx: Ctx) => {
    const isPrivate = ctx.chat?.type === 'private';
    if (!isPrivate && ctx.chat?.id !== deps.groupId) return;
    const targetChatId: number = isPrivate ? ctx.chat.id : deps.groupId;
    const threadId: number | undefined = isPrivate ? undefined : ctx.message?.message_thread_id;

    try {
      if (!(ctx.from?.id !== undefined && (await deps.isAdmin(ctx.from.id)))) {
        await sendCfg(ctx, targetChatId, '⛔ Chỉ admin Telegram mới dùng được /orderconfig.', threadId);
        return;
      }

      const rawArg = String(ctx.message?.text ?? '').replace(/^\/orderconfig(?:@\w+)?/i, '').trim();
      const firstSpace = rawArg.search(/\s/);
      const sub = (firstSpace < 0 ? rawArg : rawArg.slice(0, firstSpace)).toLowerCase();
      const rest = firstSpace < 0 ? '' : rawArg.slice(firstSpace).trim();

      if (!sub || sub === 'file') {
        await sendRulesDoc(ctx, targetChatId, threadId);
        return;
      }

      if (sub === 'view' || sub === 'show' || sub === 'menu') {
        const enabled = isFeatureEnabled('orders');
        await sendCfg(ctx, targetChatId, renderOrderConfigOverview(getRules(), enabled), threadId, {
          reply_markup: orderConfigKeyboard(enabled),
        });
        return;
      }

      if (sub === 'help' || sub === '?' || sub === 'huongdan') {
        await sendCfg(ctx, targetChatId, ORDERCONFIG_HELP, threadId);
        return;
      }

      if (sub === 'on' || sub === 'off') {
        const enabled = sub === 'on';
        updateFeaturesConfig({ orders: { enabled } });
        notifySupervisorFeatures();
        await sendCfg(
          ctx,
          targetChatId,
          `✅ Đã <b>${enabled ? 'BẬT' : 'TẮT'}</b> module Thu thập Đơn hàng.`,
          threadId,
          { reply_markup: orderConfigKeyboard(enabled) },
        );
        return;
      }

      if (sub === 'reset') {
        const { backup } = resetRules();
        const { rebuildOrderXlsx } = await import('./excel.js');
        await rebuildOrderXlsx().catch(() => undefined);
        await sendCfg(
          ctx,
          targetChatId,
          `♻️ Đã khôi phục cấu hình mặc định.${backup ? `\nBản cũ lưu thành <code>${escH(backup)}</code> (cùng thư mục file Excel).` : ''}`,
          threadId,
        );
        return;
      }

      if (sub === 'test') {
        const sampleText = rest || String(ctx.message?.reply_to_message?.text ?? ctx.message?.reply_to_message?.caption ?? '').trim();
        if (!sampleText) {
          await sendCfg(
            ctx,
            targetChatId,
            '🧪 Hãy nhập nội dung tin mẫu sau <code>/orderconfig test</code> (hoặc reply lệnh <code>/orderconfig test</code> vào một tin nhắn mẫu).\n\nVí dụ:\n<code>/orderconfig test Xuất kho av2-12.11\nXương ống (10kg/th) x 10th x 17.5</code>',
            threadId,
          );
          return;
        }
        const topicName = threadId !== undefined ? deps.topicGroupName(threadId) : undefined;
        const prev = previewOrderParse(sampleText, {
          groupName: topicName || 'NHOM-01 - KH01 - Khách Mẫu',
          sender: ctx.from?.first_name || 'Admin',
          now: now(),
        });
        if (!prev.matchedOrder) {
          const icon = prev.matchedAction ? '↩️' : '❌';
          await sendCfg(ctx, targetChatId, `${icon} <b>Kết quả test thử:</b>\n${escH(prev.reason ?? 'Không khớp quy tắc.')}`, threadId);
          return;
        }
        const rowBlocks = prev.rows.slice(0, 5).map((r) => {
          const nonEmpty = r.cells
            .filter((c) => c.value !== null && c.source !== 'rowId')
            .map((c) => `  • [${escH(c.col)}] ${escH(c.header)}: <b>${escH(String(c.value))}</b>`);
          return `<b>Dòng #${r.index}:</b>\n${nonEmpty.join('\n')}`;
        });
        await sendCfg(
          ctx,
          targetChatId,
          `✅ <b>Khớp tin báo đơn!</b> Sẽ ghi <b>${prev.rowCount}</b> dòng Excel (chỉ test thử, không lưu thật):\n\n` +
            rowBlocks.join('\n\n') +
            (prev.rows.length > 5 ? `\n\n<i>… và ${prev.rows.length - 5} dòng nữa.</i>` : ''),
          threadId,
        );
        return;
      }

      // Các lệnh chỉnh sửa trực tiếp trên bản sao của getRules()
      const nextRules: OrderRules = JSON.parse(JSON.stringify(getRules()));
      let summary = '';

      if (sub === 'keyword' || sub === 'keywords' || sub === 'tukhoa') {
        const list = splitList(rest);
        if (!list.length) {
          await sendCfg(ctx, targetChatId, '❌ Hãy nhập ít nhất 1 từ khoá. Ví dụ: <code>/orderconfig keyword xuất kho, báo đơn</code>', threadId);
          return;
        }
        nextRules.trigger.keywords = list;
        summary = `Từ khoá mở đầu đơn → <b>${escH(list.join(', '))}</b>`;
      } else if (sub === 'tolerance' || sub === 'saiso' || sub === 'sai') {
        const n = Number(rest);
        if (!Number.isInteger(n) || n < 0 || n > 3) {
          await sendCfg(ctx, targetChatId, '❌ Độ sai số phải là số nguyên từ 0 đến 3. Ví dụ: <code>/orderconfig tolerance 2</code>', threadId);
          return;
        }
        nextRules.trigger.tolerance = n;
        summary = `Độ sai chính tả cho phép → <b>${n}</b>`;
      } else if (sub === 'exclude' || sub === 'loaitru') {
        const list = (!rest || /^(clear|none|xoa|xoá|-)$/i.test(rest)) ? [] : splitList(rest);
        nextRules.trigger.exclude = list;
        summary = `Từ loại trừ → <b>${list.length ? escH(list.join(', ')) : '(không có)'}</b>`;
      } else if (sub === 'skip' || sub === 'boqua') {
        const list = (!rest || /^(clear|none|xoa|xoá|-)$/i.test(rest)) ? [] : splitList(rest);
        nextRules.skipLines = list;
        summary = `Dòng bỏ qua → <b>${list.length ? escH(list.join(', ')) : '(không có)'}</b>`;
      } else if (sub === 'status' || sub === 'trangthai') {
        if (!rest) {
          await sendCfg(ctx, targetChatId, '❌ Hãy nhập trạng thái mặc định. Ví dụ: <code>/orderconfig status Mới</code>', threadId);
          return;
        }
        nextRules.defaultStatus = rest;
        summary = `Trạng thái mặc định → <b>${escH(rest)}</b>`;
      } else if (sub === 'action') {
        const parts = rest.split('|').map((s) => s.trim());
        if (parts.length < 3 || !parts[0] || !parts[2]) {
          await sendCfg(ctx, targetChatId, '❌ Cú pháp: <code>/orderconfig action tên | từ khoá 1, từ khoá 2 | Trạng thái</code>\nVí dụ: <code>/orderconfig action giao | đã giao, giao xong | Đã giao</code>', threadId);
          return;
        }
        const kws = splitList(parts[1]);
        const idx = nextRules.actions.findIndex((a) => a.name.toLowerCase() === parts[0].toLowerCase());
        const rule = { name: parts[0], keywords: kws, status: parts[2] };
        if (idx >= 0) nextRules.actions[idx] = rule;
        else nextRules.actions.push(rule);
        summary = `Lệnh reply <b>${escH(rule.name)}</b> [${escH(kws.join(', '))}] → <b>${escH(rule.status)}</b>`;
      } else if (sub === 'delaction') {
        if (!rest) {
          await sendCfg(ctx, targetChatId, '❌ Cú pháp: <code>/orderconfig delaction &lt;tên&gt;</code>', threadId);
          return;
        }
        const before = nextRules.actions.length;
        nextRules.actions = nextRules.actions.filter((a) => a.name.toLowerCase() !== rest.toLowerCase());
        if (nextRules.actions.length === before) {
          await sendCfg(ctx, targetChatId, `❌ Không tìm thấy hành động tên "<b>${escH(rest)}</b>".`, threadId);
          return;
        }
        summary = `Đã xoá lệnh reply <b>${escH(rest)}</b>`;
      } else if (sub === 'addcol' || sub === 'setcol') {
        const parts = rest.split('|').map((s) => s.trim());
        if (parts.length < 3) {
          await sendCfg(
            ctx,
            targetChatId,
            '❌ Cú pháp: <code>/orderconfig addcol CỘT | Tiêu đề | nguồn_hoặc_Regex [| message|header|item]</code>\n' +
              'Ví dụ 1 (nguồn sẵn): <code>/orderconfig addcol J | Nguồn chat | source</code>\n' +
              'Ví dụ 2 (Regex mới): <code>/orderconfig addcol AG | Biển số xe | Bsx[:\\s]*([^\\n(]+)</code>',
            threadId,
          );
          return;
        }
        const col = parts[0].toUpperCase();
        const header = parts[1];
        const srcOrRegex = parts[2];
        const scopeRaw = (parts[3] || 'message').toLowerCase();
        const scope: 'message' | 'header' | 'item' =
          scopeRaw === 'header' || scopeRaw === 'item' ? scopeRaw : 'message';

        let finalSource = srcOrRegex;
        const isBuiltin = (SOURCES as readonly string[]).includes(srcOrRegex);
        const isExistingField = srcOrRegex.startsWith('field.') && nextRules.fields.some((f) => f.name === srcOrRegex.slice(6));

        if (!isBuiltin && !isExistingField) {
          const fieldName = srcOrRegex.startsWith('field.')
            ? srcOrRegex.slice(6).replace(/[^A-Za-z0-9_]/g, '_')
            : `col_${col}`;
          const fIdx = nextRules.fields.findIndex((f) => f.name === fieldName);
          const fRule = { name: fieldName, pattern: srcOrRegex, scope };
          if (fIdx >= 0) nextRules.fields[fIdx] = fRule;
          else nextRules.fields.push(fRule);
          finalSource = `field.${fieldName}`;
        }

        const cIdx = nextRules.columns.findIndex((c) => c.col === col);
        const cRule = { col, header, source: finalSource };
        if (cIdx >= 0) nextRules.columns[cIdx] = { ...nextRules.columns[cIdx], ...cRule };
        else nextRules.columns.push(cRule);
        summary = `Cột <b>${escH(col)}</b> (${escH(header)}) ← <code>${escH(finalSource)}</code>`;
      } else if (sub === 'delcol') {
        const col = rest.toUpperCase();
        if (!col) {
          await sendCfg(ctx, targetChatId, '❌ Cú pháp: <code>/orderconfig delcol &lt;CỘT&gt;</code> (ví dụ: <code>/orderconfig delcol AG</code>)', threadId);
          return;
        }
        const targetCol = nextRules.columns.find((c) => c.col === col);
        if (!targetCol) {
          await sendCfg(ctx, targetChatId, `❌ Không tìm thấy cột <b>${escH(col)}</b> trong cấu hình.`, threadId);
          return;
        }
        if (targetCol.source === 'rowId') {
          await sendCfg(ctx, targetChatId, `⚠️ Không thể xoá cột hệ thống <b>${escH(col)}</b> (<code>rowId</code>) vì bot cần mã dòng để xử lý thu hồi và huỷ/chốt đơn.`, threadId);
          return;
        }
        nextRules.columns = nextRules.columns.filter((c) => c.col !== col);
        summary = `Đã xoá cột <b>${escH(col)}</b> (${escH(targetCol.header)})`;
      } else {
        await sendCfg(ctx, targetChatId, `❓ Lệnh phụ <code>${escH(sub)}</code> không hợp lệ.\n\n${ORDERCONFIG_HELP}`, threadId);
        return;
      }

      const applied = applyRulesObject(nextRules);
      if (!applied.ok) {
        await sendCfg(
          ctx,
          targetChatId,
          `❌ Không thể lưu quy tắc:\n${applied.errors.map((e) => '• ' + escH(e)).join('\n')}`,
          threadId,
        );
        return;
      }
      const { rebuildOrderXlsx } = await import('./excel.js');
      await rebuildOrderXlsx().catch(() => undefined);
      await sendCfg(
        ctx,
        targetChatId,
        `✅ <b>Đã cập nhật quy tắc ngay lập tức:</b>\n• ${summary}` +
          (applied.backup ? `\n• Sao lưu bản cũ: <code>${escH(applied.backup)}</code>` : ''),
        threadId,
      );
    } catch (err) {
      console.error('[Orders] /orderconfig lỗi:', err);
      await sendCfg(ctx, targetChatId, `⚠️ Lỗi /orderconfig: ${escH(String((err as Error)?.message ?? err).slice(0, 300))}`, threadId).catch(() => undefined);
    }
  });

  // File JSON gửi kèm chú thích /orderconfig. Chặn tại đây (không gọi next) để file KHÔNG bị chuyển sang Zalo.
  bot.on('document', async (ctx: Ctx, next: () => Promise<unknown>) => {
    const caption = String(ctx.message?.caption ?? '').trim();
    const isPrivate = ctx.chat?.type === 'private';
    if (!/^\/orderconfig(?:@\w+)?(?:\s|$)/i.test(caption) || (!isPrivate && ctx.chat?.id !== deps.groupId)) {
      return next();
    }
    const targetChatId: number = isPrivate ? ctx.chat.id : deps.groupId;
    const threadId: number | undefined = isPrivate ? undefined : ctx.message?.message_thread_id;
    try {
      if (!(ctx.from?.id !== undefined && (await deps.isAdmin(ctx.from.id)))) {
        await sendCfg(ctx, targetChatId, '⛔ Chỉ admin Telegram mới đổi được cấu hình.', threadId);
        return;
      }
      const doc = ctx.message.document;
      if ((doc.file_size ?? 0) > 500 * 1024) {
        await sendCfg(ctx, targetChatId, '❌ File quá lớn (tối đa 500 KB). Đây phải là file order-rules.json.', threadId);
        return;
      }
      const link = await ctx.telegram.getFileLink(doc.file_id);
      const res = await fetch(String(link));
      if (!res.ok) throw new Error(`Tải file từ Telegram lỗi (${res.status})`);
      const result = applyRulesText(await res.text());
      if (!result.ok) {
        await sendCfg(ctx, targetChatId, `❌ File chưa hợp lệ — bot vẫn dùng cấu hình cũ.\n${result.errors.slice(0, 10).map(e => '• ' + escH(e)).join('\n')}${result.errors.length > 10 ? `\n… và ${result.errors.length - 10} lỗi khác` : ''}`, threadId);
        return;
      }
      const r = result.rules;
      const { rebuildOrderXlsx } = await import('./excel.js');
      await rebuildOrderXlsx().catch(() => undefined);
      await sendCfg(
        ctx,
        targetChatId,
        `✅ Đã áp dụng cấu hình mới (dùng ngay cho tin tiếp theo).\n` +
          `• Từ khoá báo đơn: ${escH(r.trigger.keywords.join(', '))}\n` +
          `• ${r.columns.length} cột Excel, ${r.fields.length} trường riêng\n` +
          `• Hành động: ${r.actions.length ? escH(r.actions.map(a => `${a.name} → ${a.status}`).join('; ')) : '(không có)'}` +
          (result.backup ? `\n• Bản cũ lưu: <code>${escH(result.backup)}</code>` : '') +
          `\nLưu ý: cột mới chỉ áp cho dòng ghi từ bây giờ; dòng cũ giữ nguyên.`,
        threadId,
      );
    } catch (err) {
      console.error('[Orders] Nhận file cấu hình lỗi:', err);
      await sendCfg(ctx, targetChatId, `⚠️ Lỗi khi áp dụng cấu hình: ${escH(String((err as Error)?.message ?? err).slice(0, 300))}`, threadId).catch(() => undefined);
    }
  });

  // Nút bấm quản lý /orderconfig (đặt TRƯỚC bot.action(/^ord:/) để giữ tương thích unit test)
  bot.action(/^ordcfg:(toggle|menu|help|file|reset_ask|reset_yes)$/, async (ctx: Ctx) => {
    const msg = ctx.callbackQuery?.message;
    const isPrivate = msg?.chat?.type === 'private';
    if (!msg || (!isPrivate && msg.chat?.id !== deps.groupId)) return;
    if (!(ctx.from?.id !== undefined && (await deps.isAdmin(ctx.from.id)))) {
      await ctx.answerCbQuery('⛔ Chỉ admin mới dùng được.', { show_alert: true });
      return;
    }

    const targetChatId: number = isPrivate ? msg.chat.id : deps.groupId;
    const threadId: number | undefined = isPrivate ? undefined : msg.message_thread_id;
    const act = String(ctx.callbackQuery?.data ?? '').split(':')[1];

    if (act === 'toggle') {
      const nextEnabled = !isFeatureEnabled('orders');
      updateFeaturesConfig({ orders: { enabled: nextEnabled } });
      notifySupervisorFeatures();
      await ctx.answerCbQuery(nextEnabled ? '🟢 Đã BẬT Thu thập Đơn hàng' : '⚪ Đã TẮT Thu thập Đơn hàng');
      try {
        if (msg.document) {
          await ctx.editMessageReplyMarkup(orderConfigKeyboard(nextEnabled));
        } else {
          await ctx.editMessageText(renderOrderConfigOverview(getRules(), nextEnabled), {
            parse_mode: 'HTML',
            reply_markup: orderConfigKeyboard(nextEnabled),
          });
        }
      } catch { /* ignore */ }
      return;
    }

    if (act === 'menu') {
      await ctx.answerCbQuery();
      const enabled = isFeatureEnabled('orders');
      await sendCfg(ctx, targetChatId, renderOrderConfigOverview(getRules(), enabled), threadId, {
        reply_markup: orderConfigKeyboard(enabled),
      });
      return;
    }

    if (act === 'help') {
      await ctx.answerCbQuery();
      await sendCfg(ctx, targetChatId, ORDERCONFIG_HELP, threadId);
      return;
    }

    if (act === 'file') {
      await ctx.answerCbQuery('Đang gửi file order-rules.json…');
      await sendRulesDoc(ctx, targetChatId, threadId);
      return;
    }

    if (act === 'reset_ask') {
      await ctx.answerCbQuery();
      await sendCfg(
        ctx,
        targetChatId,
        '⚠️ <b>Khôi phục quy tắc đơn hàng về mặc định?</b>\n(Bản hiện tại vẫn được tự động sao lưu thành file <code>order-rules.bak-*.json</code>)',
        threadId,
        {
          reply_markup: {
            inline_keyboard: [[
              { text: '✅ Đồng ý khôi phục mặc định', callback_data: 'ordcfg:reset_yes' },
            ]],
          },
        },
      );
      return;
    }

    if (act === 'reset_yes') {
      const { backup } = resetRules();
      const { rebuildOrderXlsx } = await import('./excel.js');
      await rebuildOrderXlsx().catch(() => undefined);
      await ctx.answerCbQuery('♻️ Đã khôi phục mặc định');
      await sendCfg(
        ctx,
        targetChatId,
        `♻️ Đã khôi phục cấu hình mặc định.${backup ? `\nBản cũ lưu thành <code>${escH(backup)}</code>.` : ''}`,
        threadId,
      );
    }
  });

  bot.action(/^ord:/, async (ctx: Ctx) => {
    const data: string = ctx.callbackQuery?.data ?? '';
    const msg = ctx.callbackQuery?.message;
    const isPrivate = msg?.chat?.type === 'private';
    if (!msg || (!isPrivate && msg.chat?.id !== deps.groupId)) return;
    if (!(await canUseOrder(ctx.from, isPrivate))) {
      await ctx.answerCbQuery('⛔ Bạn chưa được cấp quyền xem /order.', { show_alert: true });
      return;
    }
    const [, code, act, pageRaw, scopeRaw] = data.split(':');
    const period = periodFromCode(code, now());
    if (!period) {
      await ctx.answerCbQuery('Nút đã cũ, gõ lại /order.');
      return;
    }
    const targetChatId: number = isPrivate ? msg.chat.id : deps.groupId;
    const threadId: number | undefined = isPrivate ? undefined : msg.message_thread_id;
    const scope: 't' | 'a' = scopeRaw === 't' ? 't' : 'a';
    const built = build(period, Number(pageRaw) || 1, scope, threadId);

    if (act === 'x') {
      if (!built.rows.length) {
        await ctx.answerCbQuery('Kỳ này chưa có đơn nào.', { show_alert: true });
        return;
      }
      await ctx.answerCbQuery('Đang tạo file Excel…');
      try {
        const { buildExportXlsx } = await import('./excel.js'); // nạp muộn: chỉ cần khi tải file
        const buf = await buildExportXlsx(built.rows);
        await ctx.telegram.sendDocument(
          targetChatId,
          { source: buf, filename: exportFileName(period, built.topicName) },
          {
            ...(threadId ? { message_thread_id: threadId } : {}),
            caption: `📦 ${period.label}${built.topicName ? ' — ' + built.topicName : ''}: ${built.rows.length} dòng`,
          },
        );
      } catch (err) {
        console.error('[Orders] Tạo file xuất thất bại:', err);
        await ctx.telegram.sendMessage(targetChatId, '⚠️ Không tạo được file Excel, xem log của bridge.', threadId ? { message_thread_id: threadId } : {});
      }
      return;
    }

    await ctx.answerCbQuery();
    try {
      await ctx.editMessageText(built.text, { parse_mode: 'HTML', reply_markup: built.markup });
    } catch (err) {
      // "message is not modified" khi bấm lại đúng nút hiện tại: bỏ qua
      if (!String((err as Error)?.message ?? err).includes('not modified')) console.error('[Orders] editMessageText:', err);
    }
  });
}
