import type { Json } from './input.ts';
// 幂等回执：键、身份、操作与规范化正文散列共同定位。
// 成功响应在业务事务内保存；同键同正文重试返回原回执，同键异正文报 409。
import { createHash } from 'node:crypto';
import { conflict } from '../domain/errors.ts';
import type { Store } from '../store/db.ts';

function stable(value: Json): string {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key] ?? null)).join(',') + '}';
  }
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  return JSON.stringify(value);
}

export function bodyHash(body: Json): string {
  return createHash('sha256').update(stable(body)).digest('hex');
}

export interface ReceiptRow {
  status: number;
  response: string;
}

/** 在调用方的事务内执行；成功响应与业务写入同生共死。重放响应来自存储的 JSON，类型即当初写操作的响应。 */
export function withReceipt(
  store: Store,
  principal: string,
  operation: string,
  key: string,
  hashValue: string,
  createdAt: string,
  work: () => { status: number; response: object },
): { status: number; response: object; replayed: boolean } {
  const existing = store.get('SELECT body_hash, status, response FROM idempotency_receipts WHERE principal = ? AND operation = ? AND key = ?',
    principal, operation, key);
  if (existing !== undefined) {
    if (existing.body_hash !== hashValue) {
      throw conflict('idempotency_conflict', '这个幂等键曾被用于不同的请求内容，请更换新键。');
    }
    const stored: unknown = JSON.parse(String(existing.response));
    if (typeof stored !== 'object' || stored === null) throw new Error('幂等回执内容损坏。');
    return { status: Number(existing.status), response: stored, replayed: true };
  }
  const result = work();
  store.run('INSERT INTO idempotency_receipts (principal, operation, key, body_hash, status, response, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    principal, operation, key, hashValue, result.status, JSON.stringify(result.response), createdAt);
  return { ...result, replayed: false };
}
