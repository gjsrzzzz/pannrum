const binKey = 'host/trash';
const historyKey = 'host/chats';
const retention = 60 * 60 * 1000;

export class ChatTrash {
  constructor(store, now = Date.now) { this.store = store; this.now = now; }

  async entries() { return await this.store.get(binKey) ?? []; }

  async remove(id) {
    return this.store.transaction(async tx => {
      const bin = await tx.get(binKey) ?? [];
      const existing = bin.find(chat => chat.id === id);
      if (existing) return existing;
      const history = await tx.get(historyKey) ?? [];
      const chat = history.find(chat => chat.id === id);
      if (!chat) throw Error('That chat is no longer in history.');
      const entry = { ...chat, expiresAt: this.now() + retention };
      await tx.put(binKey, [entry, ...bin]);
      await tx.put(historyKey, history.filter(item => item.id !== id));
      return entry;
    });
  }

  async restore(id) {
    return this.store.transaction(async tx => {
      const bin = await tx.get(binKey) ?? [];
      const entry = bin.find(chat => chat.id === id);
      if (!entry || entry.expiresAt <= this.now()) throw Error('That chat has expired from the Recycle Bin.');
      const { expiresAt, ...chat } = entry;
      const history = await tx.get(historyKey) ?? [];
      await tx.put(historyKey, [chat, ...history].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      await tx.put(binKey, bin.filter(item => item.id !== id));
      return chat;
    });
  }

  async purge() {
    if (!(await this.entries()).some(chat => chat.expiresAt <= this.now())) return;
    await this.store.transaction(async tx => {
      const bin = await tx.get(binKey) ?? [], now = this.now();
      for (const { id, expiresAt } of bin) {
        if (expiresAt > now) continue;
        await tx.delete('host/chat/' + id);
        await tx.delete('host/pending/' + id);
      }
      await tx.put(binKey, bin.filter(chat => chat.expiresAt > now));
    });
  }
}
