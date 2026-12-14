import { appendRefusalCodes, appendWaitCodes } from './request-diagnostic.mjs';

export const canvasServiceOrigin = 'https://pannrum.jalindi.com';
export const canvasDestinationPattern = /^[\da-f]{64}\.[\da-f-]{36}$/;
export const appendWaitMs = 2400;

export async function canvasAddress(secret) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// The model gets a delivery address. Only this editor holds the secret to
// receive and acknowledge messages at that address.
export function listenForArtwork({ online, receive, onRefused }) {
  const token = crypto.randomUUID();
  const abort = new AbortController();
  const post = async body => {
    const response = await fetch(canvasServiceOrigin + '/canvas-inbox', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, ...body }),
      signal: abort.signal
    });
    if (!response.ok) throw Error('Could not reach Canvas Workshop.');
    return response.json();
  };
  async function receiveWhenReady(delivery) {
    const until = performance.now() + appendWaitMs;
    while (!abort.signal.aborted) {
      try {
        return { ok: true, message: receive(delivery) };
      } catch (error) {
        if (!appendWaitCodes.includes(error.cause) || performance.now() >= until) {
          onRefused?.(delivery, error);
          const cause = appendRefusalCodes.includes(error.cause) ? error.cause : undefined;
          return { ok: false, message: error.message, ...(cause && { cause }) };
        }
        await new Promise(resolve => setTimeout(resolve, 80));
      }
    }
  }
  void (async () => {
    const address = await canvasAddress(token);
    while (!abort.signal.aborted) {
      try {
        const waiting = post({ action: 'wait' });
        online(address);
        const delivery = await waiting;
        if (!delivery || abort.signal.aborted) continue;
        const result = await receiveWhenReady(delivery);
        if (!result || abort.signal.aborted) break;
        await post({ action: 'receipt', id: delivery.packet.id, ...result });
      } catch {
        online('');
        if (!abort.signal.aborted) await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
  })().catch(() => online(''));
  return () => abort.abort();
}
