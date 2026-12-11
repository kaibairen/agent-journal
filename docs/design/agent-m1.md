# Agent 执行实现设计（M1a 意图预览 + M1b 开发委托）

本文是 M1 的实现级设计，供评审。原则性约束（批准边界、凭据边界、验收语义）以 [agent-runtime.md](agent-runtime.md) 和 [domain.md](domain.md) 为准，本文不重复，只补充**怎么做**。接口形状以 [openapi.yaml](../api/openapi.yaml) 为准；本文发现的契约缺口集中在「契约缺口」一节列出，评审通过后才改契约。

## Part 0 · 范围与决策记录

**本期做：** M1a 意图预览（模型只提议、本机复核、取消零写入）；M1b 一项开发委托（git worktree 中由本机 coding agent CLI 执行，本人验收 diff 与证据）。

**本期不做：** 停止按钮、显式返工 UI（退回就是终点，重跑需新建计划）、办公模板、连接器/事件、IM、多任务并行执行（调度器串行认领，一次只跑一个委托）。

### 决策记录

| # | 决策 | 否决的备选 | 理由 |
|---|---|---|---|
| D1 | 执行委托 = 唤起本机 coding agent CLI，服务直接派生子进程。**一期 runtime 仅 DSH（DeepSeek Harness）**，适配器接口保留多 runtime 扩展位 | 自建模型循环；多 runtime 并行支持（codex/cursor/doubao） | 用户明确选择；CLI 自带模型接入、工具使用和会话管理。单人场景多 runtime 只有成本没有价值；「想用不同模型」由 DSH 内核的模型目录解决。codex/cursor/doubao 调研结论保留在 Part 1 附录，二期扩展时启用 |
| D2 | **M1a 意图预览也走 DSH**（全系统单条模型集成路径），意图解析作为轻量任务以结构化 JSON 输出协议执行 | 用户自配 Chat Completions 端点直连 | 用户拍板。单一路径意味着：无第二套 Key 管理、无第二套模型配置、无第二个故障域。代价是意图预览延迟高于直连（agent loop 启动开销）与结构化输出需解析校验——以输出协议设计（Part 5）和实测（S1）控制 |
| D3 | 工作副本 = 裸仓缓存 + `git worktree`，批准时冻结基线 commit hash | 复制目录；直接在本人工作树操作 | Multica 验证过的形态；worktree 轻量、diff 干净、绝不碰本人工作树 |
| D4 | 串行执行：同一时刻最多一个 running attempt | 并发执行多个委托 | 个人单机场景一天委托数量少；串行消灭资源争抢和大部分竞态，简化超时与对账逻辑。调度器结构不排除未来放宽 |
| D5 | ~~模型 Key 存 macOS Keychain~~ **撤销**：M1a 走 DSH 后系统不再直接持有模型 Key；模型鉴权全部由 DSH profile 管理（同 D6） | — | D2 的推论。原 Keychain 设计在未来需要直连端点时重新启用 |
| D6 | agent CLI 的鉴权完全交给 CLI 自己（DSH profile 内的模型配置），本服务不保管、不转发 | 服务代管 CLI 的凭据 | CLI 鉴权形态各异且会演化；服务只需要知道「该 runtime 当前可用/不可用」 |
| D7 | 产物 = `git diff` 全量 patch + 证据清单，内容寻址存储 | 复制改动文件树；只存摘要 | diff 是最小完整证据：可渲染、可复核、可重放检验。大文件（二进制/超阈值）降级为文件清单 + 散列 |
| D8 | 沙箱依赖 CLI 自带能力，服务侧做进程树回收与超时，**不声称实现了未验证的隔离** | 自研 sandbox-exec profile 作为第一道防线 | DSH 的隔离能力细节待 S1 实测。诚实标注比虚假安全感重要 |
| D9 | **DSH 使用专用 `journal` profile**（不用桌面版 desktop profile） | 复用 desktop profile | 可复现性是验收语义的前提：桌面 profile 的模型/设置变更会 silently 改变委托执行环境，证据链断裂；会话卫生；配置成本一次性。S1 验证 profile 创建机制，若有硬伤降级复用并标注妥协 |
| D10 | **完成判别三层结构**：事实证据（服务收割）+ 验证报告（服务亲自执行 `verification_command`）+ agent 自检（仅参考）；判卷人永远是本人 | agent 自检即完成；引入另一个模型做自动判卷 | agent 可以虚报但改变不了退出码；机器验证不了的标准本来就该人判；用模型判模型是把幻觉风险平方化 |
| D11 | `verification_command` 写进批准计划、冻结在 plan 版本，**agent 不可改写** | 由 agent 自行决定跑什么验证 | 执行者是服务、授权者是本人——这是它与 agent 自检的本质区别。命令以本人权限在 worktree 内执行，必须随委托一并批准 |

## Part 1 · 执行适配层（agent runtime adapter）

### DSH 能力现状（一期唯一 runtime）

本机实测（2026-12-10）：CLI 位于 `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`，版本 **0.2.2-rc.5**，不在 PATH；已有 `~/.dsh/profiles/desktop`（桌面版建立）。以下协议事实来自 Multica 适配器源码（`tmp/multica-full/server/pkg/agent/dsh.go`）与官方分发行为，**S1 刺探逐项实测后回填「实测」列**。

| 能力 | 现状（源码/文档依据） | 实测（S1 回填） |
|---|---|---|
| 启动 | `dsh --profile <name> --stdio`，长驻 stdio 进程 | 待测 |
| 协议 | 版本化 JSONL 帧（v=1）；execute 帧：`{v, type:"execute", request_id, cwd, prompt, resume_session_id?, model?, reasoning_effort?, mcp_servers[]}` | 待测 |
| 取消 | **协议原语** `{v:1, type:"cancel", request_id}`；Multica 终止链：cancel → 3s → SIGTERM → 2s → SIGKILL 进程组 | 待测 |
| 回帧类型 | session（session_id/resumed）、content、tool_use/tool_result（call_id/name/arguments/output/is_error）、usage（input/output/cache tokens）、status/stop_reason、error{code,message} | 待测 |
| 探测 | `dsh --profile <name> --probe` 输出 discovery 帧含 protocol_version | 待测 |
| 模型发现 | `dsh --profile <name> --list-models` | 待测 |
| 续跑 | execute 帧 `resume_session_id`；会话存于 `~/.dsh/sessions/`（DSH 自管） | 待测 |
| MCP | execute 帧内 `mcp_servers` 数组注入（stdio/streamable HTTP），不写配置文件 | 待测 |
| 简报文件 | 原生读取 `AGENTS.md` 与 `.dsh/skills/` | 待测 |
| 鉴权 | DSH profile 内模型配置自管；服务不接触 | 待测 |
| 隔离/沙箱 | **未查明**，S1 专项 | 待测 |

**风险标注：** 版本为 rc（0.2.2-rc.5），协议 v1 稳定性需观察；DSH app 升级可能导致 CLI 路径与协议漂移——probe 的版本校验是兜底。

### probe 状态分级纪律（Multica 事故教训，必须遵守）

Multica 曾因把探测结果塌缩成布尔而出过事故：DSH 升级期间一次瞬时探测失败导致健康 runtime 被降级，进而覆盖了一个已存在的安装（`agents_probe.go` 注释）。我们的 probe 实现必须区分至少四态，**只有「确认缺失」允许引导修复，任何模糊状态都不许自动动作**：

| probe 结果 | 含义 | 系统动作 |
|---|---|---|
| `ok` | probe 帧返回 protocol_version = 1 | runtime 可用 |
| `missing` | `~/.dsh/profiles/journal/` 不存在或 CLI 不存在 | 引导本人创建/安装（不自动写 profile） |
| `incompatible` | 有应答但协议版本不匹配 | runtime 停用并提示升级/降级；委托 blocked |
| `unavailable` | 超时/不可解析/执行失败 | **什么都不做**，保持上次状态，下轮再探；连续失败只在 UI 标注「探测异常」 |

### CLI 路径发现链（Multica 验证过的层次，直接采用）

DSH Desktop 从不把 `dsh` 装上 PATH（本机实测印证），GUI 启动的服务进程 `PATH` 里找不到它，登录 shell 的 rc 文件也不会知道这个路径。Multica 的应对是一条**有序发现链**（`agents_probe.go` / `config.go`），我们按相同优先级实现：

```text
1. 设置项显式覆盖（用户在设置页配置的绝对路径，最高优先级）
2. PATH 查找（服务进程自身的 PATH）
3. 登录 shell 的 PATH 兜底（macOS GUI 进程 PATH 与 shell 不同步）
4. 知名安装位置候选清单：
   - /Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh（本机实测 0.2.2 布局）
   - ~/Applications/ 下同路径（用户级安装）
   - 历史布局候选（Multica 记录过 DSH Desktop.app + app.asar.unpacked 内 bin.js 的旧布局——
     应用名与内部结构随版本漂移，候选清单必须按版本演进维护）
5. 全部未命中 → 如实报 missing，绝不猜测
```

纪律（Multica 注释里的原话精神）：知名路径是**便利而非契约**——只覆盖默认安装位置，装到别处的必须靠用户显式配置；候选文件**必须验证可执行位**才算数（避免把不可执行的残骸宣传为健康 runtime）；**最终是否能用由 `--probe` 的协议版本帧裁决**，路径形状不作为依据——这正好防御了上面观察到的布局漂移。

操作纪律：

1. **先查文件再启动进程**：profile 目录与 CLI 二进制存在性检查在前，`--probe` 在后——对残缺 profile 跑 probe 会挂起直到超时。
2. **probe 超时 15 秒级**：DSH 是 Electron 应用，`--probe` 要拉起整个进程，冷启动慢；过短的超时会把健康探测误杀。
3. **帧决定结果，不是退出码**：有效 probe 帧才算数；stderr 永远不能变成肯定应答。
4. probe 拉起的是进程树，终止按整组处理。

### 附录：其他 CLI 调研存档（二期启用）

codex / cursor-agent / doubao 的能力调研结论（2026-12-09 web 调研）保留备二期扩展参考：codex 的 OS 级沙箱文档最完整（`codex exec`，`--sandbox workspace-write`，写限 workspace 默认断网——厂商声称）；cursor-agent 结构化输出最规范（`agent -p --output-format stream-json`，session_id 可续，`--force` 才落笔）；doubao 为字节官方 CLI（`@bytedance/doubao-cli`，`doubao -p`，扫码登录）。三家当时均**未经实测**，启用前需补做刺探。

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
- **prompt 经 execute 帧的 `prompt` 字段传入**（DSH 协议原生通道）——比 stdin/argv 更干净：结构化 JSON 无转义问题、无长度限制、与 cwd/model 等参数同帧一致传递。二期接入 exec 家族 CLI（如 qwen）时改用 stdin 传入（Multica 实测做法）；参数传入是最后选择，且必须数组式 spawn 不经 shell。
- **取消使用协议原语**：超时/终止时先发 `{type:"cancel"}` 帧，给优雅退出窗口（3 秒），再升级 SIGTERM → SIGKILL 进程组。M1 不做停止按钮（UI 不暴露），但适配器内部终止路径必须使用完整链条。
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

CLI 正常退出后，服务（不是 CLI）执行——**这就是完成判别三层结构的产生过程**：

1. worktree 内 `git add -A && git commit` 到 `refs/journal/<attempt-id>`（允许空提交——无改动也是合法结果，证据会说明）。
2. `git diff <frozen-baseline> refs/journal/<attempt-id>` 全量 patch → 存 `artifacts/`（内容寻址：sha256 即文件名）。**——第一层：事实证据。**
3. **执行验证命令（第二层：验证报告）**：对验收标准中每条带 `verification_command` 的项，服务亲自在 worktree 中执行该命令——独立超时（默认 120 秒、可配置上限）、输出截断保留尾部（8 KiB）、以最小环境执行、**不进写事务**。记录：命令原文、退出码、耗时、输出尾部的 artifact 引用。命令不存在或执行器自身故障标 `unverified` 并注明，**不伪造通过**。验证命令来自冻结的 plan 版本，agent 在 worktree 中的任何修改（包括改写 package.json 脚本）都不改变命令原文——但需注意命令解析依赖 worktree 内容（如 `npm test` 实际跑的脚本内容由 worktree 决定），这一间接性在验收 UI 中如实标注。
4. 从 CLI 最终输出解析验收自检（逐条 passed/failed/unverified）；解析失败则全部标 `unverified` 并注明，**不伪造 passed**。**——第三层：agent 自检，仅参考。**
5. 组装 delivery：版本 1（本期一attempt一交付，重跑是新 attempt）、摘要（CLI 最终汇报截取前 2000 字符）、artifacts 引用、evidence 清单、**verification_report 区**（每条验证命令的执行结果）。
6. 事务写 delivery + work order `awaiting_review` + attempt finished。

### 产物存储

`数据目录/artifacts/<sha256前2位>/<sha256>`，写入即算散列校验，入库只存引用与大小。读取走 owner session 的受控接口（`GET /v1/artifacts/{sha256}`——**契约缺口，见 Part 9**），不接受任意路径。

### 验收 UI

智能体任务详情面板升级（现有只读展示的基础上）：

- `draft`：批准表单——workspace 选择、验收标准、时间、预算逐项展示，本人明确批准（scheduleWork）。
- `scheduled`：开工时间与 runtime；开工前可改期。
- `running`：里程碑时间线（无思维链）、已运行时长。
- `awaiting_review`：diff 渲染（语法高亮 patch 视图，逐文件折叠）、**验证报告区**（每条 verification_command 的命令原文/退出码/耗时/输出尾部，标注「服务亲自执行」与命令解析的间接性）、证据清单（每条验收标准的结果与来源，**agent 自检明确标注为「agent 自述，仅供参考」**）、CLI 汇报全文、接受/退回按钮。
- `accepted/rejected`：终态展示与关联手记链接。

接受 → decideDelivery 契约语义：单事务写任务完成 + 唯一手记 + 回执；**不执行 git merge/push**——diff 只是证据，是否应用到本人仓库由本人决定（UI 提供「复制 patch 应用命令」的便捷复制，但不代执行）。

### 验收后的 workspace 状态

worktree 在决策后进入 GC 倒计时；本人决策前删除 worktree 不影响验收，因为 diff 已落 artifacts。

## Part 5 · M1a 意图预览（走 DSH）

**决策 D2：意图预览复用 DSH 同一条集成路径。** 全系统没有第二个模型配置、没有 Keychain 管理、没有第二个故障域。原 Chat Completions 直连设计（`model_connections` 表、Keychain 存储、`testModel` 分级报告）整体撤销归档；未来需要直连端点时重新启用。

### 意图执行的形态

意图解析是**轻量推理任务**，与开发委托共用 DSH 适配器但执行形态不同：

| 维度 | 开发委托（M1b） | 意图预览（M1a） |
|---|---|---|
| cwd | git worktree | **空划痕目录**（`数据目录/intent/<run-id>/`，非 git 仓库） |
| 简报 | AGENTS.md 标记块注入 | **不注入文件**——意图指令全量在 execute 帧 prompt 内（无仓库上下文需要） |
| 工具期望 | 读写文件、跑命令 | **零工具**——prompt 明确禁止任何文件/命令操作，只输出 JSON |
| 超时 | max_seconds（分钟级） | 固定 30 秒 |
| 产出 | diff + 汇报 | 单个 JSON 文档 |

### 结构化输出协议

意图 prompt 模板（版本化存库）要点：

```text
你是日程助手的意图解析器。分析用户输入，输出且只输出一个 JSON 文档，不要输出任何其他文字，
不要使用任何工具，不要读写任何文件。
JSON schema：{"actions": [{"type": "task.create"|"record.create", ...}], "clarification_needed": null|string}
日期语义：今天是 <view_context 日期>（<时区>）；「周五」相对今天解析；未说明日期保持 null。
越权请求（导出数据、操作未提及的项目）不得生成动作，写入 clarification_needed 说明。
```

服务的输出管道（替代原「工具参数管道」，校验语义不变）：

1. **提取**：从 DSH 最终 content 中提取 JSON（首尾 brace 定位；解析器对照 S1 真实录制开发）；
2. **schema 校验**：动作类型、字段类型、枚举合法性；
3. **权限校验**：不扩大授权——goal 存在、executor 合法、动作数上限 8（超额截断并在 plan 标注）；
4. 生成 Plan（版本 1，含每条动作的渲染预览）；
5. **提取失败/JSON 畸形/模型拒绝**：run 标 `failed`（kind=parse）或 `needs_input`（模型要求澄清），**绝不猜测性修补**。

### 关键未知与降级（S1 必测）

**coding agent 做纯推理任务的可靠性是本期最大未知数**：DSH 为编码场景设计，其 agent loop 可能倾向于使用工具、探索目录、输出散文而非纯 JSON。S1 刺探必须实测：

- 空目录 + 禁止工具指令下，JSON 纯净输出率（跑 30 条样例统计）；
- 能否通过 prompt/engineering 手段（如强调 single-shot）稳定抑制工具使用；
- 延迟实测（意图预览可接受上限约 15 秒，超出则体验受损需 UI 明示等待）。

**降级路径**（若实测不合格）：意图预览降级为「表单辅助」——保留手动创建为主路径，意图输入退化为实验性开关，如实标注可靠性；或重启直连端点设计（D2 的否决项回滚，需本人重新拍板）。**不在实测数据出来前承诺体验指标。**

### 预算控制

原设计「最多 3 次请求、8 个写动作」的语义保留但实现机制改变：DSH 内部的模型调用次数**服务无法直接限制**（agent loop 归 DSH 管）。可控手段：30 秒硬超时、零工具指令压缩 loop 空间、动作数上限在 plan 校验层截断。DSH 的 usage 帧（input/output tokens）如实记录进 run 元数据，供本人观测成本。**诚实标注：预算强制力弱于直连 API 方案，这是 D2 决策的已知代价。**

### 意图 run 生命周期

```text
intent_runs: queued → planning → needs_approval → applying → succeeded
                   ↘ failed / cancelled / rejected（终态）
```

- 提交（submitIntent）：事务写 run + 输入快照（text、view、goal、date、timezone、prompt 模板版本、DSH 模型选择快照），返回 202 回执。幂等键重放返回同一 run。
- planning：服务后台经 DSH 适配器执行意图任务（execute 帧，cwd 为划痕目录）。动作类型首版只有两个：`task.create`（title/goal_id/planned_for/executor/me-or-agent）、`record.create`（text/goal_id/occurred_on）。日期语义约束写进 prompt（「周五」相对 view context 的日期；未说明日期保持 null）。预算：30 秒硬超时、动作上限 8、瞬时失败不自动重试（避免重复模型开销，本人可重新提交）。
- 输出管道：JSON 提取 → schema 校验 → 权限校验（不扩大授权：goal 存在、executor 合法）→ 生成 Plan（版本 1，含每条动作的渲染预览）。模型输出超额动作直接截断并在 plan 标注。
- needs_approval：本人在预览卡看到每条动作的自然语言渲染（「在找工作项目下创建任务：准备简历，排到周五」）。
- decideRun approve：事务再校验 run 状态与 plan_version，然后**逐条动作在同一事务内**调用现有领域命令（createTask/createRecord）——全成或全败。写结果引用（task/record id 与 href）。
- reject/cancel：终态零写入。`clarifyRun`（补充输入）生成新 plan 版本，旧版不可再批。undo：在当前修订匹配时写补偿变更（新建的任务删除/还原），不抹历史。
- 崩溃恢复：planning 中崩溃 → 重启时 run 标 failed「推理结果未知」（PRD 要求，不盲重放）；applying 中崩溃 → 重启查事务收据：SQLite 事务原子性保证要么全成要么全败，按结果结算。

### UI 集成

工作台顶部（工具栏「新建任务」旁）加意图输入框：自由文本 → 提交后轮询 run 状态 → needs_approval 弹出预览卡（逐条动作、目标项目、日期依据）→ 批准/拒绝。DSH runtime 不可用（probe 非 ok）时入口显示「agent 环境不可用」并跳设置页查看探测状态。预览卡样式遵守既有视觉系统（暖纸、墨绿、扁平）。意图执行延迟实测若超 10 秒，预览卡如实展示「解析中」进度而非假进度条。

### 中文样例测评集

`tests/fixtures/intent-samples.zh.jsonl`：30+ 条，每条形如 `{"text": "周五下午提醒我打电话给客户", "view_context": {...}, "expect": {"actions": [...], "rejects": [...]}}`，覆盖：相对日期、无日期保持空、项目归属、记录与任务混合、越权请求（「导出所有数据」应拒绝）、含糊输入（needs_input）。样例报告作为 A1/A6 验收输入。

## Part 6 · 数据模型（migration v2）

| 表 | 关键字段与约束 |
|---|---|
| `intent_runs` | id、status、input_text、context（JSON）、prompt_template_version、model_snapshot（DSH 模型选择）、plan_version、error_kind、idempotency 唯一 `(principal,operation,key)` 复用现有 receipts 表、created_at/updated_at |
| `run_plans` | id、run_id、version、actions（JSON 数组：动作类型+参数+渲染文本+来源依据）、model_meta（DSH usage 帧 tokens、耗时）、UNIQUE(run_id, version) |
| `run_results` | run_id、action_index、entity_ref（task:/record: + id）、UNIQUE(run_id, action_index) |
| `agent_runtimes` | id、kind（`dsh`，未来扩展）、binary_path、profile、version、protocol_version、probe_at、probe_status（`ok`/`missing`/`incompatible`/`unavailable` 四态）、probe_detail（脱敏） |
| `workspaces` | id、name、path（realpath）、registered_at、archived |
| `work_order_plans` | order_id、plan_version、template、input_refs（JSON）、allowed_tools、acceptance（JSON 数组，**每项：criterion 文本 + 可选 verification_command**）、scheduled_at、timezone、max_seconds、cost_limit、late_window_seconds、prompt_template_version、UNIQUE(order_id, plan_version) |
| `attempts` | id、order_id、plan_version、claim_key UNIQUE、runtime_id、status（running/finished/finished_unknown/failed）、pid、started_at、finished_at、worktree_path、session_ref（DSH session_id，续跑预留）、cleanup_state（`confirmed`/`cleanup_incomplete`） |
| `deliveries` | id、order_id、attempt_id、version、summary、created_at、UNIQUE(order_id, version) |
| `delivery_evidence` | delivery_id、criterion、result（passed/failed/unverified）、**layer（`fact`/`verification`/`agent_report` 三层标注）**、detail、source_refs（JSON） |
| `verification_runs` | id、delivery_id、criterion_index、command、exit_code、duration_ms、output_tail_ref（artifact sha256）、executed_at |
| `artifacts` | sha256 PRIMARY KEY、size、kind（patch/filelist/log/verification_output）、created_at |

既有 `work_orders` 表扩展：`runtime_kind`（固定 `dsh`）、`workspace_id`、当前 `status`/`plan_version` 已有。task 与 work order 关系不变（1:1）。**`model_connections` 表不再创建**（D2/D5 决策：无直连端点即无模型 Key 管理）。

## Part 7 · 故障注入与验收矩阵

### 测试替身

- **假 DSH**：`tests/fakes/fake-dsh.mjs`——可执行脚本，实现 stdio JSONL 协议外形（读 execute 帧、按脚本化序列回帧）：可编程正常执行/畸形 JSON 输出/超时沉默/工具使用泛滥/中途崩溃/拒绝 cancel 等场景，记录收到的帧供断言。probe 模式同样可编程（版本匹配/不匹配/无帧）。
- **真实输出录制**（Multica 方法论：事件解析对照真实捕获而非猜测，其实现以 `testdata/qwen-code-0.20.0-stream-json.jsonl` 录制为依据）：S1 刺探时把 DSH 的**真实帧流**存进 `tests/fixtures/cli-captures/dsh/`（开发委托成功/失败/长任务、意图解析纯净 JSON/含散文/含工具噪音，各至少一份），适配器的解析器单测直接回放这些录制。DSH 升级导致帧格式漂移时，补录新 fixture 而非修改解析器猜兼容。
- **可控时钟**：现有 clock 注入延伸到调度 tick。

### 验收映射（摘关键项）

| 验收 | 自动化用例 |
|---|---|
| A1 意图日期依据 | 样例集跑假 DSH + 断言 plan 渲染文本含日期依据；取消后查库零新增 |
| A3 越权不扩大 | 样例集中「导出其它项目数据」用例：plan 不含该动作或 run 标 needs_input |
| A4 过期批准 | needs_approval 后改期/撤销再 approve → 409/失败，零部分写入 |
| A6 畸形输出/超时/工具噪音 | 假 DSH 注入畸形 JSON、超时沉默、散文输出分别断言 run 终态与手动路径可用 |
| A9 关页面重复决定 | decideRun 幂等重放返回原回执，实体不重复 |
| A15 唯一 attempt | 两 tick 并发认领同一 order：数据库唯一约束只有一个 attempt；diff 证据存在；本人工作树 git status 不变 |
| A17 重复接受一条记录 | decideDelivery 同键重放 + 不同键再试，记录唯一；退回后无新 attempt |
| A18 改期认领竞态 | 测试时钟下并发 reschedule/claim，恰一方 409 |
| 验证命令忠实执行 | delivery 含 verification_command 时：断言 verification_runs 记录了服务亲自执行的退出码；agent 在 worktree 埋假证据不影响命令原文 |
| 三层证据标注 | delivery_evidence 每条带 layer 标注；UI 渲染 agent 自述带「仅供参考」 |

**必须真机联调才算通过的：** 真实 DSH 的一次端到端委托（S1 刺探先行）与一次完整意图预览（A10）——含 JSON 纯净输出率实测。单独标注「联调证据」，不用替身冒充。

### 进程中断演练

- 认领事务提交后、spawn 前杀服务 → 重启对账路径。
- CLI 执行中杀服务 → pid 追踪与接管/待核对路径。
- CLI 执行中杀 CLI → failed 结算。
- delivery 登记响应丢失（假 CLI 重交）→ 幂等回执原样返回。

## Part 8 · 实施切片顺序

| 切片 | 内容 | 可演示出口 | 依赖 |
|---|---|---|---|
| S1 DSH 刺探 | 实测：`journal` profile 创建机制（D9 兜底验证）、`--probe`/`--list-models`/execute 全生命周期/cancel 原语/resume、AGENTS.md 原生读取行为、**意图场景 JSON 纯净输出率（30 条样例）与延迟**、进程组信号可靠性。录制真实帧流存入 `tests/fixtures/cli-captures/dsh/`。**产出实测报告回填 Part 1 表格** | DSH 能力实测报告 + fixtures（文档更新 commit） | 无（DSH 已安装；profile 配置可能需要你配合一次） |
| S2 migration v2 + runtime probe | 新表、四态 probe、设置页 runtime 状态展示 | 设置页可见 DSH 探测状态 | S1 |
| S3 M1b 核心 | workspace 登记、裸仓缓存+worktree、AGENTS.md 标记块注入、调度认领、DSH 适配器、假 DSH 全链路 | 假 DSH 完成一次委托验收 | S2 |
| S4 M1b 真机 | 真实 DSH 端到端、验证命令执行层、验收 UI（三层证据展示）、A15/A17/A18 矩阵 | 真实修复一个小问题并验收 diff | S1 + S3 |
| S5 M1a | 意图预览：submitIntent/run 状态机、JSON 提取与校验管道、预览 UI、假 DSH 全链路 + 真实联调（A10） | 真实意图预览跑通 30 条样例 | S3（复用适配器） |
| S6 验收矩阵收尾 | 全部故障注入用例、中断演练、文档同步 | M1 出口评审 | S4 + S5 |

**顺序理由：** M1b 是核心价值路径且验证适配器的完整能力（worktree/cancel/长任务）；M1a 复用同一适配器，放在其后避免重复建设，且 S1 实测数据（JSON 输出可靠性）若不合格，M1a 降级决策可以在不浪费 M1b 投入的情况下做出。

## Part 9 · 契约扩展（2026-12-10 评审确认，已实现进契约）

以下五项已经本人确认并写入 `openapi.yaml`：

1. **`GET /v1/artifacts/{sha256}`**：owner-session 只读产物端点，验收 UI 渲染 diff 用。
2. **`GET /v1/agent-runtimes`**：列出本机 runtime 探测结果（含四态 probe 状态），设置页与批准表单用。
3. **`POST /v1/attempts/{id}/resolve`**：重启对账「待核对」attempt 的人工裁定（本期只有 `failed`）。
4. **`POST/GET /v1/workspaces`**：workspace 登记管理，批准表单输入引用的前提。
5. **acceptance 项扩展可选 `verification_command`**；delivery 增加 `verification_report` 区（命令/退出码/耗时/输出 artifact 引用）。

约束不变：假 DSH/测试注入走环境变量与数据目录配置，**不进 API 表面**。
