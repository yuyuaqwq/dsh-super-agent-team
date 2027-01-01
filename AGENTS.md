# 项目协作约定

- 修改 SQLite 写入时，不要把超过约 10 个 `?, ?, ...` 连续占位符直接写进源码：`commandcode` 上的 `deepseek-v4.1-flash` 会把长占位符序列误判为 repetition 并中断流。优先使用 `src/sqlite-ledger.mjs` 的 `writeLedgerRow()` 动态生成占位列，或使用命名参数 / 每行一个 `?`。
- SQL 表名和列名只能来自代码内常量或已校验白名单，不能把模型输入直接插入 SQL 文本。
- 共享工具的模型侧入口只有 `superteam_tools`（`list` / `describe` / `call` / `propose`）；发布、启停、删除草稿和员工授权只由主 PM 面板的 Host 端点完成，不要把这些动作暴露给 PM 或员工工具。
- 员工通知统一走 `employee_mail` 与 `superteam_mailbox`（`list` / `read` / `ack`）；Host 唤醒前本地查信箱，未确认邮件阻止 `claim`，`digest` 不单独唤醒。不要恢复工作包的全量工具清单注入；员工只在 ack 时主动填写 `memory_note` 才记入记忆。
- 员工文档统一放在 `employee_documents` / `employee_document_folders` / `employee_document_shares`，文档和文件夹必须归属员工 UID；员工工具 `superteam_documents` 只能管理自己名下的内容，分享只读且不复制文档。文档共享/更新只投递 `doc_shared` / `doc_updated` 摘要邮件，不把正文放进邮件；主 PM 面板可代员工管理。
- 后续新增员工（显式新增或新增岗位补的默认员工）发一封 `employee_joined` 入职信（`digest` + `requiresAck=true`；初始建团队和模板批量创建不发）；长期记忆是 SQLite `employee_memory` 中每人一条逻辑记录，不是文件，提示词/入职信/工作包都禁止直接创建或修改 `memory.md`、记忆目录等文件，只能通过员工工具更新，较长内容写入文档。
- 主 PM 面板页签数量要来自轻量统计（Host `getTabCounts`），不要在打开面板时为显示数量而加载工具源码/步骤、文档正文、版本详情或模板正文；详情仍在进入对应页签时加载。
- 不提交未跟踪的 `pelican-bicycle.svg`。
