# Multica 源码走查：日程手记该借什么

2026-12-07 · 对照日程手记 PRD v0.2。固定样本：[multica-ai/multica @ 9a16c75](https://github.com/multica-ai/multica/tree/9a16c75f750e14a56d101cf9d90b39675e740cc7)。以下是对服务、调度器、daemon、收件箱和飞书绑定代码及部分测试的静态阅读，未部署 Multica，未执行其测试，未验证生产表现。链接锁定提交；「建议」是我们的设计，不是对方已提供的手记功能。

## 结论：借执行机制，不借业务对象

版本说明：以下保留 v0.2/v0.3 时的研究语境。文中涉及 Neo 的映射仅供未来参考；[主 PRD v0.4](../PRD-agent-journal.md) 的首版只使用自配模型 API 与本地执行器。

Multica 与我们的共同问题是「谁来执行、成果交给谁」。按主 PRD v0.3，手记不预设多数任务由谁做：本人执行和「Agent 执行、本人验收」都是一等形态。**区别在委托粒度：每项个人计划可独立选择执行者、开工时刻、运行地点与验收条件。** 创建“准备二面”不自动代做；明确委托“明早整理二面资料”则应按计划派工。运行成功、交付待审、本人接受是三件不同的事。

建议沿用 `Goal / Task / Record / Review`。`Run` 仅描述系统替我做的一次操作。例如外部结果触发“记一面通过 + 建二面准备待办”：Run 已成功、Record 已存在、Task 仍未完成，三件事同时成立。成功标准不是少一个界面，而是用户和接入方都不会把三者混淆。

## 五条可落地的源码证据

| 业务线 | Multica 实际做了什么 | 手记如何采用 / 不采用 |
|---|---|---|
| 用户意图 → 执行准入 | [`resolveIssueRun`](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/handler/issue_trigger.go#L126-L174) 对非 Agent/Squad 归属直接返回；抑制执行、拒绝、派发分别产生状态与原因。[预演入口](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/handler/issue_trigger.go#L299-L354) 对拟议变更计算触发结果。 | **M1 借判定，不借派工。** 规则预演和提交共用一个判定器，输入源、规则版本、权限和当前任务修订；预览显示「会新增一条记录和一项待办」或「仅记录，不触发」。提交时再判一次。预演不是授权；用户依旧在同一张卡确认。 |
| 外部事件 → 可靠写入 | [Webhook 接收和回执](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/handler/autopilot_webhook.go#L314-L345)区分 delivery、准入和后续派发；[重复投递分支](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/handler/autopilot_webhook.go#L450-L507)复用已有投递信息。[恢复逻辑](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/service/autopilot.go#L317-L386)专门处理 issue/run 已提交、下游任务还未入队的窗口。 | **M2 直接借业务语义，简化实现。** 我们的 Event 就是收件凭据，无需照建同名表。SQLite 以 `(source,id)` 去重，恢复时找原 Run；Record、Task、结果引用及变更流在同一事务提交，优先消除这个裂缝。保留自己的 `202` 契约，不为模仿上游改 HTTP 协议。 |
| Neo / 自带 API → 执行回执 | [daemon 终态报告格式](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/daemon/terminal_report_queue.go#L35-L55)有版本且不保存鉴权 token；[入队与原子写](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/daemon/terminal_report_queue.go#L214-L290)和[启动重放](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/daemon/terminal_report_queue.go#L800-L859)把「执行结束」与「对方收到」分开。 | **M1 借回执重放，不复制 daemon。** 上游是向控制面报终态；我们反向应用于 Neo 结果回本机。存 `(本地 run_id, 连接身份, Neo run_id, 计划版本, 提交回执)`。重连取原结果，不另开云 Run；换账号不重放旧结果。自带 API 若没有远程 Run 可查询，就标明推理结果未知，不假装有 Neo 的恢复能力。两条路都不能重复写入手记。 |
| 到点 → 逾时回访 | [`DispatchAutopilotForPlan`](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/service/autopilot.go#L488-L546)以触发器和**原定 UTC 时刻**寻找已有运行，遇到半成品会尝试修复，而非见到运行行就报成功。[长暂停测试](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/scheduler/jobs_autopilot_long_pause_test.go#L31-L74)检查分钟级计划停了 18 小时或三天后，只返回一个最近的计划点。 | **M3 借发生实例，不照搬补跑策略。** 以 `(提醒计划ID, 原定UTC时刻, 阶段)` 唯一标识一次发送；显示时间仍遵从用户时区。「提醒」和「追问」是不同阶段。重启先看任务是否仍需处理，错过多个周期合并摘要；已完成不补问。远端投递结果未知且渠道不能去重时，不自动重发。这不是端到端恰好一次送达的承诺。 |
| IM 身份 → 本人确认 | 飞书 [`RedeemAndBind`](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/integrations/lark/binding_token.go#L146-L199)在同一事务消费 token、校验成员并绑定身份，失败可回滚。[Inbox `Deliver` / `Deferred`](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/server/internal/inbox/deliver.go#L35-L85)先看偏好/资格，再建收件项；事务内可把广播延迟到提交后。`Deferred` 是内存中的延迟广播，不是持久 IM 发件箱。 | **M3 借配对和提交顺序，另做动作确认。** 绑定的是「我的私聊」，不引入组织成员。配对成功只回答“是谁”，不回答“同意改哪条任务”。卡片另绑定 occurrence、task revision、允许动作和有效期。手机点完成后电脑点旧卡改期，应返回「已处理」。本地提交后才报完成；采用持久发件箱应对提交后、发送前崩溃。不能把上游身份绑定误读为已有此业务闭环。 |

## 推荐的第一个验证切片

**先做一条不依赖模型质量的可靠链，再接 LLM。** 这不是改换 Neo 或自带 API 的产品方向，而是先把两种模型最终都要用的提交路径测清楚。

1. 用本机测试连接器提交一个结构化 `interview.result.v1`；只授权「找工作」下新增记录、建未排期待办。预演显示两项影响；未知目标或未获授权时零写入，并说明原因。
2. 在三个边界模拟中断：收件后、执行前；本地提交后、回 HTTP 前；云端规划完成后、本机批准前。重启后按旧 ID 查询，分别应为「继续原运行」「返回原有两条实体」「仍待本人确认」。对应 PRD A2/A4/A9；这比只验证“API 返回成功”有价值。
3. 在同一套动作上挂 Neo / 自定义 API，再挂一个 IM 渠道。用可控时钟测「15:00 提醒、15:20 网页已完成、15:30 不发追问」和「宽限期内未动、手机确认、电脑旧卡不覆盖」。对应 A11/A12/A14；对照活动簿能说明**为什么没发**，而不仅能看到发过什么。

**派工建议的适用范围：** 表中的“不借派工”仅指普通记录与本人待办不按团队分配自动起跑。对明确委托，借鉴认领、运行回执和交回审核；另建本地隔离工作副本或使用经验证的云执行器，这是开发场景所必需。上面的面试案例用于验证事件写入，不替代主 PRD §7.1 的定时交付验收。

**明确不引入：** 团队看板、席位、多租户资源池，或为了兼容上游而增加一套 PostgreSQL/Go 后端。未来接 Multica 优先验证独立、可撤销的连接器，不依赖其私有数据库或内部 handler；尚未验证开箱互通。

## 「可用」不等于可以无条件复制

固定版本的 [LICENSE（Part I 与 Part II）](https://github.com/multica-ai/multica/blob/9a16c75f750e14a56d101cf9d90b39675e740cc7/LICENSE) 是 **Multica License**：Apache 2.0 文本附加条件，并非单纯 Apache-2.0。它区分内部使用、公开分发源码和对第三方提供托管服务；即使免费，面向第三方托管也有限制。UI 品牌、非 UI 归属声明及再分发条款需分别核对，`server/ee/`、`packages/ee/` 另有商业许可。我们的仓库公开并不等于运营托管服务，也不自动豁免源码再分发义务。

**本次决策：只采纳机制、独立实现，不复制源文件或 UI，不新增依赖。** 如果以后确实要嵌入或托管 Multica，再按当时版本、具体目录和发行方式做授权核查。本次结论不依赖其线上可用性，也不代表两个项目已经联调。


## 补充：Agent 执行的 UI 呈现（2026-12-08 走查 README 与官方文档）

源码同源快照保留在 `tmp/multica-src/`（部分解压，含 README 与 docs）。以下摘自 [README](https://github.com/multica-ai/multica/blob/main/README.md) 与 [`assigning-issues` 文档](https://multica.ai/docs/assigning-issues)，已应用于工作台 Demo v3：

| Multica 的做法 | 我们的采用 |
|---|---|
| 不用百分比汇报进度。执行日志是**逐条带时间戳的工具调用与命令**，可回放（"Replay every tool call, command, and error, timestamped"） | 杀掉大进度条和百分比。执行中卡片改为**阶段步进器 + 带时间戳的活动流水**，最新一条高亮，历史可折叠 |
| Agent 是有名字的**队友身份**（assignee），不是功能按钮；它"捡起 issue、沿途汇报、交回评审" | Agent 在「我的工作」之外有独立 lane：「Agent 的工作」，统一深色身份与 AG 字标，任何视图里 agent 任务都是深色反白，一眼可辨 |
| 状态即位置：agent 开工把 issue 移到 In Progress，交付移到 In Review；**"A run ending does not complete the issue by itself"** | 工作台按生命周期排成流水线三列：**已排期 → 执行中 → 待验收（轮到你）**。交付物只在验收列出现，验收后才计入完成 |
| Inbox 哲学："Get pinged when an agent needs a call, not for every step" | 页眉计数只提示三件事：等我做 / 执行中 / 待验收。逐步过程不进通知 |
| 执行中允许 steer（回复插入当前 run） | 首版不做。用户明确暂不考虑复杂的反复通信 |
