import { TeamStore, TeamError } from './src/team-store.mjs'
import { randomUUID } from 'node:crypto'
import { manageTick } from './src/tick.mjs'
import {
  TemplateLibrary,
  buildTeamTemplateApplyPlan,
  resolveTemplateModelPreferences,
  templateRolesFromSnapshot,
} from './src/team-templates.mjs'

export const name = 'superteam'
export const inject = ['tools', 'workingDirectory']

function objectSchema(properties, required = []) {
  return {
    type: 'object',
    properties,
    additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  }
}

function stringParam(description) {
  return { type: 'string', description }
}

function toolOutput() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  }
}

function applySessionTitle(ctx, agent, target) {
  if (!target || !agent?.session) return
  const titleService = typeof ctx.get === 'function' ? ctx.get('sessionTitle') : undefined
  if (!titleService || typeof titleService.rename !== 'function') {
    target.title_applied = false
    return
  }
  try {
    titleService.rename(agent.session, target.title)
    target.title_applied = true
  } catch (error) {
    target.title_applied = false
    target.title_error = error instanceof Error ? error.message : String(error)
  }
}

function makeTool(ctx, definition) {
  return {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam tools require an agent context')
        const root = await ctx.workingDirectory.ensure(agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const result = await definition.run(store, { ...input, sessionId }, { agent, exec })
        if (definition.afterRun && result) await definition.afterRun(result, { agent, exec, store })
        return result
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
}

function makeTickTool(ctx, scheduleCtx) {
  return {
    name: 'superteam_tick',
    description: 'Manage the long-term scheduled check-in for this project primary PM session. Call ensure ONLY when the user explicitly asks for long-term / scheduled / automatic / proactive follow-up of this project. Call status, pause, or disable when the user asks about, changes, or stops that schedule. Never call ensure, pause, or disable on your own initiative, and never call superteam_tick from a scheduled tick message. ensure creates or updates one recurring DSH schedule targeted at the current primary PM session; it does not work while DSH is not running. This tool is only available in the Superteam PM preset.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['ensure', 'status', 'pause', 'disable'], description: 'ensure = create/update/resume the recurring check-in; status = inspect it; pause = temporarily stop it; disable = remove it.' },
      every_minutes: {
        type: 'integer',
        minimum: 1,
        maximum: 10080,
        description: 'For action=ensure: minutes between background check-ins, 1 through 10080. Omit to reuse the current interval, or 60 minutes when none exists.',
      },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_tick requires an agent context')
        const root = await ctx.workingDirectory.ensure(agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await manageTick({
          schedule: scheduleCtx.schedule,
          store,
          args: input,
          sessionId,
          actorSessionId: sessionId,
          signal: exec.signal,
        })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
}

function makeSubagentTool(ctx, subagentCtx) {
  return {
    name: 'subagent',
    description: 'Start the specialist worker for the currently active superteam_claim. Use the exact name and a short description. Dispatch loads the saved complete work packet for this claim so forwarded text cannot omit requirements. The tool looks up the role model configured in .super-team/config.json and launches the child with that provider/model; omitted role model inherits the PM model. Only an active claimed worker can be started, and the same claim cannot be started twice. The child runs under the internal superteam-worker preset and wakes you with a completion notice.',
    parameters: objectSchema({
      name: stringParam('Worker name returned by superteam_claim (for example dev-t0001-1).'),
      description: stringParam('Short description of the job for display.'),
    }, ['name', 'description']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('subagent tool requires an agent context')
        const root = await ctx.workingDirectory.ensure(agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const workerName = typeof input.name === 'string' ? input.name.trim() : ''
        if (!workerName) throw new Error('name is required')
        if (typeof input.description !== 'string' || !input.description.trim()) throw new Error('description is required')
        const info = await store.getActiveWorkerForDispatch({ sessionId, workerName })
        const options = info.model
          ? {
            provider: info.model.provider,
            model: info.model.model,
            ...(info.model.reasoning_effort ? { reasoningEffort: info.model.reasoning_effort } : {}),
          }
          : undefined
        const started = await subagentCtx.subagents.startActivation({
          provider: 'spawn',
          label: input.description.trim(),
          name: workerName,
          prompt: [{ type: 'text', text: info.instruction }],
          parent: agent,
          agentPreset: 'superteam-worker',
          ...(info.worktree_path ? { cwd: info.worktree_path } : {}),
          ...(options ? { agentOptions: options } : {}),
          signal: exec.signal,
          delivery: 'parent',
        })
        const startedName = started?.name ?? workerName
        try {
          await store.markWorkerDispatched({ sessionId, workerName, workerSessionId: started?.childId ?? null })
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          throw new Error(`worker ${startedName} was started, but recording the dispatch failed: ${detail}; use list_agents and do not spawn this worker again`)
        }
        return {
          kind: 'activation',
          name: startedName,
          worker_session_id: started?.childId ?? null,
          worktree_path: info.worktree_path ?? null,
          role: info.role,
          model: info.model,
        }
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
}

function summarizeTemplate(template) {
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    builtin: template.builtin,
    roles: Object.entries(template.roles).map(([roleId, role]) => ({
      role: roleId,
      name: role.name,
      assignable: role.assignable,
    })),
    default_steps: [...template.default_steps],
  }
}

function currentRolesFromSnapshot(snapshot) {
  const roles = {}
  for (const role of snapshot.roles ?? []) {
    roles[role.role] = {
      name: role.name,
      assignable: role.assignable,
      charter: role.charter,
      model: role.model ?? null,
    }
  }
  return roles
}

function steeringMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

async function cancelActiveTarget(ctx, subagentCtx, info) {
  if (info.claimant === 'role-seat' && info.seat_session_id) {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    const seat = agents && typeof agents.get === 'function' ? agents.get(info.seat_session_id) : undefined
    if (seat && typeof seat.cancel === 'function') {
      seat.cancel({ kind: 'user' })
      return { cancelled: true, method: 'seat-cancel' }
    }
    return { cancelled: false, method: 'seat-cancel-unavailable' }
  }
  if (!info.worker_session_id) return { cancelled: false, method: 'no-worker-session' }
  const subagents = subagentCtx.subagents
  if (subagents && typeof subagents.interruptByUser === 'function') {
    await subagents.interruptByUser(info.worker_session_id)
    return { cancelled: true, method: 'subagent-interrupt' }
  }
  if (subagents && typeof subagents.interrupt === 'function') {
    subagents.interrupt(info.worker_session_id, { kind: 'user' })
    return { cancelled: true, method: 'subagent-interrupt' }
  }
  return { cancelled: false, method: 'subagent-service-unavailable' }
}

function makeWorkerControlTool(ctx, subagentCtx) {
  return makeTool(ctx, {
    name: 'superteam_worker_control',
    description: 'Inspect or control one currently active work step. Use status to read its role/model/claimant/worktree/start time/lease. Use heartbeat to renew the active lease when a legitimate long-running worker is near expiry. Use steer to send a concise steering message to the live worker or role seat (for example "stop expanding scans and deliver with current evidence") without cancelling it. Use stop to interrupt the worker and move the task to needs_human while preserving its worktree/branch; use retry to interrupt and requeue the same step immediately (counts as a retry). Never use these to bypass independent testing/audit or to edit the ledger by hand.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['status', 'heartbeat', 'steer', 'stop', 'retry'], description: 'status = inspect; heartbeat = renew the active lease; steer = send steering; stop = interrupt and needs_human; retry = interrupt and requeue the same step.' },
      task_id: stringParam('Active task id, for example T0002.'),
      message: stringParam('Required for steer: concise instruction sent to the live worker.'),
      reason: stringParam('Optional short reason for stop/retry, stored in the ledger feedback.'),
    }, ['action', 'task_id']),
    run: async (store, args, { agent, exec }) => {
      if (args.action === 'status') {
        return store.getActiveWorkerForControl({ sessionId: args.sessionId, task_id: args.task_id })
      }
      if (args.action === 'heartbeat') {
        return store.heartbeatActiveWork({ sessionId: args.sessionId, task_id: args.task_id })
      }
      if (args.action === 'steer') {
        const info = await store.getActiveWorkerForControl({ sessionId: args.sessionId, task_id: args.task_id })
        const message = typeof args.message === 'string' ? args.message.trim() : ''
        if (!message) throw new TeamError('INVALID_ARGS', 'message is required for action=steer')
        if (info.claimant === 'role-seat') {
          const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
          const seat = agents && typeof agents.get === 'function' ? agents.get(info.seat_session_id) : undefined
          if (!seat || typeof seat.steer !== 'function') {
            throw new TeamError('WORKER_UNAVAILABLE', `role seat ${info.seat_session_id ?? '-'} is not live or cannot receive steering`)
          }
          seat.steer(steeringMessage(message))
        } else {
          if (!info.worker_session_id) throw new TeamError('WORKER_UNAVAILABLE', 'this active step has no live worker session id yet')
          const subagents = subagentCtx.subagents
          if (!subagents || typeof subagents.sendMessage !== 'function') {
            throw new TeamError('WORKER_UNAVAILABLE', 'the subagent messaging service is unavailable')
          }
          await subagents.sendMessage(agent, info.worker_session_id, [{ type: 'text', text: message }], { signal: exec.signal })
        }
        return { steered: true, task_id: info.task_id, role: info.role, target: info.claimant === 'role-seat' ? 'seat' : 'worker', message }
      }
      if (args.action === 'stop' || args.action === 'retry') {
        const info = await store.getActiveWorkerForControl({ sessionId: args.sessionId, task_id: args.task_id })
        const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim() : ''
        let result
        if (args.action === 'stop') {
          result = await store.interruptRoleWork({ sessionId: args.sessionId, role: info.role, reason: reason || 'PM 停止了卡住/超时的 worker，保留现场等待决定' })
        } else {
          result = await store.requeueActiveWork({ sessionId: args.sessionId, task_id: args.task_id, reason: reason || 'PM 重试卡住/超时的 worker，保留当前工作区现场' })
        }
        const cancellation = await cancelActiveTarget(ctx, subagentCtx, info)
        return { ...result, cancellation }
      }
      throw new TeamError('INVALID_ARGS', 'action must be status, steer, stop, or retry')
    },
  })
}

export function apply(ctx, options = {}) {
  const templateLibrary = new TemplateLibrary({ file: options.templateFile })
  const tools = [
    makeTool(ctx, {
      name: 'superteam_status',
      description: 'Read the compact Super Agent Team ledger status and bind this session as project PM headquarters on first use. Returns project/office state, role memory stats, ready work/delivery with can_claim, all active claims, parallel readiness/capacity, task worktree/integration state, and tasks waiting for a human. PM memory text and recent deliveries are omitted by default. Set include_memory or include_delivered only when that detail is needed. If office.is_primary_pm is false, do not mutate team state. This tool exists only in the Superteam PM preset.',
      parameters: objectSchema({
        include_memory: { type: 'boolean', description: 'Include a bounded recent excerpt of PM memory. Defaults to false.' },
        include_delivered: { type: 'boolean', description: 'Include recent delivered task summaries. Defaults to false.' },
      }),
      run: (store, args) => store.status(args),
      afterRun: (result, { agent }) => {
        if (result.office?.newly_bound) applySessionTitle(ctx, agent, result.office)
      },
    }),
    makeTool(ctx, {
      name: 'superteam_task_create',
      description: 'Add a task to the project team queue. In the same long-lived PM session the user may keep assigning new requests; each request becomes a task in the ledger with title, objective, concrete acceptance criteria, and optional ordered assignable role ids in steps. The default flow is planner -> developer -> tester -> auditor unless the project config overrides it. A goal argument, when supplied, updates the project goal. For parallel mode, write_scopes are required to be meaningful and become hard locks; include them when the user wants parallel work. depends_on can declare existing task ids that must be delivered first; model_overrides can select a faster model or lower reasoning for a role or a specific step of this task. The PM should delegate the work instead of implementing it itself.',
      parameters: objectSchema({
        title: stringParam('Short task title.'),
        objective: stringParam('What should be achieved and why.'),
        acceptance: stringParam('Concrete, checkable acceptance criteria.'),
        steps: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered assignable role ids, for example ["planner","developer","tester","auditor"]. Omit to use the configured default flow.',
        },
        priority: { type: 'string', enum: ['high', 'normal', 'low'], description: 'Task priority. Defaults to normal.' },
        context: stringParam('Additional constraints, relevant paths, or background.'),
        write_scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Workspace-relative paths the task may touch. In parallel mode these are hard write locks: overlapping scopes cannot be active at the same time, empty scopes lock the whole project, and wildcards are treated conservatively as whole-project locks.',
        },
        depends_on: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional task ids that must be delivered before this task can be claimed (for example ["T0001"]). Dependencies form a DAG because new tasks may only depend on existing tasks.',
        },
        model_overrides: {
          type: 'object',
          description: 'Optional per-task model/reasoning overrides keyed by role id (applies to every step of that role) or step:<index> (for one exact step). Each value is { provider, model, reasoning_effort? }. Used for faster routes or lower reasoning on mechanical steps; the actual route is recorded in the claim/history.',
          additionalProperties: {
            type: 'object',
            properties: {
              provider: stringParam('DSH LLM provider route id.'),
              model: stringParam('Exact model id on that provider route.'),
              reasoning_effort: stringParam('Optional provider-supported reasoning effort id.'),
            },
            required: ['provider', 'model'],
            additionalProperties: false,
          },
        },
        budget: {
          type: 'object',
          description: 'Optional soft worker budget for this task: max_steps (1-200), soft_minutes (1-1440), max_output_chars (200-20000). The packet tells the worker to stop expanding at budget and report with current real evidence; soft_minutes is also enforced by a Host steering watchdog.',
          properties: {
            max_steps: { type: 'integer', minimum: 1, maximum: 200, description: 'Soft maximum model/tool steps for a worker.' },
            soft_minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'Soft elapsed minutes before the Host sends a wrap-up steering message.' },
            max_output_chars: { type: 'integer', minimum: 200, maximum: 20000, description: 'Target maximum final report characters.' },
          },
          additionalProperties: false,
        },
        memory_filter: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional keywords for selecting only matching role-memory lines in this task work packet (max 10, each up to 80 chars). The full role memory remains in the read-only handoff file.',
        },
        goal: stringParam('Optional overall project goal; stores it in the project ledger when provided.'),
      }, ['title', 'objective', 'acceptance']),
      run: (store, args) => store.taskCreate(args),
    }),
    makeTool(ctx, {
      name: 'superteam_claim',
      description: 'Claim the next ready step of a task before dispatching exactly one worker. With the default maxParallelWorkers=1 only one task can be active; when the user enabled parallel mode and the project is a clean git root with an integration command, up to maxParallelWorkers tasks can be active in isolated task worktrees, subject to write-scope locks and serial tester/auditor resources. For a work step the result contains worker_name, token, worktree_path/worktree_branch when isolated, and a complete instruction (work packet) to use as the subagent prompt; keep the token for superteam_complete. For a ready-delivery task it returns a delivery packet and token; do not spawn a worker for that kind. A stale active entry includes its token so the PM can retry or block it after checking the worker.',
      parameters: objectSchema({ task_id: stringParam('Task id returned by superteam_status or superteam_task_create.') }, ['task_id']),
      run: (store, args) => store.claim(args),
    }),
    makeTool(ctx, {
      name: 'superteam_complete',
      description: 'Record the result of the currently claimed work step. outcome=done advances the flow; changes sends review feedback back to the most recent developer step (or the previous step); retry retries the same step; blocked turns the step into a user decision. On the final done step of an isolated task, the Host commits the task worktree, merges it serially into the main line, runs the configured integration regression command, and only then makes the task ready for delivery; if another serial tester/auditor step is active, complete returns RESOURCE_LOCKED and must be retried after it finishes without discarding the worker result. An integration failure returns status pending (automatic rework on the same branch) or needs_human for conflicts/environment failures. Use the worker final response fields OUTCOME, SUMMARY, EVIDENCE, RISKS, and pass MEMORY as memory_note so it is stored in that role private memory. Requires the claim token. Call superteam_status afterwards when queue details or new ready work are needed.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        token: stringParam('Claim token returned by superteam_claim.'),
        outcome: { type: 'string', enum: ['done', 'changes', 'retry', 'blocked'], description: 'Result of the step.' },
        summary: stringParam('Worker summary, or why the step could not complete.'),
        evidence: stringParam('Real files, commands, test results, or review findings.'),
        risks: stringParam('Remaining risks or follow-ups.'),
        memory_note: stringParam('At most 1-2 durable non-sensitive lessons to append to this role private memory. Omit or pass "none" if nothing is worth remembering.'),
      }, ['task_id', 'token', 'outcome', 'summary']),
      run: (store, args) => store.complete(args),
    }),
    makeTool(ctx, {
      name: 'superteam_deliver',
      description: 'Finish delivery of a task that was claimed in ready-delivery mode. Saves the final user-facing report under .super-team/deliveries and marks the task delivered. Pass the same report you send to the user, focused on outcome, evidence, risks, and next steps. Optionally pass one durable PM memory note about this user or project.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        token: stringParam('Delivery token returned by superteam_claim.'),
        report: stringParam('The complete final user-facing delivery report.'),
        memory_note: stringParam('Optional durable non-sensitive lesson for the PM private memory, for example a stable user preference or project convention learned during this task.'),
      }, ['task_id', 'token', 'report']),
      run: (store, args) => store.deliver(args),
    }),
    makeTool(ctx, {
      name: 'superteam_escalate',
      description: 'Mark a task as needing a human decision when no work step is active. Ask one concise question, optionally with choices. Use this for scope changes, approvals, or decisions only the user can make. After the user answers, call superteam_resume.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        question: stringParam('A concise question for the user, with enough context to decide.'),
        options: { type: 'array', items: { type: 'string' }, description: 'Optional short answer choices.' },
      }, ['task_id', 'question']),
      run: (store, args) => store.escalate(args),
    }),
    makeTool(ctx, {
      name: 'superteam_resume',
      description: 'Record the user answer for a needs_human task and return the task to the team loop. This resets the local failure budget. Call superteam_status afterwards.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        answer: stringParam('The user answer or decision, including any constraints they gave.'),
      }, ['task_id', 'answer']),
      run: (store, args) => store.resume(args),
    }),
    makeTool(ctx, {
      name: 'superteam_memory',
      description: 'Read, search, or edit one role private long-term memory. Use role="pm" for user preferences and project conventions. read returns a bounded recent excerpt by default; set full=true only when the complete file is required. search returns matching lines using local keyword matching. append adds a timestamped note; replace rewrites the role memory body for compaction. Only store durable, non-sensitive facts. Never store credentials, secrets, or hidden reasoning.',
      parameters: objectSchema({
        role: stringParam('Role id, for example pm, planner, developer, tester, or auditor.'),
        action: { type: 'string', enum: ['read', 'search', 'append', 'replace'], description: 'Operation to perform.' },
        query: stringParam('Required for search. One or more keywords to find in existing memory lines.'),
        max_chars: { type: 'integer', minimum: 1, maximum: 12000, description: 'Maximum content characters. For search, the limit applies to matching-line text and excludes query and result metadata. Defaults to a bounded excerpt.' },
        max_results: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum matching lines for search. Defaults to 5.' },
        full: { type: 'boolean', description: 'For read only. Return the full memory file when true.' },
        content: stringParam('Required for append and replace. For replace this is the new body after the generated header; for append this is one durable note.'),
      }, ['role', 'action']),
      run: (store, args) => store.memory(args),
    }),
    makeTool(ctx, {
      name: 'superteam_adopt_session',
      description: 'Move the project long-term PM headquarters to this session. Only call after the user explicitly confirms they want to move or replace the project primary PM session (for example, the old PM session is lost). Requires confirm=true. It refuses while a task is active/delivering; there must be no active work. If a tick schedule existed, call superteam_tick(action="ensure", every_minutes=...) afterwards to retarget it to this session without creating a duplicate.',
      parameters: objectSchema({
        confirm: { type: 'boolean', description: 'Must be true; only after the user explicitly confirms moving the project headquarters to this session.' },
        reason: stringParam('Optional short reason supplied by the user for moving the headquarters.'),
      }, ['confirm']),
      run: (store, args) => store.adoptSession(args),
      afterRun: (result, { agent }) => {
        if (result.adopted || result.already_primary) applySessionTitle(ctx, agent, result)
      },
    }),
    makeTool(ctx, {
      name: 'superteam_role_config',
      description: 'Inspect or change project roles, optional employee codenames, per-role model routes and per-role autonomous wake. Use action="list" to see roles, charters, codenames, models and wake settings. Use action="set" or "delete" when the user asks to add, change or remove a role/person. Deletion keeps memory and history, removes the role from default steps, and rejects the PM, the last assignable role or roles referenced by unfinished tasks. Role ids are lowercase letters/digits/_/-. A role model is { provider, model, reasoning_effort? } using a configured DSH route; omit model to keep the existing route, or set clear_model=true to inherit. codename is an optional project-unique display name; omitted/blank codenames are generated randomly and never replace the stable role id or function name. wake_enabled + wake_every_minutes only enable when the user explicitly asks that role to work autonomously and its direct chat has been opened once; the PM role cannot use it. New roles do not change default steps automatically.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'set', 'delete'], description: 'list = inspect roles; set = create or update a role; delete = remove a role configuration while retaining its files.' },
        role: stringParam('For action=set or delete: role id, lowercase letters/digits/_/- (for example balance, writer, planner).'),
        name: stringParam('For action=set: display name, for example "数值 / 平衡".'),
        charter: stringParam('For action=set: the role responsibilities and boundaries used in work packets.'),
        assignable: { type: 'boolean', description: 'For action=set: whether tasks may assign steps to this role. Defaults to true for new roles; the pm role must remain non-assignable.' },
        model: objectSchema({
          provider: stringParam('DSH LLM provider route id, for example commandcode.'),
          model: stringParam('Exact model id on that provider route.'),
          reasoning_effort: stringParam('Optional provider-supported reasoning effort id.'),
        }, ['provider', 'model']),
        clear_model: { type: 'boolean', description: 'For action=set: true clears the role model so workers inherit the PM model.' },
        codename: { type: 'string', description: 'For action=set: optional project-unique employee codename, for example 青禾. Leave omitted to keep an existing codename; a new role with no codename gets a random unique one. It never changes role id or function name.' },
        wake_enabled: { type: 'boolean', description: 'For action=set: enable (true) or disable (false) this role seat autonomous wake. Only when the user explicitly requests autonomous work for this role; requires an existing direct chat binding and is rejected for the PM role.' },
        wake_every_minutes: { type: 'number', description: 'For action=set with wake: cool-down/fallback check interval in minutes (5-1440, default 30). Wakes are event-first: the Host only wakes an idle seat when a step assigned to this exact role is ready.' },
      }, ['action']),
      run: (store, args) => store.configureRole(args),
    }),
    makeTool(ctx, {
      name: 'superteam_team_settings',
      description: 'Inspect or change project-wide team execution settings, especially parallel safety. Use get to inspect. Use set only when the user explicitly asks for parallel workers / faster throughput. max_parallel_workers > 1 requires a non-empty integration_command and a clean git project whose root is the workspace; the Host creates one worktree and branch per task, enforces write scopes and serial tester/auditor resources, then merges each finished task serially into the main line and runs integration_command as the regression gate before delivery. Without these conditions new claims fall back to the original single-active shared-workspace flow. Never enable parallel mode on your own initiative.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['get', 'set'], description: 'get = read current settings and whether parallel mode is currently usable; set = update the supplied settings.' },
        max_parallel_workers: { type: 'integer', minimum: 1, maximum: 8, description: 'For action=set: maximum active/delivering tasks (1 keeps the original single-active mode; >1 enables isolated parallel tasks when the repo and integration command are ready).' },
        integration_command: { type: 'string', description: 'For action=set: shell regression command run serially in a temporary integration worktree after merging a task branch and before delivery. Required when max_parallel_workers > 1. Example: npm test.' },
        integration_timeout_ms: { type: 'integer', minimum: 1000, maximum: 3600000, description: 'For action=set: regression command timeout in milliseconds (default 300000).' },
        lock_lease_minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'For action=set: minutes before an active worker lease expires without a heartbeat. The Host watchdog expires overdue leases into needs_human (releasing active/serial resources while preserving the task branch); default 60. PM can renew with superteam_worker_control(action="heartbeat").' },
        serial_roles: { type: 'array', items: { type: 'string' }, description: 'For action=set: roles whose work steps and check/build/audit resources must run one at a time (default tester and auditor).' },
        role_concurrency: { type: 'object', additionalProperties: { type: 'integer', minimum: 1, maximum: 8 }, description: 'For action=set: per-role active-step caps, e.g. {"developer":2,"planner":1}. Omitted roles use max_parallel_workers. Values are clamped to max_parallel_workers.' },
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'get') {
          const snapshot = await store.panelSnapshot({ sessionId: args.sessionId })
          const settings = snapshot.settings ?? {}
          const state = { tasks: snapshot.tasks ?? [] }
          return {
            settings: {
              maxParallelWorkers: settings.maxParallelWorkers ?? 1,
              integrationCommand: settings.integrationCommand ?? '',
              integrationTimeoutMs: settings.integrationTimeoutMs ?? 300000,
              serialRoles: settings.serialRoles ?? [],
              roleConcurrency: settings.roleConcurrency ?? {},
              lockLeaseMinutes: settings.lockLeaseMinutes ?? 60,
            },
            parallel: snapshot.parallel ?? null,
            tasks: state.tasks.map(task => ({
              task_id: task.id,
              status: task.status,
              write_scopes: task.write_scopes ?? [],
              worktree: task.worktree ?? null,
              integration: task.integration ?? null,
            })),
          }
        }
        if (args.action === 'set') {
          const input = { sessionId: args.sessionId }
          for (const key of ['max_parallel_workers', 'integration_command', 'integration_timeout_ms', 'serial_roles', 'role_concurrency', 'lock_lease_minutes']) {
            if (args[key] !== undefined) input[key] = args[key]
          }
          return store.configureSettings(input)
        }
        throw new TeamError('INVALID_ARGS', 'action must be get or set')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_team_template',
      description: 'Inspect and apply reusable team templates for this project. Templates define role rosters, charters, assignable flags and default workflow; they do not add DSH presets. Use action="list" when the user asks what team types exist, action="preview" before proposing a template, and action="apply" only after the user explicitly asks for or confirms that template. Applying is performed by the primary PM session: a project with tasks merges new roles and updates same-id roles while keeping old roles, history, memory, existing task steps and existing role models; a project without tasks replaces the initial roster. action="save_current" creates a custom template from the current team only when the user explicitly asks to save it. Never create or apply a template on your own initiative.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'preview', 'apply', 'save_current'], description: 'list = list built-in and custom templates; preview = show the safe diff for this project; apply = apply the template after explicit user request/confirmation; save_current = save the current project roster as a custom template.' },
        template_id: stringParam('For action=preview or apply: template id returned by action=list.'),
        name: stringParam('For action=save_current: custom template name.'),
        description: stringParam('For action=save_current: optional short description.'),
      }, ['action']),
      run: async (store, args, { agent }) => {
        if (args.action === 'list') {
          const templates = await templateLibrary.list()
          return { templates: templates.map(summarizeTemplate) }
        }
        if (args.action === 'preview' || args.action === 'apply') {
          if (typeof args.template_id !== 'string' || !args.template_id.trim()) {
            throw new TeamError('INVALID_ARGS', 'template_id is required for preview or apply')
          }
          const template = await templateLibrary.get(args.template_id.trim())
          const resolved = await resolveTemplateModelPreferences(ctx, template)
          if (args.action === 'preview') {
            const snapshot = await store.panelSnapshot({ sessionId: args.sessionId })
            const plan = buildTeamTemplateApplyPlan({
              template: resolved.template,
              currentRoles: currentRolesFromSnapshot(snapshot),
              currentDefaultSteps: snapshot.default_steps ?? [],
              tasks: snapshot.tasks ?? [],
            })
            const added = new Set(plan.roles_added)
            const modelFallbacks = plan.mode === 'replace'
              ? resolved.fallbacks
              : resolved.fallbacks.filter((fallback) => added.has(fallback.role))
            return {
              template_id: template.id,
              template_name: template.name,
              initialized: Boolean(snapshot.initialized),
              mode: plan.mode,
              has_tasks: plan.has_tasks,
              task_count: plan.task_count,
              roles_added: plan.roles_added,
              roles_updated: plan.roles_updated,
              roles_removed: plan.roles_removed,
              roles_kept: plan.roles_kept,
              default_steps_before: plan.default_steps_before,
              default_steps_after: plan.default_steps_after,
              assignment_warnings: plan.assignment_warnings,
              model_fallbacks: modelFallbacks,
            }
          }
          const applied = await store.applyTeamTemplate({ sessionId: args.sessionId, template: resolved.template })
          const title = { title: applied.title }
          applySessionTitle(ctx, agent, title)
          return {
            ...applied,
            title_applied: title.title_applied ?? false,
            ...(title.title_error ? { title_error: title.title_error } : {}),
          }
        }
        if (args.action === 'save_current') {
          const snapshot = await store.panelSnapshot({ sessionId: args.sessionId })
          if (!snapshot.initialized) {
            throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
          }
          if (snapshot.office?.pm_session_id && snapshot.office.pm_session_id !== args.sessionId) {
            throw new TeamError('NOT_PRIMARY_PM', `this project already has a long-term PM session: ${snapshot.office.pm_session_id}; open that session to save its team as a template`)
          }
          const source = templateRolesFromSnapshot(snapshot)
          const template = await templateLibrary.create({
            name: args.name,
            description: args.description,
            roles: source.roles,
            default_steps: source.default_steps,
          })
          return { saved: true, template: summarizeTemplate(template) }
        }
        throw new TeamError('INVALID_ARGS', 'action must be list, preview, apply, or save_current')
      },
    }),
  ]
  for (const tool of tools) {
    ctx.effect(() => ctx.tools.register(tool))
  }
  ctx.inject(['schedule'], (scheduleCtx) => {
    scheduleCtx.effect(() => scheduleCtx.tools.register(makeTickTool(ctx, scheduleCtx)))
  })
  ctx.inject(['subagents'], (subagentCtx) => {
    subagentCtx.effect(() => subagentCtx.tools.register(makeSubagentTool(ctx, subagentCtx)))
    subagentCtx.effect(() => subagentCtx.tools.register(makeWorkerControlTool(ctx, subagentCtx)))
  })
}
