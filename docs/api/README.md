# 本机 API 联调手册

[OpenAPI 3.1](openapi.yaml) 是协议正文，可直接导入支持 3.1 的客户端。下列是设计样例；M0 已实现的端点见「M0 实现状态」。Base URL 为配对时告知的回环地址加 `/v1`，**不是模型 Base URL**。时间带偏移，业务日期无偏移，字段用 `snake_case`；客户端忽略新增响应字段，遇未知状态只读显示，不猜可写动作。

## M0 实现状态

本机服务（`apps/local`）已实现并带有 HTTP 集成测试的部分：会话引导、目标、任务（创建/改期/完成/恢复）、日程投影、手记、手写周期回顾、备份导出与导入预览/应用。智能体执行、连接器、worker、投递验收、模型相关端点是 M1+ 设计，**尚未实现**。

M0 导入导出与正文的简化偏差：

- 主路径是 `GET /v1/exports`，直接 `200` 返回完整可导入备份 JSON（`journal-backup-v1`），不实现正文中的 artifact/`backup_ref` 存储模型；兼容保留的 `POST /v1/exports` 同样直接返回备份 JSON。
- `POST /v1/imports` 直接接受备份 JSON 正文（上限 8 MiB），不支持 `source_ref`（返回 `422 unsupported_source_ref`）；格式暂只接受 `journal-backup-v1`（`daily-todo-v3`、`fieldwork-demo-v4` 待实现）。
- `POST /v1/imports/{id}/apply` 请求形状遵循正文：`expected_revision`、`fingerprint`、可选 `selected_refs`（格式 `goal:<id>`/`task:<id>`/`record:<id>`/`review:<id>`）。重复 apply 幂等返回原回执；ID 冲突与同周期回顾自然键冲突跳过不覆盖；悬空引用进入 warnings 并降级为空关联。

## M1 契约扩展（2026-12-10 评审确认，尚未实现）

为一期 agent 执行新增以下端点与字段：

| 扩展 | 用途 |
|---|---|
| `GET /v1/agent-runtimes` | 列出本机 runtime 探测结果（四态：`ok`/`missing`/`incompatible`/`unavailable`）。一期仅 DSH（专用 `journal` profile）；`unavailable` 是瞬时态不代表损坏 |
| `POST /v1/workspaces`、`GET /v1/workspaces` | 登记/列出本机 git 仓库 workspace；非 git 目录拒绝（422），重复登记幂等返回已有项 |
| `GET /v1/artifacts/{sha256}` | 按内容寻址读取产物（patch/输出尾部等文本）。内容寻址即授权边界，不可读任意路径 |
| `POST /v1/attempts/{id}/resolve` | 「待核对」attempt 的人工裁定，本期只有 `failed`；不自动启动替身 |
| acceptance 结构化 | `scheduleWork` 与 `WorkOrder.policy` 的 `acceptance` 从字符串改为**数组**：`{"criterion": "...", "verification_command": "..."（可选）}` |
| `Delivery.verification_report` | 服务亲自执行验证命令的报告（命令/退出码/耗时/输出 artifact 引用）；`Evidence` 增加 `layer` 字段（`fact`/`verification`/`agent_report` 三层标注） |

**完成判别三层结构**：交付里 `layer=fact` 的证据是服务收割的物理事实（diff/文件清单）；`layer=verification` 来自服务亲自执行的 `verification_command`（冻结在批准的计划版本内，agent 不可改写）；`layer=agent_report` 是 agent 自述，仅供参考。判卷永远是本人——session 结束不等于完成，agent 自述不等于事实。

## 谁能调用什么

- 本人：同源会话 Cookie，写操作还需 `X-CSRF-Token`。只读有相应会话即可。手动命令复用领域校验，不经过模型。
- 连接器：独立 Bearer，绑定来源、能力、目标。可以发现**被授予**的能力，提交事件/意图、查自己的运行；获额外授权才可读实体或变更。无权验收、撤销、改设置。
- Worker：另一个 Bearer，只能为票据绑定的工作单、attempt、计划版本提交 delivery。认领、工具调用、里程碑、暂存附件是受限本机内部通道，不开放给连接器。产物 `ref` 是受控句柄，不是可任意读取的文件路径。
- M3：配对本人私聊后，平台回调由适配器消费短期动作凭据，不发本人 Cookie，也不调用通用审批 API。详见[投递和确认](../design/agent-runtime.md)。

**重试约定。** 除 CloudEvent 使用 `(source,id)`，有请求体的命令都带 `Idempotency-Key`。按身份、具体操作/对象和键保存规范化正文摘要与原回执；同键异正文 `409`。先鉴权再取回执。`expected_revision` 在交付决定上指**关联任务**修订，`plan_version` 指客户端看到的工作单或意图计划版本；验收另需 delivery 版本。重试不得刷新旧版本号冒充新的本人决定。一次性凭据签发按端点说明例外处理。

**失败。** `400` 信封/语法错误，`401` 身份无效，`403` 能力/目标不符，`404` 找不到可见对象，`409` 状态、版本或键冲突，`410 cursor_expired` 须在现有授权内重建快照，`422` 字段/组合无效，`429` 按 `Retry-After` 秒数退避，`503` 服务暂不可用。业务收件后的失败在 Run 中查询。格式示例：

```json
{"error":{"code":"version_conflict","message":"委托已开工，请重新读取工作单。","retryable":false},"request_id":"req_18"}
```

列表使用不透明 `cursor` 与 `limit`（默认 50，最多 100）；`next_cursor=null` 表示本次分页结束。变更流即使暂无新项也返回当前检查点。快照最后一页才返回 `changes_cursor`。授权更改、游标过期时不能通过旧游标读出历史授权内容。

## 我来做：一通电话从待安排到完成

以下请求以已登录的本人身份发出，按前述约定提供 CSRF 和幂等键，不需要模型或 worker 身份。

1. **先记下。** `POST /v1/tasks`，正文 `{"title":"打电话核实报价","goal_id":"g_quote","executor":"me","planned_for":null}`。`201` 返回 `tsk_call`（示例 ID），`status=open`、`work_order_id=null`、`revision=1`。用 `GET /v1/tasks?unscheduled=true&executor=me&goal_id=g_quote` 找得到它，但日期日程中没有它。
2. **安排与延期。** `PATCH /v1/tasks/tsk_call` 传 `{"expected_revision":1,"planned_for":"2026-12-13","local_time":"10:00"}`。再用 `{"expected_revision":2,"planned_for":"2026-12-14"}` 延到周一。成功后同一 ID、原计划日仍为 13 日、现在为 14 日；未传的钟点仍为 10:00。显式清空日期则同时清空钟点。需要找遗留时用 `GET /v1/tasks?executor=me&status=open&planned_before=2026-12-14`：不包括无日期项。
3. **做完与误勾恢复。** `POST /v1/tasks/tsk_call/decision` 传 `{"expected_revision":3,"decision":"complete"}`。返回 Task 修订 4、`done` 和实际完成时间，不创建验收记录。原键重发返回同一回执。若误勾，另用新键传 `{"expected_revision":4,"decision":"reopen"}`，返回修订 5、`open`、`completed_at=null`；重新安排不需要另建任务。
4. **留下事实。** `POST /v1/records` 传 `{"goal_id":"g_quote","text":"客户确认运费另计","occurred_on":"2026-12-14"}`，回 `201` 及新记录 ID。月历当天可见这条手记，任务数不变。即使任务重新打开，这条事实仍在。
5. **自己写周结。** `POST /v1/reviews` 传 `{"period":"week","start":"2026-12-14","timezone":"Asia/Shanghai","mode":"manual"}`，只取得本地统计和回顾对象，不请求模型；再 `PATCH /v1/reviews/{id}` 提交 `expected_revision` 和 `final_text`。后续生成模型草稿不覆盖手写定稿。

**第二天如何找回？** 直接 `GET /v1/reviews?period=week&start=2026-12-14&timezone=Asia%2FShanghai`。`200` 展示原定稿；`404` 表示这周尚未写，不是要自动调用模型。设计稿第二版把创建回顾时省略 `mode` 的默认值从 `draft` 改为 `manual`；要模型草稿的调用方须明确传 `draft`。一个周期只对应一个回顾 ID，首次创建 `201`，已有对象 `200`；同键重试仍按原回执返回。

## 交给智能体：周六创建开发委托

`GET /v1/agenda?from=2026-12-07&until=2026-12-14&timezone=Asia%2FShanghai&executor=agent&goal_id=g_export`。周六 0 项仍可选；执行者筛选只过滤任务，手记不计入安排数。本人 `POST /v1/tasks`：

```json
{"title":"修复 CSV 空表导出","goal_id":"g_export","executor":"agent","planned_for":"2026-12-12","local_time":null}
```

`201` 返回 Task（例 `tsk_12`、`work_order_id=wo_12`）。先 `GET /v1/work-orders/wo_12` 读取草案版本；本人核对执行地点为本机、输入范围/工具和预算后，`POST /v1/work-orders/wo_12/schedule`：

```json
{"plan_version":1,"scheduled_at":"2026-12-12T09:00:00+08:00","timezone":"Asia/Shanghai","template":"development","execution_location":"local","input_refs":["workspace:export@base1"],"allowed_tools":["workspace.edit","check.export"],"acceptance":[{"criterion":"空表仍输出表头","verification_command":"npm test -- --grep export"},{"criterion":"回归结果附在汇报中"}],"max_seconds":900,"max_model_calls":3,"cost_limit":{"currency":"CNY","minor_units":500},"late_window_seconds":0}
```

`200` 的 `plan_version=2` 才代表这版获准开工。08:50 改排 14:00 时提交完整新计划、当前版本和**新**幂等键；若 09:00 已认领返回 `409`，UI 重读，不声称已改期。若机器关机且迟到窗口为零，恢复时显示 blocked 而不是补跑。

## 交给智能体：开发与办公都只交证据，由本人验收

开发 worker `POST /v1/work-orders/wo_12/deliveries`（散列为示例）：

```json
{"attempt_id":"att_1","plan_version":2,"summary":"空表保留列名","artifacts":[{"ref":"artifact:patch1","label":"基于 base1 的 diff","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}],"evidence":[{"criterion":"空表输出表头","layer":"verification","result":"passed","detail":"npm test -- --grep export 退出码 0","source_refs":["artifact:vr_out1"]},{"criterion":"回归结果附在汇报中","layer":"agent_report","result":"passed","detail":"agent 自述已附","source_refs":["check:empty1"]}],"verification_report":[{"criterion":"空表输出表头","command":"npm test -- --grep export","exit_code":0,"duration_ms":8320,"output_ref":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","executed_at":"2026-12-12T09:14:32+08:00"}]}
```

另一份办公委托使用 `office` 模板，只授权 `materials.read` 和 `draft.write`。对应 worker 也用同一路径（工作单换为 `wo_report`），上交的是草稿而非发送回执：

```json
{"attempt_id":"att_report","plan_version":2,"summary":"三份纪要已整理；预算数字待核实","artifacts":[{"ref":"artifact:report1","label":"周报草稿","sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}],"evidence":[{"criterion":"每项进展附出处","layer":"agent_report","result":"passed","detail":"完成事项引自纪要第 2 段","source_refs":["material:m1#p2"]},{"criterion":"预算数字有来源","layer":"agent_report","result":"unverified","detail":"原纪要未提供金额，未填数字","source_refs":[]}],"verification_report":[]}
```

`201` 返回 delivery ID 与版本。工作单为 `awaiting_review`，不是完成。本人读详情得到当前 `task_revision=2`，`POST /v1/deliveries/del_1/decision`：

```json
{"delivery_version":1,"expected_revision":2,"decision":"accept"}
```

```json
{"task_id":"tsk_12","task_revision":3,"order_status":"accepted","record_id":"rec_accept1"}
```

同键同正文重试回同一 `rec_accept1`。接受旧版但此前未成功 → `409`，不能替新版签字。换成 `reject` 则回 `rejected`、`record_id=null`，不创建下一次尝试。个人任务走 `/tasks/{id}/decision`，拿智能体任务 ID 调用该端点同样会失败。

## 外部接入：面试结果重发，接入方拿到可追溯回执

本人先配对来源并启用受限模板：只匹配第一轮且 `outcome=passed`，在 `g_job` 新增一条事实和一条相关未排期待办。连接器 `POST /v1/events` 用 `Content-Type: application/cloudevents+json`：

```json
{"specversion":"1.0","type":"interview.result.v1","source":"urn:local:interviews","id":"interview-884-result-1","time":"2026-12-08T18:30:00+08:00","data":{"interview_id":"884","company":"北辰科技","round":1,"outcome":"passed","occurred_on":"2026-12-08"}}
```

```json
{"run_id":"run_042","status":"queued","status_url":"/v1/runs/run_042"}
```

这是 `202`。相同信封重发十次仍查同一个 run；结束后重发返回 `200`，同 ID 改结果返回 `409 event_conflict`。接入方用配对令牌 `GET /v1/runs/run_042`：

```json
{"run_id":"run_042","status":"succeeded","rule_id":"r_pass","results":[{"action":"record.create","id":"rec_031","goal_id":"g_job","occurred_on":"2026-12-08","href":"/v1/records/rec_031"},{"action":"task.create","id":"tsk_052","goal_id":"g_job","planned_for":null,"related_record_id":"rec_031","href":"/v1/tasks/tsk_052"}]}
```

收件令牌能查本次结果引用，不自动获得两个 `href` 正文的读取权。若只有「感觉不错」的文本，不能生成「通过」事实。先预览再批准的自由文本使用 `/v1/intents`，不是伪造结构化事件。
