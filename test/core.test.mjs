import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore, createDefaultConfig, TEAM_DIR } from '../src/team-store.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return { root, store: new TeamStore(root) }
}

async function createTask(store, overrides = {}) {
  return store.taskCreate({
    title: 'Add login',
    objective: 'Allow an existing user to sign in.',
    acceptance: 'Valid credentials reach the dashboard; invalid credentials show an error and no session is created.',
    goal: 'Ship a usable account system.',
    ...overrides,
  })
}

async function passStep(store, taskId, { summary = 'completed', evidence = 'checked', memory } = {}) {
  const claim = await store.claim({ task_id: taskId })
  const done = await store.complete({
    task_id: taskId,
    token: claim.token,
    outcome: 'done',
    summary,
    evidence,
    ...(memory ? { memory_note: memory } : {}),
  })
  return { claim, done }
}

test('initializes a team ledger with default roles, memory files, and a board', async (t) => {
  const { root, store } = await makeStore(t)
  const status = await store.status()
  assert.equal(status.project.name, path.basename(root))
  assert.equal(status.project.ledger, TEAM_DIR)
  assert.deepEqual(status.roles.map(role => role.role), ['pm', 'planner', 'balance', 'developer', 'tester', 'auditor'])
  assert.equal(status.roles.find(role => role.role === 'pm').assignable, false)
  assert.equal(status.roles.find(role => role.role === 'developer').assignable, true)
  assert.equal(status.ready.length, 0)
  assert.equal(status.active.length, 0)
  assert.equal('pm_memory' in status, false)
  assert.equal(status.pm_memory_chars > 0, true)
  const detailedStatus = await store.status({ include_memory: true })
  assert.match(detailedStatus.pm_memory, /Private long-term memory/)
  assert.equal(status.role_memory.length, 6)
  await fs.access(path.join(root, TEAM_DIR, 'config.json'))
  await fs.access(path.join(root, TEAM_DIR, 'state.json'))
  await fs.access(path.join(root, TEAM_DIR, 'BOARD.md'))
  await fs.access(path.join(root, TEAM_DIR, 'roles', 'developer', 'memory.md'))
})

test('runs a task through planner, developer, tester, auditor, and delivery', async (t) => {
  const { root, store } = await makeStore(t)
  const created = await createTask(store)
  assert.equal(created.task_id, 'T0001')
  assert.deepEqual(created.steps, ['planner', 'developer', 'tester', 'auditor'])

  let status = await store.status()
  assert.equal(status.project.goal, 'Ship a usable account system.')
  assert.equal(status.ready.length, 1)
  assert.equal(status.ready[0].role, 'planner')

  const planner = await passStep(store, 'T0001', {
    summary: 'Specified a login flow and test cases.',
    evidence: 'docs/login-spec.md',
    memory: 'Always list concrete acceptance examples before implementation.',
  })
  assert.match(planner.claim.instruction, /Role: 策划 \/ 架构（planner）/)
  assert.match(planner.claim.instruction, /Results from earlier steps/)
  assert.match(planner.claim.instruction, /OUTCOME: done \| blocked/)

  const developerClaim = await store.claim({ task_id: 'T0001' })
  assert.equal(developerClaim.role, 'developer')
  assert.match(developerClaim.instruction, /Specified a login flow and test cases\./)
  assert.match(developerClaim.instruction, /MEMORY: at most 1-2 durable/)
  await store.complete({
    task_id: 'T0001',
    token: developerClaim.token,
    outcome: 'done',
    summary: 'Implemented login form and server handler.',
    evidence: 'npm test: 14 passed',
    memory_note: 'The login form lives in src/auth/LoginForm.tsx.',
  })

  const testerClaim = await store.claim({ task_id: 'T0001' })
  assert.equal(testerClaim.role, 'tester')
  assert.match(testerClaim.instruction, /Implemented login form and server handler\./)
  assert.match(testerClaim.instruction, /You can use OUTCOME: changes|OUTCOME: done \| changes \| blocked/)
  await store.complete({
    task_id: 'T0001',
    token: testerClaim.token,
    outcome: 'done',
    summary: 'Verified valid and invalid credential paths.',
    evidence: 'npm test: 18 passed; manual browser check',
    memory: 'Invalid credentials must never create a session.',
  })

  const auditorClaim = await store.claim({ task_id: 'T0001' })
  assert.equal(auditorClaim.role, 'auditor')
  assert.match(auditorClaim.instruction, /Verified valid and invalid credential paths\./)
  await store.complete({
    task_id: 'T0001',
    token: auditorClaim.token,
    outcome: 'done',
    summary: 'No scope or security regressions found.',
    evidence: 'git diff reviewed; secrets scan clean',
  })

  status = await store.status()
  assert.equal(status.active.length, 0)
  assert.equal(status.ready.length, 1)
  assert.equal(status.ready[0].kind, 'delivery')
  assert.equal(status.ready[0].role, 'pm')

  const deliveryClaim = await store.claim({ task_id: 'T0001' })
  assert.equal(deliveryClaim.kind, 'delivery')
  assert.match(deliveryClaim.instruction, /Implemented login form and server handler\./)
  assert.match(deliveryClaim.instruction, /Verified valid and invalid credential paths\./)
  assert.match(deliveryClaim.instruction, /No scope or security regressions found\./)

  const report = '登录功能已交付。已验证有效/无效凭据路径，测试 18 项通过；剩余风险：暂无。'
  const delivered = await store.deliver({
    task_id: 'T0001',
    token: deliveryClaim.token,
    report,
    memory_note: 'This project prefers concise Chinese delivery reports with evidence.',
  })
  assert.equal(delivered.delivered, true)
  assert.equal(delivered.pm_memory_recorded, true)
  assert.equal(delivered.delivery_path, '.super-team/deliveries/T0001.md')
  const file = await fs.readFile(path.join(root, delivered.delivery_path), 'utf8')
  assert.match(file, /登录功能已交付/)
  const board = await fs.readFile(path.join(root, TEAM_DIR, 'BOARD.md'), 'utf8')
  assert.match(board, /T0001 — Add login/)
  assert.match(board, /T0001 — Add login — .*T0001\.md/)

  status = await store.status()
  assert.equal(status.ready.length, 0)
  assert.equal('recently_delivered' in status, false)
  assert.equal((await store.status({ include_delivered: true })).recently_delivered.length, 1)

  const developerMemory = await fs.readFile(path.join(root, TEAM_DIR, 'roles', 'developer', 'memory.md'), 'utf8')
  assert.match(developerMemory, /login form lives/)
  assert.match(developerMemory, /T0001/)
  const pmMemory = await fs.readFile(path.join(root, TEAM_DIR, 'roles', 'pm', 'memory.md'), 'utf8')
  assert.match(pmMemory, /concise Chinese delivery reports/)
  assert.match(pmMemory, /T0001/)
  const rawState = await fs.readFile(path.join(root, TEAM_DIR, 'state.json'), 'utf8')
  assert.doesNotMatch(rawState, /only in memory/)
  const events = await fs.readFile(path.join(root, TEAM_DIR, 'events.jsonl'), 'utf8')
  assert.match(events, /"event":"task_created"/)
  assert.match(events, /"event":"delivered"/)
})

test('review changes rewind to the developer step and carry evidence forward', async (t) => {
  const { store } = await makeStore(t)
  await createTask(store)
  await passStep(store, 'T0001', { summary: 'Plan ready' })
  const dev = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: dev.token, outcome: 'done', summary: 'First implementation', evidence: 'tests pass' })
  const qa = await store.claim({ task_id: 'T0001' })
  assert.equal(qa.role, 'tester')
  const reviewed = await store.complete({
    task_id: 'T0001',
    token: qa.token,
    outcome: 'changes',
    summary: 'Invalid password still creates a session.',
    evidence: 'Repro: POST /login with wrong password then GET /me returns 200.',
  })
  assert.equal(reviewed.status, 'pending')
  assert.equal(reviewed.current_role, 'developer')
  assert.equal(reviewed.failures, 1)

  const st = await store.status()
  assert.equal(st.active.length, 0)
  assert.equal(st.ready[0].role, 'developer')
  const rework = await store.claim({ task_id: 'T0001' })
  assert.match(rework.instruction, /Invalid password still creates a session\./)
  assert.match(rework.instruction, /Repro: POST \/login/)
  assert.doesNotMatch(rework.instruction, /First implementation/)
  await store.complete({ task_id: 'T0001', token: rework.token, outcome: 'done', summary: 'Second implementation', evidence: 'tests pass' })
  const qa2 = await store.claim({ task_id: 'T0001' })
  assert.equal(qa2.role, 'tester')
  assert.match(qa2.instruction, /Second implementation/)
  await store.complete({ task_id: 'T0001', token: qa2.token, outcome: 'done', summary: 'Retested', evidence: 'login tests pass' })
  const audit = await store.claim({ task_id: 'T0001' })
  assert.equal(audit.role, 'auditor')
})

test('repeated review failures escalate to the user and resume with a fresh budget', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'))
  config.settings.maxFailures = 1
  await fs.writeFile(configFile, JSON.stringify(config, null, 2))
  await createTask(store, { steps: ['developer', 'tester'], title: 'Bug fix' })
  await passStep(store, 'T0001', { summary: 'Dev done' })
  const qa = await store.claim({ task_id: 'T0001' })
  const failed = await store.complete({ task_id: 'T0001', token: qa.token, outcome: 'changes', summary: 'Still broken', evidence: 'repro' })
  assert.equal(failed.status, 'needs_human')
  assert.equal(failed.needs_human, true)
  assert.match(failed.gate.question, /连续 1 次未通过/)

  let status = await store.status()
  assert.equal(status.needs_human.length, 1)
  assert.equal(status.ready.length, 0)
  await assert.rejects(() => store.claim({ task_id: 'T0001' }), (error) => error instanceof TeamError && /NEEDS_HUMAN/.test(error.message))
  const resumed = await store.resume({ task_id: 'T0001', answer: 'Try a different fix; keep the same API.' })
  assert.equal(resumed.status, 'pending')
  assert.equal(resumed.current_role, 'developer')
  status = await store.status()
  assert.equal(status.needs_human.length, 0)
  assert.equal(status.ready[0].role, 'developer')
  const devClaim = await store.claim({ task_id: 'T0001' })
  assert.match(devClaim.instruction, /Still broken/)
  assert.match(devClaim.instruction, /Try a different fix/)
  await store.complete({ task_id: 'T0001', token: devClaim.token, outcome: 'done', summary: 'Fixed' })
  const qa2 = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: qa2.token, outcome: 'done', summary: 'Retest passed' })
  const final = await store.status()
  assert.equal(final.ready[0].kind, 'delivery')
})

test('only one task can be active at a time', async (t) => {
  const { store } = await makeStore(t)
  await createTask(store, { title: 'Task A' })
  await createTask(store, { title: 'Task B' })
  await store.claim({ task_id: 'T0001' })
  await assert.rejects(
    () => store.claim({ task_id: 'T0002' }),
    (error) => error instanceof TeamError && /ANOTHER_TASK_ACTIVE/.test(error.message),
  )
  const status = await store.status()
  assert.equal(status.blocked_by_active, true)
  assert.equal(status.ready.every(item => item.can_claim === false), true)
})

test('escalation and human resume work without an active claim', async (t) => {
  const { store } = await makeStore(t)
  await createTask(store)
  const escalated = await store.escalate({
    task_id: 'T0001',
    question: 'Should the login form use email or username?',
    options: ['email', 'username'],
  })
  assert.equal(escalated.status, 'needs_human')
  const status = await store.status()
  assert.equal(status.needs_human[0].question, 'Should the login form use email or username?')
  assert.deepEqual(status.needs_human[0].options, ['email', 'username'])
  await store.resume({ task_id: 'T0001', answer: 'Use email.' })
  const after = await store.status()
  assert.equal(after.ready[0].role, 'planner')
  assert.equal(after.needs_human.length, 0)
})

test('role memory is private to a role and can be read, appended, and compacted', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  await store.memory({ role: 'pm', action: 'append', content: 'This user prefers short final reports.' })
  const read = await store.memory({ role: 'pm', action: 'read' })
  assert.match(read.content, /prefers short final reports/)
  assert.equal(read.truncated, false)
  await store.memory({ role: 'pm', action: 'replace', content: 'User prefers short final reports. Keep implementation discussion out of chat.' })
  const replaced = await store.memory({ role: 'pm', action: 'read' })
  assert.match(replaced.content, /^# Role memory — 项目经理（PM） \(pm\)/)
  assert.match(replaced.content, /Keep implementation discussion out of chat/)
  assert.doesNotMatch(replaced.content, /This user prefers short final reports\./)
  const planner = await store.memory({ role: 'planner', action: 'read' })
  assert.doesNotMatch(planner.content, /short final reports/)
  const search = await store.memory({ role: 'pm', action: 'search', query: 'short final reports' })
  assert.equal(search.matches, 1)
  assert.match(search.results[0], /short final reports/)
  await assert.rejects(() => store.memory({ role: 'pm', action: 'search', query: '   ' }), (error) => error instanceof TeamError && /INVALID_ARGS/.test(error.message))
  const stats = await store.status()
  assert.equal('pm_memory' in stats, false)
  assert.equal(stats.role_memory.find(item => item.role === 'planner').needs_compaction, false)
  await assert.rejects(() => store.memory({ role: 'unknown', action: 'read' }), (error) => error instanceof TeamError && /UNKNOWN_ROLE/.test(error.message))
})

test('memory reads and searches return bounded results by default', async (t) => {
  const { store } = await makeStore(t)
  await store.status()
  await store.memory({ role: 'developer', action: 'append', content: 'A'.repeat(5000) })
  await store.memory({ role: 'developer', action: 'append', content: 'Important cache invalidation lesson.' })
  const read = await store.memory({ role: 'developer', action: 'read', max_chars: 200 })
  assert.equal(read.truncated, true)
  assert.ok(read.content.length <= 200)
  assert.match(read.content, /cache invalidation lesson/)
  const full = await store.memory({ role: 'developer', action: 'read', full: true })
  assert.equal(full.truncated, false)
  assert.ok(full.content.length > 5000)
  const search = await store.memory({ role: 'developer', action: 'search', query: 'cache invalidation', max_chars: 100 })
  assert.equal(search.matches, 1)
  assert.ok(search.results.join('\n').length <= 100)
  assert.match(search.results[0], /cache invalidation/)
  await store.memory({ role: 'developer', action: 'append', content: 'Cache behavior stayed stable after restart.' })
  const multiLineSearch = await store.memory({ role: 'developer', action: 'search', query: 'cache', max_chars: 70 })
  assert.ok(multiLineSearch.results.join('\n').length <= 70)
  const crowdedQuery = await store.memory({
    role: 'developer',
    action: 'search',
    query: Array.from({ length: 25 }, (_, index) => `term${index}`).join(' '),
    max_chars: 20,
  })
  assert.ok(crowdedQuery.query.length <= 200)
  assert.ok(crowdedQuery.results.join('\n').length <= 20)
})

test('work and delivery packets stay within their character budgets', async (t) => {
  const { store } = await makeStore(t)
  await store.status()
  await createTask(store, {
    steps: ['planner', 'developer', 'tester', 'auditor'],
    objective: 'O'.repeat(12000),
    acceptance: 'A'.repeat(12000),
    context: 'C'.repeat(12000),
  })
  const planner = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: planner.token, outcome: 'done', summary: 'S'.repeat(12000), evidence: 'E'.repeat(12000), risks: 'R'.repeat(8000) })
  const firstDeveloper = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: firstDeveloper.token, outcome: 'done', summary: 'First implementation.' })
  const firstReview = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: firstReview.token, outcome: 'changes', summary: 'F'.repeat(12000), evidence: 'Needs a reproducible validation case.' })
  const developer = await store.claim({ task_id: 'T0001' })
  assert.ok(developer.instruction.length <= 15000)
  assert.match(developer.instruction, /## Objective/)
  assert.match(developer.instruction, /## Acceptance criteria/)
  assert.match(developer.instruction, /## Role charter/)
  assert.match(developer.instruction, /## Private long-term memory for this role/)
  assert.match(developer.instruction, /## Decisions already made by the user/)
  assert.match(developer.instruction, /## Feedback from earlier steps \(newest first\)/)
  assert.match(developer.instruction, /F{20}/)
  assert.match(developer.instruction, /## Results from earlier steps/)
  assert.match(developer.instruction, /S{20}/)
  assert.match(developer.instruction, /按已给出的目标、方案和验收标准实现改动/)
  assert.match(developer.instruction, /Required final response format/)
  await store.complete({ task_id: 'T0001', token: developer.token, outcome: 'done', summary: 'Implemented the change.' })
  const tester = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: tester.token, outcome: 'done', summary: 'Verified the change.' })
  const auditor = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: auditor.token, outcome: 'done', summary: 'Audit complete.' })
  const delivery = await store.claim({ task_id: 'T0001' })
  assert.ok(delivery.instruction.length <= 12000)
  assert.match(delivery.instruction, /Task token:/)
})

test('total failures and blocked workers set a human gate', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  await createTask(store, { steps: ['developer'] })
  const claim = await store.claim({ task_id: 'T0001' })
  const blocked = await store.complete({
    task_id: 'T0001',
    token: claim.token,
    outcome: 'blocked',
    summary: 'Need a database credential that I am not allowed to change.',
    evidence: 'Missing DATABASE_URL',
  })
  assert.equal(blocked.status, 'needs_human')
  assert.match(blocked.gate.question, /database credential/)
  const qaFile = path.join(root, TEAM_DIR, 'roles', 'developer', 'memory.md')
  const memory = await fs.readFile(qaFile, 'utf8')
  assert.doesNotMatch(memory, /database credential/)
})

test('concurrent task creation is serialized by the store lock', async (t) => {
  const { store } = await makeStore(t)
  const [a, b] = await Promise.all([
    createTask(store, { title: 'Concurrent A' }),
    createTask(store, { title: 'Concurrent B' }),
  ])
  assert.deepEqual([a.task_id, b.task_id].sort(), ['T0001', 'T0002'])
  const status = await store.status()
  assert.equal(status.ready.length, 2)
  assert.equal(new Set(status.ready.map(item => item.task_id)).size, 2)
})

test('task creation validates roles and steps', async (t) => {
  const { store } = await makeStore(t)
  await assert.rejects(
    () => createTask(store, { steps: ['pm'] }),
    (error) => error instanceof TeamError && /INVALID_ARGS/.test(error.message),
  )
  await assert.rejects(
    () => createTask(store, { steps: ['nope'] }),
    (error) => error instanceof TeamError && /UNKNOWN_ROLE/.test(error.message),
  )
  const created = await createTask(store, { goal: 'New goal' })
  assert.equal(created.task_id, 'T0001')
})

test('default config can be serialized and re-read', async () => {
  const config = createDefaultConfig('demo')
  const roundTrip = JSON.parse(JSON.stringify(config))
  assert.equal(roundTrip.project.name, 'demo')
  assert.equal(roundTrip.schemaVersion, 1)
  assert.equal(roundTrip.roles.planner.assignable, true)
  assert.deepEqual(roundTrip.settings.defaultSteps, ['planner', 'developer', 'tester', 'auditor'])
  assert.equal(roundTrip.settings.memoryExcerptChars, 1600)
  assert.equal(roundTrip.settings.pmMemoryExcerptChars, 1200)
})

test('memory excerpt settings preserve explicit values within the hard cap', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'))
  config.settings.memoryExcerptChars = 3000
  config.settings.pmMemoryExcerptChars = 4000
  config.settings.maxFailures = 7
  await fs.writeFile(configFile, JSON.stringify(config, null, 2))
  await store.memory({ role: 'pm', action: 'append', content: 'P'.repeat(5000) })
  await store.memory({ role: 'developer', action: 'append', content: `D${'V'.repeat(5000)}` })
  await createTask(store, { steps: ['developer'] })
  const claim = await store.claim({ task_id: 'T0001' })
  assert.ok(claim.instruction.includes('Private long-term memory for this role'))
  assert.ok(claim.instruction.includes('V'.repeat(20)))
  assert.ok(claim.instruction.length <= 15000)
  const status = await store.status({ include_memory: true })
  assert.ok(status.pm_memory.length <= 4000)
  const normalizedConfig = JSON.parse(await fs.readFile(configFile, 'utf8'))
  assert.equal(normalizedConfig.settings.memoryExcerptChars, 3000)
  assert.equal(normalizedConfig.settings.pmMemoryExcerptChars, 4000)
  assert.equal(normalizedConfig.settings.maxFailures, 7)

  normalizedConfig.settings.memoryExcerptChars = 20000
  normalizedConfig.settings.pmMemoryExcerptChars = 20000
  await fs.writeFile(configFile, JSON.stringify(normalizedConfig, null, 2))
  const cappedStatus = await store.status({ include_memory: true })
  assert.ok(cappedStatus.pm_memory.length <= 12000)
  const cappedConfig = JSON.parse(await fs.readFile(configFile, 'utf8'))
  assert.equal(cappedConfig.settings.memoryExcerptChars, 5000)
  assert.equal(cappedConfig.settings.pmMemoryExcerptChars, 12000)
})

test('project config can change the default workflow without changing plugin code', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'))
  config.roles.researcher = {
    name: '调研员',
    assignable: true,
    charter: 'Collect evidence and report findings before implementation.',
  }
  config.settings.defaultSteps = ['researcher', 'developer', 'tester']
  await fs.writeFile(configFile, JSON.stringify(config, null, 2))
  const created = await createTask(store)
  assert.deepEqual(created.steps, ['researcher', 'developer', 'tester'])
  const claim = await store.claim({ task_id: 'T0001' })
  assert.equal(claim.role, 'researcher')
  assert.match(claim.instruction, /调研员/)
  assert.match(claim.instruction, /Collect evidence and report findings/)
})

test('binds one long-term PM session per project and rejects other sessions', async (t) => {
  const { root, store } = await makeStore(t)
  const first = await store.status({ sessionId: 'session-pm-a' })
  assert.equal(first.office.is_primary_pm, true)
  assert.equal(first.office.newly_bound, true)
  assert.equal(first.office.pm_session_id, 'session-pm-a')
  assert.match(first.office.title, /^PM · /)
  await fs.access(path.join(root, TEAM_DIR, 'office.json'))

  const second = await store.status({ sessionId: 'session-pm-b' })
  assert.equal(second.office.is_primary_pm, false)
  assert.equal(second.office.pm_session_id, 'session-pm-a')
  assert.match(second.office.warning, /long-term PM session/)
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'session-pm-b',
      title: 'Rogue task',
      objective: 'Should be rejected',
      acceptance: 'Never created',
      steps: ['developer'],
    }),
    (error) => error instanceof TeamError && /NOT_PRIMARY_PM/.test(error.message),
  )
  await assert.rejects(
    () => store.adoptSession({ sessionId: 'session-pm-b', confirm: false }),
    (error) => error instanceof TeamError && /CONFIRMATION_REQUIRED/.test(error.message),
  )

  const adopted = await store.adoptSession({ sessionId: 'session-pm-b', confirm: true })
  assert.equal(adopted.adopted, true)
  assert.equal(adopted.previous_pm_session_id, 'session-pm-a')
  assert.equal(adopted.pm_session_id, 'session-pm-b')
  const after = await store.status({ sessionId: 'session-pm-b' })
  assert.equal(after.office.is_primary_pm, true)
  await assert.rejects(
    () => store.taskCreate({
      sessionId: 'session-pm-a',
      title: 'Old session task',
      objective: 'Should be rejected',
      acceptance: 'Never created',
      steps: ['developer'],
    }),
    (error) => error instanceof TeamError && /NOT_PRIMARY_PM/.test(error.message),
  )
})

test('does not move PM headquarters while a task is active', async (t) => {
  const { store } = await makeStore(t)
  await store.status({ sessionId: 'session-pm-a' })
  await createTask(store, { sessionId: 'session-pm-a', steps: ['developer'] })
  await store.claim({ task_id: 'T0001', sessionId: 'session-pm-a' })
  await assert.rejects(
    () => store.adoptSession({ sessionId: 'session-pm-b', confirm: true }),
    (error) => error instanceof TeamError && /ACTIVE_TASK/.test(error.message),
  )
})

test('records the long-term PM tick schedule on the office record', async (t) => {
  const { store } = await makeStore(t)
  await store.status({ sessionId: 'session-pm-a' })
  const tick = await store.recordTick({
    sessionId: 'session-pm-a',
    scheduleId: 'schedule-1',
    everySeconds: 1800,
    title: 'Superteam tick · demo',
  })
  assert.equal(tick.scheduleId, 'schedule-1')
  assert.equal(tick.everySeconds, 1800)
  assert.equal(tick.targetSessionId, 'session-pm-a')
  const status = await store.status({ sessionId: 'session-pm-a' })
  assert.equal(status.office.tick.scheduleId, 'schedule-1')
  const cleared = await store.recordTick({ sessionId: 'session-pm-a', scheduleId: null })
  assert.equal(cleared, null)
})

test('roles can be configured with a private model route and per-role work packets', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status({ sessionId: 'session-pm-a' })

  const configured = await store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'planner',
    name: '主策划',
    charter: '为任务产出方案和验收标准。',
    model: { provider: 'commandcode', model: 'moonshotai/Kimi-K3.2-Flash', reasoning_effort: 'high' },
  })
  assert.equal(configured.role, 'planner')
  assert.equal(configured.role_config.name, '主策划')
  assert.deepEqual(configured.role_config.model, {
    provider: 'commandcode',
    model: 'moonshotai/Kimi-K3.2-Flash',
    reasoning_effort: 'high',
  })
  const added = await store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'researcher',
    name: '调研员',
    charter: '收集事实并给出证据。',
    assignable: true,
  })
  assert.equal(added.role_config.model, null)
  await fs.access(path.join(root, TEAM_DIR, 'roles', 'researcher', 'memory.md'))

  const listed = await store.configureRole({ sessionId: 'session-pm-a', action: 'list' })
  assert.equal(listed.roles.find(role => role.role === 'planner').model.model, 'moonshotai/Kimi-K3.2-Flash')
  assert.equal(listed.roles.find(role => role.role === 'researcher').model, null)

  await createTask(store, {
    sessionId: 'session-pm-a',
    steps: ['planner', 'balance', 'researcher', 'developer', 'tester'],
  })
  const planner = await store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })
  assert.deepEqual(planner.model, {
    provider: 'commandcode',
    model: 'moonshotai/Kimi-K3.2-Flash',
    reasoning_effort: 'high',
  })
  assert.match(planner.instruction, /主策划|主策划（planner）/)
  assert.match(planner.instruction, /为任务产出方案和验收标准/)
  await store.complete({
    sessionId: 'session-pm-a',
    task_id: 'T0001',
    token: planner.token,
    outcome: 'done',
    summary: 'plan done',
  })
  const balance = await store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })
  assert.equal(balance.role, 'balance')
  assert.equal(balance.model, null)
  assert.match(balance.instruction, /数值 \/ 平衡/)
})

test('role model can be cleared and invalid model configs are rejected', async (t) => {
  const { store } = await makeStore(t)
  await store.status({ sessionId: 'session-pm-a' })
  await store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'developer',
    model: { provider: 'commandcode', model: 'deepseek/deepseek-v4.1-flash' },
  })
  let listed = await store.configureRole({ sessionId: 'session-pm-a', action: 'list' })
  assert.equal(listed.roles.find(role => role.role === 'developer').model.provider, 'commandcode')
  const cleared = await store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'developer',
    clear_model: true,
  })
  assert.equal(cleared.role_config.model, null)
  await assert.rejects(
    () => store.configureRole({
      sessionId: 'session-pm-a',
      action: 'set',
      role: 'developer',
      model: { provider: '', model: 'x' },
    }),
    (error) => error instanceof TeamError && /CONFIG_INVALID/.test(error.message),
  )
  await assert.rejects(
    () => store.configureRole({
      sessionId: 'session-pm-a',
      action: 'set',
      role: 'pm',
      assignable: true,
    }),
    (error) => error instanceof TeamError && /pm role is the dispatcher/.test(error.message),
  )
  listed = await store.configureRole({ sessionId: 'session-pm-a', action: 'list' })
  assert.equal(listed.roles.find(role => role.role === 'developer').model, null)
})

test('dispatch binding identifies the active worker role and prevents double dispatch', async (t) => {
  const { store } = await makeStore(t)
  await store.status({ sessionId: 'session-pm-a' })
  await store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'developer',
    model: { provider: 'commandcode', model: 'deepseek/deepseek-v4.1-flash-fast' },
  })
  await createTask(store, { sessionId: 'session-pm-a', steps: ['developer', 'tester'] })
  const claim = await store.claim({ sessionId: 'session-pm-a', task_id: 'T0001' })
  assert.equal(claim.role, 'developer')
  const dispatch = await store.getActiveWorkerForDispatch({
    sessionId: 'session-pm-a',
    workerName: claim.worker_name,
  })
  assert.equal(dispatch.task_id, 'T0001')
  assert.equal(dispatch.role, 'developer')
  assert.equal(dispatch.model.model, 'deepseek/deepseek-v4.1-flash-fast')
  await store.markWorkerDispatched({ sessionId: 'session-pm-a', workerName: claim.worker_name })
  await assert.rejects(
    () => store.getActiveWorkerForDispatch({ sessionId: 'session-pm-a', workerName: claim.worker_name }),
    (error) => error instanceof TeamError && /WORKER_ALREADY_DISPATCHED/.test(error.message),
  )
  await assert.rejects(
    () => store.getActiveWorkerForDispatch({ sessionId: 'session-pm-a', workerName: 'qa-t0001-1' }),
    (error) => error instanceof TeamError && /NO_ACTIVE_WORKER/.test(error.message),
  )
})

test('panel snapshot is read-only and reports roles, offices, models and task summaries', async (t) => {
  const { root, store } = await makeStore(t)
  const empty = await store.panelSnapshot({ sessionId: 'session-pm-a' })
  assert.equal(empty.initialized, false)
  assert.equal(empty.workspace, root)
  await assert.rejects(() => fs.access(path.join(root, TEAM_DIR, 'config.json')))

  await store.status({ sessionId: 'session-pm-a' })
  await store.configureRole({
    sessionId: 'session-pm-a',
    action: 'set',
    role: 'planner',
    model: { provider: 'commandcode', model: 'moonshotai/Kimi-K3.2-Flash' },
  })
  await createTask(store, { sessionId: 'session-pm-a', steps: ['planner'] })
  const before = await fs.readFile(path.join(root, TEAM_DIR, 'office.json'), 'utf8')
  const own = await store.panelSnapshot({ sessionId: 'session-pm-a' })
  assert.equal(own.initialized, true)
  assert.equal(own.office.is_primary_pm, true)
  assert.equal(own.office.pm_session_id, 'session-pm-a')
  assert.equal(own.roles.find(role => role.role === 'planner').model.model, 'moonshotai/Kimi-K3.2-Flash')
  assert.equal(own.roles.some(role => role.role === 'balance'), true)
  assert.equal(own.summary.pending, 1)
  assert.equal(own.tasks[0].id, 'T0001')
  assert.equal(own.tasks[0].current_role, 'planner')
  const other = await store.panelSnapshot({ sessionId: 'session-pm-b' })
  assert.equal(other.office.is_primary_pm, false)
  assert.equal(other.office.pm_session_id, 'session-pm-a')
  const after = await fs.readFile(path.join(root, TEAM_DIR, 'office.json'), 'utf8')
  assert.equal(after, before)
})
