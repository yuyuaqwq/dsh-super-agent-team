# Super Agent Team 架构说明

本文说明这个 DSH 插件是如何把“固定岗位的 AI 员工团队”做出来的，以及它有意不做哪些事。面向使用者、维护者和二次开发者。

## 1. 设计目标

用户希望：

- 每个岗位像固定员工，有身份、职责、长期记忆；
- 有工作就推进，完成后主动交接下一岗；
- 内部讨论/实现/返工不打扰用户；
- 用户只面对 PM，最后拿到结果和证据；
- 一套通用机制，别的项目可以复用，而不是写死《瓦伦提亚》；
- 一件可发布的 DSH 插件。

对应的设计选择：

1. 用 DSH 原生 Agent Preset 固定两个入口：面向用户的 `superteam`（PM）和内部执行角色 `superteam-worker`。
2. 用 DSH 原生子代理机制（`subagent` 工具、完成通知和会话恢复）执行工作并唤醒 PM，不造第二套 Agent 运行时。
3. 用项目目录下的 `.super-team/` 作为团队长期事实来源：任务、步骤证据、反馈、记忆和交付报告全部落盘并跨会话保存。
4. 用 `superteam_*` 工具实现一个带 token 校验、单活跃任务和失败预算的状态机，PM 负责推动状态机。
5. 用项目级 `config.json` 做差异化：角色、默认步骤和记忆阈值都在配置里，不写死在核心代码里。

## 2. 为什么分成两个 preset

### `superteam`（PM）

这是唯一挂在用户会话上的入口。它拥有：

- 团队工具：`superteam_status` / `_task_create` / `_claim` / `_complete` / `_deliver` / `_escalate` / `_resume` / `_memory`；
- DSH 原生 `subagent`（默认子预设为 `superteam-worker`）；
- 调度工具 `schedule_*`（需用户明确授权才创建定时任务）、文件/Shell、提问工具、Web 工具、压缩等。

PM 的 persona 是一份可执行的作业程序（SOP）：先读状态、建任务、领取步骤、用子代理执行、解析带标签的结果、更新账本、继续或交付。

### `superteam-worker`（内部执行岗）

这是 PM 通过 `subagent` 工具启动的子代理所运行的预设。它**没有**：

- `superteam_*` 工具（不能自己偷改状态、抢任务或直接交付）；
- `schedule_*`（不能让 PM 定时做未经用户授权的事）；
- `subagent`（不能继续递归繁殖）。

它保留完成工作需要的文件、Shell、Web、Todo、Jobs 和压缩工具。岗位身份不是几个不同的 preset，而是同一个 worker preset 接收工作包里的「岗位章程」。这样增加岗位（如研究员、运营、文档员）只需要改 `.super-team/config.json`，不用重新发插件。

PM 启动子代理时直接使用 `superteam_claim` 返回的 `worker_name`（如 `dev-t0001-1`）和完整 `instruction` 作为 prompt；每个 worker 在一次任务后结束。DSH 会在 worker 结束时以完成通知唤醒空闲的 PM，PM 再去解析回复并领取下一步。

## 3. 任务状态机

状态保存在 `.super-team/state.json`。实现在 [`src/team-store.mjs`](../src/team-store.mjs)，工具绑定在 [`index.js`](../index.js)。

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
   - 返回完整 `instruction` 工作包。
3. PM 用 `subagent` 启动名为 `worker_name` 的 worker，prompt 就是 `instruction`。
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
- **之前所有步骤的成功结果摘要和证据**；
- 最近的打回/重试反馈（最多 5 条，带证据）；
- 已记录的用户决策（最多 4 条）；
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

工作包不做历史对话拼接，避免 worker 继承 PM 的长上下文和角色混淆。每个工作包都是完整的“新人也能看懂”的任务书。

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

- `superteam_status` 返回所有岗位的记忆统计（字符数、是否超过 `memoryWarnChars`），并返回 PM 自己的尾部摘要（`pmMemoryExcerptChars`）。
- 工作包只嵌入当前执行岗位的最近一段记忆（`memoryExcerptChars`）。这样不同岗位的经验不会互相泄漏，上下文也可控。
- 超过推荐长度时，PM 会看到 `needs_compaction: true`，可以用 `superteam_memory(action="replace", content="...")` 重写该岗位记忆为简短版本。

### 5.3 持久化的边界

- 记忆是工作区文件，不是模型权重的一部分；删除项目目录会删除其中的账本和记忆。
- 手动修改记忆文件在技术上可行；有任务进行时建议不要这样做，避免与 PM 正在读取的内容冲突。
- 如果要把 `.super-team/` 提交到 Git，请确认其中没有你不想公开的项目细节。

## 6. 看板、事件日志与交付

- `.super-team/BOARD.md`：每次保存状态后重新渲染。包含项目名、目标、进行中、待开始、待用户决定、待 PM 交付、最近交付、角色和记忆位置。它是生成物，不要手改。
- `.super-team/events.jsonl`：只追加的结构化事件（task_created、claimed、step_completed、escalated、resumed、delivery_claimed、delivered 等）；用于审计和排障，不参与状态决策。
- `.super-team/deliveries/Txxxx.md`：PM 最终交付报告正文，含交付时间、目标、步骤顺序和报告。
- `.super-team/state.json`：唯一状态源。schemaVersion 目前为 1。

## 7. 与 DSH 平台能力的对接

- **Agent Preset**：`cordis.patch.yml` 插入 `preset-superteam` 和 `preset-superteam-worker` 两行，包名分别为 `@deepseek-ai/dsh-agent-preset`，preset id 为 `superteam` / `superteam-worker`。安装本 bundle 后，新建会话的预设列表就会出现「超级团队」。
- **工具注册**：`index.js` 导出 `name`, `inject = ['tools','workingDirectory']`, `apply(ctx)`。`apply` 为每个 `superteam_*` 工具注册完整 schema 和 execute；通过 `ctx.workingDirectory.ensure(agent, signal)` 取得当前 agent 的工作目录，保证操作和会话所在项目一致。
- **子代理**：PM 预设挂载 `@deepseek-ai/dsh-tool-subagent`，配置 `provider: spawn`、`toolName: subagent`、`agentPreset: superteam-worker`。worker 默认继承 PM 当前模型与限额。
- **完成通知**：DSH 子代理运行时在 worker 结束后向休眠的 PM 投递完成通知并唤醒它，因此不需要轮询，也不需要额外守护进程来推进当前任务。
- **定时任务**：PM 预设挂载 `@deepseek-ai/dsh-tool-schedule`。是否创建、修改定时任务由 PM 按用户明确授权决定；worker 没有这个工具。定时任务的投递和执行由 DSH 进程负责，DSH 不在运行时不会触发。
- **界面**：当前版本不注册新的 Web 客户端页面；使用 DSH 自带会话界面、子代理面板和生成的 Markdown 看板。

## 8. 安全设计

### 已实现

- worker 的预设不挂载 `superteam_*`、`schedule_*`、`subagent`；减少 worker 越权改状态、递归派活或偷偷调度。
- `superteam_*` 工具对 token、任务状态、角色、步骤和失败上限做校验；无效调用报错而不修改状态。
- 步骤结果和反馈全部落盘，PM 必须逐岗交付证据；交付报告引用实际结果。
- PM 提示词和 worker 工作包都包含危险操作（push、部署、删除、付费、改凭据等）需用户确认或报告的约束。
- 单活跃任务约束防止同项目多 worker 并发改文件。
- `engines.dsh` 声明兼容版本（`^0.4.0-rc.1`），安装时不兼容会被拒绝。

### 未实现 / 需要注意

- 没有操作系统级目录权限隔离；worker 继承会话权限（本机默认 `workspace-write`）。
- 没有跨进程文件锁；不要在两个 DSH 进程/两个会话里同时运行同一项目的两个 PM 会话。
- 没有“按岗位绑定不同模型”的 UI；所有 worker 继承 PM 模型。
- 没有自动 Git commit/push；所有代码改动留在工作区，由你或团队后续显式处理。
- 定时任务的额度消耗、DSH 在线状态由 DSH 平台决定；插件不会保证 DSH 重启后补齐全部错过触发（DSH 只投最近一次）。
- 没有对模型输出标签做防注入级安全解析；PM 提示词要求它严格解析并如实记录失败，关键判断仍应结合工作区检查（例如 `git diff` 和测试结果）。

## 9. 验证与测试

单元测试位于 `test/core.test.mjs`（Node 内置 `node:test`，无需 npm 依赖）：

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

隔离 DSH 实例的系统验证（手工执行，不属于自动测试）：

1. 通过 DSH Plugin Manager 安装本包，确认 bundle 启用；
2. 用临时 `DSH_HOME` 和 `supertest` profile 启动独立 DSH Web（不使用正式 profile），调用 `agentPresets/list` 确认 `superteam` 与 `superteam-worker` 没有 `broken` 字段；
3. 在临时工作区创建 `agentPreset: superteam` 的会话，通过 API 发送任务：创建 `hello.txt` 内容为 `Hello from the superteam`，用 developer + tester 两步；
4. 观察 PM 自动创建任务、派出 `dev-t0001-1`，worker 完成后 PM 被自动唤醒，再派出 `qa-t0001-1`，最终 `.super-team/deliveries/T0001.md` 写入且任务状态 `delivered`；
5. 检查岗位记忆：developer 和 tester 各自写入了不同的经验；再创建开发任务时，工作包含有 developer 旧记忆而不含 tester 记忆。

## 10. 二次开发指引

- 改任务状态机：编辑 `src/team-store.mjs`，并更新 `test/core.test.mjs`。
- 改工具描述或参数：编辑 `index.js` 里的参数/描述；注意 PM 的 persona 在 `cordis.patch.yml` 中引用这些工具。
- 改角色默认章程：`src/team-store.mjs` 的 `DEFAULT_ROLE_DEFS`；项目级覆盖在 `.super-team/config.json`。
- 改 PM 工作规则：`cordis.patch.yml` 的 `preset-superteam` persona；改 worker 通用规则：`preset-superteam-worker` persona。
- 加新平台能力（如按角色模型路由、Web 看板、并行 worktree）时，优先复用 DSH 的已有服务和事件，不要绕开 Session/工具流水线；需要用户授权的能力（如调度）保持显式授权。
- 包版本遵循 semver；当前 `engines.dsh` 为 `^0.4.0-rc.1`。DSH 升级后先在隔离 profile 跑通 `agentPresets/list` 和一次真实任务再发新版本。
