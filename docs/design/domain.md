# 数据、状态与事务

SQLite 是事实来源。实体使用稳定、不含语义的字符串 ID；可变聚合有从 1 起的整数 `revision`。日期 `YYYY-MM-DD` 不带时刻；瞬间以 UTC 保存，展示按 IANA 时区转换。无项目 `goal_id=null` 表示日常；无计划日 `planned_for=null` 表示待安排，两者不是同一个筛选条件。

| 聚合与关系 | 关键字段、约束与索引 |
|---|---|
| Goal → Task / Record | Goal 保存名称、颜色、归档状态；改名不改变 ID，归档不级联删除。Task 保存 executor、原计划日、当前计划日、当地时间、状态、实际完成时间、来源记录；首次排期才设置原计划日。索引 `(planned_for,goal_id,executor,id)`，按 `completed_at` 查实际完成。 |
| Task → TaskChange | 编辑、完成、撤销完成、改期留存旧值、新值、本人/来源、事务时间。独立记录计划、实际完成与更正事件；历史按截止时点还原，不用当前状态倒推。 |
| Task → WorkOrder → Attempt → Delivery | 一个智能体任务只有一张工作单；计划版本绑定预算、输入快照、时区、运行位置与授权。Attempt 有 ID、认领键、执行身份、开始/结束、最后回执；Delivery 有不可变版本、证据清单、内容摘要与附件散列。唯一 `(order_id,plan_version,scheduled_at)` 标识一次派发；唯一 `(order_id,delivery_version)`。 |
| Record / Review | Record 有发生日、录入时刻、正文、目标、可选任务/来源引用；验收自动记录对 delivery 唯一。Review 独立于成果验收：周期、时区、统计口径、截止快照、证据 ID、草稿版本、手写定稿分别保存。 |
| Connector / Grant / Rule | 来源身份、令牌摘要、限定目标与能力、撤销时刻；规则有版本、结构化匹配条件、动作白名单及授权。只消费外部事件，内部变更不反向触发。 |
| Event / IntentRun / Plan / Receipt | 唯一 `(source,event_id)` 或 `(principal,operation,key)` 加规范化载荷散列；Run 保存输入摘要、规则/连接版本和结果引用。Plan 保存版本、原始对象修订、候选动作和来源。动作组全成或全败。 |
| Change / Outbox | 事务内递增序号、实体类型/ID/版本、来源 run；授权过滤后才对外可见。发件箱另存阶段、尝试和结果，投递不在业务事务内。 |
| M3 Binding / ReminderPlan / Occurrence | 配对本人私聊；计划绑定当地时间、周期、宽限与安静时段。唯一 `(plan_id,scheduled_at,stage)`；发生实例绑定 task revision、接收身份、可消费动作及期限，保存平台消息引用。 |

开启 SQLite 外键并显式处理历史引用；事务短写、参数化 SQL，有限等待忙锁，不以无限重试代替并发控制。大附件保存在受控目录，入库前生成不可变引用并验证大小/散列；中断产生的暂存文件不算已交付，清理时核对活动尝试。

## 命令与线性化点

- 个人待办 `open → done` / `done → open` 仅本人在预期修订上操作；改期不修改原计划，撤销完成留痕。智能体任务只有**接受此版**能进入 done。执行器不能调用个人完成命令。
- WorkOrder：`draft → scheduled → running → awaiting_review → accepted | rejected`。缺权限或错过窗口进入 `blocked`，确定失败为 `failed`。退回保留任务与证据、不计完成、不重派。后续显式返工须产生新计划/尝试，不能覆盖旧交付。停止确认是后续扩展，不在首版枚举中伪装成可用动作。
- 改期与认领都在短事务中检查 `status=scheduled`、plan version 和授权；改期成功递增版本，使旧认领键无效。认领先成功则已运行，改期返回 `409`。认领事务提交后才启动 worker；出现「是否启动未知」先查原尝试，不能因租约到期便启动第二份。
- 先核验调用者及当前权限，再按幂等键返回既有回执；同键异载荷报冲突。首次验收校验本人、工作单状态、当前 delivery ID/版本与任务修订；一个事务写决定、Task 完成时刻、唯一 Record、Change 和 Receipt。响应丢失可取原回执；不同键也不能再生成记录。
- Intent Run 的 `queued → planning → needs_input | needs_approval | applying → succeeded` 与工作单独立。`ignored/rejected/cancelled/failed` 是终态；补充输入生成新计划，提交前再检查版本和 grant。崩溃先查 Receipt；模型调用结果未知时标失败并注明原因，不重放工具。Undo 在当前修订匹配时写补偿变更，不抹历史。
- M2 快照在固定变更水位分页，实体读取与水位必须一致（例如用版本化实体投影）；游标绑定水位、位置和授权版本。最后一页发该水位的增量游标；过期或授权变化不续读旧游标。外发按至少一次设计，不承诺跨系统恰好一次。

**历史检查。** 周日原计划 13 项、截止周末完成 12 项。周一完成最后一项：旧周仍为 12/13，本周实际完成 +1。补录旧事实按发生日归属；已采纳回顾只提示有新材料，不能覆盖定稿。回顾唯一键为 `(period,start,timezone)`，刷新后按此键读取；并发首次创建不得形成两个 ID。草稿生成结果保存前检查回顾修订，只写草稿，不改手写字段。

## 从两个 Demo 迁移

从旧同源页面导出只读副本，由本人选择导入。区分旧日记 `daily-todo-v3`（`goalId/date/done/notes`）和工作台（`goal/date/executor/run`）；先映射项目，再映射任务、记录、周期笔记和关系，以 `(source_namespace,entity_type,old_id)` 去重。导入批次记录指纹、计数、跳过/冲突详情；修改过的旧项提示差异，不重写新库。未排期、无归属、主题保留。只知 `done` 不知何时完成则标历史未知，不伪造当天完成。

固定演示种子默认不导入；无法可靠区分样例与手填时让本人逐项预览。模拟排期/交付不转成真实授权。先备份、验证引用、预览，再在事务中导入；失败回滚，旧存储不删。导出数据不含令牌和值班 worker 凭据。
