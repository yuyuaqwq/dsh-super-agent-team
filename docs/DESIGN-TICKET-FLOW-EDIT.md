# 工单流程编辑设计（当前步骤起的尾部修改）

> 状态：**已实施**（2027-01-02）。
> 范围：允许主 PM 修改进行中工单尚未完成的那部分流程；不重写历史、不做流程版本管理。
> 真源：[team-store.mjs](../src/team-store.mjs)、[preset.js](../preset.js)、[index.js](../index.js)。
> 配套设计：[仓库访问权限](DESIGN-REPO-ACCESS.md)（独立主题，互不依赖）。

## 1. 结论摘要

1. 放开“只有全新 pending 才能改 steps”的限制：在**无 active worker** 的 `pending` / `needs_human` 状态下，主 PM 可以修改 `steps[currentIndex]` 及之后的步骤。
2. `steps[0 .. currentIndex-1]` 是已完成前缀：岗位、数量、顺序、`step_assignees` 一律不可动；违反返回 `TASK_STEPS_PREFIX_LOCKED`。
3. 仍走现有 `superteam_task_update` 与 Host `updateTicket` 单一路径，带 `expected_revision` CAS；不新增工具、不建流程版本表。
4. 历史 `history` 永不重写；尾部编辑不改状态、不清 `gate`、不清 `failures`。需要继续工作时按现有方式 `resume`。
5. 版本自动门禁工单保持锁死；`active` / `delivering` 必须先完成或中断；`delivered` / `cancelled` 不可改。

## 2. 现状（已核实）

- 建单时显式 `steps` 优先，其次用所选 `ticket_types` 的默认流程，最后回退项目默认流程；`step_assignees` 与 steps 等长。
- PM 可增改工单类型的默认 `steps`（`superteam_ticket_types` / `saveTicketType`）：只写 `config.ticket_types`，**不回溯修改已有工单的 steps**；删除仍被工单使用的类型会被拒绝。改工单的 `type` 也只改分类，不会重算流程。
- `taskUpdate` 的状态限制：`active` / `delivering` → `TASK_BUSY`；非 `pending` / `needs_human` → `TASK_NOT_EDITABLE`；`version_gate` 工单 → `VERSION_TASK_LOCKED`。
- steps 修改被锁死：`history.length > 0 || currentIndex !== 0 || status !== 'pending'` → `TASK_STEPS_LOCKED`（`src/team-store.mjs` 约 2916–2918 行）。因此已经干过任何一步、或进入 `needs_human` 的工单都改不了流程；这解释了 PM 反馈的“改不了”。
- `step_assignees` 在 `pending` / `needs_human` 下可以改（只要员工持有对应步骤岗位且启用状态通过现有校验），目前对已完成步骤也能改。
- 历史条目记录 `index`、`role`、员工、outcome；结果 `results` 由历史按 `index` 重建；`changes` 返工会按 `reworkTargetForChanges(steps, index)` 计算目标并清理目标及之后的结果。
- 版本门禁的 `resumeStatus` 可能是 `ready_delivery`（全部步骤完成后 PM 升级为 `needs_human` 的情形）。

## 3. 规则定义

### 3.1 术语

- `P = steps[0 .. currentIndex-1]`：**已完成前缀**。正常状态机下其每一步都有 `results[i].outcome === 'done'`。
- `T = steps[currentIndex .. end]`：**可编辑尾部**，即当前步骤与后续步骤。
- 不变量：处于可编辑状态时，`currentIndex` 必须是合法下标；`results` 中不得存在下标 ≥ `currentIndex` 的条目。若存在（例如全部完成后再被升级、`resumeStatus=ready_delivery`），说明流程已走完，返回 `TASK_NOT_EDITABLE`（不提供尾部编辑）。

### 3.2 允许的条件

| 条件 | 结果 |
|---|---|
| `status` 为 `pending`，且无 active step | 允许 |
| `status` 为 `needs_human`，且无 active step、无 `results[i] (i >= currentIndex)`、`gate.resumeStatus !== 'ready_delivery'` | 允许；`gate` 与状态保持不变，改完仍需 PM `resume` |
| `status` 为 `active` 或 `delivering` | 拒绝 `TASK_BUSY`；先让 worker 收尾，或用 `superteam_worker_control` 停止（停止后落 `needs_human`）再改 |
| `status` 为 `delivered` / `cancelled` / `ready_delivery` | 拒绝 `TASK_NOT_EDITABLE` |
| 版本自动门禁工单（`version_gate`） | 拒绝 `VERSION_TASK_LOCKED`，与现在一致 |
| 非主 PM 会话 / 员工会话 | 拒绝（沿用现有主 PM 校验；员工无 `superteam_task_update`） |
| `expected_revision` 过期 | `TASK_STALE_REVISION`（现有 CAS） |

### 3.3 允许的修改内容

在 `steps` 上：

- 可以：替换 `steps[currentIndex]` 的岗位；追加步骤；删除 `currentIndex` 之后的步骤；重排 `currentIndex` 之后的步骤；缩短尾部。
- 不可以：修改、删除、重排 `steps[0 .. currentIndex-1]` 的任何岗位；不允许新长度 ≤ `currentIndex`；不允许空流程；长度不得超过现有 `MAX_STEPS`；每个新岗位必须存在且 `assignable`。
- 全新工单（`currentIndex=0`、无历史、pending）的前缀为空，行为与现在一致，仍可整体重写流程。

在 `step_assignees` 上：

- 长度必须与新 `steps` 对齐；前缀部分的员工 UID（含 `null`）必须与修改前完全一致，否则 `TASK_STEPS_PREFIX_LOCKED`。
- `currentIndex` 及之后可改：新追加的位置缺省为 `null`；显式指定的员工必须存在、启用并持有该步骤岗位（沿用 `_normalizeStepAssignees` 校验）；`assignee_employee_uid` 作为当前步骤的快捷写入口，仍要求与当前步骤岗位匹配。
- 即使只改 `step_assignees` 不改 `steps`，前缀部分的指定员工同样不可变；只有当前与后续步骤可改派。这是对现有“已完成步骤也能改派”的收紧，保证前缀与审计一致。

在流程相关的派生字段上：

- 改完把 `assignee_role` 设为新的 `steps[currentIndex]`；把 `assignee_employee_uid` 设为新的 `step_assignees[currentIndex] ?? null`。
- 共同负责人 `co_assignee_roles` 仍独立于流程；当前主负责人变化不自动改共同负责人，读接口按现有合并去重规则把与新主负责人重复的项去掉，合法共同负责人保留。
- `steps`、`step_assignees` 变化推高 revision（沿用现有保存逻辑）。

不允许在同一操作里顺带改变的东西：`history`、`results`（前缀结果保持；尾部断言为空）、`failures`、`gate`、`status`、`type` 对应的其他工单。修改流程不会自动恢复/取消工单，也不会自动重试。

### 3.4 重做与返工语义

- 修改当前步骤岗位后，该下标以前的 `history` 条目保留原 `role`/员工/结果摘要，作为审计记录；`results[currentIndex]` 本来为空，不产生混用。
- 后续 `changes` 的返工目标按**修改后的 `steps`** 计算；已经写入历史条目的 `rework_target` 不变。
- 修改成功后，领取仍按现有状态机与 `currentIndex` 进行；worktree 若已存在继续复用，不因流程编辑而删除或重建。
- 失败计数 `failures` 编辑时不清零；PM 在 `needs_human` 下 `resume` 时按现有逻辑清零。这样“改流程就自动获得新重试次数”不会绕过失败预算。

### 3.5 与工单类型的关系

- 改工单类型只改分类；不自动套用该类型的默认流程。想套用，就把目标流程作为新的尾部 `steps` 显式传入。
- 改类型的默认流程仍只影响之后新建的工单；本设计不提供“批量重写旧单流程”。

## 4. 校验实现位置

1. `TeamStore.updateTask` 的 steps 分支：
   - 移除“仅全新 pending”判断；
   - 校验状态与 `results` 尾部为空不变量（§3.2）；
   - 比较 `newSteps.slice(0, currentIndex)` 与 `task.steps.slice(0, currentIndex)`，不同 → `TASK_STEPS_PREFIX_LOCKED`；
   - 校验长度/岗位，更新 `steps` 并标记字段，联动 `assignee_role`、`step_assignees`、`assignee_employee_uid`。
2. `step_assignees` 分支（无论是否同时改 steps）：在归一化前/后比较前缀与现有值，不同 → `TASK_STEPS_PREFIX_LOCKED`；之后按新 steps 重新归一化尾部。
3. `assignee_employee_uid` 分支：只允许写入 `currentIndex`（保持现有语义），校验其与当前 steps 岗位匹配。
4. `superteam_task_update` 工具描述、Host `updateTicket` 说明改为“可改当前步骤及之后；已完成前缀锁定”，不再写“仅全新 pending”。
5. 状态检查继续保留在 taskUpdate 顶部；成功保存时在现有 `task_updated` 事件之外追加专用 `ticket_flow_updated` 事件，记录：

```json
{
  "event": "ticket_flow_updated",
  "taskId": "T0008",
  "role": "pm",
  "employeeUid": "E0001",
  "from_steps": ["planner", "developer", "tester", "auditor"],
  "to_steps": ["planner", "developer", "tester", "auditor", "auditor"],
  "from_step_assignees": [null, "E0004", null, null],
  "to_step_assignees": [null, "E0004", null, null, null],
  "revision": 7
}
```

> 决定：新增 `ticket_flow_updated` 便于审计检索，同时保留既有 `task_updated`（`fields` 含 `steps`/`step_assignees`），不删除旧事件消费方依赖的字段。

6. 面板与 Host 读取流程时直接用新 steps；工单详情/版本摘要/负责人显示随之刷新。工具与 Host 路径是本次必须交付面；面板是否新增独立的流程编辑控件可另立 UI 项，但不得显示旧流程或引导用户“去新建工单才能改”。

## 5. 验收清单

1. 全新 pending 工单仍可整体修改 steps、step_assignees；现有测试保持通过。
2. 完成第 1 步后（`currentIndex=1`, pending）：可替换 `steps[1]`、追加、删除后续、重排后续；改 `steps[0]`/删前缀/重排前缀 → `TASK_STEPS_PREFIX_LOCKED`；新长度 ≤ `currentIndex` 或空 → `INVALID_ARGS`。
3. `step_assignees`：前缀被改 → `TASK_STEPS_PREFIX_LOCKED`；只在尾部改派、追加步骤缺省 `null` 正常；给新步骤指定不持有该岗位的员工被拒。
4. `needs_human`（含失败次数达上限、`blocked`、评审 `changes` 后返工停在中间）可改当前及之后；`gate` 不变；`resume` 后按新流程继续；`resumeStatus=ready_delivery` 或存在尾部 `results` → `TASK_NOT_EDITABLE`。
5. `active` / `delivering` 改流程被 `TASK_BUSY` 拒绝；`stop` 落 `needs_human` 后可改并 `resume`。
6. `version_gate` 工单仍被 `VERSION_TASK_LOCKED` 拒绝；`delivered` / `cancelled` 被 `TASK_NOT_EDITABLE`。
7. `expected_revision` 过期被 CAS 拒绝；成功修改后 revision 增加；`steps` 变化联动 `assignee_role`、`assignee_employee_uid`，共同负责人校验不出错。
8. `history` 与 `results` 前缀不变；`changes` 返工按新 steps 计算目标（历史里的旧 `rework_target` 不变；`rebuildTaskResults` 不改变前缀）。
9. 审计：`ticket_flow_updated` 记录旧/新 steps 与 assignees、操作员工、revision；普通字段更新行为不变。
10. 类型：改 `ticket_types.steps` 不影响旧单；改工单 `type` 不改 steps。
11. 权限：非主 PM 会话调用被拒；员工工具无修改流程入口。

## 6. 明确不做

- 不重写、删除或重新标注已完成步骤的历史与结果；不支持改“已完成的前缀”。
- 不做流程版本号、审批流、任意 BPM 编辑器。
- 不允许员工（含自主席位）修改流程；不允许在 worker 活跃期间改流程。
- 不在本设计中改变流程与验收标准的归属：验收标准仍由工单字段维护，改流程不等于改验收。
- 不自动把工单类型默认流程应用到已有工单，不批量迁移旧单。
