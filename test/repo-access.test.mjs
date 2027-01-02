import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from './versioned-store.mjs'
import { initGitRepo } from './git-fixture.mjs'
import { repoLevelForRoles, resolveGuardRepoPolicySync } from '../src/repo-access.mjs'

async function makeWorkspace(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-repo-access-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'design'), { recursive: true })
  await fs.mkdir(path.join(root, 'code'), { recursive: true })
  initGitRepo(path.join(root, 'design'))
  initGitRepo(path.join(root, 'code'))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

async function createActiveVersion(store, ticketIds) {
  const version = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Access version',
    objective: 'Deliver the access test ticket.',
    release_criteria: 'The ticket is delivered.',
    ticket_ids: ticketIds,
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: version.version_id,
    expected_revision: version.revision,
  })
  return version
}

test('repository access policy is explicit, validated, role-based and audited', async (t) => {
  const { store } = await makeWorkspace(t)
  const added = await store.repoAdd({
    sessionId: 'pm-session',
    id: 'design',
    path: 'design',
    access: { read: ['planner'], write: ['developer'] },
  })
  assert.deepEqual(added.repo.access, { read: ['planner'], write: ['developer'] })
  assert.equal(added.repo.access_explicit, true)
  const denied = await store.repoAdd({ sessionId: 'pm-session', id: 'code', path: 'code' })
  assert.deepEqual(denied.repo.access, { read: [], write: [] })
  assert.equal(denied.repo.access_explicit, true)
  await assert.rejects(
    () => store.repoAdd({ sessionId: 'pm-session', id: 'bad', path: 'design', access: { read: ['ghost'], write: [] } }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.repoAdd({ sessionId: 'pm-session', id: 'dup', path: 'design' }),
    (error) => error instanceof TeamError && error.code === 'REPO_PATH_INVALID',
  )
  const updated = await store.repoUpdate({
    sessionId: 'pm-session',
    repo_id: 'design',
    access: { read: ['planner', 'tester'], write: ['developer'] },
  })
  assert.deepEqual(updated.repo.access, { read: ['planner', 'tester'], write: ['developer'] })
  const events = await store.ledger.readEvents()
  const accessEvent = events.find(event => event.event === 'repo_access_updated' && event.repoId === 'design')
  assert.ok(accessEvent)
  assert.deepEqual(accessEvent.to, { read: ['planner', 'tester'], write: ['developer'] })
  const listed = await store.repoList({ sessionId: 'pm-session' })
  const main = listed.repos.find(repo => repo.id === 'main')
  assert.equal(main.access_explicit, false)
  assert.deepEqual([...main.access.write].sort(), ['auditor', 'balance', 'developer', 'planner', 'tester'])

  const roles = {
    pm: { assignable: false },
    planner: { assignable: true },
    developer: { assignable: true },
    tester: { assignable: true },
  }
  const access = { read: ['planner'], write: ['developer'] }
  assert.equal(repoLevelForRoles(access, roles, ['pm']), 'read', 'pm is implicitly read-only')
  assert.equal(repoLevelForRoles({ read: [], write: [] }, roles, ['pm']), 'read')
  assert.equal(repoLevelForRoles({ read: [], write: ['pm'] }, roles, ['pm']), 'write', 'pm write is explicit only')
  assert.equal(repoLevelForRoles(access, roles, ['planner', 'developer']), 'write', 'roles union takes the highest level')
  assert.equal(repoLevelForRoles(access, roles, ['planner']), 'read')
  assert.equal(repoLevelForRoles(access, roles, ['tester']), 'none')
})

test('deleting a role is blocked while an explicit repository policy grants it', async (t) => {
  const { root, store } = await makeWorkspace(t)
  const configFile = path.join(root, '.super-team', 'config.json')
  const raw = JSON.parse(await fs.readFile(configFile, 'utf8'))
  raw.roles.ghost = { name: 'Ghost', assignable: true }
  await fs.writeFile(configFile, JSON.stringify(raw, null, 2))
  await store.repoAdd({
    sessionId: 'pm-session',
    id: 'design',
    path: 'design',
    access: { read: ['ghost'], write: [] },
  })
  await assert.rejects(
    () => store.configureRole({ sessionId: 'pm-session', action: 'delete', role: 'ghost' }),
    (error) => error instanceof TeamError
      && error.code === 'ROLE_IN_USE'
      && /repository access still grants it: design/.test(error.message),
  )
  await store.repoUpdate({ sessionId: 'pm-session', repo_id: 'design', access: { read: [], write: [] } })
  const deleted = await store.configureRole({ sessionId: 'pm-session', action: 'delete', role: 'ghost' })
  assert.equal(deleted.action, 'delete')
})

test('claims, ready eligible employees and wake candidates require read access to every task repository', async (t) => {
  const { root, store } = await makeWorkspace(t)
  await store.repoAdd({
    sessionId: 'pm-session',
    id: 'design',
    path: 'design',
    access: { read: ['developer'], write: ['developer'] },
  })
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    repo_id: 'design',
    title: 'Design access gate',
    objective: 'Needs planner to work in design.',
    acceptance: 'Planner can claim only after read access.',
    steps: ['planner'],
  })
  const taskId = created.task_id
  await createActiveVersion(store, [taskId])
  await store.bindEmployeeChat({ employee_uid: 'E0002', sessionId: 'chat-planner' })

  const status = await store.status({ sessionId: 'pm-session' })
  const ready = status.ready.find(item => item.task_id === taskId)
  assert.equal(ready.can_claim, false)
  assert.deepEqual(ready.eligible_employee_uids, [])
  const blockedWork = await store.employeeWorkStatus({ employee_uid: 'E0002' })
  assert.equal(blockedWork.next_task_id, null)
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: taskId }),
    (error) => error instanceof TeamError && error.code === 'REPO_ACCESS_DENIED',
  )

  await store.repoUpdate({
    sessionId: 'pm-session',
    repo_id: 'design',
    access: { read: ['planner', 'developer'], write: ['developer'] },
  })
  const statusAfter = await store.status({ sessionId: 'pm-session' })
  const readyAfter = statusAfter.ready.find(item => item.task_id === taskId)
  assert.equal(readyAfter.can_claim, true)
  assert.ok(readyAfter.eligible_employee_uids.includes('E0002'))
  const available = await store.employeeWorkStatus({ employee_uid: 'E0002' })
  assert.equal(available.next_task_id, taskId)
  const claim = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  assert.equal(claim.role, 'planner')
  assert.equal(claim.employee_uid, 'E0002')
  assert.match(claim.instruction, /Repository access: design = read/)

  const pmPolicy = resolveGuardRepoPolicySync({ cwd: root, sessionId: 'pm-session', mode: 'pm' })
  assert.equal(pmPolicy.denied, false)
  assert.equal(pmPolicy.repos.find(repo => repo.id === 'design').level, 'read', 'pm is read-only unless listed in write')
  const chatPolicy = resolveGuardRepoPolicySync({ cwd: root, sessionId: 'chat-planner', mode: 'employee' })
  assert.equal(chatPolicy.denied, false)
  assert.equal(chatPolicy.roles.includes('planner'), true)
  assert.equal(chatPolicy.repos.find(repo => repo.id === 'design').level, 'read')
  const workerPolicy = resolveGuardRepoPolicySync({
    cwd: claim.worktree_path,
    sessionId: 'worker-session-not-bound',
    mode: 'employee',
  })
  assert.equal(workerPolicy.denied, false)
  assert.equal(workerPolicy.employeeUid, 'E0002')
  assert.equal(workerPolicy.repos.find(repo => repo.id === 'design').level, 'read')
})

test('a ticket spanning repositories requires read access to all of them', async (t) => {
  const { store } = await makeWorkspace(t)
  await store.repoAdd({ sessionId: 'pm-session', id: 'design', path: 'design', access: { read: ['planner'], write: ['planner'] } })
  await store.repoAdd({ sessionId: 'pm-session', id: 'code', path: 'code', access: { read: ['developer'], write: ['developer'] } })
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    repo_id: 'design',
    repo_ids: ['design', 'code'],
    title: 'Cross-repo access',
    objective: 'Planner must read both repositories.',
    acceptance: 'Only after both grants.',
    steps: ['planner'],
  })
  await createActiveVersion(store, [created.task_id])
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: created.task_id }),
    (error) => error instanceof TeamError && error.code === 'REPO_ACCESS_DENIED',
  )
  await store.repoUpdate({ sessionId: 'pm-session', repo_id: 'code', access: { read: ['planner', 'developer'], write: ['developer'] } })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(claim.role, 'planner')
  assert.deepEqual(claim.repo_ids, ['design', 'code'])
})
