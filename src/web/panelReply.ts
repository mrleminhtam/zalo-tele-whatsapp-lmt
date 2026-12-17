import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMagicUrl } from './magicLink.js';

export interface PanelInfoOptions {
  projectRoot: string;
  dataDir: string;
  port: number;
  password: string;
  tunnelUrl?: string | null;
  botStopped?: boolean;
}

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function readSavedTunnelUrl(dataDir: string): string {
  const file = path.join(dataDir, 'web-tunnel-url.txt');
  try {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  } catch { /* ignore */ }
  return '';
}

export function buildPanelDmHtml(opts: PanelInfoOptions): string {
  const folderName = path.basename(opts.projectRoot);
  const tunnelUrl = (opts.tunnelUrl ?? readSavedTunnelUrl(opts.dataDir)).trim();
  const pw = opts.password.trim();

  const localIps: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        localIps.push(addr.address);
      }
    }
  }

  const lines: string[] = [
    `🔐 <b>Bảng điều khiển Bot (${escHtml(folderName)} · Port ${opts.port})</b>`,
  ];
  if (opts.botStopped) {
    lines.push(`⏸ <i>Trạng thái hiện tại: Bot đang TẮT (có thể bấm vào link dưới hoặc gõ <code>/panel on</code> để bật lại ngay).</i>`);
  }
  lines.push('');

  const remoteUrl = (tunnelUrl || process.env.WEB_PUBLIC_URL || '').trim();
  if (remoteUrl) {
    const magic = buildMagicUrl(remoteUrl, pw);
    lines.push(`🚀 <b>Đăng nhập 1 chạm (khỏi gõ mật khẩu, dùng 1 lần trong 10 phút):</b>`);
    lines.push(`👉 <a href="${escHtml(magic)}">BẤM VÀO ĐÂY ĐỂ MỞ WEB UI NGAY</a>`);
    lines.push(`🔗 Link thường: ${escHtml(remoteUrl)}`);
  } else {
    lines.push(`⚠️ <i>Link Cloudflare từ xa đang khởi tạo hoặc chưa bật.</i>`);
  }

  if (localIps.length > 0) {
    const localLinks = localIps.map((ip) => {
      const base = `http://${ip}:${opts.port}`;
      const magicLocal = buildMagicUrl(base, pw);
      return `<a href="${escHtml(magicLocal)}">${escHtml(ip)}:${opts.port}</a>`;
    });
    lines.push(`🏠 LAN / VPN (1 chạm): ${localLinks.join(' · ')}`);
  }

  if (pw) {
    lines.push(`🔑 Mật khẩu dự phòng (chạm để hiện): <tg-spoiler>${escHtml(pw)}</tg-spoiler>`);
  }

  return lines.join('\n');
}
