# 存储结构（SQLite 账本 / task schema v3 / 员工主实体）

本文描述当前超级团队的持久化结构。任务、历史、评论、版本、审计事件，员工、员工-岗位关系、员工记忆及历史、直聊、统一信箱、员工文档与文件夹、会话索引，以及共享工具版本、员工授权和运行记录都在 SQLite（WAL）账本 `.super-team/ledger.sqlite`；配置、保存视图、字段定义、交付报告、handoff、worktree 等继续使用文件。旧 JSON 任务目录、版本目录和岗位目录都不再被运行时读取。

## 设计目标

- 任务、历史、评论、版本、事件和员工私有数据由同一个事务型账本承载。
- 任务状态与历史在同一事务中提交；`revision` 继续做 CAS。
- 员工是身份主实体：岗位只是能力标签与分组；员工可以跨岗位，私有记忆、直聊、统一信箱、文档和文件夹和唤醒都归员工 UID。
- 大段集成日志、交付报告、handoff、worktree 仍作为文件产物保留，数据库只存元数据和路径。
- 审计证据不直接删除；`BOARD.md` 仍是生成物，不是真源。

## 目录布局

```text
.super-team/
  ledger.sqlite                  SQLite 账本（WAL 模式）
  ledger.sqlite-wal              SQLite WAL（运行时）
  ledger.sqlite-shm              SQLite 共享内存（运行时）
  config.json                    项目、岗位能力（仅 name/assignable）、ticket_types、iteration 配置
  office.json                    PM 指挥台绑定、主 PM 员工 UID 和 tick 镜像
  BOARD.md                       由 SQLite 任务生成的只读看板
  task-views.json                已保存的筛选视图
  ticket-fields.json             自定义字段定义
  iteration/state.json           自主迭代运行状态
  handoffs/Txxxx/                每次派发的完整上下文和 prompt
  deliveries/Txxxx.md            最终交付报告
  meetings/<meeting-id>.md       多员工会议原始发言
worktrees/Txxxx/               每个任务工作步骤使用的 git worktree
  tasks/Txxxx/artifacts/         任务产物（集成日志等；任务元数据在 SQLite）
  materials/Txxxx/              任务级跨角色共享资料区（报告、截图、清单；不在业务源码树/worktree 内）
  merge-queue/<repo>.json       每仓库串行 Git 合并队列审计（task base、main base、merge commit、回归日志、冲突原因）
  versions/Vxxxx/release.md      版本发布记录（版本元数据在 SQLite）
  archive/
    json-ledger-<timestamp>/     旧 JSON 任务/版本/事件元数据（迁移后）
    employee-model-<timestamp>/  旧 roles/、旧 index/ 和旧 config.json（员工迁移后）
```

`task-views.json`、`ticket-fields.json`、`config.json` 和产物目录继续使用文件。员工不再有 `employees/<uid>/` 目录；旧 `roles/<role>/memory.md`、`chat.json`、`inbox.json`、`memory-history/` 在员工迁移成功后归档，不再读取。

## SQLite 表

`ledger.sqlite` 由 `src/sqlite-ledger.mjs` 管理，表结构由模块初始化时幂等创建：

```sql
ledger_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)
tasks(id TEXT PRIMARY KEY, revision INTEGER, status TEXT, type TEXT,
      assignee_role TEXT, reporter_role TEXT, version_id TEXT,
      version_gate INTEGER, updated_at TEXT, data TEXT NOT NULL)
task_history(task_id TEXT, seq INTEGER, at TEXT, role TEXT,
             outcome TEXT, data TEXT NOT NULL, PRIMARY KEY(task_id, seq))
task_comments(seq INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT,
              comment_id TEXT, created_at TEXT, data TEXT NOT NULL)
versions(id TEXT PRIMARY KEY, revision INTEGER, status TEXT,
         updated_at TEXT, data TEXT NOT NULL)
events(seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, event TEXT,
       task_id TEXT, role TEXT, data TEXT NOT NULL)
employees(uid TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
          charter TEXT NOT NULL, model TEXT, wake_enabled INTEGER, wake_every_minutes INTEGER,
          enabled INTEGER, created_at TEXT, updated_at TEXT)
employee_roles(uid TEXT, role_id TEXT, PRIMARY KEY(uid, role_id))
employee_memory(uid TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TEXT,
                organized_at TEXT, organized_chars INTEGER)
employee_memory_history(seq INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, at TEXT, content TEXT NOT NULL)
employee_chats(uid TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE,
               title TEXT, created_at TEXT, updated_at TEXT)
employee_mail(id TEXT PRIMARY KEY, uid TEXT, source TEXT NOT NULL, type TEXT NOT NULL,
              resource_type TEXT, resource_id TEXT, resource_version TEXT,
              title TEXT, summary TEXT NOT NULL, payload TEXT,
              wake_policy TEXT NOT NULL, requires_ack INTEGER NOT NULL DEFAULT 0,
              dedupe_key TEXT, created_at TEXT, read_at TEXT, acked_at TEXT)
employee_document_folders(id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL,
                          parent_folder_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
                          name_key TEXT NOT NULL, created_at TEXT, updated_at TEXT,
                          UNIQUE(owner_uid, parent_folder_id, name_key))
employee_documents(id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, folder_id TEXT NOT NULL DEFAULT '',
                   title TEXT NOT NULL, title_key TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
                   version INTEGER NOT NULL DEFAULT 1, created_at TEXT, updated_at TEXT,
                   UNIQUE(owner_uid, folder_id, title_key))
employee_document_shares(document_id TEXT NOT NULL, employee_uid TEXT NOT NULL,
                         shared_by_uid TEXT, shared_at TEXT,
                         PRIMARY KEY(document_id, employee_uid))
employee_sessions(uid TEXT, session_id TEXT, PRIMARY KEY(uid, session_id))
team_tools(tool_id TEXT, version INTEGER, kind TEXT, name TEXT, description TEXT,
           input_schema TEXT, risk TEXT, timeout_ms INTEGER, source TEXT,
           steps TEXT NOT NULL DEFAULT '[]', depth INTEGER NOT NULL DEFAULT 1,
           source_sha256 TEXT, status TEXT, proposed_by_uid TEXT, proposed_by_name TEXT,
           created_at TEXT, updated_at TEXT, published_at TEXT,
           published_by_uid TEXT, published_by_name TEXT,
           PRIMARY KEY(tool_id, version))
team_tool_grants(tool_id TEXT, employee_uid TEXT, granted_by_uid TEXT,
                 granted_by_name TEXT, granted_at TEXT,
                 PRIMARY KEY(tool_id, employee_uid))
team_tool_runs(id INTEGER PRIMARY KEY AUTOINCREMENT, tool_id TEXT, version INTEGER, kind TEXT,
               employee_uid TEXT, employee_name TEXT, session_id TEXT, task_id TEXT,
               caller_kind TEXT, status TEXT, input_keys TEXT, input_sha256 TEXT,
               summary TEXT, output TEXT, artifacts TEXT, steps TEXT, error TEXT,
               started_at TEXT, finished_at TEXT, duration_ms INTEGER)
```

索引覆盖任务的状态、类型、岗位负责人、报告人、版本、更新时间；员工启用状态、员工-岗位、员工-记忆、员工记忆历史、直聊会话、统一信箱、员工文档、文件夹、共享和会话索引；工具的状态与授权员工，以及工具运行的归属。`employee_mail` 有 `(uid, created_at)` 索引和唯一的 `(uid, dedupe_key)` 部分索引（`dedupe_key IS NOT NULL`）；`employee_document_folders` / `employee_documents` 按 `(owner_uid, parent_folder_id)` / `(owner_uid, folder_id)` 查询，`employee_document_shares` 有 `(employee_uid, document_id)` 索引用于“共享给我”。其他表按主键或任务/时间查询建立索引。`ledger_meta.schema_version` 当前为 `7`。

### 任务账本

- `tasks.data` 保存 task `schemaVersion: 3` 的等价 JSON（不含 `history` / `results`）。
- `tasks` 的 `assignee_role` / `reporter_role` 是流程岗位快照；当前员工是 `data.assignee_employee_uid`，提交员工是 `data.reporter_employee_uid`，步骤指派是 `data.step_assignees`（与 `steps` 对齐）。
- `task_history` 一行一个历史条目；每条同时记录 `role`、`employee_uid`、`employee_name`（历史版本缺失员工字段时，读取/迁移会按角色默认员工补齐）。`_saveState` 只为变更任务写入元数据并重写该任务的历史行。
- `task_comments` 保存评论 JSON；`ticketGet` / `ticketDetail` 读取同一数据。
- `versions.data` 保存版本 JSON（`schemaVersion: 2`，`ticket_ids` 引用真实工单）；`versions/Vxxxx/release.md` 仍是文件。
- `events` 是审计事件流，事件带 `role` / `employeeUid`（新事件），用于审计和排障，不是状态重放真源。

### 员工与岗位

- `employees.name_key` 是去除首尾空格、NFKC 归一化并转小写后的唯一键；改名只更新 `name` / `name_key`，不改变 `uid`。
- `ledger_meta.next_employee_number` 保证 `E0001` 递增且不复用；新员工由账本事务分配 UID。
- `employee_roles` 是员工-岗位多对多关系；一名员工可以有多个岗位，一个岗位也可以有多名员工。岗位定义（`config.roles`）只有 `name` / `assignable`。
- `employee_memory` 是员工长期记忆，每名员工只有一条逻辑记录，不是可读写的 `memory.md` 或记忆目录；`employee_memory_history` 最多保留最近 5 个覆盖前版本。`replace`（PM `memory(action="replace")` 或直聊 `replace_memory`）会先写历史行；`append` / `remember` 不写历史。`organized_at` / `organized_chars` 是最近一次整理回执。记忆只能通过工具更新，提示词、入职信和工作包禁止员工直接创建或修改记忆文件；更长、分类或分享内容进入文档。
- `employee_chats` 是员工直聊绑定；`session_id` 全局唯一。主 PM 员工不建立普通 employee_chat，使用 `office.pmSessionId`；`office.pmEmployeeUid` 指定主 PM。
- `employee_mail` 是员工唯一信箱，取代旧的 `employee_inbox`。`source` 区分 `user` / `system`；`type` 是 `user_message` / `employee_joined` / `tool_granted` / `tool_updated` / `tool_revoked` / `doc_shared` / `doc_updated`；`resource_type` / `resource_id` / `resource_version` 指向员工、工具或文档，`payload` 只放小型结构化摘要，不放源码或文档正文。`wake_policy` 为 `immediate` / `digest` / `silent`；`requires_ack` 标记是否必须确认；`dedupe_key` 防止重复投递。
- 用户留言创建为 `source=user`、`type=user_message`、`wake_policy=immediate`、`requires_ack=true`。工具授权 / 撤销通知是 `digest` + `requires_ack=true`；工具发布新版本通知是 `digest` + `requires_ack=false`，去重键为 `tool_updated:<tool_id>:v<version>:<uid>`。通知只投递给实际新增 / 撤销授权的员工，不群发全员。
- 入职信：后续显式新增员工和新增岗位自动补的默认员工创建时，写入 `type=employee_joined`、`source=system`、`resource_type=employee`、`digest`、`requires_ack=true`、`dedupe_key=employee_joined:<uid>` 的邮件；摘要包含入库身份、岗位、主 PM、查询工具和文档的入口，并提醒长期记忆不能写成文件。初始团队初始化和模板批量创建不写。没有工作时不单独唤醒；首次领活前必须 ack。
- `read` 只写 `read_at`；`ack` 同时写 `read_at` 和 `acked_at`。`mailboxAck` 只有在参数带 `memory_note` 时才追加员工记忆，否则不写。旧 `roles/<role>/inbox.json` 的员工数据迁移会写入 `employee_mail`（用户留言语义），旧 SQLite `employee_inbox` 表在 schema v6 打开时直接删除，不迁移其中数据。
- 上线闸门：非 `silent` 邮件中，`requires_ack=true` 且未 `acked_at`，或 `immediate` 且未 `read_at`，视为待处理并阻止 `employeeClaim`（`MAILBOX_PENDING`）。Host 唤醒只对“有可领取工作”或“有未处理的 `immediate` 邮件”触发；`digest` 邮件只在工作唤醒时优先显示，`silent` 不主动打扰。
- `employee_sessions` 记录员工 -> 历史或当前会话 id，供用量统计和归属查询。

### 员工文档

- `employee_document_folders` 保存员工自己的多层文件夹：`owner_uid` 必填，`parent_folder_id` 空串表示根，`name_key` 对同一员工同一父级唯一；`F0001` 形式 id 由 `ledger_meta.next_document_folder_number` 递增分配。最多 5 层，移动时禁止进入自身或后代。
- `employee_documents` 保存文档：`owner_uid` 必填，`folder_id` 空串表示根，`title_key` 对同一员工同一文件夹唯一，`D0001` 形式 id 由 `ledger_meta.next_document_number` 分配；`content` 保留原文和换行，上限 120000 字符；`version` 每次实际更新递增。删除文档会同时删除它的共享行。
- `employee_document_shares` 只保存只读共享对象：`(document_id, employee_uid)` 主键、`shared_by_uid`、`shared_at`，不复制文档内容；移除共享只删除该行。只有 `owner_uid` 可修改、删除或替换共享列表。
- 文档共享 / 更新通知：新增共享对象投递 `doc_shared`，共享文档实际更新投递 `doc_updated`；两者均为 `digest`、`requires_ack=false`，`resource_type='document'`，`resource_id` 为文档 id，`resource_version` 为文档版本；摘要和 payload 只含标题、所有者、版本、文件夹路径和资源引用，不含正文。`doc_updated` 去重键为 `doc_updated:<document_id>:v<version>:<uid>`；移除共享不通知。
- **无数据迁移：** schema v7 只新建上述三表，不改旧员工/信箱/工具数据；升级前仍应备份 `.super-team`。

### 共享工具（脚本与流水线统一为 tool）

**工具是统一的 Callable：** `team_tools` 每一行是一个不可变的工具版本，`kind` 为 `script`（单文件 Node ESM 脚本）或 `pipeline`（有序组合，步骤可以调用脚本或其他已发布流水线）。两者共享 id、版本、名称、说明、输入 JSON Schema、风险级别、状态、提出/发布员工、授权和运行审计；不再有独立的流水线表或 API。

- 公共字段：`tool_id`、`version`、`kind`、`name`、`description`、`input_schema`（JSON Schema 文本）、`risk`（`read` / `write`）、`proposed_by_uid/name`、`created_at`、`updated_at`、`published_at`、`published_by_uid/name`、`status`。状态为 `draft` / `published` / `disabled` / `superseded`。
- `script`：`source`（单文件 Node ESM）、`source_sha256`、`timeout_ms`（1–300 秒，默认 30 秒）、`steps='[]'`、`depth=1`。
- `pipeline`：`steps` 是 JSON 数组 `[{ tool_id, version, input }]`（最多 8 步，发布时固定到引用工具当前的 `published` 版本；步骤工具可以是 script 或 pipeline）；`depth` 递归计算（脚本 1，流水线为 1+最大子深度，最大 5）；`risk` 递归推导（任一步骤 write 则为 write）；`source` / `timeout_ms` 为空。保存草稿和发布时都会校验步骤工具存在且当前已发布，不允许自引用或用尚未发布的工具，因此按版本天然无环；嵌套深度超限报 `TOOL_DEPTH_EXCEEDED`。
- 每个 `tool_id` 最多一个草稿；员工只能覆盖自己提交的草稿（主 PM 会话可维护任意草稿），用户在面板可编辑任意草稿。发布时新草稿成为 `published`，旧的 `published` / `disabled` 版本变为 `superseded`；员工授权按 `tool_id` 保留并立即作用于新版本。旧版本源码/步骤/哈希保留用于审计。
- `team_tool_grants` 以 `(tool_id, employee_uid)` 为主键，只能由主 PM 面板通过 Host 写入；默认没有任何授权。权限主体是员工 UID，不是岗位。**授权一个流水线工具即允许其已发布版本运行固定版本里的步骤工具**，不要求员工额外获得每个步骤工具的授权；直接调用某个脚本工具仍需该脚本自身的授权。停用/删除员工不自动删除授权，但停用员工不能调用（`EMPLOYEE_DISABLED`）。
- `team_tool_runs` 记录每次调用尝试：工具 id/版本/`kind`、调用员工、会话/任务来源、`caller_kind`（`pm` / `direct-chat` / `task-worker` / `pipeline`）、状态（`succeeded` / `failed` / `timeout` / `denied`）、耗时、摘要、受限输出、产物和错误。**不保存输入原文**：只保存 `input_keys`（字段名）和 `input_sha256`（规范化 JSON 哈希）。脚本调用的 `steps='[]'`；流水线调用的 `steps` 是每步摘要 JSON（`index`、`tool_id`、`tool_version`、`kind`、`run_id`、`status`、`summary`、`duration_ms`、`error`），每步同时各自有一条 `team_tool_runs`（`caller_kind='pipeline'`），嵌套流水线也有自己的运行记录。
- 步骤输入模板：字符串可使用 `{{input.field}}`、`{{steps.N.summary}}`、`{{steps.N.data.field}}`、`{{steps.N.artifacts.N}}`；整个字符串只有单个占位符时保留原值类型，嵌入文本时按字符串/JSON 拼接；缺失路径或危险键（`__proto__` 等）报 `PIPELINE_MAPPING_INVALID`。任一步失败即停并保留已完成步骤。
- 执行器：脚本由 `src/tool-library.mjs` 写入系统临时目录并以 `node` 子进程执行（工作目录项目根目录；最小环境变量白名单；stdout 64KB、stderr 8KB 上限；默认 30 秒超时；数据超过 6000 字符只返回截断摘录；完整 stdout 留在运行记录）。流水线由同一 `TeamStore` 顺序调用子工具；每步按固定版本工具自己的输入 schema 校验。工具调用不在状态锁内执行。
- **迁移/清理（无兼容）：** 打开缺少 `kind` 的旧 `team_tools` / `team_tool_runs` 时，会直接删除旧的 `team_tools` / `team_tool_grants` / `team_tool_runs` / `team_pipelines` / `team_pipeline_grants` / `team_pipeline_runs` 并重建统一三表；旧的示例工具/流水线和运行记录不迁移。每次打开账本还会清理旧的 `team_pipelines*` 表和 `employee_inbox`。schema v6 创建全新的 `employee_mail`。升级前请备份 `.super-team`。
- 安全边界：工具授权与执行器保护“员工能否调用某工具”并隔离执行环境；已发布脚本仍以 Host 用户权限在项目根目录运行。用户必须在发布前审核源码与流水线步骤；不要在可访问机器上放生产凭据。更强隔离需要独立运行器/独立系统账户，属于后续工作。

## 任务 schema 与修订号

任务 schema 仍为 3；`revision` 必填，正整数。`_saveState` 根据内存快照判断元数据或历史变化，自动递增 revision，然后把变更任务写入 SQLite。保存内容：

- 任务定义：`title / objective / acceptance / context / priority / write_scopes / steps / depends_on / model_overrides / budget / memory_filter / custom_fields`
- 员工与岗位：`reporter_role / reporter_employee_uid / assignee_role / assignee_employee_uid / step_assignees / co_assignee_roles`
- 当前流程：`currentIndex / status / active / failures / gate / worktree / integration / integrationFailures / interruptions`；`worktree` 保存 `path / branch / baseCommit / integratedAt / removedAt / cleanupCommit / cleanupError` 等生命周期状态，清理目录不会删除分支或提交。
- 交互记录：`feedback / decisions`
- 交付信息：`deliveredAt / deliveryPath / createdAt / updatedAt / createdBy`（`createdBy` 为新员工 UID；旧任务迁移时按旧岗位补默认员工）
- 工单元数据：`type / severity / labels / parent_id / relations / resolution / closed_by / closed_gate / version_id / version_gate`

不保存到 `tasks.data`：

- `history`：在 `task_history` 表；读取时拼回任务对象。
- `results`：读取时由 history 重放得到。
- `integration.output` / `integrationFailures[].output`：在任务 `artifacts/` 文件，任务只记录 `output_path` 和 `output_bytes`。

### 修订号与条件更新

- 每个任务从 `revision: 1` 开始；claim、complete、deliver、escalate、resume、worker control、task update 等变更都会递增。
- `superteam_task_update` 必须带 `expected_revision`；任务开始后 `steps` 锁定；`depends_on` 必须存在且无环。
- 修订号不匹配返回 `TASK_STALE_REVISION`，调用方必须重新读取。
- `task_history` 保持只追加语义：读取任务时按 `seq` 还原历史，重放结果。

### 领取与员工身份

- 步骤未指定员工时，同岗位任意启用员工可领取；`step_assignees[index]` 指定后只有该 UID 可领取。`assignee_employee_uid` 记录当前负责员工。
- PM 领取工作步骤时可选 `employee_uid`；不传时取步骤指定员工，否则取该岗位第一个未开启自主唤醒的启用员工。自主唤醒员工只能由本人直聊席位通过 `superteam_employee_work` 领取。
- 工单历史写入 `employee_uid` / `employee_name` / `role`；交付历史也记录主 PM 员工。
- 负责人展示为“岗位 · 员工”，筛选同时支持岗位（`assignee_role` / `reporter_role`）和员工（`assignee_employee_uid` / `reporter_employee_uid`）。

## 事件日志

事件写入 SQLite `events` 表（`seq` 自增），不再按月写 `events/*.jsonl`。事件仍是审计/排障记录，不是状态重放真源。

- 新事件使用 `employeeUid` 指代员工身份；`role` 只在事件本身需要记录流程岗位时出现。
- 员工直聊绑定、记忆整理、领取/完成、会议中断等事件写员工 UID。
- `employee_sessions` 的会话索引由绑定、派发、席位领取/完成写入；无论读取还是迁移，都不再维护旧 `index/role-sessions.json` / `index/memory-organized.json`。

## 会话索引与用量

`employeeSessionIndex()` 读取 `employee_sessions`，并补齐当前 `employee_chats` 中的会话。Host 的 `collectEmployeeUsage` 把任务/直聊/席位会话的模型步骤、工具调用和 token 用量归到员工 UID；缺少员工归属的旧 worker 会话仅在能从会话事件推断旧岗位时，映射到该岗位的默认员工。统计不跨员工混算。

## 记忆版本

员工长期记忆的唯一真源是 `employee_memory.content`。`replace` / `replace_memory` 覆盖前把旧内容写入 `employee_memory_history`（同一 UID，按 `seq` 排序）；只保留最近 5 个版本。追加（`memory_note` / `remember`）不创建版本。旧岗位 `memory.md` 与 `memory-history/*.md` 在员工迁移时转成默认员工的初始记忆和历史行。

## 保留策略

| 数据 | 策略 |
|---|---|
| SQLite `tasks` / `task_history` | 永久保留，当前没有自动归档 |
| SQLite `task_comments` | 追加保留，当前没有自动归档 |
| SQLite `versions` | 永久保留 |
| SQLite `events` | 追加保留，当前没有自动归档 |
| SQLite `employee_memory_history` | 每个员工最多 5 个覆盖前版本 |
| 员工直聊 / 统一信箱 | 保留，已读或已确认的邮件不自动裁剪 |
| SQLite `employee_documents` / `employee_document_folders` / `employee_document_shares` | 文档、文件夹和共享行保留，当前不自动归档；删除文档会删共享行，只有空文件夹可删除 |
| SQLite `team_tools` | 草稿可被用户删除；已发布/停用/替代版本和源码永久保留用于审计 |
| SQLite `team_tool_grants` | 随工具保留；用户可随时覆盖（撤销）授权 |
| SQLite `team_tool_runs` | 每次调用尝试追加保留，当前没有自动裁剪（面板显示最近 50 条） |
| 集成日志 | 永久保留在任务 `artifacts/` |
| 任务共享资料 | `.super-team/materials/Txxxx/` 保留供跨角色审计与交接；当前不自动清理 |
| 合并队列记录 | `.super-team/merge-queue/<repo>.json` 每仓库保留最近 200 条，任务产物另存失败/回归日志 |
| handoffs | 保留用于审计，当前不自动删除 |
| deliveries | 保留最终交付报告 |
| worktrees | 已集成任务在 deliver 成功时自动 `git worktree remove`；主 PM 也可用 `superteam_worktrees` 查看并按任务 revision 手动清理（拒绝活动任务，脏目录需归档或显式丢弃）；分支和 commit 始终保留，非终态任务下次 claim 会从分支恢复目录 |

## 锁与一致性

- `TeamStore` 仍用 per-root 的进程内 promise 队列串行化；SQLite 写入使用 `BEGIN IMMEDIATE` 事务。
- SQLite 使用 WAL、`synchronous=NORMAL`、`busy_timeout=5000`，允许读并发和事务写入。
- 进程内任务状态缓存按 `ledgerDataVersion` 失效：每次员工或任务写入递增版本；操作异常时清除缓存，下一次从 SQLite 重新加载。
- 共享工具调用在执行前用锁完成身份、授权与输入校验，随后**释放状态锁**再运行脚本，避免长脚本阻塞团队状态；运行结束后追加审计记录。脚本运行期间若工具被禁用或授权被撤销，不会中断已在运行的调用；之后的新调用立即按最新状态校验。
- 目前依赖单个 DSH Host 进程；跨进程同时写同一项目时的缓存失效/外部锁还未实现。`_writeBoard` 仍在每次保存时全量重写，任务量很大时应改为按需/防抖生成。
- 当前 `panelSnapshot` / `ticketList` 仍把完整任务状态交给内存查询；查询级分页、虚拟列表和按条件 SQL 查询是下一阶段优化，不是当前存储层已完成的能力。

## 迁移

运行时只读 SQLite `ledger.sqlite`；旧 `tasks/Txxxx/task.json`、`versions/Vxxxx/version.json`、`events/*.jsonl` 和 `roles/` 都不再被读取。当前项目与 `mygame` 使用同一个一次性脚本：

```bash
node scripts/migrate-to-sqlite.mjs <project-root> --dry-run
node scripts/migrate-to-sqlite.mjs <project-root>
```

迁移会：

1. 如果项目还是 v1 `state.json`，先运行旧 `migrate-storage.mjs` 的 v1→任务目录迁移；schema 2 任务先升级到 schema 3（补 `revision`）。
2. 读取任务元数据、`history.jsonl`、`comments.jsonl`、`versions/*/version.json`、`events/*.jsonl` 写入 SQLite；旧任务/版本/事件 JSON 元数据归档到 `.super-team/archive/json-ledger-<timestamp>/`。
3. 为每个旧岗位生成默认员工：新 UID（`E0001` 起），姓名取旧 `codename`（缺失时生成唯一姓名），`roles` 包含旧岗位，职责/模型/唤醒沿用旧岗位配置；同一员工的记忆、记忆历史、直聊、旧 `inbox.json` 留言（写入 `employee_mail`）、会话索引和记忆整理回执导入 SQLite。
4. 给旧任务补 `reporter_employee_uid`、`assignee_employee_uid`、`createdBy`、`step_assignees`、历史 `employee_uid` / `employee_name` 和 active claim 员工；任务服务端仍然只按岗位步骤流转，默认 `assignee_employee_uid` 来自该步角色默认员工。
5. 把旧 `roles/`、旧 `index/role-sessions.json`、`index/memory-organized.json` 和旧 `config.json` 副本归档，配置重写为 `schemaVersion: 2`（岗位只保留 `name` / `assignable`）；旧数据保留可审计。
6. 不删除 worktree、handoffs、deliveries、任务 `artifacts/`、`versions/Vxxxx/release.md`。旧 `roles/` 中的岗位记忆/直聊/留言已导入 SQLite（留言进入 `employee_mail`）后才归档。

`--dry-run` 只输出计划，不写数据库、不移动文件。`mygame` 的迁移状态见 README 变更记录；员工迁移可用 `scripts/migrate-to-sqlite.mjs` 重复执行，已迁移项目返回 `already_migrated`。旧脚本 `node scripts/migrate-storage.mjs <project-root> [--dry-run]` 仅保留给 v1/v2 JSON 账本的前置转换和测试使用；新项目/新迁移请使用 `migrate-to-sqlite.mjs`。
