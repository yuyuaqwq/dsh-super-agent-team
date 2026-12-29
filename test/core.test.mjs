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

test('long task contracts stay complete and supporting context is recoverable', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  const objective = `${'O'.repeat(11960)}目标末尾必须保留🧪`
  const acceptance = `${'A'.repeat(11960)}验收末尾必须保留🧪`
  const context = `${'C'.repeat(11960)}约束末尾必须保留🧪`
  const charter = `${'岗位职责'.repeat(1900)}职责末尾必须保留🧪`
  await store.configureRole({ action: 'set', role: 'developer', charter })
  await store.memory({ role: 'developer', action: 'append', content: `${'M'.repeat(5900)}记忆末尾🧪` })
  await createTask(store, {
    steps: ['planner', 'developer', 'tester', 'auditor'],
    objective,
    acceptance,
    context,
  })
  const planner = await store.claim({ task_id: 'T0001' })
  const summary = `${'S'.repeat(11960)}方案末尾必须保留🧪`
  const evidence = `${'E'.repeat(11960)}证据末尾必须保留🧪`
  const risks = `${'R'.repeat(7900)}风险末尾必须保留🧪`
  await store.complete({ task_id: 'T0001', token: planner.token, outcome: 'done', summary, evidence, risks })
  const firstDeveloper = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: firstDeveloper.token, outcome: 'done', summary: 'First implementation.' })
  const firstReview = await store.claim({ task_id: 'T0001' })
  const feedback = `${'F'.repeat(11960)}反馈末尾必须保留🧪`
  const reviewRisks = 'Review risk must remain available after rewinding.'
  await store.complete({ task_id: 'T0001', token: firstReview.token, outcome: 'changes', summary: feedback, evidence: 'Needs a reproducible validation case.', risks: reviewRisks })
  const developer = await store.claim({ task_id: 'T0001' })
  assert.ok(developer.instruction.length > 15000)
  for (const required of [objective, acceptance, context, charter]) {
    assert.ok(developer.instruction.includes(required))
  }
  const handoff = await fs.readFile(path.join(root, developer.handoff_path), 'utf8')
  for (const required of [summary, evidence, risks, feedback, reviewRisks, '记忆末尾🧪']) {
    assert.ok(handoff.includes(required))
  }
  assert.ok(developer.instruction.includes(path.join(root, developer.handoff_path)))
  assert.match(developer.instruction, /Before working, read the complete decisions/)
  assert.match(developer.instruction, /## Objective/)
  assert.match(developer.instruction, /## Acceptance criteria/)
  assert.match(developer.instruction, /## Role charter/)
  assert.match(developer.instruction, /## Private long-term memory for this role/)
  assert.match(developer.instruction, /## Decisions already made by the user/)
  assert.match(developer.instruction, /## Feedback from earlier steps \(newest first\)/)
  assert.match(developer.instruction, /F{20}/)
  assert.match(developer.instruction, /## Results from earlier steps/)
  assert.match(developer.instruction, /S{20}/)
  assert.ok(developer.instruction.includes(charter))
  assert.match(developer.instruction, /Required final response format/)
  await store.complete({ task_id: 'T0001', token: developer.token, outcome: 'done', summary: 'Implemented the change.' })
  const tester = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: tester.token, outcome: 'done', summary: 'Verified the change.' })
  const auditor = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: auditor.token, outcome: 'done', summary: 'Audit complete.' })
  const delivery = await store.claim({ task_id: 'T0001' })
  for (const required of [objective, acceptance, context]) assert.ok(delivery.instruction.includes(required))
  const deliveryHandoff = await fs.readFile(path.join(root, delivery.handoff_path), 'utf8')
  for (const required of [summary, evidence, risks, feedback]) assert.ok(deliveryHandoff.includes(required))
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

test('role deletion protects the PM, last assignable role, and primary PM binding', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status({ sessionId: 'session-pm-a' })
  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const original = await fs.readFile(configFile, 'utf8')
  await assert.rejects(
    () => store.configureRole({ sessionId: 'session-pm-a', action: 'delete', role: 'pm' }),
    error => error.code === 'ROLE_PROTECTED',
  )
  await assert.rejects(
    () => store.configureRole({ sessionId: 'session-pm-b', action: 'delete', role: 'planner' }),
    error => error.code === 'NOT_PRIMARY_PM',
  )
  await assert.rejects(
    () => store.configureRole({ sessionId: 'session-pm-a', action: 'delete', role: 'unknown' }),
    error => error.code === 'UNKNOWN_ROLE',
  )
  assert.equal(await fs.readFile(configFile, 'utf8'), original)
  const config = JSON.parse(original)
  config.roles = { pm: config.roles.pm, developer: config.roles.developer }
  config.settings.defaultSteps = ['developer']
  await fs.writeFile(configFile, JSON.stringify(config))
  await assert.rejects(
    () => store.configureRole({ sessionId: 'session-pm-a', action: 'delete', role: 'developer' }),
    error => error.code === 'LAST_ASSIGNABLE_ROLE',
  )
  assert.deepEqual((await store.panelSnapshot()).default_steps, ['developer'])
})

test('role deletion reports every undelivered steps reference across task states', async (t) => {
  const { store } = await makeStore(t)
  await createTask(store, { steps: ['developer', 'planner'] })
  await createTask(store, { steps: ['planner'] })
  await createTask(store, { steps: ['tester'] })
  const first = await store.claim({ task_id: 'T0001' })
  await assert.rejects(
    () => store.configureRole({ action: 'delete', role: 'planner' }),
    error => error.code === 'ROLE_IN_USE' && /T0001, T0002/.test(error.message) && !/T0003/.test(error.message),
  )
  await store.complete({ task_id: 'T0001', token: first.token, outcome: 'done', summary: 'Implemented' })
  await passStep(store, 'T0001')
  await assert.rejects(
    () => store.configureRole({ action: 'delete', role: 'planner' }),
    error => error.code === 'ROLE_IN_USE' && /T0001, T0002/.test(error.message),
  )
  const delivery = await store.claim({ task_id: 'T0001' })
  await assert.rejects(
    () => store.configureRole({ action: 'delete', role: 'planner' }),
    error => error.code === 'ROLE_IN_USE' && /T0001, T0002/.test(error.message),
  )
  await store.deliver({ task_id: 'T0001', token: delivery.token, report: 'Delivered' })
  const second = await store.claim({ task_id: 'T0002' })
  await store.complete({ task_id: 'T0002', token: second.token, outcome: 'blocked', summary: 'Need a decision' })
  await assert.rejects(
    () => store.configureRole({ action: 'delete', role: 'planner' }),
    error => error.code === 'ROLE_IN_USE' && /T0002/.test(error.message) && !/T0001/.test(error.message),
  )
})

test('role deletion cleans default steps while retaining role files and delivered history', async (t) => {
  const { root, store } = await makeStore(t)
  await createTask(store, { steps: ['planner'] })
  await passStep(store, 'T0001', { memory: 'Keep this durable planner memory.' })
  const delivery = await store.claim({ task_id: 'T0001' })
  await store.deliver({ task_id: 'T0001', token: delivery.token, report: 'Planner task delivered' })
  const roleDir = path.join(root, TEAM_DIR, 'roles', 'planner')
  const memoryFile = path.join(roleDir, 'memory.md')
  await fs.writeFile(path.join(roleDir, 'archive.txt'), 'Historical attachment')
  const memory = await fs.readFile(memoryFile, 'utf8')
  const stateFile = path.join(root, TEAM_DIR, 'state.json')
  const state = await fs.readFile(stateFile, 'utf8')
  const deleted = await store.configureRole({ action: 'delete', role: 'planner' })
  assert.deepEqual(deleted, { action: 'delete', role: 'planner', default_steps: ['developer', 'tester', 'auditor'] })
  assert.equal(await fs.readFile(memoryFile, 'utf8'), memory)
  assert.equal(await fs.readFile(path.join(roleDir, 'archive.txt'), 'utf8'), 'Historical attachment')
  assert.equal(await fs.readFile(stateFile, 'utf8'), state)
  const panel = await store.panelSnapshot()
  assert.equal(panel.roles.some(role => role.role === 'planner'), false)
  const next = await createTask(store)
  assert.deepEqual(next.steps, ['developer', 'tester', 'auditor'])

  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'))
  config.settings.defaultSteps = ['balance', 'balance']
  await fs.writeFile(configFile, JSON.stringify(config))
  const fallback = await store.configureRole({ action: 'delete', role: 'balance' })
  assert.deepEqual(fallback.default_steps, ['developer', 'tester', 'auditor'])
  const persisted = JSON.parse(await fs.readFile(configFile, 'utf8'))
  assert.deepEqual(persisted.settings.defaultSteps, ['developer', 'tester', 'auditor'])
  await store.configureRole({ action: 'set', role: 'planner', charter: 'Rehired planner' })
  const restored = await store.roleDetail({ role: 'planner' })
  assert.equal(restored.memory.content, memory)
  assert.equal(restored.records.total, 1)
  assert.equal(restored.records.items[0].task_id, 'T0001')
})

test('role detail reads uninitialized and partial ledgers without creating or normalizing files', async (t) => {
  const { root, store } = await makeStore(t)
  assert.deepEqual(await store.roleDetail({ role: 'planner' }), { initialized: false, workspace: root, ledger: TEAM_DIR })
  await assert.rejects(() => fs.access(path.join(root, TEAM_DIR)))
  const config = createDefaultConfig('Read-only project')
  delete config.settings.memoryExcerptChars
  const dir = path.join(root, TEAM_DIR)
  await fs.mkdir(dir)
  const configFile = path.join(dir, 'config.json')
  const raw = JSON.stringify(config)
  await fs.writeFile(configFile, raw)
  const before = await fs.stat(configFile)
  const detail = await store.roleDetail({ role: 'planner', sessionId: 'secondary-reader' })
  assert.equal(detail.initialized, true)
  assert.equal(detail.role.role, 'planner')
  assert.equal(detail.memory.content, '')
  assert.equal(detail.records.total, 0)
  assert.equal(detail.activity.status, 'idle')
  assert.deepEqual(await fs.readdir(dir), ['config.json'])
  assert.equal(await fs.readFile(configFile, 'utf8'), raw)
  assert.equal((await fs.stat(configFile)).mtimeMs, before.mtimeMs)
  await assert.rejects(() => store.roleDetail({ role: 'missing' }), error => error.code === 'UNKNOWN_ROLE')
})

test('role detail exposes real workers and failed attempts with stable bounded record pages', async (t) => {
  const { root, store } = await makeStore(t)
  await createTask(store, { steps: ['developer', 'tester'] })
  const initial = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: initial.token, outcome: 'retry', summary: 'Build failed', evidence: 'Compiler error' })
  await passStep(store, 'T0001', { summary: 'First build' })
  const review = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: review.token, outcome: 'changes', summary: 'Regression found', evidence: 'Failing test' })
  await passStep(store, 'T0001', { summary: 'Fixed build' })
  const blocked = await store.claim({ task_id: 'T0001' })
  await store.complete({ task_id: 'T0001', token: blocked.token, outcome: 'blocked', summary: 'Need credentials' })
  await store.resume({ task_id: 'T0001', answer: 'Use the test account' })
  const current = await store.claim({ task_id: 'T0001' })
  await store.markWorkerDispatched({ workerName: current.worker_name })

  const stateFile = path.join(root, TEAM_DIR, 'state.json')
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'))
  for (const entry of state.tasks[0].history) entry.at = '2026-12-29T00:00:00.000Z'
  await fs.writeFile(stateFile, JSON.stringify(state))
  const files = ['config.json', 'state.json', 'office.json', 'events.jsonl', 'BOARD.md']
  const before = await Promise.all(files.map(file => fs.readFile(path.join(root, TEAM_DIR, file), 'utf8')))

  const developer = await store.roleDetail({ role: 'developer', records_limit: 2 })
  assert.equal(developer.records.total, 3)
  assert.equal(developer.records.has_more, true)
  assert.deepEqual(developer.records.items.map(record => record.summary), ['Fixed build', 'First build'])
  assert.deepEqual(developer.activity.current_tasks, [])
  assert.equal(developer.activity.task_count, 1)
  const next = await store.roleDetail({ role: 'developer', records_limit: 2, records_offset: 2 })
  assert.equal(next.records.has_more, false)
  assert.equal(next.records.items[0].outcome, 'retry')
  assert.equal(next.records.items[0].summary, 'Build failed')
  assert.equal(next.records.items[0].evidence, 'Compiler error')
  assert.equal(new Set([...developer.records.items, ...next.records.items].map(record => record.id)).size, 3)
  assert.deepEqual((await store.roleDetail({ role: 'developer', records_limit: 2 })).records, developer.records)

  const tester = await store.roleDetail({ role: 'tester' })
  assert.deepEqual(tester.records.items.map(record => record.outcome), ['blocked', 'changes'])
  assert.equal(tester.activity.status, 'working')
  assert.equal(tester.activity.current_tasks[0].active_worker.name, current.worker_name)
  assert.ok(tester.activity.current_tasks[0].active_worker.dispatched_at)
  assert.equal(tester.activity.current_tasks[0].current_role, 'tester')
  assert.equal(tester.activity.recent_tasks[0].id, 'T0001')
  const panel = await store.panelSnapshot()
  assert.deepEqual(panel.roles.find(role => role.role === 'tester').activity, tester.activity)
  assert.equal(panel.roles.find(role => role.role === 'developer').activity.current_tasks.length, 0)
  assert.doesNotMatch(JSON.stringify({ developer, tester, panel }), new RegExp(current.token))
  assert.equal(JSON.stringify(tester).includes('"token"'), false)
  const after = await Promise.all(files.map(file => fs.readFile(path.join(root, TEAM_DIR, file), 'utf8')))
  assert.deepEqual(after, before)
  const exhausted = await store.roleDetail({ role: 'developer', records_offset: 99 })
  assert.deepEqual(exhausted.records.items, [])
  assert.equal(exhausted.records.has_more, false)
  for (const args of [{ records_limit: 101 }, { records_offset: -1 }, { records_offset: 0.5 }, { memory_limit: 60001 }, { memory_limit: 0 }, { memory_offset: '1' }]) {
    await assert.rejects(() => store.roleDetail({ role: 'developer', ...args }), error => error.code === 'INVALID_ARGS')
  }
})

test('role detail memory pages reassemble the exact full text without touching missing role memories', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  const memoryFile = path.join(root, TEAM_DIR, 'roles', 'developer', 'memory.md')
  const content = '# 长期记忆\r\n\n' + '多行\n  缩进与空白  \r\n😀keep exact text\n'.repeat(2500)
  await fs.writeFile(memoryFile, content)
  let reassembled = ''
  let page
  do {
    const detail = await store.roleDetail({ role: 'developer', memory_offset: reassembled.length, memory_limit: 13001 })
    page = detail.memory
    assert.equal(page.chars, content.length)
    assert.equal(page.offset, reassembled.length)
    assert.ok(page.content.length <= 13002)
    assert.equal(page.content.isWellFormed(), true)
    reassembled += page.content
  } while (page.has_more)
  assert.equal(reassembled, content)
  const exhausted = await store.roleDetail({ role: 'developer', memory_offset: content.length + 10 })
  assert.equal(exhausted.memory.content, '')
  assert.equal(exhausted.memory.has_more, false)
  await fs.writeFile(memoryFile, 'a😀b')
  const unicode = await store.roleDetail({ role: 'developer', memory_limit: 2 })
  assert.equal(unicode.memory.content, 'a😀')
  const last = await store.roleDetail({ role: 'developer', memory_offset: unicode.memory.content.length, memory_limit: 2 })
  assert.equal(last.memory.content, 'b')
  const one = await store.roleDetail({ role: 'developer', memory_offset: 1, memory_limit: 1 })
  assert.equal(one.memory.content, '😀')
  await fs.rm(memoryFile)
  const missing = await store.roleDetail({ role: 'developer' })
  assert.equal(missing.memory.chars, 0)
  await assert.rejects(() => fs.access(memoryFile))
})

test('delivery adds a PM work record while preserving existing worker history', async (t) => {
  const { root, store } = await makeStore(t)
  await createTask(store, { steps: ['developer'] })
  await passStep(store, 'T0001', { summary: 'Worker implementation', evidence: 'Worker test evidence' })
  const workerRecords = (await store.roleDetail({ role: 'developer' })).records
  const stateFile = path.join(root, TEAM_DIR, 'state.json')
  const originalHistory = JSON.parse(await fs.readFile(stateFile, 'utf8')).tasks[0].history
  assert.equal((await store.roleDetail({ role: 'pm' })).records.total, 0)
  const delivery = await store.claim({ task_id: 'T0001' })
  const report = 'Delivered implementation with verified test evidence.'
  const delivered = await store.deliver({ task_id: 'T0001', token: delivery.token, report })
  const pm = await store.roleDetail({ role: 'pm' })
  assert.equal(pm.records.total, 1)
  assert.deepEqual(pm.records.items[0], {
    id: 'T0001:1',
    task_id: 'T0001',
    task_title: 'Add login',
    task_status: 'delivered',
    at: delivered.delivered_at,
    step_index: null,
    role: 'pm',
    outcome: 'delivered',
    summary: report,
    evidence: delivered.delivery_path,
    risks: '',
  })
  const history = JSON.parse(await fs.readFile(stateFile, 'utf8')).tasks[0].history
  assert.deepEqual(history.slice(0, -1), originalHistory)
  const worker = await store.roleDetail({ role: 'developer' })
  assert.equal(worker.records.total, workerRecords.total)
  assert.deepEqual(worker.records.items[0], { ...workerRecords.items[0], task_status: 'delivered' })
})

test('role configuration refuses to disable the last assignable role without changing config', async (t) => {
  const { root, store } = await makeStore(t)
  await store.status()
  for (const role of ['planner', 'balance', 'tester', 'auditor']) {
    await store.configureRole({ action: 'set', role, assignable: false })
  }
  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const before = await fs.readFile(configFile, 'utf8')
  await assert.rejects(
    () => store.configureRole({ action: 'set', role: 'developer', assignable: false }),
    error => error.code === 'LAST_ASSIGNABLE_ROLE',
  )
  assert.equal(await fs.readFile(configFile, 'utf8'), before)
  const panel = await store.panelSnapshot()
  assert.equal(panel.roles.find(role => role.role === 'developer').assignable, true)
  assert.deepEqual(panel.default_steps, ['developer'])
  const task = await createTask(store)
  assert.deepEqual(task.steps, ['developer'])
})

test('role configuration refuses to disable all undelivered steps references and keeps them claimable', async (t) => {
  const { root, store } = await makeStore(t)
  await createTask(store, { steps: ['developer', 'planner'] })
  await createTask(store, { steps: ['planner'] })
  await createTask(store, { steps: ['tester'] })
  const active = await store.claim({ task_id: 'T0001' })
  const configFile = path.join(root, TEAM_DIR, 'config.json')
  const before = await fs.readFile(configFile, 'utf8')
  await assert.rejects(
    () => store.configureRole({ action: 'set', role: 'planner', assignable: false }),
    error => error.code === 'ROLE_IN_USE' && /T0001, T0002/.test(error.message) && !/T0003/.test(error.message),
  )
  await assert.rejects(
    () => store.configureRole({ action: 'set', role: 'developer', assignable: false }),
    error => error.code === 'ROLE_IN_USE' && /T0001/.test(error.message),
  )
  assert.equal(await fs.readFile(configFile, 'utf8'), before)
  await store.complete({ task_id: 'T0001', token: active.token, outcome: 'done', summary: 'Development complete' })
  await assert.rejects(
    () => store.configureRole({ action: 'set', role: 'developer', assignable: false }),
    error => error.code === 'ROLE_IN_USE' && /T0001/.test(error.message),
  )
  const next = await store.claim({ task_id: 'T0001' })
  assert.equal(next.role, 'planner')
})

test('role configuration disables delivered-only roles and persists valid default steps with fallback', async (t) => {
  const { root, store } = await makeStore(t)
  await createTask(store, { steps: ['planner'] })
  await passStep(store, 'T0001')
  const delivery = await store.claim({ task_id: 'T0001' })
  await store.deliver({ task_id: 'T0001', token: delivery.token, report: 'Planner task delivered' })
  const disabled = await store.configureRole({ action: 'set', role: 'planner', assignable: false })
  assert.deepEqual(disabled.default_steps, ['developer', 'tester', 'auditor'])
  assert.equal(disabled.role_config.assignable, false)
  await store.configureRole({ action: 'set', role: 'developer', assignable: false })
  await store.configureRole({ action: 'set', role: 'tester', assignable: false })
  const fallback = await store.configureRole({ action: 'set', role: 'auditor', assignable: false })
  assert.deepEqual(fallback.default_steps, ['balance'])
  const config = JSON.parse(await fs.readFile(path.join(root, TEAM_DIR, 'config.json'), 'utf8'))
  assert.deepEqual(config.settings.defaultSteps, ['balance'])
  const task = await createTask(store)
  assert.deepEqual(task.steps, ['balance'])
  const claimed = await store.claim({ task_id: task.task_id })
  assert.equal(claimed.role, 'balance')
})
