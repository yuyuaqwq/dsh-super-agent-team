import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SharedViewLibrary } from '../src/shared-views.mjs'
import { TeamError, TeamStore } from '../src/team-store.mjs'

async function makeDir(t, prefix = 'superteam-shared-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

async function makeStore(root, sharedViewsFile) {
  const store = new TeamStore(root, { sharedViewsFile })
  await store.status({ sessionId: 'pm-session' })
  return store
}

function view(overrides = {}) {
  return {
    name: 'Focused bugs',
    layout: 'board',
    filters: {
      status: 'needs_human',
      type: 'bug',
      label: 'ui',
      query: 'crash',
      custom_fields: { tier: 'A', flagged: true, score: 7 },
    },
    ...overrides,
  }
}

test('shared view library publishes, overwrites by origin name, and removes only for its origin', async (t) => {
  const dir = await makeDir(t)
  const file = path.join(dir, 'superteam-shared-views.json')
  const rootA = await makeDir(t, 'superteam-project-a-')
  const rootB = await makeDir(t, 'superteam-project-b-')
  const library = new SharedViewLibrary({ file })
  assert.deepEqual(await library.list(), [])

  const first = await library.publish(view(), { originRoot: rootA, originProject: 'Team A' })
  assert.equal(first.created, true)
  assert.equal(first.view.id, 'S0001')
  assert.equal(first.view.name, 'Focused bugs')
  assert.equal(first.view.layout, 'board')
  assert.deepEqual(first.view.filters.custom_fields, { tier: 'A', flagged: true, score: 7 })
  assert.equal(first.view.origin_root, path.resolve(rootA))
  assert.equal(first.view.origin_project, 'Team A')
  assert.equal(first.views.length, 1)
  const raw = JSON.parse(await fs.readFile(file, 'utf8'))
  assert.equal(raw.schemaVersion, 1)
  assert.equal(raw.views[0].id, 'S0001')

  const updated = await library.publish(view({
    name: 'focused BUGS',
    layout: 'list',
    filters: { status: 'pending', custom_fields: { tier: 'B' } },
  }), { originRoot: rootA, originProject: 'Team A2' })
  assert.equal(updated.created, false)
  assert.equal(updated.view.id, 'S0001')
  assert.equal(updated.view.name, 'focused BUGS')
  assert.equal(updated.view.layout, 'list')
  assert.equal(updated.view.origin_project, 'Team A2')
  assert.deepEqual(updated.view.filters, { status: 'pending', type: 'all', label: 'all', query: '', custom_fields: { tier: 'B' } })
  assert.ok(updated.view.updated_at >= updated.view.created_at)
  assert.equal(updated.views.length, 1)

  await assert.rejects(
    () => library.publish(view({ name: 'Focused bugs' }), { originRoot: rootB, originProject: 'Team B' }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_NAME_TAKEN',
  )
  const second = await library.publish(view({ name: 'Team B view', filters: {} }), { originRoot: rootB, originProject: 'Team B' })
  assert.equal(second.view.id, 'S0002')
  assert.equal(second.views.length, 2)

  await assert.rejects(
    () => library.remove('S0001', { originRoot: rootB }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_FORBIDDEN',
  )
  await assert.rejects(
    () => library.remove('S0009', { originRoot: rootA }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_NOT_FOUND',
  )
  await assert.rejects(
    () => library.remove('bad-id', { originRoot: rootA }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => library.remove('S0001', {}),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_INVALID',
  )
  const removed = await library.remove('S0001', { originRoot: rootA })
  assert.equal(removed.removed.id, 'S0001')
  assert.deepEqual(removed.views.map(item => item.id), ['S0002'])
  assert.deepEqual((await library.list()).map(item => item.id), ['S0002'])

  await assert.rejects(
    () => library.publish(view({ name: '   ' }), { originRoot: rootA }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_INVALID',
  )
  await assert.rejects(
    () => library.publish(view({ layout: 'grid' }), { originRoot: rootA }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_INVALID',
  )
  await assert.rejects(
    () => library.publish(view({ filters: { custom_fields: { tier: { nested: true } } } }), { originRoot: rootA }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_INVALID',
  )
  await assert.rejects(
    () => library.publish(view(), {}),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_INVALID',
  )
})

test('shared view library fails closed on bad files and enforces its limit', async (t) => {
  const dir = await makeDir(t)
  const file = path.join(dir, 'superteam-shared-views.json')
  const library = new SharedViewLibrary({ file })
  const root = await makeDir(t, 'superteam-project-limit-')

  await fs.writeFile(file, '{bad json', 'utf8')
  await assert.rejects(() => library.list(), (error) => error instanceof TeamError && error.code === 'SHARED_VIEWS_INVALID')
  await fs.writeFile(file, JSON.stringify({ schemaVersion: 2, views: [] }), 'utf8')
  await assert.rejects(() => library.list(), (error) => error instanceof TeamError && error.code === 'SHARED_VIEWS_INVALID')
  await fs.writeFile(file, JSON.stringify({
    schemaVersion: 1,
    views: [{ id: 'S0001', name: 'No origin', layout: 'list', filters: {} }],
  }), 'utf8')
  await assert.rejects(() => library.list(), (error) => error instanceof TeamError && error.code === 'SHARED_VIEWS_INVALID')

  const full = Array.from({ length: 100 }, (_, index) => ({
    id: `S${String(index + 1).padStart(4, '0')}`,
    name: `View ${index + 1}`,
    layout: 'list',
    filters: { status: 'all', type: 'all', label: 'all', query: '' },
    origin_root: root,
    origin_project: 'Team Limit',
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
  }))
  await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, views: full }), 'utf8')
  assert.equal((await library.list()).length, 100)
  await assert.rejects(
    () => library.publish(view({ name: 'One too many' }), { originRoot: root, originProject: 'Team Limit' }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_LIMIT',
  )
})

test('projects share local views across workspaces with per-project field sanitizing and ownership', async (t) => {
  const dir = await makeDir(t)
  const sharedViewsFile = path.join(dir, 'superteam-shared-views.json')
  const rootA = await makeDir(t, 'superteam-shared-a-')
  const rootB = await makeDir(t, 'superteam-shared-b-')
  const storeA = await makeStore(rootA, sharedViewsFile)
  const storeB = await makeStore(rootB, sharedViewsFile)

  for (const field of [
    { key: 'tier', label: '层级', type: 'select', options: ['A', 'B'] },
    { key: 'flagged', label: '需跟进', type: 'checkbox' },
    { key: 'note', label: '备注', type: 'text' },
  ]) await storeA.saveTicketField({ sessionId: 'pm-session', ...field })
  // Project B defines tier and note but not flagged, so that condition is dropped there.
  for (const field of [
    { key: 'tier', label: '层级', type: 'select', options: ['A', 'B'] },
    { key: 'note', label: '备注', type: 'text' },
  ]) await storeB.saveTicketField({ sessionId: 'pm-session', ...field })

  await storeA.saveTaskView({
    sessionId: 'pm-session',
    name: 'Shared focused bugs',
    layout: 'board',
    filters: {
      status: 'pending',
      type: 'bug',
      label: 'ui',
      query: 'crash',
      custom_fields: { tier: 'A', flagged: true, note: '重点' },
    },
  })
  const shared = await storeA.shareTaskView({ sessionId: 'pm-session', view_id: 'W0001' })
  assert.equal(shared.created, true)
  assert.equal(shared.shared_view.id, 'S0001')
  assert.equal(shared.shared_view.can_remove, true)
  assert.deepEqual(shared.shared_view.filters.custom_fields, { tier: 'A', flagged: true, note: '重点' })

  const fromB = await storeB.listSharedTaskViews()
  assert.equal(fromB.shared_task_views.length, 1)
  assert.equal(fromB.shared_task_views[0].id, 'S0001')
  assert.equal(fromB.shared_task_views[0].can_remove, false)
  assert.deepEqual(fromB.shared_task_views[0].filters, {
    status: 'pending',
    type: 'bug',
    label: 'ui',
    query: 'crash',
    custom_fields: { tier: 'A', note: '重点' },
  })
  assert.equal('origin_root' in fromB.shared_task_views[0], false)

  const withoutShared = await storeB.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal('shared_task_views' in withoutShared, false)
  const withShared = await storeB.panelSnapshot({ sessionId: 'pm-session', include_shared_views: true })
  assert.deepEqual(withShared.shared_task_views.map(item => item.id), ['S0001'])
  const panelA = await storeA.panelSnapshot({ sessionId: 'pm-session', include_shared_views: true })
  assert.equal(panelA.shared_task_views[0].can_remove, true)

  await assert.rejects(
    () => storeB.removeSharedTaskView({ sessionId: 'pm-session', view_id: 'S0001' }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_FORBIDDEN',
  )
  await storeB.saveTaskView({ sessionId: 'pm-session', name: 'Shared focused bugs', filters: {} })
  await assert.rejects(
    () => storeB.shareTaskView({ sessionId: 'pm-session', view_id: 'W0001' }),
    (error) => error instanceof TeamError && error.code === 'SHARED_VIEW_NAME_TAKEN',
  )
  await assert.rejects(
    () => storeA.shareTaskView({ sessionId: 'pm-session', view_id: 'W0099' }),
    (error) => error instanceof TeamError && error.code === 'TASK_VIEW_NOT_FOUND',
  )
  await assert.rejects(
    () => storeA.shareTaskView({ sessionId: 'other-session', view_id: 'W0001' }),
    (error) => error instanceof TeamError && error.code === 'NOT_PRIMARY_PM',
  )
  await assert.rejects(
    () => storeA.removeSharedTaskView({ sessionId: 'other-session', view_id: 'S0001' }),
    (error) => error instanceof TeamError && error.code === 'NOT_PRIMARY_PM',
  )

  const updated = await storeA.shareTaskView({ sessionId: 'pm-session', view_id: 'W0001' })
  assert.equal(updated.created, false)
  assert.equal(updated.shared_view.id, 'S0001')
  assert.deepEqual(updated.shared_view.filters, {
    status: 'pending',
    type: 'bug',
    label: 'ui',
    query: 'crash',
    custom_fields: { tier: 'A', flagged: true, note: '重点' },
  })

  const removed = await storeA.removeSharedTaskView({ sessionId: 'pm-session', view_id: 'S0001' })
  assert.equal(removed.removed, 'S0001')
  assert.deepEqual(removed.shared_task_views, [])
  assert.deepEqual((await storeB.listSharedTaskViews()).shared_task_views, [])
})
