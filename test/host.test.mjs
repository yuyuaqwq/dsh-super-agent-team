import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply as applyHost } from '../index.js'
import { TeamStore } from '../src/team-store.mjs'
import { cloneBuiltinTemplates } from '../src/team-templates.mjs'

async function makeHost(t, { preset = 'superteam', presetForSession = null, schedule = null, liveSessions = null, withWorkspaceRegistry = true, subagents = null } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-test-'))
  const templateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-templates-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  t.after(() => fs.rm(templateDirectory, { recursive: true, force: true }))
  const templateFile = path.join(templateDirectory, 'templates.json')

  const renamed = []
  const injected = []
  const cancelled = []
  let liveIds = liveSessions ? new Set(liveSessions) : null
  const workspaceEntries = []
  const workspaceRegistry = {
    list: () => workspaceEntries.map((entry) => entry.workspace),
    get: (id) => workspaceEntries.find((entry) => entry.workspace.id === id)?.workspace,
    resolveBySession: (sessionId) => workspaceEntries.find((entry) => entry.workspace.sessionIds?.includes(sessionId))?.workspace,
    environments: {
      mainDirectory: (environmentId) => {
        const entry = workspaceEntries.find((candidate) => candidate.workspace.defaultEnvironmentId === environmentId)
        if (!entry) throw new Error(`unknown environment: ${environmentId}`)
        return entry.root
      },
    },
  }
  const services = {
    schedule,
    subagents,
    agentPresets: { presetForSession: presetForSession ?? (() => preset) },
    sessionTitle: { rename: (session, title) => renamed.push({ session, title }) },
    workspaceRegistry: withWorkspaceRegistry ? workspaceRegistry : undefined,
  }
  let rpcHandler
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
        status: 'idle',
        cancel: (cause) => cancelled.push({ sessionId, cause }),
        whenIdle: async () => {},
        inject: (message) => injected.push({ sessionId, message }),
      }),
    },
    workingDirectory: { ensure: async () => root },
    effect: (effect) => effect(),
    get: (name) => services[name],
  }
  applyHost(ctx, { templateFile, wakeScan: false })

  return {
    root,
    templateFile,
    renamed,
    injected,
    cancelled,
    store: new TeamStore(root),
    call: (endpoint, payload = {}) => rpcHandler(endpoint, payload),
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
  }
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
    charter: '制定方案并明确风险。',
    assignable: true,
    model: { provider: 'commandcode', model: 'moonshotai/Kimi-K3.2-Flash' },
    clear_model: false,
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.value.panel.roles.find((role) => role.role === 'planner').name, '主策划')
  assert.equal(saved.value.panel.roles.find((role) => role.role === 'planner').model.model, 'moonshotai/Kimi-K3.2-Flash')
})

test('Host write routes reject secondary sessions and the wrong preset', async (t) => {
  const secondary = await makeHost(t)
  await secondary.store.status({ sessionId: 'session-pm-a' })

  const denied = await secondary.call('saveRole', {
    sessionId: 'session-pm-b',
    role: 'planner',
    name: 'Planner',
    charter: 'Plan work.',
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

test('Host getRoleDetail is read-only before initialization and from secondary or other-preset sessions', async (t) => {
  const host = await makeHost(t, { preset: 'default' })
  const empty = await host.call('getRoleDetail', { sessionId: 'reader', role: 'planner' })
  assert.equal(empty.ok, true)
  assert.equal(empty.value.initialized, false)
  await assert.rejects(() => fs.access(path.join(host.root, '.super-team')))
  await host.store.status({ sessionId: 'session-pm-a' })
  const officeFile = path.join(host.root, '.super-team', 'office.json')
  const before = await fs.readFile(officeFile, 'utf8')
  const detail = await host.call('getRoleDetail', { sessionId: 'secondary', role: 'planner', records_limit: 1, memory_limit: 20 })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.role.role, 'planner')
  assert.equal(detail.value.records.limit, 1)
  assert.equal(detail.value.memory.content.length, 20)
  assert.equal(detail.value.memory.has_more, true)
  assert.equal(await fs.readFile(officeFile, 'utf8'), before)
  assert.deepEqual(host.renamed, [])
  const unknown = await host.call('getRoleDetail', { sessionId: 'secondary', role: 'missing' })
  assert.equal(unknown.error.code, 'superteam/unknown-role')
  const invalid = await host.call('getRoleDetail', { sessionId: 'secondary', role: 'planner', memory_offset: -1 })
  assert.equal(invalid.error.code, 'superteam/invalid-args')
})

test('Host deleteRole applies existing preset and PM permissions and returns the updated panel', async (t) => {
  const host = await makeHost(t)
  await host.store.status({ sessionId: 'session-pm-a' })
  const secondary = await host.call('deleteRole', { sessionId: 'session-pm-b', role: 'planner' })
  assert.equal(secondary.ok, false)
  assert.equal(secondary.error.code, 'superteam/not-primary-pm')
  const pm = await host.call('deleteRole', { sessionId: 'session-pm-a', role: 'pm' })
  assert.equal(pm.error.code, 'superteam/role-protected')
  const deleted = await host.call('deleteRole', { sessionId: 'session-pm-a', role: 'planner' })
  assert.equal(deleted.ok, true)
  assert.deepEqual(deleted.value.deleted, { action: 'delete', role: 'planner', default_steps: ['developer', 'tester', 'auditor'] })
  assert.equal(deleted.value.panel.roles.some(role => role.role === 'planner'), false)
  assert.equal(deleted.value.panel.can_write, true)
  await fs.access(path.join(host.root, '.super-team', 'roles', 'planner', 'memory.md'))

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
  const detail = await host.call('getRoleDetail', { sessionId: 'secondary', role: 'developer' })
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
    const state = await fs.readFile(path.join(root, '.super-team', 'state.json'), 'utf8').catch(() => null)
    const office = await fs.readFile(path.join(root, '.super-team', 'office.json'), 'utf8').catch(() => null)
    return { state, office }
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
    const state = await fs.readFile(path.join(root, '.super-team', 'state.json'), 'utf8').catch(() => null)
    const office = await fs.readFile(path.join(root, '.super-team', 'office.json'), 'utf8').catch(() => null)
    return { state, office }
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
  const ledger = path.join(host.root, '.super-team')
  const before = await Promise.all(['config.json', 'state.json', 'office.json', 'BOARD.md'].map(async (name) => {
    return fs.readFile(path.join(ledger, name), 'utf8')
  }))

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

  const detail = await host.call('getTeamRoleDetail', {
    workspace_id: 'ws-a',
    sessionId: 'session-pm-a',
    role: 'developer',
    records_limit: 1,
    memory_limit: 20,
  })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.role.role, 'developer')
  assert.equal(detail.value.records.limit, 1)
  assert.equal(detail.value.memory.content.length, 20)
  assert.equal(detail.value.memory.has_more, true)

  const after = await Promise.all(['config.json', 'state.json', 'office.json', 'BOARD.md'].map(async (name) => {
    return fs.readFile(path.join(ledger, name), 'utf8')
  }))
  assert.deepEqual(after, before)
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
  await fs.writeFile(path.join(host.root, '.super-team', 'state.json'), '{broken', 'utf8')

  const listed = await host.call('listTeams', {})
  assert.equal(listed.ok, true)
  assert.deepEqual(listed.value.teams, [])
  assert.equal(listed.value.errors.length, 1)
  assert.equal(listed.value.errors[0].workspace_id, 'ws-broken')
  assert.match(listed.value.errors[0].message, /JSON|parse|Unexpected|invalid/i)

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
    charter: '策划职责。',
    assignable: true,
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

  const before = await host.call('getRoleChat', { sessionId: 'session-pm-a', role: 'tester' })
  assert.equal(before.ok, true)
  assert.equal(before.value.chat, null)
  assert.equal(before.value.workspace_id, 'ws-a')

  const bound = await host.call('bindRoleChat', { sessionId: 'role-chat-session', role: 'tester' })
  assert.equal(bound.ok, true)
  assert.equal(bound.value.created, true)
  assert.equal(bound.value.chat.role, 'tester')
  assert.equal(bound.value.chat.session_id, 'role-chat-session')
  assert.match(bound.value.chat.title, /（测试 \/ 验收） · /)
  assert.equal(bound.value.title.applied, true)
  assert.equal(host.renamed.length, 1)
  assert.equal(host.renamed[0].title, bound.value.chat.title)
  assert.equal(host.injected.length, 1)
  assert.equal(host.injected[0].sessionId, 'role-chat-session')
  const injectedText = host.injected[0].message.content[0].text
  assert.match(injectedText, /【岗位直聊绑定】/)
  assert.match(injectedText, /测试 \/ 验收/)
  assert.match(injectedText, /superteam_role_chat\(action="read"\)/)
  assert.match(injectedText, /不要声称已经打断、接管或取消了它/)
  assert.match(injectedText, /只能留言/)

  const after = await host.call('getRoleChat', { workspace_id: 'ws-a', role: 'tester' })
  assert.equal(after.ok, true)
  assert.equal(after.value.chat.session_id, 'role-chat-session')
  assert.equal(after.value.workspace_id, 'ws-a')

  const wrongPreset = await host.call('bindRoleChat', { sessionId: 'session-pm-a', role: 'developer' })
  assert.equal(wrongPreset.ok, false)
  assert.equal(wrongPreset.error.code, 'superteam/wrong-preset')
  const pmRole = await host.call('bindRoleChat', { sessionId: 'role-chat-session', role: 'pm' })
  assert.equal(pmRole.ok, false)
  assert.equal(pmRole.error.code, 'superteam/role-chat-pm')
  await fs.access(path.join(host.root, '.super-team', 'roles', 'tester', 'chat.json'))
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

  const busy = await host.call('getRoleChat', { workspace_id: 'ws-a', role: 'developer' })
  assert.equal(busy.ok, true)
  assert.equal(busy.value.activity.working, true)
  const blockedBind = await host.call('bindRoleChat', { sessionId: 'chat-role', role: 'developer' })
  assert.equal(blockedBind.ok, false)
  assert.equal(blockedBind.error.code, 'superteam/role-chat-busy')

  const left = await host.call('leaveRoleMessage', { workspace_id: 'ws-a', role: 'developer', content: '收工后看看这个按钮流程。' })
  assert.equal(left.ok, true)
  assert.equal(left.value.pending_message_count, 1)

  await host.store.complete({
    sessionId: 'session-pm-a',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Implemented.',
    evidence: 'Local test passed.',
  })
  const bound = await host.call('bindRoleChat', { sessionId: 'chat-role', role: 'developer' })
  assert.equal(bound.ok, true)
  const unread = await host.store.consumeRoleChatMessages({ role: 'developer', sessionId: 'chat-role' })
  assert.equal(unread.count, 1)
  assert.match(unread.items[0].content, /按钮流程/)
  const free = await host.call('getRoleChat', { workspace_id: 'ws-a', role: 'developer' })
  assert.equal(free.value.activity.working, false)
  assert.equal(free.value.pending_message_count, 0)
})

test('Host role codename/wake settings and forced meeting interrupt an autonomous seat step', async (t) => {
  const host = await makeHost(t, {
    presetForSession: (session) => session.id === 'seat-tester' ? 'superteam-worker' : 'superteam',
  })
  await host.store.status({ sessionId: 'session-pm-a' })
  const workspace = host.addWorkspace('ws-a', host.root, 'Team A')
  workspace.sessionIds.push('session-pm-a', 'seat-tester')
  await host.store.bindRoleChat({ role: 'tester', sessionId: 'seat-tester' })
  const initialCodenames = (await host.store.panelSnapshot({})).roles.map((role) => role.codename)
  const chosenCodename = ['青禾', '北辰', '小满', '南枝', '知夏', '云杉'].find((name) => !initialCodenames.includes(name))
  assert.ok(chosenCodename)

  const saved = await host.call('saveRole', {
    sessionId: 'session-pm-a',
    role: 'tester',
    name: '测试 / 验收',
    codename: chosenCodename,
    charter: '独立验证验收标准并给出真实证据。',
    assignable: true,
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  assert.equal(saved.ok, true)
  const savedRole = saved.value.panel.roles.find((role) => role.role === 'tester')
  assert.equal(savedRole.codename, chosenCodename)
  assert.equal(savedRole.wake.enabled, true)
  assert.equal(savedRole.wake.every_minutes, 15)
  const chat = await host.call('getRoleChat', { workspace_id: 'ws-a', role: 'tester' })
  assert.ok(chat.value.chat.title.startsWith(`${chosenCodename}（测试 / 验收） · `))

  await host.store.taskCreate({
    sessionId: 'session-pm-a',
    title: 'Autonomous acceptance',
    objective: 'Let the tester seat verify.',
    acceptance: 'Evidence is real.',
    steps: ['tester'],
  })
  await assert.rejects(() => host.store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' }), (error) => error.code === 'AUTONOMOUS_ROLE')
  const seatClaim = await host.store.roleClaim({ role: 'tester', sessionId: 'seat-tester' })
  assert.equal(seatClaim.kind, 'work')
  assert.match(seatClaim.instruction, /superteam_role_work\(action="complete"/)
  const busy = await host.call('getRoleChat', { workspace_id: 'ws-a', role: 'tester' })
  assert.equal(busy.value.activity.working, true)
  assert.equal(busy.value.activity.current_tasks[0].active_worker.claimant, 'role-seat')

  const left = await host.call('leaveRoleMessage', { workspace_id: 'ws-a', role: 'tester', content: '会议前先把这个验收点核对完。' })
  assert.equal(left.ok, true)
  const unconfirmed = await host.call('forceRoleMeeting', { workspace_id: 'ws-a', role: 'tester', confirm: false })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.error.code, 'superteam/confirmation-required')
  const forced = await host.call('forceRoleMeeting', { workspace_id: 'ws-a', role: 'tester', confirm: true })
  assert.equal(forced.ok, true)
  assert.equal(forced.value.interrupted, true)
  assert.equal(forced.value.cancellation.method, 'seat-cancel')
  assert.equal(host.cancelled.length, 1)
  assert.equal(host.cancelled[0].sessionId, 'seat-tester')

  const state = await host.store.panelSnapshot({})
  assert.equal(state.tasks[0].status, 'needs_human')
  const after = await host.call('getRoleChat', { workspace_id: 'ws-a', role: 'tester' })
  assert.equal(after.value.activity.working, false)
  await assert.rejects(() => host.store.roleComplete({
    role: 'tester',
    sessionId: 'seat-tester',
    task_id: 'T0001',
    token: seatClaim.token,
    outcome: 'done',
    summary: 'Late completion must fail.',
    evidence: 'none',
  }), (error) => error.code === 'NOT_ROLE_SEAT_CLAIM')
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
  await host.store.bindRoleChat({ role: 'developer', sessionId: 'chat-dev' })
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
  const forced = await host.call('forceRoleMeeting', { workspace_id: 'ws-a', role: 'developer', confirm: true })
  assert.equal(forced.ok, true)
  assert.equal(forced.value.cancellation.method, 'subagent-interrupt')
  assert.deepEqual(interrupted, ['child-worker-1'])
  assert.equal((await host.store.panelSnapshot({})).tasks[0].status, 'needs_human')
  await fs.access(path.join(host.root, '.super-team', 'state.json'))
})
