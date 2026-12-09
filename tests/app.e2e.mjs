// M0 Web 客户端端到端验证（临时脚本）：真实服务 + 真实 Chrome CDP。
// 用法：node tmp/web-m0-verify.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = 8499;
const debugPort = 9249;
const dataDir = path.join(root, 'tmp', 'webtest-data');
const shotDir = path.join(root, 'tmp');
const chromeBin = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
mkdirSync(shotDir, { recursive: true });
rmSync(dataDir, { recursive: true, force: true });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const shiftDate = (date, days) => {
  const instant = new Date(`${date}T12:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
};

const server = spawn(process.execPath, ['apps/local/src/main.ts', '--data-dir', dataDir, '--port', String(port)], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOutput = '';
let bootstrapUrl = '';
server.stdout.on('data', chunk => {
  serverOutput += String(chunk);
  const match = serverOutput.match(/http:\/\/127\.0\.0\.1:\d+\/#login=[^\s]+/);
  if (match) bootstrapUrl = match[0];
});
server.stderr.on('data', chunk => { serverOutput += String(chunk); });
const chrome = spawn(chromeBin, [
  '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--disable-extensions',
  `--user-data-dir=${path.join(root, 'tmp', 'browser-profiles', 'web-m0-verify')}`,
  `--remote-debugging-port=${debugPort}`, '--window-size=1440,960', 'about:blank',
], { stdio: 'ignore' });

async function waitFor(check, label, tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch {
      // 页面导航或服务启动期间会短暂不可用，继续轮询。
    }
    await sleep(250);
  }
  throw new Error(`等待超时：${label}\n服务输出：\n${serverOutput}`);
}

let ws;
let seq = 0;
const pending = new Map();
const cmd = (method, params = {}) => new Promise(resolve => {
  pending.set(++seq, resolve);
  ws.send(JSON.stringify({ id: seq, method, params }));
});
async function js(expression) {
  const response = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (response.result.exceptionDetails) {
    throw new Error(response.result.exceptionDetails.exception?.description || response.result.exceptionDetails.text);
  }
  return response.result.result.value;
}
async function waitJs(expression, label) {
  await waitFor(async () => await js(expression), label);
}
async function click(selector) {
  await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
}
async function shot(name) {
  const response = await cmd('Page.captureScreenshot');
  writeFileSync(path.join(shotDir, name), Buffer.from(response.result.data, 'base64'));
}
function rowLookupExpression(title) {
  return `[...document.querySelectorAll('[data-row]')].find(row => row.textContent.includes(${JSON.stringify(title)}))?.dataset.row`;
}

try {
  await waitFor(() => bootstrapUrl, '服务打印引导地址');
  const home = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(home.status, 200);
  assert((await home.text()).includes('type="module" src="main.ts"'));
  const mainTs = await fetch(`http://127.0.0.1:${port}/main.ts`);
  assert.equal(mainTs.status, 200);
  assert.match(mainTs.headers.get('content-type') || '', /text\/javascript/);
  const stripped = await mainTs.text();
  assert(!stripped.includes('interface Shell') && !stripped.includes(': HTMLElement'), 'main.ts 仍含类型标注');
  const sharedTs = await fetch(`http://127.0.0.1:${port}/shared/dates.ts`);
  assert.equal(sharedTs.status, 200);
  assert.match(sharedTs.headers.get('content-type') || '', /text\/javascript/);

  await waitFor(async () => await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(response => response.ok).catch(() => false), 'Chrome CDP');
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const page = targets.find(target => target.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(resolve => { ws.onopen = resolve; });
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  await cmd('Page.enable');
  await cmd('Runtime.enable');
  await cmd('Page.navigate', { url: bootstrapUrl });
  await waitJs(`!document.getElementById('app').hidden && location.hash===''`, '登录兑换并移除 hash');

  // 新建项目并把它作为跨视图筛选条件。
  await click('[data-action=goal-add]');
  await js(`document.querySelector('#f-gname').value='验证项目'`);
  await click('[data-action=save-goal]');
  await waitJs(`[...document.querySelectorAll('[data-navgoal]')].some(el=>el.textContent==='验证项目')`, '项目出现在侧栏');
  await js(`[...document.querySelectorAll('[data-navgoal]')].find(el=>el.textContent==='验证项目').click()`);
  await waitJs(`document.querySelector('.eyebrow')?.textContent.includes('验证项目')`, '项目筛选生效');

  // 新建个人任务，详情编辑标题，再完成；任务应进入本周视图。
  await click('[data-action=new]');
  const date = today();
  await js(`
    document.querySelector('#f-title').value='打电话核实报价';
    document.querySelector('#f-date').value=${JSON.stringify(date)};
    document.querySelector('#f-time').value='10:00';
  `);
  await click('[data-action=save-new]');
  await waitJs(`!!${rowLookupExpression('打电话核实报价')}`, '个人任务出现在当前视图');
  const personalId = await js(rowLookupExpression('打电话核实报价'));
  const personalRow = `[data-row="${personalId}"]`;
  await click(`${personalRow} .tasklink`);
  await waitJs(`!!document.querySelector('#d-title')`, '个人任务详情打开');
  await js(`document.querySelector('#d-title').value='打电话核实报价（已编辑）'`);
  await click('[data-action=save-detail]');
  await waitJs(`!!${rowLookupExpression('打电话核实报价（已编辑）')}`, '详情保存后标题更新');

  // 在详情仍打开时从同一会话外部推进 revision；界面里的旧修订写入必须收到 409 并自动刷新。
  const externalPatch = await js(`(async()=>{
    const session=await fetch('/v1/session',{credentials:'same-origin'}).then(r=>r.json());
    const current=await fetch('/v1/tasks/${personalId}',{credentials:'same-origin'}).then(r=>r.json());
    const response=await fetch('/v1/tasks/${personalId}',{
      method:'PATCH',credentials:'same-origin',
      headers:{'content-type':'application/json','x-csrf-token':session.csrf_token,'idempotency-key':crypto.randomUUID()},
      body:JSON.stringify({expected_revision:current.revision,local_time:'10:30'})
    });
    return response.status;
  })()`);
  assert.equal(externalPatch, 200);
  await js(`document.querySelector('#d-title').value='不会成功的标题'`);
  await click('[data-action=save-detail]');
  await waitJs(`document.getElementById('notice').textContent.includes('数据已在别处修改，已刷新')`, '版本冲突刷新提示');
  assert(await js(`!!${rowLookupExpression('打电话核实报价（已编辑）')}`), '冲突后保留服务端标题');
  assert.equal(await js(`!!${rowLookupExpression('不会成功的标题')}`), false, '旧修订标题被错误写入');
  await click(`${personalRow} .tick`);
  await waitJs(`document.querySelector(${JSON.stringify(`${personalRow} .tick`)})?.getAttribute('aria-label')?.startsWith('恢复：')`, '个人任务完成且可恢复');
  await click(`${personalRow} .tick`);
  await waitJs(`document.querySelector(${JSON.stringify(`${personalRow} .tick`)})?.getAttribute('aria-label')?.startsWith('完成：')`, '个人任务可重新打开');
  await click(`${personalRow} .tick`);
  await waitJs(`document.querySelector(${JSON.stringify(`${personalRow} .tick`)})?.getAttribute('aria-label')?.startsWith('恢复：')`, '个人任务可再次完成');

  await click('[data-action=period][data-value=week]');
  await waitJs(`document.querySelectorAll('.week-date').length===7 && !!${rowLookupExpression('打电话核实报价（已编辑）')}`, '本周七天与完成任务');
  assert.equal(await js(`document.querySelectorAll('.week-date').length`), 7);
  await shot('web-m0-week.png');

  // 月视图按天显示任务；补记手记者在同一天展示。
  await click('[data-action=period][data-value=month]');
  await waitJs(`document.querySelectorAll('.calendar .cell').length>=28 && !!${rowLookupExpression('打电话核实报价（已编辑）')}`, '月历与当天任务');
  await click('[data-action=record]');
  await js(`document.querySelector('#f-text').value='客户确认运费另计'`);
  await click('[data-action=save-record]');
  await waitJs(`[...document.querySelectorAll('.note')].some(el=>el.textContent.includes('客户确认运费另计'))`, '手记按日期展示');
  await shot('web-m0-month.png');

  // 待安排和智能体只读排期。
  await click('[data-action=period][data-value=current]');
  await waitJs(`!!document.querySelector('[data-action=new-unscheduled]')`, '当前视图待安排区');
  await click('[data-action=new-unscheduled]');
  await js(`document.querySelector('#f-title').value='先记下还没排期'`);
  await click('[data-action=save-new]');
  await waitJs(`[...document.querySelectorAll('.backlog [data-row]')].some(el=>el.textContent.includes('先记下还没排期'))`, '待安排区');
  await click('[data-action=new]');
  await js(`
    document.querySelector('#f-title').value='整理三份报价表';
    document.querySelector('#f-date').value=${JSON.stringify(date)};
    const executor=document.querySelector('#f-executor');
    executor.value='agent';
    executor.dispatchEvent(new Event('change'));
  `);
  await click('[data-action=save-new]');
  await waitJs(`!!${rowLookupExpression('整理三份报价表')}`, '智能体任务出现在时间线');
  const agentId = await js(rowLookupExpression('整理三份报价表'));
  const agentRow = `[data-row="${agentId}"]`;
  assert(await js(`!!document.querySelector(${JSON.stringify(`${agentRow} .agtag`)})`), '智能体任务有 AG 字标');
  assert.equal(await js(`!!document.querySelector(${JSON.stringify(`${agentRow} .tick`)})`), false, '智能体任务不能勾选');

  // 过期任务保留原计划日进入遗留区；详情里的延期是显式写操作。
  const yesterday = shiftDate(date, -1);
  await click('[data-action=new]');
  await js(`
    document.querySelector('#f-title').value='昨天未办完的事';
    document.querySelector('#f-date').value=${JSON.stringify(yesterday)};
  `);
  await click('[data-action=save-new]');
  await waitJs(`[...document.querySelectorAll('.attention [data-row]')].some(el=>el.textContent.includes('昨天未办完的事'))`, '遗留区显示过期任务');
  await shot('web-m0-legacy.png');
  const legacyId = await js(rowLookupExpression('昨天未办完的事'));
  await click(`[data-row="${legacyId}"] .tasklink`);
  await waitJs(`!!document.querySelector('#d-title')`, '遗留任务详情打开');
  await click(`[data-action=postpone][data-id="${legacyId}"]`);
  await waitJs(`!document.querySelector('[data-action=postpone][data-id="${legacyId}"]') || !document.querySelector('.attention [data-row="${legacyId}"]')`, '延期后离开遗留区');
  await shot('web-m0-current.png');

  // manual 周回顾：统计可见，可手写定稿并重新打开验证。
  await click('[data-action=review][data-period=week]');
  await waitJs(`document.querySelectorAll('.review-stats strong').length===3`, '回顾统计');
  await js(`document.querySelector('#f-final-text').value='本周已完成电话确认，下周继续跟进。'`);
  await click('[data-action=save-review]');
  await waitJs(`!document.getElementById('editor').open`, '回顾定稿保存');
  await click('[data-action=review][data-period=week]');
  await waitJs(`document.querySelector('#f-final-text')?.value.includes('下周继续跟进')`, '回顾定稿可找回');

  // 390px 移动端三个时间视图都不横向溢出。
  await js(`document.getElementById('editor').close()`);
  await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert(await js(`[...document.querySelectorAll('#mobile-goal option')].some(el=>el.value==='add-project')`), '移动端缺少新建项目入口');
  for (const view of ['current', 'week', 'month']) {
    await click(`[data-action=period][data-value=${view}]`);
    await waitJs(`document.querySelector('[data-action=period][data-value=${view}]')?.getAttribute('aria-current')==='page'`, `移动端 ${view} 渲染`);
    assert(await js(`document.documentElement.scrollWidth<=390 && document.getElementById('main').scrollWidth<=document.getElementById('main').clientWidth`), `${view} 横向溢出`);
  }
  await shot('web-m0-mobile.png');
  console.log('PASS: 登录、静态 TS、项目筛选、个人编辑/完成/重开、409 刷新、周/月视图、手记、待安排、智能体只读、遗留延期、manual 回顾、移动端');
} finally {
  if (ws) ws.close();
  chrome.kill();
  server.kill();
}
