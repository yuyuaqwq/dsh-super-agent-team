import { TeamStore, TeamError } from './src/team-store.mjs'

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

function makeTool(ctx, definition) {
  const tool = {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam tools require an agent context')
        const root = await ctx.workingDirectory.ensure(agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        return await definition.run(store, input)
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  return tool
}

export function apply(ctx) {
  const tools = [
    makeTool(ctx, {
      name: 'superteam_status',
      description: 'Read the Super Agent Team ledger for this workspace. Initializes .super-team on first use. Returns the project goal, role memory stats, PM memory, ready work and delivery packets, active claims, and tasks waiting for a human. Call this first and after every completion. This tool exists only in the Superteam PM preset.',
      parameters: objectSchema({}),
      run: (store) => store.status(),
    }),
    makeTool(ctx, {
      name: 'superteam_task_create',
      description: 'Create a task for the team. The PM supplies title, objective, concrete acceptance criteria, and optionally an ordered list of assignable role ids in steps. The default flow is planner -> developer -> tester -> auditor. A goal argument, when supplied, updates the project goal. The PM should delegate the work instead of implementing it itself.',
      parameters: objectSchema({
        title: stringParam('Short task title.'),
        objective: stringParam('What should be achieved and why.'),
        acceptance: stringParam('Concrete, checkable acceptance criteria.'),
        steps: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered assignable role ids, for example ["planner","developer","tester","auditor"]. Omit to use the default flow for the configured roles.',
        },
        priority: { type: 'string', enum: ['high', 'normal', 'low'], description: 'Task priority. Defaults to normal.' },
        context: stringParam('Additional constraints, relevant paths, or background.'),
        write_scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Advisory workspace-relative paths the task may touch.',
        },
        goal: stringParam('Optional overall project goal; stores it in the team ledger when provided.'),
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
      description: 'Record the result of the currently claimed work step. outcome=done advances the flow; changes sends review feedback back to the most recent developer step (or the previous step); retry retries the same step; blocked turns the step into a user decision. Use the worker final response fields OUTCOME, SUMMARY, EVIDENCE, RISKS, and pass MEMORY as memory_note so it is stored in that role private memory. Requires the claim token. Call superteam_status afterwards.',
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
      description: 'Read or edit one role private long-term memory. Use role="pm" for user preferences and project conventions. append adds a timestamped note; replace rewrites the role memory body for compaction; read returns the full current content. Only store durable, non-sensitive facts. Never store credentials, secrets, or hidden reasoning.',
      parameters: objectSchema({
        role: stringParam('Role id, for example pm, planner, developer, tester, or auditor.'),
        action: { type: 'string', enum: ['read', 'append', 'replace'], description: 'Operation to perform.' },
        content: stringParam('Required for append and replace. For replace this is the new body after the generated header; for append this is one durable note.'),
      }, ['role', 'action']),
      run: (store, args) => store.memory(args),
    }),
  ]
  for (const tool of tools) {
    ctx.effect(() => ctx.tools.register(tool))
  }
}
