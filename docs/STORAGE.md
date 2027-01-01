# 存储结构（SQLite 账本 / task schema v3）

本文描述当前超级团队的持久化结构。任务、任务历史、评论、版本和事件已经迁到 SQLite（WAL）；配置、岗位记忆/直聊、保存视图、交付报告、handoff、worktree 等继续使用文件。旧 JSON 任务目录和版本目录不再被运行时读取。

## 设计目标

- 任务、历史、评论、版本和事件由一个事务型账本承载，写入不再逐任务重写文件。
- 任务状态与历史在同一数据库事务中提交；`revision` 继续做 CAS。
- 大段集成日志、交付报告、handoff、worktree 仍作为文件产物保留，数据库只存元数据和路径。
- 任务列表、历史、评论、版本、事件有独立表和索引；当前运行时在进程内缓存完整任务状态，避免每次操作重复解析账本。
- 审计证据不直接删除；`BOARD.md` 仍是生成物，不是真源。

## 目录布局

```text
.super-team/
  ledger.sqlite                  SQLite 账本（WAL 模式）
  ledger.sqlite-wal              SQLite WAL（运行时）
  ledger.sqlite-shm              SQLite 共享内存（运行时）
  config.json                    项目、岗位、ticket_types、iteration 配置
  office.json                    PM 指挥台绑定和 tick 镜像
  BOARD.md                       由 SQLite 任务生成的只读看板
  task-views.json                已保存的筛选视图
  ticket-fields.json             自定义字段定义
  iteration/state.json           自主迭代运行状态
  roles/<role>/
    memory.md                    岗位长期记忆
    memory-history/              记忆覆盖前的最近 5 个版本
    chat.json                    岗位直聊绑定
    inbox.json                   忙碌时用户留言队列
  handoffs/Txxxx/                每次派发的完整上下文和 prompt
  deliveries/Txxxx.md            最终交付报告
  meetings/<meeting-id>.md       多岗位会议原始发言
  worktrees/Txxxx/               并行任务 git worktree
  tasks/Txxxx/artifacts/         任务产物（集成日志等；任务元数据在 SQLite）
  versions/Vxxxx/release.md      版本发布记录（版本元数据在 SQLite）
  events/                        旧 JSON 事件目录的归档/迁移来源，运行时不再写入
  index/
    role-sessions.json           岗位 -> 历史会话 id 索引
    memory-organized.json        岗位 -> 最近一次记忆整理回执
  archive/                       旧 JSON 账本和迁移备份
```

`task-views.json`、`ticket-fields.json`、`config.json`、`roles/<role>/memory.md` 等文件结构保持不变；迁移 SQLite 不影响这些文件。`BOARD.md` 仍由 `_writeBoard` 生成，方便人和外部工具只读查看。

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
```

- `tasks.data` 保存 `task.json` 的等价 JSON（含 `schemaVersion: 3`，不含 `history`/`results`）。
- `tasks` 的列用于按状态、类型、负责人、报告人、版本、更新时间索引；`task_history`、`task_comments`、`versions`、`events` 都有对应索引。
- `task_history` 一行一个历史条目；`_saveState` 只为变更任务写入元数据并重写该任务的历史行。
- `task_comments` 保存评论 JSON；`ticketGet` / `ticketDetail` 读取同一数据。
- `versions.data` 保存版本 JSON（`schemaVersion: 2`，`ticket_ids` 引用真实工单）；`versions/Vxxxx/release.md` 仍是文件。
- `events` 是审计事件流；`role_chat_bound` 等事件仍会触发 `index/role-sessions.json`、`index/memory-organized.json` 的更新。

## 任务账本

任务 schema 仍为 3；`revision` 必填，正整数。`_saveState` 根据内存快照判断元数据或历史变化，自动递增 revision，然后把变更任务写入 SQLite。保存内容：

- 任务定义：`title / objective / acceptance / context / priority / write_scopes / steps / depends_on / model_overrides / budget / memory_filter / custom_fields`
- 当前流程：`currentIndex / status / active / failures / gate / worktree / integration / integrationFailures / interruptions`
- 交互记录：`feedback / decisions`
- 交付信息：`deliveredAt / deliveryPath / createdAt / updatedAt / createdBy`
- 工单元数据：`type / severity / labels / parent_id / relations / reporter_role / assignee_role / co_assignee_roles / resolution / closed_by / closed_gate / version_id / version_gate`

不保存到 `tasks.data`：

- `history`：在 `task_history` 表；读取时拼回任务对象。
- `results`：读取时由 history 重放得到。
- `integration.output` / `integrationFailures[].output`：在任务 `artifacts/` 文件，任务只记录 `output_path` 和 `output_bytes`。

### 任务修订号与条件更新

- 每个任务从 `revision: 1` 开始；claim、complete、deliver、escalate、resume、worker control、task update 等变更都会递增。
- `superteam_task_update` 必须带 `expected_revision`；任务开始后 `steps` 锁定；`depends_on` 必须存在且无环。
- 修订号不匹配返回 `TASK_STALE_REVISION`，调用方必须重新读取。
- `task_history` 保持只追加语义：读取任务时按 `seq` 还原历史，重放结果。

## 事件日志

事件写入 SQLite `events` 表（`seq` 自增），不再按月写 `events/*.jsonl`。事件仍是审计/排障记录，不是状态重放真源。

- `role_chat_bound` 和记忆整理事件仍会更新 `index/role-sessions.json` / `index/memory-organized.json`。
- `roleMemoryOrganizedSince()` 优先读索引；索引缺失时回退查询事件。
- 旧 JSON 事件目录在迁移时归档；`events` 表按需做归档/清理，当前不自动删除。

## 索引

`index/role-sessions.json` 和 `index/memory-organized.json` 仍是 JSON 文件，用于避免按岗位扫描全量事件/历史。更新时机：

- `bindRoleChat` 写入 `role_chat_bound` 时。
- 自主岗位席位 `roleClaim` 时。
- PM 派发 worker 的 `markWorkerDispatched` 时。
- worker/席位 `complete` 时。

读取只读索引，再补充当前 `chat.json` 绑定；没有索引时从事件和任务历史重建，但不落盘。

## 记忆版本

`memory.md` 仍是岗位长期记忆的唯一真源。`memory(action="replace")` 和直聊 `replace_memory` 覆盖前，会把旧内容写入：

```text
roles/<role>/memory-history/<timestamp>-<random>.md
```

只保留最近 5 个版本。追加（`memory_note` / `remember`）不创建版本。岗位直聊绑定、留言收件箱仍在 `roles/<role>/`；未来一岗多员工会迁到 `employees/<employeeId>/`，见 ITERATION.md §10。

## 保留策略

| 数据 | 策略 |
|---|---|
| SQLite `tasks` / `task_history` | 永久保留，当前没有自动归档 |
| SQLite `task_comments` | 追加保留，当前没有自动归档 |
| SQLite `versions` | 永久保留 |
| SQLite `events` | 追加保留，当前没有自动归档 |
| 集成日志 | 永久保留在任务 `artifacts/` |
| `memory-history/` | 最多 5 个版本 |
| handoffs | 保留用于审计，当前不自动删除 |
| deliveries | 保留最终交付报告 |
| worktrees | 已集成任务在 deliver 成功时自动 `git worktree remove`；分支和 commit 保留 |
| `inbox.json` | 当前保留全部消息，已读不自动裁剪 |

## 锁与一致性

- `TeamStore` 仍用 per-root 的进程内 promise 队列串行化；SQLite 写入使用 `BEGIN IMMEDIATE` 事务。
- SQLite 使用 WAL、`synchronous=NORMAL`、`busy_timeout=5000`，允许读并发和事务写入。
- 进程内状态缓存按 `ledgerDataVersion` 失效：每次任务写入递增版本，缓存命中时不再重新解析全量任务；操作异常时清除缓存，下一次读取重新从 SQLite 加载。
- 目前依赖单个 DSH Host 进程；跨进程同时写同一项目时的缓存失效/外部锁还未实现。`_writeBoard` 仍在每次保存时全量重写，任务量很大时应改为按需/防抖生成。
- 当前 `panelSnapshot` / `ticketList` 仍把完整任务状态交给内存查询；查询级分页、虚拟列表和按条件 SQL 查询是下一阶段优化，不是当前存储层已完成的能力。

## 迁移

运行时只读 SQLite `ledger.sqlite`；旧 `tasks/Txxxx/task.json`、`versions/Vxxxx/version.json` 和 `events/*.jsonl` 不再被读取。旧账本通过一次性脚本导入：

```bash
node scripts/migrate-to-sqlite.mjs <project-root> --dry-run
node scripts/migrate-to-sqlite.mjs <project-root>
```

迁移会：

1. 如果项目还是 v1 `state.json`，先运行旧 `migrate-storage.mjs` 的 v1→任务目录迁移。
2. 如果任务仍是 schema 2，先升级到 schema 3（补 `revision`）。
3. 读取任务元数据、`history.jsonl`、`comments.jsonl`、`versions/*/version.json`、`events/*.jsonl`。
4. 写入 SQLite 的 `tasks` / `task_history` / `task_comments` / `versions` / `events`。
5. 把旧 `task.json`、`history.jsonl`、`comments.jsonl`、`version.json` 移到 `.super-team/archive/json-ledger-<timestamp>/`。
6. 保留任务 `artifacts/`、`versions/Vxxxx/release.md`、交付报告、handoff、worktree、角色记忆和直聊文件。

`--dry-run` 只输出计划，不写数据库、不移动文件。当前演示项目已在 2027-01-01 迁移（14 个任务、45 条历史、5 个版本、121 条事件）；`mygame` 还没有迁移，需要时单独运行同一脚本并先备份。

旧脚本 `node scripts/migrate-storage.mjs <project-root> [--dry-run]` 仅保留给 v1/v2 JSON 账本的前置转换和测试使用；新项目/新迁移请使用 `migrate-to-sqlite.mjs`。
