import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply as applyHost } from '../index.js'
import { TeamStore } from './versioned-store.mjs'
import { cloneBuiltinTemplates } from '../src/team-templates.mjs'
import { readTaskHistory, snapshotLedger } from './storage-helpers.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeHost(t, { preset = 'superteam', presetForSession = null, schedule = null, liveSessions = null, withWorkspaceRegistry = true, subagents = null, sessionQuery = null, sessionProjections = null, defaultModel = null, agentStatus = 'idle', wakeScan = false, wakeScanMs = null } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-test-'))
  const templateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-templates-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  t.after(() => fs.rm(templateDirectory, { recursive: true, force: true }))
  initGitRepo(root)
  const templateFile = path.join(templateDirectory, 'templates.json')

  const renamed = []
  const injected = []
  const cancelled = []
  const selectedModels = []
  const followups = []
  const archived = []
  const archivedSessionIds = []
  const createdSessions = []
  const agentHooks = { onFollowup: null, idlePromises: new Map() }
  let liveIds = liveSessions ? new Set(liveSessions) : null
  const workspaceEntries = []
  const workspaceRegistry = {
    archivedSessionIds,
    list: () => workspaceEntries.map((entry) => entry.workspace),
    get: (id) => workspaceEntries.find((entry) => entry.workspace.id === id)?.workspace,
    resolveBySession: (sessionId) => workspaceEntries.find((entry) => entry.workspace.sessionIds?.includes(sessionId))?.workspace,
    archiveSession: async (sessionId) => {
      archived.push(sessionId)
      if (!archivedSessionIds.includes(sessionId)) archivedSessionIds.push(sessionId)
    },
    environments: {
      mainDirectory: (environmentId) => {
        const entry = workspaceEntries.find((candidate) => candidate.workspace.defaultEnvironmentId === environmentId)
        if (!entry) throw new Error(`unknown environment: ${environmentId}`)
        return entry.root
      },
    },
  }
  const sessionController = {
    create: async (request) => {
      const sessionId = `session-new-${createdSessions.length + 1}`
      createdSessions.push({ request, sessionId })
      const entry = workspaceEntries.find((candidate) => candidate.workspace.id === request.workspaceId)
      entry?.workspace.sessionIds.push(sessionId)
      if (liveIds) liveIds.add(sessionId)
      return { sessionId, agentPreset: request.agentPreset }
    },
  }
  const services = {
    schedule,
    subagents,
    sessionQuery,
    sessionProjections,
    sessionController,
    agentDefaultModel: defaultModel ? { currentSelection: () => defaultModel } : undefined,
    agentPresets: { presetForSession: presetForSession ?? (() => preset) },
    sessionTitle: { rename: (session, title) => renamed.push({ session, title }) },
    workspaceRegistry: withWorkspaceRegistry ? workspaceRegistry : undefined,
  }
  let rpcHandler
  const effectDisposers = []
  const ctx = {
    connection: {
      rpc: {
        handle: (route, handler) => {
          assert.equal(route, '/superteam')
          rpcHandler = handler
          return () => { rpcHandler = undefined }
        },
      },
    },
    agents: {
      get: (sessionId) => (liveIds && !liveIds.has(sessionId)) ? undefined : ({
        session: { id: sessionId },
        status: agentStatus,
        cancel: (cause) => cancelled.push({ sessionId, cause }),
        model: {
          select: (selection) => {
            selectedModels.push({ sessionId, selection })
          },
        },
        followup: (message) => {
          followups.push({ sessionId, message })
          const pending = agentHooks.onFollowup?.(sessionId, message)
          if (pending && typeof pending.then === 'function') agentHooks.idlePromises.set(sessionId, pending)
        },
        whenIdle: async () => {
          const pending = agentHooks.idlePromises.get(sessionId)
          if (pending) await pending
        },
        inject: (message) => injected.push({ sessionId, message }),
      }),
    },
    workingDirectory: { ensure: async () => root },
    effect: (effect) => {
      const dispose = effect()
      if (typeof dispose === 'function') effectDisposers.push(dispose)
      return dispose
    },
    get: (name) => services[name],
  }
  applyHost(ctx, { templateFile, wakeScan, ...(Number.isFinite(wakeScanMs) ? { wakeScanMs } : {}) })
  t.after(() => {
    for (const dispose of effectDisposers.reverse()) {
      try { dispose() } catch { /* test context is already shutting down */ }
    }
  })

  return {
    root,
    templateFile,
    renamed,
    injected,
    cancelled,
    selectedModels,
    followups,
    archived,
    createdSessions,
    store: new TeamStore(root),
    call: (endpoint, payload = {}) => rpcHandler(endpoint, payload),
    setOnFollowup(handler) {
      agentHooks.onFollowup = handler
    },
    addWorkspace(id, workspaceRoot = root, title = path.basename(workspaceRoot)) {
      const workspace = {
        id,
        title,
        defaultEnvironmentId: `env-${id}`,
        sessionIds: [],
      }
      workspaceEntries.push({ workspace, root: workspaceRoot })
      return workspace
    },
    setLiveSessions(ids) {
      liveIds = ids ? new Set(ids) : null
    },
    markArchived(sessionId) {
      if (!archivedSessionIds.includes(sessionId)) archivedSessionIds.push(sessionId)
    },
  }
}

function makeMeetingSubagents({ limit = 8, running = 0 } = {}) {
  const activations = []
  const disposed = []
  const service = {
    capacityOf: () => ({ running, limit }),
    startActivation: async (spec) => {
      activations.push(spec)
      const index = activations.length
      return {
        childId: `meeting-child-${index}`,
        name: spec.name,
        result: Promise.resolve({
          stopReason: 'completed',
          output: [{ type: 'text', text: `${spec.name} 的会议发言` }],
        }),
        dispose: async () => { disposed.push(spec.name) },
      }
    },
  }
  return { activations, disposed, service }
}

async function setTesterModel(host) {
  const saved = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    charter: '独立验证。',
    model: { provider: 'doubao-local', model: 'kimi-k3.2-flash', reasoning_effort: 'high' },
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  return saved
}

test('Host getPanel is read-only for an uninitialized workspace', async (t) => {
  const host = await makeHost(t)

  const result = await host.call('getPanel', { sessionId: 'session-pm-a' })

  assert.equal(result.ok, true)
  assert.equal(result.value.initialized, false)
  assert.equal(result.value.can_bind, true)
  await assert.rejects(() => fs.access(path.join(host.root, '.super-team')))
})

test('Host bind and saveRole update the panel and project title', async (t) => {
  const host = await makeHost(t)

  const bound = await host.call('bind', { sessionId: 'session-pm-a' })
  assert.equal(bound.ok, true)
  assert.equal(bound.value.panel.office.is_primary_pm, true)
  assert.equal(bound.value.title.applied, true)
  assert.equal(host.renamed.length, 1)

  const saved = await host.call('saveRole', {
    sessionId: 'session-pm-a',
    role: 'planner',
    name: '主策划',
    assignable: true,
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.value.panel.roles.find((role) => role.role === 'planner').name, '主策划')
  assert.equal('model' in saved.value.panel.roles.find((role) => role.role === 'planner'), false)
  const savedEmployee = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0002',
    name: '主策划',
    charter: '制定方案并明确风险。',
    model: { provider: 'commandcode', model: 'moonshotai/Kimi-K3.2-Flash' },
  })
  assert.equal(savedEmployee.ok, true)
  assert.equal(savedEmployee.value.panel.employees.find((employee) => employee.uid === 'E0002').model.model, 'moonshotai/Kimi-K3.2-Flash')
})

test('Host createTeam creates and binds a fresh superteam session from a normal workspace session', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'session-normal' ? 'default' : 'superteam',
  })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-normal')

  const created = await host.call('createTeam', { sessionId: 'session-normal' })
  assert.equal(created.ok, true, JSON.stringify(created.error ?? null))
  assert.equal(created.value.created, true)
  assert.equal(created.value.already_initialized, false)
  assert.equal(created.value.session_id, 'session-new-1')
  assert.equal(created.value.panel.initialized, true)
  assert.equal(created.value.panel.office.pm_session_id, 'session-new-1')
  assert.equal(created.value.panel.office.is_primary_pm, true)
  assert.equal(created.value.panel.can_write, true)
  assert.deepEqual(host.createdSessions[0].request, { workspaceId: 'ws-a', agentPreset: 'superteam' })
  assert.match(host.renamed.at(-1).title, /^PM · /)

  const again = await host.call('createTeam', { sessionId: 'session-normal' })
  assert.equal(again.ok, true)
  assert.equal(again.value.created, false)
  assert.equal(again.value.already_initialized, true)
  assert.equal(again.value.session_id, 'session-new-1')
  assert.equal(host.createdSessions.length, 1)
})

test('Host write routes reject secondary sessions and the wrong preset', async (t) => {
  const secondary = await makeHost(t)
  await secondary.store.status({ sessionId: 'session-pm-a' })

  const denied = await secondary.call('saveRole', {
    sessionId: 'session-pm-b',
    role: 'planner',
    name: 'Planner',
    assignable: true,
  })
  assert.equal(denied.ok, false)
  assert.match(denied.error.code, /not-primary/)

  const otherPreset = await makeHost(t, { preset: 'default' })
  const bind = await otherPreset.call('bind', { sessionId: 'session-other' })
  assert.equal(bind.ok, false)
  assert.match(bind.error.code, /wrong-preset/)
})

test('Host adoption requires explicit confirmation', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })

  const result = await host.call('adopt', { sessionId: 'session-pm-b', confirm: false })

  assert.equal(result.ok, false)
  assert.match(result.error.code, /confirmation-required/)
})

test('Host adoption moves the headquarters and updates the new session title', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })

  const result = await host.call('adopt', { sessionId: 'session-pm-b', confirm: true })

  assert.equal(result.ok, true)
  assert.equal(result.value.panel.office.pm_session_id, 'session-pm-b')
  assert.equal(result.value.panel.office.is_primary_pm, true)
  assert.equal(result.value.title.applied, true)
  assert.equal(host.renamed.length, 1)
})

test('Host setTick controls one schedule for the primary PM session', async (t) => {
  let nextId = 0
  const schedules = new Map()
  const schedule = {
    async create(input) {
      const entry = {
        id: `tick-${++nextId}`,
        title: input.title,
        prompt: input.prompt,
        status: 'active',
        kind: 'schedule',
        everySeconds: input.timing.every_seconds,
        target: input.target,
        scheduledAt: '2026-12-29T09:00:00.000Z',
      }
      schedules.set(entry.id, entry)
      return entry
    },
    async edit(input) {
      const entry = schedules.get(input.id)
      if (!entry) return { code: 'schedule_not_found' }
      if (input.action === 'delete') {
        schedules.delete(input.id)
        return { deleted: true }
      }
      Object.assign(entry, input.patch, {
        everySeconds: input.patch.timing?.every_seconds ?? entry.everySeconds,
        status: input.patch.active === false ? 'paused' : 'active',
      })
      return entry
    },
    async view({ id }) {
      return schedules.get(id) ?? null
    },
    async list() {
      return { items: [...schedules.values()] }
    },
  }
  const host = await makeHost(t, { schedule })
  await host.store.status({ sessionId: 'session-pm-a' })

  const enabled = await host.call('setTick', { sessionId: 'session-pm-a', action: 'ensure', every_minutes: 15 })
  assert.equal(enabled.ok, true)
  assert.equal(enabled.value.panel.tick_live.every_seconds, 900)
  assert.equal(schedules.size, 1)

  const paused = await host.call('setTick', { sessionId: 'session-pm-a', action: 'pause' })
  assert.equal(paused.ok, true)
  assert.equal(paused.value.panel.tick_live.status, 'paused')

  const resumed = await host.call('setTick', { sessionId: 'session-pm-a', action: 'ensure', every_minutes: 30 })
  assert.equal(resumed.ok, true)
  assert.equal(resumed.value.panel.tick_live.every_seconds, 1800)
  assert.equal(schedules.size, 1)

  const disabled = await host.call('setTick', { sessionId: 'session-pm-a', action: 'disable' })
  assert.equal(disabled.ok, true)
  assert.equal(disabled.value.panel.office.tick, null)
  assert.equal(schedules.size, 0)
})

test('Host getEmployeeDetail is read-only before initialization and from secondary or other-preset sessions', async (t) => {
  const host = await makeHost(t, { preset: 'default' })
  const empty = await host.call('getEmployeeDetail', { sessionId: 'reader', employee_uid: 'E0002' })
  assert.equal(empty.ok, true)
  assert.equal(empty.value.initialized, false)
  await assert.rejects(() => fs.access(path.join(host.root, '.super-team')))
  await host.store.status({ sessionId: 'session-pm-a' })
  const officeFile = path.join(host.root, '.super-team', 'office.json')
  const before = await fs.readFile(officeFile, 'utf8')
  const detail = await host.call('getEmployeeDetail', { sessionId: 'secondary', employee_uid: 'E0002', records_limit: 1, memory_limit: 20 })
  assert.equal(detail.ok, true)
  assert.ok(detail.value.employee.roles.includes('planner'))
  assert.equal(detail.value.records.limit, 1)
  assert.equal(detail.value.memory.content.length, 20)
  assert.equal(detail.value.memory.has_more, true)
  assert.equal(await fs.readFile(officeFile, 'utf8'), before)
  assert.deepEqual(host.renamed, [])
  const unknown = await host.call('getEmployeeDetail', { sessionId: 'secondary', employee_uid: 'missing' })
  assert.equal(unknown.error.code, 'superteam/unknown-employee')
  const invalid = await host.call('getEmployeeDetail', { sessionId: 'secondary', employee_uid: 'E0002', memory_offset: -1 })
  assert.equal(invalid.error.code, 'superteam/invalid-args')
})

test('Host ticket detail is read-only and only the primary PM can add comments', async (t) => {
  const host = await makeHost(t)
  host.addWorkspace('ws-a', host.root, 'Team A')
  const empty = await host.call('getTicketDetail', { sessionId: 'session-pm-a', task_id: 'T0001' })
  assert.equal(empty.ok, false)
  assert.equal(empty.error.code, 'superteam/not-initialized')
  await assert.rejects(() => fs.access(path.join(host.root, '.super-team')))

  await host.store.status({ sessionId: 'session-pm-a' })
  const created = await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Ticket detail test',
    objective: 'Show ticket details.',
    acceptance: 'Detail loads.',
    steps: ['developer'],
    type: 'bug',
    severity: 'major',
    labels: ['ui'],
  })

  const detail = await host.call('getTicketDetail', { sessionId: 'session-pm-b', task_id: created.task_id })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.ticket.task_id, created.task_id)
  assert.equal(detail.value.ticket.type, 'bug')
  assert.equal(detail.value.ticket.objective, 'Show ticket details.')
  assert.equal(detail.value.ticket.acceptance, 'Detail loads.')
  assert.equal(detail.value.comments_count, 0)
  assert.ok(Array.isArray(detail.value.history))

  const byWorkspace = await host.call('getTicketDetail', { workspace_id: 'ws-a', task_id: created.task_id })
  assert.equal(byWorkspace.ok, true)
  assert.equal(byWorkspace.value.ticket.task_id, created.task_id)
  assert.equal(byWorkspace.value.ticket.severity, 'major')

  const missing = await host.call('getTicketDetail', { sessionId: 'session-pm-b', task_id: 'T9999' })
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'superteam/task-not-found')
  const noTask = await host.call('getTicketDetail', { sessionId: 'session-pm-b' })
  assert.equal(noTask.error.code, 'superteam/invalid-args')

  const denied = await host.call('addTicketComment', {
    sessionId: 'session-pm-b',
    task_id: created.task_id,
    content: 'Secondary note',
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const added = await host.call('addTicketComment', {
    sessionId: 'session-pm-a',
    task_id: created.task_id,
    content: 'PM note',
  })
  assert.equal(added.ok, true)
  assert.equal(added.value.comment.content, 'PM note')

  const after = await host.call('getTicketDetail', { sessionId: 'session-pm-b', task_id: created.task_id })
  assert.equal(after.value.comments_count, 1)
  assert.equal(after.value.comments[0].content, 'PM note')
  assert.equal(after.value.comments[0].author, 'pm')
})

test('Host task view RPCs persist saved views for the primary PM and expose them to global reads', async (t) => {
  const host = await makeHost(t)
  host.addWorkspace('ws-a', host.root, 'Team A')
  await host.store.status({ sessionId: 'session-pm-a' })

  const denied = await host.call('saveTaskView', {
    sessionId: 'session-pm-b',
    name: 'Secondary view',
    layout: 'board',
    filters: { status: 'all', type: 'all', label: 'all', query: '' },
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const saved = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'My board',
    layout: 'board',
    filters: { status: 'needs_human', type: 'bug', label: 'ui', query: 'crash' },
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.value.view.id, 'W0001')
  assert.equal(saved.value.view.layout, 'board')

  const panel = await host.call('getPanel', { sessionId: 'session-pm-a' })
  assert.equal(panel.ok, true)
  assert.equal(panel.value.task_views.length, 1)
  assert.equal(panel.value.task_views[0].name, 'My board')
  const team = await host.call('getTeam', { workspace_id: 'ws-a' })
  assert.equal(team.ok, true)
  assert.equal(team.value.task_views[0].filters.status, 'needs_human')
  assert.equal(team.value.task_views[0].filters.type, 'bug')

  const invalid = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'Bad layout',
    layout: 'grid',
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/invalid-args')

  const deniedDelete = await host.call('deleteTaskView', { sessionId: 'session-pm-b', view_id: 'W0001' })
  assert.equal(deniedDelete.ok, false)
  assert.equal(deniedDelete.error.code, 'superteam/not-primary-pm')

  const deleted = await host.call('deleteTaskView', { sessionId: 'session-pm-a', view_id: 'W0001' })
  assert.equal(deleted.ok, true)
  assert.equal(deleted.value.deleted, 'W0001')
  const after = await host.call('getPanel', { sessionId: 'session-pm-a' })
  assert.deepEqual(after.value.task_views, [])
})

test('Host task view RPCs persist typed custom-field filters and protect field definitions', async (t) => {
  const host = await makeHost(t)
  host.addWorkspace('ws-a', host.root, 'Team A')
  await host.store.status({ sessionId: 'session-pm-a' })

  const field = await host.call('saveTicketField', {
    sessionId: 'session-pm-a',
    key: 'tier',
    label: 'Customer tier',
    type: 'select',
    options: ['Gold', 'Silver'],
  })
  assert.equal(field.ok, true, JSON.stringify(field.error ?? null))

  const denied = await host.call('saveTaskView', {
    sessionId: 'session-pm-b',
    name: 'Denied custom filter',
    filters: { custom_fields: { tier: 'Gold' } },
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const saved = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'Gold only',
    layout: 'list',
    filters: { status: 'pending', custom_fields: { tier: 'Gold' } },
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.deepEqual(saved.value.view.filters, {
    status: 'pending',
    type: 'all',
    label: 'all',
    query: '',
    custom_fields: { tier: 'Gold' },
  })

  const panel = await host.call('getPanel', { sessionId: 'session-pm-a' })
  assert.equal(panel.ok, true)
  assert.deepEqual(panel.value.task_views[0].filters.custom_fields, { tier: 'Gold' })
  const team = await host.call('getTeam', { workspace_id: 'ws-a' })
  assert.equal(team.ok, true)
  assert.deepEqual(team.value.task_views[0].filters.custom_fields, { tier: 'Gold' })

  const invalid = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'Bad custom filter',
    filters: { custom_fields: { tier: 'Bronze' } },
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/invalid-args')

  const inUse = await host.call('deleteTicketField', { sessionId: 'session-pm-a', key: 'tier' })
  assert.equal(inUse.ok, false)
  assert.equal(inUse.error.code, 'superteam/ticket-field-in-use')
})

test('Host shared view RPCs publish and remove for the primary PM and expose shared views read-only', async (t) => {
  const previousProfile = process.env.DSH_PROFILE_DIR
  const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-profile-'))
  process.env.DSH_PROFILE_DIR = profileDir
  t.after(async () => {
    if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfile
    await fs.rm(profileDir, { recursive: true, force: true })
  })
  const host = await makeHost(t)
  host.addWorkspace('ws-a', host.root, 'Team A')
  await host.store.status({ sessionId: 'session-pm-a' })

  const field = await host.call('saveTicketField', {
    sessionId: 'session-pm-a',
    key: 'tier',
    label: 'Tier',
    type: 'select',
    options: ['Gold', 'Silver'],
  })
  assert.equal(field.ok, true)
  const saved = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'Share me',
    layout: 'board',
    filters: { custom_fields: { tier: 'Gold' } },
  })
  assert.equal(saved.ok, true)

  const deniedShare = await host.call('shareTaskView', { sessionId: 'session-pm-b', view_id: 'W0001' })
  assert.equal(deniedShare.ok, false)
  assert.equal(deniedShare.error.code, 'superteam/not-primary-pm')

  const shared = await host.call('shareTaskView', { sessionId: 'session-pm-a', view_id: 'W0001' })
  assert.equal(shared.ok, true, JSON.stringify(shared.error ?? null))
  assert.equal(shared.value.created, true)
  assert.equal(shared.value.shared_view.id, 'S0001')
  assert.equal(shared.value.shared_view.can_remove, true)
  assert.deepEqual(shared.value.shared_view.filters.custom_fields, { tier: 'Gold' })

  const panel = await host.call('getPanel', { sessionId: 'session-pm-a' })
  assert.equal(panel.ok, true)
  assert.deepEqual(panel.value.shared_task_views.map(view => view.id), ['S0001'])
  assert.equal('origin_root' in panel.value.shared_task_views[0], false)
  const team = await host.call('getTeam', { workspace_id: 'ws-a' })
  assert.equal(team.ok, true)
  assert.deepEqual(team.value.shared_task_views.map(view => view.id), ['S0001'])
  assert.equal(team.value.shared_task_views[0].can_remove, true)
  assert.equal(team.value.can_write, false)

  const deniedRemove = await host.call('removeSharedTaskView', { sessionId: 'session-pm-b', view_id: 'S0001' })
  assert.equal(deniedRemove.ok, false)
  assert.equal(deniedRemove.error.code, 'superteam/not-primary-pm')

  const removed = await host.call('removeSharedTaskView', { sessionId: 'session-pm-a', view_id: 'S0001' })
  assert.equal(removed.ok, true, JSON.stringify(removed.error ?? null))
  assert.equal(removed.value.removed, 'S0001')
  assert.deepEqual(removed.value.shared_task_views, [])
  const after = await host.call('getPanel', { sessionId: 'session-pm-a' })
  assert.deepEqual(after.value.shared_task_views, [])
})

test('Host moveTaskView reorders saved views for the primary PM only', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const first = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'First view',
    layout: 'list',
    filters: {},
  })
  const second = await host.call('saveTaskView', {
    sessionId: 'session-pm-a',
    name: 'Second view',
    layout: 'board',
    filters: {},
  })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)

  const moved = await host.call('moveTaskView', {
    sessionId: 'session-pm-a',
    view_id: 'W0002',
    direction: 'up',
  })
  assert.equal(moved.ok, true)
  assert.deepEqual(moved.value.views.map(view => view.name), ['Second view', 'First view'])

  const denied = await host.call('moveTaskView', {
    sessionId: 'session-pm-b',
    view_id: 'W0002',
    direction: 'down',
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const invalid = await host.call('moveTaskView', {
    sessionId: 'session-pm-a',
    view_id: 'W0002',
    direction: 'left',
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/invalid-args')
})

test('Host ticket transition RPC guards writes and performs escalate, resume, close and reopen', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const created = await host.store.taskCreate({
    title: 'Board move task',
    objective: 'Move safely.',
    acceptance: 'State changes are explicit.',
    steps: ['developer'],
  })

  const denied = await host.call('ticketTransition', {
    sessionId: 'session-pm-b',
    action: 'close',
    task_id: created.task_id,
    expected_revision: created.revision,
    resolution: 'duplicate',
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const invalid = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'teleport',
    task_id: created.task_id,
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/invalid-args')

  const premature = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'resume',
    task_id: created.task_id,
    expected_revision: created.revision,
    answer: 'Too early',
  })
  assert.equal(premature.ok, false)
  assert.equal(premature.error.code, 'superteam/task-not-waiting-for-human')

  const escalated = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'escalate',
    task_id: created.task_id,
    expected_revision: created.revision,
    question: 'Which tone?',
    options: ['Formal', 'Casual'],
  })
  assert.equal(escalated.ok, true, JSON.stringify(escalated.error ?? null))
  assert.equal(escalated.value.status, 'needs_human')

  const panel = await host.call('getPanel', { sessionId: 'session-pm-a' })
  const waiting = panel.value.tasks.find(item => item.id === created.task_id)
  assert.equal(waiting.gate_resume_status, 'pending')
  assert.deepEqual(waiting.gate_options, ['Formal', 'Casual'])
  assert.equal(waiting.reopen_status, 'pending')

  const resumed = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'resume',
    task_id: created.task_id,
    expected_revision: escalated.value.revision,
    answer: 'Casual',
  })
  assert.equal(resumed.ok, true)
  assert.equal(resumed.value.status, 'pending')

  const closed = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'close',
    task_id: created.task_id,
    expected_revision: resumed.value.revision,
    resolution: 'wontfix',
  })
  assert.equal(closed.ok, true)
  assert.equal(closed.value.status, 'cancelled')
  assert.equal(closed.value.resolution, 'wontfix')

  const reopened = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'reopen',
    task_id: created.task_id,
    expected_revision: closed.value.revision,
  })
  assert.equal(reopened.ok, true)
  assert.equal(reopened.value.status, 'pending')

  const stale = await host.call('ticketTransition', {
    sessionId: 'session-pm-a',
    action: 'close',
    task_id: created.task_id,
    expected_revision: created.revision,
    resolution: 'duplicate',
  })
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'superteam/task-stale-revision')
})

test('Host deleteRole applies existing preset and PM permissions and returns the updated panel', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const secondary = await host.call('deleteRole', { sessionId: 'session-pm-b', role: 'planner' })
  assert.equal(secondary.ok, false)
  assert.equal(secondary.error.code, 'superteam/not-primary-pm')
  const pm = await host.call('deleteRole', { sessionId: 'session-pm-a', role: 'pm' })
  assert.equal(pm.error.code, 'superteam/role-protected')
  const moved = await host.call('saveEmployee', { sessionId: 'session-pm-a', employee_uid: 'E0002', roles: ['balance'] })
  assert.equal(moved.ok, true)
  const deleted = await host.call('deleteRole', { sessionId: 'session-pm-a', role: 'planner' })
  assert.equal(deleted.ok, true)
  assert.deepEqual(deleted.value.deleted, { action: 'delete', role: 'planner', default_steps: ['developer', 'tester', 'auditor'] })
  assert.equal(deleted.value.panel.roles.some(role => role.role === 'planner'), false)
  assert.equal(deleted.value.panel.can_write, true)
  const kept = await host.call('getEmployeeDetail', { sessionId: 'session-pm-a', employee_uid: 'E0002' })
  assert.ok(kept.value.memory.content.length > 0)

  const otherPreset = await makeHost(t, { preset: 'default' })
  const denied = await otherPreset.call('deleteRole', { sessionId: 'session-other', role: 'planner' })
  assert.equal(denied.error.code, 'superteam/wrong-preset')
  await assert.rejects(() => fs.access(path.join(otherPreset.root, '.super-team')))
})

test('Host role endpoints preserve busy-role protection and omit active claim tokens', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  await host.store.taskCreate({ sessionId: 'session-pm-a', title: 'Busy role', objective: 'Implement', acceptance: 'Verified', steps: ['developer', 'tester'] })
  const claim = await host.store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })
  const denied = await host.call('deleteRole', { sessionId: 'session-pm-a', role: 'developer' })
  assert.equal(denied.error.code, 'superteam/role-in-use')
  assert.match(denied.error.message, /T0001/)
  const detail = await host.call('getEmployeeDetail', { sessionId: 'secondary', employee_uid: 'E0004' })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.activity.current_tasks[0].active_worker.name, claim.worker_name)
  assert.equal(JSON.stringify(detail).includes(claim.token), false)
  const panel = await host.call('getPanel', { sessionId: 'secondary' })
  assert.equal(JSON.stringify(panel).includes(claim.token), false)
})

test('Host listTeams discovers only registered workspaces with team ledgers and reports PM liveness', async (t) => {
  const host = await makeHost(t, { liveSessions: ['session-pm-a'] })
  const otherRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-other-'))
  const emptyRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-empty-'))
  t.after(() => fs.rm(otherRoot, { recursive: true, force: true }))
  t.after(() => fs.rm(emptyRoot, { recursive: true, force: true }))
  host.addWorkspace('ws-a', host.root, 'Team A')
  host.addWorkspace('ws-a-duplicate', host.root, 'Duplicate A')
  host.addWorkspace('ws-b', otherRoot, 'Team B')
  host.addWorkspace('ws-empty', emptyRoot, 'No Team')
  await host.store.status({ sessionId: 'session-pm-a' })
  const otherStore = new TeamStore(otherRoot)
  await otherStore.status({ sessionId: 'session-pm-b' })

  const before = await Promise.all([host.root, otherRoot, emptyRoot].map(async (root) => {
    return snapshotLedger(root)
  }))
  const listed = await host.call('listTeams', {})

  assert.equal(listed.ok, true)
  assert.deepEqual(listed.value.errors, [])
  assert.equal(listed.value.teams.length, 2)
  assert.deepEqual(listed.value.teams.map((team) => team.workspace_id).sort(), ['ws-a', 'ws-b'])
  const a = listed.value.teams.find((team) => team.workspace_id === 'ws-a')
  const b = listed.value.teams.find((team) => team.workspace_id === 'ws-b')
  assert.equal(a.workspace_title, 'Team A')
  assert.equal(a.workspace, host.root)
  assert.equal(a.office.pm_session_id, 'session-pm-a')
  assert.equal(a.pm_live, true)
  assert.equal(a.roles_count > 0, true)
  assert.equal(a.summary.total, 0)
  assert.equal(b.office.pm_session_id, 'session-pm-b')
  assert.equal(b.pm_live, false)
  assert.equal(b.workspace, otherRoot)
  const after = await Promise.all([host.root, otherRoot, emptyRoot].map(async (root) => {
    return snapshotLedger(root)
  }))
  assert.deepEqual(after, before)
  assert.deepEqual(host.renamed, [])
})

test('Host global team reads stay workspace-scoped and read-only regardless of a supplied sessionId', async (t) => {
  const host = await makeHost(t, { liveSessions: ['session-pm-a'] })
  host.addWorkspace('ws-a', host.root, 'Team A')
  await host.store.status({ sessionId: 'session-pm-a' })
  await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Global read check',
    objective: 'Keep the ledger read-only from the global page.',
    acceptance: 'The ledger files do not change.',
    steps: ['developer', 'tester'],
  })
  const before = await snapshotLedger(host.root)

  const team = await host.call('getTeam', { workspace_id: 'ws-a', sessionId: 'session-pm-a' })
  assert.equal(team.ok, true)
  assert.equal(team.value.workspace_id, 'ws-a')
  assert.equal(team.value.workspace, host.root)
  assert.equal(team.value.session_id, null)
  assert.equal(team.value.session_preset, null)
  assert.equal(team.value.office.is_primary_pm, false)
  assert.equal(team.value.can_write, false)
  assert.equal(team.value.can_bind, false)
  assert.equal(team.value.can_adopt, false)
  assert.equal(team.value.pm_live, true)
  assert.equal(team.value.summary.pending, 1)
  assert.equal(team.value.summary.total, 1)
  assert.equal(team.value.tasks[0].title, 'Global read check')

  const detail = await host.call('getTeamEmployeeDetail', {
    workspace_id: 'ws-a',
    sessionId: 'session-pm-a',
    employee_uid: 'E0004',
    records_limit: 1,
    memory_limit: 20,
  })
  assert.equal(detail.ok, true)
  assert.ok(detail.value.employee.roles.includes('developer'))
  assert.equal(detail.value.records.limit, 1)
  assert.equal(detail.value.memory.content.length, 20)
  assert.equal(detail.value.memory.has_more, true)

  assert.deepEqual(await snapshotLedger(host.root), before)
  assert.deepEqual(host.renamed, [])

  const missing = await host.call('getTeam', { workspace_id: 'ws-missing' })
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'superteam/workspace-not-found')
  const invalid = await host.call('getTeam', {})
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/invalid-args')
})

test('Host listTeams isolates broken ledgers and fails clearly without a workspace registry', async (t) => {
  const host = await makeHost(t)
  host.addWorkspace('ws-broken', host.root, 'Broken Team')
  await host.store.status({ sessionId: 'session-pm-a' })
  await host.store.ledger._withDb(db => {
    db.prepare('INSERT INTO tasks (id, revision, status, type, assignee_role, reporter_role, version_id, version_gate, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('T0001', 1, 'pending', 'task', 'developer', 'pm', null, 0, new Date().toISOString(), '{broken')
  })
  await host.store.ledger.saveTasks([{
    id: 'T0002',
    revision: 1,
    status: 'pending',
    schemaVersion: 3,
    title: 'Bump the ledger data version',
    steps: ['developer'],
    updatedAt: new Date().toISOString(),
  }], { schemaVersion: 3 })

  const listed = await host.call('listTeams', {})
  assert.equal(listed.ok, true)
  assert.deepEqual(listed.value.teams, [])
  assert.equal(listed.value.errors.length, 1)
  assert.equal(listed.value.errors[0].workspace_id, 'ws-broken')
  assert.match(listed.value.errors[0].message, /JSON|parse|Unexpected|invalid|malformed/i)

  const noRegistry = await makeHost(t, { withWorkspaceRegistry: false })
  const unavailable = await noRegistry.call('listTeams', {})
  assert.equal(unavailable.ok, false)
  assert.equal(unavailable.error.code, 'superteam/workspaces-unavailable')
})

test('Host template RPCs list built-ins, save from a project, edit and delete custom templates', async (t) => {
  const host = await makeHost(t)
  const initial = await host.call('listTemplates', {})
  assert.equal(initial.ok, true)
  assert.equal(initial.value.custom_error, null)
  assert.deepEqual(initial.value.templates.map((template) => template.id), ['general', 'software-dev', 'game-dev', 'art-team', 'quick-fix', 'research'])
  assert.ok(initial.value.templates.every((template) => template.builtin === true))

  await host.store.status({ sessionId: 'session-pm-a' })
  await host.store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'planner',
    name: '策划 / 架构',
    assignable: true,
  })
  await host.store.configureEmployee({
    sessionId: 'session-pm-a',
    action: 'set',
    employee_uid: 'E0002',
    charter: '策划职责。',
    model: { provider: 'commandcode', model: 'sample-planner-model', reasoning_effort: 'high' },
  })
  const saved = await host.call('saveTemplate', {
    sessionId: 'session-pm-a',
    from_project: true,
    name: '项目团队快照',
    description: '来自当前编制',
  })
  assert.equal(saved.ok, true)
  assert.match(saved.value.template.id, /^custom-/)
  assert.equal(saved.value.template.builtin, false)
  assert.equal(saved.value.template.name, '项目团队快照')
  assert.ok(Object.hasOwn(saved.value.template.roles, 'pm'))
  assert.deepEqual(saved.value.template.roles.planner.model, { provider: 'commandcode', model: 'sample-planner-model', reasoning_effort: 'high' })
  assert.deepEqual(saved.value.template.default_steps, ['planner', 'developer', 'tester', 'auditor'])
  const customId = saved.value.template.id
  const listed = await host.call('listTemplates', {})
  assert.equal(listed.ok, true)
  assert.equal(listed.value.templates.length, 7)
  assert.equal(listed.value.custom_error, null)
  assert.ok(listed.value.templates.some((template) => template.id === customId && template.builtin === false))
  const templateCounts = await host.call('getTabCounts', { sessionId: 'session-pm-b' })
  assert.equal(templateCounts.ok, true, JSON.stringify(templateCounts.error ?? null))
  assert.equal(templateCounts.value.templates, 7)

  const preview = await host.call('previewTemplate', { sessionId: 'session-pm-a', template_id: customId })
  assert.equal(preview.ok, true)
  assert.equal(preview.value.mode, 'replace')
  assert.deepEqual(preview.value.model_fallbacks, [{
    role: 'planner',
    provider: 'commandcode',
    model: 'sample-planner-model',
    reasoning_effort: 'high',
  }])

  const art = cloneBuiltinTemplates().find((template) => template.id === 'art-team')
  const updated = await host.call('saveTemplate', {
    sessionId: 'session-pm-a',
    template_id: customId,
    name: '我的美术团队',
    description: '改编自内置',
    roles: art.roles,
    default_steps: art.default_steps,
  })
  assert.equal(updated.ok, true)
  assert.equal(updated.value.template.id, customId)
  assert.equal(updated.value.template.name, '我的美术团队')
  assert.equal(updated.value.template.builtin, false)
  assert.equal(updated.value.template.roles['production-artist'].name, '制作 / 出图')

  const editBuiltin = await host.call('saveTemplate', {
    sessionId: 'session-pm-a',
    template_id: 'general',
    name: '不能改内置',
    roles: art.roles,
    default_steps: art.default_steps,
  })
  assert.equal(editBuiltin.ok, false)
  assert.equal(editBuiltin.error.code, 'superteam/template-builtin-readonly')
  const removeBuiltin = await host.call('deleteTemplate', { sessionId: 'session-pm-a', template_id: 'general' })
  assert.equal(removeBuiltin.ok, false)
  assert.equal(removeBuiltin.error.code, 'superteam/template-builtin-readonly')

  const removed = await host.call('deleteTemplate', { sessionId: 'session-pm-a', template_id: customId })
  assert.equal(removed.ok, true)
  assert.equal(removed.value.deleted, true)
  const afterDelete = await host.call('listTemplates', {})
  assert.equal(afterDelete.ok, true)
  assert.equal(afterDelete.value.templates.length, 6)
})

test('Host previewTemplate and applyTemplate replace a task-free project and merge into one with tasks', async (t) => {
  const host = await makeHost(t)
  const preview = await host.call('previewTemplate', { sessionId: 'session-pm-a', template_id: 'art-team' })
  assert.equal(preview.ok, true)
  assert.equal(preview.value.initialized, false)
  assert.equal(preview.value.mode, 'replace')
  assert.deepEqual(preview.value.roles_added, ['pm', 'art-director', 'concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(preview.value.default_steps_after, ['concept-artist', 'production-artist', 'art-reviewer'])

  const applied = await host.call('applyTemplate', { sessionId: 'session-pm-a', template_id: 'art-team' })
  assert.equal(applied.ok, true)
  assert.equal(applied.value.applied.mode, 'replace')
  assert.equal(applied.value.title.applied, true)
  assert.equal(host.renamed.length, 1)
  assert.equal(applied.value.panel.office.is_primary_pm, true)
  assert.deepEqual(applied.value.panel.roles.map((role) => role.role), ['pm', 'art-director', 'concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(applied.value.panel.default_steps, ['concept-artist', 'production-artist', 'art-reviewer'])
  assert.equal(applied.value.panel.tasks.length, 0)

  const mergeHost = await makeHost(t)
  await mergeHost.store.status({ sessionId: 'session-pm-a' })
  await mergeHost.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Existing task',
    objective: 'Keep the task steps.',
    acceptance: 'The flow is unchanged.',
    steps: ['developer', 'tester'],
  })
  const mergePreview = await mergeHost.call('previewTemplate', { sessionId: 'session-pm-a', template_id: 'game-dev' })
  assert.equal(mergePreview.ok, true)
  assert.equal(mergePreview.value.mode, 'merge')
  assert.equal(mergePreview.value.has_tasks, true)
  assert.equal(mergePreview.value.task_count, 1)
  assert.ok(mergePreview.value.roles_added.includes('artist'))
  assert.deepEqual(mergePreview.value.roles_removed, [])
  const mergeApplied = await mergeHost.call('applyTemplate', { sessionId: 'session-pm-a', template_id: 'game-dev' })
  assert.equal(mergeApplied.ok, true)
  assert.equal(mergeApplied.value.applied.mode, 'merge')
  assert.ok(mergeApplied.value.panel.roles.some((role) => role.role === 'artist'))
  assert.ok(mergeApplied.value.panel.roles.some((role) => role.role === 'balance'))
  assert.deepEqual(mergeApplied.value.panel.tasks[0].steps, ['developer', 'tester'])
  assert.deepEqual(mergeApplied.value.panel.default_steps, ['planner', 'developer', 'tester', 'auditor'])
})

test('Host template writes enforce the live superteam preset and primary PM boundaries', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const denied = await host.call('applyTemplate', { sessionId: 'session-pm-b', template_id: 'art-team' })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')
  const previewSecondary = await host.call('previewTemplate', { sessionId: 'session-pm-b', template_id: 'general' })
  assert.equal(previewSecondary.ok, true)

  const art = cloneBuiltinTemplates().find((template) => template.id === 'art-team')
  const deniedSave = await host.call('saveTemplate', {
    sessionId: 'session-pm-b',
    name: '副会话不能保存',
    roles: art.roles,
    default_steps: art.default_steps,
  })
  assert.equal(deniedSave.ok, false)
  assert.equal(deniedSave.error.code, 'superteam/not-primary-pm')
  const deniedDelete = await host.call('deleteTemplate', { sessionId: 'session-pm-b', template_id: 'custom-missing' })
  assert.equal(deniedDelete.ok, false)
  assert.equal(deniedDelete.error.code, 'superteam/not-primary-pm')
  const other = await makeHost(t, { preset: 'default' })
  const wrongSave = await other.call('saveTemplate', {
    sessionId: 'session-other',
    name: '不能保存',
    roles: art.roles,
    default_steps: art.default_steps,
  })
  assert.equal(wrongSave.ok, false)
  assert.equal(wrongSave.error.code, 'superteam/wrong-preset')
  const wrongDelete = await other.call('deleteTemplate', { sessionId: 'session-other', template_id: 'custom-missing' })
  assert.equal(wrongDelete.ok, false)
  assert.equal(wrongDelete.error.code, 'superteam/wrong-preset')
  const wrongApply = await other.call('applyTemplate', { sessionId: 'session-other', template_id: 'art-team' })
  assert.equal(wrongApply.ok, false)
  assert.equal(wrongApply.error.code, 'superteam/wrong-preset')
})

test('Host role-chat routes bind a worker session, inject role-only context and rename it', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'role-chat-session' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'role-chat-session')

  const before = await host.call('getEmployeeChat', { sessionId: 'session-pm-a', employee_uid: 'E0005' })
  assert.equal(before.ok, true)
  assert.equal(before.value.chat, null)
  assert.equal(before.value.workspace_id, 'ws-a')

  const bound = await host.call('bindEmployeeChat', { sessionId: 'role-chat-session', employee_uid: 'E0005' })
  assert.equal(bound.ok, true)
  assert.equal(bound.value.created, true)
  assert.equal(bound.value.chat.employee_uid, 'E0005')
  assert.equal(bound.value.chat.session_id, 'role-chat-session')
  assert.match(bound.value.chat.title, /测试 \/ 验收/)
  assert.equal(bound.value.title.applied, true)
  assert.equal(host.renamed.length, 1)
  assert.equal(host.renamed[0].title, bound.value.chat.title)
  assert.equal(host.injected.length, 1)
  assert.equal(host.injected[0].sessionId, 'role-chat-session')
  const injectedText = host.injected[0].message.content[0].text
  assert.match(injectedText, /【员工直聊绑定】/)
  assert.match(injectedText, /测试 \/ 验收/)
  assert.match(injectedText, /superteam_employee_chat\(action="read"\)/)
  assert.match(injectedText, /不要声称已经打断、接管或取消了它/)
  assert.match(injectedText, /只能留言/)
  assert.equal(bound.value.kickoff?.started, true)
  assert.equal(host.followups.length, 1)
  assert.equal(host.followups[0].sessionId, 'role-chat-session')
  assert.match(host.followups[0].message.content[0].text, /【员工直聊开始】/)
  const detailAfterBind = await host.call('getEmployeeDetail', { sessionId: 'session-pm-a', employee_uid: 'E0005', memory_limit: 60000 })
  assert.equal(detailAfterBind.value.employee_chat?.employee_uid, 'E0005')

  const after = await host.call('getEmployeeChat', { workspace_id: 'ws-a', employee_uid: 'E0005' })
  assert.equal(after.ok, true)
  assert.equal(after.value.chat.session_id, 'role-chat-session')
  assert.equal(after.value.workspace_id, 'ws-a')

  const guarded = await host.call('getEmployeeChatForSession', { sessionId: 'role-chat-session' })
  assert.equal(guarded.ok, true)
  assert.equal(guarded.value.chat.employee_uid, 'E0005')
  assert.equal(guarded.value.chat.session_id, 'role-chat-session')
  assert.equal(guarded.value.workspace_id, 'ws-a')
  const notRoleChat = await host.call('getEmployeeChatForSession', { sessionId: 'session-pm-a' })
  assert.equal(notRoleChat.ok, true)
  assert.equal(notRoleChat.value.chat, null)
  assert.equal(notRoleChat.value.activity, null)

  const wrongPreset = await host.call('bindEmployeeChat', { sessionId: 'session-pm-a', employee_uid: 'E0004' })
  assert.equal(wrongPreset.ok, false)
  assert.equal(wrongPreset.error.code, 'superteam/wrong-preset')
  const pmRole = await host.call('bindEmployeeChat', { sessionId: 'role-chat-session', employee_uid: 'E0001' })
  assert.equal(pmRole.ok, false)
  assert.equal(pmRole.error.code, 'superteam/employee-chat-pm')
  assert.equal((await host.store.ledger.readEmployeeChat('E0005')).sessionId, 'role-chat-session')
})

test('Host ensureEmployeeChatStarted repairs a legacy blank direct chat once', async (t) => {
  const events = { 'legacy-chat': [] }
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'legacy-chat' ? 'superteam-worker' : 'superteam',
    sessionQuery: { readSession: async (sessionId) => ({ events: events[sessionId] ?? [] }) },
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'legacy-chat')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'legacy-chat' })
  assert.equal(host.followups.length, 0)

  const started = await host.call('ensureEmployeeChatStarted', { sessionId: 'legacy-chat' })
  assert.equal(started.ok, true, JSON.stringify(started.error ?? null))
  assert.equal(started.value.started, true)
  assert.equal(started.value.already_started, false)
  assert.equal(started.value.title.applied, true)
  const legacyChatInfo = await host.store.getEmployeeChat({ employee_uid: 'E0005' })
  assert.equal(host.renamed.at(-1).title, legacyChatInfo.chat.title)
  assert.equal(legacyChatInfo.chat.title, `${legacyChatInfo.chat.role_names.join(' / ')} · ${legacyChatInfo.chat.employee_name}`)
  assert.equal(host.injected.length, 1)
  assert.match(host.injected[0].message.content[0].text, /【员工直聊绑定】/)
  assert.equal(host.followups.length, 1)
  assert.equal(host.followups[0].sessionId, 'legacy-chat')
  assert.match(host.followups[0].message.content[0].text, /【员工直聊开始】/)

  events['legacy-chat'] = [{ type: 'user/message', data: { source: { kind: 'user' } } }]
  const again = await host.call('ensureEmployeeChatStarted', { sessionId: 'legacy-chat' })
  assert.equal(again.ok, true)
  assert.equal(again.value.already_started, true)
  assert.equal(host.followups.length, 1)

  const pm = await host.call('ensureEmployeeChatStarted', { sessionId: 'session-pm-a' })
  assert.equal(pm.ok, true)
  assert.equal(pm.value.skipped, true)
  assert.equal(pm.value.reason, 'not-employee-chat')
})

test('Host bindEmployeeChat applies the configured role model to the new direct-chat session', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'chat-role' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'chat-role')
  await setTesterModel(host)

  const bound = await host.call('bindEmployeeChat', { sessionId: 'chat-role', employee_uid: 'E0005' })
  assert.equal(bound.ok, true, JSON.stringify(bound.error ?? null))
  assert.equal(bound.value.model.applied, true)
  assert.deepEqual(bound.value.model.selection, {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
  assert.deepEqual(host.selectedModels.find(item => item.sessionId === 'chat-role')?.selection, {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
})

test('Host ensureEmployeeChatStarted applies the role model to an existing worker direct chat', async (t) => {
  const events = { 'existing-worker': [{ type: 'user/message', data: { source: { kind: 'user' } } }] }
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'existing-worker' ? 'superteam-worker' : 'superteam',
    sessionQuery: { readSession: async (sessionId) => ({ events: events[sessionId] ?? [] }) },
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  host.addWorkspace('ws-a', host.root, 'Team A').sessionIds.push('session-pm-a', 'existing-worker')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'existing-worker' })
  const legacyChat = await host.store.ledger.readEmployeeChat('E0005')
  await host.store.ledger.saveEmployeeChat({ ...legacyChat, title: '测试 / 验收 · old-project-name' })
  await setTesterModel(host)

  const ensured = await host.call('ensureEmployeeChatStarted', { sessionId: 'existing-worker' })
  assert.equal(ensured.ok, true, JSON.stringify(ensured.error ?? null))
  assert.equal(ensured.value.already_started, true)
  assert.equal(ensured.value.started, false)
  assert.equal(ensured.value.model.applied, true)
  assert.equal(ensured.value.title.applied, true)
  const refreshedChatInfo = await host.store.getEmployeeChat({ employee_uid: 'E0005' })
  assert.equal(host.renamed.at(-1).title, refreshedChatInfo.chat.title)
  assert.equal(refreshedChatInfo.chat.title, `${refreshedChatInfo.chat.role_names.join(' / ')} · ${refreshedChatInfo.chat.employee_name}`)
  assert.deepEqual(host.selectedModels.find(item => item.sessionId === 'existing-worker')?.selection, {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
})

test('Host saveEmployee resyncs the live employee direct chat model and clears back to the default', async (t) => {
  const defaultModel = { provider: 'base-provider', model: 'base-model', reasoningEffort: 'medium' }
  const host = await makeHost(t, { defaultModel })
  await host.store.status({ sessionId: 'session-pm-a' })
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-live' })
  host.selectedModels.length = 0

  const saved = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    model: { provider: 'doubao-local', model: 'kimi-k3.2-flash', reasoning_effort: 'high' },
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.equal(saved.value.chat_model?.applied, true)
  assert.equal(saved.value.chat_model?.source, 'employee')
  assert.deepEqual(host.selectedModels.at(-1), {
    sessionId: 'seat-live',
    selection: { provider: 'doubao-local', model: 'kimi-k3.2-flash', reasoningEffort: 'high' },
  })

  host.selectedModels.length = 0
  const cleared = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    clear_model: true,
  })
  assert.equal(cleared.ok, true, JSON.stringify(cleared.error ?? null))
  assert.equal(cleared.value.chat_model?.applied, true)
  assert.equal(cleared.value.chat_model?.source, 'default')
  assert.deepEqual(host.selectedModels.at(-1), {
    sessionId: 'seat-live',
    selection: { provider: 'base-provider', model: 'base-model', reasoningEffort: 'medium' },
  })
})

test('Host ensureEmployeeChatStarted still applies the saved model while the direct chat is running', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'existing-worker' ? 'superteam-worker' : 'superteam',
    agentStatus: 'running',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'existing-worker' })
  await setTesterModel(host)
  host.selectedModels.length = 0
  const ensured = await host.call('ensureEmployeeChatStarted', { sessionId: 'existing-worker' })
  assert.equal(ensured.ok, true, JSON.stringify(ensured.error ?? null))
  assert.equal(ensured.value.reason, 'session-running')
  assert.equal(ensured.value.model.applied, true)
  assert.deepEqual(host.selectedModels.at(-1)?.selection, {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
})

test('Host ensureEmployeeChatStarted repairs a direct chat created under the wrong preset', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => {
      if (session.id === 'legacy-standard') return 'standard'
      if (session.id === 'session-pm-a') return 'superteam'
      return 'superteam-worker'
    },
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'legacy-standard')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'legacy-standard' })
  await setTesterModel(host)

  const result = await host.call('ensureEmployeeChatStarted', { sessionId: 'legacy-standard' })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.replaced, true)
  assert.equal(result.value.started, true)
  assert.equal(result.value.previous_session_id, 'legacy-standard')
  assert.equal(result.value.session_id, 'session-new-1')
  assert.equal(result.value.model.applied, true)
  assert.equal((await host.store.getEmployeeChat({ employee_uid: 'E0005' })).chat.session_id, 'session-new-1')
  assert.equal(host.followups.at(-1).sessionId, 'session-new-1')
  assert.match(host.followups.at(-1).message.content[0].text, /【员工直聊开始】/)
  assert.deepEqual(host.archived, ['legacy-standard'])
  assert.deepEqual(host.selectedModels.find(item => item.sessionId === 'session-new-1')?.selection, {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
})

test('Host ensureEmployeeChatStarted rebuilds a role chat whose bound session was archived', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'archived-chat' ? 'superteam-worker' : 'superteam',
    liveSessions: ['session-pm-a'],
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'archived-chat')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'archived-chat' })
  await setTesterModel(host)
  host.markArchived('archived-chat')

  const result = await host.call('ensureEmployeeChatStarted', {
    sessionId: 'archived-chat',
    employee_uid: 'E0005',
    workspace_id: 'ws-a',
  })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.replaced, true)
  assert.equal(result.value.started, true)
  assert.equal(result.value.previous_session_id, 'archived-chat')
  assert.equal(result.value.session_id, 'session-new-1')
  assert.equal(result.value.archived, true)
  assert.equal(result.value.model.applied, true)
  assert.equal((await host.store.getEmployeeChat({ employee_uid: 'E0005' })).chat.session_id, 'session-new-1')
  assert.equal(host.followups.at(-1).sessionId, 'session-new-1')
  assert.deepEqual(host.archived, [])
  assert.deepEqual(host.selectedModels.find(item => item.sessionId === 'session-new-1')?.selection, {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
})

test('Host startEmployeeMeeting convenes role representatives, records their statements and asks the PM to summarize', async (t) => {
  const meeting = makeMeetingSubagents()
  const host = await makeHost(t, { subagents: meeting.service })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a')
  await host.store.memory({
    sessionId: 'session-pm-a',
    employee_uid: 'E0002',
    action: 'replace',
    content: '策划私有记忆：优先保证战斗可读性。',
  })

  const result = await host.call('startEmployeeMeeting', {
    sessionId: 'session-pm-a',
    employees: ['E0002', 'E0005'],
    topic: '第一阶段下一步优先做什么？',
    confirm: true,
  })

  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.participants.length, 2)
  assert.equal(result.value.pm_session_id, 'session-pm-a')
  assert.equal(result.value.pm_notified, true)
  assert.equal(result.value.interrupted.length, 0)
  assert.equal(meeting.activations.length, 2)
  assert.equal(meeting.activations[0].agentPreset, 'superteam-worker')
  assert.equal(meeting.activations[0].delivery, 'caller')
  assert.match(meeting.activations[0].prompt[0].text, /策划私有记忆：优先保证战斗可读性/)
  assert.match(meeting.activations[0].prompt[0].text, /不要调用任何工具/)
  assert.doesNotMatch(meeting.activations[1].prompt[0].text, /策划私有记忆/)
  assert.match(meeting.activations[1].prompt[0].text, /测试 \/ 验收/)
  assert.equal(meeting.disposed.length, 2)

  assert.equal(host.followups.length, 1)
  assert.equal(host.followups[0].sessionId, 'session-pm-a')
  assert.match(host.followups[0].message.content[0].text, /【会议纪要整理】/)
  assert.match(host.followups[0].message.content[0].text, /E0002/)
  assert.match(host.followups[0].message.content[0].text, /E0005/)
  assert.ok(result.value.record_path.startsWith('.super-team/meetings/'))
  const record = await fs.readFile(path.join(host.root, result.value.record_path), 'utf8')
  assert.match(record, /第一阶段下一步优先做什么/)
  assert.match(record, new RegExp(`${meeting.activations[0].name} 的会议发言`))
  assert.equal((await host.store.panelSnapshot({})).tasks.length, 0)
})

test('Host startEmployeeMeeting interrupts only selected working roles after separate confirmation', async (t) => {
  const meeting = makeMeetingSubagents()
  const host = await makeHost(t, { subagents: meeting.service })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a')
  await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Meeting interrupt',
    objective: 'Check forced interruption.',
    acceptance: 'The task waits for a decision.',
    steps: ['planner'],
  })
  await host.store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })

  const unconfirmed = await host.call('startEmployeeMeeting', {
    sessionId: 'session-pm-a',
    employees: ['E0002', 'E0005'],
    topic: '讨论一下',
    confirm: true,
    interrupt: true,
  })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.error.code, 'superteam/confirmation-required')
  assert.equal(meeting.activations.length, 0)
  assert.equal((await host.store.panelSnapshot({})).tasks[0].status, 'active')

  const result = await host.call('startEmployeeMeeting', {
    sessionId: 'session-pm-a',
    employees: ['E0002', 'E0005'],
    topic: '讨论一下',
    confirm: true,
    interrupt: true,
    interrupt_confirmed: true,
  })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.interrupted.length, 1)
  assert.equal(result.value.interrupted[0].employee_uid, 'E0002')
  assert.equal(result.value.interrupted[0].task_id, 'T0001')
  assert.equal(result.value.interrupt_skipped.length, 1)
  assert.match(result.value.interrupt_skipped[0], /E0005/)
  assert.equal((await host.store.panelSnapshot({})).tasks[0].status, 'needs_human')
  assert.equal(meeting.activations.length, 2)
})

test('Host startEmployeeMeeting reports capacity limits and keeps partial results when one participant fails', async (t) => {
  const limited = makeMeetingSubagents({ limit: 1, running: 0 })
  const limitedHost = await makeHost(t, { subagents: limited.service })
  await limitedHost.store.status({ sessionId: 'session-pm-a' })
  limitedHost.addWorkspace('ws-a', limitedHost.root, 'Team A').sessionIds.push('session-pm-a')
  const blocked = await limitedHost.call('startEmployeeMeeting', {
    sessionId: 'session-pm-a',
    employees: ['E0002', 'E0005'],
    topic: '容量测试',
    confirm: true,
  })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.error.code, 'superteam/meeting-capacity')
  assert.equal(limited.activations.length, 0)

  const partialService = {
    capacityOf: () => ({ running: 0, limit: 8 }),
    startActivation: async (spec) => {
      if (spec.name.includes('e0005')) throw new Error('model route unavailable')
      return {
        childId: 'meeting-child-partial',
        name: spec.name,
        result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '策划的发言' }] }),
        dispose: async () => {},
      }
    },
  }
  const host = await makeHost(t, { subagents: partialService })
  await host.store.status({ sessionId: 'session-pm-a' })
  host.addWorkspace('ws-a', host.root, 'Team A').sessionIds.push('session-pm-a')
  const result = await host.call('startEmployeeMeeting', {
    sessionId: 'session-pm-a',
    employees: ['E0002', 'E0005'],
    topic: '部分失败测试',
    confirm: true,
  })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.participants.length, 2)
  assert.equal(result.value.participants.find(item => item.employee_uid === 'E0002').ok, true)
  const failed = result.value.participants.find(item => item.employee_uid === 'E0005')
  assert.equal(failed.ok, false)
  assert.match(failed.diagnostic, /model route unavailable/)
  assert.equal(host.followups.length, 1)
  assert.match(host.followups[0].message.content[0].text, /发言失败/)
})

test('Host role stats aggregate work time and DSH session token usage per role', async (t) => {
  const sessionEvents = new Map([
    ['role-chat-session', [
      {
        type: 'assistant/message',
        data: {
          usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 2 },
          message: { content: [{ type: 'text', text: 'hi' }] },
        },
      },
    ]],
    ['worker-legacy-1', [
      {
        type: 'assistant/message',
        data: {
          usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 0 },
          message: { content: [{ type: 'tool-call' }] },
        },
      },
      {
        type: 'assistant/message',
        data: {
          usage: { inputTokens: 40, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
          message: { content: [{ type: 'text', text: 'done' }] },
        },
      },
    ]],
    ['worker-legacy-dev', [
      { type: 'user/message', data: { message: { content: [{ type: 'text', text: '# Superteam work packet\n- Task: T0009 — old\n- Role: 开发（developer）' }] } } },
      {
        type: 'assistant/message',
        data: {
          usage: { inputTokens: 200, outputTokens: 50, cacheReadTokens: 10, cacheWriteTokens: 0 },
          message: { content: [{ type: 'tool-call' }] },
        },
      },
    ]],
  ])
  let root = null
  const sessionQuery = {
    listSessions: async () => [
      { header: { id: 'role-chat-session', cwd: root, agentPreset: 'superteam-worker' }, live: false },
      { header: { id: 'worker-legacy-1', cwd: root, agentPreset: 'superteam-worker', origin: 'subagent' }, live: false },
      { header: { id: 'worker-legacy-dev', cwd: root, agentPreset: 'superteam-worker', origin: 'subagent' }, live: false },
      { header: { id: 'unrelated-chat', cwd: root, agentPreset: 'standard' }, live: false },
    ],
    readSession: async (sessionId) => ({ events: sessionEvents.get(sessionId) ?? [] }),
  }
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'role-chat-session' ? 'superteam-worker' : 'superteam',
    sessionQuery,
  })
  root = host.root
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'role-chat-session')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'role-chat-session' })

  const created = await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Stats task',
    objective: 'Check stats.',
    acceptance: 'Stats include tokens.',
    steps: ['tester'],
  })
  const claim = await host.store.claim({ sessionId: 'session-pm-a', task_id: created.task_id })
  await host.store.markWorkerDispatched({
    sessionId: 'session-pm-a',
    workerName: claim.worker_name,
    workerSessionId: 'worker-legacy-1',
  })
  await host.store.complete({
    sessionId: 'session-pm-a',
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Checked.',
    evidence: 'Local composite.',
    memory_note: 'none',
  })
  const historyEntry = (await readTaskHistory(host.root, created.task_id)).find((entry) => entry.role === 'tester')
  assert.equal(historyEntry.workerSessionId, 'worker-legacy-1')
  assert.equal(historyEntry.claimant, 'pm')

  const detail = await host.call('getEmployeeDetail', { sessionId: 'session-pm-a', employee_uid: 'E0005', memory_limit: 60000 })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.stats.work.attempts, 1)
  assert.equal(detail.value.stats.work.done, 1)
  assert.equal(detail.value.stats.usage_available, true)
  assert.deepEqual(detail.value.stats.usage, {
    sessions: 2,
    model_steps: 3,
    tool_calls: 1,
    input_tokens: 150,
    output_tokens: 35,
    cache_read_tokens: 30,
    cache_write_tokens: 2,
    total_tokens: 217,
  })

  const panel = await host.call('getPanel', { sessionId: 'session-pm-a' })
  const tester = panel.value.employees.find((employee) => employee.uid === 'E0005')
  const developer = panel.value.employees.find((employee) => employee.uid === 'E0004')
  assert.equal(tester.stats.work.attempts, 1)
  assert.equal(tester.stats.usage.total_tokens, 217)
  assert.equal(tester.stats.usage_available, true)
  assert.equal(developer.stats.usage.total_tokens, 260)
  assert.equal(developer.stats.usage.sessions, 1)
  assert.equal(developer.stats.usage.tool_calls, 1)
  assert.equal(panel.value.employees.find((employee) => employee.uid === 'E0001').stats.usage.total_tokens, 0)

  const lazyPanel = await host.call('getPanel', { sessionId: 'session-pm-a', include_usage: false })
  assert.equal(lazyPanel.ok, true)
  assert.equal(lazyPanel.value.usage_pending, true)
  assert.equal(lazyPanel.value.employees.find((employee) => employee.uid === 'E0005').stats.usage, undefined)
  const usage = await host.call('getEmployeeUsage', { sessionId: 'session-pm-a' })
  assert.equal(usage.ok, true)
  assert.equal(usage.value.available, true)
  assert.equal(usage.value.by_employee.E0005.total_tokens, 217)
  assert.equal(usage.value.by_employee.E0004.total_tokens, 260)
})

test('Host role usage prefers cached DSH projections and PM subagent attribution over full log reads', async (t) => {
  let repoRoot = null
  let readSessionCalls = 0
  const records = []
  const sessionQuery = {
    listSessions: async () => records,
    readSession: async () => {
      readSessionCalls += 1
      throw new Error('usage should come from cached projections')
    },
  }
  const sessionProjections = {
    getProjections: (session) => {
      if (session.id === 'session-pm-a') {
        return {
          values: {
            subagentCatalog: {
              head: { values: [{ childId: 'worker-fast-1', name: 'dev-t0001-1' }] },
            },
          },
        }
      }
      return { values: {} }
    },
    getProjectionsFromCache: (header) => {
      if (header.id === 'worker-fast-1') {
        return {
          values: {
            tokenUsage: {
              totals: {
                uncachedInputTokens: 100,
                outputTokens: 20,
                cacheReadTokens: 50,
                cacheWriteTokens: 5,
              },
            },
            sessionStats: { steps: 2 },
            contextTimeline: { surface: [{ cat: 'assistant' }, { cat: 'tool' }, { cat: 'tool' }] },
          },
        }
      }
      return { values: {} }
    },
  }
  const host = await makeHost(t, {
    liveSessions: ['session-pm-a'],
    sessionQuery,
    sessionProjections,
  })
  repoRoot = host.root
  await host.store.status({ sessionId: 'session-pm-a' })
  host.addWorkspace('ws-a', repoRoot, 'Team A').sessionIds.push('session-pm-a')
  records.push(
    { header: { id: 'session-pm-a', cwd: repoRoot, agentPreset: 'superteam' } },
    { header: { id: 'worker-fast-1', cwd: repoRoot, agentPreset: 'superteam-worker' } },
  )

  const usage = await host.call('getEmployeeUsage', { sessionId: 'session-pm-a' })
  assert.equal(usage.ok, true, JSON.stringify(usage.error ?? null))
  assert.equal(usage.value.available, true)
  assert.deepEqual(usage.value.by_employee.E0004, {
    sessions: 1,
    model_steps: 2,
    tool_calls: 2,
    input_tokens: 100,
    output_tokens: 20,
    cache_read_tokens: 50,
    cache_write_tokens: 5,
    total_tokens: 175,
  })
  assert.equal(readSessionCalls, 0)
})

test('Host resetEmployeeChat tidies memory, binds a fresh session and archives the old one', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'old-chat' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'old-chat')
  await host.store.memory({ sessionId: 'session-pm-a', employee_uid: 'E0005', action: 'replace', content: '旧的长期记忆' })
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'old-chat' })

  host.setOnFollowup(async (sessionId, message) => {
    const text = message.content[0].text
    if (text.startsWith('【员工直聊开始】')) {
      assert.match(text, /【员工直聊开始】/)
      return
    }
    assert.match(text, /【记忆整理】/)
    assert.match(text, /full_memory=true/)
    assert.match(text, /replace_memory/)
    assert.match(text, /不要调用 superteam_employee_work/)
    await host.store.replaceEmployeeChatMemory({
      employee_uid: 'E0005',
      sessionId,
      content: '整理后的长期记忆\n- 只保留仍然有效的教训',
    })
  })

  const unconfirmed = await host.call('resetEmployeeChat', { sessionId: 'old-chat' })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.error.code, 'superteam/confirmation-required')
  assert.equal(host.followups.length, 0)

  const result = await host.call('resetEmployeeChat', { sessionId: 'old-chat', confirm: true })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.previous_session_id, 'old-chat')
  assert.equal(result.value.chat.employee_uid, 'E0005')
  assert.notEqual(result.value.chat.session_id, 'old-chat')
  assert.equal(result.value.memory_updated, true)
  assert.equal(result.value.archived, true)
  assert.equal(result.value.kickoff?.started, true)
  assert.equal(host.followups.length, 2)
  assert.equal(host.followups[0].sessionId, 'old-chat')
  assert.match(host.followups[0].message.content[0].text, /【记忆整理】/)
  const newSessionId = result.value.chat.session_id
  assert.equal(host.followups[1].sessionId, newSessionId)
  assert.match(host.followups[1].message.content[0].text, /【员工直聊开始】/)
  assert.deepEqual(host.archived, ['old-chat'])
  assert.deepEqual(host.createdSessions.map((entry) => entry.request), [
    { workspaceId: 'ws-a', agentPreset: 'superteam-worker' },
  ])
  assert.equal((await host.store.getEmployeeChatBySession({ sessionId: 'old-chat' })), null)
  assert.equal((await host.store.getEmployeeChatBySession({ sessionId: newSessionId })).employee_uid, 'E0005')
  const detail = await host.store.employeeDetail({ employee_uid: 'E0005', memory_limit: 60000 })
  assert.match(detail.memory.content, /整理后的长期记忆/)
  assert.doesNotMatch(detail.memory.content, /旧的长期记忆/)
  assert.ok(host.injected.some((item) => item.sessionId === newSessionId
    && /【员工直聊绑定】/.test(item.message.content[0].text)))
  assert.ok(host.renamed.some((item) => item.session.id === newSessionId))
})

test('Host resetEmployeeChat can target a bound role from another session and starts the new chat', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'old-chat' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'old-chat')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'old-chat' })
  host.setOnFollowup(async (sessionId, message) => {
    const text = message.content[0].text
    if (text.startsWith('【记忆整理】')) {
      await host.store.replaceEmployeeChatMemory({ employee_uid: 'E0005', sessionId, content: '整理后的记忆' })
    }
  })

  const result = await host.call('resetEmployeeChat', { sessionId: 'session-pm-a', employee_uid: 'E0005', confirm: true })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.previous_session_id, 'old-chat')
  assert.equal(result.value.chat.employee_uid, 'E0005')
  assert.notEqual(result.value.chat.session_id, 'old-chat')
  assert.equal(result.value.kickoff?.started, true)
  assert.equal(host.followups.length, 2)
  assert.equal(host.followups[0].sessionId, 'old-chat')
  assert.equal(host.followups[1].sessionId, result.value.chat.session_id)
  assert.match(host.followups[1].message.content[0].text, /【员工直聊开始】/)
  assert.deepEqual(host.archived, ['old-chat'])
})

test('Host resetEmployeeChat keeps the old session when the employee did not write back memory', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'old-chat' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'old-chat')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'old-chat' })

  const result = await host.call('resetEmployeeChat', { sessionId: 'old-chat', confirm: true })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'superteam/role-memory-not-tidied')
  assert.equal(host.followups.length, 1)
  assert.deepEqual(host.archived, [])
  assert.equal(host.createdSessions.length, 0)
  assert.equal((await host.store.getEmployeeChat({ employee_uid: 'E0005' })).chat.session_id, 'old-chat')
})

test('Host resetEmployeeChat resets the PM headquarters after tidying PM memory', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a')
  await host.store.memory({ sessionId: 'session-pm-a', employee_uid: 'E0001', action: 'replace', content: '旧的 PM 长期记忆' })
  const beforeDetail = await host.store.employeeDetail({ employee_uid: 'E0001', memory_limit: 60000 })
  assert.equal(beforeDetail.employee_chat?.session_id, 'session-pm-a')

  host.setOnFollowup(async (sessionId, message) => {
    const text = message.content[0].text
    if (text.startsWith('【记忆整理】')) {
      assert.match(text, /superteam_memory\(action="read", full=true\)/)
      assert.match(text, /superteam_memory\(action="replace", content=/)
      await host.store.memory({ sessionId, employee_uid: 'E0001', action: 'replace', content: '整理后的 PM 长期记忆' })
    }
  })

  const result = await host.call('resetEmployeeChat', { employee_uid: 'E0001', sessionId: 'session-pm-a', confirm: true })
  assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
  assert.equal(result.value.chat.employee_uid, 'E0001')
  assert.notEqual(result.value.chat.session_id, 'session-pm-a')
  assert.equal(result.value.previous_session_id, 'session-pm-a')
  assert.equal(result.value.adopted?.adopted, true)
  assert.equal(result.value.archived, true)
  assert.equal(result.value.kickoff?.started, true)
  assert.deepEqual(host.createdSessions.map((entry) => entry.request), [
    { workspaceId: 'ws-a', agentPreset: 'superteam' },
  ])
  const newSessionId = result.value.chat.session_id
  assert.equal(host.followups.length, 2)
  assert.equal(host.followups[0].sessionId, 'session-pm-a')
  assert.match(host.followups[0].message.content[0].text, /【记忆整理】/)
  assert.equal(host.followups[1].sessionId, newSessionId)
  assert.match(host.followups[1].message.content[0].text, /【PM 指挥台新会话】/)
  const snapshot = await host.store.panelSnapshot({})
  assert.equal(snapshot.office.pm_session_id, newSessionId)
  const afterDetail = await host.store.employeeDetail({ employee_uid: 'E0001', memory_limit: 60000 })
  assert.match(afterDetail.memory.content, /整理后的 PM 长期记忆/)
  assert.doesNotMatch(afterDetail.memory.content, /旧的 PM 长期记忆/)
  assert.equal(afterDetail.employee_chat?.session_id, newSessionId)
  assert.ok(host.renamed.some((item) => item.session.id === newSessionId && /PM · /.test(item.title)))
})

test('Host PM resetEmployeeChat refuses while the project has active or delivering work', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a')
  const created = await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Busy PM',
    objective: 'Keep a task active.',
    acceptance: 'Blocked while active.',
    steps: ['tester'],
  })
  await host.store.claim({ sessionId: 'session-pm-a', task_id: created.task_id })

  const result = await host.call('resetEmployeeChat', { employee_uid: 'E0001', sessionId: 'session-pm-a', confirm: true })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'superteam/active-task')
  assert.equal(host.followups.length, 0)
  assert.equal((await host.store.panelSnapshot({})).office.pm_session_id, 'session-pm-a')
})

test('Host blocks direct chat while a role is working and keeps messages for its return', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'chat-role' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'chat-role')
  await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Check live flow',
    objective: 'Verify the real flow.',
    acceptance: 'Evidence is recorded.',
    steps: ['developer'],
  })
  const claim = await host.store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })

  const busy = await host.call('getEmployeeChat', { workspace_id: 'ws-a', employee_uid: 'E0004' })
  assert.equal(busy.ok, true)
  assert.equal(busy.value.activity.working, true)
  const blockedBind = await host.call('bindEmployeeChat', { sessionId: 'chat-role', employee_uid: 'E0004' })
  assert.equal(blockedBind.ok, false)
  assert.equal(blockedBind.error.code, 'superteam/employee-chat-busy')

  const left = await host.call('leaveEmployeeMessage', { workspace_id: 'ws-a', employee_uid: 'E0004', content: '收工后看看这个按钮流程。' })
  assert.equal(left.ok, true)
  assert.equal(left.value.pending_message_count, 1)

  await host.store.complete({
    sessionId: 'session-pm-a',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Implemented.',
    evidence: 'Local test passed.',
    memory_note: 'none',
  })
  const bound = await host.call('bindEmployeeChat', { sessionId: 'chat-role', employee_uid: 'E0004' })
  assert.equal(bound.ok, true)
  const unread = await host.store.consumeEmployeeChatMessages({ employee_uid: 'E0004', sessionId: 'chat-role' })
  assert.equal(unread.count, 1)
  assert.match(unread.items[0].content, /按钮流程/)
  const free = await host.call('getEmployeeChat', { workspace_id: 'ws-a', employee_uid: 'E0004' })
  assert.equal(free.value.activity.working, false)
  assert.equal(free.value.pending_message_count, 0)
})

test('Host employee name/wake settings and forced meeting interrupt an autonomous seat step', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'seat-tester' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'seat-tester')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  const initialNames = (await host.store.panelSnapshot({})).employees.map((employee) => employee.name)
  const chosenName = ['青禾', '北辰', '小满', '南枝', '知夏', '云杉'].find((name) => !initialNames.includes(name))
  assert.ok(chosenName)

  await setTesterModel(host)
  const saved = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    name: chosenName,
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  const savedEmployee = saved.value.panel.employees.find((employee) => employee.uid === 'E0005')
  assert.equal(savedEmployee.name, chosenName)
  assert.equal(savedEmployee.wake.enabled, true)
  assert.equal(savedEmployee.wake.every_minutes, 15)
  const dispatchSaved = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    dispatch_via_chat: true,
  })
  assert.equal(dispatchSaved.ok, true, JSON.stringify(dispatchSaved.error ?? null))
  assert.equal(dispatchSaved.value.panel.employees.find((employee) => employee.uid === 'E0005').dispatch_via_chat, true)
  const dispatchCleared = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    dispatch_via_chat: false,
  })
  assert.equal(dispatchCleared.ok, true, JSON.stringify(dispatchCleared.error ?? null))
  assert.equal(dispatchCleared.value.panel.employees.find((employee) => employee.uid === 'E0005').dispatch_via_chat, false)
  const chat = await host.call('getEmployeeChat', { workspace_id: 'ws-a', employee_uid: 'E0005' })
  assert.equal(chat.value.chat.title, `测试 / 验收 · ${chosenName}`)

  await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Autonomous acceptance',
    objective: 'Let the tester seat verify.',
    acceptance: 'Evidence is real.',
    steps: ['tester'],
  })
  await assert.rejects(() => host.store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' }), (error) => error.code === 'AUTONOMOUS_EMPLOYEE')
  const seatClaim = await host.store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  assert.equal(seatClaim.kind, 'work')
  assert.match(seatClaim.instruction, /superteam_employee_work\(action="complete"/)
  const busy = await host.call('getEmployeeChat', { workspace_id: 'ws-a', employee_uid: 'E0005' })
  assert.equal(busy.value.activity.working, true)
  assert.equal(busy.value.activity.current_tasks[0].active_worker.claimant, 'employee-seat')
  const guarded = await host.call('getEmployeeChatForSession', { sessionId: 'seat-tester' })
  assert.equal(guarded.ok, true)
  assert.equal(guarded.value.chat.employee_uid, 'E0005')
  assert.equal(guarded.value.workspace_id, 'ws-a')
  assert.equal(guarded.value.activity.working, true)
  assert.equal(guarded.value.activity.current_tasks[0].active_worker.claimant, 'employee-seat')

  const left = await host.call('leaveEmployeeMessage', { workspace_id: 'ws-a', employee_uid: 'E0005', content: '会议前先把这个验收点核对完。' })
  assert.equal(left.ok, true)
  const unconfirmed = await host.call('forceEmployeeMeeting', { workspace_id: 'ws-a', employee_uid: 'E0005', confirm: false })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.error.code, 'superteam/confirmation-required')
  const forced = await host.call('forceEmployeeMeeting', { workspace_id: 'ws-a', employee_uid: 'E0005', confirm: true })
  assert.equal(forced.ok, true)
  assert.equal(forced.value.interrupted, true)
  assert.equal(forced.value.cancellation.method, 'seat-cancel')
  assert.equal(host.cancelled.length, 1)
  assert.equal(host.cancelled[0].sessionId, 'seat-tester')

  const state = await host.store.panelSnapshot({})
  assert.equal(state.tasks[0].status, 'needs_human')
  const after = await host.call('getEmployeeChat', { workspace_id: 'ws-a', employee_uid: 'E0005' })
  assert.equal(after.value.activity.working, false)
  await assert.rejects(() => host.store.employeeComplete({
    employee_uid: 'E0005',
    sessionId: 'seat-tester',
    task_id: 'T0001',
    token: seatClaim.token,
    outcome: 'done',
    summary: 'Late completion must fail.',
    evidence: 'none',
  }), (error) => error.code === 'NOT_EMPLOYEE_SEAT_CLAIM')
  const resumed = await host.store.resume({ sessionId: 'session-pm-a', task_id: 'T0001', answer: '继续重试这一步。' })
  assert.equal(resumed.status, 'pending')
})

test('Host forced meeting interrupts a PM-dispatched worker through the subagent service', async (t) => {
  const interrupted = []
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'chat-dev' ? 'superteam-worker' : 'superteam',
    subagents: { interruptByUser: async (sessionId) => { interrupted.push(sessionId); return { accepted: true } } },
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'chat-dev')
  await host.store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'chat-dev' })
  await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Interrupt dispatch',
    objective: 'Implement something.',
    acceptance: 'It is verified.',
    steps: ['developer'],
  })
  const claim = await host.store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })
  await host.store.markWorkerDispatched({
    sessionId: 'session-pm-a',
    workerName: claim.worker_name,
    workerSessionId: 'child-worker-1',
  })
  const forced = await host.call('forceEmployeeMeeting', { workspace_id: 'ws-a', employee_uid: 'E0004', confirm: true })
  assert.equal(forced.ok, true)
  assert.equal(forced.value.cancellation.method, 'subagent-interrupt')
  assert.deepEqual(interrupted, ['child-worker-1'])
  assert.equal((await host.store.panelSnapshot({})).tasks[0].status, 'needs_human')
})

test('Host ticket field RPCs enforce primary PM writes, revision CAS and field lifecycle', async (t) => {
  const host = await makeHost(t)
  host.addWorkspace('ws-a', host.root)
  await host.store.status({ sessionId: 'session-pm-a' })
  const task = await host.store.taskCreate({
    title: 'Custom fields through Host',
    objective: 'Verify Host RPC wiring.',
    acceptance: 'Values persist and permissions hold.',
    steps: ['developer'],
  })

  const deniedSave = await host.call('saveTicketField', {
    sessionId: 'session-pm-b',
    key: 'tier',
    label: 'Customer tier',
    type: 'select',
    options: ['Gold', 'Silver'],
  })
  assert.equal(deniedSave.ok, false)
  assert.equal(deniedSave.error.code, 'superteam/not-primary-pm')

  const saved = await host.call('saveTicketField', {
    sessionId: 'session-pm-a',
    key: 'tier',
    label: 'Customer tier',
    type: 'select',
    options: ['Gold', 'Silver'],
    option_colors: { Gold: 'warn', Silver: 'idle' },
    description: 'Service level',
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.equal(saved.value.created, true)
  assert.equal(saved.value.field.type, 'select')
  assert.deepEqual(saved.value.field.options, ['Gold', 'Silver'])
  assert.deepEqual(saved.value.field.option_colors, { Gold: 'warn', Silver: 'idle' })

  const panel = await host.call('getPanel', { sessionId: 'session-pm-a' })
  assert.equal(panel.ok, true)
  assert.deepEqual(panel.value.ticket_fields.map(field => field.key), ['tier'])
  assert.equal(panel.value.ticket_fields[0].description, 'Service level')

  const deniedUpdate = await host.call('updateTicketFields', {
    sessionId: 'session-pm-b',
    task_id: task.task_id,
    expected_revision: task.revision,
    custom_fields: { tier: 'Gold' },
  })
  assert.equal(deniedUpdate.ok, false)
  assert.equal(deniedUpdate.error.code, 'superteam/not-primary-pm')

  const invalid = await host.call('updateTicketFields', {
    sessionId: 'session-pm-a',
    task_id: task.task_id,
    expected_revision: task.revision,
    custom_fields: { tier: 'Bronze' },
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/ticket-field-value-invalid')

  const updated = await host.call('updateTicketFields', {
    sessionId: 'session-pm-a',
    task_id: task.task_id,
    expected_revision: task.revision,
    custom_fields: { tier: 'Gold' },
  })
  assert.equal(updated.ok, true, JSON.stringify(updated.error ?? null))
  assert.deepEqual(updated.value.fields, ['custom_fields'])
  assert.deepEqual(updated.value.custom_fields, { tier: 'Gold' })
  assert.ok(updated.value.revision > task.revision)

  const detail = await host.call('getTicketDetail', { sessionId: 'session-pm-a', task_id: task.task_id })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.ticket.custom_fields.tier, 'Gold')
  assert.deepEqual(detail.value.ticket_fields.map(field => field.key), ['tier'])

  const stale = await host.call('updateTicketFields', {
    sessionId: 'session-pm-a',
    task_id: task.task_id,
    expected_revision: task.revision,
    custom_fields: { tier: 'Silver' },
  })
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'superteam/task-stale-revision')

  const inUse = await host.call('deleteTicketField', { sessionId: 'session-pm-a', key: 'tier' })
  assert.equal(inUse.ok, false)
  assert.equal(inUse.error.code, 'superteam/ticket-field-in-use')

  const cleared = await host.call('updateTicketFields', {
    sessionId: 'session-pm-a',
    task_id: task.task_id,
    expected_revision: updated.value.revision,
    custom_fields: { tier: null },
  })
  assert.equal(cleared.ok, true, JSON.stringify(cleared.error ?? null))
  assert.deepEqual(cleared.value.custom_fields, {})

  const deleted = await host.call('deleteTicketField', { sessionId: 'session-pm-a', key: 'tier' })
  assert.equal(deleted.ok, true, JSON.stringify(deleted.error ?? null))
  assert.deepEqual(deleted.value.fields, [])

  const global = await host.call('getTeam', { workspace_id: 'ws-a' })
  assert.equal(global.ok, true, JSON.stringify(global.error ?? null))
  assert.deepEqual(global.value.ticket_fields, [])
  assert.deepEqual(global.value.tasks[0].custom_fields, {})
})

test('Host version RPCs expose release data read-only and approve only for the primary PM', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })

  const versions = await host.call('getVersions', { sessionId: 'session-pm-a' })
  assert.equal(versions.ok, true, JSON.stringify(versions.error ?? null))
  assert.ok(Array.isArray(versions.value.versions))
  assert.ok(versions.value.iteration)
  const empty = await host.call('getVersions', {})
  assert.equal(empty.ok, false)
  assert.equal(empty.error.code, 'superteam/invalid-args')

  const denied = await host.call('approveVersionRelease', {
    sessionId: 'session-pm-b',
    version_id: 'V0001',
    expected_revision: 1,
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const missing = await host.call('approveVersionRelease', {
    sessionId: 'session-pm-a',
    version_id: 'V0001',
    expected_revision: 1,
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'superteam/version-not-found')
})

test('Host version plan RPCs create, edit, activate and cancel only for the primary PM', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const createTicket = async (title, type = 'feature') => {
    const result = await host.call('createTicket', {
      sessionId: 'session-pm-a',
      title,
      objective: `Deliver ${title}`,
      acceptance: 'Reviewed and delivered',
      priority: 'high',
      type,
    })
    assert.equal(result.ok, true, JSON.stringify(result.error ?? null))
    return result.value.ticket_result
  }
  const firstTicket = await createTicket('Requirement one')
  const secondTicket = await createTicket('Requirement two')
  const thirdTicket = await createTicket('Requirement three', 'bug')
  assert.equal(firstTicket.type, 'feature')
  assert.equal(firstTicket.assignee_role, 'planner')
  assert.equal(thirdTicket.type, 'bug')
  assert.equal(thirdTicket.assignee_role, 'developer')
  const coAssigned = await host.call('createTicket', {
    sessionId: 'session-pm-a',
    title: 'Co-assigned requirement',
    objective: 'Tester follows the requirement from the start.',
    acceptance: 'Delivered with tester involvement.',
    type: 'feature',
    assignee_roles: ['tester'],
  })
  assert.equal(coAssigned.ok, true, JSON.stringify(coAssigned.error ?? null))
  assert.deepEqual(coAssigned.value.ticket_result.assignee_roles, ['planner', 'tester'])
  assert.deepEqual(coAssigned.value.ticket_result.co_assignee_roles, ['tester'])
  const updatedCoAssigned = await host.call('updateTicket', {
    sessionId: 'session-pm-a',
    task_id: coAssigned.value.ticket_result.task_id,
    expected_revision: coAssigned.value.ticket_result.revision,
    assignee_roles: ['tester', 'auditor'],
  })
  assert.equal(updatedCoAssigned.ok, true, JSON.stringify(updatedCoAssigned.error ?? null))
  assert.deepEqual(updatedCoAssigned.value.ticket_result.assignee_roles, ['planner', 'tester', 'auditor'])
  const created = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'create',
    label: 'v2.0',
    title: 'Plan from the panel',
    objective: 'Test the version workbench write route',
    release_criteria: 'All tickets are delivered',
    target_at: '2027-02-01',
    ticket_ids: [firstTicket.task_id, secondTicket.task_id],
  })
  assert.equal(created.ok, true, JSON.stringify(created.error ?? null))
  const versionId = created.value.version_result.version_id
  let revision = created.value.version_result.revision
  assert.equal(created.value.version_result.version.status, 'planned')
  assert.deepEqual(created.value.version_result.version.ticket_ids, [firstTicket.task_id, secondTicket.task_id])
  const versionCounts = await host.call('getTabCounts', { sessionId: 'session-pm-b' })
  assert.equal(versionCounts.ok, true, JSON.stringify(versionCounts.error ?? null))
  assert.equal(versionCounts.value.versions, 1)
  assert.equal(created.value.version_result.version.tickets[0].title, 'Requirement one')
  assert.equal(created.value.version_result.version.tickets[0].type, 'feature')
  assert.ok(created.value.panel?.initialized)

  const denied = await host.call('versionAction', {
    sessionId: 'session-pm-b',
    action: 'update_plan',
    version_id: versionId,
    expected_revision: revision,
    title: 'Not allowed',
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const updated = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'update_plan',
    version_id: versionId,
    expected_revision: revision,
    target_at: '2027-02-15',
    ticket_ids: [firstTicket.task_id, secondTicket.task_id, thirdTicket.task_id],
  })
  assert.equal(updated.ok, true, JSON.stringify(updated.error ?? null))
  revision = updated.value.version_result.revision
  assert.deepEqual(updated.value.version_result.version.ticket_ids, [firstTicket.task_id, secondTicket.task_id, thirdTicket.task_id])
  assert.equal(updated.value.version_result.version.tickets.length, 3)
  assert.equal(updated.value.version_result.version.tickets[2].type, 'bug')

  const stale = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'update_plan',
    version_id: versionId,
    expected_revision: revision - 1,
    title: 'Stale write',
  })
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'superteam/version-stale-revision')

  const activated = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'activate',
    version_id: versionId,
    expected_revision: revision,
  })
  assert.equal(activated.ok, true, JSON.stringify(activated.error ?? null))
  assert.equal(activated.value.version_result.activated, true)
  assert.deepEqual(activated.value.version_result.ticket_ids, [firstTicket.task_id, secondTicket.task_id, thirdTicket.task_id])
  assert.equal(activated.value.panel.tasks.find(task => task.id === firstTicket.task_id).version_id, versionId)
  revision = activated.value.version_result.revision

  const activatedUpdate = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'update_plan',
    version_id: versionId,
    expected_revision: revision,
    title: 'Edited while active',
  })
  assert.equal(activatedUpdate.ok, true, JSON.stringify(activatedUpdate.error ?? null))
  assert.equal(activatedUpdate.value.version_result.updated, true)
  assert.equal(activatedUpdate.value.version_result.version.title, 'Edited while active')
  assert.equal(activatedUpdate.value.version_result.version.status, 'active')
  revision = activatedUpdate.value.version_result.revision

  const cancelled = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'cancel',
    version_id: versionId,
    expected_revision: revision,
    reason: 'Panel cancel',
  })
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled.error ?? null))
  assert.equal(cancelled.value.version_result.cancelled, true)
  assert.equal(cancelled.value.version_result.detached_ticket_ids.length, 3)
  const detached = cancelled.value.panel.tasks.find(task => task.id === firstTicket.task_id)
  assert.equal(detached.status, 'pending')
  assert.equal(detached.version_id, null)

  const cancelledUpdate = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'update_plan',
    version_id: versionId,
    expected_revision: cancelled.value.version_result.revision,
    title: 'Cannot edit after cancel',
  })
  assert.equal(cancelledUpdate.ok, false)
  assert.equal(cancelledUpdate.error.code, 'superteam/version-plan-locked')

  const unconfirmedCleanup = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'cleanup',
    version_id: versionId,
    expected_revision: cancelled.value.version_result.revision,
  })
  assert.equal(unconfirmedCleanup.ok, false)
  assert.equal(unconfirmedCleanup.error.code, 'superteam/confirmation-required')

  const cleaned = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'cleanup',
    version_id: versionId,
    expected_revision: cancelled.value.version_result.revision,
    confirm: true,
    reason: 'Host cleanup test',
  })
  assert.equal(cleaned.ok, true, JSON.stringify(cleaned.error ?? null))
  assert.equal(cleaned.value.version_result.cleaned, true)
  const versionsAfterCleanup = await host.call('getVersions', { sessionId: 'session-pm-a' })
  assert.equal(versionsAfterCleanup.ok, true, JSON.stringify(versionsAfterCleanup.error ?? null))
  assert.equal(versionsAfterCleanup.value.versions.some(version => version.id === versionId), false)

  const invalid = await host.call('versionAction', {
    sessionId: 'session-pm-a',
    action: 'delete',
    version_id: versionId,
    expected_revision: revision,
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'superteam/invalid-args')
})

test('Host repository RPCs register member repos and tickets carry repo_id', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  await fs.mkdir(path.join(host.root, 'design'), { recursive: true })
  initGitRepo(path.join(host.root, 'design'))
  const added = await host.call('addRepo', {
    sessionId: 'session-pm-a',
    id: 'design',
    name: 'Design',
    path: 'design',
    integration_command: 'node -e "process.exit(0)"',
    access: { read: ['planner'], write: ['developer'] },
  })
  assert.equal(added.ok, true, JSON.stringify(added.error ?? null))
  assert.equal(added.value.repo_result.repo.id, 'design')
  assert.deepEqual(added.value.repo_result.repo.access, { read: ['planner'], write: ['developer'] })
  assert.equal(added.value.panel.repos.some(repo => repo.id === 'design'), true)
  const created = await host.call('createTicket', {
    sessionId: 'session-pm-a',
    title: 'Design ticket',
    objective: 'Design it.',
    acceptance: 'Done.',
    repo_id: 'design',
  })
  assert.equal(created.ok, true, JSON.stringify(created.error ?? null))
  assert.equal(created.value.ticket_result.repo_id, 'design')
  assert.equal(created.value.panel.tasks.find(task => task.id === created.value.ticket_result.task_id).repo_id, 'design')
  const released = await host.call('setReleaseRepo', { sessionId: 'session-pm-a', repo_id: 'design' })
  assert.equal(released.ok, true, JSON.stringify(released.error ?? null))
  assert.equal(released.value.panel.release_repo_id, 'design')
  const updated = await host.call('updateRepo', {
    sessionId: 'session-pm-a',
    repo_id: 'design',
    name: 'Design repo',
    access: { read: ['planner', 'tester'], write: ['developer'] },
  })
  assert.equal(updated.ok, true, JSON.stringify(updated.error ?? null))
  assert.equal(updated.value.repo_result.repo.name, 'Design repo')
  assert.deepEqual(updated.value.repo_result.repo.access, { read: ['planner', 'tester'], write: ['developer'] })
  const denied = await host.call('addRepo', { sessionId: 'session-pm-b', id: 'bad', path: 'design' })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')
  const removed = await host.call('removeRepo', { sessionId: 'session-pm-a', repo_id: 'design' })
  assert.equal(removed.ok, false)
  assert.equal(removed.error.code, 'superteam/repo-in-use')
})

test('Host saveEmployee auto-creates a direct-chat seat when enabling dispatch_via_chat', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a')
  const saved = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    dispatch_via_chat: true,
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.equal(saved.value.chat_seat?.ok, true)
  assert.equal(saved.value.chat_seat?.created, true)
  const employee = saved.value.panel.employees.find(item => item.uid === 'E0005')
  assert.equal(employee.dispatch_via_chat, true)
  assert.equal(employee.wake.enabled, false)
  const chat = await host.store.getEmployeeChat({ employee_uid: 'E0005' })
  assert.ok(chat.chat?.session_id)
  assert.ok(host.createdSessions.some(item => item.sessionId === chat.chat.session_id && item.request.agentPreset === 'superteam-worker'))
  assert.equal(host.followups.length, 0, 'auto-created seat must not spend a kickoff model turn')
  assert.ok(host.injected.some(item => item.sessionId === chat.chat.session_id), 'the employee context should be injected into the new seat')
})

test('Host saveEmployee triggers direct-chat dispatch immediately when dispatch_via_chat is enabled', async (t) => {
  const host = await makeHost(t, { wakeScan: true, wakeScanMs: 3600000 })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a')
  await host.store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  const task = await host.store.taskCreate({
    title: 'Dispatch immediately',
    objective: 'Wake the employee seat as soon as dispatch is enabled.',
    acceptance: 'The employee receives a dispatch message without the periodic scan.',
    steps: ['tester', 'tester'],
  })
  assert.ok(task.task_id)
  const saved = await host.call('saveEmployee', {
    sessionId: 'session-pm-a',
    employee_uid: 'E0005',
    dispatch_via_chat: true,
  })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  const dispatchMessages = () => host.followups.filter(item => item.sessionId === 'seat-e5'
    && /【员工会话派活】/.test(item.message?.content?.[0]?.text ?? ''))
  for (let attempt = 0; attempt < 200 && dispatchMessages().length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(dispatchMessages().length, 1)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(dispatchMessages().length, 1, 'the same pending step must not be dispatched twice')
})

test('Host ticket type and manual ticket RPCs enforce primary-PM writes and dynamic types', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const savedType = await host.call('saveTicketType', {
    sessionId: 'session-pm-a',
    key: 'incident',
    label: '事故',
    description: 'Production incident',
    color: 'warn',
    steps: ['developer', 'tester'],
  })
  assert.equal(savedType.ok, true, JSON.stringify(savedType.error ?? null))
  assert.equal(savedType.value.panel.ticket_types.some(type => type.key === 'incident'), true)
  assert.equal(savedType.value.panel.ticket_types.find(type => type.key === 'incident').color, 'warn')

  const created = await host.call('createTicket', {
    sessionId: 'session-pm-a',
    type: 'bug',
    title: 'Broken invite link',
    objective: 'Open the invite link.',
    acceptance: 'Invite resolves.',
    reporter_role: 'tester',
    priority: 'high',
  })
  assert.equal(created.ok, true, JSON.stringify(created.error ?? null))
  const ticket = created.value.ticket_result
  assert.equal(ticket.type, 'bug')
  assert.equal(ticket.reporter_role, 'tester')
  assert.equal(ticket.assignee_role, 'developer')
  assert.deepEqual(ticket.steps, ['developer', 'tester', 'auditor'])

  const denied = await host.call('createTicket', {
    sessionId: 'session-pm-b',
    title: 'Not allowed',
    objective: 'x',
    acceptance: 'y',
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const updated = await host.call('updateTicket', {
    sessionId: 'session-pm-a',
    task_id: ticket.task_id,
    expected_revision: ticket.revision,
    title: 'Incident after upgrade',
    type: 'incident',
    reporter_role: 'planner',
  })
  assert.equal(updated.ok, true, JSON.stringify(updated.error ?? null))
  assert.equal(updated.value.ticket_result.type, 'incident')
  assert.equal(updated.value.ticket_result.reporter_role, 'planner')
  assert.equal(updated.value.ticket_result.assignee_role, 'developer')

  const inUse = await host.call('deleteTicketType', { sessionId: 'session-pm-a', key: 'incident' })
  assert.equal(inUse.ok, false)
  assert.equal(inUse.error.code, 'superteam/ticket-type-in-use')

  const unused = await host.call('saveTicketType', {
    sessionId: 'session-pm-a',
    key: 'temporary',
    label: '临时',
    steps: ['developer'],
  })
  assert.equal(unused.ok, true)
  const deleted = await host.call('deleteTicketType', { sessionId: 'session-pm-a', key: 'temporary' })
  assert.equal(deleted.ok, true, JSON.stringify(deleted.error ?? null))
  assert.equal(deleted.value.panel.ticket_types.some(type => type.key === 'temporary'), false)
})

test('Host tool library RPCs keep drafts, publication, enablement and grants in the primary PM panel', async (t) => {
  const host = await makeHost(t)
  assert.equal((await host.call('bind', { sessionId: 'session-pm-a' })).ok, true)
  const initialCounts = await host.call('getTabCounts', { sessionId: 'session-pm-a' })
  assert.equal(initialCounts.ok, true, JSON.stringify(initialCounts.error ?? null))
  assert.equal(initialCounts.value.tools, 0)
  assert.equal(initialCounts.value.documents, 0)
  assert.equal(initialCounts.value.versions, 0)
  assert.equal(initialCounts.value.templates, 6)
  assert.equal(initialCounts.value.mail, 0)
  const empty = await host.call('getToolLibrary', { sessionId: 'session-pm-a' })
  assert.equal(empty.ok, true)
  assert.equal(empty.value.tools.length, 0)
  assert.equal(empty.value.drafts.length, 0)
  const payload = {
    sessionId: 'session-pm-a',
    tool_id: 'demo_echo',
    name: 'Demo echo',
    description: 'Echo count.',
    risk: 'read',
    timeout_ms: 30000,
    input_schema: { type: 'object', properties: { count: { type: 'number' } }, required: ['count'] },
    source: "import { readFileSync } from 'node:fs'\nconst p = JSON.parse(readFileSync(0, 'utf8'))\nconsole.log(JSON.stringify({ summary: 'echo ' + p.input.count }))\n",
  }
  const saved = await host.call('saveToolDraft', payload)
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.equal(saved.value.tool_library.drafts.length, 1)
  assert.equal(saved.value.tool_library.drafts[0].proposed_by_uid, 'E0001')
  const draftCounts = await host.call('getTabCounts', { sessionId: 'session-pm-a' })
  assert.equal(draftCounts.ok, true, JSON.stringify(draftCounts.error ?? null))
  assert.equal(draftCounts.value.tools, 0, 'a draft must not be counted as a current tool')

  const deniedSave = await host.call('saveToolDraft', { ...payload, sessionId: 'session-pm-b', tool_id: 'other_tool' })
  assert.equal(deniedSave.ok, false)
  assert.equal(deniedSave.error.code, 'superteam/not-primary-pm')
  const deniedPublish = await host.call('publishToolDraft', { sessionId: 'session-pm-b', tool_id: 'demo_echo' })
  assert.equal(deniedPublish.ok, false)
  assert.equal(deniedPublish.error.code, 'superteam/not-primary-pm')
  const deniedGrants = await host.call('setToolGrants', { sessionId: 'session-pm-b', tool_id: 'demo_echo', employee_uids: ['E0001'] })
  assert.equal(deniedGrants.ok, false)
  assert.equal(deniedGrants.error.code, 'superteam/not-primary-pm')

  const published = await host.call('publishToolDraft', { sessionId: 'session-pm-a', tool_id: 'demo_echo' })
  assert.equal(published.ok, true, JSON.stringify(published.error ?? null))
  assert.equal(published.value.tool_library.drafts.length, 0)
  assert.equal(published.value.tool_library.tools.length, 1)
  assert.equal(published.value.tool_library.tools[0].status, 'published')
  assert.deepEqual(published.value.tool_library.tools[0].granted_employee_uids, [])
  const publishedCounts = await host.call('getTabCounts', { sessionId: 'session-pm-b' })
  assert.equal(publishedCounts.ok, true, JSON.stringify(publishedCounts.error ?? null))
  assert.equal(publishedCounts.value.tools, 1)

  const grants = await host.call('setToolGrants', { sessionId: 'session-pm-a', tool_id: 'demo_echo', employee_uids: ['E0002'] })
  assert.equal(grants.ok, true, JSON.stringify(grants.error ?? null))
  assert.deepEqual(grants.value.tool_library.tools[0].granted_employee_uids, ['E0002'])
  const readOnlyView = await host.call('getToolLibrary', { sessionId: 'session-pm-b' })
  assert.equal(readOnlyView.ok, true, JSON.stringify(readOnlyView.error ?? null))
  assert.equal(readOnlyView.value.tools.length, 1)
  assert.deepEqual(readOnlyView.value.tools[0].granted_employee_uids, ['E0002'])
  assert.equal(readOnlyView.value.tools[0].source.includes('readFileSync'), true)
  const deniedAgain = await host.call('setToolGrants', { sessionId: 'session-pm-b', tool_id: 'demo_echo', employee_uids: ['E0001'] })
  assert.equal(deniedAgain.ok, false)
  assert.equal(deniedAgain.error.code, 'superteam/not-primary-pm')

  const disabled = await host.call('setToolEnabled', { sessionId: 'session-pm-a', tool_id: 'demo_echo', enabled: false })
  assert.equal(disabled.ok, true, JSON.stringify(disabled.error ?? null))
  assert.equal(disabled.value.tool_library.tools[0].status, 'disabled')

  const nextDraft = await host.call('saveToolDraft', { ...payload, description: 'Echo count v2.' })
  assert.equal(nextDraft.ok, true, JSON.stringify(nextDraft.error ?? null))
  assert.equal(nextDraft.value.tool_library.drafts.length, 1)
  assert.equal(nextDraft.value.tool_library.drafts[0].version, 2)
  assert.equal(nextDraft.value.tool_library.drafts[0].has_published, true)
  assert.equal(nextDraft.value.tool_library.drafts[0].published_version, 1)
  const deleted = await host.call('deleteToolDraft', { sessionId: 'session-pm-a', tool_id: 'demo_echo' })
  assert.equal(deleted.ok, true, JSON.stringify(deleted.error ?? null))
  assert.equal(deleted.value.tool_library.drafts.length, 0)
})

test('Host unified tool library accepts pipeline drafts and read-only views from other sessions', async (t) => {
  const host = await makeHost(t)
  assert.equal((await host.call('bind', { sessionId: 'session-pm-a' })).ok, true)
  const scriptDraft = await host.call('saveToolDraft', {
    sessionId: 'session-pm-a',
    tool_id: 'host_echo',
    kind: 'script',
    name: 'Host echo',
    description: 'Echo value.',
    risk: 'read',
    timeout_ms: 30000,
    input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
    source: "import { readFileSync } from 'node:fs'\nconst p = JSON.parse(readFileSync(0, 'utf8'))\nconsole.log(JSON.stringify({ summary: 'echo ' + p.input.value }))\n",
  })
  assert.equal(scriptDraft.ok, true, JSON.stringify(scriptDraft.error ?? null))
  assert.equal((await host.call('publishToolDraft', { sessionId: 'session-pm-a', tool_id: 'host_echo' })).ok, true)
  const empty = await host.call('getToolLibrary', { sessionId: 'session-pm-a' })
  assert.equal(empty.ok, true)
  assert.equal(empty.value.tools.length, 1)
  assert.equal(empty.value.tools[0].kind, 'script')
  assert.equal(empty.value.available_for_steps.length, 1)

  const pipelinePayload = {
    sessionId: 'session-pm-a',
    tool_id: 'host_pipe',
    kind: 'pipeline',
    name: 'Host pipeline',
    description: 'One host tool step.',
    input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
    steps: [{ tool_id: 'host_echo', input: { value: '{{input.value}}' } }],
  }
  const saved = await host.call('saveToolDraft', pipelinePayload)
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.equal(saved.value.tool_library.drafts.length, 1)
  assert.equal(saved.value.tool_library.drafts[0].kind, 'pipeline')
  assert.equal(saved.value.tool_library.drafts[0].risk, 'read')
  const denied = await host.call('saveToolDraft', { ...pipelinePayload, sessionId: 'session-pm-b', tool_id: 'other_pipe' })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')
  const deniedPublish = await host.call('publishToolDraft', { sessionId: 'session-pm-b', tool_id: 'host_pipe' })
  assert.equal(deniedPublish.ok, false)
  assert.equal(deniedPublish.error.code, 'superteam/not-primary-pm')

  const published = await host.call('publishToolDraft', { sessionId: 'session-pm-a', tool_id: 'host_pipe' })
  assert.equal(published.ok, true, JSON.stringify(published.error ?? null))
  const pipeline = published.value.tool_library.tools.find(tool => tool.tool_id === 'host_pipe')
  assert.equal(pipeline.kind, 'pipeline')
  assert.equal(pipeline.steps[0].version, 1)
  assert.equal(published.value.tool_library.available_pipelines.some(tool => tool.tool_id === 'host_pipe'), true)
  const grants = await host.call('setToolGrants', { sessionId: 'session-pm-a', tool_id: 'host_pipe', employee_uids: ['E0002'] })
  assert.equal(grants.ok, true, JSON.stringify(grants.error ?? null))
  assert.deepEqual(grants.value.tool_library.tools.find(tool => tool.tool_id === 'host_pipe').granted_employee_uids, ['E0002'])
  const deniedGrants = await host.call('setToolGrants', { sessionId: 'session-pm-b', tool_id: 'host_pipe', employee_uids: ['E0001'] })
  assert.equal(deniedGrants.ok, false)
  assert.equal(deniedGrants.error.code, 'superteam/not-primary-pm')
  const readOnly = await host.call('getToolLibrary', { sessionId: 'session-pm-b' })
  assert.equal(readOnly.ok, true)
  assert.equal(readOnly.value.tools.some(tool => tool.tool_id === 'host_pipe' && tool.kind === 'pipeline'), true)
  assert.deepEqual(readOnly.value.tools.find(tool => tool.tool_id === 'host_pipe').granted_employee_uids, ['E0002'])
  assert.equal(readOnly.value.available_for_steps.length, 1)

  const disabled = await host.call('setToolEnabled', { sessionId: 'session-pm-a', tool_id: 'host_pipe', enabled: false })
  assert.equal(disabled.ok, true, JSON.stringify(disabled.error ?? null))
  assert.equal(disabled.value.tool_library.tools.find(tool => tool.tool_id === 'host_pipe').status, 'disabled')
  const nextDraft = await host.call('saveToolDraft', { ...pipelinePayload, description: 'Host pipeline v2.' })
  assert.equal(nextDraft.ok, true, JSON.stringify(nextDraft.error ?? null))
  assert.equal(nextDraft.value.tool_library.drafts[0].version, 2)
  assert.equal(nextDraft.value.tool_library.drafts[0].has_published, true)
  const deleted = await host.call('deleteToolDraft', { sessionId: 'session-pm-a', tool_id: 'host_pipe' })
  assert.equal(deleted.ok, true, JSON.stringify(deleted.error ?? null))
  assert.equal(deleted.value.tool_library.drafts.length, 0)
})

test('Host document RPCs expose the library read-only and keep writes in the primary PM panel', async (t) => {
  const host = await makeHost(t)
  assert.equal((await host.call('bind', { sessionId: 'session-pm-a' })).ok, true)
  const created = await host.call('saveDocument', {
    sessionId: 'session-pm-a',
    owner_uid: 'E0002',
    folder_id: '',
    title: 'Host 文档',
    content: 'Host 正文',
  })
  assert.equal(created.ok, true, JSON.stringify(created.error ?? null))
  assert.equal(created.value.document.owner_uid, 'E0002')
  const documentId = created.value.document.id
  const createdCounts = await host.call('getTabCounts', { sessionId: 'session-pm-a' })
  assert.equal(createdCounts.ok, true, JSON.stringify(createdCounts.error ?? null))
  assert.equal(createdCounts.value.documents, 1)

  const library = await host.call('getDocumentLibrary', { sessionId: 'session-pm-b' })
  assert.equal(library.ok, true, JSON.stringify(library.error ?? null))
  assert.equal(library.value.documents.length, 1)
  assert.equal(library.value.documents[0].owner_uid, 'E0002')
  assert.equal('content' in library.value.documents[0], false)
  const detail = await host.call('getDocumentDetail', { sessionId: 'session-pm-b', document_id: documentId })
  assert.equal(detail.ok, true, JSON.stringify(detail.error ?? null))
  assert.equal(detail.value.document.content, 'Host 正文')

  const denied = await host.call('saveDocument', { sessionId: 'session-pm-b', document_id: documentId, title: '无权修改' })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'superteam/not-primary-pm')

  const saved = await host.call('saveDocument', { sessionId: 'session-pm-a', document_id: documentId, title: 'Host 改名', content: '新正文' })
  assert.equal(saved.ok, true, JSON.stringify(saved.error ?? null))
  assert.equal(saved.value.document.version, 2)
  const folder = await host.call('saveDocumentFolder', {
    sessionId: 'session-pm-a',
    owner_uid: 'E0002',
    name: 'Host 文件夹',
    parent_folder_id: '',
  })
  assert.equal(folder.ok, true, JSON.stringify(folder.error ?? null))
  assert.equal(folder.value.folder.owner_uid, 'E0002')
  const shared = await host.call('setDocumentShares', {
    sessionId: 'session-pm-a',
    document_id: documentId,
    employee_uids: ['E0003'],
  })
  assert.equal(shared.ok, true, JSON.stringify(shared.error ?? null))
  assert.equal(shared.value.document_library.documents[0].shared_with[0].employee_uid, 'E0003')
  const mailbox = await host.call('getMailboxView', { sessionId: 'session-pm-b' })
  assert.equal(mailbox.ok, true, JSON.stringify(mailbox.error ?? null))
  assert.equal(mailbox.value.employees.length, 6)
  assert.equal(mailbox.value.totals.total, 1)
  assert.equal(mailbox.value.totals.unread, 1)
  assert.equal(mailbox.value.totals.pending_ack, 0)
  assert.equal(mailbox.value.mail[0].type, 'doc_shared')
  assert.equal(mailbox.value.mail[0].employee_uid, 'E0003')
  assert.equal(mailbox.value.mail[0].employee_name, mailbox.value.employees.find(employee => employee.employee_uid === 'E0003').employee_name)
  assert.match(mailbox.value.mail[0].summary, /正文不放进邮件/)
  assert.equal(mailbox.value.mail[0].payload.document_id, documentId)
  assert.equal(mailbox.value.mail[0].payload.owner_uid, 'E0002')
  assert.equal(mailbox.value.mail[0].payload.version, 2)
  const mailboxCounts = await host.call('getTabCounts', { sessionId: 'session-pm-a' })
  assert.equal(mailboxCounts.ok, true, JSON.stringify(mailboxCounts.error ?? null))
  assert.equal(mailboxCounts.value.mail, 1)
  const deleted = await host.call('deleteDocument', { sessionId: 'session-pm-a', document_id: documentId })
  assert.equal(deleted.ok, true, JSON.stringify(deleted.error ?? null))
  const deletedCounts = await host.call('getTabCounts', { sessionId: 'session-pm-b' })
  assert.equal(deletedCounts.ok, true, JSON.stringify(deletedCounts.error ?? null))
  assert.equal(deletedCounts.value.documents, 0)
  const deletedFolder = await host.call('deleteDocumentFolder', { sessionId: 'session-pm-a', folder_id: folder.value.folder.id })
  assert.equal(deletedFolder.ok, true, JSON.stringify(deletedFolder.error ?? null))
})
