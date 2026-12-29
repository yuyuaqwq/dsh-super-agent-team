# Super Agent Team

A reusable **DeepSeek Harness (DSH)** bundle that gives a project a small company of AI roles: fixed job descriptions, private long-term memory per role, automatic handoffs, independent review and a durable task ledger. You talk only to the PM; the PM delegates work and returns the final result, the evidence and any decision that needs you.

Current version: `0.1.0`. Verified on DSH `0.4.0-rc.1` with a real-model end-to-end run.

## What it gives you

- **Fixed roles, not ad-hoc helpers**: PM, planner, developer, tester, auditor.
- **One private memory per role**, under `.super-team/roles/<role>/memory.md`, shared across sessions in the same project and isolated between roles and projects.
- **Event-driven handoffs**: when a worker finishes, DSH wakes the PM; the PM claims the next step and dispatches the next role automatically:
  `planner -> developer -> tester -> auditor -> PM delivery`.
- **Independent verification**: tester and auditor are separate workers. They must supply real files/commands/test evidence; rejected work goes back to development with the evidence attached.
- **Human gates**: repeated failures or real blockers stop the task and ask you one concrete question; your answer resumes the flow.
- **One active task per project**: prevents two workers from editing the same repository concurrently.
- **Durable state**: the board, task state, step results, feedback and final delivery reports survive restarts.
- **Optional scheduled follow-ups**: after you explicitly ask for continuous/scheduled follow-up, the PM can create a DSH schedule. DSH requires explicit user authorization for scheduled tasks, so the plugin never creates one silently. Tasks in progress advance automatically without a schedule; a schedule is only for waking the team later when the session is idle.

## Install

Requires DeepSeek Harness `0.4.0-rc.1` (or a compatible 0.4.x) with subagents and scheduled tasks enabled.

### From a local folder

Open DSH **Plugins**, add/install a plugin from a local directory and select this folder. On a non-managed CLI profile you can also run:

```bash
dsh plugin --profile <profile> add link:/absolute/path/to/dsh-super-agent-team
```

The Desktop `desktop` profile is managed by Electron; install through the Plugins UI there. There is no build step and no runtime dependency.

### From GitHub

Push this directory to a GitHub repository, then install it from the Plugins UI or with:

```bash
dsh plugin --profile <profile> add github:<user>/<repo>
```

## Use it

1. Create a **new session** and choose the **超级团队** preset (`superteam`). Do not choose `superteam-worker` as a root session.
2. Open your project folder. The team ledger is created at `<project>/.super-team/`.
3. Talk to the PM in plain language:

```text
Please implement a small save-progress feature for this project.
Acceptance: saving and loading work, with tests for both success and failure.
Please drive it to final delivery.
```

The PM creates the task, dispatches the planner, then the developer, then the tester/auditor as needed, and finally delivers a report. You can ask for a shorter flow, for example: “this is a small fix; use only developer and tester”.

### Long-running follow-ups

Within a task, handoffs are automatic. For follow-ups after the session goes idle, explicitly tell the PM, for example:

```text
Keep following this project every 30 minutes: continue ready team work, and wait for my answer on decisions.
```

The PM then uses DSH scheduled tasks. Schedules only fire while DSH is running; after a restart DSH sends only the latest missed occurrence.

## Default roles

| Role id | Name | Responsibility | Assignable |
|---|---|---|---|
| `pm` | Project manager | Your only interface; creates tasks, dispatches roles, delivers results | No (dispatcher) |
| `planner` | Planner / architect | Plan, acceptance criteria, risks | Yes |
| `developer` | Developer | Implement, self-check, provide evidence | Yes |
| `tester` | Tester / QA | Independently verify; reject with reproducible evidence | Yes |
| `auditor` | Auditor / reviewer | Read-only review of scope, quality, regressions | Yes |

Default flow: `planner -> developer -> tester -> auditor`. The PM can use shorter `steps` when appropriate.

## Customization

On first use `.super-team/config.json` is generated. While no task is active you can edit it to add roles or change the default flow, for example:

```jsonc
{
  "settings": {
    "defaultSteps": ["researcher", "developer", "tester"],
    "maxFailures": 3,
    "memoryWarnChars": 8000,
    "memoryExcerptChars": 6000,
    "pmMemoryExcerptChars": 6000
  },
  "roles": {
    "researcher": {
      "name": "Researcher",
      "assignable": true,
      "charter": "Collect facts and risks before implementation."
    }
  }
}
```

New assignable roles automatically receive a memory file and can be placed in a task's `steps`. Do not hand-edit `.super-team/state.json` or `BOARD.md`; the PM uses `superteam_*` tools.

## PM tools

`superteam_status`, `superteam_task_create`, `superteam_claim`, `superteam_complete`, `superteam_deliver`, `superteam_escalate`, `superteam_resume`, `superteam_memory`.

Only the PM preset mounts these tools. Workers do not have team-ledger, schedule or subagent tools; they work from a self-contained assignment packet that includes the role charter, objective, acceptance criteria, previous evidence, relevant feedback and that role's private memory excerpt.

## Files in a project

```text
.super-team/
├── config.json          # roles and settings
├── state.json           # durable tasks, step results, feedback, decisions
├── events.jsonl         # append-only event log
├── BOARD.md             # generated human-readable board
├── deliveries/T0001.md  # final delivery reports
└── roles/<role>/memory.md
```

## Limitations and safety

- Role boundaries are enforced by preset tool visibility, working-packet rules and independent review; they are **not an OS-level sandbox**. Shell tools inherit the session's sandbox/approval policy.
- The plugin allows one active task per project, but cannot stop you or another session from editing the same files concurrently.
- The plugin never commits, pushes, deploys, deletes production data, spends money or changes credentials. The PM prompt requires explicit human approval for such actions.
- There is no separate daemon or web dashboard in this version; scheduling uses DSH's own scheduled tasks and the board is a Markdown file.
- Model routes are inherited from the parent session; per-role model routing is not implemented yet.

## Verify

```bash
node --test test/*.test.mjs
```

12 unit tests cover the task state machine, review rewind, escalation/resume, memory isolation and persistence, single-active-task locking, concurrent task creation and configurable default workflows.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Chinese) for the detailed design.
