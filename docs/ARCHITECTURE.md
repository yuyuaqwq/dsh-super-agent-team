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

状态保存在 `.super-team/state.json`。实现在 [`src/team-store.mjs`](../src/team-store.mjs)，PM 工具绑定在 [`preset.js`](../preset.js)，配置面板 RPC 绑定在 [`index.js`](../index.js)。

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
- 目标（objective）、验收标准（acceptance）、额外约束（context）、建议写入范围（write_scopes，仅建议性）；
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
- `.super-team/events.jsonl`：只追加的结构化事件（task_created、claimed、step_completed、escalated、resumed、delivery_claimed、delivered 等）；用于审计和排障，不参与状态决策。
- `.super-team/office.json`：项目主 PM 会话的绑定（`pmSessionId`、标题）和值班调度记录（`tick.scheduleId`、`everySeconds`、目标会话）。
- `.super-team/deliveries/Txxxx.md`：PM 最终交付报告正文，含交付时间、目标、步骤顺序和报告。
- `.super-team/state.json`：唯一状态源。schemaVersion 目前为 1。

## 7. 与 DSH 平台能力的对接

- **Agent Preset**：`cordis.patch.yml` 插入 `preset-superteam` 和 `preset-superteam-worker` 两行，包名分别为 `@deepseek-ai/dsh-agent-preset`，preset id 为 `superteam` / `superteam-worker`。安装本 bundle 后，新建会话的预设列表就会出现「超级团队」。
- **Host 插件与工具注册**：包根 `index.js` 是 Host RPC 插件，导出 `name = 'superteam-host'`，注入 `connection`、`webServer`、`agents` 和 `workingDirectory`，注册 `/superteam` RPC 路由。`preset.js` 是仅由 PM 预设挂载的工具插件，注册 `superteam_*`、`superteam_tick` 和受控 `subagent` 工具；`cordis.patch.yml` 通过包根名称加载 Host 入口，并在 PM preset 中单独挂载 `dsh-super-agent-team/preset`。
- **会话身份与标题**：PM 工具把 `exec.agent.session.id` 注入各 store 方法；主 PM 绑定首次建立后，Host RPC 插件 `index.js` 可选地调用 DSH `sessionTitle.rename(agent.session, title)` 把会话标题设为 `PM · <项目名>`（若服务不可用则在 RPC 结果中返回 `title.applied: false`，不影响配置写入）。
- **子代理**：PM 预设不再挂载内置 `@deepseek-ai/dsh-tool-subagent`，改由本插件注册同名 `subagent` 工具。它只接受当前 active claim 的 worker_name，读取 `.super-team/config.json` 中该岗位的 `model` 构造 `AgentOptions`，然后调用 `ctx.subagents.startActivation({ provider:'spawn', name, label, prompt, parent, agentPreset:'superteam-worker', agentOptions, signal, delivery:'parent' })`。成功后 `markWorkerDispatched` 记录 `active.dispatchedAt`，同一 claim 的第二次启动会被拒绝。worker 仍默认继承 PM 的限额；模型可选继承或由岗位配置指定。
- **完成通知**：DSH 子代理运行时在 worker 结束后向休眠的 PM 投递完成通知并唤醒它，因此不需要轮询，也不需要额外守护进程来推进当前任务。
- **定时任务**：`superteam-core` 通过 `ctx.inject(['schedule'], ...)` 在 schedule 服务存在时注册 `superteam_tick`；它直接调用 `ctx.schedule.create/edit/view/list`，以当前主 PM 会话为 target 创建/更新唯一一条 `every` 调度。PM 预设同时挂载 `@deepseek-ai/dsh-tool-schedule`，用于兜底或用户直接管理日程；worker 没有这两个入口。是否创建、修改定时任务由 PM 按用户明确授权决定；定时任务的投递和执行由 DSH 进程负责，DSH 不在运行时不会触发。
- **Web 配置面板**：`package.json` 的 `dsh.client` 声明 Web Client 入口，`client.js` 注册 Loader factory 和 composer dock 入口。面板通过 `connection.rpc.call('/superteam', endpoint, payload)` 访问 Host。`getPanel` 与 `getRoleDetail` 为只读查询，后者返回员工活动、分页 history 与完整可翻页的记忆，不返回 claim token。`bind`、`saveRole`、`deleteRole`、`setTick`、`adopt` 在 Host 检查 live session、工作区、preset 和主 PM 权限。删除通过 `configureRole(action="delete")` 实施，保护 PM、最后一个可执行岗位和被未交付任务引用的岗位，清理 defaultSteps 并保留原岗位文件。历史任务仍按 role ID 查询与展示。
- **发布载体**：Client 入口会出现在所有会话的 composer dock 中；只有 `superteam` preset 会话可请求写操作。没有 DSH schedule 服务时，岗位和状态仍可查看，值班控制不可用。

## 8. 安全设计

### 已实现

- worker 的预设不挂载 `superteam_*`、`schedule_*`、`subagent`；减少 worker 越权改状态、递归派活或偷偷调度。
- `superteam_*` 工具对 token、任务状态、角色、步骤和失败上限做校验；无效调用报错而不修改状态。
- 步骤结果和反馈全部落盘，PM 必须逐岗交付证据；交付报告引用实际结果。
- PM 提示词和 worker 工作包都包含危险操作（push、部署、删除、付费、改凭据等）需用户确认或报告的约束。
- 单活跃任务约束防止同项目多 worker 并发改文件。
- 主 PM 会话绑定在 store 层强制检查：非主会话的写操作直接报 `NOT_PRIMARY_PM`；迁移指挥台需要 `confirm=true` 且无活跃任务。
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
- 单活跃任务约束；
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

隔离 DSH 实例的系统验证（手工执行，不属于自动测试）：

1. 通过 DSH Plugin Manager 安装本包，确认 bundle 启用；
2. 用临时 `DSH_HOME` 和 `supertest` profile 启动独立 DSH Web（不使用正式 profile），调用 `agentPresets/list` 确认 `superteam` 与 `superteam-worker` 没有 `broken` 字段；
3. 在临时工作区创建 `agentPreset: superteam` 的会话，通过 API 发送任务：创建 `hello.txt` 内容为 `Hello from the superteam`，用 developer + tester 两步；
4. 观察 PM 自动创建任务、派出 `dev-t0001-1`，worker 完成后 PM 被自动唤醒，再派出 `qa-t0001-1`，最终 `.super-team/deliveries/T0001.md` 写入且任务状态 `delivered`；
5. 检查岗位记忆：developer 和 tester 各自写入了不同的经验；再创建开发任务时，工作包含有 developer 旧记忆而不含 tester 记忆。
6. 第二次真实模型验证：只使用 `developer` 步骤，PM 交付并写入 PM 自己的长期记忆。
7. v0.2 长期值班验证：真实模型收到“长期跟进、每 1 分钟检查一次”后，`office.json` 绑定主 PM 会话并将会话标题设为 `PM · superteam-longterm-demo`，`office.tick` 记录了处于 active 的 DSH `every` 调度（60 秒）；等待后观察到 DSH `lastDelivery` 实际投递，PM 被自动唤醒并检查账本，未创建任务、未修改调度。空检查时 PM 仍可能在 PM 会话里留下一条极短的收尾记录（例如“本轮值班检查无待处理事项”），不会作为独立结果推送给用户；完全零输出需要后续增加 Host 端条件唤醒。
8. v0.2 主会话隔离验证：在同一项目创建第二个 `superteam` 会话并要求派活/开启值班，真实模型读取到已有主 PM 的 `office` 后拒绝了写操作，提示用户回到原指挥台；`office.pmSessionId` 未变，`state.json` 任务数仍为 0。
9. v0.3 岗位与模型路由验证：真实模型经 PM 调用 `superteam_role_config` 把 `planner` 改名为“主策划”并设置模型 `{provider:"commandcode", model:"moonshotai/Kimi-K3.2-Flash"}`，确认 `balance` 岗位存在；创建并交付一个只含 `planner` 步骤的任务。检查会话记录：PM 会话使用 DeepSeek 模型，策划子代理会话的 `modelSelection` 为 `commandcode / moonshotai/Kimi-K3.2-Flash`，子代理结束后 PM 被自动唤醒并完成交付。
10. v0.4 当前面板验证：Desktop 会话的 composer dock 显示「超级团队配置」，实时 Slot 检查列出 active occupant `superteam-panel`。隔离 Web 的真实 Host RPC 已验证未初始化读取、绑定、岗位模型保存、值班启用/暂停/恢复/取消、副会话只读拒绝、接管确认与成功迁移。当前 CUA 不提供浏览器能力，因此 DOM 点击、面板视觉呈现、明暗主题和窄窗口布局仍未验证。

## 10. 二次开发指引

- 改任务状态机：编辑 `src/team-store.mjs`，并更新 `test/core.test.mjs`。
- 改长期值班/定时逻辑：编辑 `src/tick.mjs` 和 `test/tick.test.mjs`；`preset.js` 里的 `superteam_tick` 通过 DSH schedule 服务调用它。
- 改 PM 工具描述或参数：编辑 `preset.js`；注意 PM 的 persona 在 `cordis.patch.yml` 中引用这些工具。改面板 RPC 时编辑 `index.js` 和 `test/host.test.mjs`。
- 改角色默认章程：`src/team-store.mjs` 的 `DEFAULT_ROLE_DEFS`；项目级覆盖在 `.super-team/config.json`。
- 改 PM 工作规则：`cordis.patch.yml` 的 `preset-superteam` persona；改 worker 通用规则：`preset-superteam-worker` persona。
- 再加新平台能力（如 Web 看板、并行 worktree、岗位附带的专属工具集）时，优先复用 DSH 的已有服务和事件，不要绕开 Session/工具流水线；需要用户授权的能力（如调度）保持显式授权。
- 包版本遵循 semver；当前 `engines.dsh` 为 `^0.4.0-rc.1`。DSH 升级后先在隔离 profile 跑通 `agentPresets/list` 和一次真实任务再发新版本。
