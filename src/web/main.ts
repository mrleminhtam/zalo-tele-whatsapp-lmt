import 'dotenv/config';
import { BotSupervisor } from './supervisor.js';
import { createWebServer, getAccessibleUrls } from './server.js';
import { TunnelManager } from './tunnel.js';
import { StandbyTelegramPoller } from './standbyPoller.js';
import { PROJECT_ROOT } from '../utils/paths.js';

const host = process.env.WEB_UI_HOST?.trim() || '0.0.0.0';
const port = Number(process.env.WEB_UI_PORT || 3803);
const password = process.env.WEB_UI_PASSWORD?.trim() || '';
const requireAuth = process.env.WEB_UI_AUTH !== '0' && Boolean(password);
const autoStart = process.env.WEB_UI_AUTOSTART !== '0' && !process.argv.includes('--no-autostart');
const tunnelEnabled = process.env.WEB_TUNNEL_ENABLED !== '0';

const supervisor = new BotSupervisor();
const standbyPoller = new StandbyTelegramPoller(supervisor, PROJECT_ROOT, port);
const server = createWebServer(supervisor, { host, port, password, requireAuth });
const tunnel = tunnelEnabled
  ? new TunnelManager({
      localPort: port,
      onUrl: (url) => supervisor.setTunnelUrl(url),
      onLog: (line) => supervisor.logSystem(line),
    })
  : null;

server.listen(port, host, () => {
  console.log('====================================================');
  console.log('Web UI quan ly bot dang chay tai:');
  for (const u of getAccessibleUrls(port)) console.log(`  -> ${u}`);
  console.log(requireAuth
    ? 'Bao mat: DANG BAT (nhan rieng /panel cho Bot de dang nhap 1 cham)'
    : 'Bao mat: TAT (khuyen nghi dat WEB_UI_PASSWORD trong .env)');
  console.log('====================================================');
  if (tunnel) tunnel.start();
  if (autoStart) {
    standbyPoller.pause();
    supervisor.start();
  }
});

let shuttingDown = false;
async function shutdown(reason: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Manager] Dang dung (${reason})...`);
  standbyPoller.dispose();
  if (tunnel) await tunnel.stop();
  await supervisor.dispose();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  process.exit(0);
}

process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
