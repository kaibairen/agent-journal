// 右侧任务详情：个人任务可编辑，智能体任务在 M0 只读。
import type { Task } from '../../packages/shared/src/contracts.ts';
import type { AppState } from './state.ts';
import { findTask, goalName } from './state.ts';
import { shortDate } from './dates-ui.ts';
import { clear, h, option, textPair } from './dom.ts';
import { DAILY_GOAL } from './shared/contracts.ts';

function detailHead(task: Task, state: AppState): HTMLElement {
  const kind = task.executor === 'agent' ? 'AGENT 委托' : '我的任务';
  return h('div', {},
    h('div', { className: 'dtop' },
      h('span', { className: 'dkick', text: `${kind} · ${goalName(state, task.goal_id)}` }),
      h('button', { className: 'x', text: '×', attrs: { 'aria-label': '关闭详情' }, data: { action: 'close-detail' } })),
    h('div', { className: 'dtitle', text: task.title }));
}

function badges(task: Task): HTMLElement {
  const date = task.planned_for === null ? '待安排' : shortDate(task.planned_for);
  const status = task.status === 'done' ? '已完成' : task.executor === 'me' ? '待办' : '只读排期';
  const timeSuffix = task.local_time === null ? '' : ` ${task.local_time}`;
  return h('div', { className: 'dbadges' },
    h('span', { className: 'bdg', text: status }),
    h('span', { className: 'bdg', text: `${date}${timeSuffix}` }));
}

function goalSelect(selected: string | null, state: AppState): HTMLSelectElement {
  const select = h('select', { attrs: { id: 'd-goal' } });
  select.append(option(DAILY_GOAL, '日常', selected === null));
  for (const goal of state.goals) select.append(option(goal.id, goal.name, goal.id === selected));
  return select;
}

function labelled(labelText: string, control: HTMLElement, hintText = ''): HTMLElement {
  const label = h('label', { className: 'dfield' }, labelText, control);
  if (hintText !== '') label.append(h('span', { className: 'hint', text: hintText }));
  return label;
}

function renderPersonal(body: HTMLElement, task: Task, state: AppState): void {
  body.append(h('div', { className: 'dsec', text: '编辑' }));
  const title = h('input', { attrs: { id: 'd-title' } });
  title.value = task.title;
  const goals = goalSelect(task.goal_id, state);
  const date = h('input', { attrs: { id: 'd-date', type: 'date' } });
  date.value = task.planned_for ?? '';
  const time = h('input', { attrs: { id: 'd-time', type: 'time' } });
  time.value = task.local_time ?? '';
  time.disabled = task.planned_for === null;
  date.addEventListener('input', () => {
    time.disabled = date.value === '';
    if (date.value === '') time.value = '';
  });
  body.append(
    labelled('标题', title),
    labelled('所属项目', goals),
    labelled('日期', date, '留空表示放回待安排；清空日期会同时清空钟点。'),
    labelled('时间', time),
  );
  const actions = h('div', { className: 'dactions' },
    h('button', { className: 'btn acc', text: '保存', data: { action: 'save-detail', id: task.id } }));
  if (task.status === 'open') {
    actions.append(
      h('button', { className: 'btn', text: '延期一天', data: { action: 'postpone', id: task.id } }),
      h('button', { className: 'btn', text: '完成', data: { action: 'decision', id: task.id, decision: 'complete' } }),
    );
  } else {
    actions.append(h('button', { className: 'btn', text: '恢复为待办', data: { action: 'decision', id: task.id, decision: 'reopen' } }));
  }
  body.append(actions);
}

function orderText(status: string | null, task: Task): string {
  if (status === 'awaiting_review') return '待验收';
  if (status === 'accepted') return '已验收';
  if (status === 'running') return '执行中';
  if (status === 'scheduled') return '已排期';
  if (status === 'blocked') return '已阻塞';
  if (status === 'failed') return '失败';
  if (status === 'rejected') return '已退回';
  return task.planned_for === null ? '待安排草案' : '排期草案';
}

function renderAgent(body: HTMLElement, task: Task, state: AppState, orderStatus: string | null): void {
  body.append(
    h('div', { className: 'dsec', text: '排期' }),
    textPair('计划日期', task.planned_for ?? '待安排'),
    textPair('开工时间', 'M0 尚未提供执行器'),
    textPair('所属项目', goalName(state, task.goal_id)),
    textPair('工作单状态', orderText(orderStatus, task)),
    h('div', { className: 'dsec', text: '说明' }),
    h('div', {
      className: 'artifact',
      text: '这是一项智能体任务的排期登记。M0 没有执行器、验收产物或改排接口，因此这里只读展示，不能勾选完成，也不能在详情中直接修改。',
    }),
  );
}

export function renderDetail(panel: HTMLElement, app: HTMLElement, state: AppState): void {
  const selected = state.selectedTaskId === null ? null : findTask(state, state.selectedTaskId);
  if (selected === null) {
    panel.hidden = true;
    app.classList.remove('has-detail');
    clear(panel);
    return;
  }
  const { task } = selected;
  panel.hidden = false;
  app.classList.add('has-detail');
  clear(panel);
  const wrap = h('div', { className: 'dwrap' }, detailHead(task, state), badges(task));
  if (task.executor === 'me') renderPersonal(wrap, task, state);
  else renderAgent(wrap, task, state, selected.orderStatus);
  panel.append(wrap);
}
