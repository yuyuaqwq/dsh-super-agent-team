# 超级团队架构（2027-01-01 员工主实体版）

本文说明这个 DSH 插件如何把“员工团队”做出来，以及它有意不做哪些事。面向使用者、维护者和二次开发者；代码真源是 `src/team-store.mjs`、`src/sqlite-ledger.mjs`、`src/employee-migration.mjs`、`index.js`、`preset.js`、`worker.js`、`client.js`。

## 1. 核心模型

- **员工是身份主实体。** 每名员工有 UID（`E0001` 起、永不复用）、全团队唯一姓名（去首尾空格后忽略大小写）、可多选 `roles`、职责、可选模型、唤醒、会话派活（`dispatch_via_chat`）、启用状态和私有记忆/直聊/信箱。员工可以同时跨多个岗位。`dispatch_via_chat` 与 `wake.enabled` 独立：前者只决定该员工的步骤由 Host 直接发到其直聊席位（消息【员工会话派活】，员工席位自己 `employee_claim`），PM 的 `claim` 报 `EMPLOYEE_CHAT_DISPATCH`、不派子代理；需要已有直聊绑定，持有 `pm` 岗位不可用；后者仍是自主唤醒/领活。SQLite `employees.dispatch_via_chat` 在 schema v8 中新增，旧库打开时自动补列。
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
- `superteam_mailbox`（list / read / ack；统一员工信箱，见 §4.3）
- `superteam_documents`（list / read / create / update / delete / share / folder_create / folder_update / folder_delete；员工文档，见 §4.5）
- `superteam_ticket` / `superteam_ticket_fields` / `superteam_ticket_types` / `superteam_version`
- `superteam_autonomy` / `superteam_team_settings` / `superteam_team_template` / `superteam_tick` / `superteam_adopt_session`

`subagent` 是插件注册的受控工具：只接受当前 active claim 的 `worker_name`，读取保存好的完整 instruction 和具体员工的模型配置，再调用 `ctx.subagents.startActivation`。

### `superteam-worker`（内部执行员工）

内部执行壳。普通任务 worker 由 PM 通过 `subagent` 启动；员工直聊席位由 Host 用同一 preset 创建长期会话。`worker.js` 注册：

- `superteam_employee_chat`：按会话绑定的员工 UID 读取员工身份、职责、私有记忆、近期记录与活动；直聊 `read` 会消费本人的未读用户留言；`remember` / `replace_memory` 只写本人记忆。
- `superteam_employee_work`：仅正式绑定了员工直聊且该员工开启 wake 的席位使用；`claim` 只领取该员工有资格、且未被指派给别人的当前步骤，`complete` 只接受本人 seat claim 的 token/revision。
- `superteam_ticket_submit`：以绑定员工身份提交工单；reporter 固定为该员工 UID，流程来自项目工单类型。
- `superteam_mailbox`：统一信箱的 `list` / `read` / `ack`；直聊/自主席位按绑定员工、任务 worker 按 `claim_token` 识别身份；`ack` 时可选择带 `memory_note` 写入自己的记忆。
- `superteam_documents`：员工文档与文件夹的读写和只读分享；直聊/自主席位按绑定员工、任务 worker 按 `claim_token` 识别身份，只能管理自己名下的文档和文件夹。
- `superteam_tools`：在直聊/自主席位按绑定员工、在任务执行模式按 `claim_token` 识别员工；只能看到并调用已发布且授权给该员工的工具，可提交工具草稿，不能发布或授权。

`worker.js` 同时负责员工沙箱：`agent/created`（含恢复）时只有 cwd 位于 `.super-team/worktrees/` 的任务 worktree 才使用 `workspace-write`，直聊席位和其他 cwd 一律 `read-only`。自主席位 claim 成功后把 cwd 切到任务 worktree 并切到 `workspace-write`；complete 成功后切回项目根目录并恢复 `read-only`，Host 的租约过期和强制中断也会复位 cwd/mode。因此账本留在主工作区，员工在执行任务时也位于它的 cwd 之外。

## 3. 工单状态机与数据

任务 schemaVersion 为 3，`revision` 从 1 开始，任何任务变更递增，写操作必须带 `expected_revision`，过期返回 `TASK_STALE_REVISION`。

- 工单统一保存 `title / objective / acceptance / context / priority / type / labels / severity / parent_id / relations / custom_fields / steps / depends_on / version_id / version_gate`。
- **流程岗位**：`reporter_role`、`assignee_role`、`co_assignee_roles`。
- **员工身份**：`reporter_employee_uid`、`assignee_employee_uid`、`step_assignees`（与 steps 等长，员工 UID 或 null）。
- **执行状态**：`currentIndex`、`status`（`pending / active / ready_delivery / delivering / needs_human / delivered / cancelled`）、`active`、`failures`、`gate`、`results`（由 history 重放）。
- **交付/协作**：`feedback`、`decisions`、`createdBy`（员工 UID）、`deliveredAt`、`deliveryPath`、`worktree`、`integration`。
- **历史**：`task_history` 按 seq 追加，每条记录 `role`、`employee_uid`、`employee_name`、outcome、summary、evidence、risks、worker/seat 会话、模型与指标。worker 的 MEMORY 通过 memory_note 写给领取该步骤的员工；complete 必须给出 memory_note（可传 `none`），返回 `memory_recorded` / `memory_decision`，并追加 `employee_memory_decision` 事件（`saved` / `none`）留痕。

正常推进：claim 当前步骤 → worker/员工席位完成 → done 前进；changes 退回评审目标；retry 同步骤重试；blocked 进入 needs_human；每个非最终 done 自动 checkpoint 到任务分支，最后一步 done 进入每仓库串行 Git 合并队列，成功集成后才进入 ready_delivery；PM 领取交付包并 deliver。所有工作步骤（串行、并行、自主员工领取）都先在 git 仓库的任务 worktree/分支中执行，同一任务后续步骤与返工复用该 worktree；`maxParallelWorkers` 只控制同时 active/delivering 的任务数，不改隔离。写入并发由 `writeScopeMode` 控制：默认 `strict` 保留目录/文件写范围硬锁；`advisory` 允许重叠并把重叠路径写入 claim/status。空 write_scopes 不再隐式锁全项目；真正必须串行的少量资源用任务级 `exclusive_scopes`。tester/auditor 默认分属 `resourcePools` 的 qa/audit 池（容量可配），不再共用全局互斥；`state.roleConcurrency` 仍按岗位限制当前 active 步骤数。所有任务集成统一走每仓库串行合并队列：隔离临时 detached worktree 中合并最新 main、运行 `integration_command`，成功才 fast-forward 真实 main；冲突/回归失败保持 main 不变，记录冲突文件/日志并回到 developer 分支，重试保留分支；环境失败或连续失败预算耗尽才 needs_human。`integrationCommand` 在单活时可选，`maxParallelWorkers > 1` 时必填。失败预算按连续失败计算，成功 done 清零，`failureStats.total` 保留累计审计；resume 可带新方案并重置连续计数。版本是唯一可执行范围：未挂版本的工单只留在需求池（`iteration.backlog` 返回数量和前 50 个 id），不进 `ready[].can_claim`、员工候选或 wake 扫描；`claim` / `employeeClaim` 对未挂版本工单报 `TICKET_NOT_VERSIONED`。未挂版本工单仍可用 `taskProgress` 记录策划预研、阻塞原因和待挂版本，写入 `prework` 且不改变状态。工单必须先由 `versionCreate` / `versionUpdatePlan` 挂进 `planned` 版本并 `versionActivate` 才能领取；取消版本会把普通工单退回需求池。版本上限由 `settings.maxItemsPerVersion` 与每版本 `max_items_per_version` 共同控制（1–50），活跃版本可受控升高上限；大史诗可作为未挂版本父票，子任务另挂版本。主 PM 可通过 `superteam_worktrees` 查看任务 worktree 的目录/脏改动/集成/清理状态，并按任务 revision 回收目录；清理拒绝 active/delivering，脏工作树必须显式归档到任务分支或丢弃，分支与提交始终保留，非终态任务下次 claim 会从分支恢复 worktree。任务资料走 `.super-team/materials/<taskId>/` 共享区（`taskMaterials`），跨角色读写且不依赖业务源码树。

**工单尾部流程编辑（2027-01-02）。** `taskUpdate` 在 `pending` / `needs_human` 且无 active worker 时允许修改 `steps[currentIndex .. end]` 与尾部 `step_assignees`：已完成前缀 `steps[0 .. currentIndex-1]` 及其指定员工不可变（违反 `TASK_STEPS_PREFIX_LOCKED`），尾部可替换、追加、删除、重排；不允许新长度 ≤ `currentIndex`。`results` 中不得存在下标 ≥ `currentIndex` 的条目（例如全部完成后升级为 needs_human 的 `resumeStatus=ready_delivery` 会被拒绝）。编辑不改 `history`、`results` 前缀、`failures`、`gate`、`status`；同步 `assignee_role`/`assignee_employee_uid`，裁剪失效的按步 `model_overrides`，并追加 `ticket_flow_updated` 审计事件（同时保留 `task_updated`）。重复的 `steps`/`step_assignees` 仍走现有 `expected_revision` CAS。详见 [工单流程编辑设计](DESIGN-TICKET-FLOW-EDIT.md)。

**多仓库（成员仓库）。** 项目根目录是共享账本/员工/版本区；成员 git 仓库放在项目根目录内，注册在 `config.repos`（每项含 id/name/path/integrationCommand/integrationTimeoutMs/enabled）。`main` 始终存在且指向 `"."`，不能删除、禁用或改路径；未配置 `repos` 的旧项目按隐式 `main` 运行（沿用 `settings.integrationCommand/integrationTimeoutMs`）。每张工单至少属于一个仓库：`task.repo_id` 是主仓库（缺省 `main`，worker cwd 也是它的 worktree），可选 `task.repo_ids` 让一张工单同时改最多 8 个仓库（缺省只有 `[repo_id]`）；`write_scopes` 相对各自仓库根，strict 模式的写范围硬锁只比较同一仓库的任务；advisory 模式下只报告重叠并交给合并队列。`_repoState/_worktreeReadiness/_ensureTaskWorktree` 均按仓库解析：主仓库存 `task.worktree`，多仓工单的其余仓库存 `task.extra_worktrees`；main 的 worktree 仍是 `.super-team/worktrees/<taskId>`，其他仓库为 `.super-team/worktrees/<repoId>/<taskId>`。每个 `done` 步骤在各自任务分支 checkpoint；最终步骤按仓库分别进入 `.super-team/merge-queue/<repoId>.json` 的单一串行队列，在隔离临时 detached worktree 中合并最新 main 并运行该仓库 `integration_command`。成功才 fast-forward 真实 main，`task.integration.repos` 记录每仓 `repo_id/base_commit/task_base_commit/task_head/merge_commit/output_path`；冲突/回归失败保持 main 不变，写入 `conflict_files` 和日志并回到 developer 分支，其它队列项继续；已成功仓库保留 integrated 标记，重试只处理未集成仓库，不做跨仓事务。员工守卫识别同一任务 ID 的所有仓库 worktree（允许读写/作为 shell workdir），仍拒绝其他任务和队文件。`superteam_repos`、Host `addRepo/updateRepo/removeRepo/setReleaseRepo` 和主 PM 面板「仓库」页签管理注册表；`taskCreate/taskUpdate/Host createTicket/updateTicket/superteam_ticket_submit` 支持 `repo_id` 与 `repo_ids`。`superteam_repos` 与 Host 的 `addRepo/updateRepo/removeRepo/setReleaseRepo` 负责注册表（仅主 PM），面板快照返回 `repos/default_repo_id/release_repo_id`，工单创建/更新/列表面板与 `superteam_task_create/update`、`superteam_ticket(list)`、`superteam_ticket_submit` 支持 `repo_id`。版本门禁工单的 `repo_id` 为 release 仓库，`versionRelease` 逐仓读取主分支 HEAD 写入 `release.repos` 与 release.md。

**仓库访问矩阵（2027-01-02）。** 每个仓库条目带 `access: { read: [岗位id], write: [岗位id] }`（写在读之上；`pm` 对所有仓库隐式只读，写需显式列入 `write`）。员工的仓库级别取所持全部岗位在该仓库上的最高级别；缺 `access` 的存量仓库沿用默认开放（所有可执行岗位可读写、PM 只读），新建成员仓库默认空权限（只允许 PM 只读）。`src/repo-access.mjs` 负责规范化、有效级别、最长仓库根与守卫同步策略解析；`claim`、`employeeClaim`、`employeeWakeScan`、`employeeWorkStatus` 和面板 `ready` 候选统一要求对 `task.repo_ids` 全部仓库至少 `read`，否则返回 `REPO_ACCESS_DENIED`。员工守卫按仓库级别拦截 `read/read_image/glob/grep` 与 `write/edit/apply_patch`（嵌套仓库按最长根命中，目录搜索若包含无权限仓库直接拒绝），PM 预设守卫也套用仓库矩阵；Shell 仅做 workdir/明确路径护栏，不构成仓库级读隔离；已发布共享工具仍以 Host 权限运行。仓库注册表保存 `access` 与 `accessExplicit`，`repoUpdate` 可替换矩阵并写 `repo_access_updated` 事件；被显式 `access` 引用的岗位不能被删除（`ROLE_IN_USE`）。详见 [仓库访问权限设计](DESIGN-REPO-ACCESS.md)。

## 4. 员工层

### 4.1 创建、改名与停用

- `superteam_employees(action="set")` 省略 `employee_uid` 时新建，由账本事务分配 `E0001` 等 UID，UID 不回收；移交/禁用员工不会删除其 UID 和私有数据。
- 姓名在新建/改名时归一化检查（trim + NFKC + 忽略大小写）；重名返回 `EMPLOYEE_NAME_IN_USE`。
- `roles` 至少一个、必须是当前配置中的岗位；可多选。持有 pm 岗位的员工不能启用自主 wake。
- 当前主 PM 必须保持启用和 pm 岗位；要换主 PM 先 `action="set_primary_pm"`。禁用使用中的员工或移除正在执行步骤所需的岗位会返回 `EMPLOYEE_IN_USE`。
- 新岗位创建时自动补一个默认员工；模板套用时，失去全部岗位的旧员工会停用，但 UID、记忆、直聊和信箱保留。

### 4.2 任务指派与领取

- 未指定 `step_assignees[index]` 时，同岗位任意启用员工都能领取当前步骤（PM 可选传 `employee_uid`；不传时取该岗位第一个未开启自主唤醒的启用员工）。
- 指定 `step_assignees[index]` 后，只有该 UID 可领取；不匹配返回 `EMPLOYEE_ASSIGNMENT_MISMATCH`。
- 员工有自主 wake 时，PM 默认领取/派发会被 `AUTONOMOUS_EMPLOYEE` 拒绝；必须让该员工的长期直聊席位通过 `superteam_employee_work` 领取。
- 历史、结果、active claim 同时记录员工 UID/姓名和流程岗位。

### 4.3 长期记忆、直聊和统一信箱

- 员工记忆在 SQLite `employee_memory`，每名员工只有一条逻辑记录，不是可自由读写的文件或目录；`replace` 前把旧版本写入 `employee_memory_history`（最多 5 版）。自动遗忘只处理带时间戳的工作教训条目：`memoryRetentionDays`（默认 90，0 关闭）过期条目在下一次追加时清除；带时间戳条目超过 `memoryMaxEntries`（默认 40）时把最旧条目裁到约 80% 上限；清理前经 `replaceEmployeeMemory(..., { organized:false })` 快照旧全文并写 `employee_memory_forgotten` 事件（仅数量/原因）；无时间戳的长期约定不自动删；`superteam_memory(action="forget", query=...)` 提供手动按关键词删除。，`append` / `remember` 不写历史。员工只能通过 `superteam_employee_chat`、`superteam_memory`、`superteam_complete` 等工具更新；提示词、入职信和工作包禁止创建/读取/修改 `memory.md` 或记忆目录，较长、分类或可分享的内容写入文档。`superteam_complete` 与 `superteam_employee_work(action="complete")` 的 `memory_note` 必传（允许 `none`），缺省报 `MEMORY_DECISION_REQUIRED`；信箱 ack 的 `memory_note` 仍可选。
- 员工直聊绑定在 `employee_chats`，一个员工最多一条当前直聊、一个会话只绑定一个员工；绑定/读取/重置都按员工 UID，不再按岗位。
- `employee_mail` 是员工唯一信箱，取代旧的 `employee_inbox`。邮件有 `source`（`user` / `system`）、`type`（`user_message` / `employee_joined` / `tool_granted` / `tool_updated` / `tool_revoked` / `doc_shared` / `doc_updated` / `memory_candidate`）、`resource_type` / `resource_id` / `resource_version`、标题、摘要、可选小 payload、`wake_policy`（`immediate` / `digest` / `silent`）、`requires_ack`、可选去重键和 `read_at` / `acked_at`。信箱只放摘要和引用，不放工具源码、文档正文或完整 payload。
- 用户留言是 `source=user`、`type=user_message`、`wake_policy=immediate`、`requires_ack=true` 的邮件；成员工具授权、更新、撤销是 `source=system` 的工具邮件。`tool_granted` / `tool_revoked` 为 `digest` 且需要 ack；`tool_updated` 为 `digest`、无需 ack，并用 `(uid, dedupe_key)` 唯一索引防止同一版本的发布通知重复投递。授权只通知获得或被撤销的人，不群发全员。
- 直聊 `read` 通过 `consumeEmployeeChatMessages` 消费 `source=user` 的未读邮件并同时标记已读、已确认；自主工作读取时传 `include_messages=false`，用户留言留在统一信箱。员工用 `superteam_mailbox` 逐封 `read` / `ack`；只有 `ack` 带 `memory_note` 才追加到员工长期记忆，不带就不写。`silent` 不主动打扰，只出现在信箱列表。
- 主 PM 面板的「信箱」页签通过 `getMailboxView` 只读读取全部员工邮件，并返回每名员工的 `total` / `unread` / `read` / `pending_ack` / `acked` 计数；前端按员工和状态筛选。列表收起时只显示摘要预览，展开单封邮件后展示完整 `summary` 正文、来源、类型、唤醒策略、资源引用、创建/已读/确认时间以及 `payload` 附加数据；payload 和 summary 均来自同一只读返回值，不在前端二次截断。该页签不提供改状态动作，不改变员工的已读、待确认或已处理状态。
- 后续新增员工（显式新增，以及新增岗位时自动补的默认员工）收到一封 `employee_joined` 入职信：`source=system`、`resource_type=employee`、`digest`、`requires_ack=true`、去重键 `employee_joined:<uid>`。信里写明姓名、UID、岗位、主 PM、资源查询入口和记忆边界；没有工作时不会单独唤醒，首次领取工作前必须先 ack。初始建团队和模板批量创建不发这一批空信。
- `employee_sessions` 记录员工会话，Host 按员工聚合任务、直聊和席位会话的模型用量。

### 4.4 自主唤醒

- `wake` 属于员工，不属于岗位；`superteam_employee_work` 只接受绑定员工自己的席位。开启 wake 前必须有该员工直聊绑定，否则 `EMPLOYEE_CHAT_REQUIRED`。
- Host 每 15 秒由工作区注册表扫描兜底，并在保存员工、任务/版本变化、步骤完成等写入后立即触发扫描；员工完成步骤后会等该席位 `whenIdle` 再补一次扫描。扫描先在本地检查信箱，不额外调用模型。只有“有可领取工作”或“有未处理的 `immediate` 邮件”才触发 `followup`；`digest` 邮件不单独唤醒，只在员工因工作唤醒时优先展示，`silent` 永不触发唤醒。员工缺席会话或正在运行时不唤醒；关闭 wake 用 `wake.enabled=false`。`dispatch_via_chat` 的新待办步骤按 `task:step:role` 签名立即派发，不受 `wake.every_minutes` 冷却影响，同一步骤不会重复派发。
- `employeeClaim` 的闸门：存在非 `silent` 且需要确认（`requires_ack`）的未 ack 邮件，或存在未读的 `immediate` 邮件时，抛 `MAILBOX_PENDING`。只有 `read` 不算处理完；`digest` 且 `requires_ack=false` 的更新摘要不阻止领取工作。处理并 ack 后才能继续 claim。
- 中断记忆候选：worker 在正常收尾前被中断时（`superteam_worker_control` 的 stop/retry、会议或界面强制拉会、`expireActiveLeases` 租约过期），Host 在销毁 worker 前读取其会话事件，取最后一条 `MEMORY:` 行（`none` / 空则不投递），由 `stageMemoryCandidate` 写入一封 `type=memory_candidate`、`digest`、`requires_ack=true`、`resource_type=task` 的邮件（payload 存完整 MEMORY 行、task_id、role、step_index、worker_session_id、reason；同 worker 会话用去重键只投一次）。它不直接写记忆、不单独唤醒；员工 read 后在 ack 时填确认后的 `memory_note`（≤1000 字）才写入本人记忆并带上 `[taskId]`，不带则丢弃。
- 员工直聊会话在 `superteam-worker` preset 下运行；直聊本身不领活，只有【员工自主唤醒】后台消息才 claim/complete 一步。

### 4.5 员工文档系统

- **归属固定。** `employee_documents` 与 `employee_document_folders` 都以 `owner_uid` 归属到唯一员工，员工工具只能操作自己名下的文档和文件夹；私有文档对其他员工不可见（`DOCUMENT_NOT_FOUND`），分享后也只读（修改/删除/共享返回 `DOCUMENT_READ_ONLY`）。PM 工具同样只管理主 PM 员工自己的文档；主 PM 面板是用户的管理入口，可代任意员工创建/编辑，但文档仍挂在所选员工名下。
- **文件夹。** 支持多层文件夹，根用空字符串表示，文件夹 id 为 `F0001` 形式；同一员工同级文件夹名称唯一（NFKC + 忽略大小写），最多 5 层，禁止移动到自身或后代，只有空文件夹可删除。文档为 `D0001` 形式，同一员工同一文件夹内标题唯一；`update` 可改标题、正文和所属文件夹，每次实际变更递增 `version`。正文上限 120000 字符；模型工具 `read` 按 `offset` / `max_chars` 分页返回（默认 12000、最大 40000 字符，按 Unicode 码点计）。
- **只读分享。** `employee_document_shares` 以 `(document_id, employee_uid)` 记录共享对象；只有所有者可用 `share` 整体替换共享列表。接收者 `list(scope="shared")` 可看到摘要与所有者/文件夹路径，`read` 可读正文，但不能修改、删除或再共享。分享与文档正文分离，不复制文档到接收者名下，避免归属混乱。
- **信箱通知。** 新增共享对象时投递 `doc_shared`，共享文档实际更新时投递 `doc_updated`；两者均为 `source=system`、`resource_type=document`、`digest`、`requires_ack=false`，摘要和 payload 只有标题、所有者、版本、文件夹路径和资源引用，不含正文。`doc_updated` 按 `doc_updated:<document_id>:v<version>:<uid>` 去重；只有新增共享对象收到 `doc_shared`，移除共享不通知。文档通知不单独唤醒员工，只进入下一次工作唤醒的信箱摘要。
- **工具与面板。** `superteam_documents` 在 PM 与 worker preset 均注册；任务 worker 通过工作包末尾的 `claim_token` 识别身份。主 PM 面板新增「文档」页签：左侧是「全部员工 → 员工 → 文件夹 → 文档标题」的可展开目录树，默认选中全部员工并列出所有文档（每篇显示所有者与文件夹路径）；员工和文件夹默认展开，可逐级折叠；点击员工或文件夹按该范围过滤，文件夹范围包含其子文件夹下的文档；点击文档标题会在右侧以安全的 Markdown 渲染直接打开文档正文（标题、列表、待办、代码块、引用、表格、链接、图片；原始 HTML 按文本显示，危险链接不可点击），并同步选中该文档所在员工与文件夹作为路径上下文。信息区单独放在上方的紧凑卡片（标题、操作、所有者、版本、文件夹、共享与时间），正文是下方独立的 `.st-md` 阅读面板，不再嵌套在信息卡片内，也不再限制在 560px 高度内；右侧栏会随面板整体滚动。主 PM 可新建/编辑/删除文档与文件夹并设置只读共享，新建时在表单内选择归属员工，既有文档归属不可更改，其他会话只读查看；全局页不新增写入入口。

## 5. 工作包与提示词

`claim` / `employeeClaim` 生成完整工作包并写入 `.super-team/handoffs/Txxxx/<worker>-s<step>-<uuid>.context.md` 与 `.prompt.md`：

- 任务目标、验收、上下文、写范围、步骤、预算、评审反馈、前序结果和员工身份；
- 员工职责（employee.charter）与员工私有记忆节选；完整内容在只读 handoff 文件；
- 岗位能力提示（开发/评审/策划等差异）仍按当前步骤 role 生成；
- 工作包只带未读信箱摘要和“需要时调用 `superteam_tools(action="list")`”的提示，不再列出该员工已授权的全部工具，也不自动加载文档正文；同时明确长期记忆是单条账本记录、禁止创建/编辑记忆文件或目录，较长内容用文档。告诉员工不要创建/修改任务、不要越权联系用户，只按 OUTCOME / SUMMARY / EVIDENCE / RISKS / MEMORY 回复。

PM 提示词位于 `cordis.patch.yml`；员工直聊/自主席位提示词由 Host 注入并随 presets 更新。PM 不再单方面修改角色的私有字段；所有员工信息经工具或面板。

## 6. 存储与账本

- SQLite 文件 `.super-team/ledger.sqlite`（WAL）。表：`tasks`、`task_history`、`task_comments`、`versions`、`events`、`employees`、`employee_roles`、`employee_memory`、`employee_memory_history`、`employee_chats`、`employee_mail`、`employee_document_folders`、`employee_documents`、`employee_document_shares`、`employee_sessions`、`team_tools`、`team_tool_grants`、`team_tool_runs`、`ledger_meta`。
- 任务与历史在 `BEGIN IMMEDIATE` 事务中提交；任务列表/状态缓存按账本数据版本失效。详见 [STORAGE.md](STORAGE.md)。
- 已取消版本可由主 PM 的 `superteam_version(action="cleanup", confirm=true)` 清理：在同一 SQLite 事务删除 `versions` 行并写入含完整删除前快照的 `version_cleaned` 事件；遗留终态门禁工单自动解绑，其它引用拒绝清理；迭代状态 `cleaned_versions` 保留授权激活计数，`ledger_meta.next_version_number` 防止版本 ID 复用。详见 [ITERATION.md](ITERATION.md) §3.6.1。
- `config.json`（项目设置、岗位能力、ticket_types、iteration 策略）、`task-views.json`、`ticket-fields.json`、`office.json`、`iteration/state.json` 仍是文件；`office.json` 含 `pmEmployeeUid`。
- 交付报告、handoff、meeting 记录、worktree 和 `versions/Vxxxx/release.md` 保持文件形态。
- `BOARD.md` 仍是生成物；每次保存重写，任务量大时应改为按需/防抖生成。

### 6.1 统一工具模型（脚本与流水线）

- **一个实体，两种 kind**：`team_tools` 按 `(tool_id, version)` 保存不可变工具版本，`kind='script'`（单文件 Node ESM 源码）或 `kind='pipeline'`（有序步骤）。两者共享 id、版本、名称、说明、输入 JSON Schema、风险、状态、提出/发布员工、授权和运行审计；没有独立流水线表或独立流水线模型工具。
- **流水线步骤**：`steps=[{tool_id, version, input}]`，最多 8 步；保存/发布时校验工具存在且当前 `published`，发布时固定子工具版本；步骤工具可以是 script 或另一个 pipeline。`depth` 递归计算（脚本 1，流水线 1+最大子深度，最大 5），`risk` 递归推导（任一 write 则 write）。只能引用已发布工具且禁止自引用当前版本，按版本天然无环；发布时重新固定子工具版本，工具升级不悄悄改变已发布流水线，工具被禁用会使步骤失败。
- **模板传参**：`{{input.field}}`、`{{steps.N.summary}}`、`{{steps.N.data.field}}`、`{{steps.N.artifacts.N}}`；整串单占位符保留类型，嵌入按字符串/JSON 拼接；缺失路径/危险键报 `PIPELINE_MAPPING_INVALID`。顺序执行，失败即停，保留已完成步骤的 tool run id。
- **生命周期**：员工用 `superteam_tools(action="propose")` 提交/更新自己的草稿（kind=script 用 source/entry_path；kind=pipeline 用 steps）；主 PM 员工可维护任意草稿；只有用户在主 PM 面板可以编辑任意草稿、发布、禁用/启用、删除草稿以及逐员工授权/撤销。模型侧只有 `superteam_tools`（list/describe/call/propose），没有发布或授权动作。
- **身份与授权**：`_resolveTeamToolCallerUnsafe` 用 `claim_token` 匹配 active work claim（task-worker），否则主 PM 会话（pm），否则 `employee_chats` 绑定（direct-chat）。授权按 `tool_id × employee_uid`；授权一个流水线即允许其固定版本中的步骤工具运行，不要求员工逐个获得子工具授权；直接调用脚本仍需要脚本自身授权。
- **执行**：`src/tool-library.mjs` 校验 JSON Schema、脚本源码与步骤模板并运行 Node 子进程（临时目录、最小环境变量、64KB stdout/8KB stderr、默认 30 秒超时、返回数据超 6000 字符截断）；流水线由 `TeamStore` 顺序调用子工具并递归记录运行。`team_tool_runs` 统一记录 script 与 pipeline 调用：`kind`、员工、会话/任务、`caller_kind`、状态、摘要、受限输出、产物、`steps`（流水线步骤摘要）、错误；不保存输入原文，只保存字段名与哈希。子步骤和嵌套流水线各自有运行记录。
- **工具按需发现与信箱通知**：`_prepareWorkPacket` 不再注入已授权工具的全量清单，只写未读信箱摘要和按需 `superteam_tools(action="list")` 的提示；提示词要求先处理未确认邮件，需要匹配能力时再 list / describe / call，不用时在 SUMMARY 说明原因，用了把 run_id（以及流水线的步骤 run_id）写进 EVIDENCE。工具授权 / 更新 / 撤销自动投递统一信箱通知。
- **面板**：只有一个「工具」页签：新建/编辑草稿时选择 kind（script 填源码/超时/风险；pipeline 用已发布工具组成步骤并填写输入模板），查看源码或步骤、输入 schema，发布/删除二次确认，启用/禁用，按员工勾选授权，查看最近 50 条运行记录（含拒绝/失败/超时、步骤 run id）。主 PM 可编辑，非主 PM 只能只读查看。
- **示例**：`src/example-tools.mjs` 包含 4 个脚本（`text_stats`、`json_summary`、`workspace_files`、`note_append`）和 2 个流水线工具（`text_stats_json` = text_stats → json_summary；`text_note` = text_stats → note_append）；`scripts/seed-example-tools.mjs` 幂等导入全部。当前项目已备份并重新载入统一示例，实跑 `text_stats_json` 成功。
- **无兼容迁移**：统一工具模型打开缺少 `kind` 的旧工具表时，直接删除旧的工具 / 流水线表并重建统一三表（不迁移旧示例/运行记录）；每次打开账本还会清理旧的 `team_pipelines*` 和 `employee_inbox`。schema v6 不做旧信箱兼容，升级前备份 `.super-team`。
- **安全边界**：工具授权与执行器控制“员工能否调用某工具”并隔离执行环境；已发布脚本仍以 Host 用户权限在项目根目录运行。发布前人工审核源码与流水线步骤是核心闸门；不要在 agent 可读环境放生产凭据；更强隔离需要独立运行器和独立凭据。

## 7. 与 DSH 平台能力的对接

- **子代理**：PM 预设不挂内置 `subagent`；插件注册同名工具有限入口，按 claim 和员工模型配置创建 worker，并记录 dispatchedAt、worker session 与员工会话归属。
- **完成通知**：DSH 子代理运行时通知 PM；PM 解析后 complete，不轮询 worker。
- **Session/标题**：`office.pmSessionId` 绑定主 PM；员工直聊在 `superteam-worker` preset 下运行，并由 Host 注入【员工直聊绑定】。员工直聊会话标题来自“岗位 + 员工姓名”（多岗位用 ` / ` 连接），不含项目名；员工改名/换岗位后更新标题，`ensureEmployeeChatStarted` 打开已有直聊时也会把旧标题刷新为当前格式。主 PM 会话仍使用 `PM · 项目名`。
- **Web 面板**：`client.js` 注册 composer dock、sidebar 入口和全局 `main` 页面。面板包含无障碍键盘操作、移动端适配、主题 token，包含概况/工单/版本/员工/岗位/工具/文档/信箱/模板/值班；员工页是平铺名册（不按岗位分组），岗位页只维护岗位能力和默认流程；工具页统一管理脚本与流水线（kind=script/pipeline），支持上传/编辑草稿、查看源码或步骤、输入 schema、发布前二次确认、启用/禁用、按员工勾选授权、查看最近 50 条运行记录；文档页左侧为「全部员工 → 员工 → 文件夹 → 文档标题」可展开目录树，员工和文件夹默认展开，右侧默认显示路径与文档列表，点击文档标题后右侧先显示独立的紧凑信息框（标题、操作、所有者、版本、文件夹、共享与时间），再显示独立的 Markdown 正文面板（不再是嵌套在信息卡片内或列表下方）；重新选择员工或文件夹或点击「返回列表」回到列表；主 PM 可管理文档、文件夹和只读共享，新建表单内选择归属员工，其他会话只读。信箱页只读查看全部员工的统一信箱，按员工和「全部/未读/已读/待确认/已处理」筛选；卡片默认收起显示摘要预览，可逐封展开阅读完整正文、全部元数据和 payload，不改变状态也不调用模型（Host `getMailboxView`）。面板打开时通过 Host `getTabCounts` 轻量统计工具当前版本、文档、信箱、版本和模板数量（不读取工具源码/步骤、文档正文、邮件内容、版本详情或模板正文），页签数量直接显示，详情仍在进入页签时加载；全局页按 workspace 只读展示项目、岗位分组员工、工单、版本和模板；工具和文档对任何已打开面板的会话只读可见（Host `getToolLibrary` / `getDocumentLibrary`、`getDocumentDetail`），写入仍只允许主 PM 会话。员工管理在项目会话面板中完成。
- **会议**：`startEmployeeMeeting` 接受员工 UID 列表（2–5 名），为每名员工创建临时代表，使用其职责、记忆和模型；可选中强制中断在岗工作（单独确认）。记录写入 `.super-team/meetings/`。
- **定时**：`superteam_tick` 管理主 PM 的唯一长期调度；员工自主 wake 是 Host 侧对空闲员工直聊席位的条件唤醒，不用 DSH schedule 创建重复任务。

## 8. 安全边界

- 所有写操作先校验 preset、PM 主会话绑定和权限；secondary 会话、错误 preset 和只读全局页不能改账本。
- **账本访问守卫与员工工作区。** PM 与 worker 预设在 `apply` 时注册 `ctx.tools.guard`：文件、搜索与补丁工具按解析后的真实路径拒绝访问 `ledger.sqlite*`；PM 仍可读写 `config.json` 等非账本配置。worker 在 `agent/created`（含恢复）时按 cwd 决定沙箱：cwd 位于任务 worktree 时为 `workspace-write`，直聊席位、项目根和其他非任务 cwd 为 `read-only`；文件工具写路径和 Shell `workdir` 必须位于该会话 cwd 内；worker 还拒绝 `.super-team` 控制文件（只允许读 `handoffs` 和当前 worktree、写当前 worktree）以及包含 `.super-team` 或 `ledger.sqlite` 的 Shell 命令。自主席位 claim 后进入任务 worktree 并切到 `workspace-write`，complete/租约过期/强制中断后回项目根并恢复 `read-only`；PM worker 启动时 cwd 直接设为任务 worktree。所有任务（包括串行和自主领取）因此都在独立 worktree，账本与 `.super-team` 留在主工作区，不在员工 cwd 内。DSH `workspace-write` 限制文件与进程写（可能允许平台临时目录），读取仍可跨 cwd，但账本与控制文件被守卫拒绝。Shell 文本检查是护栏；真正 OS 隔离仍需独立账户、容器或独立数据库服务。 员工工具另有显式白名单，未列出的工具默认拒绝；DSH 基座注入的 `cua_run_code` 仍可能在可见列表中出现，但调用会被拒绝。`superteam_tools` 执行用户审核发布的共享工具（Host 权限），是设计内跨目录出口。非 git 项目、主工作区存在未提交的已跟踪改动或 worktree 创建失败时，工作步骤领取返回 `WORKTREE_UNAVAILABLE`，不回退共享根目录。
- 员工领取/完成后仍校验 seat session、员工 UID、token、revision；不信任 worker 口头结果。
- 仓库访问矩阵：文件工具按路径所属仓库拦截读/写，目录搜索检查其下是否包含无权限仓库；策略解析失败时 fail-closed。该矩阵不保证 Shell/脚本或 Host 权限共享工具层面的硬读隔离。
- 任务集成统一走每仓库串行 Git 合并队列：checkpoint、隔离临时 worktree 合并与回归、成功后 fast-forward main；冲突/回归失败回 developer 并保留分支与证据，环境失败/连续失败预算耗尽才 needs_human。写范围默认 strict 硬锁（目录/文件锁保留），advisory 只提示重叠；资源池替代旧 serial roles。领取失败时回滚本次新建的 worktree 与分支。
- 工作树回收只通过主 PM 的 `superteam_worktrees` 执行：需要 `task_id` 与 `expected_revision`，活动/交付中任务拒绝；脏工作树默认拒绝，`archive_changes` 先把改动提交到任务分支后再删除目录，`discard_changes` 才会丢弃未提交改动（需用户明确确认）。交付时若 worktree 已被清理则跳过删除并返回 `already_removed`；缺失目录的清理会标记 `removedAt` 并在重新领取时尝试从原分支恢复。
- 未获用户明确批准，不得 push、部署、重发布、重启生产、删除生产数据、花钱、修改凭据/密钥、绕过测试或改冻结验收。
- 不读取或泄漏其他员工/主 PM 的私有记忆或私有文档；不把密钥、隐私原文或隐藏推理写入记忆、文档或邮件。长期记忆是单人一条账本记录，不是可自由读写的文件，禁止用文件工具创建/修改记忆文件或目录；文档分享只读，文档通知不含正文；私有文档被非所有者访问时返回 `DOCUMENT_NOT_FOUND`。
- 共享工具默认零授权；模型侧没有发布、启用/禁用、删除草稿或授权动作。工具运行前校验员工绑定/claim token、授权、发布状态和输入 schema；脚本不继承密钥环境变量，输出有上限，审计不保存输入原文。

## 9. 验证与测试

当前测试命令：`npm run check`。测试覆盖任务领取/完成、变更评审、阻塞与重试、记忆分页和隔离、员工 UID/跨岗位/唯一姓名、步骤员工指派、员工直聊/统一员工信箱/自主 wake、Host 信箱闸门、新员工入职信（首次领活 ack）、员工文档系统（归属、五层文件夹、分页读取、只读共享、信箱通知、面板/Host、树内标题直达正文、Markdown 渲染、文档信息与正文分层、员工账本守卫与工作区写限制）、信箱查看、状态筛选与展开全文、上下文注入与模型应用、会议、统一任务 worktree（串行/单并发/自主领取隔离、空回归命令、未跟踪与已跟踪脏工作区、领取失败回滚、列表/清理/归档与分支恢复）、并行写范围 strict/advisory 与空范围、合并队列同文件自动合并与检查点、冲突回 developer 且 main 不变、队列不被单项阻塞、回归重试、脏主工作区不阻塞、资源池 qa/audit 拆分与容量/独占槽、版本上限与活跃版本调整、未挂版本预研进展、共享资料区、worker 名称唯一化、连续失败预算与 resume 新方案、版本/迭代、模板套用、SQLite 迁移和旧岗位→员工迁移、统一工具（草稿不可调用、发布/禁用/撤销逻辑、按员工与 claim token 授权、面板与运行审计、输入/输出契约）、流水线（顺序执行、步骤传参、授权、版本固定、失败与禁用、worker 身份、工作包注入、Host 与面板）。当前 result 见 README 变更记录。

## 10. 二次开发指引

- 修改员工数据模型：`src/sqlite-ledger.mjs`、`src/team-store.mjs`（`configureEmployee` / `employeeDetail` / `_employeeCandidate` / `_employeeActivity`）、`preset.js`、`index.js`、`client.js`。
- 修改工单/版本/迭代：`src/team-store.mjs`、`src/iteration.mjs`、`src/sqlite-ledger.mjs`；版本进度始终从工单现场派生。
- 修改员工迁移：`src/employee-migration.mjs`、`src/sqlite-migration.mjs`；任何新字段都要在当前项目与 `mygame` 的迁移脚本中补齐并加回归测试。
- 修改模板：`src/team-templates.mjs`（模板只定义岗位能力、默认流程和默认员工种子；套用不改已有员工职责/模型/记忆）。
- 修改 worker 直聊/自主工作：`worker.js` 与 `index.js` 的注入/会话修复/唤醒扫描；不要恢复岗位级记忆、岗位级直聊或单岗位限制。
- 修改统一工具：`src/tool-library.mjs`（kind/schema/模板校验、受限执行器）、`src/sqlite-ledger.mjs`（`team_tools` / `team_tool_grants` / `team_tool_runs`）、`src/team-store.mjs`（`_resolveTeamToolCallerUnsafe`、`teamTools`、`invokeTeamTool`、`_executeToolVersionSafe`、`_executePipelineToolVersion`、`_resolveToolStepsUnsafe`、面板 `*Tool*` 方法）、`index.js`（工具 RPC）与 `client.js`（工具页）。模型侧只有 list/describe/call/propose；不要把发布或授权暴露给 PM/员工工具。SQL 写入占位符很多时用动态生成或命名参数，避免连续长串 `?, ?, ...` 触发 DeepSeek 上游 repetition 检测。
- 修改员工信箱与上线闸门：`src/sqlite-ledger.mjs`（`employee_mail` 与读写/ack 方法）、`src/team-store.mjs`（`_notifyToolMailUnsafe`、`mailbox*`、`employeeClaim` 闸门、`employeeWakeScan`、`_prepareWorkPacket`）、`index.js`（`employeeWakeMessage` 与唤醒扫描）、`preset.js` / `worker.js`（`superteam_mailbox`）、`client.js`（员工详情信箱）。新增通知类型时扩展 `type` / `resource_type` 并保持信箱只放摘要与引用；任务 worker 由工作包带未读摘要，不为它额外开一轮唤醒。
- 修改员工文档：`src/sqlite-ledger.mjs`（三张文档表与事务/编号分配）、`src/team-store.mjs`（`documents`、`_runDocumentActionUnsafe`、`_notifyDocumentMailUnsafe`、面板 `*Document*` 方法）、`index.js`（文档 Host RPC）、`preset.js` / `worker.js`（`superteam_documents`）、`client.js`（文档页签与表单）。文档和文件夹必须带 `owner_uid`；分享只读且不复制文档；共享/更新只发摘要引用邮件，正文不进邮件。
