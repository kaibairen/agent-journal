// 工作台前端状态与跨模块共用的小函数。
import { DAILY_GOAL } from './shared/contracts.ts';
import type { Agenda, AgendaTask, Goal, JournalRecord, Review, Task, WorkOrderStatus } from '../../packages/shared/src/contracts.ts';
import { localToday } from './dates-ui.ts';

export type ViewName = 'current' | 'week' | 'month';
export type OwnerFilter = 'all' | 'me' | 'agent';
export type GoalFilter = { kind: 'all' } | { kind: 'daily' } | { kind: 'goal'; id: string };

export interface AppState {
  view: ViewName;
  owner: OwnerFilter;
  goal: GoalFilter;
  today: string;
  timezone: string;
  goals: Goal[];
  agenda: Agenda;
  unscheduled: Task[];
  legacy: Task[];
  selectedTaskId: string | null;
  selectedDay: string;
  weekFocus: string | null;
  currentReview: Review | null;
}

export function initialState(): AppState {
  const today = localToday();
  return {
    view: 'current',
    owner: 'all',
    goal: { kind: 'all' },
    today,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    goals: [],
    agenda: { tasks: [], records: [] },
    unscheduled: [],
    legacy: [],
    selectedTaskId: null,
    selectedDay: today,
    weekFocus: null,
    currentReview: null,
  };
}

export const ownerNames: Record<OwnerFilter, string> = { all: '全部', me: '我', agent: '智能体' };
export const viewNames: Record<ViewName, string> = { current: '当前', week: '本周', month: '本月' };
export const ownerFilterList: readonly OwnerFilter[] = ['all', 'me', 'agent'];
export const viewNameList: readonly ViewName[] = ['current', 'week', 'month'];

export function goalById(state: AppState, id: string | null): Goal | null {
  if (id === null) return null;
  return state.goals.find(goal => goal.id === id) ?? null;
}

export function goalName(state: AppState, id: string | null): string {
  if (id === null) return '日常';
  return goalById(state, id)?.name ?? '未知项目';
}

export function goalFilterName(state: AppState): string {
  if (state.goal.kind === 'all') return '全部日程';
  if (state.goal.kind === 'daily') return '日常';
  return goalName(state, state.goal.id);
}

export function goalQueryValue(filter: GoalFilter): string | undefined {
  if (filter.kind === 'all') return undefined;
  if (filter.kind === 'daily') return DAILY_GOAL;
  return filter.id;
}

export function goalValueForFilter(filter: GoalFilter): string {
  if (filter.kind === 'goal') return filter.id;
  if (filter.kind === 'daily') return DAILY_GOAL;
  return DAILY_GOAL;
}

export function goalIdFromValue(value: string): string | null {
  return value === DAILY_GOAL ? null : value;
}

export function safeColor(color: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#626f65';
}

export interface TaskRef {
  task: Task;
  orderStatus: WorkOrderStatus | null;
  localStart: string | null;
}

function toRef(item: AgendaTask): TaskRef {
  return { task: item.task, orderStatus: item.order_status, localStart: item.local_start };
}

function plainRef(task: Task): TaskRef {
  return { task, orderStatus: null, localStart: null };
}

export function findTask(state: AppState, id: string): TaskRef | null {
  const inAgenda = state.agenda.tasks.find(item => item.task.id === id);
  if (inAgenda !== undefined) return toRef(inAgenda);
  const inBacklog = state.unscheduled.find(task => task.id === id);
  if (inBacklog !== undefined) return plainRef(inBacklog);
  const inLegacy = state.legacy.find(task => task.id === id);
  if (inLegacy !== undefined) return plainRef(inLegacy);
  return null;
}

export function recordsOn(records: JournalRecord[], date: string): JournalRecord[] {
  return records.filter(record => record.occurred_on === date);
}
