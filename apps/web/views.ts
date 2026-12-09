// 时间优先的三个主视图，以及项目 / 执行者筛选的渲染。
import type { AgendaTask, JournalRecord, Task } from '../../packages/shared/src/contracts.ts';
import type { AppState } from './state.ts';
import { goalFilterName, goalName, ownerFilterList, ownerNames, recordsOn, safeColor, viewNameList, viewNames } from './state.ts';
import {
  addDays, chineseMonthDay, compareNullableTime, currentTime, mondayFirstIndex, mondayOf,
  monthDates, monthTitle, shortDate, weekDates, weekdayName,
} from './dates-ui.ts';
import { clear, empty, h, option } from './dom.ts';

function plainItem(task: Task): AgendaTask {
  return { task, order_status: null, local_start: null };
}

function timeOf(item: AgendaTask): string | null {
  return item.task.local_time ?? item.local_start;
}

function sortedItems(items: AgendaTask[]): AgendaTask[] {
  return [...items].sort((a, b) =>
    (a.task.planned_for ?? '').localeCompare(b.task.planned_for ?? '') ||
    compareNullableTime(timeOf(a), timeOf(b)));
}

function isLegacy(item: AgendaTask, today: string): boolean {
  return item.task.status === 'open' && item.task.planned_for !== null && item.task.planned_for < today;
}

function stateText(item: AgendaTask, today: string): string {
  const task = item.task;
  if (task.executor === 'me') {
    if (task.status === 'done') return '已完成';
    return isLegacy(item, today) ? '遗留' : '待办';
  }
  switch (item.order_status) {
    case 'awaiting_review': return '待验收';
    case 'accepted': return '已完成';
    case 'rejected': return '已退回';
    case 'running': return '执行中';
    case 'scheduled': return '已排期';
    case 'blocked': return '已阻塞';
    case 'failed': return '失败';
    default: return task.planned_for === null ? '待安排' : '排期登记';
  }
}

function taskLine(item: AgendaTask, state: AppState, slotOverride: string | null = null): HTMLElement {
  const task = item.task;
  const human = task.executor === 'me';
  const classes = ['taskline'];
  if (task.status === 'done') classes.push('done');
  if (!human) classes.push('agent');
  if (isLegacy(item, state.today)) classes.push('legacy');
  if (item.order_status === 'awaiting_review') classes.push('awaiting');
  if (state.selectedTaskId === task.id) classes.push('sel');
  const row = h('div', { className: classes.join(' '), data: { row: task.id } });
  row.append(h('time', { className: 'slot', text: slotOverride ?? timeOf(item) ?? '未定时' }));
  if (human) {
    const done = task.status === 'done';
    row.append(h('button', {
      className: 'tick',
      text: done ? '✓' : '',
      attrs: { 'aria-label': `${done ? '恢复' : '完成'}：${task.title}` },
      data: { action: 'decision', id: task.id, decision: done ? 'reopen' : 'complete' },
    }));
  } else {
    row.append(h('span', { className: 'agtag', text: 'AG', attrs: { 'aria-label': '智能体任务，M0 只读' } }));
  }
  const caption = [human ? '我' : '智能体', goalName(state, task.goal_id)];
  if (!human && item.order_status === null) caption.push('M0 只读');
  const subject = h('span', { className: 'subject' },
    h('strong', { text: task.title }),
    h('small', { text: caption.join(' · ') }));
  const link = h('button', { className: 'tasklink', data: { action: 'select', id: task.id } },
    subject,
    h('span', { className: 'rowstate', text: stateText(item, state.today) }));
  row.append(link);
  return row;
}

function recordLine(record: JournalRecord, state: AppState): HTMLElement {
  return h('div', { className: 'note' },
    h('small', { text: '手记' }),
    h('span', { className: 'glabel', text: goalName(state, record.goal_id) }),
    h('span', { className: 'nt', text: record.text }));
}

function dayAgenda(
  date: string,
  items: AgendaTask[],
  records: JournalRecord[],
  state: AppState,
  title: string,
): HTMLElement {
  const section = h('section', { className: 'agenda' },
    h('header', {}, h('h2', { text: title })));
  const rows = sortedItems(items).map(item => taskLine(item, state));
  if (date === state.today && items.length > 0) {
    const now = currentTime();
    const next = sortedItems(items).findIndex(item => {
      const time = timeOf(item);
      return time === null || time > now;
    });
    rows.splice(next < 0 ? rows.length : next, 0, h('div', { className: 'nowline' }, h('span', { text: `现在 ${now}` })));
  }
  if (rows.length === 0) section.append(empty('没有符合当前筛选的任务。'));
  else section.append(...rows);
  for (const record of records) section.append(recordLine(record, state));
  return section;
}

function renderLegacy(state: AppState): HTMLElement | null {
  if (state.legacy.length === 0) return null;
  const items = state.legacy.map(plainItem).sort((a, b) =>
    (a.task.planned_for ?? '').localeCompare(b.task.planned_for ?? '') || compareNullableTime(timeOf(a), timeOf(b)));
  const section = h('section', { className: 'attention' },
    h('h2', { text: `遗留 · ${state.legacy.length} 项` }),
    h('p', { className: 'hint', text: '过期而未完成的任务保留原计划日；选择一项后可以明确改期或完成。' }));
  for (const item of items) {
    section.append(taskLine(item, state, item.task.planned_for === null ? '待安排' : shortDate(item.task.planned_for)));
  }
  return section;
}

function renderBacklog(state: AppState): HTMLElement {
  const section = h('section', { className: 'agenda backlog' },
    h('header', {},
      h('h2', { text: `待安排 · ${state.unscheduled.length} 项` }),
      h('button', { text: '＋ 待安排', data: { action: 'new-unscheduled' }, attrs: { 'aria-label': '新建不排期任务' } })));
  if (state.unscheduled.length === 0) section.append(empty('没有待安排任务。可以从这里先记下，之后再定日期。'));
  for (const task of state.unscheduled) section.append(taskLine(plainItem(task), state, '待安排'));
  return section;
}

function renderCurrent(state: AppState): HTMLElement[] {
  const records = recordsOn(state.agenda.records, state.today);
  const blocks: HTMLElement[] = [];
  const legacy = renderLegacy(state);
  if (legacy !== null) blocks.push(legacy);
  blocks.push(dayAgenda(state.today, state.agenda.tasks, records, state, '今日安排'));
  blocks.push(renderBacklog(state));
  return blocks;
}

function tasksOn(items: AgendaTask[], date: string): AgendaTask[] {
  return items.filter(item => item.task.planned_for === date);
}

function renderWeek(state: AppState): HTMLElement {
  const days = weekDates(state.today).map(date => ({
    date,
    items: tasksOn(state.agenda.tasks, date),
    records: recordsOn(state.agenda.records, date),
  }));
  const strip = h('div', { className: 'week-strip', attrs: { role: 'group', 'aria-label': '按天查看本周安排' } });
  for (const day of days) {
    const attrs: Record<string, string> = {
      'aria-pressed': String(state.weekFocus === day.date),
      'aria-label': `${day.date} ${weekdayName(day.date)}，${day.items.length} 项安排`,
    };
    if (day.date === state.today) attrs['aria-current'] = 'date';
    strip.append(h('button', {
      className: 'week-date', attrs, data: { action: 'week-focus', date: day.date },
    },
    h('span', { text: day.date === state.today ? '今天' : weekdayName(day.date) }),
    h('strong', { text: day.date.slice(8) }),
    h('small', { text: `${day.items.length} 项` })));
  }
  const visible = days.filter(day => {
    if (state.weekFocus === null) return day.items.length > 0 || day.records.length > 0;
    return day.date === state.weekFocus;
  });
  const wrapper = h('div', { className: 'week-planner' }, strip);
  const head = h('div', { className: 'week-list-head' }, h('h2', { text: state.weekFocus === null ? '整周安排' : '单日安排' }));
  if (state.weekFocus !== null) head.append(h('button', { text: '返回整周', data: { action: 'week-focus' } }));
  wrapper.append(head);
  if (visible.length === 0) {
    wrapper.append(empty('本周暂无符合筛选的任务。点选上方任意一天即可安排。'));
    return wrapper;
  }
  for (const day of visible) {
    const entry = h('section', { className: 'agenda week-entry' },
      h('header', {},
        h('h2', { text: weekdayName(day.date) }),
        h('small', { text: shortDate(day.date) }),
        h('button', {
          text: '＋ 安排',
          attrs: { 'aria-label': `${day.date} 新增任务` },
          data: { action: 'new-at', date: day.date },
        })));
    const body = h('div');
    if (day.items.length === 0) body.append(empty('这一天暂无符合筛选的安排。'));
    else body.append(...sortedItems(day.items).map(item => taskLine(item, state)));
    for (const record of day.records) body.append(recordLine(record, state));
    entry.append(body);
    wrapper.append(entry);
  }
  return wrapper;
}

function renderMonth(state: AppState): HTMLElement[] {
  const dates = monthDates(state.today);
  const start = dates[0] ?? state.today;
  const calendar = h('div', { className: 'calendar' });
  for (const name of ['一', '二', '三', '四', '五', '六', '日']) calendar.append(h('small', { text: name }));
  for (let index = 0; index < mondayFirstIndex(start); index++) {
    calendar.append(h('span', { className: 'cellblank', attrs: { 'aria-hidden': 'true' } }));
  }
  for (const date of dates) {
    const count = tasksOn(state.agenda.tasks, date).length;
    const hasNote = recordsOn(state.agenda.records, date).length > 0;
    const summary = count > 0 ? `${count} 项` : hasNote ? '手记' : '';
    const cell = h('button', {
      className: `cell${date === state.today ? ' today' : ''}`,
      attrs: {
        'aria-pressed': String(date === state.selectedDay),
        'aria-label': `${date}，${count} 项安排${hasNote ? '，有手记' : ''}`,
      },
      data: { action: 'day-open', date },
    }, String(Number(date.slice(8))), h('small', { text: summary }));
    calendar.append(cell);
  }
  const selected = state.selectedDay;
  const agenda = dayAgenda(
    selected,
    tasksOn(state.agenda.tasks, selected),
    recordsOn(state.agenda.records, selected),
    state,
    `${shortDate(selected)} · ${weekdayName(selected)}`,
  );
  return [calendar, agenda];
}

function renderViewbar(state: AppState): HTMLElement {
  const group = h('div', { className: 'segmented', attrs: { role: 'group', 'aria-label': '执行者' } });
  for (const key of ownerFilterList) {
    group.append(h('button', {
      text: ownerNames[key],
      attrs: { 'aria-pressed': String(state.owner === key) },
      data: { action: 'owner', value: key },
    }));
  }
  const left = h('div', { className: 'owner-filter' }, h('span', { text: '执行者' }), group);
  const bits = [`${state.agenda.tasks.length} 项安排`];
  if (state.view === 'current') {
    if (state.unscheduled.length > 0) bits.push(`${state.unscheduled.length} 待安排`);
    if (state.legacy.length > 0) bits.push(`${state.legacy.length} 遗留`);
  }
  return h('div', { className: 'viewbar' }, left, h('span', { text: bits.join(' · ') }));
}

export function renderContent(container: HTMLElement, state: AppState): void {
  clear(container);
  container.append(renderViewbar(state));
  if (state.view === 'current') container.append(...renderCurrent(state));
  else if (state.view === 'week') container.append(renderWeek(state));
  else container.append(...renderMonth(state));
}

export function renderToolbar(toolbar: HTMLElement, state: AppState): void {
  clear(toolbar);
  let title: string;
  if (state.view === 'current') title = chineseMonthDay(state.today);
  else if (state.view === 'week') {
    const start = mondayOf(state.today);
    title = `${shortDate(start)} — ${shortDate(addDays(start, 6))}`;
  } else title = monthTitle(state.today);
  const heading = h('h1', { text: title });
  if (state.view === 'current') heading.append(h('small', { text: weekdayName(state.today) }));
  const titleBox = h('div', {},
    h('span', { className: 'eyebrow', text: `${goalFilterName(state)}\u3000/\u3000${viewNames[state.view]}` }),
    heading);
  const actions = h('div', { className: 'acts' },
    h('button', { className: 'btn', text: '记一笔', data: { action: 'record' } }),
    h('button', { className: 'btn', text: '周回顾', data: { action: 'review', period: 'week' } }),
    h('button', { className: 'btn', text: '月回顾', data: { action: 'review', period: 'month' } }),
    h('button', { className: 'btn primary', text: state.owner === 'agent' ? '＋ 新建委托' : '＋ 新建任务', data: { action: 'new' } }));
  const periods = h('nav', { className: 'periods', attrs: { 'aria-label': '时间范围' } });
  for (const key of viewNameList) {
    periods.append(h('button', {
      text: viewNames[key],
      attrs: { 'aria-current': state.view === key ? 'page' : 'false' },
      data: { action: 'period', value: key },
    }));
  }
  toolbar.append(titleBox, actions, periods);
}

export function renderSidebar(
  nav: HTMLElement,
  goalnav: HTMLElement,
  mobileView: HTMLSelectElement,
  mobileGoal: HTMLSelectElement,
  state: AppState,
): void {
  clear(nav);
  clear(goalnav);
  const allCurrent = state.goal.kind === 'all';
  nav.append(h('button', {
    className: `navitem${allCurrent ? ' on' : ''}`,
    text: '全部日程',
    attrs: { 'aria-current': allCurrent ? 'page' : 'false' },
    data: { navgoal: 'all' },
  }));
  const dailyCurrent = state.goal.kind === 'daily';
  goalnav.append(h('button', {
    className: `navitem${dailyCurrent ? ' on' : ''}`,
    attrs: { 'aria-current': dailyCurrent ? 'page' : 'false' },
    data: { navgoal: 'daily' },
  }, h('span', { className: 'project-dot', style: '--mark:#717a72' }), '日常'));
  for (const goal of state.goals.filter(item => !item.archived)) {
    const current = state.goal.kind === 'goal' && state.goal.id === goal.id;
    goalnav.append(h('button', {
      className: `navitem${current ? ' on' : ''}`,
      attrs: { 'aria-current': current ? 'page' : 'false' },
      data: { navgoal: goal.id },
    }, h('span', { className: 'project-dot', style: `--mark:${safeColor(goal.color)}` }), goal.name));
  }

  clear(mobileView);
  for (const key of viewNameList) mobileView.append(option(key, viewNames[key], state.view === key));
  mobileView.value = state.view;
  clear(mobileGoal);
  mobileGoal.append(option('all', '全部日程', state.goal.kind === 'all'));
  mobileGoal.append(option('daily', '日常', state.goal.kind === 'daily'));
  for (const goal of state.goals.filter(item => !item.archived)) {
    mobileGoal.append(option(`goal:${goal.id}`, goal.name, state.goal.kind === 'goal' && state.goal.id === goal.id));
  }
  mobileGoal.append(option('add-project', '＋ 新建项目', false));
  mobileGoal.value = state.goal.kind === 'goal' ? `goal:${state.goal.id}` : state.goal.kind;
}
