# 超级团队架构（2027-01-01 员工主实体版）

本文说明这个 DSH 插件如何把“员工团队”做出来，以及它有意不做哪些事。面向使用者、维护者和二次开发者；代码真源是 `src/team-store.mjs`、`src/sqlite-ledger.mjs`、`src/employee-migration.mjs`、`index.js`、`preset.js`、`worker.js`、`client.js`。

## 1. 核心模型

- **员工是身份主实体。** 每名员工有 UID（`E0001` 起、永不复用）、全团队唯一姓名（去首尾空格后忽略大小写）、可多选 `roles`、职责、可选模型、唤醒、启用状态和私有记忆/直聊/收件箱。员工可以同时跨多个岗位。
- **岗位只是能力与分组。** `config.roles` 只保存 `name` / `assignable`；不再保存 charter、model、wake、codename、记忆或直聊。岗位 id 仍用于 `task.steps` 和 `ticket_types.steps`。
- **PM 也是员工。** `office.pmEmployeeUid` 指定主 PM；主 PM 使用项目总部会话，不建立普通员工直聊。
- **私有数据按员工 UID 存储。** 同一员工换岗位或加岗位不迁移记忆；不同员工即使同名岗位也互不共享。
- **两层展示。** 面板按岗位分组显示员工；同一员工可出现在多个岗位分组下。工单/版本行显示“岗位 · 员工”；筛选同时支持岗位和员工。

## 2. 两个 DSH Preset

### `superteam`（PM）

面向用户的 PM 入口。PM 工具由 `preset.js` 注册，主要工具：

- `superteam_status` / `superteam_task_create` / `superteam_task_update` / `superteam_claim` / `superteam_complete` / `superteam_deliver` / `superteam_escalate` / `superteam_resume` / `superteam_worker_control`
- `superteam_memory`（按 `employee_uid`；省略即主 PM 员工）
- `superteam_role_config`（只管岗位能力：name / assignable）
- `superteam_employees`（list / set / set_primary_pm；UID、唯一姓名、跨岗位 roles、职责、模型、唤醒、启用）
- `superteam_tools`（list / describe / call / propose；见 §6.1）
- `superteam_pipelines`（list / describe / call / propose；多步流水线，见 §6.2）
- `superteam_ticket` / `superteam_ticket_fields` / `superteam_ticket_types` / `superteam_version`
- `superteam_autonomy` / `superteam_team_settings` / `superteam_team_template` / `superteam_tick` / `superteam_adopt_session`

`subagent` 是插件注册的受控工具：只接受当前 active claim 的 `worker_name`，读取保存好的完整 instruction 和具体员工的模型配置，再调用 `ctx.subagents.startActivation`。

### `superteam-worker`（内部执行员工）

内部执行壳。普通任务 worker 由 PM 通过 `subagent` 启动；员工直聊席位由 Host 用同一 preset 创建长期会话。`worker.js` 注册：

- `superteam_employee_chat`：按会话绑定的员工 UID 读取员工身份、职责、私有记忆、近期记录、活动与未读留言；`remember` / `replace_memory` 只写本人记忆。
- `superteam_employee_work`：仅正式绑定了员工直聊且该员工开启 wake 的席位使用；`claim` 只领取该员工有资格、且未被指派给别人的当前步骤，`complete` 只接受本人 seat claim 的 token/revision。
- `superteam_ticket_submit`：以绑定员工身份提交工单；reporter 固定为该员工 UID，流程来自项目工单类型。
- `superteam_tools`：在直聊/自主席位按绑定员工、在任务执行模式按 `claim_token` 识别员工；只能看到并调用已发布且授权给该员工的工具，可提交工具草稿，不能发布或授权。
- `superteam_pipelines`：同一套员工/claim token 身份解析；只能看到并调用已发布且授权给该员工的流水线，可提交流水线草稿，不能发布或授权。

## 3. 工单状态机与数据

任务 schemaVersion 为 3，`revision` 从 1 开始，任何任务变更递增，写操作必须带 `expected_revision`，过期返回 `TASK_STALE_REVISION`。

- 工单统一保存 `title / objective / acceptance / context / priority / type / labels / severity / parent_id / relations / custom_fields / steps / depends_on / version_id / version_gate`。
- **流程岗位**：`reporter_role`、`assignee_role`、`co_assignee_roles`。
- **员工身份**：`reporter_employee_uid`、`assignee_employee_uid`、`step_assignees`（与 steps 等长，员工 UID 或 null）。
- **执行状态**：`currentIndex`、`status`（`pending / active / ready_delivery / delivering / needs_human / delivered / cancelled`）、`active`、`failures`、`gate`、`results`（由 history 重放）。
- **交付/协作**：`feedback`、`decisions`、`createdBy`（员工 UID）、`deliveredAt`、`deliveryPath`、`worktree`、`integration`。
- **历史**：`task_history` 按 seq 追加，每条记录 `role`、`employee_uid`、`employee_name`、outcome、summary、evidence、risks、worker/seat 会话、模型与指标。worker 的 MEMORY 通过 memory_note 写给领取该步骤的员工。

正常推进：claim 当前步骤 → worker/员工席位完成 → done 前进；changes 退回评审目标；retry 同步骤重试；blocked 进入 needs_human；最后一步 done 后做可选 worktree 集成，再进入 ready_delivery；PM 领取交付包并 deliver。并行模式沿用单活/多活、写范围锁、serial roles 和集成回归规则。`state.roleConcurrency` 仍按岗位限制当前 active 步骤数。

## 4. 员工层

### 4.1 创建、改名与停用

- `superteam_employees(action="set")` 省略 `employee_uid` 时新建，由账本事务分配 `E0001` 等 UID，UID 不回收；移交/禁用员工不会删除其 UID 和私有数据。
- 姓名在新建/改名时归一化检查（trim + NFKC + 忽略大小写）；重名返回 `EMPLOYEE_NAME_IN_USE`。
- `roles` 至少一个、必须是当前配置中的岗位；可多选。持有 pm 岗位的员工不能启用自主 wake。
- 当前主 PM 必须保持启用和 pm 岗位；要换主 PM 先 `action="set_primary_pm"`。禁用使用中的员工或移除正在执行步骤所需的岗位会返回 `EMPLOYEE_IN_USE`。
- 新岗位创建时自动补一个默认员工；模板套用时，失去全部岗位的旧员工会停用，但 UID、记忆、直聊和收件箱保留。

### 4.2 任务指派与领取

- 未指定 `step_assignees[index]` 时，同岗位任意启用员工都能领取当前步骤（PM 可选传 `employee_uid`；不传时取该岗位第一个未开启自主唤醒的启用员工）。
- 指定 `step_assignees[index]` 后，只有该 UID 可领取；不匹配返回 `EMPLOYEE_ASSIGNMENT_MISMATCH`。
- 员工有自主 wake 时，PM 默认领取/派发会被 `AUTONOMOUS_EMPLOYEE` 拒绝；必须让该员工的长期直聊席位通过 `superteam_employee_work` 领取。
- 历史、结果、active claim 同时记录员工 UID/姓名和流程岗位。

### 4.3 长期记忆、直聊和收件箱

- 员工记忆在 SQLite `employee_memory`；`replace` 前把旧版本写入 `employee_memory_history`（最多 5 版），`append` / `remember` 不写历史。
- 员工直聊绑定在 `employee_chats`，一个员工最多一条当前直聊、一个会话只绑定一个员工；绑定/读取/重置都按员工 UID，不再按岗位。
- 忙碌时通过 `addEmployeeChatMessage` 写 `employee_inbox`，员工直聊 `read` 会消费未读留言并标记 read_at；自主 wake 读取时传 `include_messages=false`，把留言留给直聊。
- `employee_sessions` 记录员工会话，Host 按员工聚合任务、直聊和席位会话的模型用量。

### 4.4 自主唤醒

- `wake` 属于员工，不属于岗位；`superteam_employee_work` 只接受绑定员工自己的席位。开启 wake 前必须有该员工直聊绑定，否则 `EMPLOYEE_CHAT_REQUIRED`。
- Host 每 15 秒由工作区注册表扫描；只有员工有资格、当前步骤实际可领取、会话空闲且冷却时间到才 `followup`。关闭 wake 用 `wake.enabled=false`。
- 员工直聊会话在 `superteam-worker` preset 下运行；直聊本身不领活，只有【员工自主唤醒】后台消息才 claim/complete 一步。

## 5. 工作包与提示词

`claim` / `employeeClaim` 生成完整工作包并写入 `.super-team/handoffs/Txxxx/<worker>-s<step>-<uuid>.context.md` 与 `.prompt.md`：

- 任务目标、验收、上下文、写范围、步骤、预算、评审反馈、前序结果和员工身份；
- 员工职责（employee.charter）与员工私有记忆节选；完整内容在只读 handoff 文件；
- 岗位能力提示（开发/评审/策划等差异）仍按当前步骤 role 生成；
- 工作包告诉员工不要创建/修改任务、不要越权联系用户；只按 OUTCOME / SUMMARY / EVIDENCE / RISKS / MEMORY 回复。

PM 提示词位于 `cordis.patch.yml`；员工直聊/自主席位提示词由 Host 注入并随 presets 更新。PM 不再单方面修改角色的私有字段；所有员工信息经工具或面板。

## 6. 存储与账本

- SQLite 文件 `.super-team/ledger.sqlite`（WAL）。表：`tasks`、`task_history`、`task_comments`、`versions`、`events`、`employees`、`employee_roles`、`employee_memory`、`employee_memory_history`、`employee_chats`、`employee_inbox`、`employee_sessions`、`team_tools`、`team_tool_grants`、`team_tool_runs`、`ledger_meta`。
- 任务与历史在 `BEGIN IMMEDIATE` 事务中提交；任务列表/状态缓存按账本数据版本失效。详见 [STORAGE.md](STORAGE.md)。
- `config.json`（项目设置、岗位能力、ticket_types、iteration 策略）、`task-views.json`、`ticket-fields.json`、`office.json`、`iteration/state.json` 仍是文件；`office.json` 含 `pmEmployeeUid`。
- 交付报告、handoff、meeting 记录、worktree 和 `versions/Vxxxx/release.md` 保持文件形态。
- `BOARD.md` 仍是生成物；每次保存重写，任务量大时应改为按需/防抖生成。

### 6.1 共享工具库

- **分层**：`team_tools` 是版本化工具包（单文件 Node ESM 源码 + 输入 JSON Schema + 说明 + 风险级别 + 超时 + 源码哈希）；`team_tool_grants` 是 `员工 UID × tool_id` 授权；`team_tool_runs` 是调用审计。工具与授权都属于项目，不跨项目共享。
- **生命周期**：员工可用 `superteam_tools(action="propose")` 提交或更新自己的草稿，主 PM 员工可维护任意草稿；草稿不能调用。只有用户在主 PM 面板可以编辑任意草稿、发布、禁用/启用、删除草稿，以及逐员工授权或撤销；模型侧没有任何发布或授权动作。发布新版本会替代旧 `published`/`disabled` 版本（旧版本标为 `superseded`），已有授权立即作用于新版本，因此面板在发布前二次确认。
- **模型入口**：PM 与员工预设都只注册 `superteam_tools`（`list` / `describe` / `call` / `propose`）。`list` 只返回当前调用员工已发布且被授权的工具（description 截断）；`describe` 才返回完整说明、输入 schema 和 stdin/stdout 契约；`call` 校验输入、执行并返回有界 `summary` / `data` / `artifacts` / `run_id`；`propose` 只写草稿。没有授权、停用或未发布的工具在 `call` 时分别以 `TOOL_NOT_GRANTED`、`TOOL_DISABLED`、`TOOL_NOT_PUBLISHED` 拒绝并记录 `denied` 运行。**工具优先注入**：`_prepareWorkPacket` 把执行员工已授权工具（id、名称、风险、版本、简述）写进工作包；提示词要求匹配时优先调用，不用时说明原因，用了就把 `run_id` 写进证据。这解决“模型倾向自己动手且不知道有哪些工具”的问题，不要求员工自主创建工具。
- **身份解析**：`TeamStore._resolveTeamToolCallerUnsafe` 在任务状态里用 `claim_token` 匹配 active work claim 的员工（`task-worker`）；否则用主 PM 会话绑定（`pm`）；否则用 `employee_chats` 中的会话绑定（`direct-chat`）。`claim_token` 与直聊绑定属于不同员工时报 `TOOL_CALLER_MISMATCH`。自主席位使用直聊绑定，PM 不占用员工直聊。
- **执行**：`src/tool-library.mjs` 校验 schema 和输入，把源码写到系统临时目录并以 `node` 子进程执行，工作目录是项目根目录；只继承 PATH/SystemRoot/TEMP 等白名单环境变量，不继承密钥。stdout 上限 64KB、stderr 上限 8KB、超时默认 30 秒（1–300 秒可配），要求 stdout 是一个 JSON `{summary, data?, artifacts?}`。数据超过 6000 字符时只返回截断摘录，完整 stdout 留在运行记录里（面板预览前 2000 字符）。工具调用不在状态锁内执行，运行结束后再写审计。
- **与流水线的边界**：工具库是单步原子能力；流水线是上层组合层，引用工具库里的已发布工具并固定其版本；见 §6.2。
- **安全边界**：工具库控制“员工能否调用某工具”并隔离执行环境，但不能阻止已发布脚本以 Host 用户权限读写项目目录；发布前的人工审核是核心闸门。项目凭据不要放在 agent 可读环境；需要更强边界时使用独立运行器和独立凭据。

### 6.2 流水线层

- **定义与版本**：`team_pipelines` 保存版本化流水线：流水线级输入 JSON Schema、有序步骤 `[{tool_id, version, input}]`、推导的风险级别和状态（`draft` / `published` / `disabled` / `superseded`）。保存草稿和发布时都会校验每个步骤引用的工具存在且当前 `published`，发布时把步骤固定到工具当前版本；工具之后升级不会改变已发布流水线对旧版本的固定引用，除非重新发布流水线。工具被禁用时流水线对应步骤失败。
- **授权与身份**：`team_pipeline_grants` 按 `pipeline_id × employee_uid` 授权，默认拒绝；身份解析复用 `_resolveTeamToolCallerUnsafe`（主 PM、直聊绑定、任务 worker 的 `claim_token`）。授权流水线即可运行其已发布步骤工具，不要求员工额外获得每个步骤工具的授权；步骤运行仍写入 `team_tool_runs`（`caller_kind='pipeline'`），流水线运行写入 `team_pipeline_runs`。
- **执行与传参**：`superteam_pipelines` 的 `list` / `describe` / `call` / `propose` 与工具入口对应；`call` 校验流水线级输入，按顺序解析 `{{input.field}}`、`{{steps.N.summary}}`、`{{steps.N.data.field}}`、`{{steps.N.artifacts.N}}`，每步输入再按固定工具的 schema 校验后执行。失败即停，报告失败步骤、流水线运行 id 与已执行步骤的 tool run id；输出包含最后一步的受限数据、所有产物、步骤摘要和 `run_id`。不存输入原文，只存字段名与哈希。
- **模型入口与面板**：模型侧只有 `superteam_pipelines`，草稿不可调用；发布、启停、删除草稿、按员工授权只能在主 PM 面板完成（非主 PM 可只读查看）。面板「流水线」页：流水线草稿/发布/启停/授权/最近 50 条运行记录，步骤编辑器选择已发布工具并为每步填写输入模板 JSON；输入 schema 用 JSON 编辑。
- **示例与工具优先**：`src/example-pipelines.mjs` 提供 `text_stats_json`（只读，text_stats → json_summary，演示 data 传递，全员授权）和 `text_note`（写入，text_stats → note_append，默认不授权）；`scripts/seed-example-tools.mjs` 同时幂等导入工具与流水线。员工 work packet 会自动列出已授权工具与流水线；提示词要求匹配时优先调用，不用时说明原因并记录 `run_id`。

## 7. 与 DSH 平台能力的对接

- **子代理**：PM 预设不挂内置 `subagent`；插件注册同名工具有限入口，按 claim 和员工模型配置创建 worker，并记录 dispatchedAt、worker session 与员工会话归属。
- **完成通知**：DSH 子代理运行时通知 PM；PM 解析后 complete，不轮询 worker。
- **Session/标题**：`office.pmSessionId` 绑定主 PM；员工直聊在 `superteam-worker` preset 下运行，并由 Host 注入【员工直聊绑定】。员工直聊会话标题来自员工姓名 + 岗位 + 项目名。
- **Web 面板**：`client.js` 注册 composer dock、sidebar 入口和全局 `main` 页面。面板包含无障碍键盘操作、移动端适配、主题 token，包含概况/工单/版本/员工/岗位/工具库/流水线/模板/值班；员工页是平铺名册（不按岗位分组），岗位页只维护岗位能力和默认流程；工具库与流水线页支持上传/编辑草稿、查看源码/步骤/schema、发布前二次确认、启用/禁用、按员工勾选授权、查看最近 50 条运行记录。全局页按 workspace 只读展示项目、岗位分组员工、工单、版本和模板；工具库与流水线对任何已打开面板的会话只读可见（Host `getToolLibrary` / `getPipelineLibrary`），写入仍只允许主 PM 会话。员工管理在项目会话面板中完成。
- **会议**：`startEmployeeMeeting` 接受员工 UID 列表（2–5 名），为每名员工创建临时代表，使用其职责、记忆和模型；可选中强制中断在岗工作（单独确认）。记录写入 `.super-team/meetings/`。
- **定时**：`superteam_tick` 管理主 PM 的唯一长期调度；员工自主 wake 是 Host 侧对空闲员工直聊席位的条件唤醒，不用 DSH schedule 创建重复任务。

## 8. 安全边界

- 所有写操作先校验 preset、PM 主会话绑定和权限；secondary 会话、错误 preset 和只读全局页不能改账本。
- 员工领取/完成后仍校验 seat session、员工 UID、token、revision；不信任 worker 口头结果。
- 集成/并行仍按 worktree、write_scopes、serial roles 和 integration_command 执行；冲突/主工作区脏进入 needs_human。
- 未获用户明确批准，不得 push、部署、重发布、重启生产、删除生产数据、花钱、修改凭据/密钥、绕过测试或改冻结验收。
- 不读取或泄漏其他员工/主 PM 的私有记忆；不把密钥、隐私原文或隐藏推理写入记忆。
- 共享工具默认零授权；模型侧没有发布、启用/禁用、删除草稿或授权动作。工具运行前校验员工绑定/claim token、授权、发布状态和输入 schema；脚本不继承密钥环境变量，输出有上限，审计不保存输入原文。

## 9. 验证与测试

当前测试命令：`npm run check`。测试覆盖任务领取/完成、变更评审、阻塞与重试、记忆分页和隔离、员工 UID/跨岗位/唯一姓名、步骤员工指派、员工直聊/留言队列/自主 wake、Host 上下文注入与模型应用、会议、并行 worktree 集成、版本/迭代、模板套用、SQLite 迁移和旧岗位→员工迁移、共享工具库（草稿不可调用、发布/禁用/撤销逻辑、按员工与 claim token 授权、面板与运行审计、输入/输出契约）、流水线（顺序执行、步骤传参、授权、版本固定、失败与禁用、worker 身份、工作包注入、Host 与面板）。当前 result 见 README 变更记录。

## 10. 二次开发指引

- 修改员工数据模型：`src/sqlite-ledger.mjs`、`src/team-store.mjs`（`configureEmployee` / `employeeDetail` / `_employeeCandidate` / `_employeeActivity`）、`preset.js`、`index.js`、`client.js`。
- 修改工单/版本/迭代：`src/team-store.mjs`、`src/iteration.mjs`、`src/sqlite-ledger.mjs`；版本进度始终从工单现场派生。
- 修改员工迁移：`src/employee-migration.mjs`、`src/sqlite-migration.mjs`；任何新字段都要在当前项目与 `mygame` 的迁移脚本中补齐并加回归测试。
- 修改模板：`src/team-templates.mjs`（模板只定义岗位能力、默认流程和默认员工种子；套用不改已有员工职责/模型/记忆）。
- 修改 worker 直聊/自主工作：`worker.js` 与 `index.js` 的注入/会话修复/唤醒扫描；不要恢复岗位级记忆、岗位级直聊或单岗位限制。
- 修改共享工具库：`src/tool-library.mjs`（schema/输入校验、受限执行器）、`src/sqlite-ledger.mjs`（`team_tools` / `team_tool_grants` / `team_tool_runs`）、`src/team-store.mjs`（`_resolveTeamToolCallerUnsafe`、`teamTools`、`invokeTeamTool`、面板 `*Tool*` 方法）、`index.js`（工具库 RPC）与 `client.js`（工具库页）。模型侧只有 list/describe/call/propose；不要把发布或授权暴露给 PM/员工工具。SQL 写入占位符很多时用动态生成或命名参数，避免连续长串 `?, ?, ...` 触发 DeepSeek 上游 repetition 检测。
- 修改流水线：`src/pipeline-library.mjs`（定义校验、模板路径解析）、`src/sqlite-ledger.mjs`（`team_pipelines` / `team_pipeline_grants` / `team_pipeline_runs`）、`src/team-store.mjs`（`teamPipelines`、`invokeTeamPipeline`、`_executePipelineToolStep`、面板 `*Pipeline*` 方法与工作包注入）、`index.js`、`client.js`。流水线模型侧同样只有 list/describe/call/propose。
