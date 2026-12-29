import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply as applyHost } from '../index.js'
import { TeamStore } from '../src/team-store.mjs'

async function makeHost(t, { preset = 'superteam', schedule = null } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-host-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))

  const renamed = []
  const services = {
    schedule,
    agentPresets: { presetForSession: () => preset },
    sessionTitle: { rename: (session, title) => renamed.push({ session, title }) },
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
      get: (sessionId) => ({ session: { id: sessionId } }),
    },
    workingDirectory: { ensure: async () => root },
    effect: (effect) => effect(),
    get: (name) => services[name],
  }
  applyHost(ctx)

  return {
    root,
    renamed,
    store: new TeamStore(root),
    call: (endpoint, payload = {}) => rpcHandler(endpoint, payload),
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
