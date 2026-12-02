import fs from 'node:fs/promises'; import path from 'node:path';
import { MemoryKV } from '../src/core/memory.ts';
export class DiskKV extends MemoryKV {
  constructor(directory) { super(); this.directory=directory; this.ready=this.load(); }
  async load() { await fs.mkdir(this.directory,{recursive:true}); try { const content=await fs.readFile(path.join(this.directory,'store.json'),'utf8'); this.values=new Map(JSON.parse(content,(_k,v)=>v && typeof v==='object' && v.$bytes ? Uint8Array.from(Buffer.from(v.$bytes,'base64')) : v)); } catch(e) { if(e.code!=='ENOENT')throw e; } }
  async persist(values=this.values) { const temp=path.join(this.directory,`store-${process.pid}.tmp`); await fs.writeFile(temp,JSON.stringify([...values],(_k,v)=>v instanceof Uint8Array?{$bytes:Buffer.from(v).toString('base64')}:v)); await fs.rename(temp,path.join(this.directory,'store.json')); }
  async get(key) { await this.ready; return super.get(key); }
  async list(prefix) { await this.ready; return super.list(prefix); }
  async put(key,value) { await this.ready; return this.mutex.run(async()=>{this.values.set(key,structuredClone(value));await this.persist();}); }
  async delete(key) { await this.ready; return this.mutex.run(async()=>{this.values.delete(key);await this.persist();}); }
  async transaction(body) { await this.ready; return this.mutex.run(async()=>{const tx=new MemoryKV(this.values); const result=await body(tx); await this.persist(tx.values); this.values=tx.values; return result;}); }
}
