/**
 * Trích dữ liệu từ tin WhatsApp (cấu trúc của Baileys). Không phụ thuộc thư viện nên dễ test.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

/** Nội dung chữ của tin (tin thường, trả lời, chú thích ảnh/video/tệp). `content` đã được normalizeMessageContent. */
export function textOf(content: any): string {
  if (!content) return '';
  const t =
    content.conversation ??
    content.extendedTextMessage?.text ??
    content.imageMessage?.caption ??
    content.videoMessage?.caption ??
    content.documentMessage?.caption ??
    '';
  return typeof t === 'string' ? t : '';
}

/** Mã tin được trích dẫn (khi tin này là reply). */
export function quotedIdOf(content: any): string | undefined {
  if (!content || typeof content !== 'object') return undefined;
  for (const k of Object.keys(content)) {
    if (k === 'messageContextInfo') continue;
    const id = content[k]?.contextInfo?.stanzaId;
    if (id) return String(id);
  }
  return undefined;
}

/** "84901234567:12@s.whatsapp.net" → "84901234567" */
export function phoneOf(jid: string | null | undefined): string {
  return (jid ?? '').split('@')[0].split(':')[0];
}

/** Tên người gửi dùng cho cột "Người báo lệnh": "Tên (+số)" khi biết cả hai. */
export function senderOf(msg: { key: any; pushName?: string | null }, knownName?: string): string {
  if (msg.key?.fromMe) return 'Bạn';
  const pnJid = [msg.key?.participantAlt, msg.key?.participant].find(
    (j: unknown) => typeof j === 'string' && j.endsWith('@s.whatsapp.net'),
  );
  const phone = pnJid ? phoneOf(pnJid) : '';
  const name = (msg.pushName ?? knownName ?? '').trim();
  if (name) return phone ? `${name} (+${phone})` : name;
  return phone ? `+${phone}` : phoneOf(msg.key?.participant);
}

/** Long / number / string → số giây Unix hoặc undefined. */
export function toSeconds(ts: any): number | undefined {
  const n = typeof ts === 'object' && ts && typeof ts.toNumber === 'function' ? ts.toNumber() : Number(ts);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
