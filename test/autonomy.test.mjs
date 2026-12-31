import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { apply as applyWorker } from '../worker.js'
import { collectSessionMetrics, runRoleWakeScan } from '../index.js'

function makeWorkerTools(root) {
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool) },
    effect: (effect) => effect(),
  }
  applyWorker(ctx)
  return tools
}

test('role codenames are generated uniquely and per-role wake requires its direct chat', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-names-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })

  const initial = await store.panelSnapshot({})
  const initialCodenames = initial.roles.map((role) => role.codename)
  assert.ok(initialCodenames.every(Boolean), 'default roles should receive generated codenames')
  assert.equal(new Set(initialCodenames).size, initialCodenames.length)
  assert.equal(initial.roles.find((role) => role.role === 'pm').wake.enabled, false)
  const givenCodename = ['青禾', '北辰', '小满', '南枝', '知夏', '云杉'].find((name) => !initialCodenames.includes(name))
  assert.ok(givenCodename, 'the test needs an unused codename')

  await store.bindRoleChat({ role: 'tester', sessionId: 'seat-tester' })
  const saved = await store.configureRole({
    sessionId: 'pm-session',
    action: 'set',
    role: 'tester',
    codename: givenCodename,
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  assert.equal(saved.role_config.codename, givenCodename)
  assert.equal(saved.role_config.wake.enabled, true)
  assert.equal(saved.role_config.wake.every_minutes, 15)
  assert.equal(saved.chat_title_updated, true)
  const chat = await store.getRoleChat({ role: 'tester' })
  assert.equal(chat.chat.role_codename, givenCodename)
  assert.ok(chat.chat.title.startsWith(`${givenCodename}（测试 / 验收） · `))

  await assert.rejects(
    () => store.configureRole({ sessionId: 'pm-session', action: 'set', role: 'developer', codename: givenCodename }),
    (error) => error.code === 'CODENAME_IN_USE',
  )
  const added = await store.configureRole({
    sessionId: 'pm-session',
    action: 'set',
    role: 'writer',
    name: '文案',
    charter: '负责文案。',
  })
  assert.ok(added.role_config.codename)
  assert.notEqual(added.role_config.codename, givenCodename)
  assert.equal(added.role_config.wake.enabled, false)

  await assert.rejects(
    () => store.configureRole({ sessionId: 'pm-session', action: 'set', role: 'developer', wake_enabled: true }),
    (error) => error.code === 'ROLE_CHAT_REQUIRED',
  )
  await assert.rejects(
    () => store.configureRole({ sessionId: 'pm-session', action: 'set', role: 'pm', wake_enabled: true }),
    (error) => error.code === 'ROLE_WAKE_PM',
  )
  await assert.rejects(
    () => store.configureRole({ sessionId: 'pm-session', action: 'set', role: 'tester', wake_every_minutes: 2 }),
    (error) => error.code === 'CONFIG_INVALID',
  )
})

test('working roles block direct chat creation while messages are stored until the role reads them', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-inbox-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Fix buttons',
    objective: 'Make buttons work.',
    acceptance: 'Buttons work.',
    steps: ['developer'],
  })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const working = await store.getRoleChat({ role: 'developer' })
  assert.equal(working.activity.working, true)
  await assert.rejects(
    () => store.bindRoleChat({ role: 'developer', sessionId: 'seat-dev' }),
    (error) => error.code === 'ROLE_CHAT_BUSY',
  )
  await store.addRoleChatMessage({ role: 'developer', content: '收工后核对这个按钮流程。' })
  assert.equal((await store.getRoleChat({ role: 'developer' })).pending_message_count, 1)

  await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Buttons are fixed.',
    evidence: 'Local tests pass.',
  })
  const bound = await store.bindRoleChat({ role: 'developer', sessionId: 'seat-dev' })
  assert.equal(bound.created, true)
  const consumed = await store.consumeRoleChatMessages({ role: 'developer', sessionId: 'seat-dev' })
  assert.equal(consumed.count, 1)
  assert.match(consumed.items[0].content, /按钮流程/)
  assert.equal((await store.consumeRoleChatMessages({ role: 'developer', sessionId: 'seat-dev' })).count, 0)
  const idle = await store.getRoleChat({ role: 'developer' })
  assert.equal(idle.activity.working, false)
  assert.equal(idle.pending_message_count, 0)
})

test('an autonomous role seat claims only its own next step and the PM cannot dispatch or complete it', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-seat-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindRoleChat({ role: 'tester', sessionId: 'seat-tester' })
  await store.configureRole({
    sessionId: 'pm-session',
    action: 'set',
    role: 'tester',
    wake_enabled: true,
    wake_every_minutes: 10,
  })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Acceptance',
    objective: 'Verify the real artifact.',
    acceptance: 'Evidence is reproducible.',
    steps: ['tester', 'developer'],
  })
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: 'T0001' }),
    (error) => error.code === 'AUTONOMOUS_ROLE',
  )
  assert.equal((await store.roleWorkStatus({ role: 'tester' })).actionable, true)
  const scan = await store.roleWakeScan()
  assert.equal(scan.roles.length, 1)
  assert.equal(scan.roles[0].actionable, true)

  await assert.rejects(
    () => store.roleClaim({ role: 'tester', sessionId: 'not-the-seat' }),
    (error) => error.code === 'NOT_ROLE_CHAT',
  )
  const claim = await store.roleClaim({ role: 'tester', sessionId: 'seat-tester' })
  assert.equal(claim.claimed_by, 'role-seat')
  assert.match(claim.instruction, /【自主岗位执行】/)
  assert.match(claim.instruction, /superteam_role_work\(action="complete"/)
  await assert.rejects(
    () => store.complete({
      sessionId: 'pm-session',
      task_id: 'T0001',
      token: claim.token,
      outcome: 'done',
      summary: 'The PM must not complete the seat step.',
      evidence: 'none',
    }),
    (error) => error.code === 'ROLE_SEAT_ACTIVE',
  )
  await assert.rejects(
    () => store.roleComplete({
      role: 'tester',
      sessionId: 'not-the-seat',
      task_id: 'T0001',
      token: claim.token,
      outcome: 'done',
      summary: 'Wrong session.',
      evidence: 'none',
    }),
    (error) => error.code === 'NOT_ROLE_CHAT',
  )
  const completed = await store.roleComplete({
    role: 'tester',
    sessionId: 'seat-tester',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Verified with the real flow.',
    evidence: 'Test run recorded 5/5 pass.',
    memory_note: 'Autonomous testing needs the same real-flow evidence.',
  })
  assert.equal(completed.status, 'pending')
  assert.equal(completed.current_role, 'developer')
  const next = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  assert.equal(next.role, 'developer')
})

test('worker role-work tool claims and completes only for its bound seat', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-tool-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindRoleChat({ role: 'tester', sessionId: 'seat-tester' })
  await store.configureRole({
    sessionId: 'pm-session',
    action: 'set',
    role: 'tester',
    wake_enabled: true,
  })
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Tool path',
    objective: 'Run through the worker tool.',
    acceptance: 'Tool result is recorded.',
    steps: ['tester'],
  })
  const tools = makeWorkerTools(root)
  const work = tools.get('superteam_role_work')
  const roleChat = tools.get('superteam_role_chat')
  assert.ok(work)
  await store.addRoleChatMessage({ role: 'tester', content: '这会后才处理。' })
  const exec = { agent: { session: { id: 'seat-tester' } } }
  const unbound = { agent: { session: { id: 'ordinary-worker' } } }
  await assert.rejects(() => work.execute({ action: 'claim' }, unbound), /NOT_ROLE_CHAT/)
  const claim = await work.execute({ action: 'claim' }, exec)
  assert.equal(claim.role, 'tester')
  assert.ok(claim.token)
  const autonomousRead = await roleChat.execute({ action: 'read', include_messages: false }, exec)
  assert.equal(autonomousRead.pending_messages.length, 0)
  assert.equal((await store.getRoleChat({ role: 'tester' })).pending_message_count, 1)
  const result = await work.execute({
    action: 'complete',
    task_id: claim.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Tool path completed.',
    evidence: 'Tool output and state transition verified.',
    expected_revision: claim.revision,
  }, exec)
  assert.equal(result.status, 'ready_delivery')
  const directRead = await roleChat.execute({ action: 'read' }, exec)
  assert.equal(directRead.unread_message_count, 1)
  assert.equal((await store.getRoleChat({ role: 'tester' })).pending_message_count, 0)
})

test('role wake scan is Host-gated, event-first and silent when no role step is ready', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-wake-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindRoleChat({ role: 'tester', sessionId: 'seat-tester' })
  await store.configureRole({
    sessionId: 'pm-session',
    action: 'set',
    role: 'tester',
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  const agent = {
    status: 'idle',
    followups: [],
    followup(message) {
      this.followups.push(message)
      this.status = 'running'
    },
  }
  const ctx = {
    agents: { get: (sessionId) => sessionId === 'seat-tester' ? agent : undefined },
    get: (name) => name === 'workspaceRegistry'
      ? {
          list: () => [{ id: 'ws-a', title: 'Team A', defaultEnvironmentId: 'env-a' }],
          environments: { mainDirectory: () => root },
        }
      : undefined,
  }
  const wakeState = new Map()
  assert.equal((await runRoleWakeScan(ctx, wakeState, 1000)).woke.length, 0, 'no pending step means no model wake')
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Wake me',
    objective: 'Produce verified work.',
    acceptance: 'Work is ready.',
    steps: ['tester'],
  })
  agent.status = 'idle'
  const first = await runRoleWakeScan(ctx, wakeState, 2000)
  assert.equal(first.woke.length, 1)
  assert.equal(first.woke[0].role, 'tester')
  assert.match(agent.followups[0].content[0].text, /【岗位自主唤醒】/)
  assert.match(agent.followups[0].content[0].text, /superteam_role_work\(action="claim"\)/)
  agent.status = 'idle'
  const cooldown = await runRoleWakeScan(ctx, wakeState, 3000)
  assert.equal(cooldown.woke.length, 0, 'the interval must cool down repeated idle wakes')
  agent.status = 'running'
  await runRoleWakeScan(ctx, wakeState, 4000)
  agent.status = 'idle'
  const immediate = await runRoleWakeScan(ctx, wakeState, 5000)
  assert.equal(immediate.woke.length, 1, 'a newly idle seat can be woken immediately')
  assert.equal(agent.followups.length, 2)
})

test('worker session metrics aggregate model steps, tool calls and token usage', async () => {
  const events = [
    {
      type: 'assistant/message',
      data: {
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 5 },
        message: { content: [{ type: 'tool-call' }, { type: 'tool-call' }, { type: 'text' }] },
      },
    },
    {
      type: 'assistant/message',
      data: {
        usage: { inputTokens: 40, outputTokens: 10 },
        message: { content: [{ type: 'tool-call' }] },
      },
    },
    { type: 'tool/result', data: {} },
  ]
  const agent = { session: { readEvents: async () => events } }
  const metrics = await collectSessionMetrics(agent)
  assert.equal(metrics.modelSteps, 2)
  assert.equal(metrics.toolCalls, 3)
  assert.equal(metrics.inputTokens, 140)
  assert.equal(metrics.outputTokens, 30)
  assert.equal(metrics.cacheReadTokens, 30)
  assert.equal(metrics.cacheWriteTokens, 5)
  assert.equal(metrics.totalTokens, 205)
  assert.equal(metrics.hasUsage, true)
  assert.equal(metrics.sessionEvents, 3)
  assert.equal(await collectSessionMetrics({}), null)
})
