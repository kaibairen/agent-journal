# 个人工作台的提醒渠道选择

2026-12-07 · 文档调研，未注册应用、申请权限、发送消息或测量送达率。比较的是**隔天无人先开口也能主动提醒 → 本人能回应 → 去重写入**，不是“机器人能否回复一句你好”。难度为针对这个闭环的产品判断，不是官方评级。

| 渠道 | 主动提醒与回访 | 确认方式及实际门槛 | 相对飞书 |
|---|---|---|---|
| 飞书企业自建应用机器人 | 应用在获准的可用范围内向本人发消息。不是只能往群里发的 webhook | 支持交互卡片；新版 `card.action.trigger` 可从官方 SDK 长连接接收，无需给电脑开放公网端口。需租户自建应用、权限、发布和可用范围；回调需在 3 秒内应答，不能等模型 | **基准：有自建应用权限时最直接**。没有租户权限则门槛可能比 QQ 高 |
| QQ 开放平台机器人单聊 | 官方单聊接口列出主动消息、被动回复与互动召回三种不同能力。个人认证也有主动消息频控；用户关闭「允许主动发送」会失败。不能用被动消息的有效期推断主动通道不可用，也不能拿召回配额当日程调度 | 先跑本人绑定后的纯文本通知与 `C2C_MESSAGE_CREATE` 回复。模板按钮需申请，自定义按钮受限；事件回调部署、审核/可用范围和手机/桌面表现以申请到的应用实测。没有按钮可回复「任务 7 完成」；模糊指令二次核对 | **文本版中等；还原飞书卡片更难**。个人自用优先做此 PoC，不预设一定能取得按钮权限 |
| 个人微信：腾讯微信渠道插件（iLink） | 腾讯公开插件提供扫码登录、收发私信及上下文令牌。协议文档说明客户端行为不等于服务端承诺；公开 issue 有长期无入站后推送失败的反馈，不能据此承诺固定有效小时数 | 适合先验证已建立私聊的文本往返。跨日主动送达、应用接入资格、会话过期恢复需用实际账号验证；不把它当成任意个人微信号的通用开放 API | **做会话回复可行；做可靠周期提醒不确定性最高**。不采用非官方个人号托管或模拟点击 |
| 微信小程序订阅消息 | 常规一次性订阅一次对应一条服务消息；长期订阅受行业、类目与模板资格限制 | 发到服务通知，用户点开小程序再确认，并非微信对话里直接回一句。需小程序、模板、授权与确认页面；一般自用 TODO 不预设具有长期订阅资格 | **单次通知可考虑；持续提醒加追问比飞书难** |
| 企业微信自建应用 | 可面向可见范围内的企业成员发应用消息，不等于普通微信好友私聊 | 成员身份、应用权限及回调部署要先落实；应用模板卡片有 `template_card_event`。不要把群机器人推送、企业成员收件和个人微信私聊混为一谈 | **已有企业与管理员权限时可比；个人从零接入成本偏高** |

**决策与退路。** 若以个人自用为主，先验证 QQ 私聊文本；若最在意手机一键操作且有飞书权限，以飞书为首发。普通微信作为独立验证项，而非对用户承诺的唯一定时渠道。渠道关闭或发送失败，在工作台留一条提示；未经另行授权不把任务转发到其他 App。即使 IM 收到「完成」，只有本人任务可直接勾选；Agent 产物仍需打开相应版本验收。

**上线前用同一剧本试各渠道：** 绑定本人 → 在没有新的用户消息时跨日主动发摘要 → 稍后另发一条回访 → 手机回应后再从桌面点旧卡 → 关闭主动通知或让会话失效再试。分别记录账号类型、所获权限、发送回执、终端可见性、回调身份和最终任务版本。不能主动发就标为「仅会话回复」；没有交互权限就只开放可验证身份的文本回复。两端同时弹系统通知不属于验收承诺。

**资料：** [QQ 消息收发与主动频控](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) · [QQ 单聊](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html) · [QQ 按钮准入](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/msg-btn.html) · [腾讯微信插件协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md)及[用户反馈 #202，非平台规则](https://github.com/Tencent/openclaw-weixin/issues/202) · [微信小程序订阅分类](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/subscribe-message-overview.html) · [企微应用消息](https://developer.work.weixin.qq.com/document/path/90236)及[卡片回调](https://developer.work.weixin.qq.com/document/path/90240) · [飞书应用权限配置](https://open.feishu.cn/document/develop-a-card-interactive-bot/faqs?lang=zh-CN)及[飞书回调](https://open.feishu.cn/document/event-subscription-guide/callback-subscription/receive-and-handle-callbacks?lang=zh-CN)。
