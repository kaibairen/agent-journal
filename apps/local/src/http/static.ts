// 静态资源：TypeScript 源码用 Node 内置的类型剥离实时转为 JS。
// 仅服务仓库内的 web 目录与共享包，路径必须留在白名单内。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function send404(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
}

function sendFile(res: ServerResponse, file: string): void {
  const ext = path.extname(file);
  const type = TYPES[ext] ?? 'application/octet-stream';
  let content: string | Buffer = readFileSync(file);
  if (ext === '.ts') content = stripTypeScriptTypes(content.toString('utf8'), { mode: 'strip' });
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(content);
}

export function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string, webDir: string): Promise<void> {
  const repoRoot = path.resolve(webDir, '..', '..');
  const sharedDir = path.join(repoRoot, 'packages', 'shared', 'src');
  let base = webDir;
  let rel = pathname;
  if (pathname === '/' || pathname === '') rel = '/index.html';
  if (rel.startsWith('/shared/')) {
    base = sharedDir;
    rel = rel.slice('/shared'.length);
  }
  const file = path.resolve(base, '.' + rel);
  const inWeb = file.startsWith(path.resolve(webDir) + path.sep);
  const inShared = file.startsWith(sharedDir + path.sep);
  const isIndex = file === path.resolve(webDir, 'index.html');
  if ((!inWeb && !inShared && !isIndex) || !existsSync(file) || !statSync(file).isFile()) {
    send404(res);
    return Promise.resolve();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return Promise.resolve();
  }
  sendFile(res, file);
  return Promise.resolve();
}
