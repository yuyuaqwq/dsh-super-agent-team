// Two real temporary git projects that exercise the new parallel mechanisms
// through the real TeamStore, real worktrees, real branches and real commands.
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TeamStore, TeamError } from '../src/team-store.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const acceptanceRoot = path.join(repoRoot, '.tmp', 'acceptance-parallel-architecture')
const PM = 'acceptance-pm'

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

async function readText(file) {
  return (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n')
}

async function makeProject(name, files) {
  const root = path.join(acceptanceRoot, name)
  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(root, { recursive: true })
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Superteam Acceptance'])
  git(root, ['config', 'user.email', 'superteam-acceptance@example.com'])
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content, 'utf8')
  }
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', 'acceptance project base'])
  return root
}

async function configure(store, extra) {
  return store.configureSettings({
    sessionId: PM,
    max_parallel_workers: 3,
    integration_command: 'node -e "console.log(\'integration-check ok\')"',
    ...extra,
  })
}

async function createVersioned(store, tasks, limit = 20) {
  const ids = []
  for (const task of tasks) {
    const created = await store.taskCreate({ sessionId: PM, ...task })
    ids.push(created.task_id)
  }
  const version = await store.versionCreate({
    sessionId: PM,
    title: 'Acceptance version',
    objective: 'Exercise the acceptance scenarios.',
    release_criteria: 'Every referenced ticket can be delivered.',
    ticket_ids: ids,
    max_items_per_version: limit,
  })
  await store.versionActivate({
    sessionId: PM,
    version_id: version.version_id,
    expected_revision: version.revision,
  })
  return { ids, version }
}

async function claim(store, taskId) {
  return store.claim({ sessionId: PM, task_id: taskId })
}

async function complete(store, taskId, claimValue, outcome = 'done', summary = 'acceptance step done') {
  return store.complete({
    sessionId: PM,
    task_id: taskId,
    token: claimValue.token,
    outcome,
    summary,
    evidence: 'real acceptance project evidence',
    memory_note: 'none',
  })
}

async function expectCode(fn, code) {
  let thrown = null
  try {
    await fn()
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown, `expected ${code} but no error was thrown`)
  assert.equal(thrown instanceof TeamError ? thrown.code : thrown.code, code, thrown.message)
  return thrown
}

const integrationCheck = [
  "import fs from 'node:fs'",
  "for (const name of fs.readdirSync('src')) {",
  "  const text = fs.readFileSync(`src/${name}`, 'utf8')",
  "  if (/^(<<<<<<<|=======|>>>>>>>)/m.test(text)) {",
  "    console.error('conflict marker left in', name)",
  '    process.exit(3)',
  '  }',
  '}',
  "console.log('integration-check ok')",
  '',
].join('\n')

async function projectA() {
  const root = await makeProject('project-a', {
    'src/app.txt': `${Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join('\n')}\n`,
    'src/conflict.txt': 'base\n',
    'tests/integration-check.mjs': integrationCheck,
  })
  const store = new TeamStore(root)
  await store.status({ sessionId: PM })
  await configure(store, {
    max_parallel_workers: 3,
    integration_command: 'node tests/integration-check.mjs',
    write_scope_mode: 'advisory',
  })
  const { ids } = await createVersioned(store, [
    { title: 'Same file top', objective: 'Edit the top of src/app.txt.', acceptance: 'Top line changed.', steps: ['developer', 'tester'], write_scopes: ['src/app.txt'] },
    { title: 'Same file bottom', objective: 'Edit the bottom of src/app.txt.', acceptance: 'Bottom line changed.', steps: ['developer', 'tester'], write_scopes: ['src/app.txt'] },
    { title: 'Conflict first', objective: 'Own the first conflict edit.', acceptance: 'Merged first.', steps: ['developer'], write_scopes: ['src/conflict.txt'] },
    { title: 'Conflict second', objective: 'Own the second conflict edit.', acceptance: 'Resolved on its branch.', steps: ['developer'], write_scopes: ['src/conflict.txt'] },
    { title: 'Independent', objective: 'Edit an unrelated file.', acceptance: 'Merged while another task conflicts.', steps: ['developer'], write_scopes: ['src/independent.txt'] },
  ])
  const top = await claim(store, ids[0])
  const bottom = await claim(store, ids[1])
  assert.notEqual(top.worker_name, bottom.worker_name)
  const original = await readText(path.join(root, 'src', 'app.txt'))
  await fs.writeFile(path.join(top.worktree_path, 'src', 'app.txt'), original.replace('line 1', 'line 1 top task'), 'utf8')
  await fs.writeFile(path.join(bottom.worktree_path, 'src', 'app.txt'), original.replace('line 12', 'line 12 bottom task'), 'utf8')
  const topDev = await complete(store, ids[0], top, 'done', 'top developer checkpoint')
  assert.equal(topDev.checkpoints.length, 1)
  assert.equal(topDev.checkpoints[0].committed, true)
  const bottomDev = await complete(store, ids[1], bottom, 'done', 'bottom developer checkpoint')
  assert.equal(bottomDev.checkpoints[0].committed, true)
  const topTester = await claim(store, ids[0])
  const topDone = await complete(store, ids[0], topTester, 'done', 'top edit merged')
  assert.equal(topDone.status, 'ready_delivery')
  const bottomTester = await claim(store, ids[1])
  const bottomDone = await complete(store, ids[1], bottomTester, 'done', 'bottom edit merged')
  assert.equal(bottomDone.status, 'ready_delivery')
  const mergedApp = await readText(path.join(root, 'src', 'app.txt'))
  assert.match(mergedApp, /line 1 top task/)
  assert.match(mergedApp, /line 12 bottom task/)
  assert.match(await readText(path.join(root, topDone.integration.output_path)), /integration-check ok/)

  const conflictFirst = await claim(store, ids[2])
  const conflictSecond = await claim(store, ids[3])
  const independent = await claim(store, ids[4])
  await fs.writeFile(path.join(conflictFirst.worktree_path, 'src', 'conflict.txt'), 'first task\n', 'utf8')
  await fs.writeFile(path.join(conflictSecond.worktree_path, 'src', 'conflict.txt'), 'second task\n', 'utf8')
  await fs.writeFile(path.join(independent.worktree_path, 'src', 'independent.txt'), 'independent task\n', 'utf8')
  const firstDone = await complete(store, ids[2], conflictFirst, 'done', 'first conflict edit merged')
  assert.equal(firstDone.status, 'ready_delivery')
  const conflicted = await complete(store, ids[3], conflictSecond, 'done', 'second conflict edit conflicts')
  assert.equal(conflicted.status, 'pending')
  assert.equal(conflicted.current_role, 'developer')
  assert.equal(conflicted.integration_failure.code, 'INTEGRATION_CONFLICT')
  assert.deepEqual(conflicted.integration_failure.conflict_files, ['src/conflict.txt'])
  assert.equal(await readText(path.join(root, 'src', 'conflict.txt')), 'first task\n')
  const independentDone = await complete(store, ids[4], independent, 'done', 'independent task merged despite conflict')
  assert.equal(independentDone.status, 'ready_delivery')
  assert.equal(await readText(path.join(root, 'src', 'independent.txt')), 'independent task\n')
  const retry = await claim(store, ids[3])
  assert.equal(retry.worktree_path, conflictSecond.worktree_path)
  await fs.writeFile(path.join(retry.worktree_path, 'src', 'conflict.txt'), 'first task\nsecond task\n', 'utf8')
  git(retry.worktree_path, ['add', 'src/conflict.txt'])
  const resolved = await complete(store, ids[3], retry, 'done', 'conflict resolved by developer')
  assert.equal(resolved.status, 'ready_delivery')
  assert.equal(await readText(path.join(root, 'src', 'conflict.txt')), 'first task\nsecond task\n')
  const queue = await store.mergeQueueStatus({ sessionId: PM })
  const entries = queue.queues.find(item => item.repo_id === 'main').entries
  assert.equal(entries.filter(entry => entry.status === 'merged').length, 5)
  assert.equal(entries.filter(entry => entry.status === 'failed').length, 1)
  assert.ok(entries.some(entry => entry.status === 'merged' && /^[0-9a-f]{40}$/.test(entry.base_commit ?? '') && /^[0-9a-f]{40}$/.test(entry.merge_commit ?? '')))
  console.log('PASS project-a: parallel same-file merge, checkpoints, isolated integration, conflict rework, queue continuation')
  return root
}

async function projectB() {
  const root = await makeProject('project-b', {
    'README.md': 'acceptance project B\n',
    'src/placeholder.txt': 'ready\n',
  })
  const store = new TeamStore(root)
  await store.status({ sessionId: PM })
  await configure(store, {
    max_parallel_workers: 4,
    max_items_per_version: 12,
    resource_pools: {
      qa: { members: ['tester'], capacity: 1 },
      audit: { members: ['auditor'], capacity: 1 },
    },
  })
  const taskArgs = index => ({
    sessionId: PM,
    title: `Acceptance ticket ${index}`,
    objective: 'Belong to a large active version or backlog.',
    acceptance: 'Recorded and claimable.',
    steps: ['developer'],
    write_scopes: [`src/ticket-${index}.txt`],
  })
  const create = async (args) => store.taskCreate(args)
  const tasks = [
    { ...taskArgs(1), title: 'QA one', steps: ['tester'], write_scopes: ['tests/qa-one'] },
    { ...taskArgs(2), title: 'Audit one', steps: ['auditor'], write_scopes: ['audit/one'] },
    { ...taskArgs(3), title: 'QA two', steps: ['tester'], write_scopes: ['tests/qa-two'] },
    taskArgs(4),
    taskArgs(5),
    taskArgs(6),
    taskArgs(7),
  ]
  const initial = []
  for (const task of tasks) initial.push((await create(task)).task_id)
  const created = await store.versionCreate({
    sessionId: PM,
    title: 'Large active version',
    objective: 'Hold more than five tickets.',
    release_criteria: 'All referenced tickets delivered.',
    ticket_ids: initial,
    max_items_per_version: 12,
  })
  await store.versionActivate({
    sessionId: PM,
    version_id: created.version_id,
    expected_revision: created.revision,
  })
  assert.equal(created.ticket_ids.length, 7)
  const extra = await create(taskArgs(8))
  let current = (await store.versionList({})).versions.find(item => item.id === created.version_id)
  const expanded = await store.versionUpdatePlan({
    sessionId: PM,
    version_id: created.version_id,
    expected_revision: current.revision,
    ticket_ids: [...initial, extra.task_id],
  })
  assert.equal(expanded.version.link.ticket_ids.length, 8)

  const qaOne = await claim(store, initial[0])
  assert.equal(qaOne.role, 'tester')
  const auditOne = await claim(store, initial[1])
  assert.equal(auditOne.role, 'auditor')
  await expectCode(() => claim(store, initial[2]), 'RESOURCE_LOCKED')
  await configure(store, {
    max_parallel_workers: 4,
    max_items_per_version: 12,
    resource_pools: {
      qa: { members: ['tester'], capacity: 2 },
      audit: { members: ['auditor'], capacity: 1 },
    },
  })
  const qaTwo = await claim(store, initial[2])
  assert.equal(qaTwo.role, 'tester')

  const epic = await create({ ...taskArgs(9), title: 'Unversioned epic', steps: ['planner', 'developer'], write_scopes: [] })
  const child = await create({ ...taskArgs(10), title: 'Versioned child', parent_id: epic.task_id })
  current = (await store.versionList({})).versions.find(item => item.id === created.version_id)
  const withChild = await store.versionUpdatePlan({
    sessionId: PM,
    version_id: created.version_id,
    expected_revision: current.revision,
    ticket_ids: [...initial, extra.task_id, child.task_id],
  })
  assert.equal(withChild.version.link.ticket_ids.length, 9)
  const progress = await store.taskProgress({
    sessionId: PM,
    task_id: epic.task_id,
    action: 'record',
    kind: 'prework',
    summary: '策划预研完成：已拆分子票，并记录验收清单。',
    evidence: 'checklist.md',
    target_version_id: created.version_id,
  })
  assert.equal(progress.recorded, true)
  assert.equal(progress.status, 'pending')
  await expectCode(() => claim(store, epic.task_id), 'TICKET_NOT_VERSIONED')
  const childClaim = await claim(store, child.task_id)
  assert.equal(childClaim.role, 'developer')
  const tickets = await store.ticketList({ limit: 200 })
  assert.equal(tickets.total, 10)
  for (const id of [...initial, extra.task_id, child.task_id]) {
    assert.equal(tickets.items.find(item => item.task_id === id).version_id, created.version_id)
  }
  const finalVersion = (await store.versionList({})).versions.find(item => item.id === created.version_id)
  assert.equal(finalVersion.ticket_ids.length, 9)
  assert.ok(finalVersion.ticket_ids.length > 5)
  console.log('PASS project-b: separate qa/audit pools with capacity, active version over five tickets, unversioned pre-work, epic child in version')
  return root
}

async function main() {
  await fs.rm(acceptanceRoot, { recursive: true, force: true })
  await fs.mkdir(acceptanceRoot, { recursive: true })
  const a = await projectA()
  const b = await projectB()
  console.log(JSON.stringify({
    acceptance: 'passed',
    projects: {
      'project-a': a,
      'project-b': b,
    },
  }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
