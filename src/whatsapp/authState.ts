/**
 * Safe multi-file auth state for Baileys.
 * - Serializes writes per file path to prevent concurrent truncation.
 * - Writes atomically via temp file + rename so sudden crashes never corrupt creds.json.
 * - Keeps a creds.json.bak backup and recovers from it automatically if creds.json is damaged.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const fileQueues = new Map<string, Promise<unknown>>();

function runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = fileQueues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(() => undefined, () => undefined);
  fileQueues.set(key, cleanup);
  void cleanup.then(() => {
    if (fileQueues.get(key) === cleanup) fileQueues.delete(key);
  });
  return next;
}

const fixFileName = (file: string): string => file.replace(/\//g, '__').replace(/:/g, '-');

function isValidCreds(creds: any): boolean {
  return Boolean(creds && typeof creds === 'object' && creds.noiseKey && creds.signedIdentityKey);
}

export async function useSafeMultiFileAuthState(folder: string, B: any): Promise<{
  state: { creds: any; keys: { get: (type: string, ids: string[]) => Promise<Record<string, any>>; set: (data: Record<string, Record<string, any>>) => Promise<void> } };
  saveCreds: () => Promise<void>;
}> {
  const { BufferJSON, initAuthCreds, proto } = B;

  const folderInfo = await stat(folder).catch(() => null);
  if (folderInfo && !folderInfo.isDirectory()) {
    throw new Error(`found something that is not a directory at ${folder}, either delete it or specify a different location`);
  }
  if (!folderInfo) {
    await mkdir(folder, { recursive: true });
  }

  const writeAtomic = async (filePath: string, content: string): Promise<void> => {
    const tmpPath = `${filePath}.tmp.${process.pid}`;
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, filePath);
  };

  const writeData = async (data: unknown, file: string): Promise<void> => {
    const filePath = path.join(folder, fixFileName(file));
    await runExclusive(filePath, async () => {
      const json = JSON.stringify(data, BufferJSON.replacer);
      await writeAtomic(filePath, json);
      if (file === 'creds.json' && isValidCreds(data)) {
        await writeAtomic(`${filePath}.bak`, json).catch(() => undefined);
      }
    });
  };

  const readJsonFile = async (filePath: string): Promise<any> => {
    const raw = await readFile(filePath, { encoding: 'utf8' });
    if (!raw.trim()) throw new Error('Empty JSON file');
    return JSON.parse(raw, BufferJSON.reviver);
  };

  const readData = async (file: string): Promise<any> => {
    const filePath = path.join(folder, fixFileName(file));
    return runExclusive(filePath, async () => {
      try {
        const parsed = await readJsonFile(filePath);
        if (file === 'creds.json' && !isValidCreds(parsed)) {
          throw new Error('Invalid creds structure');
        }
        return parsed;
      } catch (err) {
        if (file === 'creds.json' && existsSync(`${filePath}.bak`)) {
          try {
            const backup = await readJsonFile(`${filePath}.bak`);
            if (isValidCreds(backup)) {
              console.warn('[WhatsApp] creds.json bị hỏng/thiếu, đã tự khôi phục từ creds.json.bak');
              await writeAtomic(filePath, JSON.stringify(backup, BufferJSON.replacer)).catch(() => undefined);
              return backup;
            }
          } catch { /* ignore */ }
        }
        void err;
        return null;
      }
    });
  };

  const removeData = async (file: string): Promise<void> => {
    const filePath = path.join(folder, fixFileName(file));
    await runExclusive(filePath, async () => {
      await unlink(filePath).catch(() => undefined);
    });
  };

  const creds = (await readData('creds.json')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const data: Record<string, any> = {};
          await Promise.all(ids.map(async (id) => {
            let value = await readData(`${type}-${id}.json`);
            if (type === 'app-state-sync-key' && value && proto?.Message?.AppStateSyncKeyData) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }));
          return data;
        },
        set: async (data: Record<string, Record<string, any>>) => {
          const tasks: Promise<void>[] = [];
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              const file = `${category}-${id}.json`;
              tasks.push(value ? writeData(value, file) : removeData(file));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData(creds, 'creds.json');
    },
  };
}
