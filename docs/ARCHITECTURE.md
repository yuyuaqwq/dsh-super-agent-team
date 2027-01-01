# Super Agent Team 架构说明

本文说明这个 DSH 插件是如何把“固定岗位的 AI 员工团队”做出来的，以及它有意不做哪些事。面向使用者、维护者和二次开发者。

## 1. 设计目标

用户希望：

- 每个岗位像固定员工，有身份、职责、长期记忆；
- 有工作就推进，完成后主动交接下一岗；
- 内部讨论/实现/返工不打扰用户；
- 用户只面对 PM，最后拿到结果和证据；
- 一个项目有且只有一个长期 PM 会话（指挥台），用户持续在同一会话里派活，而不是每个小需求新建会话；
- PM 可以在后台按班次主动醒来检查待办，继续用户已经派发的工作，没事时不打扰用户；
- 一套通用机制，别的项目可以复用，而不是写死《瓦伦提亚》；
- 一件可发布的 DSH 插件。

对应的设计选择：

1. 用 DSH 原生 Agent Preset 固定两个入口：面向用户的 `superteam`（PM）和内部执行角色 `superteam-worker`。
2. 用 DSH 原生子代理服务（`ctx.subagents.startActivation`、完成通知和会话恢复）执行工作并唤醒 PM，不造第二套 Agent 运行时；我们在 PM 预设中提供受控的 `subagent` 工具，按岗位配置选择模型。
3. 用项目目录下的 `.super-team/` 作为团队长期事实来源：任务、步骤证据、反馈、记忆和交付报告全部落盘并跨会话保存。
4. 用 `superteam_*` 工具实现一个带 token 校验、单活跃任务和失败预算的状态机，PM 负责推动状态机。
5. 用项目级 `config.json` 做差异化：角色、默认步骤和记忆阈值都在配置里，不写死在核心代码里。
6. 用 `office.json` 记录项目唯一的主 PM 会话；非主会话只能读状态，不能创建/领取/修改任务、记忆或值班调度。首次绑定时通过 DSH 的 `sessionTitle.rename` 把会话改名为 `PM · <项目名>`。
7. 用 `superteam_tick` 管理当前主 PM 会话唯一一条 DSH 定时检查调度：有任务推进任务，没有任务极简收尾；调度依赖用户明确授权。

## 2. 为什么分成两个 preset

### `superteam`（PM）

这是唯一挂在用户会话上的入口。它拥有：

- 团队工具：`superteam_status` / `_task_create` / `_claim` / `_complete` / `_deliver` / `_escalate` / `_resume` / `_memory` / `_adopt_session` / `_role_config`；
- `superteam_tick`（在 DSH schedule 服务存在时注册）：管理当前主 PM 会话的长期定时值班；
- `subagent`（由本插件注册，代替内置的 `@deepseek-ai/dsh-tool-subagent`）：按当前 active worker 的岗位模型配置启动子代理；
- DSH 自带调度工具 `schedule_*`（需用户明确授权才创建定时任务）、文件/Shell、`list_agents`/`send_message`/`wait_agent`（来自 `tool-subagent-control`）、提问工具、Web 工具、压缩等。

PM 的 persona 是一份可执行的作业程序（SOP）：先读状态、绑定指挥台、接活入队、领取步骤、用子代理执行、解析带标签的结果、更新账本、继续或交付；用户明确要求长期跟进时，用 `superteam_tick` 开启后台值班。

### `superteam-worker`（内部执行岗）

这是 PM 通过 `subagent` 工具启动的子代理所运行的预设。它**没有**：

- `superteam_*` 工具（不能自己偷改状态、抢任务或直接交付）；
- `schedule_*`（不能让 PM 定时做未经用户授权的事）；
- `subagent`（不能继续递归繁殖）。

它保留完成工作需要的文件、Shell、Web、Todo、Jobs 和压缩工具。岗位身份不是几个不同的 preset，而是同一个 worker preset 接收工作包里的「岗位章程」。这样增加岗位（如研究员、运营、文档员）只需要改 `.super-team/config.json`，不用重新发插件。

PM 启动子代理时使用 `superteam_claim` 返回的 `worker_name`（如 `dev-t0001-1`）和简短 description；工具从本次 claim 保存的工作包读取完整 prompt。每个 worker 在一次任务后结束。DSH 会在 worker 结束时以完成通知唤醒空闲的 PM，PM 再去解析回复并领取下一步。

### 2.0 岗位与模型配置

项目级 `.super-team/config.json` 的每个岗位条目包含 `name`、`assignable`、`charter`、`model`：

- `model` 为 `{ provider, model, reasoning_effort? }` 时，本插件在启动该岗位的 worker 时把 `provider/model/reasoningEffort` 作为 DSH `AgentOptions` 直接传给 `ctx.subagents.startActivation`；该 worker 的会话记录里会保存自己的模型选择，之后每步使用该模型；PM 自己的模型不受影响。
- 不写 `model`、写 `null` 或 `"inherit"` 时，不传 `agentOptions`，worker 继承 PM 当前模型。
- 新增/修改岗位可通过 `superteam_role_config(action="set")` 对话完成，也可直接编辑 config 文件；新增岗位自动创建 `.super-team/roles/<role>/memory.md`。
- 该设计绕开了 DSH 内置 `subagent` 工具的 Host `subagentModelSelection` 允许列表（那是给“模型自行选择路由”用的）；这里的选择权来自用户配置的岗位模型，PM 模型不能随意更改路由。代价是插件没有配置提供商/API Key 的能力，provider/model 必须是 DSH Models 中已经可用的路由；不可用时会清晰地报错。
- 正在运行的 worker 不会热切换模型；新配置影响后续领取和启动的 worker。

## 2.1 长期 PM 指挥台与项目隔离

DSH 的 Session 是对话窗口，模型不会把一个会话里的上下文自动带到另一个会话。为了让用户“长期只找一个 PM”，本插件把项目长期身份放在工作区文件里，而不是放在某次对话历史里：

- `.super-team/office.json` 保存 `pmSessionId`、会话标题和值班调度记录；
- `superteam_status` 首次以某个会话调用时，如果 `pmSessionId` 为空，就把当前会话绑定为主 PM；之后的调用返回 `office.is_primary_pm`、`office.pm_session_id`、`office.title` 和 `office.warning`；
- 所有会修改状态的方法（`taskCreate` / `claim` / `complete` / `deliver` / `escalate` / `resume` / `memory` / `recordTick`）都检查当前会话是否是主 PM；不是则抛出 `NOT_PRIMARY_PM`，工具返回明确错误，PM 被告知回到原会话；
- `superteam_adopt_session(confirm=true)` 允许在用户明确确认后迁移指挥台。插件会在存在 `active` / `delivering` 任务时拒绝迁移，以免一个正在运行的任务被两个 PM 干扰；迁移后旧会话自动失去写权限；
- office 标题由插件在首次绑定/迁移时通过 DSH `sessionTitle` 服务设为 `PM · <项目名>`（如果服务可用），便于在侧边栏识别和置顶。

这个机制让“一个项目一个 PM”成为可机检的约束，而不是仅靠用户自觉。它也意味着：如果用户不小心为新需求新建了会话，新会话 PM 不会悄悄建立第二个账本控制者，而是会提示回到原指挥台。

### 2.2 后台值班（主动推进）

`superteam_tick` 在 [`src/tick.mjs`](../src/tick.mjs) 中实现，通过 DSH 的 `ctx.schedule` 服务操作 Host 的定时任务：

- `ensure`：如果当前主 PM 会话尚无值班调度，就以 `target = { kind: 'session', sessionId: 当前主 PM }`、`timing = { kind: 'every', every_seconds: N*60 }` 创建一条标题为 `Superteam tick · <项目名>` 的任务；如果已有（`office.tick.scheduleId` 或匹配标题/目标的当前会话调度），就更新它的频率、重设目标为当前会话并启用，不产生重复条目；
- `status`：返回 DSH 中该调度的实时状态、频率和下一次触发时间；
- `pause`：把调度设为 `active:false`，保留历史；
- `disable`：删除该调度并清掉 `office.tick`；
- 迁移指挥台后，在新会话重新 `ensure` 会把旧调度编辑重定向到新会话，而不是新建第二条。

值班的 prompt 是一个固定的后台检查指令，明确要求 PM：

1. 先 `superteam_status`，非主会话安静结束；
2. 有 ready 工作或待交付任务时按正常闭环推进；
3. 有 active 时只在收到完成通知或认领已过期时继续，不重复派单；
4. 有 `needs_human` 时不重复追问、不替用户回答；
5. 没有 ready/active 且没有新用户输入时，要求模型直接安静结束，不新建任务、不调度、不输出“NO_WORK”或进度消息；模型偶尔仍可能留下一条极短的收尾文本，这不影响状态，也不会生成任务或调度变更。

DSH 的定时任务只在 DSH 进程运行时触发；电脑睡眠或 DSH 退出时不会工作，重启后只投最近一次错过的触发。这些都是平台行为，插件在用户文档里明确说明。

## 3. 任务状态机

状态按任务保存在 `.super-team/tasks/<id>/task.json` 和 `history.jsonl`；集成日志在任务 `artifacts/`，索引在 `.super-team/index/`。实现在 [`src/team-store.mjs`](../src/team-store.mjs)，PM 工具绑定在 [`preset.js`](../preset.js)，配置面板 RPC 绑定在 [`index.js`](../index.js)。存储细节见 [STORAGE.md](STORAGE.md)。

任务 schemaVersion 为 3，`revision` 从 1 开始，任何任务元数据或 history 变更都会递增。任务现在是统一工单：需求、缺陷、任务等由项目 `ticket_types` 中的 `type` 区分，并记录 `reporter_role`、`assignee_role`（主负责人，初始为流程第一个岗位，随步骤推进自动更新）与 `co_assignee_roles`（最多 8 位额外共同负责人，需为可执行岗位，独立于流程步骤）；读接口返回合并去重后的 `assignee_roles`，岗位名下工单与 `assignee_role` 筛选包含共同负责人，但当前流程步骤的领取资格仍只由 `assignee_role`/步骤决定。`TeamStore.taskUpdate` 支持修改 pending/needs_human 工单的元数据（标题、目标、验收、上下文、优先级、类型、报告人、`assignee_roles` 共同负责人、写范围、依赖、模型覆盖、预算、记忆过滤），但必须带 `expected_revision`；`steps` 只在尚未开始的全新 pending 工单上可改，依赖必须无环。版本引用的普通工单仍可编辑，仅发版门禁工单被锁定。PM 的 claim / complete / deliver / escalate / resume / worker_control（heartbeat/stop/retry）也要求 `expected_revision`，worker 的 complete 要求 claim 返回的 revision；不匹配统一报 `TASK_STALE_REVISION`。

状态值与含义：

| 状态 | 含义 |
|---|---|
| `pending` | 有下一步工作可以领取 |
| `active` | 某一步被领取，worker 正在执行（带一次性 token） |
| `ready_delivery` | 所有步骤通过，等待 PM 汇总交付 |
| `delivering` | PM 已领取交付权（带一次性 token） |
| `needs_human` | 等用户决定或回答；带 `gate.question` 和最近失败证据 |
| `delivered` | 已写出交付报告并结束 |

每个任务字段包括：

- `title` / `objective` / `acceptance` / `context` / `priority` / `write_scopes`
- `steps`（有序岗位 id 列表）、`currentIndex`
- `results`（按步骤下标保存的最新 `done` 结果）
- `history`（所有尝试记录）
- `feedback`（评审打回和重试的证据）
- `decisions`（用户答复）
- `failures`（当前连续失败次数）
- `active`（`kind`, `token`, `index`, `role`, `attempt`, `workerName`, `startedAt`）
- `gate`（`question`, `options`, `askedAt`, `resumeStatus`）
- `deliveredAt` / `deliveryPath`

### 3.1 正常推进

1. `superteam_task_create` 校验参数，生成 `T0001` 这样的 id，task 进入 `pending`，`currentIndex = 0`。
2. PM 调 `superteam_status` 看到 ready 队列，调 `superteam_claim(task_id)`：
   - 若 task 是 `pending`，检查没有其他 `active`/`delivering` 任务；
   - 生成随机 token、worker 名（`<short>-<taskid>-<attempt>`）；
   - 状态改为 `active`，记录 `active.kind = "work"`；
   - 返回完整 `instruction` 工作包和该岗位的 `model`（可能为 `null`）。
3. PM 用 `subagent(name, description)` 启动员工。工具校验 active claim 与 `dispatchedAt`，读取领取时保存的完整 prompt，按岗位模型调用 `ctx.subagents.startActivation`，成功后记录派发时间。目标、验收、约束与岗位职责在 prompt 中完整保留，相关交接全文在执行前由员工按行读取。
4. worker 完成后，PM 解析最终回复并调 `superteam_complete(task_id, token, outcome, summary, evidence, risks, memory_note)`。
5. `outcome = "done"` 时把结果存到 `results[currentIndex]`：
   - 还有下一步：`currentIndex += 1`，状态回 `pending`；
   - 最后一步：状态变 `ready_delivery`。
6. worker 的 `MEMORY` 内容通过 `_appendMemory(role, memory_note, taskId)` 追加到该岗位自己的 `memory.md`。
7. 全部通过后，PM 调 `superteam_claim(task_id)` 得到交付 token 和 delivery packet（不启动 worker）。
8. PM 写报告并调 `superteam_deliver(task_id, token, report, memory_note?)`：写 `.super-team/deliveries/Txxxx.md`，task 变 `delivered`，并把报告返回 PM 让它发给用户。

### 3.2 评审不通过

worker 在评审/测试岗可以返回：

```
OUTCOME: changes
SUMMARY: 具体失败点
EVIDENCE: 可复现的命令/文件/断言证据
```

`superteam_complete(outcome="changes")` 时：

- `failures += 1`；
- 从当前下标向前找最近的 `developer` 步骤作为退回归宿；找不到就退回前一步（若当前就是第一步则留在原地）；
- 清空该下标及之后的结果 `results`（确保旧的成功结果不会污染重做后的交付）；
- 把反馈记录到 `feedback`，继续从目标步骤开始；
- 若 `failures >= settings.maxFailures`，状态改为 `needs_human`，把问题和最近的证据写进 `gate.question`，等用户决策；不再自动继续。

`resume` 时记录用户答复到 `decisions`，把 `failures` 归零，根据 `gate.resumeStatus` 恢复为 `pending` 或 `ready_delivery`。

### 3.3 重试与阻塞

- `outcome = "retry"`：worker 失败、输出为空、解析不出标签、结果不可用等。`failures += 1`，在同一岗位重试；超阈值进入 `needs_human`。反馈的 `fromRole` 标为 `pm`。
- `outcome = "blocked"`：worker 需要用户做决定或缺少权限。直接进入 `needs_human`，`gate.question = SUMMARY`，等答复。
- PM 自己需要用户决定时也可调用 `superteam_escalate`（只能在无活跃步骤时用），记录问题和可选选项。
- 任何 `pending` 任务只能由 `superteam_claim` 进入 `active`；`needs_human` 任务必须经 `resume` 才能继续；`delivered` 任务不可再领取。

### 3.4 单活约束与并发

- 状态模块用每进程内的 promise 队列按工作区串行化所有读写（`withRootLock`），一次 `status/taskCreate/claim/complete/deliver/...` 的读-改-写不会被同进程内并发调用打断。
- `claim` 会拒绝在已有 `active` 或 `delivering` 任务时再领取第二个任务，返回 `ANOTHER_TASK_ACTIVE`。
- 写文件采用临时文件 + rename 的原子替换；事件日志是追加写。
- 这个锁是进程内锁，不防跨进程同时修改同一工作区。跨会话并发时应只让一个 PM 管理一个项目。

## 4. 工作包（worker 收到的任务书）

`superteam_claim` 为 work 步骤生成的 `instruction` 是一个自包含的 Markdown 工作包，包含：

- 任务元数据：task id、标题、角色显示名、步骤序号、尝试次数、优先级、工作区路径；
- 岗位章程（`roles[role].charter`）；
- 目标（objective）、验收标准（acceptance）、额外约束（context）、写入范围（write_scopes；并行模式下是硬锁，空值/通配符/绝对路径视为整项目锁）；
- 最近最多 3 个步骤的成功结果摘要和有界证据；
- 最近最多 3 条打回/重试反馈；
- 最近最多 3 条已记录的用户决策；
- 该岗位私有长期记忆的最近一段（上限 `memoryExcerptChars`，超出时带截断提示）；
- 本次角色提示（评审岗强调独立验证、不改实现；开发岗强调不改验收标准；策划岗强调只出方案等）；
- 明确禁令：不创建/领取/修改团队任务、不直接与用户对话、不派生子代理、不 push/部署/删除生产数据/付费/改凭据/绕过测试等；
- 要求最终回复严格使用以下标签：

```
OUTCOME: done | changes | retry? blocked
SUMMARY: ...
EVIDENCE: ... (none if none)
RISKS: ... (none if none)
MEMORY: ... (none if none)
```

实际允许的 `OUTCOME`：非评审步骤为 `done | blocked`（`retry` 由 PM 在失败时使用）；评审步骤为 `done | changes | blocked`。PM 解析标签并写入 ledger；解析不到时按 `retry` 处理。

工作包不做历史对话拼接。目标、验收、约束、建议写入范围、岗位章程和执行规则完整保留，包长度随要求增长。辅助摘录共享 10000 字符预算。每次领取都会先原子写入 `.super-team/handoffs/<task>/<worker>-s<step>-<uuid>.context.md` 和 `.prompt.md`，再保存 active 状态；前者保存全部用户决定、评审反馈、当前有效的成功步骤结果、changes / retry / blocked 的完整失败证据与风险，以及该岗位完整记忆，后者保存本次派发 prompt。员工执行前读取相关完整内容，PM 交付前读取完整决定、证据与风险。交付包同样保留完整目标、验收与约束，并给出完整交接路径。

## 5. 长期记忆

### 5.1 文件格式与隔离

每个岗位在 `<project>/.super-team/roles/<role>/memory.md` 有一个文件。文件开头是带角色名的说明头，下面是追加的条目：

```
- [2026-12-29T05:59:33.041Z] [T0001] <note>
```

岗位直聊的会话绑定记录在同目录的 `chat.json`（schemaVersion 1、role、sessionId、title、createdAt、updatedAt），不保存聊天正文；JSON 损坏时该角色的直聊读取/绑定报 `ROLE_CHAT_INVALID`，不覆盖原文件。工作时用户留下的留言存在 `inbox.json`（schemaVersion 1、role、messages[]，每条含 id/from/content/createdAt/readAt），不会自动写入岗位记忆，也不会触发模型唤醒；岗位直聊工具 `read` 会把未读标记为已读并返回给模型。

- 写入时如果多行会压成一行（换行前加缩进），防止破坏 Markdown 列表结构。
- 审计/只读岗位也能记录评审经验。
- PM 的角色记忆可通过 `superteam_memory(role="pm")` 手工读取、追加或压缩；worker 的 `MEMORY` 由 PM 在 `complete` 时传 `memory_note`，PM 自己的交付经验由 `deliver` 的 `memory_note` 写入。
- 写记忆时只允许一串布尔值控制是否写入；空值或 `"none"` 会被拒绝写入（`_appendMemory` 返回 false）。
- 不保存密钥、用户隐私或模型隐藏推理；这是写给模型看的项目经验，不应包含敏感信息。

### 5.2 注入与压缩

- `superteam_status` 默认只返回所有岗位的记忆统计（字符数、是否超过 `memoryWarnChars`），不返回 PM 记忆正文或最近交付列表；显式 `include_memory` 和 `include_delivered` 才附带有界详情。
- `superteam_memory` 的 `read` 默认只返回最近一段有界文本，`full: true` 才返回完整文件；`search` 在 Host 本地按关键词匹配记忆条目，不调用 embedding 或额外模型。
- 工作包默认嵌入当前执行岗位最近最多 1600 字符的记忆，配置上限为 5000；PM 记忆 excerpt 默认上限为 1200、最高 12000。辅助摘录有界，相关交接全文可通过只读 handoff 文件恢复。面板记忆分页为直接文件读取，不调用模型。
- 超过推荐长度时，PM 会看到 `needs_compaction: true`，可以用 `superteam_memory(action="replace", content="...")` 重写该岗位记忆为简短版本。

### 5.3 持久化的边界

- 记忆是工作区文件，不是模型权重的一部分；删除项目目录会删除其中的账本和记忆。
- 手动修改记忆文件在技术上可行；有任务进行时建议不要这样做，避免与 PM 正在读取的内容冲突。
- 如果要把 `.super-team/` 提交到 Git，请确认其中没有你不想公开的项目细节。

## 6. 看板、事件日志与交付

- `.super-team/BOARD.md`：每次保存状态后重新渲染。包含项目名、目标、进行中、待开始、待用户决定、待 PM 交付、最近交付、角色和记忆位置。它是生成物，不要手改。
- `.super-team/ledger.sqlite`：SQLite 账本（WAL）；`tasks` 保存任务定义/当前流程/交付信息（`data` 为 task schemaVersion 3 JSON，`revision` 必填且每次变更递增），`task_history` 保存追加式步骤历史，`task_comments` 保存评论，`versions` 保存版本元数据，`events` 保存审计事件；`tasks` 的 `status/type/assignee_role/reporter_role/version_id/updated_at` 有索引。
- `.super-team/config.json` 的 `ticket_types`：项目工单类型注册表（key、label、description、主题色 `color`、有序 steps）；团队模板携带同一结构（含颜色）并在保存/预览/套用时合并或替换。`.super-team/ticket-fields.json` 的 `select` 字段可带 `option_colors`（选项→主题色名），只影响工单行、展开摘要与详情弹窗的芯片配色。
- `.super-team/versions/<id>/release.md`：版本发布记录；版本元数据在 SQLite `versions.data` 中（schemaVersion 2，`ticket_ids` 引用真实工单），`progress` 与门禁状态从工单现场实时派生。
- `.super-team/tasks/<id>/artifacts/`：集成成功/失败日志，任务文件只保存 `output_path` 与 `output_bytes`。
- SQLite `events` 表：追加式结构化事件（task_created、claimed、step_completed、escalated、resumed、delivery_claimed、delivered 等）；用于审计和排障，不参与状态决策。
- `.super-team/index/role-sessions.json`：岗位到历史会话 id 的索引，绑定直聊、席位 claim、worker dispatch 和 complete 时更新；`roleSessionIndex()` 不再扫描全量事件或任务历史。
- `.super-team/index/memory-organized.json`：岗位最近一次记忆整理回执；`roleMemoryOrganizedSince()` 先查索引，索引缺失才回退扫描事件目录。
- `.super-team/office.json`：项目主 PM 会话的绑定（`pmSessionId`、标题）和值班调度记录（`tick.scheduleId`、`everySeconds`、目标会话）。
- `.super-team/deliveries/Txxxx.md`：PM 最终交付报告正文，含交付时间、目标、步骤顺序和报告。
- `.super-team/roles/<role>/memory-history/`：记忆覆盖前的最近 5 个版本。
- `.super-team/archive/legacy-v1-<timestamp>/` 与 `.super-team/archive/json-ledger-<timestamp>/`：迁移备份的旧 `state.json`/`events.jsonl` 和旧 JSON 任务/版本元数据；`artifacts/`、`release.md` 保留在原路径。

完整存储设计、保留策略和迁移步骤见 [STORAGE.md](STORAGE.md)。

## 7. 与 DSH 平台能力的对接

- **Agent Preset**：`cordis.patch.yml` 插入 `preset-superteam` 和 `preset-superteam-worker` 两行，包名分别为 `@deepseek-ai/dsh-agent-preset`，preset id 为 `superteam` / `superteam-worker`。安装本 bundle 后，新建会话的预设列表就会出现「超级团队」。
- **Host 插件与工具注册**：包根 `index.js` 是 Host RPC 插件，导出 `name = 'superteam-host'`，注入 `connection`、`webServer`、`agents` 和 `workingDirectory`，注册 `/superteam` RPC 路由；全局只读接口通过可选服务 `ctx.get('workspaceRegistry')` 读取工作区目录，缺失时返回 `superteam/workspaces-unavailable`，不影响既有面板接口。`preset.js` 是仅由 PM 预设挂载的工具插件，注册 `superteam_*`、`superteam_tick` 和受控 `subagent` 工具；`cordis.patch.yml` 通过包根名称加载 Host 入口，并在 PM preset 中单独挂载 `dsh-super-agent-team/preset`。
- **会话身份与标题**：PM 工具把 `exec.agent.session.id` 注入各 store 方法；主 PM 绑定首次建立后，Host RPC 插件 `index.js` 可选地调用 DSH `sessionTitle.rename(agent.session, title)` 把会话标题设为 `PM · <项目名>`（若服务不可用则在 RPC 结果中返回 `title.applied: false`，不影响配置写入）。
- **子代理**：PM 预设不再挂载内置 `@deepseek-ai/dsh-tool-subagent`，改由本插件注册同名 `subagent` 工具。它只接受当前 active claim 的 worker_name，读取 `.super-team/config.json` 中该岗位的 `model` 构造 `AgentOptions`，然后调用 `ctx.subagents.startActivation({ provider:'spawn', name, label, prompt, parent, agentPreset:'superteam-worker', agentOptions, signal, delivery:'parent' })`。成功后 `markWorkerDispatched` 记录 `active.dispatchedAt`，同一 claim 的第二次启动会被拒绝。worker 仍默认继承 PM 的限额；模型可选继承或由岗位配置指定。
- **完成通知**：DSH 子代理运行时在 worker 结束后向休眠的 PM 投递完成通知并唤醒它，因此不需要轮询，也不需要额外守护进程来推进当前任务。
- **定时任务**：`superteam-core` 通过 `ctx.inject(['schedule'], ...)` 在 schedule 服务存在时注册 `superteam_tick`；它直接调用 `ctx.schedule.create/edit/view/list`，以当前主 PM 会话为 target 创建/更新唯一一条 `every` 调度。PM 预设同时挂载 `@deepseek-ai/dsh-tool-schedule`，用于兜底或用户直接管理日程；worker 没有这两个入口。是否创建、修改定时任务由 PM 按用户明确授权决定；定时任务的投递和执行由 DSH 进程负责，DSH 不在运行时不会触发。
- **Web 配置面板**：`package.json` 的 `dsh.client` 声明 Web Client 入口（并在 `dsh.client.inject` 中声明会话 UI、工作区 UI 与模型选择 UI 的激活顺序），`client.js` 注册 Loader factory、composer dock 入口、左侧 `sidebar.panellist` 入口（id `superteam`、order 60）与根作用域 `main` 面板（key `superteam`）。面板通过 `connection.rpc.call('/superteam', endpoint, payload)` 访问 Host。`getPanel` 与 `getRoleDetail` 为只读查询，后者返回员工活动、分页 history 与完整可翻页的记忆，不返回 claim token。`bind`、`saveRole`、`deleteRole`、`setTick`、`adopt` 在 Host 检查 live session、工作区、preset 和主 PM 权限。删除通过 `configureRole(action="delete")` 实施，保护 PM、最后一个可执行岗位和被未交付任务引用的岗位，清理 defaultSteps 并保留原岗位文件。历史任务仍按 role ID 查询与展示。未初始化或尚无 PM 的工作区增加 `createTeam`：以当前会话工作区为 `workspaceId` 新建 `agentPreset:'superteam'` 会话，`store.status` 绑定为 PM 指挥台并应用标题；已有 PM 时幂等返回现有会话；Client 在未初始化面板提供「快速创建团队」，成功后刷新会话列表并打开新 PM 会话。
- **岗位模型下拉**：编辑/新增岗位表单在“指定模型”时通过可选 Client 服务 `ctx.get('modelDirectories')` 读取 DSH 共享模型目录（`catalogState` + `readCatalog` / `refreshCatalog`），按 `groups[].id/name/models[].id/name` 渲染按提供方分组的下拉选项；选中模型后用该模型的 `reasoning.defaultEffort` 和 `reasoning.efforts` 驱动推理强度下拉。保存时仍发送原 `saveRole` 的 `{ provider, model, reasoning_effort? }` 结构，Host 的校验与路由逻辑不变；模型目录不可用时只显示错误/重试和继承 PM 模型选项，不回退到手填 provider/model id。已保存但当前目录不再提供的旧模型/推理强度会作为禁用的“当前配置”项保留，避免编辑其他字段时被静默改路由。
- **团队模板**：`src/team-templates.mjs` 拥有六个只读内置模板（`general` / `software-dev` / `game-dev` / `art-team` / `quick-fix` / `research`）、模板校验/归一化、用户级自定义模板库 `TemplateLibrary`、纯函数套用计划 `buildTeamTemplateApplyPlan` 与模型偏好核对 `resolveTemplateModelPreferences`。`quick-fix` 保留 developer→tester 独立验收，`research` 为单岗规划流程，和完整三岗模板并存。自定义库默认写入 `~/.dsh/superteam-templates.json`（若 Host 进程有 `DSH_PROFILE_DIR` 则写入该目录），带进程内按文件串行锁和原子写入；内置模板不能更新或删除，省略 `template_id` 时新建自定义模板，已有自定义 id 更新并保留 `created_at`，未知 id 或内置 id 拒绝写入。`src/team-errors.mjs` 抽出共享 `TeamError` 以避免 `team-store` 与模板模块的循环依赖；`team-store` 重新导出它保持旧导入路径兼容。
- **模板套用口径**：`buildTeamTemplateApplyPlan` 同时被预览和写入使用。`tasks.length === 0` 为 `replace`：按模板完全替换岗位集合、默认流程和岗位模型（旧角色记忆/历史文件保留）；否则为 `merge`：新增模板新岗位、更新同名岗位名称/职责/可执行性、设置模板默认流程，保留旧岗位、已有同名岗位模型与已有任务 `steps`。若模板把仍被未交付任务引用的可执行岗位设为不可执行，保留可执行并产生 `assignment_warnings`。`TeamStore.applyTeamTemplate` 在项目写锁与主 PM 权限检查下落盘 `config.json`、创建新岗位记忆、重写看板并追加 `team_template_applied` 事件。模板只定义编制与流程；模型偏好用 Host `ctx.get('llm').isModelInCatalog` 核对，不可用则本次回退为继承 PM 模型并在预览列出，不修改已落盘的模板本身。已套用项目保存自己的配置副本，模板之后的修改或删除不会回写已有项目。
- **模板入口**：Host `/superteam` 增加 `listTemplates` / `previewTemplate` / `applyTemplate` / `saveTemplate` / `deleteTemplate`。`listTemplates` 与 `previewTemplate` 只读，允许普通会话或副会话查看；`applyTemplate` / `saveTemplate` / `deleteTemplate` 复用既有 `requireWritable`，要求 live 的 `superteam` 预设会话且是项目主 PM 会话，套用后同步会话标题。Client 配置面板新增第五个「模板」页签，支持预览差异、确认套用、从当前团队另存、复制内置模板、自定义模板岗位与流程编辑及删除确认；未初始化项目的绑定视图增加「先选择团队模板」入口，套用会同时初始化/绑定项目。`preset.js` 增加 `superteam_team_template` 工具（`list` / `preview` / `apply` / `save_current`），`save_current` 也拒绝非主 PM 会话；`cordis.patch.yml` 的 PM persona 规定未经用户明确要求或确认不得套用或保存模板。DSH 预设注册保持不变。
- **全局「超级团队」页**：`listTeams` 遍历 DSH 工作区注册表，以主目录去重，仅纳入存在 `.super-team/config.json` 且快照可读的工作区；单个损坏账本进入 `errors` 数组，不遮蔽其他项目。`getTeam` 与 `getTeamRoleDetail` 只接受 `workspace_id`，忽略传入的 `sessionId`，返回 `can_write/can_bind/can_adopt = false`、`session_id = null`、`session_preset = null`，复用 `TeamStore.panelSnapshot({})` 与 `roleDetail` 的只读口径；`pm_live` 由 `ctx.agents.get(pmSessionId)` 判断。Client 全局页不会调用任何写端点；「打开主 PM 会话」通过可选 `ctx.uiWorkspace.openSession(pmSessionId)` 切换会话。`main` 页与 `sidebar.panellist` 入口使用同一 id，因此 `ctx.layout.selectPanel('superteam')` 可独立选中而保留当前会话。
- **发布载体**：Client 入口会出现在所有会话的 composer dock 中；只有 `superteam` preset 会话可请求写操作。没有 DSH schedule 服务时，岗位和状态仍可查看，值班控制不可用。

- **岗位直聊**：不新增 DSH 预设，复用 `superteam-worker` 运行壳；`worker.js` 作为 `superteam-role-chat` 插件挂到 worker 预设，注册 `superteam_role_chat`、`superteam_role_work` 与 `superteam_ticket_submit`。`superteam_ticket_submit` 只允许绑定岗位直聊会话调用，reporter 强制为该绑定岗位，类型必须存在于项目 `ticket_types`，默认流程与初始负责人来自类型定义；提交工单不等于领取或执行。绑定文件 `.super-team/roles/<role>/chat.json` 由 `TeamStore.getRoleChat / bindRoleChat / getRoleChatBySession / appendRoleChatMemory` 管理：PM 角色拒绝、每角色一个直聊会话（除非显式 replace）、一个会话不能绑到两个角色。Host `/superteam` 增加 `getRoleChat`（返回绑定、`workspace_id`、`pending_message_count` 和 `activity`）、`getRoleChatForSession`（按当前会话反查绑定，返回同一份 `chat` / `activity` / `workspace_id`，非直聊会话返回 `chat:null`）、`ensureRoleChatStarted`（Client 同时传 `workspace_id` 与 `role`：若 `workspaceRegistry.archivedSessionIds` 包含绑定会话，则不需要唤醒旧会话，直接新建 `superteam-worker` 会话、改绑、注入上下文、应用岗位模型/标题并开场，旧会话保持归档；否则先按岗位配置应用会话级模型，再在会话记录的 preset 不是 `superteam-worker` 时新建正确执行角色会话、改绑、补注入上下文并开场，旧会话归档；对正确的 worker 会话，再读取事件：若没有任何 user/assistant/turn 记录，说明是旧版本遗留的空白会话，则补注入岗位直聊上下文并发送一次【岗位直聊开始】；已有轮次或 agent 正在运行时跳过，避免重复开场）、`bindRoleChat`、`leaveRoleMessage` 与 `forceRoleMeeting`。`bindRoleChat` 在 `created`/`replaced` 时与 `resetRoleChat` 新建会话后都会调用 `applyRoleChatModel`，用 `agent.model.select` 写入岗位配置的会话级模型（不改全局默认）；未配置模型或模型为空才继承默认。`getRoleChat.activity` 含 `working`、active 任务脱敏摘要，以及该岗位的 `assigned_tickets` / `reported_tickets`；`bindRoleChat` 在 `_roleActivity.status === 'working'` 时拒绝 `ROLE_CHAT_BUSY`，所以没有直聊时工作中不能新建绑定；已有直聊可打开查看，但自主席位运行中由客户端守卫限制输入。`leaveRoleMessage` 只写收件箱，不改变任务或打断 worker。`forceRoleMeeting` 必须 `confirm=true`：`interruptRoleWork` 先把 active 步骤清空、任务转 `needs_human`、把中断原因写入 feedback/interruptions 并追加 `role_work_interrupted` 事件，Host 再按 active 的 `claimant` 调用 `agent.cancel({kind:'user'})` 或 `subagents.interruptByUser(childSessionId)`（`workerSessionId` 来自 `markWorkerDispatched`）等待短时 idle；随后 Client 才能打开直聊。会后 `superteam_resume` 可回到 pending 重试。该中断是账本级安全：默认串行模式仍共享主工作区，半截文件可能保留；开启并行后 active 任务在独立 worktree，中断只留下任务分支/工作区改动，主工作区不受影响，但不会自动回滚。
- **直聊注入/工具**：Host 在 `bindRoleChat` 后用 `agent.inject()` 注入【岗位直聊绑定】。注入要求：直聊只在空闲时可用；若 `read` 显示 `working`，不得假装实时指挥、不得声称已打断；读取 `pending_messages` 后逐条回应；直聊中不领活，只有收到【岗位自主唤醒】时才使用 `superteam_role_work`；无法越权修改任务/岗位/值班/交付。`superteam_role_chat(read)` 返回绑定角色的职责、私有记忆、工作记录、activity 和未读留言（并消费留言）；不含 PM 私有和 claim token。`remember` 只追加自己记忆，不改任务账本。Client 配置面板岗位行与全局页岗位详情提供「找 TA 聊聊」；`openRoleChatSession` 先 `getRoleChat`：若当前直聊会话存在 `role-seat` 的 active worker，返回忙碌态给 `RoleChatGate`；已有直聊在 PM 子代理运行时可直接打开（输入区只显示提示条），打开前调用 `ensureRoleChatStarted`，同时带上 `workspace_id`、`role` 与当前 `sessionId`，以修复旧版空白会话、错误 preset 或已被归档的旧会话并应用岗位模型；若返回了替换后的新 `session_id` 或本次补发了开场且 `sessions.refresh` 可用，则先刷新会话列表再 `openSession` 新会话；没有直聊时 `activity.working` 仍返回忙碌态以避免创建空白会话；否则首次用 `sessions.create({workspaceId, agentPreset:'superteam-worker'})` 新建独立会话后 `bindRoleChat`，之后打开既有会话。这里不能用 `uiWorkspace.connectWorkspace()`：它会复用空白会话，而绑定后的直聊会话仍是空白，容易被其他岗位复用并触发 `SESSION_ALREADY_BOUND`。`RoleChatGate` 可留言或二次确认后强制拉会；成功后重新打开空闲直聊。
- **侧栏直聊守卫**：Client 在 `conversation.input.dock` 注册 `RoleWorkBanner`，在 `conversation.input.overlay` 注册 `RoleComposerGuard`，按当前 `sessionId` 每 3 秒轮询 Host `getRoleChatForSession`（窗口聚焦或重新可见时也刷新），并订阅会话标准 Hook `useSession(s => s.running)`，在席位开始/结束运行时立即重取状态。当 `activity.working` 且 active worker 来自 PM（`claimant !== 'role-seat'`）时，直聊席位空闲，不遮挡原生 composer，只在输入区上方显示提示条（含带二次确认的强制拉会按钮）：当前任务是 PM 派出的子代理、这个直聊只读岗位账本、不连实时 worker、消息不会实时送达或打断它。存在 `claimant === 'role-seat'` 且 `seat_session_id` 匹配当前直聊会话的 active worker 时，`RoleComposerGuard` 以 `conversation.input.overlay` 的锚点测量 composer card 高度，用绝对定位的警告覆盖层盖住整个 composer card，并通过捕获阶段的 `keydown/keypress/beforeinput/paste/drop/cut/mousedown/click/touchstart` 与 `focusin` 重定向阻止原生键盘、粘贴和点击提交；覆盖层提供留言框（`leaveRoleMessage`）和带二次确认的强制拉会（`forceRoleMeeting`），两者都沿用 Host 现有 RPC 权限。轮询失败时保留上一份状态以免瞬时失败丢失留言草稿；会话关闭或不再绑定时覆盖层随组件卸载消失。该限制在 DSH 输入层实现，不修改 DSH 核心、不授予直聊工具打断权限；直接发送被界面挡住，留言仍写入岗位收件箱，等自主席位空闲后再由直聊读取。
- **多岗位会议**：PanelDock 标题栏在 `data.office.pm_session_id` 存在时提供「拉会」；`RoleMeetingDialog` 多选 2–5 个可执行岗位、填写主题、可选强制中断，调用 Host `startRoleMeeting({sessionId, roles, topic, confirm:true, interrupt?, interrupt_confirmed?})`。Host 校验岗位数量/可执行性/PM，读取 `panelSnapshot` 与各岗位 `roleDetail(memory_limit=60000, records_limit=6)`；以 `office.pm_session_id` 的 agent 为父级，用 `subagents.startActivation({provider:'spawn', agentPreset:'superteam-worker', agentOptions: role.model, delivery:'caller', signal: AbortSignal.any([rpc, timeout])})` 并行启动临时会议代表（最多 5 人，先检查 `subagents.capacityOf(pmAgent)`；单个启动失败只标记该代表失败，其余继续）。每个代表的 prompt 只包含本岗位职责、记忆尾部 5k 字符和 6 条近期记录，并明确禁止调用工具、领任务、改文件或记忆、联系其他代理。代表以 `activation.result` 收集最终 `output`，`Promise.allSettled` 汇总；`TeamStore.saveMeeting` 写 `.super-team/meetings/<meeting-id>.md` 并追加 `meeting_recorded` 事件；Host 随后用 `pmAgent.followup` 把带发言人标注的原始发言发给 PM，由 PM 整理会议纪要。默认不中断任何在岗工作；`interrupt=true` 且 `interrupt_confirmed=true` 时，只对选中且确实在岗的岗位逐个执行 `interruptRoleWork` + `cancelInterruptedRoleWork`，任务转 `needs_human`、半截文件不回滚，未在岗岗位进入 `interrupt_skipped`。会议不进入任务账本，不计步骤或交付。Client 结果弹窗显示每个代表的发言/失败原因、被中断岗位、记录路径，并可打开 PM 指挥台。
- **岗位记忆整理与上下文重置**：`worker.js` 的 `superteam_role_chat` 增加 `read(full_memory=true)` 与 `replace_memory`；`TeamStore.replaceRoleChatMemory({role, sessionId, content})` 校验会话绑定后，先把旧记忆备份到 `roles/<role>/memory-history/`（最多 5 版），再以 `memoryHeader + content` 原子重写 `roles/<role>/memory.md` 并追加 `role_chat_memory_organized` 事件，`roleMemoryMeta` / `roleMemoryOrganizedSince` 供 Host 核对；`roleMemoryOrganizedSince` 优先读 `index/memory-organized.json`。`getPanel` 返回当前会话的 `role_chat`（仅员工直聊非空），面板头部据此显示「重置上下文」。Host `resetRoleChat(confirm:true)` 仅在会话是绑定的 `superteam-worker` 直聊、岗位空闲且 agent idle 时执行：先在 `wakeState` 标 `resetting` 阻止唤醒扫描，调用 `agent.followup(【记忆整理】)` 让员工读全量记忆并用 `replace_memory` 写回；`whenIdle`（默认 180 秒超时）后核对本轮 `role_chat_memory_organized` 事件，未写回则保留原会话并报 `ROLE_MEMORY_NOT_TIDIED`；核对通过后由 `sessionController.create({workspaceId, agentPreset:'superteam-worker'})` 新建会话、`bindRoleChat(replace:true)` 改绑、注入岗位上下文/标题，最后用 `workspaceRegistry.archiveSession(old)` 归档旧会话（归档失败仅回传 `archive_error`）。Client 成功后刷新会话列表并打开新会话。
- **员工工作统计**：`TeamStore._roleWorkStats(state, roleId)` 从任务 history 汇总 `attempts / done / work_ms / timed_steps / last_work_at`（缺少 `durationMs` 时用 `finishedAt` 与 `startedAt/claimedAt/dispatchedAt` 补算），`roleDetail.stats.work` 与 `panelSnapshot.roles[].stats.work` 返回。新完成步骤的 history 额外记录 `claimant / workerSessionId / seatSessionId`；`roleSessionIndex()` 优先读取 `index/role-sessions.json`，再补充当前 `chat.json` 绑定，索引缺失时才从 `role_chat_bound` 事件和任务 history 重建（读取路径不落盘）。Host `collectRoleUsage(ctx, store)` 优先用 DSH 投影缓存（`sessionProjections.getProjections` 对 live 会话、`getProjectionsFromCache` 对冷会话读取 `tokenUsage` / `sessionStats` / `contextTimeline`），并用 PM 会话的 `subagentCatalog`（worker 名 `plan-/dev-/qa-/audit-/bal-…` 映射岗位）归属旧 worker 会话；没有投影或无法归属时才回退到读取 DSH 会话日志（live `agent.session.readEvents`，冷 `ctx.sessionQuery.readSession`），旧 worker 可按首个工包 `- Role: …（roleId）` 或绑定注入 `role id: …` 归属。两种路径都汇总 `sessions / model_steps / tool_calls / input_tokens / output_tokens / cache_read_tokens / cache_write_tokens / total_tokens`，同一会话只计一次。结果合并进 `getPanel / getTeam` 的 `roles[].stats.usage` 和两类员工详情 `stats.usage`，`usage_available=false` 表示缺 `sessionQuery`；同进程按 `sessionId + session.seq` 缓存，冷会话读一次。`collectRoleUsage` 在一次调用内对各会话并行读取（`Promise.allSettled`），`panelValue` 的 `liveTick` / `getRoleChatBySession` / `collectRoleUsage` 也并行执行；`panelSnapshot` 不再调用 `_parallelReadiness` 的 git 探测，`status` / `claim` / `roleClaim` 的容量判断仍使用新鲜就绪检查。Client 岗位行显示累计工时与 Token 合计，员工详情显示「工作统计」卡（PM 不显示），数值为模型上报用量而非账单金额。首次加载面板时 Client 以 `getPanel({include_usage:false})` 先拿首屏，Host 返回 `usage_pending:true` 且不扫描用量；Client 随后在后台调用 `getRoleUsage({sessionId})`，返回后把结果合并进岗位行（期间显示后台统计提示）。`getRoleUsage` 与 `getPanel` 默认路径共用同一份缓存与投影快路径；`getRoleDetail` / `getTeam` 仍可拿到完整 usage。
- **重置入口与自动开场**：`roleDetail` 额外返回该岗位的 `role_chat`；`bindRoleChat` 在新建/替换绑定后调用 `kickoffRoleChat` 向新会话发送【岗位直聊开始】的 `followup`，Client 在 bind 成功后立即 `openSession` 跳到新会话。`resetRoleChat` 既可由 `sessionId` 从绑定会话反推岗位，也可用 `role` + `workspace_id` 或任意 `sessionId` 定位 store 指定目标岗位；Host 按 `getRoleChat` 找到该岗位旧直聊，不在线时尝试 `sessionController.resolveAgent` 自动唤回，整理并改绑新会话后同样 `kickoffRoleChat`。岗位详情页右上角、员工直聊面板头部和 PM 指挥台面板头部均提供醒目的「重置上下文&整理记忆」按钮（`st-btn--reset`）。`roleDetail` 对 PM 返回 `office.json` 指向的指挥台会话（`role_chat`），因此 PM 详情页也可重置。Host `resetRoleChat` 对 `role==='pm'` 走 `resetPmCommandSession`：要求无 active/delivering 任务、旧 PM 会话 idle 且 preset 为 `superteam`；先让 PM 用 `superteam_memory(action="read", role="pm", full=true)` 读全量并用 `action="replace"` 写回（`TeamStore.memory` replace 现在也追加 `role_memory_organized` 事件供本轮回执核对）；确认写回后新建 `agentPreset:'superteam'` 会话、`adoptSession({confirm:true})` 迁移指挥台、更新标题；如果旧 `office.tick.scheduleId` 存在，用 `manageTick ensure` 把 schedule 的 target/prompt 改到新会话并保持原 paused/active 状态；随后自动发送【PM 指挥台新会话】并归档旧 PM 会话。PM 重置也会把旧值班尽量迁移，失败在返回值 `tick.error` 报告。旧会话归档失败只回报不反向撤销切换。
- **姓名/代号**：role 配置增加可选 `codename`（最多 40 字符），`normalizeConfig/configureRole/makeDefaultConfig` 负责校验与生成。默认角色创建时从代号池随机分配且项目内唯一；新增/编辑时未填写或清空会自动生成，手动重复报 `CODENAME_IN_USE`。代号不改变 role id、steps、memory 路径。模板套用保留同名岗位已有代号、给新岗位生成；`team-templates.mjs` 的套用计划透传 `codename/wake`。直聊标题为 `<代号>（<职能名>） · <项目名>`；`configureRole` 会同步 `chat.json` 标题并在 Host 保存时对 live 直聊会话调用标题服务。
- **自主岗位席位**：role 配置增加 `wake: {enabled, every_minutes}`（5–1440，默认 false/30）。开启要求 `chat.json` 存在（`ROLE_CHAT_REQUIRED`），PM 角色禁止；UI 岗位编辑表单允许设置并显示，新角色默认关闭。`claim` 对开启自主唤醒角色的步骤返回 `AUTONOMOUS_ROLE`，PM 不得派 worker。`TeamStore.roleClaim` 只允许绑定席位领取按 priority + createdAt 排序的第一个 pending 任务里属于自己 role 的当前步骤（当前一次只允许一个 active）；`roleComplete` 只允许该 active seat 的 claimant/session/task/token 完成，`complete`（PM）对 role-seat 的 active 返回 `ROLE_SEAT_ACTIVE`。`roleClaim` 返回 `claimed_by:'role-seat'`，active 记录 `claimant/seatSessionId`，`_roleTaskSummary` 对 UI 暴露但不含 token。`superteam_role_work` 仅绑定席位可用，claim/complete 不能建任务/改优先级/交付；`superteam_role_chat` 仍只读自己的记录。PM 收到 `AUTONOMOUS_ROLE` 时结束本轮，由席位自行 wake/claim/complete。
- **Host 条件唤醒**：`TeamStore.roleWakeScan` 按 `_parallelReadiness` 与 `_roleCandidate` 为每个 enabled 角色判断当前可执行的候选步骤（单 active 时遵守全局队首，并行时按容量、写范围锁和串行资源锁筛选）；`runRoleWakeScan` 每 15 秒扫描工作区注册表，校验席位 chat 绑定与 `ctx.agents.get(seatSessionId)` 在线且 `status==='idle'`，按候选优先级和剩余 slot 才通过 `agent.followup()` 注入【岗位自主唤醒】。每个 root×role 的内存态记录 `actionable/lastWakeAt`，事件（步骤轮到、席位变闲）立即唤醒，`every_minutes` 用作冷却/补漏；空转不调用模型。仅能唤醒已在线席位；DSH 重启后未恢复的席位不会自动上线。默认单 active；并行时席位与 PM worker 可同时工作在不同 worktree。
- **并行安全（可选，默认关闭）**：settings 增加 `maxParallelWorkers`（1–8，默认 1）、`integrationCommand`、`integrationTimeoutMs`（默认 300000）和 `serialRoles`（默认 tester/auditor）；`TeamStore.configureSettings` 只有主 PM 可写，`maxParallelWorkers > 1` 时要求非空 `integrationCommand`。`_parallelReadiness` 检查：非 git 根目录、除 `.super-team` 外主工作区不干净、或存在共享工作区的 active/delivering/ready_delivery 任务时回退单 active。任务首次并行 claim 时 `_ensureTaskWorktree` 从当前 HEAD 建 `superteam-<taskId>-<id>` 分支和 `.super-team/worktrees/<taskId>`（通过 `.git/info/exclude` 忽略），`task.worktree` 记录 path/branch/base；同一任务后续步骤复用。PM `subagent` 把 `cwd` 设为任务 worktree；自主席位 `worker.js` 在 claim 后调用 `workingDirectory.set` 切入、complete 后切回主工作区，并用 git common dir 反查主项目根，避免从 worktree 误读旧账本。
- **多 active 与锁**：`claim`/`roleClaim` 在 `running.length < effectiveMax` 时允许并行；`_worktreeHolders` 收集未集成且处于 active/delivering/ready_delivery/pending/needs_human 的任务持有者；`write_scopes` 由 `taskWriteLocks`/`writeScopesConflict` 变成硬锁（空范围、通配符、绝对路径、`..` 均视为整项目锁）；`_serialRoleBusy` 对 `serialRoles` 步骤互斥。任务最后一步 `done` 若还有别的 serial 角色 active，`_completeUnsafe` 在写入结果前返回 `RESOURCE_LOCKED`，PM 保留结果、等其结束再重试，避免集成回归与测试/审计重叠。`status` 返回 active 数组、parallel 就绪信息与每项 `can_claim`。同一自主席位 active 时拒绝再次 claim（`ROLE_SEAT_BUSY`）。Host 唤醒扫描按 parallel 剩余 slot 排序唤醒，roleWakeScan 对每个 enabled 角色返回候选。
- **串行集成与回归**：任务最后一步 `done` 且存在 `task.worktree` 时，`_completeUnsafe` 调 `_integrateTask`：`_commitTaskWorktree` 提交 worktree；从当前 main HEAD 建临时集成 worktree/分支，`git merge --no-ff` 任务分支；在集成 worktree 运行 `integrationCommand`（`exec`，超时、最大输出截断）；检查 main HEAD 未移动且主工作区干净后 `git merge --ff-only` 到主线；成功记录 `task.integration` 和 `task.worktree.integratedAt`，任务才 ready_delivery；临时 worktree/分支清理。成功/失败输出写入任务 `artifacts/`，任务文件只记 `output_path`/`output_bytes`。失败时主线不变：回归失败将 main 同步进任务分支并自动回退到最近 developer（pending，保留 worktree/branch；达到 maxFailures 后 needs_human），合并冲突/主工作区脏/移动/环境失败直接 needs_human 并保留分支。`task.worktree.integratedAt` 使写范围锁在集成后释放；任务交付成功时 `deliver` 自动移除已集成 worktree 并记录 `worktree.removedAt`，分支和提交仍保留；移除失败只记录 `cleanupError`，不回滚交付。`superteam_team_settings` PM 工具暴露 get/set；`superteam_status` 暴露 worktree/integration/parallel 信息；`panelSnapshot` 只提供面板显示字段（worktree/integration 等），不再在每次面板读取时执行 git 就绪探测。
- **配额与依赖**：`settings.roleConcurrency` 按角色限制 active work step 数（默认使用全局 `maxParallelWorkers`）；`_roleActiveCount`/`_roleQuota` 在 `claim`、`roleClaim`、`status.can_claim` 和唤醒候选中检查，超限报 `ROLE_CAPACITY`。任务 `depends_on` 只能引用已有任务，`_dependenciesSatisfied` 要求依赖任务全部 delivered；`_sortedReadyPending` 让自主唤醒和默认队列跳过未满足依赖，显式 claim 报 `DEPENDENCIES_PENDING`。`status.ready[]`/`panelSnapshot.tasks` 暴露 depends_on 与 dependencies_ready。
- **模型/推理档覆盖**：任务 `model_overrides` 以 role id 或 `step:<index>` 为键，值经 `normalizeRoleModel` 校验；`_modelForStep` 按 step 优先、再 role、再角色默认路由解析。`claim`/`roleClaim` 把解析结果写入 `active.model`，返回 `model`；`getActiveWorkerForDispatch` 使用同一路由，`status.active[].model` 与步骤历史记录实际模型/推理档。PM `subagent` 仍负责把 route 传给 DSH。
- **Worker 控制与生命周期**：`superteam_worker_control`（仅在 PM 预设且有 subagents 服务时注册）支持 `status`/`heartbeat`/`steer`/`stop`/`retry`：heartbeat 调 `heartbeatActiveWork` 续租；steer 通过 `subagents.sendMessage` 或 `Agent.steer` 发送收束指令；stop 调 `interruptRoleWork({sessionId,role})`（主 PM 鉴权）转 needs_human 后取消 child/seat；retry 调 `requeueActiveWork` 后取消，计数并保留 worktree/branch。`getActiveWorkerForControl` 返回角色、claimant、worker/seat session、worktree、base commit、model、开始/派发时间与租约。历史记录增加 `claimedAt/startedAt/dispatchedAt/finishedAt/durationMs/model/baseCommit`，`roleDetail` 仅在实际存在时暴露这些字段；`status.active` 提供 claimed/dispatched/elapsed/stale/model/lease。active claim 写入 `leaseExpiresAt`（`lockLeaseMinutes`，默认 60）；`expireActiveLeases` 由 Host 每 15 秒扫描，过期转 needs_human、取消存活 worker/seat、释放 active/serial 资源但保留任务分支；未集成写范围仍由任务分支持有。仍存活但卡住的 worker 用 PM 的 stop/retry 处理。任务 `budget`（max_steps/soft_minutes/max_output_chars）写入工作包；`dueBudgetSteers` 在超过 soft_minutes 或 session `modelSteps` 达到 max_steps 时返回一次性告警，Host 用 `Agent.steer` 发送【预算收束】。任务 `memory_filter` 只筛工作包里的岗位记忆摘录，`taskHandoff` 仍保存完整记忆。Host 每 15 秒用 `activeWorkerMetricTargets` + `collectSessionMetrics` 从 live worker 的 DSH session 事件汇总模型 step、tool-call 数和输入/输出/cacheRead/cacheWrite token，写入 `active.metrics` 并在 status/控制/历史中暴露。max_steps 与输出长度仍是软约束，没有硬性截断。

## 8. 安全设计

### 已实现

- worker 的预设不挂载 `superteam_*`、`schedule_*`、`subagent`；减少 worker 越权改状态、递归派活或偷偷调度。
- `superteam_*` 工具对 token、任务状态、角色、步骤和失败上限做校验；无效调用报错而不修改状态。
- 步骤结果和反馈全部落盘，PM 必须逐岗交付证据；交付报告引用实际结果。
- PM 提示词和 worker 工作包都包含危险操作（push、部署、删除、付费、改凭据等）需用户确认或报告的约束。
- 单活跃任务约束防止同项目多 worker 并发改文件。
- 主 PM 会话绑定在 store 层强制检查：非主会话的写操作直接报 `NOT_PRIMARY_PM`；迁移指挥台需要 `confirm=true` 且无活跃任务。
- 全局页只读：不接受会话参数、不触发绑定、不修改任何账本或标题；只从 Host 读取工作区快照与岗位详情，写权限边界保持不变。工作区列表按主目录去重且逐个 catch，损坏项目只出现在 `errors` 中。
- `superteam_tick` 只操作当前主 PM 会话对应的调度；它不会修改其他会话或用户的其他定时任务。
- `engines.dsh` 声明兼容版本（`^0.4.0-rc.1`），安装时不兼容会被拒绝。

### 未实现 / 需要注意

- 没有操作系统级目录权限隔离；worker 继承会话权限（本机默认 `workspace-write`）。
- 没有跨进程文件锁；不要在两个 DSH 进程里同时运行同一项目的两个 PM 会话。插件能阻止同进程内第二个 PM 会话写入，但无法约束外部进程直接改 `.super-team/` 文件。
- 配置面板通过 DSH Client RPC 使用当前 live session；Web 与 Desktop/Electron 的完整交互操作仍需分别验证。插件不管理提供商凭证；模型路由不可用、无权限或额度不足时由 DSH 报错。
- 没有自动 Git commit/push；所有代码改动留在工作区，由你或团队后续显式处理。
- 定时任务的额度消耗、DSH 在线状态由 DSH 平台决定；插件不会保证 DSH 重启后补齐全部错过触发（DSH 只投最近一次）。
- 后台检查必须唤醒一次模型来读取状态；即使无工作，也会产生一次很小的模型请求。默认 60 分钟频率是成本/响应速度的折中，可按需调整。
- 没有对模型输出标签做防注入级安全解析；PM 提示词要求它严格解析并如实记录失败，关键判断仍应结合工作区检查（例如 `git diff` 和测试结果）。

## 9. 验证与测试

单元测试位于 `test/`，使用 Node 内置 `node:test`，无需 npm 依赖。

- 初始化账本、默认角色、记忆文件、看板；
- 完整四步 + 交付流程，交付文件内容；
- 评审打回回退到开发并携带证据，结果清理正确；
- 失败超阈值进入人工决策、resume 归零并继续；
- 默认单活跃任务约束与并行 `maxParallelWorkers` 上限；
- escalate/resume；
- 记忆的读/追加/压缩、跨角色隔离；
- PM 交付时写入 PM 记忆；
- worker blocked 门控；
- 并发 taskCreate 序列化；
- 任务创建对角色/步骤的校验；
- 可配置的 `settings.defaultSteps` 与自定义岗位。
- 主 PM 会话绑定、副会话写操作被拒绝、显式 adopt 与活跃任务时的迁移拒绝、值班调度记录；
- `superteam_tick` 的 `ensure/status/pause/disable`、单调度去重、无工作安静提示、副会话拒绝，以及迁移后重定向旧调度而不重复创建（用 fake schedule 服务验证）。
- 岗位配置：默认含 `balance`，`superteam_role_config` 增改岗位、岗位模型读写/清空、非法模型/PM 可执行校验、`claim` 返回模型、模型化工作包；
- dispatch 绑定：只有 active worker 能派发、同一 worker 不可二次派发。
- 面板快照只读性，以及 Host RPC 未初始化读取、PM 绑定和标题更新、岗位模型保存、副会话与错误 preset 写保护、接管确认。
- 长任务要求完整传递、辅助上下文全文恢复、实际 subagent 入口读取保存工作包、员工删除保护和默认流程清理、员工详情记录/记忆分页与只读性。
- 模板：六个内置模板（含快速修复两岗与研究单岗）与流程校验、自定义模板库增删改查/坏文件隔离/内置只读、无任务替换与有任务合并、同名岗位模型保留、模型偏好回退、未交付任务引用保护、模板 RPC 权限边界、PM 模板工具实际执行。
- 岗位直聊：绑定持久化、PM 岗位拒绝、同角色重复绑定/同会话重复绑定保护、`superteam_role_chat` 只读取绑定角色自己的职责/记忆/记录/activity 且不暴露 claim token、活动 worker 状态可见、`remember` 只追加自己记忆且不改任务账本、未绑定任务 worker 调用拒绝、DSH 预设仍为两个；新增测试覆盖忙碌时拒绝建聊、留言队列读取/消费、代号生成/唯一性/标题同步、自主唤醒必须已有直聊、PM 不代领/代完成、worker 仅绑定席位 claim/complete、Host 条件唤醒空转与事件优先、强制拉会确认/账本 `needs_human`/取消 seat 或 subagent worker/迟到完成拒绝/`resume` 重试。
- 并行安全（使用真实临时 git 仓库）：启用并行后任务 claim 建独立 worktree/分支、不同任务文件隔离、`PARALLEL_LIMIT` 容量、集成后主线可见且未集成任务不可见、写范围重叠 `WRITE_SCOPE_LOCKED`、tester 资源 `RESOURCE_LOCKED`、集成回归等待另一个 serial 步骤（`RESOURCE_LOCKED` 后重试成功）、回归失败主线不变并自动回到同一分支、修复后再次集成成功、合并冲突进入 `needs_human` 且主线保留已集成版本、两个自主席位可并行 claim/complete、非 git 回退串行、`max_parallel_workers>1` 缺 `integration_command` 被拒绝、PM `subagent` 工具把 worker cwd 设为任务 worktree；本轮新增：角色配额 `ROLE_CAPACITY`、依赖未交付 `DEPENDENCIES_PENDING`、`step:<index>`/角色级模型覆盖在 claim/dispatch/status 中解析、任务 `base_commit` 写入历史/角色记录/集成结果、PM worker 控制 `status/heartbeat/steer/stop/retry` 与主 PM 权限、worker 租约续期与过期转 needs_human、任务预算写入工作包并触发一次性 Host 收束告警、任务 `memory_filter` 只筛工作包摘录而 handoff 保留完整岗位记忆、DSH session 模型 step/工具调用/token 指标聚合。

隔离 DSH 实例的系统验证（手工执行，不属于自动测试）：

1. 通过 DSH Plugin Manager 安装本包，确认 bundle 启用；
2. 用临时 `DSH_HOME` 和 `supertest` profile 启动独立 DSH Web（不使用正式 profile），调用 `agentPresets/list` 确认 `superteam` 与 `superteam-worker` 没有 `broken` 字段；
3. 在临时工作区创建 `agentPreset: superteam` 的会话，通过 API 发送任务：创建 `hello.txt` 内容为 `Hello from the superteam`，用 developer + tester 两步；
4. 观察 PM 自动创建任务、派出 `dev-t0001-1`，worker 完成后 PM 被自动唤醒，再派出 `qa-t0001-1`，最终 `.super-team/deliveries/T0001.md` 写入且任务状态 `delivered`；
5. 检查岗位记忆：developer 和 tester 各自写入了不同的经验；再创建开发任务时，工作包含有 developer 旧记忆而不含 tester 记忆。
6. 第二次真实模型验证：只使用 `developer` 步骤，PM 交付并写入 PM 自己的长期记忆。
7. v0.2 长期值班验证：真实模型收到“长期跟进、每 1 分钟检查一次”后，`office.json` 绑定主 PM 会话并将会话标题设为 `PM · superteam-longterm-demo`，`office.tick` 记录了处于 active 的 DSH `every` 调度（60 秒）；等待后观察到 DSH `lastDelivery` 实际投递，PM 被自动唤醒并检查账本，未创建任务、未修改调度。空检查时 PM 仍可能在 PM 会话里留下一条极短的收尾记录（例如“本轮值班检查无待处理事项”），不会作为独立结果推送给用户；完全零输出需要后续增加 Host 端条件唤醒。
8. v0.2 主会话隔离验证：在同一项目创建第二个 `superteam` 会话并要求派活/开启值班，真实模型读取到已有主 PM 的 `office` 后拒绝了写操作，提示用户回到原指挥台；`office.pmSessionId` 未变，任务账本仍为 0 个任务。
9. v0.3 岗位与模型路由验证：真实模型经 PM 调用 `superteam_role_config` 把 `planner` 改名为“主策划”并设置模型 `{provider:"commandcode", model:"moonshotai/Kimi-K3.2-Flash"}`，确认 `balance` 岗位存在；创建并交付一个只含 `planner` 步骤的任务。检查会话记录：PM 会话使用 DeepSeek 模型，策划子代理会话的 `modelSelection` 为 `commandcode / moonshotai/Kimi-K3.2-Flash`，子代理结束后 PM 被自动唤醒并完成交付。
10. v0.4 当前面板验证：Desktop 会话的 composer dock 显示「超级团队配置」，实时 Slot 检查列出 active occupant `superteam-panel`。隔离 Web 的真实 Host RPC 已验证未初始化读取、绑定、岗位模型保存、值班启用/暂停/恢复/取消、副会话只读拒绝、接管确认与成功迁移。当前 CUA 不提供浏览器能力，因此 DOM 点击、面板视觉呈现、明暗主题和窄窗口布局仍未验证。

## 10. 二次开发指引

- 改任务状态机：编辑 `src/team-store.mjs`，并更新 `test/core.test.mjs`。
- 改长期值班/定时逻辑：编辑 `src/tick.mjs` 和 `test/tick.test.mjs`；`preset.js` 里的 `superteam_tick` 通过 DSH schedule 服务调用它。
- 改 PM 工具描述或参数：编辑 `preset.js`；注意 PM 的 persona 在 `cordis.patch.yml` 中引用这些工具。改面板 RPC 时编辑 `index.js` 和 `test/host.test.mjs`。
- 改团队模板内置内容/校验/套用规则：编辑 `src/team-templates.mjs` 并更新 `test/templates.test.mjs`；改 Host 模板 RPC 或面板页签时编辑 `index.js` / `client.js` 及 `test/host.test.mjs` / `test/client.test.mjs`。DSH 预设列表只保留现有 PM 与执行岗两行，不要把团队种类注册成新预设。
- 改岗位直聊：绑定/留言/记忆追加在 `src/team-store.mjs`（`getRoleChat` / `getRoleChatBySession` / `bindRoleChat` / `addRoleChatMessage` / `consumeRoleChatMessages` / `appendRoleChatMemory`），角色自主执行在 `roleWorkStatus` / `roleClaim` / `roleComplete` / `interruptRoleWork` / `roleWakeScan`；Host 的 `getRoleChat` / `getRoleChatForSession` / `ensureRoleChatStarted` / `bindRoleChat` / `leaveRoleMessage` / `forceRoleMeeting` / `applyRoleChatModel`、会话级模型 `agent.model.select`、错误 preset 自动重建（`ensureRoleChatStarted`）、定时扫描 `runRoleWakeScan` 和注入文案在 `index.js`；直聊与自主工具和 worker 插件在 `worker.js`，模式提示在 `cordis.patch.yml` 的 `preset-superteam-worker` persona，入口/建会话/忙碌弹窗在 `client.js` 的 `openRoleChatSession` / `RoleChatGate` / `openRoleChat` / `openRoleChatFromHome`，侧栏直聊限制在 `roleSeatTask` / `useRoleChatWatch` / `RoleWorkBanner` / `RoleComposerGuard`；测试在 `test/rolechat.test.mjs`、`test/autonomy.test.mjs`、`test/host.test.mjs`、`test/client.test.mjs`。不要通过直聊工具开放建任务/改步骤/交付或读写其他角色记忆；强制拉会只能走用户 RPC 和 `needs_human` 状态机。
- 改多岗位会议：Host 的 `startRoleMeeting` / `meetingParticipantPrompt` / `meetingSummaryMessage` / `resolveMeetingPmAgent` 在 `index.js`，会议记录写入在 `src/team-store.mjs` 的 `saveMeeting`（`.super-team/meetings/*.md`），UI 在 `client.js` 的 `RoleMeetingDialog` 与 PanelDock 标题栏「拉会」按钮；测试在 `test/host.test.mjs` / `test/client.test.mjs`。会议只读岗位的职责、记忆和记录，不能进入任务账本；临时代表使用 `superteam-worker` 子代理壳，但 prompt 禁止调用工具/任务/记忆；不要为了会议修改 DSH 核心或增加新的根预设。
- 改快速创建团队：Host 的 `createTeam` 在 `index.js`（以当前会话的 workspace 新建 `agentPreset:'superteam'` 会话、`store.status` 绑定 PM、`applyTitle`；已有 PM 时幂等返回）；UI 在 `client.js` 的未初始化面板与未绑定 HQ 卡片「快速创建团队」按钮、`quickCreateTeam` handler；测试在 `test/host.test.mjs` / `test/client.test.mjs`。按钮创建的是新会话，不覆盖已有 PM；成功后刷新 `sessions` 并打开新会话。
- 改代号/自主唤醒：字段归一化与生成在 `src/team-store.mjs` 的 `normalizeRoleCodename` / `normalizeRoleWake` / `generateRoleCodename` / `configureRole`，模板计划透传在 `src/team-templates.mjs`；worker 预设、Host 正常唤醒扫描分别改 `worker.js` / `index.js`；UI 在 `client.js` 岗位编辑表单。`wake.enabled` 默认关闭；开启必须已有 `chat.json`。Host 扫描只能唤醒在线且空闲的席位，不要给空闲岗位挂无条件的 DSH 定时任务。
- 改并行/集成：核心在 `src/team-store.mjs` 的 `_parallelReadiness` / `_ensureTaskWorktree` / `_checkWriteAndResourceLocks` / `claim` / `roleClaim` / `_integrateTask` / `_completeUnsafe` / `configureSettings`；PM 工具在 `preset.js` 的 `superteam_team_settings`，worker cwd 切换在 `worker.js`，测试在 `test/parallel.test.mjs`。默认 `maxParallelWorkers=1`；>1 必须有 `integrationCommand` 且项目是干净 git 根目录；不要把集成改成绕过回归或直接在主工作区合并。
- 改角色默认章程：`src/team-store.mjs` 的 `DEFAULT_ROLE_DEFS`；项目级覆盖在 `.super-team/config.json`。
- 改 PM 工作规则：`cordis.patch.yml` 的 `preset-superteam` persona；改 worker 通用规则：`preset-superteam-worker` persona。
- 再加新平台能力（如 Web 看板、并行 worktree、岗位附带的专属工具集）时，优先复用 DSH 的已有服务和事件，不要绕开 Session/工具流水线；需要用户授权的能力（如调度）保持显式授权。
- 包版本遵循 semver；当前 `engines.dsh` 为 `^0.4.0-rc.1`。DSH 升级后先在隔离 profile 跑通 `agentPresets/list` 和一次真实任务再发新版本。
