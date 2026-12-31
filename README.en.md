# Super Agent Team

A reusable **DeepSeek Harness (DSH)** bundle that gives a project a small company of AI roles: fixed job descriptions, private long-term memory per role, automatic handoffs, independent review and a durable task ledger. You talk only to the PM; the PM delegates work and returns the final result, evidence and any decisions that need you.

**Core model: one project = one long-lived PM headquarters session.** Create that session once for a project, then keep assigning work and asking questions in the same session. The PM keeps the project's task queue, role memories and delivery history, and can wake itself periodically to advance work or check for follow-ups.

Current work version: `0.4.0`, targeting DSH `0.4.0-rc.1`; the new v0.4 UI was verified on DSH `0.4.0-rc.2`. Long-lived PM workflows, scheduled wake-ups and per-role model routing have real-model verification. Both the in-session configuration panel and the global Superteam sidebar page are visible in the current Desktop UI, and the global page passed UI-automation interaction checks. Isolated Web Host RPC checks passed for panel reads, binding, role/model saves, scheduled-watch controls, secondary-session write rejection and adoption. Screenshot-level visual comparison, light/dark themes and narrow-window layout remain unverified.
Repository: <https://github.com/yuyuaqwq/dsh-super-agent-team>

## What it gives you

- **One long-term PM per project**: on first use the PM session is bound as the project's headquarters (`office.json`) and renamed to `PM · <project name>`. Other sessions cannot mutate the team ledger.
- **Ongoing task intake**: every request you send in that same session becomes a queued task; the PM delivers finished tasks and keeps going through already-assigned work.
- **Configurable roles**: PM, planner, balance/numerics, developer, tester, auditor, plus custom roles.
- **Per-role model routes**: each role can specify its own `provider / model / reasoning_effort`; omitted models inherit the PM model.
- **Private role memory**: `.super-team/roles/<role>/memory.md`, shared across sessions in the same project and isolated between roles and projects.
- **Event-driven handoffs**: when a worker finishes, DSH wakes the PM; the PM claims the next step and dispatches the next role automatically:
  `planner -> developer -> tester -> auditor -> PM delivery`.
- **Independent verification**: tester/auditor workers must supply real files/commands/test evidence; rejected work goes back to development with the evidence attached.
- **Human gates**: repeated failures or real blockers stop the task with one concrete question; your answer resumes the flow.
- **Proactive scheduled check-ins**: after you explicitly ask for long-term follow-up, the PM attaches one recurring DSH schedule to this long-lived PM session through `superteam_tick`. It advances ready work; when there is nothing to do it closes briefly without creating tasks.
- **One active task per project by default**: the safe default serializes work; optional parallel mode is described below.
- **Durable state**: board, task state, step evidence, feedback and delivery reports survive restarts.
- **PM as your only interface**: only decisions, real blockers and final deliveries reach you.
- **Built-in configuration panel**: open it below the conversation composer to inspect the project, primary PM, roles and models, scheduled watch and task queue. The primary PM session can edit roles, adopt the headquarters and manage the watch; other sessions are read-only. If a workspace has no team ledger yet, the panel offers **Quick-create team** to create and bind a superteam PM session in one click.
- **Global Superteam sidebar page**: the Superteam entry in the left sidebar lists every workspace in the current DSH profile that has an initialized `.super-team/` ledger and shows only basic project information (goal, workspace, PM status, role/ticket counts, decisions waiting, autonomy state and last update). Open PM panel jumps to the matching primary PM session and automatically expands the configuration panel; all detailed views and actions stay there.
- **Team templates without extra DSH presets**: six built-in rosters (General, Software Development, Game Development, Art, Quick Fix, Research). Quick Fix keeps a separate tester; Research is a single-role planning flow. Duplicate one as a custom template, save the current team as a template, edit roles and the default flow. DSH keeps exactly the same two presets.
- **Direct role chats**: every specialist role can have its own persistent conversation window without going through the PM, using no PM context. The window reads that role's own long-term memory, work records and verification evidence and adds no DSH preset. Direct chat opens only while the role is idle; when it is working you can leave a message or confirm a forced meeting.
- **Multi-role meetings**: use **Convene** in the Superteam panel to choose 2–5 roles; the PM hosts, temporary role representatives speak in parallel, and the PM prepares the minutes. Active work is not interrupted by default; you can opt into force-interrupting working roles before the meeting.
- **Optional codename**: every role can have a project-unique display name such as “Qinghe”, used in direct-chat titles and UI labels. It is generated randomly when omitted and never changes the stable role id or function name.
- **Per-role autonomous wake**: a role can be enabled individually. The Host wakes its seat only when it is that role's turn, the seat is idle and an executable step exists; the seat claims and completes its own step, but cannot create tasks, change steps or deliver. The interval is only a cooldown/fallback, and idle checks do not call the model. Off by default and requires an existing direct-chat binding to enable.
- **Version plans and autonomous iteration**: after one user grant, versions run on a queue. Activating a version materializes each item as an ordinary task; the Host auto-creates a release-gate task after the last item is delivered; a delivered gate moves the version to `release_ready`, then the PM writes a release record and marks it released before moving on. The default `queue_only` mode executes planned versions; opt-in `goal_autonomous` lets the PM propose the next version only when the queue is empty. Built-in presets are `on_ready`, `weekly_7d` (minimum 7 days between releases) and `milestone_gate` (human release approval). Supports pause/resume, budget limits, watchdog pauses and cancellation. The plugin-level “released” state is not push/deploy. See [the design](docs/ITERATION.md).
- **Ticket layer**: tasks can carry a `type` (feature/bug/task/research/chore/epic), `severity`, `labels`, `parent_id`, informational `relations` (`relates_to` / `duplicates`) and a `resolution`. `superteam_ticket` gets/lists tickets (including closed ones), appends/reads comments, closes an ordinary pending ticket with a resolution, and reopens a ticket closed this way. Version-owned tasks can only be closed by the version workflow; execution blocking remains `depends_on`. The primary PM panel is the authoritative ticket view: it supports type/label filters, a list/status-column board switch, saved filter views (which can be moved up/down), and a ticket detail dialog with comments and activity. The primary PM's board supports dragging a card to a target column or using the per-card Move menu: Pending can be escalated to Needs human (with a question and optional options) or closed (choosing a resolution); Needs human can be answered and continued (Pending or Ready delivery) or closed when not a delivery-ready gate; a ticket-closed Cancelled ticket can be reopened. Version-owned tickets cannot be closed or reopened from the board; Active/Delivering/Ready delivery/Delivered columns are workflow-controlled and reject direct moves. Board moves call the primary-PM-only `ticketTransition` RPC with revision CAS. Custom fields (text/number/date/checkbox/select) can be defined by the primary PM through the panel or `superteam_ticket_fields`, stored in `.super-team/ticket-fields.json`; task values are set through `custom_fields` or the detail dialog, shown as badges, and matched by keyword search.
- **Optional parallel safety**: after an explicit user request, `superteam_team_settings` can enable 2–8 active tasks. Each task gets its own git worktree/branch; write scopes and tester/auditor resources are locked; finished tasks are merged serially and the configured integration regression command must pass before delivery. Failures return to the task branch or stop for a decision. Non-git projects, a dirty main worktree or a missing regression command fall back to the serial mode.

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

The Desktop `desktop` profile is managed by Electron; install through the Plugins UI there. There is no build step and no runtime dependency. After installing or updating, fully quit and reopen DSH: Host RPCs, session presets and the browser panel all use the code loaded at startup. In a linked `link:` install in the desktop profile, plugin_manager reports the Host row as `restart-required` (`unmanaged-plugin`) after files change, so a running process does not switch to new RPCs automatically; if the Tasks tab shows the Host-out-of-date notice, restart DSH. If the preset does not appear in a new session, restart DSH once.

## Global Superteam sidebar page

The **Superteam** entry sits below **Memory Palace** in the left navigation, remains as an icon in the collapsed rail, and follows DSH's pin/unpin and More-menu behavior. It opens a project list with basic information, independent of the current session:

- **Project list**: discovered from the DSH workspace registry by the presence of `.super-team/config.json`; no separate project list is maintained. Each card shows the project name, workspace path, primary PM liveness, watch state, ticket count and role count.
- **Project basics**: selecting a project shows only the project name, goal, workspace path, primary PM liveness, role count, ticket count, decisions waiting, autonomy state and last update. It no longer repeats the detailed roles, templates, watch, tickets or releases tabs.
- **Open PM panel**: when the project has a bound primary PM, this button switches to that PM session and automatically expands the **Superteam config** panel. An unbound or offline PM is shown with a clear status. All detailed viewing and actions happen in that session's panel.

This global page is not a second operations panel: it only reads and shows basic project information and offers no binding, adoption, role editing/deletion, watch, ticket or view controls. Detailed actions go through **Open PM panel** in the matching project's primary PM session.

## Configuration panel

Choose **Superteam config** below the conversation composer. The panel opens with a fixed project/headquarters header and six sections: **Overview**, **Tickets**, **Releases**, **Roles**, **Templates**, and **Watch**.

- **Overview** shows the project goal, primary PM headquarters, and current focus tasks.
- **Roles** lists each role with activity, model route, default workflow, and a compact stats line (total work time and token total). Add or edit roles, or open an employee detail view for current work, paginated work records including failed attempts, paginated long-term memory, and a **Work stats** card (total work time, done / attempted steps, model calls, tool calls, sessions counted, and total token usage broken down into uncached input, cache read, cache write, and output). Tokens come from provider-reported usage in DSH session logs and cover that role's task-step sessions and direct-chat sessions, including archived or reset direct chats; older worker sessions are attributed from their work packet. These are usage figures, not billing amounts. A role whose memory exceeds the configured threshold shows a "Memory needs compaction" warning. Assigning an explicit model uses dropdowns populated from the model routes currently configured in DSH, grouped by provider, followed by the reasoning efforts that model supports; provider and model ids are not hand-typed. If the catalog cannot be read, refresh it or inherit the PM model.
- **Templates** lists built-in and custom team templates and previews the safe diff before applying: replace or merge mode, roles to add/update/remove/keep, default-flow changes, model fallbacks and task-reference warnings. It can apply after confirmation, save the current team as a template, duplicate a built-in template, edit a custom template's roles and default flow, and delete a custom template. Built-ins are read-only.
- **Watch** shows the watch status, interval, and next run, and lets the primary PM enable, pause, or remove it.
- **Tickets** shows counts by status and the ticket queue, with search, status/type/label/keyword/custom-field filters, list/board switching, saved/shared views, and safe board transitions, including any question that needs your decision.
- **Releases** shows the autonomy state, current version, delivery progress across all versions, target dates, release gates, release approvals, and the release reports/record paths for released versions; the primary PM can pause/resume autonomy and approve a pending human release (then completes the release report in the PM conversation).

When the panel opens it measures the tallest section once and keeps that height, so switching sections does not make it jump; drag the top title bar to move the panel. These views read project data directly without a model request.

The primary PM session using the `superteam` preset can bind or adopt headquarters, add, edit or delete role configurations, and manage the scheduled watch. Deletion is confirmed in role details, removes the role from default steps and retains memory and history files. The PM, the last assignable role and roles referenced by undelivered tasks are protected. Other sessions can inspect details. A selected model route must already be configured in DSH Models.

## Team templates (no extra DSH presets)

The **Templates** tab separates team type from DSH preset: DSH only has `superteam` (PM) and `superteam-worker` (specialist). Art, game, software and other teams are plugin template data written into the project's `.super-team/config.json` when applied. Templates define role rosters, charters, assignability and the default flow; they do not add tools to the specialist worker.

- **Built-in templates** are read-only: General, Software Development, Game Development, Art, Quick Fix (developer → independent tester) and Research (single planning role). None binds a model; roles inherit the PM model by default.
- **Custom templates** come from duplicating a template and editing it, or from **Save current team as template**. You can rename, edit descriptions, roles (name, charter, assignability, optional model preference), add/remove roles, and reorder the default flow. Built-ins cannot be edited or deleted. The library lives in plugin user storage (default `~/.dsh/superteam-templates.json`; the profile directory when the Host process has `DSH_PROFILE_DIR`).
- **Preview and apply**: choose **Preview & apply**, inspect the diff, then confirm. A project with no tasks (including an uninitialized project) replaces its initial roster and default flow exactly, keeping old role memory/history files. A project with tasks only adds new template roles, updates same-id names/charters/assignability and sets the default flow; it never deletes old roles, never changes existing task `steps`, and preserves models on existing roles. A role still referenced by an undelivered task stays assignable even if the template marks it non-assignable, with a warning in the preview. Applied projects keep their own copy; later template edits or deletion do not rewrite them.
- **Permissions**: ordinary sessions and secondary PM sessions can inspect and preview templates; applying a template, saving the current team as a template, duplicating a built-in into a custom template, editing or deleting custom templates requires the primary PM session with the `superteam` preset. Host template-library writes enforce the same primary-PM check.
- **Model preferences** are checked against the live DSH model catalog. Unavailable preferences fall back to inheriting the PM model and are listed in the preview; invalid routes are never written into the project.
- **PM chat tool**: PM has `superteam_team_template` with `list` / `preview` / `apply` / `save_current` to inspect, preview, apply a template after explicit user confirmation, or save the current team as a template. Full library editing/deletion stays in the configuration panel. PM must not apply or save templates on its own initiative.

## Direct role chat windows

A direct role chat lets the user talk to a specialist role (for example Tester or Developer) without going through the PM. It reuses the existing `superteam-worker` preset as its runtime shell and adds no DSH preset; the session is bound to one project role through `.super-team/roles/<role>/chat.json`.

- **Entry**: **Chat directly** on a role row in the primary PM panel's Roles tab (the global page shows only basic project information and no role details). Each project × role has one persistent window titled like `青禾（测试 / 验收） · mygame`, shown as a normal DSH session in the sidebar. The first click creates a new worker-preset session in the project workspace, binds it, automatically sends the first 【岗位直聊开始】 message so the role reads its own charter/memory/records and replies, then jumps straight to that new session; later clicks open the same window. Legacy blank direct chats (created before the automatic opening message existed) are repaired on the next **Chat directly** click: the Host sends the 【岗位直聊开始】 opening message once, so the chat becomes a normal visible session. The PM role has no direct chat because it already has the headquarters session.
- **What it knows**: the chat session and a PM-dispatched task worker are not the same live process, but they share the same durable role seat: role charter, that role's long-term memory, and its work records/verification evidence. Host injects a role-chat context when binding; before answering, the role calls `superteam_role_chat(action="read")` for the latest records. The worker persists results and evidence when finished, so the chat can review what "it" tested and missed. It cannot read PM-private memory, another role's private memory or claim tokens, and does not pretend to see a worker's unpersisted thoughts.
- **Model and legacy-session repair**: a direct chat uses the role's configured model (`config.roles[role].model`); only an empty role model inherits the default/PM model. Creating or resetting a direct chat, and opening an existing idle one, writes the role model as that Session's model selection (session-local; the global default is unchanged). Sessions with existing turns or a running turn are not switched mid-flight. If a legacy direct chat is bound to a Session whose preset is not `superteam-worker` (for example an early normal-session binding), opening it while idle creates a correct worker-preset Session, rebinds the role and archives the old Session. If the Session named by `chat.json` was archived in DSH, **Chat directly** creates and binds a fresh one automatically; the archived Session stays archived and no manual unbind is needed.
- **While the role is idle**: its persistent direct chat opens or is created.
- **While the role is working**: distinguish two kinds of busy:
  - **A PM-dispatched worker is running**: the role's own direct-chat seat is actually idle. Opening that direct chat from the sidebar, or clicking **Chat directly**, still opens it for normal chat. A notice above the composer explains that the task is being executed by a PM subagent, that this chat only reads the role ledger and is not connected to that live worker, and that messages neither reach nor interrupt the worker in real time. The notice also offers a confirmed **Force a meeting** button to interrupt that subagent and talk to the role immediately. If the role has no direct-chat binding yet, wait until it is idle before creating one, or force a meeting.
  - **The role's autonomous seat is running**: the direct chat can still be opened from the sidebar to inspect its history, but the composer is replaced by a warning cover that blocks direct sending (keyboard submission and the native Send button included). You can only **leave a message**, or confirm **Force a meeting**. Entering from **Chat directly** also shows the “This role is working” dialog.
    - **Leave message**: stored in `.super-team/roles/<role>/inbox.json`; it does not interrupt the worker, wake the model or write role memory. The running worker cannot see it. When the role is free and opens direct chat, the first `superteam_role_chat(action="read")` returns the unread messages (and marks them read) so the role can answer and review them. An autonomous execution round calls `read` with `include_messages=false`, so it does not consume messages ahead of the later direct chat.
    - **Force a meeting**: after confirmation, the ledger's active step is formally interrupted into `needs_human` (active cleared, interruption recorded) and the running subagent or seat is cancelled before the chat opens. After the meeting, the PM can use `superteam_resume` to retry the step. **This is a hard interrupt, not a file rollback**: incomplete file changes are not undone. In serial mode they can remain in the shared workspace; with parallel mode the task's worktree/branch keeps them and the main workspace is untouched, but they are not discarded automatically.
- **Boundaries**: direct chat cannot claim, complete or deliver tasks and cannot change tasks, roles, the watch or headquarters. It may append to its own role memory only when the user explicitly asks to remember a lesson, via `superteam_role_chat(action="remember")`, and may replace its whole memory only when the user explicitly asks to tidy/condense it, via `superteam_role_chat(action="replace_memory")`. Neither memory operation changes the task ledger. For rework, return to the PM.
- **Reset context & tidy memory**: the button uses the prominent accent style (`st-btn--reset`) and appears in two places: (1) the header of the Superteam panel in the PM headquarters session; (2) the header of that panel in a bound employee direct chat (role details are also opened from the primary PM panel’s Roles tab). After confirmation the role first tidies its long-term memory: an employee reads `superteam_role_chat(action="read", full_memory=true)` and writes back with `replace_memory`; the PM uses `superteam_memory(action="read", role="pm", full=true)` and `action="replace"`. Only after the Host confirms that write-back does it create a new session: for an employee a fresh `superteam-worker` session is bound to the direct chat and receives the first 【岗位直聊开始】 message; for the PM a fresh `superteam` session is created, the PM headquarters moves to it, its title is updated, any existing watch schedule is retargeted to it, and it receives the first 【PM 指挥台新会话】 message. The old session is archived (never deleted); memory, work records and messages carry over. The reset is refused/aborted without changing the old session when the PM has active or delivering tasks, the target session is still replying, tidying times out, or memory was not written back. If archiving the old session fails, the switch still completes and the result reports the archive failure.

### Multi-role meetings

Open the Superteam panel in any project session and click **Convene** in its header, choose 2–5 assignable roles and enter the meeting topic. The Host uses the PM session as parent and starts one temporary representative per role (`superteam-worker` subagent, using that role's configured model). Each representative receives only its own charter, a tail excerpt of its long-term memory and up to six recent work records, and is told to speak only: no tools, no tasks, no file or memory changes.

- Representatives run in parallel. After collection, the raw statements are written to `.super-team/meetings/<meeting-id>.md` and sent to the PM with speaker labels; the PM writes the meeting minutes in the headquarters.
- The panel shows each representative's raw statement, any failure reason, interrupted roles and the record path, and can jump to the PM headquarters.
- Active work is not interrupted by default. If **Force-interrupt working roles before the meeting** is checked and confirmed, the Host interrupts only the selected roles that are actually working, cancels their worker/seat and leaves the task in `needs_human`; partial files are not rolled back, and after the meeting use `superteam_resume` in the PM headquarters to retry or pause.
- A meeting is not a task: it never enters the task ledger, counts as a step or delivers anything. Up to five participants per meeting; if subagent capacity is insufficient the Host fails clearly instead of queuing or overbooking.
- Temporary representatives are neither the persistent direct-chat seat nor the live worker; they speak only for their role from durable records.

## Role name / codename

A role keeps a stable role id (for example `tester`) and function name (for example “测试 / 验收”), plus an optional `codename` such as “Qinghe”:

- Enter it in the optional **Name / codename** field when creating or editing a role. Leaving it blank generates a random codename that does not collide with other roles in the project. A manually entered duplicate is rejected (`CODENAME_IN_USE`).
- The codename is used in direct-chat titles and UI labels; it never changes the role id, function name, task `steps`, history ownership or memory file path.
- Legacy projects without `codename` fall back to the role's function name; editing that role generates and saves one. New projects assign generated codenames to all roles.
- Direct-chat titles use `<codename>（<function>） · <project>`. After renaming, the stored chat title is updated and live session titles are renamed when the title service is available.

## Per-role autonomous wake

Each role can independently enable autonomous work. All are off by default. Enabling requires an existing direct-chat binding (`chat.json`); otherwise it is rejected with `ROLE_CHAT_REQUIRED`.

- **Claim scope**: on an 【岗位自主唤醒】 message, an autonomous seat calls `superteam_role_work(action="claim")` and can claim only a current step that belongs to its exact role id. It never takes another role's step. In serial mode it follows the global queue order; in parallel mode it may take its own executable step within capacity and write/resource locks. One wake does one step; the seat completes it with real summary/evidence/risks via `superteam_role_work(action="complete")`. It cannot create tasks, change steps/priority/roles/watch or deliver for the PM.
- **PM interaction**: once a role is autonomous, the PM's `superteam_claim` rejects that role's step with `AUTONOMOUS_ROLE`; the seat must execute it. The PM still creates tasks, handles `needs_human`, delivers final work and manages non-autonomous roles.
- **Wake and cost**: every 15 seconds the Host checks enabled projects from local config/state only (no model call). It injects 【岗位自主唤醒】 only when an executable step belongs to that role (passing capacity, write-scope and resource-lock checks in parallel mode) and the seat is live and idle. A change (step becomes ready, seat becomes idle) wakes immediately; `every_minutes` (5–1440, default 30) is only a cooldown/fallback. Idle roles do not spend model quota.
- **Current limits**: the Host can wake only an online seat. After a DSH restart, a seat that is not restored/opened will not come online in the background; open that direct chat once (or wait for future DSH schedule/resume integration). Serial mode is still the default; when parallel mode is enabled, seats can work alongside other roles/PM workers in their own task worktrees, but one seat cannot claim two steps at once.

## Parallel safety: worktrees, multi-active, locks and serial integration

Parallel mode is off by default (`maxParallelWorkers=1` keeps the original single-active shared-workspace flow). When the user explicitly asks for parallel work, the PM uses `superteam_team_settings(action="set", max_parallel_workers=2..8, integration_command="...")`; the same values live under `.super-team/config.json` `settings`.

- **Prerequisites**: `maxParallelWorkers > 1` requires a non-empty `integrationCommand` and a git project whose root is the workspace root, with no uncommitted changes outside the `.super-team` ledger. A non-git project, dirty main worktree or an active/delivering shared-workspace task makes new claims fall back to serial mode instead of starting unsafe parallel workers.
- **Task isolation**: the first claim of a parallel task creates a branch and worktree from the current main HEAD (`.super-team/worktrees/<taskId>`, ignored through local `.git/info/exclude`); later steps reuse the same worktree/branch. The PM `subagent` tool automatically launches the worker with that worktree as `cwd`; an autonomous seat switches into its task worktree and back. Until integration, only the worktree changes; main stays clean.
- **Multiple active tasks**: `settings.maxParallelWorkers` (1–8, default 1) limits active/delivering tasks; `settings.roleConcurrency` can tighten per-role caps (for example `{"developer":2,"planner":1}`), with omitted roles using the global cap. PM claims can fill the available capacity; `superteam_status` reports `parallel.effective_max`, `running_count` and each ready item's `can_claim` (including dependencies, quotas and locks). Autonomous seats share the same capacity, and one seat cannot claim two steps concurrently.
- **Task dependencies**: `superteam_task_create` accepts `depends_on` (existing task ids); a task cannot be claimed until every dependency is delivered. New tasks may only depend on existing tasks, so the graph is acyclic; `status.ready[]` reports `depends_on` and `dependencies_ready`.
- **Write-scope locks**: task `write_scopes` are hard locks. Two unintegrated tasks with overlapping scopes cannot both be active; empty scopes, wildcards, absolute paths or `..` conservatively lock the whole project. A task holds its scope until integration succeeds; rework/ready-delivery tasks keep holding it.
- **Resource locks**: steps for `settings.serialRoles` (default `tester`, `auditor`) run one at a time. If another serial step is active when a task's final step completes, integration returns `RESOURCE_LOCKED`; the PM must keep the worker result and retry `superteam_complete` after it finishes. Integration regression commands run in the Host serial integration flow; ordinary developer steps can run in parallel worktrees.
- **Serial integration and regression**: when the final step completes with `done`, the Host commits the task worktree, merges the task branch into the current main line in a temporary integration worktree, and runs `integrationCommand` (which may chain tests and audit scripts; timeout `integrationTimeoutMs`, default 5 minutes). Only after the regression passes and main is still clean does it fast-forward the main worktree; only then does the task become `ready_delivery`. Success is recorded in the task's `integration` object (`command`, output, `base_commit`, `merge_commit`); the worktree records `baseCommit`/`finalCommit`, and every step history record carries its base commit, claim/dispatch/finish timestamps, duration and actual model.
- **Failures**: a regression failure leaves main untouched, syncs main into the task branch when that merge is clean, and returns the task to its latest developer step (`status=pending`, same worktree/branch); after `maxFailures` it becomes `needs_human`. Merge conflicts, a dirty/moved main worktree or integration environment failures become `needs_human` while keeping the task branch. The PM must not bypass integration or edit main by hand.
- **Permissions**: `superteam_team_settings` is primary-PM-only and must be enabled only on explicit user request. Automatic integration and forced-meeting interruption remain Host/ledger operations; direct chat and role tools cannot change settings or merge branches.
- **Worker control and model routing**: `superteam_worker_control` supports `status`, `steer` (send a wrap-up/stop-expanding instruction without cancelling), `stop` (interrupt into `needs_human`, keeping worktree/branch) and `retry` (interrupt and requeue the same step, counting as a retry). Stopping/retrying releases active capacity and serial resources; unintegrated write scopes remain held by that task branch to avoid later conflicts. Task `model_overrides` can select a faster model or lower reasoning by role id or `step:<index>`; claim, dispatch and history record the actual route.
- **Resource leases and timeout reclaim**: every active claim writes `leaseExpiresAt` (`lockLeaseMinutes`, default 60); the PM can renew with `superteam_worker_control(action="heartbeat")`. The Host scans every 15 seconds; an expired lease moves the task to `needs_human`, cancels a still-live worker/seat, releases active capacity and serial resources, and keeps the task branch/worktree scene (unintegrated write scopes stay held by the branch). A live but stuck worker is not auto-reclaimed by the lease; use `stop`/`retry`.
- **Worker budget and wrap-up**: `superteam_task_create` accepts `budget` with `max_steps` (1–200, soft), `soft_minutes` (1–1440, soft time), and `max_output_chars` (200–20000, target report length). The packet includes a `Worker budget` section; after `soft_minutes`, or when session model steps reach `max_steps`, the Host sends a one-shot 【预算收束】 steer to the live worker/seat, asking it to stop expanding and deliver with current real evidence or report blocked/retry. `max_steps` and report length are soft constraints today; stable rules rely on the shared worker persona, and the packet keeps only task-specific rules and budget.
- **Per-task memory filtering**: `superteam_task_create` accepts `memory_filter` (up to 10 keywords); the work packet injects only matching role-memory lines (with an explicit notice if nothing matches), while the full role memory remains in the read-only handoff file.
- **Worker session metrics**: every 15 seconds the Host reads events from live DSH worker sessions and aggregates model steps, tool calls, input/output/cache-read/cache-write tokens into `active.metrics`; `superteam_status`, `superteam_worker_control(status)` and step history expose these cumulative snapshot metrics. This is observability data and does not change worker behavior.

## First use: create the project PM headquarters

1. Create a **new session** once per project and choose the **超级团队** preset (`superteam`). Do not choose `superteam-worker` as a root session.
   - Already in a normal session in the project workspace? Open **Superteam configuration** below the composer and click **Quick-create team** in the uninitialized view. The Host creates a new superteam session, binds it as the project PM headquarters and opens it.
2. Open your project folder. The ledger is created at `<project>/.super-team/`.
3. Tell the PM your request, for example:

```text
This session is the long-term PM headquarters for this project.
From now on I will assign work here. Remember the project goal and conventions.
```

The PM binds this session as the project's primary PM session on its first `superteam_status` call and sets the session title to `PM · <project>`. Pin that session in DSH or remember its title.

> A second `superteam` session opened on the same project will report that a primary PM session already exists and refuse to create or modify tasks. If the original session is truly lost, explicitly tell the new PM to move the headquarters to this session; it will call `superteam_adopt_session(confirm=true)`. This is refused while a task is active/delivering.

## Everyday use: keep using the same session

Do not create a new session per task. Send every new request to the existing PM session:

```text
Please add a save-progress feature.
Acceptance: saving and loading both work, with tests for success and failure.
```

The PM adds it to the queue. When the current task is delivered it continues through other tasks you have already assigned without being reminded. You can add priority/scope changes or ask follow-up questions at any time. For small tasks you can request a shorter flow, e.g. “use only developer and tester”.

## Long-term proactive follow-up

Handoffs during a task are already automatic. A **background watch** handles waking the PM later when the session is idle. Tell the PM once:

```text
Keep following this project long-term with background checks every 30 minutes.
Advance tasks I have already assigned; wait for my answers on decisions; end quietly when there is nothing to do.
```

The PM calls `superteam_tick`:

- creates or updates **one** recurring DSH schedule titled `Superteam tick · <project>`, targeted at the current primary PM session;
- defaults to **60 minutes** when you do not specify a frequency;
- can be changed or controlled later by telling the PM: change frequency, pause, resume, or disable the watch.

The PM maps these to `superteam_tick` `ensure`, `pause`, `ensure`, `disable`.

Important:

- The schedule only fires while **DSH is running**. It does not run when the computer is asleep or DSH is closed; after a restart DSH handles only the latest missed occurrence.
- Each tick is a model wake-up and consumes a small amount of quota. The default is 60 minutes, not every minute.
- Without autonomous iteration, a tick advances only work **you have already assigned** and invents no new scope. With an explicit version-autonomy grant, the PM follows only the version queue and `iteration.next_action`; only `goal_autonomous` may propose a next version when the queue is empty.
- With nothing ready, the PM only closes the check briefly; the PM session transcript may contain a very short check-in line, but no task or status broadcast is sent.
- DSH requires explicit user authorization for scheduled tasks; the plugin never creates one silently.

### Version autonomy

Tell the PM your goal, the version queue, one of the iteration presets and the grant limit. The PM calls `superteam_autonomy` to enable the grant and ensure the single PM tick, then `superteam_version` to create and activate a version. Item tasks keep using the existing PM/role/test/audit/integration/delivery loop; version item deliveries are silent to the user and one version report is sent at release. Human approval is required by `milestone_gate`. The overview panel shows the active version, gate, queue and grant balance, and can pause/resume in the primary PM session.

The Host scans every 15 seconds for watchdogs and auto-pauses a stalled/timed-out version; the next tick tells you once. A version remains single-active; multiple active versions are intentionally unsupported. See [docs/ITERATION.md](docs/ITERATION.md).

### Ticket fields, comments and close

`superteam_task_create` and `superteam_task_update` accept `type`, `severity`, `labels`, `parent_id` and `relations`. `superteam_ticket` supports `get`, `list`, `comment`, `comments`, `close` and `reopen`; comments are append-only in each task's `comments.jsonl`. A ticket close requires `duplicate` / `wontfix` / `obsolete` / `cancelled` and is restricted to ordinary pending or waiting tickets; delivered tasks are resolved as `completed`. Version-owned tasks cannot be closed or reopened as tickets. The primary PM panel shows type, severity, labels and resolution, supports status/type/label/keyword filters, and opens a ticket detail dialog with objective, acceptance, metadata, parent/relations/dependencies, version, comments and activity timeline. The primary PM panel can add comments and use safe board moves (drag a card or use its Move menu: escalate a pending ticket with a question, answer a waiting ticket and continue, close a pending/waiting non-version ticket with a resolution, or reopen a ticket-closed ticket; active/delivered columns remain workflow-controlled). The global page shows only basic project information. See [docs/TICKET-SYSTEM-ROADMAP.md](docs/TICKET-SYSTEM-ROADMAP.md).

The task page switches between a list and a board grouped by status; board cards reuse the task row and its detail button. The primary PM can save the current filters, layout and a name as a view (saving the same name updates it), stored in `.super-team/task-views.json`. The global page shows only basic project information and no ticket views.

Custom fields are defined in `.super-team/ticket-fields.json` through `superteam_ticket_fields` (`list` / `save` / `delete`) or the primary PM panel's Custom fields section. Supported types are `text`, `number`, `date`, `checkbox` and `select` (1–50 unique options), with at most 30 fields; a field key is immutable after creation. `superteam_task_create` / `superteam_task_update` accept `custom_fields`; on update this is a partial patch keyed by field key, and `null` clears a value. The primary PM's ticket detail dialog can edit values only on pending or needs-human ordinary tickets, with revision CAS; read-only views, version-owned tickets and other statuses only display values. A type change or option narrowing that would invalidate an existing task value or saved-view condition is rejected, and a field still referenced by any task or saved view cannot be deleted. Ticket rows show field badges, and keyword search matches field labels and values. The task view in the primary PM panel has a collapsible Custom field filters section: text matches by case-insensitive substring, select/date/number match exactly, and checkbox matches Yes/No (an unset value does not match); multiple field conditions combine with AND. The primary PM can save these conditions with a saved view (overwriting the same name; empty conditions omit filters.custom_fields) . Older views without custom_fields keep working. Saving validates field keys, types and values; when a view is read, conditions pointing to removed fields or no longer valid under the current definition are ignored while other filters remain, so they never hide every task.

Saved views can also be shared across projects: the primary PM can publish the currently selected local saved view to a DSH profile-level library (default `~/.dsh/superteam-shared-views.json`, or the same file name under `DSH_PROFILE_DIR` when set). Republishing the same name from the originating project updates that shared view; other projects cannot overwrite a name owned by another project or remove another project's shared view. The library supports up to 100 views, writes atomically and fails closed with `SHARED_VIEWS_INVALID` for a corrupt or unsupported file. A shared view is a snapshot: editing the local view after publishing does not update it until it is republished; removing the shared copy does not delete the origin project's local view. The primary PM panel exposes a Shared views dropdown that applies shared views read-only (status, type, label, query and custom-field conditions); when applied, custom-field conditions that do not fit the current project's field definitions are dropped. The primary PM panel can publish the selected local view or remove a shared view owned by the current project (`shareTaskView` / `removeSharedTaskView` RPCs, requiring primary PM write access); the global page shows only basic project information and has no shared-view controls.

UI and releases (2027-01-01): the primary PM panel tabs now run Overview / Tickets / Releases / Roles / Templates / Watch; the former Tasks tab and its queue, search and empty-state labels now say Tickets. The new Releases tab shows the autonomy state, current version, delivery progress across all versions, target date, release gate, release approval, and the release report and record path for released versions. The primary PM can pause/resume autonomy there and, when a version is Ready to release with a pending human approval, click Approve release (`approveVersionRelease` RPC with revision CAS); after approval the PM still completes the release report in the PM conversation. The version list is read through the read-only `getVersions` RPC. The left-side Superteam page now lists only projects and basic information (project name/goal/path, PM liveness, role count, ticket and decision counts, autonomy state, last update) and no longer repeats the detailed roles, templates, watch or ticket panels. Clicking Open PM panel opens the matching PM session and automatically expands the Superteam panel, keeping detailed viewing and actions in one place.

Ticket page visual pass (2027-01-01): inspected the real ticket page in the mygame project with CUA (read-only; no ledger changes). Search/status/type/label filters, the list/board switch, saved-view and shared-view actions now sit in one ticket control card; an empty shared-view row is no longer shown; custom-field management moved below the ticket list and is a compact button when collapsed; status stats are more compact; the ticket list no longer has a nested scroller and uses the panel body scroll; ticket cards have tighter title/ID/meta/Details alignment and hover feedback; board card areas are height-bounded and scroll within their columns. The current CUA model cannot accept images, so screenshots were unavailable and the check used accessibility element bounds and CSS structure. In the mygame layout the first ticket's top boundary moved from about 693px to about 502px, and the tallest board column shrank from about 2682px to 674px.

`depends_on` is satisfied only by a genuinely `delivered` prerequisite. Closing a prerequisite as duplicate/wontfix/obsolete/cancelled does not unblock dependents; update the dependency explicitly if that is intended. `superteam_ticket` also supports `get` / `list` (including closed tickets); reopening a ticket closed from `needs_human` restores its original gate.

## Suggested staffing

Start small rather than creating a dozen agents:

- **Minimum reliable team (5)**: PM, planner, developer, tester, auditor.
- **Recommended for a game project (6, the default here)**: PM, planner, balance/numerics, developer, tester, auditor.
- **Add only when workload justifies it**: `writer` (narrative/world), `researcher`, `ui`, `art`, `audio`, `release`. Release/spend/destructive actions still require explicit human approval.

## Default roles

| Role id | Name | Responsibility | Assignable |
|---|---|---|---|
| `pm` | Project manager | Long-lived headquarters; intake, dispatch, delivery | No (dispatcher) |
| `planner` | Planner / architect | Plan, acceptance criteria, risks | Yes |
| `balance` | Numerics / balance | Combat/economy/progression models, parameter proposals, simulation evidence | Yes |
| `developer` | Developer | Implement, self-check, provide evidence | Yes |
| `tester` | Tester / QA | Independently verify; reject with reproducible evidence | Yes |
| `auditor` | Auditor / reviewer | Read-only review of scope, quality, regressions | Yes |

Default flow: `planner -> developer -> tester -> auditor`. `balance` is available by default but not forced into every task; for numeric, combat, economy, drop-rate or progression tasks the PM adds `balance` to `steps`. The PM can use shorter `steps` when appropriate.

## Customization

On first use `.super-team/config.json` is generated. While no task is active you can edit it to add roles or change the default flow:

```jsonc
{
  "settings": {
    "defaultSteps": ["researcher", "developer", "tester"],
    "maxFailures": 3,
    "memoryWarnChars": 8000,
    "memoryExcerptChars": 1600,
    "pmMemoryExcerptChars": 1200
  },
  "roles": {
    "researcher": {
      "name": "Researcher",
      "assignable": true,
      "charter": "Collect facts and risks before implementation.",
      "model": {
        "provider": "commandcode",
        "model": "moonshotai/Kimi-K3.2-Flash",
        "reasoning_effort": "high"
      }
    }
  }
}
```

New assignable roles automatically receive a memory file and can be placed in a task's `steps`. A role's `model` is optional: `{ "provider": "...", "model": "...", "reasoning_effort": "..." }`; omit it or set `null`/`"inherit"` to inherit the PM model. The provider/model must already be configured and usable in DSH Models. Doubao Work's membership quota is not accessible to DSH directly; a Kimi route needs a configured provider/API key (for example the `commandcode` route listing `moonshotai/Kimi-K3.2-Flash` in this setup, or another Kimi/Volcengine OpenAI-compatible endpoint). The PM can also set roles through chat using `superteam_role_config`. Parallel execution is configured with `superteam_team_settings` or the `maxParallelWorkers`, `integrationCommand`, `integrationTimeoutMs` and `serialRoles` settings; it defaults to one active task. Do not hand-edit files under `.super-team/tasks/` or `BOARD.md`; the PM uses `superteam_*` tools.

## PM tools

`superteam_status`, `superteam_task_create`, `superteam_task_update`, `superteam_claim`, `subagent`, `superteam_worker_control`, `superteam_complete`, `superteam_deliver`, `superteam_escalate`, `superteam_resume`, `superteam_memory`, `superteam_role_config`, `superteam_team_settings`, `superteam_team_template`, `superteam_tick`, `superteam_autonomy`, `superteam_version`, `superteam_ticket`, and `superteam_adopt_session`.

Every task has a required `revision` starting at 1 and incremented on each task change. `superteam_status` and task results expose it; task-mutating tools require `expected_revision`, and a stale value returns `TASK_STALE_REVISION`. `superteam_task_update` edits pending/needs_human task metadata with compare-and-set, locks `steps` after work starts, and rejects dependency cycles. The worker `superteam_role_work(action="complete")` requires the revision returned by claim.

The specialist preset additionally mounts `superteam_role_chat` (`read` / `remember` / `replace_memory`) and `superteam_role_work` (`claim` / `complete`), usable only in a session bound as a direct role seat. `read` returns only that role's own charter, memory, work records, activity and unread messages (marking them read); `full_memory=true` returns the full long-term memory (up to 60000 characters) for tidying. `remember` appends only a user-confirmed lesson to that role's own memory; `replace_memory` writes back a consolidated full memory only when the user explicitly asks to tidy/condense it (no file header, 60000-character limit). `superteam_role_work` is only for an autonomous role on an 【岗位自主唤醒】 message: `claim` takes only that role's next step and `complete` submits its real result; it cannot create tasks, change steps/priority or deliver. Ordinary task workers without a direct-chat binding are rejected by both tools. Running a forced meeting goes through the Host's `needs_human` transition, never through a direct-chat tool.

Only the PM preset mounts the PM tools above. Workers receive the complete objective, acceptance criteria, constraints and role charter. Supporting excerpts share a 10,000-character budget, and the complete decisions, feedback, passing results and private role memory are saved in a read-only handoff file for the worker to read before execution. Packet length grows with the task contract. The `subagent` tool loads the saved packet directly using the claimed worker name. The memory excerpt defaults to 1,600 characters and can be configured up to 5,000. PM status omits memory text and recent delivery details by default. `superteam_memory` supports bounded reads and local keyword search, with explicit `full: true` for full-file reads. Search `max_chars` limits matching-line text and excludes query and result metadata.

## Files in a project

```text
.super-team/
├── config.json          # roles and settings
├── office.json          # primary PM session binding and tick schedule record
├── BOARD.md             # generated human-readable board
├── tasks/T0001/
│   ├── task.json        # task definition, current workflow state and feedback
│   ├── history.jsonl    # append-only step history
│   └── artifacts/       # integration success/failure logs
├── events/YYYY-MM.jsonl # monthly append-only audit events
├── index/
│   ├── role-sessions.json
│   └── memory-organized.json
├── deliveries/T0001.md  # final delivery reports
├── roles/<role>/memory.md           # long-term memory
├── roles/<role>/memory-history/     # last 5 versions before memory replacement
├── roles/<role>/chat.json   # direct role chat session binding
├── roles/<role>/inbox.json  # queued user messages left while the role was working
├── handoffs/<taskId>/       # complete per-dispatch context and prompt
└── worktrees/<taskId>/      # per-task isolated git worktree; removed on successful delivery after integration
```

The full design is in [docs/STORAGE.md](docs/STORAGE.md). Version 2 no longer reads a legacy `.super-team/state.json`; run `node scripts/migrate-storage.mjs <project-root> --dry-run` first, then the same command without `--dry-run`. The old `state.json` and `events.jsonl` are moved into `.super-team/archive/legacy-v1-<timestamp>/`; migration does not delete worktrees, handoffs or memory.

## Limitations and safety

- Role boundaries are enforced by preset tool visibility, working-packet rules and independent review; they are **not an OS-level sandbox**. Shell tools inherit the session's sandbox/approval policy.
- One primary PM session and the configured active-task cap are enforced by the plugin, but it cannot stop other sessions or external tools from editing the same files concurrently. Parallel mode requires a clean main worktree before it starts; external edits can make integration fail rather than be overwritten.
- For parallel tasks the plugin automatically commits the task worktree and merges it locally into the main line, then runs the configured regression command. It never pushes, deploys, releases, sends messages, deletes production data, spends money or changes credentials; the PM prompt requires explicit human approval for such actions.
- Not implemented yet: hard `max_steps` truncation and risk-tiered workflow templates. These remain P1/P2 follow-ups from the mygame request.
- Background checks depend on DSH running. DSH's scheduler does not replay every missed occurrence after downtime.
- There is no separate web dashboard: the global Superteam sidebar page is a cross-project read-only overview, and every write stays in the primary PM session's configuration panel. The board remains a Markdown file.
- Team templates define rosters and workflows only; they do not add tools to a role (an art template still depends on whatever image-generation skills/tools the specialist environment offers). Custom templates live in user-level template storage, not in the project ledger: removing that file loses custom templates, while already applied project configs, role memory and history remain unaffected.
- Per-role model routes are configured by project role config, but the plugin does not configure provider credentials for you; unavailable/invalid/unauthorized routes make worker startup or requests fail until fixed in DSH Models.

## Verify

```bash
npm run check
```

As of 2027-01-01, `npm run check` runs **199 tests, all passing**, covering the ledger/state machine, autonomous iteration and version queues, ticket fields/custom fields/comments/close-reopen, ticket details and saved task views/custom-field saved-view filters/shared saved views, the Releases tab and global-page jump, ticket-page layout and visual structure, Host RPCs and panel operations, scheduled tick, templates, direct chats and meetings, autonomous role wakes, task storage/migration, and real temporary-git parallel/integration/model-override/budget/lease tests. Earlier detailed notes below are historical snapshots from their milestones.

Latest live UI check (2026-12-31): in the Desktop `desktop` profile (this package is enabled via `link:`), the superteam panel's **Quick create team** action was actually clicked to create and bind `PM · dsh-super-agent-team`. After writing 6 fixture tasks in different statuses/types/labels to the ledger, the list/board toggle was actually clicked in both the session panel and the global page: seven status columns were rendered (Pending 3 / Active 0 / Delivering 0 / Ready delivery 0 / Needs human 1 / Delivered 1 / Cancelled 1) with per-task Details buttons; the global page stayed read-only and the panel showed the new Saved views, View name and Save view controls. The running Host process predates this code update: saving a view returned `unknown Superteam panel endpoint: saveTaskView`, opening Details returned `store.ticketDetail is not a function`, and plugin_manager reported `restart-required` (`unmanaged-plugin`) for the Host row. After a full DSH restart, the Host-side flows were verified live through the UI: the Tasks tab no longer showed the Host-out-of-date notice, and type, severity, labels and the Cancelled 1 summary rendered correctly; filtering to board + Needs human + Task + content, naming the view "待决定的内容工单" and clicking Save view showed "视图已保存" and wrote W0001 to .super-team/task-views.json; selecting it on the global page applied it read-only (list switched to the board, 1 / 6 shown, one card in Needs human, no save/delete controls); deleting it back in the primary PM panel showed "视图已删除" and left the view list empty. Opening T0003 showed objective, acceptance, type, labels, priority and two comments; posting a comment showed "评论已添加" and appended it to comments.jsonl; Esc closed only the detail dialog and kept the panel open; T0004 showed delivery/review activity history with the evidence path; global-page details were read-only with no comment input. The acceptance ledger, seed script and temporary PM session were removed/archived. Host/store behavior remains covered by test/task-views.test.mjs, test/host.test.mjs and test/ticket.test.mjs; the client keeps the Host-out-of-date notice and friendly error text (hostRestartRequired).

Live Desktop checks covered the Template tab (at that time four built-ins, a merge preview for a project with tasks, the template role editor model dropdown, saving a duplicate and deleting it, then cleaning up the empty template store; Quick Fix and Research were added later and are covered by the six-built-in template tests, without re-opening the mygame Template tab), the direct-chat entry on every non-PM role row in `PM · mygame` (not clicked, to avoid writing a test binding into the user's project), and the `测试 / 验收` role edit form (the optional codename input and autonomous-wake switch are visible; toggling the switch shows the 5–1440 minute interval field, then cancel restored the previous Tasks tab without saving). Host/store/worker tests cover binding, context injection, shared role records and active-worker visibility, memory-only writes, busy-role gating, inbox consumption, codename/wake settings, role-seat claim/complete and forced interruption. The busy dialog/message/force UI paths were not clicked in the user's project because it had no active worker; they are covered by Host/Store and client static/integration tests. After the parallel changes the configuration panel was opened and refreshed again in `PM · mygame`; the overview/roles/tasks tabs loaded without errors and the panel was closed without enabling parallel or writing test worktrees. Parallel behavior is covered by automatic tests on real temporary git repositories. The PM template tool, `superteam_team_settings`, `superteam_worker_control`, the task-create dependency/model-override parameters, worker direct-chat/autonomous mode, role-work tool, worktree cwd switching and persona updates need a DSH restart in the current running profile because its active preset is an unmanaged module; the Host template/role-chat/parallel RPC logic and client panel were hot-loaded. Until the restart, do not rely on the new worker tools or automatic integration for real dispatch.

Board state transitions and view ordering (2026-12-31): added the `ticketTransition` (`close` / `reopen` / `escalate` / `resume`) and `moveTaskView` Host RPCs, board drag and per-card Move menus, close-reason/question/answer dialogs, and saved-view up/down controls; `npm run check` runs 172 tests, covering primary-PM permissions, revision CAS, view reordering and client assertions. After a full DSH restart the real UI check passed: the board showed six safe Move menus for seven tickets (delivered T0006 has none), T0004 only offers Move to Ready delivery, and T0007's reopen target is Needs human; the menu flows escalated T0001 with a question and two options persisted to disk, resumed it by selecting an option, moved T0004 to Ready delivery after answering CSV, blocked closing T0002 without a resolution, closed it as wontfix and reopened it to Pending, reopened T0007 with its original question restored, and Esc closed only the move dialog. Saved-view up/down changed both the UI and .super-team/task-views.json order and disabled boundary buttons; the global board was read-only with no move or sorting controls. Limitation: this CUA environment cannot take screenshots, and its window-directed drag did not trigger Chromium's native HTML5 drag, so the pointer-drag gesture was not verified by automation this round; the menu path and persisted state were clicked through, and the drag handlers (including the rapid-drop dataTransfer race fix) and safety matrix are covered by test/client.test.mjs and test/board-moves.test.mjs.

Ticket custom fields (2026-12-31): added `.super-team/ticket-fields.json` definition storage, task `custom_fields` validation and persistence, the `saveTicketField` / `deleteTicketField` / `updateTicketFields` Host RPCs and the `superteam_ticket_fields` PM tool. The panel gained a field manager, the detail dialog edits typed values, task rows/cards show field badges, and keyword search matches field labels and values. Saving a definition that would invalidate an existing value is rejected, as is deleting a field still used by a task; field values share the task revision CAS and the pending/needs-human ordinary-ticket edit rule. `npm run check` runs 182 tests, all passing, including new custom-field store, Host permission/CAS, PM tool and client rendering/wiring tests. After a full DSH restart the field UI was verified live: in a temporary PM session's panel, a new text field `source` (label 来源渠道, description 工单来源) was created, renamed and deleted, with the UI matching `.super-team/ticket-fields.json`. Narrowing 客户层级 to only 普通客户 was rejected (`TICKET_FIELD_INCOMPATIBLE`, reporting that T0001's existing value would no longer fit), and deleting 客户层级 while T0001–T0004 still referenced it was rejected (`TICKET_FIELD_IN_USE`); both definitions stayed unchanged. In T0001's detail dialog the select was changed to 普通客户, the checkbox to 否, the number score to 7, the date to 2027-03-20 and the text note to 改为普通客户跟进; saving showed 自定义字段值已保存。 and wrote `custom_fields` at revision 2 to `.super-team/tasks/T0001/task.json`, with list badges refreshing immediately. Searching 普通客户跟进 in both the panel and the global page left only T0001 (显示 1 / 4). Cancelled T0003 showed its values read-only without an edit form; needs-human T0002 exposed the Save field values button; the global page had no field manager and its T0001 detail showed all values with no save button. The temporary ledger and fixture script were deleted, the temporary PM session was archived, and the original conversation was restored.

Saved-view custom field filters (2026-12-31): added optional `filters.custom_fields` persistence with backward-compatible reads of older views. The primary PM panel and the global page gained a collapsible Custom field filters section supporting case-insensitive text contains, exact select/date/number matches, and checkbox Yes/No, with multiple conditions combined by AND. Saving a view strictly validates field keys and typed values and omits empty conditions; reading ignores conditions that point to removed fields or no longer fit the current definition while keeping the rest. Field type/option changes and deletion now also check saved-view references alongside task values. `npm run check` runs 188 tests, all passing (2 new store tests, 1 Host test and 3 client tests). After a full DSH restart on 2027-01-01 the filter UI was verified live in a temporary PM session: the filter area exposed controls for all six fields. 客户层级=重点客户 with 需跟进=是 matched only T0001 (显示 1 / 4); 客户层级=普通客户 with 需跟进=否 matched only T0002 (1 / 4); note containing vip matched T0003/T0004 (2 / 4, case-insensitive); score exactly 9.5 matched T0001/T0003 (2 / 4); date exactly 2027-03-01 matched only T0004 (1 / 4); clearing restored all four tasks and a zero filter count. Saving 普通客户待跟进 wrote `filters.custom_fields` as `{customer_tier:"普通客户", follow_up:false}`. Overwriting it with 重点客户 plus note containing 客户A kept one view W0001, updated the conditions to `{customer_tier:"重点客户", note:"客户A"}` and advanced updated_at. After clearing, selecting that view restored the controls, auto-expanded the filter panel and showed only T0001 (1 / 4). A second view 仅 Web (channel=web, 显示 0 / 4) became W0002; narrowing channel options to email only was rejected with `TICKET_FIELD_INCOMPATIBLE` (reporting saved view W0002), and deleting channel was rejected with `TICKET_FIELD_IN_USE` (reporting saved-view filter W0002), leaving the field and both views unchanged on disk. The global page exposed the custom-field filter panel and applied 普通客户待跟进 read-only (restoring 重点客户 and note 客户A, showing only T0001, auto-expanded) with no save/delete/move view or field-manager controls. The temporary ledger and fixture script were deleted, the temporary PM session was archived, and the original conversation was restored.

Shared saved views (2027-01-01): added `src/shared-views.mjs`, a profile-level library (default `~/.dsh/superteam-shared-views.json`, overridable with `DSH_PROFILE_DIR`), the `shareTaskView` / `removeSharedTaskView` Host RPCs and `shared_task_views` in `getPanel` / `getTeam`. The primary PM panel gained a Shared views bar to publish the selected local view, remove a shared view owned by its project and apply shared views read-only; the global page can apply them read-only. The library holds at most 100 views, only the originating project can update a same-name view or remove it, custom-field conditions are sanitized against the applying project's field definitions, and a corrupt/unsupported file fails closed with `SHARED_VIEWS_INVALID`. `npm run check` runs 194 tests, all passing (3 new library/cross-project store tests, 1 Host test and 2 client tests). This batch adds Host RPCs and read logic that load only after a full DSH restart; live cross-project acceptance is to be recorded after that restart.

Panel consolidation and Releases tab (2027-01-01): the primary PM panel gained a Releases tab with the `getVersions` / `approveVersionRelease` Host RPCs, reordered its tabs to Overview / Tickets / Releases / Roles / Templates / Watch and renamed the related Tasks labels to Tickets; the global page became a project list with basic information plus an Open PM panel jump that enters the PM session and automatically expands the Superteam panel. `npm run check` runs 198 tests, all passing (1 new Host version RPC test and 3 new client panel/release tests). This batch adds Host RPCs and release-tab reads that load only after a full DSH restart; live acceptance is to be recorded after that restart.

Ticket page visual pass (2027-01-01): after a read-only CUA inspection of mygame, consolidated the ticket controls, stats, list scrolling, ticket cards and board column heights; the first ticket's top moved from about 693px to about 502px and the tallest board column from about 2682px to 674px. The current CUA model cannot accept images, so screenshots were unavailable and the check used accessibility element bounds and CSS structure. `npm run check` runs 199 tests, all passing (1 new client layout-structure test).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Chinese) for the detailed design.
