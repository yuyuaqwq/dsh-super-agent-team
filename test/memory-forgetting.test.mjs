import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { readEvents } from './storage-helpers.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-memory-forget-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

test('timestamped work lessons are auto-forgotten past the entry cap while curated notes survive', async (t) => {
  const { root, store } = await makeStore(t)
  const configured = await store.configureSettings({ sessionId: 'pm-session', memory_max_entries: 5, memory_retention_days: 0 })
  assert.equal(configured.settings.memoryMaxEntries, 5)
  assert.equal(configured.settings.memoryRetentionDays, 0)
  for (let index = 1; index <= 4; index += 1) {
    await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'append', content: `lesson ${index}` })
  }
  const memory = await store.ledger.readEmployeeMemory('E0004')
  await store.ledger.replaceEmployeeMemory(
    'E0004',
    `${memory.content}\n## 长期约定\n- 不自动删除的约定 X\n`,
    { historyLimit: 5, organized: false },
  )
  for (let index = 5; index <= 7; index += 1) {
    await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'append', content: `lesson ${index}` })
  }
  const after = (await store.ledger.readEmployeeMemory('E0004')).content
  assert.match(after, /# Employee memory —/)
  assert.match(after, /不自动删除的约定 X/)
  assert.doesNotMatch(after, /lesson 1\b/)
  assert.doesNotMatch(after, /lesson 2\b/)
  assert.match(after, /lesson 3\b/)
  assert.match(after, /lesson 7\b/)
  assert.ok((await store.ledger.readEmployeeMemoryHistory('E0004')).length >= 1, 'pruned memory must be snapshotted into history')
  const events = await readEvents(root)
  assert.ok(events.some(event => event.event === 'employee_memory_forgotten' && event.employeeUid === 'E0004' && event.overflow > 0))
})

test('expired timestamped work lessons are forgotten on append but curated memory stays', async (t) => {
  const { root, store } = await makeStore(t)
  await store.configureSettings({ sessionId: 'pm-session', memory_max_entries: 40, memory_retention_days: 30 })
  const header = (await store.ledger.readEmployeeMemory('E0004')).content.split('\n').slice(0, 4).join('\n')
  await store.ledger.replaceEmployeeMemory(
    'E0004',
    `${header}\n- [2020-01-01T00:00:00.000Z] [T0001] ancient lesson\n## 长期约定\n- keep this convention\n`,
    { historyLimit: 5, organized: false },
  )
  await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'append', content: 'fresh lesson' })
  const after = (await store.ledger.readEmployeeMemory('E0004')).content
  assert.doesNotMatch(after, /ancient lesson/)
  assert.match(after, /keep this convention/)
  assert.match(after, /fresh lesson/)
  const events = await readEvents(root)
  assert.ok(events.some(event => event.event === 'employee_memory_forgotten' && event.expired > 0))
})

test('PM can explicitly forget matching bullet entries without touching headers or other notes', async (t) => {
  const { store } = await makeStore(t)
  await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'append', content: 'forget-me old lesson' })
  await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'append', content: 'keep-me lesson' })
  const before = await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'read', full: true })
  const forgotten = await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'forget', query: 'forget-me' })
  assert.equal(forgotten.action, 'forget')
  assert.equal(forgotten.removed, 1)
  const after = await store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'read', full: true })
  assert.ok(after.chars < before.chars)
  assert.match(after.content, /# Employee memory —/)
  assert.doesNotMatch(after.content, /forget-me/)
  assert.match(after.content, /keep-me lesson/)
  await assert.rejects(
    () => store.memory({ sessionId: 'pm-session', employee_uid: 'E0004', action: 'forget', query: 'nothing-matches-this' }),
    (error) => error.code === 'MEMORY_NOT_FOUND',
  )
})
