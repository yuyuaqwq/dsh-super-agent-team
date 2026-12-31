import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore, createDefaultConfig } from '../src/team-store.mjs'
import { migrateLegacyStorage, upgradeTaskStorage } from '../src/storage-migration.mjs'
import { readEvents, readTask, readTaskHistory, readTaskMeta, snapshotLedger } from './storage-helpers.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-storage-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return { root, store: new TeamStore(root) }
}

test('task storage keeps metadata, append-only history and derived results without a monolithic state file', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status({ sessionId: 'pm-session' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Storage split',
    objective: 'Keep task metadata and history in separate files.',
    acceptance: 'A fresh store can rehydrate step results from history.',
    steps: ['developer', 'tester'],
  })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Developer implementation is ready.',
    evidence: 'npm test: 4 passed',
  })

  await assert.rejects(() => fs.access(path.join(root, '.super-team', 'state.json')))
  const meta = await readTaskMeta(root, 'T0001')
  assert.equal(meta.schemaVersion, 3)
  assert.equal(meta.revision, 3)
  assert.equal('history' in meta, false)
  assert.equal('results' in meta, false)
  const history = await readTaskHistory(root, 'T0001')
  assert.equal(history.length, 1)
  assert.equal(history[0].outcome, 'done')
  const events = await readEvents(root)
  assert.ok(events.some(event => event.event === 'task_created'))
  assert.ok(events.some(event => event.event === 'step_completed'))

  const fresh = new TeamStore(root)
  const next = await fresh.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(next.role, 'tester')
  assert.match(next.instruction, /Developer implementation is ready\./)
  assert.match(next.instruction, /npm test: 4 passed/)
})

test('task revisions enforce compare-and-set and task_update edits metadata safely', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status({ sessionId: 'pm-session' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Revisioned task',
    objective: 'Keep task edits safe.',
    acceptance: 'Stale updates are rejected.',
    steps: ['developer'],
  })
  assert.equal((await readTaskMeta(root, 'T0001')).revision, 1)
  assert.equal((await store.panelSnapshot({})).tasks[0].revision, 1)

  const updated = await store.taskUpdate({
    sessionId: 'pm-session',
    task_id: 'T0001',
    expected_revision: 1,
    title: 'Revisioned task v2',
    priority: 'high',
  })
  assert.equal(updated.updated, true)
  assert.equal(updated.revision, 2)
  assert.deepEqual(updated.fields, ['title', 'priority'])
  await assert.rejects(
    () => store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: 1, title: 'Stale title' }),
    error => error.code === 'TASK_STALE_REVISION',
  )
  assert.equal((await readTaskMeta(root, 'T0001')).title, 'Revisioned task v2')

  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: 1 }),
    error => error.code === 'TASK_STALE_REVISION',
  )
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: 2 })
  assert.equal(claim.revision, 3)
  await assert.rejects(
    () => store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: 3, title: 'Busy title' }),
    error => error.code === 'TASK_BUSY',
  )
  await assert.rejects(
    () => store.complete({ sessionId: 'pm-session', task_id: 'T0001', token: claim.token, outcome: 'done', summary: 'x', expected_revision: 2 }),
    error => error.code === 'TASK_STALE_REVISION',
  )
  const completed = await store.complete({ sessionId: 'pm-session', task_id: 'T0001', token: claim.token, outcome: 'done', summary: 'done', expected_revision: 3 })
  assert.equal(completed.revision, 4)
  await assert.rejects(
    () => store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: 4, steps: ['developer', 'tester'] }),
    error => error.code === 'TASK_NOT_EDITABLE',
  )

  await store.taskCreate({ sessionId: 'pm-session', title: 'Dependency', objective: 'Check cycles.', acceptance: 'No cycles.', steps: ['developer'] })
  await store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0002', expected_revision: 1, depends_on: ['T0001'] })
  await store.taskCreate({ sessionId: 'pm-session', title: 'Fresh steps', objective: 'Change workflow.', acceptance: 'Steps can change once.', steps: ['developer'] })
  const steps = await store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0003', expected_revision: 1, steps: ['developer', 'tester'] })
  assert.deepEqual(steps.steps, ['developer', 'tester'])
  await store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0003', expected_revision: 2, depends_on: ['T0002'] })
  await assert.rejects(
    () => store.taskUpdate({ sessionId: 'pm-session', task_id: 'T0002', expected_revision: 2, depends_on: ['T0003'] }),
    error => error.code === 'DEPENDENCY_CYCLE',
  )
})

test('role chat and memory indexes are updated and memory replacement keeps bounded versions', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status({ sessionId: 'pm-session' })
  await store.bindRoleChat({ role: 'developer', sessionId: 'chat-dev' })
  assert.deepEqual((await store.roleSessionIndex()).developer, ['chat-dev'])
  const sessions = JSON.parse(await fs.readFile(path.join(root, '.super-team', 'index', 'role-sessions.json'), 'utf8'))
  assert.deepEqual(sessions.roles.developer, ['chat-dev'])

  for (let index = 1; index <= 7; index += 1) {
    await store.memory({
      sessionId: 'pm-session',
      role: 'developer',
      action: 'replace',
      content: `version ${index}`,
    })
  }
  const versions = await fs.readdir(path.join(root, '.super-team', 'roles', 'developer', 'memory-history'))
  assert.equal(versions.length, 5)
  const memory = await store.memory({ role: 'developer', action: 'read', full: true })
  assert.match(memory.content, /version 7/)
  const organized = await store.roleMemoryOrganizedSince({ role: 'developer', since: '1970-01-01T00:00:00.000Z' })
  assert.equal(organized, true)
})

test('legacy migration backs up v1 files, splits events and externalizes integration output', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-legacy-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const teamDir = path.join(root, '.super-team')
  await fs.mkdir(path.join(teamDir, 'roles', 'developer'), { recursive: true })
  const config = createDefaultConfig('legacy-project')
  await fs.writeFile(path.join(teamDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  await fs.writeFile(path.join(teamDir, 'roles', 'developer', 'memory.md'), '# Role memory — 开发 (developer)\n\n', 'utf8')

  const t1 = '2026-01-02T03:04:05.000Z'
  const t2 = '2026-01-02T04:05:06.000Z'
  const failureTask = {
    id: 'T0001',
    title: 'Failure artifact',
    objective: 'Preserve failed integration output.',
    acceptance: 'History remains the source of step results.',
    context: '',
    priority: 'normal',
    write_scopes: [],
    depends_on: [],
    model_overrides: {},
    budget: null,
    memory_filter: [],
    steps: ['developer', 'tester'],
    currentIndex: 0,
    status: 'pending',
    active: null,
    results: {},
    failures: 1,
    feedback: [],
    decisions: [],
    history: [
      { at: t1, index: 0, role: 'developer', outcome: 'done', summary: 'Implemented.', evidence: 'dev evidence', risks: '' },
      { at: t2, index: 1, role: 'tester', outcome: 'done', summary: 'Passed local tests.', evidence: 'test evidence', risks: '' },
    ],
    gate: null,
    createdAt: t1,
    updatedAt: t2,
    createdBy: 'pm',
    deliveredAt: null,
    deliveryPath: null,
    integrationFailures: [{
      at: t2,
      code: 'INTEGRATION_REGRESSION_FAILED',
      message: 'regression failed',
      stage: 'regression',
      output: 'legacy failure output\n',
      main_before: 'abc123',
      branch: 'superteam/T0001',
      worktree_path: '.super-team/worktrees/T0001',
    }],
  }
  const successTask = {
    ...failureTask,
    id: 'T0002',
    title: 'Success artifact',
    steps: ['developer'],
    currentIndex: 0,
    status: 'delivered',
    failures: 0,
    results: { 0: { outcome: 'done', role: 'developer', summary: 'Delivered.', evidence: 'dev evidence', risks: '', at: t1 } },
    history: [{ at: t1, index: 0, role: 'developer', outcome: 'done', summary: 'Delivered.', evidence: 'dev evidence', risks: '' }],
    deliveredAt: t2,
    deliveryPath: '.super-team/deliveries/T0002.md',
    integration: {
      merged: true,
      strategy: 'serial-worktree-ff',
      base_commit: 'base123',
      merge_commit: 'merge123',
      command: 'npm test',
      output: 'legacy success output\n',
      at: t2,
    },
    integrationFailures: undefined,
  }
  const legacyState = {
    schemaVersion: 1,
    nextTaskNumber: 3,
    tasks: [failureTask, successTask],
    updatedAt: t2,
  }
  await fs.writeFile(path.join(teamDir, 'state.json'), `${JSON.stringify(legacyState, null, 2)}\n`, 'utf8')
  const legacyEvents = [
    { at: '2026-01-02T03:04:05.000Z', event: 'role_chat_bound', role: 'developer', sessionId: 'legacy-chat' },
    { at: '2026-01-02T03:05:05.000Z', event: 'role_memory_organized', role: 'developer', beforeChars: 10, chars: 20 },
    { at: '2026-02-03T03:04:05.000Z', event: 'delivered', taskId: 'T0002', role: 'pm' },
  ]
  await fs.writeFile(path.join(teamDir, 'events.jsonl'), `${legacyEvents.map(event => JSON.stringify(event)).join('\n')}\n`, 'utf8')
  const before = await snapshotLedger(root)

  const dry = await migrateLegacyStorage(root, { dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.equal(dry.tasks, 2)
  assert.equal(dry.artifacts, 2)
  assert.deepEqual(await snapshotLedger(root), before)

  const migrated = await migrateLegacyStorage(root)
  assert.equal(migrated.migrated, true)
  assert.equal(migrated.tasks, 2)
  assert.equal(migrated.historyEntries, 3)
  await assert.rejects(() => fs.access(path.join(teamDir, 'state.json')))
  await assert.rejects(() => fs.access(path.join(teamDir, 'events.jsonl')))
  await fs.access(path.join(root, migrated.backup, 'state.json'))
  await fs.access(path.join(root, migrated.backup, 'events.jsonl'))

  const failure = await readTask(root, 'T0001')
  assert.equal((await readTaskMeta(root, 'T0001')).schemaVersion, 3)
  assert.equal((await readTaskMeta(root, 'T0001')).revision, 1)
  assert.equal(failure.integrationFailures[0].output, undefined)
  assert.match(failure.integrationFailures[0].output_path, /artifacts\/integration-failure-/)
  const failureOutput = await fs.readFile(path.join(root, failure.integrationFailures[0].output_path), 'utf8')
  assert.equal(failureOutput, 'legacy failure output\n')
  const success = await readTask(root, 'T0002')
  assert.equal(success.integration.output, undefined)
  assert.match(success.integration.output_path, /artifacts\/integration-success-/)
  assert.equal(await fs.readFile(path.join(root, success.integration.output_path), 'utf8'), 'legacy success output\n')
  assert.equal((await readTaskHistory(root, 'T0001')).find(entry => entry.at === t2).integration_failed, true)
  assert.equal('results' in await readTaskMeta(root, 'T0001'), false)
  assert.equal('history' in await readTaskMeta(root, 'T0001'), false)

  const events = await readEvents(root)
  assert.equal(events.length, 3)
  await fs.access(path.join(teamDir, 'events', '2026-01.jsonl'))
  await fs.access(path.join(teamDir, 'events', '2026-02.jsonl'))
  const sessions = JSON.parse(await fs.readFile(path.join(teamDir, 'index', 'role-sessions.json'), 'utf8'))
  assert.ok(sessions.roles.developer.includes('legacy-chat'))
  const organized = JSON.parse(await fs.readFile(path.join(teamDir, 'index', 'memory-organized.json'), 'utf8'))
  assert.equal(organized.roles.developer.chars, 20)
  assert.equal((await migrateLegacyStorage(root)).already_migrated, true)
})

test('v2 task files upgrade cleanly to the revisioned v3 schema', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-upgrade-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const teamDir = path.join(root, '.super-team')
  const taskDir = path.join(teamDir, 'tasks', 'T0001')
  await fs.mkdir(taskDir, { recursive: true })
  await fs.writeFile(path.join(teamDir, 'config.json'), `${JSON.stringify(createDefaultConfig('upgrade-project'), null, 2)}\n`, 'utf8')
  const at = '2026-12-31T10:00:00.000Z'
  const task = {
    schemaVersion: 2,
    id: 'T0001',
    title: 'Upgrade me',
    objective: 'Add the required revision.',
    acceptance: 'The task remains readable.',
    context: '',
    priority: 'normal',
    write_scopes: [],
    depends_on: [],
    model_overrides: {},
    budget: null,
    memory_filter: [],
    steps: ['developer'],
    currentIndex: 0,
    status: 'pending',
    active: null,
    failures: 0,
    feedback: [],
    decisions: [],
    gate: null,
    createdAt: at,
    updatedAt: at,
    createdBy: 'pm',
    deliveredAt: null,
    deliveryPath: null,
  }
  await fs.writeFile(path.join(taskDir, 'task.json'), `${JSON.stringify(task, null, 2)}\n`, 'utf8')

  const dry = await upgradeTaskStorage(root, { dryRun: true })
  assert.equal(dry.upgradedTasks, 1)
  assert.equal((await readTaskMeta(root, 'T0001')).schemaVersion, 2)

  const upgraded = await upgradeTaskStorage(root)
  assert.equal(upgraded.upgraded, true)
  assert.equal(upgraded.upgradedTasks, 1)
  await fs.access(path.join(root, upgraded.backup, 'T0001', 'task.json'))
  const meta = await readTaskMeta(root, 'T0001')
  assert.equal(meta.schemaVersion, 3)
  assert.equal(meta.revision, 1)
  assert.equal((await new TeamStore(root).panelSnapshot({})).tasks.length, 1)
  assert.equal((await upgradeTaskStorage(root)).already_migrated, true)
})
