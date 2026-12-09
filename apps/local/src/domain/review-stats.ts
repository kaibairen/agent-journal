// 周期统计口径（PRD §6）：
// - 原计划：首次排期落在本周期的任务；未排期不计入任何周期。
// - 截至周期末完成：原计划中，在周期结束前最后一次本人决定为「完成」的任务。
// - 本周期实际完成：在本周期内完成、且到周期末（或现在）仍未被重新打开的任务，含之前遗留的事。
// 改期、补记都不倒填旧周期的成绩。

export interface Decision {
  taskId: string;
  kind: 'complete' | 'reopen';
  at: string;
}

export interface StatsInput {
  originalTaskIds: readonly string[];
  decisions: readonly Decision[];
  periodStart: string;
  periodEnd: string;
  now: string;
}

export interface Stats {
  originalCount: number;
  doneByPeriodEnd: number;
  completedInPeriod: string[];
}

/** 周期已结束时只看结束前的决定；进行中的周期看到目前为止的全部决定。 */
function lastDecisions(decisions: readonly Decision[], periodEnd: string, now: string): Map<string, Decision> {
  const latest = new Map<string, Decision>();
  for (const decision of decisions) {
    if (now < periodEnd || decision.at < periodEnd) latest.set(decision.taskId, decision);
  }
  return latest;
}

/** 输入的决定按发生顺序排列；时刻均为 ISO UTC 字符串，可直接比较。 */
export function periodStats(input: StatsInput): Stats {
  const atEnd = lastDecisions(input.decisions, input.periodEnd, input.now);
  const doneByPeriodEnd = input.originalTaskIds.filter(id => atEnd.get(id)?.kind === 'complete').length;
  const completedInPeriod = [...atEnd.values()]
    .filter(decision => decision.kind === 'complete' && decision.at >= input.periodStart)
    .map(decision => decision.taskId);
  return { originalCount: input.originalTaskIds.length, doneByPeriodEnd, completedInPeriod };
}
