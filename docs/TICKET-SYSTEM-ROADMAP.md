# 后续方向：从任务列表升级到成熟工单系统

> 状态：第一至七批已落地（2027-01-01）：工单元数据、父子/关联关系、评论持久化、关闭/重开；任务详情（元数据/关系/评论/活动时间线）、主 PM 评论写入、类型/标签筛选；列表/看板切换与保存视图；看板安全状态流转与视图排序；工单自定义字段定义与任务值校验、展示；自定义字段筛选与保存视图联动；保存视图跨项目共享。模板/工作流差异与旧账本迁移仍待后续。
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

- 视图布局：任务页可在「列表」与「看板」间切换；看板按状态分列（状态筛选生效时只显示所选状态列），列内复用任务卡片、计数与「详情」入口。第四批起，主 PM 面板的看板支持安全的状态流转（见 2.4），全局页仍只读。
- 保存视图：主 PM 可将当前状态/类型/标签/关键词筛选与布局按名称保存；同名保存覆盖更新，最多 50 个视图，持久化在 `.super-team/task-views.json`（schemaVersion 1）。
- RPC：Host 新增 `saveTaskView` 与 `deleteTaskView`（要求主 PM 写权限）；`getPanel` 与 `getTeam` 返回 `task_views`，全局页只读应用。
- 校验：保存时校验名称、布局、状态/类型/标签/关键词取值；未知视图删除返回 `TASK_VIEW_NOT_FOUND`；损坏或未知版本的视图文件返回 `TASK_VIEWS_INVALID`。
- 仍待后续：跨项目共享视图、自定义字段、旧账本迁移。

## 2.4 已实现的第四批：看板状态流转与视图排序（2026-12-31）

- 看板交互：主 PM 会话的面板看板中，可把卡片拖到目标状态列，或使用卡片下方「移动到…」菜单（键盘可达）；目标列不合法或原状态不支持流转时会显示明确提示。全局页看板继续只读。
- 安全流转：`待开始` 可升级为 `待你决定`（填写问题与可选选项，调用 `escalate`）、可关闭（选择 `duplicate` / `wontfix` / `obsolete` / `cancelled`，调用 `ticketClose`）；`待你决定` 可回答并继续（可点选项或填写回答，调用 `resume`，进入 `待开始` 或 `待交付`），非待交付门禁时可关闭；通过 ticket 关闭的 `已取消` 工单可重新打开（原先保留的问题恢复为 `待你决定`）。版本关联工单不能用看板关闭或重开；`进行中` / `正在交付` / `待交付` / `已交付` 由团队流程控制，不能直接拖入。
- 权限与一致性：新增 Host RPC `ticketTransition`（`close` / `reopen` / `escalate` / `resume`），要求主 PM 写权限并沿用任务 revision CAS；面板中这些操作只在可写会话且 Host 版本匹配时显示。
- 视图排序：保存视图支持在主 PM 面板上移/下移调整下拉顺序，持久化在 `.super-team/task-views.json` 的数组顺序；新增 Host RPC `moveTaskView`（主 PM 写入，边界下移返回 `moved: false`）。
- 仍待后续：自定义字段、模板/工作流差异、跨项目视图共享、旧账本迁移。

## 2.5 已实现的第五批：工单自定义字段（2026-12-31）

- 字段定义：新增 `.super-team/ticket-fields.json`（schemaVersion 1，数组即展示顺序），字段含 `key` / `label` / `type` / `options` / `description`。支持 `text` / `number` / `date` / `checkbox` / `select`，最多 30 个字段；键不可变，单选 1–50 个唯一选项。只有主 PM 可通过 `saveTicketField` / `deleteTicketField` RPC 或 `superteam_ticket_fields` 工具（`list` / `save` / `delete`）修改定义；面板的「自定义字段」区提供新增、编辑、删除。
- 任务值：`superteam_task_create` / `superteam_task_update` 接受 `custom_fields`，值按键校验类型；更新是局部 patch，`null` 清空。`panelSnapshot` 返回 `ticket_fields`，任务与 `ticketDetail` / `ticketList` 返回 `custom_fields`。值保存在 `task.json` 的 `custom_fields`，变化会推进任务 revision。
- 界面：主 PM 面板在工单详情弹窗中按字段类型编辑值（走 `updateTicketFields` RPC，`requireWritable` + revision CAS），仅待开始/待你决定的普通任务可编辑；只读视图、版本任务和其他状态只展示。任务行与看板卡片显示字段徽标，关键词搜索同时匹配字段显示名与字段值；全局页保持只读。
- 安全边界：修改字段类型或收窄选项时，会检查所有任务已有值，若会使任一值失效则拒绝（`TICKET_FIELD_INCOMPATIBLE`）；字段仍被任何任务存储时拒绝删除（`TICKET_FIELD_IN_USE`）。文件结构损坏、版本未知、字段非法或键重复一律返回 `TICKET_FIELDS_INVALID`，不静默重建。自定义字段的定义/值与任务更新沿用主 PM 权限和 revision CAS。
- 测试与生效：新增自定义字段存储、Host RPC 权限/CAS、PM 工具与客户端渲染/接线测试；`npm run check` 全量 182 项通过。完全重启 DSH 后在临时 PM 会话完成真机验收：字段新增 `source`（文本）并改名后删除且界面与落盘一致；「客户层级」收窄选项因 T0001 已有值失效被拒（`TICKET_FIELD_INCOMPATIBLE`），删除被 T0001–T0004 引用的「客户层级」被拒（`TICKET_FIELD_IN_USE`）；T0001 详情的单选/勾选/数字/日期/文本五个字段值全部修改成功并落盘（revision 2），列表徽标刷新，面板与全局页搜索字段值都只命中 T0001；待你决定的 T0002 可编辑，已取消的 T0003 与全局页详情只读，全局页没有字段管理区。临时账本与夹具已清理，临时 PM 会话已归档。
- 仍待后续：跨项目共享视图、模板/工作流差异、旧账本迁移。

## 2.6 已实现的第六批：自定义字段筛选与保存视图（2026-12-31）

- 筛选：主 PM 面板与全局页的任务页新增可折叠「自定义字段筛选」，按字段定义生成控件：文本按不区分大小写的包含匹配，单选/日期/数字按精确相等，勾选按是/否（未设置不匹配）；多个字段条件按 AND 组合，并与状态/类型/标签/关键词筛选一起生效；列表与看板使用同一份可见任务结果。
- 保存视图：`filters.custom_fields` 为可选对象，仅在有条件时写入；主 PM 保存/同名覆盖视图时携带当前自定义字段条件，应用视图时恢复控件状态并自动展开；全局页可只读应用；旧视图没有该键时照常兼容。
- 校验与保护：保存时按字段定义校验字段键、类型与值（`INVALID_ARGS`）；读取时忽略指向已删除字段或不再符合定义的条件、保留其余条件，不因过期条件隐藏全部任务。字段类型/选项变更若使保存视图条件失效会拒绝（`TICKET_FIELD_INCOMPATIBLE`），字段仍被任务或保存视图引用时拒绝删除（`TICKET_FIELD_IN_USE`）。
- 测试与生效：新增 2 项存储、1 项 Host RPC 与 3 项客户端测试；`npm run check` 全量 188 项通过。2027-01-01 完全重启 DSH 后真机验收通过：6 个字段的筛选控件均出现；单选+勾选 AND 组合（重点客户+是→仅 T0001；普通客户+否→仅 T0002）、备注包含 vip→T0003/T0004（大小写不敏感）、评分 9.5→T0001/T0003、日期 2027-03-01→仅 T0004；清除筛选恢复 4 个任务。视图「普通客户待跟进」保存落盘 `{customer_tier:"普通客户", follow_up:false}`，改为重点客户+备注客户A 同名覆盖后仍为 W0001 且条件/updated_at 更新；清除后应用该视图恢复控件、自动展开并只显示 T0001。另存「仅 Web」（channel=web，0 / 4）为 W0002；收窄来源渠道选项被 `TICKET_FIELD_INCOMPATIBLE` 拒绝（提示 W0002），删除被 `TICKET_FIELD_IN_USE` 拒绝（提示被保存视图 W0002 引用），字段与两个视图保持不变。全局页可只读应用该视图（恢复条件、只显示 T0001），无保存/删除/上移视图与字段管理控件。临时账本与夹具已清理，临时 PM 会话已归档。
- 仍待后续：模板/工作流差异、旧账本迁移。

## 2.7 已实现的第七批：保存视图跨项目共享（2027-01-01）

- 共享库：在项目 `.super-team/` 之外新增 DSH profile 级共享库 `superteam-shared-views.json`（`~/.dsh` 或 `DSH_PROFILE_DIR` 下），schemaVersion 1，最多 100 个视图；id 为 `S0001` 形式，记录名称、布局、filters（含可选 `custom_fields`）、内部 `origin_root`、公开的 `origin_project` 与 `created_at`/`updated_at`。
- 发布与移除：主 PM 可在面板把当前选中的本地保存视图发布到共享库（`shareTaskView`）；同项目再次发布同名共享视图会更新原记录，其他项目不能覆盖同名（`SHARED_VIEW_NAME_TAKEN`）；`removeSharedTaskView` 只允许发起项目移除自己的共享视图（其他项目 `SHARED_VIEW_FORBIDDEN`）；两个 RPC 都要求主 PM 写权限。共享视图是快照，修改或删除本地视图不会自动同步共享副本。
- 应用：主 PM 面板与全局页的「跨项目共享视图」下拉可只读应用共享视图（状态、类型、标签、关键词与自定义字段条件）；应用时按当前项目字段定义忽略失效的自定义字段条件，其余筛选保留。主 PM 面板有发布当前本地视图和移除自己共享视图的按钮；全局页没有发布/移除控件。
- 测试与生效：新增共享库/跨项目 Store 3 项、Host 1 项、客户端 2 项测试；`npm run check` 全量 194 项通过。本批新增 Host RPC 与读取逻辑需完全重启 DSH 后加载；跨项目真机验收待重启后补记。
- 仍待后续：模板/工作流差异、旧账本迁移。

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
