import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { TeamStore, TeamError } from '../src/team-store.mjs'

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

async function makeRepo(t, prefix = 'superteam-arch-') {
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

async function readText(file) {
  return (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n')
}

async function configure(store, extra = {}) {
  return store.configureSettings({
    sessionId: 'pm-session',
    max_parallel_workers: 3,
    integration_command: 'node -e "console.log(\'integration-ok\')"',
    ...extra,
  })
}

async function createVersioned(store, tasks, { limit = 20 } = {}) {
  const ids = []
  for (const task of tasks) {
    const created = await store.taskCreate({ sessionId: 'pm-session', ...task })
    ids.push(created.task_id)
  }
  const version = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Architecture test version',
    objective: 'Exercise the new parallel mechanisms.',
    release_criteria: 'Every fixture ticket is delivered.',
    ticket_ids: ids,
    max_items_per_version: limit,
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: version.version_id,
    expected_revision: version.revision,
  })
  return { ids, version }
}

async function complete(store, taskId, claim, outcome, extras = {}) {
  return store.complete({
    sessionId: 'pm-session',
    task_id: taskId,
    token: claim.token,
    outcome,
    summary: extras.summary ?? `${outcome} from ${taskId}`,
    evidence: extras.evidence ?? 'evidence',
    memory_note: 'none',
    ...extras.args,
  })
}

test('advisory write scopes allow overlapping claims and report overlap paths in claim and status', async (t) => {
  const root = await makeRepo(t)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, { max_parallel_workers: 2, write_scope_mode: 'advisory' })
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'pm-session',
      title: 'Missing scopes',
      objective: 'Must fail in advisory mode.',
      acceptance: 'Rejected.',
      steps: ['developer'],
    }),
    (error) => error.code === 'WRITE_SCOPES_REQUIRED',
  )
  const { ids } = await createVersioned(store, [
    { title: 'Advisory A', objective: 'A', acceptance: 'A', steps: ['developer'], write_scopes: ['src/shared'] },
    { title: 'Advisory B', objective: 'B', acceptance: 'B', steps: ['developer'], write_scopes: ['src/shared/file.js'] },
  ], { limit: 5 })
  const first = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  const second = await store.claim({ sessionId: 'pm-session', task_id: ids[1] })
  assert.equal(first.kind, 'work')
  assert.equal(second.kind, 'work')
  assert.equal(second.write_scope_mode, 'advisory')
  assert.ok(second.overlapping_write_scopes.some(item => item.task_id === ids[0]
    && item.scopes.includes('src/shared')
    && item.scopes.includes('src/shared/file.js')))
  const status = await store.status({ sessionId: 'pm-session' })
  assert.equal(status.parallel.write_scope_mode, 'advisory')
  const active = status.active.find(item => item.task_id === ids[0])
  assert.ok(active.overlapping_write_scopes.some(item => item.task_id === ids[1]))

})

test('strict mode keeps overlapping hard locks but empty scopes no longer lock the whole project', async (t) => {
  const root = await makeRepo(t)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, { max_parallel_workers: 2, write_scope_mode: 'strict' })
  const { ids } = await createVersioned(store, [
    { title: 'Strict A', objective: 'A', acceptance: 'A', steps: ['developer'], write_scopes: ['src/shared'] },
    { title: 'Strict B', objective: 'B', acceptance: 'B', steps: ['developer'], write_scopes: ['src/shared/x.js'] },
    { title: 'Empty A', objective: 'A', acceptance: 'A', steps: ['developer'], write_scopes: [] },
    { title: 'Empty B', objective: 'B', acceptance: 'B', steps: ['developer'], write_scopes: [] },
  ], { limit: 10 })
  await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: ids[1] }),
    (error) => error.code === 'WRITE_SCOPE_LOCKED',
  )
  const emptyA = await store.claim({ sessionId: 'pm-session', task_id: ids[2] })
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: ids[3] }),
    (error) => error.code === 'PARALLEL_LIMIT',
    'empty scopes still respect the parallel worker limit',
  )
  assert.equal(emptyA.kind, 'work')
  await store.complete({
    sessionId: 'pm-session',
    task_id: ids[2],
    token: emptyA.token,
    outcome: 'retry',
    summary: 'Return the slot for the next empty-scope claim.',
    memory_note: 'none',
  })
  const emptyB = await store.claim({ sessionId: 'pm-session', task_id: ids[3] })
  assert.equal(emptyB.kind, 'work')
  assert.equal((await store.status({ sessionId: 'pm-session' })).active.filter(item => [ids[0], ids[3]].includes(item.task_id)).length, 2)
})

test('merge queue auto-commits step checkpoints and merges same-file edits at different positions', async (t) => {
  const root = await makeRepo(t, 'superteam-queue-merge-')
  const original = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join('\n') + '\n'
  await fs.writeFile(path.join(root, 'app.txt'), original, 'utf8')
  git(root, ['add', 'app.txt'])
  git(root, ['commit', '-q', '-m', 'add app'])
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, { write_scope_mode: 'advisory' })
  const { ids } = await createVersioned(store, [
    { title: 'Top edit', objective: 'Edit top', acceptance: 'Top changed', steps: ['developer', 'tester'], write_scopes: ['app.txt'] },
    { title: 'Bottom edit', objective: 'Edit bottom', acceptance: 'Bottom changed', steps: ['developer', 'tester'], write_scopes: ['app.txt'] },
  ])

  const aDev = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  const bDev = await store.claim({ sessionId: 'pm-session', task_id: ids[1] })
  assert.notEqual(aDev.worker_name, bDev.worker_name)
  await fs.writeFile(path.join(aDev.worktree_path, 'app.txt'), original.replace('line 1', 'line 1 (top task)'), 'utf8')
  await fs.writeFile(path.join(bDev.worktree_path, 'app.txt'), original.replace('line 12', 'line 12 (bottom task)'), 'utf8')

  const aDevDone = await complete(store, ids[0], aDev, 'done', { summary: 'Top edit checkpoint.' })
  assert.equal(aDevDone.status, 'pending')
  assert.equal(aDevDone.current_role, 'tester')
  assert.equal(aDevDone.checkpoints.length, 1)
  assert.equal(aDevDone.checkpoints[0].committed, true)
  assert.match(git(root, ['log', '-1', '--format=%s', aDev.worktree_branch]), /superteam checkpoint: T0001 step 1/)
  assert.equal(await readText(path.join(aDev.worktree_path, 'app.txt')), original.replace('line 1', 'line 1 (top task)'))

  const aTester = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  assert.equal(aTester.role, 'tester')
  const aDone = await complete(store, ids[0], aTester, 'done', { summary: 'Top edit merged.' })
  assert.equal(aDone.status, 'ready_delivery')
  assert.equal(aDone.integration.merged, true)
  assert.equal(aDone.integration.strategy, 'serial-merge-queue')
  assert.match(aDone.integration.merge_commit, /^[0-9a-f]{40}$/)
  assert.match(aDone.integration.base_commit, /^[0-9a-f]{40}$/)
  assert.match(await readText(path.join(root, aDone.integration.output_path)), /integration-ok/)
  assert.match(await readText(path.join(root, 'app.txt')), /line 1 \(top task\)/)

  const bDevDone = await complete(store, ids[1], bDev, 'done', { summary: 'Bottom edit checkpoint.' })
  assert.equal(bDevDone.checkpoints[0].committed, true)
  const bTester = await store.claim({ sessionId: 'pm-session', task_id: ids[1] })
  const bDone = await complete(store, ids[1], bTester, 'done', { summary: 'Bottom edit merged.' })
  assert.equal(bDone.status, 'ready_delivery')
  assert.equal(bDone.integration.merged, true)
  const merged = await readText(path.join(root, 'app.txt'))
  assert.match(merged, /line 1 \(top task\)/)
  assert.match(merged, /line 12 \(bottom task\)/)
  assert.match(await readText(path.join(root, bDone.integration.output_path)), /integration-ok/)

  const queue = await store.mergeQueueStatus({ sessionId: 'pm-session' })
  assert.equal(queue.integration, 'merge-queue')
  const mainQueue = queue.queues.find(item => item.repo_id === 'main')
  assert.equal(mainQueue.entries.filter(entry => entry.status === 'merged').length, 2)
  for (const entry of mainQueue.entries.filter(item => item.status === 'merged')) {
    assert.match(entry.base_commit, /^[0-9a-f]{40}$/)
    assert.match(entry.merge_commit, /^[0-9a-f]{40}$/)
    assert.ok(entry.task_base_commit)
  }
})

test('a merge conflict keeps main clean, returns the task to developer, and does not block another queue item', async (t) => {
  const root = await makeRepo(t, 'superteam-queue-conflict-')
  await fs.writeFile(path.join(root, 'conflict.txt'), 'base\n', 'utf8')
  git(root, ['add', 'conflict.txt'])
  git(root, ['commit', '-q', '-m', 'add conflict file'])
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, { write_scope_mode: 'advisory' })
  const { ids } = await createVersioned(store, [
    { title: 'First conflict edit', objective: 'Edit', acceptance: 'Merged', steps: ['developer'], write_scopes: ['conflict.txt'] },
    { title: 'Second conflict edit', objective: 'Edit', acceptance: 'Must rework', steps: ['developer'], write_scopes: ['conflict.txt'] },
    { title: 'Independent edit', objective: 'Edit', acceptance: 'Merged', steps: ['developer'], write_scopes: ['other.txt'] },
  ])
  const first = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  const second = await store.claim({ sessionId: 'pm-session', task_id: ids[1] })
  const independent = await store.claim({ sessionId: 'pm-session', task_id: ids[2] })
  await fs.writeFile(path.join(first.worktree_path, 'conflict.txt'), 'first task\n', 'utf8')
  await fs.writeFile(path.join(second.worktree_path, 'conflict.txt'), 'second task\n', 'utf8')
  await fs.writeFile(path.join(independent.worktree_path, 'other.txt'), 'independent task\n', 'utf8')

  const firstDone = await complete(store, ids[0], first, 'done', { summary: 'First merged.' })
  assert.equal(firstDone.status, 'ready_delivery')
  assert.equal(await readText(path.join(root, 'conflict.txt')), 'first task\n')

  const secondDone = await complete(store, ids[1], second, 'done', { summary: 'Second hits conflict.' })
  assert.equal(secondDone.status, 'pending')
  assert.equal(secondDone.current_role, 'developer')
  assert.equal(secondDone.integration_failure.code, 'INTEGRATION_CONFLICT')
  assert.deepEqual(secondDone.integration_failure.conflict_files, ['conflict.txt'])
  assert.match(secondDone.integration_failure.conflict_summary, /conflict\.txt/)
  assert.equal(await readText(path.join(root, 'conflict.txt')), 'first task\n', 'main keeps the already merged version')
  assert.equal(await readText(path.join(root, 'other.txt')).catch(() => null), null)
  assert.match(await readText(path.join(second.worktree_path, 'conflict.txt')), /<<<<<<<|=======/)

  const independentDone = await complete(store, ids[2], independent, 'done', { summary: 'Independent merged.' })
  assert.equal(independentDone.status, 'ready_delivery')
  assert.equal(independentDone.integration.merged, true)
  assert.equal(await readText(path.join(root, 'other.txt')), 'independent task\n')

  const retry = await store.claim({ sessionId: 'pm-session', task_id: ids[1] })
  assert.equal(retry.role, 'developer')
  assert.equal(retry.worktree_path, second.worktree_path)
  await fs.writeFile(path.join(retry.worktree_path, 'conflict.txt'), 'first task\nsecond task\n', 'utf8')
  git(retry.worktree_path, ['add', 'conflict.txt'])
  const resolved = await complete(store, ids[1], retry, 'done', { summary: 'Conflict resolved by developer.' })
  assert.equal(resolved.status, 'ready_delivery')
  assert.equal(resolved.integration.merged, true)
  assert.equal(await readText(path.join(root, 'conflict.txt')), 'first task\nsecond task\n')

  const queue = await store.mergeQueueStatus({ sessionId: 'pm-session' })
  const mainQueue = queue.queues.find(item => item.repo_id === 'main')
  const failed = mainQueue.entries.find(entry => entry.status === 'failed')
  assert.ok(failed)
  assert.deepEqual(failed.failure.conflict_files, ['conflict.txt'])
})

test('resource pools let tester and auditor work separately, expose capacity, and honor exclusive check slots', async (t) => {
  const root = await makeRepo(t, 'superteam-pools-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, {
    max_parallel_workers: 4,
    resource_pools: {
      qa: { members: ['tester'], capacity: 1 },
      audit: { members: ['auditor'], capacity: 1 },
    },
  })
  const { ids } = await createVersioned(store, [
    { title: 'QA one', objective: 'QA', acceptance: 'QA', steps: ['tester'], write_scopes: ['tests/one'] },
    { title: 'Audit one', objective: 'Audit', acceptance: 'Audit', steps: ['auditor'], write_scopes: ['audit/one'] },
    { title: 'QA two', objective: 'QA', acceptance: 'QA', steps: ['tester'], write_scopes: ['tests/two'] },
    { title: 'Developer with exclusive QA slot', objective: 'Audit', acceptance: 'Audit', steps: ['developer'], write_scopes: ['audit/two'], exclusive_scopes: ['qa'] },
  ])
  const qaOne = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  assert.equal(qaOne.role, 'tester')
  const auditOne = await store.claim({ sessionId: 'pm-session', task_id: ids[1] })
  assert.equal(auditOne.role, 'auditor')
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: ids[2] }),
    (error) => error.code === 'RESOURCE_LOCKED' && /resource pool "qa" is full/.test(error.message),
  )
  await configure(store, {
    max_parallel_workers: 4,
    resource_pools: {
      qa: { members: ['tester'], capacity: 2 },
      audit: { members: ['auditor'], capacity: 1 },
    },
  })
  const qaTwo = await store.claim({ sessionId: 'pm-session', task_id: ids[2] })
  assert.equal(qaTwo.role, 'tester')
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: ids[3] }),
    (error) => error.code === 'RESOURCE_LOCKED' && /exclusive resource "qa"/.test(error.message),
  )
  const status = await store.status({ sessionId: 'pm-session' })
  assert.deepEqual(status.parallel.resource_pools.qa, { members: ['tester'], capacity: 2 })
  assert.deepEqual(status.parallel.resource_pools.audit, { members: ['auditor'], capacity: 1 })
})

test('version limits are configurable above five, active versions can be adjusted, and unversioned work stays visible', async (t) => {
  const root = await makeRepo(t, 'superteam-version-config-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const configured = await store.configureSettings({ sessionId: 'pm-session', max_items_per_version: 10 })
  assert.equal(configured.settings.maxItemsPerVersion, 10)
  const taskArgs = index => ({
    sessionId: 'pm-session',
    title: `Version ticket ${index}`,
    objective: 'Belongs to a version.',
    acceptance: 'Delivered.',
    steps: ['developer'],
    write_scopes: [`src/file-${index}.txt`],
  })
  const initialIds = []
  for (let index = 1; index <= 7; index += 1) {
    initialIds.push((await store.taskCreate(taskArgs(index))).task_id)
  }
  const created = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Large milestone',
    objective: 'Hold ten tickets.',
    release_criteria: 'All delivered.',
    ticket_ids: initialIds,
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: created.version_id,
    expected_revision: created.revision,
  })
  assert.ok(created.ticket_ids.length === 7)

  const extraIds = []
  for (let index = 8; index <= 11; index += 1) extraIds.push((await store.taskCreate(taskArgs(index))).task_id)
  let version = await store.versionGet({ version_id: created.version_id })
  let listed = await store.versionList({})
  let current = listed.versions.find(item => item.id === created.version_id)
  const ten = [...initialIds, ...extraIds.slice(0, 3)]
  const updatedTen = await store.versionUpdatePlan({
    sessionId: 'pm-session',
    version_id: created.version_id,
    expected_revision: current.revision,
    ticket_ids: ten,
  })
  assert.equal(updatedTen.version.link.ticket_ids.length, 10)
  current = (await store.versionList({})).versions.find(item => item.id === created.version_id)
  await assert.rejects(
    () => store.versionUpdatePlan({
      sessionId: 'pm-session',
      version_id: created.version_id,
      expected_revision: current.revision,
      ticket_ids: [...ten, extraIds[3]],
    }),
    (error) => error.code === 'VERSION_TOO_LARGE' && /at most 10 tickets/.test(error.message),
  )
  const raised = await store.versionUpdatePlan({
    sessionId: 'pm-session',
    version_id: created.version_id,
    expected_revision: current.revision,
    max_items_per_version: 12,
    ticket_ids: [...ten, extraIds[3]],
  })
  assert.equal(raised.version.max_items_per_version, 12)
  assert.equal(raised.version.policy.max_items_per_version, 12)
  assert.equal(raised.version.link.ticket_ids.length, 11)
  current = (await store.versionList({})).versions.find(item => item.id === created.version_id)
  await assert.rejects(
    () => store.versionUpdatePlan({
      sessionId: 'pm-session',
      version_id: created.version_id,
      expected_revision: current.revision,
      max_items_per_version: 5,
    }),
    (error) => error.code === 'VERSION_TOO_LARGE',
  )

  const epic = await store.taskCreate({ ...taskArgs('epic'), title: 'Large epic parent', write_scopes: [] })
  const child = await store.taskCreate({ ...taskArgs('child'), title: 'Child ticket', parent_id: epic.task_id })
  const withChild = await store.versionUpdatePlan({
    sessionId: 'pm-session',
    version_id: created.version_id,
    expected_revision: current.revision,
    ticket_ids: [...ten, extraIds[3], child.task_id],
  })
  assert.equal(withChild.version.link.ticket_ids.length, 12)
  const progress = await store.taskProgress({
    sessionId: 'pm-session',
    task_id: epic.task_id,
    action: 'record',
    kind: 'prework',
    summary: '策划预研已完成：拆出子票并整理了验收清单。',
    evidence: '验收清单见任务资料 checklist.md',
    target_version_id: created.version_id,
  })
  assert.equal(progress.recorded, true)
  assert.equal(progress.status, 'pending')
  assert.equal(progress.prework_count, 1)
  const detail = await store.ticketDetail({ task_id: epic.task_id })
  assert.equal(detail.ticket.version_id, null)
  assert.equal(detail.ticket.prework.length, 1)
  assert.equal(detail.ticket.prework[0].target_version_id, created.version_id)
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: epic.task_id }),
    (error) => error.code === 'TICKET_NOT_VERSIONED',
  )
  const childClaim = await store.claim({ sessionId: 'pm-session', task_id: child.task_id })
  assert.equal(childClaim.kind, 'work')
  const finalVersion = (await store.versionList({})).versions.find(item => item.id === created.version_id)
  assert.ok(finalVersion.ticket_ids.includes(child.task_id))
  assert.ok(finalVersion.ticket_ids.length > 5)
  const allTickets = await store.ticketList({ limit: 200 })
  assert.equal(allTickets.total, 13)
  for (const id of [...ten, extraIds[3]]) {
    assert.equal(allTickets.items.find(item => item.task_id === id).version_id, created.version_id)
  }
})

test('failure budget can count consecutive failures and resume with a new audited plan', async (t) => {
  const root = await makeRepo(t, 'superteam-failures-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const configFile = path.join(root, '.super-team', 'config.json')
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'))
  config.settings.maxFailures = 2
  await fs.writeFile(configFile, JSON.stringify(config, null, 2))
  const { ids } = await createVersioned(store, [
    { title: 'Budget task', objective: 'Exercise failure budget.', acceptance: 'Delivered.', steps: ['developer', 'tester'], write_scopes: ['src/budget.txt'] },
  ])
  const dev = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  const firstDevName = dev.worker_name
  await complete(store, ids[0], dev, 'done', { summary: 'First dev pass.' })
  let tester = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  let failed = await complete(store, ids[0], tester, 'changes', { summary: 'First review failure.' })
  assert.equal(failed.status, 'pending')
  assert.equal(failed.failures, 1)
  assert.equal(failed.failure_stats.total, 1)
  assert.equal(failed.failure_stats.consecutive, 1)

  const dev2 = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  assert.notEqual(dev2.worker_name, firstDevName)
  await complete(store, ids[0], dev2, 'done', { summary: 'Fix round one.' })
  tester = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  failed = await complete(store, ids[0], tester, 'changes', { summary: 'Second review failure in a new round.' })
  assert.equal(failed.status, 'pending', 'a successful developer round resets the consecutive budget')
  assert.equal(failed.failures, 1)
  assert.equal(failed.failure_stats.total, 2)
  assert.equal(failed.failure_stats.consecutive, 1)

  const dev3 = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  const retry = await complete(store, ids[0], dev3, 'retry', { summary: 'Same round retry.' })
  assert.equal(retry.status, 'needs_human')
  assert.equal(retry.failure_stats.consecutive, 2)
  assert.equal(retry.failure_stats.total, 3)
  const resumed = await store.resume({
    sessionId: 'pm-session',
    task_id: ids[0],
    expected_revision: retry.revision,
    answer: 'Use a narrower parser and keep the public API.',
    plan: '新方案：先只改解析器边界，再补回归测试。',
  })
  assert.equal(resumed.status, 'pending')
  assert.equal(resumed.failures_before.consecutive, 2)
  assert.equal(resumed.failures_before.total, 3)
  assert.equal(resumed.failure_stats.consecutive, 0)
  assert.equal(resumed.failure_stats.total, 3)
  const detail = await store.ticketDetail({ task_id: ids[0] })
  assert.equal(detail.ticket.failures, 0)
  const planDecision = detail.ticket.decisions?.[detail.ticket.decisions.length - 1]
  const planHistory = detail.history.find(entry => entry.outcome === 'resume_plan')
  assert.ok(planHistory)
  assert.match(planHistory.summary, /新方案/)
})

test('shared task materials are writable across roles and outside every worktree, and pre-work notes do not claim', async (t) => {
  const root = await makeRepo(t, 'superteam-materials-')
  await fs.writeFile(path.join(root, 'shot.bin'), Buffer.from([0, 1, 2, 3]))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'dev-seat' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'qa-seat' })
  const unversioned = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Unversioned research',
    objective: 'Plan before versioning.',
    acceptance: 'Planning notes recorded.',
    steps: ['developer', 'tester'],
    write_scopes: ['src/research.txt'],
  })
  const versioned = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Versioned worker',
    objective: 'Worker writes shared report.',
    acceptance: 'Report shared.',
    steps: ['developer'],
    write_scopes: ['src/worker.txt'],
  })
  const version = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Materials version',
    objective: 'Activate one ticket.',
    release_criteria: 'Delivered.',
    ticket_ids: [versioned.task_id],
    max_items_per_version: 5,
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: version.version_id,
    expected_revision: version.revision,
  })

  const pmWritten = await store.taskMaterials({
    sessionId: 'pm-session',
    task_id: unversioned.task_id,
    action: 'write',
    name: 'checklist.md',
    content: '# Checklist\n- one\n',
  })
  assert.equal(pmWritten.material.relative_path, `.super-team/materials/${unversioned.task_id}/checklist.md`)
  const devWritten = await store.taskMaterials({
    sessionId: 'dev-seat',
    task_id: unversioned.task_id,
    action: 'append',
    name: 'checklist.md',
    content: '- two\n',
  })
  assert.equal(devWritten.written_by, 'E0004')
  const qaRead = await store.taskMaterials({
    sessionId: 'qa-seat',
    task_id: unversioned.task_id,
    action: 'read',
    name: 'checklist.md',
  })
  assert.match(qaRead.content, /- one/)
  assert.match(qaRead.content, /- two/)
  const qaWritten = await store.taskMaterials({
    sessionId: 'qa-seat',
    task_id: unversioned.task_id,
    action: 'write',
    name: 'test-plan.md',
    content: 'tester owns this note',
  })
  assert.equal(qaWritten.written_by, 'E0005')
  const imported = await store.taskMaterials({
    sessionId: 'pm-session',
    task_id: unversioned.task_id,
    action: 'import',
    name: 'shot.bin',
    source_path: 'shot.bin',
  })
  assert.equal(imported.material.bytes, 4)
  const listed = await store.taskMaterials({
    sessionId: 'dev-seat',
    task_id: unversioned.task_id,
    action: 'list',
  })
  assert.deepEqual(listed.materials.map(item => item.name).sort(), ['checklist.md', 'shot.bin', 'test-plan.md'])
  const progress = await store.taskProgress({
    sessionId: 'dev-seat',
    task_id: unversioned.task_id,
    action: 'record',
    kind: 'blocker',
    summary: '等待挂入下个里程碑版本后才能正式开工。',
    evidence: 'checklist.md',
  })
  assert.equal(progress.recorded, true)
  assert.equal(progress.status, 'pending')
  assert.equal((await store.ticketDetail({ task_id: unversioned.task_id })).ticket.prework.length, 1)

  const claim = await store.claim({ sessionId: 'pm-session', task_id: versioned.task_id })
  const workerReport = await store.taskMaterials({
    task_id: versioned.task_id,
    action: 'write',
    name: 'worker-report.md',
    content: 'report from the active worker',
    claim_token: claim.token,
  })
  assert.equal(workerReport.written_by, claim.employee_uid)
  const pmRead = await store.taskMaterials({
    sessionId: 'pm-session',
    task_id: versioned.task_id,
    action: 'read',
    name: 'worker-report.md',
  })
  assert.match(pmRead.content, /active worker/)
  await assert.rejects(
    () => store.taskMaterials({
      sessionId: 'qa-seat',
      task_id: versioned.task_id,
      action: 'read',
      name: 'worker-report.md',
    }),
    (error) => error.code === 'TASK_ACCESS_DENIED',
    'a role that is not on the ticket is not part of its collaboration area',
  )
})

test('queue mode does not require a clean main worktree: unrelated local changes survive integration', async (t) => {
  const root = await makeRepo(t, 'superteam-queue-dirty-main-')
  await fs.writeFile(path.join(root, 'local.txt'), 'committed\n', 'utf8')
  git(root, ['add', 'local.txt'])
  git(root, ['commit', '-q', '-m', 'add local'])
  await fs.writeFile(path.join(root, 'local.txt'), 'uncommitted local change\n', 'utf8')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, { write_scope_mode: 'advisory' })
  const { ids } = await createVersioned(store, [
    { title: 'Dirty main task', objective: 'Work while main is dirty.', acceptance: 'Merged.', steps: ['developer'], write_scopes: ['feature.txt'] },
  ])
  const claim = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  await fs.writeFile(path.join(claim.worktree_path, 'feature.txt'), 'from task\n', 'utf8')
  const done = await complete(store, ids[0], claim, 'done', { summary: 'Merged with unrelated dirty main.' })
  assert.equal(done.status, 'ready_delivery')
  assert.equal(done.integration.merged, true)
  assert.equal(await readText(path.join(root, 'feature.txt')), 'from task\n')
  assert.equal(await readText(path.join(root, 'local.txt')), 'uncommitted local change\n')
  assert.match(git(root, ['status', '--porcelain', '--', 'local.txt']), /local\.txt/)
})

test('queue regression returns to developer with evidence and can be retried on the same branch', async (t) => {
  const root = await makeRepo(t, 'superteam-queue-regression-')
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await configure(store, {
    write_scope_mode: 'advisory',
    integration_command: 'node -e "process.exit(require(\'fs\').existsSync(\'pass.flag\') ? 0 : 7)"',
  })
  const { ids } = await createVersioned(store, [
    { title: 'Regression task', objective: 'Pass integration after fix.', acceptance: 'Regression passes.', steps: ['developer'], write_scopes: ['feature.txt', 'pass.flag'] },
  ])
  const first = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  await fs.writeFile(path.join(first.worktree_path, 'feature.txt'), 'attempt one\n', 'utf8')
  const failed = await complete(store, ids[0], first, 'done', { summary: 'First attempt fails regression.' })
  assert.equal(failed.status, 'pending')
  assert.equal(failed.current_role, 'developer')
  assert.equal(failed.integration_failure.code, 'INTEGRATION_REGRESSION_FAILED')
  assert.equal(await readText(path.join(root, 'feature.txt')).catch(() => null), null)
  assert.equal(failed.integration_failure.branch, first.worktree_branch)
  assert.ok(failed.integration_failure.output_path)
  const failedLog = await readText(path.join(root, failed.integration_failure.output_path))
  assert.ok(failedLog.length >= 0)
  const queueAfterFailure = await store.mergeQueueStatus({ sessionId: 'pm-session' })
  const failedEntry = queueAfterFailure.queues.find(item => item.repo_id === 'main').entries.find(entry => entry.status === 'failed')
  assert.equal(failedEntry.failure.code, 'INTEGRATION_REGRESSION_FAILED')
  assert.ok(failedEntry.failure.output_path)

  const retry = await store.claim({ sessionId: 'pm-session', task_id: ids[0] })
  assert.equal(retry.worktree_path, first.worktree_path)
  await fs.writeFile(path.join(retry.worktree_path, 'pass.flag'), 'ok\n', 'utf8')
  const passed = await complete(store, ids[0], retry, 'done', { summary: 'Second attempt passes regression.' })
  assert.equal(passed.status, 'ready_delivery')
  assert.equal(passed.integration.merged, true)
  assert.equal(await readText(path.join(root, 'pass.flag')), 'ok\n')
  assert.equal(await readText(path.join(root, 'feature.txt')), 'attempt one\n')
})
