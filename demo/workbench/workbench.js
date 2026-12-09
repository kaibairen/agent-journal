'use strict';

/* ============ 演示时钟 ============ */
const DEMO = '2026-12-08';
const boot = Date.now();
const CLOCK_START = 9 * 60 + 8;
function nowMin() { return CLOCK_START + Math.floor((Date.now() - boot) / 5000); }
function fmt(min) { min = ((min % 1440) + 1440) % 1440; return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function fmtLeft(m) { if (m < 1) return '即将开工'; if (m < 60) return m + ' 分钟后开工'; const h = Math.floor(m / 60); return h + ' 小时' + (m % 60 ? ' ' + (m % 60) + ' 分' : '') + '后开工'; }
function relTime(min) { const d = nowMin() - min; if (d < 1) return '刚刚'; if (d < 60) return d + ' 分钟前'; if (d < 60 * 24) return Math.floor(d / 60) + ' 小时前'; return fmt(min); }
function parseMin(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* ============ 种子数据 ============ */
function seed() {
  return {
    seq: 100, page: 'today', goalFilter: null, sel: null,
    goals: [
      { id: 'g1', name: '找工作', color: '#2d50b5' },
      { id: 'g2', name: '导出体验', color: '#3e7a4e' },
      { id: 'g3', name: '客户汇报', color: '#7a4e9e' },
      { id: 'g4', name: '日常', color: '#717a72' }
    ],
    tasks: [
      { id: 't1', title: '晨会同步本周计划', goal: 'g4', date: DEMO, time: '09:30', executor: 'me', status: 'done' },
      { id: 't2', title: '回复 HR 二面时间确认', goal: 'g1', date: DEMO, time: '11:00', executor: 'me', status: 'todo' },
      { id: 't3', title: '准备北辰科技二面（项目复盘 + 反问清单）', goal: 'g1', date: DEMO, time: '15:00', executor: 'me', status: 'todo' },
      { id: 't4', title: '整理 11 月报销单', goal: 'g4', date: DEMO, time: '', executor: 'me', status: 'todo' },
      {
        id: 't5', title: '修复 CSV 空表导出丢失列头', goal: 'g2', date: DEMO, executor: 'agent', status: 'open',
        acceptance: '空表导出保留列头；已有非空数据导出结果不变',
        run: {
          start: '09:00',
          stages: [
            { name: '准备环境', minutes: 5, note: '', log: [[0, '检出基线 commit 4f2a91c'], [2, '依赖安装完成'], [4, '工作区就绪']] },
            { name: '修改代码', minutes: 13, note: '', log: [[0, '开始改写 csv.ts 空表分支'], [5, '补 header.ts 兜底逻辑'], [9, '自查 diff：空表分支已覆盖'], [12, '准备运行测试']] },
            { name: '运行测试', minutes: 12, note: '', testTotal: 42, log: [[0, '启动 pytest tests/test_csv.py'], [4, '空表头快照测试通过'], [8, '非空回归快照无差异'], [11, '42 项全部通过']] },
            { name: '生成交付', minutes: 6, note: '', log: [[0, '整理变更说明'], [3, '逐条核对验收标准'], [5, '交付物已生成']] }
          ]
        },
        artifact: {
          summary: '变更 2 个文件（+48 −6）：src/export/csv.ts、src/export/header.ts',
          lines: ['✓ 空表导出现在保留完整列头，列顺序与原表一致', '✓ 非空数据导出快照测试全部通过，输出无变化', '✓ 42 项测试通过，0 失败', '⚠ 未验证：10 万行以上大文件的流式导出未实机跑过']
        }
      },
      {
        id: 't6', title: '汇总三家客户周报草稿', goal: 'g3', date: DEMO, executor: 'agent', status: 'open',
        acceptance: '按模板汇总本周客户进展，标注需要我确认的数字',
        run: {
          start: '07:30',
          stages: [
            { name: '准备环境', minutes: 4, note: '', log: [[0, '读取三份会议纪要']] },
            { name: '汇总整理', minutes: 10, note: '', log: [[0, '按模板整理差异表']] },
            { name: '核对数据', minutes: 4, note: '', log: [[0, '核对引用数据']] },
            { name: '生成交付', minutes: 4, note: '', log: [[0, '输出草稿']] }
          ]
        },
        artifact: {
          summary: '客户周报草稿 v1（基于 12/3、12/5、12/7 三份纪要）',
          lines: ['· 北辰科技：扩容意向确认，报价数字标黄待你核实', '· 例示科技：上周阻塞的权限问题已解，进度恢复正常', '· 华远：续费谈判进入第二轮，对方预期降幅 8%', '⚠ 三处数字来自纪要转述，发出前需要你逐一确认']
        }
      },
      {
        id: 't7', title: '抓取竞品本周更新并生成摘要', goal: 'g3', date: DEMO, executor: 'agent', status: 'open',
        acceptance: '覆盖 4 家竞品官网更新，输出 200 字内中文摘要',
        run: {
          start: '14:00',
          stages: [
            { name: '准备环境', minutes: 4, note: '', log: [[0, '检查抓取源可用性'], [3, '工作区就绪']] },
            { name: '抓取比对', minutes: 12, note: '', log: [[0, '开始抓取 4 家竞品更新'], [6, '比对上周快照'], [11, '整理差异']] },
            { name: '校验', minutes: 6, note: '', log: [[0, '校验摘要完整性']] },
            { name: '生成交付', minutes: 4, note: '', log: [[0, '输出摘要']] }
          ]
        },
        artifact: null
      },
      { id: 't8', title: '北辰科技二面', goal: 'g1', date: '2026-12-10', time: '14:00', executor: 'me', status: 'todo' },
      { id: 't9', title: '导出功能回归走查', goal: 'g2', date: '2026-12-09', time: '10:00', executor: 'me', status: 'todo' },
      { id: 't10', title: '给客户发周报', goal: 'g3', date: '2026-12-11', time: '17:00', executor: 'me', status: 'todo' },
      { id: 't11', title: '周复盘 + 下周计划', goal: 'g4', date: '2026-12-13', time: '', executor: 'me', status: 'todo' },
      { id: 't12', title: '整理面试题笔记', goal: 'g1', date: '2026-12-07', time: '', executor: 'me', status: 'done' },
      { id: 't13', title: '修复导出分页错位', goal: 'g2', date: '2026-12-04', time: '', executor: 'me', status: 'done' },
      { id: 't14', title: '更新简历项目经历', goal: 'g1', date: '2026-12-03', time: '', executor: 'me', status: 'done' }
    ],
    records: [
      { id: 'r1', date: '2026-12-05', goal: 'g1', text: '北辰科技一面通过，约了 12/10 下午二面' },
      { id: 'r2', date: '2026-12-07', goal: 'g3', text: '北辰科技（客户侧）确认扩容意向，报价待核实' },
      { id: 'r3', date: '2026-12-03', goal: 'g2', text: '导出分页错位问题复现，定位到分页参数丢失' }
    ]
  };
}

const KEY = 'fieldwork-demo-v4';
let S;
try { S = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch (e) { S = seed(); }
if (!S.tasks) S = seed();
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } }
const root = document.documentElement;
try { const th = localStorage.getItem('fieldwork-theme'); if (th) root.dataset.theme = th; } catch (e) { }

/* ============ 计算 ============ */
function goal(id) { return S.goals.find(g => g.id === id) || { name: '未归档', color: '#888' }; }
function task(id) { return S.tasks.find(t => t.id === id); }
function startMinute(t) { return (Date.parse(t.date) - Date.parse(DEMO)) / 60000 + parseMin(t.run.start); }
function agentPhase(t) {
  if (t.status === 'done') return { phase: 'done' };
  if (t.status === 'rejected') return { phase: 'rejected' };
  const start = startMinute(t);
  const total = t.run.stages.reduce((a, s) => a + s.minutes, 0);
  const end = start + total;
  const now = nowMin();
  if (now < start) return { phase: 'scheduled', start, minutesLeft: start - now };
  const elapsed = now - start;
  if (elapsed >= total) return { phase: 'delivered', end };
  let acc = 0, idx = 0, stagePct = 0;
  for (let i = 0; i < t.run.stages.length; i++) {
    const st = t.run.stages[i];
    if (elapsed < acc + st.minutes) { idx = i; stagePct = (elapsed - acc) / st.minutes; break; }
    acc += st.minutes;
  }
  return { phase: 'running', start, end, pct: elapsed / total, stageIndex: idx, stagePct, elapsed, total };
}
function isDelivered(t) { return t.executor === 'agent' && agentPhase(t).phase === 'delivered'; }
function isRunning(t) { return t.executor === 'agent' && agentPhase(t).phase === 'running'; }
function isScheduled(t) { return t.executor === 'agent' && agentPhase(t).phase === 'scheduled'; }
function logLinesFor(t) {
  const start = startMinute(t);
  const lines = [];
  let acc = 0;
  t.run.stages.forEach((st, si) => {
    (st.log || []).forEach(([off, text]) => lines.push({ t: start + acc + off, text, stage: si }));
    acc += st.minutes;
  });
  return lines;
}

/* ============ 渲染骨架 ============ */
const $ = s => document.querySelector(s);


function render() {
  renderNav(); renderToolbar(); renderContent(); renderDetail();
  $('#clock').textContent = '演示时间 ' + fmt(nowMin());
}

function renderRecords() {
  const recs = [...S.records].sort((a, b) => a.date < b.date ? 1 : -1);
  $('#content').innerHTML = `<section class="blk" style="max-width:640px"><header><h2>全部记录</h2></header>` +
    (recs.length ? recs.map(r => `<div class="note"><small>${r.date.slice(5).replace('-', '/')}</small><span class="glabel">${esc(goal(r.goal).name)}</span><span class="nt">${esc(r.text)}</span></div>`).join('') : '<div class="empty">还没有记录。</div>') + '</section>';
}

/* ============ 右栏详情面板 ============ */
function openSel(id) {
  S.sel = { id };
  save(); renderDetail();
  $('#detail').scrollTop = 0;
  $('#detail .x')?.focus({preventScroll:true});
  // 卡片选中态
  document.querySelectorAll('[data-row],.wcard').forEach(el => {
    el.classList.toggle('sel', (el.dataset.row || el.dataset.id) === id);
  });
}
function closeSel() {
  const id = S.sel?.id;
  S.sel = null; save(); renderDetail();
  document.querySelectorAll('.sel').forEach(el => el.classList.remove('sel'));
  if (id) document.querySelector(`[data-action="select"][data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
}

function renderDetail() {
  const panel = $('#detail');
  const app = document.querySelector('.app');
  if (!S.sel || !task(S.sel.id)) {
    panel.hidden = true;
    app.classList.remove('has-detail');
    return;
  }
  const t = task(S.sel.id);
  panel.hidden = false;
  app.classList.add('has-detail');
  panel.innerHTML = detailHtml(t);
}

function detailHtml(t) {
  const g = goal(t.goal);
  const head = `<div class="dwrap"><div class="dtop"><span class="dkick">${t.executor === 'agent' ? 'AGENT 委托' : '我的任务'} · ${esc(g.name)}</span><button class="x" aria-label="关闭详情" data-action="close-detail">×</button></div>
    <div class="dtitle">${esc(t.title)}</div>`;

  if (t.executor === 'agent') {
    const p = agentPhase(t);
    let badges = '';
    if (p.phase === 'scheduled') badges = '<span class="bdg">还没开工</span>';
    if (p.phase === 'running') badges = '<span class="bdg" style="color:var(--green)">正在做</span>';
    if (p.phase === 'delivered') badges = '<span class="bdg hot">等你过目</span>';
    if (p.phase === 'done') badges = '<span class="bdg">已完成</span>';
    if (p.phase === 'rejected') badges = '<span class="bdg">已退回</span>';

    let body = `<div class="dbadges">${badges}<span class="bdg">${t.date.slice(5).replace('-', '/')}</span>${p.phase === 'running' ? '<span class="pill-live" style="margin-left:auto">在工作</span>' : ''}</div>`;

    // 交付物 + 验收动作（最优先）
    if (['delivered','done','rejected'].includes(p.phase)) {
      const artifact = t.artifact || {summary:`${t.title} · 演示交付说明`, lines:[`约定：${t.acceptance}`, '这是模拟结果，未执行外部工作。']};
      body += `<div class="dsec">交付物</div><div class="artifact">${esc(artifact.summary)}\n\n${artifact.lines.map(esc).join('\n')}</div>`;
      if (p.phase === 'delivered') body += `<div class="dactions"><button class="btn acc" data-action="accept" data-id="${t.id}">验收通过</button><button class="btn warn" data-action="reject" data-id="${t.id}">退回</button></div>`;
    }

    // 执行状态 + 活动流：状态变更条目与 Agent 条目混排
    if (p.phase === 'running' || p.phase === 'delivered' || p.phase === 'done') {
      const feed = [];
      feed.push({ type: 'sys', t: startMinute(t), text: `到点开工，进入「${t.run.stages[0].name}」` });
      let acc = startMinute(t);
      t.run.stages.forEach((st, si) => {
        if (si > 0) feed.push({ type: 'sys', t: acc, text: `「${t.run.stages[si - 1].name}」完成，进入「${st.name}」` });
        (st.log || []).forEach(([off, text]) => feed.push({ type: 'ag', t: acc + off, text, stage: si }));
        acc += st.minutes;
      });
      if (p.phase !== 'running') feed.push({ type: 'sys', t: p.end || acc, text: '交付完成，等待验收' });
      const visible = feed.filter(f => f.t <= nowMin());
      const stageNow = p.phase === 'running' ? t.run.stages[p.stageIndex].name : null;
      body += `<div class="dsec">活动流${stageNow ? ' · 当前：' + esc(stageNow) : ''}</div><div class="feed">` +
        visible.map(f => f.type === 'sys'
          ? `<div class="fsys"><span class="fsic">⚡</span><span>${esc(f.text)}</span><time>${fmt(f.t)}</time></div>`
          : `<div class="fentry"><div class="fhead"><span class="agtag" style="width:16px;height:16px;font-size:8px">AG</span><span class="fname">Agent</span><time>${fmt(f.t)}</time></div><div class="fbody">${esc(f.text)}</div></div>`
        ).join('') + '</div>';
    }

    body += `<div class="dsec">委托信息</div><div class="kv"><span>开工时间</span><b>${t.run.start}</b></div>
      <div class="kv"><span>验收标准</span><b style="text-align:right;max-width:70%">${esc(t.acceptance)}</b></div>
      <div class="kv"><span>所属项目</span><b>${esc(g.name)}</b></div>`;
    if (p.phase === 'running') body += `<div class="kv"><span>已运行</span><b>${p.elapsed} 分钟 · 预计 ${fmt(p.end)} 交付</b></div>`;
    if (p.phase === 'scheduled') body += `<div class="kv"><span>距开工</span><b>${fmtLeft(p.minutesLeft)}</b></div>`;
    if (p.phase === 'delivered') body += `<div class="kv"><span>交付时间</span><b>${fmt(p.end)}</b></div>`;

    if (p.phase === 'scheduled') {
      body += `<div class="dsec">调整开工</div>
        <label class="dfield">开工时间<input type="time" id="d-start" value="${t.run.start}"></label>
        <div class="dactions"><button class="btn" data-action="save-start" data-id="${t.id}">保存时间</button></div>`;
    }
    return head + body + '</div>';
  }

  // 我的任务：编辑表单
  const done = t.status === 'done';
  return head + `<div class="dbadges"><span class="bdg">${done ? '已完成' : '待办'}</span><span class="bdg">${t.date.slice(5).replace('-', '/')}${t.time ? ' ' + t.time : ''}</span></div>
    <div class="dsec">编辑</div>
    <label class="dfield">标题<input id="d-title" value="${esc(t.title)}"></label>
    <label class="dfield">所属项目<select id="d-goal">${S.goals.map(x => `<option value="${x.id}" ${x.id === t.goal ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="dfield">日期<input type="date" id="d-date" value="${t.date}"></label>
    <label class="dfield">时间<input type="time" id="d-time" value="${t.time || ''}"></label>
    <div class="dactions">
      <button class="btn acc" data-action="save-detail" data-id="${t.id}">保存</button>
      ${done ? '' : `<button class="btn" data-action="postpone" data-id="${t.id}">延期一天</button><button class="btn" data-action="toggle" data-id="${t.id}">完成</button>`}
    </div></div>`;
}

/* ============ 创建表单（模态） ============ */
const dlg = () => document.getElementById('editor');
function openDialog(title, fieldsHtml, actionsHtml) {
  $('#dialog-title').textContent = title;
  $('#fields').innerHTML = fieldsHtml;
  $('#dialog-actions').innerHTML = actionsHtml;
  if (!dlg().open) dlg().showModal();
}
function closeDialog() { if (dlg().open) dlg().close(); }
function val(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
function goalOptions(selected) { return S.goals.map(g => `<option value="${g.id}" ${g.id === selected ? 'selected' : ''}>${esc(g.name)}</option>`).join(''); }

function openNewTask(presetDate, presetGoal) {
  openDialog('新增任务', `
    <label>要做什么<input id="f-title" placeholder="例如：准备二面 / 修复导出乱码"></label>
    <label>所属项目<select id="f-goal">${goalOptions(presetGoal || 'g4')}</select></label>
    <label>日期<input id="f-date" type="date" value="${presetDate || DEMO}"></label>
    <label>谁来做<select id="f-executor"><option value="me">我来做</option><option value="agent">交给 Agent，我验收</option></select></label>
    <div id="personal-fields"><label>计划时间（可不填）<input type="time" id="f-time"></label></div>
    <div id="agent-fields" hidden>
      <label>开工时间<input id="f-start" type="time" value="14:00"></label>
      <label>验收标准<textarea id="f-acceptance" rows="2" placeholder="什么样算做完？"></textarea></label>
      <div class="fineprint">到点自动开工，完成后你只需审阅成果。</div>
    </div>`,
    `<button type="button" class="btn" data-action="close">取消</button><button type="button" class="btn primary" data-action="save-new">保存</button>`);
  const owner = $('#f-executor');
  owner.value = S.owner === 'agent' ? 'agent' : 'me';
  const updateOwner = () => {
    const delegated = owner.value === 'agent';
    $('#agent-fields').hidden = !delegated;
    $('#personal-fields').hidden = delegated;
    $('[data-action="save-new"]').textContent = delegated ? '授权并排期' : '添加任务';
  };
  owner.onchange = updateOwner;
  updateOwner();
  setTimeout(() => { const el = document.getElementById('f-title'); if (el) el.focus(); }, 50);
}
function openRecord(presetGoal) {
  openDialog('记一笔', `
    <label>发生了什么<textarea id="f-text" rows="3" placeholder="例如：北辰科技二面通过，等 HR 谈薪"></textarea></label>
    <label>发生日期<input id="f-rdate" type="date" value="${S.page==='month' ? selectedDay || DEMO : DEMO}"></label>
    <label>所属项目<select id="f-rgoal">${goalOptions(presetGoal || 'g1')}</select></label>
    <div class="fineprint">记录是发生过的事，不是待办，不计入完成率。</div>`,
    `<button type="button" class="btn" data-action="close">取消</button><button type="button" class="btn primary" data-action="save-record">记下</button>`);
  setTimeout(() => { const el = document.getElementById('f-text'); if (el) el.focus(); }, 50);
}
function openNewGoal() {
  openDialog('新建项目', `<label>项目名称<input id="f-gname" placeholder="例如：学英语 / 装修"></label>`,
    `<button type="button" class="btn" data-action="close">取消</button><button type="button" class="btn primary" data-action="save-goal">创建</button>`);
  setTimeout(() => { const el = document.getElementById('f-gname'); if (el) el.focus(); }, 50);
}
/* ============ 通知 ============ */
let toastTimer;
function toast(msg) {
  const el = $('#notice');
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ''; }, 3200);
}

/* ============ 交互 ============ */
function navigate(page, project=null) {
  if (page !== 'week') weekFocus = null;
  S.page = page; S.goalFilter = project; S.sel = null;
  const suffix = [project, S.owner === 'all' ? null : S.owner].filter(Boolean).join('/');
  history.replaceState(null, '', '#' + page + (suffix ? '/'+suffix : ''));
  save(); render(); $('#main').scrollTop = 0;
}
function switchContext(k) {
  const period = Object.hasOwn(periods,S.page) ? S.page : 'today';
  if (k === 'records') navigate('records');
  else navigate(period,k === 'schedule' ? null : k);
}
$('#mobile-nav').onchange = e => {
  const k = e.target.value;
  if (k === 'add-project') { renderNav(); openNewGoal(); return; }
  switchContext(k);
};
document.addEventListener('click', e => {
  const navP = e.target.closest('[data-navpage]');
  if (navP) { switchContext(navP.dataset.navpage); return; }
  const navG = e.target.closest('[data-navgoal]');
  if (navG) { switchContext(navG.dataset.navgoal); return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action, id = el.dataset.id;

  const handlers = {
    'owner': () => { S.owner = el.dataset.value; navigate(S.page,S.goalFilter); },
    'period': () => navigate(el.dataset.value,S.goalFilter),
    'week-focus': () => {
      const date = el.dataset.date;
      weekFocus = date && date !== weekFocus ? date : null;
      closeSel(); renderContent();
      document.querySelector(`.week-date[data-date="${date || DEMO}"]`)?.focus({preventScroll:true});
    },
    'new': () => openNewTask(S.page === 'month' ? selectedDay : S.page === 'week' && weekFocus ? weekFocus : DEMO, S.goalFilter),
    'new-at': () => openNewTask(el.dataset.date,S.goalFilter),
    'new-in-goal': () => openNewTask(DEMO, id),
    'record': () => openRecord(S.goalFilter),
    'record-in-goal': () => openRecord(id),
    'goal-add': () => openNewGoal(),
    'select': () => {
      if (S.sel && S.sel.id === id) closeSel(); else openSel(id);
    },
    'close-detail': () => closeSel(),
    'day-open': () => { selectedDay = el.dataset.date; closeSel(); renderContent(); document.querySelector(`[data-action="day-open"][data-date="${selectedDay}"]`)?.focus({preventScroll:true}); },
    'close': () => closeDialog(),
    'reset': () => { localStorage.removeItem(KEY); location.reload(); },
    'toggle': () => {
      const t = task(id);
      if (!t || t.executor !== 'me') return;
      t.status = t.status === 'done' ? 'todo' : 'done';
      save(); render();
      if (t.status === 'done') toast(`「${t.title}」已完成`);
    },
    'postpone': () => {
      const t = task(id);
      if (t && t.executor === 'me' && t.status === 'todo') {
        t.date = new Date(Date.parse(t.date < DEMO ? DEMO : t.date) + 86400000).toISOString().slice(0,10);
        save(); render(); toast(`已改到 ${t.date}`);
      }
    },
    'save-detail': () => {
      const t = task(id);
      if (!t || t.executor !== 'me') return;
      t.title = val('d-title') || t.title;
      t.goal = val('d-goal');
      t.date = val('d-date') || t.date;
      t.time = val('d-time');
      save(); render(); toast('已保存');
    },
    'save-start': () => {
      const t = task(id);
      if (!t || !isScheduled(t)) return;
      const start = val('d-start');
      if (!start || startMinute({...t, run:{start}}) <= nowMin()) { toast('请选择尚未到达的开工时间'); return; }
      t.run.start = start;
      save(); render(); toast(`开工时间已改为 ${t.run.start}`);
    },
    'save-new': () => {
      const title = val('f-title');
      if (!title) { const field = $('#f-title'); field.setCustomValidity('先写下要做什么'); field.reportValidity(); field.oninput = () => field.setCustomValidity(''); return; }
      const executor = val('f-executor');
      const t = { id: 't' + (++S.seq), title, goal: val('f-goal'), date: val('f-date') || DEMO, time: executor==='me' ? val('f-time') : '', executor, status: 'todo' };
      if (executor === 'agent') {
        const criteria = $('#f-acceptance'), start = $('#f-start');
        if (!criteria.value.trim()) { criteria.setCustomValidity('先写下你会如何判断成果合格'); criteria.reportValidity(); criteria.oninput = () => criteria.setCustomValidity(''); return; }
        if (!start.value || startMinute({...t, run:{start:start.value}}) <= nowMin()) {
          start.setCustomValidity('开工日期和时间必须晚于当前演示时间'); start.reportValidity(); start.setCustomValidity(''); return;
        }
        t.status = 'open';
        t.acceptance = val('f-acceptance');
        t.run = {
          start: val('f-start') || '14:00',
          stages: [
            { name: '准备环境', minutes: 4, note: '', log: [[0, '读取任务说明与验收标准'], [3, '工作区就绪']] },
            { name: '执行', minutes: 10, note: '', log: [[0, '开始处理任务主体'], [5, '主体处理过半'], [9, '主体完成，准备自查']] },
            { name: '校验', minutes: 4, note: '', log: [[0, '逐项对照验收标准'], [3, '自查通过']] },
            { name: '生成交付', minutes: 3, note: '', log: [[0, '整理交付说明'], [2, '交付物已生成']] }
          ]
        };
        t.artifact = null;
      }
      S.tasks.push(t); save(); closeDialog(); render();
      toast(executor === 'agent' ? `已排期：${t.run.start} 自动开工` : '已加入你的清单');
    },
    'save-record': () => {
      const text = val('f-text');
      if (!text) { toast('先写下发生了什么'); return; }
      const date = val('f-rdate') || DEMO;
      const g = val('f-rgoal');
      S.records.push({ id: 'r' + (++S.seq), date, goal: g, text });
      save(); closeDialog(); render();
      toast(`已记入 ${date.slice(5).replace('-', '/')} · ${goal(g).name}`);
    },
    'save-goal': () => {
      const name = val('f-gname');
      if (!name) { toast('先起个名字'); return; }
      const colors = ['#2d50b5', '#3e7a4e', '#7a4e9e', '#b0713a', '#a04e5e'];
      S.goals.push({ id: 'g' + (++S.seq), name, color: colors[S.goals.length % colors.length] });
      save(); closeDialog(); render();
      toast(`项目「${name}」已创建`);
    },
    'accept': () => {
      const t = task(id);
      if (t && isDelivered(t)) {
        t.status = 'done';
        S.records.push({ id: 'r' + (++S.seq), date: DEMO, goal: t.goal, text: `验收通过：${t.title}` });
        save(); closeSel(); render();
        toast(`已验收，「${t.title}」计为完成 · 同时写入一条记录`);
      }
    },
    'reject': () => {
      const t = task(id);
      if (t && isDelivered(t)) {
        t.status = 'rejected';
        save(); closeSel(); render();
        toast('已退回，未计为完成。');
      }
    }
  };
  if (handlers[action]) { e.preventDefault(); e.stopPropagation(); handlers[action](); }
}, true);

document.addEventListener('click', e => { if (e.target.tagName === 'DIALOG') closeDialog(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !dlg().open && S.sel) closeSel(); });

/* ============ 时钟 ============ */
let lastMin = -1, lastDeliveredCount = -1;
function tick() {
  const nm = nowMin();
  if (nm !== lastMin) {
    lastMin = nm;
    $('#clock').textContent = '演示时间 ' + fmt(nm);
    if (!dlg().open) {
      const focused = document.activeElement;
      if (Object.hasOwn(periods,S.page)) {
        const restore = $('#content').contains(focused) ? focused.closest('button,summary') : null;
        renderContent();
        if (restore) {
          const next = [...$('#content').querySelectorAll('button,summary')].find(b => b.tagName === restore.tagName &&
            b.dataset.action === restore.dataset.action && b.dataset.id === restore.dataset.id && b.dataset.value === restore.dataset.value && b.dataset.date === restore.dataset.date);
          next?.focus({preventScroll:true});
        }
      }
      const selected = S.sel && task(S.sel.id);
      if (selected?.executor === 'agent' && (!$('#detail input') || !isScheduled(selected))) {
        const action = $('#detail').contains(focused) ? focused.dataset.action : null;
        renderDetail();
        if (action) $('#detail').querySelector(`[data-action="${action}"]`)?.focus({preventScroll:true});
      }
    }
    const delivered = S.tasks.filter(isDelivered).length;
    if (lastDeliveredCount >= 0 && delivered > lastDeliveredCount) {
      const t = S.tasks.filter(isDelivered).pop();
      toast(`Agent 已交付「${t.title}」，等你验收`);
    }
    lastDeliveredCount = delivered;
  }
}

document.getElementById('form').addEventListener('submit', e => e.preventDefault());
function readRoute() {
  const [page,...parts] = location.hash.slice(1).split('/');
  S.owner = page === 'mine' ? 'me' : page === 'agents' ? 'agent' : parts.find(k=>Object.hasOwn(owners,k)) || 'all';
  S.goalFilter = S.goals.find(g=>[page,...parts].includes(g.id))?.id || null;
  S.page = Object.hasOwn(periods,page) || page === 'records' ? page : 'today';
  S.sel = page.startsWith('sel=') && task(page.slice(4)) ? {id:page.slice(4)} : null;
  render();
}
window.addEventListener('hashchange',readRoute);
readRoute();
lastDeliveredCount = S.tasks.filter(isDelivered).length;
setInterval(tick, 1000);
