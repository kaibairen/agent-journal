'use strict';

const navigation = [
  ['手记', [['schedule', '全部日程'], ['records', '记录']]]
];
const symbols = {
  schedule: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5m10-5v5M3 11h18"/>',
  mine: '<circle cx="12" cy="8" r="3.4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  agents: '<rect x="3" y="7" width="18" height="13" rx="4"/><path d="M12 3v4M8 12v2m8-2v2"/>',
  week: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5m10-5v5M3 11h18"/>',
  month: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 10h18m-12 0v11m6-11v11"/>',
  records: '<path d="M6 3h12a1 1 0 0 1 1 1v17H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2 0v18m3-12h5m-5 4h4"/>'
};
function icon(key) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${symbols[key]}</svg>`;
}
function renderNav() {
  const current = S.page === 'records' ? 'records' : S.goalFilter || 'schedule';
  $('#nav').innerHTML = navigation.map(([group, items]) => `<div class="navsect">${group}</div>` +
    items.map(([key, name]) => `<button class="navitem ${key === current ? 'on' : ''}" aria-current="${key === current ? 'page' : 'false'}" data-navpage="${key}">${icon(key)}${name}</button>`).join('')).join('');
  $('#goalnav').innerHTML = S.goals.map(g => `<button class="navitem ${current === g.id ? 'on' : ''}" data-navgoal="${g.id}" aria-current="${current === g.id ? 'page' : 'false'}"><span class="project-dot" style="--mark:${g.color}"></span>${esc(g.name)}</button>`).join('');
  $('#mobile-nav').innerHTML = [...navigation, ['项目', [...S.goals.map(g => [g.id, g.name]), ['add-project', '＋ 新建项目']]]].map(([group, items]) =>
    `<optgroup label="${group}">${items.map(([k, v]) => `<option value="${k}" ${current === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</optgroup>`).join('');
}
const periods = {today:'当前', week:'本周', month:'本月'};
const owners = {all:'全部', me:'我', agent:'智能体'};
let selectedDay;
let weekFocus = null;
function plusDays(date,n) { return new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10); }
function weekday(date) { return '周'+'日一二三四五六'[new Date(date).getUTCDay()]; }
function range() {
  if (S.page === 'week') {
    const start = plusDays(DEMO,-((new Date(DEMO).getUTCDay()+6)%7));
    return [start,plusDays(start,6)];
  }
  if (S.page === 'month') {
    const end = new Date(DEMO); end.setUTCMonth(end.getUTCMonth()+1,0);
    return [DEMO.slice(0,7)+'-01',end.toISOString().slice(0,10)];
  }
  return [DEMO,DEMO];
}
function scopeTasks() {
  const [start,end] = range();
  return S.tasks.filter(t => t.date >= start && t.date <= end && (!S.goalFilter || t.goal === S.goalFilter) && (S.owner === 'all' || S.owner === t.executor))
    .sort((a,b) => (a.date+hour(a)).localeCompare(b.date+hour(b)));
}
function hour(t) { return t.executor === 'agent' ? t.run.start : t.time || '未定时'; }
function renderToolbar() {
  const records = S.page === 'records', [start,end] = range();
  const title = records ? '记录' : S.page === 'today' ? `${+DEMO.slice(5,7)}月${+DEMO.slice(8)}日` :
    S.page === 'week' ? `${start.slice(5).replace('-','/')} — ${end.slice(5).replace('-','/')}` : `${DEMO.slice(0,4)} 年 ${+DEMO.slice(5,7)} 月`;
  $('#toolbar').innerHTML = `<div><span class="eyebrow">${records ? '日程手记' : esc(S.goalFilter ? goal(S.goalFilter).name : '全部日程')+'　/　'+periods[S.page]}</span><h1>${title}${S.page === 'today' ? `<small>${weekday(DEMO)}</small>` : ''}</h1></div>
    <div class="acts">${!records && S.goalFilter ? '<button class="btn" data-action="record">记一笔</button>' : ''}<button class="btn primary" data-action="${records ? 'record' : 'new'}">${records ? '＋ 记一笔' : S.owner === 'agent' ? '＋ 新建委托' : '＋ 新建任务'}</button></div>
    ${records ? '' : `<nav class="periods" aria-label="时间范围">${Object.entries(periods).map(([k,v])=>`<button data-action="period" data-value="${k}" aria-current="${S.page===k?'page':'false'}">${v}</button>`).join('')}</nav>`}`;
}
function renderContent() {
  if (S.page === 'records') renderRecords(); else renderTasks();
}
const phases = {scheduled:'待开工', running:'执行中', delivered:'待验收', rejected:'已退回', done:'已完成', todo:'待办'};
function stateOf(t) { return t.executor === 'agent' ? agentPhase(t).phase : t.status; }
function taskLine(t) {
  const p = stateOf(t), human = t.executor === 'me', project = goal(t.goal);
  const mark = human ? `<button class="tick" data-action="toggle" data-id="${t.id}" aria-label="${p === 'done' ? '恢复' : '完成'}：${esc(t.title)}">${p === 'done' ? '✓' : ''}</button>` : `<span class="robot">${icon('agents')}</span>`;
  const latest = p === 'running' && logLinesFor(t).filter(l => l.t <= nowMin()).pop();
  const caption = [human ? '我' : '智能体', !S.goalFilter && project.name, latest && `${fmt(latest.t)} ${latest.text}`].filter(Boolean).map(esc).join(' · ');
  return `<div class="taskline ${p} ${S.sel?.id === t.id ? 'sel' : ''}" data-row="${t.id}"><time class="slot">${hour(t)}</time>${mark}<button class="tasklink" data-action="select" data-id="${t.id}">
    <span class="subject"><strong>${esc(t.title)}</strong><small>${caption}</small></span>
    <span class="rowstate">${p === 'delivered' ? '查看成果 →' : phases[p]}</span></button></div>`;
}
function dayAgenda(date,tasks,records=[]) {
  const rows = tasks.map(taskLine);
  if (S.page==='today' && tasks.length) {
    const next = tasks.findIndex(t=>hour(t)==='未定时'||parseMin(hour(t))>nowMin());
    rows.splice(next<0 ? rows.length : next,0,`<div class="nowline"><span>现在 ${fmt(nowMin())}</span></div>`);
  }
  return `<section class="agenda"><header><h2>${date===DEMO?'今日安排':`${date.slice(5).replace('-','/')} · ${weekday(date)}`}</h2></header>${rows.join('') || '<p class="empty">没有符合当前筛选的任务。</p>'}
    ${records.map(r=>`<div class="note"><small>手记</small>${esc(r.text)}</div>`).join('')}</section>`;
}
function weekAgenda(start,tasks) {
  const days = Array.from({length:7},(_,i)=>{
    const date = plusDays(start,i);
    return {date,items:tasks.filter(t=>t.date===date)};
  });
  const strip = days.map(({date,items})=>{
    const name = weekday(date), today = date===DEMO;
    return `<button class="week-date" data-action="week-focus" data-date="${date}" aria-pressed="${weekFocus===date}" ${today?'aria-current="date"':''} aria-label="${date} ${name}，${items.length} 项安排">
      <span>${today?'今天':name}</span><strong>${date.slice(8)}</strong><small>${items.length} 项</small></button>`;
  }).join('');
  const visible = days.filter(({date,items})=>weekFocus ? date===weekFocus : items.length);
  const list = visible.map(({date,items})=>`<section class="agenda week-entry">
    <header><h2>${weekday(date)}</h2><small>${date.slice(5).replace('-','/')}</small><button data-action="new-at" data-date="${date}" aria-label="${date} 新增任务">＋ 安排</button></header>
    <div>${items.length ? items.map(taskLine).join('') : '<p class="empty">这一天暂无符合筛选的安排。</p>'}</div></section>`).join('');
  return `<div class="week-planner"><div class="week-strip" role="group" aria-label="按天查看本周安排">${strip}</div>
    <div class="week-list-head"><h2>${weekFocus?'单日安排':'整周安排'}</h2>${weekFocus?'<button data-action="week-focus">返回整周</button>':''}</div>
    ${list||'<p class="empty">本周暂无符合筛选的任务。选一天即可安排。</p>'}</div>`;
}
function renderTasks() {
  const tasks = scopeTasks(), [start,end] = range();
  const buttons = Object.entries(owners).map(([k,v])=>`<button data-action="owner" data-value="${k}" aria-pressed="${S.owner===k}">${v}</button>`).join('');
  let html = `<div class="viewbar"><div class="owner-filter"><span>执行者</span><div class="segmented" role="group" aria-label="执行者">${buttons}</div></div><span>${tasks.length} 项安排</span></div>`;
  const notes = S.records.filter(r => !S.goalFilter || r.goal === S.goalFilter);
  if (S.page === 'month') {
    selectedDay ||= DEMO;
    let cells = '<span></span>'.repeat((new Date(start).getUTCDay()+6)%7);
    for(let d=start;d<=end;d=plusDays(d,1)) {
      const count = tasks.filter(t=>t.date===d).length;
      const hasNote = notes.some(r=>r.date===d);
      cells += `<button class="cell ${d===DEMO?'today':''}" data-action="day-open" data-date="${d}" aria-pressed="${d===selectedDay}" aria-label="${d}，${count} 项安排${hasNote?'，有手记':''}">${+d.slice(8)}<small>${count ? count+' 项' : hasNote ? '手记' : ''}</small></button>`;
    }
    html += `<div class="calendar">${[...'一二三四五六日'].map(v=>`<small>${v}</small>`).join('')}${cells}</div>` + dayAgenda(selectedDay,tasks.filter(t=>t.date===selectedDay),notes.filter(r=>r.date===selectedDay));
  } else if (S.page==='week') html += weekAgenda(start,tasks);
  else html += dayAgenda(start,tasks);
  $('#content').innerHTML = html;
}
