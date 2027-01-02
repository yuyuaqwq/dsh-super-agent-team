import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from '../src/team-store.mjs'
import { git, initGitRepo } from './git-fixture.mjs'

const OPEN_ACCESS = {
  read: ['planner', 'balance', 'developer', 'tester', 'auditor'],
  write: ['planner', 'balance', 'developer', 'tester', 'auditor'],
}

async function makeWorkspace(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-repos-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'design'), { recursive: true })
  await fs.mkdir(path.join(root, 'code'), { recursive: true })
  initGitRepo(path.join(root, 'design'))
  initGitRepo(path.join(root, 'code'))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

async function finishTask(store, taskId) {
  for (let guard = 0; guard < 30; guard += 1) {
    const status = await store.status({ sessionId: 'pm-session' })
    const ready = status.ready.find(item => item.task_id === taskId)
    if (!ready) {
      const delivered = status.recently_delivered?.find(item => item.id === taskId)
      if (delivered || status.tasks?.find(item => item.id === taskId)?.status === 'delivered') return
      throw new Error(`task ${taskId} is not ready`)
    }
    const claim = await store.claim({ sessionId: 'pm-session', task_id: taskId })
    if (claim.kind === 'delivery') {
      await store.deliver({ sessionId: 'pm-session', task_id: taskId, token: claim.token, report: `Delivered ${taskId}` })
      return
    }
    await store.complete({
      sessionId: 'pm-session',
      task_id: taskId,
      token: claim.token,
      outcome: 'done',
      summary: `Completed ${taskId} in ${claim.repo_id}`,
      evidence: 'repo integration test evidence',
      memory_note: 'none',
    })
  }
  throw new Error(`task ${taskId} did not finish`)
}

test('multi-repo tickets use per-repo worktrees, integrate into their own mainlines, and release records every repository SHA', async (t) => {
  const { root, store } = await makeWorkspace(t)
  const design = await store.repoAdd({ sessionId: 'pm-session', id: 'design', name: '设计仓库', path: 'design', integration_command: '', access: OPEN_ACCESS })
  assert.equal(design.repo.id, 'design')
  const code = await store.repoAdd({ sessionId: 'pm-session', id: 'code', name: '代码仓库', path: 'code', integration_command: 'node -e "process.exit(0)"', access: OPEN_ACCESS })
  assert.equal(code.repo.integration_command, 'node -e "process.exit(0)"')
  const release = await store.repoSetRelease({ sessionId: 'pm-session', repo_id: 'code' })
  assert.equal(release.release_repo_id, 'code')
  assert.equal((await store.repoList({ sessionId: 'pm-session' })).repos.find(repo => repo.id === 'main').is_main, true)

  const designTicket = await store.taskCreate({
    sessionId: 'pm-session',
    repo_id: 'design',
    title: 'Design the new system',
    objective: 'Write the design document.',
    acceptance: 'The design is reviewed.',
    steps: ['planner'],
  })
  assert.equal(designTicket.repo_id, 'design')
  const codeTicket = await store.taskCreate({
    sessionId: 'pm-session',
    repo_id: 'code',
    title: 'Implement the new system',
    objective: 'Implement and verify the design.',
    acceptance: 'The implementation is delivered.',
    steps: ['developer'],
  })
  assert.equal(codeTicket.repo_id, 'code')

  const version = await store.versionCreate({
    sessionId: 'pm-session',
    title: '多仓库版本',
    objective: 'Deliver design and code together.',
    release_criteria: 'Both tickets delivered and the release gate passes.',
    ticket_ids: [designTicket.task_id, codeTicket.task_id],
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: version.version_id,
    expected_revision: version.revision,
  })

  const designClaim = await store.claim({ sessionId: 'pm-session', task_id: designTicket.task_id })
  assert.equal(designClaim.repo_id, 'design')
  assert.equal(path.resolve(designClaim.worktree_path), path.resolve(root, '.super-team', 'worktrees', 'design', designTicket.task_id))
  await fs.writeFile(path.join(designClaim.worktree_path, 'design.md'), '# design\n', 'utf8')
  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: designTicket.task_id,
      expected_revision: designClaim.revision,
      repo_id: 'code',
    }),
    (error) => error instanceof TeamError && error.code === 'TASK_BUSY',
  )
  await store.complete({
    sessionId: 'pm-session',
    task_id: designTicket.task_id,
    token: designClaim.token,
    outcome: 'done',
    summary: 'Design ready.',
    evidence: 'design.md written in the design worktree.',
    memory_note: 'none',
  })
  await finishTask(store, designTicket.task_id)
  await fs.access(path.join(root, 'design', 'design.md'))
  assert.equal(await fs.readFile(path.join(root, 'code', 'design.md'), 'utf8').catch(() => null), null)

  const codeClaim = await store.claim({ sessionId: 'pm-session', task_id: codeTicket.task_id })
  assert.equal(codeClaim.repo_id, 'code')
  assert.equal(path.resolve(codeClaim.worktree_path), path.resolve(root, '.super-team', 'worktrees', 'code', codeTicket.task_id))
  await fs.writeFile(path.join(codeClaim.worktree_path, 'impl.txt'), 'implemented\n', 'utf8')
  await store.complete({
    sessionId: 'pm-session',
    task_id: codeTicket.task_id,
    token: codeClaim.token,
    outcome: 'done',
    summary: 'Implementation ready.',
    evidence: 'impl.txt written in the code worktree.',
    memory_note: 'none',
  })
  await finishTask(store, codeTicket.task_id)
  await fs.access(path.join(root, 'code', 'impl.txt'))
  assert.equal(await fs.readFile(path.join(root, 'design', 'impl.txt'), 'utf8').catch(() => null), null)

  const afterTickets = await store.versionGet({ session_id: 'pm-session', version_id: version.version_id })
  const gateId = afterTickets.version.progress.gate_task_id
  assert.ok(gateId, 'the release gate should be created after every ticket is delivered')
  const gateTask = afterTickets.version.tickets.find(ticket => ticket.task_id === gateId)
    ?? (await store.panelSnapshot({ sessionId: 'pm-session' })).tasks.find(task => task.id === gateId)
  assert.equal(gateTask.repo_id, 'code', 'the release gate runs in the configured release repository')
  await finishTask(store, gateId)

  const ready = await store.versionGet({ session_id: 'pm-session', version_id: version.version_id })
  assert.equal(ready.version.status, 'release_ready')
  const released = await store.versionRelease({
    sessionId: 'pm-session',
    version_id: version.version_id,
    expected_revision: ready.version.revision,
    report: 'Design and code shipped together.',
  })
  assert.equal(released.released, true)
  assert.equal(released.repos.design, git(path.join(root, 'design'), ['rev-parse', 'HEAD']))
  assert.equal(released.repos.code, git(path.join(root, 'code'), ['rev-parse', 'HEAD']))
  const releaseFile = await fs.readFile(path.join(root, 'versions', version.version_id, 'release.md'), 'utf8')
  assert.match(releaseFile, new RegExp(`- Repo design: ${released.repos.design}`))
  assert.match(releaseFile, new RegExp(`- Repo code: ${released.repos.code}`))
  assert.match(releaseFile, /Design and code shipped together\./)
})

test('repository registry validates paths and protects repositories in use', async (t) => {
  const { root, store } = await makeWorkspace(t)
  await assert.rejects(
    () => store.repoAdd({ sessionId: 'pm-session', id: 'Bad Id', path: 'design' }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.repoAdd({ sessionId: 'pm-session', id: 'outside', path: '../outside' }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await fs.mkdir(path.join(root, 'plain'), { recursive: true })
  await assert.rejects(
    () => store.repoAdd({ sessionId: 'pm-session', id: 'plain', path: 'plain' }),
    (error) => error instanceof TeamError && error.code === 'REPO_PATH_INVALID',
  )
  await store.repoAdd({ sessionId: 'pm-session', id: 'design', path: 'design', access: OPEN_ACCESS })
  await assert.rejects(
    () => store.repoAdd({ sessionId: 'pm-session', id: 'design', path: 'design' }),
    (error) => error instanceof TeamError && error.code === 'REPO_EXISTS',
  )
  await assert.rejects(
    () => store.repoUpdate({ sessionId: 'pm-session', repo_id: 'main', enabled: false }),
    (error) => error instanceof TeamError && error.code === 'REPO_IN_USE',
  )
  const ticket = await store.taskCreate({
    sessionId: 'pm-session',
    repo_id: 'design',
    title: 'Design ticket',
    objective: 'Keep the repository referenced.',
    acceptance: 'Ticket exists.',
    steps: ['planner'],
  })
  assert.equal(ticket.repo_id, 'design')
  await assert.rejects(
    () => store.repoRemove({ sessionId: 'pm-session', repo_id: 'design' }),
    (error) => error instanceof TeamError && error.code === 'REPO_IN_USE',
  )
  await assert.rejects(
    () => store.repoSetRelease({ sessionId: 'pm-session', repo_id: 'missing' }),
    (error) => error instanceof TeamError && error.code === 'REPO_NOT_FOUND',
  )
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'pm-session',
      repo_id: 'missing',
      title: 'Bad repo',
      objective: 'Fails.',
      acceptance: 'Fails.',
      steps: ['planner'],
    }),
    (error) => error instanceof TeamError && error.code === 'REPO_NOT_FOUND',
  )
  assert.equal((await store.repoList({ sessionId: 'pm-session' })).repos.some(repo => repo.id === 'design'), true)
})

test('one ticket can span multiple repositories with one worktree and integration per repository', async (t) => {
  const { root, store } = await makeWorkspace(t)
  await store.repoAdd({ sessionId: 'pm-session', id: 'design', path: 'design', access: OPEN_ACCESS })
  await store.repoAdd({ sessionId: 'pm-session', id: 'code', path: 'code', integration_command: 'node -e "process.exit(0)"', access: OPEN_ACCESS })
  await store.repoSetRelease({ sessionId: 'pm-session', repo_id: 'code' })
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    repo_id: 'design',
    repo_ids: ['design', 'code'],
    title: 'Cross-repo ticket',
    objective: 'Change the design and the code together.',
    acceptance: 'Both repositories receive the change.',
    steps: ['developer'],
  })
  assert.equal(created.repo_id, 'design')
  assert.deepEqual(created.repo_ids, ['design', 'code'])
  const version = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Cross-repo version',
    objective: 'Deliver both repositories.',
    release_criteria: 'Ticket delivered.',
    ticket_ids: [created.task_id],
  })
  await store.versionActivate({ sessionId: 'pm-session', version_id: version.version_id, expected_revision: version.revision })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(claim.repo_id, 'design')
  assert.deepEqual(claim.repo_ids, ['design', 'code'])
  assert.equal(claim.worktrees.length, 2)
  const designPath = path.join(root, '.super-team', 'worktrees', 'design', created.task_id)
  const codePath = path.join(root, '.super-team', 'worktrees', 'code', created.task_id)
  assert.equal(path.resolve(claim.worktrees.find(item => item.repo_id === 'design').path), path.resolve(designPath))
  assert.equal(path.resolve(claim.worktrees.find(item => item.repo_id === 'code').path), path.resolve(codePath))
  await fs.writeFile(path.join(designPath, 'spec.md'), '# spec\n', 'utf8')
  await fs.writeFile(path.join(codePath, 'feature.txt'), 'implemented\n', 'utf8')
  const completed = await store.complete({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Both repositories changed.',
    evidence: 'spec.md in design worktree; feature.txt in code worktree.',
    memory_note: 'none',
  })
  assert.equal(completed.status, 'ready_delivery')
  assert.equal(completed.integration.merged, true)
  assert.equal(completed.integration.repos.length, 2)
  assert.deepEqual(completed.integration.repos.map(item => item.repo_id), ['design', 'code'])
  await fs.access(path.join(root, 'design', 'spec.md'))
  await fs.access(path.join(root, 'code', 'feature.txt'))
  const delivery = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  const delivered = await store.deliver({ sessionId: 'pm-session', task_id: created.task_id, token: delivery.token, report: 'Cross-repo ticket delivered.' })
  assert.equal(delivered.worktrees_cleanup.length, 2)
  assert.equal(await fs.stat(designPath).catch(() => null), null)
  assert.equal(await fs.stat(codePath).catch(() => null), null)
  await fs.access(path.join(root, 'design', 'spec.md'))
  await fs.access(path.join(root, 'code', 'feature.txt'))
  const versionView = await store.versionGet({ version_id: version.version_id })
  const gateId = versionView.version.progress.gate_task_id
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.tasks.find(task => task.id === gateId).repo_id, 'code')
})
