// 集成测试助手：临时数据目录起真实服务，用 fetch 走完整个 HTTP 契约。
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../apps/local/src/main.ts';

export interface Harness {
  port: number;
  dataDir: string;
  cookie: string;
  csrf: string;
  close: () => Promise<void>;
}

export interface Started {
  port: number;
  dataDir: string;
  bootstrapToken: string;
  close: () => Promise<void>;
}

export async function startInstance(dataDir?: string): Promise<Started> {
  const dir = dataDir ?? mkdtempSync(path.join(os.tmpdir(), 'journal-test-'));
  const started = await startServer({ dataDir: dir, port: 0 });
  return {
    port: started.port,
    dataDir: dir,
    bootstrapToken: started.sessions.bootstrapUrl(started.port).split('#login=')[1] ?? '',
    close: () => new Promise<void>((resolve, reject) => {
      // fetch 的 keep-alive 连接会阻止 server.close 回调，必须主动断开空闲连接。
      started.server.close(error => error ? reject(error) : resolve());
      started.server.closeAllConnections();
    }),
  };
}

/** 从启动输出拿不到令牌时，直接重新起实例读取控制台不可行——测试用一次性令牌兑换。 */
export async function login(port: number, token: string): Promise<{ cookie: string; csrf: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/v1/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  const body: unknown = await res.json();
  const csrf = (body as { csrf_token: string }).csrf_token;
  return { cookie, csrf };
}

export interface Api {
  get: (path: string) => Promise<{ status: number; body: any }>;
  post: (path: string, key: string, body: object) => Promise<{ status: number; body: any }>;
  patch: (path: string, key: string, body: object) => Promise<{ status: number; body: any }>;
}

export function api(port: number, cookie: string, csrf: string): Api {
  const call = async (method: string, path: string, key: string | null, body: object | null) => {
    const headers: Record<string, string> = { cookie };
    if (body !== null) headers['content-type'] = 'application/json';
    if (key !== null) headers['idempotency-key'] = key;
    if (method !== 'GET') headers['x-csrf-token'] = csrf;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers,
      body: body === null ? null : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return {
    get: path => call('GET', path, null, null),
    post: (path, key, body) => call('POST', path, key, body),
    patch: (path, key, body) => call('PATCH', path, key, body),
  };
}
