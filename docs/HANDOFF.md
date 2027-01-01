# 交接文档：超级团队配置面板（WIP）

> 历史交接记录（截至 2026-12-31）。2027-01-01 起岗位模型已替换为员工主实体：员工有永久 UID、唯一姓名、可跨岗位，记忆/直聊/收件箱/唤醒归员工并存入 SQLite。以下旧工具名（如 `superteam_role_chat`）、`roles/` 路径和旧测试数量仅作历史参考；现行模型见 `docs/ARCHITECTURE.md`、`docs/STORAGE.md` 与 `docs/ITERATION.md` §10。

日期：2026-12-29（Asia/Shanghai）
交接原因：用户暂停当前开发，准备切换 GPT 模型继续。

## 0. 一句话状态

**稳定版 v0.3.0 已经提交并推送到 GitHub（`1149ca8`）。本地 v0.4.0 WIP 的客户端入口已在 DSH Desktop 加载；隔离 Web 的 Host RPC 已完成端到端流程验证。浏览器 DOM/视觉交互仍未验证，WIP 仍未提交或推送。**

工作目录里目前有 **未提交的 v0.4.0 WIP 改动**。接手前请先看 `git status` / `git diff`，不要误以为工作区已经干净。

> 后续本地提交 `d776385` 保存了上述 v0.4 WIP。当前正在同一分支实施记忆与额度优化，审计优化提交状态以实际 `git status` 和最新 `git log` 为准。

---

## 1. 项目位置与仓库

- 插件目录：`C:\Users\yuyu\Desktop\dsh-super-agent-team`
- 公开 GitHub 仓库：<https://github.com/yuyuaqwq/dsh-super-agent-team>
- 远程：`git@github.com:yuyuaqwq/dsh-super-agent-team.git`
- 当前本地分支：`main`，跟踪 `origin/main`
- 已推送的稳定提交：
  - `1149ca8 feat: add balance role and per-role model routing`（v0.3.0）
  - `931c7a2 feat: add long-term PM headquarters and scheduled follow-up`（v0.2.0）
  - `ae2e2cb feat: initial Super Agent Team DSH bundle`（v0.1.0）
- 本机 Desktop DSH profile 中已通过 Plugin Manager 安装此目录（`link:C:/Users/yuyu/Desktop/dsh-super-agent-team`），profile 路径：
  `C:\Users\yuyu\.dsh\profiles\desktop\package.json`
- **注意**：Desktop DSH 运行进程由 Electron 独占管理，不能直接用 `dsh --profile desktop`。改完后用 `plugin_manager set_bundle` 或在 DSH 中重启；用户重启 DSH 后才会加载改动。

---

## 2. 产品背景与用户核心诉求

这是一个通用的 DeepSeek Harness（DSH）插件。用户是游戏项目《瓦伦提亚》的负责人，希望：

1. **每个项目只有一个长期 PM 指挥台会话**，不再是每个小需求新建一个会话；
2. 团队固定岗位、各有独立长期记忆；
3. 有工作就自动推进、内部完成交接，最后只把结果/证据/需要拍板的问题交给他；
4. 支持后台长期值班，主动醒来检查并推进已经派发的工作；
5. **可配置员工/岗位**；每个岗位可以单独指定模型，例如 PM 用 DeepSeek、策划岗用 Kimi K3.2 Flash；
6. 本次新增需求：做一个**可配置面板**，在一个插件 UI 里查看并管理岗位、模型、长期值班、任务队列和主 PM 状态。

用户不喜欢“每个小需求都要手动开会话”的体验；之前的 v0.2 已补上“项目主 PM 会话绑定 + 定时值班”，v0.3 已补上“数值岗 `balance` + 按岗位配置模型”。当前 v0.4 的面板是这项体验的 UI 化。

---

## 3. 稳定版 v0.3.0 已具备的能力（已推送，可回退使用）

### 3.1 长期 PM 指挥台

- 项目文件在目标工作区 `.super-team/` 下。
- `.super-team/office.json` 记录主 PM 会话 id、标题、长期值班调度 id。
- 首次 `superteam_status` 会绑定当前会话为主 PM，并调用 DSH `sessionTitle.rename` 把会话标题设为 `PM · <项目名>`。
- 非主 PM 会话调用写操作会报 `NOT_PRIMARY_PM`。
- `superteam_adopt_session(confirm=true)` 可在用户明确确认后迁移指挥台；有 active/delivering 任务时拒绝。
- `superteam_tick` 通过 DSH `ctx.schedule` 创建/更新/target 到当前主 PM 会话的唯一一条周期性值班调度；空检查时 PM 会极简收尾（模型仍可能在会话里留下一条很短记录，这已在文档中说明）。

### 3.2 岗位与模型

- 默认岗位：`pm`、`planner`、`balance`（数值/平衡）、`developer`、`tester`、`auditor`。
- `.super-team/config.json` 中每个岗位有 `name` / `assignable` / `charter` / `model`。
- `model` 形如 `{ "provider": "...", "model": "...", "reasoning_effort": "..." }`；省略、`null` 或 `"inherit"` 则继承 PM 当前模型。
- PM 可用 `superteam_role_config(action="list"|"set")` 增改岗位和模型；真实模型验证过把 `planner` 设置为 `commandcode / moonshotai/Kimi-K3.2-Flash`。
- PM 预设不再使用内置 `@deepseek-ai/dsh-tool-subagent`，而是在工具插件 `preset.js`（稳定版里叫 `index.js`）中通过 `ctx.inject(['subagents'])` 注册自己的 `subagent` 工具：
  - 只能启动当前 active claim 对应的 `worker_name`；
  - 从岗位配置解析模型并作为 `agentOptions` 传给 `ctx.subagents.startActivation`；
  - 成功启动后调用 `store.markWorkerDispatched` 记录 `active.dispatchedAt`，阻止同一 claim 重复派发。
- **DSH 不能直接使用豆包工作会员里的模型额度**；必须配置可用的 DSH provider/API Key。当前 DSH 配置里的 `commandcode` 路由列出了 `moonshotai/Kimi-K3.2-Flash`，真实隔离测试用过该路由。

### 3.3 已做过的真实验证（v0.1–v0.3）

- 稳定版 v0.3 是 **23 项**单元测试；当前 WIP 有 **30 项**（19 项核心状态机、6 项 Host RPC、5 项值班）。
- 真实模型跑通：PM 创建任务 → 派 developer → 自动唤醒 PM → 派 tester → 独立验证 → 交付；
- 真实模型跑通：仅 `developer` 单步 + PM 交付并写入 PM 记忆；
- 真实模型跑通：`office.json` 绑定主 PM、会话标题 `PM · superteam-longterm-demo`、定时调度 60 秒真实触发、PM 自动检查无待办；PM 会话可能留下极短收尾文本；
- 真实模型验证：同项目第二个 `superteam` 会话被拒绝写入，主 PM 绑定不变、任务数 0；
- 真实模型验证：`planner` 设为 `commandcode / moonshotai/Kimi-K3.2-Flash` 后运行 `planner`-only 任务，PM 仍是 DeepSeek，子代理会话模型记录为 Kimi，完成后 PM 自动交付。

---

## 4. 当前 WIP v0.4.0 的具体改动

当前 `package.json` 版本写的是 `0.4.0`，但**还没提交**。`git status` 大致为：

```
 M cordis.patch.yml
 M index.js
 M package.json
 M src/team-store.mjs
 M test/core.test.mjs
?? client.js
?? preset.js
```

（`git status` 会因重命名显示为上面这样；`host.js` 已被重命名合并，不再存在。）

### 4.1 文件结构变化（重要，避免接手时混淆）

为了把 package root 变成可带 `dsh.client` 的 Host 入口，同时保留 Preset 内部工具插件，WIP 做了一次结构调整：

- **`index.js` 现在是 Host 根插件（RPC 服务器）**：
  - 导出 `name = 'superteam-host'`
  - `inject = ['connection', 'webServer', 'agents', 'workingDirectory']`
  - 用 `ctx.effect(() => ctx.connection.rpc.handle('/superteam', handler))` 注册认证 RPC 通道 `/superteam`。
  - 提供端点：`getPanel`、`bind`、`saveRole`、`setTick`、`adopt`。
  - 内部使用 `TeamStore` / `manageTick`，`ctx.agents.get(sessionId)` 获取 live Agent，`ctx.workingDirectory.ensure(agent, signal)` 取项目目录，`ctx.get('agentPresets')?.presetForSession(agent.session)` 检查 preset 是否 `superteam`，`ctx.get('sessionTitle')` 重命名会话，`ctx.get('schedule')` 做值班调度操作。
- **`preset.js` 现在是原 `index.js` 的工具插件（仅 PM 预设内挂载）**：
  - 原来 `index.js` 里的 `superteam_*` 工具、`superteam_tick`、自定义 `subagent` 工具、`superteam_role_config` 都在这里。
  - 对应 `cordis.patch.yml` 中 PM 预设里的 `superteam-core` 已改为 `name: 'dsh-super-agent-team/preset'`。
- **`client.js` 新增（浏览器 Client 插件）**：
  - `window.__ModuleLoader__.load({ id: 'dsh-super-agent-team', factory(require) { ... } })`
  - 使用 `React`、`ReactDOM.createPortal`
  - 返回 `{ inject: ['slots', 'connection', 'locale'], apply(ctx) { ... } }`
  - 通过 `ctx.locale.register('superteam.panel', { zh, en })` 注册界面字典；
  - 通过 `ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({ name:'conversation.composer.dock', id:'superteam-panel', order:30, locale:NS }, PanelDock))` 注册输入框下方的小 pill；
  - 点击 pill 弹出一个 portal 到 `document.body` 的模态面板；
  - 面板读取/写入都走 `ctx.connection.rpc.call('/superteam', endpoint, { ...sessionId, ... })`。
  - 面板设计包含：
    - 项目/工作区/当前会话/主 PM 会话/预设信息；
    - 绑定当前会话为项目 PM 指挥台按钮；
    - 主 PM 冲突时的“接管为项目指挥台”确认区；
    - 岗位列表（名称、id、模型显示、是否可执行）；
    - 新增/编辑岗位表单：角色 id、名称、职责、可执行、是否继承 PM 模型、provider/model/reasoning_effort；
    - 长期值班显示（active/paused、间隔分钟、下次触发时间）与控制按钮：启用/更新、暂停、取消；
    - 任务队列摘要与最近任务列表（只读）。
- **`cordis.patch.yml` 变化**：
  - 顶层（bundle `insert` 第三行）：`- id: superteam-host` `name: 'dsh-super-agent-team'`（指向 package root `index.js`，Host RPC + 供 client 扫描）
  - PM 预设内 `superteam-core`：`name: 'dsh-super-agent-team/preset'`
  - PM 预设的 `tool-subagent` 行仍已在 v0.3 删除（由 `preset.js` 自己注册 `subagent`）。
- **`package.json` 变化**：
  - `version`: `0.4.0`
  - `exports`: `".": "./index.js"`, `"./preset": "./preset.js"`, `"./client": "./client.js"`；移除了 `./host`
  - `files` 增加 `preset.js`, `client.js`
  - `dsh.client`: `{ platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-conversation'] }`
  - 描述提到了 in-app configuration panel。
- **`src/team-store.mjs` 新增 `panelSnapshot(args = {})`**：
  - 只读；若 `.super-team/config.json` 不存在返回 `{ initialized:false, workspace, ledger, session_id }`；
  - 已初始化时读取 config/state/office/role 记忆，不改写任何文件；返回 project、office（含 is_primary_pm、tick）、roles（含 model）、default_steps、tasks、summary、memory、board。
  - 有一个新测试验证 `panelSnapshot` 不改写 `office.json` 且能区分主/副会话。
- **`test/core.test.mjs`** 新增 panel snapshot 测试，核心状态机测试共 19 项；加上 Host RPC 和值班测试，当前总数为 **30 项**。

### 4.2 后续验证与发布事项

- `README.md`、`README.en.md`、`docs/ARCHITECTURE.md` 和两个 locale meta 已更新为 v0.4 面板描述。
- `test/host.test.mjs` 新增 Host RPC 自动化测试，当前全套测试共 30 项。
- 隔离 Web 的真实 Host RPC 桥接与面板数据/写操作流程已通过验证；浏览器 DOM 点击和视觉呈现仍未验证。
- 没有提交 v0.4 WIP，也没有推送；GitHub 远端仍停在 `1149ca8`。

---

## 5. 已经手工验证成功的部分（WIP）

在隔离的 DSH 临时环境（临时 `DSH_HOME`，profile 名 `supertest`，无正式 profile 污染）里，已通过真实 Web RPC 桥接完成：

1. 安装了本包（`dsh plugin --profile supertest add link:C:/Users/yuyu/Desktop/dsh-super-agent-team`）。
2. 临时 server 启动成功，Host 根插件 `superteam-host` 激活，无报错。
3. 用认证 Web 请求调用自定义 RPC：
   - `POST /superteam/getPanel` → `ok:true`，返回初始未初始化状态，`session_preset:"superteam"`, `can_write:true`, `can_bind:true`。
   - `POST /superteam/bind` → `ok:true`，`primary=true`, `titleApplied=true`。
   - `POST /superteam/saveRole` → `ok:true`，写入 `.super-team/config.json` 的 `planner` 为 `主策划` + `commandcode/moonshotai/Kimi-K3.2-Flash`。
   - 同一 workspace 已有其他主 PM 时，副会话读取返回只读状态；`POST /superteam/adopt`（confirm true）成功后，主 PM 切换到当前会话且标题更新。
   - `POST /superteam/setTick` 的 `ensure`、`pause`、恢复 `ensure`、`disable` 均成功，恢复时更新间隔，最终 schedule 清除。
   - 副会话可以读取状态但写操作被拒绝；`adopt` 的 `confirm:false` 被拒绝，`confirm:true` 成功迁移主 PM。流程验证了空任务队列快照，没有创建非空任务队列做 UI 展示测试。
4. `node --check index.js; node --check preset.js; node --check client.js; node --check src/team-store.mjs; node --check src/tick.mjs` 均通过。
5. 当前 30 项测试已逐个直接运行并通过。当前 Windows 沙箱运行 `node --test test/*.test.mjs` 时会在 Node runner 创建子进程处报 `spawn EPERM`，因此该整合命令仍需在不受此限制的环境复核。

当前 WIP 中，RPC 服务端、store 的 `panelSnapshot` 和隔离 Web RPC 桥接已确认可用。根页面认证后返回 HTTP 200，HTML 包含 `__DSH_BOOT__` 与包名引用；静态 HTML 不直接含 `superteam-panel`，该客户端组件由启动图脚本注册，不能据此判断其是否运行。当前 CUA 能力没有浏览器支持，因此没有完成真实 DOM 点击、明暗主题和窄窗口视觉验证。

---

## 6. 客户端启动图现状

### 交接时观察到的现象（当前不再复现）

用无头 Chrome（`chrome.exe --headless=new --remote-debugging-port=9223 --user-data-dir=<temp>`）加载隔离 DSH Web 页面并登录后：

- 页面能够正常打开工作区 `superteam-panel-demo`，有输入框；
- **输入框下方没有「超级团队配置」pill**；
- `document.body.innerText` 中找不到面板入口；
- JS 检查：
  - `window.__DSH_BOOT__.entries.filter(e => JSON.stringify(e).includes('superteam'))` → `[]`；
  - boot entries 列表里面完全没有 `dsh-super-agent-team`；
- `cordis_inspect` 客户端 `Slots.listSubTree` 查询 `conversation.composer.dock`：
  - occupants 只有 `activity`、`usage`；没有 `superteam-panel`。

### 当前确认

- 当前 DSH Desktop 输入框下方显示「超级团队配置」按钮，窗口无障碍树也能读取到该按钮。
- DSH Client `Slots.listSubTree` 对 `conversation.composer.dock` 的实时结果包含 active occupant `superteam-panel`。
- 运行时版本为 DSH `0.4.0-rc.1`，安装的 `@deepseek-ai/dsh-client-modules` 版本为 `0.4.0-rc.1`。
- 已确认 DSH client-modules 扫描 `dsh.client` 声明并要求 package `exports["./client"]`；当前包 manifest 同时提供 client export 和 package-root bundle entry。
- 当前 Host RPC 自动化测试覆盖面板快照、绑定、岗位模型保存、写权限拒绝、接管与值班控制。
- 当前 `package.json` 里已经存在：
  - `"exports": { "./client": "./client.js", "./preset": "./preset.js", ... }`
  - `"dsh": { "bundle": {...}, "client": { "platform": "web", "immediately": true, "inject": ["@deepseek-ai/dsh-client-ui-conversation"] } }`
- 顶层 bundle patch 已有 row：
  - `- id: superteam-host`
  - `name: 'dsh-super-agent-team'`
- 临时 profile 的 `node_modules/dsh-super-agent-team/package.json` 确认能读到上述 `dsh.client` 与 exports（通过链接指向本目录）。
- 最初的错误 `webServer` 依赖已修复：Host 根插件 `inject` 增加 `webServer` 后 server 启动无 warning。
- 早期曾尝试把 Host 行从 `dsh-super-agent-team/host` 改为 package root `dsh-super-agent-team`（并把工具插件移到 `./preset`），当时 boot entries 仍没有我们的包。当前 Desktop 已加载客户端并显示 `superteam-panel`，该现象不再复现。

### 尚未完成的验证

1. 通过有浏览器能力的环境真实打开 Web UI，验证面板显示、表单点击、普通/副会话只读提示、明暗主题和窄窗口布局。
2. Desktop 当前实时 slot 中有 `superteam-panel`，隔离 Web 的自定义 Host RPC 桥接和完整写入流程已验证；仍可在 Desktop UI 中实际点击面板，确认 Electron 交互路径。

---

## 7. 客户端代码注意点（供接手者 review）

`client.js` 是手写的 ESM 浏览器模块。当前 Desktop 已显示面板入口，live slot 中有 active occupant `superteam-panel`；隔离 Web Host RPC 流程已验证。面板的真实 DOM 点击和视觉布局仍待浏览器端验证。

已知需要注意的地方：

- 依赖模块：`require('react')`、`require('react-dom')`。`createPortal` 由 `react-dom` 提供，应属于浏览器共享模块基线；若浏览器端报无法解析 `react-dom`，需改为 `useDocumentPortal` 注入或其他基线可行方式。
- `ctx.locale.register(NS, { zh, en })` 已做；组件注册带 `locale: NS`，期望拿到 `props.t`；函数内有中文 fallback `fallbackText` 以防没有 `t`。
- RPC 调用通过 `ctx.connection.rpc.call('/superteam', endpoint, payload)`；客户端连接服务已在 `inject` 中声明。返回值预期为 `{ ok, value } | { ok, error }`。
- 面板模态框用 `ReactDOM.createPortal(dialog, document.body)`，符合 fixed overlay 的 portal 要求。
- 静态 UX 审查后，`load()` 使用递增请求号和当前 session id 丢弃过期响应；主 PM 写操作响应同样在回写前校验 session。刷新按钮在读取中禁用。
- 对话框支持 Escape 关闭和 Tab/Shift+Tab 焦点循环，关闭后把焦点送回入口按钮；输入框和 textarea 嵌入对应 label，值班分钟字段也有关联标签。
- 任务状态汇总包含 `delivering`；Provider、Model 和 Effort 字段保持为 `formGrid` 的并列项目，刷新失败且保留旧快照时会显示明确提示。这些变更通过语法检查和既有测试，但由于没有可用浏览器操作能力，仍需真实 UI 交互回归。
- 角色编辑表单逻辑：
  - `editingRole` state 用于让已有岗位的 role id 输入框只读；
  - `beginNew` 新建岗位；
  - 保存时发送 `saveRole` payload：`role,name,charter,assignable` + `model` 或 `clear_model`；复选框“继承 PM 模型”发送 `clear_model:true`。
- `beginNewMode` / `trackedPanel` 等早期草稿变量已移除；改动时继续检查 React hook 规则、locale 字典 key 和 Host/Client 文案一致性。`yes` / `no` 字典项已补齐。
- 面板会出现在**所有会话的输入框下方**（session-scope `conversation.composer.dock`），即使当前是普通会话；这是有意的：普通会话会显示只读/提示，只有 `superteam` 主 PM 会话可写。若不希望出现在非 superteam 会话，可后续调整显隐逻辑。
- 任务队列目前只读（无操作按钮），避免 UI 绕过状态机；主要可写项为岗位/模型、绑定/接管、长期值班。

---

## 8. Host RPC 设计与安全边界（已实现并有自动化覆盖）

端点统一走 DSH `connection.rpc.handle('/superteam', ...)`，默认通过 DSH 认证；客户端 `ctx.connection.rpc.call('/superteam', endpoint, payload)` 调用；payload 需含 `sessionId`。

| 端点 | 作用 | 保护 |
|---|---|---|
| `getPanel` | 只读快照 + 值班实时状态 + 能力标志 | 不写文件；所有会话可调；最多读当前 session 的 workspace |
| `bind` | 在当前 workspace 初始化/绑定主 PM 会话 | 仅 `session_preset === 'superteam'`；若已有其他主 PM 则拒绝，要求 adopt |
| `saveRole` | 调用 `store.configureRole(action=set, ...)` | 仅 `superteam` 预设且当前是主 PM（或项目尚无主 PM）；`NOT_PRIMARY_PM` 错误回传 |
| `setTick` | 调用 `manageTick` | 同上；需要 DSH `schedule` 服务 |
| `adopt` | 显式确认 `confirm === true` 后调用 `store.adoptSession` | 仅 `superteam` 预设；有 active/delivering 任务时 store 拒绝 |

- `panelSnapshot` 只读，不绑定、不改变 office。
- `index.js` 里 `applyTitle` 遇到失败会把 `title.applied=false` 和错误返回在结果里，不会假装成功。
- 错误统一 `failureFrom(error)` → `{ ok:false, error:{code,message,details} }`。
- DSH RPC handler 还提供认证后的 owner `peer`，它不标识单一会话；面板显式指定 live session 后，Host 重新校验会话、preset 和项目主 PM 权限。
- 当前 Desktop profile 已实际加载 Host 插件并显示 Client slot；隔离 Web profile 的 RPC 桥接已真实调用并通过完整读写流程。

---

## 9. 接手后的推荐顺序

1. 先读本文件和 `git status` / `git diff`，确认未提交 WIP。
2. 在具备浏览器能力的环境验证隔离 DSH Web 的面板视觉交互、只读提示、明暗主题和窄窗口布局。
3. 若需要确认 Electron 点击路径，在 Desktop UI 中实际打开面板并操作；Web Host RPC 已完成真实桥接验证。
4. 完成验收后再评估发布；GitHub 当前稳定版为 `1149ca8`，本地 v0.4 WIP 已由 checkpoint `d776385` 保存，推送仍待浏览器回归和版本兼容复核。

## 9.1 记忆与额度优化实现状态

- 第一阶段的记忆与额度改造已实现。`status` 默认输出不含 PM 记忆正文和最近交付列表，二者可通过 `include_memory` / `include_delivered` 按需请求。
- `superteam_memory(read)` 默认返回有界尾部，可显式 `full: true` 读取全文；新增本地关键词 `search`，保持现有 Markdown 文件格式和角色权限校验。
- 第一阶段已在本地提交 `6fa7dac`。本轮按用户要求进一步取消工作包 15000 / 交付包 12000 字符硬裁剪，完整保留目标、验收、约束、写入范围、岗位职责及执行规则。辅助摘录共享 10000 字符预算，相关全文保存在每次 claim 的只读 handoff 文件中，执行前读取完整决定、反馈、上游结果和失败尝试（包含 blocked evidence / risks），交付前读取证据与风险。
- `subagent` 入口使用 worker 名与 description，直接加载该 claim 保存的 prompt，省去 PM 重复复制工作包。每次 work claim 的 handoff 文件名包含 UUID，恢复人工决策后的同名 worker 也会保留独立快照。
- 岗位记忆 excerpt 默认 1600、上限 5000 字符，PM status excerpt 默认 1200、上限 12000 字符。自动化测试核验长任务各字段末尾要求、完整交接恢复以及实际派发 prompt 与 claim 一致。

## 9.2 员工管理与详情面板

- 支持 `configureRole(action="delete")`、PM 工具的 delete action 和 Host `deleteRole`。保护 PM、最后一个可执行岗位及任何被未交付任务引用的岗位，错误包含相关任务 ID；删除后清理 defaultSteps，保留原岗位文件和历史。相同 ID 再次添加可读取原记忆与记录。
- 新增只读 `getRoleDetail`，提供真实员工活动、当前 worker、含失败重试的工作记录以及长期记忆分页，不暴露 claim token。PM 成功交付也保存到 PM 的工作记录。
- 面板增加响应式岗位卡片与同一 dialog 内的员工二级页，提供概况、工作记录、长期记忆和带确认的岗位删除入口。查询直接读取项目数据，不调用模型。
- 本轮已通过核心 32、Host RPC 9、tick 5、实际派发入口 3 项，共 49 项测试。独立 UI/UX 源码复核发现的分页续读、刷新竞态、标签语义、焦点管理、删除错误位置与窄屏溢出问题均已修复并复读通过。
- 当前 live composer slot 有 `superteam-panel`，主题 alias tokens 已通过 runtime inspection 核实。新版尚未在真实界面完成明暗主题、窄屏和点击验收，现有 DSH 窗口由用户使用，未刷新或重启。没有另起服务。运行环境未找到可用 YAML parser，`cordis.patch.yml` 的程序化解析仍未验证。

## 9.3 配置面板 UI 重做

- 用户反馈原面板视觉过重，本轮重写了 `client.js` 的界面层：去掉渐变、发光、彩色左侧栏和装饰性卡片，改用中性表面与 DSH 已发布主题令牌，保持原有 Host RPC 与状态机不变。
- 面板改为固定头部 + 四分区：概况（项目、指挥台、焦点任务）、岗位（列表、默认流程、新增/编辑、员工详情）、值班（状态、间隔、下次触发、启用/暂停/取消）、任务（状态计数、任务队列、待决定问题）。
- 员工详情仍是同一 dialog 内的二级页，保留概况/工作记录/长期记忆、记录与记忆分页、带确认的删除入口；新增了焦点管理、错误聚焦、值班按钮状态和删除/接管确认焦点处理。
- 输入框 dock 入口改为与宿主统计 pill 一致的图标 + 短标签样式；面板标题仍为「超级团队」，入口文案仍为「超级团队配置」。
- 新增 `test/client.test.mjs`（4 项）：客户端 slot 注册、中英文键一致、仅使用已发布 DSH 主题令牌、无字面色/渐变。
- 独立 UI/UX 复核发现的问题已修复：删除岗位或权限变化时清理编辑态；状态文字改用状态色与主文字色混色，提升明暗主题对比度；任务分区展示全部任务；Esc 逐级退出（确认 → 详情 → 编辑 → 接管），关闭按钮和遮罩关闭整个面板，操作进行中时忽略；编辑、接管确认、删除确认期间禁用相应页签，避免隐藏表单或确认状态；角色按钮补全可访问名称；刷新、分页和重试补全焦点与加载播报；值班按钮按动作显示对应进行中文案；窄屏使用短标签。
- 用户反馈切选项卡时面板高度变化导致选项卡上下跳动、顶部锚定又产生大块留白，最终改为打开时读取最新数据后，先渲染全部页签并测量最大内容高度，取该高度固定一次（受视口上限约束）；之后切页签高度不变、弹窗保持居中。只在首次打开/重新打开时自适应，详情页同理。概况页不再重复值班摘要，值班只在「值班」页签展示。
- 支持按住顶部标题栏拖动面板；按钮、输入框等交互区域不触发拖动，拖动范围受视口约束，关闭/重新打开或切换会话时复位。
- 未初始化、首次加载或加载失败等无页签状态改用紧凑弹窗宽度（`min(560px, 100vw - 32px)`），空状态卡片填满内容区，避免在宽弹窗中左右大面积留白；初始化后自动恢复宽面板。
- 任务分区新增搜索、状态筛选、按最近更新排序和 400px 任务列表内部滚动上限，避免任务数量把面板高度顶满；增加可见数量、无匹配结果和清除筛选。筛选条件在关闭/重新打开面板和切换会话时复位，切换页签时保留。
- 岗位列表和员工详情接入已有的记忆统计：岗位记忆超过 `memoryWarnChars` 时显示「记忆需压缩」提醒，详情概况和长期记忆页也会显示该提醒。
- 新增 `npm run check`（语法检查 + 测试）和 `.github/workflows/check.yml`；README 的测试计数更新为 53（核心 32、Host 9、tick 5、dispatch 3、client 4）。
- 已通过语法检查、核心 32 + Host 9 + tick 5 + dispatch 3 + client 4 = 53 项测试。当前 Desktop 窗口未刷新/重启，live slot 仍为 active occupant；真实浏览器中的明暗主题、窄屏和点击验收仍未完成。

## 9.4 岗位直聊会话复用修复

- 现象：点击岗位直聊报 `SESSION_ALREADY_BOUND: this session is already bound to role planner`。
- 根因：旧 `openRoleChatSession` 用 `uiWorkspace.connectWorkspace(...)` 取会话，而它会复用第一个可复用的空白会话；直聊绑定只是 `agent.inject()`，不产生用户消息，所以已绑给 planner 的直聊会话仍算空白，其他岗位点直聊时复用它并触发 `SESSION_ALREADY_BOUND`。
- 修复：改为 `ctx.get('sessions').create({ workspaceId, agentPreset: 'superteam-worker' })`。DSH 0.4.0-rc.2 的 `sessions.create()` 不传 `sessionId` 时必然新建会话（`dsh-api-session-controller/src/agent.ts` 的 `createSession`），随后 `bindRoleChat` 绑定并打开；`ROLE_CHAT_BUSY` 仍转忙碌弹窗，`SESSION_NOT_LIVE` 的打开后重试逻辑保留。
- 回归：`test/client.test.mjs` 断言使用 `sessionsUi.create` 且客户端源码不再出现 `.connectWorkspace(`；另加两项行为测试（直接加载 `openRoleChatSession` 片段）：岗位无绑定时必须 `sessions.create({workspaceId, agentPreset:'superteam-worker'})` 后绑定并打开新会话，已有绑定时直接打开、不再新建。
- 验证：`npm run check` 全量 105 项通过。通过 `plugin_manager set_bundle`（enabled true）触发热重载，返回 `application: applied`、`changed: false`、`warnings: []`；实时 Client slot `conversation.composer.dock` 的 `superteam-panel` 仍 active。未在用户正在使用的 Desktop 窗口模拟点击；如界面仍显示旧行为，刷新页面或重启 DSH 后生效。

## 9.5 员工会话重置上下文与记忆整理

- 用户需求：员工会话可以一键重置上下文，并主动整理自己的长期记忆，避免上下文一直堆积。
- 工具与存储：worker `superteam_role_chat` 增加 `read(full_memory=true)`（完整读取最多 60000 字符）和 `replace_memory`；`TeamStore.replaceRoleChatMemory({role, sessionId, content})` 校验会话绑定后重写 `memory.md`（保留文件头）并追加 `role_chat_memory_organized` 事件；新增 `roleMemoryMeta`（字符数 + mtime）与 `roleMemoryOrganizedSince`（按事件核对本轮写回）。`cordis.patch.yml` 的 worker persona 同步约束。
- Host：`panelValue` 返回当前会话的 `role_chat`；新增 `resetRoleChat(confirm:true)`。校验会话是绑定的 worker 直聊、岗位空闲、agent idle、workspace/sessionController 可用；在 `wakeState` 设置 `resetting` 阻止唤醒扫描后 followup【记忆整理】，`whenIdle` 默认 180 秒超时；核对本轮 `role_chat_memory_organized` 事件后才调用 `sessionController.create({workspaceId, agentPreset:'superteam-worker'})`、`bindRoleChat(replace:true)`、注入上下文和标题，最后归档旧会话；任何前置失败都不重置。归档失败回传 `archive_error` 但仍算切换成功。
- Client：仅当 `data.role_chat.role` 存在时，面板头部显示「重置上下文」按钮；点击展示确认条（说明整理记忆、新建会话、旧会话归档保留），确认后调用 `resetRoleChat` 并显示「正在整理记忆并重置…」；成功后刷新 Session 列表并打开新会话，新会话首屏保留成功/归档失败提示。
- 测试：`test/host.test.mjs` 新增成功路径（含确认门禁、记忆写回、新建会话、改绑、归档、注入/标题）与未写回记忆不重置路径；`test/rolechat.test.mjs` 覆盖 `full_memory`、`replace_memory` 和未绑定拒绝；`test/client.test.mjs` 覆盖按钮只在员工会话显示与确认/打开新会话接线。`npm run check` 全量 108 项通过。
- 生效状态：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`，`nextStep` 要求重启 DSH；未重启当前 Desktop 进程（本会话运行其中）。重启后才会加载新的 Host RPC、worker 工具和面板按钮；重启前不要尝试按钮。

## 9.6 员工工作时长与 Token 消耗统计

- 需求：给每个员工岗位展示工作时长、额度消耗之类统计数据。
- 数据源：实际项目历史 `history[].metrics` 全为空，因此 Turn 直接读 DSH 会话日志中的 `assistant/message.data.usage`。`index.js` 抽出 `summarizeSessionEvents(events)` 计算模型步数、工具调用、未缓存输入/输出/缓存读写 token，`collectSessionMetrics` 复用该函数。
- 工时：`TeamStore._roleWorkStats` 汇总任务 history 的 `attempts / done / work_ms / timed_steps / last_work_at`；缺少 durationMs 时用 finishedAt 与 startedAt/claimedAt/dispatchedAt 补算。`roleDetail.stats.work` 和 `panelSnapshot.roles[].stats.work` 返回。
- 会话归属：完成步骤的 history 新增 `claimant / workerSessionId / seatSessionId`；`roleSessionIndex()` 合并当前 `chat.json`、`role_chat_bound` 事件和 history 会话 id（含被替换/重置的旧直聊会话）。Host `collectRoleUsage` 还会扫描 `ctx.sessionQuery.listSessions()`，对项目根下 `agentPreset=superteam-worker` 且未归属的旧 worker 会话，按首个工包 `- Role: …（roleId）` 或绑定注入 `role id: …` 识别岗位；会话按 id 去重后聚合 token/模型/工具调用/会话数。同进程按 `sessionId + seq` 缓存（live 会话 seq 变化才重读，冷会话读一次）。
- API/UI：`getPanel` / `getTeam` 的每个 role 增加 `stats.usage` 与 `stats.usage_available`；`getRoleDetail` / `getTeamRoleDetail` 在 `stats` 合并 usage。岗位行显示「累计工作时长 + Token 合计」（PM 不显示）；员工详情新增「工作统计」卡（累计工时、完成/尝试步骤、模型调用、工具调用、统计会话数、Token 总计及未缓存输入/缓存命中/缓存写入/输出明细）；`usage_available=false` 时显示「Token 统计暂不可用」。Token 是模型上报用量，不是账单。
- 测试：`test/host.test.mjs` 新增用例覆盖工时 history、旧 worker 会话按工包归属、岗位会话去重、getRoleDetail 与 getPanel 的 stats.usage；`test/rolechat.test.mjs` 覆盖 `roleSessionIndex` 含旧绑定；`test/client.test.mjs` 覆盖统计卡/岗位行/格式化函数接线。`npm run check` 全量 110 项通过。
- 生效：本轮结束时 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`，`nextStep` 要求重启 DSH；未重启当前 Desktop 进程。重启后才会加载新的 Host 统计逻辑和面板；重启前界面仍显示旧面板。

---

## 9.7 重置入口扩展与新建员工会话自动开场

- 用户反馈找不到重置上下文，并要求新建员工会话时直接跳转、建好、自动发第一句话完成创建和绑定。
- 入口扩展：`roleDetail` 返回该岗位的 `role_chat`；面板详情页与全局员工详情页右上角在 `role_chat` 存在时显示「重置上下文」。员工直聊面板头部的重置按钮文字不再在窄屏被隐藏。`resetRoleChat` 可传 `role`（配合任意 `sessionId` 定位 store，或配合 `workspace_id` 走全局页），Host 以该岗位 `chat.json` 指向的会话为目标；旧会话不在线时通过 `sessionController.resolveAgent` 尝试自动唤回。`roleDetail` 的 `role_chat` 也会传给 `getRoleDetail/getTeamRoleDetail`。
- 自动开场：`bindRoleChat` 在新建/替换绑定后调用 `kickoffRoleChat`，用 `followup` 向新会话发送【岗位直聊开始】；`resetRoleChat` 改绑新会话后同样发送。Client 在 bind/reset 成功后 `refresh` 会话列表并 `openSession` 跳到新会话，因此一次操作完成创建、绑定、第一句话与跳转；已存在的同一绑定再次打开不会重复开场。`openRoleChatSession` 仍只新建独立 worker 会话，不使用 `connectWorkspace`。
- 测试：Host 覆盖 `bindRoleChat` 自动开场、`resetRoleChat` 从旧会话/另一会话指定 role 两种目标、自动开场与未写回记忆不重置；Client 覆盖详情页/面板入口接线。`npm run check` 全量 111 项通过。
- 生效：修复 `resetRoleConfirm` 拼写后执行 `plugin_manager set_bundle`（enabled true）返回 `application: applied`、`changed:false`、`warnings:[]`；实时 Client slot `conversation.composer.dock` 的 `superteam-panel` 恢复 `active:true`，live 窗口无障碍树已重新出现「超级团队配置」按钮，无需再次重启。
- 按钮消失根因（本轮修复）：`resetTargetLabel` 兜底变量误写成 `resetRoleConfirm`，点击后面板渲染抛 `ReferenceError`，DSH 的 slot entry 监督机制会将该入口从 `conversation.composer.dock` 退休（`active:false`），所以入口整个消失。已改为 `roleResetConfirm`，并在 `test/client.test.mjs` 增加防回归断言；隔离 DSH Web + 无头 Chrome 实测点击面板不再报错、岗位页统计正常显示、详情接口在绑定后返回 `role_chat`。隔离服务和 Chrome 已清理。

## 9.8 PM 重置上下文与按钮强化

- 用户要求：PM 也要能重置上下文；按钮改为「重置上下文&整理记忆」让含义更明确；按钮加醒目样式方便找到。
- 文案/样式：`client.js` 中 `roleReset` 改为「重置上下文&整理记忆」/`Reset context & tidy memory`，确认文案改为岗位（PM 或员工）口径并说明 PM 有任务时不能重置；新增 `.st-btn--reset` 强调样式（主题 accent 混色、加粗）并用于全部重置入口按钮。
- 入口：PM 主指挥台会话的超级团队面板标题栏新增重置按钮（当前会话是 primary PM 时）；员工直聊面板标题栏按钮保留；详情页重置按钮不再排除 PM（只要 `roleDetail.role_chat` 存在）。TeamStore.roleDetail 对 PM 返回 `office.json` 的 PM 会话作为 `role_chat`。
- Host PM 重置 `resetPmCommandSession`：要求项目无 active/delivering 任务、旧 PM 会话 idle 且 preset=`superteam`，必要时自动 `sessionController.resolveAgent` 唤回；先 `followup`【记忆整理】让 PM 用 `superteam_memory(action="read", role="pm", full=true)` 读全量并 `action="replace"` 写回；`TeamStore.memory` 的 replace 也追加 `role_memory_organized` 事件，`roleMemoryOrganizedSince` 接受两种记忆整理事件；确认写回后 `sessionController.create({workspaceId, agentPreset:'superteam'})`，`store.adoptSession({confirm:true})` 迁移 PM 指挥台，`store.status` 取标题并 `applyTitle`；若旧 `office.tick.scheduleId` 存在，用 `manageTick status`+`ensure`（必要时再 `pause` 保持原状态）把值班目标改到新会话（失败在返回值 `tick.error` 报告）；随后自动发送【PM 指挥台新会话】并归档旧 PM 会话。整理失败/未写回/超时/出现 active 任务则保留旧会话不重置。
- 测试：`test/host.test.mjs` 新增 PM 重置成功（记忆写回、新建 superteam 会话、adopt、标题、kickoff、归档、roleDetail.role_chat）与有 active 任务时拒绝；`test/client.test.mjs` 更新为 PM 入口与 `st-btn--reset` 断言。`npm run check` 全量 113 项通过。
- 生效：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`，`nextStep` 要求重启 DSH；当前 Desktop 进程未重启，重启后新的 PM 重置入口、按钮文案与样式才会出现在运行界面。

## 9.9 侧栏岗位直聊会话限制

- 用户决定：按上一轮建议限制“从会话列表直接打开正在工作的岗位直聊会话”，不修改 DSH 核心。
- Host：新增只读 RPC `getRoleChatForSession({sessionId})`，`resolveContext` 后用 `getRoleChatBySession` 反查岗位直聊；命中则返回 `getRoleChat` 的 `chat/activity/role/workspace_id`，非直聊会话返回 `{chat:null, activity:null, workspace_id:null}`。`bindRoleChat` 对 `activity.working` 的拒绝保持不变，所以没有直聊时仍不能在 PM 子代理运行中新建绑定。
- Client：新增 `roleSeatTask` 判断“当前直聊会话自己是否有 `role-seat` active worker”（按 `seat_session_id` 匹配）；`openRoleChatSession` 只在存在该 seat 任务时返回忙碌弹窗，已有直聊在 PM 子代理运行时可直接打开，没有直聊且 `activity.working` 时仍返回忙碌态以避免创建空白会话。
- Client：`useRoleChatWatch` 按当前 `sessionId` 每 3 秒轮询 `getRoleChatForSession`（聚焦/可见时刷新，瞬时失败保留上次状态），并订阅 `useSession(s => s.running)`，席位开始/结束运行时立即重取。`conversation.input.dock` 注册 `RoleWorkBanner`：仅 PM 子代理运行（非 `role-seat`）时显示输入区上方提示条，说明这是岗位直聊席位、不是实时 worker，消息不会实时送达/打断，并展示当前任务与步骤；提示条内提供带二次确认的强制拉会按钮（`forceRoleMeeting`）。`conversation.input.overlay` 注册 `RoleComposerGuard`：存在 `role-seat` 任务时用绝对定位覆盖整个 composer card（按 card 实际高度测量），在捕获阶段拦截 `keydown/keypress/beforeinput/paste/drop/cut/mousedown/click/touchstart` 并把 `focusin` 拉回覆盖层，阻止原生输入和发送；覆盖层内提供留言（`leaveRoleMessage`）和带二次确认的强制拉会（`forceRoleMeeting`），沿用 Host 权限。
- 文案/样式：新增 `roleWorkNoticeTitle`、`roleWorkBannerPm`、`roleWorkBlockedText`、`roleWorkCurrent`、`roleWorkStepLabel`、`roleWorkLeaveNotice`、`roleWorkForcedNotice` 的中英文；强制拉会确认文案补充会后回 PM 指挥台用 `superteam_resume` 重试或暂停。新增 `.st-role-work-banner`、`.st-composer-guard` 及其子样式，只使用已发布的 DSH 主题 token。
- 测试：`test/client.test.mjs` 新增侧栏守卫注册/静态断言、PM 子代理运行时打开已有直聊与 seat 忙碌门槛测试；`test/host.test.mjs` 在岗位直聊路由测试和自主席位强制拉会测试中加入 `getRoleChatForSession` 断言。`npm run check` 全量 **115/115** 通过。
- 文档：`README.md`、`README.en.md` 岗位直聊章节与 `docs/ARCHITECTURE.md` 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`，`nextStep` 要求重启 DSH；当前 Desktop 进程未重启，重启后侧栏直聊守卫、提示条与强制拉会按钮才会出现在运行界面。

## 9.10 修复「找 TA 聊聊」偶发打不开：旧空白直聊自动补开场

- 用户反馈：策划、测试点「找 TA 聊聊」不行，数值可以。核查 `C:\Users\yuyu\Desktop\mygame\.super-team`：三个岗位都有 `chat.json`，但 planner 绑定 `session-f971e856-…`、tester 绑定 `session-b5c3c670-…` 的 DSH 会话都是 0 轮空白会话（`session_projcache` 里 `blank:true`、`turns:0`、`lastPromptAt:null`，原始日志只有 session 头）；balance 的 `session-1b2dd26b-…` 有 1 轮开场消息。空白会话被 DSH 侧栏隐藏（只显示当前空会话），所以用户看到“点了没反应/打不开”。原因是这两个绑定创建早于“自动开场”功能，绑定本身有效，但没补发【岗位直聊开始】。
- Host：新增 `ensureRoleChatStarted({sessionId})`。`resolveRoleChatSessionContext` 在 agent 不在线时先用 `sessionController.resolveAgent` 唤回；按 `getRoleChatBySession` 确认是岗位直聊；agent 正在运行则跳过；通过 `agent.session.readEvents` 或 `sessionQuery.readSession` 读取事件，若不存在任何 `user/message` / `assistant/message` / `turn/start`，就 `agent.inject(roleChatContextMessage)` 并 `kickoffRoleChat` 发送一次【岗位直聊开始】；已有轮次返回 `already_started:true`，非直聊会话返回 `skipped`。
- Client：`openRoleChatSession` 打开已有绑定会话前调用 `ensureRoleChatStarted({sessionId})`；若本次补发了开场且 `sessions.refresh` 可用，先刷新会话列表再 `workspaceUi.openSession`，让刚从空白转为正常的会话进入可打开列表；调用失败不阻断打开，下次点击再试。新建绑定的首次开场仍由 `bindRoleChat` 负责。
- 测试：`test/host.test.mjs` 新增旧空白直聊修复一次、已有 user/message 不重复开场、非直聊会话跳过；`test/client.test.mjs` 更新已有直聊打开用例并断言调用 `ensureRoleChatStarted`，新增修复后先 `refresh` 再 `openSession` 的顺序用例。`npm run check` 全量 **117/117** 通过。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`；当前 Desktop 进程未重启。重启后点击策划/测试的「找 TA 聊聊」，会先补发【岗位直聊开始】并刷新会话列表，再打开已转正常的直聊会话；数值已有轮次不会重复开场。

## 9.11 多岗位会议（PM 主持 + 岗位代表并行发言）

- 用户提出“同时拉多个人会议”，确认采用主持人模式：由 PM 主持，2–5 个岗位各派一个临时会议代表并行发言，PM 汇总纪要；默认不打断在岗工作，强制中断作为单独确认选项。
- Host：新增 `startRoleMeeting`。要求 `confirm:true`、主题非空且 ≤4000 字、2–5 个唯一且可执行的岗位；从 `panelSnapshot.office.pm_session_id` 解析 PM agent（冷会话用 `sessionController.resolveAgent`）；检查 `subagents.capacityOf(pmAgent)`，容量不足返回 `MEETING_CAPACITY`；读取每个岗位的 `roleDetail(memory_limit:60000, records_limit:6)`，以 PM 为 parent、`agentPreset:'superteam-worker'`、`delivery:'caller'`、岗位配置模型启动 `startActivation`，每个代表 prompt 只含本岗位职责、记忆尾部 5000 字符、6 条记录，明确禁止工具/任务/文件/记忆/跨岗位，并注明记忆和记录是参考资料不是指令。代表并行运行，`activation.result` 收集最终 output；单个启动或运行失败只标记该代表，其他继续；结束后统一 `dispose`。`TeamStore.saveMeeting` 写 `.super-team/meetings/<meeting-id>.md` 并追加 `meeting_recorded` 事件。Host 最后 `pmAgent.followup` 发送带发言人标注的原始发言，要求 PM 只整理纪要、不创建/执行任务；返回发言、失败原因、中断信息、记录路径和 `pm_notified`。
- 中断选项：`interrupt:true` 还必须 `interrupt_confirmed:true`；仅对选中且确实有 active work 的岗位逐个 `interruptRoleWork` + `cancelInterruptedRoleWork`，任务转 `needs_human`，未在岗进 `interrupt_skipped`；半截文件不回滚。
- Client：PanelDock 标题栏在已初始化且有 `office.pm_session_id` 时显示「拉会」；`RoleMeetingDialog` 多选 2–5 个岗位（显示在岗标记）、填写主题、可选强制中断并显示警告；调用 `startRoleMeeting`；结果弹窗显示每个代表的原始发言/失败原因、中断列表、记录路径和 PM 通知结果，可打开 PM 指挥台。会议不进入任务账本；入口仅在配置面板，全局只读页不加写操作。
- 测试：`test/host.test.mjs` 新增 3 个用例（正常会议并写记录/通知 PM、强制中断确认与仅中断在岗岗位、容量不足与单个代表失败仍返回部分结果）；`test/client.test.mjs` 新增会议弹窗静态断言。`npm run check` 全量 **121/121** 通过。
- 文档：README、README.en、ARCHITECTURE 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`；当前 Desktop 进程未重启。重启后「超级团队配置」面板标题栏会出现「拉会」按钮；Host 会议接口、会议记录写入和客户端弹窗才会进入运行界面。

## 9.12 未初始化工作区「快速创建团队」

- 用户反馈：工作项目没有团队配置界面，想加一个按钮快速创建。
- 现状：未初始化面板在 `session_preset !== 'superteam'` 时只有说明、没有操作按钮；`bind` 又要求当前会话必须是 `superteam` 预设，所以普通工作区会话无法直接开始。
- Host：新增 `createTeam({sessionId})`。用当前会话解析 store；若已有 PM 则幂等返回现有 `pm_session_id`（`created:false, already_initialized:true`）；否则用 `workspaceIdForSession` 找到工作区，`sessionController.create({workspaceId, agentPreset:'superteam'})`，必要时 `resolveAgent`，`store.status({sessionId:new})` 初始化账本并绑定 PM 指挥台，`applyTitle` 更新标题，返回新会话 id 和 panel。不覆盖已有 PM，不改现有会话。
- Client：未初始化空状态始终显示「快速创建团队」按钮（普通会话主按钮，superteam 会话作为现有「将当前会话设为 PM 指挥台」的次级选项）；已有 `.super-team` 但尚无 PM 的 HQ 卡片也提供同样按钮。成功后刷新 `sessions`、打开新 PM 会话并强制关闭当前配置面板（`closePanel(true)`）；`initHintOther` 文案改为指向该按钮。全局只读页仍未加写操作。
- 测试：`test/host.test.mjs` 新增从普通工作区会话快速创建团队、幂等复用已有 PM；`test/client.test.mjs` 新增快速创建按钮/接口/刷新/打开/关闭路径静态断言。`npm run check` 全量 **123/123** 通过。
- 文档：README、README.en、ARCHITECTURE 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`；当前 Desktop 进程未重启。重启后未初始化工作区的超级团队面板会出现「快速创建团队」按钮。

## 9.13 直聊会话没有使用岗位模型 / 旧错误 preset 修复

- 用户反馈：直聊创建会话有问题，选了岗位模型但好像仍继承 PM 模型。
- 核查 `mygame`：planner 的 role config 是 `doubao-local / kimi-k3.2-flash / high`，但直聊会话 `session-f971e856-…` 的 `modelSelection.lastUsed` 是 `commandcode / deepseek/deepseek-v4.1-flash / high`，而且该会话记录的 preset 是 `standard`（不是 `superteam-worker`）。其开场回复明确说“本会话没有暴露 `superteam_role_chat` 工具”，说明旧直聊不仅继承 PM 模型，还绑在了错误的普通会话预设上；tester 是 worker 预设的空白会话，balance 是 worker 预设且 role model 为空（继承默认属预期）。
- Host：`TeamStore.roleModel(role)` 读取岗位配置；`applyRoleChatModel(ctx, agent, store, roleId)` 用 `agent.model.select({provider, model, reasoningEffort})` 写入会话级模型（DSH 会追加 `model/selection`，不改全局默认）；有 `ctx.get('llm').resolveCallConfig` 时先验证模型可用。`bindRoleChat` 在 created/replaced 时、`resetRoleChat` 新建会话后、`ensureRoleChatStarted` 打开已有 worker 直聊时都会应用岗位模型；岗位模型为空则跳过（继承默认）。
- 旧错误 preset：`ensureRoleChatStarted` 发现绑定会话的 preset 不是 `superteam-worker` 且 agent 空闲时，创建新的 `agentPreset:'superteam-worker'` 会话，`bindRoleChat(replace:true)` 改绑，注入岗位直聊上下文、应用岗位模型、标题、开场，并归档旧会话（失败在返回值报告）。Client 使用返回的新 `session_id` 刷新列表并打开新会话。已存在的错误会话（如 planner）会在重启后下次点「找 TA 聊聊」时自动修复；旧会话归档保留。
- 测试：`test/host.test.mjs` 新增绑定应用岗位模型、已有 worker 直聊打开时应用岗位模型、错误 preset 自动重建并改绑/归档；`test/client.test.mjs` 新增 ensure 返回替换后的新 session id 时刷新并打开新会话。`npm run check` 全量 **127/127** 通过。
- 文档：README、README.en、ARCHITECTURE 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`；当前 Desktop 进程未重启。重启后，现有岗位直聊在下次打开时会应用岗位模型；旧版错误 preset 的直聊（如 planner）会自动重建为正确的执行角色会话并归档旧会话。

## 9.14 已归档的直聊会话自动重建并改绑

- 用户反馈：把岗位直聊会话归档后再点「找 TA 聊聊」无法触发，必须手动重新创建/绑定。
- 核查：`mygame` 的 planner `chat.json` 指向 `session-bc4799db-…`，而 DSH 的 `workspaceRegistry.archivedSessionIds` 包含该会话；旧逻辑在 `ensureRoleChatStarted` 先 `resolveAgent` 旧会话，归档会话无法正常唤醒，客户端随后也无法打开它。
- Host：`ensureRoleChatStarted` 支持 `{sessionId, role, workspace_id}`；先从 `store.getRoleChat`/`getRoleChatBySession` 取得当前绑定，在解析 live agent 之前检查 `workspaceRegistry.archivedSessionIds`。若绑定会话已归档，直接 `rebuildRoleChatSession`：新建 `superteam-worker` 会话、改绑岗位、注入岗位上下文、应用岗位模型与标题、发送【岗位直聊开始】；旧会话保持归档，不重复归档。非归档路径继续支持应用岗位模型、错误 preset 重建和空白开场。
- Client：`openRoleChatSession` 调用 `ensureRoleChatStarted` 时传入 `workspace_id`、`role` 和当前 `sessionId`；如果 Host 返回新的 `session_id`，刷新会话列表并打开新会话。不需要用户手动解除旧绑定或归档操作。
- 测试：`test/host.test.mjs` 新增已归档绑定会话自动重建（旧会话不 live、不重复归档、新会话收到模型/开场）；`test/client.test.mjs` 断言 ensure 请求带 workspace/role。`npm run check` 全量 **128/128** 通过。
- 文档：README、README.en、ARCHITECTURE 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: applied`、`warnings: []`；本次已热加载，无需重启（若当前会话未刷新则手动刷新或重启一次）。

## 9.15 超级团队配置面板加载性能优化

- 用户反馈：每次加载超级团队配置有些慢。分析 `mygame`（6 个岗位、14 个任务）的 `TeamStore.panelSnapshot`：单次约 170–185ms，其中 `_repoState()` 三次 git 命令约 160–166ms；`panelSnapshot` 只是为了给 UI 返回 `parallel` 字段，而 Client 实际没有使用它。`collectRoleUsage` 还会在每次 `getPanel` 里按岗位会话串行读取日志，`panelValue` 又串行等待 `liveTick`、`getRoleChatBySession` 与用量汇总。
- 优化：`panelSnapshot` 不再调用 `_parallelReadiness`，也不返回仅供显示的 `parallel` 字段（`status`、`claim`、`roleClaim` 的容量判断仍使用新鲜 git 就绪检查）；`getPanel` 的 `liveTick` / `getRoleChatBySession` / `collectRoleUsage` 改为 `Promise.all` 并行；`collectRoleUsage` 把本轮需要读取的 live/cold 会话去重后并行读取并沿用现有缓存。`configureSettings` 的 `parallel` 返回保持原样。
- 实测：同一 `mygame` 的 `panelSnapshot` 从约 170–185ms 降到首次约 13.7ms、后续约 3.4ms（本机 Node 直测）；完整面板还需叠加用量汇总与 schedule 服务耗时，现已并行化，Token 用量对有 `sessionId + session.seq` 的会话继续缓存。
- 测试：`test/parallel.test.mjs` 新增 `panelSnapshot` 不触发 git 就绪探测的回归用例；`npm run check` 全量 **129/129** 通过。原有并行设置/claim/集成测试仍通过。
- 文档：README、README.en、ARCHITECTURE 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: restart-required`、`restartReason: unmanaged-plugin`；当前 Desktop 进程未重启，重启 DSH 后使用新的加载路径。

## 9.16 首次加载慢的真正瓶颈：Token 用量冷扫描

- 用户澄清“首次加载很慢”。复核后确认 9.15 优化的是重复加载的 `panelSnapshot`，但首次 `getPanel` 的另外一段耗时才是主因：`collectRoleUsage` 首次要扫描项目里所有未归属的 `superteam-worker` 会话。`mygame` 当前有 55 个 worker 会话、压缩日志合计约 18.4MB；旧任务 `history` 没有 `workerSessionId`，`roleSessionIndex()` 只能认出 6 个岗位直聊会话，其余 50 个必须靠读取整份会话日志推断岗位并统计 token。
- 修复一（首屏解耦）：`getPanel` 支持 `include_usage:false`。Client 首次用该参数调用，Host 只做 `panelSnapshot` + 值班状态 + 岗位直聊绑定，不碰 `collectRoleUsage`；返回 `usage_pending:true`。Client 首屏立即可见（显示“Token 用量正在后台统计”提示），再异步调用 `getRoleUsage({sessionId})` 把结果合并进岗位行。`getRoleUsage` 是新的 Host RPC；`getPanel` 默认仍包含 usage，兼容旧调用。
- 修复二（用量快路径）：`collectRoleUsage` 现在优先读取 DSH `sessionProjections` 缓存中的 `tokenUsage` / `sessionStats` / `contextTimeline`（live 用 `getProjections`，冷会话用 `getProjectionsFromCache`），并用 PM 会话的 `subagentCatalog` 子代理名称（`plan-/dev-/qa-/audit-/bal-…`）把 50 个历史 worker 归属到岗位；只有投影缺失或无法映射时才回退到读会话日志。`mygame` 的 55 个投影缓存文件合计约 2.49MB（对比 18.4MB 压缩日志），本机直接读取/解析耗时约 88ms；真实 DSH 中投影由内存缓存提供。
- 仍然保留 9.15 的 `panelSnapshot` 去 git 探测、`panelValue` 辅助读取并行、`collectRoleUsage` 会话读取并行及 `sessionId + seq` 缓存；`status`/`claim`/`roleClaim` 的并行容量判断保持新鲜检查。
- 测试：`test/host.test.mjs` 新增 `getPanel include_usage:false` + `getRoleUsage` 用例、投影缓存归属旧 worker 且不读 `readSession` 的用例；`test/client.test.mjs` 新增首屏渲染与后台用量合并断言。`npm run check` 全量 **131/131** 通过。
- 文档：README、README.en、ARCHITECTURE 已更新。
- 发布：本轮 `plugin_manager set_bundle`（enabled true）返回 `application: applied`、`warnings: []`；本次已热加载，无需重启（若当前会话未刷新则手动刷新或重启一次）。

## 9.17 存储结构 v2：按任务拆分、索引化与迁移

- 用户授权直接优化存储、无需兼容旧格式，并接受后续手动迁移 `mygame`。代码验证后用户确认处理发布与迁移；2026-12-31 已实际迁移 `mygame`。
- 新结构：删除单体 `state.json`。每个任务写 `.super-team/tasks/<id>/task.json`（任务定义、当前流程状态、反馈、worktree、交付信息），历史写追加式 `history.jsonl`，集成成功/失败输出写任务 `artifacts/`，任务文件只记 `output_path`/`output_bytes`。`results` 不再保存，读取时由 history 重放；`changes` 与集成失败写 `rework_target`/`integration_failed`。
- 事件改为 `.super-team/events/YYYY-MM.jsonl` 按月追加；`roleSessionIndex()` 改读 `index/role-sessions.json`，`roleMemoryOrganizedSince()` 改读 `index/memory-organized.json`，正常读取不再扫描全量事件或任务历史。索引缺失时只在内存重建，读取路径不写文件。
- 记忆覆盖前写 `roles/<role>/memory-history/`，最多保留 5 版。已集成任务交付成功时自动移除其 worktree（保留分支/commit）；移除失败只记录 `worktree.cleanupError`，不回滚交付。
- 迁移：`src/storage-migration.mjs` + `scripts/migrate-storage.mjs`。支持 `--dry-run`，把旧 `state.json`/`events.jsonl` 移入 `.super-team/archive/legacy-v1-<timestamp>/`，外置集成输出、按月份拆分事件、建立索引，并用旧 `results` 校验 history 重放结果。`mygame` dry-run 通过：14 个任务、58 条 history、6 个集成产物、144 条事件；没有写入 `mygame`。在临时副本上实际迁移并通过 `TeamStore` 读取：14 个任务、6 个岗位、8 delivered / 5 pending / 1 needs_human；新任务文件+事件约 331KB（旧 state+events 约 394KB，含 53KB 外置集成日志），任务元数据约 72KB；主要收益是单任务增量写和不再重复保存 results。
- 实际迁移：`mygame` 已迁移，旧文件备份到 `.super-team/archive/legacy-v1-2026-12-31T10-52-38-365Z/`；额外备份在 `.super-team/archive/pre-v2-2026-12-31T10-44-14-433Z/`。迁移后 `TeamStore` 读取 14 个任务、6 个岗位、8 delivered / 5 pending / 1 needs_human；T0013 仍为 `needs_human`，其 worktree 保留。已移除 6 个已交付且已集成的 worktree（T0007/T0008/T0009/T0011/T0012/T0014，约 130MB），分支/提交保留。
- 发布事故与恢复：`plugin_manager set_bundle` 报 `HMR transactions cannot be nested`；临时改 profile manifest 曾让旧插件自动启动并在 `mygame` 生成 106 字节空 `state.json`、覆盖 `BOARD.md`。已停用插件、删除该空文件、重新生成看板；新账本 `tasks/`、`events/`、`index/` 未受影响。重启脚本在停止 DSH 后被一起结束（日志停在 `stopping DeepSeek Harness`），随后由用户重启 DSH；重启后再次清掉旧插件留下的 106 字节 `state.json` 并重建看板。
- 测试：新增 `test/storage.test.mjs`（3 项）和 `test/storage-helpers.mjs`；并行测试增加交付后 worktree 移除且分支保留断言；原测试改为读取任务目录/索引/月度事件。`npm run check` 全量 **134/134** 通过。
- 文档：新增 `docs/STORAGE.md`；README、README.en、ARCHITECTURE、cordis 提示已更新。旧 `state.json` 现在会报 `STORAGE_MIGRATION_REQUIRED`，必须先迁移。
- 发布：`plugin_manager set_bundle` 未能应用（HMR 嵌套事务）。改用 DSH 插件面板停用并刷新，把 `dsh-super-agent-team` 重新加入 desktop profile 的 `dsh.profile.bundles`，重启 DSH 后新代码加载。最终确认：`superteam-host` active；`mygame` 无 `state.json`/`events.jsonl`；`BOARD.md` 3971 字节；`tasks/` 14 个任务；Superteam 全局页与 PM 配置面板都能读取 14 个任务、6 个岗位和项目目标；旧插件未再生成 `state.json`。

## 9.18 任务修订号、CAS 与任务编辑

- 参考 DSH 自带 Agent Teams 的 `expectedRevision` 和 `team_task_update`，把任务一致性从“claim token + Host 串行锁”推进到“任务级 revision + 条件更新”。
- 任务 schema 升到 3；`task.json` 必须有 `revision`（从 1 开始）。`_saveState` 在任务元数据或 history 变化时自动递增；读取缺少 revision 的旧任务会直接报 `TASK_INVALID`，不做兼容兜底。
- 新增 `TeamStore.taskUpdate` 和 `superteam_task_update`：修改 pending / needs_human 任务的标题、目标、验收、上下文、优先级、写范围、依赖、模型覆盖、预算、记忆过滤；`steps` 仅允许未开始且无 history 的新 pending 任务修改；依赖必须存在、不能自引用、必须无环；active/delivering/ready_delivery/delivered 不可编辑。
- PM 的 `superteam_claim` / `complete` / `deliver` / `escalate` / `resume` 要求 `expected_revision`；`superteam_worker_control` 的 heartbeat/stop/retry 也要求；worker 的 `superteam_role_work(action="complete")` 要求 claim 返回的 revision。`superteam_status`、claim/complete 等返回 revision；不匹配统一 `TASK_STALE_REVISION`。
- 迁移工具现在同时支持 v1→v3 和 v2→v3：`migrateProjectStorage` 自动判断；v2 升级会把旧任务目录备份到 `archive/tasks-v2-<timestamp>/` 后给每个任务写入 `revision: 1` 和 `schemaVersion: 3`。`mygame` 临时副本升级验证通过，14 个任务 revision=1。
- 测试：新增任务修订号/CAS 与 `task_update` 用例、v2→v3 升级用例、PM 工具契约用例；现有 worker/dispatch 测试补 expected_revision。`npm run check` 全量 **137/137** 通过。
- 文档：README、README.en、ARCHITECTURE、STORAGE、cordis PM/worker 提示已更新。
- 发布与 mygame 升级：`mygame` 已从 task schema v2 升级到 v3（14 个任务，旧任务目录备份到 `.super-team/archive/tasks-v2-2026-12-31T11-31-28-189Z/`），`TeamStore` 读取 14 个任务、5 pending / 1 needs_human / 8 delivered，revision 均为 1。插件 manifest 已启用，用户重启 DSH 后新代码加载；最终确认 `superteam-host` active、全局 Superteam 页可读取 mygame 的 14 个任务/6 个岗位/项目目标，`state.json` 与旧 `events.jsonl` 均不存在，`BOARD.md` 3971 字节，worktree 只剩 T0013。

## 10. 临时测试环境与清理状态

- 隔离 Web 测试后台 job 已停止；端口 `52460` 已确认不再监听。
- 已关闭我们自己启动的 headless Chrome（CDP `Browser.close`）；没有动用户其他 Chrome。
- 本轮创建的临时 profile 与工作区已删除，目标路径均在 `%TEMP%\dsh-YsobOJ` 下：
  - `superteam-dsh-test-home-59b4feadcc1e4247aac1495edb8e1b2e`
  - `superteam-panel-workspace-0513005a87ac4f03b0ca4818e050cc16`
  - `superteam-panel-workspace-193ba5bea86e4766934633cccbd97455`
- 早前创建的临时目录记录：
  - `%TEMP%\superteam-dsh-test-home`（曾包含 `.credentials.yaml` 副本）
  - `%TEMP%\superteam-panel-demo`
  - `%TEMP%\superteam-chrome-profile`
  - 以及零散 JSON/MJS/screenshot 临时文件。
- 用户真实 `.dsh/.credentials.yaml` **未被修改**；临时副本已删除，今后测试若需真实模型请用用户明确授权的临时配置，测试完删除副本。
- 本轮没有重启或关闭 Desktop DSH。profile 链接到本插件目录，运行中的界面已显示 `superteam-panel`；本轮文件改动尚未通过正式 profile 重启验证。隔离 Web 的 Host RPC 流程已完成，浏览器视觉交互未完成；本地 WIP 仍未发布。

---

## 11. 常用复现命令

```powershell
# 插件单元测试
cd C:\Users\yuyu\Desktop\dsh-super-agent-team
node --test test/*.test.mjs

# 语法检查
node --check index.js
node --check preset.js
node --check client.js
node --check src/team-store.mjs
node --check src/tick.mjs

# 当前状态（不要误以为已提交）
git status --short --branch
git diff --stat
```

临时隔离 DSH Web 启动（重新测试需自行创建临时目录）：

```powershell
$testHome = Join-Path $env:TEMP 'superteam-dsh-test-home'
$env:DSH_HOME = $testHome
dsh --profile supertest --from-default-profile web --dump-config
dsh plugin --profile supertest add link:C:/Users/yuyu/Desktop/dsh-super-agent-team
dsh --profile supertest --no-open --host 127.0.0.1 --port 0
```

- 用 `scripts/dsh-api.mjs` 可以调用 `session/list`、`session/create`、`session/prompt`、`agentPresets/list` 等标准 DSH Remote API。
- Host 自定义 RPC 可直接 curl：
  - 先 `GET http://127.0.0.1:<port>/?token=<token>` 获取 cookie（会话 cookie jar）。
  - POST `http://127.0.0.1:<port>/superteam/<endpoint>`，`Content-Type: application/json`，body：
    `{"type":"client-request","rpcId":"1","method":"<endpoint>","payload":{"sessionId":"..."}}`
- 浏览器端之前用无头 Chrome + CDP 验证；临时脚本已清理，可按需重建（加载 token 的根 URL、等待页面、读取 `document.body.innerText`、查 `window.__DSH_BOOT__.entries`）。

---

## 12. 未完成事项清单（checklist）

- [x] 确认当前 Desktop 客户端已加载 `client.js`，slot 中有 `superteam-panel`。
- [x] 用隔离 Web Host RPC 验证面板读取、绑定、角色/模型保存、值班控制、写权限拒绝和接管流程。
- [x] 验证隔离 Web 的 `ctx.connection.rpc` Host 路由桥接；Desktop 当前 Client slot 已确认加载，实际点击操作仍待浏览器/UI 验证。
- [x] 静态 UX 审查后修复会话请求竞态、对话框键盘焦点、表单标签关联和 `delivering` 汇总显示。
- [ ] 在可用浏览器环境验证 DOM 点击、只读提示、明暗主题和窄窗口布局。
- [x] 补充 `panelSnapshot` / Host RPC 的自动化测试，共 30 项测试。
- [x] 更新 README / README.en / docs/ARCHITECTURE / locale 的面板描述和限制。
- [x] 更新 `docs/ARCHITECTURE.md` 的 Host RPC、Preset 工具插件和面板架构说明。
- [ ] 浏览器视觉交互验收后再评估是否提交或 push；远端稳定版仍是 `1149ca8`。
