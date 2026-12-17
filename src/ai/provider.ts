import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';

export type AiProviderType = 'gemini' | 'openai' | 'groq' | 'openrouter' | 'custom';

export interface AiProfile {
  id: string;
  name: string;
  provider: AiProviderType;
  apiKey: string;
  baseUrl?: string;
  model: string;
}

export interface TargetEntry {
  id: string;
  name: string;
}

export interface AiAutoReplyConfig {
  enabled: boolean;
  activeProfileId: string;
  autoFallback: boolean;
  profiles: AiProfile[];
  systemPrompt: string;
  cooldownSeconds: number;
  contextMessages: number;
  dm: {
    mode: 'off' | 'all' | 'whitelist' | 'strangers';
    whitelist: TargetEntry[];
    blacklist: TargetEntry[];
  };
  group: {
    mode: 'off' | 'all' | 'whitelist';
    onlyWhenMentioned: boolean;
    mentionKeywords: string[];
    whitelist: TargetEntry[];
  };
}

export const DEFAULT_AI_CONFIG: AiAutoReplyConfig = {
  enabled: false,
  activeProfileId: 'gemini-default',
  autoFallback: true,
  profiles: [
    {
      id: 'gemini-default',
      name: 'Gemini Free',
      provider: 'gemini',
      apiKey: process.env.GEMINI_API_KEY || '',
      baseUrl: '',
      model: 'gemini-2.5-flash',
    },
  ],
  systemPrompt: 'Bạn là trợ lý cá nhân lịch sự, trả lời ngắn gọn, tự nhiên bằng tiếng Việt.',
  cooldownSeconds: 5,
  contextMessages: 12,
  dm: { mode: 'off', whitelist: [], blacklist: [] },
  group: { mode: 'off', onlyWhenMentioned: true, mentionKeywords: [], whitelist: [] },
};

function configPath(projectRoot = process.cwd()): string {
  return path.join(projectRoot, 'data', 'ai-autoreply.json');
}

export function loadAiConfig(projectRoot = process.cwd()): AiAutoReplyConfig {
  const file = configPath(projectRoot);
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return {
        ...DEFAULT_AI_CONFIG,
        ...raw,
        dm: { ...DEFAULT_AI_CONFIG.dm, ...(raw.dm ?? {}) },
        group: { ...DEFAULT_AI_CONFIG.group, ...(raw.group ?? {}) },
        profiles: Array.isArray(raw.profiles) && raw.profiles.length ? raw.profiles : DEFAULT_AI_CONFIG.profiles,
      };
    }
  } catch {
    // fallback to default
  }
  return structuredClone(DEFAULT_AI_CONFIG);
}

export function saveAiConfig(cfg: AiAutoReplyConfig, projectRoot = process.cwd()): void {
  const file = configPath(projectRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
}

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  rawText: string;
  sender?: string;
}

const historyMap = new Map<string, ChatTurn[]>();
const lastReplyAt = new Map<string, number>();
const recentAiRepliesMap = new Map<string, Array<{ norm: string; raw: string; at: number }>>();
const pendingReplyTimers = new Map<string, { timer: NodeJS.Timeout; firstScheduledAt: number }>();

export function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[:;=][)(dpv<>o3]+|\^\^|@@/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasSharedWordNgram(wordsA: string[], wordsB: string[], n = 5): boolean {
  if (wordsA.length < n || wordsB.length < n) return false;
  const setA = new Set<string>();
  for (let i = 0; i <= wordsA.length - n; i++) {
    setA.add(wordsA.slice(i, i + n).join(' '));
  }
  for (let j = 0; j <= wordsB.length - n; j++) {
    if (setA.has(wordsB.slice(j, j + n).join(' '))) return true;
  }
  return false;
}

export function findSimilarPastText(
  reply: string,
  pastAssistantTexts: string[],
  pastUserTexts: string[] = [],
): string | null {
  const na = normalizeForCompare(reply);
  if (!na) return '';
  const wordsA = na.split(' ').filter(Boolean);

  // Check exact match with the most recent assistant message even for short replies
  if (pastAssistantTexts.length > 0) {
    const lastNorm = normalizeForCompare(pastAssistantTexts[pastAssistantTexts.length - 1] ?? '');
    if (lastNorm && na === lastNorm) return pastAssistantTexts[pastAssistantTexts.length - 1]!;
  }

  // Short casual replies (< 10 chars like "vâng ạ", "ok bác") are natural unless repeated back-to-back
  if (na.length < 10 || wordsA.length <= 2) return null;

  const allCandidates = [...pastAssistantTexts, ...pastUserTexts];
  for (const cand of allCandidates) {
    const nb = normalizeForCompare(cand);
    if (!nb || nb.length < 10) continue;
    if (na === nb) return cand;
    if (na.length >= 14 && nb.length >= 14 && (na.includes(nb) || nb.includes(na))) {
      return cand;
    }
    const wordsB = nb.split(' ').filter(Boolean);
    if (hasSharedWordNgram(wordsA, wordsB, 5)) {
      return cand;
    }
    if (wordsA.length >= 4 && wordsB.length >= 4) {
      const setA = new Set(wordsA);
      const setB = new Set(wordsB);
      let inter = 0;
      for (const w of setA) if (setB.has(w)) inter++;
      const union = setA.size + setB.size - inter;
      const jaccard = union > 0 ? inter / union : 0;
      const minOverlap = inter / Math.min(setA.size, setB.size);
      if (jaccard >= 0.52 || (Math.min(setA.size, setB.size) >= 5 && minOverlap >= 0.72)) {
        return cand;
      }
    }
  }
  return null;
}

export function markAiSentText(threadId: string, text: string): void {
  const norm = normalizeForCompare(text);
  const list = recentAiRepliesMap.get(threadId) ?? [];
  list.push({ norm, raw: text.trim(), at: Date.now() });
  if (list.length > 15) list.splice(0, list.length - 15);
  recentAiRepliesMap.set(threadId, list);
}

export function isRecentAiSentText(threadId: string, text: string, windowMs = 90_000): boolean {
  const list = recentAiRepliesMap.get(threadId);
  if (!list?.length) return false;
  const now = Date.now();
  const trimmed = text.trim();
  const norm = normalizeForCompare(trimmed);
  return list.some(
    (item) => now - item.at <= windowMs && (item.raw === trimmed || (norm.length > 0 && item.norm === norm)),
  );
}

export function cancelPendingAiReply(threadId: string): void {
  const pending = pendingReplyTimers.get(threadId);
  if (pending) {
    clearTimeout(pending.timer);
    pendingReplyTimers.delete(threadId);
  }
}

export function scheduleDebouncedAiReply(
  threadId: string,
  delayMs: number,
  maxWaitMs: number,
  task: () => void,
): void {
  const now = Date.now();
  const existing = pendingReplyTimers.get(threadId);
  const firstScheduledAt = existing ? existing.firstScheduledAt : now;
  if (existing) clearTimeout(existing.timer);

  const elapsed = now - firstScheduledAt;
  const effectiveDelay = Math.max(250, Math.min(delayMs, maxWaitMs - elapsed));
  const timer = setTimeout(() => {
    pendingReplyTimers.delete(threadId);
    task();
  }, effectiveDelay);
  pendingReplyTimers.set(threadId, { timer, firstScheduledAt });
}

export function recordIncomingTurn(
  threadId: string,
  senderName: string,
  rawText: string,
  isGroup: boolean,
  maxLen = 16,
): void {
  const clean = rawText.trim();
  if (!threadId || !clean) return;
  const formatted = isGroup ? `[${senderName}]: ${clean}` : clean;
  const list = historyMap.get(threadId) ?? [];
  const last = list[list.length - 1];
  if (last && last.role === 'user' && last.text === formatted) return;
  list.push({ role: 'user', text: formatted, rawText: clean, sender: senderName });
  if (list.length > maxLen) list.splice(0, list.length - maxLen);
  historyMap.set(threadId, list);
}

export function recordOwnerTurn(threadId: string, rawText: string, maxLen = 16): void {
  const clean = rawText.trim();
  if (!threadId || !clean) return;
  cancelPendingAiReply(threadId);
  lastReplyAt.set(threadId, Date.now());
  const list = historyMap.get(threadId) ?? [];
  const last = list[list.length - 1];
  if (last && last.role === 'assistant' && last.rawText === clean) return;
  list.push({ role: 'assistant', text: clean, rawText: clean });
  if (list.length > maxLen) list.splice(0, list.length - maxLen);
  historyMap.set(threadId, list);
}

function pushAssistantHistory(threadId: string, reply: string, maxLen: number): void {
  const list = historyMap.get(threadId) ?? [];
  list.push({ role: 'assistant', text: reply, rawText: reply });
  if (list.length > maxLen) list.splice(0, list.length - maxLen);
  historyMap.set(threadId, list);
}

function mergeTurnsForApi(turns: ChatTurn[]): Array<{ role: 'user' | 'assistant'; text: string }> {
  const merged: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const t of turns) {
    if (!t.text.trim()) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.role === t.role) {
      prev.text += `\n${t.text}`;
    } else {
      merged.push({ role: t.role, text: t.text });
    }
  }
  while (merged.length > 0 && merged[0]!.role !== 'user') {
    merged.shift();
  }
  return merged;
}

export function shouldAutoReply(
  cfg: AiAutoReplyConfig,
  opts: { threadId: string; isGroup: boolean; isSelf?: boolean; text: string; isMentioned?: boolean; isStranger?: boolean },
): boolean {
  if (!cfg.enabled || opts.isSelf) return false;
  const now = Date.now();
  const last = lastReplyAt.get(opts.threadId) ?? 0;
  if (now - last < (cfg.cooldownSeconds ?? 5) * 1000) return false;

  if (!opts.isGroup) {
    if (cfg.dm.mode === 'off') return false;
    if (cfg.dm.mode === 'whitelist') {
      return cfg.dm.whitelist.some((t) => t.id === opts.threadId);
    }
    if (cfg.dm.mode === 'strangers') {
      return Boolean(opts.isStranger) && !cfg.dm.blacklist.some((t) => t.id === opts.threadId);
    }
    return !cfg.dm.blacklist.some((t) => t.id === opts.threadId);
  }

  if (cfg.group.mode === 'off') return false;
  if (cfg.group.mode === 'whitelist' && !cfg.group.whitelist.some((t) => t.id === opts.threadId)) {
    return false;
  }
  if (cfg.group.onlyWhenMentioned) {
    if (opts.isMentioned) return true;
    const lower = opts.text.toLowerCase();
    return (cfg.group.mentionKeywords ?? []).some((kw) => kw.trim() && lower.includes(kw.trim().toLowerCase()));
  }
  return true;
}

function defaultBaseUrl(provider: AiProviderType): string {
  switch (provider) {
    case 'openai': return 'https://api.openai.com/v1';
    case 'groq': return 'https://api.groq.com/openai/v1';
    case 'openrouter': return 'https://openrouter.ai/api/v1';
    default: return '';
  }
}

async function callProfile(
  profile: AiProfile,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
  temperature = 0.85,
): Promise<string> {
  if (!profile.apiKey?.trim()) throw new Error(`Profile "${profile.name}" chưa có API Key`);

  if (profile.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(profile.model)}:generateContent?key=${encodeURIComponent(profile.apiKey.trim())}`;
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }],
    }));
    const res = await axios.post(
      url,
      {
        system_instruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
        contents,
        generationConfig: {
          temperature,
          topP: 0.92,
          maxOutputTokens: 180,
        },
      },
      { timeout: 25000 },
    );
    const parts = res.data?.candidates?.[0]?.content?.parts;
    const reply = Array.isArray(parts)
      ? parts.map((pt: any) => pt?.text ?? '').join('').trim()
      : '';
    if (!reply) throw new Error('Gemini trả về rỗng');
    return reply;
  }

  const base = (profile.baseUrl?.trim() || defaultBaseUrl(profile.provider)).replace(/\/+$/, '');
  if (!base) throw new Error(`Profile "${profile.name}" thiếu Base URL`);
  const url = `${base}/chat/completions`;
  const oaiMessages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    ...messages.map((m) => ({ role: m.role, content: m.text })),
  ];
  const res = await axios.post(
    url,
    {
      model: profile.model,
      messages: oaiMessages,
      temperature,
      top_p: 0.92,
      frequency_penalty: 0.75,
      presence_penalty: 0.55,
      max_tokens: 180,
    },
    {
      headers: { Authorization: `Bearer ${profile.apiKey.trim()}` },
      timeout: 25000,
    },
  );
  const reply = res.data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error(`${profile.provider} trả về rỗng`);
  return reply;
}

export async function testAiProfile(profile: AiProfile): Promise<{ ok: boolean; message: string }> {
  try {
    const reply = await callProfile(profile, 'Trả lời ngắn gọn 1 câu.', [{ role: 'user', text: 'Xin chào' }]);
    return { ok: true, message: reply.slice(0, 120) };
  } catch (err: any) {
    const msg = err?.response?.data?.error?.message || err?.message || String(err);
    return { ok: false, message: msg };
  }
}

export interface ThreadRecord {
  id: string;
  name: string;
  isGroup: boolean;
  lastSeen: number;
}

export function loadThreads(dataDir: string): ThreadRecord[] {
  const map = new Map<string, ThreadRecord>();
  const topicsFile = path.join(dataDir, 'topics.json');
  try {
    if (fs.existsSync(topicsFile)) {
      const raw = JSON.parse(fs.readFileSync(topicsFile, 'utf8'));
      const topics = raw?.topics && typeof raw.topics === 'object' ? raw.topics : {};
      for (const v of Object.values(topics) as any[]) {
        if (v?.zaloId) {
          map.set(String(v.zaloId), {
            id: String(v.zaloId),
            name: String(v.name || v.zaloId),
            isGroup: v.type === 1,
            lastSeen: Number(v.topicId || 0),
          });
        }
      }
    }
  } catch { /* ignore */ }

  const file = path.join(dataDir, 'threads.json');
  try {
    if (fs.existsSync(file)) {
      const list = JSON.parse(fs.readFileSync(file, 'utf8')) as ThreadRecord[];
      for (const t of list) {
        if (t?.id) map.set(t.id, t);
      }
    }
  } catch { /* ignore */ }
  return Array.from(map.values()).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
}

export function recordThread(dataDir: string, entry: { id: string; name: string; isGroup: boolean }): void {
  if (!entry.id) return;
  const file = path.join(dataDir, 'threads.json');
  const list = loadThreads(dataDir);
  const idx = list.findIndex((t) => t.id === entry.id);
  const rec: ThreadRecord = { id: entry.id, name: entry.name || entry.id, isGroup: entry.isGroup, lastSeen: Date.now() };
  if (idx >= 0) list[idx] = rec;
  else list.unshift(rec);
  if (list.length > 300) list.length = 300;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
  } catch { /* ignore */ }
}

export function recordSelfStyle(dataDir: string, threadId: string, text: string): void {
  const clean = text.trim();
  if (!threadId || clean.length < 3) return;
  // Never record bot commands, pure links, huge form dumps, or AI's own echoed replies
  if (/^\/\w+/.test(clean) || /^https?:\/\/\S+$/i.test(clean)) return;
  if (clean.length > 220 || clean.split(/\r?\n/).length > 3) return;
  if (isRecentAiSentText(threadId, clean)) return;

  const file = path.join(dataDir, 'self-style.json');
  let map: Record<string, string[]> = {};
  try {
    if (fs.existsSync(file)) map = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* ignore */ }
  const arr = Array.isArray(map[threadId]) ? map[threadId] : [];

  const normNew = normalizeForCompare(clean);
  if (!normNew) return;
  // Skip if identical or too similar to an already stored style sample
  if (arr.some((existing) => normalizeForCompare(existing) === normNew)) return;
  if (findSimilarPastText(clean, arr) !== null) return;

  arr.push(clean);
  if (arr.length > 12) arr.splice(0, arr.length - 12);
  map[threadId] = arr;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(map, null, 2), 'utf8');
  } catch { /* ignore */ }
}

export function getSelfStyle(dataDir: string, threadId: string): string[] {
  const file = path.join(dataDir, 'self-style.json');
  try {
    if (fs.existsSync(file)) {
      const map = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(map[threadId]) ? map[threadId] : [];
    }
  } catch { /* ignore */ }
  return [];
}

function summarizeOwnerStyle(samples: string[]): { block: string; usesTrailingPeriod: boolean } {
  if (!samples.length) {
    return { block: '', usesTrailingPeriod: false };
  }
  const joined = ` ${samples.join(' ').toLowerCase()} `;
  const pronounTokens = [
    'anh', 'em', 'chị', 'bác', 'ông', 'bà', 'cụ', 'bạn', 'mình',
    'tôi', 'tao', 'mày', 'tớ', 'cậu', 'ae', 'anh em', 'mọi người', 'các bác',
  ];
  const particleTokens = ['ạ', 'nhé', 'nha', 'nhỉ', 'ơi', 'đấy', 'đâu', 'à', 'hả', 'okie', 'ok', 'vâng'];

  const foundPronouns = pronounTokens.filter((tok) =>
    new RegExp(`(^|[^\\p{L}])${tok}([^\\p{L}]|$)`, 'iu').test(joined),
  );
  const foundParticles = particleTokens.filter((tok) =>
    new RegExp(`(^|[^\\p{L}])${tok}([^\\p{L}]|$)`, 'iu').test(joined),
  );

  const avgWords = Math.max(
    3,
    Math.round(
      samples.reduce((acc, s) => acc + s.trim().split(/\s+/).length, 0) / samples.length,
    ),
  );
  const periodCount = samples.filter((s) => /[^.]\.$/.test(s.trim())).length;
  const usesTrailingPeriod = periodCount > samples.length / 2;

  // Pick up to 4 short, distinct samples for rhythm/pronoun reference only
  const uniqueSamples: string[] = [];
  for (let i = samples.length - 1; i >= 0 && uniqueSamples.length < 4; i--) {
    const s = samples[i]!.trim();
    if (s && !uniqueSamples.some((u) => normalizeForCompare(u) === normalizeForCompare(s))) {
      uniqueSamples.unshift(s);
    }
  }

  const traits: string[] = [
    `- Độ dài quen thuộc của chủ nick: khoảng ${avgWords} từ/tin nhắn (${usesTrailingPeriod ? 'có' : 'thường KHÔNG'} chấm câu ở cuối dòng ngắn).`,
  ];
  if (foundPronouns.length) {
    traits.push(`- Đại từ xưng hô chủ nick hay dùng ở đoạn chat này: ${foundPronouns.join(', ')}.`);
  }
  if (foundParticles.length) {
    traits.push(`- Từ đệm / khẩu ngữ quen dùng: ${foundParticles.join(', ')}.`);
  }

  const block =
    `\n\n[ĐẶC ĐIỂM XƯNG HÔ & NHỊP CHAT CỦA CHỦ NICK TRONG HỘI THOẠI NÀY]:\n` +
    traits.join('\n') +
    `\n\n[VÍ DỤ NHỊP CÂU CŨ ĐỂ THAM KHẢO CÁCH XƯNG HÔ (CHỈ HỌC XƯNG HÔ & GIỌNG ĐIỆU — TUYỆT ĐỐI CẤM COPY HAY LẤY LẠI TỪ NGỮ/NỘI DUNG TRONG CÁC CÂU VÍ DỤ NÀY)]:\n` +
    uniqueSamples.map((s, idx) => `  (${idx + 1}) ${s}`).join('\n');

  return { block, usesTrailingPeriod };
}

function cleanAiReply(raw: string, usesTrailingPeriod: boolean): string {
  let s = raw.trim();
  // Remove markdown bold/italic and code ticks that look robotic on Zalo
  s = s.replace(/\*\*(.*?)\*\*/g, '$1').replace(/__(.*?)__/g, '$1').replace(/`([^`]+)`/g, '$1');
  // Strip accidental speaker prefix like "Bạn: ...", "[Bạn]: ...", "Trả lời: ..."
  s = s.replace(/^(?:\[[^\]]{1,30}\]|bạn|mình|tôi|trả lời|reply|ai)\s*:\s*/i, '');
  // Strip wrapping quotes if the whole reply is quoted
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('“') && s.endsWith('”'))) {
    s = s.slice(1, -1).trim();
  }
  // Remove robotic trailing period on short single-sentence chat messages if owner doesn't use them
  if (!usesTrailingPeriod && s.length < 95 && !s.includes('\n') && /[^.?!]\.$/.test(s)) {
    const internalSentences = s.slice(0, -1).split(/[.?!]\s+/).length;
    if (internalSentences <= 1) {
      s = s.slice(0, -1).trim();
    }
  }
  return s.trim();
}

export async function generateAiReply(
  cfg: AiAutoReplyConfig,
  threadId: string,
  senderName: string,
  userText: string,
  dataDir?: string,
  isGroup = false,
): Promise<string | null> {
  const maxLen = Math.max(4, cfg.contextMessages ?? 14);
  recordIncomingTurn(threadId, senderName, userText, isGroup, maxLen);
  const turns = historyMap.get(threadId) ?? [];
  const apiMsgs = mergeTurnsForApi(turns);
  if (!apiMsgs.length) return null;

  const samples = dataDir ? getSelfStyle(dataDir, threadId) : [];
  const { block: styleBlock, usesTrailingPeriod } = summarizeOwnerStyle(samples);

  const pastAssistantFromHistory = turns
    .filter((t) => t.role === 'assistant')
    .map((t) => t.rawText);
  const pastAiTracked = (recentAiRepliesMap.get(threadId) ?? []).map((x) => x.raw);
  const forbiddenAssistantTexts = Array.from(
    new Set([...samples, ...pastAssistantFromHistory, ...pastAiTracked]),
  );
  const recentUserRawTexts = turns
    .filter((t) => t.role === 'user')
    .slice(-6)
    .map((t) => t.rawText);

  const recentSentPreview = Array.from(
    new Set([...pastAssistantFromHistory.slice(-5), ...pastAiTracked.slice(-5)]),
  ).slice(-5);

  let finalPrompt =
    `${cfg.systemPrompt}\n\n` +
    `[QUY TẮC SỐNG CÒN ĐỂ TRẢ LỜI TỰ NHIÊN NHƯ NGƯỜI THẬT - BẮT BUỘC TUÂN THỦ]:\n` +
    `1. TUYỆT ĐỐI KHÔNG copy, KHÔNG nhại lại, KHÔNG xào nấu lại câu chữ hay ý đùa của các tin nhắn cũ hoặc câu ví dụ. Mỗi lần trả lời phải là một câu MỚI 100% bám sát đúng nội dung người đối diện vừa nhắn ở tin cuối cùng.\n` +
    `2. Nhắn ngắn gọn, đời thường như người thật bấm điện thoại trên Zalo (thường chỉ 1 câu ngắn 4–16 từ, tối đa 2 câu ngắn; không viết văn dài, không gạch đầu dòng, không giải thích kiểu trợ lý AI).\n` +
    `3. Tiết chế biểu cảm: KHÔNG gắn ":D", "=))", ":))" vào mọi tin nhắn. Chỉ dùng thỉnh thoảng khi thực sự buồn cười và không lặp lại cùng 1 icon ở 2 tin liên tiếp.\n` +
    `4. Chỉ xuất ra ĐÚNG nội dung tin nhắn gửi đi (không thêm tiền tố "Bạn:", tên người gửi hay dấu ngoặc kép).` +
    styleBlock;

  if (recentSentPreview.length > 0) {
    finalPrompt +=
      `\n\n[CÁC TIN NHẮN ĐÃ GỬI GẦN ĐÂY — CẤM LẶP LẠI CÂU CHỮ, CẤU TRÚC HOẶC Ý TƯƠNG TỰ]:\n` +
      recentSentPreview.map((m) => `- ${m}`).join('\n');
  }

  const active = cfg.profiles.find((p) => p.id === cfg.activeProfileId) ?? cfg.profiles[0];
  if (!active) return null;

  const order = cfg.autoFallback
    ? [active, ...cfg.profiles.filter((p) => p.id !== active.id)]
    : [active];

  for (const p of order) {
    if (!p.apiKey?.trim()) continue;
    try {
      let rawReply = await callProfile(p, finalPrompt, apiMsgs, 0.85);
      let reply = cleanAiReply(rawReply, usesTrailingPeriod);
      const dupMatch = findSimilarPastText(reply, forbiddenAssistantTexts, recentUserRawTexts);

      if (dupMatch !== null) {
        console.warn(`[AI] Phát hiện câu trả lời bị lặp ("${reply}" ~ "${dupMatch}"), đang yêu cầu viết lại câu mới...`);
        const rewriteMsgs: Array<{ role: 'user' | 'assistant'; text: string }> = [
          ...apiMsgs,
          { role: 'assistant', text: reply },
          {
            role: 'user',
            text:
              `[HỆ THỐNG NHẮC: Câu "${reply}" bị trùng/giống với tin nhắn cũ ("${dupMatch}"). ` +
              `Hãy bỏ câu đó và viết lại 1 câu trả lời MỚI HOÀN TOÀN, khác hẳn từ vựng & ý cũ, ngắn gọn tự nhiên để phản hồi đúng tin nhắn của ${senderName}: "${userText}"]`,
          },
        ];
        rawReply = await callProfile(p, finalPrompt, rewriteMsgs, 0.95);
        reply = cleanAiReply(rawReply, usesTrailingPeriod);
        const secondDup = findSimilarPastText(reply, forbiddenAssistantTexts, recentUserRawTexts);
        if (!reply || secondDup !== null) {
          console.warn(`[AI] Câu viết lại vẫn bị trùng ("${reply}"), bỏ qua không gửi để tránh lộ bot.`);
          return null;
        }
      }

      if (!reply) return null;
      markAiSentText(threadId, reply);
      pushAssistantHistory(threadId, reply, maxLen);
      lastReplyAt.set(threadId, Date.now());
      return reply;
    } catch (err: any) {
      console.warn(`[AI] Profile "${p.name}" lỗi:`, err?.response?.status || err?.message);
    }
  }
  return null;
}
