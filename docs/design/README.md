# 正式版设计入口

评审对象是**拟实现的本地产品**，不是线上 API。使用场景和范围看 [PRD](../PRD-agent-journal.md)，交互以[已审核工作台](../../demo/workbench/)为准；HTTP 字段以 [OpenAPI](../api/openapi.yaml) 为准。`goal_id` 对应界面上的「项目」，不再建一套 Project。

- **我来做**：先读[个人待办的一周](personal-tasks.md)。记下、安排、改期、勾选、恢复、写手记和回顾是一条独立可用的路径，无需配置 Agent。
- **交给智能体**：读[委托如何运行与验收](agent-runtime.md)。只有这类任务需要工作单、执行证据和本人验收。产品最高判断依据见[核心产品定义](product-definition.md)（agent core 定位、三事实原则、三层判别）；能力沉淀方向见[原子化能力方法论](atomic-capabilities.md)。一期实现设计见 [agent-m1.md](agent-m1.md)（DSH 单 runtime）。
- **共用部分**：两类任务共用[日程投影](architecture.md)和[数据与事务](domain.md)。[联调示例](../api/README.md)先走一项个人待办，再走一项委托；不是两个首页或两份任务库。
- 评审者用[验收映射](acceptance.md)找发布证据，用[开发规范](../../AGENTS.md)检查实现。规范、接口、测试各自只维护一处。

**裁决记录。** PRD v0.5 已将时间优先和「退回不重跑」写入 §7。停止、显式返工不属于本期接口。未排期是合法数据；在空白日期新建才继承该日期。

**开始开发。** 见[开发计划](../development-plan.md)。从空库新建一条个人任务、重启后仍能按日期找到开始，而不是先搭建 worker。
