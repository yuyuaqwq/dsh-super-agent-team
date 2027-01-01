import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore, createDefaultConfig } from './versioned-store.mjs'
import { migrateProjectToSqlite } from '../src/sqlite-migration.mjs'
import { readTaskHistory } from './storage-helpers.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-employees-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  return { root, store: new TeamStore(root) }
}

test('a cross-role employee keeps its UID across roles and claims both developer and tester steps', async (t) => {
  const { store } = await makeStore(t)
  await store.status({ sessionId: 'pm-session' })
  const existingNames = (await store.panelSnapshot({})).employees.map(employee => employee.name)
  const chosenName = ['北辰', '青禾', '小满', '南枝', '知夏', '云杉', '抱朴', '听澜'].find(name => !existingNames.includes(name))
  assert.ok(chosenName)
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0004',
    name: chosenName,
    roles: ['developer', 'tester'],
    charter: '既能实现也能独立验收。',
  })
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Cross-role delivery',
    objective: 'Exercise both roles under one employee.',
    acceptance: 'The same UID completes both steps.',
    steps: ['developer', 'tester'],
  })
  assert.equal(created.assignee_employee_uid, null)
  const first = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(first.role, 'developer')
  assert.equal(first.employee_uid, 'E0004')
  await store.complete({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: first.token,
    outcome: 'done',
    summary: 'Implemented.',
    evidence: 'tests pass',
    memory_note: 'Cross-role memory belongs to this employee.',
  })
  const second = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(second.role, 'tester')
  assert.equal(second.employee_uid, 'E0004')
  await store.complete({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: second.token,
    outcome: 'done',
    summary: 'Verified.',
    evidence: 'independent check',
    memory_note: 'none',
  })
  const history = await readTaskHistory(store.root, created.task_id)
  assert.deepEqual(history.map(entry => [entry.role, entry.employee_uid]), [
    ['developer', 'E0004'],
    ['tester', 'E0004'],
  ])
  assert.ok(history.every(entry => entry.employee_name === chosenName))

  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0004',
    name: `${chosenName}二号`,
  })
  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0005', name: `  ${chosenName}二号  ` }),
    error => error.code === 'EMPLOYEE_NAME_IN_USE',
  )
  const renamed = await store.panelSnapshot({})
  assert.equal(renamed.employees.find(employee => employee.uid === 'E0004').name, `${chosenName}二号`)
  assert.deepEqual(renamed.employees.find(employee => employee.uid === 'E0004').roles, ['developer', 'tester'])
})

test('multiple employees can hold one role and step assignments restrict who may claim', async (t) => {
  const { store } = await makeStore(t)
  await store.status({ sessionId: 'pm-session' })
  const existingNames = (await store.panelSnapshot({})).employees.map(employee => employee.name)
  const chosenName = ['青禾', '小满', '南枝', '知夏', '云杉'].find(name => !existingNames.includes(name))
  assert.ok(chosenName)
  const created = await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    name: chosenName,
    roles: ['developer'],
    charter: 'Second developer.',
  })
  assert.equal(created.employee.uid, 'E0007')
  const assigned = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Assigned step',
    objective: 'Only the assigned employee claims it.',
    acceptance: 'Wrong employee is rejected.',
    steps: ['developer'],
    step_assignees: ['E0007'],
  })
  assert.equal(assigned.assignee_employee_uid, 'E0007')
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: assigned.task_id, employee_uid: 'E0004' }),
    error => error.code === 'EMPLOYEE_ASSIGNMENT_MISMATCH',
  )
  const assignedClaim = await store.claim({ sessionId: 'pm-session', task_id: assigned.task_id })
  assert.equal(assignedClaim.employee_uid, 'E0007')
  await store.complete({
    sessionId: 'pm-session',
    task_id: assigned.task_id,
    token: assignedClaim.token,
    outcome: 'done',
    summary: 'Assigned step done.',
    evidence: 'checked',
    memory_note: 'none',
  })

  const open = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Open step',
    objective: 'PM may choose either developer.',
    acceptance: 'The chosen UID is recorded.',
    steps: ['developer'],
  })
  const chosen = await store.claim({ sessionId: 'pm-session', task_id: open.task_id, employee_uid: 'E0004' })
  assert.equal(chosen.employee_uid, 'E0004')
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'pm-session',
      title: 'Bad assignment',
      objective: 'Wrong step count.',
      acceptance: 'Rejected.',
      steps: ['developer', 'tester'],
      step_assignees: ['E0004'],
    }),
    error => error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'pm-session',
      title: 'Wrong role assignment',
      objective: 'Employee lacks the role.',
      acceptance: 'Rejected.',
      steps: ['tester'],
      step_assignees: ['E0007'],
    }),
    error => error.code === 'EMPLOYEE_ROLE_MISMATCH',
  )
})

test('migration turns legacy roles, memories and histories into default employees and archives old metadata', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-employee-migration-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const teamDir = path.join(root, '.super-team')
  const rolesDir = path.join(teamDir, 'roles', 'developer')
  await fs.mkdir(path.join(rolesDir, 'memory-history'), { recursive: true })
  await fs.mkdir(path.join(teamDir, 'tasks', 'T0001'), { recursive: true })
  await fs.mkdir(path.join(teamDir, 'index'), { recursive: true })
  const config = createDefaultConfig('legacy-employee-project')
  config.schemaVersion = 1
  config.roles = {
    pm: {
      name: '项目经理（PM）',
      assignable: false,
      charter: '负责拆解和交付。',
      codename: '棠梨',
      model: null,
      wake: { enabled: false, every_minutes: 30 },
    },
    developer: {
      name: '开发',
      assignable: true,
      charter: '负责实现。',
      codename: '北辰',
      model: { provider: 'commandcode', model: 'dev-model' },
      wake: { enabled: false, every_minutes: 30 },
    },
  }
  config.settings.defaultSteps = ['developer']
  await fs.writeFile(path.join(teamDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  await fs.writeFile(path.join(rolesDir, 'memory.md'), '# Role memory — 开发 (developer)\n\nPrivate long-term memory for this role.\n\n- [2026-12-30] 保留这条开发经验。\n', 'utf8')
  await fs.writeFile(path.join(rolesDir, 'memory-history', '2026-12-29.md'), '# Role memory — 开发 (developer)\n\nPrivate long-term memory for this role.\n\n- 旧版本经验。\n', 'utf8')
  await fs.writeFile(path.join(rolesDir, 'chat.json'), `${JSON.stringify({ schemaVersion: 1, role: 'developer', sessionId: 'legacy-chat', title: '北辰（开发） · old' })}\n`, 'utf8')
  await fs.writeFile(path.join(rolesDir, 'inbox.json'), `${JSON.stringify({ schemaVersion: 1, role: 'developer', messages: [{ id: 'M0001', content: '收工后复验。', createdAt: '2026-12-30T01:00:00.000Z', readAt: null }] })}\n`, 'utf8')
  await fs.writeFile(path.join(teamDir, 'index', 'role-sessions.json'), `${JSON.stringify({ schemaVersion: 1, roles: { developer: ['legacy-chat'] } })}\n`, 'utf8')
  await fs.writeFile(path.join(teamDir, 'index', 'memory-organized.json'), `${JSON.stringify({ schemaVersion: 1, roles: { developer: { at: '2026-12-31T00:00:00.000Z', chars: 80 } } })}\n`, 'utf8')
  const at = '2026-12-31T10:00:00.000Z'
  const task = {
    schemaVersion: 3,
    id: 'T0001',
    revision: 1,
    title: 'Legacy task',
    objective: 'Keep the old history.',
    acceptance: 'History maps to the default employee.',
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
    createdBy: 'developer',
    deliveredAt: null,
    deliveryPath: null,
    reporter_role: 'pm',
    assignee_role: 'developer',
    co_assignee_roles: [],
  }
  await fs.writeFile(path.join(teamDir, 'tasks', 'T0001', 'task.json'), `${JSON.stringify(task)}\n`, 'utf8')
  await fs.writeFile(path.join(teamDir, 'tasks', 'T0001', 'history.jsonl'), `${JSON.stringify({ at, index: 0, role: 'developer', outcome: 'done', summary: 'Legacy implementation', evidence: 'old test', risks: '' })}\n`, 'utf8')

  const result = await migrateProjectToSqlite(root)
  assert.equal(result.migrated, true)
  assert.equal(result.employees_created, 2)
  const store = new TeamStore(root)
  const snapshot = await store.panelSnapshot({})
  const employees = snapshot.employees
  assert.deepEqual(employees.map(employee => [employee.uid, employee.name, employee.roles]), [
    ['E0001', '棠梨', ['pm']],
    ['E0002', '北辰', ['developer']],
  ])
  const developer = await store.employeeDetail({ employee_uid: 'E0002' })
  assert.match(developer.memory.content, /保留这条开发经验/)
  assert.equal(developer.memory.chars > 0, true)
  const memoryHistory = await store.ledger.readEmployeeMemoryHistory('E0002')
  assert.match(memoryHistory[0].content, /旧版本经验/)
  assert.equal(developer.employee_chat.session_id, 'legacy-chat')
  assert.equal(developer.mail.pending, 1)
  assert.equal(developer.mail.recent[0].summary, '收工后复验。')
  assert.equal(developer.mail.recent[0].type, 'user_message')
  assert.equal(developer.mail.recent[0].wake_policy, 'immediate')
  assert.equal(developer.employee.model.model, 'dev-model')
  assert.ok((await store.employeeSessionIndex()).E0002.includes('legacy-chat'))
  const memoryRow = await store.ledger.readEmployeeMemory('E0002')
  assert.equal(memoryRow.organizedChars, 80)
  const migratedTask = await store.ticketGet({ task_id: 'T0001' })
  assert.equal(migratedTask.ticket.reporter_employee_uid, 'E0001')
  assert.equal(migratedTask.ticket.assignee_employee_uid, 'E0002')
  const history = await readTaskHistory(root, 'T0001')
  assert.equal(history[0].employee_uid, 'E0002')
  assert.equal(history[0].employee_name, '北辰')
  assert.equal((await store.panelSnapshot({})).employees.find(employee => employee.uid === 'E0001').is_primary_pm, true)
  await assert.rejects(() => fs.access(path.join(teamDir, 'roles')))
  assert.ok(result.employee_backup)
  await fs.access(path.join(root, result.employee_backup, 'roles', 'developer', 'memory.md'))
  assert.equal((await migrateProjectToSqlite(root)).already_migrated, true)
})
