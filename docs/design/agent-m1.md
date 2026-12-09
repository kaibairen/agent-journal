# Agent 执行实现设计（M1a 意图预览 + M1b 开发委托）

本文是 M1 的实现级设计，供评审。原则性约束（批准边界、凭据边界、验收语义）以 [agent-runtime.md](agent-runtime.md) 和 [domain.md](domain.md) 为准，本文不重复，只补充**怎么做**。接口形状以 [openapi.yaml](../api/openapi.yaml) 为准；本文发现的契约缺口集中在「契约缺口」一节列出，评审通过后才改契约。

## Part 0 · 范围与决策记录

**本期做：** M1a 意图预览（模型只提议、本机复核、取消零写入）；M1b 一项开发委托（git worktree 中由本机 coding agent CLI 执行，本人验收 diff 与证据）。

**本期不做：** 停止按钮、显式返工 UI（退回就是终点，重跑需新建计划）、办公模板、连接器/事件、IM、多任务并行执行（调度器串行认领，一次只跑一个委托）。

### 决策记录

| # | 决策 | 否决的备选 | 理由 |
|---|---|---|---|
| D1 | 执行委托 = 唤起本机 coding agent CLI（codex / cursor-agent / doubao），服务直接派生子进程 | 自建模型循环（原 architecture 的 worker 协议）；调用远程托管 agent 服务 | 用户明确选择；CLI 自带模型接入、工具使用和会话管理，自建循环是重复发明。CLI 子进程天然承担隔离执行单元角色 |
| D2 | M1a 意图预览走用户自配的 Chat Completions 兼容端点（直连 HTTPS） | 复用 agent CLI 做意图解析 | 意图解析是轻量结构化提取（秒级、低成本），agent CLI 为重任务设计，启动慢且输出契约不稳定。开发计划原文亦如此安排 |
| D3 | 工作副本 = 裸仓缓存 + `git worktree`，批准时冻结基线 commit hash | 复制目录；直接在本人工作树操作 | Multica 验证过的形态；worktree 轻量、diff 干净、绝不碰本人工作树 |
| D4 | 串行执行：同一时刻最多一个 running attempt | 并发执行多个委托 | 个人单机场景一天委托数量少；串行消灭资源争抢和大部分竞态，简化超时与对账逻辑。调度器结构不排除未来放宽 |
| D5 | 模型 Key 存 macOS Keychain（`security` CLI），库中只存引用 | 数据目录加密文件；明文存库 | 设计与 PRD 承诺 OS 凭据库；macOS 是当前唯一目标平台。降级路径见 Part 5 |
| D6 | agent CLI 的鉴权完全交给 CLI 自己（codex login、CURSOR_API_KEY、doubao login），本服务不保管、不转发 | 服务代管 CLI 的凭据 | CLI 鉴权形态各异且会演化；服务只需要知道「该 runtime 当前可用/不可用」 |
| D7 | 产物 = `git diff` 全量 patch + 证据清单，内容寻址存储 | 复制改动文件树；只存摘要 | diff 是最小完整证据：可渲染、可复核、可重放检验。大文件（二进制/超阈值）降级为文件清单 + 散列 |
| D8 | 沙箱依赖 CLI 自带能力（codex 的 OS 级 sandbox 等），服务侧额外做进程树回收与超时，**不声称实现了未验证的隔离** | 自研 sandbox-exec profile 作为第一道防线 | macOS sandbox-exec 已 deprecated 且配置复杂；codex 的 sandbox 有 OS 级强制（厂商文档，待 S1 实测）。诚实标注比虚假安全感重要 |

## Part 1 · 执行适配层（agent runtime adapter）

### 三家 CLI 的能力现状

| 能力 | codex | cursor-agent（`agent`） | doubao |
|---|---|---|---|
| 安装 | npm `@openai/codex`（本机 `~/.codex/auth.json` 存在但 CLI 不在 PATH，需修复） | Cursor 内启用或独立安装（本机未启用） | npm `@bytedance/doubao-cli`（官方持续更新，支持 macOS ARM64） |
| 非交互执行 | `codex exec "prompt"`，stdout 出最终结果，stderr 出进展（**文档声称**） | `agent -p "prompt"`，print 模式（**文档声称**） | `doubao -p "prompt"`（**文档声称**） |
| 结构化输出 | JSONL 事件流（`--output-format` 类选项，**文档声称**） | `--output-format json` 单对象 / `stream-json` NDJSON 事件流，含 session_id、duration_ms（**官方文档**） | 未查明，**待刺探** |
| 写操作开关 | `--sandbox workspace-write` + `--ask-for-approval never` | `--force`（无此开关 print 模式只提议不修改） | 未查明，**待刺探** |
| 沙箱 | OS 级强制：写限制在 workspace、默认无网络（**厂商文档声称，待实测**） | `--sandbox enabled`，细节**待查明** | 未查明，**待刺探** |
| 会话续跑 | 支持 resume（**文档声称**） | `--output-format json` 返回 session_id 可续（**官方文档**） | `/resume` 历史会话（交互模式，**文档声称**） |
| 鉴权 | 自带 login / API key | `CURSOR_API_KEY` 或 login | 扫码登录（豆包/飞书 App） |

**设计含义：** codex 的沙箱文档最完整，作为**首选 runtime**；cursor-agent 结构化输出最规范，作为**第二 runtime**；doubao 是用户点名方向但无头能力细节最少，列为**第三候选**，S1 刺探后决定顺位。适配器接口必须让三家都能接入，且 runtime 不可用时委托进入 `blocked` 而非失败崩溃。

### 适配器接口

接口形状参照 Multica 的实现验证过的形态（`tmp/multica-full/server/pkg/agent/agent.go`：全部 20 家 CLI 共用一个 `Backend.Execute → Session` 接口，差异关在各自适配器内部）：

```text
interface AgentRuntime {
  probe(): RuntimeInfo            // 是否安装、版本、鉴权状态（可用/需登录/未知）
  invoke(spec: InvokeSpec): RunningHandle
}

interface InvokeSpec {
  workdir: string                 // worktree 路径
  briefFile: string               // 任务简报在工作区内的相对路径（见 Part 2「简报双层投递」）
  prompt: string                  // 简短的本轮指令，经 stdin 传入（见下）
  sessionRef: string | null       // 续跑引用（本期不使用，预留）
  outputLog: string               // 服务侧落盘的原始输出路径
  env: Record<string, string>     // 最小环境：不含本人 shell 的无关变量
  timeoutSeconds: number
}

interface RunningHandle {
  pid: number
  events(): AsyncIterable<RuntimeEvent>  // 里程碑级：started/progress/finished/failed
  terminate(): Promise<CleanupResult>    // 进程树回收，返回清理确认
}
```

约束：

- **服务不解析 CLI 的内部思维链**，只提取里程碑级事件（开始/进度心跳/完成/失败）与最终结果文本（用作 delivery 摘要的输入）。遵守 agent-runtime.md「不存内部思维链」。
- 原始输出**完整落盘**到任务目录（`output/`），既是证据也是解析失败时的排查依据；落盘文件不进 delivery 正文，只以引用形式存在。
- **prompt 经 stdin 传入，不走命令行参数**（Multica 对 qwen 的实测做法，`pkg/agent/qwen.go`）：避开 argv 长度限制与 shell 转义问题。各 CLI 的 print 模式大多支持 stdin 读入 prompt，S1 刺探逐一验证；若某家只支持参数传入，则适配器内部用数组式 spawn（不经 shell）传入并记录该差异。
- **不支持 custom_args**。Multica 为此维护了一份近 20 个 flag 的黑名单（`-p`/`-o`/`-m`/`--yolo`/`--approval-mode` 等）防止用户覆盖 prompt 通道与权限模式——我们 M1 直接不开放自定义参数，天然免疫；将来开放时必须实现同等防护。
- 环境变量最小化：PATH、HOME、TMPDIR（任务私有临时目录）、CLI 必需的鉴权变量引用。**不继承**本人 shell 的任意环境。
- stderr 单独捕获定长尾部（如 8 KiB），进入活动簿前经脱敏（Multica 在 stderr 中观察到过 auth 诊断信息）。

### 失败分类与映射

| 探测/执行结果 | work order 状态映射 |
|---|---|
| runtime 未安装/未登录（probe 失败） | 认领时 `blocked`，活动簿注明原因；UI 引导修复后本人重新批准排期 |
| 进程启动失败（spawn error） | `failed`，可重新排期 |
| 总超时或 idle 超时，进程树已回收 | `failed`，保留 partial 输出与已产生的 worktree diff 供本人查看 |
| 进程退出码非零 | `failed`，stderr 摘要入活动簿 |
| 退出码零但输出不可解析 | `awaiting_review` 但证据标 `unverified`，摘要注明「结果解析失败，请人工核对 worktree 产物」 |
| 服务重启后进程不存在且无落盘终态 | `待核对`（UI 展示，非新状态枚举）：本人确认后手动标记 failed 或重新排期——**不自动启动替身** |

### 参考实现

本部分机制以 Multica 开源实现为对照（完整源码已克隆至 `tmp/multica-full/server/`，项目缓存，开发完成后清理）：

- 统一适配器抽象：`pkg/agent/agent.go`（`Backend.Execute → Session`，20 家 CLI 一个接口）；
- 简报文件逐家映射与非破坏注入：`internal/daemon/execenv/runtime_config.go`；
- 每轮 prompt 模板：`internal/daemon/prompt.go`；
- 进程组管理、温池、清理确认：`pkg/agent/codex_process.go`；
- stdin prompt 与参数黑名单：`pkg/agent/qwen.go`；
- 真实录制驱动解析：`pkg/agent/testdata/`。

学其机制不抄其代码（Go → TypeScript 重写，且我们的协调面在单进程内，省去其跨进程架构的复杂度）。

## Part 2 · 工作区与基线

### workspace 登记

- 本人在批准委托时选择（或新建）一个 workspace 登记项：本机 git 仓库的**绝对路径** + 显示名。库存路径的 realpath 解析结果，拒绝符号链接越界。
- 登记时验证：路径存在、是 git 仓库（`git rev-parse`）、当前有可用分支。非 git 目录**拒绝登记**（本期无办公模板，没有非 git 执行场景）。
- `input_refs` 的 `workspace:<name>@<baseline>` 引用此登记项；baseline 在批准时解析冻结为具体 commit hash，不是分支名。

### 执行副本

```text
数据目录/
  repos/<workspace-id>.git/        # 裸仓缓存（git clone --bare 或 git fetch 更新）
  tasks/<attempt-id>/
    worktree/                      # git worktree add，基于冻结基线的 detached HEAD
    output/                        # CLI 原始输出、结构化事件流
    artifacts/                     # 交付产物（diff patch、文件清单）
    meta.json                      # 尝试元数据：pid、启动时间、runtime、计划版本
```

- 裸仓缓存按 workspace 复用；每次认领前 `git fetch` 并校验冻结基线存在于仓库中（不存在 → blocked，提示基线丢失）。
- worktree 使用 detached HEAD 指向冻结基线；执行结束后**在 worktree 内提交全部改动到临时分支**（`refs/journal/<attempt-id>`，服务代执行 `git add -A && git commit`，不是 CLI 的行为），使 `git diff <baseline> <temp-branch>` 完整覆盖含未跟踪文件的改动。
- 产物 patch = 上述 diff 全量；超过 512 KiB 或含二进制时，patch 截断标注，另存「改动文件清单 + 每个文件的 sha256 + 大小」。
- 验收后或终止后，worktree 保留至 delivery 决策落地；GC 策略：accepted/rejected/failed 后保留 7 天供复查，之后 `git worktree remove` 并压缩归档 output。裸仓缓存保留。

### 简报双层投递（替代单一 prompt 模板）

此机制取代原「单一 prompt 模板」方案，来自 Multica 源码验证过的做法（`server/internal/daemon/execenv/runtime_config.go` + `prompt.go`）：

**持久层——任务简报文件写入 worktree**，使用各 CLI 原生会读取的文件名：

| runtime | 简报文件 |
|---|---|
| codex / cursor-agent / 多数 CLI | `AGENTS.md` |
| qwen 系（将来接入时） | `QWEN.md` |
| doubao | S1 刺探确认其原生上下文文件名，未确认前用 `AGENTS.md` |

内容大纲（模板版本化存库 `prompt_template_version`）：

```text
你在一个 git 仓库的隔离工作副本中工作。
任务：<task.title>
验收标准（逐条自检并在最终汇报中说明每条结果）：
<acceptance 逐条>
约束：
- 只允许修改当前目录内的文件；不要访问或修改其他路径。
- 不要执行 git commit/push/checkout/reset 等修改仓库历史的命令。
- 不要读取 SSH key、浏览器数据等隐私文件。
- 完成后输出最终汇报：每条验收标准的结果（通过/未通过/无法验证）+ 改动概述。
```

**关键写入规则——标记块注入，绝不覆盖用户已有内容**（Multica 曾因无脑覆盖用户仓库的 CLAUDE.md 出过事故 MUL-2753，修复后机制如下，我们直接采用）：

- 文件不存在 → 创建，内容仅为标记块；
- 文件已存在（含仓库自带的 AGENTS.md）→ 在原内容后**追加** `<!-- journal-runtime-managed:start -->` … `<!-- journal-runtime-managed:end -->` 标记块；
- 任务结束清理时按标记块精确移除，恢复原文字节；文件原本不存在则删除整文件；
- 重复执行同一 worktree（重启接管等）时替换标记块内容而非追加，文件不无限增长。

**每轮层——stdin 短 prompt**，只携带本轮指令与简报文件位置：

```text
阅读当前目录下的 <briefFile> 并完成其中描述的任务。退出前必须按验收标准逐条汇报。
```

分层理由：简报文件在续跑、接管、人工复查时都可复读；stdin prompt 保持简短，避免长文本在进程通道间传递的损耗差异。

## Part 3 · 调度与认领

### 调度器形态

本机服务内的调度循环：每 5 秒一个 tick（测试可注入时钟），扫描 `status='scheduled' AND scheduled_at <= now + 0` 的工作单。串行执行（D4）：存在 running attempt 时跳过认领。

### 认领事务（线性化点）

```text
tx:
  1. SELECT work order WHERE id=? FOR UPDATE 语义（SQLite 写锁天然串行）
  2. 校验：status='scheduled'、plan_version 与派发键一致、当前无 running attempt
  3. 校验 runtime probe 可用（probe 结果有 60 秒缓存，避免每 tick 起进程）
  4. INSERT attempt（id、order_id、plan_version、claim_key、runtime、状态 running、started_at）
     claim_key = (order_id, plan_version, scheduled_at) 唯一约束
  5. UPDATE work_order status='running'
commit 后才执行：
  6. 准备 worktree（fetch、add worktree）——失败则 attempt 标 failed
  7. spawn CLI 子进程，记录 pid 到 meta.json 与 attempt 行
```

**worktree 准备在事务外的后果处理：** 步骤 6/7 失败时写失败结果并回收状态；服务在步骤 6/7 中途崩溃 → 重启对账（见下）。

### 改期竞态（A18）

`scheduleWork`（改期/重新批准）在事务中校验 `status IN ('draft','scheduled')` 且 plan_version 匹配；认领先发生则改期 409。由于 SQLite 写锁串行，两个事务不存在交错——先提交者赢。

### 重启对账

服务启动时扫描 `status='running'` 的 attempt：

1. 读 `meta.json` 的 pid；进程存在且 cmdline 匹配 runtime CLI → 接管继续监听（不杀不重启）。
2. 进程不存在但 `output/` 有完整终态标记 → 按终态结算（补登记 delivery）。
3. 进程不存在且无终态 → attempt 保持 running 但 UI 标「待核对」；本人手动裁定（标 failed / 重新排期）。**永不自动启动替身**。

### 超时分层

| 层 | 值 | 到期动作 |
|---|---|---|
| 总时限 | 批准时 `max_seconds`（契约必填） | 杀进程树，标 failed |
| idle watchdog | 无新输出 10 分钟（首版固定值） | 杀进程树，标 failed |
| 启动握手 | spawn 后 30 秒无任何输出 | 不杀（可能是模型排队），只记录里程碑；由 idle 层覆盖 |

进程树回收（吸收 Multica #4520 事故教训：只杀直接子进程会让 CLI 拉起的孙进程泄漏）：

- spawn 时置独立进程组（Node：`detached: true`），terminate 时**向整个进程组**发信号，先 SIGTERM、5 秒后 SIGKILL；
- 回收等待加上界（WaitDelay 语义）：孙子进程握着管道不放手时，`wait` 不得无限挂起，超时按已终止结算并记录 `cleanup_incomplete` 证据；
- **清理确认是结果的一部分**：attempt 终态落库前必须拿到进程组退出确认；拿不到的标 `cleanup_incomplete` 并在验收 UI 明示「可能有残留进程」，不静默略过；
- spawn 失败或进程组创建失败：attempt 直接 failed，不留半启动状态。

## Part 4 · 交付与验收

### delivery 生成

CLI 正常退出后，服务（不是 CLI）执行：

1. worktree 内 `git add -A && git commit` 到 `refs/journal/<attempt-id>`（允许空提交——无改动也是合法结果，证据会说明）。
2. `git diff <frozen-baseline> refs/journal/<attempt-id>` 全量 patch → 存 `artifacts/`（内容寻址：sha256 即文件名）。
3. 从 CLI 最终输出解析验收自检（逐条 passed/failed/unverified）；解析失败则全部标 `unverified` 并注明，**不伪造 passed**。
4. 组装 delivery：版本 1（本期一attempt一交付，重跑是新 attempt）、摘要（CLI 最终汇报截取前 2000 字符）、artifacts 引用、evidence 清单。
5. 事务写 delivery + work order `awaiting_review` + attempt finished。

### 产物存储

`数据目录/artifacts/<sha256前2位>/<sha256>`，写入即算散列校验，入库只存引用与大小。读取走 owner session 的受控接口（`GET /v1/artifacts/{sha256}`——**契约缺口，见 Part 9**），不接受任意路径。

### 验收 UI

智能体任务详情面板升级（现有只读展示的基础上）：

- `draft`：批准表单——workspace 选择、验收标准、时间、预算逐项展示，本人明确批准（scheduleWork）。
- `scheduled`：开工时间与 runtime；开工前可改期。
- `running`：里程碑时间线（无思维链）、已运行时长。
- `awaiting_review`：diff 渲染（语法高亮 patch 视图，逐文件折叠）、证据清单（每条验收标准的结果与来源）、CLI 汇报全文、接受/退回按钮。
- `accepted/rejected`：终态展示与关联手记链接。

接受 → decideDelivery 契约语义：单事务写任务完成 + 唯一手记 + 回执；**不执行 git merge/push**——diff 只是证据，是否应用到本人仓库由本人决定（UI 提供「复制 patch 应用命令」的便捷复制，但不代执行）。

### 验收后的 workspace 状态

worktree 在决策后进入 GC 倒计时；本人决策前删除 worktree 不影响验收，因为 diff 已落 artifacts。

## Part 5 · M1a 意图预览

### 模型连接与 Key 存储

- `model_connections` 表：id、base_url、model_id、显示名、创建时间、最近测试结果（脱敏）。
- Key 存 macOS Keychain：`security add-generic-password -s "agent-journal" -a "<connection-id>" -w <key>`；读取用 `security find-generic-password -w`。库中不存 Key 任何部分。
- 降级路径：Keychain 写入失败时允许存数据目录下的 `keys/<id>`（权限 0600），UI 明确警示「未使用系统凭据库」；不出现明文进数据库的路径。
- `testModel` 分别报告：鉴权（401）、协议/工具调用能力（探测 `tools` 参数支持）、网络错误、额度——不静默换提供商。

### 意图 run 生命周期

```text
intent_runs: queued → planning → needs_approval → applying → succeeded
                   ↘ failed / cancelled / rejected（终态）
```

- 提交（submitIntent）：事务写 run + 输入快照（text、view、goal、date、timezone、模型连接 id 与版本），返回 202 回执。幂等键重放返回同一 run。
- planning：服务后台调用模型适配器。工具集首版只有两个：`task.create`（title/goal_id/planned_for/executor/me-or-agent）、`record.create`（text/goal_id/occurred_on）。日期语义约束写进 system prompt（「周五」相对 view context 的日期；未说明日期保持 null）。预算：最多 3 次请求、8 个写动作、每次 30 秒、瞬时失败重试 1 次计入总数。
- 工具参数管道：JSON schema 校验 → 权限校验（不扩大授权：goal 存在、executor 合法）→ 生成 Plan（版本 1，含每条动作的渲染预览）。模型输出超额动作直接截断并在 plan 标注。
- needs_approval：本人在预览卡看到每条动作的自然语言渲染（「在找工作项目下创建任务：准备简历，排到周五」）。
- decideRun approve：事务再校验 run 状态与 plan_version，然后**逐条动作在同一事务内**调用现有领域命令（createTask/createRecord）——全成或全败。写结果引用（task/record id 与 href）。
- reject/cancel：终态零写入。`clarifyRun`（补充输入）生成新 plan 版本，旧版不可再批。undo：在当前修订匹配时写补偿变更（新建的任务删除/还原），不抹历史。
- 崩溃恢复：planning 中崩溃 → 重启时 run 标 failed「推理结果未知」（PRD 要求，不盲重放）；applying 中崩溃 → 重启查事务收据：SQLite 事务原子性保证要么全成要么全败，按结果结算。

### UI 集成

工作台顶部（工具栏「新建任务」旁）加意图输入框：自由文本 → 提交后轮询 run 状态 → needs_approval 弹出预览卡（逐条动作、目标项目、日期依据）→ 批准/拒绝。无模型连接时入口显示「先去设置模型」并跳设置页。预览卡样式遵守既有视觉系统（暖纸、墨绿、扁平）。

### 中文样例测评集

`tests/fixtures/intent-samples.zh.jsonl`：30+ 条，每条形如 `{"text": "周五下午提醒我打电话给客户", "view_context": {...}, "expect": {"actions": [...], "rejects": [...]}}`，覆盖：相对日期、无日期保持空、项目归属、记录与任务混合、越权请求（「导出所有数据」应拒绝）、含糊输入（needs_input）。样例报告作为 A1/A6 验收输入。

## Part 6 · 数据模型（migration v2）

| 表 | 关键字段与约束 |
|---|---|
| `model_connections` | id、name、base_url、model_id、key_location（`keychain`/`file`）、last_test（JSON 脱敏）、created_at |
| `intent_runs` | id、status、input_text、context（JSON）、connection_id、plan_version、error_kind、idempotency 唯一 `(principal,operation,key)` 复用现有 receipts 表、created_at/updated_at |
| `run_plans` | id、run_id、version、actions（JSON 数组：动作类型+参数+渲染文本+来源依据）、model_meta（用量、请求次数）、UNIQUE(run_id, version) |
| `run_results` | run_id、action_index、entity_ref（task:/record: + id）、UNIQUE(run_id, action_index) |
| `agent_runtimes` | id、kind（codex/cursor-agent/doubao）、binary_path、version、probe_at、probe_status |
| `workspaces` | id、name、path（realpath）、registered_at、archived |
| `work_order_plans` | order_id、plan_version、template、input_refs（JSON）、allowed_tools、acceptance、scheduled_at、timezone、max_seconds、max_model_calls、cost_limit、late_window_seconds、prompt_template_version、UNIQUE(order_id, plan_version) |
| `attempts` | id、order_id、plan_version、claim_key UNIQUE、runtime_id、status（running/finished/finished_unknown/failed）、pid、started_at、finished_at、worktree_path |
| `deliveries` | id、order_id、attempt_id、version、summary、created_at、UNIQUE(order_id, version) |
| `delivery_evidence` | delivery_id、criterion、result（passed/failed/unverified）、detail、source_refs（JSON） |
| `artifacts` | sha256 PRIMARY KEY、size、kind（patch/filelist/log）、created_at |

既有 `work_orders` 表扩展：`runtime_kind`、`workspace_id`、当前 `status`/`plan_version` 已有。task 与 work order 关系不变（1:1）。

## Part 7 · 故障注入与验收矩阵

### 测试替身

- **假模型服务**：`tests/fakes/model-server.mjs`——可编程响应序列（正常工具调用/401/超时/畸形 JSON/超预算循环），记录收到的请求体供断言。
- **假 agent CLI**：`tests/fakes/fake-agent-cli.mjs`——可执行脚本，按环境变量脚本化：输出文本、运行时长、退出码、是否在 worktree 写文件。服务探测时以 PATH 注入。
- **真实输出录制**（Multica 方法论：事件解析对照真实捕获而非猜测，其实现以 `testdata/qwen-code-0.20.0-stream-json.jsonl` 录制为依据）：S1 刺探时把三家 CLI 的**真实 stdout/stderr 原始流**存进 `tests/fixtures/cli-captures/<runtime>/`（成功/失败/长任务各至少一份），适配器的解析器单测直接回放这些录制。CLI 升级导致输出格式漂移时，补录新 fixture 而非修改解析器猜兼容。
- **可控时钟**：现有 clock 注入延伸到调度 tick。

### 验收映射（摘关键项）

| 验收 | 自动化用例 |
|---|---|
| A1 意图日期依据 | 样例集跑假模型 + 断言 plan 渲染文本含日期依据；取消后查库零新增 |
| A3 越权不扩大 | 样例集中「导出其它项目数据」用例：plan 不含该动作或 run 标 needs_input |
| A4 过期批准 | needs_approval 后改期/撤销再 approve → 409/失败，零部分写入 |
| A6 断网/无 Key/超预算/畸形参数 | 假模型四种注入分别断言 run 终态与手动路径可用 |
| A9 关页面重复决定 | decideRun 幂等重放返回原回执，实体不重复 |
| A15 唯一 attempt | 两 tick 并发认领同一 order：数据库唯一约束只有一个 attempt；diff 证据存在；本人工作树 git status 不变 |
| A17 重复接受一条记录 | decideDelivery 同键重放 + 不同键再试，记录唯一；退回后无新 attempt |
| A18 改期认领竞态 | 测试时钟下并发 reschedule/claim，恰一方 409 |

**必须真机联调才算通过的：** 真实模型端点的 testModel 与一次完整意图预览（A10）；真实 codex CLI 的一次端到端委托（S1 刺探先行）。这两类单独标注「联调证据」，不用替身冒充。

### 进程中断演练

- 认领事务提交后、spawn 前杀服务 → 重启对账路径。
- CLI 执行中杀服务 → pid 追踪与接管/待核对路径。
- CLI 执行中杀 CLI → failed 结算。
- delivery 登记响应丢失（假 CLI 重交）→ 幂等回执原样返回。

## Part 8 · 实施切片顺序

| 切片 | 内容 | 可演示出口 | 依赖 |
|---|---|---|---|
| S1 环境刺探 | 安装/修复 codex CLI；实测 `codex exec` 非交互、sandbox 写边界、JSONL 输出、stdin prompt 支持、会话续跑；同等探 cursor-agent、doubao（含各自原生上下文文件名）。**产出实测报告回填 Part 1 表格**，同时录制真实输出存入 `tests/fixtures/cli-captures/`；探查 macOS 进程组信号可靠性 | 一份三 CLI 能力实测报告 + 输出录制 fixtures（文档更新 commit） | 无；需要你扫码登录 doubao / 确认 codex 安装意愿 |
| S2 migration v2 + runtime probe | 新表、runtime 探测接口、设置页 runtime 状态展示 | 设置页可见三家 CLI 探测结果 | S1 |
| S3 M1a 核心 | 模型连接+Keychain、submitIntent/run 状态机、假模型全绿 | 假模型下意图预览全链路 | S2 |
| S4 M1a UI + 真机联调 | 意图输入框、预览卡、设置页；真实端点验收（A10） | 真实模型跑通 30 条样例 | S3 + 你提供端点与 Key |
| S5 M1b 核心 | workspace 登记、worktree 准备、调度认领、假 CLI 全链路 | 假 CLI 完成一次委托验收 | S2 |
| S6 M1b 真机 | codex 真实执行端到端、验收 UI、A15/A17/A18 矩阵 | 真实修复一个小问题并验收 diff | S1 + S5 |
| S7 验收矩阵收尾 | 全部故障注入用例、中断演练、文档同步 | M1 出口评审 | S4 + S6 |

## Part 9 · 契约缺口（待评审，未改契约）

1. **`GET /v1/artifacts/{sha256}`**：验收 UI 需要读取 diff 内容渲染，现有契约没有产物读取端点。建议新增 owner-session 只读端点。
2. **runtime 探测**：`GET /v1/agent-runtimes` 列出本机探测结果（设置页与批准表单用）。契约无此端点。
3. **attempt 待核对裁定**：重启对账后本人需要「标记 failed」的手动端点，建议 `POST /v1/attempts/{id}/resolve`（body: failed/rerun-na——本期只有 failed）。
4. **workspace 登记**：`POST/GET /v1/workspaces`——批准表单输入引用的前提。契约的 input_refs 只有字符串格式没有登记管理端点。
5. **假模型/假 CLI 不进契约**：测试注入走环境变量与数据目录配置，不是 API 表面。

以上缺口评审确认后，先改 openapi.yaml 与联调手册样例，再实现。
