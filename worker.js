import { TeamStore, TeamError } from './src/team-store.mjs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export const name = 'superteam-role-chat'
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
  const tool = {
    name: 'superteam_role_chat',
    description: 'Only usable in a session bound as a direct role chat (.super-team/roles/<role>/chat.json); task workers receive NOT_ROLE_CHAT. action="read" returns only this role\'s charter, private memory, recent work records/evidence, current durable activity, and unread user messages left while the role was working; reading consumes those inbox messages unless include_messages=false (the autonomous wake uses false so messages stay for the later direct chat). Pass full_memory=true before replacing memory so the whole long-term memory is read instead of the recent excerpt. It never returns PM-private memory or claim tokens. action="remember" appends a user-confirmed lesson to this role\'s own long-term memory. action="replace_memory" replaces the whole long-term memory with a consolidated version the user explicitly asked you to tidy; never use it to silently drop or rewrite memory. While another task worker is running, this tool reports durable state but does not interrupt, steer or speak to that worker.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['read', 'remember', 'replace_memory'], description: 'read = load this role\'s own memory, records and activity; remember = append a user-confirmed lesson; replace_memory = replace the whole memory with a user-requested tidied version.' },
      content: { type: 'string', description: 'For action=remember: the concise, non-sensitive lesson to append. For action=replace_memory: the complete tidied memory body (no file header), at most 60000 characters. Required for remember and replace_memory.' },
      include_messages: { type: 'boolean', description: 'For action=read: include and consume unread user messages (default true for direct chat). Pass false during autonomous work so messages stay unread for the later direct chat.' },
      full_memory: { type: 'boolean', description: 'For action=read: return the full long-term memory (up to 60000 characters) instead of the recent 12000-character excerpt. Use before replace_memory.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_role_chat requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const binding = await store.getRoleChatBySession({ sessionId })
        if (!binding) {
          throw new TeamError('NOT_ROLE_CHAT', 'this session is not bound as a direct role chat; task workers must not use this tool')
        }
        if (input.action === 'read') {
          const detail = await store.roleDetail({
            role: binding.role,
            records_limit: 20,
            memory_limit: input.full_memory === true ? 60000 : 12000,
          })
          const includeMessages = input.include_messages !== false
          const inbox = includeMessages
            ? await store.consumeRoleChatMessages({
                role: binding.role,
                sessionId,
              })
            : { items: [], count: 0 }
          return {
            chat: binding,
            role: detail.role,
            activity: detail.activity,
            records: detail.records,
            memory: detail.memory,
            pending_messages: inbox.items,
            unread_message_count: inbox.count,
            messages_included: includeMessages,
          }
        }
        if (input.action === 'remember') {
          if (typeof input.content !== 'string' || !input.content.trim()) {
            throw new TeamError('INVALID_ARGS', 'content is required for action=remember')
          }
          return await store.appendRoleChatMemory({
            role: binding.role,
            sessionId,
            content: input.content,
          })
        }
        if (input.action === 'replace_memory') {
          if (typeof input.content !== 'string' || !input.content.trim()) {
            throw new TeamError('INVALID_ARGS', 'content is required for action=replace_memory')
          }
          return await store.replaceRoleChatMemory({
            role: binding.role,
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
  ctx.effect(() => ctx.tools.register(tool))

  const workTool = {
    name: 'superteam_role_work',
    description: 'Only usable in a session bound as a direct role chat whose role has autonomous wake enabled. action="claim" lets this role seat claim the next ready step assigned to this exact role when no other task is active; action="complete" reports the result with the claim token, the expected_revision returned by claim, and true summary/evidence. This tool cannot create tasks, change steps/priorities/roles, deliver to the user, or complete for another role or an ordinary PM-dispatched worker.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['claim', 'complete'], description: 'claim = claim the next step for this role; complete = submit the claimed step result.' },
      task_id: { type: 'string', description: 'Required for complete: task id returned by claim.' },
      token: { type: 'string', description: 'Required for complete: claim token returned by claim.' },
      outcome: { type: 'string', enum: ['done', 'changes', 'retry', 'blocked'], description: 'Required for complete. Use done only when the step is complete and evidenced.' },
      summary: { type: 'string', description: 'Required for complete: factual summary of what was done or why it failed.' },
      evidence: { type: 'string', description: 'Required for complete when outcome=done: real files, commands, outputs and checks.' },
      risks: { type: 'string', description: 'Optional residual risks.' },
      memory_note: { type: 'string', description: 'Optional work lesson for this role\'s own long-term memory. Do not store secrets or hidden reasoning.' },
      expected_revision: { type: 'integer', minimum: 1, description: 'Required for complete: the revision returned by action="claim". A stale revision is rejected with TASK_STALE_REVISION.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_role_work requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        const binding = await store.getRoleChatBySession({ sessionId })
        if (!binding) {
          throw new TeamError('NOT_ROLE_CHAT', 'this session is not bound as a direct role chat; task workers must not use this tool')
        }
        if (input.action === 'claim') {
          const canSwitch = typeof ctx.workingDirectory.set === 'function'
          const result = await store.roleClaim({ role: binding.role, sessionId, useWorktree: canSwitch })
          if (result.worktree_path && canSwitch) {
            try {
              await ctx.workingDirectory.set(agent, result.worktree_path, exec.signal)
            } catch (error) {
              await store.interruptRoleWork({
                role: binding.role,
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
          const result = await store.roleComplete({
            role: binding.role,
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
    description: 'Only usable in a session bound as this role\'s direct chat. Submit a new work ticket as this role (for example a planner submitting a feature request or a tester filing a bug). The reporter is always the bound role; the ticket type must exist in the project and its configured default workflow is used for steps and the initial assignee. This does not claim the ticket, change its status, or let the role choose arbitrary steps or another reporter. Use only when the user asks this role to raise a requirement or bug, or when a real finding must be recorded.',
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
        const binding = await store.getRoleChatBySession({ sessionId })
        if (!binding) {
          throw new TeamError('NOT_ROLE_CHAT', 'this session is not bound as a direct role chat; task workers must not submit tickets')
        }
        return await store.roleTicketCreate({
          role: binding.role,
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
}
