import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from '../src/team-store.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-task-views-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

test('saved task views persist filters and layout and show up in the panel snapshot', async (t) => {
  const { root, store } = await makeStore(t)
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.task_views, [])

  const first = await store.saveTaskView({
    sessionId: 'pm-session',
    name: 'Open bugs',
    layout: 'board',
    filters: { status: 'needs_human', type: 'bug', label: 'ui', query: 'crash' },
  })
  assert.equal(first.view.id, 'W0001')
  assert.equal(first.view.layout, 'board')
  assert.deepEqual(first.view.filters, { status: 'needs_human', type: 'bug', label: 'ui', query: 'crash' })
  assert.ok(first.view.created_at)

  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.task_views.length, 1)
  assert.equal(panel.task_views[0].name, 'Open bugs')

  const updated = await store.saveTaskView({
    sessionId: 'pm-session',
    name: 'open bugs',
    layout: 'list',
    filters: { status: 'pending' },
  })
  assert.equal(updated.view.id, 'W0001')
  assert.equal(updated.views.length, 1)
  assert.equal(updated.view.name, 'open bugs')
  assert.equal(updated.view.layout, 'list')
  assert.deepEqual(updated.view.filters, { status: 'pending', type: 'all', label: 'all', query: '' })

  const second = await store.saveTaskView({
    sessionId: 'pm-session',
    name: '待验收缺陷',
    layout: 'board',
    filters: {},
  })
  assert.equal(second.view.id, 'W0002')
  assert.deepEqual(second.view.filters, { status: 'all', type: 'all', label: 'all', query: '' })

  const raw = JSON.parse(await fs.readFile(path.join(root, '.super-team', 'task-views.json'), 'utf8'))
  assert.equal(raw.schemaVersion, 1)
  assert.equal(raw.views.length, 2)

  const deleted = await store.deleteTaskView({ sessionId: 'pm-session', view_id: 'W0001' })
  assert.equal(deleted.deleted, 'W0001')
  assert.equal(deleted.views.length, 1)
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.task_views.map(view => view.id), ['W0002'])
})

test('saved task views validate filters, limits and primary PM ownership', async (t) => {
  const { root, store } = await makeStore(t)
  const invalidArgs = (error) => error instanceof TeamError && error.code === 'INVALID_ARGS'
  await assert.rejects(() => store.saveTaskView({ sessionId: 'pm-session', name: '   ' }), invalidArgs)
  await assert.rejects(() => store.saveTaskView({ sessionId: 'pm-session', name: 'x', layout: 'kanban' }), invalidArgs)
  await assert.rejects(
    () => store.saveTaskView({ sessionId: 'pm-session', name: 'x', filters: { status: 'done' } }),
    invalidArgs,
  )
  await assert.rejects(
    () => store.saveTaskView({ sessionId: 'pm-session', name: 'x', filters: { type: 'story' } }),
    invalidArgs,
  )
  await assert.rejects(
    () => store.saveTaskView({ sessionId: 'pm-session', name: 'x', filters: { label: 'x'.repeat(41) } }),
    invalidArgs,
  )
  await assert.rejects(
    () => store.saveTaskView({ sessionId: 'pm-session', name: 'x', filters: { query: 5 } }),
    invalidArgs,
  )
  await assert.rejects(
    () => store.saveTaskView({ sessionId: 'other-session', name: 'x' }),
    (error) => error instanceof TeamError && error.code === 'NOT_PRIMARY_PM',
  )
  await assert.rejects(
    () => store.deleteTaskView({ sessionId: 'pm-session', view_id: 'W0009' }),
    (error) => error instanceof TeamError && error.code === 'TASK_VIEW_NOT_FOUND',
  )
  await assert.rejects(
    () => store.deleteTaskView({ sessionId: 'pm-session', view_id: 'bad-id' }),
    invalidArgs,
  )
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.task_views, [])

  const full = Array.from({ length: 50 }, (_, index) => ({
    id: `W${String(index + 1).padStart(4, '0')}`,
    name: `View ${index + 1}`,
    layout: 'list',
    filters: { status: 'all', type: 'all', label: 'all', query: '' },
  }))
  await fs.writeFile(
    path.join(root, '.super-team', 'task-views.json'),
    JSON.stringify({ schemaVersion: 1, views: full }),
    'utf8',
  )
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.task_views.length, 50)
  await assert.rejects(
    () => store.saveTaskView({ sessionId: 'pm-session', name: 'Overflow' }),
    (error) => error instanceof TeamError && error.code === 'TASK_VIEW_LIMIT',
  )
})

test('saved task views can be reordered by the primary PM', async (t) => {
  const { store } = await makeStore(t)
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await store.saveTaskView({ sessionId: 'pm-session', name, layout: 'list', filters: {} })
  }
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.task_views.map(view => view.name), ['Alpha', 'Beta', 'Gamma'])

  let moved = await store.moveTaskView({ sessionId: 'pm-session', view_id: 'W0003', direction: 'up' })
  assert.equal(moved.moved, true)
  assert.equal(moved.view.name, 'Gamma')
  assert.deepEqual(moved.views.map(view => view.id), ['W0001', 'W0003', 'W0002'])

  moved = await store.moveTaskView({ sessionId: 'pm-session', view_id: 'W0001', direction: 'up' })
  assert.equal(moved.moved, false)
  moved = await store.moveTaskView({ sessionId: 'pm-session', view_id: 'W0002', direction: 'down' })
  assert.equal(moved.moved, false)

  await assert.rejects(
    () => store.moveTaskView({ sessionId: 'pm-session', view_id: 'W0003', direction: 'sideways' }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.moveTaskView({ sessionId: 'pm-session', view_id: 'W0099', direction: 'up' }),
    (error) => error instanceof TeamError && error.code === 'TASK_VIEW_NOT_FOUND',
  )
  await assert.rejects(
    () => store.moveTaskView({ sessionId: 'other-session', view_id: 'W0003', direction: 'up' }),
    (error) => error instanceof TeamError && error.code === 'NOT_PRIMARY_PM',
  )

  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.task_views.map(view => view.id), ['W0001', 'W0003', 'W0002'])
})

test('reading an uninitialized workspace does not create a ledger for task views', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-task-views-empty-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  const panel = await store.panelSnapshot({ sessionId: 'reader' })
  assert.equal(panel.initialized, false)
  assert.equal('task_views' in panel, false)
  await assert.rejects(() => fs.access(path.join(root, '.super-team')))
})

test('saved task views persist typed custom field filters and validate them', async (t) => {
  const { root, store } = await makeStore(t)
  const fields = [
    { key: 'tier', label: '客户层级', type: 'select', options: ['A', 'B'] },
    { key: 'flagged', label: '需跟进', type: 'checkbox' },
    { key: 'score', label: '评分', type: 'number' },
    { key: 'due', label: '交付日期', type: 'date' },
    { key: 'note', label: '备注', type: 'text' },
  ]
  for (const field of fields) await store.saveTicketField({ sessionId: 'pm-session', ...field })

  const saved = await store.saveTaskView({
    sessionId: 'pm-session',
    name: 'Focused bugs',
    layout: 'board',
    filters: {
      status: 'needs_human',
      type: 'bug',
      label: 'ui',
      query: 'crash',
      custom_fields: { tier: 'A', flagged: true, score: 7.5, due: '2027-03-20', note: '  重点  ' },
    },
  })
  assert.deepEqual(saved.view.filters, {
    status: 'needs_human',
    type: 'bug',
    label: 'ui',
    query: 'crash',
    custom_fields: { tier: 'A', flagged: true, score: 7.5, due: '2027-03-20', note: '重点' },
  })
  const raw = JSON.parse(await fs.readFile(path.join(root, '.super-team', 'task-views.json'), 'utf8'))
  assert.deepEqual(raw.views[0].filters.custom_fields, { tier: 'A', flagged: true, score: 7.5, due: '2027-03-20', note: '重点' })

  const cleared = await store.saveTaskView({
    sessionId: 'pm-session',
    name: 'Focused bugs',
    layout: 'board',
    filters: { status: 'needs_human' },
  })
  assert.deepEqual(cleared.view.filters, { status: 'needs_human', type: 'all', label: 'all', query: '' })
  assert.equal('custom_fields' in cleared.view.filters, false)

  const ignored = await store.saveTaskView({
    sessionId: 'pm-session',
    name: 'Cleared conditions',
    filters: { custom_fields: { tier: null, flagged: '', note: '' } },
  })
  assert.equal('custom_fields' in ignored.view.filters, false)

  const invalidArgs = (error) => error instanceof TeamError && error.code === 'INVALID_ARGS'
  const invalid = [
    { custom_fields: [] },
    { custom_fields: 'tier:A' },
    { custom_fields: { missing: 'x' } },
    { custom_fields: { tier: 'C' } },
    { custom_fields: { flagged: 'true' } },
    { custom_fields: { score: '7' } },
    { custom_fields: { score: Number.NaN } },
    { custom_fields: { due: '2027-02-30' } },
    { custom_fields: { note: 42 } },
    { custom_fields: { note: '   ' } },
  ]
  for (const filters of invalid) {
    await assert.rejects(
      () => store.saveTaskView({ sessionId: 'pm-session', name: 'Bad field filter', filters }),
      invalidArgs,
    )
  }
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.task_views.map(view => [view.id, view.name]), [['W0001', 'Focused bugs'], ['W0002', 'Cleared conditions']])
  assert.equal('custom_fields' in panel.task_views[1].filters, false)
})

test('saved-view custom field filters protect definitions and stale conditions are ignored on read', async (t) => {
  const { root, store } = await makeStore(t)
  await store.saveTicketField({ sessionId: 'pm-session', key: 'channel', label: '渠道', type: 'select', options: ['web', 'email'] })
  await store.saveTicketField({ sessionId: 'pm-session', key: 'tier', label: '层级', type: 'select', options: ['A', 'B'] })
  await store.saveTicketField({ sessionId: 'pm-session', key: 'note', label: '备注', type: 'text' })
  const saved = await store.saveTaskView({
    sessionId: 'pm-session',
    name: 'Web only',
    filters: { custom_fields: { channel: 'web' } },
  })
  assert.deepEqual(saved.view.filters.custom_fields, { channel: 'web' })

  const incompatible = (error) => error instanceof TeamError && error.code === 'TICKET_FIELD_INCOMPATIBLE'
  const inUse = (error) => error instanceof TeamError && error.code === 'TICKET_FIELD_IN_USE'
  await assert.rejects(
    () => store.saveTicketField({ sessionId: 'pm-session', key: 'channel', label: '渠道', type: 'select', options: ['email'] }),
    (error) => incompatible(error) && /saved view W0001/.test(error.message),
  )
  await assert.rejects(
    () => store.deleteTicketField({ sessionId: 'pm-session', key: 'channel' }),
    (error) => inUse(error) && /saved view filters W0001/.test(error.message),
  )
  assert.deepEqual((await store.listTicketFields()).fields.find(field => field.key === 'channel').options, ['web', 'email'])

  const cleared = await store.saveTaskView({ sessionId: 'pm-session', name: 'Web only', filters: {} })
  assert.equal('custom_fields' in cleared.view.filters, false)
  const removed = await store.deleteTicketField({ sessionId: 'pm-session', key: 'channel' })
  assert.equal(removed.deleted, 'channel')

  await fs.writeFile(
    path.join(root, '.super-team', 'task-views.json'),
    JSON.stringify({
      schemaVersion: 1,
      views: [{
        id: 'W0002',
        name: 'Stale',
        layout: 'list',
        filters: {
          status: 'all',
          type: 'all',
          label: 'all',
          query: '',
          custom_fields: { tier: 'A', gone: 'x', invalidTier: 'Z', flagged: 'yes', note: '保留' },
        },
      }],
    }),
    'utf8',
  )
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  const stale = panel.task_views.find(view => view.id === 'W0002')
  assert.deepEqual(stale.filters.custom_fields, { tier: 'A', note: '保留' })
  const raw = JSON.parse(await fs.readFile(path.join(root, '.super-team', 'task-views.json'), 'utf8'))
  assert.deepEqual(raw.views[0].filters.custom_fields, { tier: 'A', gone: 'x', invalidTier: 'Z', flagged: 'yes', note: '保留' })
})
