# Super Agent Team

A reusable **DeepSeek Harness (DSH)** bundle that gives a project a small company of AI employees: permanent employee identities that can hold several roles, private long-term memory per employee, automatic handoffs, independent review and a durable SQLite task ledger. You talk only to the PM; the PM delegates work and returns the final result, evidence and any decisions that need you.

**Core model: one project = one long-lived PM headquarters session.** Create that session once for a project, then keep assigning work and asking questions in the same session. The PM keeps the project's ticket queue, employee memories, versions and delivery history, and can wake itself periodically to advance work or check for follow-ups.

Current version: `0.4.0`, targeting DSH `0.4.0-rc.1` and verified on `0.4.0-rc.2`. The repository is <https://github.com/yuyuaqwq/dsh-super-agent-team>. The full Chinese README has detailed historical verification records; this English file describes the current model.

## What it gives you

- **Employees are the identity layer**: every employee has a permanent UID (`E0001`…, never reused), a team-unique name (trimmed, NFKC-normalized, case-insensitive; renaming keeps the UID), one or more `roles`, a charter, an optional model, wake settings and an enabled flag. One employee can hold several roles (cross-role), and one role can have several employees. The PM is an employee too; the primary PM is selected by `office.pmEmployeeUid`.
- **Roles are capability groups**: `.super-team/config.json` stores only `{ name, assignable }` per role. Charters, models, wake settings, memory, direct chats and mailboxes live on employees and are stored in SQLite.
- **Private employee data by UID**: memory and its last 5 replacement versions, chat binding, mailbox messages and historical session ids belong to the employee UID, so moving or adding a role keeps the same memory. Different employees never share private data.
- **Unified tools: scripts and pipelines**: one entity with `kind=script` (single-file Node script) or `kind=pipeline` (ordered composition; steps may call scripts or other published pipelines). Both share id/version lifecycle, input JSON Schema, risk, per-employee UID grants, run audit and the single `superteam_tools` model entry. Pipelines have at most 8 steps and 5 nesting levels, pin step tool versions at publish time, and stop on the first failure. Models only call `list`/`describe`/`call`/`propose`; publishing, enable/disable, draft deletion and grants belong to the user.
- **Unified employee mailbox and wake gate**: user messages, tool grant/update/revocation notices and document share/update notices all land in `employee_mail`. The Host checks the mailbox locally before waking a seat, without an extra model call: `immediate` wakes immediately, `digest` is shown first on the next work wake, and `silent` never wakes. Unconfirmed required mail blocks claiming work. Work packets no longer list every granted tool; employees call `superteam_tools(action="list")` on demand and decide whether a notification is worth remembering. A read-only **Mailbox** tab lets the primary PM inspect every employee's mail and filter by read/unread and acknowledgement state.
- **Employee document library**: every employee owns a hierarchy of folders and documents; documents and folders must belong to an employee UID, and employees can manage only their own content. Documents are private by default and may be shared read-only with other employees. The primary PM panel has a Documents tab with an expandable employee/folder tree and editing/sharing on an employee's behalf; sharing or updating sends only a summary and resource reference to the recipient's mailbox, never the body.
- **New-employee onboarding mail**: employees added later receive one `employee_joined` mail (`digest`; it must be acked before the first autonomous claim and never wakes a seat by itself). It gives the employee's name, UID, roles, primary PM, and the entry points for `superteam_employee_chat`, `superteam_tools`, `superteam_documents` and `superteam_mailbox`. Initial team bootstrap and template batch creation do not send it. Long-term memory is updated only through tools, never through memory files in the project.
- **One long-term PM per project**: the first PM call binds the session as the headquarters (`office.json`) and renames it to `PM · <project name>`. Other sessions are read-only for team mutations.
- **Tickets, versions and autonomous iteration**: features, bugs, tasks, research, chores, epics and custom types are all tickets in the ledger. Versions reference real tickets through `ticket_ids`; activation never copies tickets; when every referenced ticket is delivered the Host creates one release-gate ticket. The `superteam` PM preset is the only user-facing entry; `superteam-worker` is the internal employee/worker preset and adds no extra DSH presets.
- **Two-level UI**: the panel and global page group employees by role (a cross-role employee appears under every role it holds); ticket and version rows show “role · employee”; filters cover both roles and employees. Employee details show profile, activity, work stats, charter, mailbox, records and memory.
- **Role management in the panel**: the primary PM can add, rename and toggle `assignable` for roles; deleting a role is refused while employees still hold it, while active version policies or undelivered tickets reference it, or when it is the PM/last assignable role.
- **Direct employee chats**: each employee except the primary PM has a persistent direct-chat window bound in SQLite `employee_chats`, titled with name, roles and project. Idle employees are chat-ready; a working employee can receive mailbox messages or be force-interrupted for a meeting. Chats use the employee's model and never change the task ledger.
- **Multi-employee meetings**: pick 2–5 employees; the PM hosts, temporary representatives speak in parallel using each employee's own charter, memory excerpt and recent records, and the PM writes the minutes. Active work is not interrupted unless confirmed.
- **Per-employee autonomous wake**: off by default; enabling requires that employee's direct-chat binding and is rejected for employees holding `pm`. An autonomous seat claims only steps the employee is eligible for, completes them with real evidence and cannot create tasks, change steps or deliver. The Host wakes only online, idle seats with executable work or pending `immediate` mail; `digest` mail is shown first on a work wake and `silent` never wakes. Required mail must be acked before claiming work; `every_minutes` (5–1440, default 30) is a cooldown/fallback.
- **Team templates**: six built-ins (General, Software Development, Game Development, Art, Quick Fix, Research); templates define role rosters, default workflows and default employee seeds. Applying a template never overwrites existing employees' charter, model, memory or chats; losing all roles disables an old employee but keeps its UID and private data.
- **Optional parallel safety**: after explicit user consent, 2–8 active tickets get separate git worktrees/branches, write-scope and serial resource locks, serial integration and a configured regression command; failures return the ticket to its branch or stop for a decision.
- **Proactive watch and budget safety**: `superteam_tick` attaches one recurring DSH schedule per PM session; task budgets, leases and worker control keep long runs bounded.

## Install

Requires DeepSeek Harness `0.4.0-rc.1` (or a compatible 0.4.x) with subagents and scheduled tasks enabled.

### From a local folder

Open DSH **Plugins**, add/install a plugin from a local directory and select this folder. On a non-managed CLI profile:

```bash
dsh plugin --profile <profile> add link:/absolute/path/to/dsh-super-agent-team
```

or install directly from GitHub:

```bash
dsh plugin --profile <profile> add github:yuyuaqwq/dsh-super-agent-team
```

The Desktop `desktop` profile is managed by Electron; install through the Plugins UI there. There is no build step and no runtime dependency. **After installing or updating, fully quit and reopen DSH**: Host RPCs, session presets, the client panel and worker injection all use the code loaded at startup. With a linked `link:` install, `plugin_manager` reports the Host row as `restart-required` (`unmanaged-plugin`) after files change; if the panel shows a Host-out-of-date notice, restart DSH.

## Global Superteam page and configuration panel

The left-sidebar **Superteam** entry opens a read-only project list discovered from the DSH workspace registry by `.super-team/config.json`. Each card shows PM liveness, watch state, ticket/role/employee counts; selecting a project shows basic info, and **Open PM panel** jumps to the primary PM session and expands the configuration panel. All writes stay in the primary PM session.

The configuration panel has **Overview / Tickets / Releases / Employees / Roles / Tools / Documents / Mailbox / Templates / Watch**:

Counts for Tools, Documents, Mailbox, Releases and Templates are fetched with lightweight aggregate queries when the panel opens, so their tab badges appear immediately; detailed lists, source, bodies and template contents are still loaded only when the corresponding tab is opened.

- **Employees**: a flat employee roster showing UID, name, role labels, status, model route, work stats and actions. Add/edit/disable employees, set unique name, multi-select roles, charter, model, wake and enabled state. Employee details show UID, name, roles, enabled state, model, wake, charter, activity, work stats, mailbox, current/recent tickets, work records and memory. Roles are not grouped into roster cards on this tab.
- **Roles**: only role capabilities, default workflow and the role list (name, id, assignable, employee count, edit/delete). Adding a role creates a default employee; deletion blocks show holders, unfinished tickets or active version policies. Charter, model, wake, memory, direct chats and mailboxes remain on employees and are not configured here.
- **Tools**: create/edit drafts by choosing a kind: script (inline source or `.mjs/.js/.txt` file, risk/timeout) or pipeline (pick published tools as ordered steps and write input template JSON; steps may call scripts or pipelines, max 8 steps/5 nesting levels). Inspect source or steps, input schema, confirm before publish/delete, enable/disable, tick employees to grant, and review latest 50 runs with kind output and per-step run ids. The primary PM can edit; other sessions view read-only.
- **Documents**: the left pane is an expandable **All employees → employee → folder → document title** tree, with **All employees** selected by default to show every document; employees and folders start expanded and can be collapsed level by level. Selecting an employee or folder filters the right pane, and a folder includes documents in its subfolders; selecting a document title opens a compact **document info box** (title, actions, owner, version, folder, read-only shares and last update) above a separate **Markdown reading panel**. The body is no longer nested inside the info card or capped at 560px; it scrolls with the panel as a whole and supports headings, lists, task checkboxes, code blocks, blockquotes, tables, links and images. Raw HTML is shown as text and unsafe links are not clickable; **Back to list** stays in the info box. The primary PM can create/edit/delete documents, create/rename/move/delete folders (max 5 levels), choose the owner in the create form, and choose share recipients; other sessions view read-only. Each document or folder belongs to exactly one employee, ownership cannot be changed after creation, and employee tools manage only their own content.
- **Mailbox**: read-only view of every employee's unified mailbox. Filter by employee and by **All / Unread / Read / Needs ack / Acked**. Collapsed messages show a summary preview; **Expand message** reveals the complete body, employee, type, source, wake policy, resource reference, created/read/ack timestamps and the stored payload. This tab never changes read or acknowledgement state and makes no model call.
- **Tickets**: search, status/type/role/employee/label/custom-field filters, list/board views, saved/shared views, safe board transitions, ticket details and comments. New tickets can assign a specific employee per step (`step_assignees`).
- **Releases**: autonomy state, version queue, ticket references, release gate, approval and release records.
- **Templates**: preview and apply diffs, save the current team as a template, duplicate/edit custom templates.
- **Watch**: inspect, enable, pause or remove the PM's scheduled watch.

## Tools

PM tools live only in the `superteam` preset. The main ones:

| Tool | Purpose |
|---|---|
| `superteam_status` | Read team state; first call binds the primary PM session and initializes the ledger. Returns tasks, employees, roles, parallel readiness and watch state. |
| `superteam_task_create` | Create a ticket. Supports `type`, `steps`, `reporter_role`, `reporter_employee_uid` (defaults to the primary PM), `assignee_roles` (extra co-assignee roles), `step_assignees` (employee UID or null per step), dependencies, write scopes, model overrides and `memory_filter`. |
| `superteam_task_update` | Edit a pending/needs-human ticket with `expected_revision` (reporter/assignee employees, step assignees, priority, dependencies and so on). |
| `superteam_claim` | Claim the next step; resolves one concrete employee: explicit `employee_uid` → `step_assignees` → the first non-autonomous enabled employee holding the role. Returns token, revision, work packet, `employee_uid`, employee model and worktree info. |
| `subagent` | Start the claimed employee worker with its configured model from the saved work packet. |
| `superteam_worker_control` | Inspect or control the active worker/seat (`status`, `steer`, `stop`, `retry`, `heartbeat`) by `employee_uid`. |
| `superteam_complete` | Report a step result (`done` / `changes` / `retry` / `blocked`), evidence and an optional employee memory note. |
| `superteam_deliver` | Write the final delivery report and finish the ticket. |
| `superteam_escalate` / `superteam_resume` | Stop for a concrete user decision and resume with the answer. |
| `superteam_memory` | Read, search, append or replace one employee's private memory; omit `employee_uid` for the primary PM. |
| `superteam_role_config` | Manage role capabilities only (`list` / `set`: role id, name, `assignable`). Rejects charter/model/codename/wake fields. |
| `superteam_employees` | Manage employees (`list` / `set` / `set_primary_pm`: UID, unique name, cross-role `roles`, charter, model, wake, enabled). |
| `superteam_tools` | Unified tool entry: `list` returns granted tools with kind; `describe` returns kind, instructions, input schema and script contract or ordered step templates; `call` runs a script or pipeline with JSON `input` and returns bounded summary/data/artifacts/run_id (pipelines also return per-step run ids); `propose` submits a draft (script uses `source`/`entry_path`; pipeline uses `steps`). Drafts are not callable; publishing, enable/disable, draft deletion and grants remain primary-PM panel/user only. |
| `superteam_mailbox` | Check and process the unified employee mailbox: `list` returns unread/pending-ack counts and the latest 50 messages; `read` inspects one message and marks it read; `ack` marks it processed and appends to the employee's memory only when `memory_note` is supplied. Direct chats and autonomous seats use the chat binding; PM-dispatched workers pass `claim_token`. |
| `superteam_documents` | Manage your own employee documents and folders: `list` browses the current folder or `scope="shared"` shows documents shared with you; `read` pages the body (shared documents are read-only); `create`/`update`/`delete` maintain documents; `share` sets read-only recipients; `folder_create`/`folder_update`/`folder_delete` manage up to 5 folder levels. |
| `superteam_team_settings` | Parallel settings (`max_parallel_workers`, `integration_command`, ...). Only on explicit user request. |
| `superteam_team_template` | List, preview or apply templates; save the current team as a template. |
| `superteam_tick` | Manage the project watch schedule. |
| `superteam_autonomy` / `superteam_version` | Autonomous-iteration grants and version lifecycle. |
| `superteam_ticket` / `superteam_ticket_fields` / `superteam_ticket_types` | Query/comment/close/reopen tickets, manage custom fields and ticket types. |
| `superteam_adopt_session` | Move the PM headquarters to a new session only after explicit confirmation and with no active tasks. |

Employee-bound tools (only in a session bound to that employee's direct chat): `superteam_employee_chat(action="read" | "remember" | "replace_memory")`, `superteam_employee_work(action="claim" | "complete")` and `superteam_ticket_submit`. They always operate on the bound employee UID. Autonomous seats use the same tools for one eligible step per wake; direct chats cannot claim, complete, deliver or mutate the ledger.

`superteam_mailbox`, `superteam_documents` and `superteam_tools` use the bound employee in direct chats and autonomous seats, and require `claim_token` when called by a PM-dispatched task worker. `superteam_mailbox` is the only way to clear the claim gate, and only an explicit `ack(memory_note=...)` writes to the employee's memory; `read` only marks a message opened. `superteam_documents` can manage only the caller's own folders and documents, supports up to 5 folder levels and paged reads, and shares documents read-only with other employees; sharing/updating sends mailbox references without the body. `superteam_tools` exposes only published tools granted to that employee and permits draft proposals, never publishing or grants.

## Memory

- **Isolation**: memory belongs to the employee UID; a cross-role employee shares one memory across its roles. Stored in `.super-team/ledger.sqlite` (`employee_memory`, `employee_memory_history`).
- **Automatic write**: workers return a `MEMORY:` line; PM saves it through `superteam_complete(memory_note=...)`, or via `superteam_deliver` for its own memory. Direct-chat writes happen only when the user explicitly asks.
- **One record, not a file**: each employee's long-term memory is one logical row in SQLite `employee_memory` (versions are in `employee_memory_history`); there is no freely editable `memory.md` or memory directory. Employees update it only through `superteam_employee_chat`, `superteam_memory`, `superteam_complete` and related tools. Prompts, onboarding mail and work packets explicitly forbid creating, reading or editing memory files/directories. Longer, classified or shareable notes belong in `superteam_documents`.
- **Automatic injection**: the next work packet includes an excerpt of that employee's memory (default 1600 chars; `memoryExcerptChars` up to 5000; PM excerpt up to 12000). The full memory, decisions, review feedback and upstream results stay in the read-only handoff file.
- **Compaction**: oversized memory sets `needs_compaction`; replacement keeps at most five previous versions. The panel's **Reset context & tidy memory** button first writes back tidied memory, then creates a fresh session and rebinds/archives the old one; it refuses when the PM has active/delivering tasks or the write-back fails.
- **Safety**: memory is plain data in the project ledger; never store secrets, private data or hidden reasoning.

## Files in a project

```text
.super-team/
  ledger.sqlite                 tasks, task_history, task_comments, versions, events,
                                employees, employee_roles, employee_memory,
                                employee_memory_history, employee_chats,
                                employee_mail, employee_documents,
                                employee_document_folders, employee_document_shares,
                                employee_sessions, team_tools, team_tool_grants,
                                team_tool_runs
  config.json                   project, role capabilities (name/assignable), ticket_types, iteration settings
  office.json                   PM headquarters binding, primary PM employee UID, tick mirror
  BOARD.md                      generated read-only board
  task-views.json / ticket-fields.json / iteration/state.json
  handoffs/Txxxx/               full dispatch context and prompts
  deliveries/Txxxx.md           final delivery reports
  meetings/<id>.md              meeting transcripts
  worktrees/Txxxx/              parallel task worktrees
  tasks/Txxxx/artifacts/        integration logs and artifacts
  versions/Vxxxx/release.md     release records
  archive/json-ledger-<ts>/     archived old JSON ledger metadata
  archive/employee-model-<ts>/  archived old roles/, index/, config.json
```

`BOARD.md` is generated. Never edit `ledger.sqlite` or `BOARD.md` by hand; use the `superteam_*` tools.

## Migration

Run the one-shot migration from the plugin repository against the project root:

```bash
node scripts/migrate-to-sqlite.mjs <project-root> --dry-run
node scripts/migrate-to-sqlite.mjs <project-root>
```

It imports the old JSON task ledger if needed, then migrates the role model to employees: each old role becomes a default employee (old codenames are used when present; missing ones get generated unique names), carrying over charter, model, wake, memory, memory history, chat binding, mailbox, role session history and memory-organized receipts. Tasks, task history, active claims, reporters/assignees and step assignees get employee UIDs/names; old `roles/`, old index files and the old config are archived to `.super-team/archive/employee-model-<timestamp>/`. Re-running returns `already_migrated`. Run a backup and `--dry-run` before migrating real projects.

## Safety and limits

- The plugin creates `.super-team/`, binds the PM headquarters, maintains state-machine/evidence/failure budgets and enforces primary-PM-only mutations. Direct chats cannot modify tasks, roles, employees, watch or headquarters.
- Employee-bound tools and autonomous seats cannot deliver, change steps/priority, create tickets or mutate other employees.
- The Host can wake only employees whose direct-chat seats are online; after a DSH restart, open the chat once to bring the seat back. One employee cannot claim two seat steps concurrently.
- Parallel mode requires a git root, a clean main worktree outside `.super-team`, and `integrationCommand`; otherwise claims fall back to serial mode. Forced meetings and stops are hard interrupts and never roll back partially written files.
- Token usage is read from provider-reported session logs and split by employee sessions; it is observability data, not a billing statement.
- Models must exist in DSH Models with valid credentials; the plugin does not configure provider keys.

## Verify

```bash
npm run check
```

As of 2027-01-01, `npm run check` passes **255 tests**: syntax checks plus ledger/state machine, autonomous iteration and versions, ticket types/fields/colors, multi-assignee and employee assignment, employee UID/name/cross-role/step-assignee rules, employee migration and archival, unified tools for scripts and pipelines (non-callable drafts, publish/disable/revoke, per-employee and claim-token identity, nested pipelines, data passing, version pinning, grants, failures, panel and run audit, input/output contract and bundled examples), Host RPCs and permissions (including instant tab counts), templates, direct chats/meetings/unified employee mailbox and wake gate/new-employee onboarding mail/employee document library with direct tree reading, Markdown rendering, separated info/body panels, employee ledger guard and workspace-write boundary/mailbox viewer with expanded full mail/autonomous wakes, client structure (32 tests), storage and real temporary-git parallel/integration/lease/budget tests.

The shared tool library was added on 2027-01-01: SQLite schema v3 adds `team_tools` (immutable source/schema/metadata per `tool_id, version`), `team_tool_grants` (`employee_uid × tool_id`) and `team_tool_runs` (audit without raw input). `src/tool-library.mjs` validates JSON Schema input and runs single-file Node ESM in a child process with a minimal environment, 64KB stdout limit, 30s default timeout and bounded return data. PM and employee presets expose only `superteam_tools`; models have no publish, enable/disable or grant action. New Host endpoints and the Tools tab require a full DSH restart and have not yet been clicked through live after that restart.

Panel split and examples (2027-01-01): the old Team tab is split into **Employees** and **Roles**; the Tools tab contains only tool drafts, published tools, grants and run records. `src/example-tools.mjs` and `scripts/seed-example-tools.mjs` provide four examples (`text_stats` read-only all employees, `json_summary` read-only primary PM, `workspace_files` read-only primary PM, `note_append` write, ungranted by default). The current project was backed up to `Desktop\\superteam-backups\\20270101-123011-before-example-tools` and seeded with all four. `text_stats` was run successfully (run #1); the ungranted `note_append` returned `TOOL_NOT_GRANTED` and was audited. The client changes need a DSH restart/reload to take effect.

Mailbox gate and on-demand tools (2027-01-01): work packets no longer list all granted tools; they carry pending mailbox summaries and a `superteam_tools(action="list")` hint instead. The Host checks the mailbox before waking a seat: `immediate` mail wakes even without work, `digest` mail is shown first on a work wake, and `silent` mail never wakes. Required mail (`requires_ack` or unread `immediate`, excluding `silent`) blocks `employeeClaim` with `MAILBOX_PENDING` until acked; reading without acking still blocks. `digest` updates with `requires_ack=false` remain work-packet context without blocking. Employees use `superteam_mailbox` `list`/`read`/`ack`; an `ack` writes to memory only when the employee chooses to supply `memory_note`. Tool grants/updates/revocations send `tool_granted`/`tool_updated`/`tool_revoked` mail to affected employees only; update notices are deduplicated per version.

Employee documents (2027-01-01): documents and nested folders always belong to one employee UID. The root has an empty folder id; folders use `F0001` ids, documents use `D0001` ids, sibling folder names and same-folder document titles are unique per owner, folders can nest up to 5 levels, and only empty folders can be deleted. Bodies are capped at 120,000 characters; `superteam_documents.action="read"` pages them with `offset`/`max_chars` in Unicode code points (default 12,000, maximum 40,000). Sharing is read-only and never copies a document: recipients list it with `scope="shared"`, read the body, and cannot update, delete or reshare it. New shares send `doc_shared`; actual updates send `doc_updated`; both are `digest`, require no ack, contain only title/owner/version/folder path/resource reference and never the body, and versioned update notices are deduplicated. Employees manage only their own documents through `superteam_documents`; the primary PM panel can manage documents on behalf of any employee, while the PM tool itself cannot edit another employee's document. Short lessons stay in private memory; durable, classified or shared material belongs in documents.


The current project and `mygame` were migrated on 2027-01-01 after full backups:

- Current project: 6 employees (棠梨/E0001 PM, 橘安, 溪石, 北辰, 云杉, 木槿) kept from old codenames; 14 tickets, 45 history entries, 5 versions and 121 events preserved; all 14 tickets have reporter/assignee employee fields and every history entry has an employee UID/name.
- `mygame`: 6 employees (鹿角/E0001 PM, 听澜, 海盐, 霜降, 山茶, 栗子); 14 tickets, 58 history entries, 0 versions, 144 events; 3 direct-chat bindings (听澜/海盐/山茶) and 6 session-index entries preserved.
- Both configs are now `schemaVersion: 2` with only `name`/`assignable` on roles; old `roles/` and index files are archived and a second run returns `already_migrated`.

The employee-model Host/client/preset changes require a full DSH restart. The new role-management UI and the employee details were checked by structural tests and Host tests, but not yet by live UI automation on the restarted Desktop profile.

Unified tool model (2027-01-01, replacing the earlier separate tools/pipelines implementation): `team_tools` now has `kind=script|pipeline`, schema v5; the old `team_pipelines` tables, `src/pipeline-library.mjs`, `src/example-pipelines.mjs`, the separate `superteam_pipelines` model tool and the Pipelines tab were removed. A single `superteam_tools` entry and a single Tools tab handle both kinds; pipeline steps `{tool_id, input}` may reference scripts or other published pipelines, pin child versions at publish, derive risk/depth recursively (max depth 5, max 8 steps), and stop on first failure. Grants are unified by tool_id; a pipeline grant authorizes its fixed step tools, while calling a script directly still needs that script grant. Runs use one `team_tool_runs` table with `kind` and `steps`. The current project was backed up to `Desktop\superteam-backups\20270101-132116-before-unified-tools`, old example rows were cleared and 4 scripts + 2 pipelines were re-seeded; `text_stats_json` ran successfully and nested pipelines are covered by tests. `npm run check` passes 232 tests. A full DSH restart is required.

Unified employee mailbox and wake gate (2027-01-01): SQLite schema is now v6; `employee_inbox` was removed and `employee_mail` added (source, type, resource reference, summary, `wake_policy`, `requires_ack`, dedupe key, read/ack timestamps). Tool grant/update/revocation notifications are delivered only to affected employees; `superteam_mailbox` provides `list`/`read`/`ack` and writes memory only when `memory_note` is explicitly supplied. The Host checks the mailbox locally before waking a seat (`immediate` wakes immediately, `digest` accompanies work wakes, `silent` never wakes), and unacked required mail blocks `claim`; `read` alone cannot clear the gate. Work packets keep mailbox summaries and an on-demand `superteam_tools(action="list")` hint instead of listing all granted tools. `test/mailbox.test.mjs` adds 3 tests and the old work-packet/inbox assertions were updated; `npm run check` passes **235 tests**. The current project was backed up to `Desktop\superteam-backups\20270101-134307-before-mailbox` (134 files, matching `ledger.sqlite` hash, 0 old inbox rows), then upgraded: schema=6, `employee_mail` created, legacy inbox removed; all 6 unified example tools, 14 grants, 3 runs, 6 employees, 14 tickets and 182 events were preserved, and the empty PM mailbox listed successfully. The still-running old Host temporarily recreates legacy `employee_inbox`/`team_pipelines*` tables; a new process drops them again. A full DSH restart is required before using the mailbox, and employees should not be messaged before that restart because the old Host may write to the legacy table that the new code will drop.

Employee document system (2027-01-01): SQLite schema v7 adds `employee_document_folders`, `employee_documents` and `employee_document_shares`; `superteam_documents` provides `list`/`read`/`create`/`update`/`delete`/`share` and folder create/update/delete. Documents and folders belong to one employee UID, folders nest up to 5 levels, bodies are capped at 120,000 characters, reads are paged, and sharing is read-only without copying the document. Sharing/updating sends `doc_shared`/`doc_updated` digest mail containing only title/owner/version/path/resource reference, never the body; the primary PM panel has a Documents tab for browsing by employee/folder and managing on any employee's behalf, while other sessions are read-only. `test/documents.test.mjs` adds 3 tests, plus one Host document RPC test and one client document-page test; `npm run check` passes **240 tests**. The current project was backed up to `Desktop\superteam-backups\20270101-140241-before-documents` (134 files, matching `ledger.sqlite` hash, schema 6 before migration), then upgraded: schema=7, the three document tables created and the library is empty; 6 employees, 6 tools, 14 grants, 3 runs, 14 tickets, 182 events and 0 mail were preserved. The old Host may temporarily recreate legacy `employee_inbox`/`team_pipelines*` tables or write schema_version back to 6; a new process restores them. A full DSH restart is required before using documents and employee mail.

New-employee onboarding and memory boundary (2027-01-01): later explicit employee additions and default employees created when a new role is added receive one `employee_joined` mail (`digest`, `requiresAck=true`; it blocks the first autonomous claim but never wakes a seat without work). Initial team bootstrap and template batch creation send none. The mail gives name, UID, roles, primary PM, the entry points for tools/documents/mailbox, and the memory rule, without a full resource catalog or historical backfill; updating an employee never resends it. Long-term memory is explicitly one SQLite `employee_memory` row per employee, not a file; PM/employee prompts, onboarding mail, handoffs and work packets forbid creating, reading or editing `memory.md` or memory directories, and send longer, classified or shareable notes to documents. `test/onboarding.test.mjs` adds 1 test; `npm run check` passes **241 tests**. No schema change (still v7) and no data migration are required.

Instant tab counts (2027-01-01): Host adds the read-only `getTabCounts` endpoint, which returns aggregate counts for current tools, documents, versions and templates (six built-ins plus custom entries) without reading tool sources/steps, document bodies, version details or template bodies. The client requests it in parallel with panel data on open, so tab badges appear immediately; once Tools, Documents, Releases or Templates are opened, their live loaded data supplies the count. `npm run check` still passes **241 tests**; no schema change or migration is required.

Document owner filter (2027-01-01): Owner becomes a view filter instead of a required first step. The default is **All employees**, listing every employee's documents with owner and folder path; selecting one employee enables that employee's folder navigation. The create-document/create-folder forms select the owner, and ownership cannot be changed after creation; creating or editing a document from the All view keeps that view. The project was seeded with 6 folders, 6 sample documents across 4 employees and 6 read-only shares, producing 6 `doc_shared` mailbox notices; backup at `Desktop\\superteam-backups\\20270101-144347-before-sample-documents`. `npm run check` passes **241 tests**; no schema change. A full DSH restart is required to see the new filter UI.

Document tree navigation (2027-01-01): the Documents tab now uses an expandable **All employees → employee → folder** tree on the left and shows the current path, document list and detail on the right. Selecting an employee or folder filters the list, and a folder includes documents in all descendant folders; employee nodes start expanded and folders can be expanded level by level. The create/edit forms choose the owner, and creating a folder selects and expands its path; ownership remains immutable. `npm run check` passes **241 tests**; no schema change. A full DSH restart is required to see the tree UI.

Tools rename and mailbox viewer (2027-01-01): the **Tools** tab is now **工具** in Chinese (two characters, aligned with Documents and Mailbox), and its Chinese labels use "tools" instead of "tool library". A read-only **Mailbox** tab uses Host `getMailboxView` to show every employee's mail, with employee and **All / Unread / Read / Needs ack / Acked** filters, plus employee, type, source, wake policy, resource reference, summary and read/ack timestamps. It never changes employee state or calls a model. `getTabCounts` now includes `mail` and shows its badge on first render. A client mailbox-view assertion was added; `npm run check` passes **242 tests**; no schema change, full DSH restart required.

Document tree direct reading and expandable mail (2027-01-01): employee and folder nodes now show document titles and start expanded; selecting a title synchronizes its employee/folder path and shows the full document body directly on the right instead of below the list, with **Back to list** to return. Mailbox cards collapse to a summary preview; **Expand message** reveals the complete body, metadata (type, source, wake policy, resource, created/read/ack timestamps) and stored `payload`, with expansion retained per message. Two client tests were added and the Host document test validates the full summary and payload; `npm run check` passes **244 tests**; no schema change, full DSH restart required.

Markdown document rendering (2027-01-01): the document body switches from `pre` plain text to a zero-dependency, in-client safe Markdown renderer covering headings, bold/italic/strikethrough, inline code, fenced code blocks, blockquotes, nested ordered/unordered lists, task checkboxes, tables, horizontal rules, links and images. Raw HTML stays text, links allow only http/https/mailto and in-page anchors, and images allow only http/https. Five behavioral tests in `test/markdown.test.mjs` cover rendering, script non-execution, raw HTML staying text and unsafe links being non-clickable; the client document assertions were extended. `npm run check` passes **249 tests** (32 client structure tests, 5 Markdown renderer tests); no schema change, full DSH restart required.

Document info and reading panel separation (2027-01-01): the reading view now uses two independent boxes. A compact info box at top keeps breadcrumbs, title, ID/version, actions, owner, folder, shares and last update; below it a standalone `.st-md` Markdown panel spans the full right column and is no longer nested inside the info card. The 560px inner height cap is removed so the whole panel scrolls; body text is 14px with 1.8 line-height and roomier code blocks/tables; the document tree is narrowed from 270px to 240px to give reading more width. Client document assertions were extended; `npm run check` passes **249 tests**; no schema change, full DSH restart required.

Employee ledger guard and workspace-write boundary (2027-01-01): both the PM and worker presets register a `ctx.tools.guard` rejecting file-tool access to `ledger.sqlite*`. Worker sessions are forced to `sandbox/mode: workspace-write` when the agent is created or resumed, and the guard requires file-tool writes and shell workdirs to stay inside the employee session cwd; workers also cannot access `.super-team` control files, other worktrees, or team files outside handoffs/their own worktree, and shell commands mentioning `.super-team` or `ledger.sqlite` are denied. Only handoffs and the worker's own worktree are allowed. The PM can still edit non-ledger configuration. Reads outside cwd still pass through under `workspace-write` except for protected team files, and DSH may allow platform temp areas. Parallel tasks have their own worktrees; serial tasks and employee direct chats currently share the project root as cwd. Six guard tests cover the policy; shell text checks remain guardrails, not a complete OS isolation boundary (separate accounts, containers or a database service are required for that). `npm run check` passes **255 tests**; no schema change, full DSH restart required. Verified in an isolated DSH runtime with a real `superteam-worker` agent: `workspace-write` took effect, file/shell writes inside cwd succeeded, writes outside cwd and ledger/control-file access were denied; the temporary profile and workspace were then removed. Employee tools now use an explicit default-deny allowlist: `cua_run_code` injected by the DSH base may still appear in the visible tool list but returns an employee-tool-unavailable error when called. `superteam_tools` only runs user-reviewed and published shared tools under Host permissions, as the intentional cross-directory tool path.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/STORAGE.md](docs/STORAGE.md) and [docs/ITERATION.md](docs/ITERATION.md) (Chinese) for detailed design and [README.md](README.md) for the full Chinese documentation and historical verification records.
