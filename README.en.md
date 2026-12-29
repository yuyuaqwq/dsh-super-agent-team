# Super Agent Team

A reusable **DeepSeek Harness (DSH)** bundle that gives a project a small company of AI roles: fixed job descriptions, private long-term memory per role, automatic handoffs, independent review and a durable task ledger. You talk only to the PM; the PM delegates work and returns the final result, evidence and any decisions that need you.

**Core model: one project = one long-lived PM headquarters session.** Create that session once for a project, then keep assigning work and asking questions in the same session. The PM keeps the project's task queue, role memories and delivery history, and can wake itself periodically to advance work or check for follow-ups.

Current work version: `0.4.0`, targeting DSH `0.4.0-rc.1`. Long-lived PM workflows, scheduled wake-ups and per-role model routing have real-model verification. The configuration panel entry is visible in the current Desktop UI. Isolated Web Host RPC checks passed for panel reads, binding, role/model saves, scheduled-watch controls, secondary-session write rejection and adoption. Browser DOM interaction, theme rendering and narrow-window layout remain visually unverified.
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
- **One active task per project**: prevents concurrent workers from editing the same repository.
- **Durable state**: board, task state, step evidence, feedback and delivery reports survive restarts.
- **PM as your only interface**: only decisions, real blockers and final deliveries reach you.
- **Built-in configuration panel**: open it below the conversation composer to inspect the project, primary PM, roles and models, scheduled watch and task queue. The primary PM session can edit roles, adopt the headquarters and manage the watch; other sessions are read-only.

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

## Configuration panel

Choose **Superteam config** below the conversation composer. Role cards show execution activity and model routes. **View details** opens a second-level view with current work, paginated work records including failed attempts, and paginated long-term memory. These views read project data directly without a model request.

The primary PM session using the `superteam` preset can bind or adopt headquarters, add, edit or delete role configurations, and manage the scheduled watch. Deletion is confirmed in role details, removes the role from default steps and retains memory and history files. The PM, the last assignable role and roles referenced by undelivered tasks are protected. Other sessions can inspect details. A selected model route must already be configured in DSH Models.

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

New assignable roles automatically receive a memory file and can be placed in a task's `steps`. A role's `model` is optional: `{ "provider": "...", "model": "...", "reasoning_effort": "..." }`; omit it or set `null`/`"inherit"` to inherit the PM model. The provider/model must already be configured and usable in DSH Models. Doubao Work's membership quota is not accessible to DSH directly; a Kimi route needs a configured provider/API key (for example the `commandcode` route listing `moonshotai/Kimi-K3.2-Flash` in this setup, or another Kimi/Volcengine OpenAI-compatible endpoint). The PM can also set roles through chat using `superteam_role_config`. Do not hand-edit `.super-team/state.json` or `BOARD.md`; the PM uses `superteam_*` tools.

## PM tools

`superteam_status`, `superteam_task_create`, `superteam_claim`, `subagent`, `superteam_complete`, `superteam_deliver`, `superteam_escalate`, `superteam_resume`, `superteam_memory`, `superteam_role_config`, `superteam_tick`, and `superteam_adopt_session`.

Only the PM preset mounts these tools. Workers receive the complete objective, acceptance criteria, constraints and role charter. Supporting excerpts share a 10,000-character budget, and the complete decisions, feedback, passing results and private role memory are saved in a read-only handoff file for the worker to read before execution. Packet length grows with the task contract. The `subagent` tool loads the saved packet directly using the claimed worker name. The memory excerpt defaults to 1,600 characters and can be configured up to 5,000. PM status omits memory text and recent delivery details by default. `superteam_memory` supports bounded reads and local keyword search, with explicit `full: true` for full-file reads. Search `max_chars` limits matching-line text and excludes query and result metadata.

## Files in a project

```text
.super-team/
├── config.json          # roles and settings
├── state.json           # durable tasks, step results, feedback, decisions
├── office.json          # primary PM session binding and tick schedule record
├── events.jsonl         # append-only event log
├── BOARD.md             # generated human-readable board
├── deliveries/T0001.md  # final delivery reports
└── roles/<role>/memory.md
```

## Limitations and safety

- Role boundaries are enforced by preset tool visibility, working-packet rules and independent review; they are **not an OS-level sandbox**. Shell tools inherit the session's sandbox/approval policy.
- One active task and one primary PM session are enforced by the plugin, but it cannot stop other sessions or external tools from editing the same files concurrently.
- The plugin never commits, pushes, deploys, deletes production data, spends money or changes credentials. The PM prompt requires explicit human approval for such actions.
- Background checks depend on DSH running. DSH's scheduler does not replay every missed occurrence after downtime.
- There is no separate web dashboard in this version. The configuration panel lives inside the conversation, and the board remains a Markdown file.
- Per-role model routes are configured by project role config, but the plugin does not configure provider credentials for you; unavailable/invalid/unauthorized routes make worker startup or requests fail until fixed in DSH Models.

## Verify

```bash
node --test test/*.test.mjs
```

30 tests cover the ledger and task state machine (19), Host RPC and panel operations (6), and scheduled watch behavior (5). Run them with `node --test test/*.test.mjs`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Chinese) for the detailed design.
