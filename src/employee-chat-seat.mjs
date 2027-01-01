import { randomUUID } from 'node:crypto'
import { applyEmployeeChatModel } from './employee-chat-model.mjs'

export async function workspaceIdForSession(ctx, sessionId, root) {
  const registry = ctx.get('workspaceRegistry')
  if (!registry) return null
  try {
    const workspace = typeof registry.resolveBySession === 'function' ? registry.resolveBySession(sessionId) : undefined
    if (workspace?.id) return workspace.id
  } catch {
    // Fall through to the main-directory lookup.
  }
  try {
    if (typeof registry.findByMainDirectory !== 'function') return null
    const matches = await registry.findByMainDirectory(root)
    const workspace = Array.isArray(matches) ? matches[0] : matches
    return workspace?.id ?? null
  } catch {
    return null
  }
}

export function employeeChatContextMessage(binding) {
  const text = [
    '【员工直聊绑定】',
    `你是「${binding.project_name}」项目的员工「${binding.employee_name}」（employee UID: ${binding.employee_uid}，岗位：${binding.role_names.join('、')}），在本会话中直接面向用户，不再等待 PM 的 work packet。`,
    '回答前先调用 superteam_employee_chat(action="read") 读取你的员工职责、长期记忆、近期工作记录、验收证据和未读留言。只依据真实记录回答；不知道或不记得就直说，不要编造自己做过的事，也不要声称看过未写入记录的内容。',
    '你只代表这名员工，不代表 PM；不要读取或声称知道主 PM 的私有记忆或其他员工的私有记忆。同一岗位可能有多名员工，同一员工也可能跨多个岗位；记录按你的 UID 归属，不能拿其他员工的记忆当自己的。',
    '直聊只在该员工空闲时可用。若 read 显示 status=working 或 activity.current_tasks 非空，说明这名员工正在执行任务：本次对话不能假装实时指挥那个 worker，也不要声称已经打断、接管或取消了它。请明确告诉用户当前正在工作，只能留言，或由用户在界面选择“强制拉他开会”；不要自己假装开会成功。',
    'read 返回的 pending_messages 是用户在你工作期间留下的留言，读取后已标记为已读。先逐条、坦诚地回应和复盘；不要声称这些留言是实时送达的。',
    '直聊模式不领活：用户找你聊天时不要调用 superteam_employee_work(action="claim")。只有收到【员工自主唤醒】或【员工会话派活】的后台消息时，才可按该消息领取并完成你有资格执行的步骤。直聊本身不能领取、完成、交付或修改任务，也不能修改岗位、员工配置、值班或指挥台。',
    '只有用户明确要求把某条教训记进你的长期记忆时，才调用 superteam_employee_chat(action="remember", content=...)。不要自动写记忆。',
  ].join('\n')
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

export function employeeChatKickoffMessage(binding) {
  const text = [
    '【员工直聊开始】',
    `你是「${binding.project_name}」项目的员工「${binding.employee_name}」（employee UID: ${binding.employee_uid}，岗位：${binding.role_names.join('、')}），现在进入员工直聊。`,
    '请先调用 superteam_employee_chat(action="read") 读取你的职责、长期记忆、近期工作记录和未读留言，然后用简短的一段话回应我：你是谁、当前是否在工作、最近做过什么、和哪些任务有关、记得哪些关键教训。只依据真实记录回答，不要编造。',
    '不要领取或执行任务步骤，不要调用 superteam_employee_work。回应后等待我的问题。',
  ].join('\n')
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

export function kickoffEmployeeChat(agent, binding) {
  if (!agent || typeof agent.followup !== 'function') {
    return { started: false, error: 'followup unavailable' }
  }
  try {
    agent.followup(employeeChatKickoffMessage(binding))
    return { started: true }
  } catch (error) {
    return { started: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Create and bind an employee direct-chat seat when one does not exist yet.
 * Does not send a kickoff turn: the seat stays blank until the user opens its
 * chat or the Host dispatches a work item into it.
 */
export async function ensureEmployeeChatSeat(ctx, store, employeeUid, ownerSessionId) {
  const existing = await store.getEmployeeChat({ employee_uid: employeeUid })
  if (existing?.chat?.session_id) {
    return { ok: true, created: false, session_id: existing.chat.session_id, chat: existing.chat }
  }
  const sessionController = ctx.get('sessionController')
  if (!sessionController || typeof sessionController.create !== 'function') {
    return { ok: false, created: false, error: 'session controller is unavailable' }
  }
  const workspaceId = await workspaceIdForSession(ctx, ownerSessionId, store.root)
  if (!workspaceId) return { ok: false, created: false, error: 'could not resolve the workspace for a new employee chat session' }
  const created = await sessionController.create({ workspaceId, agentPreset: 'superteam-worker' })
  const sessionId = created?.sessionId
  if (typeof sessionId !== 'string' || !sessionId) {
    return { ok: false, created: false, error: 'could not create a new employee chat session' }
  }
  let agent = ctx.agents?.get?.(sessionId)
  if (!agent && typeof sessionController.resolveAgent === 'function') {
    try {
      const resumed = await sessionController.resolveAgent(sessionId)
      if (!resumed?.error) agent = resumed?.agent
    } catch {
      agent = undefined
    }
  }
  if (!agent) return { ok: false, created: false, session_id: sessionId, error: 'the new employee chat session did not become live' }
  const bound = await store.bindEmployeeChat({ employee_uid: employeeUid, sessionId, replace: false })
  try {
    if (typeof agent.inject === 'function') agent.inject(employeeChatContextMessage(bound.chat))
  } catch {
    // Context can be injected again when the direct chat is opened.
  }
  try {
    const titles = typeof ctx.get === 'function' ? ctx.get('sessionTitle') : undefined
    if (titles && typeof titles.rename === 'function') titles.rename(agent.session, bound.chat.title)
  } catch {
    // Title is cosmetic.
  }
  await applyEmployeeChatModel(ctx, agent, store, employeeUid)
  return { ok: true, created: true, session_id: sessionId, chat: bound.chat }
}
