# 版本计划与自主迭代（Iteration Autopilot）设计稿

> 状态：第一阶段主链路已实现（2026-12-31）；本稿保留为设计与边界说明，具体实现以代码为准。  
> 基线：`dsh-super-agent-team` 当前工作树（v2 文件账本 / `task schemaVersion 3` / 团队模板仅管岗位编制）。  
> 目标读者：实现者、维护者、鱼鱼。

## 0. 结论

给超级团队加的不是“另一个看板”，也不是新的调度器，而是**任务账本之上的一层版本计划**：

- 用户一次授权：按版本队列长期自主推进，直到版本队列走完、需要决定、或撞到刹车。
- PM 日常仍只做两件事：接用户的新需求；按版本计划推进。版本内的工作仍然由现有的 PM → 岗位 claim/complete → 测试/审计 → 集成 → 交付闭环完成。
- 一个版本 = 一个可发版的交付单位。版本激活时，**该版本每个计划项自动物化为一个普通任务**；所有计划项交付后，Host 自动创建**版本级发版门禁任务**；门禁任务交付后，版本进入待发版，PM 写发布记录，Host 标记已发版。
- 发版后：队列里下一版已排好，就自动激活；没排好时，`queue_only` 模式安静等待用户，`goal_autonomous` 模式由 PM 在目标与预算内自己提出下一版并激活。
- 用户仍然只在三种情况看到消息：**需要决定、真实阻塞、版本发版报告**。版本内普通任务的交付不再单独刷屏，证据留在任务账本和版本发版记录里。

默认先支持 `queue_only`（版本队列由用户/PM 预先排好），这也是第一阶段唯一要上的自主模式。`goal_autonomous`（PM 自己续下一版）作为第二阶段，默认不开启。

---

## 1. 问题、现状与边界

### 1.1 要解决的痛点

现在超级团队能“接活 → 自动交接 → 自动推进到交付”，但工作来源始终是用户新派的任务。用户希望的是：

> 我设定一次目标和版本计划；团队自己按版本推进，做完一版发一版，继续下一版，不要每做完一个功能就回来等我下令。

所以新增的必须是**工作来源**和**续到下一版的规则**，不是更强的执行器。

### 1.2 现有能力与缺口（基于当前工作树）

- 已有：长期 PM 指挥台、唯一任务账本、任务队列、独立测试/审计、失败重试预算、并行 worktree/写锁/串行集成、岗位自主唤醒只领取已有步骤、PM 长期值班（`superteam_tick`）。
- 缺口一：`src/tick.mjs` 的唤醒提示明确要求“不要新建任务、没有任务就安静结束”。即值班只消费已存在的任务，不产生新工作。
- 缺口二：岗位自主唤醒只领取“已有步骤”，不产生新步骤/新任务；PM 仍要有用户指令才创建任务。
- 缺口三：当前没有“版本”对象，也没有“版本级验收/发版”的状态；一个任务交付就结束了，下一件事仍要用户再派。
- 缺口四：团队模板只管岗位编制和默认流程；没有“多久发一版、门禁怎么过、自主到什么程度”的迭代策略。

### 1.3 必须保留的约束

1. **任务账本是唯一执行真源**：任务状态、步骤、证据、重试、worktree、集成、交付仍只在 `tasks/<id>/task.json` + `history.jsonl` 里。版本不保存一份任务进度。
2. **一个项目仍只有一个主 PM、一条长期值班 schedule**；不新增 DSH 预设、不新建第二个调度器。
3. **执行岗仍只执行任务**：不创建任务、不改版本、不接触自主授权；岗位自主唤醒仍只领已有任务。
4. **用户明确授权**：启用自主推进、选择模式、给权限/预算、改策略、恢复暂停，都必须由用户明确提出；PM 不得在 tick 里自己开启、续授权或放宽限制。这是现有“定时任务必须由用户明确提出”规则的延续。
5. **发版 ≠ 对外发布**：插件的“发版”只是版本状态、验收记录和发版记录；push、部署、重启生产、删数据、付费、改凭据仍遵守现有安全边界，必须用户明确批准。
6. **DSH 不运行时不工作**：值班只在 DSH 运行时触发；重启后只补最近一次错过的触发。版本状态不依赖内存，重启后从文件恢复。
7. **自主推进可以自己停，但不能自己加速**：PM 可因阻塞/风险主动 pause；恢复、续预算、改模式只能用户同意。

### 1.4 非目标

- 不做通用 BPM / 任意流程编辑器、任意表单字段配置。
- 不做多版本并行推进；同一时间只有一个 active 版本。
- 不新增独立“发版插件”“CEO Agent”或新 DSH 预设。
- 第一版不支持跨项目复用的自定义迭代模板（先内置 3 套 + 项目级可改）。
- 不把 token 统计包装成硬性账单上限；预算以可硬性判定的对象和任务预算为主（见 §5.6）。
- 不自动把版本计划项拆成多个任务；一个计划项就是一个任务，大项请在规划时拆成多个计划项。

---

## 2. 术语与总体结构

| 术语 | 含义 |
|---|---|
| 迭代策略模板 | 一套可配置的发布节奏与治理策略：最短发版间隔、发版审批、门禁岗位、每版最大项数、看门狗。内置 3 套，项目可覆盖。 |
| 自主授权（autonomy grant） | 用户对一次自主推进周期的授权：是否启用、`queue_only` 或 `goal_autonomous`、最多启动多少个版本。运行状态（active/paused/off）也在这一层。 |
| 版本队列 | 项目下按创建顺序排列的版本集合；尚未激活的版本是 `planned`。没有单独的 queue 文件，版本目录本身就是队列。 |
| 版本 | 一个可发版的交付单位。有目标、发版标准、一组版本项、冻结的策略快照和状态。 |
| 版本项 | 版本范围内的一个结果单元，对应**一个且仅一个**任务；任务内再走现有步骤。 |
| 发版门禁任务 | 版本所有计划项交付后，Host 自动创建的一个普通任务，步骤由策略快照的 `gate_steps` 决定；它必须完整交付，版本才能发版。 |
| 发版记录 | 版本发版时写下的 `.super-team/versions/<id>/release.md` 及版本状态；是记录，不是部署。 |
| 待发版（`release_ready`） | 门禁任务已交付，等待发版窗口或人工审批，或已可发版。 |

| 角色 | 负责 |
|---|---|
| 用户 | 定目标、给初始版本计划、一次性授权、处理需要决定的事、可随时暂停/取消/改策略。 |
| PM | 规划版本与版本项、在授权内启动版本、写发版报告、在 goal 模式下提出下一版、向用户提决定。 |
| Host / TeamStore | 强制规则：激活时物化任务、自动建门禁任务、校验发版条件、执行节奏/审批/预算/看门狗、维护 paused 时不能领取版本任务、写事件。 |
| 执行岗位 | 只做现有任务执行：claim/complete、测试/审计、交付；不知道版本授权。 |

### 2.1 核心闭环

```text
用户一次性授权 + 版本队列（至少当前版）
        │
        ▼
迭代策略模板（节奏 / 门禁 / 审批 / 上限）
        │
        ▼
版本队列：V0001 planned ──activate──▶ active
                                           │  Host 在激活时：每个版本项 → 1 个普通任务
                                           ▼
                             现有任务闭环（PM / 岗位 / 测试 / 审计 / 集成 / 交付）
                                           │  所有计划项任务 delivered
                                           ▼
                              Host 自动创建「发版门禁任务」（普通任务）
                                           │  门禁任务 delivered
                                           ▼
                                   release_ready
                                           │  PM 写 release.md；Host 校验发版窗口/审批
                                           ▼
                                        released
                                           │
                     ┌─────────────────────┴─────────────────────┐
                     ▼                                           ▼
        队列有下一版 planned 且授权有效              队列为空
          PM 调用 activate（自动物化任务）           queue_only：安静等待
                                                     goal_autonomous：PM 在目标/预算内提出下一版
```

### 2.2 为什么不是“再加一张表”

- 单纯一张版本计划表只是视图，没有“谁会创建任务”“谁来验收”“发完下一版从哪来”“什么时候该停”的答案，结果还是等用户下令。
- 版本层只新增**计划与发版语义**；执行仍完全复用任务账本。版本项和任务采用 1:1，避免“版本项任务”和“普通任务”两套状态互相追认。

---

## 3. 用户怎么用

### 3.1 第一次配置

用户对主 PM 会话说清楚四件事（可以在一条消息里）：

1. 项目目标（可沿用 `project.goal`）。
2. 版本队列：至少当前版；可以给多版主题/内容；或者只给当前版，授权 PM 后续自己续（goal 模式）。
3. 节奏与审批：选一套迭代预设，或说“每 7 天最多一版、发版要我先看”。
4. 授权范围：最多自动启动几个版本；何时停；是否允许 PM 自己定下一版（默认不允许）。

PM 调 `superteam_autonomy` 配置策略并启用授权，调 `superteam_version` 创建 planned 版本，然后 `activate` 第一个版本；确保 `superteam_tick` 存在。PM 给用户一条简短回执：当前版本、队列、节奏、审批方式、预算和暂停方式。

### 3.2 发版前

- 版本激活后，Host 自动为每个版本项建一个任务；PM 按现有任务循环领取、派发、处理测试/审计、交付。
- 版本内任务交付**不单独向用户播报**（`superteam_deliver` 结果会提示 `iteration_delivery: true` / 不要单独汇报）；证据与交付报告照样落盘。
- 需要用户决定时，仍按现有 `needs_human` 流程只问一次；版本不会绕过用户的决定继续发版。

### 3.3 发版与续版

- 最后一个版本项交付后，Host 自动建门禁任务；门禁任务交付后进入 `release_ready`。
- PM 调 `superteam_version(action="release", report=...)`：
  - 若策略要求人工审批且未批：返回待审批，PM 只问一次；用户同意后 PM `approve_release` 再 `release`。
  - 若还没到最早发版时间：返回窗口时间；下一次 tick 再尝试。
  - 通过：写 `release.md`，版本设为 `released`；PM 向用户发一条版本发版报告（可包含下一版已启动）。
- 发版后，若自主状态为 active 且队列有下一版、授权预算未用完，PM 调 `activate` 启动下一版；若没有下一版：
  - `queue_only`：安静结束，不创建新版本；用户下次再给计划时会再次自动进入。
  - `goal_autonomous`：PM 生成下一版（`origin: "pm"`）并激活；若触及需要用户决定的边界则停下来问。
- 如果这一版正好用完本次授权的 `max_versions`，发版报告里明确写“这是本次授权允许的最后一版，后续需要你续授权或继续计划”，系统不再自动启动下一版。

### 3.4 暂停、取消与恢复

- **pause**：停止自主推进。版本名下未领取的任务变为不可领取；已运行的任务继续跑完；仍可完成当前任务/交付/门禁。用户明确要求时仍可手动 `release`/`approve_release`/`cancel`，但不会自动恢复自主；`activate` 需先 `resume`。普通（非版本）任务不受影响。
- **revoke/disable**：撤销自主授权。停止自动启动下一版/自动规划；已存在的版本任务恢复为可人工领取（因为不再处于 pause）。如果要冻结版本工作，用 pause 或取消版本。
- **cancel version**：取消一个未发版的版本。`planned` 版本直接取消，不 pause 自主；取消当前执行中的版本时：若还有 `active` 工作任务，先用现有 `superteam_worker_control stop`（或岗位席位中断）停掉，再取消；`delivering` 任务没有正在编辑的 worker，Host 在锁内使交付 token 失效后直接取消；然后把未交付的关联任务标为 `cancelled`，版本标为 `cancelled`，并自动 pause 自主推进。
- **resume**：只有用户明确说继续才可恢复。工单式的 `needs_human` 回答仍用 `superteam_resume`。

---

## 4. 存储与对象模型

### 4.1 新增/变更的文件

```text
.super-team/
  config.json                 新增可选 iteration 策略（静态策略）
  iteration/
    state.json                自主授权与运行状态（active/paused/off、模式、预算计数、暂停原因）
  versions/
    V0001/
      version.json            版本定义、策略快照、版本项、状态、发版信息
      release.md              发版记录（发版时写）
  tasks/Txxxx/task.json       任务保持 schemaVersion 3，新增可选字段：
                                version_id / version_item_id / version_gate
  events/YYYY-MM.jsonl        增加 version_* / autonomy_* 事件（仍只作审计）
```

不新增 queue 文件、不新增事件状态真源、不新增第二个任务库。`versions/Vxxxx/` 本身就是队列；版本创建顺序即队列顺序（内部 ID 递增）。

### 4.2 `config.iteration`：迭代策略

`config.json` 的 `schemaVersion` **不升**，新增可选 `iteration` 字段；旧项目缺省时按默认策略补齐（未启用授权）。缺省 preset 为 `weekly_7d`；不启用授权时它只作为策略值，不会自动推进任何工作。

```jsonc
"iteration": {
  "schemaVersion": 1,
  "preset": "weekly_7d",                 // weekly_7d | on_ready | milestone_gate | custom
  "cadence": {
    "min_interval_days": 7               // 两次发版的最短间隔；0 表示就绪即发；正整数 1..90
  },
  "release": {
    "approval": "auto",                  // auto | human
    "gate_steps": ["developer", "tester", "auditor"], // 发版门禁任务的 steps，必须都是当前可执行岗位
    "review_roles": ["tester", "auditor"] // 独立验收岗；auto 时必填，gate_steps 必须在首步之后包含其中之一
  },
  "scope": {
    "max_items_per_version": 3            // 1..20；超出时 create/activate 直接拒绝
  },
  "watchdog": {
    "stall_minutes": 120,                // 无活动任务且无进展多久后自动暂停并通知
    "version_timeout_minutes": 1440      // 一个版本 active 多久后自动暂停并通知（等待用户/发版窗口时不计）
  },
  "defaults": {
    "max_versions_per_grant": 3          // 启用授权时的默认上限，可被 enable 参数覆盖
  }
}
```

**内置预设（仅作默认值，项目启用后可覆盖；不绑定团队模板，团队模板管“谁干活”，迭代模板管“怎么推进”）：**

| preset | 名称 | min_interval_days | release.approval | gate_steps（默认团队示例） | max_items | 适用 |
|---|---|---:|---|---|---:|---|
| `on_ready` | 就绪即发 | 0 | auto | developer, tester, auditor | 5 | 小步快跑、工程成熟、可回滚 |
| `weekly_7d` | 周更火车 | 7 | auto | developer, tester, auditor | 3 | 大多数软件/内容团队；至少隔 7 天才发下一版 |
| `milestone_gate` | 里程碑门禁 | 0 | human | developer, tester, auditor | 8 | 硬件、合规、游戏大版本、对外发布前需人拍板 |

> “周更火车”的准确语义是**最短发版间隔**：上一版发版后 7 天内不能发下一版；这一版没准备好不会被迫发版，只能说“日期到了还没准备好”，由下一版/下一次继续推进。它可以按目标日期展示，但日期不是硬承诺；第一版不提供“每周几几点固定发版”的日历功能。

**预设解析与安全规则（Host 校验）：**

1. `gate_steps` 必须全部是可执行岗位，且至少 1 个；否则 `create/configure` 解析预设在当前团队上失败（清晰报错）。
2. `release.approval = "auto"` 要求 `gate_steps` 至少有 2 个不同岗位、首步不是 `release.review_roles` 里的验收岗（它是负责准备/修复的实现岗），且后续至少有一个 `release.review_roles` 中的验收岗。`review_roles` 必须是当前可执行岗位；否则拒绝 `INDEPENDENT_REVIEW_REQUIRED`，提示改用 `release.approval="human"`。`settings.serialRoles` 只表示共享验收资源的互斥锁，不再拿来充当“独立验收岗”的判断依据。目的：单岗位、自定义岗位团队不能自己审自己然后自动发版；门禁失败时也有实现岗可退回，而不是让验收岗自己循环。
3. 预设按当前团队解析：`developer`/`tester`/`auditor` 若不存在则从 `gate_steps` 中移除，`review_roles` 默认 `["tester","auditor"]` 也按当前存在的岗位过滤；解析后不满足自动规则时，**预设落项目时自动降级为 `release.approval = "human"` 并在 `enable/configure` 的返回里明确列出降级**。用户可以用 `overrides` 显式给 `gate_steps` 和 `review_roles`（例如把自定义 `reviewer` 岗位写进 `review_roles`）。
4. 版本激活时冻结策略快照（含解析后的 `gate_steps` 与 `review_roles`）；之后 `config.iteration` 的修改只影响之后创建的/激活的版本。若相关岗位在版本 active 期间被删除或设为不可执行，`configureRole`/`applyTeamTemplate` 必须拒绝（active 版本的 `gate_steps`、`review_roles` 都受保护），参见 §8.2。
5. 不提供任意字段/任意节点式的表单配置；只开放上述字段，避免变成 BPM。

### 4.3 `iteration/state.json`：自主授权与运行状态

```jsonc
{
  "schemaVersion": 1,
  "state": "active",                     // off | active | paused
  "mode": "queue_only",                  // queue_only | goal_autonomous
  "granted_at": "2026-12-31T13:00:00.000Z",
  "granted_by_session_id": "session-pm-a",
  "max_versions": 3,
  "paused_at": null,
  "pause_reason": null,                   // user | stalled | version_timeout | version_cancelled | tick_missing | repair_required
  "notify_pending": null,                 // 需 PM 向用户发一次的通知：{ "version_id": "V0001", "reason": "stalled" } 或 null
  "watchdog": {                           // 只对当前 active/verifying 版本有意义；无则 null
    "version_id": "V0001",
    "window_started_at": "2026-12-31T13:06:00.000Z", // 当前“不等待用户/窗口”的计时窗口起点
    "last_progress_at": "2026-12-31T13:40:00.000Z",  // Host 扫描/写入时观察到的最近版本进展
    "waiting_since": null                 // 因等待用户/发版窗口/审批而冻结计时的起点；无则 null
  }
}
```

- `state = off`：尚未授权或已撤销。用户仍可以**手动**用版本工具做版本跟踪（PM 可被用户要求 activate/release），但 PM 值班不会自动创建版本、激活下一版或自动发版；已有版本任务按普通任务处理。
- `state = active`：自主推进中。可以自动激活队列内下一版、自动发版（按策略）、按模式补下一版；版本任务正常领取。
- `state = paused`：自主暂停。不能**自动**激活/发版/补版本；版本关联的 `pending` 任务不可领取，`active/delivering` 任务继续跑完；普通任务不受影响。恢复只能用户明确要求。取消当前版本（非 planned）、撞看门狗会自动 pause，并记 `pause_reason`。用户明确要求的手动 `release`/`approve_release`/`cancel` 仍允许且不会自动恢复自主；`activate` 在 paused 时必须先 resume（见 §4.3.1 的 state × action 矩阵）。
- `enable` 开始一次新授权：`state=active`，重置 `granted_at`，可带新的 `mode`、`max_versions`、预设/覆盖；若已有 active 授权再次 enable，视为用户显式续授权并重置授权窗口（必须用户明确说，工具描述与 persona 约束禁止 tick 调用）。`versions_started_in_run` **不落盘**，由 `activated_at >= granted_at` 的版本数派生，避免计数与版本文件不一致。
- 计数只在 `state=active` 时、版本 activation 成功时 +1；`state=off` 的手动版本激活不计数；paused 时拒绝激活。
- 发版最短间隔按项目内“上一个 `released_at`”计算，不随授权重置而消失；用户无法靠重新授权绕过节奏。
- 首次启用时如果没有值班 schedule：必须由用户明确要求的“长期自主推进”同一次授权创建/恢复唯一一条 `superteam_tick`；`schedule` 服务不可用则 enable 失败（fail-closed），不假装能后台工作。启用工具会刷新 tick prompt 为包含自主分支的版本（见 §8.4）。
- 看门狗自动 pause 时写入 `pause_reason` 和 `notify_pending`；PM 在 tick 中发送一次具体说明后调用 `superteam_autonomy(action="acknowledge")` 清空 `notify_pending`。`resume` 也会清空它。

#### 4.3.1 state × action 矩阵（Host/ prompt 必须一致）

| 动作 | `off` | `active` | `paused` |
|---|---|---|---|
| tick 自动激活下一版 / 自动发版 / 自动补下一版 | 否 | 是 | 否 |
| PM 按用户明确要求 `activate`（无 active） | 是（手动做版本跟踪） | 是 | 否（先 resume） |
| PM 按用户明确要求 `release` / `approve_release` | 是 | 是 | 是；不自动恢复自主，tick 不得调用 |
| `create` / `update_plan` / `cancel` | 是（需用户要求） | 是（需用户要求） | 是（需用户要求） |
| 版本关联 `pending` 任务领取 | 是（手动版本可用） | 是 | 否 |
| 版本关联 `active/delivering` 任务完成/交付 | 是 | 是 | 是 |
| `enable` / `configure` / `resume` / `disable` | 仅用户 | 仅用户 | 仅用户 |
| 看门狗扫描 | 不适用 | 是 | 不适用 |

`planned` 版本的 `cancel` 只是删掉队列草稿，不 pause 自主；取消正在 active/verifying/release_ready 的当前版本才自动 pause（`pause_reason=version_cancelled`）。

### 4.4 `versions/Vxxxx/version.json`

```jsonc
{
  "schemaVersion": 1,
  "id": "V0001",
  "revision": 3,                          // 每次版本状态/元数据/审批变化递增；写入工具带 expected_revision
  "label": "v0.5",                         // 可选的展示标签，不要求 semver；内部以 id 关联
  "title": "自主迭代闭环",
  "objective": "用户一次授权后，团队按版本计划自动推进并完成发版",
  "release_criteria": "从空项目启用 weekly_7d，连续完成两个版本；门禁未通过不发版；暂停后不领取新版本任务。",
  "origin": "user",                        // user | pm
  "status": "active",                      // planned | active | verifying | release_ready | released | cancelled
  "target_at": "2027-01-07T00:00:00.000Z", // 可选，仅展示/规划用，不用于硬拦截发版
  "items": [
    {
      "id": "I1",
      "title": "版本存储与策略",
      "objective": "实现版本对象与迭代策略的持久化",
      "acceptance": "旧项目读取后行为不变；策略预设有校验测试。",
      "priority": "high",                 // high | normal | low，缺省 normal
      "origin": "user",                    // user | pm
      "steps": ["developer", "tester"],    // 可选：缺省使用 config.settings.defaultSteps
      "write_scopes": ["src/", "test/"],   // 可选；缺省同任务规则（不写视为全项目锁）
      "depends_on_items": [],              // 可选；激活时换算为任务 depends_on
      "budget": { "max_steps": 40, "soft_minutes": 60 },  // 可选；同任务 budget
      "model_overrides": {},               // 可选
      "memory_filter": []                  // 可选
    }
  ],
  "policy": {
    "min_interval_days": 7,
    "release_approval": "auto",
    "gate_steps": ["developer", "tester", "auditor"],
    "review_roles": ["tester", "auditor"],
    "max_items_per_version": 3,
    "watchdog": { "stall_minutes": 120, "version_timeout_minutes": 1440 }
  },
  "release_approval": { "state": "not_required" }, // auto=not_required；human 初始 not_requested→pending→approved；pending 带 asked_at，approved 带 approved_at
  "created_at": "2026-12-31T13:05:00.000Z",
  "activated_at": "2026-12-31T13:06:00.000Z",
  "gate_requested_at": null,
  "released_at": null,
  "cancelled_at": null,
  "release": null                          // 发版后：{ "path": "versions/V0001/release.md", "summary": "..." } 
}
```

**字段说明与约束：**

- `items` 在 `planned` 时可增删改；`activate` 后**冻结**，不允许增删改（新想法进入下一版）。
- `items` 不存 `task_id`；任务通过 `task.version_id` / `task.version_item_id` 反向指向版本。**版本项进度、门禁是否完成、item 是否全部交付，都从任务现场实时聚合；`status` 是 Host 维护的生命周期状态，不代替重新校验，且每次版本写操作/对账都会以任务现场校正它（见 §5.6）**。
- `policy` 是激活时从当前有效 `config.iteration` 复制的快照（含解析后的 `gate_steps` 与 `review_roles`），只读；用于保证长版本中途改策略不影响当前版本。
- `release_criteria` 是**版本级**验收标准，写进发版门禁任务的目标；每个 item 还有自己的验收。
- `label` 仅展示；所有工具用不可变 `id`。版本 ID 采用 `V0001` 递增，创建时分配，不复用。
- `release_approval` 只在策略 `release_approval = human` 时有意义：初始 `not_requested`；第一次 `release` 调用进入 `pending`；用户同意后 `approve_release` 进入 `approved`。`pending` 时 `superteam_version release` 不会重复询问；`auto` 策略恒为 `not_required`。
- 版本 `revision` 与任务 `revision` 独立；所有版本写操作必须带 `expected_revision`（与现有任务 compare-and-set 风格一致）。
- 版本计划表的展示列固定为：版本信息、状态、目标/发版标准、计划项（标题/验收/派生任务状态）、门禁任务、目标窗口/发版记录。不同团队可配置的是**策略**（节奏、门禁岗位、审批、预算、看门狗），不是任意表单字段；这样能覆盖多数团队，又不会滑向 BPM。

**版本状态：**

| 状态 | 含义 | 进入条件 |
|---|---|---|
| `planned` | 队列中的草稿，可编辑 | `create` |
| `active` | 已激活，范围冻结，计划项任务已物化 | `activate`；同一项目只能有一个 active 版本 |
| `verifying` | 所有计划项任务已交付，发版门禁任务正在进行 | 最后一个计划项 `delivered` 后 Host 自动建门禁任务 |
| `release_ready` | 门禁任务已交付，待发版窗口/人工审批，或已可发版 | 门禁任务 `delivered` 后 Host 自动置位 |
| `released` | 已写发布记录，终态 | `release` 成功 |
| `cancelled` | 已取消，终态 | `cancel` |

### 4.5 任务账本的变更（保持 `task schemaVersion 3`）

在不升 `schemaVersion` 的前提下新增三个可选字段（旧任务读取时缺省为 null/false，**无需任务迁移**；新任务写入时带有这些字段）：

```jsonc
"version_id": "V0001",        // null 或字符串
"version_item_id": "I1",      // 普通任务/门禁任务为 null
"version_gate": false         // true 表示这是某版本的发版门禁任务
```

- **一个版本项恰好对应一个任务**；该任务在版本激活时由 Host 创建。任务内再走 `steps`；大项在规划时拆成多个版本项。重做通过任务现有的 `changes` / `retry` 循环，不新建第二个任务。
- **每个版本恰好一个门禁任务**（ `version_gate: true`，`version_item_id: null` ），由 Host 在最后一个 item 任务 `delivered` 后自动创建。
- 版本关联任务（`version_id != null`）：
  - `superteam_task_update` 拒绝（`VERSION_TASK_LOCKED`）：范围、验收、steps 等已冻结在版本计划里；执行中只通过 claim/complete/worker_control 处理。
  - 普通任务（`version_id == null`）一切照旧，行为不受影响。
- 版本关联任务只有在所属版本为 `active` 或 `verifying` 时才可领取；`planned` 下若有崩溃残留的任务、或版本已取消/已发版，都不能被 claim/roleClaim。`paused` 仍按 §4.3 阻断；`state=off/active` 且版本状态合法时才允许人工/自动领取。Host 在 `claim`/`roleClaim`/`status` 统一做这个校验。
- 版本关联任务的交付报告仍写 `.super-team/deliveries/<task>.md`，但 PM 默认**不单独向用户发消息**（工具返回提示）；只有门禁/发版报告或需要决定才呈现给用户。
- 新任务状态 `cancelled`：仅由 `superteam_version(action="cancel")` 对版本关联任务批量设置；**真正终态**：除只读查询外，`escalate`/`resume`/`claim`/`roleClaim`/`complete`/`deliver`/`task_update`/`worker_control` 的变更动作全部拒绝，不参与 ready / needs_human / 交付，仍留在任务目录和统计里。需同步更新 status 汇总、UI 状态筛选、看板渲染，并检查所有 `status !== 'delivered'` 的“未完成”判断（`configureRole` 删除保护、`applyTeamTemplate`、`depends_on` 等）把 `cancelled` 视为已了结而不是未完成。
- 依赖边界：**禁止普通任务与版本关联任务互相依赖**（`depends_on` 只允许同类型内部引用；版本项之间用 `depends_on_items`，普通任务只依赖普通任务）。`task_create`/`task_update` 跨类型依赖直接拒绝，避免取消版本后把普通任务永久挂死。
- 调度时，若 `iteration.state = paused`，所有 `version_id != null` 的 pending 任务在 `status.ready[].can_claim` 置 false，`claim` 和 `roleClaim` 返回 `ITERATION_PAUSED`；active/delivering 不中断。`state=off` 或 `active` 时正常。

### 4.6 发版记录

`versions/<id>/release.md` 的结构（Host 只负责写文件；内容由 PM 在 `release` 的 `report` 提供）：

```markdown
# V0001 — v0.5 自主迭代闭环

- Released at: ...
- Gate task: T0010 (steps: developer -> tester -> auditor)
- Goal: ...
- Release criteria: ...
- Release window: ...（如适用）

## 交付内容
...

## 验收证据
- 计划项任务与交付报告路径
- 门禁任务结果与证据
- 发布前检查/剩余风险

## 下一版
V0002 ... 已启动 / 未排期

<PM 传入的 report 原文>
```

Host 在版本文件中记录 `release.path`、`released_at`；全局事件写一条 `version_released`。**发版记录不是部署**；版本中的实际外部动作仍由现有任务和审批边界控制。

### 4.7 事件（追加到现有 `events/YYYY-MM.jsonl`）

`iteration_policy_updated`, `autonomy_enabled`, `autonomy_paused`, `autonomy_resumed`, `autonomy_disabled`, `version_created`, `version_activated`, `version_gate_requested`, `version_gate_created`, `version_release_ready`, `version_release_requested`, `version_release_approved`, `version_released`, `version_cancelled`, `version_task_cancelled` 等。事件只作审计，不驱动状态；状态以 `config/iteration/version/task` 文件为准。

---

## 5. 状态机、调度与刹车

### 5.1 版本状态迁移

| From | 动作 | To | 条件与说明 |
|---|---|---|---|
| — | `create` | planned | PM 创建；`origin=user` 可任何时候按用户要求；`origin=pm` 只在授权 active + goal 模式 + 无 active/无 planned 时由自主模式创建 |
| planned | `update_plan` | planned | 仅 planned 可改；`expected_revision`；items 数量 ≤ `max_items_per_version`；岗位/步骤/depends_on_items 校验 |
| planned | `activate` | active | 无其他 active 版本；`iteration.state != paused`；若 autonomy active 且已激活版本数（`activated_at >= granted_at`）>= `max_versions` → `AUTONOMY_BUDGET_EXHAUSTED`；冻结 policy 快照；为每个 item 创建任务；increment revision |
| active | 最后一个 item 任务 `delivered` | verifying | Host 自动创建门禁任务（一个版本仅一次），写 `gate_requested_at`；版本 revision+1 |
| verifying | `cancel` | cancelled | 需先无 active 工作任务（delivering 可直接使 token 失效后取消）；批量取消未交付关联任务；自动 pause 自主 |
| verifying | 门禁任务 `delivered` | release_ready | Host 自动；version revision+1；返回 PM 可发版 |
| release_ready | `release` | released | 所有 item 任务 + 门禁任务 delivered；审批、窗口、预算检查通过；写 release.md；revision+1。`paused` 时只允许 PM 按用户明确要求手动调用（不自动恢复自主），tick/自动流程不得调用 |
| release_ready | `approve_release` | release_ready | 仅在策略要求人工审批且状态 pending 时；写入批准时间；不自动 release，PM 再调 release |
| active | `cancel` | cancelled | 同 cancel 规则；自动 pause 自主 |
| release_ready | `cancel` | cancelled | 取消未发版版本；自动 pause 自主 |
| planned | `cancel` | cancelled | 直接取消 |
| released | — | — | 终态，不可取消/编辑 |

补充规则：

- **只允许一个 active 版本**，防止两个版本抢任务账本和发版节奏。
- **门禁任务自动创建**：不需要 PM 调 `gate`；最后一个 item 交付时 Host 在一次锁内创建并链接门禁任务。若岗位在激活后被删导致门禁无法构建（正常情况下被 §8.2 拒绝删除），`superteam_deliver` 仍完成该交付，但返回 `gate_build_error`，PM 向用户请求处理，不发版。
- **发版窗口**：`release` 检查 `earliest = max(now, last_released_at + min_interval_days)`；若未到，版本保持 `release_ready`，返回 `release_window_open_at`。下一次 tick 再尝试。没有项目历史发版时 earliest=now。
- **发版审批**：`release` 第一次发现 `release_approval.state=not_requested` 且策略要求人工审批时，设置 `pending`，返回 `approval_required`；PM 只问一次。`approve_release` 只能由用户在对话中明确同意后调用。**不能从 tick 里重复询问**。
- **取消与任务状态**：取消 active/verifying/release_ready 版本时，若存在 `active` 工作关联任务，先要求停止（现有 `superteam_worker_control stop`/岗位席位中断）；`delivering` 任务没有 worker 在编辑，Host 可在锁内使交付 token 失效后直接取消；否则拒绝并列出。随后把 `pending`、`ready_delivery`、`needs_human` 的关联任务置为 `cancelled`（记录 `cancelled_at`/`cancel_reason`），已交付任务保留，版本置 `cancelled`，autonomy 自动 pause。`planned` 取消不 pause。取消只允许通过版本工具，不提供单任务取消入口。
- **旧版本不重开**：发版后发现的问题进下一版；不提供 reopen。

### 5.2 自动推进的 `next_action`

`superteam_status` 与版本详情返回一个紧凑的 `iteration` 摘要，其中 `next_action` 由 Host 计算（不是持久化真源），供 PM 和 tick 直接执行。普通任务循环永远优先：有 ready/active 任务时按现有流程推进；下面的 next_action 负责“版本层”的下一步。

| next_action | 条件 | PM 要做什么 |
|---|---|---|
| `drive_tasks` | active 版本有可领取/进行中的任务，或门禁任务正在进行 | 按现有任务闭环继续；版本层无需额外动作 |
| `activate_next` | 无 active 版本；自主 state=active；队列里有下一个 planned；预算未耗尽 | `superteam_version activate` 下一版（Host 物化任务） |
| `propose_next` | 无 active 版本；无 planned；state=active；mode=goal_autonomous；预算未耗尽 | 生成下一版 planned（`origin: "pm"`）并激活 |
| `request_approval` | release_ready；策略要求人工审批；`release_approval.state = not_requested` | 调一次 `release` 让它进入 `pending` 并返回 `approval_required`，随后向用户发一次审批请求 |
| `wait_approval` | release_ready；人工审批 pending | 等用户回答；tick 不再重复问 |
| `wait_window` | release_ready；未到最早发版时间 | 安静等待；下一次 tick 再检查；不要提前调 release 刷错误 |
| `release` | 版本为 release_ready；窗口已开；审批为 auto 或 `release_approval.state = approved` | 调 `release`，写发版报告并通知用户 |
| `waiting_for_plan` | 无 active/planned；队列空；queue_only；预算未耗尽 | 安静结束；用户下次给版本计划时自动衔接 |
| `waiting_human` | 没有可继续的版本任务，且版本关联任务有 `needs_human` | 等用户回答；不重复问；不擅自继续发版。若还有其它可领取的版本任务，仍返回 `drive_tasks`，由现有 needs_human 流程并行处理 |
| `paused` | state=paused；看 `pause_reason` 与 `notify_pending` | 不做自主动作；若 `notify_pending` 非空，向用户发一次具体说明并 acknowledge；只有用户明确 resume 才恢复 |
| `budget_exhausted` | 自主 active；没有 active 版本；已激活版本数（`activated_at >= granted_at`）>= `max_versions` | 停止自动启动（无论队列是否还有下一版）；tick 安静结束（上一版发版报告/下一次用户询问时说明）；不要偷偷续预算 |
| `manual` / `off` | state=off | 不自动推进；用户要求时可手动调用版本工具 |

优先级（从高到低）：`paused` → 有任务要跑（`drive_tasks`；同时保留现有 needs_human / 审批提示）→ 没有可跑任务时的 `waiting_human` / `wait_approval` → 人工审批未请求时 `request_approval` → 等待发版窗口 → 可发版 (`release`) → 激活下一版/补下一版/等待计划 → 预算耗尽。Host 必须按这一优先级返回唯一的 next_action；任何不在表内或对账后仍无法解释的状态 → 自动 pause（`pause_reason=repair_required`）+ `notify_pending`，next_action 变为 `paused`，不得静默空转。具体实现可把普通任务 ready/active 与 iteration next_action 同时返回，PM prompt 固定规定“先跑任务闭环，再处理 iteration 的版本层动作”。一个 item 在等用户决定时，其它可领取项继续执行，不冻结整个版本。
- `activate_next` 选择队列中创建最早（ID 最小）的 planned 版本；若用户想调整顺序，应在激活前用 `update_plan`/取消旧计划实现，或在用户明确指定后由 PM activate 指定版本。自主自动流程永远取最早 planned，避免跳过用户已排好的版本。
- 若 `activate` / `release` 返回结构性错误（岗位缺失、版本计划无效等），Host 自动 pause（`repair_required`）并写 `notify_pending`；PM 不得在 tick 里反复重试同一操作，发一次用户决定请求即可。

### 5.3 tick 与完成事件的分工

- **任务完成通知仍然驱动执行闭环**：worker/岗位席位完成后 DSH 唤醒 PM；PM 照旧 complete/deliver/继续领取。版本层不参与这个过程。
- **最后一个 item 交付是版本层事件**：`superteam_deliver` 检测到所有 item 任务已交付后，Host 自动创建门禁任务；同一回合 PM 再调 `superteam_status` 就能领取/派发门禁任务。
- **门禁交付是发版事件**：`superteam_deliver` 将版本置为 `release_ready`；若 PM 正在对话中，可立即 release；若只是完成通知，也应在同一回合处理发版（或等 tick 兜底）。
- **值班 tick 是兜底时钟**：只在没有 worker 完成通知时唤醒 PM，用来处理“发版窗口到了”“该激活下一版了”“队列为空该补下一版（goal 模式）了”以及看门狗。不另建调度器。
- **tick prompt 改为条件分支**：若 `superteam_status.iteration.state` 是 active，则按 `iteration.next_action` 执行版本层动作；若 off，保持现有“只推进已有任务、不新建任务”的规则；若 paused 且 `notify` 非空，则只向用户发一次看门狗说明并 acknowledge 后结束；其余 paused 情况安静结束。tick 永远不能调用 `superteam_autonomy enable/configure/resume/disable` 或 `superteam_version create`（goal 模式下的 `propose_next` 除外，且只能是 `origin=pm` 且队列为空）。启用自主时必须刷新已存在的 tick prompt，确保旧 schedule 不会继续拿旧规则阻止新建版本（见 §8.4）。
- 发版报告由 PM 在 release 后发一条，不需要用户回复即可继续；普通 tick 不播报进度。

### 5.4 发版节奏

- **`on_ready`**：min_interval=0，门禁通过且审批满足就发版；发版后立即可以激活下一版（等 PM 同回合/下一 tick）。
- **`weekly_7d`**：min_interval=7 天。若 V0001 发版后 3 天 V0002 已完成门禁，则保持 `release_ready`，等第 7 天后的 tick 再 release；期间不新建版本任务（单 active）。用户想更快就用 `on_ready`。
- **`milestone_gate`**：min_interval=0，release_approval=human；门禁完成后必须用户批准。它不自动按日历发版；可选 `target_at` 仅展示，到点未完成不会凑数发版。
- 发版间隔以**项目历史最后一个 released_at** 为基准；取消的版本不占用发版间隔。

### 5.5 预算、看门狗与停止条件

| 机制 | 触发 | 效果 | 谁能解除 |
|---|---|---|---|
| 授权版本上限 `max_versions` | 自主 active 下激活版本数（`activated_at >= granted_at`）达到上限 | 不再自动启动下一版；当前版本仍可完成/发版；`budget_exhausted` | 用户明确 enable 新授权/续授权 |
| 每版计划项上限 | 创建/修改计划或激活时 | 拒绝 `VERSION_TOO_LARGE` | 用户改计划/调策略 |
| 任务预算 | 任务 `budget.max_steps/soft_minutes/max_output_chars`（现有） | 现有软收束/steer；不是硬杀 | PM 通过现有流程处理 |
| 看门狗：卡住 `stall_minutes` | state=active 且 active 版本；没有 active/delivering 的版本关联任务；`now - watchdog.last_progress_at >= stall_minutes`；不是等待状态 | Host 自动 `state=paused`，`pause_reason=stalled`，写 `notify_pending`；版本任务暂停领取 | 用户明确 `resume` |
| 看门狗：版本超时 `version_timeout_minutes` | state=active 且 active 版本；`now - watchdog.window_started_at >= version_timeout_minutes`；不是等待状态 | Host 自动 pause，`pause_reason=version_timeout`，写 `notify_pending` | 用户明确 `resume` |
| 用户暂停 | 用户说停/取消当前版本 | state=paused；版本任务不领取；活动任务继续；取消 planned 草稿不算 | 用户明确 resume |
| 审批/任务 needs_human | 门禁审批或任务 gate | 自动推进等待；不重复提问；不计入卡住/超时 | 用户回答后继续 |

- **不把 token 数当硬预算**：现有模型 metrics 是观测值，不是账单级保证；任务 budgets 也是软约束。真正硬性的刹车是：授权版本上限、版本项上限、单 active 版本、门禁/审批、用户 pause、取消。看门狗以墙钟时间兜底。
- **看门狗计时与触发**：`iteration/state.json → watchdog` 持久化 `version_id`、当前计时窗口起点 `window_started_at`、最近进展 `last_progress_at`、等待起点 `waiting_since`。Host 的现有 15 秒扫描（扩展为同时检查自主项目，可复用 `runRoleWakeScan` 的调度，不新增模型调用）更新进展时间并执行自动 pause；不依赖 tick 才生效。tick 只负责之后通知用户和执行版本层动作。等待状态定义为：版本关联任务有 `needs_human`、`release_approval.state = pending`、或版本在等发版窗口；进入等待时记 `waiting_since` 并冻结两个计时，退出等待时把 `window_started_at` 和 `last_progress_at` 重置为当前时间。`resume` 也会重置这两个时间，因此恢复后不会立刻再次被超时暂停。看门狗暂停时把 `watchdog` 清空，重新 resume 时建立新窗口。
- **tick 与自主的耦合**：自主 `state=active` 时，`superteam_tick pause/disable` 应拒绝（`AUTONOMY_TICK_REQUIRED`，提示先暂停/撤销自主）；`enable` 和 `status` 检查唯一 tick 是否仍 active，如果发现缺失/暂停，自动 `pause`（`pause_reason=tick_missing`）并写 `notify_pending`。否则会出现“自主还开着但永远不会醒”的静默失联。外部直接改 schedule 的情况，会在下一次 PM status/Host 扫描时被发现并暂停。
- 看门狗通知只发一次：`notify_pending` 在 tick 向用户发完说明后由 `superteam_autonomy(action="acknowledge")` 清空；`resume` 后也清空，避免重复刷屏。若用户在暂停期间再次触发看门狗通知，则覆盖为最新原因。
- 预算耗尽/看门狗暂停都不清空当前版本或已交付任务；用户在 resume 后可以继续。取消版本则终态化任务。

### 5.6 提交点、对账与崩溃恢复

当前存储没有跨文件事务；版本激活/门禁创建会同时写 `version.json` 和多个 `task.json`（任务目录与版本目录）。因此必须把**提交点**和**对账**写死，不能只靠“可重试”一句话：

**真源与责任**

- 任务文件是执行真源；版本项是否完成、门禁任务是否交付、发版前置条件，都从任务现场读取。
- `version.json` 保存计划、策略快照、生命周期状态与 revision；其中的 `status` 是 Host 维护的**生命周期记录**，不是“任务状态的替代品”。任何版本写操作/allowed claim 前都要以任务现场重算或校验。
- `events/*.jsonl` 仍然只作审计，不用于状态恢复；`next_action` 永远由 Host 现算。

**激活的提交点**

1. 版本保持 `planned`，完成全部校验（item 规格、岗位、依赖环、策略/预算、角色保护），校验失败不写任何文件。
2. 在 TeamStore 锁内创建缺失的 item 任务（唯一键 `version_id + version_item_id + version_gate=false`），已存在的复用。因为 `claim`/`roleClaim` 只允许版本为 `active`/`verifying` 的关联任务，**半激活的任务不可领取**。
3. 所有 item 任务都落盘后，最后写 `version.json`：`status=active`、`activated_at`、策略快照、`revision+1`。**这个版本文件写入是激活的提交点**。
4. 如果进程在第 2 步后崩溃：版本仍是 `planned`，重试 `activate` 复用已存在任务并补齐缺失；`planned` 版本被取消时同时清理它名下的残留任务（置 `cancelled`）。版本不会出现“已 active 但 item 任务没建全”的半成品状态；若因外部/历史数据出现，按对账处理。

**自动门禁与 release_ready 的提交点**

- item 最后一项 `deliver` 后：在锁内先把该任务置 delivered；对账发现所有 item 都 delivered 且没有门禁任务，则创建唯一门禁任务（`version_id + version_gate=true`，用唯一键去重），最后把版本置 `verifying`。若崩溃在任意两步之间，下一次对账会补建门禁/补写状态。门禁任务 claim 还额外要求“所有 item 已 delivered”。
- 门禁任务 `deliver` 后：对账发现门禁任务已 delivered，便把版本置 `release_ready`；`release` 自身仍会重新校验所有 item 与门禁任务的真实状态，不信任单个缓存状态。
- 门禁创建失败（例如岗位在激活后被异常移除、配置被外部破坏）不得让 `superteam_deliver` 变成半成功失控：保留已完成的任务交付，Host 自动 `state=paused`、`pause_reason=repair_required`、写 `notify_pending`，版本保持 active/verifying 并返回 `gate_build_error`；PM 向用户请求修复。

**对账入口（reconcile）**

- 入口：`superteam_status`（主 PM，锁内）、`superteam_version` 的所有写操作、`superteam_claim`/`roleClaim`、`deliver`、以及 Host 的 15 秒自主扫描。对账可以创建缺失的 item 任务/门禁任务、修正版本 `status`、写事件，但不动已交付任务，不改变计划项。
- 对账规则：`planned` 不自动激活；`active` → 补齐缺失 item 任务；item 全部 delivered 且无门禁 → 建门禁并置 `verifying`；门禁已 delivered → 置 `release_ready`；`released` 必须已有有效 release 记录且所有 item/门禁 delivered，否则进入 `repair_required`。任何无法解释的版本/任务组合都自动 pause + `repair_required`，不静默空转。
- 对账可重入、幂等；版本 revision 只在版本文件内容变化时递增。普通 status 读取对非主 PM 会话不写文件；对账写入只发生在主 PM 或 Host 扫描。
- `claim`/`roleClaim`/`status.ready`/`roleWakeScan` 统一校验：版本关联任务仅在其版本为 active/verifying、且（如为门禁任务）所有 item 已 delivered、且 state 不是 paused 时可领取。这个校验在版本文件处于 `planned` 但存在残留任务时同样拒绝。

**并发与限制**

- 仍沿用单进程 TeamStore promise 锁和原子文件写；不引入跨进程事务或 SQLite。
- 无跨文件回滚：靠“只创建幂等任务 + 最后提交版本状态 + 对账补洞”保证不丢不重；所有新写入不得绕过 TeamStore 锁。
- 需要专项崩溃注入测试：任务写一半、版本写失败、门禁建到一半、门禁交付后状态未落盘、claim 遇到半激活任务、watchdog 与对账同时触发。

---

## 6. 版本级发版门禁

### 6.1 门禁任务

- 最后一个 item 任务 `delivered` 时，Host 自动创建（只创建一次）：
  - `title`: `发版验收 · <label 或 id> <title>`
  - `objective`: 根据版本目标与 `release_criteria` 组装的版本级验收目标
  - `acceptance`: `release_criteria`（版本级验收标准）
  - `steps`: 激活时冻结的 `policy.gate_steps`
  - `priority: high`，默认单 active 下等现有队列派到
  - `version_id` / `version_gate: true`
  - `write_scopes`: 不写（默认锁整个项目；门禁任务可让首个实现角色修复/准备发布，所以它需要写权限）。这些任务在所有 item 已交付后才创建，主工作区此时应已集成干净。
- 门禁任务是一等普通任务：PM 照常 claim/dispatch，测试/审计照常独立给出证据，完成用 `superteam_complete`，交付用 `superteam_deliver`。
- 门禁任务的第一个步骤应包含一个可修复/准备发布的实现岗位（默认 `developer`），后面接独立验收岗（`review_roles`，默认 tester/auditor）；这样验收不通过时 `changes` 能正常退回 developer，而不是让 tester 自己循环。**这是 `gate_steps` 默认顺序的原因**；`auto` 审批策略下 Host 强制检查“首步不是 `review_roles` + 后续至少一个 `review_roles`”（§4.2）；`human` 审批策略允许用户选择仅验收岗的步骤，但门禁失败后的返工需用户决定。
- 门禁任务不创建新的“版本项”；它不计入版本 item 进度，但计入版本发版条件。

### 6.2 门禁不通过怎么办

- 门禁任务内部走向和普通任务一致：review 岗用 `outcome="changes"` 打回前一个步骤（通常是 developer），developer 修复后重新走 tester/auditor；`retry` 重试当前步骤；`blocked` 转 needs_human。
- 门禁任务走完所有步骤并被 PM 交付即视为通过。PM 必须如实对待失败证据，不得把失败写成通过（现有 persona 已有约束；persona 追加版本门禁条款）。
- 门禁任务消耗重试预算，`maxFailures` 达到后进入 needs_human，不会无限循环。
- 版本一旦进入 `release_ready`，不接受范围变更；若用户要改范围，用 cancel（会 pause）后新建版本。已发版版本不可重开。

### 6.3 人工发版审批

- 策略 `release.approval = human` 时，`next_action` 在门禁交付后先给出 `request_approval`：PM 调一次 `release`，Host 把 `release_approval.state` 从 `not_requested` 设为 `pending`、写 `asked_at`，返回 `approval_required`（不写 release.md）；之后 next_action 才是 `wait_approval`。这样 `milestone_gate` 不会卡在“未请求审批、也没有入口请求”的死角。
- PM 在唯一一次用户提问里说清：版本目标、验收证据、剩余风险、将标记为已发版。用户明确同意后，PM 调用 `approve_release` 记录 `approved_at`；再调 `release`。**PM 不能替用户决定**；tick 遇到 `wait_approval` 不重复问。`approve_release` 可以在 `paused` 时按用户明确要求记录，但不会自动恢复自主。
- 策略 `auto` 也不授权 push/deploy/付费/删除。插件“已发版”只说明版本验收通过并留下记录；外部动作按现有安全边界执行。

### 6.4 自动物化任务时的校验

`activate` 在写入任何任务前必须一次完成全部校验：

- 版本为 planned、revision 匹配、没有其他 active、自主状态不是 paused；
- 每个 item：必填字段齐全（title/objective/acceptance）、岗位存在且可执行、steps 合法（缺省 config.settings.defaultSteps）、`depends_on_items` 引用的 item 存在且无环、write_scopes/budget/model_overrides/memory_filter 符合现有任务校验、item 数量 ≤ 策略上限；
- `gate_steps` 与 `review_roles` 在激活时再次按当前岗位校验（角色可能被配置改过）；`auto` 的独立验收规则见 §4.2；删岗位的防护见 §8.2；
- 预算检查（若 autonomy state=active）。
- 全部校验通过后（按 §5.6 顺序）：先在版本仍为 `planned` 时为每个 item 生成任务（`version_id`, `version_item_id`，title/objective/acceptance 来自 item，task steps/priority/write_scopes/等来自 item 的覆盖或默认值），把 `depends_on_items` 换算为任务 ID 依赖；全部任务落盘后再写回版本 `active`、冻结策略快照、初始化 `release_approval`（auto → `not_required`，human → `not_requested`）、版本 revision+1，并写事件。版本文件写入是提交点。
- 不允许通过普通 `superteam_task_create` 给版本增补任务（避免绕过冻结）；普通任务创建保持不变。
- 激活不是跨文件事务，但要求**幂等**：若版本仍为 planned 而部分任务已落盘（崩溃/写失败），重试 activate 必须复用这些已带 `version_id/version_item_id` 的任务而不是重复创建；全部存在且版本写入成功后才算 active。半成品任务因 claim 守卫不可领取。完整恢复协议见 §5.6。

---

## 7. 工具接口与权限

### 7.1 新工具：`superteam_autonomy`

只在 PM 预设可用；写操作要求主 PM 会话。PM 会话内调用。工具描述必须写明：**enable/configure/resume/disable 只在用户明确要求时调用；不得从 tick 调用；pause 可由 PM 在安全/阻塞时调用；acknowledge 只用于确认看门狗通知已发出，不改变 state。**

| action | 参数 | 作用 |
|---|---|---|
| `status` | — | 返回策略、state、mode、预算计数、暂停原因、待通知 |
| `enable` | `mode`（必填：`queue_only`/`goal_autonomous`）、`max_versions?`、`preset?`、`overrides?`、`every_minutes?` | 用户明确授权后启用/续授权。`overrides` 可覆盖 policy 字段；确保唯一 tick schedule 存在并刷新 prompt；返回生效的解析后策略（含自动降级说明） |
| `configure` | `preset?`、`overrides?`、`every_minutes?` | 改未来版本使用的策略；只影响之后创建/激活的版本；不得自动扩权（人类审批/自主模式在 enable/续授权里定） |
| `pause` | — | 暂停自主（用户或 PM 为安全均可）；版本关联 pending 任务停止可领取 |
| `resume` | — | 仅用户明确要求后恢复 |
| `disable` | — | 仅用户明确要求后撤销授权；已有版本任务恢复普通可领取；停止自动续版/规划 |
| `acknowledge` | — | 发完一次看门狗通知后清空 `notify_pending`；不改变 state，不恢复自主 |

- `mode` 默认不填时应拒绝或要求显式指定；不能默认 goal。推荐 `enable` 时 `mode` 必填。
- `enable`/`configure` 如果 schedule 服务不可用应失败，不能 enable 一个不会醒来的后台自主。
- `every_minutes` 复用现有 tick 默认/范围（1..10080）；没有 tick 时用户授权 create，默认建议 30 分钟；已有 tick 保留原间隔除非显式给出。
- `superteam_tick` 接口不变；启用自主时由 tool 封装调用 `manageTick ensure` 以保证唯一和 prompt 刷新（设计上要求，不是让 PM 自己再创建一条）。
- tick 中允许的 `superteam_autonomy` 动作只有 `acknowledge`；`pause` 由 Host 看门狗负责，其余授权/策略动作禁止从 tick 调用。

### 7.2 新工具：`superteam_version`

只在 PM 预设可用；写操作要求主 PM；角色/直聊会话无此工具。

| action | 参数 | 作用 |
|---|---|---|
| `list` | — | 返回版本队列（id、label、title、status、派生进度、是否 active、next_action） |
| `get` | `version_id` | 返回完整版本、item 派生任务状态、门禁任务、发版记录路径、next_action |
| `create` | `title`、`objective`、`release_criteria`、`items`（数组）、`label?`、`target_at?`、`origin?` | 创建 planned 版本。`origin="pm"` 仅当 autonomy active + goal + 无 active + 无 planned；`origin="user"` 需用户明确要求。items 数量 ≤ 策略上限 |
| `update_plan` | `version_id`、`expected_revision`、可改字段/items | 仅 planned 可改；校验同 create/activate 前置 |
| `activate` | `version_id`、`expected_revision` | 手动或由 PM/tick 自动激活；冻结策略、物化任务；授权计数由版本时间戳派生；见 §6.4 |
| `release` | `version_id`、`expected_revision`、`report`（必填 markdown） | 仅 release_ready；校验所有任务/门禁、窗口、审批、预算状态；写 release.md；返回 released 或所需审批/窗口。`paused` 时只接受用户明确要求的手动调用 |
| `approve_release` | `version_id`、`expected_revision` | 仅用户明确同意后调用；记录批准；仍需 `release` |
| `cancel` | `version_id`、`expected_revision`、`reason` | 取消未发版版本；按 §5.1 处理任务；取消当前执行中的版本才自动 pause 自主 |

- 工具描述要写清楚：`create` 的 `origin="pm"` 限制、tick 只在 goal/propose_next 时自动创建；用户普通对话里不能凭空新建版本。
- 返回中带 `version_id`、新 `revision`、派生进度、受影响任务 ID、`next_action`、需用户决定的问题（如审批），让 PM 无需再读一堆文件。

### 7.3 `superteam_status` 增量

在现有返回对象中增加紧凑字段（示例）：

```jsonc
"iteration": {
  "state": "active",                     // off | active | paused
  "mode": "queue_only",
  "preset": "weekly_7d",
  "policy": {
    "min_interval_days": 7,
    "release_approval": "auto",
    "gate_steps": ["developer", "tester", "auditor"],
    "review_roles": ["tester", "auditor"]
  },
  "grant": { "max_versions": 3, "versions_started": 1, "remaining": 2 },
  "active": {
    "id": "V0001",
    "label": "v0.5",
    "title": "自主迭代闭环",
    "status": "active",
    "revision": 3,                     // 版本 CAS 所需；tick 可直接执行 next_action，无需再 get 一次
    "items_total": 4,
    "items_delivered": 1,
    "items_cancelled": 0,
    "gate_task_id": null,
    "release_approval": { "state": "not_required" },
    "release_window_open_at": null,     // 若因最早发版时间未到而等待，给具体时间
    "next_action": "drive_tasks"
  },
  "queue": [
    { "id": "V0002", "label": "v0.6", "title": "迭代策略模板", "status": "planned" }
  ],
  "last_release": { "id": "V0000", "released_at": "..." },
  "next_release_earliest": "2027-01-07T00:00:00.000Z", // 若有 active/release_ready；可空
  "pause_reason": null,
  "notify": null,                        // 对应 iteration/state.json 的 notify_pending；仅看门狗通知时非空
  "next_action": "drive_tasks"
}
```

- 不把完整版本项塞进 status（详细走 `superteam_version get`），避免每次 tick 上下文膨胀；但必须带上当前版本 `revision`、`release_approval` 状态和 `release_window_open_at`，保证 tick 直接按 next_action 执行时不用再 get。
- `next_action` 规则见 §5.2；普通 `ready/active` 队列保持不变，PM 先按现有流程处理。
- `summary` 增加 `cancelled` 计数；现有 `pending/active/ready_delivery/needs_human/delivered` 不变。

### 7.4 错误码（沿用现有 `TeamError` 风格）

`ITERATION_NOT_ENABLED`、`ITERATION_PAUSED`、`ITERATION_ALREADY_ACTIVE`、`ITERATION_STATE_INVALID`、`AUTONOMY_BUDGET_EXHAUSTED`、`AUTONOMY_TICK_REQUIRED`、`VERSION_NOT_FOUND`、`VERSION_STALE_REVISION`、`VERSION_ACTIVE_EXISTS`、`VERSION_LOCKED`、`VERSION_NOT_PLANNED`、`VERSION_NOT_ACTIVE`、`VERSION_EMPTY`、`VERSION_TOO_LARGE`、`VERSION_ITEM_INVALID`、`VERSION_DEPENDENCY_INVALID`、`VERSION_CANCELLED`、`VERSION_TASK_LOCKED`、`VERSION_TASK_ACTIVE`、`CROSS_SCOPE_DEPENDENCY`、`VERSION_GATE_MISSING`、`RELEASE_GATE_REQUIRED`、`RELEASE_APPROVAL_REQUIRED`、`RELEASE_APPROVAL_PENDING`、`RELEASE_WINDOW_CLOSED`、`INDEPENDENT_REVIEW_REQUIRED`、`AUTONOMY_PM_ONLY`、`AUTONOMY_SCOPE_LOCKED` 等。

### 7.5 权限边界

- 新工具只在 PM 预设注册；执行岗 worker、岗位直聊席位没有。
- 所有写操作要求 `office.is_primary_pm`；非主 PM 会话只能读（沿用现有约定）。
- 会话内配置面板：只在主 PM 会话提供自主状态/暂停/恢复操作；其他会话、全局页只读。第一阶段 UI 即使不做完整版本编辑，也不得提供绕过工具的写入口。
- 用户明确授权是 persona + 工具描述约束（无法从语言上做零信任校验，和现有 tick 一样）；但 Host 能强制：非主 PM 拒绝、暂停时拒绝激活和版本 pending 任务领取、预算上限、版本状态机、门禁任务必须交付、人工审批状态必须记录、取消只能按规则做。`paused` 下的手动 `release` 是明确的例外：Host 无法分辨“tick 自动调用”还是“用户对话中的手动调用”，因此依赖 tick next_action 与 persona 禁止 tick release；如果一定要硬冻结而不是仅暂停自主，应该取消版本。这条限制写进测试和工具说明，不假装 Host 能验证用户意图。
- 不新增任何操作外部系统（push/deploy/付费/删除）的能力。

---

## 8. 实现落点

### 8.1 新模块 `src/iteration.mjs`（建议）

纯函数：内置预设、policy 归一化/校验、按团队解析预设、版本 revision/版本状态派生、`next_action` 计算、item 到 task 参数转换、审批/窗口/看门狗判定。避免把策略判断散落在 TeamStore 和 prompt 里；但所有写操作仍由 TeamStore 加锁执行。

### 8.2 `TeamStore`

- 新增存储路径与 `_initUnsafe` 读取/校验：`iteration/state.json`、`versions/Vxxxx/version.json`、`release.md`；保持单进程 `TeamStore` 的 promise 队列串行化。
- **版本对账（reconcile）**：在 TeamStore 内实现可重入的版本对账，并由 `status`（主 PM）、版本写操作、`claim`/`roleClaim`/`deliver` 和 Host 扫描调用；按 §5.6 补建缺失 item/门禁任务、生成 `verifying`/`release_ready`、处理半激活残留。`version.json.status` 只是生命周期记录，所有关键动作都要重新读任务现场校验。
- 新增方法（概念名）：`autonomyStatus/Enable/Configure/Pause/Resume/Disable/Acknowledge`、`versionCreate/Update/Activate/Gate build/Release/Approve/Cancel/Get/List`；在 `_lock` 内做校验与写入。
- `taskCreate` 内部抽出一个可复用的“按计划 item 建任务”路径，供 `versionActivate` 调用；普通 `taskCreate` 保持原签名/行为。
- `claim` / `roleClaim` / `roleWorkStatus` / `roleWakeScan`：对 `version_id != null` 且 `iteration.state === 'paused'` 的任务拒绝领取/不唤醒岗位席位；`status.ready[].can_claim` 同步置 false。普通任务不受影响。版本关联任务还要求所属版本状态为 active/verifying，门禁任务另要求所有 item 已 delivered（§4.5、§5.6）。
- `deliver`：
  - 版本关联 item 任务交付后：调用对账；若所有 item 已 delivered，补建门禁任务并置 verifying（若已建则复用）；返回 `iteration` 摘要。崩溃/写失败由下次对账补洞。
  - 门禁任务交付后：调用对账置 `release_ready`；返回 `iteration` 摘要（PM 可立即 release）。
  - 版本关联任务默认不要求用户单独回执；工具结果/提示词给 `silent` 提示。
- `complete` / worker_control / resume 等现有路径对普通任务不改变；任务 needs_human 时版本保持 active/verifying。**对 `cancelled` 任务**，这些状态变更入口全部拒绝，只允许只读查询（§4.5）。
- 依赖校验：`taskCreate`/`taskUpdate` 禁止普通任务与版本关联任务互相 `depends_on`；版本项依赖只经 `depends_on_items` 在同版本内建立。`_dependenciesSatisfied` 只认 `delivered`：工单以 `duplicate`/`wontfix`/`obsolete`/`cancelled` 关闭后的 `cancelled` 状态不会自动放行依赖任务；如需解除阻塞，必须显式调整依赖或让前置任务真正交付。
- `configureRole`/`applyTeamTemplate` 保护：被 active 版本 `policy.gate_steps` 或 `policy.review_roles` 引用的岗位不能删除、改为不可执行、或被模板改成不可执行；被计划项 steps 引用的岗位在版本 planned 时至少提示/阻止。现有任务引用保护照旧，但判断“未完成”时排除 `cancelled`。
- 任务 schema **保持 3**：`validateTask` 接受三个可选新字段并规范化缺省值（`version_id:null`、`version_item_id:null`、`version_gate:false`）；旧任务无需迁移；`taskForStorage` 写回时保留/补缺省。
- 版本 task 更新锁：`taskUpdate` 对 `version_id != null` 的任务返回 `VERSION_TASK_LOCKED`。
- 取消版本：按 §5.1 处理 active/delivering 任务后批量置 `cancelled`，写事件；同步看板/汇总，并检查所有“未完成”判断与角色保护是否排除 `cancelled`。
- 所有写操作要求 primary PM；读工具可遵循现有 status 权限。

### 8.3 `preset.js`

- 注册 `superteam_autonomy`、`superteam_version` 工具；工具描述按 §7 写清楚授权边界。
- `superteam_status` 通过 `store.status` 自动带 `iteration`；无需新工具读取。
- `superteam_tick` 工具不变；autonomy enable 的 tool 包装负责确保 tick schedule/store 更新 prompt（需要拿到 scheduleCtx；可在 preset 层协调 manageTick）。
- `superteam_deliver` 的返回 hint 对版本关联任务变化：提示继续版本流程，不要单独给用户发最终交付消息；对普通任务保持原 hint。
- 所有写工具继续 `_requirePrimaryUnsafe`；直聊/worker 不注册这些工具。

### 8.4 `src/tick.mjs`

- 保留“不能在 tick 里自建/改 schedule”“不是新用户派活”“不输出 NO_WORK 之类的空播报”等规则；**改写**原来的“没有 ready/active 就安静结束，不新建任务/版本”绝对禁令为条件分支，不能只在后面追加例外。
- `tickPrompt` 结构：先调 `superteam_status`；若 `iteration.state === active`，先跑现有任务闭环，再按 `iteration.next_action` 执行版本层动作（允许：`activate_next` 调版本激活、`request_approval` 调一次 release、`release` 仅当 next_action 明示且审批/窗口满足、`propose_next` 在 goal 模式创建无队列 `origin=pm` 版本、`acknowledge` 已发通知）；若 off，按旧规则“只推进已有任务，不新建版本/普通任务”；若 paused 且 `notify` 非空，向用户发一次看门狗说明并调 `acknowledge` 后结束；其余 paused 安静结束。原有 needs_human、真实决定/阻塞/最终交付原则保留。
- 当 `enable` 自主时，更新已存在的唯一 tick schedule 的 prompt（`manageTick ensure`）以应用新文案；否则旧 schedule 的 prompt 会一直禁止新建版本。
- `manageTick` 的 `pause`/`disable` 在项目 `iteration.state=active` 时拒绝并提示先暂停/撤销自主；`enable` 与 `status` 校验 tick 可用性，缺失/暂停则自动 pause（`tick_missing`）。
- 注意：tick 中仍不得调用 `superteam_tick`/`schedule_*`，不得调用普通 `superteam_task_create`，不得调用 `approve_release`（用户才能同意），不得调用 `superteam_autonomy` 的授权/策略动作（`enable/configure/disable/resume/pause`）；只允许看门狗通知后的 `acknowledge`、next_action 允许的版本激活/发版，以及 goal 模式 `propose_next` 时创建无队列、`origin=pm` 的版本。`release` 在 paused 时即使 next_action 不是它，也不可自动调用。

### 8.5 `cordis.patch.yml`（PM persona）

**不能只在后面追加一节**：现在 persona 和 tick prompt 里有几处绝对禁令会与自主迭代直接冲突，必须逐句改写，并写明新规则优先。必须处理的旧句：

1. **接活与任务队列**（“不要为没有用户指派的工作凭空创建任务”）：改为“除用户已授权的版本计划（Host 在激活时自动物化任务/自动建门禁）和 goal 模式下一版规划外，不为没有用户指派的工作创建普通任务；普通任务仍按现有规则”。不要把“版本激活/续版”说成 PM 凭空造任务。
2. **推进闭环**（“没有 ready/active 就安静结束；不要新建范围外任务”）：增加条件——当 `iteration.state=active` 且任务闭环没有可跑步骤时，按 `iteration.next_action` 处理激活下一版、请求审批/发版、goal 模式补下一版；`off` 仍保持安静结束。
3. **长期值班**（“没有 ready/active 就安静结束；不新建任务、不改日程”）：改写为条件分支；tick 只在 active 授权内执行 next_action 版本动作，并保留“不调用 tick/schedule 工具、不自建日程”的禁令。paused 时最多发一次看门狗通知并 acknowledge。
4. **交付**（“把同一报告发给用户作为最终答复”）：普通任务照旧；版本关联的 item/门禁任务交付只落账、不单独给用户发最终交付；版本 `release` 后由 PM 发一条版本发版报告，作为该版本的最终交付。
5. **“只有三种消息”**：最终交付包括版本发版报告；真实阻塞包括看门狗自动暂停后的那一次说明；新增这两类不算违背“不播报进度”。`needs_human` 只问一次、tick 不重复问的规则保留。
6. **安全边界**（“未经用户明确批准不得发布”）：明确插件内的“已发版（released）”只是版本验收通过、写发版记录和通知，不等于 push/deploy/对外发布；未经用户明确批准不得 push、部署、重新发布到外部、重启生产、删生产数据、花钱或改凭据。`auto` 发版不越过这条线。
7. **新工具约束的旧边界**：`superteam_autonomy enable/configure/resume/disable`、`superteam_version create/update_plan` 只有用户明确要求才可调用；tick 只能使用已授权范围内的 `activate`、next_action 允许的 `release`/`request_approval`、goal 模式 `propose_next`、以及通知后的 `acknowledge`；`approve_release` 必须基于用户明确同意，tick 不得调用。`paused` 下用户对话中的手动 release/approve/cancel 是例外，不恢复自主。

建议新增章节（示意，位于原有规则之后并声明冲突时以本节为准）：

> **版本计划与自主迭代**
> - 版本计划是任务账本上层的交付单位；版本激活后 item 自动变成任务，执行/测试/审计/重试照旧；版本关联任务不可用 `superteam_task_update` 改范围。
> - `state=off` 按旧规则；`state=active` 按 `iteration.next_action` 处理版本层；`state=paused` 且 `notify_pending` 时只发一次看门狗说明并 acknowledge，不恢复自主。任何时候 tick 不调用授权/策略工具、普通任务创建、`approve_release`、`superteam_tick` 或 schedule 工具。
> - 版本内普通任务交付只落账，不单独向用户发最终交付；版本发版时发一条版本报告；需要决定/真实阻塞照旧只问一次。
> - 未被授权允许的变更（改目标、角色权限、预算、审批方式、对外部署/付费）一律回到用户；`auto` 发版不等于允许部署。
> - 用户说“暂停/取消/继续自动推进”时对应调用 `superteam_autonomy`，不要口头答应不落状态。

保持原有安全边界不变：未经用户明确批准不得 push/部署/发布/删生产数据/花钱/改凭据。

### 8.6 `index.js` / `client.js` / UI

- `panelSnapshot`（及其 RPC）增加 `iteration` 摘要：state/mode、当前版本进度、门禁、下一版、预算剩余、暂停原因、最近发版；不返回大体量 item 明细（详情走超级团队弹窗/新区域）。
- `index.js` 的 15 秒扫描扩展一个只读的自主健康检查（与 `runRoleWakeScan` 同调度、不调用模型）：更新 `iteration/state.json → watchdog` 的进展/等待状态；执行看门狗自动 pause；发现 state=active 但 tick 缺失/暂停时自动 pause（`tick_missing`）并写 `notify_pending`。这保证“tick 没醒”时看门狗仍能刹车；通知仍由 PM tick/对话发出。
- RPC 的暂停/恢复/取消操作沿用主 PM 校验；界面写操作只做状态命令，不直接改文件。
- 第一阶段 UI 最小可用：
  - 会话面板新增「版本」分区：当前版本（id/label/title、进度 x/y、门禁状态、待发版/窗口/审批）、队列、最近发版；自主状态徽标；主 PM 会话内提供暂停/恢复按钮（RPC 需要主 PM 校验，参数带确认）。
  - 全局「超级团队」页项目卡/详情增加当前版本与自主状态只读一行。
  - 版本创建/编辑、策略配置、取消等高级操作先通过 PM 对话（工具）完成；面板不提供绕过规则的直接文件写入。
- 第二阶段再加完整版本管理与模板编辑 UI。

### 8.7 迁移与兼容

- 2026-12-31 鱼鱼明确：**兼容性不再作为本次实现的约束**；旧项目/`mygame` 的账本迁移后续单独做。下面保留的兼容说明只用于降低现有仓库回归成本；实现保持了 task schema 3 是因为当前不需要升，不是兼容承诺。
- 旧项目加载：无 `iteration/state.json`、无 `versions/` → `state=off`、默认策略（未启用），旧行为完全不变。
- 任务 schema **保持 3**：三个新字段都是可选的，旧任务读取时缺省为 `version_id:null, version_item_id:null, version_gate:false`，不需要新的任务迁移，也不会触发旧项目 `TASK_INVALID`；实现只需在读取规范化和写回时带上缺省。
- 现有 tick schedule：升级后不会自动带新 prompt；启用自主的 `enable` 调用会刷新；未启用自主的项目不需要旧 schedule 改变（旧 prompt 仍然正确）。“启用自主”必须失败关闭如果 schedule 服务不可用。
- PM 会话迁移/重置（`adoptSession`、“重置上下文”等）：版本、策略、自主授权都以项目账本为准，必须原样保留；tick 目标按现有逻辑迁到新 PM 会话，新会话读取同一份 `iteration.state/versions`，不能重新置为 off 或重置预算计数。升级后 preset persona 的生效仍按现有插件更新流程处理（重启/新会话）；项目内的版本与授权状态不受影响。
- 现有测试更新：`test/tick.test.mjs` 的 prompt 断言按新规则更新（保留“不得自建 schedule”等不冲突的断言，替换绝对禁止版本动作的旧句，新增自主/暂停/上述通知分支断言）；新增独立 `test/iteration.test.mjs`；所有现有测试仍要绿。增加 prompt 冲突回归测试，防止 persona 仍要求“所有交付都发给用户”“值班不得新建任务”等与新分支矛盾。
- 失败恢复：activation、自动门禁和 release_ready 的写入不是跨文件事务；按 §5.6 的提交点/对账协议实现，并做崩溃注入测试；恢复规则只以 §5.6 为准。

---

## 9. 测试计划与验收标准

### 9.1 必测矩阵

| 主题 | 用例 | 预期 |
|---|---|---|
| 兼容 | 旧项目无 iteration 数据；旧 tick 规则 | 状态/行为完全不变；无自动版本动作 |
| 策略 | 三套内置预设解析；岗位缺失；自定义 `review_roles`；自动审批无独立验收岗；改 `serialRoles` 不影响验收判定 | 解析/降级/拒绝符合 §4.2 |
| 授权 | 非主 PM enable/configure/pause/resume/cancel；pause 时 claim/roleClaim；off/active/paused × action 矩阵；用户明确要求下 paused 手动 release | 拒绝/允许符合 §4.3.1；状态符合矩阵 |
| 授权 | 无 schedule 服务时 enable | 失败，不出现半启用状态；不伪造后台能力 |
| 版本 | create/update/activate；revision 过期 | compare-and-set 拒绝；计划锁定后不可改 |
| 物化 | activate 为每个 item 建一个任务；depends_on_items → 任务依赖 | 任务数、字段、依赖正确；重试 activate 不重复建任务 |
| 任务 | 版本任务交付/失败重试/needs_human/resume；普通任务并走 | 行为同现有；看板/汇总正确；普通任务不受影响 |
| 门禁 | 最后一个 item delivered 自动建门禁任务；`gate_steps`/`review_roles` 岗位被删/禁用/模板改保护 | 只建一次；门禁步骤/目标正确；删/禁用岗位被拒 |
| 门禁失败 | 门禁 tester 返回 changes → developer 修复 → 再验收；失败预算到限 | 任务内部返工；needs_human；版本保持 verifying |
| 发版 | gate delivered → release_ready；`milestone_gate`：request_approval→pending→用户批准→release；自动审批；release 写 release.md；窗口 | 成功发版；早于窗口/未审批时不写 release、不重复询问；链路上不卡死 |
| 节奏 | weekly_7d 连续两版；on_ready 立即；取消版本不占间隔 | 最早发版时间计算正确 |
| 续版 | queue_only 发版后自动 activate 下一版；空队列安静 | 不创建新版本；下一版自动物化任务 |
| goal 模式 | 空队列 propose_next；创建 origin=pm 版本；非 goal 模式拒绝 | 只在 active+goal+无队列时允许；不改变 project.goal |
| 预算 | max_versions 用满；重置授权；当前版本仍可发版 | 不自动启动新版本；续授权需显式 enable |
| 取消 | active 工作任务先 stop；delivering 取消使 token 失效；批量 cancelled 任务；对 cancelled 的 escalate/resume/complete/deliver/task_update；普通任务跨类型依赖拒绝；角色保护排除 cancelled | 取消后不能复活；依赖不挂死；版本/任务终态正确；自动 pause 只对当前版本 |
| 看门狗 | Host 15s 扫描触发；无活动任务卡住；版本超时；等待用户/发版窗口不计时；resume 后重置窗口；通知只一次且 acknowledge；tick 被暂停/缺失自动 pause | 自动 pause/pending notice 正确；不会恢复即再停或重复播报；tick_missing 有记录 |
| tick | 自主 active next_action / off / paused+notify 分支；旧 prompt 绝对禁令冲突回归 | 只执行允许动作；从不自建 schedule；不新建普通任务；不重复问；发送版本发版报告 |
| 消息 | 版本内任务交付不单独要求用户回执；发版报告；needs_human | 用户只收到版本报告/决定/阻塞 |
| 任务 schema | schema 保持 3；旧任务缺省字段读取；`task_update` 锁定；写回可选字段 | 不是 v4、无需迁移；旧项目通过；普通任务仍可 update |
| 崩溃恢复 | 任务写一半、版本写失败、门禁建到一半、门禁交付后状态未落盘、半激活任务 claim | 按 §5.6 提交点/对账；无半成品可领取；不会永久卡住发版 |
| UI | 面板只读/主 PM 控制；全局页只读；取消/暂停刷新 | 无绕过写入；状态刷新正确 |

### 9.2 验收标准（功能层面）

1. 用户设置一组 planned 版本并启用 `queue_only` 后，**不再需要逐个版本下令**：团队完成 V0001 门禁并发版，随后自动激活 V0002 并物化任务，直到队列走完或遇到需要用户决定/预算/暂停。
2. 任何版本在门禁任务未交付、审批未满足、发射窗口未到时都不能被标记 released；激活失败/取消/暂停均有明确状态和用户可见原因。
3. 版本内任务仍只通过现有任务工具流转；版本不维护第二份任务进度；前序既有测试全部通过。
4. 用户可以一句“暂停自主推进”停止领取版本任务，活动任务继续；取消版本后其未交付任务进入 cancelled 且不再被领取；只有用户明确 resume 才恢复。
5. goal 模式仅在用户明确选择后才生效；在没有授权或 queue_only 下，tick 不会自己新建版本；不改变项目目标、权限、预算或外部发布边界。

---

## 10. 分期落地

### 第一阶段（MVP，也推荐先交付的）

- 内置 3 套预设 + 项目级 `config.iteration` 覆盖与 Host 校验；
- `iteration/state.json`、`versions/`、任务可选关联字段（schema 保持 3）、状态派生与对账；
- `superteam_autonomy`、`superteam_version`、status 增量；
- `queue_only` 完整闭环：版本激活自动物化任务 → 现有执行链 → 自动门禁任务 → release_ready → release → 自动 activate 下一版；
- `on_ready` / `weekly_7d` / `milestone_gate`（含人工审批）；
- pause/resume/disable、取消版本与任务 `cancelled`、预算上限、看门狗；
- tick prompt 条件分支 + persona 更新 + enable 刷新 schedule prompt；
- 最小 UI（状态/版本进度/暂停恢复）与测试。
- 推荐默认：`weekly_7d` 或 `on_ready` + `queue_only`，发版审批 `auto` 只针对插件状态；对外发布动作继续人工。

### 第二阶段

- `goal_autonomous`：队列空/无 active 时 PM 在授权范围内生成下一版 `origin=pm` 并激活；可带目标对齐说明/风险提问；
- 更完整的「版本」面板：查看 item/task/门禁证据、队列、发版历史、策略摘要；主 PM 会话内配置预设与预算；
- 可选：团队模板附带默认迭代预设（仅作新建项目默认，不自动覆盖已有项目）；
- 可选：跨项目自定义迭代模板库。

### 第三阶段

- 观测指标（版本周期、门禁通过率、重做率、每版用户干预次数、卡住次数）；
- 更细的预算/配额（若 DSH 提供可靠的跨会话用量来源）；
- 预留但不默认开放的扩展点。

---

## 11. 已定决策与暂缓

**已定：**

- 功能属于超级团队插件，不是独立插件；复用 PM、任务账本、值班、岗位执行。
- 版本项与任务 1:1；最终交付单位是版本，不是版本内每个任务。
- 版本激活时 Host 自动物化任务；最后 item 交付时 Host 自动建门禁；发版后按授权自动激活下一版。
- 暂停会阻断版本关联任务的领取；活动任务继续。
- 用户若只要“别每轮下令”，`queue_only` + 预先排好的版本队列已经满足；`goal_autonomous` 是更强的自选档位，不默认。
- 目标、权限、预算、审批和外部发布不可被 agent 自行放宽；策略快照防止长版本中途改规则。

**暂缓/不做：**

- 任意节点式流程编辑/任意表单字段（会变成 BPM）；
- 多 active 版本并行；
- 发版后自动 push/deploy；
- 发版后重开旧版本；
- 把 token 数当硬账单限额；
- 自动删除历史版本/任务（保留审计）；
- 自定义迭代模板库（第二阶段再说）。

---

## 附录 A：一个用户对话示例（目标体验）

```text
用户：按这个版本计划长期自主推进：V0.5 做自主迭代核心（4 项），
V0.6 做模板和面板（3 项）。每周最多发一版，发版门禁用开发→测试→审计，
最多自动跑 3 个版本；有必须我决定的事再问我。

PM：已启用自主推进（queue_only），策略 weekly_7d，自动发版只到插件内
“已发版”状态；V0001 已激活，已生成 4 个任务，V0002 已排队。
如需暂停直接说“暂停自主推进”。

... 团队自动执行 ...

PM（版本发版报告）：V0001「自主迭代闭环」已发版。
交付：……
验收：门禁任务 T0009 通过，证据路径 ……
风险：……
下一版：V0002「迭代策略模板」已激活并生成任务；继续推进。

用户：暂停自主推进。
PM：已暂停；版本关联的待领任务已冻结，活动任务会继续跑完。
```

## 附录 B：测试里建议固定的命名约定

- 新增的持久化字段（`iteration/state.json`、`version.json` 的新字段、`config.iteration` 子树、任务的三个新字段）、工具参数/返回和错误码统一使用 snake_case；唯一保留的例外是现有文件惯用的顶层 `schemaVersion`。现有 `config`/`task` 里已有的 camelCase 字段（如 `defaultSteps`、`createdAt`）**不改名**，避免无谓迁移。实现内部变量名不限，但落盘/工具 schema 必须用本文件名字。
- 状态值固定：`planned` / `active` / `verifying` / `release_ready` / `released` / `cancelled`；自主状态固定：`off` / `active` / `paused`；模式固定：`queue_only` / `goal_autonomous`。
- 任务新字段固定：`version_id` / `version_item_id` / `version_gate`；任务新终态固定：`cancelled`。
