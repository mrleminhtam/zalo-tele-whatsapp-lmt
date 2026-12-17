import { EventEmitter } from 'node:events';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, type WriteStream } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PROJECT_ROOT } from '../utils/paths.js';
import { getFeaturesConfig, type FeaturesConfig } from '../features/config.js';

export type BotStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'restarting' | 'crashed';
export type ServiceStatus = 'offline' | 'connecting' | 'online' | 'reconnecting' | 'error';

export interface ServiceInfo {
  status: ServiceStatus;
  detail?: string;
  updatedAt: number;
}

export interface LogEntry {
  id: number;
  at: string;
  stream: 'stdout' | 'stderr' | 'system';
  line: string;
}

export interface SupervisorSnapshot {
  status: BotStatus;
  pid: number | null;
  startedAt: number | null;
  uptimeSec: number;
  autoRestart: boolean;
  restartCount: number;
  lastExit: { code: number | null; signal: string | null; at: number } | null;
  projectRoot: string;
  dataDir: string;
  ordersEnabled: boolean;
  whatsappEnabled: boolean;
  whatsappPhone: string;
  features: FeaturesConfig;
  whatsappRegistered: boolean;
  whatsappMeId: string | null;
  zaloLoggedIn: boolean;
  waPairingCode: string | null;
  tunnelUrl: string | null;
  services: {
    telegram: ServiceInfo;
    zalo: ServiceInfo;
    whatsapp: ServiceInfo;
  };
}

export interface SupervisorOptions {
  projectRoot?: string;
  entryScript?: string;
  maxLogLines?: number;
  maxLogFileBytes?: number;
  echoToConsole?: boolean;
}

const DEFAULT_MAX_LOGS = 500;
const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024;

function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

function nowTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());
}

export function loadProjectEnv(projectRoot: string): Record<string, string> {
  const envPath = path.join(projectRoot, '.env');
  if (!existsSync(envPath)) return {};
  try {
    return dotenv.parse(readFileSync(envPath, 'utf8'));
  } catch {
    return {};
  }
}

export class BotSupervisor extends EventEmitter {
  private readonly projectRoot: string;
  private readonly entryScript: string;
  private readonly maxLogLines: number;
  private readonly maxLogFileBytes: number;
  private readonly echoToConsole: boolean;

  private child: ChildProcess | null = null;
  private status: BotStatus = 'stopped';
  private startedAt: number | null = null;
  private desiredRunning = false;
  private autoRestart = true;
  private restartCount = 0;
  private crashStreak = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private stopPromise: Promise<void> | null = null;
  private lastExit: { code: number | null; signal: string | null; at: number } | null = null;
  private waPairingCode: string | null = null;
  private tunnelUrl: string | null = null;
  private services: SupervisorSnapshot['services'] = {
    telegram: { status: 'offline', updatedAt: Date.now() },
    zalo: { status: 'offline', updatedAt: Date.now() },
    whatsapp: { status: 'offline', updatedAt: Date.now() },
  };

  private logs: LogEntry[] = [];
  private nextLogId = 1;
  private logStream: WriteStream | null = null;
  private logFilePath: string | null = null;
  private logFileSize = 0;

  constructor(options: SupervisorOptions = {}) {
    super();
    this.projectRoot = options.projectRoot ?? PROJECT_ROOT;
    this.entryScript = options.entryScript ?? path.join(this.projectRoot, 'dist', 'index.js');
    this.maxLogLines = options.maxLogLines ?? DEFAULT_MAX_LOGS;
    this.maxLogFileBytes = options.maxLogFileBytes ?? DEFAULT_MAX_LOG_BYTES;
    this.echoToConsole = options.echoToConsole ?? true;
    this.initLogStream();
  }

  private resolveDataDir(envMap: Record<string, string>): string {
    const raw = envMap.DATA_DIR || process.env.DATA_DIR || 'data';
    return path.isAbsolute(raw) ? raw : path.resolve(this.projectRoot, raw);
  }

  private initLogStream(): void {
    try {
      const envMap = loadProjectEnv(this.projectRoot);
      const dataDir = this.resolveDataDir(envMap);
      const logDir = path.join(dataDir, 'logs');
      mkdirSync(logDir, { recursive: true });
      this.logFilePath = path.join(logDir, 'bot.log');
      this.logFileSize = existsSync(this.logFilePath) ? statSync(this.logFilePath).size : 0;
      this.logStream = createWriteStream(this.logFilePath, { flags: 'a', encoding: 'utf8' });
    } catch {
      this.logStream = null;
    }
  }

  private rotateLogIfNeeded(addedBytes: number): void {
    if (!this.logFilePath || !this.logStream) return;
    this.logFileSize += addedBytes;
    if (this.logFileSize < this.maxLogFileBytes) return;
    try {
      this.logStream.end();
      const backup = `${this.logFilePath}.1`;
      if (existsSync(backup)) rmSync(backup, { force: true });
      renameSync(this.logFilePath, backup);
      this.logFileSize = 0;
      this.logStream = createWriteStream(this.logFilePath, { flags: 'a', encoding: 'utf8' });
    } catch { /* ignore */ }
  }

  private appendLog(stream: LogEntry['stream'], rawLine: string): void {
    const line = stripAnsi(rawLine).replace(/\r/g, '');
    if (!line.trim()) return;
    const entry: LogEntry = {
      id: this.nextLogId++,
      at: nowTime(),
      stream,
      line,
    };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogLines) {
      this.logs.splice(0, this.logs.length - this.maxLogLines);
    }
    if (this.echoToConsole) {
      const out = stream === 'stderr' ? process.stderr : process.stdout;
      out.write(`[${entry.at}] ${line}\n`);
    }
    if (this.logStream) {
      const formatted = `[${entry.at}] [${stream}] ${line}\n`;
      this.logStream.write(formatted);
      this.rotateLogIfNeeded(Buffer.byteLength(formatted));
    }
    this.emit('log', entry);
  }

  private wireStreamLines(readable: NodeJS.ReadableStream | null, stream: 'stdout' | 'stderr'): void {
    if (!readable) return;
    let buf = '';
    readable.setEncoding('utf8');
    readable.on('data', (chunk: string) => {
      buf += chunk;
      const parts = buf.split('\n');
      buf = parts.pop() ?? '';
      for (const p of parts) this.appendLog(stream, p);
    });
    readable.on('end', () => {
      if (buf.trim()) this.appendLog(stream, buf);
      buf = '';
    });
  }

  private resetServices(status: ServiceStatus = 'offline'): void {
    const now = Date.now();
    this.services = {
      telegram: { status, updatedAt: now },
      zalo: { status, updatedAt: now },
      whatsapp: { status, updatedAt: now },
    };
    this.waPairingCode = null;
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  private handleChildIpc(msg: unknown): void {
    if (!msg || typeof msg !== 'object') return;
    const rec = msg as Record<string, unknown>;
    if (rec.type === 'service') {
      const svc = rec.service;
      const st = rec.status as ServiceStatus | undefined;
      if ((svc === 'telegram' || svc === 'zalo' || svc === 'whatsapp') && st) {
        this.services[svc] = {
          status: st,
          detail: typeof rec.detail === 'string' && rec.detail ? rec.detail : undefined,
          updatedAt: Date.now(),
        };
        this.emitState();
      }
      return;
    }
    if (rec.type === 'wa_pairing') {
      this.waPairingCode = typeof rec.code === 'string' ? rec.code : null;
      this.emitState();
      return;
    }
    if (rec.type === 'features_changed_by_bot') {
      if (!getFeaturesConfig(this.projectRoot).whatsapp.enabled) {
        this.services.whatsapp = { status: 'offline', updatedAt: Date.now() };
        this.waPairingCode = null;
      }
      this.emitState();
    }
  }

  start(): boolean {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child || this.stopPromise) return false;
    if (!existsSync(this.entryScript)) {
      this.status = 'crashed';
      this.appendLog('system', `Không tìm thấy file chạy bot: ${this.entryScript}. Hãy chạy npm run build.`);
      this.emitState();
      return false;
    }

    this.desiredRunning = true;
    this.status = 'starting';
    this.resetServices('connecting');
    this.emitState();

    const envFromFile = loadProjectEnv(this.projectRoot);
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...envFromFile,
      ZALO_TG_RUNNER: '1',
      ZALO_TG_TUI: '0',
      NO_COLOR: '1',
    };

    const child = spawn(
      process.execPath,
      ['--disable-warning=DEP0205', this.entryScript],
      {
        cwd: this.projectRoot,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true,
      },
    );

    this.child = child;
    this.startedAt = Date.now();
    this.status = 'running';
    this.appendLog('system', `Đã khởi động bot (PID ${child.pid ?? '?'}) tại ${this.projectRoot}`);
    this.emitState();

    this.wireStreamLines(child.stdout, 'stdout');
    this.wireStreamLines(child.stderr, 'stderr');

    child.on('message', (msg) => this.handleChildIpc(msg));

    child.on('error', (err) => {
      this.appendLog('system', `Lỗi tiến trình bot: ${err.message}`);
    });

    child.on('exit', (code, signal) => {
      if (this.child === child) this.child = null;
      const ranMs = this.startedAt ? Date.now() - this.startedAt : 0;
      this.startedAt = null;
      this.lastExit = { code, signal: signal ?? null, at: Date.now() };
      this.resetServices('offline');
      this.appendLog('system', `Bot đã dừng (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);

      if (!this.desiredRunning) {
        this.status = 'stopped';
        this.crashStreak = 0;
        this.emitState();
        return;
      }

      // Reset crash streak if bot ran stably for over 60s
      if (ranMs > 60_000) this.crashStreak = 0;

      const isIntentionalRestart = code === 42 || code === 43;
      if (!isIntentionalRestart && (!this.autoRestart || code === 0)) {
        this.desiredRunning = false;
        this.status = code === 0 ? 'stopped' : 'crashed';
        this.emitState();
        return;
      }

      const delayMs = isIntentionalRestart
        ? 1_500
        : Math.min(30_000, 3_000 * Math.pow(2, Math.min(this.crashStreak++, 3)));
      this.restartCount++;
      this.status = 'restarting';
      this.appendLog('system', `Tự khởi động lại sau ${Math.round(delayMs / 1000)}s (lần #${this.restartCount})…`);
      this.emitState();

      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (this.desiredRunning && !this.child) {
          this.start();
        }
      }, delayMs);
    });

    return true;
  }

  async stop(timeoutMs = 8_000): Promise<void> {
    this.desiredRunning = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.stopPromise) return this.stopPromise;

    const child = this.child;
    if (!child) {
      this.status = 'stopped';
      this.resetServices('offline');
      this.emitState();
      return;
    }

    this.status = 'stopping';
    this.appendLog('system', 'Đang tắt bot an toàn…');
    this.emitState();

    this.stopPromise = new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(forceTimer);
        this.stopPromise = null;
        this.status = 'stopped';
        this.emitState();
        resolve();
      };

      child.once('exit', done);

      // Ask child to flush stores & shut down gracefully over IPC first.
      try {
        if (child.connected) child.send({ type: 'shutdown' });
        else child.kill('SIGTERM');
      } catch {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
      }

      const forceTimer = setTimeout(() => {
        if (!child.pid) {
          done();
          return;
        }
        this.appendLog('system', `Bot chưa tự thoát sau ${timeoutMs / 1000}s, buộc dừng PID ${child.pid}…`);
        if (process.platform === 'win32') {
          execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => done());
        } else {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          setTimeout(done, 500);
        }
      }, timeoutMs);
    });

    return this.stopPromise;
  }

  async restart(): Promise<void> {
    await this.stop();
    this.start();
  }

  setAutoRestart(enabled: boolean): void {
    this.autoRestart = enabled;
    this.appendLog('system', `Tự động khởi động lại khi lỗi: ${enabled ? 'BẬT' : 'TẮT'}`);
    this.emitState();
  }

  setTunnelUrl(url: string | null): void {
    this.tunnelUrl = url;
    this.emitState();
  }

  logSystem(line: string): void {
    this.appendLog('system', line);
  }

  clearLogs(): void {
    this.logs = [];
    this.emit('logs_cleared');
  }

  getLogs(): LogEntry[] {
    return [...this.logs];
  }

  getProjectRoot(): string {
    return this.projectRoot;
  }

  notifyFeaturesUpdated(): void {
    const features = getFeaturesConfig(this.projectRoot);
    if (!features.whatsapp.enabled) {
      this.services.whatsapp = { status: 'offline', updatedAt: Date.now() };
      this.waPairingCode = null;
    }
    try {
      if (this.child?.connected) {
        this.child.send({ type: 'features_updated' });
      }
    } catch { /* ignore */ }
    this.appendLog(
      'system',
      `Đã cập nhật tính năng: Đơn hàng=${features.orders.enabled ? 'BẬT' : 'TẮT'}, WhatsApp=${features.whatsapp.enabled ? 'BẬT' : 'TẮT'}`,
    );
    this.emitState();
  }

  resetWhatsAppAuth(): { ok: boolean; error?: string } {
    const waEnabled = getFeaturesConfig(this.projectRoot).whatsapp.enabled;
    if (waEnabled && (this.child || this.status === 'starting' || this.status === 'running' || this.status === 'restarting')) {
      return { ok: false, error: 'Hãy tắt tính năng WhatsApp hoặc bấm "Tắt Bot" trước khi xoá phiên WhatsApp.' };
    }
    const envMap = loadProjectEnv(this.projectRoot);
    const dataDir = this.resolveDataDir(envMap);
    const authDir = envMap.WHATSAPP_AUTH_DIR
      ? (path.isAbsolute(envMap.WHATSAPP_AUTH_DIR) ? envMap.WHATSAPP_AUTH_DIR : path.resolve(this.projectRoot, envMap.WHATSAPP_AUTH_DIR))
      : path.join(dataDir, 'whatsapp-auth');
    if (existsSync(authDir)) {
      rmSync(authDir, { recursive: true, force: true });
    }
    this.waPairingCode = null;
    this.appendLog('system', `Đã xoá thư mục phiên WhatsApp: ${authDir}`);
    this.emitState();
    return { ok: true };
  }

  getState(): SupervisorSnapshot {
    const envMap = loadProjectEnv(this.projectRoot);
    const features = getFeaturesConfig(this.projectRoot);
    const dataDir = this.resolveDataDir(envMap);
    const authDir = envMap.WHATSAPP_AUTH_DIR
      ? (path.isAbsolute(envMap.WHATSAPP_AUTH_DIR) ? envMap.WHATSAPP_AUTH_DIR : path.resolve(this.projectRoot, envMap.WHATSAPP_AUTH_DIR))
      : path.join(dataDir, 'whatsapp-auth');
    const credsPath = path.join(authDir, 'creds.json');
    let whatsappRegistered = false;
    let whatsappMeId: string | null = null;
    if (existsSync(credsPath)) {
      try {
        const creds = JSON.parse(readFileSync(credsPath, 'utf8')) as { registered?: boolean; me?: { id?: string } };
        whatsappRegistered = Boolean(creds.registered);
        whatsappMeId = creds.me?.id ?? null;
      } catch { /* ignore */ }
    }

    const zaloCredsRaw = envMap.ZALO_CREDENTIALS_PATH || 'credentials.json';
    const zaloCredsPath = path.isAbsolute(zaloCredsRaw) ? zaloCredsRaw : path.resolve(this.projectRoot, zaloCredsRaw);

    return {
      status: this.status,
      pid: this.child?.pid ?? null,
      startedAt: this.startedAt,
      uptimeSec: this.startedAt ? Math.floor((Date.now() - this.startedAt) / 1000) : 0,
      autoRestart: this.autoRestart,
      restartCount: this.restartCount,
      lastExit: this.lastExit,
      projectRoot: this.projectRoot,
      dataDir,
      ordersEnabled: features.orders.enabled,
      whatsappEnabled: features.whatsapp.enabled,
      whatsappPhone: features.whatsapp.phone || envMap.WHATSAPP_PHONE || '',
      features,
      whatsappRegistered,
      whatsappMeId,
      zaloLoggedIn: existsSync(zaloCredsPath),
      waPairingCode: this.waPairingCode,
      tunnelUrl: this.tunnelUrl,
      services: {
        telegram: { ...this.services.telegram },
        zalo: { ...this.services.zalo },
        whatsapp: { ...this.services.whatsapp },
      },
    };
  }

  async dispose(): Promise<void> {
    await this.stop();
    try { this.logStream?.end(); } catch { /* ignore */ }
    this.logStream = null;
  }
}
