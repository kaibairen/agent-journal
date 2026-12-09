// 创建表单与手写回顾对话框。所有默认值都通过 value/textContent 写入。
import type { Executor, Goal, Review } from '../../packages/shared/src/contracts.ts';
import { DAILY_GOAL } from './shared/contracts.ts';
import { clear, h, option, requiredElement } from './dom.ts';

function editorDialog(): HTMLDialogElement {
  const node = document.getElementById('editor');
  if (!(node instanceof HTMLDialogElement)) throw new Error('页面缺少编辑器对话框');
  return node;
}

function openDialog(title: string): { fields: HTMLElement; actions: HTMLElement } {
  const dialog = editorDialog();
  const titleNode = requiredElement('dialog-title');
  const fields = requiredElement('fields');
  const actions = requiredElement('dialog-actions');
  titleNode.textContent = title;
  clear(fields);
  clear(actions);
  if (!dialog.open) dialog.showModal();
  return { fields, actions };
}

export function closeDialog(): void {
  const dialog = editorDialog();
  if (dialog.open) dialog.close();
}

function dialogLabel(labelText: string, control: HTMLElement): HTMLElement {
  return h('label', {}, labelText, control);
}

function goalOptions(select: HTMLSelectElement, goals: Goal[], selectedValue: string): void {
  select.append(option(DAILY_GOAL, '日常', selectedValue === DAILY_GOAL));
  for (const goal of goals.filter(item => !item.archived)) {
    select.append(option(goal.id, goal.name, goal.id === selectedValue));
  }
  if (select.value === '') select.value = DAILY_GOAL;
}

function focusSoon(id: string): void {
  window.setTimeout(() => {
    const node = document.getElementById(id);
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.focus();
  }, 40);
}

export interface TaskDialogDefaults {
  date: string | null;
  goalValue: string;
  executor: Executor;
}

export function openTaskDialog(defaults: TaskDialogDefaults, goals: Goal[]): void {
  const { fields, actions } = openDialog(defaults.executor === 'agent' ? '新建委托' : '新增任务');
  const title = h('input', { attrs: { id: 'f-title', placeholder: '例如：准备二面 / 修复导出乱码' } });
  const goal = h('select', { attrs: { id: 'f-goal' } });
  goalOptions(goal, goals, defaults.goalValue);
  const date = h('input', { attrs: { id: 'f-date', type: 'date' } });
  date.value = defaults.date ?? '';
  const executor = h('select', { attrs: { id: 'f-executor' } });
  executor.append(
    option('me', '我来做', defaults.executor === 'me'),
    option('agent', '交给智能体（M0 仅登记排期）', defaults.executor === 'agent'),
  );
  executor.value = defaults.executor;
  const time = h('input', { attrs: { id: 'f-time', type: 'time' } });
  const personal = h('div', { attrs: { id: 'personal-fields' } }, dialogLabel('计划时间（可不填）', time));
  const agentNote = h('div', {
    className: 'fineprint',
    attrs: { id: 'agent-note' },
    text: 'M0 尚未连接执行器：保存后只在日程中只读展示这项委托的计划日期，不会自动开工，也不要求填写验收标准。',
  });
  const dateHint = h('span', { className: 'hint', text: '留空表示先放入「待安排」。' });
  const dateLabel = dialogLabel('日期', date);
  dateLabel.append(dateHint);
  fields.append(
    dialogLabel('要做什么', title),
    dialogLabel('所属项目', goal),
    dateLabel,
    dialogLabel('谁来做', executor),
    personal,
    agentNote,
  );
  const cancel = h('button', { className: 'btn', text: '取消', attrs: { type: 'button' }, data: { action: 'close' } });
  const save = h('button', { className: 'btn primary', text: '添加任务', attrs: { type: 'button' }, data: { action: 'save-new' } });
  actions.append(cancel, save);
  const update = (): void => {
    const delegated = executor.value === 'agent';
    personal.hidden = delegated;
    agentNote.hidden = !delegated;
    time.disabled = delegated || date.value === '';
    if (time.disabled) time.value = '';
    save.textContent = delegated ? '登记排期' : '添加任务';
  };
  executor.addEventListener('change', update);
  date.addEventListener('input', update);
  update();
  focusSoon('f-title');
}

export function openRecordDialog(defaultDate: string, goalValue: string, goals: Goal[]): void {
  const { fields, actions } = openDialog('记一笔');
  const text = h('textarea', { attrs: { id: 'f-text', rows: '3', placeholder: '例如：北辰科技二面通过，等 HR 谈薪' } });
  const date = h('input', { attrs: { id: 'f-rdate', type: 'date' } });
  date.value = defaultDate;
  const goal = h('select', { attrs: { id: 'f-rgoal' } });
  goalOptions(goal, goals, goalValue);
  fields.append(
    dialogLabel('发生了什么', text),
    dialogLabel('发生日期', date),
    dialogLabel('所属项目', goal),
    h('div', { className: 'fineprint', text: '记录是发生过的事，不是待办，不计入完成率。可以补记过去的日期。' }),
  );
  actions.append(
    h('button', { className: 'btn', text: '取消', attrs: { type: 'button' }, data: { action: 'close' } }),
    h('button', { className: 'btn primary', text: '记下', attrs: { type: 'button' }, data: { action: 'save-record' } }),
  );
  focusSoon('f-text');
}

export function openGoalDialog(): void {
  const { fields, actions } = openDialog('新建项目');
  const name = h('input', { attrs: { id: 'f-gname', placeholder: '例如：学英语 / 装修' } });
  fields.append(dialogLabel('项目名称', name));
  actions.append(
    h('button', { className: 'btn', text: '取消', attrs: { type: 'button' }, data: { action: 'close' } }),
    h('button', { className: 'btn primary', text: '创建', attrs: { type: 'button' }, data: { action: 'save-goal' } }),
  );
  focusSoon('f-gname');
}

export function openReviewDialog(review: Review): void {
  const periodName = review.period === 'week' ? '本周回顾' : '本月回顾';
  const { fields, actions } = openDialog(periodName);
  const stats = h('div', { className: 'review-stats' },
    h('div', {}, h('strong', { text: String(review.original_count) }), h('span', { text: '原计划 original_count' })),
    h('div', {}, h('strong', { text: String(review.done_by_period_end) }), h('span', { text: '截至期末完成 done_by_period_end' })),
    h('div', {}, h('strong', { text: String(review.completed_in_period) }), h('span', { text: '期内完成 completed_in_period' })));
  const finalText = h('textarea', { attrs: { id: 'f-final-text', rows: '7', placeholder: '手写这一周期的回顾与下一步。' } });
  finalText.value = review.final_text ?? '';
  const revision = h('input', { attrs: { id: 'f-review-revision', type: 'hidden' } });
  revision.value = String(review.revision);
  fields.append(
    h('p', { className: 'hint', text: `${review.start} 起 · ${review.timezone} · manual 模式；M0 不生成模型草稿。` }),
    stats,
    dialogLabel('定稿', finalText),
    revision,
  );
  actions.append(
    h('button', { className: 'btn', text: '取消', attrs: { type: 'button' }, data: { action: 'close' } }),
    h('button', { className: 'btn primary', text: '保存定稿', attrs: { type: 'button' }, data: { action: 'save-review', id: review.id } }),
  );
  focusSoon('f-final-text');
}
