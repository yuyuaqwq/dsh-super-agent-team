import { TeamStore, TeamError } from './src/team-store.mjs'
import { randomUUID } from 'node:crypto'
import { manageTick } from './src/tick.mjs'
import {
  TemplateLibrary,
  buildTeamTemplateApplyPlan,
  resolveTemplateModelPreferences,
  templateRolesFromSnapshot,
} from './src/team-templates.mjs'
import { createEmployeeGuard } from './src/employee-guard.mjs'
import { stageInterruptedWorkerMemory } from './src/memory-candidate.mjs'
import { syncLiveEmployeeChatModel } from './src/employee-chat-model.mjs'
import { ensureEmployeeChatSeat } from './src/employee-chat-seat.mjs'
import { triggerEmployeeWake } from './src/employee-wake-trigger.mjs'
import { resolveGuardRepoPolicySync } from './src/repo-access.mjs'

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

function revisionParam(description = 'Task revision returned by superteam_status or a previous task tool. Required; a stale value is rejected with TASK_STALE_REVISION.') {
  return { type: 'integer', minimum: 1, description }
}

function toolOutput() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  }
}

const ticketTypeParam = {
  type: 'string',
  description: 'Work-item type key configured for this project (built-in keys feature, bug, task, research, chore, epic or a project custom key). Defaults to task when omitted. When steps are omitted, the selected type default workflow is used.',
}

const reporterRoleParam = {
  type: 'string',
  description: 'Optional reporter role id (for example planner or tester); defaults to pm when the primary PM creates the ticket.',
}

const employeeUidParam = {
  type: 'string',
  description: 'Employee UID such as E0001. Employees own identity, roles, charter, model, wake, memory and chats; use superteam_status.employees to discover them.',
}

const stepAssigneesParam = {
  type: 'array',
  items: { type: ['string', 'null'] },
  description: 'Optional employee assignment aligned with steps: one employee UID or null per step. An employee must hold that step role. null means any enabled employee holding the role may claim; an explicit UID restricts the step to that employee.',
}

const ticketSeverityParam = {
  type: ['string', 'null'],
  enum: ['blocker', 'critical', 'major', 'minor', 'trivial', null],
  description: 'Optional severity: blocker, critical, major, minor, trivial, or null to clear.',
}

const ticketLabelsParam = {
  type: 'array',
  items: { type: 'string' },
  description: 'Optional labels (at most 20, each non-empty and at most 40 characters).',
}

const ticketParentParam = {
  type: ['string', 'null'],
  description: 'Optional parent/epic ticket id (must already exist; no cycles), or null to clear.',
}

const ticketRelationsParam = {
  type: 'array',
  description: 'Optional informational relations: { type: "relates_to"|"duplicates", task_id: "Txxxx" }. Execution blocking remains depends_on.',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['type', 'task_id'],
    properties: {
      type: { type: 'string', enum: ['relates_to', 'duplicates'] },
      task_id: { type: 'string', description: 'Existing task id (T0001 style).' },
    },
  },
}

const ticketCustomFieldsParam = {
  type: 'object',
  additionalProperties: true,
  description: 'Custom field values keyed by field key, using the definitions managed by superteam_ticket_fields. text = non-empty string; number = finite number; date = YYYY-MM-DD; checkbox = true/false; select = one of the field options. On task update this is a partial patch: omitted keys stay unchanged and null clears a key. Undefined field keys are rejected.',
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

const EMPLOYEE_WAKE_TOOLS = new Set([
  'superteam_autonomy',
  'superteam_version',
  'superteam_ticket',
  'superteam_task_create',
  'superteam_task_update',
  'superteam_claim',
  'superteam_complete',
  'superteam_deliver',
  'superteam_escalate',
  'superteam_resume',
  'superteam_employees',
  'superteam_role_config',
  'superteam_team_settings',
  'superteam_team_template',
  'superteam_worker_control',
  'superteam_repos',
])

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
        if (EMPLOYEE_WAKE_TOOLS.has(definition.name)) triggerEmployeeWake()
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
    ticket_types: structuredClone(template.ticket_types ?? []),
  }
}

function currentRolesFromSnapshot(snapshot) {
  const roles = {}
  for (const role of snapshot.roles ?? []) {
    roles[role.role] = {
      name: role.name,
      assignable: role.assignable,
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
  if (info.claimant === 'employee-seat' && info.seat_session_id) {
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
    description: 'Inspect or control one currently active work step. Use status to read its employee identity, role, model, claimant, worktree, start time, lease and revision. Use heartbeat to renew the active lease when a legitimate long-running worker is near expiry. Use steer to send a concise steering message to the live worker or employee seat (for example "stop expanding scans and deliver with current evidence") without cancelling it. Use stop to interrupt the worker and move the task to needs_human while preserving its worktree/branch; use retry to interrupt and requeue the same step immediately (counts as a retry). heartbeat, stop and retry require expected_revision from status. Never use these to bypass independent testing/audit or to edit the ledger by hand.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['status', 'heartbeat', 'steer', 'stop', 'retry'], description: 'status = inspect; heartbeat = renew the active lease; steer = send steering; stop = interrupt and needs_human; retry = interrupt and requeue the same step.' },
      task_id: stringParam('Active task id, for example T0002.'),
      message: stringParam('Required for steer: concise instruction sent to the live worker.'),
      reason: stringParam('Optional short reason for stop/retry, stored in the ledger feedback.'),
      expected_revision: revisionParam('Required for heartbeat, stop and retry.'),
    }, ['action', 'task_id']),
    run: async (store, args, { agent, exec }) => {
      if (args.action === 'status') {
        return store.getActiveWorkerForControl({ sessionId: args.sessionId, task_id: args.task_id })
      }
      if (args.action === 'heartbeat') {
        if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
          throw new TeamError('INVALID_ARGS', 'expected_revision is required for action=heartbeat')
        }
        return store.heartbeatActiveWork({ sessionId: args.sessionId, task_id: args.task_id, expected_revision: args.expected_revision })
      }
      if (args.action === 'steer') {
        const info = await store.getActiveWorkerForControl({ sessionId: args.sessionId, task_id: args.task_id })
        const message = typeof args.message === 'string' ? args.message.trim() : ''
        if (!message) throw new TeamError('INVALID_ARGS', 'message is required for action=steer')
        if (info.claimant === 'employee-seat') {
          const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
          const seat = agents && typeof agents.get === 'function' ? agents.get(info.seat_session_id) : undefined
          if (!seat || typeof seat.steer !== 'function') {
          throw new TeamError('WORKER_UNAVAILABLE', `employee seat ${info.seat_session_id ?? '-'} is not live or cannot receive steering`)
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
        return { steered: true, task_id: info.task_id, role: info.role, employee_uid: info.employee_uid ?? null, target: info.claimant === 'employee-seat' ? 'seat' : 'worker', message }
      }
      if (args.action === 'stop' || args.action === 'retry') {
        if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
          throw new TeamError('INVALID_ARGS', `expected_revision is required for action=${args.action}`)
        }
        const info = await store.getActiveWorkerForControl({ sessionId: args.sessionId, task_id: args.task_id })
        const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim() : ''
        let result
        if (args.action === 'stop') {
          result = await store.interruptEmployeeWork({ sessionId: args.sessionId, employee_uid: info.employee_uid, reason: reason || 'PM 停止了卡住/超时的 worker，保留现场等待决定', expected_revision: args.expected_revision })
        } else {
          result = await store.requeueActiveWork({ sessionId: args.sessionId, task_id: args.task_id, reason: reason || 'PM 重试卡住/超时的 worker，保留当前工作区现场', expected_revision: args.expected_revision })
        }
        const memoryCandidate = await stageInterruptedWorkerMemory(ctx, store, {
          taskId: info.task_id,
          employeeUid: info.employee_uid,
          role: info.role,
          stepIndex: info.step_index,
          workerSessionId: info.worker_session_id,
          reason: reason || (args.action === 'stop' ? 'PM 停止了卡住/超时的 worker' : 'PM 重试卡住/超时的 worker'),
        })
        const cancellation = await cancelActiveTarget(ctx, subagentCtx, info)
        return { ...result, cancellation, memory_candidate: memoryCandidate }
      }
      throw new TeamError('INVALID_ARGS', 'action must be status, steer, stop, or retry')
    },
  })
}

export function apply(ctx, options = {}) {
  const getAgentCwd = agent => {
    try {
      return agent?.session ? ctx.workingDirectory.get(agent.session) : undefined
    } catch {
      return undefined
    }
  }
  ctx.effect(() => ctx.tools.guard(createEmployeeGuard({
    getCwd: getAgentCwd,
    protectTeamControl: false,
    getRepoPolicy: (execution, { cwd }) => resolveGuardRepoPolicySync({
      cwd,
      sessionId: execution?.agent?.session?.id ?? execution?.agent?.id,
      mode: 'pm',
    }),
  })))

  const templateLibrary = new TemplateLibrary({ file: options.templateFile })
  const scheduleHolder = { current: null }
  const tools = [
    makeTool(ctx, {
      name: 'superteam_status',
      description: 'Read the compact Super Agent Team ledger status and bind this session as project PM headquarters on first use. Returns project/office state, employees (UID, unique name, held roles, charter, model, wake, primary-PM flag), role capability groups, employee memory stats, ready work/delivery with can_claim and eligible employees, all active claims, parallel readiness/capacity, task worktree/integration state, tasks waiting for a human, and an iteration summary. PM memory text and recent deliveries are omitted by default. Set include_memory or include_delivered only when that detail is needed. If office.is_primary_pm is false, do not mutate team state. This tool exists only in the Superteam PM preset.',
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
      name: 'superteam_autonomy',
      description: 'Manage the project-level autonomous iteration grant: status, enable, configure, pause, resume, disable, or acknowledge a watchdog notice. enable/configure/resume/disable are ONLY allowed when the user explicitly requests autonomous iteration or changes to its grant; never call them from a periodic tick. enable requires mode (queue_only or goal_autonomous), optionally a preset/overrides and max_versions, and ensures the one PM tick schedule with every_minutes so the team wakes itself; if the schedule service is unavailable or the tick cannot be ensured/refreshed, enable fails before committing a new grant and leaves any existing grant untouched. configure changes the policy for future versions only; an active version keeps its frozen policy snapshot. pause stops claiming version-linked pending tasks but lets active work finish and does not resume automatically. acknowledge only clears a watchdog notice after the PM has told the user once.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['status', 'enable', 'configure', 'pause', 'resume', 'disable', 'acknowledge'], description: 'status = inspect; enable = explicitly start/renew a user grant; configure = change policy for future versions; pause/resume/disable = grant state; acknowledge = clear a watchdog notice after telling the user once.' },
        mode: { type: 'string', enum: ['queue_only', 'goal_autonomous'], description: 'Required for enable. queue_only executes only the user-planned version queue; goal_autonomous lets the PM propose the next version only when the queue is empty, inside the grant.' },
        preset: { type: 'string', enum: ['on_ready', 'weekly_7d', 'milestone_gate'], description: 'Optional built-in iteration preset to resolve against the current team; warning-level downgrade to human approval is possible when independent review roles are missing.' },
        max_versions: { type: 'integer', minimum: 1, maximum: 50, description: 'For enable: maximum versions that this grant may activate (default from policy).' },
        every_minutes: { type: 'integer', minimum: 1, maximum: 10080, description: 'Optional PM tick interval; enable ensures one tick at this interval (default reuses the current tick or 30 minutes).' },
        overrides: { type: 'object', additionalProperties: true, description: 'Optional policy overrides: cadence.min_interval_days, release.approval, release.gate_steps, release.review_roles, scope.max_items_per_version, watchdog.stall_minutes, watchdog.version_timeout_minutes, defaults.max_versions_per_grant.' },
      }, ['action']),
      run: async (store, args, { exec }) => {
        const schedule = () => scheduleHolder.current?.schedule ?? null
        if (args.action === 'status') {
          const result = await store.autonomyStatus(args)
          if (result.state === 'active') {
            const schedule = scheduleHolder.current?.schedule
            let healthy = false
            let reason = ''
            if (!schedule || typeof schedule.view !== 'function') {
              reason = 'DSH schedule service is unavailable'
            } else {
              const snapshot = await store.status({ sessionId: args.sessionId })
              const tick = snapshot.office?.tick
              if (!tick?.scheduleId) {
                reason = 'no recurring PM tick is recorded for this project'
              } else {
                try {
                  const entry = await schedule.view({ id: tick.scheduleId })
                  healthy = Boolean(entry && entry.code !== 'schedule_not_found' && entry.status === 'active'
                    && (!entry.target?.sessionId || entry.target.sessionId === (snapshot.office?.pm_session_id ?? entry.target.sessionId)))
                  if (!healthy) reason = `the PM tick is not healthy: ${JSON.stringify(entry)}`
                } catch (error) {
                  reason = `tick lookup failed: ${error instanceof Error ? error.message : String(error)}`
                }
              }
            }
            if (!healthy) {
              const paused = await store.autonomyPauseForHost({ reason: 'tick_missing', message: reason })
              return { ...result, state: paused.state, iteration: paused.iteration, tick_missing: true, tick_message: reason }
            }
          }
          return result
        }
        if (args.action === 'enable') {
          if (!schedule()?.create || !schedule()?.list) {
            throw new TeamError('AUTONOMY_TICK_REQUIRED', 'the DSH schedule service is unavailable; autonomy cannot be enabled because it would never wake itself')
          }
          if (!['queue_only', 'goal_autonomous'].includes(args.mode)) {
            throw new TeamError('INVALID_ARGS', 'mode is required and must be queue_only or goal_autonomous')
          }
          if (args.max_versions !== undefined && (!Number.isInteger(args.max_versions) || args.max_versions < 1 || args.max_versions > 50)) {
            throw new TeamError('INVALID_ARGS', 'max_versions must be an integer between 1 and 50')
          }
          const sessionId = args.sessionId
          const before = await store.status({ sessionId })
          const everyMinutes = args.every_minutes ?? (before.office?.tick?.everySeconds ? Math.round(before.office.tick.everySeconds / 60) : 30)
          if (!Number.isInteger(everyMinutes) || everyMinutes < 1 || everyMinutes > 10080) {
            throw new TeamError('INVALID_ARGS', 'every_minutes must be an integer between 1 and 10080')
          }
          // Refresh/ensure the tick BEFORE committing a new grant. If the
          // schedule service conflicts or fails, the existing grant state is
          // left untouched instead of being disabled by a failed rollback.
          const tick = await manageTick({
            schedule: schedule(),
            store,
            args: { action: 'ensure', every_minutes: everyMinutes },
            sessionId,
            actorSessionId: sessionId,
            signal: exec.signal,
          })
          if (!tick || tick.conflict || !tick.schedule_id) {
            throw new TeamError('AUTONOMY_TICK_REQUIRED', `the PM tick could not be refreshed: ${JSON.stringify(tick)}`)
          }
          const enabled = await store.autonomyEnable(args)
          return { ...enabled, tick, tick_every_minutes: everyMinutes }
        }
        if (args.action === 'configure') {
          if (args.every_minutes !== undefined && (!schedule()?.create || !schedule()?.list)) {
            throw new TeamError('AUTONOMY_TICK_REQUIRED', 'the DSH schedule service is unavailable; cannot update the wake interval')
          }
          const updated = await store.configureIteration(args)
          if (args.every_minutes === undefined) return updated
          const tick = await manageTick({
            schedule: schedule(),
            store,
            args: { action: 'ensure', every_minutes: args.every_minutes },
            sessionId: args.sessionId,
            actorSessionId: args.sessionId,
            signal: exec.signal,
          })
          return { ...updated, tick, tick_every_minutes: args.every_minutes }
        }
        if (args.every_minutes !== undefined) {
          throw new TeamError('INVALID_ARGS', 'every_minutes is only valid with enable or configure')
        }
        if (args.action === 'pause') return store.autonomyPause(args)
        if (args.action === 'resume') return store.autonomyResume(args)
        if (args.action === 'disable') return store.autonomyDisable(args)
        if (args.action === 'acknowledge') return store.autonomyAcknowledge(args)
        throw new TeamError('INVALID_ARGS', 'action must be status, enable, configure, pause, resume, disable, or acknowledge')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_version',
      description: 'Manage planned versions above the single ticket ledger. A version references real existing tickets through ticket_ids; create those requirement/bug/task tickets first with superteam_task_create (or a role submits them), then reference their T ids here. Unversioned tickets are backlog only: they cannot be claimed, dispatched or woken; attach them to a planned version and activate that version to start work. iteration.backlog reports how many tickets are waiting outside versions. Activating a version does not create or copy tickets; it starts the referenced tickets under the version policy. update_plan can edit any unreleased version (planned, active, verifying, or release_ready): changing title, label, objective, release_criteria, or ticket_ids retires the current release gate and reconciliation creates a new one against the edited plan; changing only target_at keeps the gate. Remove every ticket from an activated version only by cancelling the version. Released and cancelled versions are final and cannot be edited. cleanup permanently removes one cancelled version record from active listings, after explicit user confirmation and confirm=true: it detaches that version\'s terminal release-gate tickets and writes the full version snapshot into the append-only version_cleaned audit event. cleanup refuses non-cancelled versions and versions still referenced by live tasks or iteration state; it preserves grant activation counts and version-id allocation. When every referenced ticket is delivered the Host auto-creates one release-gate ticket; its delivery makes the version release_ready. release records the final report and marks the version released (this is NOT push/deploy). Cancelling a version only detaches its referenced tickets and cancels an unfinished gate; it does not cancel ordinary tickets. Actions: list/get are read-only; create/update_plan/activate/approve_release/cancel/cleanup are user-requested writes; release and activation may also be invoked by the PM tick only when iteration.next_action explicitly asks for it and the grant is active. approve_release and cleanup require explicit user approval. Prefer update_plan over cancelling and recreating a version when the user changes scope or criteria before release.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'get', 'create', 'update_plan', 'activate', 'release', 'approve_release', 'cancel', 'cleanup'], description: 'list/get = inspect; create = propose a planned version; update_plan = edit the fields and ticket references of any unreleased version (editing a gate reset is automatic); activate = start a planned version using its referenced tickets; release = finish a release_ready version (or request human approval); approve_release = record explicit user approval; cancel = cancel an unreleased version and detach its tickets; cleanup = remove one cancelled version record after confirmation, keeping an audit snapshot.' },
        version_id: { type: 'string', description: 'Version id such as V0001.' },
        expected_revision: { type: 'integer', minimum: 1, description: 'Required for update_plan, activate, release, approve_release, cancel, and cleanup; read it from the version or status.' },
        title: stringParam('Version title (create/update_plan).'),
        objective: stringParam('Version objective (create/update_plan).'),
        release_criteria: stringParam('Version-level release criteria checked by the gate (create/update_plan).'),
        label: stringParam('Optional display label such as v0.5.'),
        target_at: stringParam('Optional ISO target date for display only; null clears it.'),
        origin: { type: 'string', enum: ['user', 'pm'], description: 'Who proposed the version. pm is allowed only in active goal_autonomous mode with an empty active/planned queue.' },
        ticket_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered ids of existing tickets (T0001 style) that belong to this version. Create real tickets first; activation or plan edits never create or copy tasks. A ticket can be added to any unreleased version only when it is not a gate ticket and not owned by another planned/active/unreleased version. ticket_ids may be changed on active/verifying/release_ready versions; the change retires the current gate and re-reconciles. An activated version must keep at least one ticket.',
        },
        max_items_per_version: {
          type: ['integer', 'null'],
          minimum: 1,
          maximum: 50,
          description: 'Optional per-version ticket limit. Overrides settings.maxItemsPerVersion and the iteration preset limit; null clears it. Create/update_plan accept this. Raising the limit of an active/verifying/release_ready version is allowed without retiring its release gate; lowering it below the current ticket count is rejected.',
        },
        report: stringParam('Final release report in Markdown. Required when actually releasing; optional for the first approval-request call.'),
        confirm: { type: 'boolean', description: 'For action=cleanup: must be true, and only after the user explicitly confirms cleaning that specific cancelled version record.' },
        reason: stringParam('Reason for cancelling or cleaning up a version.'),
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'list') return store.versionList(args)
        if (args.action === 'get') return store.versionGet(args)
        if (args.action === 'create') return store.versionCreate(args)
        if (args.action === 'update_plan') return store.versionUpdatePlan(args)
        if (args.action === 'activate') return store.versionActivate(args)
        if (args.action === 'release') return store.versionRelease(args)
        if (args.action === 'approve_release') return store.versionApproveRelease(args)
        if (args.action === 'cancel') return store.versionCancel(args)
        if (args.action === 'cleanup') return store.versionCleanup(args)
        throw new TeamError('INVALID_ARGS', 'action must be list, get, create, update_plan, activate, release, approve_release, cancel, or cleanup')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_ticket',
      description: 'Operate on the single unified ticket layer of the project: get/list tickets (including closed ones), append/read comments, close an ordinary ticket with a resolution, or reopen a ticket you closed. Ticket metadata (type, severity, labels, parent_id, relations, reporter_role) is set through superteam_task_create/update; type is validated against the project ticket type registry. assignee_role is derived from the current workflow step and advances automatically when a step completes; it is not a freely editable ticket field. Tickets referenced by a version are still ordinary tickets and can be closed/reopened unless they are the automatic release-gate ticket. close/reopen are user-requested decisions: do not close work just to avoid doing it, and never close an active task. Comments are append-only and never change task status; use a comment only for durable context, not progress chatter.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['get', 'list', 'comment', 'comments', 'close', 'reopen'], description: 'get = read one ticket including closed state; list = filter tickets including closed ones; comment = append a note; comments = read notes; close = close a pending/waiting ordinary ticket with a resolution; reopen = reopen a ticket closed via close.' },
        task_id: stringParam('Task/ticket id such as T0001. Required for get/comment/comments/close/reopen; omit for list.'),
        content: stringParam('For action=comment: durable note text (up to 8000 chars).'),
        resolution: { type: 'string', enum: ['duplicate', 'wontfix', 'obsolete', 'cancelled'], description: 'For action=close: why the ticket is closed. Completed work is delivered via superteam_deliver.' },
        expected_revision: revisionParam('Required for action=close and reopen; read it from superteam_status or the previous task/ticket tool.'),
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'For action=comments or list: maximum items to return (default 50).' },
        offset: { type: 'integer', minimum: 0, description: 'For action=comments or list: item offset (default 0).' },
        status: { type: 'string', enum: ['open', 'closed', 'pending', 'active', 'ready_delivery', 'delivering', 'needs_human', 'delivered', 'cancelled'], description: 'For action=list: open, closed, or an exact task status.' },
        type: { type: 'string', description: 'For action=list: filter by a project ticket type key.' },
        label: stringParam('For action=list: exact label to filter by.'),
        parent_id: { type: 'string', description: 'For action=list: only children of this parent ticket.' },
        version_id: stringParam('For action=list: only tasks linked to this version id.'),
        repo_id: stringParam('For action=list: only tickets belonging to this repository id.'),
        assignee_role: stringParam('For action=list: only tickets where this role id is the primary assignee or a co-assignee.'),
        reporter_role: stringParam('For action=list: only tickets reported by this role id.'),
        assignee_employee_uid: employeeUidParam,
        reporter_employee_uid: employeeUidParam,
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'get') return store.ticketGet(args)
        if (args.action === 'list') return store.ticketList(args)
        if (args.action === 'comment') return store.ticketComment(args)
        if (args.action === 'comments') return store.ticketComments(args)
        if (args.action === 'close') return store.ticketClose(args)
        if (args.action === 'reopen') return store.ticketReopen(args)
        throw new TeamError('INVALID_ARGS', 'action must be get, list, comment, comments, close, or reopen')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_ticket_fields',
      description: 'Manage reusable custom-field definitions for this project tickets. Fields live in .super-team/ticket-fields.json and are shared by the primary PM panel, the read-only global page and the PM tools. list returns definitions in display order. save creates a field or updates its label/type/options/option_colors/description by key (the key is immutable and must match ^[a-z][a-z0-9_]{0,31}$); at most 30 fields are supported. Types are text, number, date, checkbox and select; select requires 1-50 unique options. For select fields, option_colors maps option labels to theme tones (neutral | accent | success | warn | error | idle | teal | violet) for display chips; colors are presentation only. Changing a type or narrowing options is rejected while any task value would become invalid; clear the affected task values first. delete is rejected while any task still stores a value for the field. Field values are written through superteam_task_create or superteam_task_update custom_fields, not through this tool. Ask the user before changing fields that existing tickets rely on.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'save', 'delete'], description: 'list = read definitions; save = create or update one definition by key; delete = remove an unused definition.' },
        key: { type: 'string', description: 'For save/delete: stable field key (lowercase letter start, lowercase letters/digits/underscore, at most 32 characters).' },
        label: { type: 'string', description: 'For save: display label, 1-60 characters.' },
        type: { type: 'string', enum: ['text', 'number', 'date', 'checkbox', 'select'], description: 'For save: value type.' },
        options: { type: 'array', items: { type: 'string' }, description: 'For save with type=select: 1-50 unique non-empty option labels.' },
        option_colors: {
          type: 'object',
          description: 'For save with type=select: optional map from option label to a theme tone (neutral, accent, success, warn, error, idle, teal, violet). Unknown option labels are ignored; invalid tones are rejected.',
          additionalProperties: { type: 'string', enum: ['neutral', 'accent', 'success', 'warn', 'error', 'idle', 'teal', 'violet'] },
        },
        description: { type: 'string', description: 'For save: optional short help text, at most 200 characters.' },
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'list') return store.listTicketFields()
        if (args.action === 'save') return store.saveTicketField(args)
        if (args.action === 'delete') return store.deleteTicketField(args)
        throw new TeamError('INVALID_ARGS', 'action must be list, save, or delete')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_ticket_types',
      description: 'Manage this project ticket type registry. Each type has a key, label, optional description, a display color tone, and an ordered default workflow of assignable role ids; creating a ticket of that type without explicit steps uses this workflow and starts with its first role as the assignee. color is a theme tone (neutral | accent | success | warn | error | idle | teal | violet) used for type chips; it is presentation only and defaults to teal for custom types. Built-in types feature, bug, task, research, chore and epic are created for new projects with distinct default colors (success/error/accent/violet/idle/warn), and team templates carry their own default type registry including colors. save creates or updates one type by key (key is immutable); delete is rejected while any ticket uses that type and at least one type must remain. A team must have at least one ticket type. Ask the user before changing types that existing tickets rely on.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'save', 'delete'], description: 'list = read current project ticket types; save = create or update one type; delete = remove an unused type.' },
        key: { type: 'string', description: 'For save/delete: stable type key (lowercase letter start, lowercase letters/digits/underscore/hyphen, at most 32 chars).' },
        label: { type: 'string', description: 'For save: display label, 1-60 chars.' },
        description: { type: 'string', description: 'For save: optional short description, at most 500 chars.' },
        color: { type: 'string', enum: ['neutral', 'accent', 'success', 'warn', 'error', 'idle', 'teal', 'violet'], description: 'For save: type chip theme tone; defaults to teal for new custom types (built-in keys keep their default tone).' },
        steps: { type: 'array', items: { type: 'string' }, description: 'For save: ordered assignable role ids used as the default workflow for new tickets of this type; defaults to the team workflow for new types.' },
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'list') {
          const snapshot = await store.panelSnapshot({})
          return { ticket_types: snapshot.ticket_types ?? [] }
        }
        if (args.action === 'save') return store.saveTicketType(args)
        if (args.action === 'delete') return store.deleteTicketType(args)
        throw new TeamError('INVALID_ARGS', 'action must be list, save, or delete')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_repos',
      description: 'Manage the project member repositories. The project root holds the shared ledger, employees, memory and versions; each registered repository is a git repository inside the project root. Each ticket belongs to exactly one repository and runs in its own worktree in that repository. list returns repositories and the release repository. add registers an existing git repository directory; update edits name/path/integration_command/integration_timeout_ms/enabled (the main repository path is fixed and it cannot be disabled); remove refuses repositories referenced by tickets or the release gate; set_release chooses which repository runs the automatic release-gate ticket (default main). Only the primary PM may write.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'add', 'update', 'remove', 'set_release'], description: 'Repository registry operations.' },
        repo_id: stringParam('Repository id for update/remove/set_release. For add, use id.'),
        id: stringParam('New repository id for add (lowercase letters, digits, "_" or "-").'),
        name: stringParam('Display name.'),
        path: stringParam('Path relative to the project root, for example "design" or "code/server". Must be an existing git repository root; the main repository path is ".".'),
        integration_command: stringParam('Optional per-repository integration/regression command run in the temporary integration worktree after merging.'),
        integration_timeout_ms: { type: 'integer', minimum: 1000, maximum: 3600000, description: 'Integration command timeout in milliseconds.' },
        enabled: { type: 'boolean', description: 'Enable or disable this repository for new claims.' },
        access: {
          type: 'object',
          additionalProperties: false,
          properties: {
            read: { type: 'array', items: { type: 'string' }, description: 'Role ids that may read this repository.' },
            write: { type: 'array', items: { type: 'string' }, description: 'Role ids that may read and write this repository; pm is read-only unless listed here.' },
          },
          description: 'Repository access matrix by role. For add, omitting access denies every non-PM role; for update, pass the full set to replace it. The pm role is implicitly read-only on every repository.',
        },
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'list') return store.repoList(args)
        if (args.action === 'add') {
          const result = await store.repoAdd(args)
          triggerEmployeeWake()
          return result
        }
        if (args.action === 'update') {
          const result = await store.repoUpdate(args)
          triggerEmployeeWake()
          return result
        }
        if (args.action === 'remove') return store.repoRemove(args)
        if (args.action === 'set_release') return store.repoSetRelease(args)
        throw new TeamError('INVALID_ARGS', 'action must be list, add, update, remove, or set_release')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_task_create',
      description: 'Add a ticket to the unified project ledger. Requirements, bugs, tasks, research and other project-defined types are all tickets. Each ticket has title, objective, concrete acceptance criteria, a type, a reporter (defaults to pm here), a primary assignee (initially the first role of its workflow), optional co-assignees, and an ordered assignable workflow. The primary assignee follows the current workflow step; co-assignees stay attached alongside it, are included in assignee filters and role inboxes, and do not change who may claim the current step. When steps are omitted, the selected type default workflow is used; otherwise the project default flow applies. A role seat can also submit a ticket itself through superteam_ticket_submit, which forces reporter to that role. A goal argument updates the project goal. Ticket metadata can be supplied as type, severity, labels, parent_id, reporter_role, and informational relations; execution blocking remains depends_on. Custom field values can be supplied through custom_fields according to superteam_ticket_fields. For parallel mode, write_scopes become hard locks. depends_on can declare any existing ticket ids that must be delivered first; model_overrides can select a model per role or step. The PM should delegate the work instead of implementing it itself.',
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
        type: ticketTypeParam,
        reporter_role: reporterRoleParam,
        reporter_employee_uid: employeeUidParam,
        assignee_employee_uid: employeeUidParam,
        step_assignees: stepAssigneesParam,
        assignee_roles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional extra co-assignees (assignable role ids). The workflow primary assignee is always included automatically; passing it here is harmless. Co-assignees appear in the assignee filter and their role inboxes, while the current workflow step still determines who can claim.',
        },
        severity: ticketSeverityParam,
        labels: ticketLabelsParam,
        parent_id: ticketParentParam,
        relations: ticketRelationsParam,
        custom_fields: ticketCustomFieldsParam,
        context: stringParam('Additional constraints, relevant paths, or background.'),
        write_scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Repository-relative paths the task may touch, used to predict conflicts and for review. Under settings.writeScopeMode="strict" (default) overlapping scopes in the active tasks of the same repository block a second claim; under "advisory" overlapping scopes are allowed and reported in claim/status. Empty scopes never lock the whole project; wildcards remain conservative overlap signals. Required when writeScopeMode="advisory".',
        },
        exclusive_scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional true exclusive resources (for example "deploy" or a resource_pools name) that must not be held by another active task. Keep this list small; ordinary file overlap should use write_scopes instead.',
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
          description: 'Optional keywords for selecting only matching employee-memory lines in this task work packet (max 10, each up to 80 chars). The full employee memory remains in the read-only handoff file.',
        },
        repo_id: stringParam('Primary repository id from superteam_repos (also the worker cwd worktree for multi-repo tickets); omitted defaults to "main". Write scopes stay relative to their repository.'),
        repo_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional repository ids this ticket touches (max 8), used for one ticket spanning multiple repositories. When omitted the ticket touches only repo_id. Every repository must be registered and enabled; a multi-repo ticket gets one worktree per repository and integrates each repository mainline.',
        },
        goal: stringParam('Optional overall project goal; stores it in the project ledger when provided.'),
      }, ['title', 'objective', 'acceptance']),
      run: (store, args) => store.taskCreate(args),
    }),
    makeTool(ctx, {
      name: 'superteam_task_update',
      description: 'Edit one pending or needs_human ticket with compare-and-set protection. Version-referenced tickets are ordinary tickets and remain editable here; only the automatic release-gate ticket is locked. expected_revision is required; read it from superteam_status or the previous task tool. Only changed fields are applied. assignee_roles replaces the list of extra co-assignees; the workflow primary assignee follows the current step and is always included. custom_fields is a partial patch keyed by field key: only supplied keys change and null clears a value, validated against the definitions managed by superteam_ticket_fields. When no worker is active, steps can be edited for the current step and later (pending or needs_human); completed steps before currentIndex, their order and their assigned employees are locked. Active/delivering tickets must be finished or stopped first; workflows with no remaining editable tail (for example ready_delivery) are rejected. dependencies must exist, cannot reference the ticket itself, and must stay acyclic. Status transitions, claims, completions, delivery and worker control stay on their dedicated tools.',
      parameters: objectSchema({
        task_id: stringParam('Task id to edit.'),
        expected_revision: revisionParam(),
        repo_id: stringParam('New primary repository id from superteam_repos. Only allowed while the ticket is fresh pending with no history and no worktree.'),
        repo_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'New repository ids this ticket touches (max 8). Only allowed while the ticket is fresh pending with no history and no worktree.',
        },
        title: stringParam('New short task title.'),
        objective: stringParam('New objective.'),
        acceptance: stringParam('New concrete acceptance criteria.'),
        steps: {
          type: 'array',
          items: { type: 'string' },
          description: 'New ordered assignable role ids. Completed steps before currentIndex are immutable; the current step and later steps may be replaced, appended, reordered or shortened. Use when no worker is active.',
        },
        priority: { type: 'string', enum: ['high', 'normal', 'low'], description: 'New priority.' },
        type: ticketTypeParam,
        reporter_role: reporterRoleParam,
        reporter_employee_uid: employeeUidParam,
        assignee_employee_uid: employeeUidParam,
        step_assignees: {
          ...stepAssigneesParam,
          description: 'Optional employee UID or null per step, aligned with steps. Completed steps before currentIndex keep their existing assignee; the current step and later steps may be reassigned. Omitted with a steps replacement clears assignments for current and later steps while preserving the completed prefix.',
        },
        assignee_roles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Replacement list of extra co-assignees (assignable role ids). Pass an empty array to clear them; the workflow primary assignee cannot be removed and is always included.',
        },
        severity: ticketSeverityParam,
        labels: ticketLabelsParam,
        parent_id: ticketParentParam,
        relations: ticketRelationsParam,
        custom_fields: ticketCustomFieldsParam,
        context: stringParam('New additional constraints or background.'),
        write_scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'New repository-relative write scopes; strict mode blocks overlapping active tasks, advisory mode reports overlaps as warnings.',
        },
        exclusive_scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'New optional exclusive resource names that serialize only tasks declaring the same resource.',
        },
        depends_on: {
          type: 'array',
          items: { type: 'string' },
          description: 'New task dependencies. Must reference existing tasks and remain acyclic.',
        },
        model_overrides: {
          type: 'object',
          description: 'New per-role or step:<index> model overrides. Validated against the resulting steps.',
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
          description: 'New soft worker budget; pass {} to clear.',
          properties: {
            max_steps: { type: 'integer', minimum: 1, maximum: 200 },
            soft_minutes: { type: 'integer', minimum: 1, maximum: 1440 },
            max_output_chars: { type: 'integer', minimum: 200, maximum: 20000 },
          },
          additionalProperties: false,
        },
        memory_filter: {
          type: 'array',
          items: { type: 'string' },
          description: 'New memory-filter keywords for this task work packet.',
        },
      }, ['task_id', 'expected_revision']),
      run: (store, args) => store.taskUpdate(args),
    }),
    makeTool(ctx, {
      name: 'superteam_claim',
      description: 'Claim the next ready work step of a task before dispatching exactly one worker. Requires expected_revision from the task status entry. Only tickets linked to an active (or verifying) version can be claimed; unversioned tickets stay in the backlog and fail with TICKET_NOT_VERSIONED until attached to a planned version and activated (use superteam_task_progress to record planning pre-work or blockers meanwhile). The claim resolves one concrete employee: pass employee_uid, or the step employee assignment is used, or the first enabled non-autonomous employee holding that role is chosen. The worker receives that employee identity, charter, model and private memory; an autonomous employee is refused and must claim through its own seat. Every work claim requires the ticket\'s repository (repo_id from superteam_repos) to be a git repository root and creates or reuses this task\'s isolated worktree and branch in that repository; unrelated local changes in the main worktree do not block isolation or integration. maxParallelWorkers=1 still isolates tasks but allows only one active task. Parallel mode (>1) additionally requires an integration_command on that repository (or settings.integration_command for main). write_scope_mode="strict" keeps the directory/file hard lock; "advisory" allows overlapping mergeable scopes, reports the overlapping paths, and relies on the serial Git merge queue. For a ready-delivery task the primary PM employee delivers; do not spawn a worker for that kind.',
      parameters: objectSchema({
        task_id: stringParam('Task id returned by superteam_status or superteam_task_create.'),
        employee_uid: employeeUidParam,
        expected_revision: revisionParam(),
      }, ['task_id', 'expected_revision']),
      run: (store, args) => store.claim(args),
    }),
    makeTool(ctx, {
      name: 'superteam_complete',
      description: 'Record the result of the currently claimed work step. Requires the claim token and expected_revision returned by claim. outcome=done advances the flow and auto-commits a checkpoint to this task branch (no push); changes sends review feedback back to the most recent developer step (or the previous step); retry retries the same step; blocked turns the step into a user decision. On the final done step, the Host commits the task worktree, enqueues it in the per-repository serial Git merge queue, merges it into the latest main inside a temporary isolated worktree, runs integration_command there, and only advances main after success. Merge conflicts and regression failures keep main unchanged, attach conflict files/log evidence, and return the task to the developer branch (status pending) for resolution on the same branch; the Host never auto-picks a side. Needs_human is reserved for environment failures or exceeding the consecutive failure budget. The history entry records both the employee UID and the role. memory_note is REQUIRED: pass the worker\'s MEMORY line verbatim to append to the claiming employee\'s private memory, or pass "none" when there is no durable lesson. Omitting memory_note is rejected with MEMORY_DECISION_REQUIRED; the result reports memory_recorded and memory_decision. Call superteam_status afterwards when queue details or new ready work are needed.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        token: stringParam('Claim token returned by superteam_claim.'),
        outcome: { type: 'string', enum: ['done', 'changes', 'retry', 'blocked'], description: 'Result of the step.' },
        summary: stringParam('Worker summary, or why the step could not complete.'),
        evidence: stringParam('Real files, commands, test results, or review findings.'),
        risks: stringParam('Remaining risks or follow-ups.'),
        memory_note: stringParam('REQUIRED. Pass the worker\'s final MEMORY line verbatim: at most 1-2 durable non-sensitive lessons for the claiming employee\'s private memory. Pass "none" when the worker reported none or no lesson is worth remembering; omitting it is rejected.'),
        expected_revision: revisionParam(),
      }, ['task_id', 'token', 'outcome', 'summary', 'memory_note', 'expected_revision']),
      run: (store, args) => store.complete(args),
    }),
    makeTool(ctx, {
      name: 'superteam_deliver',
      description: 'Finish delivery of a task that was claimed in ready-delivery mode. Requires the delivery claim token and expected_revision. Saves the report under .super-team/deliveries and marks the task delivered. For ordinary tasks, send the same report to the user. For version-linked item/gate tasks (delivery result has version_id and an iteration summary), do NOT send a separate final report; continue the version loop and report at version release or a real decision. Optionally pass one durable PM memory note about this user or project.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        token: stringParam('Delivery token returned by superteam_claim.'),
        report: stringParam('The complete final user-facing delivery report.'),
        memory_note: stringParam('Optional durable non-sensitive lesson for the PM private memory, for example a stable user preference or project convention learned during this task.'),
        expected_revision: revisionParam(),
      }, ['task_id', 'token', 'report', 'expected_revision']),
      run: (store, args) => store.deliver(args),
    }),
    makeTool(ctx, {
      name: 'superteam_escalate',
      description: 'Mark a task as needing a human decision when no work step is active. Requires expected_revision from status. Ask one concise question, optionally with choices. Use this for scope changes, approvals, or decisions only the user can make. After the user answers, call superteam_resume.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        question: stringParam('A concise question for the user, with enough context to decide.'),
        options: { type: 'array', items: { type: 'string' }, description: 'Optional short answer choices.' },
        expected_revision: revisionParam(),
      }, ['task_id', 'question', 'expected_revision']),
      run: (store, args) => store.escalate(args),
    }),
    makeTool(ctx, {
      name: 'superteam_resume',
      description: 'Record the user answer for a needs_human task and return the task to the team loop. Requires expected_revision from status. This resets the local failure budget. Call superteam_status afterwards.',
      parameters: objectSchema({
        task_id: stringParam('Task id.'),
        answer: stringParam('The user answer or decision, including any constraints they gave.'),
        plan: stringParam('Optional new plan the PM will follow after this recovery. Stored in the decision history; the consecutive/total failure counters are reset for the new attempt while lifetime totals remain auditable.'),
        expected_revision: revisionParam(),
      }, ['task_id', 'answer', 'expected_revision']),
      run: (store, args) => store.resume(args),
    }),
    makeTool(ctx, {
      name: 'superteam_memory',
      description: 'Read, search, forget, or edit one employee\'s private long-term memory. employee_uid identifies the employee; omit it to target the primary PM employee (for user preferences and project conventions). read returns a bounded recent excerpt by default; set full=true only when the complete memory is required. search returns matching lines using local keyword matching. append adds a timestamped note; replace rewrites the employee memory body for compaction; forget removes bullet entries containing query (preserving headers) and snapshots the previous memory into history. Automatically, timestamped work-lesson entries older than memoryRetentionDays (default 90) are forgotten, and when more than memoryMaxEntries (default 40) exist the oldest are trimmed to about 80% of the cap; non-timestamped curated notes are never auto-forgotten. Memory belongs to the employee, not the role; an employee may hold multiple roles. Only store durable, non-sensitive facts. Never store credentials, secrets, or hidden reasoning.',
      parameters: objectSchema({
        employee_uid: employeeUidParam,
        action: { type: 'string', enum: ['read', 'search', 'append', 'replace', 'forget'], description: 'Operation to perform.' },
        query: stringParam('Required for search or forget: one or more keywords to find in memory lines; forget removes matching bullet entries.'),
        max_chars: { type: 'integer', minimum: 1, maximum: 12000, description: 'Maximum content characters. For search, the limit applies to matching-line text and excludes query and result metadata. Defaults to a bounded excerpt.' },
        max_results: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum matching lines for search. Defaults to 5.' },
        full: { type: 'boolean', description: 'For read only. Return the full memory file when true.' },
        content: stringParam('Required for append and replace. For replace this is the new body after the generated header; for append this is one durable note.'),
      }, ['action']),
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
      description: 'Inspect or change project role capabilities only. Roles are grouping/capability labels such as developer or tester, not employees; they hold no charter, model, wake, memory, chat or inbox. Use action="list" to see roles and their employees; use set/delete to manage capability labels. Deletion is rejected while any employee or unfinished task still references the role, and the PM role is protected. Employee identity and private data are managed separately with superteam_employees.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'set', 'delete'], description: 'list = inspect roles; set = create or update a role; delete = remove a role configuration while retaining its files.' },
        role: stringParam('For action=set or delete: role id, lowercase letters/digits/_/- (for example balance, writer, planner).'),
        name: stringParam('For action=set: display name, for example "数值 / 平衡".'),
        assignable: { type: 'boolean', description: 'For action=set: whether tasks may assign steps to this role. Defaults to true for new roles; the pm role must remain non-assignable.' },
      }, ['action']),
      run: (store, args) => store.configureRole(args),
    }),
    makeTool(ctx, {
      name: 'superteam_employees',
      description: 'Manage employees, the main identity layer. Every employee has a permanent UID (E0001 style, never reused), a unique name (trimmed, case-insensitive across the project), one or more roles (cross-role is allowed), a charter, optional model, wake settings, enabled state, private memory/chat/inbox. action="list" returns employees with UIDs, roles, model, wake, enabled and primary-PM flag. action="set" creates an employee when employee_uid is omitted, or updates the specified employee. action="set_primary_pm" chooses which enabled employee holding the pm role owns the headquarters; PM employees use the project tick/watch and cannot enable per-employee wake. Use only when the user asks to add, rename, assign roles to, change model/charter/wake for, enable/disable, or choose the primary PM employee. Names are unique; changing a name never changes the UID.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'set', 'set_primary_pm'], description: 'list = inspect employees; set = create/update an employee; set_primary_pm = choose the employee that owns the primary PM seat.' },
        employee_uid: employeeUidParam,
        name: stringParam('For action=set: unique employee name, for example "北辰". Required on create; omitted on update keeps the current name.'),
        roles: { type: 'array', items: { type: 'string' }, description: 'For action=set: one or more role ids the employee holds, for example ["developer","tester"]. Employee may hold multiple roles. Required on create.' },
        charter: stringParam('For action=set: this employee\'s responsibilities and boundaries used in work packets.'),
        model: objectSchema({
          provider: stringParam('DSH LLM provider route id, for example commandcode.'),
          model: stringParam('Exact model id on that provider route.'),
          reasoning_effort: stringParam('Optional provider-supported reasoning effort id.'),
        }, ['provider', 'model']),
          clear_model: { type: 'boolean', description: 'For action=set: clear this employee\'s model so workers inherit the PM/default model.' },
          dispatch_via_chat: { type: 'boolean', description: 'For action=set: when true, each new ready step for this employee is dispatched to its bound direct-chat seat instead of a PM-spawned temporary subagent (the employee claims/completes it in its own chat seat). Saving the employee, task/version changes and step completions trigger dispatch immediately; the 15-second scan is only fallback and wake_every_minutes does not delay a new step. A missing direct chat is created and bound automatically; independent of wake_enabled; not allowed for employees holding the pm role.' },
          wake_enabled: { type: 'boolean', description: 'For action=set: enable autonomous wake for this employee. A missing employee direct chat is created and bound automatically; rejected for any employee holding the pm role.' },
        wake_every_minutes: { type: 'number', description: 'For action=set with wake: interval in minutes (5-1440, default 30).' },
        enabled: { type: 'boolean', description: 'For action=set: enable or disable the employee. The primary PM must remain enabled; choose another primary PM first.' },
      }, ['action']),
      run: async (store, args) => {
        let saved
        let seatCreation = null
        const seatRequested = args.dispatch_via_chat === true || args.wake_enabled === true
          || (args.wake && typeof args.wake === 'object' && args.wake.enabled === true)
        const requestedUid = typeof args.employee_uid === 'string' && args.employee_uid.trim() ? args.employee_uid.trim() : null
        if ((args.action ?? 'set') === 'set' && seatRequested) {
          const existingChat = requestedUid ? await store.getEmployeeChat({ employee_uid: requestedUid }) : null
          if (!existingChat?.chat?.session_id) {
            const deferred = { ...args, dispatch_via_chat: false, wake_enabled: false }
            if (deferred.wake && typeof deferred.wake === 'object') deferred.wake = { ...deferred.wake, enabled: false }
            saved = await store.configureEmployee(deferred)
            seatCreation = await ensureEmployeeChatSeat(ctx, store, saved.employee.uid, args.sessionId)
            if (!seatCreation.ok) {
              throw new TeamError('EMPLOYEE_CHAT_REQUIRED', `could not create the employee direct chat automatically: ${seatCreation.error}`)
            }
            saved = await store.configureEmployee({ ...args, employee_uid: saved.employee.uid })
          } else {
            saved = await store.configureEmployee(args)
          }
        } else {
          saved = await store.configureEmployee(args)
        }
        if (seatCreation) saved.chat_seat = seatCreation
        if ((args.action ?? 'set') === 'set' && saved?.employee?.uid
          && (args.model !== undefined || args.clear_model === true)) {
          try {
            saved.chat_model = await syncLiveEmployeeChatModel(ctx, store, saved.employee.uid)
          } catch (error) {
            saved.chat_model = { applied: false, error: error instanceof Error ? error.message : String(error) }
          }
        }
        return saved
      },
    }),
    makeTool(ctx, {
      name: 'superteam_tools',
      description: 'Use the project shared tool library. Every entry is a tool with kind="script" (single Node ESM script) or kind="pipeline" (ordered composition of published tools; a pipeline step may call a script or another pipeline, pinned to published versions and limited in nesting depth). Only tools already published by the user AND granted to this employee are visible/callable. action="list" returns compact granted tools with kind; action="describe" returns one tool\'s kind, full instructions/input schema and either script contract or ordered step templates; action="call" runs a granted tool (scripts directly, pipelines step by step) and returns a bounded summary/data, artifacts, run_id and for pipelines per-step tool run_ids; action="propose" submits or updates a draft for user review — pass kind="script" with source or entry_path, or kind="pipeline" with steps [{tool_id, input}] (pipeline templates use {{input.field}}, {{steps.N.summary}}, {{steps.N.data.field}}, {{steps.N.artifacts.N}}). Drafts are NOT executable; only the human user publishes, disables and grants tools in the Superteam panel. Never invent permissions or bypass TOOL_NOT_GRANTED. Prefer a matching granted tool (pipeline for multi-step work) over repeating scripts or instructions in context.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'describe', 'call', 'propose'], description: 'list = granted tools; describe = full schema and contract; call = invoke with input; propose = submit a draft for user review.' },
        tool_id: { type: 'string', description: 'Tool key for describe/call/propose (lowercase letters, digits, underscore, hyphen; max 48).' },
        kind: { type: 'string', enum: ['script', 'pipeline'], description: 'For action=propose: script = single Node script using source/entry_path and risk/timeout; pipeline = ordered composition using steps.' },
        input: { type: 'object', additionalProperties: true, description: 'For action=call: JSON input object matching the tool input_schema.' },
        name: { type: 'string', description: 'For action=propose: short display name (max 80 chars).' },
        description: { type: 'string', description: 'For action=propose: what the tool does, when to use it and its output contract (max 4000 chars). Keep it concise.' },
        risk: { type: 'string', enum: ['read', 'write'], description: 'For action=propose: read = no side effects; write = may change project data or external state.' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: 300000, description: 'For action=propose: execution timeout in milliseconds; default 30000.' },
        input_schema: { type: 'object', additionalProperties: true, description: 'For action=propose: JSON Schema object with type "object" describing input fields.' },
        source: { type: 'string', description: 'For action=propose: complete single-file Node ESM script source. Use Node built-ins only. Read stdin JSON {input, context}; print one JSON object {summary, data?, artifacts?}.' },
        entry_path: { type: 'string', description: 'For action=propose: alternative to source; path to a script file inside the project workspace. The file is snapshotted into the draft.' },
        steps: { type: 'array', minItems: 1, maxItems: 8, description: 'For action=propose with kind=pipeline: ordered steps [{tool_id, input}]; input templates may use {{input.field}}, {{steps.N.summary}}, {{steps.N.data.field}}, {{steps.N.artifacts.N}}. Step tools may be scripts or other published pipelines.', items: { type: 'object', additionalProperties: false, required: ['tool_id'], properties: { tool_id: { type: 'string' }, input: { type: 'object', additionalProperties: true } } } },
      }, ['action']),
      run: (store, args) => store.teamTools(args),
    }),
    makeTool(ctx, {
      name: 'superteam_mailbox',
      description: 'Check and process this employee\'s shared mailbox. Use it at wake/start before claiming work when unread mail exists. action="list" returns unread and recent mail (source user/system, type, resource reference, summary, wake policy, ack requirement); action="read" marks one message read and returns its details; action="ack" marks it processed and optionally appends a short memory_note ONLY when you judge the information is worth remembering for future work. A memory_candidate mail carries a MEMORY line left by an interrupted worker; read its payload, and if you agree ack with your confirmed concise memory_note (at most 1000 chars) — ack without memory_note discards it. Ignore or ack irrelevant notifications without writing memory. Use it for tool grant/update/revocation notifications, document-share notifications and user messages. Do not include secrets or raw private data in memory_note.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'read', 'ack'], description: 'list = unread/recent mail; read = inspect one mail (marks read); ack = mark processed, optionally remember a note.' },
        mail_id: { type: 'string', description: 'For action=read or ack: mail id from list.' },
        memory_note: { type: 'string', description: 'For action=ack: optional concise, non-sensitive note to append to your own long-term memory if this information is worth remembering.' },
      }, ['action']),
      run: (store, args) => store.mailbox(args),
    }),
    makeTool(ctx, {
      name: 'superteam_documents',
      description: 'Manage your own employee documents and folders. Every document and folder belongs to exactly one employee; you can create, move, rename and delete only your own folders/documents. You may share your documents read-only with other employees. action="list" browses your own folders/documents in folder_id (empty = root) or scope="shared" lists documents shared with you; action="read" returns metadata plus content (paged by offset/max_chars; shared documents are read-only); action="create"/"update"/"delete" maintain your documents; action="share" replaces the employees allowed to read one of your documents; folder_create/folder_update/folder_delete maintain nested folders (max 5 levels). Sharing or updating a shared document sends a digest mailbox notification containing only a summary and resource reference, never the document body. Prefer documents for durable notes needed across work or shared with other employees; use your private memory only for concise lessons and preferences.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'read', 'create', 'update', 'delete', 'share', 'folder_create', 'folder_update', 'folder_delete'], description: 'list/read/create/update/delete documents, share a document, or manage folders.' },
        scope: { type: 'string', enum: ['own', 'shared'], description: 'For action=list: own = your folders and documents (default); shared = documents shared with you.' },
        folder_id: { type: 'string', description: 'Folder id (F0001...) for list/create/update; empty string means the root folder. For folder_update, the folder to rename or move.' },
        parent_folder_id: { type: 'string', description: 'For folder_create/folder_update: parent folder id; empty string means the root.' },
        document_id: { type: 'string', description: 'Document id (D0001...) for read/update/delete/share.' },
        title: { type: 'string', description: 'Document title (max 120 characters).' },
        content: { type: 'string', description: 'Complete document text (max 120000 characters); omitted on update keeps the existing content.' },
        name: { type: 'string', description: 'Folder name (max 80 characters).' },
        employee_uids: { type: 'array', items: { type: 'string' }, maxItems: 100, description: 'For action=share: complete list of employees who may read your document (owner excluded). Replaces the current share list.' },
        offset: { type: 'integer', minimum: 0, description: 'For action=read: character offset into the content (default 0).' },
        max_chars: { type: 'integer', minimum: 1, maximum: 40000, description: 'For action=read: maximum characters to return (default 12000, max 40000).' },
      }, ['action']),
      run: (store, args) => store.documents(args),
    }),
    makeTool(ctx, {
      name: 'superteam_task_materials',
      description: 'Manage the shared materials area of one ticket: .super-team/materials/<task_id>/ is readable and writable by every role working that ticket (planner, developer, tester, auditor, PM) and its active worker, without touching any worktree or business source tree. Use it as the handoff bus for reports, screenshots, checklists and evidence. action="list" returns names and byte sizes; action="read" pages text; action="write" replaces text; action="append" adds text; action="import" copies an existing local report/screenshot/checklist from inside the project workspace (source_path) into the shared area; action="delete" removes one file. Only the ticket workflow roles, its reporter, primary PM and active worker may use that ticket\'s materials.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'read', 'write', 'append', 'delete', 'import'], description: 'Operation to perform.' },
        task_id: stringParam('Ticket id such as T0001.'),
        name: stringParam('Material file name for read/write/append/delete/import.'),
        content: stringParam('Text content for write/append (at most 120000 characters).'),
        source_path: stringParam('For action=import: path inside the project workspace to copy into the shared area.'),
        offset: { type: 'integer', minimum: 0, description: 'For action=read: character offset (default 0).' },
        max_chars: { type: 'integer', minimum: 1, maximum: 40000, description: 'For action=read: maximum characters to return.' },
      }, ['action', 'task_id']),
      run: (store, args) => store.taskMaterials(args),
    }),
    makeTool(ctx, {
      name: 'superteam_task_progress',
      description: 'Record durable planning pre-work, a blocker reason or a pending-version intent on an open ticket WITHOUT claiming it or changing its status. Use this for unversioned tickets that cannot enter the work loop yet: kind="prework" for a completed planning/research deliverable, "blocker" for why work cannot start, "pending_version" for which version should own it and why. summary/evidence are stored in the ticket ledger prework list and events; this never replaces the formal workflow or delivery. Available to the ticket workflow roles, its reporter, primary PM and active worker.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['record'], description: 'record = append one durable note.' },
        task_id: stringParam('Open ticket id such as T0001.'),
        kind: { type: 'string', enum: ['prework', 'blocker', 'pending_version'], description: 'prework = planning/research deliverable; blocker = why work cannot start; pending_version = target version intent.' },
        summary: stringParam('Factual description of the preparation, blocker or version intent.'),
        evidence: stringParam('Optional concrete files, findings or acceptance notes.'),
        target_version_id: stringParam('Optional version id such as V0001 that should own this ticket.'),
      }, ['action', 'task_id', 'kind', 'summary']),
      run: (store, args) => store.taskProgress(args),
    }),
    makeTool(ctx, {
      name: 'superteam_team_settings',
      description: 'Inspect or change project-wide team execution settings. Use get to inspect. Use set only when the user explicitly asks for parallel workers / faster throughput or explicitly approves a write-scope mode change. Task isolation is always on: every work claim requires a git project whose root is the workspace and creates or reuses that task\'s worktree and branch. maxParallelWorkers only caps how many tasks run at once; max_parallel_workers > 1 requires a non-empty integration_command. write_scope_mode defaults to strict (overlapping directory/file scopes block a claim); advisory allows overlapping mergeable tasks and reports overlap paths in claim/status. Integration always uses per-repository serial Git merge queues: checkpoints auto-commit on every done step, each task branch is merged in a temporary isolated worktree, integration_command runs there, and main advances only after success; conflicts/regressions return to developer. resource_pools replace global role mutexes: each pool has members and capacity (defaults qa=tester/1 and audit=auditor/1); tasks can serialize further with exclusive_scopes. Failure budget counts consecutive failures (a successful done step resets it; failure_stats.total keeps lifetime audit); resume(plan=...) records a new plan and resets the budget. max_items_per_version sets the project default ticket limit per version (null = iteration policy). Never raise concurrency or switch safety modes on your own initiative.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['get', 'set'], description: 'get = read current settings and whether parallel mode is currently usable; set = update the supplied settings.' },
        memory_max_entries: { type: 'integer', minimum: 5, maximum: 200, description: 'For action=set: maximum timestamped work-lesson entries kept per employee (default 40); when exceeded the oldest are auto-forgotten down to about 80% of the cap.' },
        memory_retention_days: { type: 'integer', minimum: 0, maximum: 3650, description: 'For action=set: timestamped work-lesson entries older than this many days are auto-forgotten on memory writes; 0 disables age expiry (default 90).' },
        max_parallel_workers: { type: 'integer', minimum: 1, maximum: 8, description: 'For action=set: maximum active/delivering tasks. 1 still isolates every task in its own worktree but runs one at a time; >1 allows concurrent isolated tasks when the repo and integration command are ready.' },
        integration_command: { type: 'string', description: 'For action=set: shell regression command run serially in a temporary integration worktree after merging a task branch and before delivery. Required when max_parallel_workers > 1. Example: npm test.' },
        integration_timeout_ms: { type: 'integer', minimum: 1000, maximum: 3600000, description: 'For action=set: regression command timeout in milliseconds (default 300000).' },
        lock_lease_minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'For action=set: minutes before an active worker lease expires without a heartbeat. The Host watchdog expires overdue leases into needs_human (releasing active/serial resources while preserving the task branch); default 60. PM can renew with superteam_worker_control(action="heartbeat").' },
        role_concurrency: { type: 'object', additionalProperties: { type: 'integer', minimum: 1, maximum: 8 }, description: 'For action=set: per-role active-step caps, e.g. {"developer":2,"planner":1}. Omitted roles use max_parallel_workers. Values are clamped to max_parallel_workers.' },
        write_scope_mode: { type: 'string', enum: ['strict', 'advisory'], description: 'For action=set: strict (default) blocks claims whose write_scopes overlap an active task in the same repository; advisory allows them and reports overlapping paths in claim/status.' },
        resource_pools: { type: 'object', additionalProperties: { type: 'object', properties: { members: { type: 'array', items: { type: 'string' } }, capacity: { type: 'integer', minimum: 1, maximum: 8 } }, required: ['members'], additionalProperties: false }, description: 'For action=set: named resource pools replacing global role mutexes, e.g. {"qa":{"members":["tester"],"capacity":2},"audit":{"members":["auditor"],"capacity":1}}. Defaults are qa=tester/1 and audit=auditor/1. A task role in a pool consumes one slot; a task declaring exclusive_scopes with that pool name requires the whole pool to be idle. Pass {} to disable pools.' },
        max_items_per_version: { type: ['integer', 'null'], minimum: 1, maximum: 50, description: 'For action=set: project default maximum tickets per version; null falls back to the iteration policy. Per-version override is accepted by superteam_version create/update_plan.' },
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
              roleConcurrency: settings.roleConcurrency ?? {},
              lockLeaseMinutes: settings.lockLeaseMinutes ?? 60,
              memoryMaxEntries: settings.memoryMaxEntries ?? 40,
              memoryRetentionDays: settings.memoryRetentionDays ?? 90,
              writeScopeMode: settings.writeScopeMode ?? 'strict',
              resourcePools: settings.resourcePools ?? {},
              maxItemsPerVersion: settings.maxItemsPerVersion ?? null,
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
          for (const key of ['max_parallel_workers', 'integration_command', 'integration_timeout_ms', 'role_concurrency', 'lock_lease_minutes', 'memory_max_entries', 'memory_retention_days', 'write_scope_mode', 'resource_pools', 'max_items_per_version']) {
            if (args[key] !== undefined) input[key] = args[key]
          }
          return store.configureSettings(input)
        }
        throw new TeamError('INVALID_ARGS', 'action must be get or set')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_worktrees',
      description: 'Inspect and reclaim task worktrees. Use action="list" to see recorded task worktrees, including whether the directory exists, whether it has uncommitted/untracked changes, what task status it belongs to, its revision, integration state and any cleanup error. Use action="cleanup" only when the user explicitly asks to reclaim a specific task worktree or confirms the cleanup; never clean an active/delivering task. Cleanup keeps the task branch and commits: a clean worktree is removed outright; a dirty worktree is refused unless archive_changes=true (commit a cleanup snapshot to the task branch first) or discard_changes=true (destructive, only with explicit user confirmation). A later claim restores a cleaned task worktree from its existing branch. action="list" includes removed records only when include_removed=true.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'cleanup'], description: 'list = inspect task worktrees; cleanup = remove one task worktree while retaining its branch and commits.' },
        task_id: stringParam('Task id such as T0001. Required for cleanup; optional filter for list.'),
        expected_revision: revisionParam('Required for cleanup: the task revision from superteam_status or superteam_worktrees(action="list").'),
        include_removed: { type: 'boolean', description: 'For action=list: include tasks whose worktree was already cleaned/removed (default false).' },
        archive_changes: { type: 'boolean', description: 'For action=cleanup: if the worktree is dirty, commit its tracked/untracked changes to the task branch before removing the directory. Preserves the changes on the branch.' },
        discard_changes: { type: 'boolean', description: 'For action=cleanup: if the worktree is dirty, delete those uncommitted/untracked changes with the directory. Destructive; require explicit user confirmation.' },
      }, ['action']),
      run: async (store, args) => {
        if (args.action === 'list') {
          return store.worktreeList({
            sessionId: args.sessionId,
            ...(args.task_id !== undefined ? { task_id: args.task_id } : {}),
            ...(args.include_removed !== undefined ? { include_removed: args.include_removed } : {}),
          })
        }
        if (args.action === 'cleanup') {
          if (typeof args.task_id !== 'string' || !args.task_id.trim()) {
            throw new TeamError('INVALID_ARGS', 'task_id is required for worktree cleanup')
          }
          if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
            throw new TeamError('INVALID_ARGS', 'expected_revision is required for worktree cleanup')
          }
          return store.worktreeCleanup({
            sessionId: args.sessionId,
            task_id: args.task_id,
            expected_revision: args.expected_revision,
            ...(args.archive_changes !== undefined ? { archive_changes: args.archive_changes } : {}),
            ...(args.discard_changes !== undefined ? { discard_changes: args.discard_changes } : {}),
          })
        }
        throw new TeamError('INVALID_ARGS', 'action must be list or cleanup')
      },
    }),
    makeTool(ctx, {
      name: 'superteam_merge_queue',
      description: 'Inspect the per-repository serial Git merge queues. Each entry records the task branch, task base commit, the main commit it was merged onto, the resulting merge commit, and any failure such as conflict files, regression log path or main-moved retry. Queues are drained serially per repository; a failed entry never blocks later entries, and main only advances after the isolated integration_command succeeds.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['status'], description: 'status = list recent merge-queue entries per repository.' },
        repo_id: stringParam('Optional repository id filter.'),
      }, ['action']),
      run: (store, args) => {
        if (args.action !== 'status') throw new TeamError('INVALID_ARGS', 'action must be status')
        return store.mergeQueueStatus(args)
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
              currentTicketTypes: snapshot.ticket_types ?? [],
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
              ticket_types_added: plan.ticket_types_added,
              ticket_types_updated: plan.ticket_types_updated,
              ticket_types_removed: plan.ticket_types_removed,
              ticket_types_kept: plan.ticket_types_kept,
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
            ...(source.ticket_types ? { ticket_types: source.ticket_types } : {}),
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
    scheduleHolder.current = scheduleCtx
    scheduleCtx.effect(() => scheduleCtx.tools.register(makeTickTool(ctx, scheduleCtx)))
  })
  ctx.inject(['subagents'], (subagentCtx) => {
    subagentCtx.effect(() => subagentCtx.tools.register(makeSubagentTool(ctx, subagentCtx)))
    subagentCtx.effect(() => subagentCtx.tools.register(makeWorkerControlTool(ctx, subagentCtx)))
  })
}
