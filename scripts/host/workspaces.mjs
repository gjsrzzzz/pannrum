import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Mutex } from '../../src/core/util.ts';

const workspaceFile = /^([\w-]{8,80})\.json$/;

export class ChatWorkspaces {
  constructor(directory) {
    this.directory = directory;
    this.mutex = new Mutex();
  }

  async open(id) {
    try {
      const file = await fs.open(path.join(this.directory, id + '.json'));
      return file.createReadStream();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async save(id, request, chatExists) {
    await fs.mkdir(this.directory, { recursive: true });
    const temporary = path.join(this.directory, randomUUID() + '.tmp');
    try {
      await pipeline(Readable.fromWeb(request.body), createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal: request.signal });
      await this.mutex.run(async () => {
        if (await chatExists(id)) await fs.rename(temporary, path.join(this.directory, id + '.json'));
      });
    } finally { await fs.rm(temporary, { force: true }); }
  }

  async prune(chatExists) {
    await this.mutex.run(async () => {
      const files = await fs.readdir(this.directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const file of files) {
        const match = workspaceFile.exec(file);
        if (match && !await chatExists(match[1])) await fs.rm(path.join(this.directory, file), { force: true });
      }
    });
  }
}
