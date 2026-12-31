# 超级团队 · Super Agent Team

一个通用的 **DeepSeek Harness (DSH) 插件**：让项目拥有固定岗位的“AI 员工”、各自的长期记忆、自动的岗位交接和可追溯的任务账本。

**核心用法：一个项目 = 一个长期 PM 指挥台会话。** 第一次建好这个会话后，以后所有派活、追问、调整都在同一个会话里完成，不需要为每个小需求重新开会话。PM 会长期记得这个项目的任务、岗位记忆和交付记录，并可在后台定时醒来检查待办、主动推进。

> 当前工作版本：`0.4.0`，目标运行环境为 DSH `0.4.0-rc.1`；v0.4 的新界面已在 DSH `0.4.0-rc.2` 上验证。长期 PM、定时值班和岗位模型路由有真实模型验证；配置面板入口和左侧全局「超级团队」页已在当前 Desktop 界面出现并完成 UI 自动化点击验证。隔离 Web 中已通过真实 Host RPC 验证数据读取、绑定、岗位模型保存、值班控制、只读拒绝和接管流程。截图视觉比对、明暗主题与窄窗口布局尚未完成验收。
> 仓库：<https://github.com/yuyuaqwq/dsh-super-agent-team>

---

## 它能做什么

- **一个项目一个长期 PM**：PM 会话首次处理项目时自动绑定为该项目“指挥台”（会话标题会变成 `PM · 项目名`），长期存在；以后都在这里派活。
- **持续接活的任务队列**：你在同一个会话里不断发新需求，每条需求变成一个任务，按优先级排队推进，直到交付。
- **可配置岗位，而不是临时拉人**：内置项目经理 PM、策划/架构、数值/平衡、开发、测试、审计六个角色，也能通过配置或 PM 对话新增岗位。
- **每个岗位可以指定自己的模型**：岗位配置里可以单独写 `provider / model / reasoning_effort`，例如 PM 用 DeepSeek、策划岗用 Kimi K3.2 Flash；不指定就继承 PM 的模型。
- **每个岗位独立的长期记忆**：保存在工作区 `.super-team/roles/<角色>/memory.md`，跨会话保留，岗位之间互不串味，不同项目各自独立。
- **事件驱动的自动交接**：子代理完成后 DSH 唤醒 PM；PM 自动领取下一步并派出下一个岗位：
  `策划 → 开发 → 测试 → 审计 → PM 交付`。
- **独立验收**：测试/审计是单独岗位，使用真实文件、命令和测试结果作为证据；不通过会把证据打回开发。
- **卡住有上限**：同一任务连续失败达到阈值会停下来向你提出一个具体问题；你的回答会让任务继续。
- **主动值班（后台定时唤醒）**：你明确说“长期跟进这个项目”后，PM 用 `superteam_tick` 给这个长期会话挂上唯一的周期调度；有用户已派的任务就推进，没有就极简收尾，不产生新的任务。
- **单任务写入互斥**：同一项目同一时间只允许一个任务处于执行中，避免多个 Agent 同时改同一个仓库。
- **PM 是你唯一的接口**：只有三种消息会作为正式结果出现——需要你决定、真实阻塞、最终交付。后台检查和工作过程默认保持极简。
- **内置配置面板**：从会话输入框下方打开，可查看项目、主 PM、岗位和模型、值班状态与任务队列；主 PM 会话可编辑岗位、绑定/接管指挥台和管理值班，其他会话只读。工作区还没有团队账本时，面板里提供「快速创建团队」一键新建超级团队会话并绑定 PM。
- **左侧全局「超级团队」页**：从左侧栏进入，自动列出当前 DSH profile 中已初始化 `.super-team/` 的工作区；只读查看每个项目的概况、岗位、值班、任务，以及岗位的工作记录和长期记忆，并可一键跳到主 PM 会话。所有修改仍回到主 PM 会话完成。
- **团队模板，不增加 DSH 预设**：内置通用、软件研发、游戏开发、美术、快速修复、研究六套编制；快速修复保留独立测试岗，研究模板是单岗流程。支持复制为自定义模板、从当前团队另存、编辑岗位职责和默认流程。DSH 预设列表始终只有原本的「超级团队」与执行角色两个。
- **岗位直聊窗口**：每个项目岗位可以有一个独立的长期对话窗口，直接找该岗位说话，不经过 PM、不消耗 PM 上下文；窗口读取该岗位自己的长期记忆、工作记录和验收证据，不新增 DSH 预设。岗位空闲时才能直聊；工作中可以留言或经确认强制拉会，默认不打断、不实时塞话。
- **多岗位会议**：从超级团队面板的「拉会」选择 2–5 个岗位，由 PM 主持、各岗位临时代表并行发言，PM 汇总会议纪要。默认不打断在岗工作；可选择强制中断在岗岗位后再参会。
- **可选姓名/代号**：每个岗位可有项目内唯一的代号（如「青禾」），用于直聊标题和界面展示；创建时未指定会自动随机生成，不改稳定 role id 和职能名。
- **每岗位自主唤醒**：岗位可单独开启自主唤醒；Host 只在轮到该岗位、席位空闲且确有可执行步骤时唤醒它，由它自己 claim/complete 本岗位步骤，不创建任务、不改步骤或交付。定时间隔只做冷却/补漏，空闲不调用模型。默认关闭，开启前需要该岗位已有直聊席位。
- **版本计划与自主迭代**：用户可一次性授权“按版本队列自主推进”。版本激活时 Host 自动把每个版本项变成普通任务；最后一项交付后 Host 自动创建发版门禁任务，门禁交付后进入待发版，PM 写发版记录并标记已发版，再继续下一版。默认 `queue_only`（只跑已排版本），可选 `goal_autonomous`（队列空时由 PM 在授权内提出下一版）；支持就绪即发、周更火车、里程碑门禁三套策略，人工审批发版、暂停/恢复、预算上限、看门狗与取消版本。插件内的“已发版”不等于 push/部署；外部动作仍需用户明确批准。详见 [设计稿](docs/ITERATION.md)。
- **工单能力**：任务现在也是工单，可带 `type`（需求/缺陷/任务/调研/杂项/史诗）、`severity`、`labels`、父工单 `parent_id`、非执行关系 `relations`（`relates_to` / `duplicates`）以及关闭原因 `resolution`。普通任务可通过 `superteam_ticket` 查询、追加/读取评论、带原因关闭、重开；版本关联任务的关闭仍由版本取消统一管理。执行阻塞仍由 `depends_on` 表示。面板与全局页可按类型、标签筛选，切换列表/看板，保存、排序并应用筛选视图，打开任务详情查看评论与活动时间线；面板看板还支持拖动或用菜单安全流转工单状态（升级提问、回答继续、关闭与重开）。
- **可选并行安全**：默认仍是单 active。用户明确要求后可用 `superteam_team_settings` 开启 2–8 个 active；每个任务独立 git worktree/分支，写范围与测试/审计资源加锁，任务完成时串行合并并跑配置的回归命令，失败自动打回或停下来等你决定。非 git、主工作区不干净或未配置回归命令时自动回退单 active。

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

左侧导航「超级团队」位于「记忆宫殿」下方，折叠侧栏后同样保留图标入口，也支持 DSH 自带的取消固定 / 更多菜单。它打开的是一个不依赖当前会话的全局面板：

- **项目列表**：根据 DSH 工作区注册表，自动列出已初始化团队账本（`.super-team/config.json`）的工作区，不另外维护项目名单。每张项目卡显示项目名、工作区路径、主 PM 在线状态、值班状态、任务总数和岗位数。
- **项目详情**：选中项目后按「概况 / 岗位 / 值班 / 任务」四个分区只读展示。岗位列表可进入详情，查看岗位的工作记录（分页读取）和长期记忆（分页读取）；任务支持搜索和按状态筛选。
- **打开主 PM 会话**：项目的主 PM 已绑定时，可从项目头部直接切换到那条 PM 会话。主 PM 未绑定或未在线时按钮会显示对应状态。

这个全局页**只读**：不提供绑定、接管、岗位编辑/删除或值班开关，避免绕过「一个项目只有一个主 PM 会话」的写入校验。需要修改时请回到对应项目的主 PM 会话，在下面的会话内配置面板中完成。

### 会话内配置面板

在会话输入框下方选择「超级团队配置」。面板顶部固定显示项目名称和当前指挥台状态，下面按「概况 / 岗位 / 模板 / 值班 / 任务」五个分区组织：

- **概况**：项目目标、主 PM 指挥台和当前焦点任务。
- **岗位**：岗位列表展示活动状态、模型路由、默认流程和简明统计（累计工作时长、Token 合计）；可新增、编辑岗位，或进入员工详情查看当前工作、包含失败重试的工作记录、长期记忆和「工作统计」卡（累计工作时长、完成 / 尝试步骤、模型调用、工具调用、统计会话数、Token 消耗总计及未缓存输入 / 缓存命中 / 缓存写入 / 输出明细）。Token 来自 DSH 会话日志中的模型上报用量，统计范围含该岗位的任务步骤会话和直聊会话（包括已归档或已重置的旧直聊会话，旧任务会话会按工包自动归属），不是账单金额。记录与记忆支持继续分页读取。岗位记忆超过阈值时会显示「记忆需压缩」提醒。指定模型时直接从下拉框选择 DSH 当前已配置的模型路由（按提供方分组），再选择该模型支持的推理强度，不需要手填 provider / model id；模型目录读取失败时可刷新或继承 PM 模型。
- **模板**：查看内置与自定义团队模板；预览套用到当前项目的差异（替换编制还是合并补充、要新增/更新/移除/保留哪些岗位、默认流程前后变化、模型回退与任务引用提醒），确认后套用；支持从当前团队另存为模板、复制内置模板、编辑自定义模板的岗位和默认流程、删除自定义模板。内置模板只读。
- **值班**：查看值班状态、检查间隔和下次触发，启用、暂停或取消长期值班。
- **任务**：查看各状态任务数量和任务队列；支持搜索、按状态筛选、按最近更新排序，任务列表在面板内部滚动；需要你决定的任务会直接显示问题。

面板打开时会按各分区内容的最大高度固定一次，切换分区不会上下跳动；按住顶部标题栏可以拖动面板。面板直接读取项目文件，查看操作无需调用模型。

使用「超级团队」预设的项目主 PM 会话可以绑定或接管指挥台、增加或编辑岗位及模型、删除岗位，并启用、暂停或取消值班。删除入口位于员工详情，确认后移除岗位配置并清理默认流程，已保存的记忆与历史文件会保留。PM、最后一个可执行岗位，以及被未交付任务引用的岗位受到保护，错误提示会列出相关任务。普通会话和副 PM 会话可查看详情。指定模型必须已在 DSH Models 中配置。

### 团队模板（不新增 DSH 预设）

「团队模板」页签把“团队种类”和“DSH 预设”分开：DSH 里只有 `superteam`（PM）和 `superteam-worker`（执行岗）两个预设；美术、游戏、软件等团队种类只是插件内的模板数据，套用时写进项目的 `.super-team/config.json`。模板只定义岗位编制、职责、岗位的可执行标记与默认流程，不会给执行岗增加工具能力。

- **内置模板**（只读）：通用团队、软件研发团队、游戏开发团队、美术团队、快速修复团队（开发 → 独立测试）、研究/规划团队（单岗研究）。它们都不绑定模型，默认继承 PM 模型。
- **自定义模板**：可以点内置模板的「复制为自定义」后编辑，或点「从当前团队新建模板」把当前岗位编制另存；可改名称、说明、岗位名称/职责/是否可执行/模型偏好，增删岗位，调整默认流程顺序。自定义模板存在插件用户级模板库（默认 `~/.dsh/superteam-templates.json`；Host 进程有 `DSH_PROFILE_DIR` 时存在该 profile 目录）。内置模板不可改不可删。
- **预览与套用**：点模板的「预览并套用」先看差异，再点「确认套用模板」。**没有任何任务的新项目**（包括还没初始化的项目）按模板完整替换初始岗位编制和默认流程，旧岗位记忆与历史文件保留；**已有任务的项目**只新增模板里的新岗位、更新同名岗位的名称/职责/可执行性并设置默认流程，不删除旧岗位、不改已创建任务的 `steps`，已有同名岗位的模型保持不变。仍被未交付任务引用的岗位即使模板标为不可执行，也会保留为可执行并在预览中警告。套用后项目配置独立演化，之后修改或删除模板不会回写已套用的项目。
- **权限**：普通会话和副 PM 会话可以查看、预览模板；套用模板、从当前团队另存、复制内置模板保存、编辑或删除自定义模板都要求当前是项目主 PM 会话（超级团队预设），Host 对模板库写操作同样执行主 PM 权限检查。
- **模型偏好**：模板可带模型偏好（例如从当前团队另存时），套用前会核对当前 DSH 模型目录；不可用的偏好自动回退为继承 PM 模型，并在预览里列出，不会把无效路由写进项目。
- **PM 对话入口**：PM 可用 `superteam_team_template` 的 `list` / `preview` / `apply` / `save_current` 查看、预览、按用户明确要求套用，或把当前团队另存为模板；编辑和删除完整模板库仍在配置面板。PM 未经用户要求或确认不得套用或保存模板。

### 岗位直聊窗口

「岗位直聊」让用户直接找某个岗位（如测试、开发）说话，不经过 PM。它仍然只使用现有的「超级团队执行角色」预设作为运行壳，不增加新的 DSH 预设；会话通过 `.super-team/roles/<role>/chat.json` 绑定到项目里的一个岗位。

- **入口**：配置面板「岗位」页签与左侧全局页岗位详情里的「找 TA 聊聊」。每个 `项目 × 岗位` 有一个长期窗口，标题如 `青禾（测试 / 验收） · mygame`，作为普通会话出现在 DSH 侧栏，可置顶。第一次点击会在项目工作区里新建一条执行角色会话、自动绑定、自动发出第一句【岗位直聊开始】让该岗位读取自己的职责/记忆/记录并回应，然后直接跳到这个新会话；之后点击直接打开同一个窗口。旧版本留下的空白直聊会话（早期创建、还没发过开场消息的岗位），下次点「找 TA 聊聊」时会自动补发【岗位直聊开始】，把它变成正常会话；只补一次。PM 岗位不走直聊，它本身是主 PM 指挥台。
- **它知道什么**：直聊会话与 PM 派出的临时 worker 不是同一个实时进程，但共享**同一个岗位席位**的持久资料：岗位职责、自己的长期记忆、参与过的任务工作记录与验收证据。绑定后 Host 会给该会话注入岗位直聊上下文；回答前岗位先用 `superteam_role_chat(action="read")` 读取最新记录。子代理干完活，结果与证据已经落在账本里，所以直聊仍能复盘“自己当时测了什么、漏了什么”；它读不到 PM 私有记忆、其他岗位私有记忆或 claim token，也不会假装看过 worker 未落盘的实时想法。
- **模型与旧会话修复**：直聊会话使用岗位配置的模型（`config.roles[role].model`）；只有岗位模型为空时才继承默认/PM 模型。新建直聊、重置直聊，以及空闲时打开已有直聊，都会把岗位模型写为该会话的模型选择（只改该会话，不改全局默认模型）；已有轮次或正在运行时会话不会中途切换。若旧直聊绑定的会话 preset 不是 `superteam-worker`（例如早期误绑到普通会话），空闲时打开会自动新建一条正确的执行角色会话并改绑，旧会话归档保留。若 `chat.json` 指向的会话已被你在 DSH 里归档，点「找 TA 聊聊」时也会自动新建并改绑，旧会话保持归档，不需要手动清绑定。
- **岗位空闲时**：直接打开或创建该岗位的长期直聊窗口。回答前岗位会 `read` 岗位职责、自己的长期记忆、工作记录、验收证据和未读留言。
- **岗位正在工作时**：要区分两种“在忙”：
  - **PM 派出的临时 worker 正在跑**：岗位自己的直聊席位其实空闲，从侧栏打开该直聊会话或点「找 TA 聊聊」都能正常聊天。输入框上方会显示提示条，说明当前执行的是 PM 子代理，这个直聊只读岗位账本、不连那个实时 worker；消息不会实时送达或打断它。提示条里也有带确认的「强制拉他开会」按钮，可立即打断那个子代理并找岗位本人。若该岗位还没有直聊绑定，仍需等它空闲后再新建，或直接强制拉会。
  - **岗位自主席位正在跑**：从侧栏打开该直聊会话仍可查看记录，但输入区会被警告覆盖层替换，禁止直接发送（包括键盘提交和点击原生发送）；只能「留言」，或确认后「强制拉会」。此时从「找 TA 聊聊」进入也会先弹出「对方正在工作」。
    - **留言**：内容写入 `.super-team/roles/<role>/inbox.json`，不打断运行中的 worker，也不会自动唤醒模型或写入岗位记忆。运行中的 worker 看不到留言；岗位收工后打开直聊，第一次 `superteam_role_chat(action="read")` 会读到未读留言（随后标记为已读）并需要在对话里逐条回应、复盘。自主执行轮的 `read` 使用 `include_messages=false`，不会提前消费留言。
    - **强制拉他开会**：会先要求确认，然后把账本里的当前 active 步骤正式中断为 `needs_human`（清空 active，记录中断原因和反馈），取消正在跑的子代理或岗位席位，之后才打开直聊。会后可在 PM 指挥台用 `superteam_resume` 选择重试当前步骤。**这是硬中断，不是文件回滚**：未完成的文件改动不会自动撤销。串行模式下可能留下半截文件；开启并行后任务在独立 worktree 中，半截改动留在任务分支，主工作区不受影响，但也不会被自动丢弃。
- **权限边界**：直聊本身不能领取、完成、交付或修改任务，不能修改岗位、值班或指挥台；只有用户明确要求“记住这次教训”时，才允许通过 `superteam_role_chat(action="remember")` 追加一条到这个岗位自己的长期记忆；只有用户明确要求整理/压缩记忆时，才允许用 `superteam_role_chat(action="replace_memory")` 写回整理后的全文。两类记忆操作都不改任务账本。想返工，回 PM 创建/推进任务。
- **重置上下文&整理记忆**：按钮使用醒目的强调样式（`st-btn--reset`），入口有三处：① 在 PM 指挥台会话里打开「超级团队」面板，标题栏显示；② 在已绑定的员工直聊会话里打开面板，标题栏显示；③ 在任意会话的配置面板或全局页打开岗位「查看详情」，详情页右上角显示（PM 只要已绑定指挥台，员工只要已建立直聊）。确认后先让该岗位整理长期记忆：员工读取 `superteam_role_chat(action="read", full_memory=true)` 并用 `replace_memory` 写回；PM 用 `superteam_memory(action="read", role="pm", full=true)` 和 `action="replace"` 写回。Host 确认写回成功后才建立新会话：员工新建 `superteam-worker` 并改绑直聊、自动发【岗位直聊开始】；PM 新建 `superteam` 会话、迁移 PM 指挥台、更新标题并把原有的长期值班 schedule 改到新会话、自动发【PM 指挥台新会话】。旧会话归档保留（不删除），长期记忆、工作记录、留言沿用。PM 有 active/delivering 任务、对应会话仍在回复、整理超时或未写回记忆时拒绝/中止且不重置；旧会话归档失败仍切换并回报。
- **会话丢失**：岗位记忆、工作记录和 `chat.json` 仍在项目；直聊窗口本身是 DSH 会话，若手动删除，需重新建立。PM 看到的仍是同一份任务账本和岗位记录，两个入口不会各自维护两套任务状态。

### 多岗位会议

在任意项目会话的「超级团队」面板标题栏点「拉会」，选择 2–5 个可执行岗位并填写会议主题。Host 以 PM 会话为父级，为每个岗位启动一个临时会议代表（`superteam-worker` 子代理，使用该岗位配置的模型）；每个代表拿到的材料只包含它自己的职责、长期记忆尾部节选和近期 6 条工作记录，并被要求只发言、不调用工具、不领任务、不改文件或记忆。

- 所有代表并行运行；结果收集后，原始发言写入 `.super-team/meetings/<meeting-id>.md`，同时把带发言人标注的原始发言发给 PM，由 PM 在指挥台整理会议纪要。
- 面板会显示每个代表的原始发言、发言失败原因、被中断岗位和记录路径，并可跳到 PM 指挥台。
- 默认不中断任何在岗工作。勾选「强制中断在岗岗位后参会」并确认后，Host 只对当前确实在岗的选中岗位执行 `interruptRoleWork` 并取消 worker/席位，任务转 `needs_human`；半截文件不会自动回滚，会后仍需在 PM 指挥台用 `superteam_resume` 重试或暂停。
- 会议不是任务，不进入任务账本，不计任务步骤或交付。每次最多 5 人；子代理容量不足时会直接报错，不会排队或强行挤占。
- 参会的临时代表不是岗位直聊席位，也不是正在跑的实时 worker；它只代表该岗位，基于持久记录发言。

### 岗位姓名 / 代号

岗位有一个稳定的 role id（如 `tester`）和职能名（如「测试 / 验收」），另加一个可选的 `codename`（如「青禾」）：

- 创建或编辑岗位时在「姓名 / 代号（可选）」里填写；留空会自动从代号池随机生成一个，并避开本项目其他岗位已占用的代号。手动填写重复代号会被拒绝（`CODENAME_IN_USE`）。
- 代号用于直聊会话标题、岗位列表/详情和辅助标签；不改变 role id、职能名、任务 steps、历史记录归属和记忆文件路径。
- 旧项目没有 `codename` 时回退显示岗位职能名；首次编辑该岗位时会生成并保存。默认新建项目会给每个岗位生成代号。
- 直聊标题使用 `<代号>（<职能名>） · <项目名>`；修改代号后会同步更新已绑定直聊窗口的标题（实时会话标题在下次打开或 Host 标题服务可用时更新）。

### 每岗位自主唤醒

每个岗位可以单独配置是否自主工作。默认全部关闭；开启前必须先打开过一次该岗位直聊（有 `chat.json` 席位绑定），否则拒绝并提示 `ROLE_CHAT_REQUIRED`。

- **领取范围**：自主岗位的席位在收到【岗位自主唤醒】后调用 `superteam_role_work(action="claim")`，只能领取属于自己 role id 的当前步骤；不会越权或领取别人的步骤。默认单 active 时遵守全局队列顺序；开启并行后可在容量和写范围/资源锁允许时领取属于自己的可执行步骤。一次唤醒只做一个步骤，完成后用 `superteam_role_work(action="complete")` 提交真实 summary/evidence/risks。它不能创建任务、改步骤/优先级/岗位/值班，也不能替 PM 交付。
- **PM 与新步骤**：开启自主唤醒后，PM 的 `superteam_claim` 会拒绝该岗位的步骤（`AUTONOMOUS_ROLE`），必须让岗位席位自己执行；PM 仍负责建任务、处理 `needs_human`、最终交付和其他非自主岗位。
- **唤醒与费用**：Host 每 15 秒扫描已启用自主唤醒的项目（只看本地配置/状态，不调用模型），只在**有属于该岗位且可执行（并行时通过容量、写范围和资源锁检查）的步骤、且该岗位席位在线且空闲**时注入一条【岗位自主唤醒】消息。事件变化（步骤轮到它、席位从忙变闲）立即唤醒；`every_minutes`（5–1440，默认 30）只作为重复唤醒的冷却和补漏，不影响正常事件唤醒。空闲岗位不烧模型。
- **当前边界**：Host 只能唤醒**已在线**的岗位直聊席位；DSH 重启后某个岗位席位若没有被恢复/打开，它不会在后台自动上线，需要先打开该直聊窗口一次（或等待后续接入 DSH 调度/恢复）。默认单 active；开启并行后，岗位席位可与其他岗位/PM worker 同时在不同任务 worktree 中工作，但不能同时领取同一个席位的两个步骤。

### 并行安全：worktree、多 active、资源锁与串行集成

并行能力默认关闭（`maxParallelWorkers=1`，保持原来的单 active 共享工作区流程）。用户在 PM 会话里明确要求并行时，用 `superteam_team_settings(action="set", max_parallel_workers=2..8, integration_command="...")` 开启；设置也可以直接写 `.super-team/config.json` 的 `settings`。

- **启用条件**：`maxParallelWorkers > 1` 时必须配置 `integrationCommand`（否则拒绝/回退），项目根目录必须是 git 仓库根目录，且主工作区除 `.super-team` 账本外没有未提交改动。项目不是 git 仓库、主工作区脏、或仍有共享工作区的 active/delivering 任务时，新 claim 自动回退单 active 串行，不会硬开多 worker。
- **任务隔离**：每个进入并行模式的任务在首次 claim 时从当前主线 HEAD 创建独立分支和 worktree（`.super-team/worktrees/<taskId>`，本地 `.git/info/exclude` 忽略该目录），同一任务后续步骤复用同一个 worktree/分支。PM worker 的 `subagent` 工具自动把子代理 cwd 设为该 worktree；自主岗位席位 claim 后由 worker 工具切换工作目录，完成后切回主工作区。任务步骤只在 worktree 改文件，主工作区在集成前保持干净。
- **多 active**：`settings.maxParallelWorkers` 控制同时 active/delivering 的任务数（1–8，默认 1）；`settings.roleConcurrency` 可按岗位再收紧配额（如 `{"developer":2,"planner":1}`，未写岗位用全局上限）。PM 的 `superteam_claim` 在容量内可领取多个任务；`superteam_status` 的 `parallel` 给出 `effective_max` 和 `running_count`，`ready[].can_claim` 反映当前是否能领取（含依赖/配额/锁检查）。autonomous 岗位席位也走同一容量，且同一个席位不能同时领取两个步骤。
- **任务依赖**：`superteam_task_create` 可传 `depends_on`（现有任务 id 列表）；依赖任务全部 delivered 前不能 claim。新任务只能依赖已有任务，因此依赖图天然无环；`superteam_status` 的 `ready[]` 带 `depends_on` 与 `dependencies_ready`。
- **写范围锁**：`superteam_task_create` 的 `write_scopes` 现在是硬锁而不是建议。两个未集成任务的写范围重叠时不能同时 active；没有写范围视为锁整个项目，含通配符/绝对路径/`..` 也保守地视为整项目锁。任务完成后写范围在成功集成后释放；等待重做或待交付的任务继续持有，避免后续任务和它冲突。
- **资源锁**：`settings.serialRoles`（默认 `tester`、`auditor`）的步骤一次只允许一个 active，避免构建/测试/审计资源并发。任务最后一步完成时若还有另一个 serial 步骤在跑，集成回归会返回 `RESOURCE_LOCKED`，PM 必须保留结果、等它结束后重试 `superteam_complete`。集成回归命令在 Host 串行集成流程中执行；任务自身的普通写步骤可在不同 worktree 并行。
- **串行集成与回归**：任务最后一步 `done` 时，Host 自动提交该任务 worktree（`git add -A` + commit），在临时集成 worktree 中把任务分支合并到当前主线，再运行 `integrationCommand`（可写完整测试+审计链，超时 `integrationTimeoutMs`，默认 5 分钟）。只有回归通过且主线仍干净时才 fast-forward 主工作区，之后任务才进入 `ready_delivery`；交付流程不变。成功结果写入任务的 `integration`（命令、输出、base_commit、merge_commit）；任务 worktree 记录 `baseCommit`/`finalCommit`，每次步骤历史记录 base commit、claim/dispatch/finish 时间和耗时、实际 model。
- **失败处理**：回归失败会把主线保持原样、把主线同步进任务分支（若可干净合并），任务自动回到最近 developer 步骤（`status=pending`，同一 worktree/branch）重做；达到 `maxFailures` 后进入 `needs_human`。合并冲突、主工作区变脏/被移动、集成环境错误会进入 `needs_human` 并保留任务分支，不污染主线。PM 不得绕过集成直接交付或手改主分支。
- **权限**：`superteam_team_settings` 只在主 PM 会话可用；只有用户明确要求并行时才开启。Host 的自动集成和强制拉会中断仍然只由用户/PM 状态机触发，普通直聊和岗位工具不能改配置或合并分支。
- **Worker 控制与模型路由**：`superteam_worker_control` 可对运行中的 worker 执行 `status`、`heartbeat`（续租）、`steer`（发收束指令，不取消）、`stop`（中断并转 `needs_human`，保留 worktree/分支）和 `retry`（中断后重新排队同一步骤，计一次失败）。停止/重试会释放 active 容量和 serial 资源；未集成的任务写范围仍由该任务分支持有，避免别的任务写同一区域后产生冲突。任务可用 `model_overrides` 按 role id 或 `step:<index>` 指定更快模型/更低 reasoning；claim、dispatch 和 history 记录实际路由。
- **资源租约与超时回收**：每次 active claim 写入 `leaseExpiresAt`（`lockLeaseMinutes`，默认 60 分钟）；PM 可用 `superteam_worker_control(action="heartbeat")` 续租。Host 每 15 秒扫描一次；租约过期会由 Host 将任务转 `needs_human`、取消仍存活的 worker/seat、释放 active 容量和 serial 资源，并保留任务分支/工作区现场（未集成的写范围仍由分支持有）。仍存活但卡住的 worker 不会被自动租约回收，PM 用 `stop`/`retry` 处理。
- **Worker 预算与收束**：`superteam_task_create` 可传 `budget`：`max_steps`（1–200，软约束）、`soft_minutes`（1–1440，软时间预算）、`max_output_chars`（200–20000，报告目标长度）。工作包增加 `Worker budget` 段；超过 `soft_minutes` 或 session 模型 step 达到 `max_steps` 时 Host 自动给运行中的 worker/seat 发一次【预算收束】steer，要求停止扩展、用当前真实证据交付或明确 blocked/retry。`max_steps` 和输出长度目前是软约束，未做硬性截断；稳定规则已尽量依赖 worker persona 共享前缀，工作包只保留任务特定规则和预算。
- **Worker 会话指标**：Host 每 15 秒从运行中的 DSH session 读取事件，汇总模型 step 数、工具调用数、输入/输出/缓存读取/缓存写入 token，并写入 `active.metrics`；`superteam_status`、`superteam_worker_control(status)` 和步骤历史可看到这些指标（累计值，按当前会话事件快照）。这属于 P1.7 的可观测性数据，不改变 worker 行为。
- **记忆按任务筛选**：`superteam_task_create` 可传 `memory_filter`（关键词数组，最多 10 个）；工作包只注入命中关键词的岗位记忆行（无命中会明确提示），完整岗位记忆仍在只读 handoff 文件中，不会丢失。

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

PM 会用 `superteam_autonomy` 启用授权并确保唯一值班，用 `superteam_version` 创建并激活版本。之后：

- 每个版本项自动生成一个普通任务，仍走现有 PM/岗位/测试/审计/集成/交付闭环；
- 版本内任务交付默认不单独向你播报；发版时 PM 发一条版本报告；
- 版本结束自动准备下一版（队列已有）或安静等待（队列为空）；`goal_autonomous` 且队列为空时才由 PM 在授权内自己提出下一版；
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

面板和全局页的任务行会显示类型、严重级、标签与关闭原因，搜索也会匹配这些字段；任务列表支持按状态、类型、标签与关键词筛选。任务页可在「列表」与「看板」之间切换：看板按状态分列，列内复用任务卡片和「详情」入口。主 PM 可以把当前筛选、布局和名称保存为视图（同一名称覆盖更新），保存在 `.super-team/task-views.json`，并可用「上移 / 下移」调整视图顺序；全局页可以应用已保存的视图，但不能保存、排序或删除。主 PM 面板的看板支持拖动卡片到目标列，或用卡片下方的「移动到…」菜单（键盘可达）安全流转：待开始可升级为待决定（填写问题与可选选项）或关闭工单（选择关闭原因）；待你决定可回答并继续（点选项或填写回答），或在非待交付门禁时关闭；通过 ticket 关闭的已取消工单可重新打开（原先的问题会恢复为待你决定）。版本关联工单不能用看板关闭或重开；执行中、正在交付、待交付、已交付由团队流程控制，拖入这些列会得到提示。看板操作走仅允许主 PM 写入的 `ticketTransition` RPC，并校验任务 revision。任务行上的「详情」按钮会打开工单详情，展示目标、验收、元数据、父子/关联/依赖、所属版本、评论与活动时间线。主 PM 会话的面板中可以直接发表评论（写入同一 `comments.jsonl`），全局页为只读。完整路线见 [docs/TICKET-SYSTEM-ROADMAP.md](docs/TICKET-SYSTEM-ROADMAP.md)。

自定义字段由主 PM 通过面板「自定义字段」或 `superteam_ticket_fields`（`list` / `save` / `delete`）定义并保存在 `.super-team/ticket-fields.json`。支持 `text`、`number`、`date`、`checkbox`、`select` 五种类型（单选字段 1–50 个唯一选项），最多 30 个字段；字段键创建后不可改。`superteam_task_create` / `superteam_task_update` 的 `custom_fields` 用于填写值，更新时按字段键做局部更新、`null` 清空。主 PM 面板的工单详情弹窗可编辑待开始或待你决定的普通任务的字段值（带 revision CAS），只读视图、版本任务与其他状态的工单只展示。若修改类型或收窄选项会使已有值失效，或字段仍被任何任务引用，保存/删除会被拒绝。任务行显示字段徽标，关键词搜索同时匹配字段显示名与字段值；全局页保持只读。

---

## 你会在与 PM 的会话里看到什么

正常情况下只有：

- **需要决定**：PM 提出一个具体问题，可能带几个选项；
- **真实阻塞**：例如缺少权限、需要确认范围变化；
- **最终交付**：做了什么、改了哪些文件、验证证据、剩余风险、下一步。

内部子代理、工具调用、失败重试、打回、定时值班的空检查等默认不刷屏。想检查时可看项目目录：

- `.super-team/BOARD.md`：自动生成的总看板；
- `.super-team/tasks/<任务>/task.json`：任务定义、当前流程状态、反馈、worktree 和交付信息；
- `.super-team/tasks/<任务>/history.jsonl`：追加式步骤历史；当前步骤结果由 history 重放得到，不再重复保存；
- `.super-team/tasks/<任务>/artifacts/`：集成成功/失败日志，任务文件只记录路径和字节数；
- `.super-team/events/<YYYY-MM>.jsonl`：按月切分的只追加审计事件；
- `.super-team/index/role-sessions.json`：岗位历史会话归属索引；
- `.super-team/index/memory-organized.json`：岗位最近一次记忆整理回执索引；
- `.super-team/deliveries/`：历史交付报告；
- `.super-team/office.json`：长期 PM 指挥台会话绑定和值班调度信息；
- `.super-team/roles/<角色>/memory.md`：各岗位的长期记忆；覆盖前旧版本保存在 `memory-history/`，最多保留 5 份；
- `.super-team/roles/<角色>/chat.json`：该岗位直聊会话的绑定（角色、DSH 会话 id、标题）。
- `.super-team/roles/<角色>/inbox.json`：岗位正在工作时用户留下的留言队列（未读/已读时间和内容）；`superteam_role_chat(action="read")` 读取并标记已读。
- `.super-team/handoffs/<任务>/`：每次派发的完整上下文和 prompt，保留用于审计；
- `.super-team/worktrees/<任务>/`：开启并行后该任务的独立 git worktree（主仓库 `.git/info/exclude` 会忽略此目录）；交付成功时自动移除已集成的 worktree，分支和提交仍保留。

完整设计见 [docs/STORAGE.md](docs/STORAGE.md)。

> v2 存储不再读取旧 `.super-team/state.json`。升级后先在项目根目录运行 `node scripts/migrate-storage.mjs <项目目录> --dry-run` 检查，再运行不带 `--dry-run` 的命令迁移；旧文件会备份到 `.super-team/archive/legacy-v1-<timestamp>/`。迁移不会自动删除 worktrees、handoffs 或记忆。

---

## 人员架构建议

不要为了“完整公司”一次上十几个 Agent。按项目规模分阶段：

- **最小可靠团队（5 岗）**：PM、策划、开发、测试、审计。适合小工具、原型、小型功能；数值需求不多时策划可以兼数值初稿，但关键战斗/经济公式最好加数值岗。
- **游戏项目推荐（6 岗，本插件默认）**：PM、策划、数值/平衡、开发、测试、审计。策划负责目标与方案；数值负责公式、曲线、模拟与参数建议；测试独立验收；审计检查范围与风险。
- **内容型游戏扩展（按需再加）**：`writer` 文案/世界观、`researcher` 调研、`ui` 交互/界面、`art` 美术/素材规划、`audio` 音频，以及 `release` 发布负责人。只有任务量和专业分工真的需要时再拆，拆出的岗位可以用独立模型和独立记忆。
- **不建议默认让 AI 自主发布或花钱**：上线、删库、付费等仍然由 PM 升级给你拍板；发布岗若存在也必须在 L0/L1 人工闸门下运行。

真正决定效率的不是岗位数量，而是：每个岗位的职责边界、验收标准、独立证据和你的接口单一。

## 默认岗位

| 角色 id | 名称 | 职责 | 可否作为执行步骤 |
|---|---|---|---|
| `pm` | 项目经理 | 长期指挥台；接活、拆目标、派活、组织交付 | 否（由 PM 调度） |
| `planner` | 策划 / 架构 | 方案、步骤、风险、验收标准 | 是 |
| `developer` | 开发 | 按验收标准实现，自测并提交证据 | 是 |
| `tester` | 测试 / 验收 | 独立复现和验收；不通过打回 | 是 |
| `auditor` | 审计 / 评审 | 只读检查改动、安全、范围一致性 | 是 |

| `balance` | 数值 / 平衡 | 战斗/经济/成长曲线建模、参数建议、仿真证据 | 是 |

开箱默认流程是四步：`planner → developer → tester → auditor`。`balance` 默认可用但不强制每步都走：涉及数值、战斗公式、经济、掉率、成长曲线或平衡的任务，PM 会把它加入 `steps`（例如 `["planner","balance","developer","tester","auditor"]`）。PM 也可以按任务指定更短的 `steps`。

### 自定义岗位和工作流

首次运行后会在工作区生成 `.super-team/config.json`。在没有任务执行时可以修改，例如：

```jsonc
{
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
      "assignable": true,
      "charter": "先收集事实、来源和风险，再交给开发实现。",
      "model": {
        "provider": "commandcode",
        "model": "moonshotai/Kimi-K3.2-Flash",
        "reasoning_effort": "high"
      }
    }
  }
}
```

- 新增岗位不需要改插件代码：`researcher` 立即能被 PM 放进 `steps`，也会自动获得自己的记忆文件和看板入口。
- 岗位的 `model` 可选：`{ "provider": "路由名", "model": "模型 id", "reasoning_effort": "可选" }`。不写或写 `null`（`"inherit"` 也接受）就继承 PM 当前模型；`provider`/`model` 必须是 DSH Models 里已经配置且可调用的路由。已在运行的 worker 不会被中途切换模型，修改只影响后续领取/新启动的 worker。
- **DSH 里没有“豆包工作会员模型额度直通”**：豆包工作里的 Kimi 额度不能直接拿来给 DSH 用；要在 DSH 中调用 Kimi K3.2 Flash，必须在 DSH 的 Models 配置里有可用的提供商路由和密钥（例如你当前 DSH 配置里 `commandcode` 路由下列出了 `moonshotai/Kimi-K3.2-Flash`，或另配一个 Kimi/火山方舟的 OpenAI 兼容端点）。如果没有可用路由，PM 会提示你先配置模型，而不会假装切换成功。
- 也可以不手改 JSON：直接对 PM 说“把策划岗的模型改成 provider=...、model=...；新增一个数值岗并指定模型”，PM 会调用 `superteam_role_config` 修改；用同一工具可以 `action="list"` 查看当前岗位及模型。
- `defaultSteps` 决定 PM 不传 `steps` 时的默认流程；不认识的岗位会被忽略。
- `maxFailures` 是同一任务连续失败多少次后升级给你，默认 3。
- `memoryWarnChars` 超过后，PM 的团队状态会提醒压缩记忆；`memoryExcerptChars` 和 `pmMemoryExcerptChars` 分别控制岗位工作包和按需返回的 PM 记忆 excerpt，默认 1600/1200 字符。岗位 excerpt 配置上限为 5000 字符，PM excerpt 上限为 12000 字符。目标、验收、约束和岗位职责完整保留，工作包长度随这些要求增长；辅助摘录共享 10000 字符预算，全文保存在本次派发的 handoff 文件中，供执行前按需读取。
- `maxParallelWorkers` 默认 1（单 active）；设为 2–8 才启用并行任务 worktree。`integrationCommand` 是并行任务最后一步后必须串行执行的回归/审计命令（如 `npm test && python audit.py`），未配置时不能启用并行；`integrationTimeoutMs` 默认 300000，范围 1000–3600000。`serialRoles` 默认 `["tester","auditor"]`，这些岗位的步骤互斥执行。`roleConcurrency` 可按岗位设置 active 配额（如 `{"developer":2,"planner":1}`），未写岗位使用全局上限。`lockLeaseMinutes` 默认 60，控制 active worker 的租约时长。

**不要手改 `.super-team/tasks/` 下的任务文件和 `BOARD.md`**：状态变化要经过 `superteam_*` 工具。迁移长期指挥台会话属于特殊情况，见下面的 `superteam_adopt_session`。

---

## PM 可用的团队工具

这些工具只出现在「超级团队」预设里；内部执行角色拿不到它们。

| 工具 | 作用 |
|---|---|
| `superteam_status` | 读取团队状态（首次调用会绑定当前会话为项目主 PM 并初始化账本）；含多个 active、`parallel` 就绪信息、任务 `write_scopes/worktree/integration` 与 `ready[].can_claim` |
| `superteam_task_create` | 把用户新派的需求加入任务队列；可传 `write_scopes`、`depends_on`、`model_overrides`（role id 或 `step:<index>` 指定更快模型/推理档） |
| `superteam_task_update` | 带 `expected_revision` 修改 pending/needs_human 任务的目标、验收、优先级、写范围、依赖、模型覆盖、预算等；`steps` 只允许在未开始的全新 pending 任务上改，依赖必须无环 |
| `superteam_claim` | 领取一个工作步骤，要求任务当前 `expected_revision`；得到 token、revision、完整工作包以及并行时的 `worktree_path/branch`；或领取待交付任务。并行受 `maxParallelWorkers`、写范围锁、串行资源锁限制 |
| `subagent` | 按 worker 名启动当前 active claim 的员工，自动读取保存的完整工作包并套用岗位模型，防止重复启动 |
| `superteam_worker_control` | 查看/控制一个 active worker：`status`、`steer` 收束指令、`stop` 中断并转 `needs_human`、`retry` 中断后重排队；heartbeat/stop/retry 需要 `expected_revision`，保留 worktree/分支现场 |
| `superteam_complete` | 回报步骤结果：`done`、`changes`、`retry`、`blocked`；需要 claim token 与 `expected_revision`，并保存证据与角色记忆；最后一步 `done` 时自动提交/合并 worktree 并跑 `integrationCommand`，失败会返回自动打回或 `needs_human` |
| `superteam_deliver` | 保存最终交付报告并标记任务完成；需要 delivery token 与 `expected_revision`，可同时写一条 PM 长期记忆 |
| `superteam_escalate` | 将任务标记为需要你决定，记录问题与选项 |
| `superteam_resume` | 记录你的回答并让任务继续 |
| `superteam_memory` | 有界读取、关键词查询、追加或压缩某个岗位的长期记忆 |
| `superteam_role_config` | 查看/新增/修改岗位及其模型（`list` / `set`） |
| `superteam_team_settings` | 查看/修改并行与集成设置（`get` / `set`：`max_parallel_workers`、`integration_command`、`integration_timeout_ms`、`serial_roles`）；仅用户明确要求并行时开启 |
| `superteam_team_template` | 查看、预览、套用团队模板（`list` / `preview` / `apply`），或在明确要求下把当前团队另存为模板（`save_current`） |
| `superteam_tick` | 管理这个项目的后台值班：`ensure` 创建/更新/恢复、`status` 查看、`pause` 暂停、`disable` 取消 |
| `superteam_autonomy` | 管理项目自主迭代授权：`status` / `enable` / `configure` / `pause` / `resume` / `disable` / `acknowledge`；`enable` 会确保唯一值班；`enable/configure/resume/disable` 仅在用户明确要求时调用 |
| `superteam_version` | 管理版本队列：`list` / `get` / `create` / `update_plan` / `activate` / `release` / `approve_release` / `cancel`；激活时 Host 自动为版本项建任务，最后一项交付后自动建发版门禁任务，`release` 写发布记录（不等于部署） |
| `superteam_ticket` | 管理工单：`get` / `list` 查询（含已关闭）、`comment` 追加评论、`comments` 读取评论、`close` 带 resolution 关闭普通任务、`reopen` 重开通过 ticket 关闭的普通任务 |
| `superteam_adopt_session` | 仅在你明确确认后，把项目长期指挥台迁移到当前新会话（有活跃任务时拒绝） |

执行岗位另有 `superteam_role_chat`（`read` / `remember` / `replace_memory`）与 `superteam_role_work`（`claim` / `complete`）：只在该会话已被绑定为某岗位直聊席位时可用。`read` 返回该岗位自己的职责、长期记忆、工作记录、活动与未读留言（读取即标记已读），`full_memory=true` 返回完整长期记忆（最多 60000 字符，供整理前读取）；`remember` 只在本岗位长期记忆末尾追加一条用户明确要求记录的教训；`replace_memory` 只在用户明确要求整理/压缩记忆时写回整理后的全文（不含文件标题行，上限 60000 字符）。`superteam_role_work` 只在岗位开启自主唤醒且收到【岗位自主唤醒】后使用：`claim` 只领取属于该岗位的下一步，`complete` 提交该步骤的真实结果；它不能创建任务、改步骤/优先级或交付。普通任务 worker 没有直聊绑定时调用两个工具都会被拒绝；在运行中的任务 worker 不会被直聊消息打断或重定向。强制拉会由 Host 的用户 RPC 走 `needs_human` 状态机，不通过直聊工具授予打断权限。

`superteam_tick` 只在 DSH 定时任务服务可用时注册。

任务修订号：每个任务的 `revision` 从 1 开始，任何元数据或 history 变更都会递增。`superteam_status`、`superteam_claim`、`superteam_complete`、`superteam_deliver` 等结果都会返回 revision；所有任务变更工具都要求传入 `expected_revision`，过期修订会返回 `TASK_STALE_REVISION`，必须先重读再重试。`superteam_task_update` 只改任务元数据，不绕过状态机；运行中的任务不能编辑。

---

## 长期记忆是怎么工作的

- **按岗位隔离**：开发的经验只进开发记忆，测试的坑只进测试记忆。PM 通过 `superteam_status` 看到记忆统计，需要正文时再用 `superteam_memory` 查询。
- **自动写入**：子代理完成任务时，在最终回复里给出 `MEMORY:` 一行；PM 通过 `superteam_complete(memory_note=...)` 写进对应岗位记忆。PM 也可以在交付时用 `memory_note` 写自己的长期记忆。
- **下次自动带入**：岗位下次接到任务时，工作包会自动附带该岗位最近一段长期记忆，默认上限 1600 字符。完整岗位记忆、用户决定、评审反馈与上游结果保存在该次派发的只读 handoff 文件中，可按行读取；员工开始执行前需读取相关完整交接内容。
- **可压缩**：记忆太长时，状态里 `needs_compaction` 会变为 `true`，PM 可以整理后压缩重写；员工也可以在直聊会话里通过面板的「重置上下文」按钮，先主动整理压缩自己的长期记忆，再换到新的空白会话。
- **安全边界**：记忆保存在项目工作区，不同项目各自独立。不要把密钥、私人信息或隐藏推理写进记忆；记忆文件是普通文本文件，团队之外的进程可以读取和修改它。
- **可版本管理**：`.super-team/` 可以放进 Git，便于团队审计和迁移；如果项目里有敏感内容，请自行决定提交哪些文件。插件本身不会替你提交或推送任何东西。

---

## 配置与安全边界

**插件会做的事**

- 自动创建 `.super-team/`，把主 PM 会话记录在 `office.json`，并在首次绑定时将 DSH 会话标题设为 `PM · 项目名`；
- 拒绝在非主 PM 会话里修改团队账本；只有明确确认后才允许迁移指挥台；
- 任务状态机、证据、失败预算、默认单活跃约束；并行开启后每任务独立 worktree/分支、写范围锁、串行检查资源和串行集成回归；
- `superteam_tick` 只操作绑定到当前主 PM 会话的那一条值班调度；
- 执行岗位没有 `superteam_*`、定时任务和子代理派生工具；
- PM 的步骤限制为当前项目账本、主 PM 会话、`maxParallelWorkers` 容量和任务写范围/资源锁；
- 所有结果和反馈落盘在任务状态里。

**当前版本不会强制做的事**

- 这不是操作系统级沙箱。岗位“只读”或“只改某目录”目前依赖工作包约束和预设工具限制，不能阻止误入歧途的子代理用 Shell 越权；权限最终继承会话本身的沙箱/审批策略。
- 插件限制了同一项目的主 PM 会话和 active 上限，但无法阻止你在别的会话或外部工具中同时改同一个仓库；并行模式下主工作区必须在开始前保持干净，外部并发修改会导致集成失败而不是被自动覆盖。
- 并行任务完成时插件会自动提交该任务 worktree 并本地合并到主线（并运行配置的回归命令）；它不会 push、部署、发布、发消息、删除生产数据、付费或改密钥；按 PM 规则，这些需要你明确确认。
- 仍未实现：`max_steps` 硬性截断和风险分级流程模板。这些在 mygame 的优化需求单中属于后续 P1/P2。
- 后台值班依赖 DSH 进程运行；DSH 不在运行时不会触发。
- 没有独立的 Web 仪表盘：左侧全局「超级团队」页是跨项目的只读总览，所有写操作仍只在项目主 PM 会话的配置面板里完成；看板仍是 `.super-team/BOARD.md`。
- 团队模板只定义岗位编制与流程，不会给岗位新增工具能力；美术模板仍依赖执行岗当前可用的技能/工具（例如出图能力）。自定义模板保存在用户级模板库而非项目账本：手动删除模板库文件会丢失自定义模板，但已经套用的项目配置、岗位记忆与任务历史不受影响。
- 岗位模型可以独立配置，但插件不会代你配置 DSH 的提供商或 API 密钥；某个 `provider/model` 不可用、无权限或额度不足时，worker 启动或模型请求会失败，需要先在 DSH Models 设置中修好路由。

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
答：账本和岗位记忆还在项目目录里。主 PM 绑定也记录在 `.super-team/office.json`。请在原来的长期 PM 会话继续；如果原会话不可用，可按上面的迁移流程处理。

**问：能把不同岗位绑定不同模型吗？**
答：可以。在 `.super-team/config.json` 的岗位 `model` 中写 `provider/model`，或直接让 PM 用 `superteam_role_config` 设置。例如 PM 用 DeepSeek、策划岗（planner）用 Kimi K3.2 Flash。没有写 `model` 的岗位继承 PM 会话的模型。注意：模型必须是 DSH Models 中已经配置的提供商路由；DSH 访问不到豆包工作会员内的模型额度，需要一个可用的 API 路由/密钥。

---

## 发布 / 更新到 GitHub

本目录已是一个可发布的插件包，当前远程仓库：

```text
https://github.com/yuyuaqwq/dsh-super-agent-team
```

发布前运行检查。截至 2026-12-31 共 **182 项测试全部通过**，覆盖账本与状态机、自主迭代与版本队列、工单字段/自定义字段/评论/关闭重开、任务详情与保存视图、Host RPC 与面板操作、长期值班、模板、直聊与会议、岗位自主唤醒、任务存储与迁移，以及真实临时 git 仓库上的并行/集成/模型覆盖/预算/租约测试；更细的旧分项见下方历史验证记录：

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

更详细的设计说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
