# 存储结构（v2 文件布局 / task schema v3）

本文描述超级团队从单体 `state.json` 迁移到按任务拆分后的存储设计。旧 v1 账本不再兼容；升级后必须先运行迁移工具，见文末。

## 设计目标

- 任务状态写入只改当前任务，不再重写整个项目账本。
- 每步历史只追加，不因后续步骤或状态更新反复重写。
- 大段集成日志、测试输出离开状态文件，作为任务产物保留。
- 面板、工时、会话归属等读取路径不扫描全量历史或事件日志。
- 审计证据不直接删除；能归档的按月分文件，记忆覆盖前保留版本。
- 文件仍是人可读的 JSON / JSONL / Markdown，便于检查和备份。

## 目录布局

```text
.super-team/
  config.json                    项目与岗位配置（schemaVersion 1）
  office.json                    PM 指挥台绑定和 tick 镜像
  BOARD.md                       从任务文件生成的只读看板
  task-views.json                已保存的任务筛选视图（名称、布局与筛选条件）
  ticket-fields.json             工单自定义字段定义（项目内共享）
  tasks/
    T0001/
      task.json                  任务定义、当前状态、反馈、worktree、交付信息
      history.jsonl              每步尝试的追加式历史
      artifacts/
        integration-success-*.log
        integration-failure-*.log
  events/
    2026-12.jsonl                按 UTC 月份切分的审计事件
  index/
    role-sessions.json           岗位 -> 历史会话 id 索引
    memory-organized.json        岗位 -> 最近一次记忆整理回执
  roles/
    <role>/
      memory.md                  岗位长期记忆
      memory-history/            记忆覆盖前的最近 5 个版本
      chat.json                  岗位直聊绑定
      inbox.json                 忙碌时用户留言队列
  handoffs/Txxxx/                每次派发的完整上下文和 prompt
  deliveries/Txxxx.md            最终交付报告
  meetings/<meeting-id>.md       多岗位会议原始发言
  worktrees/Txxxx/               并行任务 git worktree
  archive/legacy-v1-<timestamp>/ 迁移前的旧 state.json / events.jsonl
```

`task-views.json`（schemaVersion 1）保存主 PM 保存的任务视图：名称、布局（`list` / `board`）以及状态、类型、标签、关键词筛选。`filters.custom_fields` 是可选的自定义字段筛选对象（键为字段键，值为该字段类型下的筛选值）；只在至少一个条件时写入，旧视图没有该键时照常兼容。数组顺序就是下拉顺序，主 PM 可以通过 `moveTaskView` 上移/下移。读取时会跳过无效条目；文件结构损坏或版本未知会返回 `TASK_VIEWS_INVALID`，不会静默重建。全局页只读展示并应用视图，只有主 PM 可以保存（同名覆盖更新）、排序或删除视图。

自定义字段筛选的保存与读取规则：

- 保存视图时按当前 `ticket-fields.json` 严格校验：字段键必须存在，值必须通过该字段的类型校验（`text` 非空字符串、`number` 有限数字、`date` 合法 `YYYY-MM-DD`、`checkbox` 布尔、`select` 在选项内）；`null` 或空字符串的条件会被忽略。错误返回 `INVALID_ARGS`。
- 读取视图时按当前字段定义清理条件：指向已删除字段、类型不再匹配或选项已失效的条件会被忽略，其余条件保留，避免一个过期条件把所有任务都隐藏；读取不会改写磁盘上的视图文件，下一次保存/重排/删除该视图时才会写回归一化结果。
- 读取后，`text` 以不区分大小写的包含匹配筛选；`select` / `date` / `number` 精确相等；`checkbox` 只用 `true` / `false` 匹配（任务未设置该字段时不匹配）。多个字段条件按 AND 组合，与状态/类型/标签/关键词筛选一起生效。
- 旧视图的 `filters` 没有 `custom_fields` 时等价于没有自定义字段条件。

`ticket-fields.json`（schemaVersion 1）保存项目共享的工单自定义字段定义，数组顺序就是面板和工具中的展示顺序：

```json
{
  "schemaVersion": 1,
  "fields": [
    { "key": "customer_tier", "label": "客户层级", "type": "select", "options": ["A", "B"], "description": "" },
    { "key": "due", "label": "截止日期", "type": "date", "options": [], "description": "" }
  ]
}
```

- 字段键 `key` 必须匹配 `^[a-z][a-z0-9_]{0,31}$`，创建后不可修改；`label` 为 1–60 字符，`description` 可为空、最多 200 字符。
- `type` 取 `text` / `number` / `date` / `checkbox` / `select`。`select` 必须有 1–50 个唯一、非空的 `options`；其他类型的 `options` 归一化为空数组。最多 30 个字段。
- 只有主 PM 可以通过 `saveTicketField` / `deleteTicketField` RPC 或 `superteam_ticket_fields` 工具修改定义。更新类型或收窄选项时，会检查所有任务已有值与保存视图中的筛选条件，若会使任一值失效则拒绝（`TICKET_FIELD_INCOMPATIBLE`）；字段仍被任何任务存储或被任何保存视图筛选引用时拒绝删除（`TICKET_FIELD_IN_USE`，错误消息会列出任务和视图 id）。
- 读取是 fail-closed 的：文件结构损坏、版本未知、字段不合法或键重复都会返回 `TICKET_FIELDS_INVALID`，不会静默跳过或重建。
- 任务值保存在各自 `task.json` 的 `custom_fields` 对象中，键必须在定义中存在；缺省或空值不存储。写入时按类型校验：`text` 非空字符串最多 2000 字符（去首尾空白）、`number` 有限数字、`date` 合法的 `YYYY-MM-DD`（年份 ≥ 1900）、`checkbox` 布尔值、`select` 必须在选项内。非法值返回 `TICKET_FIELD_VALUE_INVALID`，未定义键返回 `TICKET_FIELD_UNKNOWN`。
- `superteam_task_update` 对 `custom_fields` 做按键局部更新，`null` 清除该键；`superteam_task_create` 只保留非空值。字段值变化会通过 `_saveState` 让任务 `revision` 递增；界面编辑使用 `updateTicketFields`（`requireWritable` + 任务 revision CAS，仅待开始/待你决定的普通任务可写），版本任务保持原锁定规则。

## Profile 级共享视图库

保存视图的跨项目共享存放在 DSH profile 目录下的 `superteam-shared-views.json`（环境变量 `DSH_PROFILE_DIR` 存在时用该目录，否则为 `~/.dsh`），不写进任何项目的 `.super-team/`：

```json
{
  "schemaVersion": 1,
  "views": [
    {
      "id": "S0001",
      "name": "普通客户待跟进",
      "layout": "list",
      "filters": { "status": "all", "type": "all", "label": "all", "query": "", "custom_fields": { "customer_tier": "普通客户" } },
      "origin_root": "C:\\path\\to\\project",
      "origin_project": "项目名",
      "created_at": "...",
      "updated_at": "..."
    }
  ]
}
```

- `id` 形如 `S0001`，按库内递增分配；`filters` 与本地保存视图一致（可选 `custom_fields`）。最多 100 个共享视图，超过返回 `SHARED_VIEW_LIMIT`。
- 只有主 PM 可以通过 `shareTaskView` 发布当前项目选中的本地视图，并通过 `removeSharedTaskView` 移除自己项目发布的共享视图；两个 RPC 都要求 `requireWritable` 且 Store 校验主 PM 身份。发布后本地视图再修改不会自动同步，需重新发布同名共享视图；同名且同一发起项目会更新原记录并推进 `updated_at`，其他项目使用同名会被拒绝（`SHARED_VIEW_NAME_TAKEN`）。
- 发起项目由 `origin_root`（解析后的项目根路径）标识；`removeSharedTaskView` 只允许 `origin_root` 匹配的当前项目执行，否则返回 `SHARED_VIEW_FORBIDDEN`。共享库的公开返回不暴露 `origin_root`，而是给出 `origin_project` 与 `can_remove`。
- 读取共享视图时由目标项目按自己的 `ticket-fields.json` 清理 `custom_fields`：未知字段、选项失效或值不合法的条件被忽略，其余筛选保留；不会因跨项目字段差异导致视图失败或隐藏全部任务。
- 共享库用进程内 per-file 锁和临时文件 + rename 原子写入；初始列表不存在时视为空。文件非法 JSON、版本未知、条目结构错误或重复 id 会返回 `SHARED_VIEWS_INVALID`，不会静默重建。
- `getPanel` 与 `getTeam` 通过 `panelSnapshot({ include_shared_views: true })` 附带 `shared_task_views`；普通 Store 读取默认不访问共享库，避免测试或单项目读取依赖 profile 文件。

## 任务账本

### `task.json`

每个任务一个文件，`schemaVersion` 为 3。`revision` 必填（正整数），每次任务元数据或 history 变化由 `_saveState` 自动递增。保存：

- 任务定义：`title / objective / acceptance / context / priority / write_scopes / steps / depends_on / model_overrides / budget / memory_filter / custom_fields`
- 当前流程：`currentIndex / status / active / failures / gate / worktree / integration / integrationFailures / interruptions`
- 交互记录：`feedback / decisions`
- 交付信息：`deliveredAt / deliveryPath / createdAt / updatedAt / createdBy`

### 任务修订号与条件更新

- 每个任务从 `revision: 1` 开始；claim、complete、deliver、escalate、resume、worker control、task update 等任务变更都会让 `revision` 递增。
- `superteam_task_update` 必须带 `expected_revision`，用于修改 pending / needs_human 任务的标题、目标、验收、上下文、优先级、写范围、依赖、模型覆盖、预算和记忆过滤词。
- 任务一旦开始（有 history、currentIndex 非 0 或非 pending），`steps` 锁定；`depends_on` 必须引用现有任务、不能自引用，并保持无环。
- PM 的任务变更工具（claim / complete / deliver / escalate / resume / worker_control 的 heartbeat/stop/retry）要求 `expected_revision`；worker 的 `superteam_role_work(action="complete")` 要求 claim 返回的 revision。
- 修订号不匹配返回 `TASK_STALE_REVISION`，调用方必须重新读取任务再重试，不能重放旧操作。

不保存：

- `history`：在 `history.jsonl`。
- `results`：读取时由 history 重放得到，是当前有效步骤结果的派生视图。
- `integration.output` 和 `integrationFailures[].output`：在 `artifacts/`，任务只记录 `output_path` 和 `output_bytes`。

### `history.jsonl`

一行一个历史条目。新条目只会追加，不修改旧行；`_saveState` 会比较上次快照，只追加新增后缀。历史条目新增了两个审计字段：

- `rework_target`：`changes` 或集成失败后打回的步骤索引。
- `integration_failed`：该条 `done` 触发了自动集成失败。

`results` 由 history 重放：

1. `outcome=done` 写入该步骤结果。
2. `outcome=changes` 从 `rework_target` 开始清除结果。
3. `integration_failed` 从 `rework_target` 开始清除结果。
4. PM 交付条目 `index=null` 不参与步骤结果。

因此不需要在 `task.json` 里保存一份重复的 `results`。迁移时会用旧 `results` 校验重放结果；不一致就拒绝迁移。

### 集成产物

- 成功：`artifacts/integration-success-<time>.log`
- 失败：`artifacts/integration-failure-<time>-<n>.log`

任务文件只保留路径和字节数。PM 或审计需要详情时直接读取路径对应的日志文件。

## 事件日志

`events/YYYY-MM.jsonl` 按月追加。它仍然是审计与排障记录，**不是状态重放真源**。

- `role_chat_bound` 和记忆整理事件仍写入事件流，但业务查询不再依赖扫描事件：
  - 岗位会话归属写 `index/role-sessions.json`。
  - 最近一次记忆整理写 `index/memory-organized.json`。
- 索引缺失时可以在内存中重建；正常读取路径不写索引。
- 月份切换时自动创建新文件，避免单文件无限增长。
- 迁移时旧 `events.jsonl` 按 `at` 的月份拆分；无法解析的行保留在 `events/legacy-invalid.jsonl`。

## 索引

### `index/role-sessions.json`

```json
{
  "schemaVersion": 1,
  "roles": {
    "developer": ["chat-session", "worker-session", "seat-session"]
  },
  "updatedAt": "..."
}
```

更新时机：

- `bindRoleChat` 写入 `role_chat_bound` 时。
- 自主岗位席位 `roleClaim` 时。
- PM 派发 worker 的 `markWorkerDispatched` 时。
- worker/席位 `complete` 时。

读取 `roleSessionIndex()` 只读索引，再补充当前 `chat.json` 绑定；没有索引时从事件和任务历史重建，但不落盘。

### `index/memory-organized.json`

```json
{
  "schemaVersion": 1,
  "roles": {
    "developer": { "at": "2026-12-31T10:00:00.000Z", "chars": 1234 }
  },
  "updatedAt": "..."
}
```

`roleMemoryOrganizedSince()` 先查索引，不再每次扫描全部事件。只有索引文件缺失时才回退扫描事件目录。

## 记忆版本

`memory.md` 仍是长期记忆的唯一真源。`memory(action="replace")` 和直聊 `replace_memory` 覆盖前，会把旧内容写入：

```text
roles/<role>/memory-history/<timestamp>-<random>.md
```

只保留最近 5 个版本（`MEMORY_HISTORY_LIMIT`）。追加（`memory_note` / `remember`）不创建版本。

## 保留策略

| 数据 | 策略 |
|---|---|
| 任务 `task.json` | 永久保留，当前状态 |
| `history.jsonl` | 追加保留，当前没有自动归档 |
| 集成日志 | 永久保留在任务 artifacts |
| `events/*.jsonl` | 按月分文件，当前不自动删除 |
| `memory-history/` | 最多 5 个版本 |
| handoffs | 保留用于审计，当前不自动删除 |
| deliveries | 保留最终交付报告 |
| worktrees | 已集成任务在 **deliver 成功时** 自动 `git worktree remove`；分支和 commit 保留。失败只记录 `worktree.cleanupError`，不回滚交付 |
| 已交付旧 worktree | 迁移工具不会自动删除；需要时用 `git worktree remove` 手工清理 |
| `inbox.json` | 当前保留全部消息，已读不自动裁剪 |

## 锁与一致性

- `TeamStore` 仍用 per-root 的进程内 promise 队列串行化。
- `task.json`、索引、`office.json`、`BOARD.md` 使用临时文件 + rename。
- `history.jsonl` 和事件文件使用追加写入；任务历史在快照对比后只追加新后缀。
- 一个任务的状态与历史是两个文件，仍不是跨文件事务。`_saveState` 先写任务元数据，再追加历史，最后渲染看板；崩溃时可能出现任务已保存、历史尚未追加的短暂不一致。
- 没有跨进程文件锁，当前依赖单个 DSH Host 实例。

## 迁移

升级后旧 `.super-team/state.json` 会被识别为 legacy v1，所有读写都会报 `STORAGE_MIGRATION_REQUIRED`，不会静默兼容。

```bash
node scripts/migrate-storage.mjs <project-root> --dry-run
node scripts/migrate-storage.mjs <project-root>
```

迁移会：

1. 读取并校验 v1 `state.json`。
2. 把集成输出写入任务 `artifacts/`，任务只保留路径。
3. 给 history 补 `rework_target` / `integration_failed`，用旧 `results` 校验重放结果。
4. 写 `tasks/<id>/task.json`、`history.jsonl`。
5. 把旧事件按月份拆分。
6. 建立 `role-sessions.json` 和 `memory-organized.json`。
7. 把旧 `state.json` / `events.jsonl` 移入 `archive/legacy-v1-<timestamp>/`。
8. 重新生成 `BOARD.md`。

如果项目已经是 v2 文件布局但没有任务修订号，同一脚本会自动改为升级任务文件：把 `task.json` 从 `schemaVersion: 2` 升到 3，写入 `revision: 1`，并把旧任务目录备份到 `archive/tasks-v2-<timestamp>/`。

`--dry-run` 只输出计划，不写任何文件。迁移不会删除 worktrees、handoffs、deliveries 或角色记忆。

## 为什么不是现在换 SQLite

当前问题主要是单体重写、重复文本和无界增长，不是查询能力。按任务拆分 + 追加历史 + 索引已经解决主要写入和读取成本，同时保留 Markdown/JSONL 的可读和可备份性。只有任务到数百个、需要跨进程并发写或复杂查询时，才值得把任务/历史/事件迁到 SQLite；`memory.md`、handoffs、deliveries 仍应作为文件产物保留。
