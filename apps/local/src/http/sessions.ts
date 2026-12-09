// 本人本机会话：服务启动时打印一次性引导地址，浏览器确认后交换为持久会话。
// 令牌只存散列；写操作还需按会话签发的 X-CSRF-Token。
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Store } from '../store/db.ts';

const SESSION_DAYS = 30;

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function tokenEqual(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export interface OwnerSession {
  tokenHash: string;
  csrfToken: string;
}

/** 引导令牌只在内存中保存，重启服务必须重新引导——凭据不落入磁盘。 */
export class Sessions {
  private readonly store: Store;
  private bootstrapToken: string | null;
  private readonly clock: () => Date;

  constructor(store: Store, clock: () => Date) {
    this.store = store;
    this.clock = clock;
    this.bootstrapToken = newToken();
  }

  bootstrapUrl(port: number): string {
    return `http://127.0.0.1:${port}/#login=${this.bootstrapToken ?? ''}`;
  }

  /** 一次性引导。返回会话令牌与 CSRF 令牌。 */
  redeem(token: string): { sessionToken: string; csrfToken: string } | null {
    if (this.bootstrapToken === null || !tokenEqual(token, this.bootstrapToken)) return null;
    this.bootstrapToken = null;
    const sessionToken = newToken();
    const csrfToken = newToken();
    const expires = new Date(this.clock().getTime() + SESSION_DAYS * 86_400_000).toISOString();
    this.store.run('INSERT INTO owner_sessions (token_hash, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?)',
      hash(sessionToken), csrfToken, this.clock().toISOString(), expires);
    return { sessionToken, csrfToken };
  }

  lookup(token: string): OwnerSession | null {
    const row = this.store.get('SELECT csrf_token, expires_at FROM owner_sessions WHERE token_hash = ?', hash(token));
    if (row === undefined) return null;
    const expiresAt = row.expires_at;
    if (typeof expiresAt !== 'string' || expiresAt <= this.clock().toISOString()) return null;
    return { tokenHash: hash(token), csrfToken: String(row.csrf_token) };
  }
}
