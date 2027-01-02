# 超级团队 · Super Agent Team

一个通用的 **DeepSeek Harness (DSH) 插件**：让项目拥有可跨岗位的“AI 员工”、各自的长期记忆、自动的岗位交接和可追溯的任务账本。

**核心用法：一个项目 = 一个长期 PM 指挥台会话。** 第一次建好这个会话后，以后所有派活、追问、调整都在同一个会话里完成，不需要为每个小需求重新开会话。PM 会长期记得这个项目的任务、员工记忆和交付记录，并可在后台定时醒来检查待办、主动推进。

> 当前工作版本：`0.4.0`，目标运行环境为 DSH `0.4.0-rc.1`；v0.4 的新界面已在 DSH `0.4.0-rc.2` 上验证。长期 PM、定时值班和员工模型路由有真实模型验证；配置面板入口和左侧全局「超级团队」页已在当前 Desktop 界面出现并完成 UI 自动化点击验证。隔离 Web 中已通过真实 Host RPC 验证数据读取、绑定、员工模型保存、值班控制、只读拒绝和接管流程。截图视觉比对、明暗主题与窄窗口布局尚未完成验收。
> 仓库：<https://github.com/yuyuaqwq/dsh-super-agent-team>

---

## 它能做什么

- **一个项目一个长期 PM**：PM 会话首次处理项目时自动绑定为该项目“指挥台”（会话标题会变成 `PM · 项目名`），长期存在；以后都在这里派活。
- **持续接活的任务队列**：你在同一个会话里不断发新需求，每条需求变成一个任务，按优先级排队推进，直到交付。
- **可配置岗位与员工，而不是临时拉人**：岗位只表示能力与分组；员工才是身份主实体，有永久 UID（E0001 起）、团队唯一姓名、可多选岗位（允许跨岗位）、职责、模型、唤醒、记忆、直聊和信箱。内置项目经理 PM、策划/架构、数值/平衡、开发、测试、审计六个岗位。
- **每个员工可以指定自己的模型**：员工配置里可以单独写 `provider / model / reasoning_effort`，例如 PM 用 DeepSeek、策划员工用 Kimi K3.2 Flash；不指定就继承 PM 的模型。
- **每个员工独立的长期记忆**：保存在工作区 `.super-team/ledger.sqlite` 的员工记忆表，每名员工只有一条逻辑记录，跨会话保留，不同员工之间互不串味，不同项目各自独立；同一跨岗位员工共享一份记忆。
- **统一工具：脚本与流水线**：工具只有一个实体，`kind=script` 是单文件 Node 脚本，`kind=pipeline` 是有序组合，步骤可以调用脚本或其他已发布流水线。两者共享 UID/版本生命周期、输入 JSON Schema、风险、按员工 UID 授权、运行审计和同一个 `superteam_tools` 模型入口；流水线最多 8 步、嵌套最多 5 层，发布时固定步骤工具版本，任一步失败即停。模型只能通过 `list` / `describe` / `call` / `propose` 使用；发布、启停、删除草稿和授权只属于用户。
- **统一员工信箱与上线闸门**：用户留言、工具授权 / 更新 / 撤销、文档共享 / 更新都投递到每个员工的统一信箱 `employee_mail`。Host 唤醒前本地查信箱、不额外调模型：`immediate` 立即唤醒，`digest` 只随工作唤醒优先展示，`silent` 不主动打扰；有未确认邮件时不能领取工作。工具按需 `list`，员工只在判断有用时把通知记进自己的记忆，新授权不会自动灌进记忆或工作包全量清单。主 PM 面板新增只读「信箱」页签，可查看每位员工的全部邮件并按员工和状态筛选。
- **员工文档系统**：每位员工有自己的分层文件夹和文档，文档与文件夹必须归属员工 UID，员工只能管理自己名下的内容；可把文档只读分享给其他员工。文档默认私有，主 PM 面板有「文档」页签，用可展开的目录树按员工和文件夹浏览，主 PM 可代任意员工管理；分享/更新只给对方信箱投递摘要与资源引用，正文不放进邮件。
- **新员工入职信**：后续增加的员工会收到一封 `employee_joined` 入职信（`digest`，首次领取工作前需要 ack，不单独唤醒）。信里说明姓名、UID、岗位、主 PM，以及如何用 `superteam_employee_chat` / `superteam_tools` / `superteam_documents` / `superteam_mailbox` 查看可用资源和入口；初始建团队和模板批量创建不发。长期记忆只能通过工具更新，不能写成项目里的记忆文件。
- **事件驱动的自动交接**：子代理完成后 DSH 唤醒 PM；PM 自动领取下一步并派出下一个岗位：
  `策划 → 开发 → 测试 → 审计 → PM 交付`。
- **独立验收**：测试/审计是单独岗位，使用真实文件、命令和测试结果作为证据；不通过会把证据打回开发。
- **卡住有上限**：同一任务连续失败达到阈值会停下来向你提出一个具体问题；你的回答会让任务继续。
- **主动值班（后台定时唤醒）**：你明确说“长期跟进这个项目”后，PM 用 `superteam_tick` 给这个长期会话挂上唯一的周期调度；有用户已派的任务就推进，没有就极简收尾，不产生新的任务。
- **单任务写入互斥**：同一项目同一时间只允许一个任务处于执行中，避免多个 Agent 同时改同一个仓库。
- **PM 是你唯一的接口**：只有三种消息会作为正式结果出现——需要你决定、真实阻塞、最终交付。后台检查和工作过程默认保持极简。
- **内置配置面板**：从会话输入框下方打开，可查看项目、主 PM、岗位分组员工、员工资料（UID、姓名、岗位、职责、模型、唤醒、记忆、直聊、信箱）、值班状态与任务队列；主 PM 会话可新增/编辑员工、绑定/接管指挥台和管理值班，其他会话只读。工作区还没有团队账本时，面板里提供「快速创建团队」一键新建超级团队会话并绑定 PM。
- **左侧全局「超级团队」页**：从左侧栏进入，自动列出当前 DSH profile 中已初始化 `.super-team/` 的工作区；只读查看每个项目的概况、岗位分组员工、员工详情/工作记录/长期记忆、值班和任务，并可一键跳到主 PM 会话。所有修改仍回到主 PM 会话完成。
- **团队模板，不增加 DSH 预设**：内置通用、软件研发、游戏开发、美术、快速修复、研究六套编制；套用模板时更新岗位能力和默认流程，新岗位自动创建默认员工，已有员工保留职责、模型和记忆。DSH 预设列表始终只有原本的「超级团队」与执行角色两个。
- **员工直聊窗口**：每名员工可以有一个独立的长期对话窗口，直接找该员工说话，不经过 PM、不消耗 PM 上下文；窗口读取该员工自己的长期记忆、工作记录和验收证据，不新增 DSH 预设。员工空闲时才能直聊；工作中可以留言或经确认强制拉会，默认不打断、不实时塞话。
- **多员工会议**：从超级团队面板的「拉会」选择 2–5 名员工，由 PM 主持、各员工临时代表并行发言，PM 汇总会议纪要。默认不打断在岗工作；可选择强制中断在岗员工后再参会。
- **员工 UID 与唯一姓名**：每名员工由系统分配永不复用的 UID；姓名在团队内唯一（去首尾空格后忽略大小写），改名不改 UID。工单与版本显示“岗位 · 员工”，筛选同时支持岗位与员工。
- **每员工自主唤醒**：员工可单独开启自主唤醒；Host 只在轮到他/她、席位空闲且确有可执行步骤时唤醒它，由它自己 claim/complete 自己有资格的步骤，不创建任务、不改步骤或交付。定时间隔只做冷却/补漏，空闲不调用模型。默认关闭，开启前需要该员工已有直聊席位；持有 pm 岗位的员工不能启用。
- **派活到员工会话（不走子代理）**：员工配置里可单独勾选 `dispatch_via_chat`。勾上后该员工的待办步骤不再由 PM 派临时子代理，而是由 Host 直接发到其绑定的直聊席位（消息标题【员工会话派活】）：保存员工、工单/版本变化或员工完成步骤后会立即触发派活，15 秒扫描只做兜底；新的待办步骤不受 `wake.every_minutes` 冷却，同一待办步骤不会重复发。员工在会话里自己 `superteam_employee_work(action="claim")` 并以 `employee-seat` 身份完成；不要求开启 `wake.enabled`（自主唤醒仍独立控制定时/邮件的主动唤醒）；若员工还没有直聊席位，保存时（Panel 的 `saveEmployee` 或 `superteam_employees`）会自动创建一个 `superteam-worker` 会话、绑定并注入员工上下文（不发 kickoff、不消耗模型轮次），无需先手动打开「找 TA 聊聊」。PM 对这类员工的步骤调用 `superteam_claim` 会报 `EMPLOYEE_CHAT_DISPATCH`，不要派 `subagent`；持有 `pm` 岗位的员工不能使用该选项，关闭员工时该标记会一并清零。
- **多仓库项目**：项目根目录是共享协调区（`.super-team` 账本、员工、记忆、版本）；成员 git 仓库放在项目根目录内，用 `superteam_repos`（list / add / update / remove / set_release）注册，`main` 默认指向项目根目录 `"."`。每张工单至少属于一个仓库：`repo_id` 是主仓库（缺省 `main`，也是 worker 的 cwd/worktree），可选 `repo_ids` 让一张工单同时改多个仓库（最多 8 个）；`write_scopes` 相对各自仓库根。claim 为每个涉及仓库各建一个独立 worktree，每个 `done` 步骤自动 checkpoint 到任务分支（不 push）；最后一步完成后，每个仓库进入自己的串行 Git 合并队列，在隔离临时 worktree 里合入最新主线并运行该仓库的 `integration_command`，成功才推进 main（逐仓串行，不做跨仓事务）。中途失败会回到可返工状态，所有仓库都集成成功才算合并完成。仓库注册表保存在 `.super-team/config.json` 的 `repos`（主仓库始终存在，不能删除或禁用），主 PM 面板「仓库」页签可增删改、设置发版仓库。项目根目录本身可以不是 git 仓库，此时新工单必须显式指定已注册仓库。跨仓库需求可以用一张多仓工单，也可以拆成父子/依赖工单放进同一版本；版本发版门禁在配置的 release 仓库（默认 `main`，可用 `set_release` 更换）执行，发版记录逐仓主分支 SHA。
- **仓库访问权限与工单尾部改流程**：每个仓库带 `access: { read, write }` 岗位矩阵（写权限自动包含读权限；`pm` 对所有仓库默认只读，写仓库需显式授予；新建成员仓库默认只给主 PM 只读，未显式配置的存量仓库沿用默认开放）。员工有效权限是所持岗位的并集；领取、派发、自主唤醒和面板候选都要求员工对工单全部仓库至少有 `read`。员工与 PM 的文件工具按路径所属仓库（嵌套仓库取最长根）拦截读/写，目录搜索若包含无权限仓库会直接拒绝；Shell 级读隔离仍是二期边界，详见 [仓库访问权限设计](docs/DESIGN-REPO-ACCESS.md)。主 PM 还可在无 active worker 的 pending/needs_human 工单上修改当前步骤及之后的流程（已完成前缀和其指定员工锁定，仍走 revision CAS，并写 `ticket_flow_updated` 审计事件），详见 [工单流程编辑设计](docs/DESIGN-TICKET-FLOW-EDIT.md)。
- **版本计划与自主迭代**：用户可一次性授权“按版本队列自主推进”。版本只通过 `ticket_ids` 引用已经存在的真实工单；激活不创建也不复制工单，所有引用工单交付后 Host 自动创建唯一的发版门禁任务，门禁交付后进入待发版，PM 写发版记录并标记已发版，再继续下一版。**发版前（planned / active / verifying / release_ready）都可以继续改计划、增删工单**：改动范围、目标、标准、标题或标签会作废并重建发版门禁，不必取消重建版本；终态 released / cancelled 才只读。**版本工单上限可调**：项目设置 `maxItemsPerVersion`（`superteam_team_settings` 的 `max_items_per_version`，1–50，null 回到迭代策略）提供默认值，单个版本还可在 `superteam_version` create / update_plan 里用 `max_items_per_version` 覆盖；活跃版本可升高上限并继续加票，降低到当前票数以下会被拒绝。大史诗可以只做未挂版本的父票，子任务各自挂进版本。**已取消版本可以清理出列表**：只有 `cleanup`（`confirm=true`，面向用户明确确认过的记录）会移除记录，保留完整审计快照；它自动解绑该版本遗留的终态发版门禁工单，拒绝仍有活跃任务/迭代引用的记录，并保留版本号水位与授权内已激活次数。取消版本只解除引用并取消未完成的 gate，不取消普通工单（普通工单退回需求池）。未挂版本的工单只留在需求池（`iteration.backlog` 单独计数），不能 claim、派发或唤醒员工；要开工必须先挂进 planned 版本并激活，否则 `claim` 报 `TICKET_NOT_VERSIONED`。但未挂版本不等于账本无进展：PM 或有资格的员工可用 `superteam_task_progress` 记录策划预研交付、阻塞原因和待挂版本，条目写入工单 `prework` 并在状态/详情可见，也不会改变工单状态。默认 `queue_only`（只跑已排版本），可选 `goal_autonomous`（队列空时由 PM 在授权内提出下一版）；支持就绪即发、周更火车、里程碑门禁三套策略，人工审批发版、暂停/恢复、预算上限、看门狗与取消版本。插件内的“已发版”不等于 push/部署；外部动作仍需用户明确批准。详见 [设计稿](docs/ITERATION.md)。
- **统一工单与类型**：需求、缺陷、任务、调研、杂项、史诗以及项目自定义类型都使用同一种工单实体；`type` 从项目 `ticket_types` 注册表读取，每种类型带一个默认流程和可配置的主题色 `color`（内置 bug 默认 `developer → tester → auditor`，特征/任务跟随项目默认流程；内置类型的默认色分别为 success/error/accent/violet/idle/warn，自定义类型默认 teal）。工单记录流程岗位 `reporter_role` / `assignee_role`，以及员工维度 `reporter_employee_uid` / `assignee_employee_uid` 和与 steps 对齐的 `step_assignees`（指定某步则仅该员工可领取；未指定时同岗位启用员工都可领取）。`co_assignee_roles` 仍保留为额外共同关注岗位（最多 8 个，不改变当前步骤领取资格）。可见的负责人列表同时按岗位和员工展示/筛选。模板会携带自己的工单类型、默认色和默认流程；主 PM 可在面板或通过 `superteam_ticket_types` 管理自定义类型。普通工单（包括被版本引用的）仍可编辑、关闭和重开，只有自动生成的发版门禁工单被版本层锁定。`superteam_task_create/update`、`superteam_ticket` 和员工直聊的 `superteam_employee_chat` / `superteam_ticket_submit` 共同构成工单入口：员工可以以本人 UID 提交需求单或 Bug 单，并在 `activity.assigned_tickets` / `reported_tickets` 中查看名下与提交的工单。
- **任务隔离与并行机制**：所有任务步骤（PM 派发或自主员工领取，无论串行还是并行）都在各自的 git worktree/分支执行，后续步骤与返工复用同一任务工作树。`maxParallelWorkers` 只控制并发数：默认 1 时仍隔离、任务逐个执行；用户明确要求后可用 `superteam_team_settings` 开启 2–8 个 active，并配置回归命令。写范围默认 `writeScopeMode="strict"`（目录/文件硬锁保留，重叠加锁），也可显式切到 `"advisory"` 乐观并行并在 claim/status 提示重叠路径；真正必须串行的少数资源用 `exclusive_scopes`。tester 与 auditor 默认分属 `qa`、`audit` 两个可配置容量资源池，不再共用一个互斥量。每个 done 步骤自动 checkpoint；最后一步进入每仓库串行 Git 合并队列，在隔离临时 worktree 运行 `integration_command`，成功才推进 main；文本冲突或回归失败保持 main 不变、把冲突文件/日志返回责任任务并自动回 developer 分支继续解决，其它队列项继续尝试。主工作区不相关的本地改动不阻塞领取或集成；非 git 仓库仍拒绝领取。

---

## 安装

要求：**DeepSeek Harness `0.4.0-rc.1` 或兼容的 0.4.x**，支持子代理与定时任务。

### 方式 A：本地目录安装

1. 打开 DSH 的 **Plugins** 页面，选择安装本地插件/添加插件，然后选中本项目目录：
   `C:\Users\yuyu\Desktop\dsh-super-agent-team`。
2. 安装完成后，在「插件」列表里确认 **超级团队** 已启用。

非 Desktop 的自定义 profile 也可以用命令：

```bash
dsh plugin --profile <你的profile名> add link:/绝对路径/dsh-super-agent-team
```

或直接从 GitHub 安装：

```bash
dsh plugin --profile <你的profile名> add github:yuyuaqwq/dsh-super-agent-team
```

> 本包零运行时依赖，无需构建，也不需要 `npm install`。
> Desktop 的 `desktop` profile 由 Electron 独占管理；在 Plugins 页面安装，不要强行用 CLI 改它。
> 安装或更新后，请完全退出并重新打开 DSH：Host RPC、会话预设和浏览器面板都以重启后加载的代码为准。实测桌面 profile 中以 `link:` 安装的本包，其 Host 行在更新后会由插件管理器报告 `restart-required`（`unmanaged-plugin`），运行中的旧进程不会自动切换到新 RPC；如果任务页提示「正在运行的 Host 插件代码尚未更新」，重启 DSH 即可。若新会话预设列表还没出现「超级团队」，也请重新打开一次 DSH。

### 左侧全局「超级团队」页

左侧导航「超级团队」位于「记忆宫殿」下方，折叠侧栏后同样保留图标入口，也支持 DSH 自带的取消固定 / 更多菜单。它打开的是一个不依赖当前会话的项目列表与项目概览页：

- **项目列表**：根据 DSH 工作区注册表，自动列出已初始化团队账本（`.super-team/config.json`）的工作区，不另外维护项目名单。每张项目卡显示项目名、工作区路径、主 PM 在线状态、值班状态、工单总数、岗位数和员工数。
- **只读查看**：选中项目后查看项目概况、值班、工单、版本，以及按岗位分组的员工。点开员工可查看 UID、姓名、所属岗位、职责、模型、唤醒、工作记录、长期记忆、直聊绑定和信箱留言。
- **打开 PM 面板**：项目已绑定主 PM 时，点击「打开 PM 面板」会切换到该 PM 会话，并自动展开「超级团队配置」面板；所有修改和详细操作都在该会话内的面板完成。

这个全局页不是第二套操作面板：它不提供绑定、接管、员工编辑、值班开关、工单或视图操作，避免绕过「一个项目只有一个主 PM 会话」的写入校验。详细操作请在主 PM 会话的配置面板完成。

### 会话内配置面板

在会话输入框下方选择「超级团队配置」。面板顶部固定显示项目名称和当前指挥台状态，下面按「概况 / 工单 / 版本 / 员工 / 岗位 / 工具 / 文档 / 信箱 / 模板 / 值班」分区组织（版本页标题是「版本发布」）：

工具、文档、信箱、版本、模板这些页签的数量会在面板打开时通过轻量统计直接显示，不必先点进页签；详细列表、源码、正文和模板内容仍在进入对应页签时才加载。

- **概况**：项目目标、主 PM 指挥台和当前焦点任务。
- **工单**：查看各状态工单数量和列表；支持搜索、按状态/类型/岗位/员工/标签/自定义字段筛选，列表与看板切换，保存/排序/跨项目共享视图，以及看板安全流转。工单行和详情同时显示流程岗位与具体员工；需要你决定的工单会直接显示问题；新建工单时可为每个步骤指定员工（不指定时同岗位启用员工都可领取），也可多选共同关注岗位。
- **版本**：展示自主迭代、当前版本、交付进度、发版门禁、审批与发布记录。版本引用的都是真实工单；工单行同样显示负责人两层信息。主 PM 可在这里管理版本和审批状态。
- **员工**：只维护员工名册，平铺列出每名员工的 UID、姓名、岗位标签、状态、模型路线、工作统计和操作；可新增、编辑、停用员工，维护唯一姓名、所属岗位（多选）、职责、模型、唤醒和启用状态；点员工进入详情可查看当前工作、历史记录、长期记忆、直聊和信箱。不再按岗位分组显示卡片，岗位管理也不会混进来。移除员工岗位或停用时会检查进行中的任务。模型从 DSH Model 目录下拉选择，可选推理强度；不指定就继承 PM 模型。
- **岗位**：只维护岗位能力、默认流程和岗位列表（名称、id、是否可执行、员工数量、编辑/删除）；新增岗位自动创建默认员工，删除时显示员工占用、未交付任务或活跃版本策略等阻塞原因。职责、模型、唤醒、记忆、直聊和信箱仍归员工，不在岗位页配置。
- **工具**：上传/新建或编辑草稿时选择类型：脚本（来源代码或 `.mjs/.js/.txt` 文件，风险/超时）或流水线（从已发布工具中选择步骤并填输入模板 JSON，可套脚本或流水线，最多 8 步、5 层嵌套）。可查看源码或步骤、输入 schema，二次确认后发布或删除草稿；已发布工具可启用/禁用、查看版本与源码/步骤、按员工勾选授权（勾选即保存，取消即收回）；下方显示最近 50 条调用记录（含拒绝、失败、超时、耗时、输出摘要和流水线步骤 run id）。主 PM 会话可编辑；其他会话可以打开工具页 **只读查看**工具、源码/步骤、授权和运行记录，不能上传、编辑、发布、启停或授权。
- **文档**：左侧是「全部员工 → 员工 → 文件夹 → 文档标题」的可展开目录树：默认选中「全部员工」查看全部文档；员工和文件夹默认展开，可逐级折叠。点击员工或文件夹按该范围过滤，文件夹会包含其子文件夹里的文档；点击文档标题，右侧上方是独立的文档信息框（标题、操作、所有者、版本、文件夹、只读共享与修改时间），下方是独立的 Markdown 阅读区；正文不再嵌套在信息卡片里，也不再限制在 560px 高度内，而是随面板整体滚动，并支持标题、列表、待办、代码块、引用、表格、链接和图片。原始 HTML 按文本显示，危险链接不可点击；信息框可「返回列表」。主 PM 可新建/编辑/删除文档、新建/重命名/移动/删除文件夹（最多 5 层），新建时在表单里选择归属员工，并勾选共享给哪些员工；其他会话只读查看。文档和文件夹只能挂在指定员工名下，既有文档的归属不可更改，员工工具只能管理自己名下的内容。
- **信箱**：只读查看每位员工的统一信箱。可按员工筛选，并按「全部 / 未读 / 已读 / 待确认 / 已处理」过滤；列表收起时显示摘要预览，点击「展开邮件」可看完整正文、所属员工、类型、来源、唤醒策略、关联资源、创建/已读/确认时间以及邮件附加数据（payload）。此页不会修改员工的已读、待确认或已处理状态，也不调用模型。
- **模板**：查看、预览、套用、复制、编辑和删除团队模板；模板定义岗位能力、默认流程和默认员工种子，套用不会覆盖已有员工的职责、模型、记忆或直聊。
- **值班**：查看值班状态、检查间隔和下次触发，启用、暂停或取消长期值班。

面板打开时按各分区内容测量高度，切换分区不跳动；按住顶部标题栏可以拖动。面板读取账本和产物，查看操作不调用模型。

使用「超级团队」预设的主 PM 会话可以绑定或接管指挥台、管理员工/岗位、绑定员工直聊、启用/停用/选择主 PM 和值班调度。员工私有数据（记忆、直聊、信箱、文档和文件夹）只归员工 UID，不归岗位；普通会话和副 PM 会话只读。

### 团队模板（不新增 DSH 预设）

DSH 中始终只有 `superteam`（PM）和 `superteam-worker`（执行员工）两个预设；美术、游戏、软件等团队种类是插件内的模板数据。

- **内置模板**（只读）：通用、软件研发、游戏开发、美术、快速修复、研究六套编制。模板把岗位能力、默认流程和默认员工职责/模型种子一起保存；模型偏好不可用时会回退并在预览中列出。
- **自定义模板**：可从当前团队另存或复制模板，编辑岗位名称/可执行性、默认流程和默认员工种子。自定义模板保存在用户级模板库（默认 `~/.dsh/superteam-templates.json`）。
- **套用口径**：没有任何任务的项目按模板替换岗位编制与默认流程；已有任务的项目只合并新增岗位、更新同名岗位的名称/可执行性并设置默认流程。失去全部岗位的旧员工会停用，但保留 UID、记忆、直聊和信箱；新岗位自动创建默认员工。已有员工的职责、模型、记忆不会因模板套用而改变。仍被未交付任务引用的岗位会保留为可执行并给出警告。
- **权限与预览**：普通/副 PM 会话可查看预览；套用、另存、编辑、删除模板需要主 PM 权限。预览显示岗位增删、默认流程变化、模型回退和任务引用提醒。

### 员工直聊

「员工直聊」让用户直接找某名员工说话，不经过 PM。它使用现有的「超级团队执行角色」预设作为运行壳，不新增 DSH 预设；会话绑定在 SQLite `employee_chats` 表。

- **入口**：在主 PM 面板的「团队」页签，员工行上有「找 TA 聊聊」。每名员工（主 PM 除外）有一个长期窗口，标题使用“岗位 · 员工姓名”（例如 `测试 / 验收 · 山茶`），不包含项目名；第一次点击会在项目工作区新建一条执行角色会话、自动绑定、自动发出【员工直聊开始】让员工读取自己的职责/记忆/记录并回应。之后再点会打开同一个窗口并刷新为当前岗位/姓名。主 PM 员工使用主 PM 指挥台，不建立普通直聊。
- **员工知道什么**：直聊会话读取该员工自己的 UID、姓名、全部岗位、职责、长期记忆、近期工作记录和未读留言；不会读取主 PM 或其他员工的私有记忆。员工可以跨岗位，但所有步骤都读同一份员工记忆。
- **模型与旧会话修复**：直聊会话使用员工配置的模型；只有员工模型为空时才继承默认/PM 模型。新建直聊、重置直聊或打开空闲的已有直聊时会把员工模型应用到该会话，不中途切换已有运行会话。直聊绑定如果指向了错误 preset、被归档或丢失，打开时自动新建/改绑并按需归档旧会话。
- **空闲与忙碌**：员工空闲时可直接聊。若该员工正在执行 PM 派发的 worker 步骤，员工自己的直聊席位仍可查看记录但输入区会被提示/留言替代：可以留言，或经确认「强制拉他开会」。若员工自主席位在跑，直聊输入区会被覆盖，只能留言或强制拉会。留言以 `immediate` 邮件进入统一信箱：员工正在执行时不打断当前步骤，空闲且开启自主唤醒时 Host 会唤醒处理；留言不会自动写入记忆，只有在员工 `ack` 并填写 `memory_note` 时才记下。
- **强制拉会**：确认后把当前 active 步骤中断为 `needs_human`（记录原因与反馈），取消正在运行的子代理或员工席位，再打开直聊。会后在 PM 指挥台用 `superteam_resume` 重试/暂停。这是硬中断，不会回滚已写文件；任务 worktree 中的半截改动会保留。
- **权限边界**：直聊不能领取、完成、交付或修改任务，也不能修改员工/岗位、值班或 PM 绑定。只有用户明确要求时才允许 `superteam_employee_chat(action="remember")` 追加员工记忆，或用 `replace_memory` 写回整理后的全文；两类操作都不改任务账本。
- **重置上下文 & 整理记忆**：在 PM 指挥台或员工直聊会话的配置面板标题栏点击「重置上下文&整理记忆」并确认。先让对应员工读取完整记忆并写回整理结果，Host 确认写回后才新建空白会话并改绑；旧会话归档保留。员工直聊会新建 `superteam-worker` 会话并自动发【员工直聊开始】；主 PM 员工会新建 `superteam` 会话、迁移 PM 指挥台和原有值班，并自动发【PM 指挥台新会话】。PM 有 active/delivering 任务、会话仍回复、整理超时或未写回时拒绝/中止且不重置。
- **会话丢失**：员工记忆、记录和直聊绑定在 SQLite 账本里仍在；窗口本身是 DSH 会话，手动删除后重新打开会重建绑定，旧会话归档记录保留。

### 多员工会议

在项目会话的「超级团队」面板点击「拉会」，选择 2–5 名员工并填写主题。Host 以 PM 会话为父级，为每名员工启动临时会议代表（`superteam-worker` 子代理，使用该员工配置的模型）；每名代表拿到的材料只包含其自己的职责、长期记忆和近期工作记录，并被要求只发言、不调用工具、不领任务、不改文件或记忆。

- 所有代表并行运行；原始发言写入 `.super-team/meetings/<meeting-id>.md`，同时把参会员工与发言发给 PM 整理纪要。
- 面板显示原始发言、失败原因、被中断员工和记录路径，并可跳到 PM 指挥台。默认不中断任何在岗工作；勾选「强制中断在岗员工后参会」并确认后，Host 只对当前确实在岗的选中员工执行中断并取消 worker/席位，任务转 `needs_human`。
- 会议不是任务，不计任务步骤/交付，不自动写记忆；参会临时代表不是员工直聊席位，也不是正在运行的 worker。

### 员工 UID、姓名与岗位

- 每名员工有永久 UID（`E0001` 起递增、永不复用）；新建后不可修改。PM 也占用一个员工 UID，主 PM 由 `office.pmEmployeeUid` 指定。
- 姓名在团队内唯一（去首尾空格、NFKC 归一化后忽略大小写）；重名返回 `EMPLOYEE_NAME_IN_USE`。改名不改 UID，也不清空记忆、直聊或信箱。
- 一名员工可以有多个岗位（跨岗位）；岗位只是能力标签与分组，不再有职责、模型、唤醒、记忆、直聊、信箱或 codename。
- 工单/版本行显示“岗位 · 员工”，筛选同时支持岗位与员工；员工页按岗位分组，同一员工可出现在多个分组下。
- 员工直聊标题使用岗位 + 员工姓名（如 `策划 / 架构 · 听澜`），不含项目名；员工改名或换岗位后标题会更新，打开已有直聊时也会按当前姓名/岗位刷新旧标题。主 PM 员工没有普通直聊，使用项目指挥台会话 `PM · 项目名`。

### 每员工自主唤醒

每名员工可单独开启自主工作，默认全部关闭；开启前必须有该员工的直聊绑定（自主唤醒依赖该员工的长期直聊席位），否则拒绝并提示 `EMPLOYEE_CHAT_REQUIRED`。持有 pm 岗位的员工不能启用员工唤醒，PM 长效值班仍用 `superteam_tick`。

- **领取范围**：员工席位收到【员工自主唤醒】后调用 `superteam_employee_work(action="claim")`，只能领取自己有资格领取且未被指派给别人的当前步骤。默认单 active 时遵守全局队列，但仍进入该任务的独立 worktree；开启并行后可在容量、写范围和资源锁允许时领取。一次唤醒只做一个步骤，完成后用 `superteam_employee_work(action="complete", expected_revision=...)` 提交真实 summary/evidence。它不能创建任务、改步骤/优先级、修改其他员工、或替 PM 交付。
- **PM 与新步骤**：若员工已开启自主唤醒且该步骤只能由该员工执行，PM 的 `superteam_claim` 会返回 `AUTONOMOUS_EMPLOYEE` 并拒绝代领；PM 仍负责建任务、处理 needs_human、最终交付及其他可派发步骤。
- **唤醒与费用**：Host 每 15 秒扫描工作区兜底（只读状态，不调用模型）；保存员工、任务/版本变化、员工完成步骤等事件会立即触发扫描。只有员工在线且空闲、有该员工可领取的步骤、通过并行容量/写范围/资源检查时才注入【员工自主唤醒】或【员工会话派活】。`every_minutes`（5–1440，默认 30）只做普通自主唤醒的重复冷却/补漏，不会阻塞 `dispatch_via_chat` 的新待办步骤。空闲员工不消耗模型。
- **当前边界**：Host 只能唤醒已经在线的员工直聊席位；DSH 重启后员工席位未恢复/未打开时不会自动上线，需要先打开一次该直聊。一个员工不能同时领取两个席位步骤；跨岗位员工的两个岗位步骤共用同一份记忆和并发上限。

### 任务隔离、并行安全与 Git 合并队列

隔离与并发分开：所有工作步骤都在独立 git worktree 中执行，`maxParallelWorkers` 只决定能同时运行多少任务。默认 `maxParallelWorkers=1` 时任务逐个执行但仍各自隔离；用户在 PM 会话里明确要求并行时，用 `superteam_team_settings(action="set", max_parallel_workers=2..8, integration_command="...")` 开启并行并配置回归命令；设置也可以直接写 `.super-team/config.json` 的 `settings`。

- **启用条件**：领取任何工作步骤都要求该工单所属仓库（`repo_id`）是 git 仓库根目录；项目不是 git 仓库或 worktree 创建失败时返回 `WORKTREE_UNAVAILABLE`，不回退到共享项目根。主工作区里有不相关的本地改动（已跟踪或未跟踪）不阻止创建 worktree 或集成；若这些本地改动会被合入文件覆盖，Git 的 fast-forward 会拒绝并保持 main 原状。`maxParallelWorkers > 1` 时必须配置 `integrationCommand`，否则设置被拒绝；单并发不要求回归命令。
- **任务隔离**：每个任务在首次 claim 时从当时主线 HEAD 创建独立分支和 worktree（`.super-team/worktrees/<taskId>`，本地 `.git/info/exclude` 忽略该目录），同一任务后续步骤与返工复用同一个 worktree/分支。PM worker 的 `subagent` 工具自动把子代理 cwd 设为该 worktree；自主岗位席位 claim 后由 worker 工具切换工作目录，完成后切回主工作区。项目不要求在集成前保持干净，集成在隔离临时 worktree 中构造结果。员工直聊席位不执行任务时是只读的，只有领取任务进入 worktree 后才可写。
- **工作树查询与回收**：`superteam_worktrees(action="list")` 列出任务 worktree 的目录是否存在、是否有未提交/未跟踪改动、任务状态、revision、集成状态、已清理标记和清理错误；默认省略已清理记录，可用 `include_removed=true` 查看历史。`action="cleanup"` 按 `task_id` 与 `expected_revision` 回收目录并保留分支和提交；活动/交付中任务拒绝，脏工作树必须先 `archive_changes=true`（把当前改动提交为该任务分支上的清理快照）或 `discard_changes=true`（丢弃改动，需用户明确确认）。交付仍会尝试清理已集成的 worktree；若已清理，交付会跳过删除并记录 `already_removed=true`。清理过的非终态任务再次 claim 时，会从保留的分支恢复同一路径的 worktree。
- **多 active**：`settings.maxParallelWorkers` 控制同时 active/delivering 的任务数（1–8，默认 1）；`settings.roleConcurrency` 可按岗位再收紧配额（如 `{"developer":2,"planner":1}`，未写岗位用全局上限）。PM 的 `superteam_claim` 在容量内可领取多个任务；`superteam_status` 的 `parallel` 给出 `effective_max`、`running_count`、`write_scope_mode` 和 `resource_pools`，`ready[].can_claim` 反映当前是否能领取（含依赖/配额/写范围/资源池检查）。autonomous 岗位席位也走同一容量，且同一个席位不能同时领取两个步骤。同一任务重复领取仍被 `TASK_ALREADY_ACTIVE` 等保护拒绝。
- **任务依赖**：`superteam_task_create` 可传 `depends_on`（现有任务 id 列表）；依赖任务全部 delivered 前不能 claim。新任务只能依赖已有任务，因此依赖图天然无环；`superteam_status` 的 `ready[]` 带 `depends_on` 与 `dependencies_ready`。
- **写范围：strict 硬锁保留，可切 advisory**：`settings.writeScopeMode` 默认 `"strict"`，保留原来的目录/文件硬锁：同仓库活跃任务的写范围重叠时不能同时领取（错误 `WRITE_SCOPE_LOCKED`）。显式改成 `"advisory"` 后允许重叠任务并行，并在 `claim` / `status` 的 `overlapping_write_scopes` 中返回重叠任务与具体路径，由后续 Git 合并队列尝试自动合并。两种模式下空 `write_scopes` 都不再隐式锁整个项目；通配符/绝对路径/`..` 仍保守地作为整项目重叠信号。部署等真正必须串行的少量资源用任务级 `exclusive_scopes` 声明；含通配符等不确定路径不再被猜成锁。写范围在任务未集成期间持续参与冲突预测，成功集成后释放。
- **资源池**：`settings.resourcePools` 取代旧的全局角色互斥，默认 `qa = { members: ["tester"], capacity: 1 }`、`audit = { members: ["auditor"], capacity: 1 }`，tester 与 auditor 不再共用一把锁。角色在池里时按容量占用槽位（`capacity` 可配 1–maxParallelWorkers），池满返回 `RESOURCE_LOCKED`；任务声明 `exclusive_scopes: ["qa"]` 要求整个池空闲，用于高风险检查/战斗测试等独占槽。传 `resource_pools: {}` 可关闭池；`roleConcurrency` 仍是岗位级并发上限。
- **检查点与隔离合并**：每个非最终步骤 `done` 时，Host 自动把该任务 worktree 的改动提交为任务分支上的 checkpoint（不 push），记录 `checkpoints`；`worktree.checkpoints` 保留历史。最终步骤 `done` 时，Host 提交任务分支、进入该仓库的单一串行合并队列（`superteam_merge_queue(action="status")` 可查看每条目的 task base、当前 main base、merge commit、回归日志与失败原因），在隔离的临时 detached worktree 中把任务分支合并到最新 main，并在那里运行 `integration_command`（可写完整测试+审计链，超时 `integrationTimeoutMs`，默认 5 分钟）；只有成功后才 fast-forward 真实 main 并进入 `ready_delivery`。多仓库各排各的队。部署、重启等生产运维仍走外部串行授权，不在代码合并锁/队列范围内。
- **失败处理**：文本合并冲突时 main 保持不变，冲突文件、冲突摘要和合并日志写入任务 `integrationFailure`（`conflict_files` / `conflict_summary` / `output_path`），任务自动回到最近 developer 步骤（`status=pending`，同一 worktree/branch）继续解决；Host 把最新 main 合进任务分支并保留冲突标记，绝不自动选一边。回归失败同样保持 main 不变、把回归日志和 main 同步进任务分支并打回 developer。解决问题后 worker 需在工作区解决冲突并 `git add`，再 `complete`。连续失败预算耗尽后进入 `needs_human`；真正的环境错误（无法 fast-forward 的真实 main、仓库不可用、命令配置/提交失败）进入 `needs_human` 并保留分支。队列单项失败不会卡住其它队列项。PM 不得绕过集成直接交付或手改主分支。
- **失败预算**：`failures` 按连续失败计数，任何成功 `done` 步骤会清零连续计数；`failureStats.consecutive` 与 `failureStats.total` 分别保留连续/累计账，`total` 在 `resume` 后仍保留供审计。达到 `maxFailures` 进入 `needs_human`；PM 在用户授权后可用 `superteam_resume(..., plan="新方案")` 恢复，记录新方案到决策与历史并重置连续计数。
- **权限**：`superteam_team_settings` 只在主 PM 会话可用；只有用户明确要求并行时才开启。Host 的自动集成和强制拉会中断仍然只由用户/PM 状态机触发，普通直聊和岗位工具不能改配置或合并分支。
- **Worker 控制与模型路由**：`superteam_worker_control` 可对运行中的 worker 执行 `status`、`heartbeat`（续租）、`steer`（发收束指令，不取消）、`stop`（中断并转 `needs_human`，保留 worktree/分支）和 `retry`（中断后重新排队同一步骤，计一次失败）。停止/重试会释放 active 容量和资源池槽位；未集成的任务写范围仍由该任务分支参与冲突预测。任务可用 `model_overrides` 按 role id 或 `step:<index>` 指定更快模型/更低 reasoning；claim、dispatch 和 history 记录实际路由。
- **资源租约与超时回收**：每次 active claim 写入 `leaseExpiresAt`（`lockLeaseMinutes`，默认 60 分钟）；PM 可用 `superteam_worker_control(action="heartbeat")` 续租。Host 每 15 秒扫描一次；租约过期会由 Host 将任务转 `needs_human`、取消仍存活的 worker/seat、释放 active 容量和 serial 资源，并保留任务分支/工作区现场（未集成的写范围仍由分支持有）。仍存活但卡住的 worker 不会被自动租约回收，PM 用 `stop`/`retry` 处理。
- **Worker 预算与收束**：`superteam_task_create` 可传 `budget`：`max_steps`（1–200，软约束）、`soft_minutes`（1–1440，软时间预算）、`max_output_chars`（200–20000，报告目标长度）。工作包增加 `Worker budget` 段；超过 `soft_minutes` 或 session 模型 step 达到 `max_steps` 时 Host 自动给运行中的 worker/seat 发一次【预算收束】steer，要求停止扩展、用当前真实证据交付或明确 blocked/retry。`max_steps` 和输出长度目前是软约束，未做硬性截断；稳定规则已尽量依赖 worker persona 共享前缀，工作包只保留任务特定规则和预算。
- **Worker 会话指标**：Host 每 15 秒从运行中的 DSH session 读取事件，汇总模型 step 数、工具调用数、输入/输出/缓存读取/缓存写入 token，并写入 `active.metrics`；`superteam_status`、`superteam_worker_control(status)` 和步骤历史可看到这些指标（累计值，按当前会话事件快照）。这属于 P1.7 的可观测性数据，不改变 worker 行为。
- **记忆按任务筛选**：`superteam_task_create` 可传 `memory_filter`（关键词数组，最多 10 个）；工作包只注入命中关键词的员工记忆行（无命中会明确提示），完整员工记忆仍在只读 handoff 文件中，不会丢失。

---

## 开始使用：建立长期 PM 指挥台

### 第一次（每个项目只做一次）

1. 新建会话，在预设/模式里选择 **超级团队**（id：`superteam`）。不要选「超级团队执行角色」作为根会话。
   - 已经在某个工作区的普通会话里？不用手动切换：打开输入框下方的「超级团队配置」，在未初始化提示里点 **「快速创建团队」**，系统会自动新建一条「超级团队」会话、把它绑定为该项目 PM 指挥台并打开。
2. 在会话里选择你的项目目录（工作区）。
3. 对 PM 说你的需求，或者先让它建立项目：

```text
这是《瓦伦提亚》的项目长期维护入口。
请把这个会话设为该项目的 PM 指挥台。
以后我会一直在这里派活，请记住项目目标和已有约定。
```

PM 会首次读取/创建 `.super-team/`，把这个会话绑定为这个项目的**主 PM 会话**，并把会话标题改为 `PM · <项目名>`。建议在 DSH 侧边栏把这条会话**置顶**或记住它的新标题。

> 项目目录里的 `.super-team/office.json` 记录了主 PM 会话 id。同一项目再开第二个「超级团队」会话时，PM 会检测到已有长期指挥台，不会在第二个会话里创建任务，而是提示你回到原会话；不会出现两个 PM 抢同一个账本。

### 以后：一直在这个会话里派活

**不要为每个小需求新建会话。** 打开这个长期 PM 会话，直接派新活：

```text
请给当前项目做一个“保存游戏进度”的功能。
验收标准：能保存、能读取，并测试成功和失败两种情况。
```

或继续派下一个：

```text
再帮我检查一下新手流程的引导文案，列出 5 个最影响理解的问题并直接改进。
```

PM 会把它加入任务队列；当前任务交付后，会继续处理队列里已经派给它的工作，不需要你催。你可以随时补充优先级、修改范围或追问进度。

如果用了较短的流程，也可以直接说：

```text
这个只做调研，不要写代码，用 planner 一个步骤就好。
```

```text
这是个小修复，用 developer 和 tester 两个步骤就行。
```

### 如何长期主动推进：开启后台值班

每个任务还在推进时，交接本来就是自动的。**值班**解决的是“当前这一轮结束后，PM 还要在几小时后主动醒来检查项目”的问题。

对 PM 明确说一次：

```text
请长期跟进这个项目，主动值班，每 30 分钟检查一次待办。
有已经派给我的任务就推进，需要我决定的等我回答，没活就安静结束。
```

PM 会调用内置的 `superteam_tick` 工具：

- 给当前这个主 PM 会话创建/更新唯一一条后台定时检查（`Superteam tick · <项目名>`）；
- 没指定频率时默认 **每 60 分钟**；
- 之后你想调整可以继续说：

```text
把值班改成每小时检查一次。
先暂停值班。
恢复值班。
取消这个项目的值班。
```

PM 会对应调用 `superteam_tick` 的 `ensure` / `pause` / `ensure` / `disable`。

注意事项：

- 后台值班通过 DSH 的定时任务机制实现；**DSH 必须正在运行**。电脑关机、睡眠或 DSH 退出时不会触发；DSH 重启后只会补最近一次错过的触发。
- 每次值班被唤醒会消耗少量模型额度；请按需要设置频率。默认是 60 分钟，不是每分钟。
- 未启用自主迭代时，值班只推进**你已经有明确指令或已在队列里的任务**，不会凭空发明新项目方向；启用并授权版本自主迭代后，PM 只能按版本队列与 `iteration.next_action` 推进，`goal_autonomous` 模式才会在队列空时提出下一版。
- 没有待办时，PM 会极简收尾，不新建任务也不会把检查当成结果交付。PM 会话记录里可能看到一条很短的后台检查记录（例如“本轮检查无待处理事项”），它不会作为独立推送打扰你；如果你希望完全零输出，后续可增加 Host 端条件唤醒。
- DSH 要求定时任务必须由用户明确提出。所以插件不会在你未授权的情况下偷偷创建定时任务。

### 如何开启版本自主迭代

在 PM 指挥台对 PM 说清楚四件事即可（也可以先让它把计划列出来给你确认）：

1. 项目目标；
2. 版本队列（至少当前版；可以多版；`goal_autonomous` 则允许 PM 在队列空时自己提下一版）；
3. 迭代预设：`on_ready`（就绪即发）、`weekly_7d`（最短 7 天发一版）、`milestone_gate`（发版需你批准）；
4. 授权范围：最多自动启动几个版本、何时停。

PM 会用 `superteam_autonomy` 启用授权并确保唯一值班，先在统一工单列表创建（或接收岗位提交的）真实工单，再用 `superteam_version` 的 `ticket_ids` 创建并激活版本。之后：

- 版本只引用真实工单；激活不会创建或复制工单，引用工单仍走现有 PM/岗位/测试/审计/集成/交付闭环；
- 版本内工单交付默认不单独向你播报；发版时 PM 发一条版本报告；
- 版本结束自动准备下一版（队列已有）或安静等待（队列为空）；`goal_autonomous` 且队列为空时才由 PM 在授权内先建一张真实工单，再提出并引用它的下一版；取消版本只解除引用，不取消普通工单；
- 你可以说“暂停自主推进”“恢复”“取消这个版本”“关闭自主推进”；面板的概况页也显示当前版本、门禁、队列与授权余量，并可在主 PM 会话内暂停/恢复；
- `milestone_gate` 的发布审批需要你明确同意，PM 不能替你批准；`auto` 也只表示插件内的版本验收与发布记录。

自主迭代依赖主 PM 的长期值班；启用时会创建/刷新唯一的值班调度并检查可用性。看门狗（无进展或版本超时）由 Host 每 15 秒扫描自动暂停，并在下一次 tick 通知你一次。详见 [docs/ITERATION.md](docs/ITERATION.md)。

### 工单字段、评论与关闭

创建/编辑普通任务时，`superteam_task_create` 和 `superteam_task_update` 额外支持：

- `type`：`feature` / `bug` / `task` / `research` / `chore` / `epic`；
- `severity`：`blocker` / `critical` / `major` / `minor` / `trivial`（可清空）；
- `labels`：最多 20 个短标签；
- `parent_id`：父工单，必须存在且不能形成环；
- `relations`：`relates_to` / `duplicates` 非执行关系；阻塞执行仍用 `depends_on`。

`superteam_ticket` 提供 `get`、`list`、`comment`、`comments`、`close`、`reopen`：评论追加保存在任务目录的 `comments.jsonl`；`get` / `list` 可读取包括已关闭在内的工单。`close` 适用于不在执行中的普通任务（`pending`，允许此前已执行部分步骤；或尚未进入待交付的 `needs_human`），必须给出 `duplicate` / `wontfix` / `obsolete` / `cancelled` 之一；`delivered` 任务默认关闭原因为 `completed`。`reopen` 回到关闭前的当前步骤；若关闭的是等待决定的工单，会恢复原问题和 `needs_human` 状态。版本任务（`version_id` 非空）不能通过 ticket 关闭或重开，统一由 `superteam_version cancel` 或版本流程处理。

`depends_on` 只在前置任务真正 `delivered` 后解除阻塞；把前置工单以 ticket `close`（`duplicate` / `wontfix` / `obsolete` / `cancelled`）关闭不会自动放行依赖任务。需要放行时，应显式更新依赖或完成任务。

主 PM 面板的工单行会显示类型、严重级、标签与关闭原因，搜索也会匹配这些字段；任务列表支持按状态、类型、标签与关键词筛选。任务页可在「列表」与「看板」之间切换：看板按状态分列，列内复用任务卡片和「详情」入口。主 PM 可以把当前筛选、布局和名称保存为视图（同一名称覆盖更新），保存在 `.super-team/task-views.json`，并可用「上移 / 下移」调整视图顺序；全局页只展示项目基本信息，不再承载工单或视图。主 PM 面板的看板支持拖动卡片到目标列，或用卡片下方的「移动到…」菜单（键盘可达）安全流转：待开始可升级为待决定（填写问题与可选选项）或关闭工单（选择关闭原因）；待你决定可回答并继续（点选项或填写回答），或在非待交付门禁时关闭；通过 ticket 关闭的已取消工单可重新打开（原先的问题会恢复为待你决定）。版本关联工单不能用看板关闭或重开；执行中、正在交付、待交付、已交付由团队流程控制，拖入这些列会得到提示。看板操作走仅允许主 PM 写入的 `ticketTransition` RPC，并校验任务 revision。任务行上的「详情」按钮会打开工单详情，展示目标、验收、元数据、父子/关联/依赖、所属版本、评论与活动时间线。主 PM 会话的面板中可以直接发表评论（写入同一 `comments.jsonl`）。完整路线见 [docs/TICKET-SYSTEM-ROADMAP.md](docs/TICKET-SYSTEM-ROADMAP.md)。

自定义字段由主 PM 通过面板「自定义字段」或 `superteam_ticket_fields`（`list` / `save` / `delete`）定义并保存在 `.super-team/ticket-fields.json`。支持 `text`、`number`、`date`、`checkbox`、`select` 五种类型（单选字段 1–50 个唯一选项），最多 30 个字段；字段键创建后不可改。单选字段还支持 `option_colors`（选项名 → `neutral/accent/success/warn/error/idle/teal/violet`），用于工单展开摘要、详情弹窗和卡片徽标中的选项配色；只保存主题色名，浅色与深色主题自动适配。`superteam_task_create` / `superteam_task_update` 的 `custom_fields` 用于填写值，更新时按字段键做局部更新、`null` 清空。主 PM 面板的工单详情弹窗可编辑待开始或待你决定的普通任务的字段值（带 revision CAS），只读视图、版本任务与其他状态的工单只展示。若修改类型或收窄选项会使已有任务值或已保存视图筛选失效，或字段仍被任何任务或保存视图引用，保存/删除会被拒绝。工单行显示字段徽标，关键词搜索同时匹配字段显示名与字段值。主 PM 面板的工单页提供可折叠的「自定义字段筛选」：文本按包含匹配（不区分大小写），单选、日期与数字按精确相等匹配，勾选按是/否匹配（未设置不匹配），多个字段条件按 AND 组合。主 PM 可把当前自定义字段条件随保存视图一起保存（同名覆盖；条件为空时不写入 `filters.custom_fields`）。旧视图没有 `custom_fields` 时照常使用；保存时会校验字段键、类型与值。读取视图时，指向已删除字段或不再符合当前定义的条件会被忽略（其余筛选保留），不会隐藏全部任务。

保存视图还支持跨项目共享：主 PM 可以在面板把当前选中的本地保存视图发布到 DSH profile 级共享库（默认 `~/.dsh/superteam-shared-views.json`，设置了 `DSH_PROFILE_DIR` 时放在该目录下的同名文件）。发起项目再次发布同名共享视图会更新已有共享视图；其他项目不能覆盖同名共享视图，也不能移除别人的共享视图。共享库最多 100 个视图，写入是原子的，文件损坏或版本不支持会返回 `SHARED_VIEWS_INVALID`。共享视图是快照，发布后修改本地视图不会自动同步，需要重新发布；移除共享不会删除发起项目的本地视图。主 PM 面板的「跨项目共享视图」下拉可以只读应用共享视图（包括状态、类型、标签、关键词与自定义字段条件）；应用时按当前项目的字段定义清理失效的自定义字段条件。主 PM 面板可以发布当前选中的本地视图或移除自己项目发布的共享视图（`shareTaskView` / `removeSharedTaskView` RPC，要求主 PM 写权限）；全局页只展示项目基本信息，不提供共享视图操作控件。

界面与版本发布（2027-01-01）：主 PM 面板页签调整为「概况 / 工单 / 版本 / 岗位 / 模板 / 值班」，原「任务」页签以及队列、搜索和空状态文案改为「工单」。「版本」页签的页面标题为「版本发布」：展示自主迭代状态、当前版本、全部版本的交付进度、目标日期、发版门禁、发版批准、已发布版本的发版报告与发布记录路径；主 PM 可在此暂停/恢复自主迭代，并在版本处于「待发版」且人工批准处于待批准时点击「批准发版」（`approveVersionRelease` RPC，校验 revision；批准后仍需回到 PM 对话由 PM 完成发版报告）。版本列表通过只读 `getVersions` RPC 加载。左侧「超级团队」全局页现在只保留项目列表与基本信息（项目名/目标/路径、PM 在线状态、岗位数、工单数与待决定数、自主迭代状态、最近更新），不再重复展示岗位、模板、值班、工单等详细面板；点击「打开 PM 面板」会进入对应 PM 会话并自动展开「超级团队配置」，详细查看和操作统一在主 PM 面板完成。页签显示名于 2027-01-01 缩短为两字的「版本」，与「概况 / 工单 / 岗位 / 模板 / 值班」对齐。

工单页视觉整理（2027-01-01）：用 CUA 在 mygame 项目检查真实工单页（只读，不改账本）。搜索/状态/类型/标签筛选、列表/看板切换、保存视图与共享视图操作收进同一个工单控制卡；没有共享视图时不再显示空的一行；自定义字段管理移到工单列表之后，折叠时只是一个紧凑按钮；状态统计条更紧凑；工单列表不再嵌套滚动，由面板主体统一滚动；工单卡片调整了标题/编号/元信息/详情对齐与悬停反馈；看板的列内卡片区曾限制高度并独立滚动，后续已改为自动换行、取消内嵌滚动（见下方记录）。当前 CUA 模型不支持图像输入，无法生成截图，检查基于无障碍树元素边界与 CSS 结构；实测 mygame 首个工单的顶部边界从约 693px 提前到约 502px，看板长列高度从最高约 2682px 收敛到 674px。

版本工作台与工单关联（2027-01-01，历史记录；后续已由统一工单模型取代，见下方最新记录）：新增 `versionAction` Host RPC（`create` / `update_plan` / `activate` / `cancel`，沿用主 PM 写权限与 revision CAS）。「版本」页曾是只读版本项的需求表工作台；后续统一工单重构后，版本改为直接引用真实工单，版本项/激活物化机制已删除。当前仓库的 `.super-team/` 已按新模型重建为演示账本（v1.0/v1.1 已发版、v1.2 待人工批准、v1.3/v1.4 已排期）；该目录被 git 忽略。

看板换行与工单列表命名（2027-01-01）：看板不再把七个状态列排成一条需要横向滚动的长条，也不再给列内卡片区设置限高滚动；状态列改为 `repeat(auto-fit,minmax(232px,1fr))` 自动换行网格，列内卡片全部展开，整页只保留面板主体一层纵向滚动。同步把「工单队列」标题与文案统一改为「工单列表」（英文 `Ticket list`）。CUA 实测演示项目看板从 7 列横向超出面板改为多行自动换行，所有状态列和卡片都可在面板纵向滚动中看到；客户端热更新生效，无需重启。

---

## 你会在与 PM 的会话里看到什么

正常情况下只有：

- **需要决定**：PM 提出一个具体问题，可能带几个选项；
- **真实阻塞**：例如缺少权限、需要确认范围变化；
- **最终交付**：做了什么、改了哪些文件、验证证据、剩余风险、下一步。

内部子代理、工具调用、失败重试、打回、定时值班的空检查等默认不刷屏。想检查时可看项目目录：

- `.super-team/BOARD.md`：自动生成的总看板；
- `.super-team/ledger.sqlite`：SQLite 账本（WAL），保存任务定义、当前流程状态、步骤历史、评论、版本元数据、审计事件，员工和员工私有数据，以及共享工具的版本源码、员工授权和运行审计；任务元数据与历史在同一事务中提交；
- `.super-team/tasks/<任务>/artifacts/`：集成成功/失败日志，任务文件只记录路径和字节数；
- `.super-team/versions/<版本>/release.md`：版本发布记录；版本元数据保存在 SQLite 中；
- `.super-team/deliveries/`：历史交付报告；
- `.super-team/office.json`：长期 PM 指挥台会话绑定和值班调度信息；
- `.super-team/ledger.sqlite`：除任务数据外还保存员工（永久 UID、唯一姓名、启用状态）、员工-岗位关系、员工长期记忆及最近 5 个历史版本、直聊绑定、统一信箱、员工文档/文件夹/只读共享和员工会话索引；
- `.super-team/handoffs/<任务>/`：每次派发的完整上下文和 prompt，保留用于审计；
- `.super-team/worktrees/<任务>/`：该任务的独立 git worktree（主仓库 `.git/info/exclude` 会忽略此目录）；所有任务从首次 claim 起就在这里工作。交付成功时自动移除已集成的 worktree，分支和提交仍保留。
- `.super-team/materials/<任务>/`：任务共享资料区，同一工单的各角色（策划/开发/测试/审计）、PM 和活跃 worker 都能通过 `superteam_task_materials` 读写报告、截图、清单；位于业务源码树和各 worktree 之外，用于跨角色交接。
- `.super-team/merge-queue/<仓库>.json`：每仓库单一串行 Git 合并队列的审计记录（任务分支、task base、main base、merge commit、回归日志路径、冲突文件/失败原因）。

完整设计见 [docs/STORAGE.md](docs/STORAGE.md)。

> 当前运行时只读 SQLite 账本，不再读取旧的 `tasks/Txxxx/task.json`、`versions/Vxxxx/version.json`、`events/*.jsonl` 或 `roles/` 目录。迁移前先在项目根目录运行 `node scripts/migrate-to-sqlite.mjs <项目目录> --dry-run` 检查，再运行不带 `--dry-run` 的命令：旧 JSON 元数据归档到 `.super-team/archive/json-ledger-<timestamp>/`；旧岗位的职责、模型、唤醒、记忆及历史、直聊、信箱与岗位会话索引会转成默认员工并写入 SQLite，旧 `roles/`、旧 `index/` 和旧 `config.json` 归档到 `.super-team/archive/employee-model-<timestamp>/`。`artifacts/`、`release.md`、交付报告、handoff、worktree 等文件保留。旧 `state.json` 或 task schema 2 会先由旧迁移逻辑转换成 task schema 3，再导入 SQLite；迁移可重复执行，已迁移项目返回 `already_migrated`。

---

## 人员架构建议

不要为了“完整公司”一次上十几个 Agent。按项目规模分阶段：

- **最小可靠团队（5 岗）**：PM、策划、开发、测试、审计。适合小工具、原型、小型功能；数值需求不多时策划可以兼数值初稿，但关键战斗/经济公式最好加数值岗。
- **游戏项目推荐（6 岗，本插件默认）**：PM、策划、数值/平衡、开发、测试、审计。策划负责目标与方案；数值负责公式、曲线、模拟与参数建议；测试独立验收；审计检查范围与风险。
- **内容型游戏扩展（按需再加）**：`writer` 文案/世界观、`researcher` 调研、`ui` 交互/界面、`art` 美术/素材规划、`audio` 音频，以及 `release` 发布负责人。只有任务量和专业分工真的需要时再拆，拆出的岗位可以用独立模型和独立记忆。
- **不建议默认让 AI 自主发布或花钱**：上线、删库、付费等仍然由 PM 升级给你拍板；发布岗若存在也必须在 L0/L1 人工闸门下运行。

真正决定效率的不是员工数量，而是：每名员工的职责边界、验收标准、独立证据和你的接口单一。

## 默认岗位

第一次初始化时每个岗位会创建一名默认员工（随机唯一姓名）。岗位只定义能力与分组；职责、模型、唤醒和记忆在员工上配置。


| 岗位 id | 默认名称 | 能力定位 | 可否作为执行步骤 |
|---|---|---|---|
| `pm` | 项目经理 | 主 PM 员工长期指挥台；接活、拆目标、派活、组织交付 | 否（由 PM 调度） |
| `planner` | 策划 / 架构 | 方案、步骤、风险、验收标准 | 是 |
| `developer` | 开发 | 按验收标准实现，自测并提交证据 | 是 |
| `tester` | 测试 / 验收 | 独立复现和验收；不通过打回 | 是 |
| `auditor` | 审计 / 评审 | 只读检查改动、安全、范围一致性 | 是 |

| `balance` | 数值 / 平衡 | 战斗/经济/成长曲线建模、参数建议、仿真证据 | 是 |

开箱默认流程是四步：`planner → developer → tester → auditor`。`balance` 默认可用但不强制每步都走：涉及数值、战斗公式、经济、掉率、成长曲线或平衡的任务，PM 会把它加入 `steps`（例如 `["planner","balance","developer","tester","auditor"]`）。PM 也可以按任务指定更短的 `steps`。

### 自定义岗位、员工和工作流

首次运行后会在工作区生成 `.super-team/config.json`。岗位只是能力标签与分组，配置里只保存名称和是否可执行；可以在没有任务执行时修改，例如：

```jsonc
{
  "schemaVersion": 2,
  "settings": {
    "defaultSteps": ["researcher", "developer", "tester"],
    "maxFailures": 3,
    "memoryWarnChars": 8000,
    "memoryExcerptChars": 1600,
    "pmMemoryExcerptChars": 1200,
    "staleAfterMinutes": 30,
    "recentDeliveriesInStatus": 5
  },
  "roles": {
    "researcher": {
      "name": "调研员",
      "assignable": true
    }
  }
}
```

- 新增岗位不需要改插件代码：`researcher` 立即能被 PM 放进 `steps`，并自动创建一名默认员工（随机唯一姓名、UID 如 `E0007`）承担该岗位。也可以直接对 PM 说“新增一个调研岗，并让青禾负责它”，PM 会调用 `superteam_role_config` 和 `superteam_employees`。
- 员工的职责（`charter`）、可选模型、唤醒、启用状态和可多选的 `roles` 都存在 SQLite 的 `employees` 表；用 `superteam_employees`（`list` / `set` / `set_primary_pm`）或配置面板「团队」页管理。旧 schema 1 的岗位配置会被拒绝（`EMPLOYEE_MIGRATION_REQUIRED`），请先执行迁移脚本。
- 员工的 `model` 可选：`{ "provider": "路由名", "model": "模型 id", "reasoning_effort": "可选" }`。不写或写 `null`（`"inherit"` 也接受）就继承 PM 当前模型；`provider`/`model` 必须是 DSH Models 里已经配置且可调用的路由。已在运行的 worker 不会被中途切换模型，修改只影响后续领取/新启动的 worker。员工持有 `pm` 岗位时不能开启自主唤醒。
- **DSH 里没有“豆包工作会员模型额度直通”**：豆包工作里的 Kimi 额度不能直接拿来给 DSH 用；要在 DSH 中调用 Kimi K3.2 Flash，必须在 DSH 的 Models 配置里有可用的提供商路由和密钥（例如你当前 DSH 配置里 `commandcode` 路由下列出了 `moonshotai/Kimi-K3.2-Flash`，或另配一个 Kimi/火山方舟的 OpenAI 兼容端点）。如果没有可用路由，PM 会提示你先配置模型，而不会假装切换成功。
- `defaultSteps` 决定 PM 不传 `steps` 时的默认流程；不认识的岗位会被忽略。
- `maxFailures` 是同一任务连续失败多少次后升级给你，默认 3。
- `memoryWarnChars` 超过后，PM 的团队状态会提醒压缩记忆；`memoryExcerptChars` 和 `pmMemoryExcerptChars` 分别控制员工工作包和按需返回的 PM 记忆 excerpt，默认 1600/1200 字符。员工 excerpt 配置上限为 5000 字符，PM excerpt 上限为 12000 字符。目标、验收、约束和员工职责完整保留，工作包长度随这些要求增长；辅助摘录共享 10000 字符预算，全文保存在本次派发的 handoff 文件中，供执行前按需读取。
- `maxParallelWorkers` 默认 1（单 active），只控制同时运行的任务数；无论取值多少，所有任务都使用独立 worktree。设为 2–8 时要求配置 `integrationCommand`，它是任务最后一步后在隔离合并 worktree 中执行的回归/审计命令（如 `npm test && python audit.py`）；单并发可以不配置，此时集成只做提交与合并。`integrationTimeoutMs` 默认 300000，范围 1000–3600000。`writeScopeMode` 默认 `strict`（目录/文件写范围硬锁），`advisory` 允许重叠并提示路径。`resourcePools` 默认 `{"qa":{"members":["tester"],"capacity":1},"audit":{"members":["auditor"],"capacity":1}}`，容量 1–maxParallelWorkers。`roleConcurrency` 可按岗位设置 active 配额（如 `{"developer":2,"planner":1}`），未写岗位使用全局上限。`lockLeaseMinutes` 默认 60，控制 active worker 的租约时长。`maxItemsPerVersion` 默认 null（沿用迭代策略），可为项目设置 1–50 的版本工单上限。

**不要手改 `.super-team/ledger.sqlite` 或 `BOARD.md`**：状态变化要经过 `superteam_*` 工具。迁移长期指挥台会话属于特殊情况，见下面的 `superteam_adopt_session`。

---

## PM 可用的团队工具

这些工具只出现在「超级团队」预设里；内部执行角色拿不到它们。

| 工具 | 作用 |
|---|---|
| `superteam_status` | 读取团队状态（首次调用会绑定当前会话为项目主 PM 并初始化账本）；含多个 active、`parallel` 就绪信息、任务 `write_scopes/worktree/integration` 与 `ready[].can_claim` |
| `superteam_task_create` | 在统一工单账本创建工单（需求/缺陷/任务等由 `type` 区分）；不传 `steps` 时使用该类型默认流程；支持 `reporter_role`（默认 pm）、`reporter_employee_uid`（提交员工，默认主 PM）、`assignee_roles`（额外共同关注岗位，最多 8 位可执行岗位）、`step_assignees`（与 `steps` 对齐的员工 UID 或 null，指定某步由谁执行）、`severity`、`labels`、`parent_id`、`relations`、`custom_fields`、`write_scopes`、`exclusive_scopes`、`depends_on`、`model_overrides`（role id 或 `step:<index>`）；初始 `assignee_role` 是流程第一个岗位，具体负责员工为 `assignee_employee_uid` |
| `superteam_task_update` | 带 `expected_revision` 修改 pending/needs_human 工单的目标、验收、类型、报告人、报告员工、负责员工、步骤员工指派、优先级、写范围、`exclusive_scopes`、依赖、模型覆盖、预算等；版本引用的普通工单仍可编辑，只有发版门禁工单被锁定；`steps` 只允许在未开始的全新 pending 工单上改，依赖必须无环 |
| `superteam_claim` | 领取一个工作步骤，要求任务当前 `expected_revision`；返回 token、revision、完整工作包、具体 `employee_uid` 与该任务的 `worktree_path/branch`，以及 `write_scope_mode` / `overlapping_write_scopes` / `exclusive_scopes`；或领取待交付任务。员工解析顺序：显式 `employee_uid` → 步骤指定的 `step_assignees` → 同岗位第一个未开启自主唤醒的启用员工。容量受 `maxParallelWorkers`、写范围模式、资源池与独占槽限制 |
| `subagent` | 按 worker 名启动当前 active claim 的员工，自动读取保存的完整工作包并套用该员工的模型，防止重复启动 |
| `superteam_worker_control` | 查看/控制一个 active worker：`status`、`steer` 收束指令、`stop` 中断并转 `needs_human`、`retry` 中断后重排队；heartbeat/stop/retry 需要 `expected_revision`，保留 worktree/分支现场 |
| `superteam_complete` | 回报步骤结果：`done`、`changes`、`retry`、`blocked`；需要 claim token 与 `expected_revision`，并保存证据与执行员工的记忆；每个 `done` 自动 checkpoint 到任务分支，最后一步进入每仓库串行合并队列并在隔离 worktree 跑回归；冲突/回归失败保持 main 不变并自动打回 developer（附冲突文件/日志），环境失败或连续失败预算耗尽才 `needs_human` |
| `superteam_deliver` | 保存最终交付报告并标记任务完成；需要 delivery token 与 `expected_revision`，可同时写一条 PM 长期记忆 |
| `superteam_escalate` | 将任务标记为需要你决定，记录问题与选项 |
| `superteam_resume` | 记录你的回答并让任务继续 |
| `superteam_memory` | 有界读取、关键词查询、追加或压缩某名员工的长期记忆；传 `employee_uid`，省略即主 PM |
| `superteam_role_config` | 查看/新增/修改岗位能力（`list` / `set`：只维护岗位 id、名称、`assignable`） |
| `superteam_employees` | 管理员工：`list` / `set` / `set_primary_pm`；维护永久 UID、团队唯一姓名、可跨岗位的 `roles`、职责、模型、唤醒与启用状态 |
| `superteam_tools` | 统一工具入口：`list` 返回已授权工具（含 kind）；`describe` 返回 kind、说明、输入 schema 与脚本契约或步骤模板；`call` 统一执行脚本或流水线并返回有界摘要、`data`、`artifacts`、`run_id`（流水线另含每步 run id）；`propose` 提交草稿（script 用 `source`/`entry_path`，pipeline 用 `steps` 数组）。草稿不可调用；发布、启停、删除草稿和授权只能在主 PM 面板由用户完成 |
| `superteam_mailbox` | 检查和处理统一员工信箱：`list` 返回未读 / 待确认计数与最近 50 封；`read` 查看一封并标记已读；`ack` 标记已处理，只有传入 `memory_note` 才追加本人记忆。直聊 / 自主席位用绑定身份，任务 worker 带 `claim_token` |
| `superteam_documents` | 管理员工自己的文档与文件夹：`list` 浏览当前文件夹或 `scope="shared"` 查看共享给我的文档；`read` 分页读取正文（共享只读）；`create` / `update` / `delete` 维护文档；`share` 设置只读共享员工；`folder_create` / `folder_update` / `folder_delete` 管理最多 5 层的文件夹 |
| `superteam_team_settings` | 查看/修改并发与集成设置（`get` / `set`：`max_parallel_workers`、`integration_command`、`integration_timeout_ms`、`role_concurrency`、`write_scope_mode`、`resource_pools`、`max_items_per_version`、`lock_lease_minutes`、记忆相关设置）；不影响任务是否隔离，只影响并发、资源/写范围策略与回归；仅用户明确要求并行或批准策略变更时修改 |
| `superteam_merge_queue` | 查看每个仓库的串行 Git 合并队列（`status`，可按 `repo_id` 过滤）：任务分支、task base、main base、merge commit、尝试次数、回归日志路径、冲突文件与失败原因 |
| `superteam_task_materials` | 读写任务的跨角色共享资料区 `.super-team/materials/<task_id>/`：`list` / `read` / `write` / `append` / `delete` / `import`（从项目内复制报告、截图、清单）；不进入业务源码树或任何 worktree |
| `superteam_task_progress` | 在 open 工单上记录 `prework`（策划预研交付）、`blocker`（阻塞原因）或 `pending_version`（待挂版本）；不领取、不改变工单状态，写入 `prework` 与事件审计 |
| `superteam_repos` | 管理人员仓库注册表（`list` / `add` / `update` / `remove` / `set_release`）：仓库必须在项目根目录内且是 git 仓库根；`main` 固定指向 `.`，不可删除或禁用；有工单引用或在发版仓库位上的仓库不能删除；只有主 PM 可写 |
| `superteam_worktrees` | 列出或回收任务 worktree（`list` / `cleanup`）：清理要求 `task_id` 与 `expected_revision`，拒绝 active/delivering，脏工作树需 `archive_changes` 或 `discard_changes`；保留分支与提交，后续 claim 可从分支恢复 |
| `superteam_team_template` | 查看、预览、套用团队模板（`list` / `preview` / `apply`），或在明确要求下把当前团队另存为模板（`save_current`） |
| `superteam_tick` | 管理这个项目的后台值班：`ensure` 创建/更新/恢复、`status` 查看、`pause` 暂停、`disable` 取消 |
| `superteam_autonomy` | 管理项目自主迭代授权：`status` / `enable` / `configure` / `pause` / `resume` / `disable` / `acknowledge`；`enable` 会确保唯一值班；`enable/configure/resume/disable` 仅在用户明确要求时调用 |
| `superteam_version` | 管理版本队列：`list` / `get` / `create` / `update_plan` / `activate` / `release` / `approve_release` / `cancel` / `cleanup`；版本用 `ticket_ids` 引用真实工单，激活不创建/复制工单，所有引用工单交付后自动建发版门禁任务，`release` 写发布记录（不等于部署）；`create` / `update_plan` 可传 `max_items_per_version`（1–50，活跃版本也能升高），`max_items_per_version=null` 清除覆盖；取消只解除引用并取消未完成 gate；`cleanup` 仅清理已取消且无活跃引用的记录（要求 `confirm=true`），写审计快照、解绑终态门禁，版本号与授权计数不回退 |
| `superteam_ticket` | 管理统一工单：`get` / `list` 查询（含已关闭，可按 type、version_id、assignee_role / assignee_employee_uid、reporter_role / reporter_employee_uid 过滤）、`comment` 追加评论、`comments` 读取评论、`close` 带 resolution 关闭普通工单、`reopen` 重开通过 ticket 关闭的普通工单（gate 工单除外） |
| `superteam_ticket_types` | 管理项目工单类型注册表：`list` / `save` / `delete`；每种类型包含 key、label、说明、颜色 `color`（主题色名）和有序默认流程岗位；被任何工单使用的类型不能删除，至少保留一种类型 |
| `superteam_adopt_session` | 仅在你明确确认后，把项目长期指挥台迁移到当前新会话（有活跃任务时拒绝） |

员工另有 `superteam_employee_chat`（`read` / `remember` / `replace_memory`）、`superteam_employee_work`（`claim` / `complete`）、`superteam_ticket_submit`、`superteam_mailbox`、`superteam_documents` 与 `superteam_tools`。前三者只在该会话已被绑定为某员工的直聊席位时可用，按会话绑定的员工 UID 工作。`superteam_mailbox`、`superteam_documents` 与 `superteam_tools` 在员工直聊/自主席位按绑定员工识别，在 PM 派发的任务执行模式中必须带 `claim_token`（work packet 末尾的 Task token）；它们分别处理统一信箱、员工文档和工具，不能发布工具、授权、改记忆规则或绕过拒绝。`superteam_mailbox` 的 `ack` 是确认闸门的唯一出口（只有 `read` 仍会挡住 claim），只有显式 `memory_note` 才会追加员工记忆。`superteam_documents` 只能管理调用者本人名下的文档和文件夹，可按 5 层文件夹整理、分页读正文，并把文档只读分享给其他员工；共享和更新只给对方投递摘要引用，正文不进邮件。`superteam_tools` 只能看到并调用已发布且授权给该员工的工具，也可提交草稿。`superteam_employee_chat` 的 `read` 返回该员工自己的 UID、姓名、全部岗位、职责、长期记忆、工作记录、活动与未读用户留言（读取即标记已读并确认；`activity.assigned_tickets` 是当前可领取、被指派或共同关注岗位匹配该员工的工单，`reported_tickets` 是该员工提交但当前不在其负责/领取范围内的工单），`full_memory=true` 返回完整长期记忆（最多 60000 字符，供整理前读取）；`remember` 只在该员工长期记忆末尾追加一条用户明确要求记录的教训；`replace_memory` 只在用户明确要求整理/压缩记忆时写回整理后的全文（不含文件标题行，上限 60000 字符）。`superteam_employee_work` 只在员工开启自主唤醒且收到【员工自主唤醒】后使用：`claim` 只领取该员工有资格且未被指派给别人的下一步，`complete` 提交该步骤的真实结果；它不能创建任务、改步骤/优先级或交付。`superteam_ticket_submit` 让员工在直聊或自主工作轮提交真实需求单/Bug 单：reporter 强制为该绑定员工，type 必须是项目已配置类型，流程与初始负责人来自类型默认流程；提交不等于领取执行。普通任务 worker 没有直聊绑定时调用这些员工工具会被拒绝；在运行中的任务 worker 不会被直聊消息打断或重定向。强制拉会由 Host 的用户 RPC 走 `needs_human` 状态机，不通过直聊工具授予打断权限。

`superteam_tick` 只在 DSH 定时任务服务可用时注册。

### 工具示例

仓库附带 6 个统一示例工具（`src/example-tools.mjs`）：4 个脚本（`text_stats`、`json_summary`、`workspace_files`、`note_append`）和 2 个流水线工具（`text_stats_json` = text_stats → json_summary；`text_note` = text_stats → note_append）。可用脚本幂等导入当前项目（已存在同名工具或草稿时会跳过，不覆盖你的修改）：

```bash
node scripts/seed-example-tools.mjs <project-root>
```

| 示例 id | 风险 | 用途 | 演示授权 |
|---|---|---|---|
| `text_stats` | 只读 | 统计字符数、英文单词/中文字数和行数 | 所有员工 |
| `json_summary` | 只读 | 解析 JSON 字符串并返回类型、顶层键或数组长度 | 仅主 PM |
| `workspace_files` | 只读 | 有界列出项目文件，可按扩展名筛选；跳过 `.git` / `node_modules` / `.super-team` 等 | 仅主 PM |
| `note_append` | 写入 | 向 `.super-team/tool-notes.md` 追加一条带时间与员工 UID 的短备注 | 默认不授权，方便你在面板勾选/撤销验证权限 |

流水线示例：`text_stats_json`（只读，`text_stats → json_summary`，演示 `{{steps.0.data}}` 传给下一步，默认全员授权）和 `text_note`（写入，`text_stats → note_append`，默认不授权）。

当前项目已载入这些工具与流水线示例；`mygame` 尚未载入。可以在面板里把 `note_append` 或 `text_note` 授权给某名员工再调用，验证写入与运行审计，也可以撤销 `text_stats` 验证立即拒绝。示例只在项目根目录读写，不接触生产资源。

**统一信箱与上线闸门：** 每位员工只有一个信箱 `employee_mail`，邮件带 `source`、`type`、`resource_type` / `resource_id` / `resource_version`、摘要、`wake_policy` 和 `requires_ack`；工具源码、文档正文和敏感内容不放进邮件。Host 在唤醒前先查数据库：有可领取工作或未处理的 `immediate` 邮件才唤醒员工；`digest` 不单独唤醒，只在下次工作唤醒时优先展示；`silent` 只出现在信箱列表。未确认邮件会让 `claim` 返回 `MAILBOX_PENDING`，员工处理并 `ack` 后才能领活；邮件摘要会被写进工作包，但工作包不再注入全部已授权工具。员工用 `superteam_mailbox` 的 `list` / `read` / `ack` 处理；只有 `ack` 时主动填写 `memory_note` 才写入自己的记忆，通知不会自动灌记忆。PM 和员工都能看到信箱，PM 的提示词也要求优先处理。

**员工文档：** 每位员工有自己名下的分层文件夹和文档；根文件夹 id 为空，文件夹与文档用 `F0001` / `D0001` 形式编号，文件夹最多 5 层且同一父级重名会被拒绝，同一文件夹内文档标题唯一；只有空文件夹可以删除。文档正文最多 120000 字符，模型读取默认返回 12000 字符，可带 `offset` / `max_chars` 继续分页。分享是**只读**且不复制文档：文档始终归属原员工，接收者在 `scope="shared"` 中浏览、`read` 读正文，不能修改、删除或再分享。新增共享投递 `doc_shared`，共享文档实际更新投递 `doc_updated`，两者都是 `digest`、无需确认、只含标题/所有者/版本/文件夹路径和资源引用，正文不进邮件；重复更新同一版本会去重。员工使用 `superteam_documents` 管理自己的内容，主 PM 面板可代任意员工管理；PM 工具本身不能修改其他员工名下的文档。文档与简短长期记忆分开：需要分类保存或分享的资料放文档，精炼的偏好和教训仍放记忆。

**工具优先：** PM/员工提示词要求先看可用工具，匹配时优先调用而不是自己重写；员工任务工作包不再列出全部已授权工具，只带未读信箱摘要和 `superteam_tools(action="list")` 的按需提示。不用时需在 SUMMARY 说明原因，使用时把 `run_id` 和步骤 tool run id 写进 EVIDENCE。授权和发布由用户负责，员工只需判断和调用。工具页内所有工具（脚本或流水线）统一使用 kind 区分，流水线可以套脚本或流水线。

任务修订号：每个任务的 `revision` 从 1 开始，任何元数据或 history 变更都会递增。`superteam_status`、`superteam_claim`、`superteam_complete`、`superteam_deliver` 等结果都会返回 revision；所有任务变更工具都要求传入 `expected_revision`，过期修订会返回 `TASK_STALE_REVISION`，必须先重读再重试。`superteam_task_update` 只改任务元数据，不绕过状态机；运行中的任务不能编辑。

---

## 长期记忆是怎么工作的

- **按员工隔离**：记忆归员工 UID。开发员工的经验只进该开发员工自己的记忆，测试员工的坑只进该测试员工的记忆；同一跨岗位员工共享一份记忆，换岗位不迁移也不丢失。PM 通过 `superteam_status` 看到员工记忆统计，需要正文时再用 `superteam_memory` 查询。存储位置是 `.super-team/ledger.sqlite` 的 `employee_memory` / `employee_memory_history` 表。
- **收尾必填决定**：子代理完成任务时，最终回复必须带 `MEMORY:` 行（没有可复用教训就写 `none`）；PM 通过 `superteam_complete(memory_note=...)` 把这行原样写进执行该步骤的员工记忆。`memory_note` 在 `superteam_complete` 和 `superteam_employee_work(action="complete")` 中都是必传项，漏传会报 `MEMORY_DECISION_REQUIRED`；传 `none`（或 `无` / `n/a`）表示明确决定不记。返回值带 `memory_recorded` 与 `memory_decision`（`saved` / `none`），事件流写入 `employee_memory_decision` 留痕。PM 也可以在交付时用 `memory_note` 写自己的长期记忆。员工专属直聊里只有用户明确要求时才允许 `remember`；信箱 ack 的 `memory_note` 仍是可选。worker 在正常收尾前被中断（PM stop/retry、强制拉会、租约过期）时，Host 会读取其会话事件，把最后一条 `MEMORY:` 行暂存为 `memory_candidate` 信箱邮件（`digest` + `requiresAck`，不直接写记忆、不单独唤醒）；员工下次唤醒处理信箱时自己决定：认可就在 ack 时把确认后的精简教训（≤1000 字）填进 `memory_note`，不认可就直接 ack 丢弃。没有产出或写的是 `none` 则不投递。
- **单条记录，不是文件**：每名员工的长期记忆在 SQLite `employee_memory` 中只有一条逻辑记录（历史版本在 `employee_memory_history`），没有可自由读写的 `memory.md` 或记忆目录。员工只能通过 `superteam_employee_chat`、`superteam_memory`、`superteam_complete` 等工具读写；提示词、入职信和工作包都会明确禁止直接创建、读取或修改记忆文件/目录。需要分类、保存更长内容或分享给同事时，写入 `superteam_documents` 的文档。
- **下次自动带入**：员工下次接到任务时，工作包会自动附带该员工最近一段长期记忆，默认上限 1600 字符。完整员工记忆、用户决定、评审反馈与上游结果保存在该次派发的只读 handoff 文件中，可按行读取；员工开始执行前需读取相关完整交接内容。
- **可压缩**：记忆太长时，状态里 `needs_compaction` 会变为 `true`，可以整理后压缩重写；覆盖前的旧内容最多保留最近 5 份版本。员工在直聊会话里可通过面板的「重置上下文&整理记忆」按钮，先主动整理压缩自己的长期记忆，再换到新的空白会话。
- **自动遗忘**：员工记忆里由系统追加的带时间戳工作教训（`- [时间] [任务] ...`）有保留期与条数上限：默认超过 90 天的条目在下一次记忆写入时自动遗忘；带时间戳条目超过 `memoryMaxEntries`（默认 40）时把最旧的清到上限的约 80%，留出余量。自动遗忘前会把整份旧记忆快照进 `employee_memory_history`（仍是最多 5 份），并写 `employee_memory_forgotten` 事件（只记数量/原因，不记正文）。没有时间戳的长期约定、职责、偏好不会自动删；PM 也可以用 `superteam_memory(action="forget", query="...")` 手动删掉包含关键词的条目。保留期与上限可用 `superteam_team_settings(action="set", memory_retention_days=..., memory_max_entries=...)` 调整，保留期 0 表示不按时间过期。
- **安全边界**：记忆保存在项目 SQLite 账本中，不同项目各自独立。不要把密钥、私人信息或隐藏推理写进记忆；账本是普通文件，团队之外的进程可以读取和修改它。
- **可版本管理**：`.super-team/` 可以放进 Git，便于团队审计和迁移；如果项目里有敏感内容，请自行决定提交哪些文件。插件本身不会替你提交或推送任何东西。

---

## 配置与安全边界

**插件会做的事**

- 自动创建 `.super-team/`，把主 PM 会话记录在 `office.json`，并在首次绑定时将 DSH 会话标题设为 `PM · 项目名`；
- 拒绝在非主 PM 会话里修改团队账本；只有明确确认后才允许迁移指挥台；
- 任务状态机、证据、连续失败预算、默认单活跃约束；每个任务独立 worktree/分支、写范围 strict/advisory 模式、资源池检查、每仓库串行 Git 合并队列与隔离回归；并发数只控制同时运行的任务数；
- `superteam_tick` 只操作绑定到当前主 PM 会话的那一条值班调度；
- 员工 worker 没有 PM 的 `superteam_*` 管理工具、定时任务和子代理派生工具；只注册员工侧 `superteam_employee_chat` / `work` / `ticket_submit` / `tools` / `mailbox` / `documents` / `superteam_task_materials` / `superteam_task_progress`，并在预设 scope 注册账本访问守卫；
- PM 的步骤限制为当前项目账本、主 PM 会话、`maxParallelWorkers` 容量、写范围模式和资源池/独占槽；
- 所有结果和反馈落盘在任务状态里。

**当前版本不会强制做的事**

- 工具守卫在工具层强制：PM 和员工预设都拒绝文件工具直接访问 `ledger.sqlite*`；员工预设会在 agent 创建/恢复时检查会话 cwd：cwd 是任务 worktree 时 `sandbox/mode` 为 `workspace-write`，直聊席位、项目根目录及其他非任务 cwd 一律 `read-only`。员工领取任务后切换 cwd 到任务 worktree 并切到 `workspace-write`；完成、租约过期或强制中断后切回项目根目录并恢复 `read-only`。文件与 Shell 写入只能落在该员工当前会话 cwd 内（DSH 工作区限制，可能额外允许平台临时目录），文件工具写 cwd 外和 Shell `workdir` 指向 cwd 外都会被守卫拒绝；例外是当前任务自己的 `.super-team/materials/<task_id>/` 共享资料区（可通过工具或文件工具读写，交接资料不再放业务源码）。员工还拒绝其余 `.super-team` 控制文件（只允许读 `handoffs` 和当前 worktree、写当前 worktree）以及包含 `.super-team` 或 `ledger.sqlite` 的 Shell 命令；PM 仍可管理 `config.json` 等非账本配置。仓库权限矩阵在路径所属仓库上叠加读/写级别：嵌套成员仓库按最长根命中，`glob`/`grep` 的目标目录若包含无权限仓库会直接拒绝，`apply_patch` 的移动目标也会校验；策略不可用时 fail-closed。**该矩阵只对文件工具和领取/派发门禁做硬拦截；Shell 的路径检查仍是护栏，已发布的 `superteam_tools` 脚本以 Host 权限在项目根运行，二者不构成仓库级硬读隔离。** 读取在 `workspace-write` 下仍可跨 cwd，但账本与 `.super-team` 控制文件被守卫拒绝。Shell 文本检查是补充护栏，不是完整 OS 隔离；所有任务在各自 worktree 中工作，账本留在主工作区，非 git 项目不能领取任务。员工工具采用显式白名单，未列出的工具默认拒绝：DSH 基座注入的 `cua_run_code` 仍可能出现在员工可见工具列表中，但调用时会返回员工工具不可用。`superteam_tools` 只执行用户审核发布的共享工具，仍按 Host 权限运行，是设计内的跨目录出口。
- 插件限制了同一项目的主 PM 会话和 active 上限，但无法阻止你在别的会话或外部工具中同时改同一个仓库；主工作区允许有本地改动，但外部并发修改会让当前 main base 变化，隔离集成会检测并安全失败而不是自动覆盖你的改动。
- 任务每个 done 步骤会自动 checkpoint，最后一步完成后在隔离临时 worktree 合并并运行回归，成功才 fast-forward 真实 main；它不会 push、部署、发布、发消息、删除生产数据、付费或改密钥；按 PM 规则，这些需要你明确确认。
- 仍未实现：`max_steps` 硬性截断和风险分级流程模板。这些在 mygame 的优化需求单中属于后续 P1/P2。
- 后台值班依赖 DSH 进程运行；DSH 不在运行时不会触发。
- 没有独立的 Web 仪表盘：左侧全局「超级团队」页是跨项目的只读总览，所有写操作仍只在项目主 PM 会话的配置面板里完成；看板仍是 `.super-team/BOARD.md`。
- 团队模板只定义岗位编制、默认员工种子和流程，不会给员工新增工具能力；美术模板仍依赖员工当前可用的技能/工具（例如出图能力）。自定义模板保存在用户级模板库而非项目账本：手动删除模板库文件会丢失自定义模板，但已经套用的项目配置、员工记忆与任务历史不受影响。
- 员工模型可以独立配置，但插件不会代你配置 DSH 的提供商或 API 密钥；某个 `provider/model` 不可用、无权限或额度不足时，worker 启动或模型请求会失败，需要先在 DSH Models 设置中修好路由。

---

## 常见问题

**问：我是不是每个需求都要新建一个会话？**
答：不是。每个项目只创建一次长期 PM 会话（项目指挥台），以后所有派活、追问都在同一个会话里完成。新需求会在同一个会话里被 PM 加进任务队列。

**问：我已经不小心为同一个项目开了第二个「超级团队」会话怎么办？**
答：新会话里的 PM 会识别出已有长期指挥台并提示你回到原会话，不会在那里创建任务。回到原会话（标题通常是 `PM · 项目名`）即可。如果原会话确实丢了，明确告诉新会话里的 PM：“把项目指挥台迁移到这个新会话并确认”，它才会调用 `superteam_adopt_session(confirm=true)`；有活跃任务时迁移会被拒绝。

**问：怎么让它自己主动推进，而不是等我每次开口？**
答：对 PM 明确说一次“长期跟进/主动值班，每 N 分钟检查一次”。它会为当前主 PM 会话创建后台定时检查。已有队列中的工作会被自动推进；没有工作时只做极简收尾，不创建任务。不要在没有用户授权时手动使用 `schedule_create` 或其它方式绕过 `superteam_tick`。

**问：为什么没有待办时后台检查不加消息？**
答：值班是工作检查，不是推送。没有 ready/active/待用户输入的事项时，PM 不会新建任务或修改调度，只会极简收尾；会话记录里可能出现一条很短的检查记录，但不会作为正式工作结果打扰你。

**问：子代理会直接跟我说话吗？**
答：不会。子代理的最终回复回到 PM，PM 解析结果、推进流程；只有需要决定、阻塞或最终交付时 PM 才找你。

**问：换一个会话/重启 DSH 后记忆还在吗？**
答：账本和员工记忆还在项目目录里（`.super-team/ledger.sqlite`）。主 PM 绑定也记录在 `.super-team/office.json`。请在原来的长期 PM 会话继续；如果原会话不可用，可按上面的迁移流程处理。

**问：能把不同岗位绑定不同模型吗？**
答：可以。通过 `superteam_employees(action="set", employee_uid="E0004", model={provider, model, reasoning_effort})` 或配置面板的员工表单设置。例如 PM 用 DeepSeek、策划员工用 Kimi K3.2 Flash。没有写 `model` 的员工继承 PM 会话的模型。注意：模型必须是 DSH Models 中已经配置的提供商路由；DSH 访问不到豆包工作会员内的模型额度，需要一个可用的 API 路由/密钥。

---

## 发布 / 更新到 GitHub

本目录已是一个可发布的插件包，当前远程仓库：

```text
https://github.com/yuyuaqwq/dsh-super-agent-team
```

发布前运行检查。截至 2027-01-02 共 **307 项测试全部通过**，覆盖账本与状态机、自主迭代与版本队列（版本引用真实工单）、统一工单类型注册表与模板默认类型、类型与字段选项配色、默认色持久化、报告人/负责人流转与多负责人、员工提交工单工具、新员工入职信（首次领活 ack 与资源入口）、员工文档系统（员工归属、五层文件夹、分页读取、只读分享、共享/更新信箱通知、目录树浏览、树内标题直达正文、Markdown 渲染、文档信息与正文分层、员工账本守卫与工作区写限制、面板与 Host 权限）、统一工具（脚本/流水线统一 kind、嵌套、步骤传参、版本固定、草稿/发布/启停/授权/身份解析、执行契约、示例与面板）、版本工作台与工单卡片视觉结构、工单与版本折叠展开、插件 YAML 配置缩进保护、工单字段/自定义字段/评论/关闭重开、任务详情与保存视图/自定义字段筛选/跨项目共享视图、版本页与全局页跳转、工单页布局与视觉结构、Host RPC 与面板操作（含页签快速计数与只读信箱查看）、长期值班、模板、直聊与会议、统一员工信箱与上线闸门、员工信箱查看（含展开全文与附加数据）、员工自主唤醒、任务存储与迁移，以及真实临时 git 仓库上的统一任务 worktree/并行写范围 strict 与 advisory/空范围不锁项目/检查点自动提交/同文件不同位置自动合并/资源池 qa 与 audit 拆分/容量与独占槽/版本工单上限超过 5 与活跃版本调整/未挂版本预研进展/任务共享资料区/冲突回 developer 且 main 不变/回归失败重试/队列不被单项阻塞/脏主工作区不阻塞/连续失败预算与 resume 新方案/worker 名称唯一化/模型覆盖/预算/租约测试；更细的旧分项见下方历史验证记录：

```bash
npm run check
```

`npm run check` 会先做语法检查，再运行 `node --test test/*.test.mjs`。仓库的 `.github/workflows/check.yml` 会在 push / pull request 时执行同一命令。

然后：

```bash
git add .
git commit -m "..."
git push
```

仓库里的 `LICENSE` 是 MIT 许可。

---

## 验证记录

稳定能力在 Windows + DSH `0.4.0-rc.1` 上验证过；v0.4 面板与全局页已在 Windows + DSH `0.4.0-rc.2` 上验证：

- 仓库访问矩阵与工单尾部流程编辑（2027-01-02）：`npm run check` 全量 **297 项测试全部通过**。新增 `test/repo-access.test.mjs` 与 `test/flow-edit.test.mjs`：仓库 `access` 默认/显式规则与校验、岗位并集有效级别、`pm` 隐式只读、新建仓库空权限、嵌套仓库最长根与目录搜索拦截、领取/候选/自主席位对全部仓库的 `read` 门禁、策略同步解析（PM 绑定、员工直聊绑定、任务 worktree），以及工单当前步骤起尾部编辑、完成前缀与指定员工锁定、`needs_human` 继续改流程并 `resume`、active 拒绝、`resumeStatus=ready_delivery` 拒绝、`ticket_flow_updated` 审计；员工守卫测试新增读/写/目录搜索/apply_patch/Shell 与 fail-closed 分支。

- 当前 137 项测试逐文件运行全过（含 22 项客户端静态检查）；Host RPC 覆盖未初始化读取、绑定、快速创建团队、岗位模型保存、副会话拒绝写入、错误预设拒绝绑定、接管确认与迁移、值班启用/暂停/恢复/取消，以及按工作区列出团队、读取团队快照与岗位详情、损坏账本隔离和只读边界；模板测试覆盖六个内置模板（含快速修复两岗与研究单岗）、自定义模板库增删改查/坏文件隔离、无任务替换/有任务合并、模型保留/回退、任务引用保护、模板 RPC 权限边界与 PM 模板工具；岗位直聊测试覆盖绑定持久化/PM 角色保护/同会话冲突、worker 直聊工具读取共享记录与活动 worker、只写自己记忆不改任务状态、未绑定 worker 拒绝，以及 DSH 预设数量仍为两个；新增测试覆盖：代号自动生成/显式唯一/标题同步/旧值回退、自主唤醒必须先有直聊席位、工作中禁止新建直聊与留言队列的读取消费、PM 无法代领/代完成自主步骤、worker 仅能为绑定席位 claim/complete、Host 只对可执行步骤唤醒且空转不唤醒、强制拉会确认/账本转 `needs_human`/取消 seat 或 PM worker 子代理/迟到完成被拒/会后 resume 重试、旧空白直聊补开场一次、多岗位会议并行发言/写记录/通知 PM/强制中断确认/容量与部分失败、直聊绑定/既有 worker 直聊应用岗位模型、错误 preset 自动重建并改绑、已归档直聊自动重建、延迟用量与投影缓存归属旧 worker；存储测试覆盖任务元数据/追加历史/派生结果、任务修订号 CAS 与 `task_update`、岗位会话与记忆索引、记忆版本上限、旧账本 dry-run 与迁移、集成产物外置、事件按月拆分和结果重放校验、v2→v3 任务升级；并行测试使用真实临时 git 仓库，覆盖独立 worktree/分支、容量上限、未集成任务对主线不可见、写范围锁、tester 资源锁、回归失败不改主线并自动回到同一分支重做、修复后集成成功、合并冲突保留任务分支并进入 `needs_human`、集成回归等待另一个 serial 步骤完成（`RESOURCE_LOCKED`）、两个自主席位并行领取/完成、非 git 回退串行、缺少回归命令拒绝开启并行，以及 PM `subagent` 启动参数把 cwd 设为任务 worktree；本轮新增覆盖角色配额 `ROLE_CAPACITY`、任务依赖 `DEPENDENCIES_PENDING`、步骤/角色模型覆盖在 claim/dispatch/status 中生效、worker 控制 `status/heartbeat/steer/stop/retry` 与主 PM 权限、证据 `base_commit` 绑定到历史/角色记录/集成结果、租约续期/过期回收、任务预算写入工作包并触发一次性 Host 收束告警、任务 `memory_filter` 只筛工作包摘录而 handoff 保留完整岗位记忆、DSH session 模型 step/工具调用/token 指标聚合、交付成功移除已集成 worktree 但保留分支，以及 `panelSnapshot` 不触发 git 就绪探测；
- 截至 2026-12-31，`npm run check` 全量 **172 项测试全部通过**（含 25 项客户端静态断言、`task-views.test.mjs` 4 项、`board-moves.test.mjs` 1 项、`ticket.test.mjs` 9 项、`iteration.test.mjs` 14 项、Host 与并行 git 测试等）；以下逐项记录中出现的旧数量（如 137 项）是当时里程碑的历史快照。下方「本轮新增覆盖」段落保留当时的并行/存储细节；
- 最新真机界面验收（2026-12-31）：在 Desktop 的 `desktop` profile（已通过 `link:` 启用本包）里实际通过超级团队面板点击「快速创建团队」，创建并绑定 `PM · dsh-super-agent-team`；把 6 个不同状态/类型/标签的工单写入账本后，在会话面板与全局页均实际点击「列表 / 看板」，观察到七个状态列（待开始 3 / 进行中 0 / 正在交付 0 / 待交付 0 / 待你决定 1 / 已交付 1 / 已取消 1）以及任务的「详情」按钮；全局页按设计只读，面板显示「已保存视图」「视图名称」「保存视图」「看板」等新控件。运行中的 Host 进程启动于本次代码更新之前，实际保存视图时返回 `unknown Superteam panel endpoint: saveTaskView`，打开详情时返回 `store.ticketDetail is not a function`；插件管理器对 Host 行报告 `restart-required`（`unmanaged-plugin`）。完全重启 DSH 后，Host 侧功能已在真实界面全部通过验收：任务页不再出现 Host 未更新提示，类型、严重级、标签与「已取消 1」统计正确；以「看板 + 待你决定 + 任务 + content」筛选后输入名称「待决定的内容工单」并点击「保存视图」，出现「视图已保存」且 `.super-team/task-views.json` 写入 W0001；全局页选中该视图后只读应用（列表切到看板、显示 1 / 6、待你决定列 1 张卡，无保存/删除控件）；回到主 PM 面板删除该视图后显示「视图已删除」，文件回到空列表。打开 T0003 详情看到目标/验收/类型/标签/优先级与两条评论，发表评论后出现「评论已添加」并写入 `comments.jsonl`；Esc 只关详情弹窗、面板保持打开；T0004 详情正确显示交付/验收活动历史与证据路径；全局页详情为只读、不出现评论输入框。验收用的测试账本、验收脚本与临时 PM 会话已删除/归档。Host/Store 行为由 `test/task-views.test.mjs`、`test/host.test.mjs`、`test/ticket.test.mjs` 覆盖；客户端保留 Host 未更新提示与友好错误文案（`hostRestartRequired`）。
- 当前 Desktop 界面中已观察到「超级团队配置」输入框入口，`conversation.composer.dock` 的实时 slot occupant 为 `superteam-panel`；
- 当前 Desktop 实时 slot 中 `sidebar.panellist / superteam / order 60` 与 `main / superteam` 均为 active occupant；已通过 UI 自动化实际点击打开全局页，验证了「mygame」项目的数据读取、四个主分区、岗位详情的记录/记忆页签、任务搜索/清除筛选以及刷新，并在验证后切回当前会话；
- 当前 Desktop 中实际打开「mygame」主 PM 会话的超级团队配置面板并进入「策划 / 架构」编辑表单：模型下拉从 DSH 模型目录列出已配置路由并按提供方分组，当前模型正常选中；改选另一模型后，推理强度下拉更新为该模型的 Off / Low / High / Max 选项。随后取消编辑并关闭面板，没有保存或修改配置；
- 当前 Desktop 中实际打开 `PM · mygame` 的「模板」页签：当时显示 4 个内置模板；美术团队预览在已有任务的 `mygame` 上正确显示“合并补充”和新增岗位；复制为自定义进入草稿编辑器，岗位编辑表单的模型下拉正常显示；保存副本后列表变为 5 个并出现「模板已保存」，删除副本后回到 4 个并出现「模板已删除」；随后关闭面板并把主区恢复到验证前的全局「超级团队」页。后续新增快速修复/研究模板后，模板库测试覆盖 6 个内置模板；没有在 `mygame` 上重新点开模板页，也没有实际套用模板，套用写入语义由 Host/Store 测试覆盖；
- 当前 Desktop 中打开 `PM · mygame` 配置面板的「岗位」页，确认策划 / 架构、数值 / 平衡、开发、测试 / 验收、审计 / 评审每个非 PM 岗位都出现「找 TA 聊聊」按钮，PM 岗位不出现；本次未点击创建直聊会话（避免把测试绑定写进用户项目），直聊绑定、注入、worker 工具与权限由 Host/Store/worker 测试覆盖，随后关闭面板并切回用户当前会话；
- 当前 Desktop 中实际进入 `PM · mygame` 的「测试 / 验收」编辑表单，确认出现「姓名 / 代号（可选）」输入框与「允许自主唤醒 / 领活」开关；勾选开关后出现「检查间隔（分钟）」数值框（默认 30，说明 5–1440 与事件优先/冷却补漏），随后点「取消」且把面板恢复为验证前的「任务」页签；没有保存任何岗位修改，也没有在 `mygame` 点击留言/强制拉会或创建直聊绑定。忙碌弹窗、留言与强制拉会走 Host/Store/客户端静态与集成测试；
- 并行改造后再次实际打开 `PM · mygame` 的超级团队配置面板并点击「刷新」：概况/岗位/任务页签正常加载，未出现读取失败或错误提示；随后关闭面板恢复原会话。没有在 `mygame` 上开启并行或写入测试 worktree；并行行为由真实临时 git 仓库上的自动测试覆盖；
- 当前运行中的 profile 已热加载模板 Host 接口、岗位直聊 Host 接口、并行/集成 Host 逻辑和客户端面板；模板、岗位直聊与并行依赖的 PM / 执行岗预设改动（`superteam_team_template`、`superteam_team_settings`、`superteam_worker_control`、`superteam_task_create` 的依赖/模型覆盖参数、worker 的直聊/自主执行模式与 `superteam_role_chat` / `superteam_role_work`、worktree cwd 切换、persona 更新）因运行中的 preset 属于 unmanaged 模块，插件管理器报告 `restart-required`，需要重启 DSH 后由新 PM/岗位直聊会话加载；重启前不要依赖新 worker 工具或自动集成实际派发；
- 「打开主 PM 会话」按钮已验证出现在页面上；为避免把当前对话切走或改动其他会话的未读状态，未在正式 profile 里实际点击跳到另一条 PM 会话，跳转逻辑由代码审查与自动化注册测试覆盖；
- 多项目切换在当前 profile 只有「mygame」一个有团队账本的项目，无法在正式 profile 里做第二项目实点；多项目发现、去重、损坏隔离由 Host 测试覆盖；隔离 Web 的真实 Host RPC 另已覆盖读取、绑定、岗位模型保存、值班启用/暂停/恢复/取消、副会话只读拒绝和接管；
- 当前模型不支持图片输入，CUA 截图不可用，因此全局页的像素级视觉、明暗主题和窄窗口布局尚未完成截图验收（已通过 UI 自动化读屏验收到结构与交互）；
- 隔离的 DSH 测试 profile 安装本包后，预设列表显示 `superteam` 与 `superteam-worker` 且无损坏诊断；
- 真实模型端到端（v0.1）：PM 创建任务 → 派出 `dev-...` 子代理写入文件 → worker 完成后 PM 自动被唤醒 → 派出 `qa-...` 独立验收 → PM 保存交付文件并交付；
- 真实模型端到端（v0.1）：单独使用 `developer` 步骤，PM 交付并写入 PM 自己的长期记忆；
- 真实模型端到端（v0.2）：PM 首次 `superteam_status` 自动绑定主 PM 会话、会话标题变为 `PM · superteam-longterm-demo`；收到“长期值班，每 1 分钟”指令后调用 `superteam_tick` 创建一条 60 秒 schedule，`office.json` 记录该 schedule id；等待后观察到 DSH 实际投递定时消息、PM 自动唤醒并检查账本（无待办时只留下极简收尾，不创建任务、不改调度）；
- 真实模型验证（v0.2）：在同一项目新开第二个 `superteam` 会话并要求派活/开启值班，PM 识别出已有主指挥台并拒绝写入；`office.json` 的主 PM 会话不变，任务账本仍为 0 个任务；
- 真实模型验证（v0.3）：通过 PM 对话调用 `superteam_role_config` 把 `planner` 改名为“主策划”并设定模型 `commandcode / moonshotai/Kimi-K3.2-Flash`；数值岗 `balance` 存在。随后运行一个仅 `planner` 步骤的任务：PM 会话仍使用 DeepSeek 模型，策划子代理会话的模型记录为 `commandcode / moonshotai/Kimi-K3.2-Flash`；子代理完成后 PM 自动被唤醒并完成交付；
- 开发/测试各自的经验分别写入自己的工作记忆，且下一个开发任务的工作包中能看到开发自己的旧记忆。

- 看板状态流转与视图排序（2026-12-31）：新增 `ticketTransition`（`close` / `reopen` / `escalate` / `resume`）与 `moveTaskView` Host RPC、面板看板拖动与「移动到…」菜单、关闭原因/提问/回答对话框以及保存视图上移/下移；`npm run check` 全量 172 项通过，覆盖主 PM 权限、revision CAS、视图重排与客户端断言。完全重启 DSH 后完成真机验收：7 个工单的面板看板上出现 6 个安全移动菜单（已交付 T0006 无菜单），T0004 只有「移动到 待交付」，T0007 重开目标是待你决定；实际通过菜单把 T0001 升级为待决定（问题与两个选项落盘）、点选项回答后回到待开始；T0004 回答 CSV 后进入待交付；T0002 关闭时未选原因被拦截，选「不修复」后关闭并重新打开回待开始；T0007 重新打开后原问题恢复为待你决定；Esc 只关移动弹窗、面板保持打开。保存视图上移/下移后 UI 与 `.super-team/task-views.json` 顺序一致，边界按钮禁用；全局页看板只读，无移动菜单与排序控件。限制：当前 CUA 运行环境无截图能力，窗口定向拖拽未能触发 Chromium 原生 HTML5 拖拽，指针拖拽手势未能在本轮自动化中证实；菜单路径和落盘状态已实际验证，拖拽处理器（含快速投放读取 dataTransfer 的竞态修复）与安全流转矩阵由 `test/client.test.mjs`、`test/board-moves.test.mjs` 覆盖。

- 工单自定义字段（2026-12-31）：新增 `.super-team/ticket-fields.json` 字段定义存储、任务 `custom_fields` 校验与持久化、`saveTicketField` / `deleteTicketField` / `updateTicketFields` Host RPC 以及 `superteam_ticket_fields` PM 工具；面板增加字段管理区，详情弹窗支持按类型编辑字段值，任务行/卡片显示字段徽标，关键词搜索匹配字段名与值。定义类型/选项变更使既有值失效时拒绝保存，字段仍被任务引用时拒绝删除；字段值与任务更新共用 revision CAS 和「待开始/待你决定普通任务可编辑」限制。`npm run check` 全量 182 项通过，新增自定义字段存储、Host 权限/CAS、PM 工具与客户端渲染/接线测试。完全重启 DSH 后完成真机验收：在临时 PM 会话面板的「自定义字段」区新建 `source` 文本字段（显示名「来源渠道」、说明「工单来源」）、改名后删除，界面与 `.super-team/ticket-fields.json` 一致；把「客户层级」选项收窄为仅「普通客户」被拒绝（`TICKET_FIELD_INCOMPATIBLE`，提示 T0001 已有值失效），删除仍被 T0001–T0004 引用的「客户层级」被拒绝（`TICKET_FIELD_IN_USE`），两个定义都保持不变。T0001 详情中把单选改为「普通客户」、勾选改为「否」、评分改为 7、交付日期改为 2027-03-20、备注改为「改为普通客户跟进」后保存，界面提示「自定义字段值已保存。」，`.super-team/tasks/T0001/task.json` 的 `custom_fields` 与 revision 2 落盘，列表徽标同步刷新；面板与全局页搜索「普通客户跟进」均只显示 T0001（显示 1 / 4）。已取消的 T0003 详情只读展示字段值、无编辑表单；待你决定的 T0002 详情有「保存字段值」按钮；全局页无字段管理区，T0001 详情没有保存按钮且只读展示全部字段值。临时账本与夹具脚本已删除，临时 PM 会话已归档并切回原对话。

- 保存视图自定义字段筛选（2026-12-31）：新增 `filters.custom_fields` 的可选持久化与旧视图兼容读取；主 PM 面板与全局页新增可折叠的「自定义字段筛选」，支持文本包含、单选/日期/数字精确相等、勾选是/否，多条件按 AND 组合。保存视图时严格校验字段键与类型值，空条件不写入；读取时忽略指向已删除字段或失效定义的条件但保留其余筛选。字段类型/选项变更与删除现在同时检查任务值和保存视图引用。`npm run check` 全量 188 项通过（新增 2 项存储、1 项 Host 与 3 项客户端测试）。2027-01-01 完全重启 DSH 后完成真机验收：临时 PM 会话的字段筛选区显示 6 个控件的筛选面板；「客户层级=重点客户 + 需跟进=是」只命中 T0001（显示 1 / 4），「客户层级=普通客户 + 需跟进=否」只命中 T0002（1 / 4），备注包含「vip」命中 T0003/T0004（2 / 4，大小写不敏感），评分精确等于 9.5 命中 T0001/T0003（2 / 4），交付日期等于 2027-03-01 只命中 T0004（1 / 4）；清除筛选恢复 4 个任务且计数归零。保存视图「普通客户待跟进」时 `filters.custom_fields` 落盘为 `{customer_tier:"普通客户", follow_up:false}`；改为「重点客户 + 备注包含客户A」同名覆盖后仍是一个视图 W0001，条件更新为 `{customer_tier:"重点客户", note:"客户A"}` 且 updated_at 前进；清除后从下拉选择该视图，控件恢复、筛选面板自动展开、只剩 T0001（1 / 4）。另存「仅 Web」（来源渠道=web，显示 0 / 4）为 W0002；把来源渠道选项收窄为仅 email 被 `TICKET_FIELD_INCOMPATIBLE` 拒绝（提示保存视图 W0002 的条件失效），删除来源渠道被 `TICKET_FIELD_IN_USE` 拒绝（提示被保存视图筛选 W0002 引用），磁盘字段与两个视图保持不变。全局页可展开自定义字段筛选并只读应用「普通客户待跟进」（恢复重点客户 + 备注客户A，只显示 T0001，筛选面板自动展开），且没有保存/删除/上移视图与字段管理控件。临时账本与夹具脚本已删除，临时 PM 会话已归档并切回原对话。

- 保存视图跨项目共享（2027-01-01）：新增 `src/shared-views.mjs` profile 级共享库（默认 `~/.dsh/superteam-shared-views.json`，受 `DSH_PROFILE_DIR` 覆盖）、`shareTaskView` / `removeSharedTaskView` Host RPC 与 `getPanel` / `getTeam` 的 `shared_task_views`；主 PM 面板「跨项目共享视图」栏可发布当前本地视图、移除自己项目发布的共享视图并只读应用，全局页只读应用。共享库最多 100 个视图，同名仅发起项目可更新，移除仅限发起项目；读取按目标项目字段定义清理 `custom_fields` 条件，文件损坏/版本不支持返回 `SHARED_VIEWS_INVALID`。`npm run check` 全量 194 项通过（新增共享库/跨项目 Store 3 项、Host 1 项、客户端 2 项）。本批新增 Host RPC 与读取逻辑需完全重启 DSH 后加载；跨项目真机验收待重启后补记。

- 面板整合与版本发布页（2027-01-01）：主 PM 面板新增「版本」页签（页面标题「版本发布」）与 `getVersions` / `approveVersionRelease` Host RPC，页签顺序调整为概况 / 工单 / 版本 / 岗位 / 模板 / 值班并完成相关「工单」文案；全局页改为项目列表与基本信息 + 「打开 PM 面板」跳转（进入 PM 会话并自动展开配置面板）。`npm run check` 全量 198 项通过（新增 Host 版本 RPC 1 项、客户端面板/版本页 3 项）。本批新增 Host RPC 与版本页读取需完全重启 DSH 后加载；真机验收待重启后补记。页签显示名在 2027-01-01 缩短为「版本」。

- 工单页视觉整理（2027-01-01）：在 mygame 项目用 CUA 只读检查后完成工单控制区、统计条、列表滚动、工单卡片和看板列高的整理；实测首个工单顶部边界从约 693px 提前到约 502px，看板长列高度从最高约 2682px 收敛到 674px。当前 CUA 模型不支持图像输入，无法截图做像素级对比，检查基于无障碍树元素边界与 CSS 结构。`npm run check` 全量 199 项通过（新增 1 项客户端界面结构测试）。

- 统一工单模型与可配置类型（2027-01-01）：按“需求、缺陷、任务都是一种工单”的方向重构，不再保留旧账本兼容。`task` 仍是唯一执行真源；新增项目级 `ticket_types` 注册表（key / label / description / steps），内置 feature、bug、task、research、chore、epic，并支持自定义类型；创建工单时显式 steps 优先，否则使用类型默认流程，最后回退项目默认流程；bug 默认 developer → tester → auditor。模板携带 `ticket_types` 并在套用时合并/替换，模板保存、预览和应用均显示类型差异。工单新增 `reporter_role` 与 `assignee_role`，负责人随步骤推进自动流转并在交付后保留最后负责岗位；`superteam_ticket` 列表可按负责人/报告人筛选；`roleDetail` 与岗位直聊 `superteam_role_chat(action="read")` 的 activity 返回 `assigned_tickets` / `reported_tickets`；worker 新增 `superteam_ticket_submit`，reporter 强制为绑定岗位、流程与初始负责人取自类型默认流程。版本 schema 升级到 2，使用 `ticket_ids` 引用真实工单；激活不创建任务，门禁由全部引用工单交付后自动生成；取消只解除引用并取消未完成 gate；版本引用的普通工单仍可编辑、关闭和重开，只有 gate 被锁定；跨范围依赖限制移除。版本页改为从真实工单选择“加入工单”，需求表显示真实工单的类型、状态、负责人、流程和优先级。Host 新增 `createTicket` / `updateTicket` / `saveTicketType` / `deleteTicketType`，`versionAction` 改为接收 `ticket_ids`；新增 `test/unified-tickets.test.mjs` 并重写版本/工单/Host/客户端相关测试，`npm run check` 全量 207 项通过。当前项目演示账本已按新模型重建：v1.0/v1.1 走完真实交付并已发版，v1.2 待人工批准发版，v1.3/v1.4 排期并关联待处理工单，另留一张未进版本的缺陷单；`mygame` 尚未迁移。新增 Host RPC 与工具需完全重启 DSH 后加载，本次未自动重启；真机界面验收待重启后补记。

- 工单与版本折叠展开（2027-01-01）：版本列表改为可展开/收起的手风琴交互，进入版本页或刷新版本数据时默认定位到当前版本并展开；展开的版本详情直接显示在对应版本行正下方（不再单独放在列表底部），点击其他版本会在该行下方内联展开，点击当前版本行可收起详情，详情卡片提供「收起」。工单行左侧增加 ▸/▾ 展开按钮，展开展示从工单现场和 `getTicketDetail` 懒加载得到的摘要（目标、验收、类型、负责人、报告人、优先级、流程岗位、所属版本、父工单、依赖、关系、标签、自定义字段、创建/更新/交付时间）；直接点击工单标题即可打开工单详情弹窗（卡片和岗位焦点列表同样支持）。`npm run check` 全量 209 项通过（新增 1 项客户端界面结构测试和 1 项 YAML 缩进保护测试）。

- 插件加载配置修复（2027-01-01）：修复 `cordis.patch.yml` 中 worker 提示词 4 行丢失 16 空格缩进、导致 DSH 解析插件配置失败的问题；新增 YAML 块标量缩进回归测试（防止嵌入提示词/配置再次逃出块缩进），`npm run check` 全量 209 项通过。

- 多负责人与版本详情视觉优化（2027-01-01）：工单新增“主负责人 + 共同负责人”模型。`assignee_role` 仍由流程当前步骤决定（领取和交接不变），`assignee_roles` 可额外挂最多 8 位可执行岗位的共同负责人；创建/编辑工具接受 `assignee_roles`，面板新建工单和工单详情弹窗可多选，筛选、岗位名下工单和版本摘要都会包含全部负责人。版本详情改为分层卡片：指标小卡片、工单卡片列表、带背景色的类型/优先级/状态/负责人标签，当前流程节点高亮；`npm run check` 全量 211 项通过（新增 1 项后端多负责人测试和 1 项客户端界面结构测试）。

- 工单配色自定义（2027-01-01）：工单类型注册表新增 `color`（`neutral` / `accent` / `success` / `warn` / `error` / `idle` / `teal` / `violet`），内置类型默认色为需求 success、缺陷 error、任务 accent、调研 violet、杂项 idle、史诗 warn，自定义类型缺省 teal；演示项目的事故类型使用 error。accent 在类型标签中映射到蓝色 business 主题色，violet 映射到紫色 done 主题色，teal 由绿色与蓝色混合，idle/neutral 保持中性灰。主 PM 可在面板的类型管理表单或 `superteam_ticket_types` 中配置，模板携带并合并类型颜色。读取旧配置时会把缺失的默认色写回 `config.json`。单选自定义字段新增 `option_colors`（选项名 → 主题色名），可在字段管理器中为每个选项选色，并通过 `superteam_ticket_fields` 的 `option_colors` 写入。颜色只存主题色名，统一走 DSH 主题 token，浅色/深色主题自动适配；类型颜色应用在工单行标题、展开摘要、详情弹窗、看板/版本页类型标签和模板卡片，选项颜色应用在字段选项预览、工单行/展开摘要和详情弹窗。优先级与严重级保留固定语义色。`npm run check` 全量 214 项通过（新增 1 项后端配色测试、1 项默认色持久化测试、1 项 Host 配色断言和 1 项客户端配色结构测试）。

- SQLite 账本第一阶段（2027-01-01）：新增 `.super-team/ledger.sqlite`（WAL）和 `src/sqlite-ledger.mjs`，任务、步骤历史、评论、版本、事件进入事务型数据库；`TeamStore` 的 `_readStateUnsafe` / `_saveState` / 评论 / 版本 / 事件入口改为 SQLite，任务元数据与历史用 `BEGIN IMMEDIATE` 事务提交，进程内状态缓存按任务数据版本失效。新增 `scripts/migrate-to-sqlite.mjs` 一次性导入旧 JSON 账本（v1 state.json / task schema 2 先转换到 schema 3），旧元数据归档到 `archive/json-ledger-<timestamp>/`，`artifacts/`、`release.md`、交付报告、handoff、worktree、岗位记忆保留。当前演示项目已迁移；`mygame` 尚未迁移。`npm run check` 全量 214 项通过。仍待下一阶段：查询级分页、虚拟列表、看板按需生成、员工表与跨进程缓存失效。

- 员工主实体重构（2027-01-01）：把“岗位”拆成能力与分组，员工成为身份主实体。`TeamStore` 配置 schema 升到 2，`config.roles` 只保留 `{ name, assignable }`；员工有永久 UID（`E0001` 起、永不复用）、全团队唯一姓名（trim + NFKC 归一化 + 忽略大小写，改名不改 UID）、可多选的跨岗位 `roles`、职责、模型、唤醒和启用状态。员工与员工私有数据（角色关系、记忆及最近 5 个历史版本、直聊绑定、信箱、会话索引）进入 SQLite 新表 `employees` / `employee_roles` / `employee_memory` / `employee_memory_history` / `employee_chats` / `employee_inbox` / `employee_sessions`。工单新增 `reporter_employee_uid`、`assignee_employee_uid` 和与 `steps` 对齐的 `step_assignees`；领取按“显式员工 → 步骤指定员工 → 同岗位第一个未自主唤醒的启用员工”解析，启用自主唤醒的员工只能由自己的直聊席位领取。Host RPC、PM 工具、worker 工具与提示词全部改用员工 UID；新增 `superteam_employees`，`superteam_role_config` 只管岗位能力。面板与全局页按岗位分组展示员工，员工详情含档案、活动、统计、职责、信箱、工作记录和记忆；团队页新增紧凑的岗位管理区（新增/改名/切换可执行/删除，删除会显示员工占用、未交付工单或版本策略等阻塞原因）；工单/版本显示“岗位 · 员工”，新建工单可为每步指定员工，筛选支持负责员工与报告员工。新增 `src/employee-migration.mjs`：旧岗位生成默认员工并迁移职责、模型、唤醒、记忆/历史、直聊、信箱与会话索引，工单/历史/active claim 补员工 UID 与姓名，旧 `roles/`、旧 `index/` 和旧 `config.json` 归档到 `.super-team/archive/employee-model-<timestamp>/`；脚本输出补员工数量，重复执行返回 `already_migrated`。`docs/ARCHITECTURE.md`、`docs/STORAGE.md`、`docs/ITERATION.md` 与 `README.en.md` 已同步为员工模型。新增 `test/employees.test.mjs` 与客户端岗位管理断言，`npm run check` 全量 218 项通过。

- 真实迁移（2027-01-01）：先在 `.super-team` 副本演练，再备份到 `Desktop\superteam-backups\20270101-105122` 后正式执行。当前项目保留 14 工单、45 条历史、5 个版本、121 条事件，6 名员工沿用旧代号：棠梨（E0001 PM）、橘安（E0002 策划）、溪石（E0003 数值）、北辰（E0004 开发）、云杉（E0005 测试）、木槿（E0006 审计）；14 个工单的提交/负责员工与全部历史员工字段已补齐。`mygame` 保留 14 工单、58 条历史、0 个版本、144 条事件，生成 6 名员工：鹿角（E0001 PM）、听澜（E0002 策划）、海盐（E0003 数值）、霜降（E0004 开发）、山茶（E0005 测试）、栗子（E0006 审计），并保留 3 个直聊绑定（听澜/海盐/山茶）和 6 条会话索引。两项目 config 均为 schemaVersion 2，旧 `roles/` 已归档，二次运行均返回 `already_migrated`。本次 Host/预设/客户端改动需要完全重启 DSH 后才会加载；重启前旧面板与新员工账本不匹配，重启后请实际打开团队页核对员工分组与岗位管理区。

- 项目级共享工具库（2027-01-01）：SQLite schema 升到 3，新增 `team_tools`（按 `tool_id, version` 保存不可变源码/输入 schema/说明/风险/超时/哈希/状态）、`team_tool_grants`（员工 UID × tool_id）和 `team_tool_runs`（运行审计，只存字段名与输入哈希，不存输入原文）。新增 `src/tool-library.mjs`：JSON Schema 校验、单文件 Node ESM 受限执行（系统临时目录、最小环境变量、64KB stdout / 8KB stderr 上限、默认 30 秒超时、数据超 6000 字符截断）。`TeamStore` 新增员工/主 PM/claim token 身份解析、`superteam_tools` 的 list/describe/call/propose，以及仅主 PM 可用的工具库面板 API（保存/发布/删除草稿、启停、按员工授权）；发布新版本会替代旧版本并保留历史，已有授权按工具保留并立即生效。PM 与员工预设只注册 `superteam_tools`，模型侧没有发布或授权动作；草稿不可调用，未授权/停用/未发布分别以 `TOOL_NOT_GRANTED` / `TOOL_DISABLED` / `TOOL_NOT_PUBLISHED` 拒绝并记录。面板新增「工具库」页：上传或从文件读取 `.mjs/.js/.txt` 源码、编辑草稿、查看源码/schema、发布与删除二次确认、按员工勾选授权、启用/禁用、最近 50 条运行记录。新增 `test/tool-library.test.mjs` 5 项、Host 权限/面板测试与客户端结构测试；`npm run check` 全量 225 项通过。当前运行中的 Host/预设/客户端尚未加载本批改动，需要完全重启 DSH 后在主 PM 面板的「工具库」页实际验收；工具库测试使用临时脚本，不会写入项目账本。SQL 写入使用动态占位符 helper，避免长串 `?, ?, ...` 触发上游 DeepSeek 重复检测。

- 面板拆分与工具库示例（2027-01-01）：把原「岗位与员工」页拆成「员工」和「岗位」两个页签：员工页平铺员工名册（UID、姓名、岗位标签、状态、模型、操作），不再按岗位分组显示卡片；岗位页只维护岗位能力、默认流程、岗位列表和增删改，职责/模型/记忆等仍在员工上。工具库页本身只保留草稿、已发布工具、员工授权和运行记录卡片。新增 `src/example-tools.mjs` 与 `scripts/seed-example-tools.mjs`（命令 `node scripts/seed-example-tools.mjs <project-root>`）：4 个示例 `text_stats`（只读，全员授权）、`json_summary`（只读，仅主 PM）、`workspace_files`（只读，仅主 PM）、`note_append`（写入，默认不授权）。已备份当前项目账本到 `Desktop\superteam-backups\20270101-123011-before-example-tools` 并载入 4 个示例；实跑 `text_stats` 成功（run #1），未授权的 `note_append` 返回 `TOOL_NOT_GRANTED` 并记入运行记录。新增示例工具测试后 `npm run check` 全量 226 项通过。本次客户端改动需要重新加载/重启 DSH 后才生效。

- 流水线层（2027-01-01）：SQLite schema 升到 4，新增 `team_pipelines`（版本化输入 schema、有序步骤、推导风险、状态、提出/发布员工）、`team_pipeline_grants`（流水线 × 员工 UID）、`team_pipeline_runs`（运行审计，保存步骤 tool run id 与摘要，不保存输入原文）。新增 `src/pipeline-library.mjs`：流水线定义校验与模板路径解析（`{{input.field}}`、`{{steps.N.summary}}`、`{{steps.N.data.field}}`、`{{steps.N.artifacts.N}}`，整串占位符保留类型，嵌入按字符串/JSON 拼接，拒绝危险键）。`TeamStore` 新增流水线草稿/发布/启停/删除/授权、`superteam_pipelines` 的 list/describe/call/propose、顺序执行与逐步工具审计；发布时把步骤固定到工具当前版本，工具升级不改变已发布流水线，工具禁用会使步骤失败，流水线授权独立于工具授权。PM/员工提示词与工作包同时注入已授权流水线与工具优先规则；新增面板「流水线」页签（主 PM 可编辑，其他会话只读）、Host 六个流水线 RPC（写入仅主 PM，读取可用 `getPipelineLibrary`）。新增 `src/example-pipelines.mjs`：`text_stats_json`（只读，text_stats → json_summary，全员授权）与 `text_note`（写入，text_stats → note_append，默认不授权）；`scripts/seed-example-tools.mjs` 同步导入。新增 `test/pipelines.test.mjs` 4 项、Host 流水线权限/读查看测试与客户端结构测试；`npm run check` 全量 232 项通过。当前项目已备份并载入工具与流水线示例，实跑 `text_stats_json` 成功；需要完整重启 DSH 后流水线页与 `superteam_pipelines` 才生效。

- 统一工具模型（2027-01-01，取代上面的独立工具/流水线两套实现）：按“流水线就是工具，可以套工具或流水线”统一为 `team_tools`（`kind=script|pipeline`）；schema 升到 5，删除旧的 `team_pipelines` / `team_pipeline_grants` / `team_pipeline_runs` 表和 `src/pipeline-library.mjs`、`src/example-pipelines.mjs`，模型入口统一为唯一的 `superteam_tools`，客户端只保留一个「工具库」页签（按 kind 创建脚本或流水线）。流水线步骤 `steps=[{tool_id, input}]` 可引用脚本或其他已发布流水线；保存/发布时固定子工具版本，递归推导风险（任一 write 即 write）和深度（最大 5），最多 8 步；模板占位符与其他执行契约不变。授权按 tool_id 统一：授权流水线即可运行其固定版本里的步骤工具，直接调用脚本仍需脚本授权；运行记录统一到 `team_tool_runs`（含 kind 和 steps 步骤摘要，每步/嵌套流水线各自有运行记录）。工作包和提示词只列 `superteam_tools` 并注入所有已授权工具（含 kind/pipeline 步骤链）。当前项目账本已备份到 `Desktop\superteam-backups\20270101-132116-before-unified-tools`，清空旧示例后重新载入 4 个脚本 + 2 个流水线示例，实跑 `text_stats_json` 成功；嵌套流水线有自动测试。`npm run check` 全量 232 项通过。需完整重启 DSH 加载新表结构、Host、预设和客户端。

- 统一员工信箱与上线闸门（2027-01-01）：SQLite schema 升到 6，删除 `employee_inbox` 并新增 `employee_mail`（来源、类型、资源引用、摘要、`wake_policy`、`requires_ack`、去重键、read/ack 时间）。工具授权 / 更新 / 撤销自动向受影响员工投递 mailbox 邮件；新增 `superteam_mailbox`（`list` / `read` / `ack`，仅显式 `memory_note` 写记忆）；Host 唤醒前本地查信箱（`immediate` 立即唤醒、`digest` 随工作唤醒、`silent` 不主动打扰），未 ack 的必确认邮件阻止 `claim`，`read` 不能绕过；工作包去掉全量工具清单，只留未读信箱摘要与按需 `superteam_tools(action="list")`。新增 `test/mailbox.test.mjs` 3 项并更新旧工作包 / `inbox` 断言，`npm run check` 全量 **235 项**通过。当前项目账本先备份到 `Desktop\superteam-backups\20270101-134307-before-mailbox`（134 个文件，`ledger.sqlite` 哈希一致；旧 `employee_inbox` 0 行），再用新代码打开：schema=6、`employee_mail` 已建、旧信箱表已清；6 个统一示例工具 / 14 条授权 / 3 条运行记录 / 6 名员工 / 14 张工单 / 182 条事件 / 空 PM 信箱读取均验证通过。迁移时仍在运行的旧 Host 会短暂重建旧的 `employee_inbox` 与 `team_pipelines*` 表，新进程打开会再次清掉；请完整重启 DSH 后再使用员工信箱，重启前不要发送员工留言，避免旧 Host 写入即将被清理的旧表。

- 员工文档系统（2027-01-01）：SQLite schema 升到 7，新增 `employee_document_folders` / `employee_documents` / `employee_document_shares`；新增 `superteam_documents`（`list` / `read` / `create` / `update` / `delete` / `share` / `folder_create` / `folder_update` / `folder_delete`），文档与文件夹按员工 UID 归属、最多 5 层文件夹、正文 120000 字符上限、分页读取、只读分享且不复制文档。共享/更新投递 `doc_shared` / `doc_updated` digest 邮件，只含标题、所有者、版本、路径和资源引用，正文不进邮件；主 PM 面板新增「文档」页签，可按员工和文件夹浏览、代任意员工管理，其他会话只读。新增 `test/documents.test.mjs` 3 项、Host 文档 RPC 1 项、客户端文档页 1 项，`npm run check` 全量 **240 项**通过。当前项目账本先备份到 `Desktop\superteam-backups\20270101-140241-before-documents`（134 个文件，`ledger.sqlite` 哈希一致；迁移前 schema=6），再用新代码打开：schema=7、三张文档表已建且文档库为空；6 名员工 / 6 工具 / 14 授权 / 3 运行 / 14 工单 / 182 事件 / 0 邮件全部保留。旧 Host 仍可能临时重建旧的 `employee_inbox` / `team_pipelines*` 或把 schema_version 写回 6，新代码下次打开会恢复；请完整重启 DSH 后再使用文档系统和员工信箱。

- 新员工入职信与记忆边界（2027-01-01）：后续显式新增员工和新增岗位自动补的默认员工会收到一封 `employee_joined` 入职信（`digest` + `requiresAck=true`，首次领活前必须 ack，没有工作不会单独唤醒）；初始建团队和模板批量创建不发。入职信给出姓名、UID、岗位、主 PM、工具/文档/信箱的查询入口和记忆规则，但不塞全量资源清单、不补发历史通知；更新已有员工不重发。长期记忆明确为 SQLite `employee_memory` 中每人一条逻辑记录，不是文件；PM/员工提示词、入职信、handoff 和工作包都禁止直接创建/读取/修改 `memory.md` 或记忆目录，较长、分类或分享内容放文档。新增 `test/onboarding.test.mjs` 1 项，全量 **241 项**通过；本次无 schema 变更（仍为 v7），无需数据迁移。

- 页签数量轻量统计（2027-01-01）：Host 新增只读 `getTabCounts`，用 SQL 聚合返回当前工具、文档和版本数量，并从模板库只计数模板（内置 6 + 自定义）；不读取工具源码/步骤、文档正文、版本详情或模板正文。客户端打开面板时并行获取该计数与会话数据，首屏页签数量同时出现；工具库/文档/版本/模板页签进入后仍改用已加载的完整数据计数。全量 `npm run check` 仍为 **241 项**通过；无 schema 变更、无需迁移。

- 文档页所属员工过滤（2027-01-01）：所属员工从必选归属改为浏览过滤项，默认「全部员工」，直接列出所有员工文档并显示所有者与文件夹路径；选定员工后才显示该员工的文件夹导航。新建文档/文件夹在表单里选归属员工，创建后归属不可更改；从全部视图新建/编辑文档后保持全部视图。项目里造了 6 个文件夹、6 篇示例文档（4 名员工）和 6 条只读共享，产生 6 封 `doc_shared` 摘要邮件；备份在 `Desktop\superteam-backups\20270101-144347-before-sample-documents`。全量 **241 项**通过；无 schema 变更，需完整重启 DSH 查看新筛选界面。

- 文档页目录树导航（2027-01-01）：文档页左侧改为「全部员工 → 员工 → 文件夹」可展开目录树，右侧显示当前路径、文档列表与详情；点击员工或文件夹即过滤，文件夹递归包含子文件夹文档，员工默认展开、文件夹可逐级展开。新建/编辑文档或文件夹在表单内选择归属，文件夹创建后自动展开并选中对应路径；既有文档归属不可更改。全量 **241 项**通过；无 schema 变更，需完整重启 DSH 查看目录树界面。

- 工具改名与员工信箱查看（2027-01-01）：主面板「工具库」页签改名为「工具」，与「文档」「信箱」统一两字；工具页内的提示文案也统一改称工具（共享工具）。新增只读「信箱」页签，通过 Host `getMailboxView` 查看全部员工的邮件，可按员工和「全部 / 未读 / 已读 / 待确认 / 已处理」筛选，显示员工、类型、来源、唤醒策略、资源引用、摘要及 read/ack 时间；该页不改变员工状态、不调用模型。页签数量由 `getTabCounts` 一并返回 `mail` 并在首屏显示。新增客户端信箱页断言，全量 **242 项**通过；无 schema 变更，需完整重启 DSH。

- 文档树直接阅读与信箱展开（2027-01-01）：文档树的员工和文件夹默认展开，目录节点下显示文档标题；点击标题会同步选中该文档所在员工和文件夹，右侧不再是列表下方的嵌套详情，而是直接显示完整正文，可点击「返回列表」回到文档列表。信箱卡片默认收起并显示摘要预览，点击「展开邮件」显示完整正文、元数据（类型、来源、唤醒策略、关联资源、创建/已读/确认时间）以及 `payload` 附加数据；展开状态按邮件保留。新增 2 项客户端测试，Host 文档测试同时校验返回的完整摘要与 payload；全量 **244 项**通过；无 schema 变更，需要完整重启 DSH 查看新交互。

- Markdown 正文渲染（2027-01-01）：文档右侧正文从 `pre` 纯文本改为客户端内置的零依赖安全 Markdown 渲染，支持标题、粗体/斜体/删除线、行内代码、围栏代码块、引用、嵌套有序/无序列表、待办清单、表格、分割线、链接和图片；原始 HTML 按文本显示，链接只允许 http/https/mailto 和页内锚点，图片只允许 http/https。新增 `test/markdown.test.mjs` 5 项渲染行为测试（同时验证不生成 script、原始 HTML 不执行、危险链接不可点击），并扩展客户端文档断言；全量 **249 项**通过（客户端结构测试 32 项，Markdown 渲染测试 5 项）。无 schema 变更，需要完整重启 DSH。

- 文档信息与正文分层（2027-01-01）：文档阅读态拆成上下两个独立框：上方紧凑的信息框保留面包屑、标题、ID/版本、操作按钮、所有者、文件夹、共享与修改时间；下方是独占右栏宽度的 `.st-md` Markdown 阅读面板，不再嵌套在信息卡片内。移除 560px 内部高度上限，改由面板整体滚动；正文 14px / 1.8 行高，代码块和表格更宽松；文档树最大宽度从 270px 收窄到 240px，右侧阅读区更宽。扩展客户端文档断言，全量 **249 项**通过；无 schema 变更，需要完整重启 DSH。

- 员工账本守卫与工作区写限制（2027-01-01）：PM 与员工预设都通过 `ctx.tools.guard` 拒绝文件工具访问 `ledger.sqlite*`；员工会话在创建/恢复时把 `sandbox/mode` 强制为 `workspace-write`，并用守卫要求文件工具写路径和 Shell `workdir` 都在当前会话 cwd 内；员工还拒绝 `.super-team` 控制文件、其他 worktree、handoffs/自身 worktree 之外的团队文件，以及包含 `.super-team`/`ledger.sqlite` 的 Shell 命令，只放行 handoffs 与当前 worktree。PM 仍可改 `config.json` 等非账本配置。读取在 workspace-write 下仍可跨 cwd，但账本与控制文件被守卫拒绝。并行任务各自 worktree；串行任务/员工直聊当前共用项目根目录 cwd。新增 6 项守卫测试（含 sandbox 模式事件断言）；全量 **255 项**通过；无 schema 变更，需完整重启 DSH。 已在隔离 DSH 运行时中用真实 `superteam-worker` agent 验证：`workspace-write` 生效、cwd 内文件/Shell 写入成功，cwd 外写入与账本/控制文件访问被拒绝；临时 profile 和工作区随后已清理。 员工工具已改为白名单，`cua_run_code` 等未列入工具调用默认拒绝（DSH 基座仍可能使其出现在工具列表）；隔离 DSH 真机复测确认 `cua_run_code` 调用被拒。

- 统一任务工作区隔离（2027-01-01）：所有工作步骤——PM 派发的串行/并行任务以及自主员工席位的 claim——统一在任务自己的 git worktree（`.super-team/worktrees/<taskId>`）执行，后续步骤与返工复用同一工作树；`maxParallelWorkers` 只控制同时运行的任务数，默认 1 时仍隔离。非 git 仓库、主工作区有未提交的已跟踪改动或 worktree 创建失败时返回 `WORKTREE_UNAVAILABLE`，不再回退共享项目根；未跟踪文件不妨碍创建，也不会进入任务工作树。单并发时 `integrationCommand` 可省略，最后一步完成仍自动提交并合并，配置了命令才跑回归；`maxParallelWorkers > 1` 仍要求回归命令。员工 agent 创建/恢复时按 cwd 设沙箱：任务 worktree 为 `workspace-write`，直聊/项目根/其他 cwd 为 `read-only`；自主席位 claim 后进入 worktree 并切可写，complete、租约过期、强制中断后回项目根并恢复只读。领取在写工作包失败时回滚新建的 worktree 与分支。新增/改写真实 git 测试覆盖串行隔离、自主单并发领取、空回归命令、未跟踪文件、已跟踪脏工作区、领取回滚，以及 worker 工具切换 cwd/模式；全量 **259 项**通过；无 schema 变更，需完整重启 DSH。隔离 DSH 运行时复测确认：直聊根目录写入被 `read-only` 沙箱拒绝；claim 切到 worktree 并变为 `workspace-write` 后可写；空回归命令完成集成后切回根并恢复 `read-only`，再次写入被拒。

- 任务工作树查询与回收（2027-01-01）：新增主 PM 工具 `superteam_worktrees`。`action="list"` 返回任务 worktree 的目录是否存在、未提交/未跟踪改动、任务状态、revision、集成/清理状态和清理错误，默认隐藏已清理记录，可用 `include_removed=true` 查看；`action="cleanup"` 要求 `task_id` 与 `expected_revision`，拒绝 active/delivering，干净工作树直接移除；脏工作树需 `archive_changes=true`（提交清理快照到任务分支）或 `discard_changes=true`（丢弃，需用户明确确认）。清理只删除目录，分支与提交保留；再次 claim 非终态任务时从保留分支恢复 worktree；交付遇到已清理目录会返回 `already_removed` 而不再重复删除。新增真实 git 测试覆盖列表、活动任务拒绝、已清理后的交付、worktree 归档与恢复；全量 **261 项**通过；无 schema 变更。

- 员工直聊标题修正（2027-01-01）：员工直聊会话标题改为“岗位 + 员工姓名”（多岗位用 ` / ` 连接，例如 `测试 / 验收 · 山茶`），不再拼接项目名；`PM · 项目名` 只用于主 PM 指挥台。`getEmployeeChat` / `getEmployeeChatBySession` 对真实员工直聊返回当前岗位/姓名组成的标题，`ensureEmployeeChatStarted` 打开已有直聊时通过 `sessionTitle.rename` 刷新旧标题（旧的 `岗位 · 项目名` 标题也会被纠正），不改写 DSH 会话历史。测试更新覆盖标题格式、无项目名、旧直聊标题刷新；全量 **261 项**通过；无 schema 变更。

- 并行机制架构升级（2027-01-02）：保留 `writeScopeMode="strict"` 的目录/文件硬锁作为默认与回退口，新增 `advisory` 乐观并行（claim/status 返回重叠任务与路径）；空 `write_scopes` 不再隐式锁全项目，真正需串行的资源用 `exclusive_scopes`。集成统一为每仓库串行 Git 合并队列：每个 done 步骤自动 checkpoint 到任务分支（不 push），最终步骤在隔离临时 detached worktree 合并最新 main、运行 `integration_command`，成功才 fast-forward 真实 main；冲突/回归失败保持 main 不变，返回冲突文件与日志并自动打回 developer，重试复用同一 worktree/branch，队列中其他任务继续合并。主工作区不相关的本地改动不再阻塞 worktree 或集成。tester/auditor 改为默认分离的 `qa`/`audit` 资源池（容量可配，任务级独占槽），移除旧的全局 serial roles 互斥。版本上限支持项目 `maxItemsPerVersion` 与单版本 `max_items_per_version`（1–50，活跃版本可受控调整）；未挂版本工单可用 `superteam_task_progress` 记录策划预研/阻塞/待挂版本，大史诗可作未挂版本父票。新增任务级跨角色资料区 `superteam_task_materials`（`.super-team/materials/<taskId>/`，在业务源码树和 worktree 之外），worker 名称加入随机后缀避免复用旧子代理名。失败预算改为连续失败计数并在 resume 记录新方案（`failureStats.total` 保留累计审计）。`npm run check` 全量 **307 项**通过；`npm run acceptance:parallel` 用两个真实临时 git 项目验证：项目 A（同文件两处并行编辑自动合并、checkpoint、隔离集成、冲突后 main 保持干净且任务回到 developer、另一任务继续合入并最终解决冲突）与项目 B（qa/audit 分池与容量、活跃版本超过 5 张且未丢票、未挂版本预研进展、大史诗子票挂版本）。验收项目保留在 `.tmp/acceptance-parallel-architecture/` 可复查。

更详细的设计说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
