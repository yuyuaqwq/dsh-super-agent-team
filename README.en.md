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
- **Built-in configuration panel**: open it below the conversation composer to inspect the project, primary PM, roles and models, scheduled watch and task queue. The primary PM session can edit roles, adopt the headquarters and manage the watch; other sessions are read-only.
- **Global Superteam sidebar page**: the Superteam entry in the left sidebar lists every workspace in the current DSH profile that has an initialized `.super-team/` ledger. It gives a read-only view of each project's overview, roles, watch and tasks, including role work records and long-term memory, and can jump to the primary PM session. All edits stay in the primary PM session.
- **Team templates without extra DSH presets**: six built-in rosters (General, Software Development, Game Development, Art, Quick Fix, Research). Quick Fix keeps a separate tester; Research is a single-role planning flow. Duplicate one as a custom template, save the current team as a template, edit roles and the default flow. DSH keeps exactly the same two presets.
- **Direct role chats**: every specialist role can have its own persistent conversation window without going through the PM, using no PM context. The window reads that role's own long-term memory, work records and verification evidence and adds no DSH preset. Direct chat opens only while the role is idle; when it is working you can leave a message or confirm a forced meeting.
- **Optional codename**: every role can have a project-unique display name such as “Qinghe”, used in direct-chat titles and UI labels. It is generated randomly when omitted and never changes the stable role id or function name.
- **Per-role autonomous wake**: a role can be enabled individually. The Host wakes its seat only when it is that role's turn, the seat is idle and an executable step exists; the seat claims and completes its own step, but cannot create tasks, change steps or deliver. The interval is only a cooldown/fallback, and idle checks do not call the model. Off by default and requires an existing direct-chat binding to enable.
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

The Desktop `desktop` profile is managed by Electron; install through the Plugins UI there. There is no build step and no runtime dependency. Restart DSH after installing or updating so new sessions and browser panel code load the package. If the preset does not appear in a new session, restart DSH once.

## Global Superteam sidebar page

The **Superteam** entry sits below **Memory Palace** in the left navigation, remains as an icon in the collapsed rail, and follows DSH's pin/unpin and More-menu behavior. It opens a global panel independent of the current session:

- **Project list**: discovered from the DSH workspace registry by the presence of `.super-team/config.json`; no separate project list is maintained. Each card shows the project name, workspace path, primary PM liveness, watch state, task count and role count.
- **Project details**: select a project to see the read-only **Overview / Roles / Watch / Tasks** tabs. Role details include paginated work records and paginated long-term memory. Tasks support search and status filtering.
- **Open primary PM session**: when the project has a bound primary PM, the project header can switch to that PM session. An unbound or offline PM is shown with a clear status.

The global page is **read-only**. It does not offer binding, adoption, role editing/deletion or watch controls, so it cannot bypass the primary-PM write check. Make changes in the matching project's primary PM session through the configuration panel below.

## Configuration panel

Choose **Superteam config** below the conversation composer. The panel opens with a fixed project/headquarters header and five sections: **Overview**, **Roles**, **Templates**, **Watch**, and **Tasks**.

- **Overview** shows the project goal, primary PM headquarters, and current focus tasks.
- **Roles** lists each role with activity, model route, and the default workflow. Add or edit roles, or open an employee detail view for current work, paginated work records including failed attempts, and paginated long-term memory. A role whose memory exceeds the configured threshold shows a "Memory needs compaction" warning. Assigning an explicit model uses dropdowns populated from the model routes currently configured in DSH, grouped by provider, followed by the reasoning efforts that model supports; provider and model ids are not hand-typed. If the catalog cannot be read, refresh it or inherit the PM model.
- **Templates** lists built-in and custom team templates and previews the safe diff before applying: replace or merge mode, roles to add/update/remove/keep, default-flow changes, model fallbacks and task-reference warnings. It can apply after confirmation, save the current team as a template, duplicate a built-in template, edit a custom template's roles and default flow, and delete a custom template. Built-ins are read-only.
- **Watch** shows the watch status, interval, and next run, and lets the primary PM enable, pause, or remove it.
- **Tasks** shows counts by status and the task queue, with search, status filtering, recent-update sorting, and an internally scrolling list, including any question that needs your decision.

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

- **Entry**: **Chat directly** on a role row in the configuration panel's Roles tab, or on a role detail in the left global Superteam page. Each project × role has one persistent window titled like `青禾（测试 / 验收） · mygame`, shown as a normal DSH session in the sidebar. The first click creates/reuses a worker-preset session in the project workspace and binds it; later clicks open the same window. The PM role has no direct chat because it already has the headquarters session.
- **What it knows**: the chat session and a PM-dispatched task worker are not the same live process, but they share the same durable role seat: role charter, that role's long-term memory, and its work records/verification evidence. Host injects a role-chat context when binding; before answering, the role calls `superteam_role_chat(action="read")` for the latest records. The worker persists results and evidence when finished, so the chat can review what "it" tested and missed. It cannot read PM-private memory, another role's private memory or claim tokens, and does not pretend to see a worker's unpersisted thoughts.
- **While the role is idle**: its persistent direct chat opens or is created.
- **While the role is working**: clicking **Chat directly** does not open the chat. It shows a “This role is working” dialog with two choices:
  - **Leave message**: stored in `.super-team/roles/<role>/inbox.json`; it does not interrupt the worker, wake the model or write role memory. The running worker cannot see it. When the role is free and opens direct chat, the first `superteam_role_chat(action="read")` returns the unread messages (and marks them read) so the role can answer and review them. An autonomous execution round calls `read` with `include_messages=false`, so it does not consume messages ahead of the later direct chat.
  - **Force a meeting**: after confirmation, the ledger's active step is formally interrupted into `needs_human` (active cleared, interruption recorded) and the running subagent or seat is cancelled before the chat opens. After the meeting, the PM can use `superteam_resume` to retry the step. **This is a hard interrupt, not a file rollback**: incomplete file changes are not undone. In serial mode they can remain in the shared workspace; with parallel mode the task's worktree/branch keeps them and the main workspace is untouched, but they are not discarded automatically.
- **Boundaries**: direct chat cannot claim, complete or deliver tasks and cannot change tasks, roles, the watch or headquarters. It may append to its own role memory only when the user explicitly asks to remember a lesson, via `superteam_role_chat(action="remember")`; appending never replaces the memory and never changes `state.json`. For rework, return to the PM.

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
- A tick advances only work **you have already assigned**; it does not invent new scope.
- With nothing ready, the PM only closes the check briefly; the PM session transcript may contain a very short check-in line, but no task or status broadcast is sent.
- DSH requires explicit user authorization for scheduled tasks; the plugin never creates one silently.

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

New assignable roles automatically receive a memory file and can be placed in a task's `steps`. A role's `model` is optional: `{ "provider": "...", "model": "...", "reasoning_effort": "..." }`; omit it or set `null`/`"inherit"` to inherit the PM model. The provider/model must already be configured and usable in DSH Models. Doubao Work's membership quota is not accessible to DSH directly; a Kimi route needs a configured provider/API key (for example the `commandcode` route listing `moonshotai/Kimi-K3.2-Flash` in this setup, or another Kimi/Volcengine OpenAI-compatible endpoint). The PM can also set roles through chat using `superteam_role_config`. Parallel execution is configured with `superteam_team_settings` or the `maxParallelWorkers`, `integrationCommand`, `integrationTimeoutMs` and `serialRoles` settings; it defaults to one active task. Do not hand-edit `.super-team/state.json` or `BOARD.md`; the PM uses `superteam_*` tools.

## PM tools

`superteam_status`, `superteam_task_create`, `superteam_claim`, `subagent`, `superteam_worker_control`, `superteam_complete`, `superteam_deliver`, `superteam_escalate`, `superteam_resume`, `superteam_memory`, `superteam_role_config`, `superteam_team_settings`, `superteam_team_template`, `superteam_tick`, and `superteam_adopt_session`.

The specialist preset additionally mounts `superteam_role_chat` (`read` / `remember`) and `superteam_role_work` (`claim` / `complete`), usable only in a session bound as a direct role seat. `read` returns only that role's own charter, memory, work records, activity and unread messages (marking them read). `remember` appends only a user-confirmed lesson to that role's own memory. `superteam_role_work` is only for an autonomous role on an 【岗位自主唤醒】 message: `claim` takes only that role's next step and `complete` submits its real result; it cannot create tasks, change steps/priority or deliver. Ordinary task workers without a direct-chat binding are rejected by both tools. Running a forced meeting goes through the Host's `needs_human` transition, never through a direct-chat tool.

Only the PM preset mounts the PM tools above. Workers receive the complete objective, acceptance criteria, constraints and role charter. Supporting excerpts share a 10,000-character budget, and the complete decisions, feedback, passing results and private role memory are saved in a read-only handoff file for the worker to read before execution. Packet length grows with the task contract. The `subagent` tool loads the saved packet directly using the claimed worker name. The memory excerpt defaults to 1,600 characters and can be configured up to 5,000. PM status omits memory text and recent delivery details by default. `superteam_memory` supports bounded reads and local keyword search, with explicit `full: true` for full-file reads. Search `max_chars` limits matching-line text and excludes query and result metadata.

## Files in a project

```text
.super-team/
├── config.json          # roles and settings
├── state.json           # durable tasks, step results, feedback, decisions
├── office.json          # primary PM session binding and tick schedule record
├── events.jsonl         # append-only event log
├── BOARD.md             # generated human-readable board
├── deliveries/T0001.md  # final delivery reports
├── roles/<role>/memory.md
├── roles/<role>/chat.json   # direct role chat session binding
├── roles/<role>/inbox.json  # queued user messages left while the role was working
└── worktrees/<taskId>/      # per-task isolated git worktree (ignored locally, when parallel mode is enabled)
```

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

103 tests cover the ledger and task state machine (32), Host RPC and panel operations (19, including role-chat busy/message, codename/wake/forced-meeting and PM-worker interruption covers), scheduled watch behavior (5), dispatch entry points (3, including PM worker control/steering), static client checks (11), template library / application plan / PM template tool tests (10), role-chat storage / worker tool / preset registration checks (3), codename / inbox / autonomous seat / Host-gated wake / role-work tool boundary checks plus session metrics aggregation (6), and real temporary-git-repository checks for parallel worktrees, capacity, role quotas, task dependencies, write-scope and tester resource locks, serial integration/regression, regression rework, conflict handling, serial integration wait, parallel autonomous seats, task/step model overrides, worker control, lease renewal/expiry, worker budgets, per-task memory filtering, baseline evidence binding, non-git fallback and PM subagent cwd (14). `npm run check` runs syntax checks followed by `node --test test/*.test.mjs`. The `.github/workflows/check.yml` workflow runs the same command on pushes and pull requests.

Live Desktop checks covered the Template tab (at that time four built-ins, a merge preview for a project with tasks, the template role editor model dropdown, saving a duplicate and deleting it, then cleaning up the empty template store; Quick Fix and Research were added later and are covered by the six-built-in template tests, without re-opening the mygame Template tab), the direct-chat entry on every non-PM role row in `PM · mygame` (not clicked, to avoid writing a test binding into the user's project), and the `测试 / 验收` role edit form (the optional codename input and autonomous-wake switch are visible; toggling the switch shows the 5–1440 minute interval field, then cancel restored the previous Tasks tab without saving). Host/store/worker tests cover binding, context injection, shared role records and active-worker visibility, memory-only writes, busy-role gating, inbox consumption, codename/wake settings, role-seat claim/complete and forced interruption. The busy dialog/message/force UI paths were not clicked in the user's project because it had no active worker; they are covered by Host/Store and client static/integration tests. After the parallel changes the configuration panel was opened and refreshed again in `PM · mygame`; the overview/roles/tasks tabs loaded without errors and the panel was closed without enabling parallel or writing test worktrees. Parallel behavior is covered by automatic tests on real temporary git repositories. The PM template tool, `superteam_team_settings`, `superteam_worker_control`, the task-create dependency/model-override parameters, worker direct-chat/autonomous mode, role-work tool, worktree cwd switching and persona updates need a DSH restart in the current running profile because its active preset is an unmanaged module; the Host template/role-chat/parallel RPC logic and client panel were hot-loaded. Until the restart, do not rely on the new worker tools or automatic integration for real dispatch.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Chinese) for the detailed design.
