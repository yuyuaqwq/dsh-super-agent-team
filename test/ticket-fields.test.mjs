import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from '../src/team-store.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-ticket-fields-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function taskInput(overrides = {}) {
  return {
    title: 'Custom field task',
    objective: 'Track custom fields.',
    acceptance: 'Custom values persist.',
    steps: ['developer'],
    ...overrides,
  }
}

function rejectsWith(promise, code) {
  return assert.rejects(promise, (error) => error instanceof TeamError && error.code === code)
}

async function defineStandardFields(store) {
  await store.saveTicketField({ sessionId: 'pm-session', key: 'customer_note', label: '客户说明', type: 'text', description: '给客户看的补充信息' })
  await store.saveTicketField({ sessionId: 'pm-session', key: 'tier', label: '客户层级', type: 'select', options: ['A', 'B', 'C'] })
  await store.saveTicketField({ sessionId: 'pm-session', key: 'points', label: '分值', type: 'number' })
  await store.saveTicketField({ sessionId: 'pm-session', key: 'due', label: '截止日期', type: 'date' })
  await store.saveTicketField({ sessionId: 'pm-session', key: 'flagged', label: '需关注', type: 'checkbox' })
}

test('custom field definitions and values flow through create, update, snapshots and detail', async (t) => {
  const { root, store } = await makeStore(t)
  await defineStandardFields(store)

  const listed = await store.listTicketFields()
  assert.deepEqual(listed.fields.map(field => `${field.key}:${field.type}`), [
    'customer_note:text',
    'tier:select',
    'points:number',
    'due:date',
    'flagged:checkbox',
  ])
  const selectField = listed.fields.find(field => field.key === 'tier')
  assert.deepEqual(selectField.options, ['A', 'B', 'C'])
  assert.equal(selectField.description, '')

  const created = await store.taskCreate(taskInput({
    custom_fields: {
      customer_note: '  重点客户跟进  ',
      tier: 'A',
      points: 12.5,
      due: '2027-01-31',
      flagged: true,
    },
  }))
  assert.deepEqual(created.custom_fields, {
    customer_note: '重点客户跟进',
    tier: 'A',
    points: 12.5,
    due: '2027-01-31',
    flagged: true,
  })

  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.ticket_fields.map(field => field.key), ['customer_note', 'tier', 'points', 'due', 'flagged'])
  let task = panel.tasks.find(item => item.id === created.task_id)
  assert.deepEqual(task.custom_fields, created.custom_fields)

  let detail = await store.ticketDetail({ task_id: created.task_id })
  assert.deepEqual(detail.ticket.custom_fields, created.custom_fields)
  assert.deepEqual(detail.ticket_fields, panel.ticket_fields)

  const storedFile = JSON.parse(await fs.readFile(path.join(root, '.super-team', 'ticket-fields.json'), 'utf8'))
  assert.equal(storedFile.schemaVersion, 1)
  assert.deepEqual(storedFile.fields.map(field => field.key), ['customer_note', 'tier', 'points', 'due', 'flagged'])

  const updated = await store.taskUpdate({
    sessionId: 'pm-session',
    task_id: created.task_id,
    expected_revision: task.revision,
    custom_fields: {
      customer_note: '改为普通跟进',
      tier: 'C',
      flagged: null,
    },
  })
  assert.equal(updated.updated, true)
  assert.deepEqual(updated.fields, ['custom_fields'])
  assert.deepEqual(updated.custom_fields, {
    customer_note: '改为普通跟进',
    tier: 'C',
    points: 12.5,
    due: '2027-01-31',
  })

  const diskTask = JSON.parse(await fs.readFile(path.join(root, '.super-team', 'tasks', created.task_id, 'task.json'), 'utf8'))
  assert.deepEqual(diskTask.custom_fields, updated.custom_fields)

  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  task = panel.tasks.find(item => item.id === created.task_id)
  assert.equal(task.revision, updated.revision)
  assert.deepEqual(task.custom_fields, updated.custom_fields)

  const unchanged = await store.taskUpdate({
    sessionId: 'pm-session',
    task_id: created.task_id,
    expected_revision: updated.revision,
    custom_fields: { tier: 'C' },
  })
  assert.equal(unchanged.updated, false)
  assert.equal(unchanged.revision, updated.revision)
  assert.deepEqual(unchanged.fields, [])

  await rejectsWith(store.taskUpdate({
    sessionId: 'pm-session',
    task_id: created.task_id,
    expected_revision: updated.revision - 1,
    custom_fields: { tier: 'B' },
  }), 'TASK_STALE_REVISION')

  detail = await store.ticketDetail({ task_id: created.task_id })
  assert.equal(detail.ticket.custom_fields.tier, 'C')
})

test('custom field validation rejects bad definitions, unknown keys and bad values', async (t) => {
  const { root, store } = await makeStore(t)
  const stored = path.join(root, '.super-team', 'ticket-fields.json')
  assert.equal(await fs.stat(stored).catch(() => null), null)

  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'Bad-Key', label: 'Bad', type: 'text' }), 'INVALID_ARGS')
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'ok', label: '', type: 'text' }), 'INVALID_ARGS')
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'ok', label: 'Ok', type: 'email' }), 'INVALID_ARGS')
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'ok', label: 'Ok', type: 'select' }), 'INVALID_ARGS')
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'ok', label: 'Ok', type: 'select', options: [] }), 'INVALID_ARGS')
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'ok', label: 'Ok', type: 'select', options: ['A', ' A '] }), 'INVALID_ARGS')
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'ok', label: 'Ok', type: 'text', description: 'x'.repeat(201) }), 'INVALID_ARGS')
  assert.equal(await fs.stat(stored).catch(() => null), null)

  const task = await store.taskCreate(taskInput())
  assert.deepEqual(task.custom_fields, {})

  await defineStandardFields(store)
  const text = await store.taskCreate(taskInput({ custom_fields: { customer_note: null } }))
  assert.deepEqual(text.custom_fields, {})
  await rejectsWith(store.taskCreate(taskInput({ custom_fields: { missing: 'x' } })), 'TICKET_FIELD_UNKNOWN')
  const invalidValues = [
    { customer_note: 42 },
    { customer_note: '   ' },
    { customer_note: 'x'.repeat(2001) },
    { tier: 'D' },
    { tier: 1 },
    { points: '12.5' },
    { points: Number.NaN },
    { points: Number.POSITIVE_INFINITY },
    { due: '2027-02-30' },
    { due: '2027-1-1' },
    { due: '1899-12-31' },
    { flagged: 'true' },
    { flagged: 1 },
  ]
  for (const customFields of invalidValues) {
    await rejectsWith(store.taskCreate(taskInput({ custom_fields: customFields })), 'TICKET_FIELD_VALUE_INVALID')
  }
  await rejectsWith(store.taskCreate(taskInput({ custom_fields: [] })), 'TICKET_FIELD_VALUE_INVALID')
  await rejectsWith(store.taskCreate(taskInput({ custom_fields: null })), 'TICKET_FIELD_VALUE_INVALID')

  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  const current = panel.tasks.find(item => item.id === task.task_id)
  await rejectsWith(store.taskUpdate({
    sessionId: 'pm-session',
    task_id: task.task_id,
    expected_revision: current.revision,
    custom_fields: { tier: 'Z' },
  }), 'TICKET_FIELD_VALUE_INVALID')
  await rejectsWith(store.taskUpdate({
    sessionId: 'pm-session',
    task_id: task.task_id,
    expected_revision: current.revision,
    custom_fields: { missing: 'x' },
  }), 'TICKET_FIELD_UNKNOWN')
  const after = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(after.tasks.find(item => item.id === task.task_id).custom_fields, {})
})

test('field definition changes and deletion protect existing task values', async (t) => {
  const { store } = await makeStore(t)
  await store.saveTicketField({ sessionId: 'pm-session', key: 'tier', label: '客户层级', type: 'select', options: ['A', 'B'] })
  const task = await store.taskCreate(taskInput({ custom_fields: { tier: 'B' } }))
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  let current = panel.tasks.find(item => item.id === task.task_id)

  await rejectsWith(store.saveTicketField({
    sessionId: 'pm-session', key: 'tier', label: '客户层级', type: 'select', options: ['A'],
  }), 'TICKET_FIELD_INCOMPATIBLE')
  await rejectsWith(store.saveTicketField({
    sessionId: 'pm-session', key: 'tier', label: '客户层级', type: 'number',
  }), 'TICKET_FIELD_INCOMPATIBLE')
  await rejectsWith(store.deleteTicketField({ sessionId: 'pm-session', key: 'tier' }), 'TICKET_FIELD_IN_USE')
  await rejectsWith(store.deleteTicketField({ sessionId: 'pm-session', key: 'missing' }), 'TICKET_FIELD_NOT_FOUND')
  assert.equal((await store.listTicketFields()).fields.length, 1)

  const renamed = await store.saveTicketField({
    sessionId: 'pm-session', key: 'tier', label: '客户等级', type: 'select', options: ['A', 'B', 'C'], description: '续约等级',
  })
  assert.equal(renamed.created, false)
  assert.equal(renamed.field.label, '客户等级')
  assert.deepEqual(renamed.field.options, ['A', 'B', 'C'])

  const cleared = await store.taskUpdate({
    sessionId: 'pm-session',
    task_id: task.task_id,
    expected_revision: current.revision,
    custom_fields: { tier: null },
  })
  assert.deepEqual(cleared.custom_fields, {})
  const deleted = await store.deleteTicketField({ sessionId: 'pm-session', key: 'tier' })
  assert.equal(deleted.deleted, 'tier')
  assert.deepEqual(deleted.fields, [])
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.ticket_fields, [])
  assert.deepEqual(panel.tasks.find(item => item.id === task.task_id).custom_fields, {})
})

test('field writes require the primary PM and the field limit is enforced', async (t) => {
  const { store } = await makeStore(t)
  await rejectsWith(store.saveTicketField({ sessionId: 'other-session', key: 'tier', label: '层级', type: 'text' }), 'NOT_PRIMARY_PM')
  assert.equal((await store.listTicketFields()).fields.length, 0)

  for (let index = 0; index < 30; index += 1) {
    await store.saveTicketField({ sessionId: 'pm-session', key: `field_${index}`, label: `字段 ${index}`, type: 'text' })
  }
  await rejectsWith(store.saveTicketField({ sessionId: 'pm-session', key: 'field_30', label: '超出', type: 'text' }), 'TICKET_FIELD_LIMIT')
  await rejectsWith(store.deleteTicketField({ sessionId: 'other-session', key: 'field_0' }), 'NOT_PRIMARY_PM')
  assert.equal((await store.listTicketFields()).fields.length, 30)
})

test('malformed or duplicate ticket-fields files fail closed', async (t) => {
  const { root, store } = await makeStore(t)
  const file = path.join(root, '.super-team', 'ticket-fields.json')
  await fs.writeFile(file, '{bad json', 'utf8')
  await rejectsWith(store.listTicketFields(), 'TICKET_FIELDS_INVALID')
  await fs.writeFile(file, JSON.stringify({ schemaVersion: 2, fields: [] }), 'utf8')
  await rejectsWith(store.panelSnapshot({ sessionId: 'pm-session' }), 'TICKET_FIELDS_INVALID')
  await fs.writeFile(file, JSON.stringify({
    schemaVersion: 1,
    fields: [
      { key: 'tier', label: '层级', type: 'text', options: [], description: '' },
      { key: 'tier', label: '重复', type: 'text', options: [], description: '' },
    ],
  }), 'utf8')
  await rejectsWith(store.taskCreate(taskInput()), 'TICKET_FIELDS_INVALID')
  await fs.writeFile(file, JSON.stringify({
    schemaVersion: 1,
    fields: [{ key: 'tier', label: '层级', type: 'select', options: [], description: '' }],
  }), 'utf8')
  await rejectsWith(store.listTicketFields(), 'TICKET_FIELDS_INVALID')
})
