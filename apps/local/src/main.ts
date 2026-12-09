// 日程手记本机服务入口。
// 用法：node apps/local/src/main.ts [--data-dir DIR] [--port N]
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store/db.ts';
import { Journal } from './app/journal.ts';
import { Sessions } from './http/sessions.ts';
import { createAppServer } from './http/server.ts';

interface CliArgs {
  dataDir: string;
  port: number;
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    dataDir: process.env.JOURNAL_DATA_DIR ?? path.join(os.homedir(), 'Library', 'Application Support', 'agent-journal'),
    port: Number(process.env.JOURNAL_PORT ?? 0) || 0,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1] !== undefined) {
      args.dataDir = argv[i + 1] ?? args.dataDir;
      i++;
    } else if (argv[i] === '--port' && argv[i + 1] !== undefined) {
      args.port = Number(argv[i + 1]);
      i++;
    }
  }
  return args;
}

export async function startServer(args: CliArgs, clock: () => Date = () => new Date()) {
  const { store, appliedMigrations } = await openStore(args.dataDir, clock);
  const journal = new Journal(store, clock);
  const sessions = new Sessions(store, clock);
  const webDir = fileURLToPath(new URL('../../web/', import.meta.url));
  const server = createAppServer({ journal, sessions, clock, webDir });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(args.port, '127.0.0.1', () => { resolve(); });
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : args.port;
  return { server, journal, sessions, port, store, appliedMigrations };
}

const invokedDirectly = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invokedDirectly) {
  const args = parseArgs(process.argv.slice(2));
  void startServer(args).then(({ sessions, port, appliedMigrations }) => {
    if (appliedMigrations.length > 0) console.info(`已应用迁移：${appliedMigrations.join(', ')}`);
    console.info(`日程手记本地服务已启动（数据目录：${args.dataDir}）`);
    console.info(`在浏览器打开：${sessions.bootstrapUrl(port)}`);
  }).catch((error: unknown) => {
    console.error('启动失败：', error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
