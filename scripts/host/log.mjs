import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_BYTES = 1024 * 1024;
const VIEW_BYTES = 128 * 1024;
const VIEW_ENTRIES = 200;
const fields = ['kind', 'chatId', 'status', 'code', 'param', 'phase', 'message', 'requestId', 'pluginId', 'tool', 'operation', 'runId', 'detail'];

function safeValue(value, limit = 2000) {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, limit);
  return clean || undefined;
}

async function readTail(file) {
  const handle = await fs.open(file, 'r').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!handle) return [];
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, VIEW_BYTES));
    const offset = size - buffer.length;
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
    if (offset > 0) lines.shift();
    return lines.flatMap(line => {
      if (!line.trim()) return [];
      try {
        const record = JSON.parse(line);
        if (!record?.at || !record?.kind) return [];
        return [Object.fromEntries(['at', ...fields].filter(field => Object.hasOwn(record, field))
          .map(field => [field, record[field]]))];
      } catch { return []; }
    }).slice(-VIEW_ENTRIES);
  } finally { await handle.close(); }
}

export function createHostLog(file) {
  const logPath = path.resolve(file);
  let pending = Promise.resolve();
  return {
    path: logPath,
    async recent() {
      await pending;
      const current = await readTail(logPath);
      if (current.length >= VIEW_ENTRIES) return current;
      return [...await readTail(logPath + '.1'), ...current].slice(-VIEW_ENTRIES);
    },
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
