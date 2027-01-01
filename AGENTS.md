# 项目协作约定

- 修改 SQLite 写入时，不要把超过约 10 个 `?, ?, ...` 连续占位符直接写进源码：`commandcode` 上的 `deepseek-v4.1-flash` 会把长占位符序列误判为 repetition 并中断流。优先使用 `src/sqlite-ledger.mjs` 的 `writeLedgerRow()` 动态生成占位列，或使用命名参数 / 每行一个 `?`。
- SQL 表名和列名只能来自代码内常量或已校验白名单，不能把模型输入直接插入 SQL 文本。
- 共享工具的模型侧入口只有 `superteam_tools`（`list` / `describe` / `call` / `propose`）；发布、启停、删除草稿和员工授权只由主 PM 面板的 Host 端点完成，不要把这些动作暴露给 PM 或员工工具。
- 不提交未跟踪的 `pelican-bicycle.svg`。
