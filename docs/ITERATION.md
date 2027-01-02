# 统一工单、版本计划与自主迭代

> 适用范围：当前工作树（2027-01-01 统一工单重构之后）。
> 代码真源：`src/iteration.mjs`、`src/team-store.mjs`、`src/ticket-types.mjs`、`src/team-templates.mjs`、`src/tick.mjs`、`preset.js`、`worker.js`、`index.js`。本稿只描述现行模型，规则与代码冲突时以代码为准。

## 1. 核心原则与对象
### 1.1 三条硬约束
1. **统一工单是唯一执行真源。** 需求、缺陷、任务、调研、杂项、史诗以及项目自定义类型，全部是同一种工单（`task` 记录，`T0001` 形式）。类型、流程、负责人、依赖、评论、证据、交付、关闭都只存在这一份记录里。代码和工具保留 `task` / `task_id` 命名，语义就是工单。
2. **版本只是交付聚合层。** 版本元数据只保存计划元数据、保序的 `ticket_ids` 引用、激活时冻结的策略快照、发版审批和生命周期；工单状态与版本进度全部从工单现场实时派生。没有独立的版本项，也没有第二份任务账本。版本是唯一可执行范围：未挂版本的工单只留在需求池（`iteration.backlog` 计数），不能 claim / 派发 / 唤醒员工；要开工必须先挂进 planned 版本并激活。
3. **版本激活不物化任务。** `activate` 不创建、不复制任何工单；Host 在版本生命周期中唯一自动创建的 `task` 是发版门禁（`version_gate: true`）。用户明确授权、单主 PM、单值班、paused、预算、看门狗和人工审批约束继续有效；插件内的 `released` 只表示版本验收通过并留下记录，不等于 push / deploy / 对外发布。

### 1.2 版本闭环
```text
工单（type、reporter_role、assignee_role、steps 都在工单上）
   ▲  version.ticket_ids（保序引用）
   │
版本 planned ──activate──▶ active ──全部引用工单 delivered（对账）──▶ verifying
                                                                  │ Host 自动建唯一 gate
                                                                  ▼
                                                          gate delivered ──▶ release_ready
                                                                                │ 审批、窗口
                                                                                ▼
                                                                            released
planned / active / verifying / release_ready ──cancel──▶ cancelled
```

### 1.3 存储布局
```text
.super-team/
  config.json                          roles、settings、ticket_types、iteration 策略
  iteration/state.json                 自主授权与运行状态（schemaVersion 1）
  versions/V0001/release.md            发版记录
  ledger.sqlite                        SQLite：tasks / task_history / task_comments / versions / events / employees / employee_roles / employee_memory / employee_chats / employee_mail / employee_documents / employee_document_folders / employee_document_shares
  tasks/T0001/artifacts/               任务产物（集成日志等）
```
SQLite 中 `versions` 表按内部 ID 递增形成队列，没有单独的 queue 文件，也不新增第二个任务库。工单 ID 为 `T` 加数字，版本 ID 为 `V` 加四位以上数字。`release.md` 仍是文件，版本元数据在 SQLite `versions.data`。

## 2. 统一工单
### 2.1 字段
工单存于 SQLite `tasks` 表（`data` 为 task `schemaVersion: 3` JSON；历史在 `task_history`，评论在 `task_comments`）。核心字段：

| 字段 | 说明 |
|---|---|
| `id` / `revision` | `T0001` 形式；写操作带 `expected_revision` 做 CAS，过期返回 `TASK_STALE_REVISION`。 |
| `title` / `objective` / `acceptance` / `context` | 标题、目标、验收标准、补充上下文；标题 ≤300、objective/acceptance ≤12000 字符。 |
| `type` / `status` / `priority` | `type` 是 `ticket_types` 注册表 key，缺省 `task`；`status` 为 `pending` / `active` / `ready_delivery` / `delivering` / `needs_human` / `delivered` / `cancelled`；`priority` 为 `high` / `normal` / `low`，缺省 `normal`。 |
| `reporter_role` / `reporter_employee_uid` | 提交岗位与提交员工；提交岗位缺省 `pm`、创建后不变。PM 用 `superteam_task_create` 时默认提交员工是主 PM；显式传 `reporter_role` 时会选择持有该岗位的员工。员工在直聊里提交工单时固定为本人 UID。 |
| `assignee_role` / `assignee_employee_uid` / `step_assignees` / `co_assignee_roles` | 流程岗位 `assignee_role` 随当前步骤流转；`assignee_employee_uid` 是当前负责的员工，未指定时由同岗位任意启用员工领取。`step_assignees` 是与 `steps` 对齐的员工 UID / null 数组，指定某步后仅该员工可领取。`co_assignee_roles` 保留为额外共同关注岗位列表（最多 8 个，不改变当前步骤领取资格）；读接口另返回合并后的 `assignee_roles`。 |
| `steps` / `currentIndex` | 有序可执行岗位；只有全新 pending 工单可改 steps。 |
| `severity` / `labels` / `parent_id` / `relations` / `custom_fields` | 严重级别、标签、父/史诗、非执行关系（`relates_to` / `duplicates`）、自定义字段值。 |
| `depends_on` | 执行依赖，引用任意已存在工单；必须无环，且只认 `delivered`（见 §2.4）。 |
| `version_id` / `version_gate` / `resolution` / `closed_by` | `version_id` 是单值版本引用（null 或 `Vxxxx`）；`version_gate: true` 是 Host 自动生成的发版门禁工单；`resolution` / `closed_by` 记录交付或关闭原因。 |
| `write_scopes` / `budget` / `model_overrides` / `memory_filter` | 并行写锁范围、软预算、模型覆盖、记忆过滤，沿用任务执行规则；另有 `createdAt` / `updatedAt` / `deliveredAt` 等时间与交付字段。 |

### 2.2 工单类型注册表
类型保存在 `config.ticket_types`，每项为 `{ key, label, description, color, steps }`。`key` 匹配 `^[a-z][a-z0-9_-]{0,31}$`；`label` 1–60 字符；`description` 0–500 字符；`color` 是主题色名（`neutral` / `accent` / `success` / `warn` / `error` / `idle` / `teal` / `violet`，缺省自定义类型为 `teal`，内置类型各有默认色：需求 success、缺陷 error、任务 accent、调研 violet、杂项 idle、史诗 warn）；`steps` 为 1–16 个可执行岗位、自动去重。项目最多 24 个类型，至少 1 个。颜色只保存主题名，不保存具体色值，由客户端映射到当前主题 token；类型标签中 accent 映射蓝色 business token、violet 映射紫色 done token、teal 由绿+蓝混合，避免把黑白 accent 当成蓝色。
内置类型为 `feature`（需求）、`bug`（缺陷）、`task`（任务）、`research`（调研）、`chore`（杂项）、`epic`（史诗）。缺省流程规则：
- 非 `bug` 类型：使用团队默认流程 `config.settings.defaultSteps` 中仍可执行的岗位；若一个都不剩，取团队中可执行岗位。工单流程在创建时写入工单，之后不再随类型/团队默认变化。
- `bug`：默认 `developer → tester → auditor` / `reviewer`。只有 `developer` 与 `tester` 都是可执行岗位时才用这套特殊流程，并依次追加可执行的 `auditor`、`reviewer`；否则回退团队默认流程。
- 创建工单时的优先级：**显式非空 `steps` > 所选中类型的默认 `steps` > `config.settings.defaultSteps`**。
`superteam_ticket_types` 的 `list` 读取注册表，`save` 按 key 新建或覆盖（key 不可改名，`color` 可选并校验为上述主题色名），`delete` 删除。删除有两种硬拒绝：仍有任何工单（含已交付/已关闭）使用该类型报 `TICKET_TYPE_IN_USE`；只剩一个类型报 `TICKET_TYPE_LAST`。内置与自定义类型走同一套规则，没有额外的内置删除保护；类型数量超过 24 报 `TICKET_TYPE_LIMIT`。保存时角色/步骤/颜色非法报 `INVALID_ARGS`，模板/配置归一化路径报 `TICKET_TYPE_INVALID`（模板另有 `TEMPLATE_INVALID`）。
**角色变化与修复。** `repairTicketTypesForRoles` 会从所有类型的 `steps` 中剔除非可执行岗位；剔除后为空则回退团队默认流程，整个注册表无有效类型则重建内置默认注册表。角色删除/禁用仍受保护：未被交付/取消的任务 steps 引用了该角色，或 active/verifying/release_ready 版本的 `gate_steps` / `review_roles` 引用了该角色时，报 `ROLE_IN_USE` 并拒绝。
**模板携带 `ticket_types`。** 团队模板定义包含 `ticket_types`；模板未显式给出时按该模板的角色与 `default_steps` 生成默认注册表。套用模板时：项目没有任何工单为 `replace` 模式，类型完全采用模板注册表；已有工单为 `merge` 模式，模板同名类型覆盖项目类型，模板没有的项目自定义类型保留。结果返回 `ticket_types_added` / `ticket_types_updated` / `ticket_types_removed` / `ticket_types_kept`。从当前团队保存的自定义模板快照也携带 `ticket_types`。

**自定义字段配色。** 自定义字段定义在 `.super-team/ticket-fields.json`，`select` 字段可选 `option_colors`（选项名 → 主题色名，取值同类型颜色）；未知选项键忽略，非法色名报 `TICKET_FIELDS_INVALID` / `INVALID_ARGS`。颜色不参与值校验或筛选匹配，只影响字段选项在工单行、展开摘要和详情弹窗中的展示；选项被收窄或删除时，对应颜色条目自动丢弃。

### 2.3 `reporter_role`、`assignee_role`、共同负责人与流程
- `superteam_task_create`（PM）：`type` 缺省 `task`；`reporter_role` 缺省 `pm`、必须是团队中存在的岗位（允许 pm 这种不可执行岗位），`reporter_employee_uid` 缺省为主 PM 员工，显式提交岗位时选择持有该岗位的启用员工；不接受 `assignee_role` 入参，初始 `assignee_role` 始终是 `steps[0]`。可选 `assignee_roles` 是额外共同关注岗位列表，必须是当前团队的可执行岗位、去重、最多 8 位（传入主负责人会被忽略）；落盘为 `co_assignee_roles`。`step_assignees` 是与 `steps` 对齐的启用员工 UID 或 null 数组，指定后仅该员工可领取该步；领取员工解析顺序为显式 `employee_uid` → `step_assignees` → 同岗位第一个未开启自主唤醒的启用员工。`superteam_task_update`：可改 `reporter_role`、`reporter_employee_uid`、`assignee_employee_uid`、`step_assignees`、`type` 等元数据和 `assignee_roles`（整表替换共同关注岗位），但不接受 `assignee_role`；只有 `pending` / `needs_human` 工单可编辑；仅全新工单（pending、无历史、`currentIndex=0`）能改 `steps`，且首步变化时 `assignee_role` 更新为新 `steps[0]`；改 `type` 不会自动重写已有 steps。共同关注岗位不会改变当前流程步骤的领取资格。
- `superteam_ticket`：不负责设置角色；`list` 支持按 `assignee_role`（主负责人或任一共同负责人都匹配）/ `reporter_role` 过滤，`get` / `comments` 只读，`close` / `reopen` 走工单关闭规则，`comment` 追加持久评论；元数据的写入入口是 `superteam_task_create` / `superteam_task_update`。
- 流转：工单领取并开始某步骤时，`assignee_role` 置为该步骤岗位，`assignee_employee_uid` 置为具体领取员工；历史条目同时记录 `employee_uid` / `employee_name` 与 `role`。`outcome="done"` 后进入下一步；`pending` / `needs_human` 下 `assignee_employee_uid` 取该步的 `step_assignees` 或为空（未指定时任意同岗位员工可领取）。全部步骤完成进入 `ready_delivery`，PM 交付时由主 PM 员工负责。`co_assignee_roles` 不随步骤流转变化；接口返回的 `assignee_roles` 每次按“主负责人 + 共同负责人”去重合并。面板的负责人/共同负责人标签显示为「岗位 · 当前任职员工」，同一岗位有多名员工时用 ` / ` 分隔；没有任职员工时只显示岗位名。
- 员工视角：`superteam_employee_chat read` 的 `activity.assigned_tickets` 是当前可领取、被指派或共同关注岗位匹配该员工的非门禁工单；`activity.reported_tickets` 是提交员工等于该员工、且该员工不在负责人/可领取范围内的非门禁工单。两者最多各 50 条，按更新时间倒序，包含已交付/已关闭工单，均排除 `version_gate=true`。

### 2.4 工单状态、关闭与依赖
- `superteam_ticket close` 只接受 `duplicate` / `wontfix` / `obsolete` / `cancelled` 四种 resolution；只能关闭 `pending` 或不是等待交付的 `needs_human` 工单。已交付（`TASK_ALREADY_DELIVERED`）、已取消（`TICKET_ALREADY_CLOSED`）、`active` / `delivering`（`TASK_BUSY`）、`ready_delivery` 或被 `needs_human` 且 `resumeStatus=ready_delivery` 的工单不可关闭（`TASK_NOT_CLOSABLE`）。关闭把状态置为 `cancelled`，记录 `resolution`、`closed_by='ticket'` 和取消时间。`reopen` 只重开由工单关闭（`closed_by='ticket'`）的 `cancelled` 普通工单，门禁工单或由版本取消的工单报 `TASK_NOT_REOPENABLE`；有旧门禁问题的恢复为 `needs_human`，否则回到 `pending`，失败计数清零，负责人回到当前步骤岗位。
- 依赖 `depends_on` 可引用任意已存在工单（不存在/自引用/成环会被拒），不再区分是否属于版本；执行依赖只看前置工单是否为 `delivered`。被以 `duplicate` / `wontfix` / `obsolete` / `cancelled` 关闭的工单不算交付，不会自动放行依赖；需要显式调整依赖或让前置工单真正交付。`parent_id` 与 `relations` 只表达层级和信息关联，不阻塞执行。版本取消不会把普通工单置为 `cancelled`（只有门禁会被版本取消）；工单 `cancelled` 是终态，不能再被领取、完成或交付。

## 3. 版本（`schemaVersion: 2`）
### 3.1 版本文件
```jsonc
{
  "schemaVersion": 2, "id": "V0001", "revision": 3,
  "label": "v0.5", "title": "自主迭代闭环", "objective": "…", "release_criteria": "…",
  "origin": "user", "status": "active", "target_at": "2027-01-07T00:00:00.000Z",
  "ticket_ids": ["T0001", "T0002"],
  "policy": {
    "min_interval_days": 7, "release_approval": "auto",
    "gate_steps": ["developer", "tester", "auditor"], "review_roles": ["tester", "auditor"],
    "max_items_per_version": 3, "watchdog": { "stall_minutes": 120, "version_timeout_minutes": 1440 }
  },
  "release_approval": { "state": "not_required" },
  "created_at": "…", "updated_at": "…", "activated_at": null, "gate_requested_at": null,
  "released_at": null, "cancelled_at": null,
  "release": null                          // 发版后：{ path, gate_task_id, summary }
}
```
约束：
- `ticket_ids` 中 ID 必须匹配 `^T\d+$`、不重复、对应工单存在；顺序即列表顺序。数量上限优先级为：版本字段 `max_items_per_version`（create/update_plan 可传，1–50）→ 项目设置 `settings.maxItemsPerVersion`（1–50，null 表示不覆盖）→ `config.iteration.scope.max_items_per_version`。活跃版本可通过 `update_plan` 升高上限并继续加票；降低到当前票数以下报 `VERSION_TOO_LARGE`。超限统一报 `VERSION_TOO_LARGE`；`activate` 要求非空，已激活版本 `update_plan` 也不能清空全部工单（否则 `VERSION_EMPTY`，要终止请 `cancel`）。
- SQLite `versions` 行不保存进度。`progress`、`tickets`、`link`、`next_action` 都在 `versionGet` / `versionList` 读取时派生。
- `policy` 不是创建时快照，而是 `activate` 时从当前 `config.iteration` 复制的快照；`configure` 或改策略只影响之后激活的版本（包括队列中尚未激活的 planned 版本），已经 active/verifying/release_ready 的版本保留自己的快照。
- `release_approval` 激活时初始化：`release_approval="auto"` → `{ state: "not_required" }`；`human` → `{ state: "not_requested", asked_at: null, approved_at: null }`。第一次 `release` 进入 `pending`（写 `asked_at`），用户批准后进入 `approved`（写 `approved_at`）。
- `update_plan` / `activate` / `release` / `approve_release` / `cancel` / `cleanup` 都要 `expected_revision`；不匹配报 `VERSION_STALE_REVISION`。版本 ID 单调递增、不复用（`VERSION_ID_RE = /^V\d{4,}$/`），包括清理后的历史编号。

### 3.2 版本状态机
| 状态 | 含义 / 进入条件 |
|---|---|
| `planned` | 队列中的计划，可编辑（`create` / `update_plan`）。 |
| `active` | 已激活，策略快照生效；计划仍可在发版前用 `update_plan` 编辑，引用工单开始按普通工单规则执行（`activate`）。 |
| `verifying` | 全部引用工单已 `delivered`，Host 按当前计划自动创建唯一发版门禁工单；对账自动进入。计划仍可在发版前用 `update_plan` 编辑，改动会作废旧门禁并按新计划重新对账。 |
| `release_ready` | 门禁工单已交付，等待发版窗口或人工审批（对账自动进入）。计划仍可在发版前编辑；改动范围或计划内容会作废旧门禁和已记录审批并重新对账。 |
| `released` | 已写发版记录并标记发版（`release`），终态。 |
| `cancelled` | 已取消（`cancel`），终态；未发布过的版本均可取消，`released` 不可取消。 |

- `planned → active`：仅 `activate`；同一时刻只能有一个当前版本（`active` / `verifying` / `release_ready`），否则 `VERSION_ACTIVE_EXISTS`；对账发现多个当前版本会暂停自主并报 `VERSION_INVARIANT`。
- `active → verifying`：对账发现 `all_tickets_delivered` 且没有门禁工单时创建唯一门禁并切到 `verifying`；已有门禁但全部工单交付时同样进入 `verifying`。`verifying → release_ready`：门禁工单 `delivered` 后由对账置位；`release_ready` 若门禁未交付，对账会回退到 `verifying`（全部工单已交付）或 `active`（仍有未交付工单）。
- 引用工单缺失或 `ticket_ids` 为空时，对当前版本对账抛 `VERSION_TICKET_MISSING`，Host 自动 pause（`repair_required`）而不是空转。
- `release_ready → released`：仅 `release`，且重新校验全部引用工单和门禁均已交付、人工审批（如需要）通过、发版窗口已打开。
- `planned` / `active` / `verifying` / `release_ready` → `cancelled`：`cancel`。取消当前版本（`active` / `verifying` / `release_ready`）且自主处于 `active` 时，Host 自动把自主置为 `paused`，`pause_reason="version_cancelled"`；取消 planned 不暂停自主。
- `update_plan` 可用于 `planned` / `active` / `verifying` / `release_ready`，`released` / `cancelled` 是终态，修改报 `VERSION_PLAN_LOCKED`。修改 `title`、`label`、`objective`、`release_criteria` 或 `ticket_ids` 视为计划变更：若已有发版门禁，未交付的门禁被取消，所有旧门禁（含已交付的）都会解绑（`version_id=null`，保留工单历史），版本回到 `active`；随后对账按新计划重新创建门禁。只修改 `target_at` 不重置门禁。策略快照（门禁岗位、审批方式、发版窗口等）不通过 `update_plan` 变更；需调整项目策略时影响后续激活的版本。
- 引用工单只有在所属版本为 `active` / `verifying` 时才可被领取（`VERSION_NOT_ACTIVE`）；门禁工单还要求全部引用工单已交付（`VERSION_GATE_NOT_READY`）。`paused` 时版本关联的 `pending` 工单不可领取（`ITERATION_PAUSED`），已 `active` / `delivering` 的继续完成；未挂版本的普通工单不进入可执行候选：留在需求池，`claim` / `employeeClaim` 报 `TICKET_NOT_VERSIONED`，先挂入 planned 版本并激活才能开工。

### 3.3 激活（activate）不物化
1. 要求主 PM；先对账；版本必须存在、为 `planned`、`expected_revision` 匹配。自主 `paused` → `ITERATION_PAUSED`；已有当前版本 → `VERSION_ACTIVE_EXISTS`；自主 `active` 且本次授权已激活版本数达到 `max_versions` → `AUTONOMY_BUDGET_EXHAUSTED`。`off` 下的手动激活不计数，`active` 下手动激活同样受预算限制。
2. 校验当前策略对角色有效（`validateIterationPolicyForRoles`，`auto` 必须满足独立评审条件）；`ticket_ids` 非空（`VERSION_EMPTY`）；每个引用工单可挂接（见 §3.7），否则 `VERSION_TICKET_INVALID` / `VERSION_TICKET_NOT_FOUND` / `TICKET_ALREADY_VERSIONED`。这一步的结构性失败在自主 `active` 时会暂停自主（`repair_required`）并写 `notify_pending`，再抛错。
3. 把 `task.version_id` 指向该版本（只为已有工单建立/校正引用，不创建工单、不改工单内容与状态）；写版本：`status="active"`、`policy=<当前策略快照>`、按策略初始化 `release_approval`、写 `activated_at`、`revision+1`，追加 `version_activated` 事件。
4. 激活后再次对账：若引用工单本来就全部已交付，会立即建门禁并进入 `verifying`。激活前版本处于 `planned` 时引用工单已带 `version_id`，因此 `claim` 会被 `VERSION_NOT_ACTIVE` 拒绝（已开始的工单不受影响）。激活不修改工单的步骤、优先级、验收、负责人；激活后仍可用 `update_plan` 改范围或计划，不必取消重建，改动会按 §3.2 重置发版门禁。

### 3.4 发版门禁（Host 自动创建）
- 门禁由 `_reconcileIterationUnsafe` 在 `all_tickets_delivered` 且当前版本还没有 `version_gate=true` 的工单时创建，每个版本唯一；可由 `superteam_deliver` 触发的对账、主 PM `superteam_status`、版本写操作或 Host 15 秒扫描产生。
- 门禁字段：`version_id=<版本>`、`version_gate=true`、`repo_id=<release 仓库>`（`config.release_repo_id`，缺省或失效时用 `main`，否则第一个启用仓库；门禁在该仓库的 worktree 中执行）、`reporter_role="pm"`、`reporter_employee_uid=<主 PM 员工 UID>`、`assignee_role=steps[0]`、`assignee_employee_uid=null`、`priority="high"`、`status="pending"`、`steps=版本 policy.gate_steps`（缺失时用当前 `config.iteration.release.gate_steps`）、`acceptance=release_criteria`、`write_scopes=[]`、`depends_on=[]`、`type="task"`（注册表有 `task` 时）或注册表第一个类型；`createdBy` 同样记主 PM 员工 UID，标题形如 `发版验收 · <label 或 id> <title>`。
- 门禁工单不进入 `ticket_ids`，不计入 `tickets_total` / `tickets_delivered` 等引用工单计数，但它是版本发版的必要条件。门禁步骤仍走普通 claim / complete / deliver，测试/审计必须给真实证据，`changes` / `retry` 规则照常。门禁工单通过工单关闭/重开入口会被拒绝（见 §3.7）。
- 门禁创建要求所有引用工单已交付且 `gate_steps` 全部可执行，否则 `VERSION_GATE_NOT_READY` / `VERSION_GATE_INVALID`；对账失败会进入 `repair_required` 暂停，不能假装发版。门禁工单 `delivered` 后，下一次对账把版本置为 `release_ready`；若自主 active，`next_action` 变为 `request_approval` / `wait_approval` / `wait_window` / `release` 之一。

### 3.5 发版、人工审批与窗口
- 仅从 `release_ready` 发版；`released` 再调报 `VERSION_ALREADY_RELEASED`，其他状态报 `VERSION_NOT_RELEASE_READY`。重新校验 `all_tickets_delivered` 且 `gate_delivered`；不满足报 `RELEASE_GATE_REQUIRED`，若自主 active 则同时暂停（`repair_required`）。
- 冻结策略为 `release_approval="human"` 时：`not_requested` 的第一次 `release` 把状态改为 `pending`、写 `asked_at`、`revision+1`，返回 `approval_required: true` 和一次性提问文本（不写 release.md，`next_action=wait_approval`）；`pending` 返回 `approval_pending: true` 不重复提问；`approved` 继续；其他非 approved 状态报 `RELEASE_APPROVAL_REQUIRED`。
- 发版窗口 `earliestReleaseAt` = 项目中其他 `released` 版本最晚 `released_at` + 版本策略的 `min_interval_days`；没有已发版版本时窗口立即打开。未到窗口返回 `wait_window: true` 和 `release_window_open_at`，不会写记录；`cancelled` 版本不参与计算。`target_at` 仅展示。
- 窗口通过后 `report` 必填（≤30000 字符）；写 `versions/<id>/release.md`（标题、`Released at`、`Gate task`、`Repo <id>: <sha>`、`Goal`（项目目标或版本 `objective`）、`Release criteria`、`Release window` 与 report 正文）。版本 `release.repos` 与 release 返回的 `repos` 记录本版本涉及工单所属仓库（含门禁仓库）各自主分支当时的 HEAD SHA；任一仓库不可读时以 `RELEASE_REPO_UNAVAILABLE` 拒绝发版。版本写 `status="released"`、`released_at`、`release={ path, gate_task_id, summary }`、`revision+1`，追加 `version_released` 事件。发版返回的 `note` 明确：插件级 `released` 不是 push/deploy；外部动作仍需用户明确批准。
`approve_release`（`versionApproveRelease`）只允许主 PM 对 `release_ready`、冻结策略为 `human` 且 `release_approval.state="pending"` 的版本记录批准，写 `approved_at` 和 `revision+1`；状态不对报 `VERSION_NOT_RELEASE_READY` 或 `RELEASE_APPROVAL_PENDING`。它不自动发版，之后仍需 `release`，且必须建立在用户明确同意上，**tick 不得调用**。`paused` 下不禁止用户对话中的手动 `release` / `approve_release` / `cancel`，但不会自动恢复自主；Host 无法从语言上验证意图，靠工具说明和 tick 的 `next_action` 约束。

### 3.6 取消（cancel）
- 对 `released` 报 `VERSION_ALREADY_RELEASED`；已 `cancelled` 返回 `cancelled: true, changed: false`；`reason` 缺省 `"cancelled by PM"`（≤1000 字符）。唯一阻止取消的工作状态是**门禁工单**处于 `active` 且 `active.kind="work"`：报 `VERSION_HAS_ACTIVE_TASKS` 并要求先停止。普通引用工单即使正在 `active` / `delivering` 也不阻止取消——取消不停止普通工单。
- 对 `version.ticket_ids` 中每个仍挂在本版本的普通工单，把 `task.version_id` 置 `null` 并更新 `updatedAt`；**不修改工单状态、步骤、交付物或历史**，已交付的引用工单同样只解除引用。未完成的门禁工单（非 `delivered` / `cancelled`）被置为 `cancelled`：清空 `active` / `gate`，写 `cancelled_at`、`cancel_reason="version <id> cancelled: <reason>"`、`resolution="cancelled"`、`closed_by="version"`，并追加历史；它仍保留 `version_id`，不计入引用工单进度。已交付门禁保持交付。
- 版本置 `cancelled`、写 `cancelled_at`、`revision+1`；若原状态是 `active` / `verifying` / `release_ready` 且自主状态为 `active`，则自主置 `paused`、`pause_reason="version_cancelled"`、清空 `notify_pending` 和 `watchdog`；若自主本来就是 `paused` 或 `off`，不改变；取消 `planned` 版本不暂停自主。返回 `detached_ticket_ids`、`cancelled_gate_task_id`、保留的 `ticket_ids` 和新的 iteration 摘要。

### 3.6.1 清理已取消版本（cleanup）
- 只有主 PM 可以清理，且必须提供匹配的 `expected_revision`、`confirm=true` 与可选的 `reason`；非 `cancelled` 报 `VERSION_NOT_CANCELLED`，未确认报 `CONFIRMATION_REQUIRED`。清理不会由 tick 自动触发，工具说明要求只在用户明确确认具体版本后调用。
- 清理前检查引用：若仍有非门禁工单把 `version_id` 指向该版本、或门禁工单不是 `cancelled` / `delivered`，或者迭代状态的 `watchdog.version_id` / `notify_pending.version_id` 指向该版本，报 `VERSION_IN_USE`。该版本遗留的终态门禁工单自动把 `task.version_id` 置 `null`（保留原状态、`version_gate`、步骤与历史），不删除工单。
- SQLite 事务删除 `versions` 行，并追加 `version_cleaned` 审计事件：包含 `versionId`、`role`、`reason`、`ticketIds`、`detachedGateTaskIds` 和删除前的完整 `snapshot`。旧事件全部保留；版本不再出现在 `versionList` / `getVersions`，`versionGet` 报 `VERSION_NOT_FOUND`。
- 授权与 ID 保护：若被清理版本已激活，把 `{id, activated_at}` 追加到迭代状态的 `cleaned_versions`，`countVersionsStartedInGrant` 与当前授权预算会把它计入，清理不回退已用次数。清理事务把 `ledger_meta.next_version_number` 提高到至少 `被删编号+1`，`_nextVersionIdUnsafe` 取现存最大编号与高水位两者较大值，已清理的版本号不复用。

### 3.7 引用工单的加入、移出与锁定
- `ticket_ids` 可在任一未发版版本（`planned` / `active` / `verifying` / `release_ready`）通过 `update_plan` 增删改；每次校验：数组、每个 id 是 `T` 加数字、无重复、真实存在；数量上限按版本字段 → 项目 `settings.maxItemsPerVersion` → 迭代策略依次解析（`VERSION_TOO_LARGE`）；已激活版本不能清空（`VERSION_EMPTY`）。校验通过后把挂接工单的 `task.version_id` 指向该版本，被移出的清为 `null`。只改引用，不改工单内容；移出也不取消/重开/关闭工单。
- **可挂接资格**（`_assertVersionTicketsAttachableUnsafe`）：不能是门禁工单（`version_gate=true` → `VERSION_TICKET_INVALID`）；不能是 `cancelled` 工单（`VERSION_TICKET_INVALID`）。
- 若已属于另一个版本（`task.version_id` 非空且不是当前版本），该版本必须已是 `released` 或 `cancelled`，否则 `TICKET_ALREADY_VERSIONED`；取消版本会解除普通工单引用，所以正常路径下不会残留占用。未限制工单原状态：`pending`、`active`、`ready_delivery`、`delivering`、`needs_human`、`delivered` 均可进入计划；`cancelled` 与 gate 不能。
- 一张工单同一时刻只由一个版本的 `version_id` 指向。版本激活后仍可用 `update_plan` 调整 `ticket_ids`：改动会按 §3.2 取消/解绑旧门禁，版本回到 `active`，再由对账按新计划推进；无需为了改范围而取消重建版本。**版本引用的普通工单仍是普通工单**：`task_update` 按其原有规则（`pending` / `needs_human`，步骤只对全新 pending 可改）编辑；`ticket close` / `reopen` 照常可用。关闭为未交付终态后，该工单在版本进度中计为 `tickets_cancelled`，`all_tickets_delivered` 为 false，版本不会建门禁；此时可以移出这张工单，或重开工单继续交付。`active` 版本只是交付聚合，不冻结工单内容。
- 门禁工单是版本自动管理的任务：不能加入 `ticket_ids`、不能通过 `ticketClose` 关闭（`VERSION_TASK_LOCKED`）、不能重开（`TASK_NOT_REOPENABLE`），由版本对账/取消统一维护；版本关联的普通工单不走这两个限制。
- **依赖不再区分跨版本作用域**：`superteam_task_create` / `superteam_task_update` 的 `depends_on` 可以引用任何已存在工单，包括版本引用内的工单；版本没有 `depends_on_items`，工单之间直接用 `depends_on`。调度只把 `delivered` 当作依赖满足，前置被关闭为 `cancelled` 不放行。

### 3.8 进度派生
`deriveVersionProgress(version, tasks)` 完全从任务现场计算，不写入 SQLite 版本行：
```jsonc
"progress": {
  "tickets_total": 3, "tickets_delivered": 2, "tickets_cancelled": 1, "tickets_missing": 0,
  "ticket_states": [ { "ticket_id": "T0001", "status": "delivered", "title": "…", "type": "feature",
    "priority": "high", "assignee_role": "planner", "reporter_role": "pm", "steps": ["planner", "developer", "tester", "auditor"] } ],
  "all_tickets_delivered": false, "gate_task_id": "T0009", "gate_status": "pending", "gate_delivered": false
}
```
- `tickets_total` 是 `ticket_ids` 数量；`tickets_missing` 只查非门禁工单，找不到记录时 `ticket_states` 中对应项 `status:"missing"`、`title:null` 等；`ticket_states` 按 `ticket_ids` 顺序返回；`all_tickets_delivered` 为 `total > 0` 且全部 `delivered`。
- `summarizeVersion`（`versionGet` / `versionList` 结果）返回版本原字段 + `progress`（上述字段）+ `tickets`（等于 `ticket_states`）+ `link: { ticket_ids, gate_task_id }`；当前版本还会带 `next_action`。
- `buildIterationSummary` 的 `active` 只给紧凑计数：`tickets_total` / `tickets_delivered` / `tickets_cancelled` / `tickets_missing`、`ticket_ids`、`gate_task_id` / `gate_status`、`release_approval`、`release_window_open_at`、`next_action`；队列项给 `ticket_count`。完整 `ticket_states` 通过 `superteam_version get` 或版本工作台读取。

## 4. 工具面
### 4.1 员工直聊、自主工作、统一信箱、文档与工单提交工具（`worker.js`）
直聊、自主工作和工单提交只在会话已绑定为某员工的直聊席位（SQLite `employee_chats`）时可用；普通任务 worker 没有绑定，调用报 `NOT_EMPLOYEE_CHAT`。工具始终按绑定员工的 UID 工作，不接受伪造员工身份。`superteam_mailbox` 与 `superteam_documents` 在直聊 / 自主席位同样用绑定身份，在 PM 派发的任务执行模式中必须带 `claim_token`。

- `superteam_employee_chat`（`read` / `remember` / `replace_memory`）：`read` 返回该员工的 UID、姓名、全部岗位、职责、长期记忆、记录、活动和未读留言，并可返回 `activity.assigned_tickets`（当前可领取、被指派或共同关注岗位匹配该员工的非门禁工单）与 `reported_tickets`（该员工提交但不在负责/可领取范围内的非门禁工单）；`full_memory=true` 最多返回 60000 字符。`remember` 追加一条用户明确要求记录的教训，`replace_memory` 整理后写回全文（同样不超过 60000 字符）。两者都不改任务账本。
- `superteam_employee_work`（`claim` / `complete`）：对开启了自主唤醒或 `dispatch_via_chat` 的员工席位生效；按绑定员工 UID 领取一个其有资格且未被指派给别人的当前步骤，`complete` 提交真实 summary/evidence/risks 并带 claim 返回的 `expected_revision`。一次唤醒只做一个步骤，不能创建任务、改步骤/优先级/员工，也不能替 PM 交付。
- `superteam_mailbox`（`list` / `read` / `ack`）：统一员工信箱。`list` 返回最近 50 封与未读 / 待确认计数；`read` 返回一封并写 `read_at`；`ack` 写 `acked_at`，只有传入 `memory_note` 才追加一条本人记忆。用户留言、工具授权 / 更新 / 撤销和文档共享 / 更新都投递到这里；员工判断是否有用，不自动把通知写进记忆。
- `superteam_documents`（`list` / `read` / `create` / `update` / `delete` / `share` / `folder_create` / `folder_update` / `folder_delete`）：员工文档与文件夹。`list` 浏览自己当前文件夹或 `scope="shared"` 查看共享给我的文档；`read` 按 `offset` / `max_chars` 分页读取（共享文档只读）；`share` 整体替换只读共享列表；文件夹最多 5 层、只有空文件夹可删除；文档和文件夹只能由所有者修改。共享或更新只投递 digest 信箱通知，不发送正文。
- `superteam_ticket_submit`：提交需求单/Bug 单，参数为 `type`、`title`、`objective`、`acceptance`，可选 `priority` / `severity` / `labels`。`reporter_role` 取绑定员工持有的第一个可执行岗位（没有时可取第一个岗位），`reporter_employee_uid` 固定为该员工，`createdBy` 同为该员工 UID；`steps` 固定取该 `type` 在项目注册表中的默认流程，不接受显式步骤，`assignee_role=steps[0]`、`assignee_employee_uid=null`。提交不会领取工单、不改变工单状态，也不改项目目标；类型不存在/流程引用了不可执行岗位报 `INVALID_ARGS`。普通 worker 没有直聊绑定时不能提交流程。

### 4.2 PM 工具（`preset.js`，仅超级团队 PM 预设）
| 工具 | 现行语义 |
|---|---|
| `superteam_task_create` | 新建工单。`type` 缺省 `task`；`reporter_role` 缺省 `pm`、`reporter_employee_uid` 缺省主 PM 员工；`steps` 显式优先，否则用类型默认流程；不接受 `assignee_role`，创建返回初始 `assignee_role=steps[0]`；可选 `assignee_roles`（最多 8 位额外共同关注岗位，可执行岗位）写入 `co_assignee_roles`，`step_assignees` 指定每步员工。支持 `priority`、`severity`、`labels`、`parent_id`、`relations`、`custom_fields`、`depends_on`、`write_scopes`、`budget`、`model_overrides`、`memory_filter`、`goal`。 |
| `superteam_task_update` | 按 `expected_revision` 编辑 pending/needs_human 工单；可改 `type`、`reporter_role`、`reporter_employee_uid`、`assignee_employee_uid`、`step_assignees`、`assignee_roles`（整表替换共同关注岗位）及普通元数据；不接受 `assignee_role`；`steps` 仅全新 pending 可改（`TASK_STEPS_LOCKED`）；不能改状态。 |
| `superteam_ticket` | `get` / `list` / `comment` / `comments` / `close` / `reopen`；`list` 可按 `status`、`type`、`label`、`parent_id`、`version_id`、`assignee_role`（主负责人或共同关注岗位）、`reporter_role`、`assignee_employee_uid`、`reporter_employee_uid` 过滤；不负责设置角色；门禁工单关闭/重开受限。 |
| `superteam_role_config` | `list` / `set` 只管理岗位能力（role id、名称、`assignable`）；charter/model/wake/codename 属于员工，传入会报 `INVALID_ARGS`。 |
| `superteam_employees` | `list` / `set` / `set_primary_pm` 管理员工（UID、唯一姓名、多选岗位、职责、模型、唤醒、启用）；持有 pm 岗位的员工不能开启自主唤醒。 |
| `superteam_memory` | 按 `employee_uid` 读取/搜索/追加/替换员工长期记忆，省略即主 PM。 |
| `superteam_mailbox` / `superteam_documents` | 统一信箱与员工文档：`list` / `read` / `ack` 或文档/文件夹的 CRUD、只读分享；文档和文件夹归员工 UID，PM 工具只能管理自己名下的文档，不能替其他员工修改。 |
| `superteam_employee_chat` / `_work` | 在员工直聊席位中按绑定员工 UID 读取私有记录、写记忆、领取/完成一个自主步骤（见 §4.1）。 |
| `superteam_ticket_types` | `list` / `save` / `delete` 管理类型注册表（§2.2）；`save` 可带 `color` 主题色名；删除受在用工单和最后类型保护。 |
| `superteam_version` | `list` / `get` / `create` / `update_plan` / `activate` / `release` / `approve_release` / `cancel` / `cleanup`。`create` / `update_plan` 用 `ticket_ids`；`update_plan` 可编辑任一未发版版本，改计划或范围会重置门禁（见 §3.2）；`cleanup` 仅清理已取消且无活跃引用的记录（见 §3.6.1），要求 `confirm=true`；`origin:"pm"` 仅自主 `active` + `goal_autonomous` 且无当前/无 planned 时允许（`VERSION_QUEUE_NOT_EMPTY`）；写操作要求主 PM；`approve_release` 与 `cleanup` 只能基于用户明确同意。 |
| `superteam_autonomy` | `status` / `enable` / `configure` / `pause` / `resume` / `disable` / `acknowledge`，授权与状态规则见 §6；`enable/configure/resume/disable` 只在用户明确要求时由 PM 调用，tick 不得调用；`acknowledge` 只清看门狗通知。 |

## 5. Host RPC 与权限
写入口统一走 `requireWritable`：会话预设必须是 `superteam`（否则 `WRONG_PRESET`），且当前会话是主 PM 或团队尚未绑定主 PM（否则 `NOT_PRIMARY_PM`）。

| RPC | 行为与边界 |
|---|---|
| `getVersions` | 只读，返回 `versionList` 的 `{ now, iteration, versions }`。要求有效 `sessionId`；**不调用 `requireWritable`**，也不做写操作。`versionList` 不触发对账，只读当前文件并派生进度/`next_action`。 |
| `versionAction` | 写入，要求主 PM。支持 `create` / `update_plan` / `activate` / `cancel` / `cleanup`。`create` 由 RPC 强制 `origin:"user"`，可带 `ticket_ids`（缺省空数组）；`update_plan` 透传 `ticket_ids` 与计划字段；`activate` / `cancel` 用 `expected_revision`；`cleanup` 还要求 `confirm=true`，可选 `reason`。不支持 `release` / `approve_release`（其他 action 报 `superteam/invalid-args`）。 |
| `approveVersionRelease` | 写入，要求主 PM。参数 `version_id`、`expected_revision`；只对 `release_ready` + `human` 策略 + `pending` 审批的记录批准（`VERSION_NOT_RELEASE_READY` / `RELEASE_APPROVAL_PENDING`）；只记录批准，不自动发版。 |
| `createTicket` | 写入，要求主 PM。透传 `title` / `objective` / `acceptance` / `context` / `steps` / `priority` / `type` / `severity` / `labels` / `parent_id` / `relations` / `write_scopes` / `depends_on` / `model_overrides` / `budget` / `memory_filter` / `custom_fields` / `reporter_role` / `reporter_employee_uid` / `step_assignees` / `assignee_roles` / `goal`，调用 `taskCreate`；无 `assignee_role` 参数。 |
| `updateTicket` | 写入，要求主 PM。`task_id`、`expected_revision` 必带；可改 `title` / `objective` / `acceptance` / `context` / `steps` / `priority` / `type` / `severity` / `labels` / `parent_id` / `relations` / `write_scopes` / `depends_on` / `model_overrides` / `budget` / `memory_filter` / `custom_fields` / `reporter_role` / `reporter_employee_uid` / `assignee_employee_uid` / `step_assignees` / `assignee_roles`，调用 `taskUpdate`；无 `assignee_role` 参数；仍受 pending/needs_human 和全新步骤限制。 |
| `saveRole` / `deleteRole` | 要求主 PM；只维护岗位能力（`role` / `name` / `assignable`）。员工占用、未交付任务、活跃版本门禁/评审策略、PM 岗位或最后一个可执行岗位会阻止删除或禁用。 |
| `saveEmployee` | 要求主 PM；新增/编辑员工（`employee_uid`、`name`、`roles`、`charter`、`model`、`wake_*`、`enabled`）。新增岗位会自动创建默认员工。 |
| `saveTicketType` | 写入，要求主 PM。`key`、`label`、`description`、`steps`；按 key 新建/覆盖类型，步骤由当前角色校验。 |
| `deleteTicketType` | 写入，要求主 PM。`key`；删除被工单引用的类型报 `TICKET_TYPE_IN_USE`，最后一个报 `TICKET_TYPE_LAST`。 |
| `iterationAction` | 写入，要求主 PM。仅支持 `pause` / `resume`；`enable` / `configure` / `disable` 不在 RPC 中暴露，只能由主 PM 对话里的 `superteam_autonomy` 工具完成。 |
| `getDocumentLibrary` / `getDocumentDetail` | 只读；任何已打开面板的会话可查看全部员工文档的元数据（不返回正文）和单篇正文；不要求主 PM。 |
| `saveDocument` / `deleteDocument` / `setDocumentShares` / `saveDocumentFolder` / `deleteDocumentFolder` | 写入，要求主 PM；可代任意员工创建/编辑/删除文档和文件夹、设置只读共享；文档的 `owner_uid` 保持不变，不能通过写入接口把文档转交或改成私有所有者。 |
| `getTabCounts` | 只读；只返回 `tools`（当前 published/disabled 工具数）、`documents`、`mail`、`versions`、`templates`（内置 + 自定义）数量，不读取工具源码/步骤、文档正文、邮件内容、版本详情或模板正文。任何已打开面板会话可用。 |
| `getMailboxView` | 只读；任何已打开面板的会话可查看全部员工的统一信箱和每名员工的 total/unread/read/pending_ack/acked 计数；不提供修改已读/确认状态的接口。 |

其他面板入口：`ticketTransition`（`close` / `reopen` / `escalate` / `resume`）与 `addTicketComment` 也要求主 PM；`getTicketDetail` 只读。`superteam_deliver` 之后由 `superteam_status` 或版本写操作触发对账，面板直接 `getVersions` 不推进状态机。
Host 把 `TeamError.code` 转成 `superteam/<code 小写、下划线换连字符>`，例如 `VERSION_STALE_REVISION` → `superteam/version-stale-revision`，`TICKET_TYPE_IN_USE` → `superteam/ticket-type-in-use`，`NOT_PRIMARY_PM` → `superteam/not-primary-pm`。

## 6. 自主迭代
### 6.1 策略（`config.iteration`）
```jsonc
{
  "schemaVersion": 1, "preset": "weekly_7d", "cadence": { "min_interval_days": 7 },
  "release": { "approval": "auto", "gate_steps": ["developer", "tester", "auditor"], "review_roles": ["tester", "auditor"] },
  "scope": { "max_items_per_version": 3 },
  "watchdog": { "stall_minutes": 120, "version_timeout_minutes": 1440 }, "defaults": { "max_versions_per_grant": 3 }
}
```
未配置时默认为 `weekly_7d`，自主初始 `state="off"`（不自动推进）。三套内置预设：
| preset | min_interval_days | approval | gate_steps（默认） | review_roles（默认） | max_items | stall / timeout（分钟） | 默认每授权版数 |
|---|---:|---|---|---|---:|---|---:|
| `on_ready` | 0 | auto | developer, tester, auditor | tester, auditor | 5 | 120 / 480 | 3 |
| `weekly_7d` | 7 | auto | developer, tester, auditor | tester, auditor | 3 | 120 / 1440 | 3 |
| `milestone_gate` | 0 | human | developer, tester, auditor | tester, auditor | 8 | 180 / 2880 | 3 |
- `min_interval_days`（0..90）是**最短发版间隔**（上一版 `released_at` 之后多少天），不是日历排期；`target_at` 仅展示。`scope.max_items_per_version`（1..20）是迭代策略的默认限制；项目设置 `settings.maxItemsPerVersion` 与单版本 `max_items_per_version` 可覆盖到 1..50；watchdog 两项各 1..43200 分钟；`defaults.max_versions_per_grant` 1..50。工具层 `preset` 只列三套内置；内部归一化允许已存 `preset="custom"`，自定义字段通过 `overrides` 覆盖。
- 预设按当前团队解析：`gate_steps` / `review_roles` 中不存在的岗位被过滤；过滤后 gate 为空时，用团队 `defaultSteps` 中可执行岗位（仍空则取第一个可执行岗位）替代。解析后不能自动审批时，预设会自动降级为 `human` 并在 `enable/configure` 的 `warnings` 里说明；显式要求 `approval:"auto"` 却无独立验收岗时报 `INDEPENDENT_REVIEW_REQUIRED`。
- 独立评审（`independentReviewValid`）：`gate_steps` 至少 2 个不同岗位、`review_roles` 非空、首步不在 `review_roles` 中、后续至少一步在 `review_roles` 中。`review_roles` 只用于这条判定和角色保护，门禁实际步骤始终是 `gate_steps`；两列岗位都必须是可执行岗位，否则 `INVALID_ARGS`。
- 策略在版本 `activate` 时冻结到版本 `policy`；之后的 `configure` / overrides 只影响之后激活的版本，`update_plan` 也不修改 `policy`。active/verifying/release_ready 版本策略引用的岗位不能删除或改为不可执行（`ROLE_IN_USE`），套用团队模板也不得去掉它们。

### 6.2 自主授权与状态（`iteration/state.json`）
```jsonc
{
  "schemaVersion": 1, "state": "active", "mode": "queue_only",
  "granted_at": "…", "granted_by_session_id": "session-pm-a", "max_versions": 3,
  "paused_at": null, "pause_reason": null, "notify_pending": null,
  "watchdog": { "version_id": "V0001", "window_started_at": "…", "last_progress_at": "…", "waiting_since": null }
}
```
`pause_reason` 可为 `user` / `stalled` / `version_timeout` / `version_cancelled` / `tick_missing` / `repair_required`；`notify_pending` 是待通知 `{ version_id, reason, message? }`。
- `off`：未授权或已撤销。不自动激活/发版/补版本；用户仍可手动使用版本工具（按一次明确要求），手动激活版本不计入授权；工单照常可建、可编辑，但未挂版本不可执行（`TICKET_NOT_VERSIONED`），须手动建版本并激活。
- `active`：可自动推进。激活版本记入授权；版本关联工单的 `pending` 可领取。
- `paused`：不自动推进；版本关联的 `pending` 工单不可领取（`ITERATION_PAUSED`），`active` / `delivering` 继续；版本关联工作从岗位自主唤醒候选中剔除。`activate` 必须等 resume；用户明确要求的手动 `release` / `approve_release` / `cancel` / `create` / `update_plan` / `cleanup` 仍可按各自规则执行且不会自动恢复自主。用户 resume 后看门狗计时窗口重置。
- 授权计数不落盘，由 `activated_at >= granted_at` 的版本数实时派生：`grant = { max_versions, versions_started, remaining }`。发版/取消不减少已启动计数；`enable` 开始新授权时重置 `granted_at`，计数窗口随之重置。
- `enable`：必须由用户明确提出，要求主 PM；`mode` 必填（`queue_only` / `goal_autonomous`）；`max_versions` 缺省 `defaults.max_versions_per_grant`（1..50）；可带 `preset` / `overrides`。工具先在提交新授权前确保唯一 PM tick 存在（无 tick 时 `every_minutes` 缺省 30），tick 失败或冲突则 `AUTONOMY_TICK_REQUIRED`，不提交授权；成功后 `state="active"`、重置授权时间与计数、清空暂停/通知/看门狗，事件 `autonomy_enabled`。
- `configure`：只改未来激活版本使用的策略；需要主 PM；不改变 `mode` / `state` / `max_versions`；可带 `every_minutes` 同步刷新 tick 间隔。`pause`：用户或 PM 在安全/阻塞时均可调用，置 `paused` / `pause_reason="user"`，清空通知/看门狗，已暂停幂等，`off` 不变。`resume`：用户明确要求后；`off` 报 `ITERATION_NOT_ENABLED`，`active` 幂等，`paused` 清空暂停状态并置 `active`。`disable`：用户明确要求后置 `off` 并清空状态；不删除 tick schedule（值班仍可处理普通工单），停止自动续版/规划。`acknowledge`：PM 发完一次看门狗/修复说明后清空 `notify_pending`，不改 `state`、不恢复自主。
- 值班工具 `superteam_tick` 的 `pause` / `disable` 在自主 `active` 时拒绝（`AUTONOMY_TICK_REQUIRED`），必须先在 `superteam_autonomy` 暂停/撤销自主；自主 `active` 时若 tick 缺失/被暂停/指向别的会话，`superteam_autonomy status` 与 Host 15 秒扫描会自动 `pause`（`pause_reason="tick_missing"`）并写通知，避免“还开着却永远不会醒”。

状态与动作边界：
| 动作 | `off` | `active` | `paused` |
|---|---|---|---|
| 自动激活下一版 / 自动发版 / 自动补下一版 | 否 | 按 `next_action` | 否 |
| 用户明确要求的手动 `activate`（无当前版本） | 允许 | 允许（受预算） | 否，先 `resume` |
| 手动 `release` / `approve_release` / `cancel` | 允许（按用户要求） | 允许（按用户要求） | 允许（不自动恢复自主） |
| `create` / `update_plan` | 允许（按用户要求） | 允许（按用户要求） | 允许（按用户要求） |
| 版本关联 `pending` 工单领取 | 允许（版本须 active/verifying） | 允许（版本须 active/verifying） | 否（`ITERATION_PAUSED`） |
| 未挂版本 `pending` 工单领取 | 否（`TICKET_NOT_VERSIONED`） | 否（`TICKET_NOT_VERSIONED`） | 否（`TICKET_NOT_VERSIONED`） |
| 版本关联 `active` / `delivering` 继续与交付 | 允许 | 允许 | 允许 |
| `enable` / `configure` / `resume` / `disable` | 仅用户明确要求 | 仅用户明确要求 | 仅用户明确要求 |
| 看门狗自动暂停 | 不适用 | 是 | 不适用 |

### 6.3 `next_action`（Host 现算，不持久化）
`superteam_status` 和版本详情/列表返回的 `iteration.next_action` 由 `computeNextAction` 计算；普通任务闭环优先，`next_action` 只负责版本层下一动作。

| next_action | 条件 | PM 动作 |
|---|---|---|
| `off` | `state=off` | 不自动推进 |
| `paused` | `state=paused` | 不自动推进；`notify` 非空时按看门狗/修复说明向用户发一次并 `acknowledge`；仅用户明确 `resume` 后恢复 |
| `drive_tasks` | 当前版本有 `pending` / `active` / `delivering` / `ready_delivery` 的关联工单（含门禁） | 继续普通任务闭环；版本层无需额外动作 |
| `waiting_human` | 没有可跑的关联工单，且有 `needs_human` | 等用户回答；不重复问，不擅自发版 |
| `attention` | 当前版本 `active` / `verifying`，既没有可跑工单也没有 `needs_human`（例如门禁/引用状态需检查） | 不凭空造版本层工作；检查版本工单与门禁现场，必要时取消或请用户决定 |
| `request_approval` | `release_ready`、策略 `release_approval="human"`、`release_approval.state="not_requested"` | 调一次 `superteam_version(action="release")` 进入 `pending`，向用户发一次审批问题 |
| `wait_approval` | `release_ready`、策略要求人工审批、状态不是 `approved`（含 `pending`） | 安静等待；不重复问、不重复调 `release` |
| `wait_window` | `release_ready`、审批已满足、发版窗口未到 | 安静等待；下一次 tick 再检查，不提前刷 `release` |
| `release` | `release_ready`、审批已满足（auto 或 approved）、窗口已开 | 调 `release` 写发版记录并向用户发版本报告 |
| `activate_next` | 无当前版本；队列有 `planned`；授权预算未耗尽 | `superteam_version action="activate"` 激活 ID 最小的 planned 版本（不物化工单） |
| `propose_next` | 无当前版本、无 planned；`state=active`、`mode=goal_autonomous`、预算未耗尽 | 先建一张真实工单（`superteam_task_create`），再用 `origin="pm"` 新建引用其 `ticket_ids` 的版本并激活 |
| `waiting_for_plan` | 无当前版本、无 planned、queue 为空；`queue_only` 且预算未耗尽 | 安静结束；用户下次给计划时衔接 |
| `budget_exhausted` | 无当前版本，且本次授权已激活版本数 ≥ `max_versions` | 不自动启新版本；当前已启动的版本仍可正常完成/发版；续授权需用户明确 `enable` |

优先级：`off` / `paused` → 当前版本：`release_ready` 时先按审批/窗口给 `request_approval` / `wait_approval` / `wait_window` / `release`；否则 `drive_tasks` → `waiting_human` → `attention`。没有当前版本时：`activate_next`（取最早 planned）→ goal 模式 `propose_next` → `waiting_for_plan` → `budget_exhausted`。`next_action` 不是持久化真源，也不替代版本状态与工单状态校验；无法解释的状态由对账转为 `paused` + `repair_required`。

### 6.4 看门狗、预算与值班
- 仅当 `state=active` 且存在当前版本时维护 `watchdog`；否则清空。`window_started_at` 是“非等待”计时窗口起点，`last_progress_at` 取关联工单（含门禁）`updatedAt` 与版本 `updated_at` 的最大值，`waiting_since` 是进入等待的时间。
- 等待状态：任一关联工单 `needs_human`；或版本 `release_ready` 且人工审批 `pending`；或发版窗口未开。进入等待记 `waiting_since` 并冻结卡住/超时计时；退出等待时把 `window_started_at`、`last_progress_at` 重置为当前时间并清 `waiting_since`。
- 非等待时：没有 `active` / `delivering` 关联工单且 `now - last_progress_at >= stall_minutes` → 自动 `paused`，`pause_reason="stalled"`；否则若 `now - window_started_at >= version_timeout_minutes` → 自动 `paused`，`pause_reason="version_timeout"`。两种都写 `notify_pending={ version_id, reason }`、清空 `watchdog`、追加 `autonomy_paused` 事件。
- Host 每 15 秒的扫描（`runRoleWakeScan`，不调用模型）会执行看门狗并检查 tick 健康；`superteam_status`、`autonomy*` 和版本写操作也会对账。`resume` 清空 `watchdog` 并开启新窗口；`acknowledge` 只清通知，不恢复。看门狗/修复暂停通知只发一次：PM 在 tick 或对话中说明后 `acknowledge`；`resume` 也会清空。`tick_missing` 由 Host 发现 tick 缺失/非 active/目标会话不符时触发。
- 授权版本上限 `max_versions`：统计 `activated_at >= granted_at` 的已激活版本（含已被清理的已取消版本，数据来自现存版本与迭代状态 `cleaned_versions`）；达到上限后当前版本仍可完成与发版，但不能自动启动下一版；续授权只能由用户明确 `enable`。版本规模上限由版本字段、项目设置 `maxItemsPerVersion` 与迭代 `scope.max_items_per_version` 依次解析，在创建/修改计划时校验（`VERSION_TOO_LARGE`）。
- 任务自身的 `budget`（`max_steps` / `soft_minutes` / `max_output_chars`）仍是软预算，不是硬账单上限；硬刹车是授权上限、单当前版本、门禁与审批、用户暂停、取消和看门狗墙钟。看门狗与预算耗尽都不删除版本/工单；用户 `resume` 后可继续；只有取消版本才把版本置终态（普通工单只 detach）。

### 6.5 值班（tick）与 prompt
- 每个项目只有一个主 PM 值班：`superteam_tick` 管理一条标题为 `Superteam tick · <项目名>` 的周期 schedule，目标是主 PM 会话；`ensure` 复用/更新已有 schedule（默认无 tick 时 60 分钟，`every_minutes` 1..10080），`status` / `pause` / `disable` 管理同一条。schedule 只在 DSH 运行时触发；`pause` / `disable` 由主 PM 控制，自主 `active` 时拒绝。自主 `enable` 会先确保 tick 存在并刷新 prompt。
- tick prompt 的关键边界（`src/tick.mjs`）：先 `superteam_status`；非主 PM 安静停止；普通任务闭环优先，然后仅当 `iteration.state="active"` 跟 `iteration.next_action`。其中 `activate_next` 调 `superteam_version(action="activate")`，**激活不创建/复制工单**，只启动已引用工单；`request_approval` 调一次 `superteam_version(action="release")` 进入 pending、向用户问一次后停止，不得 `approve_release`；`release` 只在 `next_action="release"` 时调用并发送一条版本发版报告；`propose_next` 仅在 active + goal 模式、当前/队列为空时，先用 `superteam_task_create` 建一张真实工单，再用 `origin="pm"` 创建引用其 `ticket_ids` 的版本，并在现有授权内激活；`wait_approval` / `wait_window` / `waiting_human` / `drive_tasks` / `waiting_for_plan` 不发明版本层工作（`drive_tasks` 由普通任务闭环处理），等待状态保持安静；`paused` 且 `notify` 非空时发一次具体说明、调 `superteam_autonomy(action="acknowledge")` 后安静结束；其他 paused/off 情况安静结束，不输出 `NO_WORK` 之类的空话。
- tick 永远不得调用 `superteam_tick` 或任何 `schedule_*` 工具，不得调用 `superteam_autonomy` 的 `enable/configure/resume/disable/pause`，不得调用 `approve_release`；除 `propose_next` 分支外不得调用 `superteam_task_create`；不得自行创建/修改 schedule。
- 驱动分工：worker / 岗位完成通知仍直接唤醒 PM 推进普通任务；`superteam_deliver` 触发的对账在全部引用工单交付后自动建门禁，并返回 iteration 摘要；版本发版报告或真实决定才通知用户。值班只是兜底时钟，负责在没有完成通知时处理发版窗口、激活下一版、goal 模式补下一版和看门狗通知，不新增第二个调度器。

### 6.6 对账、提交点与崩溃恢复
- 对账入口：主 PM 的 `superteam_status`、`superteam_deliver`、`autonomy*` 调用、版本写操作（`create` / `update_plan` / `activate` / `release` / `approve_release` / `cancel` 前后），以及 Host 15 秒扫描。`versionList` / `versionGet`（含 `getVersions`）只读，不推进状态机；`claim` / `roleClaim` 不负责建门禁或修正状态。
- 对账规则：当前版本多于一个 → `VERSION_INVARIANT`；`active` / `verifying` 期间引用工单缺失或数量为 0 → `VERSION_TICKET_MISSING`；全部引用工单已交付且无门禁 → 创建门禁、写 `gate_requested_at`、置 `verifying`；`verifying` 且门禁已交付 → `release_ready`；`release_ready` 但门禁未交付 → 按现场回退到 `verifying`（工单全交付）或 `active`。任何对账错误都会把自主置为 `paused`、`pause_reason="repair_required"`、写带 message 的 `notify_pending`、清空 `watchdog`，并追加 `autonomy_paused` 事件；不会静默空转。
- 激活提交顺序：校验 → 把已有工单链接到版本（保存任务）→ 写版本 `active`、策略快照、`activated_at`、`revision+1`。不是跨文件事务；若链接成功而版本文件未写成，版本仍是 `planned`，其引用工单因版本未激活而不可领取；重试 `activate` 幂等（复用/校正链接，不创建工单），取消该 planned 版本会解除链接。
- 门禁提交：对账在锁内创建唯一门禁并保存任务，再切换版本状态；任一步崩溃，下一次对账按 `version_id + version_gate=true` 去重补建/补写。门禁 claim 必须等全部引用工单交付。门禁保存失败或岗位不可用不会让已交付工单丢失；对账转 `repair_required` 并通知。发版提交先写 `release.md`，再写版本 `released` 状态与 `release` 字段；失败重试重新校验，不因缓存状态跳过门禁；`released` 是终态。
- 所有写入沿用 `TeamStore` 的单进程锁和原子文件写；版本 `revision` 只在版本文件内容变化时递增；事件只作审计，不驱动状态。`notify_pending`、`watchdog` 由对账/Host 维护，`next_action` 永远现算。

## 7. 错误码
| 范围 | 典型错误码 |
|---|---|
| 自主/策略 | `ITERATION_NOT_ENABLED`、`ITERATION_PAUSED`、`ITERATION_STATE_INVALID`、`AUTONOMY_BUDGET_EXHAUSTED`、`AUTONOMY_TICK_REQUIRED`、`INDEPENDENT_REVIEW_REQUIRED`、`CONFIG_INVALID`、`INVALID_ARGS`。 |
| 版本 | `VERSION_INVALID`、`VERSION_NOT_FOUND`、`VERSION_STALE_REVISION`、`VERSION_NOT_PLANNED`、`VERSION_PLAN_LOCKED`、`VERSION_NOT_CANCELLED`、`VERSION_IN_USE`、`CONFIRMATION_REQUIRED`、`VERSION_ACTIVE_EXISTS`、`VERSION_EMPTY`、`VERSION_TOO_LARGE`、`VERSION_QUEUE_NOT_EMPTY`、`VERSION_NOT_ACTIVE`、`VERSION_TICKET_INVALID`、`VERSION_TICKET_NOT_FOUND`、`VERSION_TICKET_MISSING`、`TICKET_ALREADY_VERSIONED`、`TICKET_NOT_VERSIONED`、`VERSION_GATE_NOT_READY`、`VERSION_GATE_INVALID`、`VERSION_INVARIANT`、`VERSION_NOT_RELEASE_READY`、`VERSION_ALREADY_RELEASED`、`VERSION_HAS_ACTIVE_TASKS`、`VERSION_TASK_LOCKED`、`RELEASE_GATE_REQUIRED`、`RELEASE_APPROVAL_REQUIRED`、`RELEASE_APPROVAL_PENDING`。 |
| 工单 | `TASK_NOT_FOUND`、`TASK_INVALID`、`TASK_STALE_REVISION`、`TASK_BUSY`、`TASK_NOT_EDITABLE`、`TASK_STEPS_LOCKED`、`TASK_ALREADY_DELIVERED`、`TASK_CANCELLED`、`TASK_NOT_CLOSABLE`、`TICKET_ALREADY_CLOSED`、`TICKET_RESOLUTION_INVALID`、`TASK_NOT_REOPENABLE`、`DEPENDENCY_CYCLE`、`DEPENDENCIES_PENDING`。 |
| 工单类型 | `TICKET_TYPE_INVALID`、`TICKET_TYPE_LIMIT`、`TICKET_TYPE_NOT_FOUND`、`TICKET_TYPE_LAST`、`TICKET_TYPE_IN_USE`。 |
| 岗位/员工/直聊 | `ROLE_NOT_ASSIGNABLE`、`ROLE_IN_USE`、`ROLE_PROTECTED`、`LAST_ASSIGNABLE_ROLE`、`EMPLOYEE_NAME_IN_USE`、`EMPLOYEE_NOT_FOUND`、`EMPLOYEE_ROLE_MISMATCH`、`EMPLOYEE_IN_USE`、`EMPLOYEE_DISABLED`、`EMPLOYEE_CHAT_REQUIRED`、`EMPLOYEE_SEAT_BUSY`、`AUTONOMOUS_EMPLOYEE`、`NO_EMPLOYEE_FOR_ROLE`、`NOT_EMPLOYEE_CHAT`、`NOT_EMPLOYEE_SEAT_CLAIM`、`WRONG_PRESET`、`NOT_PRIMARY_PM`。 |

`AUTONOMY_TICK_REQUIRED` 在 `src/tick.mjs` / `preset.js` 以运行时错误抛出（`schedule` 不可用、tick 刷新失败或自主 active 时试图 pause/disable tick）；其余业务错误为 `TeamError`，经 Host 转成 `superteam/<code>`（§5）。

## 8. 旧账本
本稿只描述现行统一工单账本，不提供旧模型兼容层或迁移步骤：
- 旧 JSON `version.json` 仅接受 `schemaVersion: 2`。读到旧的 `schemaVersion: 1`（旧 `items` 结构）会报 `VERSION_INVALID`，不会自动转换、不会补建任务，也不会读取旧版本项；当前运行时只读取 SQLite `versions` 表，JSON 版本文件由 `migrate-to-sqlite.mjs` 一次性导入。
- 现行模型不再使用 `items`、`version_item_id`、`depends_on_items`，也没有“版本激活物化任务”的兼容路径。
- `mygame` 与当前演示项目已在 2027-01-01 由 `node scripts/migrate-to-sqlite.mjs` 迁移到 SQLite（旧 JSON 元数据归档到 `archive/json-ledger-<timestamp>/`，`artifacts/` 等产物保留），并继续执行员工模型迁移（旧 `roles/`、旧索引与旧 config 归档到 `archive/employee-model-<timestamp>/`）。`mygame` 保留 14 个工单、58 条历史、0 个版本、144 条事件和 3 个员工直聊绑定；当前项目保留 14 个工单、45 条历史、5 个版本和 121 条事件。两项目均生成 6 名员工，重复运行返回 `already_migrated`。

## 9. 与旧版差异（简述）
- 版本结构从 `schemaVersion: 1` + `items` 改为 `schemaVersion: 2` + `ticket_ids` 引用真实工单；`activate` 不再为每个计划项创建任务，只在全部引用工单交付后自动创建唯一门禁。
- 任务侧不再有 `version_item_id`；版本不再是工单的所有者，引用工单保持普通工单的编辑/关闭/重开规则。取消版本只解除普通工单引用并取消未完成门禁，不取消普通工单；取消当前版本仍会自动暂停自主。进度从 `items_*` 改为 `tickets_*`；缺失/取消引用工单会阻止 `all_tickets_delivered` 与门禁。依赖不再区分普通/版本作用域（移除 `depends_on_items` 与跨作用域拒绝），`depends_on` 仍只由 `delivered` 放行。
- 自主策略、paused、看门狗、值班、审批与发版窗口规则保留；`next_action` 改为现行动作（含 `attention`、`propose_next`）。

> 实现核对：门禁工单（`version_gate=true`）不能加入 `ticket_ids`；`ticketClose` / `ticketReopen` 分别抛 `VERSION_TASK_LOCKED` / `TASK_NOT_REOPENABLE`，`taskUpdate` / `updateTicket` 也抛 `VERSION_TASK_LOCKED`。`assignee_role` 不是 `superteam_task_create` / `superteam_task_update` / `updateTicket` 的入参，只能由流程派生。

## 10. 员工主实体与跨岗位（2027-01-01 已实现）

**员工是身份主实体，岗位只是能力标签与分组。** 每名员工有全局唯一且永不复用的 UID（`E0001` 起递增）、全团队唯一姓名（去首尾空格后忽略大小写，改名不改 UID）、可多选的 `roles`、职责、可选模型、唤醒配置和启用状态。员工可以同时属于多个岗位（跨岗位）；同一岗位也可以有多名员工。PM 也是员工，由 `office.pmEmployeeUid` 指定主 PM。

- **岗位定义。** `config.roles` 只保存 `{ name, assignable }`；岗位不再有职责、模型、唤醒、记忆、直聊、信箱或 codename。添加岗位时自动创建一名默认员工；删除岗位前必须先把持有它的员工改到其他岗位，并确保没有未交付任务或生效版本门禁/评审策略引用。
- **工单与历史。** `task.steps` 仍是岗位能力序列。`step_assignees` 与 steps 对齐（员工 UID 或 null），指定某步后只有该员工可领取；未指定时，同岗位任意启用员工都可领取。`assignee_employee_uid` 表示当前步骤的具体员工，`reporter_employee_uid` 表示提交员工，`assignee_role` / `reporter_role` 保留流程岗位快照。工单历史、active claim、结果和领取/完成事件都同时记录员工 UID 与岗位。没有步骤指定时，PM 领取可显式传 `employee_uid`；主 PM 派发与自主员工席位领取使用同一套员工身份。启用自主唤醒的员工只能由自己的直聊席位通过 `superteam_employee_work` 领取；PM 不能派发该员工。
- **员工私有数据。** 记忆与历史版本、直聊绑定、统一信箱、员工-岗位关系、会话索引全部在 SQLite：`employees` / `employee_roles` / `employee_memory` / `employee_memory_history` / `employee_chats` / `employee_mail` / `employee_sessions`。同一跨岗位员工的所有步骤共享同一份私有记忆；不同员工严格隔离。`superteam_employee_chat`、`superteam_employee_work`、`superteam_mailbox` 只按会话绑定的员工 UID 工作，不再按岗位唯一绑定。
- **唤醒。** `wake` 归员工。启用前必须先有该员工的直聊绑定；持有 pm 岗位的员工不能使用员工自主唤醒（PM 值班仍用 `superteam_tick`）。Host 每 15 秒扫描兜底；保存员工、任务/版本变更、步骤完成等写入后会立即触发扫描，员工完成步骤时还会等其席位 `whenIdle` 后补扫。Host 先本地查信箱：有可执行步骤或未处理的 `immediate` 邮件才唤醒席位；`digest` 只在工作唤醒时展示，`silent` 不主动打扰。`dispatch_via_chat` 员工按当前待办步骤签名立刻派活，`wake.every_minutes` 的重复冷却不影响新的待办步骤。未确认邮件阻止领取工作。
- **展示。** 团队页按岗位分组展示员工（跨岗位员工会出现在多个分组下）；员工详情展示 UID、姓名、岗位、职责、模型、唤醒、记忆、直聊和信箱。工单与版本行同时显示岗位和员工，筛选同时支持岗位与员工。
- **工具。** `superteam_role_config` 只管岗位能力；`superteam_employees` 管理员工（list/set/set_primary_pm）；`superteam_memory` 按 `employee_uid` 操作记忆；`superteam_employee_chat` / `superteam_employee_work` 用于员工直聊和自主工作。
- **迁移与兼容。** 不做旧岗位读取兼容。运行 `node scripts/migrate-to-sqlite.mjs <项目目录>` 会把每个旧岗位转换为默认员工（沿用旧 codename 作为姓名，UID 新分配），迁移职责、模型、唤醒、记忆、记忆历史、直聊、旧 `inbox.json` 留言（写入 `employee_mail`）、岗位会话索引和记忆整理回执；工单负责人、提交人、历史与 active claim 补员工 UID；旧 `roles/` 与旧索引归档到 `.super-team/archive/employee-model-<timestamp>/`。当前演示项目与 `mygame` 使用同一脚本。

第 11 节继续记录下一阶段存储规模工作：SQL 条件分页、虚拟列表、看板按需生成和跨进程缓存失效仍待完成。

## 11. 存储规模与 SQLite 账本（2027-01-01，第一阶段已落地）

**已完成：** 运行时改为 SQLite（WAL）账本 `.super-team/ledger.sqlite`，`tasks`、`task_history`、`task_comments`、`versions`、`events` 入库；任务元数据与历史通过 `BEGIN IMMEDIATE` 事务一起提交，`tasks` 的 `status/type/assignee_role/reporter_role/version_id/updated_at` 有索引。`TeamStore` 使用进程内状态缓存，按任务写入版本失效；读路径在数据库文件不存在时不会创建账本。`mygame` 和当前演示项目均已通过 `scripts/migrate-to-sqlite.mjs` 迁移到 SQLite（含员工模型），旧 JSON 元数据归档到 `archive/json-ledger-<timestamp>/`，旧 `roles/` 和旧索引归档到 `archive/employee-model-<timestamp>/`。

**当前仍有的规模限制（下一阶段）：**

- `_readStateUnsafe()` 首次加载仍把全量任务和历史读入进程内缓存；`panelSnapshot` / `ticketList` 仍在内存中过滤/排序，返回全量任务，没有查询级分页或 UI 虚拟列表。数据量到数万任务时，内存、序列化和首屏会先成为瓶颈。
- `_writeBoard` 仍在每次保存时全量重写 `BOARD.md`；应改成按需/防抖生成。
- 状态缓存只在单个 Host 进程内失效，没有跨进程 `data_version` 检测；多进程同时写同一项目仍需 SQLite 事务之外的缓存协调。
- 员工表、员工-岗位关系、员工记忆及历史、直聊、统一信箱和会话索引已经进入 SQLite（见 §10）；`ticket-fields.json`、`task-views.json` 和 `config.json` 仍是文件。

**下一阶段目标：** 为 `ticketList` / `panelSnapshot` / 员工统计增加 SQL 条件查询、分页和索引；前端做虚拟列表/分页；看板改为按需生成；增加跨进程版本检测。只有这些完成后，才能真正支持“数据很多、团队很大”的长期运行。

## 12. 统一工具模型：脚本与流水线（2027-01-01）

**一个实体，两种 kind。** 工具统一为 `team_tools`（`kind='script'|'pipeline'`），不再有独立的流水线表、独立流水线模型工具或独立流水线页签。脚本是原子能力；流水线是有序组合，步骤可以调用脚本或其他已发布流水线。两者共享 id、版本、名称、说明、输入 JSON Schema、风险、状态、授权和运行审计。

- **存储（schema v5）。** `team_tools` 在公共字段之外：script 有 `source`/`source_sha256`/`timeout_ms`/`depth=1`/`steps='[]'`；pipeline 有 `steps=[{tool_id, version, input}]`（发布时固定版本）、递归 `risk` 和 `depth`（脚本 1；流水线 1+最大子深度，最大 5）。`team_tool_grants` 按 `tool_id × employee_uid`；`team_tool_runs` 统一记录 script 与 pipeline 调用（`kind`、状态、`caller_kind`、摘要、受限输出、产物、`steps` 步骤摘要），不存输入原文，只存字段名和哈希。每步及嵌套流水线各自有运行记录。
- **定义与校验。** 流水线最多 8 步；保存/发布时校验步骤引用的工具存在且当前已发布并固定其版本；只能引用已发布工具、不能引用当前正在发布的自身版本，按版本天然无环；深度超限报 `TOOL_DEPTH_EXCEEDED`。步骤输入模板支持 `{{input.field}}`、`{{steps.N.summary}}`、`{{steps.N.data.field}}`、`{{steps.N.artifacts.N}}`；整串单占位符保留类型，嵌入按字符串/JSON 拼接，缺失路径/危险键报 `PIPELINE_MAPPING_INVALID`。工具升级不改变已发布流水线固定版本，工具禁用会让步骤失败。
- **模型入口。** 只有 `superteam_tools`（`list`/`describe`/`call`/`propose`）：list 返回已授权工具的 kind/风险/版本/步骤链；describe 返回 kind、schema、脚本契约或步骤模板；call 统一执行脚本或流水线并返回 `run_id`（流水线另含每步 tool run id）；propose 需 kind：script 用 source/entry_path，pipeline 用 steps 数组。草稿不可执行；模型侧没有发布、启停、删除或授权动作。
- **身份与授权。** 复用 `_resolveTeamToolCallerUnsafe`：任务 worker 用 `claim_token`，主 PM 用总部会话，直聊/自主席位用员工绑定。授权按 tool_id × employee_uid；授权一个流水线即可运行其固定版本内的步骤工具，不要求员工额外获得每个子工具授权；直接调用脚本仍需要脚本授权。
- **生命周期与面板。** 员工只能修改自己提交的草稿（主 PM 会话可维护任意草稿），用户在主 PM 面板编辑任意草稿、发布/删除二次确认、启用/禁用、按员工勾选授权。发布新版本会把旧 `published`/`disabled` 标为 `superseded` 并保留源码/步骤；新版本立即应用已有授权。面板只有一个「工具」页签：创建/编辑时选择 kind（脚本填风险/超时/源码；流水线从已发布工具中选步骤并填模板），查看步骤链/源码/schema，运行记录显示 kind 与步骤 run id。主 PM 可编辑，非主 PM 只读查看。
- **工具按需发现。** 工作包不再列出员工所有已授权工具，只带未读信箱摘要和按需 `superteam_tools(action="list")` 提示；提示词要求先处理未确认邮件，匹配时优先 describe+call，不用时在 SUMMARY 说明原因，用了把 run_id（及步骤 run_id）写进 EVIDENCE。授权/发布/来源由用户负责，不依赖员工自主创建（2027-01-01 已被 §13 的信箱闸门取代全量注入）。
- **无兼容迁移。** 用户尚未正式使用，schema v5 检测到旧独立工具/流水线表结构时直接删除 `team_tools`/`team_tool_grants`/`team_tool_runs`/`team_pipelines`/`team_pipeline_grants`/`team_pipeline_runs` 并重建统一三表；不迁移旧示例记录。升级前备份 `.super-team`。当前项目已备份（`Desktop\superteam-backups\20270101-132116-before-unified-tools`）并重新载入 6 个统一示例工具（4 脚本 + 2 流水线），实跑 `text_stats_json` 成功，嵌套流水线在测试中验证。
- **测试。** `test/tool-library.test.mjs` 6 项 + `test/pipelines.test.mjs` 4 项 + Host/客户端断言，覆盖脚本/流水线统一入口、嵌套流水线、数据传递、授权、版本固定、禁用与失败、worker claim token、工作包注入与面板；`npm run check` 全量 235 项通过。

## 13. 统一员工信箱与上线闸门（2027-01-01）

**不是把授权工具全量塞进工作包，而是让员工上线时先看信箱。** 工具和未来的文档会越来越多，逐项注入会线性消耗上下文；Host 在唤醒前用数据库本地判断先处理邮件还是工作，不额外调用模型。

- **统一数据模型（schema v6）。** 删除旧 `employee_inbox`，新增 `employee_mail`：`source`、`type`、`resource_type` / `resource_id` / `resource_version`、`title`、`summary`、可选 `payload`、`wake_policy`、`requires_ack`、`dedupe_key`、`read_at` / `acked_at`。用户留言、工具通知和文档通知共用一张表；邮件只放摘要和引用，不放源码或文档正文。
- **投递。** 用户留言为 `source=user`、`type=user_message`、`wake_policy=immediate`、`requires_ack=true`。工具授权 / 更新 / 撤销自动投递 `tool_granted` / `tool_updated` / `tool_revoked`，全部 `digest`；授权和撤销需要 ack，更新不需要 ack 并使用去重键，只有实际获得或被撤销授权的员工会收到。过去用户留下的留言由直聊 `read` 消费并确认；自主工作 `read(include_messages=false)` 不消费信箱。
- **处理。** `superteam_mailbox`（`list` / `read` / `ack`）：`read` 只标记已读；`ack` 标记已确认，只有显式传入 `memory_note` 才追加员工记忆。员工判断通知是否有用，不自动记忆；不记得也仍可在需要时 `superteam_tools(action="list")` 找到已授权工具。
- **上线闸门。** Host 本地扫描信箱：`immediate` 未处理即使没有工作也能唤醒；`digest` 不单独唤醒，只在下一次工作唤醒时先展示；`silent` 只在信箱里可见。存在非 `silent` 且 `requires_ack` 未 ack 或 `immediate` 未读的邮件时，`employeeClaim` 抛 `MAILBOX_PENDING`；只有 `read` 仍会挡住，必须 `ack`。`digest` 且无需 ack 的更新摘要不挡 claim。
- **工作包收口。** 移除 `_grantedToolLinesForEmployeeUnsafe` 全量注入；工作包只带未读信箱摘要和 `superteam_tools(action="list")` 按需提示，任务 worker 的 `claim_token` 规则不变。
- **提示词与面板。** PM / 员工提示词要求上线先查信箱、按需 list、不自动记忆通知；`superteam_mailbox` 在 PM 与 worker preset 均注册。员工详情从「收件箱」改为「信箱」，显示来源/类型/摘要、待确认/已处理徽标；`client.js` 的文案键同步改为 `employeeMailbox` / `employeeMailboxEmpty` / `employeeUnreadMail`，直聊留言提示也改为统一信箱与 Host 唤醒规则。
- **验证。** 新增 `test/mailbox.test.mjs` 覆盖工具生命周期通知与去重、`list` / `read` / `ack`、可选记忆、Host immediate / digest 唤醒、未 ack 闸门、工作包摘要与移除全量工具列表；旧测试的 `inbox` 断言和旧工作包断言已更新。`npm run check` 全量 **235 项**通过。当前项目账本先备份到 `Desktop\superteam-backups\20270101-134307-before-mailbox`（134 个文件、`ledger.sqlite` 哈希一致、旧 `employee_inbox` 0 行）再迁移：schema=6、`employee_mail` 已建、旧信箱表已清，6 个统一工具 / 14 条授权 / 3 条运行 / 6 名员工 / 14 张工单 / 182 条事件保留，PM 空信箱读取成功。旧 Host 在迁移期间可能重建旧的 `employee_inbox` 与 `team_pipelines*`，新代码打开会再次清理；需完整重启 DSH，重启前不要发送员工留言。

## 14. 员工文档系统（2027-01-01）

**文档必须挂在员工名下。** 每位员工除了私有长期记忆，还可以拥有自己的分层文件夹和文档，用来保存较长的资料、项目笔记或需要分类的内容；文档默认私有，可以只读分享给其他员工。文档归属明确，分享不复制文档，避免多名员工各持一份造成混乱。

- **存储（schema v7）。** 新增 `employee_document_folders`（`owner_uid`、`parent_folder_id` 空串为根、同级名称唯一、最多 5 层）、`employee_documents`（`owner_uid`、`folder_id`、`title_key` 同员工同文件夹唯一、`content`、`version`）、`employee_document_shares`（`document_id × employee_uid` 只读共享）。文件夹 id 为 `F0001` 形式、文档 id 为 `D0001` 形式，分别由 `ledger_meta.next_document_folder_number` / `next_document_number` 分配。正文上限 120000 字符；文档更新实际变化才递增版本，删除文档会删共享行，只有空文件夹可删除，移动文件夹禁止进入自身/后代。
- **员工工具。** `superteam_documents` 在 PM 与 worker preset 注册，action 为 `list` / `read` / `create` / `update` / `delete` / `share` / `folder_create` / `folder_update` / `folder_delete`。直聊/自主席位按绑定员工、任务 worker 按 `claim_token` 识别调用者；`list` 默认浏览自己的当前文件夹（根为空串）或 `scope="shared"` 列出共享给我的文档。`read` 返回元数据和正文分页（`offset` / `max_chars`，默认 12000、最大 40000，按 Unicode 码点计）。非所有者读取私有文档得到 `DOCUMENT_NOT_FOUND`；共享接收者尝试修改/删除/共享得到 `DOCUMENT_READ_ONLY`；PM 工具同样只管理主 PM 自己名下的文档。
- **只读分享。** `share` 整体替换共享列表，只允许文档所有者调用；分享对象不能是所有者本人。接收者只能 list/read，不能修改、删除或再共享，也不会在自己的文件夹里得到副本。移出共享列表后立即失去读取权限。
- **信箱通知。** 新增共享对象投递 `doc_shared`，共享文档实际更新投递 `doc_updated`；两者均为 `source=system`、`resource_type=document`、`resource_id=document_id`、`resource_version=version`、`digest`、`requires_ack=false`。摘要和 payload 只含标题、所有者、版本、文件夹路径和资源引用，不含正文；`doc_updated` 按 `doc_updated:<document_id>:v<version>:<uid>` 去重。文档通知不单独唤醒，只进入下一次工作唤醒的信箱摘要；更新同一内容不重复发通知。
- **面板与 Host。** 主 PM 面板新增「文档」页签：左侧为「全部员工 → 员工 → 文件夹」可展开目录树，默认全部员工并列出所有文档（显示所有者和文件夹路径）；点击员工或文件夹过滤，文件夹包含其子文件夹文档。主 PM 可代任意员工创建/编辑/删除文档、管理文件夹并设置只读共享，新建表单内选择归属员工，既有归属不可更改，其他会话和副 PM 只读。Host 新增 `getDocumentLibrary` / `getDocumentDetail` 只读、`saveDocument` / `deleteDocument` / `setDocumentShares` / `saveDocumentFolder` / `deleteDocumentFolder` 写入（写入仍要求 `requireWritable` 主 PM）。全局页不新增文档写入入口。
- **测试与迁移。** 新增 `test/documents.test.mjs` 3 项（归属与文件夹/CRUD/分页、只读共享与信箱通知/不单独唤醒、主 PM 面板代管）、Host 文档 RPC 1 项、客户端文档页断言 1 项；`npm run check` 全量 **240 项**通过。当前项目账本先备份到 `Desktop\superteam-backups\20270101-140241-before-documents`（134 个文件、`ledger.sqlite` 哈希一致、迁移前 schema=6），再用新代码打开：schema=7、三张文档表已建且为空；6 名员工 / 6 工具 / 14 授权 / 3 运行 / 14 工单 / 182 事件 / 0 邮件保留。旧 Host 可能临时重建旧表或写回 schema_version=6，新代码再次打开会恢复；需完整重启 DSH 后使用文档和信箱。

## 15. 新员工入职信与记忆边界（2027-01-01）

**入职信不是历史邮件补发，而是新员工资源入口。** 后续新员工收到一封 `employee_joined` 邮件，告诉他自己是谁、主 PM 是谁、如何查已授权工具和共享文档，以及今后授权/共享会进入信箱；具体资源仍通过实时 `list` 获取，不把全量工具/文档清单塞进信里。

- **触发。** 显式新增员工（`configureEmployee` 创建）和新增岗位时自动补的默认员工会发入职信；首次建团队的六个默认员工、模板批量创建的新员工不发。入职信是 `source=system`、`resource_type=employee`、`resource_id=uid`、`title=入职：姓名（UID）`、`wake_policy=digest`、`requires_ack=true`、`dedupe_key=employee_joined:<uid>`。后续更新同一员工不重发。没有工作时不会单独唤醒；首次领取工作前必须先 ack，避免跳过资源入口和规则。
- **内容。** 姓名/UID/岗位/主 PM；先读 `superteam_employee_chat(action="read")`；工具看 `superteam_tools(action="list")`；自己的文档看 `superteam_documents(action="list")`，共享文档看 `superteam_documents(action="list", scope="shared")`；新授权、共享、留言会进信箱；没有权限的工具/他人的私有文档不会出现，需要时找 PM 或所有者；明确禁止创建/修改记忆文件，长期记忆只通过工具更新。
- **记忆边界。** 长期记忆是 SQLite `employee_memory` 中每名员工一条逻辑记录（不是文件），历史版本在 `employee_memory_history`；只能通过 `superteam_employee_chat`、`superteam_memory`、`superteam_complete` 等工具读写。提示词、入职信、任务 handoff 和工作包都明确禁止员工直接创建/读取/修改 `memory.md`、记忆目录或其他自建记忆文件；需要更长、分类或分享的内容写入 `superteam_documents`。
- **验证。** 新增 `test/onboarding.test.mjs` 1 项，覆盖初始默认员工不发、显式新增发一封且内容包含资源入口、员工更新不重发、新增岗位默认员工发入职信、入职信阻止首次自主 claim、ack 后可 claim，以及工作包含记忆文件禁令。`npm run check` 全量 **241 项**通过。本次无 schema 变更（仍为 v7），无需数据迁移；当前项目已有 schema v7 和空文档库，重启 DSH 后新员工创建路径生效。

## 16. 页签数量的轻量统计（2027-01-01）

**页签数量不再依赖先点进去。** 之前工具、文档、信箱、版本、模板的数量来自各自页签加载后的完整数据，所以面板刚打开时看不到数量，必须进入对应页签才出现。现在面板启动时并行请求一个轻量计数，只返回数量，不拉取具体内容。

- **Host `getTabCounts`**：只读；`tools` 用 SQL `COUNT(DISTINCT tool_id)` 只统计当前 `published`/`disabled` 工具（草稿不算当前工具），`documents` 统计 `employee_documents` 行数，`mail` 统计 `employee_mail` 行数，`versions` 统计 `versions` 行数；`templates` 为内置模板数（6）加自定义模板库条目数，`TemplateLibrary.countCustom()` 只读取并计数、不克隆/整理模板正文。模板文件读取失败时仍返回内置数量。
- **客户端**：面板 `load()` 与 `getPanel` 并行请求 `getTabCounts`，等两个结果都回来后一起渲染，因此首屏页签和数量同时出现；计数失败时回退到进入页签后加载的数据。工具、文档、信箱、版本、模板页签优先用已加载的完整数据中的数量，未加载时用 `tabCounts`；详细列表、源码、正文和模板内容仍然只在进入对应页签时加载。
- **测试**：扩展现有 Host 工具/版本/模板/文档测试验证初始 0/6、草稿不计入、发布后工具数 1、版本数 1、自定义模板 7、文档 1→0；现有客户端测试断言 `getTabCounts`、`tabCounts` 和四类页签回退计数。全量 `npm run check` 仍为 **241 项**通过。无 schema 变更、无需数据迁移。

## 17. 文档页目录树浏览（2027-01-01）

**目录树取代上一版的下拉过滤。** 文档页左侧是「全部员工 → 员工 → 文件夹」的可展开目录树，默认选中「全部员工」并显示全部文档；员工节点默认展开并显示其顶级文件夹，文件夹节点可继续展开。点击员工或文件夹后左侧选中高亮，右侧显示当前路径、文档列表和正文详情；文件夹范围递归包含其子文件夹里的文档，每篇文档仍显示所有者与完整文件夹路径，因此全部员工视图不会混淆归属。

- **新建与归属**：新建文档/文件夹在表单内选择归属员工；既有文档归属不可更改，编辑时归属字段禁用。从全部员工视图新建/编辑文档保持全部视图，建立新文件夹后进入对应员工/文件夹并自动展开所选路径。新建文件夹、编辑/删除文件夹由当前选中的文件夹提供上下文。
- **验证**：扩展客户端源码测试断言目录树函数、节点展开/折叠、递归筛选、表单归属和禁用逻辑；全量 `npm run check` 仍为 **241 项**通过。无 schema 变更，无需迁移。
- **示例数据**：当前项目已创建 6 个文件夹、6 篇示例文档，归属 E0001/E0002/E0004/E0005，包含 2 层文件夹、6 条只读共享和 6 封 `doc_shared` 摘要邮件；备份为 `Desktop\superteam-backups\20270101-144347-before-sample-documents`。需要完整重启 DSH 才能看到新的目录树界面。

## 18. 工具改名与员工信箱查看（2027-01-01）

**「工具库」改名为「工具」，并补上管理侧的信箱查看页。** 主面板页签统一用两字名称：工具、文档、信箱；工具页内所有面向用户的「工具库」文案也同步改为「工具」或「共享工具」。模型入口仍是 `superteam_tools`，代码内部的文件名/函数名不变。

- **只读信箱页**：新增「信箱」页签与 Host `getMailboxView`，返回所有员工的统一信箱和每名员工的 `total` / `unread` / `read` / `pending_ack` / `acked` 计数。客户端可按员工筛选，并按「全部 / 未读 / 已读 / 待确认 / 已处理」过滤；每封邮件显示所属员工、类型、来源、唤醒策略、资源引用、摘要以及创建/已读/确认时间。页面不提供改状态按钮，不改动 read_at/acked_at，也不调用模型。
- **状态口径**：未读/已读由 `read_at` 判断；待确认为 `requires_ack && !acked_at`；已处理为 `acked_at` 非空。`ack` 同时写 `read_at`，所以已处理的邮件必然也是已读；这四个计数有维度重叠，页面上同时展示便于核对。
- **页签计数**：`getTabCounts` 新增 `mail`（employee_mail 行数），面板启动时与工具/文档/版本/模板数量一起返回，首屏直接显示信箱页签数量。
- **验证**：扩展 `test/client.test.mjs` 检查信箱页签、员工/状态筛选、已读/待处理徽标和 `getTabCounts.mail`；扩展 Host 文档测试验证 `getMailboxView` 与邮件计数；扩展 mailbox 测试验证 total/unread/read/pending_ack/acked 汇总和员工维度统计。全量 `npm run check` **242 项**通过；无 schema 变更，无需数据迁移。

## 19. 文档树直接阅读与信箱展开（2027-01-01）

**文档树变成完整的文件导航，信箱变成可展开的只读邮件阅读器。** 这一版补齐了上一版目录树的两个缺口：目录里看不到文档标题、点开正文后仍夹在文档列表下面；以及信箱卡片不能展开，不能确认邮件是否显示了全部内容。

- **文档树**：目录树按「全部员工 → 员工 → 文件夹 → 文档」展示，文档节点显示文档标题和版本。员工和文件夹默认展开，可逐级折叠（首次点击即折叠，修复了员工默认展开时第一次点击无变化的问题）；点击员工或文件夹仍按范围过滤，点击文档标题会同步选中该文档所在员工与文件夹，展开其路径。
- **文档右侧**：点击文档标题（或列表里的「查看」）后，右侧只显示当前文档正文及相关元数据，不再把正文放在文档列表下面；加载过程中显示读取提示，失败时显示错误并回到列表。标题栏的「返回列表」会收起正文并恢复当前范围的文档列表；左侧重新选择员工或文件夹也会回到列表。正文仍使用预格式化文本和滚动区展示。
- **信箱**：卡片收起时只显示截断后的摘要预览（140 字符）和基础类型/来源/时间；点击「展开邮件」后显示未截断的 `summary` 全文、所有邮件详情（类型、来源、唤醒策略、关联资源、创建、已读、确认时间）以及格式化后的 `payload` 附加数据。展开状态按邮件保留，刷新或切换筛选不会丢；切换会话/重新打开面板时重置。该页仍严格只读，不改变 read_at/acked_at，不调用模型。
- **验证**：新增 2 项客户端测试（目录树文档标题与直达正文、信箱展开全文与 payload），扩展 Host 文档测试校验 `getMailboxView` 返回的完整摘要和 payload；全量 `npm run check` **244 项**通过（客户端 32 项）。无 schema 变更，无需数据迁移；需要完整重启 DSH 后查看新的目录树和展开交互。

## 20. 文档正文 Markdown 渲染（2027-01-01）

**右侧正文不再直接显示 Markdown 源码。** 文档正文仍是账本里的原始 Markdown 文本，主 PM 面板读取 `getDocumentDetail` 后在客户端渲染，不修改存储内容，也不新增 Host RPC 或 schema。

- **支持范围**：ATX 标题（`#`–`######`）、段落、粗体/斜体/删除线、行内代码、围栏代码块（等宽显示并保留缩进）、引用、嵌套有序/无序列表、待办清单（`- [ ]` / `- [x]`，只读复选框）、GFM 表格（含 `:---:` 对齐）、分割线、链接（含 `<https://...>` 邮件/链接自动识别）和图片。软换行按 Markdown 规则折叠为空格，行尾两个空格或反斜杠生成换行。
- **零依赖实现**：`client.js` 内的 `renderMarkdownDocument` 直接构造 React 元素树，不引入第三方依赖，不使用 `dangerouslySetInnerHTML`。需要确认 Markdown 语义的代码都集中在 `client.js` 顶部，测试通过临时给插件返回对象挂载 `__markdown` 来调用真实渲染函数。
- **安全边界**：原始 HTML 不执行，按普通文本显示；链接只允许 `http` / `https` / `mailto` 和页内 `#anchor`，危险协议（如 `javascript:`）只显示链接文字；图片只允许 `http` / `https`，其他图片地址降级为替代文字；外部链接带 `noreferrer noopener` 且在新窗口打开。
- **验证**：新增 `test/markdown.test.mjs` 5 项测试，分别覆盖标题与行内格式、嵌套/有序/待办清单、围栏代码块与原始 HTML、安全链接与图片、表格/引用/分割线；全量 `npm run check` **249 项**通过（`test/client.test.mjs` 仍为 32 项，Markdown 渲染测试 5 项）。使用了真实库里的 6 篇示例文档抽样验证，均渲染为标题、段落、列表或待办清单。无 schema 变更，无需数据迁移；需要完整重启 DSH 后查看 Markdown 渲染效果。
- **崩溃修复**：列表项解包时原先读取了模拟测试元素的顶层 `children`，但真实 React 元素把子节点放在 `props.children`，导致打开含列表的文档时客户端抛错。已改为 `elementChildren()` 读取真实 React 结构；测试用的假 `createElement` 同步为标准 `props.children` 形状，6 篇真实示例文档在标准形状下全部通过渲染验证。

## 21. 文档信息与正文分层（2027-01-01）

**阅读态拆成两个独立框。** 之前文档标题、元数据和 Markdown 正文都塞在同一个 `section.st-card` 中，`.st-md` 自己又有边框、内边距和 560px 高度上限，视觉上是“框中框”。现在：

- **信息框**：`document-info` 独立卡片，包含面包屑、标题、ID/版本、返回列表/编辑/共享/删除按钮、所有者、文件夹路径、只读共享和更新时间；阅读态不再显示列表态的文件夹操作和文档数量栏。
- **正文框**：`.st-md` 直接作为 `st-doc-main` 的独立子项，不再包在信息卡片里，占满右栏宽度；移除 `max-height:560px` 与内部滚动，改为随面板整体滚动、正文 14px / 1.8 行高、更大的标题与代码块/表格间距；窄屏保留 16px 内边距。
- **树宽**：左右列 `270px` 收窄到 `240px`（最小 200px），右侧阅读区获得更多宽度；移动端仍堆叠为单列。
- **验证**：扩展 `test/client.test.mjs` 断言 `document-info` 类、`documentMainHead` 与信息框只在对应视图出现、`mainChildren.push(detail.content...)` 独立正文节点、`.st-md` 独立内边距且不再有 560px 限高；全量 `npm run check` **249 项**通过；无 schema 变更，无需数据迁移；需要完整重启 DSH。

## 22. 员工账本守卫与工作区写限制（2027-01-01）

> 后续修订：本节记录的是初次守卫版本。自 §23 起，所有任务统一使用任务 worktree，员工只有在任务 worktree 内才获得 `workspace-write`；直聊与项目根为 `read-only`，串行任务共享项目根的回退已移除。下文相关旧描述仅作历史记录。

**把“不要直接改数据库”和“只在当前工作区改文件”从提示词推进到工具层与 DSH 沙箱。** 员工预设原本拥有 `pwsh`/`bash`、`fs`、`fs-search` 等通用工具，提示词虽然禁止直接改账本，但只要模型误用或绕过 Shell 就能读写 `ledger.sqlite`，也可以写当前工作区以外的目录。现在 PM 与员工预设都在 `apply` 中注册 `ctx.tools.guard`，员工预设还在 agent 创建/恢复时强制设置 DSH `workspace-write` 沙箱。

- **共享守卫**：新增 `src/employee-guard.mjs`。对 `read` / `read_image` / `write` / `edit` / `apply_patch` / `grep` / `glob` 按真实路径（支持相对路径、`..`、绝对路径与 symbolic-link realpath）判断；对 `pwsh` / `bash` 检查命令文本和 `workdir`。
- **PM 预设**：只禁止访问 `ledger.sqlite` 及其 `-wal` / `-shm` 等伴生文件，仍允许 PM 读取或修改 `config.json` 等非账本配置。
- **工作区写限制**：employee `agent/created` 监听器在 startup/resume 时将 `superteam-worker` 会话的 `sandbox/mode` 置为 `workspace-write`。DSH 沙箱将文件工具和 Shell 进程的写入限制在该会话 cwd（平台可能额外允许临时目录）内；守卫同时要求文件工具写路径和 Shell `workdir` 都位于 cwd 内。并行任务各自使用 `.super-team/worktrees/<taskId>` 作为 cwd；串行任务与员工直聊当前使用项目根目录作为 cwd。读取仍沿用 DSH `workspace-write` 的放行策略（可以跨 cwd），但账本和 `.super-team` 控制文件会被守卫拒绝。
- **员工预设**：除账本文件外，`.super-team` 只允许读取 `handoffs/` 和当前 worktree、只允许写入当前 worktree；其他 worktree、`config.json`、`office.json`、`BOARD.md` 等控制文件均拒绝。Shell 命令含 `.super-team` 或 `ledger.sqlite`、或 `workdir` 指向非当前 worktree 的 `.super-team` 目录时拒绝。
- **默认拒绝白名单与工具枚举审计**：员工验收白名单明确列出文件/搜索/补丁（`read` / `read_image` / `write` / `edit` / `apply_patch` / `glob` / `grep`）、Shell/作业（`pwsh` / `bash` / `job_output` / `job_list` / `job_kill`）、`todo_write`、`web_fetch` / `web_search` 和六个员工 `superteam_*` 工具；其余工具默认拒绝。真实 DSH 工具列表共 20 项，其中 `cua_run_code` 由基座注入、不在白名单，调用返回 `EMPLOYEE_TOOL_DENIAL`。它仍会出现在模型可见工具列表中（会话自有注册，`tools.restrict` 裁不掉），但不构成执行入口；以后新增但未列入白名单的工具也会默认拒绝。`superteam_tools` 只执行用户审核发布并授权的共享工具，按 Host 权限运行，是设计内的跨目录出口。
- **边界**：守卫和 `workspace-write` 沙箱不依赖模型遵守提示词，也不会把规则再堆进上下文。文件工具按解析后的真实路径判断；Shell 命令文本检查仍是补充护栏。DSH 沙箱负责文件/进程写入边界，但读取仍可跨 cwd；要连读取也隔离，仍需独立 OS 账户、容器或独立数据库服务。
- **验证**：新增 `test/employee-guard.test.mjs` 6 项测试，覆盖账本与控制文件拒绝、自身 worktree 放行/其他 worktree 与 cwd 外写入拒绝、Shell 命令与 workdir、团队工具不受影响、worker 预设注册及 `sandbox/mode: workspace-write` 事件，以及 PM 放行配置但拒绝账本；全量 `npm run check` **255 项**通过。无 schema 变更，无需迁移；需要完整重启 DSH 让新的 preset 守卫和沙箱设置生效。
- **真实 DSH 运行时验证**：在临时 `DSH_HOME`、`link:` 安装本插件与临时验证插件后启动隔离 DSH Web（CLI 0.4.0-rc.1），用真实 `ctx.agents.create` + `agentPresets.mount('superteam-worker')` 创建会话并调用真实 DSH 工具。结果：`sandbox/mode: workspace-write` 事件一次；cwd 内 `write` 与 `pwsh` 写入成功；cwd 外 `write` 被守卫拒绝，cwd 外 `pwsh` 写入被 DSH 沙箱拒绝（exit 1、`denied=true`、`enforcement=partial`）；账本 `read` 与 `.super-team/config.json` 写入被守卫拒绝且文件未生成。验证后已停止临时 DSH、删除临时 profile 和工作区，未触碰用户的 desktop profile 或真实项目数据。 白名单复测中真实工具列表仍含 `cua_run_code`（20 项），调用被守卫拒绝；沙箱模式事件仍为一次，cwd 内写入成功、cwd 外写入和账本/控制文件访问被拒绝。

## 23. 统一任务 worktree 隔离（2027-01-01）

**把“只有并行任务才隔离”改成“所有工作步骤都隔离”，并用 DSH 沙箱把账本移出员工可写范围。** 此前串行任务和员工直聊在项目根目录执行，账本也在该 cwd 内；Shell 动态构造路径或硬链接时，文本/路径守卫不是完整边界。现在工作树归属任务分支，所有工作步骤都在 `.super-team/worktrees/<taskId>` 执行，账本留在主工作区。`maxParallelWorkers` 只控制同时运行的任务数，不再决定是否创建 worktree。

- **统一领取**：PM 的 `claim` 和自主员工的 `employeeClaim` 在首次 claim 时为任务从当前主线 HEAD 建分支/worktree；后续步骤、重试和返工复用同一工作树。已集成的任务在交付成功时移除 worktree，分支与提交保留。`useWorktree` 参数与串行共享项目根的回退路径已删除。
- **前置条件与失败**：任务领取要求项目根是 git 仓库根，且主工作区除 `.super-team` 外没有已跟踪文件的未提交改动；未跟踪文件不阻止创建，也不会被带进 worktree。非 git、已跟踪脏工作区或创建失败返回 `WORKTREE_UNAVAILABLE`，任务保持可领取状态。`_repoState` 使用 `--untracked-files=no`；`_worktreeReadiness` 独立于并发就绪判断。领取在写工作包/保存状态失败时调用 `_discardTaskWorktree` 回滚本次新建的 worktree 与分支；已存在的任务 worktree 若目录丢失会报错而不是继续领取。
- **集成**：单并发任务也可以不配置 `integrationCommand`；每个 done 步骤 checkpoint，最后一步进入每仓库串行合并队列，在隔离临时 worktree 中合并并回归，成功才 fast-forward 主线。`maxParallelWorkers > 1` 的设置仍要求 `integrationCommand`。主工作区不相关的本地改动不阻塞；文本冲突/回归失败保持 main 不变、保留任务分支与证据并自动回 developer 重做，环境失败或连续失败预算耗尽才 `needs_human`。
- **员工沙箱**：`worker.js` 的 `agent/created` 监听器根据 cwd 判定：位于 `.super-team/worktrees/` 时 `sandbox/mode` 为 `workspace-write`，直聊席位、项目根和其他非任务 cwd 为 `read-only`。`superteam_employee_work(action="claim")` 成功切到任务 worktree 后再切 `workspace-write`；`complete` 成功后切回项目根并恢复 `read-only`；Host 的租约过期与强制中断也复位 cwd/mode。没有 `workingDirectory.set` 的员工席位在 claim 前直接拒绝，不退回共享根。
- **测试**：所有使用 claim 的旧测试工作区改为临时 git 仓库；新增/改写测试覆盖单并发仍隔离、自主员工单并发领取、未配置回归命令时自动合并、未跟踪文件不阻止且不进入 worktree、已跟踪脏工作区拒绝、领取失败回滚 worktree/分支，以及 worker 工具 claim 后 cwd/mode 切换、complete 后复位。全量 `npm run check` **259 项**通过；无 schema 变更，需要完整重启 DSH 加载新的 worker 逻辑；没有提交未跟踪的 `pelican-bicycle.svg`。
- **真实 DSH 运行时验证**：在临时 `DSH_HOME`、`link:` 安装本插件与临时验证插件后启动隔离 DSH Web（CLI 0.4.0-rc.2），用真实 `ctx.agents.create` + `agentPresets.mount('superteam-worker')` 创建员工会话，并通过 `ctx.tools.execute` 调用真实工具。初始 cwd 为项目根、最终模式 `read-only`，`write` 返回 `FS_SANDBOX_DENIED` 且文件未生成；`superteam_employee_work(action="claim")` 后 cwd 切到 `.super-team/worktrees/T0001`、模式 `workspace-write`，worktree 内 `write` 成功；随后向项目根写入被守卫拒绝；配置为空 `integrationCommand` 时 `complete` 仍完成提交/合并并进入 `ready_delivery`，cwd 回项目根、模式恢复 `read-only`，再次写项目根被 DSH 沙箱拒绝，合并后的文件存在于主工作区。验证后已停止临时 DSH 并删除临时 profile 与工作区，未触碰真实项目数据。

## 24. 任务工作树查询与回收（2027-01-01）

**补齐统一 worktree 后的运维闭环，避免关闭、取消、停住或清理失败的目录只能手工碰 Git。** 之前只有交付成功时自动删除任务 worktree；工单关闭、版本取消、停在 `needs_human`、交付清理失败或进程中断留下的目录没有可见入口。新增主 PM 工具 `superteam_worktrees`，Store 提供 `worktreeList` / `worktreeCleanup`。

- **查询**：`action="list"` 返回每个已记录任务 worktree 的 `task_id / title / task_status / revision / path / branch / base_commit / directory_exists / dirty / changes / integrated / removed / cleanup_error / cleanup_commit / can_cleanup`。`dirty` 通过 `git status --porcelain --untracked-files=all` 在工作树内实时检查，并限制最多显示 50 条；默认省略 `removedAt` 已设置的记录，`include_removed=true` 可看历史。目录存在但不是该路径的 Git worktree 根时返回 `inspect_error`。
- **回收**：`action="cleanup"` 要求 `task_id` 与 `expected_revision`，并拒绝 `active` / `delivering`（`WORKTREE_IN_USE`）。目录缺失时标记 `removedAt` 并尝试 `git worktree prune`；只删除目录，**分支和提交始终保留**。脏工作树默认返回 `WORKTREE_DIRTY`，必须显式选择 `archive_changes=true`（先 `git add -A` + commit 清理快照到任务分支，再删除目录）或 `discard_changes=true`（直接丢弃未提交/未跟踪改动，需用户明确确认）；两者不能同时为真。清理成功写 `worktree_cleaned` 事件并记录 `cleanupCommit`。
- **恢复与交付**：非终态任务清理后再次 claim 时，`_ensureTaskWorktree` 若发现目录缺失且 `removedAt` 已设置，会从原分支恢复同一路径并清除清理标记；分支不存在则返回 `WORKTREE_RESTORE_FAILED`。交付时若 worktree 已被手动清理，`deliver` 不再重复 `git worktree remove`，返回 `worktree_cleanup.already_removed=true` 并继续交付。
- **权限与边界**：工具只在主 PM 预设注册，Store 方法同样校验主 PM 会话；普通员工工具、直聊席位和全局只读页不能清理工作树。清理是目录级运维动作，不会合并分支、不会把清理快照送入主线；会话正在运行时拒绝清理 active/delivering 任务。
- **测试**：新增真实 git 测试覆盖列表字段/活动任务拒绝/清理后交付返回 `already_removed`、脏工作树拒绝且可归档到任务分支、清理后 resume + claim 从分支恢复工作树，以及 PM 工具映射；全量 `npm run check` **261 项**通过；无 schema 变更，需重启 DSH 加载新预设工具。

## 25. 员工直聊标题改为岗位 + 姓名（2027-01-01）

**员工已经是身份主实体，直聊标题却仍残留“岗位 · 项目名”的旧规则。** 旧 `employee_chats.title` 甚至已经落库为 `策划 / 架构 · mygame`，导致新建或打开员工直聊时看不出是哪名员工。现在标题统一由 `_employeeDisplayName()` 生成，即“岗位 + 员工姓名”，多岗位用 ` / ` 连接，例如 `测试 / 验收 · 山茶`，不再包含项目名；主 PM 指挥台的 `PM · 项目名` 保持不变。

- **标题生成**：`_employeeChatTitle` 直接使用 `_employeeDisplayName(employee, config)`（岗位列表 + ` · ` + 姓名），并限制 80 字符；新建、重新绑定、重置会话以及员工改名/换岗位都使用该格式。
- **已有直聊刷新**：`_publicEmployeeChat` 对真实员工直聊（`chat.uid` 存在）始终返回由当前员工岗位和姓名计算出的标题，避免旧库里的 `岗位 · 项目名` 继续出现在 API/面板。`ensureEmployeeChatStarted` 在打开已有直聊时调用 `sessionTitle.rename` 同步 DSH 会话标题；已开始的旧会话（例如 mygame 里已有的三个直聊）也会在下次打开时被纠正，不必重置会话或改 DSH 历史。
- **PM 例外**：主 PM 使用项目指挥台，仍显示 `PM · 项目名`，不会被员工直聊标题规则覆盖。
- **测试**：更新并扩展 `autonomy` / `host` / `rolechat` 断言，验证标题为“岗位 · 姓名”、不含项目名；Host 测试先向 `employee_chats` 写入旧 `岗位 · 项目名` 标题，再调用 `ensureEmployeeChatStarted`，验证 DSH 收到新的 `sessionTitle.rename`。全量 `npm run check` **261 项**通过；无 schema 变更，需重启 DSH 加载新的标题逻辑。
