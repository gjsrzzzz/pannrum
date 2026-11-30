import type { KV } from './types.ts';
import { clone, Mutex } from './util.ts';
export class MemoryKV implements KV {
  protected values: Map<string, unknown>; protected mutex = new Mutex();
  constructor(initial: Map<string, unknown> = new Map()) { this.values = clone(initial); }
  async get<T>(key: string): Promise<T | undefined> { return clone(this.values.get(key)) as T | undefined; }
  async put(key: string, value: unknown): Promise<void> { await this.mutex.run(async () => { this.values.set(key, clone(value)); }); }
  async delete(key: string): Promise<void> { await this.mutex.run(async () => { this.values.delete(key); }); }
  async list(prefix: string): Promise<Map<string, unknown>> { return clone(new Map([...this.values].filter(([k]) => k.startsWith(prefix)))); }
  async transaction<T>(body: (tx: KV) => Promise<T>): Promise<T> {
    return this.mutex.run(async () => { const tx = new MemoryKV(this.values); const result = await body(tx); this.values = tx.values; return result; });
  }
}
