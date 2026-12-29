import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { manageTick, tickPrompt, tickTitle } from '../src/tick.mjs'

class FakeSchedule {
  constructor() {
    this.tasks = new Map()
    this.seq = 0
  }

  async create(request) {
    const id = `schedule-${++this.seq}`
    const entry = {
      id,
      kind: request.timing.kind,
      title: request.title,
      prompt: request.prompt,
      everySeconds: request.timing.every_seconds,
      scheduledAt: '2026-12-29T07:00:00.000Z',
      target: request.target,
      status: 'active',
      updatedAt: '2026-12-29T06:00:00.000Z',
    }
    this.tasks.set(id, entry)
    return { ...entry }
  }

  async view({ id }) {
    return this.tasks.has(id) ? { ...this.tasks.get(id) } : { id, code: 'schedule_not_found' }
  }

  async list({ active } = {}) {
    let items = [...this.tasks.values()]
    if (active !== undefined) items = items.filter(item => (item.status === 'active') === active)
    return { items: items.map(item => ({ ...item })), shown: items.length, total: items.length, limit: 500, offset: 0 }
  }

  async edit(request) {
    const task = this.tasks.get(request.id)
    if (!task) return { id: request.id, deleted: false, code: 'schedule_not_found' }
    if (request.action === 'delete') {
      this.tasks.delete(request.id)
      return { id: request.id, deleted: true }
    }
    if (request.action !== 'update') throw new Error('unexpected action')
    const patch = request.patch
    if (patch.title !== undefined) task.title = patch.title
    if (patch.prompt !== undefined) task.prompt = patch.prompt
    if (patch.timing !== undefined) {
      task.kind = patch.timing.kind
      task.everySeconds = patch.timing.every_seconds
    }
    if (patch.target !== undefined) task.target = patch.target
    if (patch.active !== undefined) task.status = patch.active ? 'active' : 'paused'
    task.updatedAt = '2026-12-29T06:01:00.000Z'
    return { ...task }
  }
}

async function makeStore(t, sessionId = 'session-pm-a') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-tick-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId })
  return { root, store }
}

test('tick prompt is a silent background check-in that forbids self-scheduling', () => {
  const prompt = tickPrompt('demo', 'session-pm-a')
  assert.match(prompt, /^\[Superteam tick\]/)
  assert.match(prompt, /superteam_status/)
  assert.match(prompt, /do not output "NO_WORK"/)
  assert.match(prompt, /Never call superteam_tick from a tick message/)
  assert.match(prompt, /NOT a new user assignment/)
  assert.equal(tickTitle('demo'), 'Superteam tick · demo')
})

test('ensure creates exactly one schedule for the primary PM session and updates it in place', async (t) => {
  const { root, store } = await makeStore(t)
  const schedule = new FakeSchedule()
  const first = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'ensure' } })
  assert.equal(first.every_minutes, 60)
  assert.equal(first.every_seconds, 3600)
  assert.equal(first.target_session_id, 'session-pm-a')
  assert.equal(schedule.tasks.size, 1)
  const created = [...schedule.tasks.values()][0]
  assert.equal(created.title, tickTitle(path.basename(root)))
  assert.equal(created.target.kind, 'session')
  assert.equal(created.target.sessionId, 'session-pm-a')
  assert.equal(created.everySeconds, 3600)
  assert.match(created.prompt, /\[Superteam tick\]/)

  const second = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'ensure', every_minutes: 30 } })
  assert.equal(schedule.tasks.size, 1)
  assert.equal(second.schedule_id, first.schedule_id)
  assert.equal(second.every_minutes, 30)
  assert.equal([...schedule.tasks.values()][0].everySeconds, 1800)

  const status = await store.status({ sessionId: 'session-pm-a' })
  assert.equal(status.office.tick.scheduleId, first.schedule_id)
  assert.equal(status.office.tick.everySeconds, 1800)
})

test('status, pause, resume, and disable control the same recurring tick', async (t) => {
  const { store } = await makeStore(t)
  const schedule = new FakeSchedule()
  const initial = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'status' } })
  assert.equal(initial.schedule, null)
  assert.equal(initial.default_every_minutes, 60)

  const created = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'ensure', every_minutes: 15 } })
  const paused = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'pause' } })
  assert.equal(paused.schedule_id, created.schedule_id)
  assert.equal(paused.status, 'paused')
  const pausedView = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'status' } })
  assert.equal(pausedView.schedule.status, 'paused')
  assert.equal(pausedView.schedule.every_seconds, 900)

  const resumed = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'ensure' } })
  assert.equal(resumed.schedule_id, created.schedule_id)
  assert.equal(resumed.every_minutes, 15)
  assert.equal([...schedule.tasks.values()][0].status, 'active')

  const removed = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'disable' } })
  assert.equal(removed.removed, true)
  assert.equal(schedule.tasks.size, 0)
  const after = await store.status({ sessionId: 'session-pm-a' })
  assert.equal(after.office.tick, null)
})

test('a secondary session cannot create the long-term tick', async (t) => {
  const { store } = await makeStore(t, 'session-pm-a')
  await store.status({ sessionId: 'session-pm-b' })
  const schedule = new FakeSchedule()
  await assert.rejects(
    () => manageTick({ schedule, store, sessionId: 'session-pm-b', args: { action: 'ensure' } }),
    (error) => /long-term PM session/.test(error.message),
  )
  assert.equal(schedule.tasks.size, 0)
})

test('after explicit adoption, ensure retargets the existing schedule instead of duplicating it', async (t) => {
  const { store } = await makeStore(t, 'session-pm-a')
  const schedule = new FakeSchedule()
  const created = await manageTick({ schedule, store, sessionId: 'session-pm-a', args: { action: 'ensure', every_minutes: 45 } })
  const adopted = await store.adoptSession({ sessionId: 'session-pm-b', confirm: true })
  assert.equal(adopted.adopted, true)
  const retargeted = await manageTick({ schedule, store, sessionId: 'session-pm-b', args: { action: 'ensure' } })
  assert.equal(schedule.tasks.size, 1)
  assert.equal(retargeted.schedule_id, created.schedule_id)
  assert.equal([...schedule.tasks.values()][0].target.sessionId, 'session-pm-b')
  assert.equal([...schedule.tasks.values()][0].everySeconds, 2700)
})
