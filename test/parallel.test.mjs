import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from './versioned-store.mjs'
import { apply as applyPreset } from '../preset.js'
import { initGitRepo } from './git-fixture.mjs'

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

async function makeRepo(t, prefix = 'superteam-parallel-') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Superteam Test'])
  git(root, ['config', 'user.email', 'superteam-test@example.com'])
  await fs.writeFile(path.join(root, 'README.md'), 'base\n', 'utf8')
  git(root, ['add', 'README.md'])
  git(root, ['commit', '-q', '-m', 'base'])
  return root
}

async function configureParallel(store, command, max = 2) {
  return store.configureSettings({
    sessionId: 'pm-session',
    max_parallel_workers: max,
    integration_command: command,
  })
}

async function readText(file) {
  return (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n')
}

async function createTask(store, title, steps, scopes, dependsOn = []) {
  return store.taskCreate({
    sessionId: 'pm-session',
    title,
    objective: `${title} objective`,
    acceptance: `${title} acceptance`,
    steps,
    write_scopes: scopes,
    ...(dependsOn.length > 0 ? { depends_on: dependsOn } : {}),
  })
}

test('panelSnapshot stays a display-only read and does not probe git readiness', async (t) => {
  const root = await makeRepo(t)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configureParallel(store, 'node -e "process.exit(0)"', 2)
  store._git = async () => {
    throw new Error('panelSnapshot must not probe git readiness')
  }

  const snapshot = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(snapshot.initialized, true)
  assert.equal('parallel' in snapshot, false)
})

test('parallel mode creates isolated worktrees, enforces capacity and merges finished tasks serially', async (t) => {
  const root = await makeRepo(t)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const configured = await configureParallel(store, 'node -e "process.exit(0)"', 2)
  assert.equal(configured.settings.maxParallelWorkers, 2)
  assert.equal(configured.parallel.available, true)

  await createTask(store, 'Task A', ['developer'], ['src/a.txt'])
  await createTask(store, 'Task B', ['developer'], ['src/b.txt'])
  await createTask(store, 'Task C', ['developer'], ['src/c.txt'])
  const baseCommit = git(root, ['rev-parse', 'HEAD'])

  const claimA = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(claimA.kind, 'work')
  assert.ok(claimA.worktree_path)
  assert.ok(claimA.worktree_branch)
  assert.equal(claimA.parallel.isolated, true)
  assert.equal(claimA.parallel.effective_max, 2)
  assert.equal(claimA.base_commit, baseCommit)
  await fs.access(claimA.worktree_path)
  await fs.mkdir(path.join(claimA.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(claimA.worktree_path, 'src', 'a.txt'), 'from A\n', 'utf8')

  const claimB = await store.claim({ sessionId: 'pm-session', task_id: 'T0002' })
  assert.ok(claimB.worktree_path)
  assert.notEqual(claimB.worktree_path, claimA.worktree_path)
  await fs.mkdir(path.join(claimB.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(claimB.worktree_path, 'src', 'b.txt'), 'from B\n', 'utf8')

  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0003' }),
    (error) => error.code === 'PARALLEL_LIMIT',
  )
  assert.equal(await readText(path.join(root, 'src', 'a.txt')).catch(() => null), null, 'worktree changes stay out of main before completion')

  const completeA = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: claimA.token,
    outcome: 'done',
    summary: 'A implemented.',
    evidence: 'A file exists in its worktree.',
    memory_note: 'none',
  })
  assert.equal(completeA.status, 'ready_delivery')
  assert.equal(completeA.integration.merged, true)
  assert.equal(completeA.integration.base_commit, baseCommit)
  assert.match(completeA.integration.merge_commit, /^[0-9a-f]{40}$/)
  const afterA = await store.panelSnapshot({})
  assert.equal(afterA.tasks.find((task) => task.id === 'T0001').worktree.finalCommit, completeA.integration.merge_commit)
  const developerRecord = (await store.employeeDetail({ employee_uid: 'E0004' })).records.items[0]
  assert.equal(developerRecord.evidence, 'A file exists in its worktree.')
  assert.equal(developerRecord.base_commit, baseCommit)
  assert.equal(await readText(path.join(root, 'src', 'a.txt')), 'from A\n')
  assert.equal(await readText(path.join(root, 'src', 'b.txt')).catch(() => null), null, 'B remains isolated until B completes')

  const claimC = await store.claim({ sessionId: 'pm-session', task_id: 'T0003' })
  assert.ok(claimC.worktree_path)
  assert.notEqual(claimC.worktree_path, claimA.worktree_path)
  assert.notEqual(claimC.worktree_path, claimB.worktree_path)

  const completeB = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0002',
    token: claimB.token,
    outcome: 'done',
    summary: 'B implemented.',
    evidence: 'B file exists in its worktree.',
    memory_note: 'none',
  })
  assert.equal(completeB.integration.merged, true)
  assert.equal(await readText(path.join(root, 'src', 'b.txt')), 'from B\n')
  assert.equal(await readText(path.join(root, 'src', 'c.txt')).catch(() => null), null)

  const delivery = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(delivery.kind, 'delivery')
  const delivered = await store.deliver({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: delivery.token,
    report: 'Task A delivered.',
  })
  assert.equal(delivered.delivered, true)
  assert.equal(delivered.worktree_cleanup.removed, true)
  await assert.rejects(() => fs.access(claimA.worktree_path))
  assert.match(git(root, ['branch', '--list', claimA.worktree_branch]), new RegExp(claimA.worktree_branch))
  assert.match(git(root, ['log', '--oneline']), /superteam: T0001 Task A|superteam-integration/)
})

test('parallel claims enforce write scopes and serial tester resources', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-locks-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configureParallel(store, 'node -e "process.exit(0)"', 3)

  await createTask(store, 'Scope one', ['developer'], ['src/shared'])
  await createTask(store, 'Scope two', ['developer'], ['src/shared/file.js'])
  const first = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0002' }),
    (error) => error.code === 'WRITE_SCOPE_LOCKED',
  )
  await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: first.token,
    outcome: 'done',
    summary: 'Scope one integrated.',
    evidence: 'Merged.',
    memory_note: 'none',
  })
  const second = await store.claim({ sessionId: 'pm-session', task_id: 'T0002' })
  assert.equal(second.kind, 'work')

  await createTask(store, 'Check one', ['tester'], ['tests/one'])
  await createTask(store, 'Check two', ['tester'], ['tests/two'])
  const checkOne = await store.claim({ sessionId: 'pm-session', task_id: 'T0003' })
  assert.equal(checkOne.role, 'tester')
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0004' }),
    (error) => error.code === 'RESOURCE_LOCKED',
  )
})

test('per-role concurrency quotas and task dependencies gate parallel claims', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-quota-deps-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const configured = await store.configureSettings({
    sessionId: 'pm-session',
    max_parallel_workers: 3,
    integration_command: 'node -e "process.exit(0)"',
    role_concurrency: { developer: 1 },
  })
  assert.equal(configured.settings.roleConcurrency.developer, 1)
  await createTask(store, 'Quota one', ['developer'], ['src/a.txt'])
  await createTask(store, 'Quota two', ['developer'], ['src/b.txt'])
  await createTask(store, 'Dependent task', ['developer'], ['src/c.txt'], ['T0001'])
  const first = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0002' }),
    (error) => error.code === 'ROLE_CAPACITY',
  )
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0003' }),
    (error) => error.code === 'DEPENDENCIES_PENDING',
  )
  await fs.mkdir(path.join(first.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(first.worktree_path, 'src', 'a.txt'), 'a\n', 'utf8')
  await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: first.token,
    outcome: 'done',
    summary: 'First task done.',
    evidence: 'A file.',
    memory_note: 'none',
  })
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0003' }),
    (error) => error.code === 'DEPENDENCIES_PENDING',
    'ready_delivery is not delivered yet',
  )
  const delivery = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  await store.deliver({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: delivery.token,
    report: 'First task delivered.',
  })
  const dependent = await store.claim({ sessionId: 'pm-session', task_id: 'T0003' })
  assert.equal(dependent.kind, 'work')
  assert.equal(dependent.role, 'developer')
  await assert.rejects(
    () => store.configureSettings({
      sessionId: 'pm-session',
      role_concurrency: { developer: 4 },
    }),
    (error) => error.code === 'INVALID_ARGS',
  )
})

test('a failed integration regression returns the task to its branch for rework and leaves main untouched', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-regression-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configureParallel(store, 'node -e "process.exit(7)"', 2)
  await createTask(store, 'Fix regression', ['developer'], ['src/feature.txt'])
  const first = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  await fs.mkdir(path.join(first.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(first.worktree_path, 'src', 'feature.txt'), 'first attempt\n', 'utf8')
  const failed = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: first.token,
    outcome: 'done',
    summary: 'Implemented feature.',
    evidence: 'Worktree file created.',
    memory_note: 'none',
  })
  assert.equal(failed.status, 'pending')
  assert.equal(failed.current_step_index, 0)
  assert.ok(failed.integration_failure)
  assert.equal(failed.integration_failure.code, 'INTEGRATION_REGRESSION_FAILED')
  assert.equal(await readText(path.join(root, 'src', 'feature.txt')).catch(() => null), null, 'main must not contain failed integration output')
  assert.equal(await readText(path.join(first.worktree_path, 'src', 'feature.txt')), 'first attempt\n')
  assert.equal((await store.panelSnapshot({})).tasks[0].worktree.branch, first.worktree_branch)

  await store.configureSettings({
    sessionId: 'pm-session',
    integration_command: 'node -e "process.exit(0)"',
  })
  const retry = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(retry.worktree_path, first.worktree_path)
  await fs.writeFile(path.join(retry.worktree_path, 'src', 'feature.txt'), 'fixed attempt\n', 'utf8')
  const passed = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: retry.token,
    outcome: 'done',
    summary: 'Fixed regression.',
    evidence: 'Second integration passed.',
    memory_note: 'none',
  })
  assert.equal(passed.status, 'ready_delivery')
  assert.equal(passed.integration.merged, true)
  assert.equal(await readText(path.join(root, 'src', 'feature.txt')), 'fixed attempt\n')
})

test('integration regression waits while another serial tester/auditor step is active', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-serial-integration-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configureParallel(store, 'node -e "process.exit(0)"', 3)
  await createTask(store, 'Feature under test', ['developer'], ['src/feature.txt'])
  await createTask(store, 'Independent check', ['tester'], ['tests/check'])
  const feature = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const check = await store.claim({ sessionId: 'pm-session', task_id: 'T0002' })
  await fs.mkdir(path.join(feature.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(feature.worktree_path, 'src', 'feature.txt'), 'feature\n', 'utf8')
  await assert.rejects(
    () => store.complete({
      sessionId: 'pm-session',
      task_id: 'T0001',
      token: feature.token,
      outcome: 'done',
      summary: 'Feature done.',
      evidence: 'Feature file.',
      memory_note: 'none',
    }),
    (error) => error.code === 'RESOURCE_LOCKED',
  )
  await fs.mkdir(path.join(check.worktree_path, 'tests', 'check'), { recursive: true })
  await fs.writeFile(path.join(check.worktree_path, 'tests', 'check', 'result.txt'), 'ok\n', 'utf8')
  const checkDone = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0002',
    token: check.token,
    outcome: 'done',
    summary: 'Independent check done.',
    evidence: 'Check result file.',
    memory_note: 'none',
  })
  assert.equal(checkDone.status, 'ready_delivery')
  const featureDone = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: feature.token,
    outcome: 'done',
    summary: 'Feature done after serial resource released.',
    evidence: 'Feature file.',
    memory_note: 'none',
  })
  assert.equal(featureDone.status, 'ready_delivery')
  assert.equal(featureDone.integration.merged, true)
  assert.equal(await readText(path.join(root, 'src', 'feature.txt')), 'feature\n')
})

test('two autonomous role seats can work in parallel worktrees and complete their own steps', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-seats-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'seat-dev' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-qa' })
  await store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0004', wake_enabled: true })
  await store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0005', wake_enabled: true })
  await configureParallel(store, 'node -e "process.exit(0)"', 2)
  await createTask(store, 'Autonomous dev', ['developer'], ['src/dev.txt'])
  await createTask(store, 'Autonomous QA', ['tester'], ['qa/report.txt'])

  const devClaim = await store.employeeClaim({ employee_uid: 'E0004', sessionId: 'seat-dev' })
  assert.ok(devClaim.worktree_path)
  await fs.mkdir(path.join(devClaim.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(devClaim.worktree_path, 'src', 'dev.txt'), 'autonomous dev\n', 'utf8')
  const qaClaim = await store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-qa' })
  assert.ok(qaClaim.worktree_path)
  assert.notEqual(qaClaim.worktree_path, devClaim.worktree_path)
  await assert.rejects(
    () => store.employeeClaim({ employee_uid: 'E0004', sessionId: 'seat-dev' }),
    (error) => error.code === 'EMPLOYEE_SEAT_BUSY',
  )
  await fs.mkdir(path.join(qaClaim.worktree_path, 'qa'), { recursive: true })
  await fs.writeFile(path.join(qaClaim.worktree_path, 'qa', 'report.txt'), 'verified\n', 'utf8')

  const qaDone = await store.employeeComplete({
    employee_uid: 'E0005',
    sessionId: 'seat-qa',
    task_id: qaClaim.task_id,
    token: qaClaim.token,
    outcome: 'done',
    summary: 'Autonomous QA step done.',
    evidence: 'Report written in worktree.',
    memory_note: 'none',
  })
  assert.equal(qaDone.status, 'ready_delivery')
  const devDone = await store.employeeComplete({
    employee_uid: 'E0004',
    sessionId: 'seat-dev',
    task_id: devClaim.task_id,
    token: devClaim.token,
    outcome: 'done',
    summary: 'Autonomous dev step done.',
    evidence: 'File written in worktree.',
    memory_note: 'none',
  })
  assert.equal(devDone.status, 'ready_delivery')
  assert.equal(await readText(path.join(root, 'src', 'dev.txt')), 'autonomous dev\n')
  assert.equal(await readText(path.join(root, 'qa', 'report.txt')), 'verified\n')
})

test('non-git projects are refused instead of falling back to a shared task workspace', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-parallel-nongit-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const configured = await configureParallel(store, 'node -e "process.exit(0)"', 2)
  assert.equal(configured.parallel.available, false)
  await createTask(store, 'Non-git one', ['developer'], ['src/one'])
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0001' }),
    (error) => error.code === 'WORKTREE_UNAVAILABLE',
  )
  const status = await store.status({ sessionId: 'pm-session' })
  assert.equal(status.active.length, 0)
  assert.equal(status.ready.some(item => item.task_id === 'T0001' && item.kind === 'work'), true)
})

test('serial tasks use the same isolated worktree and merge without an integration command', async (t) => {
  const root = await makeRepo(t, 'superteam-serial-worktree-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const created = await createTask(store, 'Serial isolated', ['developer'], ['src/serial.txt'])

  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.ok(claim.worktree_path)
  assert.equal(claim.parallel.requested, 1)
  assert.equal(claim.parallel.effective_max, 1)
  assert.equal(claim.parallel.isolated, true)
  assert.equal(claim.worktree_path, path.join(root, '.super-team', 'worktrees', created.task_id))
  assert.equal(await readText(path.join(root, 'src', 'serial.txt')).catch(() => null), null, 'main stays untouched while the task is active')
  await fs.mkdir(path.join(claim.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(claim.worktree_path, 'src', 'serial.txt'), 'serial work\n', 'utf8')

  const done = await store.complete({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Serial work done.',
    evidence: 'File written in the task worktree.',
    memory_note: 'none',
  })
  assert.equal(done.status, 'ready_delivery')
  assert.equal(done.integration.merged, true)
  assert.equal(done.integration.command, '')
  assert.equal(await fs.readFile(path.join(root, done.integration.output_path), 'utf8'), '')
  assert.equal(await readText(path.join(root, 'src', 'serial.txt')), 'serial work\n')

  const delivery = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(delivery.kind, 'delivery')
  const delivered = await store.deliver({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: delivery.token,
    report: 'Serial task delivered.',
  })
  assert.equal(delivered.worktree_cleanup.removed, true)
})

test('untracked files do not block worktree isolation and stay out of the task worktree', async (t) => {
  const root = await makeRepo(t, 'superteam-untracked-')
  await fs.writeFile(path.join(root, 'local-notes.txt'), 'keep me\n', 'utf8')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const created = await createTask(store, 'Untracked root file', ['developer'], ['src/tracked.txt'])

  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.ok(claim.worktree_path)
  const inWorktree = await fs.access(path.join(claim.worktree_path, 'local-notes.txt')).then(() => true, () => false)
  assert.equal(inWorktree, false)
  await fs.mkdir(path.join(claim.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(claim.worktree_path, 'src', 'tracked.txt'), 'task change\n', 'utf8')

  const done = await store.complete({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Tracked change done.',
    evidence: 'Only tracked task changes were merged.',
    memory_note: 'none',
  })
  assert.equal(done.integration.merged, true)
  assert.equal(await readText(path.join(root, 'local-notes.txt')), 'keep me\n')
  assert.equal(await readText(path.join(root, 'src', 'tracked.txt')), 'task change\n')
})

test('tracked changes in the main worktree block a new task worktree', async (t) => {
  const root = await makeRepo(t, 'superteam-dirty-root-')
  await fs.writeFile(path.join(root, 'README.md'), 'uncommitted main change\n', 'utf8')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const created = await createTask(store, 'Dirty main', ['developer'], ['src/blocked.txt'])

  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: created.task_id }),
    (error) => error.code === 'WORKTREE_UNAVAILABLE' && /tracked changes/.test(error.message),
  )
  assert.equal(await fs.access(path.join(root, '.super-team', 'worktrees', created.task_id)).then(() => true, () => false), false)
  const status = await store.status({ sessionId: 'pm-session' })
  assert.equal(status.active.length, 0)
  assert.equal(status.ready.some(item => item.task_id === created.task_id && item.kind === 'work'), true)
})

test('autonomous employee claims isolate work even when maxParallelWorkers is 1', async (t) => {
  const root = await makeRepo(t, 'superteam-autonomous-single-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'seat-dev' })
  await store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0004', wake_enabled: true })
  const created = await createTask(store, 'Autonomous single', ['developer'], ['src/autonomous.txt'])

  const claim = await store.employeeClaim({ employee_uid: 'E0004', sessionId: 'seat-dev' })
  assert.ok(claim.worktree_path)
  assert.equal(claim.parallel.requested, 1)
  assert.equal(claim.parallel.effective_max, 1)
  assert.equal(claim.parallel.isolated, true)
  await fs.mkdir(path.join(claim.worktree_path, 'src'), { recursive: true })
  await fs.writeFile(path.join(claim.worktree_path, 'src', 'autonomous.txt'), 'autonomous work\n', 'utf8')

  const done = await store.employeeComplete({
    employee_uid: 'E0004',
    sessionId: 'seat-dev',
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Autonomous single task done.',
    evidence: 'File written in the task worktree.',
    memory_note: 'none',
  })
  assert.equal(done.status, 'ready_delivery')
  assert.equal(done.integration.merged, true)
  assert.equal(done.integration.command, '')
  assert.equal(await readText(path.join(root, 'src', 'autonomous.txt')), 'autonomous work\n')
})

test('parallel settings require an integration command and merge conflicts stop in needs_human without polluting main', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-conflict-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await assert.rejects(
    () => store.configureSettings({ sessionId: 'pm-session', max_parallel_workers: 2 }),
    (error) => error.code === 'INTEGRATION_COMMAND_REQUIRED',
  )
  await configureParallel(store, 'node -e "process.exit(0)"', 2)
  await createTask(store, 'Conflict left', ['developer'], ['src/left'])
  await createTask(store, 'Conflict right', ['developer'], ['src/right'])
  const left = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const right = await store.claim({ sessionId: 'pm-session', task_id: 'T0002' })
  for (const [claim, value] of [[left, 'left version\n'], [right, 'right version\n']]) {
    await fs.mkdir(path.join(claim.worktree_path, 'src'), { recursive: true })
    await fs.writeFile(path.join(claim.worktree_path, 'src', 'shared.txt'), value, 'utf8')
  }
  const leftDone = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: left.token,
    outcome: 'done',
    summary: 'Left done.',
    evidence: 'Left file.',
    memory_note: 'none',
  })
  assert.equal(leftDone.integration.merged, true)
  assert.equal(await readText(path.join(root, 'src', 'shared.txt')), 'left version\n')
  const rightDone = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0002',
    token: right.token,
    outcome: 'done',
    summary: 'Right done.',
    evidence: 'Right file.',
    memory_note: 'none',
  })
  assert.equal(rightDone.status, 'needs_human')
  assert.equal(rightDone.integration_failure.code, 'INTEGRATION_CONFLICT')
  assert.equal(await readText(path.join(root, 'src', 'shared.txt')), 'left version\n', 'main must keep the integrated task version')
  assert.ok(rightDone.integration_failure.branch)
  await fs.access(right.worktree_path)
})

test('the PM subagent tool launches an isolated worker with its task worktree as cwd', async (t) => {
  const root = await makeRepo(t, 'superteam-parallel-dispatch-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configureParallel(store, 'node -e "process.exit(0)"', 2)
  await createTask(store, 'Dispatch in worktree', ['developer'], ['src/dispatch.txt'])
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.ok(claim.worktree_path)
  const tools = new Map()
  const activations = []
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
    inject: (services, callback) => {
      if (!services.includes('subagents')) return
      callback({
        tools: ctx.tools,
        effect: ctx.effect,
        subagents: {
          startActivation: async (input) => {
            activations.push(input)
            return { name: input.name, childId: 'child-worktree-1' }
          },
        },
      })
    },
  }
  applyPreset(ctx)
  const settingsTool = tools.get('superteam_team_settings')
  assert.ok(settingsTool)
  const settingsResult = await settingsTool.execute({ action: 'get' }, { agent: { session: { id: 'pm-session' } } })
  assert.equal(settingsResult.settings.maxParallelWorkers, 2)
  assert.equal(settingsResult.settings.integrationCommand, 'node -e "process.exit(0)"')
  const worktreesTool = tools.get('superteam_worktrees')
  assert.ok(worktreesTool)
  const worktreesResult = await worktreesTool.execute({ action: 'list' }, { agent: { session: { id: 'pm-session' } } })
  assert.equal(worktreesResult.total, 1)
  assert.equal(worktreesResult.worktrees[0].task_id, 'T0001')
  await assert.rejects(
    () => worktreesTool.execute({ action: 'cleanup', task_id: 'T0001' }, { agent: { session: { id: 'pm-session' } } }),
    /expected_revision is required for worktree cleanup/,
  )
  const dispatch = tools.get('subagent')
  await dispatch.execute({
    name: claim.worker_name,
    description: 'Implement in worktree',
  }, { agent: { session: { id: 'pm-session' } } })
  assert.equal(activations.length, 1)
  assert.equal(activations[0].cwd, claim.worktree_path)
  assert.match(activations[0].prompt[0].text, /【隔离工作区】/)
  assert.match(activations[0].prompt[0].text, /superteam-/)
})

test('task and step model overrides are resolved into claims, dispatch and history', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-model-overrides-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'pm-session',
      title: 'Bad overrides',
      objective: 'Validate.',
      acceptance: 'Reject unknown keys.',
      steps: ['developer'],
      model_overrides: { missing: { provider: 'p', model: 'm' } },
    }),
    (error) => error.code === 'INVALID_ARGS',
  )
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Override routes',
    objective: 'Use a faster route for mechanical steps.',
    acceptance: 'The actual route is recorded.',
    steps: ['developer', 'tester'],
    model_overrides: {
      developer: { provider: 'p', model: 'fast-dev', reasoning_effort: 'low' },
      'step:1': { provider: 'p', model: 'fast-qa', reasoning_effort: 'medium' },
    },
  })
  const developerClaim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.deepEqual(developerClaim.model, { provider: 'p', model: 'fast-dev', reasoning_effort: 'low' })
  const dispatchInfo = await store.getActiveWorkerForDispatch({ sessionId: 'pm-session', workerName: developerClaim.worker_name })
  assert.deepEqual(dispatchInfo.model, developerClaim.model)
  const activeStatus = await store.status({ sessionId: 'pm-session' })
  assert.deepEqual(activeStatus.active[0].model, developerClaim.model)
  await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: developerClaim.token,
    outcome: 'done',
    summary: 'Developer step done.',
    evidence: 'Local check.',
    memory_note: 'none',
  })
  const testerClaim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(testerClaim.role, 'tester')
  assert.deepEqual(testerClaim.model, { provider: 'p', model: 'fast-qa', reasoning_effort: 'medium' })
})

test('PM worker control can inspect and stop an active step with primary-session authorization', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-worker-control-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Long worker',
    objective: 'Control the worker.',
    acceptance: 'Worker can be inspected and stopped.',
    steps: ['developer'],
  })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const info = await store.getActiveWorkerForControl({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(info.role, 'developer')
  assert.equal(info.worker_name, claim.worker_name)
  assert.equal(info.worktree_path, claim.worktree_path)
  await assert.rejects(
    () => store.interruptEmployeeWork({ sessionId: 'secondary-session', employee_uid: 'E0004', reason: 'not allowed' }),
    (error) => /NOT_PRIMARY_PM|not-primary|primary PM/i.test(error.message),
  )
  const stopped = await store.interruptEmployeeWork({ sessionId: 'pm-session', employee_uid: 'E0004', reason: '卡住超时，先停下来' })
  assert.equal(stopped.status, 'needs_human')
  assert.equal(stopped.gate.interrupted, true)
  await assert.rejects(
    () => store.getActiveWorkerForControl({ sessionId: 'pm-session', task_id: 'T0001' }),
    (error) => error.code === 'TASK_NOT_ACTIVE',
  )
})

test('active worker leases can be renewed and expired into needs_human', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-worker-lease-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Lease test',
    objective: 'Renew and expire a lease.',
    acceptance: 'Lease expiry releases active capacity.',
    steps: ['developer'],
  })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const info = await store.getActiveWorkerForControl({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.ok(info.lease_expires_at)
  await new Promise(resolve => setTimeout(resolve, 10))
  const heartbeat = await store.heartbeatActiveWork({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.ok(Date.parse(heartbeat.lease_expires_at) > Date.parse(info.lease_expires_at))
  const metricsSaved = await store.recordWorkerMetrics({
    task_id: 'T0001',
    metrics: { modelSteps: 2, toolCalls: 3, inputTokens: 10, outputTokens: 5, totalTokens: 15, hasUsage: true },
  })
  assert.equal(metricsSaved.updated, true)
  const activeWithMetrics = await store.status({ sessionId: 'pm-session' })
  assert.equal(activeWithMetrics.active[0].metrics.modelSteps, 2)
  assert.equal(activeWithMetrics.active[0].metrics.toolCalls, 3)
  const expired = await store.expireActiveLeases({ now: Date.now() + 2 * 60 * 60 * 1000 })
  assert.equal(expired.expired.length, 1)
  assert.equal(expired.expired[0].task_id, 'T0001')
  assert.equal(expired.expired[0].worker_name, claim.worker_name)
  const snapshot = await store.panelSnapshot({})
  const task = snapshot.tasks.find(item => item.id === 'T0001')
  assert.equal(task.status, 'needs_human')
  assert.equal(task.failures, 1)
  const afterStatus = await store.status({ sessionId: 'pm-session' })
  assert.equal(afterStatus.active.length, 0)
  const gate = afterStatus.needs_human[0]
  assert.equal(gate.resume_status, 'pending')
  await assert.rejects(
    () => store.getActiveWorkerForControl({ sessionId: 'pm-session', task_id: 'T0001' }),
    (error) => error.code === 'TASK_NOT_ACTIVE',
  )
})

test('task worker budgets are included in the packet and trigger a one-shot Host steering alert', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-worker-budget-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Budgeted worker',
    objective: 'Keep the worker from expanding forever.',
    acceptance: 'Return with current evidence.',
    steps: ['developer'],
    budget: { max_steps: 5, soft_minutes: 1, max_output_chars: 1200 },
  })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.match(claim.instruction, /## Worker budget/)
  assert.match(claim.instruction, /Soft time budget: 1 minutes/)
  assert.match(claim.instruction, /target at most 1200 characters/)
  await store.recordWorkerMetrics({
    task_id: 'T0001',
    metrics: { modelSteps: 5, toolCalls: 4, totalTokens: 50, hasUsage: true },
  })
  const first = await store.dueBudgetSteers({ now: Date.now() })
  assert.equal(first.alerts.length, 1)
  assert.equal(first.alerts[0].task_id, 'T0001')
  assert.equal(first.alerts[0].soft_minutes, 1)
  assert.equal(first.alerts[0].max_steps, 5)
  assert.equal(first.alerts[0].model_steps, 5)
  const second = await store.dueBudgetSteers({ now: Date.now() + 2 * 60 * 1000 })
  assert.equal(second.alerts.length, 0)
  const info = await store.getActiveWorkerForControl({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(info.task_id, 'T0001')
})

test('task memory_filter narrows the packet excerpt while the handoff keeps the full role memory', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-memory-filter-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.memory({ employee_uid: 'E0004', action: 'append', content: '真实线上按钮验证必须走线上流程。' })
  await store.memory({ employee_uid: 'E0004', action: 'append', content: '无关的数值平衡笔记，不应进入本次筛选。' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Online button fix',
    objective: 'Fix the online button flow.',
    acceptance: 'Real online evidence exists.',
    steps: ['developer'],
    memory_filter: ['真实线上'],
  })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.match(claim.instruction, /真实线上按钮验证必须走线上流程/)
  assert.doesNotMatch(claim.instruction, /无关的数值平衡笔记/)
  const handoff = await readText(path.join(root, claim.handoff_path))
  assert.match(handoff, /真实线上按钮验证必须走线上流程/)
  assert.match(handoff, /无关的数值平衡笔记/)
})

test('worktree list reports task worktrees and cleanup lets delivery skip an already removed directory', async (t) => {
  const root = await makeRepo(t, 'superteam-worktree-list-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const created = await createTask(store, 'Reclaim after integration', ['developer'], ['admin.txt'])
  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })

  let list = await store.worktreeList({ sessionId: 'pm-session' })
  assert.equal(list.total, 1)
  let entry = list.worktrees[0]
  assert.equal(entry.task_id, 'T0001')
  assert.equal(entry.path, claim.worktree_path)
  assert.equal(entry.branch, claim.worktree_branch)
  assert.equal(entry.task_status, 'active')
  assert.equal(entry.directory_exists, true)
  assert.equal(entry.dirty, false)
  assert.equal(entry.can_cleanup, false)
  await assert.rejects(
    () => store.worktreeList({ sessionId: 'secondary-session' }),
    (error) => /NOT_PRIMARY_PM|not-primary|primary PM/i.test(error.message),
  )
  await assert.rejects(
    () => store.worktreeCleanup({ sessionId: 'secondary-session', task_id: 'T0001', expected_revision: entry.revision }),
    (error) => /NOT_PRIMARY_PM|not-primary|primary PM/i.test(error.message),
  )
  await assert.rejects(
    () => store.worktreeCleanup({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: entry.revision }),
    (error) => error.code === 'WORKTREE_IN_USE',
  )

  await fs.writeFile(path.join(claim.worktree_path, 'admin.txt'), 'admin work\n', 'utf8')
  const done = await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Worktree admin test done.',
    evidence: 'File written in the task worktree.',
    memory_note: 'none',
  })
  assert.equal(done.integration.merged, true)
  list = await store.worktreeList({ sessionId: 'pm-session' })
  entry = list.worktrees[0]
  assert.equal(entry.task_status, 'ready_delivery')
  assert.equal(entry.integrated, true)
  assert.equal(entry.dirty, false)
  assert.equal(entry.can_cleanup, true)

  const cleaned = await store.worktreeCleanup({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: entry.revision })
  assert.equal(cleaned.removed, true)
  assert.equal(cleaned.archived_changes, false)
  assert.equal(await fs.access(claim.worktree_path).then(() => true, () => false), false)
  assert.match(git(root, ['branch', '--list', claim.worktree_branch]), new RegExp(claim.worktree_branch))
  assert.equal((await store.worktreeList({ sessionId: 'pm-session' })).total, 0)
  const withRemoved = await store.worktreeList({ sessionId: 'pm-session', include_removed: true })
  assert.equal(withRemoved.total, 1)
  assert.equal(withRemoved.worktrees[0].removed, true)
  assert.equal(withRemoved.worktrees[0].cleanup_commit, null)

  const delivery = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const delivered = await store.deliver({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: delivery.token,
    report: 'Delivered after manual worktree cleanup.',
  })
  assert.equal(delivered.delivered, true)
  assert.equal(delivered.worktree_cleanup.removed, true)
  assert.equal(delivered.worktree_cleanup.already_removed, true)
  assert.equal(await readText(path.join(root, 'admin.txt')), 'admin work\n')
})

test('dirty worktrees require an explicit cleanup choice and can be restored from their archived branch', async (t) => {
  const root = await makeRepo(t, 'superteam-worktree-archive-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const created = await createTask(store, 'Archive before cleanup', ['developer'], ['src-archived.txt'])
  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  await fs.writeFile(path.join(claim.worktree_path, 'src-archived.txt'), 'preserve this work\n', 'utf8')
  const interrupted = await store.interruptEmployeeWork({
    sessionId: 'pm-session',
    employee_uid: 'E0004',
    reason: 'Pause this step for worktree cleanup.',
  })
  assert.equal(interrupted.status, 'needs_human')

  let list = await store.worktreeList({ sessionId: 'pm-session' })
  let entry = list.worktrees[0]
  assert.equal(entry.task_status, 'needs_human')
  assert.equal(entry.dirty, true)
  assert.equal(entry.can_cleanup, true)
  assert.ok(entry.changes.some(line => line.includes('src-archived.txt')))
  await assert.rejects(
    () => store.worktreeCleanup({ sessionId: 'pm-session', task_id: 'T0001', expected_revision: entry.revision }),
    (error) => error.code === 'WORKTREE_DIRTY',
  )
  assert.equal(await readText(path.join(claim.worktree_path, 'src-archived.txt')), 'preserve this work\n')

  const cleaned = await store.worktreeCleanup({
    sessionId: 'pm-session',
    task_id: 'T0001',
    expected_revision: entry.revision,
    archive_changes: true,
  })
  assert.equal(cleaned.archived_changes, true)
  assert.match(cleaned.archived_commit, /^[0-9a-f]{40}$/)
  assert.equal(await fs.access(claim.worktree_path).then(() => true, () => false), false)
  assert.match(git(root, ['log', '-1', '--format=%s', claim.worktree_branch]), /cleanup snapshot/)
  assert.match(git(root, ['branch', '--list', claim.worktree_branch]), new RegExp(claim.worktree_branch))

  const resumed = await store.resume({
    sessionId: 'pm-session',
    task_id: 'T0001',
    answer: 'Continue after the worktree snapshot.',
    expected_revision: cleaned.task_revision,
  })
  assert.equal(resumed.status, 'pending')
  const again = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(again.worktree_path, claim.worktree_path)
  assert.equal(await readText(path.join(again.worktree_path, 'src-archived.txt')), 'preserve this work\n')
  list = await store.worktreeList({ sessionId: 'pm-session' })
  assert.equal(list.total, 1)
  assert.equal(list.worktrees[0].directory_exists, true)
  assert.equal(list.worktrees[0].removed, false)

  await fs.writeFile(path.join(again.worktree_path, 'src-archived.txt'), 'discard this second edit\n', 'utf8')
  await store.interruptEmployeeWork({
    sessionId: 'pm-session',
    employee_uid: 'E0004',
    reason: 'Test destructive cleanup flags.',
  })
  entry = (await store.worktreeList({ sessionId: 'pm-session' })).worktrees[0]
  assert.equal(entry.dirty, true)
  await assert.rejects(
    () => store.worktreeCleanup({
      sessionId: 'pm-session',
      task_id: 'T0001',
      expected_revision: entry.revision,
      archive_changes: true,
      discard_changes: true,
    }),
    (error) => error.code === 'INVALID_ARGS',
  )
  const discarded = await store.worktreeCleanup({
    sessionId: 'pm-session',
    task_id: 'T0001',
    expected_revision: entry.revision,
    discard_changes: true,
  })
  assert.equal(discarded.discarded_changes, true)
  assert.equal(await fs.access(again.worktree_path).then(() => true, () => false), false)
})
