# 后续方向：从任务列表升级到成熟工单系统

> 状态：第一至三批已落地（2026-12-31）：工单元数据、父子/关联关系、评论持久化、关闭/重开；任务详情（元数据/关系/评论/活动时间线）、主 PM 评论写入、类型/标签筛选；列表/看板切换与保存视图。自定义字段、模板/工作流差异与旧账本迁移仍待后续。
> 记录日期：2026-12-31。
> 来源：鱼鱼提出：任务系统要优化，加入版本等概念，参考成熟工单系统，而不是简单任务列表。

## 1. 目标

在保留超级团队现有“PM 指挥台 + 固定岗位 + 任务账本 + 独立验收 + 版本自主迭代”的基础上，把 `tasks` 从“执行工作包列表”演化成可长期运营的**工单/议题系统**：

- 一个工单有明确类型、状态、负责人、优先级、验收、版本/里程碑、关联关系、评论与活动记录。
- 人能像用 Jira / Linear / GitHub Issues 一样筛选、分派、追踪、归档；Agent 仍然按同一套工单和验收证据工作。
- 版本层（已实现的第一阶段）继续作为工单的计划/发版聚合，不重复维护第二套任务进度。

## 2. 参考哪些成熟系统

不是照抄某一个产品，而是取各家的稳定概念：

| 来源 | 值得借鉴的概念 |
|---|---|
| Jira | Issue Type（需求/缺陷/任务/调研）、工作流、Epic、Version/Release、组件、标签、自定义字段、看板、Sprint、审批与权限、审计历史 |
| Linear | 极简而强的 issue 属性（状态、优先级、assignee、labels、project/cycle）、父子与关联关系、Triage、快速筛选与键盘操作、清晰的 list/board 视图 |
| GitHub Issues | Issue/PR 关联、里程碑、assignee、labels、模板、讨论、关闭原因、活动时间线、自动关闭关键词、公开可追溯 |
| GitLab | Issue board、Epic、Milestone、Issue 与 MR 的联动、严重级别、受控状态流 |

## 2.1 已实现的第一阶段（2026-12-31）

- 任务（工单）新增可选字段：`type`（feature/bug/task/research/chore/epic）、`severity`（blocker/critical/major/minor/trivial）、`labels`（≤20 个）、`parent_id`（父工单，拒绝环）、`relations`（`relates_to` / `duplicates`，非执行关系；执行阻塞仍用 `depends_on`）。创建/更新工具已开放这些参数。
- 评论：每个任务独立的追加式 `.super-team/tasks/Txxxx/comments.jsonl`，由 `superteam_ticket` 的 `comment` / `comments` 读写；评论不改变任务状态与 revision。
- 关闭与重开：`superteam_ticket` 的 `close` 适用于未在执行中的普通任务（`pending`，允许此前已执行部分步骤；或尚未进入待交付的 `needs_human`），关闭原因限 `duplicate` / `wontfix` / `obsolete` / `cancelled`；已交付任务的关闭原因为 `completed`。`reopen` 只能重开通过 ticket 关闭的普通任务，回到关闭前的当前步骤；由 `needs_human` 关闭的会恢复原问题与 `needs_human` 状态。版本关联任务由版本取消统一管理，不能通过 ticket 关闭/重开。
- 阻塞语义：`depends_on` 只在前置任务 `delivered` 后解除阻塞；ticket 关闭（`duplicate` / `wontfix` / `obsolete` / `cancelled`）不会自动放行依赖任务。
- 页面：会话面板与全局页的任务行显示类型、严重级、标签与关闭原因；任务搜索匹配这些字段。

## 2.2 已实现的第二批体验（2026-12-31）

- 详情读取：新增只读 RPC `getTicketDetail`（按会话或 `workspace_id`），返回工单摘要加目标、验收、上下文、步骤、父子/关联/依赖详情、所属版本、评论与最近 100 条活动历史。
- 评论写入：新增 `addTicketComment`，仅主 PM（或具备写权限的主 PM 会话）可写，复用 `superteam_ticket comment` 的追加式 `comments.jsonl` 与事件记录。
- 界面：会话面板与全局页的任务行和聚焦项都提供「详情」按钮；详情弹窗展示元数据、目标、验收、父子/关联/依赖、版本，以及按时间倒序合并的评论与活动时间线。主 PM 面板内可直接发表评论，全局页为只读。
- 筛选：任务列表支持按状态（含已取消）、类型、标签与关键词组合筛选；筛选状态在切换会话或项目时复位。
- 仍待后续：自定义字段、模板/工作流差异、旧账本迁移。

## 2.3 已实现的第三批：看板与保存视图（2026-12-31）

- 视图布局：任务页可在「列表」与「看板」间切换；看板按状态分列（状态筛选生效时只显示所选状态列），列内复用任务卡片、计数与「详情」入口。看板只做展示分组，不支持拖拽改状态。
- 保存视图：主 PM 可将当前状态/类型/标签/关键词筛选与布局按名称保存；同名保存覆盖更新，最多 50 个视图，持久化在 `.super-team/task-views.json`（schemaVersion 1）。
- RPC：Host 新增 `saveTaskView` 与 `deleteTaskView`（要求主 PM 写权限）；`getPanel` 与 `getTeam` 返回 `task_views`，全局页只读应用。
- 校验：保存时校验名称、布局、状态/类型/标签/关键词取值；未知视图删除返回 `TASK_VIEW_NOT_FOUND`；损坏或未知版本的视图文件返回 `TASK_VIEWS_INVALID`。
- 仍待后续：保存视图的共享/排序、看板拖拽状态迁移、自定义字段、旧账本迁移。

共同点：**稳定的工单标识 + 明确状态机 + 关系图 + 活动/评论 + 视图与筛选 + 权限与审计**。不是“字段越多越成熟”。

## 3. 建议的数据与概念方向（未定稿，下一阶段设计时确认）

- 工单主实体：可保留 `task` 存储或改名为 issue/work item；为避免再次两套账，倾向只保留一个主实体，版本项引用它。
- 基础字段：id、title、objective/description、acceptance、type、status、priority、severity、assignee(role/agent)、reporter、labels、version、milestone、parent/epic、due_at、created_at、updated_at。
- 关系：`blocks` / `blocked_by`、`relates_to`、`duplicates`、`parent_of`；现有 `depends_on` 可作为阻塞关系的一种实现，但语义要统一。
- 活动：评论、状态变更、分配、关联版本、门禁/证据、附件或 artifact 链接；不能只留一段最终报告。
- 视图：列表、看板、按版本/状态/负责人筛选、保存视图；先保证人类可读，再谈自定义。
- 工作流：默认一套状态机起步，模板可提供少量差异；不做任意 BPM 流程图编辑器。
- 权限：PM/人类可写，执行岗位按授权写自己步骤的结果；工单的字段编辑、状态迁移与审计沿用主 PM/所有权边界。

## 4. 与当前“版本自主迭代”的关系

- 版本（version）已经是第一批工单聚合层：版本项 1:1 绑定一个执行工单；以后工单类型、关系、评论增强后，版本页直接展示它们。
- 第一阶段不引入两套工单/任务记录；后续先设计迁移，再改存储。鱼鱼已明确：**不需要为了兼容旧账本牺牲新模型；`mygame` 等项目的迁移以后单独做**。
- 自主迭代的 paused/权限/看门狗/发版门禁规则，后续工单系统必须继续遵守。

## 5. 建议分期（等鱼鱼确认后再启动设计）

1. **工单类型与关系**：type、labels、parent/epic、blocks/relates、关闭原因；继承现有任务状态机与独立验收。
2. **协作属性**：评论/活动时间线、assignee、reporter、附件/证据入口、搜索和筛选。
3. **视图**：列表/看板、版本视图、保存筛选；全局页与面板只读优先。
4. **模板与工作流差异**：少量可配置字段/状态，不做任意流程引擎。
5. **迁移**：把 mygame 等旧 `.super-team/tasks` 迁到新 schema；先 dry-run + 备份 + 逐条校验。

## 6. 本阶段不做

- 不把 Jira/Linear 的全部概念一次性搬进来。
- 不做跨项目通用 ITSM、SLA 引擎、公网工单门户或任意审批流。
- 不改变“任务账本为执行真源、版本不另存执行进度”的约束。
- 不在本轮自主迭代实现中夹带工单系统大改；先保证版本自主推进稳定可用。
