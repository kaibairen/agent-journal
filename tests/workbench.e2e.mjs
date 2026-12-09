// 工作台端到端回归：自启动静态服务与无头浏览器，无需手工准备。
// 用法：node tests/workbench.e2e.mjs（需要本机装有 Chrome，可用 CHROME_BIN 覆盖路径）
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SERVER_PORT = 8123, DEBUG_PORT = 9237;
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shotsDir = path.join(root, 'tmp', 'screenshots');
mkdirSync(shotsDir, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return r; } catch {}
    await sleep(250);
  }
  throw new Error('等待超时: ' + url);
}

const server = spawn('python3', ['-m', 'http.server', String(SERVER_PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
const chrome = spawn(CHROME, ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
  '--disable-extensions', '--disable-breakpad', `--user-data-dir=${path.join(root, 'tmp', 'browser-profiles', 'workbench-e2e')}`,
  `--remote-debugging-port=${DEBUG_PORT}`, '--window-size=1440,960', 'about:blank'], { stdio: 'ignore' });

try {
  await waitFor(`http://127.0.0.1:${SERVER_PORT}/demo/workbench/`);
  await waitFor(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(resolve => ws.onopen = resolve);
  let seq = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const cmd = (method, params = {}) => new Promise(resolve => {
    pending.set(++seq, resolve);
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  async function js(expr) {
    const { result } = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception.description);
    return result.result.value;
  }
  async function shot(name) {
    const { result } = await cmd('Page.captureScreenshot');
    writeFileSync(path.join(shotsDir, name), Buffer.from(result.data, 'base64'));
  }
  const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const owner = k => click(`[data-action=owner][data-value=${k}]`);
  const period = k => click(`[data-action=period][data-value=${k}]`);

  await cmd('Page.navigate', { url: `http://127.0.0.1:${SERVER_PORT}/demo/workbench/#today` });
  for (let i = 0; i < 50 && !await js('!!document.querySelector(".taskline")'); i++) await sleep(100);
  await js('S=seed(); readRoute()');

  // 当前：混合时间线覆盖当日全部任务
  assert(await js("scopeTasks().length===S.tasks.filter(t=>t.date===DEMO).length && [...document.querySelectorAll('[data-row]')].map(el=>el.dataset.row).join()===scopeTasks().map(t=>t.id).join()"));
  await shot('schedule-current.png');

  // 本周：七天概览 + 整周明细，单日聚焦与空白日新建
  await period('week');
  assert(await js("document.querySelectorAll('.week-date').length===7 && document.querySelectorAll('.week-entry [data-row]').length===scopeTasks().length"));
  await shot('week-overview-desktop.png');
  await click('.week-date[data-date="2026-12-12"]');
  assert(await js("!document.querySelector('.week-entry [data-row]') && document.querySelector('.week-entry .empty')!==null"));
  await click('[data-action=new]');
  assert.equal(await js("$('#f-date').value"), '2026-12-12');
  await click('[data-action=close]');
  await click('.week-list-head button');
  assert(await js("document.querySelectorAll('.week-entry').length>1"));

  // 同一项个人待办从今天移到明天；完成和恢复不产生验收手记。
  await period('today');
  await owner('me');
  await click('[data-navgoal=g3]');
  const beforeNotes = await js('S.records.length');
  await click('[data-action=new]');
  assert(await js("$('#f-executor').value==='me' && $('#f-date').value===DEMO && $('#f-goal').value==='g3' && $('#agent-fields').hidden"));
  await js("$('#f-title').value='打电话核实报价'; $('#f-time').value='10:00'");
  await click('[data-action=save-new]');
  const personalId = await js("S.tasks.find(t=>t.title==='打电话核实报价').id");
  const row = `[data-row="${personalId}"]`;
  await click(`${row} .tasklink`);
  await click('[data-action=postpone]');
  assert.equal(await js(`document.querySelector(${JSON.stringify(row)})===null`), true);
  await period('week');
  await click('.week-date[data-date="2026-12-09"]');
  assert.equal(await js(`document.querySelectorAll(${JSON.stringify(row)}).length`), 1);
  await click(`${row} .tick`);
  assert.equal(await js(`document.querySelector(${JSON.stringify(row + ' .tick')}).getAttribute('aria-label')`), '恢复：打电话核实报价');
  await period('month');
  await click('[data-action=day-open][data-date="2026-12-09"]');
  await click(`${row} .tick`);
  assert.equal(await js(`document.querySelector(${JSON.stringify(row + ' .tick')}).getAttribute('aria-label')`), '完成：打电话核实报价');
  assert.equal(await js('S.records.length'), beforeNotes);
  await click('[data-navpage=schedule]');
  await period('week');

  // 执行者 + 项目筛选跨视图保留；月历选中日期新建委托
  await owner('agent');
  assert(await js("!!document.querySelector('[data-row=t6]') && !document.querySelector('[data-row=t2]')"));
  await click('[data-navgoal=g3]');
  await period('month');
  assert(await js("S.owner==='agent' && S.goalFilter==='g3' && document.querySelectorAll('.cell').length===31 && !document.querySelector('[data-row=t5]')"));
  await click('[data-action=day-open][data-date="2026-12-10"]');
  await click('[data-action=new]');
  assert(await js("$('#f-executor').value==='agent' && $('#f-date').value==='2026-12-10' && $('#f-goal').value==='g3'"));
  await js("$('#f-title').value='校验日程'; $('#f-acceptance').value='包含摘要'");
  await click('[data-action=save-new]');
  assert(await js("!!document.querySelector('[data-row='+S.tasks.at(-1).id+']') && isScheduled(S.tasks.at(-1))"));

  // 验收链路：通过写入记录，不能勾选智能体任务
  await click('[data-action=day-open][data-date="2026-12-08"]');
  await click('[data-row=t6] .tasklink');
  await click('[data-action=accept]');
  assert(await js("task('t6').status==='done' && S.records.at(-1).goal==='g3' && !document.querySelector('[data-row=t6] .tick')"));

  // 移动端：三个时间视图均无横向溢出
  await js("S=seed(); S.owner='all'; navigate('today'); $('#notice').textContent=''");
  await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  for (const p of ['today', 'week', 'month']) {
    await period(p);
    assert(await js("document.documentElement.scrollWidth<=390 && $('#main').scrollWidth<=$('#main').clientWidth"));
  }
  await shot('schedule-month-mobile.png');
  ws.close();
  console.log('PASS: 当前时间线、个人创建/延期/完成/恢复、周概览与单日聚焦、筛选跨视图保留、按日期新建委托、验收链路、移动端边界');
} finally {
  chrome.kill();
  server.kill();
}
