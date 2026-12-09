// 工作台启动、数据加载与事件编排。
import { ApiClient, ApiError, isVersionConflict } from './api.ts';
import type { TaskPatchInput } from './api.ts';
import type { Executor, ReviewPeriod } from '../../packages/shared/src/contracts.ts';
import { DAILY_GOAL } from './shared/contracts.ts';
import {
  currentTime, mondayOf, monthStart, postponeTarget, rangeFor,
} from './dates-ui.ts';
import { clear, controlValue, formControl, h, reportEmpty, requiredElement } from './dom.ts';
import type { AppState, OwnerFilter, ViewName } from './state.ts';
import {
  findTask, goalIdFromValue, goalQueryValue, goalValueForFilter, initialState, ownerFilterList, viewNameList,
} from './state.ts';
import { renderContent, renderSidebar, renderToolbar } from './views.ts';
import { renderDetail } from './detail.ts';
import { closeDialog, openGoalDialog, openRecordDialog, openReviewDialog, openTaskDialog } from './dialogs.ts';

interface Shell {
  boot: HTMLElement;
  app: HTMLElement;
  nav: HTMLElement;
  goalnav: HTMLElement;
  mobileView: HTMLSelectElement;
  mobileGoal: HTMLSelectElement;
  toolbar: HTMLElement;
  content: HTMLElement;
  detail: HTMLElement;
  clock: HTMLElement;
  notice: HTMLElement;
  form: HTMLFormElement;
}

function selectElement(id: string): HTMLSelectElement {
  const node = requiredElement(id);
  if (!(node instanceof HTMLSelectElement)) throw new Error(`#${id} 不是选择框`);
  return node;
}

function formElement(id: string): HTMLFormElement {
  const node = requiredElement(id);
  if (!(node instanceof HTMLFormElement)) throw new Error(`#${id} 不是表单`);
  return node;
}

function shellElements(): Shell {
  return {
    boot: requiredElement('boot'),
    app: requiredElement('app'),
    nav: requiredElement('nav'),
    goalnav: requiredElement('goalnav'),
    mobileView: selectElement('mobile-view'),
    mobileGoal: selectElement('mobile-goal'),
    toolbar: requiredElement('toolbar'),
    content: requiredElement('content'),
    detail: requiredElement('detail'),
    clock: requiredElement('clock'),
    notice: requiredElement('notice'),
    form: formElement('form'),
  };
}

const api = new ApiClient();
const state: AppState = initialState();
let shell: Shell | null = null;
let refreshRound = 0;
let toastTimer = 0;
let actionBusy = false;
const operationKeys = new Map<string, string>();

function operationKey(scope: string): string {
  const existing = operationKeys.get(scope);
  if (existing !== undefined) return existing;
  const created = crypto.randomUUID();
  operationKeys.set(scope, created);
  return created;
}

function finishOperation(scope: string): void {
  operationKeys.delete(scope);
}

function restartOperation(scope: string): void {
  operationKeys.set(scope, crypto.randomUUID());
}

function isViewName(value: string): value is ViewName {
  return viewNameList.some(item => item === value);
}

function isOwnerFilter(value: string): value is OwnerFilter {
  return ownerFilterList.some(item => item === value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return '操作失败，请重试。';
}

function toast(message: string): void {
  if (shell === null) return;
  shell.notice.textContent = message;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (shell !== null) shell.notice.textContent = '';
  }, 3400);
}

function renderAll(): void {
  if (shell === null) return;
  renderSidebar(shell.nav, shell.goalnav, shell.mobileView, shell.mobileGoal, state);
  renderToolbar(shell.toolbar, state);
  renderContent(shell.content, state);
  renderDetail(shell.detail, shell.app, state);
  shell.clock.textContent = `本机 ${currentTime()}`;
}

async function refreshData(): Promise<void> {
  const round = ++refreshRound;
  const range = rangeFor(state.view, state.today);
  const executor = state.owner === 'all' ? undefined : state.owner;
  const goalId = goalQueryValue(state.goal);
  const [goals, agenda, unscheduled, legacy] = await Promise.all([
    api.listGoals(),
    api.readAgenda(range.from, range.until, state.timezone, { executor, goalId }),
    api.listTasks({ unscheduled: true, executor, goalId }),
    api.listTasks({ plannedBefore: state.today, status: 'open', executor, goalId }),
  ]);
  if (round !== refreshRound) return;
  state.goals = goals;
  state.agenda = agenda;
  state.unscheduled = unscheduled;
  state.legacy = legacy;
  if (state.view === 'month' && (state.selectedDay < range.from || state.selectedDay >= range.until)) {
    state.selectedDay = state.today;
  }
  renderAll();
}

function run(action: Promise<void>): void {
  void action.catch(async (error: unknown) => {
    if (isVersionConflict(error)) {
      try {
        await refreshData();
      } catch (refreshError) {
        toast(`数据已在别处修改，但刷新失败：${errorMessage(refreshError)}`);
        return;
      }
      toast('数据已在别处修改，已刷新。');
      return;
    }
    toast(errorMessage(error));
  });
}

function showGuide(message: string): void {
  if (shell === null) return;
  shell.app.hidden = true;
  shell.boot.hidden = false;
  clear(shell.boot);
  const card = h('div', { className: 'bootcard' },
    h('div', { className: 'brand' }, h('i', { attrs: { 'aria-hidden': 'true' } }), '日程手记'),
    h('h1', { text: '需要先打开本机引导地址' }),
    h('p', { text: message }),
    h('p', {}, '请从终端复制服务启动时打印的地址，形如 ', h('code', { text: 'http://127.0.0.1:端口/#login=…' }), '。'),
    h('p', { className: 'hint', text: '引导令牌只能使用一次；若此浏览器没有有效会话，服务重启后需要使用新打印的地址。' }));
  shell.boot.append(card);
}

function showWorkspace(): void {
  if (shell === null) return;
  shell.boot.hidden = true;
  shell.app.hidden = false;
}

function loginToken(): string | null {
  if (!location.hash.startsWith('#login=')) return null;
  const token = decodeURIComponent(location.hash.slice('#login='.length));
  return token === '' ? null : token;
}

async function authenticate(): Promise<boolean> {
  const token = loginToken();
  if (token !== null) {
    try {
      await api.redeem(token);
      history.replaceState(null, '', location.pathname);
      return true;
    } catch (error) {
      try {
        await api.session();
        history.replaceState(null, '', location.pathname);
        return true;
      } catch {
        showGuide(errorMessage(error));
        return false;
      }
    }
  }
  try {
    await api.session();
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      showGuide('当前浏览器还没有有效会话。请从终端复制服务启动时打印的地址。');
    } else {
      showGuide(errorMessage(error));
    }
    return false;
  }
}

function contextDate(): string | null {
  if (state.view === 'week') return state.weekFocus ?? state.today;
  if (state.view === 'month') return state.selectedDay;
  return state.today;
}

function recordDate(): string {
  return contextDate() ?? state.today;
}

function contextExecutor(): Executor {
  return state.owner === 'agent' ? 'agent' : 'me';
}

function openTaskFor(date: string | null): void {
  restartOperation('task-new');
  openTaskDialog({
    date,
    goalValue: goalValueForFilter(state.goal),
    executor: contextExecutor(),
  }, state.goals);
}

async function saveNewTask(): Promise<void> {
  if (!reportEmpty(formControl('f-title'), '先写下要做什么')) return;
  const executor: Executor = controlValue('f-executor') === 'agent' ? 'agent' : 'me';
  const dateText = controlValue('f-date');
  const plannedFor = dateText === '' ? null : dateText;
  const timeText = controlValue('f-time');
  const localTime = executor === 'me' && plannedFor !== null && timeText !== '' ? timeText : null;
  const scope = 'task-new';
  const created = await api.createTask({
    title: controlValue('f-title'),
    goalId: goalIdFromValue(controlValue('f-goal') || DAILY_GOAL),
    executor,
    plannedFor,
    localTime,
  }, operationKey(scope));
  finishOperation(scope);
  closeDialog();
  toast(executor === 'agent' ? `已登记智能体排期：${created.planned_for ?? '待安排'}` : '已加入你的清单。');
  await refreshData();
}

function openRecord(): void {
  restartOperation('record-new');
  openRecordDialog(recordDate(), goalValueForFilter(state.goal), state.goals);
}

async function saveRecord(): Promise<void> {
  if (!reportEmpty(formControl('f-text'), '先写下发生了什么')) return;
  if (!reportEmpty(formControl('f-rdate'), '请选择发生日期')) return;
  const scope = 'record-new';
  await api.createRecord(
    goalIdFromValue(controlValue('f-rgoal') || DAILY_GOAL),
    controlValue('f-text'),
    controlValue('f-rdate'),
    operationKey(scope),
  );
  finishOperation(scope);
  closeDialog();
  toast('手记已保存。');
  await refreshData();
}

function openGoal(): void {
  restartOperation('goal-new');
  openGoalDialog();
}

async function saveGoal(): Promise<void> {
  if (!reportEmpty(formControl('f-gname'), '先起个名字')) return;
  const name = controlValue('f-gname');
  const scope = 'goal-new';
  await api.createGoal(name, operationKey(scope));
  finishOperation(scope);
  closeDialog();
  toast(`项目「${name}」已创建。`);
  await refreshData();
}

async function saveDetail(id: string): Promise<void> {
  const ref = findTask(state, id);
  if (ref === null || ref.task.executor !== 'me') return;
  if (!reportEmpty(formControl('d-title'), '标题不能为空')) return;
  const dateText = controlValue('d-date');
  const plannedFor = dateText === '' ? null : dateText;
  const timeText = controlValue('d-time');
  const localTime = plannedFor === null || timeText === '' ? null : timeText;
  const patch: TaskPatchInput = {
    expectedRevision: ref.task.revision,
    title: controlValue('d-title') === ref.task.title ? undefined : controlValue('d-title'),
    goalId: goalIdFromValue(controlValue('d-goal') || DAILY_GOAL) === ref.task.goal_id
      ? undefined
      : goalIdFromValue(controlValue('d-goal') || DAILY_GOAL),
    plannedFor: plannedFor === ref.task.planned_for ? undefined : plannedFor,
    localTime: localTime === ref.task.local_time ? undefined : localTime,
  };
  if (patch.title === undefined && patch.goalId === undefined && patch.plannedFor === undefined && patch.localTime === undefined) {
    toast('没有需要保存的修改。');
    return;
  }
  const scope = `task-save:${id}:${ref.task.revision}`;
  await api.patchTask(id, patch, operationKey(scope));
  finishOperation(scope);
  toast('任务已保存。');
  await refreshData();
}

async function postpone(id: string): Promise<void> {
  const ref = findTask(state, id);
  if (ref === null || ref.task.executor !== 'me' || ref.task.status !== 'open') return;
  const target = postponeTarget(ref.task.planned_for, state.today);
  const scope = `task-postpone:${id}:${ref.task.revision}:${target}`;
  await api.patchTask(id, { expectedRevision: ref.task.revision, plannedFor: target }, operationKey(scope));
  finishOperation(scope);
  toast(`已改到 ${target}。`);
  await refreshData();
}

async function decide(id: string, decision: 'complete' | 'reopen'): Promise<void> {
  const ref = findTask(state, id);
  if (ref === null) return;
  if (ref.task.executor !== 'me') {
    toast('智能体任务在 M0 只读，不能勾选完成。');
    return;
  }
  const scope = `task-decision:${id}:${ref.task.revision}:${decision}`;
  await api.decideTask(id, ref.task.revision, decision, operationKey(scope));
  finishOperation(scope);
  toast(decision === 'complete' ? `「${ref.task.title}」已完成。` : `「${ref.task.title}」已恢复为待办。`);
  await refreshData();
}

async function openReview(period: ReviewPeriod): Promise<void> {
  const start = period === 'week' ? mondayOf(state.today) : monthStart(state.today);
  const scope = `review-create:${period}:${start}`;
  const review = await api.createReview(period, start, state.timezone, operationKey(scope));
  finishOperation(scope);
  state.currentReview = review;
  openReviewDialog(review);
}

async function refreshReviewAfterConflict(id: string): Promise<void> {
  const fresh = await api.getReview(id);
  state.currentReview = fresh;
  openReviewDialog(fresh);
  toast('回顾已在别处修改，已刷新。');
}

async function saveReview(id: string): Promise<void> {
  if (!reportEmpty(formControl('f-final-text'), '定稿不能为空')) return;
  const knownRevision = state.currentReview !== null && state.currentReview.id === id
    ? state.currentReview.revision
    : Number(controlValue('f-review-revision'));
  try {
    const scope = `review-save:${id}:${knownRevision}`;
    const saved = await api.patchReview(id, knownRevision, controlValue('f-final-text'), operationKey(scope));
    finishOperation(scope);
    state.currentReview = saved;
    closeDialog();
    toast('回顾定稿已保存。');
  } catch (error) {
    if (!isVersionConflict(error)) throw error;
    await refreshReviewAfterConflict(id);
  }
}

function setGoalFilter(value: string | undefined): void {
  if (value === undefined || value === 'all') state.goal = { kind: 'all' };
  else if (value === 'daily') state.goal = { kind: 'daily' };
  else state.goal = { kind: 'goal', id: value };
  state.selectedTaskId = null;
  run(refreshData());
}

function selectTask(id: string | undefined): void {
  if (id === undefined) return;
  state.selectedTaskId = state.selectedTaskId === id ? null : id;
  renderAll();
}

function focusDateControl(action: string, date: string): void {
  for (const node of document.querySelectorAll(`[data-action="${action}"]`)) {
    if (node instanceof HTMLElement && node.dataset.date === date) {
      node.focus({ preventScroll: true });
      return;
    }
  }
}

async function handleAction(trigger: HTMLElement): Promise<void> {
  const action = trigger.dataset.action;
  const id = trigger.dataset.id;
  switch (action) {
    case 'period': {
      const value = trigger.dataset.value ?? '';
      if (isViewName(value) && state.view !== value) {
        state.view = value;
        state.weekFocus = null;
        state.selectedTaskId = null;
        await refreshData();
      }
      return;
    }
    case 'owner': {
      const value = trigger.dataset.value ?? '';
      if (isOwnerFilter(value) && state.owner !== value) {
        state.owner = value;
        state.selectedTaskId = null;
        await refreshData();
      }
      return;
    }
    case 'week-focus': {
      const date = trigger.dataset.date;
      state.weekFocus = date !== undefined && state.weekFocus !== date ? date : null;
      state.selectedTaskId = null;
      renderAll();
      focusDateControl('week-focus', date ?? state.today);
      return;
    }
    case 'day-open': {
      const date = trigger.dataset.date;
      if (date !== undefined) {
        state.selectedDay = date;
        state.selectedTaskId = null;
        renderAll();
        focusDateControl('day-open', date);
      }
      return;
    }
    case 'new': openTaskFor(contextDate()); return;
    case 'new-at': openTaskFor(trigger.dataset.date ?? contextDate()); return;
    case 'new-unscheduled': openTaskFor(null); return;
    case 'record': openRecord(); return;
    case 'goal-add': openGoal(); return;
    case 'select': selectTask(id); return;
    case 'close-detail':
      state.selectedTaskId = null;
      renderAll();
      return;
    case 'close': closeDialog(); return;
    case 'save-new': await saveNewTask(); return;
    case 'save-record': await saveRecord(); return;
    case 'save-goal': await saveGoal(); return;
    case 'save-detail': if (id !== undefined) await saveDetail(id); return;
    case 'postpone': if (id !== undefined) await postpone(id); return;
    case 'decision':
      if (id !== undefined) await decide(id, trigger.dataset.decision === 'reopen' ? 'reopen' : 'complete');
      return;
    case 'review':
      await openReview(trigger.dataset.period === 'month' ? 'month' : 'week');
      return;
    case 'save-review': if (id !== undefined) await saveReview(id); return;
    default: return;
  }
}

function bindEvents(elements: Shell): void {
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const navGoal = event.target.closest('[data-navgoal]');
    if (navGoal instanceof HTMLElement) {
      event.preventDefault();
      setGoalFilter(navGoal.dataset.navgoal);
      return;
    }
    const trigger = event.target.closest('[data-action]');
    if (!(trigger instanceof HTMLElement)) return;
    event.preventDefault();
    event.stopPropagation();
    if (actionBusy) return;
    actionBusy = true;
    run(handleAction(trigger).finally(() => {
      actionBusy = false;
    }));
  });
  elements.mobileView.addEventListener('change', () => {
    if (isViewName(elements.mobileView.value) && elements.mobileView.value !== state.view) {
      state.view = elements.mobileView.value;
      state.weekFocus = null;
      state.selectedTaskId = null;
      run(refreshData());
    }
  });
  elements.mobileGoal.addEventListener('change', () => {
    const value = elements.mobileGoal.value;
    if (value === 'add-project') {
      openGoal();
      renderSidebar(elements.nav, elements.goalnav, elements.mobileView, elements.mobileGoal, state);
      return;
    }
    setGoalFilter(value.startsWith('goal:') ? value.slice(5) : value);
  });
  elements.form.addEventListener('submit', event => {
    event.preventDefault();
  });
  document.addEventListener('click', event => {
    if (event.target instanceof HTMLDialogElement) closeDialog();
  });
  document.addEventListener('keydown', event => {
    const dialog = document.getElementById('editor');
    const dialogOpen = dialog instanceof HTMLDialogElement && dialog.open;
    if (event.key === 'Escape' && !dialogOpen && state.selectedTaskId !== null) {
      state.selectedTaskId = null;
      renderAll();
    }
  });
  window.setInterval(() => {
    if (shell !== null) shell.clock.textContent = `本机 ${currentTime()}`;
  }, 1000);
}

async function boot(): Promise<void> {
  shell = shellElements();
  bindEvents(shell);
  const authenticated = await authenticate();
  if (!authenticated) return;
  try {
    const session = await api.session();
    state.today = session.today;
    state.selectedDay = session.today;
    state.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    await refreshData();
    showWorkspace();
    renderAll();
  } catch (error) {
    showGuide(errorMessage(error));
  }
}

void boot().catch((error: unknown) => {
  if (shell !== null) showGuide(errorMessage(error));
});
