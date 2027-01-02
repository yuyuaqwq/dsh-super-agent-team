import { TeamStore, TeamError } from './src/team-store.mjs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createEmployeeGuard } from './src/employee-guard.mjs'
import { applyEmployeeChatModel } from './src/employee-chat-model.mjs'
import { triggerEmployeeWake } from './src/employee-wake-trigger.mjs'
import { resolveGuardRepoPolicySync } from './src/repo-access.mjs'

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

function isTaskWorktreeCwd(cwd) {
  const normalized = String(cwd ?? '').replaceAll('\\', '/').toLowerCase()
  return normalized.includes('/.super-team/worktrees/')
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
  const setAgentSandboxMode = (agent, mode) => {
    const session = agent?.session
    if (!session || typeof session.append !== 'function') return
    const current = ctx.get?.('sandboxPolicy')?.overrideOf?.(session)
    if (current === mode) return
    session.append('sandbox/mode', { mode })
  }
  const getAgentCwd = agent => {
    try {
      return agent?.session ? (ctx.workingDirectory.get(agent.session) ?? agent.session.header?.cwd) : undefined
    } catch {
      return agent?.session?.header?.cwd
    }
  }
  ctx.effect(() => ctx.tools.guard(createEmployeeGuard({
    getCwd: getAgentCwd,
    protectTeamControl: true,
    getRepoPolicy: (execution, { cwd }) => resolveGuardRepoPolicySync({
      cwd,
      sessionId: execution?.agent?.session?.id ?? execution?.agent?.id,
      mode: 'employee',
    }),
  })))
  ctx.on('agent/created', ({ agent }) => {
    const session = agent?.session
    if (!session) return
    if (session.header?.agentPreset !== 'superteam-worker') return
    setAgentSandboxMode(agent, isTaskWorktreeCwd(getAgentCwd(agent)) ? 'workspace-write' : 'read-only')
    void (async () => {
      try {
        const root = await resolveProjectRoot(ctx, agent)
        const store = new TeamStore(root)
        const binding = await store.getEmployeeChatBySession({ sessionId: session.id ?? agent.id })
        if (!binding?.employee_uid) return
        await applyEmployeeChatModel(ctx, agent, store, binding.employee_uid)
      } catch {
        // Model sync is retried by ensureEmployeeChatStarted / saveEmployee.
      }
    })()
  })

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
            mail: detail.mail,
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
    description: 'Only usable in a session bound as a direct employee chat whose employee has autonomous wake or dispatch_via_chat enabled. action="claim" lets this exact employee claim the next ready step whose role they hold and whose step is unassigned or assigned to them; action="complete" reports the result with the claim token, expected_revision, and true summary/evidence. This tool cannot create tasks, change steps/priorities, deliver to the user, or complete for another employee or an ordinary PM-dispatched worker.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['claim', 'complete'], description: 'claim = claim the next eligible step for this employee; complete = submit the claimed step result.' },
      task_id: { type: 'string', description: 'Required for complete: task id returned by claim.' },
      token: { type: 'string', description: 'Required for complete: claim token returned by claim.' },
      outcome: { type: 'string', enum: ['done', 'changes', 'retry', 'blocked'], description: 'Required for complete. Use done only when the step is complete and evidenced.' },
      summary: { type: 'string', description: 'Required for complete: factual summary of what was done or why it failed.' },
      evidence: { type: 'string', description: 'Required for complete when outcome=done: real files, commands, outputs and checks.' },
      risks: { type: 'string', description: 'Optional residual risks.' },
      memory_note: { type: 'string', description: 'Required for action=complete: a work lesson for this employee\'s own long-term memory, or "none" when there is nothing durable worth remembering. Do not store secrets or hidden reasoning.' },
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
          if (typeof ctx.workingDirectory.set !== 'function') {
            throw new TeamError('WORKTREE_UNAVAILABLE', 'this employee seat cannot enter a task worktree')
          }
          const result = await store.employeeClaim({ employee_uid: binding.employee_uid, sessionId })
          if (result.worktree_path) {
            try {
              await ctx.workingDirectory.set(agent, result.worktree_path, exec.signal)
              setAgentSandboxMode(agent, 'workspace-write')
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
            setAgentSandboxMode(agent, 'read-only')
          }
          triggerEmployeeWake({ waitForAgents: [agent] })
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
      repo_id: { type: 'string', description: 'Optional repository id from superteam_repos; defaults to the main repository.' },
      repo_ids: { type: 'array', items: { type: 'string' }, description: 'Optional repository ids for a ticket touching multiple repositories (max 8).' },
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
          repo_id: input.repo_id,
          repo_ids: input.repo_ids,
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
    description: 'Use the project shared tool library as this employee. Every entry is a tool with kind="script" or kind="pipeline" (ordered composition of published tools; step tools may be scripts or other published pipelines). In a bound direct chat or autonomous seat the employee identity comes from the chat binding. A PM-dispatched task worker MUST pass claim_token equal to the Task token from its work packet on EVERY action (list/read/ack/describe/call/propose/folder operations); copy it from the top or the final line of the work packet. Omitting it fails with TOOL_CALLER_UNKNOWN. Never reuse another employee\'s token. Only tools published by the user AND granted to this employee are visible/callable. action="list" returns compact granted tools with kind; action="describe" gives kind, full instructions/input schema and script contract or ordered step templates; action="call" runs a granted tool and returns a bounded summary/data, artifacts, run_id and for pipelines per-step tool run_ids; action="propose" submits or updates a draft for user review — kind="script" uses source/entry_path, kind="pipeline" uses steps [{tool_id, input}]. Drafts are NOT executable; only the human user publishes, disables and grants tools in the Superteam panel. Never invent permissions, pass another employee\'s token, or bypass TOOL_NOT_GRANTED.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['list', 'describe', 'call', 'propose'], description: 'list = granted tools; describe = full schema and contract; call = invoke with input; propose = submit a draft for user review.' },
      tool_id: { type: 'string', description: 'Tool key for describe/call/propose (lowercase letters, digits, underscore, hyphen; max 48).' },
      kind: { type: 'string', enum: ['script', 'pipeline'], description: 'For action=propose: script = single Node script using source/entry_path and risk/timeout; pipeline = ordered composition using steps.' },
      input: { type: 'object', additionalProperties: true, description: 'For action=call: JSON input object matching the tool input_schema.' },
      claim_token: { type: 'string', description: 'REQUIRED for a PM-dispatched task worker on every call: copy the exact "Task token" shown at the top and bottom of the work packet. Without it the call fails with TOOL_CALLER_UNKNOWN. Omit in a bound direct chat or autonomous seat, where identity comes from the chat binding.' },
      name: { type: 'string', description: 'For action=propose: short display name (max 80 chars).' },
      description: { type: 'string', description: 'For action=propose: what the tool does, when to use it and its output contract (max 4000 chars). Keep it concise.' },
      risk: { type: 'string', enum: ['read', 'write'], description: 'For action=propose: read = no side effects; write = may change project data or external state.' },
      timeout_ms: { type: 'integer', minimum: 1000, maximum: 300000, description: 'For action=propose: execution timeout in milliseconds; default 30000.' },
      input_schema: { type: 'object', additionalProperties: true, description: 'For action=propose: JSON Schema object with type "object" describing input fields.' },
      source: { type: 'string', description: 'For action=propose: complete single-file Node ESM script source. Use Node built-ins only. Read stdin JSON {input, context}; print one JSON object {summary, data?, artifacts?}.' },
      entry_path: { type: 'string', description: 'For action=propose: alternative to source; path to a script file inside the project workspace. The file is snapshotted into the draft.' },
      steps: { type: 'array', minItems: 1, maxItems: 8, description: 'For action=propose with kind=pipeline: ordered steps [{tool_id, input}]; input templates may use {{input.field}}, {{steps.N.summary}}, {{steps.N.data.field}}, {{steps.N.artifacts.N}}. Step tools may be scripts or other published pipelines.', items: { type: 'object', additionalProperties: false, required: ['tool_id'], properties: { tool_id: { type: 'string' }, input: { type: 'object', additionalProperties: true } } } },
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

  const mailboxTool = {
    name: 'superteam_mailbox',
    description: 'Check and process your shared employee mailbox. In a bound direct chat or autonomous seat the identity comes from the chat binding; a PM-dispatched task worker must pass claim_token equal to the Task token in its work packet. Use it at wake/start before claiming work when unread mail exists. action="list" returns unread and recent mail (source user/system, type, resource reference, summary, wake policy, ack requirement); action="read" marks one message read and returns details; action="ack" marks it processed and optionally appends a short memory_note ONLY when you judge the information is worth remembering for future work. A memory_candidate mail carries a MEMORY line left by an interrupted worker; read its payload, and if you agree ack with your confirmed concise memory_note (at most 1000 chars) — ack without memory_note discards it. Ack irrelevant notifications without writing memory. This is the single mailbox for user messages, tool grant/update/revocation notifications, document-share notifications and system notices.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['list', 'read', 'ack'], description: 'list = unread/recent mail; read = inspect one mail (marks read); ack = mark processed, optionally remember a note.' },
      mail_id: { type: 'string', description: 'For action=read or ack: mail id from list.' },
      memory_note: { type: 'string', description: 'For action=ack: optional concise, non-sensitive note to append to your own long-term memory if this information is worth remembering.' },
      claim_token: { type: 'string', description: 'REQUIRED for a PM-dispatched task worker on every call: copy the exact "Task token" shown at the top and bottom of the work packet. Without it the call fails with TOOL_CALLER_UNKNOWN. Omit in a bound direct chat or autonomous seat, where identity comes from the chat binding.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_mailbox requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await store.mailbox({ ...input, sessionId })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(mailboxTool))

  const documentsTool = {
    name: 'superteam_documents',
    description: 'Manage your own employee documents and folders. In a bound direct chat or autonomous seat the employee identity comes from the chat binding; a PM-dispatched task worker must pass claim_token equal to the Task token in its work packet. Every document and folder belongs to exactly one employee; you can create, move, rename and delete only your own folders/documents. You may share your documents read-only with other employees. action="list" browses your own folders/documents in folder_id (empty = root) or scope="shared" lists documents shared with you; action="read" returns metadata plus content (paged by offset/max_chars; shared documents are read-only); action="create"/"update"/"delete" maintain your documents; action="share" replaces the employees allowed to read one of your documents; folder_create/folder_update/folder_delete maintain nested folders (max 5 levels). Sharing or updating a shared document sends a digest mailbox notification containing only a summary and resource reference, never the document body. Never read or change another employee\'s private document.',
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
      claim_token: { type: 'string', description: 'REQUIRED for a PM-dispatched task worker on every call: copy the exact "Task token" shown at the top and bottom of the work packet. Without it the call fails with TOOL_CALLER_UNKNOWN. Omit in a bound direct chat or autonomous seat, where identity comes from the chat binding.' },
    }, ['action']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_documents requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await store.documents({ ...input, sessionId })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(documentsTool))

  const taskMaterialsTool = {
    name: 'superteam_task_materials',
    description: 'Read and write the shared materials area of one ticket. Every role working that ticket (developer, tester, auditor, planner, PM) sees the same files, stored under .super-team/materials/<task_id>/ outside business source trees and every worktree. Use action="list" to see names; action="read" pages text; action="write" replaces one text file; action="append" adds text; action="import" copies an existing local report/screenshot/checklist (source_path) into the shared area; action="delete" removes one file. This is the handoff surface for reports, screenshots and checklists: do not copy them into each other\'s worktrees or modify business source just to pass a note. In a bound direct chat or autonomous seat identity comes from the chat binding; a PM-dispatched task worker MUST pass claim_token from its work packet. Only the ticket workflow roles, its reporter, the PM and its active worker may use that ticket\'s materials.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['list', 'read', 'write', 'append', 'delete', 'import'], description: 'list/read/write/append/delete/import shared ticket materials.' },
      task_id: { type: 'string', description: 'Ticket id such as T0001.' },
      name: { type: 'string', description: 'Material file name for read/write/append/delete/import (for example report.md or screenshot.png).' },
      content: { type: 'string', description: 'Text content for write or append (at most 120000 characters).' },
      source_path: { type: 'string', description: 'For action=import: path inside the project workspace of the report/screenshot/checklist to copy. Task workers may import only from their own task worktrees or this ticket\'s materials area.' },
      offset: { type: 'integer', minimum: 0, description: 'For action=read: character offset (default 0).' },
      max_chars: { type: 'integer', minimum: 1, maximum: 40000, description: 'For action=read: maximum characters to return (default 12000).' },
      claim_token: { type: 'string', description: 'REQUIRED for a PM-dispatched task worker: the Task token from the work packet. Omit in a bound direct-chat or autonomous seat.' },
    }, ['action', 'task_id']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_task_materials requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await store.taskMaterials({ ...input, sessionId })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(taskMaterialsTool))

  const taskProgressTool = {
    name: 'superteam_task_progress',
    description: 'Record durable planning pre-work, a blocker reason, or a pending-version intent on an open ticket without claiming it. This is for unversioned tickets that cannot enter the work loop yet: use action="record" with kind prework (策划预研交付), blocker (why work cannot start), or pending_version (which version should own it and why), plus a factual summary and evidence. It never changes the ticket status, advances a workflow step, or replaces a formal delivery; the entry is stored in the ticket ledger (prework) and events. Available to the ticket\'s workflow roles, its reporter, the PM and an active task worker; a PM-dispatched task worker must pass claim_token.',
    parameters: objectSchema({
      action: { type: 'string', enum: ['record'], description: 'record = append one durable preparation/blocker/target-version note.' },
      task_id: { type: 'string', description: 'Open ticket id such as T0001.' },
      kind: { type: 'string', enum: ['prework', 'blocker', 'pending_version'], description: 'prework = completed planning/research deliverable; blocker = why work cannot start; pending_version = target version intent.' },
      summary: { type: 'string', description: 'Factual description of the preparation, blocker or version intent.' },
      evidence: { type: 'string', description: 'Optional concrete files, findings, links or acceptance notes.' },
      target_version_id: { type: 'string', description: 'Optional version id such as V0001 that should own this ticket.' },
      claim_token: { type: 'string', description: 'REQUIRED for a PM-dispatched task worker: the Task token from the work packet. Omit in a bound direct-chat or autonomous seat.' },
    }, ['action', 'task_id', 'kind', 'summary']),
    output: toolOutput(),
    async execute(args, exec) {
      try {
        const agent = exec.agent
        if (!agent) throw new Error('superteam_task_progress requires an agent context')
        const root = await resolveProjectRoot(ctx, agent, exec.signal)
        const store = new TeamStore(root)
        const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
        const sessionId = agent.session?.id ?? agent.id
        return await store.taskProgress({ ...input, sessionId })
      } catch (error) {
        if (error instanceof TeamError) throw new Error(error.message)
        throw error
      }
    },
  }
  ctx.effect(() => ctx.tools.register(taskProgressTool))
}
