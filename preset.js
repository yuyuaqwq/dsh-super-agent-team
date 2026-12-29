import { TeamStore, TeamError } from './src/team-store.mjs'
import { manageTick } from './src/tick.mjs'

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
    description: 'Start the specialist worker for the currently active superteam_claim. Use the exact name, description and full instruction returned by superteam_claim. The tool looks up the role model configured in .super-team/config.json and launches the child with that provider/model; omitted role model inherits the PM model. Only an active claimed worker can be started, and the same claim cannot be started twice. The child runs under the internal superteam-worker preset and wakes you with a completion notice.',
    parameters: objectSchema({
      name: stringParam('Worker name returned by superteam_claim (for example dev-t0001-1).'),
      description: stringParam('Short description of the job for display.'),
      prompt: stringParam('The complete instruction returned by superteam_claim; do not truncate or rewrite it.'),
    }, ['name', 'description', 'prompt']),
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
        if (typeof input.prompt !== 'string' || !input.prompt.trim()) throw new Error('prompt is required')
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
          prompt: [{ type: 'text', text: input.prompt }],
          parent: agent,
          agentPreset: 'superteam-worker',
          ...(options ? { agentOptions: options } : {}),
          signal: exec.signal,
          delivery: 'parent',
        })
        const startedName = started?.name ?? workerName
        try {
          await store.markWorkerDispatched({ sessionId, workerName })
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          throw new Error(`worker ${startedName} was started, but recording the dispatch failed: ${detail}; use list_agents and do not spawn this worker again`)
        }
        return {
          kind: 'activation',
          name: startedName,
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

export function apply(ctx) {
  const tools = [
    makeTool(ctx, {
      name: 'superteam_status',
      description: 'Read the compact Super Agent Team ledger status and bind this session as project PM headquarters on first use. Returns project/office state, role memory stats, ready work/delivery, active claims, and tasks waiting for a human. PM memory text and recent deliveries are omitted by default. Set include_memory or include_delivered only when that detail is needed. If office.is_primary_pm is false, do not mutate team state. This tool exists only in the Superteam PM preset.',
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
      description: 'Add a task to the project team queue. In the same long-lived PM session the user may keep assigning new requests; each request becomes a task in the ledger with title, objective, concrete acceptance criteria, and optional ordered assignable role ids in steps. The default flow is planner -> developer -> tester -> auditor unless the project config overrides it. A goal argument, when supplied, updates the project goal. The PM should delegate the work instead of implementing it itself.',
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
          description: 'Advisory workspace-relative paths the task may touch.',
        },
        goal: stringParam('Optional overall project goal; stores it in the project ledger when provided.'),
      }, ['title', 'objective', 'acceptance']),
      run: (store, args) => store.taskCreate(args),
    }),
    makeTool(ctx, {
      name: 'superteam_claim',
      description: 'Claim the next ready step of a task before dispatching exactly one worker. Only one task can be active at a time. For a work step the result contains worker_name, token and a complete instruction (work packet) to use as the subagent prompt; keep the token for superteam_complete. For a ready-delivery task it returns a delivery packet and token; do not spawn a worker for that kind. A stale active entry includes its token so the PM can retry or block it after checking the worker.',
      parameters: objectSchema({ task_id: stringParam('Task id returned by superteam_status or superteam_task_create.') }, ['task_id']),
      run: (store, args) => store.claim(args),
    }),
    makeTool(ctx, {
      name: 'superteam_complete',
      description: 'Record the result of the currently claimed work step. outcome=done advances the flow; changes sends review feedback back to the most recent developer step (or the previous step); retry retries the same step; blocked turns the step into a user decision. Use the worker final response fields OUTCOME, SUMMARY, EVIDENCE, RISKS, and pass MEMORY as memory_note so it is stored in that role private memory. Requires the claim token. Call superteam_status afterwards only when the next queue details are needed.',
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
      description: 'Inspect or change project roles and their per-role model routes. Use action="list" to see roles, charters and models. Use action="set" only when the user explicitly asks to add or change a role/person or assign a role a model. Role ids are lowercase letters/digits/_/-. A role model is { provider, model, reasoning_effort? } using a provider/model that is already configured in DSH; omit model to keep the existing route (or inherit the PM route for a new role), or set clear_model=true to inherit. Default steps are not changed automatically when a new role is added; PM can pass the new role in steps or the user can edit config.json.',
      parameters: objectSchema({
        action: { type: 'string', enum: ['list', 'set'], description: 'list = inspect roles; set = create or update a role.' },
        role: stringParam('For action=set: role id, lowercase letters/digits/_/- (for example balance, writer, planner).'),
        name: stringParam('For action=set: display name, for example "数值 / 平衡".'),
        charter: stringParam('For action=set: the role responsibilities and boundaries used in work packets.'),
        assignable: { type: 'boolean', description: 'For action=set: whether tasks may assign steps to this role. Defaults to true for new roles; the pm role must remain non-assignable.' },
        model: objectSchema({
          provider: stringParam('DSH LLM provider route id, for example commandcode.'),
          model: stringParam('Exact model id on that provider route.'),
          reasoning_effort: stringParam('Optional provider-supported reasoning effort id.'),
        }, ['provider', 'model']),
        clear_model: { type: 'boolean', description: 'For action=set: true clears the role model so workers inherit the PM model.' },
      }, ['action']),
      run: (store, args) => store.configureRole(args),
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
  })
}
