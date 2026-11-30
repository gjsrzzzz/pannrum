import { assert, clone, hash, isRecord, stable } from '../core/util.ts';

export interface AiRecording {
  version: 1; key: string; recordedAt: string;
  request: { endpoint: string; authHeader: string; body: unknown };
  response: Record<string, unknown>; responseHash: string;
}
export interface AiRecordingStore {
  read(key: string): Promise<unknown | undefined>;
  write(key: string, recording: AiRecording): Promise<void>;
}
export interface RecordReplay {
  mode: 'auto' | 'replay'; store: AiRecordingStore;
  onEvent?: (event: { type: 'hit' | 'miss' | 'recorded'; key: string }) => void;
}
const pending = new WeakMap<AiRecordingStore, Map<string, Promise<Record<string, unknown>>>>();

/** Hash precisely the JSON sent to the provider; credentials never enter this descriptor. */
export async function recordedResponse(config: RecordReplay, endpoint: string, authHeader: string, body: unknown, live: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  const request = { endpoint, authHeader, body: JSON.parse(JSON.stringify(body)) };
  const key = await hash(stable({ version: 1, request }));
  const cached = await config.store.read(key);
  if (cached !== undefined) {
    assert(isRecord(cached) && cached.version === 1 && cached.key === key && stable(cached.request) === stable(request) && isRecord(cached.response) && cached.responseHash === await hash(stable(cached.response)), 'recording_corrupt', `AI recording ${key} is invalid. No provider call was made.`, 409);
    config.onEvent?.({ type: 'hit', key }); return clone(cached.response);
  }
  config.onEvent?.({ type: 'miss', key });
  assert(config.mode !== 'replay', 'recording_missing', `No AI recording matches request ${key}. Replay mode never calls the provider.`, 409);
  let requests = pending.get(config.store); if (!requests) { requests = new Map(); pending.set(config.store, requests); }
  const existing = requests.get(key); if (existing) return clone(await existing);
  const promise = (async () => {
    const response = await live();
    await config.store.write(key, { version: 1, key, recordedAt: new Date().toISOString(), request, response, responseHash: await hash(stable(response)) });
    config.onEvent?.({ type: 'recorded', key }); return response;
  })();
  requests.set(key, promise);
  try { return clone(await promise); } finally { requests.delete(key); }
}
