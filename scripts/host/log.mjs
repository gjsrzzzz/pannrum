import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_BYTES = 1024 * 1024;
const fields = ['kind', 'chatId', 'status', 'code', 'param', 'phase', 'message', 'requestId', 'pluginId', 'tool'];

function safeValue(value, limit = 2000) {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, limit);
  return clean || undefined;
}

export function createHostLog(file) {
  const logPath = path.resolve(file);
  let pending = Promise.resolve();
  return {
    path: logPath,
    write(entry) {
      pending = pending.then(async () => {
        try {
          const record = { at: new Date().toISOString() };
          for (const field of fields) {
            if (field === 'status' && Number.isFinite(entry?.status)) {
              record.status = entry.status;
              continue;
            }
            const value = safeValue(entry?.[field]);
            if (value !== undefined) record[field] = value;
          }
          const line = JSON.stringify(record) + '\n';
          await fs.mkdir(path.dirname(logPath), { recursive: true });
          const size = await fs.stat(logPath).then(info => info.size, error => error.code === 'ENOENT' ? 0 : Promise.reject(error));
          if (size >= MAX_BYTES) {
            const rotated = logPath + '.1';
            await fs.rm(rotated, { force: true });
            await fs.rename(logPath, rotated);
          }
          await fs.appendFile(logPath, line, 'utf8');
        } catch {}
      });
      return pending;
    }
  };
}