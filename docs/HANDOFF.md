# 交接文档：超级团队配置面板（WIP）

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

---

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
