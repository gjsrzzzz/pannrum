import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class DiskAiRecordings {
  constructor(directory) { this.directory = path.resolve(directory); }
  file(key) { if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid AI recording key.'); return path.join(this.directory, key + '.json'); }
  async read(key) {
    try { return JSON.parse(await fs.readFile(this.file(key), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return undefined; throw new Error('AI recording cannot be read. No provider call was made.'); }
  }
  async write(key, recording) {
    await fs.mkdir(this.directory, { recursive: true });
    const temporary = this.file(key) + '.' + randomUUID() + '.tmp';
    try { await fs.writeFile(temporary, JSON.stringify(recording, null, 2) + '\n', { mode: 0o600 }); await fs.rename(temporary, this.file(key)); }
    finally { await fs.rm(temporary, { force: true }); }
  }
}
export function recordingConfig(mode, directory, onEvent) {
  if (!mode || mode === 'live') return undefined;
  if (!['auto', 'replay'].includes(mode)) throw new Error('AI response mode must be live, auto, or replay.');
  return { mode, store: new DiskAiRecordings(directory), onEvent };
}
