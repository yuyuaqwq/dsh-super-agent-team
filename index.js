import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { TeamStore, TeamError, TEAM_DIR } from './src/team-store.mjs'
import { manageTick } from './src/tick.mjs'
import {
  TemplateLibrary,
  buildTeamTemplateApplyPlan,
  cloneBuiltinTemplates,
  resolveTemplateModelPreferences,
  templateRolesFromSnapshot,
} from './src/team-templates.mjs'

export const name = 'superteam-host'
export const inject = ['connection', 'webServer', 'agents', 'workingDirectory']

function success(value) {
  return { ok: true, value }
}

function failure(code, message, details = {}) {
  return { ok: false, error: { code, message, details } }
}

function failureFrom(error) {
  if (error instanceof TeamError) {
    return failure(`superteam/${error.code.toLowerCase().replace(/_/g, '-')}`, error.message)
  }
  return failure('superteam/internal', error instanceof Error ? error.message : String(error))
}

function payloadObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function applyTitle(ctx, agent, title) {
  const titleService = ctx.get('sessionTitle')
  if (!titleService || typeof titleService.rename !== 'function') {
    return { applied: false, error: 'session title service is unavailable' }
  }
  try {
    titleService.rename(agent.session, title)
    return { applied: true }
  } catch (error) {
    return { applied: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function workspaceRegistryOf(ctx) {
  const registry = ctx.get('workspaceRegistry')
  if (!registry || typeof registry.list !== 'function' || typeof registry.get !== 'function'
    || !registry.environments || typeof registry.environments.mainDirectory !== 'function') {
    throw new TeamError('WORKSPACES_UNAVAILABLE', 'DSH workspace registry is unavailable; the global Superteam page cannot list project workspaces in this deployment')
  }
  return registry
}

function workspaceRoot(registry, workspace) {
  const root = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
  if (typeof root !== 'string' || !root.trim()) {
    throw new TeamError('WORKSPACE_ROOT_UNAVAILABLE', `workspace ${String(workspace.id)} has no local main directory`)
  }
  return root
}

function teamConfigExists(root) {
  return existsSync(path.join(root, TEAM_DIR, 'config.json'))
}

function pmIsLive(ctx, pmSessionId) {
  if (!pmSessionId) return false
  try {
    return Boolean(ctx.agents.get(pmSessionId))
  } catch {
    return false
  }
}

function workspaceCard(ctx, base, live, workspace) {
  const summary = base.summary ?? {}
  const taskTotal = (base.tasks ?? []).length
  const latestTaskAt = (base.tasks ?? []).reduce((latest, task) => {
    const value = String(task.updated_at ?? '')
    return value > latest ? value : latest
  }, '')
  const pmSessionId = base.initialized ? base.office?.pm_session_id ?? null : null
  return {
    workspace_id: workspace.id,
    workspace_title: workspace.title || path.basename(base.workspace),
    workspace: base.workspace,
    project: base.project,
    office: {
      title: base.office?.title ?? null,
      pm_session_id: pmSessionId,
      office_bound: Boolean(base.office?.office_bound),
      last_seen_at: base.office?.last_seen_at ?? null,
      tick: base.office?.tick ?? null,
    },
    pm_live: pmSessionId ? pmIsLive(ctx, pmSessionId) : false,
    roles_count: (base.roles ?? []).length,
    summary: { ...summary, total: taskTotal },
    tick_live: live.tick_live ?? null,
    tick_error: live.tick_error ?? null,
    updated_at: latestTaskAt || base.office?.last_seen_at || null,
  }
}

async function teamReadValue(ctx, store, workspace) {
  const base = await store.panelSnapshot({})
  const live = await liveTick(ctx, base)
  const pmSessionId = base.initialized ? base.office?.pm_session_id ?? null : null
  return {
    ...base,
    ...live,
    summary: { ...(base.summary ?? {}), total: (base.tasks ?? []).length },
    workspace_id: workspace.id,
    workspace_title: workspace.title || path.basename(base.workspace),
    session_id: null,
    session_preset: null,
    pm_live: pmSessionId ? pmIsLive(ctx, pmSessionId) : false,
    can_write: false,
    can_bind: false,
    can_adopt: false,
    schedule_available: Boolean(ctx.get('schedule')),
  }
}

async function listTeamCards(ctx) {
  const registry = workspaceRegistryOf(ctx)
  const workspaces = registry.list()
  if (!Array.isArray(workspaces)) {
    throw new TeamError('WORKSPACES_UNAVAILABLE', 'DSH workspace registry did not return a workspace list')
  }
  const teams = []
  const errors = []
  const seenRoots = new Set()
  for (const workspace of workspaces) {
    let root
    try {
      root = workspaceRoot(registry, workspace)
    } catch (error) {
      errors.push({
        workspace_id: workspace?.id ?? null,
        workspace_title: workspace?.title ?? null,
        workspace: null,
        message: error instanceof Error ? error.message : String(error),
      })
      continue
    }
    const resolvedRoot = path.resolve(root)
    const rootKey = process.platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot
    if (seenRoots.has(rootKey)) continue
    seenRoots.add(rootKey)
    if (!teamConfigExists(root)) continue
    try {
      const store = new TeamStore(root)
      const base = await store.panelSnapshot({})
      if (!base.initialized) continue
      const live = await liveTick(ctx, base)
      teams.push(workspaceCard(ctx, base, live, workspace))
    } catch (error) {
      errors.push({
        workspace_id: workspace?.id ?? null,
        workspace_title: workspace?.title ?? null,
        workspace: root,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { teams, errors }
}

function resolveGlobalWorkspace(ctx, workspaceId) {
  const registry = workspaceRegistryOf(ctx)
  if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
    throw new TeamError('INVALID_ARGS', 'workspace_id is required')
  }
  const normalizedId = workspaceId.trim()
  const workspace = registry.get(normalizedId)
  if (!workspace) {
    throw new TeamError('WORKSPACE_NOT_FOUND', 'this workspace is not registered in the current DSH profile')
  }
  const root = workspaceRoot(registry, workspace)
  return { workspace, store: new TeamStore(root) }
}

async function workspaceIdForSession(ctx, sessionId, root) {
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

function roleChatContextMessage(binding) {
  const text = [
    '【岗位直聊绑定】',
    `你是「${binding.project_name}」项目的「${binding.role_codename || binding.role_name}」岗位（role id: ${binding.role}，职能：${binding.role_name}），在本会话中直接面向用户，不再等待 PM 的 work packet。`,
    '回答前先调用 superteam_role_chat(action="read") 读取你的岗位职责、长期记忆、近期工作记录、验收证据和未读留言。只依据真实记录回答；不知道或不记得就直说，不要编造自己做过的事，也不要声称看过未写入记录的内容。',
    '你只代表本岗位，不代表 PM；不要读取或声称知道 PM 私有记忆或其他岗位的私有记忆。',
    '直聊只在该岗位空闲时可用。若 read 显示 status=working 或 activity.current_tasks 非空，说明这个岗位正在执行任务：本次对话不能假装实时指挥那个 worker，也不要声称已经打断、接管或取消了它。请明确告诉用户当前正在工作，只能留言，或由用户在界面选择“强制拉他开会”；不要自己假装开会成功。',
    'read 返回的 pending_messages 是用户在你工作期间留下的留言，读取后已标记为已读。先逐条、坦诚地回应和复盘；不要声称这些留言是实时送达的。',
    '直聊模式不领活：用户找你聊天时不要调用 superteam_role_work(action="claim")。只有收到【岗位自主唤醒】的后台消息时，才可按该消息领取并完成本岗位步骤。直聊本身不能领取、完成、交付或修改任务，也不能修改岗位、值班或指挥台。',
    '只有用户明确要求把某条教训记进你的长期记忆时，才调用 superteam_role_chat(action="remember", content=...)。不要自动写记忆。',
  ].join('\n')
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

async function listTemplatesValue(library) {
  let templates = cloneBuiltinTemplates()
  let customError = null
  try {
    templates = [...templates, ...await library.listCustom()]
  } catch (error) {
    customError = error instanceof Error ? error.message : String(error)
  }
  return { templates, custom_error: customError }
}

async function previewTemplateValue(ctx, library, store, sessionId, templateId) {
  const template = await library.get(templateId)
  const resolved = await resolveTemplateModelPreferences(ctx, template)
  const snapshot = await store.panelSnapshot({ sessionId })
  const currentRoles = {}
  for (const role of snapshot.roles ?? []) {
    currentRoles[role.role] = {
      name: role.name,
      assignable: role.assignable,
      charter: role.charter,
      model: role.model ?? null,
    }
  }
  const plan = buildTeamTemplateApplyPlan({
    template: resolved.template,
    currentRoles,
    currentDefaultSteps: snapshot.default_steps ?? [],
    tasks: snapshot.tasks ?? [],
  })
  const added = new Set(plan.roles_added)
  const modelFallbacks = plan.mode === 'replace'
    ? resolved.fallbacks
    : resolved.fallbacks.filter((fallback) => added.has(fallback.role))
  const { next_roles: _nextRoles, next_default_steps: _nextDefaultSteps, ...preview } = plan
  return {
    template_id: template.id,
    template_name: template.name,
    template_builtin: template.builtin,
    initialized: Boolean(snapshot.initialized),
    ...preview,
    model_fallbacks: modelFallbacks,
  }
}

async function liveTick(ctx, snapshot) {
  if (!snapshot.initialized || !snapshot.office?.tick?.scheduleId) {
    return { tick_live: null }
  }
  const schedule = ctx.get('schedule')
  if (!schedule || typeof schedule.view !== 'function') {
    return { tick_live: null, tick_error: 'DSH schedule service is unavailable' }
  }
  try {
    const task = await schedule.view({ id: snapshot.office.tick.scheduleId })
    if (task && typeof task.kind === 'string' && typeof task.id === 'string') {
      return {
        tick_live: {
          id: task.id,
          title: task.title,
          status: task.status ?? 'active',
          every_seconds: task.everySeconds ?? null,
          next_occurrence: task.scheduledAt ?? null,
          target: task.target ?? null,
          updated_at: task.updatedAt ?? null,
        },
      }
    }
    return { tick_live: null }
  } catch (error) {
    return { tick_live: null, tick_error: error instanceof Error ? error.message : String(error) }
  }
}

async function panelValue(ctx, store, sessionId, preset) {
  const base = await store.panelSnapshot({ sessionId })
  const live = await liveTick(ctx, base)
  const panel = { ...base, ...live, session_preset: preset }
  const pmId = panel.initialized ? panel.office.pm_session_id : null
  const isPrimary = panel.initialized ? panel.office.is_primary_pm : false
  const isSuperteam = preset === 'superteam'
  const hasPrimary = Boolean(pmId)
  return {
    ...panel,
    can_write: isSuperteam && (!panel.initialized || !hasPrimary || isPrimary),
    can_bind: isSuperteam && (!panel.initialized || !hasPrimary),
    can_adopt: isSuperteam && panel.initialized && hasPrimary && !isPrimary,
    schedule_available: Boolean(ctx.get('schedule')),
  }
}

async function resolveContext(ctx, sessionId, signal) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new TeamError('INVALID_ARGS', 'sessionId is required')
  }
  const normalizedSessionId = sessionId.trim()
  const agent = ctx.agents.get(normalizedSessionId)
  if (!agent) {
    throw new TeamError('SESSION_NOT_LIVE', 'this session is not live; open the session before using the Superteam panel')
  }
  const root = await ctx.workingDirectory.ensure(agent, signal)
  const store = new TeamStore(root)
  const preset = ctx.get('agentPresets')?.presetForSession(agent.session) ?? null
  return { agent, store, sessionId: normalizedSessionId, preset }
}

async function requireWritable(ctx, store, sessionId, preset) {
  if (preset !== 'superteam') {
    throw new TeamError('WRONG_PRESET', 'the Superteam panel can only change this project from a session using the 「超级团队」 (superteam) preset')
  }
  const snapshot = await store.panelSnapshot({ sessionId })
  if (snapshot.initialized && snapshot.office.pm_session_id && snapshot.office.pm_session_id !== sessionId) {
    throw new TeamError(
      'NOT_PRIMARY_PM',
      `this project already has a long-term PM session: ${snapshot.office.pm_session_id} (${snapshot.office.title}). Open that session, or use "接管为项目指挥台" in the panel after confirming the move.`,
    )
  }
  return snapshot
}

const ROLE_WAKE_SCAN_MS = 15000

function roleWakeMessage(projectName, role) {
  const text = [
    '【岗位自主唤醒】',
    `你是「${projectName}」项目的「${role.codename || role.name}」岗位（role id: ${role.role}，职能：${role.name}）。这是一次后台自主工作唤醒，不是用户直聊。`,
    '1. 先调用 superteam_role_chat(action="read", include_messages=false) 读取自己的职责、记忆和近期工作记录；不要读取 PM 或其他岗位的私有内容。工作期间的留言不会现在给你，留到收工后的直聊再读取并回应。',
    '2. 调用 superteam_role_work(action="claim")。如果返回 NO_ROLE_WORK，说明现在没有轮到你执行的可执行步骤：不要创建任务、不要向用户发消息、不要唤醒其他岗位，本轮直接安静结束。',
    '3. 如果 claim 成功，按返回的工作包完成当前这一步；完成后调用 superteam_role_work(action="complete", task_id=..., token=..., outcome="done"|"changes"|"retry"|"blocked", summary=..., evidence=..., risks=..., memory_note=...)。summary/evidence 必须真实；不要伪造测试结果。一次唤醒只做一个步骤。',
    '4. 你不能创建任务、改步骤/优先级/岗位/值班，也不能替 PM 交付。遇到真实阻塞或需要用户决定时用 outcome="blocked" 写清楚；如果工作包缺关键信息，也报 blocked。',
    '5. 工作期间不要接受或发起直聊；完成并提交后本轮即结束。',
  ].join('\n')
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

function workerBudgetMessage(alert) {
  const text = [
    '【预算收束】',
    alert.soft_minutes ? `本步骤已运行约 ${alert.elapsed_minutes} 分钟，超过软时间预算 ${alert.soft_minutes} 分钟。` : '',
    alert.max_steps ? `模型 step 已达到 ${alert.model_steps ?? '未知'}/${alert.max_steps}；` : '',
    alert.max_output_chars ? `最终报告目标不超过 ${alert.max_output_chars} 字符。` : '',
    '请停止新的扩展扫描和探索，用当前已经取得的真实证据收束并尽快给出结果；如果验收仍有关键缺口，明确用 blocked/retry 写出缺什么，不要继续无限展开。',
  ].filter(Boolean).join('\n')
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

export async function collectSessionMetrics(agent) {
  const session = agent?.session
  if (!session || typeof session.readEvents !== 'function') return null
  let events
  try {
    events = await session.readEvents()
  } catch {
    return null
  }
  if (!Array.isArray(events)) return null
  let modelSteps = 0
  let toolCalls = 0
  let inputTokens = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let hasUsage = false
  for (const event of events) {
    if (!event || event.type !== 'assistant/message') continue
    modelSteps += 1
    const data = event.data ?? {}
    const usage = data.usage
    if (usage && typeof usage === 'object') {
      hasUsage = true
      inputTokens += Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0
      outputTokens += Number.isFinite(usage.outputTokens) ? usage.outputTokens : 0
      cacheReadTokens += Number.isFinite(usage.cacheReadTokens) ? usage.cacheReadTokens : 0
      cacheWriteTokens += Number.isFinite(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0
    }
    const content = data.message?.content
    if (Array.isArray(content)) {
      toolCalls += content.filter(block => block?.type === 'tool-call').length
    }
  }
  return {
    modelSteps,
    toolCalls,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    hasUsage,
    sessionEvents: events.length,
    collectedAt: new Date().toISOString(),
  }
}

export async function runRoleWakeScan(ctx, wakeState = new Map(), now = Date.now()) {
  const registry = ctx.get('workspaceRegistry')
  if (!registry || typeof registry.list !== 'function' || typeof registry.environments?.mainDirectory !== 'function') {
    return { woke: [] }
  }
  const workspaces = registry.list()
  if (!Array.isArray(workspaces)) return { woke: [] }
  const woke = []
  const expiredLeases = []
  const budgetSteers = []
  let metricsUpdated = 0
  const seenRoots = new Set()
  for (const workspace of workspaces) {
    let root
    try {
      root = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
    } catch {
      continue
    }
    if (typeof root !== 'string' || !root.trim() || !teamConfigExists(root)) continue
    const rootKey = process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root)
    if (seenRoots.has(rootKey)) continue
    seenRoots.add(rootKey)
    try {
      const store = new TeamStore(root)
      const scan = await store.roleWakeScan()
      if (!scan.initialized) continue
      const effectiveMax = scan.parallel?.effective_max ?? 1
      const running = scan.parallel?.running_count ?? 0
      let slots = Math.max(0, effectiveMax - running)
      const priorityRank = { high: 0, normal: 1, low: 2 }
      const orderedRoles = [...scan.roles].sort((a, b) => {
        if (Boolean(a.actionable) !== Boolean(b.actionable)) return a.actionable ? -1 : 1
        const byPriority = (priorityRank[a.candidate_priority] ?? 1) - (priorityRank[b.candidate_priority] ?? 1)
        if (byPriority !== 0) return byPriority
        return String(a.candidate_created_at ?? '').localeCompare(String(b.candidate_created_at ?? ''))
      })
      for (const role of orderedRoles) {
        const key = `${rootKey}::${role.role}`
        const previous = wakeState.get(key) ?? { actionable: false, lastWakeAt: 0 }
        const agent = role.chat_session_id ? ctx.agents.get(role.chat_session_id) : undefined
        const canWake = role.actionable && Boolean(agent) && agent.status === 'idle' && typeof agent.followup === 'function'
        const intervalMs = role.every_minutes * 60_000
        const due = !previous.actionable || now - previous.lastWakeAt >= intervalMs
        if (canWake && due && slots > 0) {
          agent.followup(roleWakeMessage(scan.project_name, role))
          slots -= 1
          previous.lastWakeAt = now
          previous.actionable = true
          previous.chatSessionId = role.chat_session_id
          woke.push({ role: role.role, taskId: role.next_task_id, sessionId: role.chat_session_id })
        } else if (role.actionable && canWake && due) {
          // Another role already took the available parallel slot in this scan; retry next scan.
          previous.actionable = false
        } else if (role.actionable && agent && agent.status !== 'idle') {
          // The seat is busy (for example the user is talking to it); allow an event wake as soon as it is idle.
          previous.actionable = false
        } else if (!role.actionable) {
          previous.actionable = false
        } else {
          previous.actionable = true
        }
        wakeState.set(key, previous)
      }
      const leaseResult = await store.expireActiveLeases({ now })
      for (const expired of leaseResult.expired) {
        const targetId = expired.claimant === 'role-seat' ? expired.seat_session_id : expired.worker_session_id
        const target = targetId ? ctx.agents.get(targetId) : undefined
        if (target && typeof target.cancel === 'function') {
          target.cancel({ kind: 'user' })
          if (expired.claimant === 'role-seat' && expired.worktree_path && typeof ctx.workingDirectory?.set === 'function') {
            try {
              await ctx.workingDirectory.set(target, store.root, new AbortController().signal)
            } catch {
              // The lease is still reclaimed; a stale seat cwd can be reset by the next direct chat.
            }
          }
        }
        expiredLeases.push(expired)
      }
      const metricTargets = await store.activeWorkerMetricTargets()
      for (const target of metricTargets) {
        const targetId = target.worker_session_id ?? target.seat_session_id
        const target = targetId ? ctx.agents.get(targetId) : undefined
        const metrics = await collectSessionMetrics(target)
        if (metrics) {
          const saved = await store.recordWorkerMetrics({ task_id: target.task_id, metrics })
          if (saved.updated) metricsUpdated += 1
        }
      }
      const budgetResult = await store.dueBudgetSteers({ now })
      for (const alert of budgetResult.alerts) {
        const targetId = alert.claimant === 'role-seat' ? alert.seat_session_id : alert.worker_session_id
        const target = targetId ? ctx.agents.get(targetId) : undefined
        if (target && typeof target.steer === 'function') {
          target.steer(workerBudgetMessage(alert))
          budgetSteers.push(alert)
        }
      }
    } catch {
      // One broken project must not stop waking the others; the failure remains observable through the normal panel.
    }
  }
  return { woke, expiredLeases, budgetSteers, metricsUpdated }
}

async function waitBrieflyForIdle(agent, timeoutMs = 1500) {
  if (!agent || typeof agent.whenIdle !== 'function') return false
  let timedOut = false
  const timeout = new Promise((resolve) => {
    const timer = setTimeout(() => { timedOut = true; resolve(false) }, timeoutMs)
    timer.unref?.()
  })
  try {
    await Promise.race([agent.whenIdle().then(() => true, () => false), timeout])
    return !timedOut
  } catch {
    return false
  }
}

async function cancelInterruptedRoleWork(ctx, active) {
  if (!active) return { cancelled: false, method: 'none' }
  if (active.claimant === 'role-seat' && active.seat_session_id) {
    const seat = ctx.agents.get(active.seat_session_id)
    if (seat && typeof seat.cancel === 'function') {
      seat.cancel({ kind: 'user' })
      const idle = await waitBrieflyForIdle(seat)
      return { cancelled: true, method: 'seat-cancel', idle }
    }
    return { cancelled: false, method: 'seat-cancel-unavailable' }
  }
  const childSessionId = active.worker_session_id
  if (!childSessionId) return { cancelled: false, method: 'no-worker-session' }
  const subagents = ctx.get('subagents')
  if (subagents && typeof subagents.interruptByUser === 'function') {
    await subagents.interruptByUser(childSessionId)
    const child = ctx.agents.get(childSessionId)
    const idle = await waitBrieflyForIdle(child)
    return { cancelled: true, method: 'subagent-interrupt', idle }
  }
  if (subagents && typeof subagents.interrupt === 'function') {
    subagents.interrupt(childSessionId, { kind: 'user' })
    const child = ctx.agents.get(childSessionId)
    const idle = await waitBrieflyForIdle(child)
    return { cancelled: true, method: 'subagent-interrupt', idle }
  }
  return { cancelled: false, method: 'subagent-service-unavailable' }
}

export function apply(ctx, options = {}) {
  const templateLibrary = new TemplateLibrary({ file: options.templateFile })
  const wakeState = new Map()
  let wakeScanRunning = false
  let wakeTimer = null
  if (options.wakeScan !== false) {
    wakeTimer = setInterval(() => {
      if (wakeScanRunning) return
      wakeScanRunning = true
      void runRoleWakeScan(ctx, wakeState)
        .catch(() => {})
        .finally(() => { wakeScanRunning = false })
    }, options.wakeScanMs ?? ROLE_WAKE_SCAN_MS)
    wakeTimer.unref?.()
    ctx.effect(() => () => {
      if (wakeTimer) clearInterval(wakeTimer)
      wakeTimer = null
    })
  }
  ctx.effect(() => ctx.connection.rpc.handle('/superteam', async (endpoint, rawPayload, signal) => {
    const payload = payloadObject(rawPayload)
    try {
      if (endpoint === 'getPanel') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        return success(await panelValue(ctx, store, sessionId, preset))
      }

      if (endpoint === 'getRoleDetail') {
        const { store } = await resolveContext(ctx, payload.sessionId, signal)
        const args = {}
        for (const field of ['role', 'records_offset', 'records_limit', 'memory_offset', 'memory_limit']) {
          if (payload[field] !== undefined) args[field] = payload[field]
        }
        return success(await store.roleDetail(args))
      }

      if (endpoint === 'listTeams') {
        return success(await listTeamCards(ctx))
      }

      if (endpoint === 'getTeam') {
        const { store, workspace } = resolveGlobalWorkspace(ctx, payload.workspace_id)
        return success(await teamReadValue(ctx, store, workspace))
      }

      if (endpoint === 'getTeamRoleDetail') {
        const { store } = resolveGlobalWorkspace(ctx, payload.workspace_id)
        const args = {}
        for (const field of ['role', 'records_offset', 'records_limit', 'memory_offset', 'memory_limit']) {
          if (payload[field] !== undefined) args[field] = payload[field]
        }
        return success(await store.roleDetail(args))
      }

      if (endpoint === 'getRoleChat') {
        let store
        let workspaceId
        if (payload.workspace_id !== undefined) {
          const resolved = resolveGlobalWorkspace(ctx, payload.workspace_id)
          store = resolved.store
          workspaceId = resolved.workspace.id
        } else {
          const resolved = await resolveContext(ctx, payload.sessionId, signal)
          store = resolved.store
          workspaceId = await workspaceIdForSession(ctx, resolved.sessionId, store.root)
        }
        const value = await store.getRoleChat({ role: payload.role })
        return success({ ...value, workspace_id: workspaceId ?? null })
      }

      if (endpoint === 'leaveRoleMessage') {
        let store
        let workspaceId
        if (payload.workspace_id !== undefined) {
          const resolved = resolveGlobalWorkspace(ctx, payload.workspace_id)
          store = resolved.store
          workspaceId = resolved.workspace.id
        } else {
          const resolved = await resolveContext(ctx, payload.sessionId, signal)
          store = resolved.store
          workspaceId = await workspaceIdForSession(ctx, resolved.sessionId, store.root)
        }
        const value = await store.addRoleChatMessage({ role: payload.role, content: payload.content })
        return success({ ...value, workspace_id: workspaceId ?? null })
      }

      if (endpoint === 'forceRoleMeeting') {
        if (payload.confirm !== true) {
          return failure('superteam/confirmation-required', '强制拉会会中断当前工作，需要你明确确认。')
        }
        let store
        let workspaceId
        if (payload.workspace_id !== undefined) {
          const resolved = resolveGlobalWorkspace(ctx, payload.workspace_id)
          store = resolved.store
          workspaceId = resolved.workspace.id
        } else {
          const resolved = await resolveContext(ctx, payload.sessionId, signal)
          store = resolved.store
          workspaceId = await workspaceIdForSession(ctx, resolved.sessionId, store.root)
        }
        const interrupted = await store.interruptRoleWork({
          role: payload.role,
          reason: typeof payload.reason === 'string' && payload.reason.trim()
            ? payload.reason.trim()
            : '用户从界面强制拉会',
        })
        const cancellation = await cancelInterruptedRoleWork(ctx, interrupted.active)
        if (interrupted.active?.claimant === 'role-seat' && interrupted.active.worktree_path) {
          const seat = ctx.agents.get(interrupted.active.seat_session_id)
          if (seat && typeof ctx.workingDirectory?.set === 'function') {
            try {
              await ctx.workingDirectory.set(seat, store.root, signal)
            } catch {
              // The seat can still open the direct chat; its cwd may need one manual reset.
            }
          }
        }
        return success({ ...interrupted, cancellation, workspace_id: workspaceId ?? null })
      }

      if (endpoint === 'bindRoleChat') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        if (preset !== 'superteam-worker') {
          return failure('superteam/wrong-preset', 'a role direct chat must be bound to a session using the 超级团队执行角色 (superteam-worker) preset')
        }
        if (typeof agent.inject !== 'function') {
          throw new TeamError('ROLE_CHAT_INJECTION_UNAVAILABLE', 'this DSH agent cannot receive injected role-chat context')
        }
        const binding = await store.bindRoleChat({
          role: payload.role,
          sessionId,
          replace: payload.replace === true,
        })
        const title = applyTitle(ctx, agent, binding.chat.title)
        agent.inject(roleChatContextMessage(binding.chat))
        return success({
          chat: binding.chat,
          created: binding.created,
          replaced: binding.replaced,
          title,
        })
      }

      if (endpoint === 'listTemplates') {
        return success(await listTemplatesValue(templateLibrary))
      }

      if (endpoint === 'previewTemplate') {
        const { store, sessionId } = await resolveContext(ctx, payload.sessionId, signal)
        return success(await previewTemplateValue(ctx, templateLibrary, store, sessionId, payload.template_id))
      }

      if (endpoint === 'applyTemplate') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const template = await templateLibrary.get(payload.template_id)
        const resolved = await resolveTemplateModelPreferences(ctx, template)
        const applied = await store.applyTeamTemplate({ sessionId, template: resolved.template })
        const title = applyTitle(ctx, agent, applied.title)
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, applied, title })
      }

      if (endpoint === 'saveTemplate') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        if (payload.from_project === true) {
          if (payload.template_id !== undefined) {
            return failure('superteam/invalid-args', 'template_id cannot be supplied when saving the current project as a template')
          }
          const snapshot = await store.panelSnapshot({ sessionId })
          if (!snapshot.initialized) {
            return failure('superteam/not-initialized', 'this workspace has no team ledger yet; initialize the team before saving it as a template')
          }
          const source = templateRolesFromSnapshot(snapshot)
          const template = await templateLibrary.create({
            name: payload.name,
            description: payload.description,
            roles: source.roles,
            default_steps: source.default_steps,
          })
          return success({ template })
        }
        const input = {
          name: payload.name,
          description: payload.description,
          roles: payload.roles,
          default_steps: payload.default_steps,
        }
        const template = payload.template_id !== undefined
          ? await templateLibrary.update(payload.template_id, input)
          : await templateLibrary.create(input)
        return success({ template })
      }

      if (endpoint === 'deleteTemplate') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        await templateLibrary.remove(payload.template_id)
        return success({ deleted: true, template_id: payload.template_id })
      }

      if (endpoint === 'deleteRole') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const deleted = await store.configureRole({ sessionId, action: 'delete', role: payload.role })
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, deleted })
      }

      if (endpoint === 'bind') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        if (preset !== 'superteam') {
          return failure('superteam/wrong-preset', '请在新建会话时选择「超级团队」预设，再把这个会话设为项目 PM 指挥台。')
        }
        const snapshot = await store.panelSnapshot({ sessionId })
        if (snapshot.initialized && snapshot.office.pm_session_id && snapshot.office.pm_session_id !== sessionId) {
          return failure('superteam/not-primary', `本项目已有长期 PM 会话 ${snapshot.office.pm_session_id}（${snapshot.office.title}）。请回到原会话，或在面板里确认“接管为项目指挥台”。`)
        }
        const status = await store.status({ sessionId })
        const title = applyTitle(ctx, agent, status.office.title)
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, title })
      }

      if (endpoint === 'saveRole') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const args = { sessionId, action: 'set' }
        for (const field of ['role', 'name', 'charter', 'assignable', 'model', 'clear_model', 'codename']) {
          if (payload[field] !== undefined) args[field] = payload[field]
        }
        if (payload.wake_enabled !== undefined) args.wake_enabled = payload.wake_enabled
        if (payload.wake_every_minutes !== undefined) args.wake_every_minutes = payload.wake_every_minutes
        const saved = await store.configureRole(args)
        if (saved.chat_title_updated) {
          const chat = await store.getRoleChat({ role: saved.role })
          const chatAgent = chat.chat?.session_id ? ctx.agents.get(chat.chat.session_id) : undefined
          if (chatAgent) applyTitle(ctx, chatAgent, chat.chat.title)
        }
        const snapshot = await store.panelSnapshot({ sessionId })
        const title = snapshot.initialized && snapshot.office.is_primary_pm ? applyTitle(ctx, agent, snapshot.office.title) : { applied: false }
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, saved, title })
      }

      if (endpoint === 'setTick') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const schedule = ctx.get('schedule')
        if (!schedule) {
          return failure('superteam/schedule-unavailable', 'DSH schedule service is unavailable; the long-term watch cannot be changed from this deployment.')
        }
        const result = await manageTick({
          schedule,
          store,
          args: {
            action: payload.action,
            ...(payload.every_minutes === undefined ? {} : { every_minutes: payload.every_minutes }),
          },
          sessionId,
          actorSessionId: sessionId,
          signal,
        })
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, tick_result: result })
      }

      if (endpoint === 'adopt') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        if (preset !== 'superteam') {
          return failure('superteam/wrong-preset', '只有使用「超级团队」预设的新会话才能接管为项目 PM 指挥台。')
        }
        if (payload.confirm !== true) {
          return failure('superteam/confirmation-required', '接管项目指挥台需要你明确确认。')
        }
        const adopted = await store.adoptSession({ sessionId, confirm: true })
        const title = applyTitle(ctx, agent, adopted.title)
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, adopted, title })
      }

      return failure('superteam/unknown-endpoint', `unknown Superteam panel endpoint: ${String(endpoint)}`)
    } catch (error) {
      return failureFrom(error)
    }
  }))
}
