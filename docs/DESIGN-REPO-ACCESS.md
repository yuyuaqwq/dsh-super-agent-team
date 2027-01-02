# 仓库访问权限设计（岗位 × 仓库 读/写矩阵）

> 状态：**已实施**（2027-01-02）。
> 范围：新增仓库读/写权限；不改 SQLite 表结构，不引入容器或独立运行账户。
> 真源：[team-store.mjs](../src/team-store.mjs)、[employee-guard.mjs](../src/employee-guard.mjs)、[index.js](../index.js)、[worker.js](../worker.js)、[preset.js](../preset.js)、[tool-library.mjs](../src/tool-library.mjs)。
> 配套设计：[工单流程编辑](DESIGN-TICKET-FLOW-EDIT.md)（独立主题，互不依赖）。

## 1. 结论摘要

1. 仓库增加 `access: { read: [岗位id], write: [岗位id] }`，级别为 **none < read < write**；员工的有效权限是所持岗位的并集。
2. 缺 `access` 的存量仓库按旧行为开放（所有可执行岗位可读写），不破坏现有项目；新建仓库默认只有主 PM 可读，其余岗位拒绝。
3. `pm` 岗位对所有仓库**隐式只读**；写仓库必须显式把 `pm` 放进 `write`。
4. 门禁落在两处：**领取/派发/自主席位扫描**必须对工单全部仓库有 `read`；员工会话的**文件工具**按路径所属仓库级别拦读拦写。
5. 守卫按“最长仓库根”判定嵌套仓库，避免读 `main` 时顺带看见成员仓库；对目录级搜索（`glob`/`grep`）检查其下是否藏着无权限仓库。
6. **一期不承诺 Shell 级读隔离**：Shell 文本检查只是护栏，脚本仍可绕过；真正防“策划偷看开发仓”的对抗性隔离需要二期的运行环境级限制。发布脚本类共享工具以 Host 权限运行，同样不在一期矩阵内。

## 2. 现状与缺口

- 仓库注册表在 `.super-team/config.json` 的 `repos`：`main` 固定为 `.`，成员仓库放在项目根内且必须是 git 仓库根；每张工单用 `repo_id`（主仓库）+ 最多 8 个 `repo_ids` 绑定仓库，工作步骤在各自 worktree 中执行。这是**写隔离**。
- 员工守卫当前只拦 `.super-team` 控制文件与 `ledger.sqlite*`（[employee-guard.mjs](../src/employee-guard.mjs)）。DSH 的 `workspace-write` 允许跨 cwd 读取，因此在职员工在自己的 worktree 里可以直接 `read`/`cat` 其它仓库的文件。
- PM 预设的守卫 `protectTeamControl: false`，只保护账本；PM 会话可读任意仓库文件。
- 仓库条目当前只有 `id / name / path / integrationCommand / integrationTimeoutMs / enabled`，没有访问策略字段。
- 领取解析只检查岗位、启用、自主席位和容量，不检查员工对仓库的访问级别。

因此：**“策划不能看开发仓”属于新增的读边界，不是已有 worktree 能覆盖的。**

## 3. 权限模型

### 3.1 级别

| 级别 | 含义 |
|---|---|
| `none` | 该仓库对该员工不可用：文件工具拒绝读/写，也不能领取涉及该仓库的步骤 |
| `read` | 只能读、列目录、搜索；不能通过文件工具写入 |
| `write` | 可读可写（写蕴含读） |

级别比较：`none < read < write`。员工有效级别 = 其当前所持全部岗位在该仓库上的最高级别。多岗位员工取并集；加岗/减岗立即改变有效权限，不维护单独的“员工×仓库”表（工具授权仍按员工 UID，见 §7）。

### 3.2 配置格式

```json
{
  "repos": [
    {
      "id": "client",
      "name": "游戏客户端",
      "path": "game/client",
      "enabled": true,
      "access": {
        "read": ["planner", "tester", "auditor"],
        "write": ["developer"]
      }
    }
  ]
}
```

- `read` / `write` 必须是岗位 id 数组；每个 id 必须存在于 `config.roles`；去重；允许空数组。
- `write` 中的岗位自动获得 `read`，无需重复写入。
- `pm` 岗位对所有仓库隐式 `read`，不需要出现在 `read` 中；`pm` 只有在 `write` 中列出时才可写。这条规则让“主 PM 看得到、但不亲自改业务代码”成为默认。
- 角色被删除前若仍被任一仓库的 `access` 引用，按 `ROLE_IN_USE` 拒绝删除（与岗位被员工/工单引用时的处理一致），先改仓库策略再删岗。

### 3.3 兼容与默认值

| 情形 | 有效策略 |
|---|---|
| 存量仓库没有 `access` 字段 | **旧行为开放**：当前所有 `assignable` 岗位在该仓库为 `write`；`pm` 为 `read` |
| 配置读取时 `access` 存在但不合法 | `CONFIG_INVALID`，拒绝启动该项目而不是静默降级 |
| 新建仓库（`repoAdd`）未传 `access` | 显式写入 `{ "read": [], "write": [] }`：仅主 PM 可读，其余全部拒绝（fail-closed） |
| 新建仓库显式传入 `access` | 按传入值校验后写入 |
| 本项目当前无 `repos` 配置 | 隐式 `main` 仍是旧行为开放；一旦在面板/工具里设置 `access`，立即按显式策略生效 |

说明：旧行为开放下 `pm` 从“可写任意文件”收紧为“仓库只读”，这是有意的收紧——PM 的团队配置、账本、交付物都通过 `superteam_*` 工具写入 `.super-team`，不依赖直接写仓库文件；确有需要时把 `pm` 加进对应仓库的 `write`。

迁移不需要改账本、不需要升级 `schemaVersion`：`normalizeConfig` 读出 `access`；缺失即旧行为。面板保存一次显式策略才写入该字段，未触及的旧仓库继续按旧行为运行。

## 4. 路径归属与判定

### 4.1 最长仓库根匹配

- 对每条路径先规范化（`path.resolve`，存在部分用 `realpath` 处理符号链接/大小写），再在所有仓库根中取**最长前缀匹配**。
- 成员仓库嵌在项目根内，所以读 `main` 下某成员仓库的文件会命中成员仓库策略，而不是 `main`。不能因为员工有 `main` 的 `read` 就看见成员仓库。
- 新增/修改仓库时校验：两个仓库不得解析到同一个真实根（`REPO_PATH_INVALID`），避免策略歧义。
- `.super-team` 不属于仓库业务内容：非 worktree 的 `.super-team` 继续走现有守卫规则（员工仅可读 `handoffs` 和自己的 worktree；PM 不可访问账本，可管理非账本配置）。仓库矩阵只新增业务仓库内容的边界，不替代团队控制文件保护。
- 任务 worktree 路径映射回其所属仓库（`worktrees/<taskId>` → main；`worktrees/<repoId>/<taskId>` → 对应仓库），再套用该仓库级别；现有的“只允许自己的任务 worktree、别人的 worktree 一律拒绝”保持不变。

### 4.2 员工有效级别

```text
level(role, repo):
  access 缺失        → role 可执行 ? write : (role === 'pm' ? read : none)
  role === 'pm'      → role 在 write ? write : read
  role 在 write      → write
  role 在 read       → read
  否则               → none

level(employee, repo) = max(level(role, repo) for role in employee.roles)
```

### 4.3 目录级读取

`glob`、`grep` 以及 `path` 为目录的读取必须额外检查：目标目录下若可能存在无 `read` 权限的仓库，直接拒绝；不能通过“在项目根 `grep` 一下”绕过成员仓库权限。实现上检查所有仓库根是否为目标的子路径（或目标本身位于无权限仓库内）。文件工具无法过滤结果，所以采用拒绝而不是静默滤掉。

## 5. 领取、派发与自主唤醒门禁

统一谓词：`employeeCanAccessTaskRepos(employee, task)` = 对 `task.repo_ids` 中**每个**仓库，`level(employee, repo) >= read`。

必须复用同一谓词的位置：

| 入口 | 行为 |
|---|---|
| 主 PM `claim`（`_employeeForRole` / 兜底挑选） | 显式 `employee_uid` 或 `step_assignees` 指定的员工无权限 → `REPO_ACCESS_DENIED`（说明仓库、岗位、缺少的级别）；自动挑选时跳过无权限员工，再按原规则选“启用且未开自主席位”的员工；一个合资格员工都没有 → `REPO_ACCESS_DENIED` |
| 员工自主席位 `employeeClaim` | 复用 `_employeeCanWorkTask` 的扩展谓词，无权限的工单不进入候选；`employeeWorkStatus` 的 `next_task` 同样不展示 |
| `employeeWakeScan`（自主唤醒 + `dispatch_via_chat` 派发） | 候选过滤同样带仓库权限；无权限不唤醒；授权变化后下一次扫描（或保存触发）才可领取 |
| `ticketSubmit` / 建单 / 改派 | 不在建单时硬拒绝（避免“先建单、后授权”被卡）；领取、派发、唤醒统一校验，面板 `ready` 的候选员工同步过滤；显式 `step_assignees` 在领取时仍会校验 |
| 面板 `can_claim` / `eligible_employees` | 使用同一谓词，避免“面板说能领、实际被拒” |

仓库权限只要求 `read` 就可以领取步骤；`write` 级别只影响该员工在该仓库 worktree 里能写哪些路径。任务的全部仓库 worktree 照旧都创建，便于只读步骤检查其他仓库产物。

保存仓库 `access` 后应像保存员工一样立即触发一次员工扫描，使刚授权的席位不用等 15 秒兜底；撤销权限时，正在执行的步骤不强行中断，但后续工具调用按新策略被守卫拒绝（缓存刷新见 §6.1），完成后的交付/返工按新策略处理；需要立即停止用现有 `superteam_worker_control` 中断。

## 6. 守卫执行

### 6.1 策略来源与刷新

- 守卫保持为同步判定；由预设注入一个**按 agent/session 解析的只读策略**：`{ roles, repos: [{ root, level }] }`。
- 员工身份：直聊/自主席位取 `employee_chats` 绑定，任务 worker 取 active claim 的 `employeeUid`。PM 会话取主 PM 员工，`pm` 规则隐式只读 + 显式 `write`。
- 实现采用 `src/repo-access.mjs` 的同步解析：每次受控文件/Shell 调用读取当前 `config.json` 与账本中的员工/绑定/active claim，因此授权、换岗、停用、撤销会立即生效；不需要额外缓存失效事件。策略源缺失或解析失败时按 fail-closed 拒绝。
- **fail-closed**：员工会话的策略快照尚未就绪或身份无法解析时，仓库业务路径的读/写一律拒绝（`handoffs` 与账本保护维持原规则），直到快照建立。不能让“刚创建、还没注入身份”的会话先获得旧的全读能力。

### 6.2 文件工具

| 工具 | 规则 |
|---|---|
| `read`、`read_image` | 路径所属仓库级别 < `read` → 拒绝；目录检查见 §4.3 |
| `glob`、`grep` | 目标路径（缺省为 cwd）按 §4.3 检查，目录下含无权限仓库即拒绝 |
| `write`、`edit` | 目标路径所属仓库级别必须为 `write`，且仍受“必须在自己 cwd / 自己任务 worktree 内”的原约束 |
| `apply_patch` | 逐条解析 `*** Add/Update/Delete File:` 与 `*** Move to:` 目标路径，写、移动目标都按 `write` 检查；任一不通过整次拒绝 |

原有 `.super-team`/账本/他人 worktree 检查全部保留，仓库矩阵是在其上叠加的边界。守卫的拒绝信息应说明“worker 对仓库 X 无 read/write 权限”，但不要在错误里泄漏无权限文件的内容。

### 6.3 Shell

- 保留现有检查：`workdir` 必须在当前 cwd 或自己的任务 worktree 内；命令文本包含 `.super-team` 或 `ledger.sqlite` 拒绝。
- 新增：`workdir` 所属仓库级别必须 ≥ `read`（`none` 直接拒绝）；文本中能明确识别出指向 `none` 仓库根的路径时拒绝。
- **明确不保证**：Shell 仍可用相对路径、脚本、环境变量、网络或其它进程读取/写入无权限仓库或超出 cwd 的路径；DSH 的 `workspace-write` 只保证写沙箱，不提供仓库粒度读隔离。守卫的 Shell 路径检查只是护栏，不是安全边界。
- 因此一期验收只看文件工具与领取门禁；任何对外说明都不能宣称“Shell 下绝对读不到开发仓”。

### 6.4 共享工具与其它出口

- `superteam_tools` 的已发布脚本/流水线以 Host 权限在项目根运行（[tool-library.mjs](../src/tool-library.mjs) 的 `cwd: root`），不套用员工仓库矩阵。发布前人工审源码仍是核心闸门；把“能读哪些仓库”纳入发布审核清单。
- 员工记忆、文档、信箱本来只按员工 UID 隔离，与本矩阵无关。
- 网络访问、环境变量中的凭据、平台临时目录不在本设计范围。

### 6.5 二期（硬读隔离，另行设计）

若“策划绝对不能读开发仓”是**对抗性**要求而不是作业规范，必须做运行环境级隔离：按任务只挂载可访问仓库 / 容器或独立账户运行员工 / 由 DSH 或外部执行器限制读路径，并评估共享工具的执行身份。二期方案需要单独评审，不在一期代码中伪装成已实现。

## 7. 接口、面板与提示词

- API：`superteam_repos` 的 `add`/`update` 接受 `access`（`{ read, write }`）；`list` 返回每个仓库的 `access` 以及 `access_explicit: boolean`（未显式配置、沿用默认开放时为 `false`）。Host `addRepo` / `updateRepo` 同步接受并原样返回；校验只在 store 层做一次。
- 仅主 PM 会话可改（沿用 `repoAdd/repoUpdate` 现有 `_requirePrimaryUnsafe`）；全局页与其它会话只读看到矩阵。
- 主 PM 面板「仓库」页签：每个仓库增加“只读岗位 / 可写岗位”多选（角色列表来自当前岗位配置；保存时把岗位名显示成当前 `name`）；旧行为开放的仓库显示“未设限（沿用旧行为）”标记；修改后重载策略并触发扫描。员工详情显示该员工对所有仓库的有效级别（含“隐式只读”说明）。
- 审计事件：`repo_access_updated`，字段 `repoId`、`from`、`to`（旧行为开放时 `from: null`）；`repo_added` 带初始 `access`。
- 提示词/工作包：在工作包“仓库边界”段列出本次任务仓库与该员工的有效级别（`read`/`write`/无权限），并明确“无权限仓库不可读，不要尝试通过 Shell 或脚本访问”（这是提示约束，不是强制边界，见 §6.3）。PM 提示词提示修改仓库权限会立即影响领取与守卫。

## 8. 错误与文案约定

| 错误码 | 触发 |
|---|---|
| `REPO_ACCESS_DENIED` | 领取/派发/唤醒时候选人无 `read`；显式指定员工无权限；守卫拒绝时使用同码的说明前缀 |
| `CONFIG_INVALID` | 配置里的 `access` 不是对象、数组元素非法或引用不存在的岗位 |
| `INVALID_ARGS` | `repoAdd`/`repoUpdate` 传入的 `access` 非法 |
| `REPO_PATH_INVALID` | 仓库路径重复解析到同一真实根 |
| `ROLE_IN_USE` | 删除岗位时仍被仓库 `access` 引用 |

## 9. 验收清单（实现时必须覆盖）

1. 配置：无 `access` → 所有可执行岗位 `write`、`pm` `read`；显式 `access` → `write` 蕴含 `read`；未知岗位/非法类型拒绝；重复岗位去重。
2. 新建仓库不传 `access` → 仅 `pm` 可读；传 `read:["planner"], write:["developer"]` → 按矩阵生效；`pm` 写入需显式授权。
3. 有效权限：单岗、跨岗取并集；员工加岗/减岗后立即变化；禁用员工不能被领取/唤醒。
4. 领取门禁：工单 `repo_ids` 含一个员工无 `read` 的仓库 → 主 PM `claim`、`employeeClaim`、醒来扫描全部拒绝/忽略；补齐授权后可领取并唤醒；`step_assignees` 指定无权限员工 → `REPO_ACCESS_DENIED`；自动兜底会跳过无权限员工。
5. 路径：嵌套仓库按最长根命中；读 `main` 不泄漏成员仓库；`glob`/`grep` 在包含无权限子仓库的目录上被拒；符号链接/真实路径解析不能绕过。
6. 守卫：`read/read_image/glob/grep` 在 `none`/`read`/`write` 下的允许/拒绝矩阵；`write/edit/apply_patch`（含 `Move to`）只在 `write` 仓库、自己 worktree/cwd 内成功；原有账本/控制文件/他人 worktree 规则回归通过；策略快照缺失时 fail-closed。
7. 读取工作区之外的绝对路径、大小写差异路径、Windows 分隔符在判定中一致；目录搜索检查无权限子仓库。
8. Host/面板：仅主 PM 能改矩阵；其他会话与全局页只读；保存触发扫描；`repo_access_updated` 事件带旧新值；删除被授权引用的岗位被拒。
9. 回归：无仓库策略的旧项目行为不变（除 PM 仓库只写收紧）；非 git 项目、脏主工作区、多仓库工单、worktree 隔离与集成现有测试全部通过。
10. 文档/提示词：工作包列出有效级别；README/ARCHITECTURE 明确 Shell 与共享工具的残余边界。

## 10. 明确不做的内容

- 不按员工逐个配例外的仓库 ACL（需要时作为后续扩展；本设计只到岗位层）。
- 不改仓库注册、工单绑定仓库、worktree/publication 与集成流程。
- 不把仓库权限与工具授权合并成一张表：工具授权仍是 `tool_id × employee_uid`，由面板逐员工管理。
- 不提供一期 Shell 级或共享工具级的硬隔离，不夸大为“绝对读不到”。
- 不引入新的账本表或迁移脚本；一切策略在 `config.json`。
