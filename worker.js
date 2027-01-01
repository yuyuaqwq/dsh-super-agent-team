import { TeamStore, TeamError } from './src/team-store.mjs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export const name = 'superteam-employee-chat'
export const inject = ['tools', 'workingDirectory']

const execFileAsync = promisify(execFile)

async function resolveProjectRoot(ctx, agent, signal) {
  const current = await ctx.workingDirectory.ensure(agent, signal)
  try {
    const stat = await fs.stat(path.join(current, '.git'))
    if (!stat.isFile()) return current
    const { stdout } = await execFileAsync('git', ['-C', current, 'rev-parse', '--git-common-dir'], {
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    })
    const raw = String(stdout).trim()
    if (!raw) return current
    const commonDir = path.isAbsolute(raw) ? raw : path.resolve(current, raw)
    return path.basename(commonDir).toLowerCase() === '.git' ? path.dirname(commonDir) : current
  } catch {
    return current
  }
}

function objectSchema(properties, required = []) {
  return {
    type: 'object',
    properties,
    additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  }
}

function toolOutput() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  }
}

export function apply(ctx) {
  const chatTool = {
    name: 'superteam_employee_chat',
    description: 'Only usable in a session bound as a direct employee chat in the SQLite ledger; task workers receive NOT_EMPLOYEE_CHAT. action="read" returns this employee\'s UID, unique name, all held roles, charter, private memory, recent work records/evidence, current durable activity, and unread user messages left while the employee was working. reading consumes those inbox messages unless include_messages=false (autonomous wakes pass false so messages stay for the later direct chat). Pass full_memory=true before replacing memory. It never returns primary-PM-private memory or claim tokens. action="remember" appends a user-confirmed lesson to this employee\'s own long-term memory. action="replace_memory" replaces the whole long-term memory with a consolidated version the user explicitly asked you to tidy; never use it to silently drop or rewrite memory. While another task worker is running, this tool reports durable state but does not interrupt, steer, or speak to that worker.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['read', 'remember', 'replace_memory'], description: 'read = load this employee\'s own identity, roles, memory, records, and activity; remember = append a user-confirmed lesson; replace_memory = replace the whole memory with a user-requested tidied version.' },
      content: { type: 'string', description: 'For action=remember: the concise, non-sensitive lesson to append. For action=replace_memory: the complete tidied memory body (no header), at most 60000 characters. Required for remember and replace_memory.' },
      include_messages: { type: 'boolean', description: 'For action=read: include and consume unread user messages (default true for direct chat). Pass false during autonomous work so messages stay unread for the later direct chat.' },
      full_memory: { type: 'boolean', description: 'For action=read: return the full long-term memory (up to 60000 characters) instead of the recent 12000-character excerpt. Use before replace_memory.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_employee_chat requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const binding = await store.getEmployeeChatBySession({ sessionId })
        if (!binding) {
          throw new TeamError('NOT_EMPLOYEE_CHAT', 'this session is not bound as a direct employee chat; task workers must not use this tool')
        }
        if (input.action === 'read') {
          const detail = await store.employeeDetail({
            employee_uid: binding.employee_uid,
            records_limit: 20,
            memory_limit: input.full_memory === true ? 60000 : 12000,
          })
          const includeMessages = input.include_messages !== false
          const inbox = includeMessages
            ? await store.consumeEmployeeChatMessages({
                employee_uid: binding.employee_uid,
                sessionId,
              })
            : { items: [], count: 0 }
          return {
            chat: binding,
            employee: detail.employee,
            activity: detail.activity,
            records: detail.records,
            memory: detail.memory,
            inbox: detail.inbox,
            pending_messages: inbox.items,
            unread_message_count: inbox.count,
            messages_included: includeMessages,
          }
        }
        if (input.action === 'remember') {
          if (typeof input.content !== 'string' || !input.content.trim()) {
            throw new TeamError('INVALID_ARGS', 'content is required for action=remember')
          }
          return await store.appendEmployeeChatMemory({
            employee_uid: binding.employee_uid,
            sessionId,
            content: input.content,
          })
        }
        if (input.action === 'replace_memory') {
          if (typeof input.content !== 'string' || !input.content.trim()) {
            throw new TeamError('INVALID_ARGS', 'content is required for action=replace_memory')
          }
          return await store.replaceEmployeeChatMemory({
            employee_uid: binding.employee_uid,
            sessionId,
            content: input.content,
          })
        }
        throw new TeamError('INVALID_ARGS', 'action must be read, remember, or replace_memory')
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(chatTool))

  const workTool = {
    name: 'superteam_employee_work',
    description: 'Only usable in a session bound as a direct employee chat whose employee has autonomous wake enabled. action="claim" lets this exact employee claim the next ready step whose role they hold and whose step is unassigned or assigned to them; action="complete" reports the result with the claim token, expected_revision, and true summary/evidence. This tool cannot create tasks, change steps/priorities, deliver to the user, or complete for another employee or an ordinary PM-dispatched worker.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['claim', 'complete'], description: 'claim = claim the next eligible step for this employee; complete = submit the claimed step result.' },
      task_id: { type: 'string', description: 'Required for complete: task id returned by claim.' },
      token: { type: 'string', description: 'Required for complete: claim token returned by claim.' },
      outcome: { type: 'string', enum: ['done', 'changes', 'retry', 'blocked'], description: 'Required for complete. Use done only when the step is complete and evidenced.' },
      summary: { type: 'string', description: 'Required for complete: factual summary of what was done or why it failed.' },
      evidence: { type: 'string', description: 'Required for complete when outcome=done: real files, commands, outputs and checks.' },
      risks: { type: 'string', description: 'Optional residual risks.' },
      memory_note: { type: 'string', description: 'Optional work lesson for this employee\'s own long-term memory. Do not store secrets or hidden reasoning.' },
      expected_revision: { type: 'integer', minimum: 1, description: 'Required for complete: the revision returned by action="claim". A stale revision is rejected with TASK_STALE_REVISION.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_employee_work requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const binding = await store.getEmployeeChatBySession({ sessionId })
        if (!binding) {
          throw new TeamError('NOT_EMPLOYEE_CHAT', 'this session is not bound as a direct employee chat; task workers must not use this tool')
        }
        if (input.action === 'claim') {
          const canSwitch = typeof ctx.workingDirectory.set === 'function'
          const result = await store.employeeClaim({ employee_uid: binding.employee_uid, sessionId, useWorktree: canSwitch })
          if (result.worktree_path && canSwitch) {
            try {
              await ctx.workingDirectory.set(agent, result.worktree_path, exec.signal)
            } catch (error) {
              await store.interruptEmployeeWork({
                employee_uid: binding.employee_uid,
                reason: `seat could not enter its task worktree: ${error instanceof Error ? error.message : String(error)}`,
              })
              throw new TeamError('WORKTREE_SWITCH_FAILED', 'could not enter the task worktree; the active step was interrupted and needs review')
            }
          }
          return result
        }
        if (input.action === 'complete') {
          if (!Number.isInteger(input.expected_revision) || input.expected_revision < 1) {
            throw new TeamError('INVALID_ARGS', 'expected_revision is required for action=complete')
          }
          const result = await store.employeeComplete({
            employee_uid: binding.employee_uid,
            sessionId,
            task_id: input.task_id,
            token: input.token,
            outcome: input.outcome,
            summary: input.summary,
            evidence: input.evidence,
            risks: input.risks,
            memory_note: input.memory_note,
            expected_revision: input.expected_revision,
          })
          if (typeof ctx.workingDirectory.set === 'function') {
            const current = await ctx.workingDirectory.ensure(agent, exec.signal)
            if (path.resolve(current) !== path.resolve(root)) {
              await ctx.workingDirectory.set(agent, root, exec.signal)
            }
          }
          return result
        }
        throw new TeamError('INVALID_ARGS', 'action must be claim or complete')
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(workTool))

  const submitTool = {
    name: 'superteam_ticket_submit',
    description: 'Only usable in a session bound as this employee\'s direct chat. Submit a new work ticket as this employee. The reporter is always the bound employee; the ticket type must exist in the project and its configured default workflow is used for steps. This does not claim the ticket, change its status, or let the employee choose arbitrary steps or another reporter. Use only when the user asks this employee to raise a requirement or bug, or when a real finding must be recorded.',
    parameters: objectSchema({
      type: { type: 'string', description: 'Project ticket type key such as feature, bug, task, research, chore, epic, or a custom key configured in this project.' },
      title: { type: 'string', description: 'Short ticket title.' },
      objective: { type: 'string', description: 'What should be achieved and why.' },
      acceptance: { type: 'string', description: 'Concrete, checkable acceptance criteria.' },
      priority: { type: 'string', enum: ['high', 'normal', 'low'], description: 'Optional priority; defaults to normal.' },
      severity: { type: 'string', enum: ['blocker', 'critical', 'major', 'minor', 'trivial'], description: 'Optional severity, mainly for bugs.' },
      labels: { type: 'array', items: { type: 'string' }, description: 'Optional labels.' },
    }, ['type', 'title', 'objective', 'acceptance']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_ticket_submit requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const binding = await store.getEmployeeChatBySession({ sessionId })
        if (!binding) {
          throw new TeamError('NOT_EMPLOYEE_CHAT', 'this session is not bound as a direct employee chat; task workers must not submit tickets')
        }
        return await store.employeeTicketCreate({
          employee_uid: binding.employee_uid,
          sessionId,
          type: input.type,
          title: input.title,
          objective: input.objective,
          acceptance: input.acceptance,
          priority: input.priority,
          severity: input.severity,
          labels: input.labels,
        })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(submitTool))

  const teamToolsTool = {
    name: 'superteam_tools',
    description: 'Use the project shared tool library as this employee. In a bound direct chat or autonomous seat the employee identity comes from the chat binding. A PM-dispatched task worker must pass claim_token equal to the Task token in its work packet. Only tools published by the user AND granted to this employee are visible/callable. action="list" returns compact granted tools; action="describe" gives full instructions and input schema; action="call" runs a granted tool with a JSON input object and returns a bounded summary/data plus run_id; action="propose" submits or updates a draft single-file Node ESM script for user review (source or project-relative entry_path). Drafts are NOT executable; only the human user publishes, disables and grants tools in the Superteam panel. Never invent permissions, pass another employee\'s token, or bypass TOOL_NOT_GRANTED.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['list', 'describe', 'call', 'propose'], description: 'list = granted tools; describe = full schema and contract; call = invoke with input; propose = submit a draft for user review.' },
      tool_id: { type: 'string', description: 'Tool key for describe/call/propose (lowercase letters, digits, underscore, hyphen; max 48).' },
      input: { type: 'object', additionalProperties: true, description: 'For action=call: JSON input object matching the tool input_schema.' },
      claim_token: { type: 'string', description: 'Only for a PM-dispatched task worker: the Task token from the work packet. Omit in direct chat or an autonomous seat.' },
      name: { type: 'string', description: 'For action=propose: short display name (max 80 chars).' },
      description: { type: 'string', description: 'For action=propose: what the tool does, when to use it and its output contract (max 4000 chars). Keep it concise.' },
      risk: { type: 'string', enum: ['read', 'write'], description: 'For action=propose: read = no side effects; write = may change project data or external state.' },
      timeout_ms: { type: 'integer', minimum: 1000, maximum: 300000, description: 'For action=propose: execution timeout in milliseconds; default 30000.' },
      input_schema: { type: 'object', additionalProperties: true, description: 'For action=propose: JSON Schema object with type "object" describing input fields.' },
      source: { type: 'string', description: 'For action=propose: complete single-file Node ESM script source. Use Node built-ins only. Read stdin JSON {input, context}; print one JSON object {summary, data?, artifacts?}.' },
      entry_path: { type: 'string', description: 'For action=propose: alternative to source; path to a script file inside the project workspace. The file is snapshotted into the draft.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_tools requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await store.teamTools({ ...input, sessionId })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(teamToolsTool))

  const teamPipelinesTool = {
    name: 'superteam_pipelines',
    description: 'Use project shared pipelines as this employee: ordered multi-step compositions of published tools. In a bound direct chat or autonomous seat the employee identity comes from the chat binding. A PM-dispatched task worker must pass claim_token equal to the Task token in its work packet. Only pipelines published by the user AND granted to this employee are visible/callable. action="list" returns compact granted pipelines; action="describe" gives input schema, ordered steps and templates; action="call" runs steps in order with JSON input and returns a bounded summary, last-step data, artifacts, pipeline run_id and per-step tool run_ids; action="propose" submits a pipeline draft for user review. Drafts are NOT executable; only the human user publishes, disables and grants pipelines in the Superteam panel. Never invent permissions or bypass PIPELINE_NOT_GRANTED.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['list', 'describe', 'call', 'propose'], description: 'list = granted pipelines; describe = schema, steps and templates; call = run with input; propose = submit a draft for user review.' },
      pipeline_id: { type: 'string', description: 'Pipeline key for describe/call/propose (lowercase letters, digits, underscore, hyphen; max 48).' },
      input: { type: 'object', additionalProperties: true, description: 'For action=call: JSON input object matching the pipeline input_schema.' },
      claim_token: { type: 'string', description: 'Only for a PM-dispatched task worker: the Task token from the work packet. Omit in direct chat or an autonomous seat.' },
      name: { type: 'string', description: 'For action=propose: short display name (max 80 chars).' },
      description: { type: 'string', description: 'For action=propose: what the pipeline does, when to use it and its output contract (max 4000 chars).' },
      input_schema: { type: 'object', additionalProperties: true, description: 'For action=propose: JSON Schema object with type "object" describing pipeline input.' },
      steps: { type: 'array', minItems: 1, maxItems: 8, description: 'For action=propose: ordered steps. Each step is { tool_id, input } where input is a JSON object; values may use {{input.field}} and {{steps.N.summary|data|artifacts}} placeholders.', items: { type: 'object', additionalProperties: false, required: ['tool_id'], properties: { tool_id: { type: 'string' }, input: { type: 'object', additionalProperties: true } } } },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_pipelines requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await store.teamPipelines({ ...input, sessionId })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(teamPipelinesTool))
}
