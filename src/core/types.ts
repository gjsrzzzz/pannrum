export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface QueryEstimate { estimatedInputTokens: number; estimatedOutputTokens: number; imageTokensExcluded?: boolean }
export interface QueryMetrics extends QueryEstimate { durationMs: number; model: string; source: 'live' | 'replay' | 'cache'; inputTokens?: number; outputTokens?: number; reasoningTokens?: number; cachedInputTokens?: number }

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<Map<string, unknown>>;
  transaction<T>(body: (tx: KV) => Promise<T>): Promise<T>;
}
export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = status;
  }
}
