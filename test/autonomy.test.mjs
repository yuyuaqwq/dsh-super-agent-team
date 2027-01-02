import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from './versioned-store.mjs'
import { apply as applyWorker } from '../worker.js'
import { collectSessionMetrics, runEmployeeWakeScan } from '../index.js'
import { registerEmployeeWakeTrigger, triggerEmployeeWake } from '../src/employee-wake-trigger.mjs'
import { initGitRepo } from './git-fixture.mjs'

function makeWorkerTools(root) {
  const tools = new Map()
  const state = { cwd: root, mode: null }
  const ctx = {
    workingDirectory: {
      ensure: async () => state.cwd,
      get: () => state.cwd,
      set: async (_agent, cwd) => {
        state.cwd = cwd
      },
    },
    get(service) {
      return service === 'sandboxPolicy'
        ? { overrideOf: () => state.mode }
        : undefined
    },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
  }
  applyWorker(ctx)
  tools.state = state
  return tools
}

test('employee names are unique and per-employee wake requires a direct chat', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-names-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })

  const initial = await store.panelSnapshot({})
  const initialNames = initial.employees.map(employee => employee.name)
  assert.equal(initial.employees.length, 6)
  assert.ok(initialNames.every(Boolean))
  assert.equal(new Set(initialNames).size, initialNames.length)
  assert.equal(initial.employees.find(employee => employee.uid === 'E0001').is_primary_pm, true)
  const givenName = ['青禾', '北辰', '小满', '南枝', '知夏', '云杉'].find(name => !initialNames.includes(name))
  assert.ok(givenName, 'the test needs an unused employee name')

  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  const saved = await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
    name: givenName,
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  assert.equal(saved.employee.name, givenName)
  assert.equal(saved.employee.wake.enabled, true)
  assert.equal(saved.employee.wake.every_minutes, 15)
  const chat = await store.getEmployeeChat({ employee_uid: 'E0005' })
  assert.equal(chat.chat.employee_name, givenName)
  assert.equal(chat.chat.title, `测试 / 验收 · ${givenName}`)
  assert.equal(chat.chat.title.includes(chat.chat.project_name), false)

  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0004', name: givenName }),
    (error) => error.code === 'EMPLOYEE_NAME_IN_USE',
  )
  const added = await store.configureRole({
    sessionId: 'pm-session',
    action: 'set',
    role: 'writer',
    name: '文案',
  })
  assert.equal(added.role, 'writer')
  const writer = (await store.panelSnapshot({})).employees.find(employee => employee.roles.includes('writer'))
  assert.ok(writer && writer.uid && writer.name)
  assert.equal(writer.wake.enabled, false)

  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0004', wake_enabled: true }),
    (error) => error.code === 'EMPLOYEE_CHAT_REQUIRED',
  )
  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0001', wake_enabled: true }),
    (error) => error.code === 'EMPLOYEE_WAKE_PM',
  )
  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0005', wake_every_minutes: 2 }),
    (error) => error.code === 'INVALID_ARGS',
  )
})

test('working employees block direct chat creation while messages are stored until the employee reads them', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-inbox-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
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
  const working = await store.getEmployeeChat({ employee_uid: 'E0004' })
  assert.equal(working.activity.working, true)
  await assert.rejects(
    () => store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'seat-dev' }),
    (error) => error.code === 'EMPLOYEE_CHAT_BUSY',
  )
  await store.addEmployeeChatMessage({ employee_uid: 'E0004', content: '收工后核对这个按钮流程。' })
  assert.equal((await store.getEmployeeChat({ employee_uid: 'E0004' })).pending_message_count, 1)

  await store.complete({
    sessionId: 'pm-session',
    task_id: 'T0001',
    token: claim.token,
    outcome: 'done',
    summary: 'Buttons are fixed.',
    evidence: 'Local tests pass.',
    memory_note: 'none',
  })
  const bound = await store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'seat-dev' })
  assert.equal(bound.created, true)
  const consumed = await store.consumeEmployeeChatMessages({ employee_uid: 'E0004', sessionId: 'seat-dev' })
  assert.equal(consumed.count, 1)
  assert.match(consumed.items[0].content, /按钮流程/)
  assert.equal((await store.consumeEmployeeChatMessages({ employee_uid: 'E0004', sessionId: 'seat-dev' })).count, 0)
  const idle = await store.getEmployeeChat({ employee_uid: 'E0004' })
  assert.equal(idle.activity.working, false)
  assert.equal(idle.pending_message_count, 0)
})

test('an autonomous role seat claims only its own next step and the PM cannot dispatch or complete it', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-seat-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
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
    (error) => error.code === 'AUTONOMOUS_EMPLOYEE',
  )
  assert.equal((await store.employeeWorkStatus({ employee_uid: 'E0005' })).actionable, true)
  const scan = await store.employeeWakeScan()
  assert.equal(scan.employees.length, 1)
  assert.equal(scan.employees[0].actionable, true)

  await assert.rejects(
    () => store.employeeClaim({ employee_uid: 'E0005', sessionId: 'not-the-seat' }),
    (error) => error.code === 'NOT_EMPLOYEE_CHAT',
  )
  const claim = await store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  assert.equal(claim.claimed_by, 'employee-seat')
  assert.match(claim.instruction, /【员工自主执行】/)
  assert.match(claim.instruction, /superteam_employee_work\(action="complete"/)
  await assert.rejects(
    () => store.complete({
      sessionId: 'pm-session',
      task_id: 'T0001',
      token: claim.token,
      outcome: 'done',
      summary: 'The PM must not complete the seat step.',
      evidence: 'none',
      memory_note: 'none',
    }),
    (error) => error.code === 'EMPLOYEE_SEAT_ACTIVE',
  )
  await assert.rejects(
    () => store.employeeComplete({
      employee_uid: 'E0005',
      sessionId: 'not-the-seat',
      task_id: 'T0001',
      token: claim.token,
      outcome: 'done',
      summary: 'Wrong session.',
      evidence: 'none',
    }),
    (error) => error.code === 'NOT_EMPLOYEE_CHAT',
  )
  await assert.rejects(
    () => store.employeeComplete({
      employee_uid: 'E0005',
      sessionId: 'seat-tester',
      task_id: 'T0001',
      token: claim.token,
      outcome: 'done',
      summary: 'No memory decision.',
      evidence: 'none',
    }),
    (error) => error.code === 'MEMORY_DECISION_REQUIRED',
  )
  const completed = await store.employeeComplete({
    employee_uid: 'E0005',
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
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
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
  const work = tools.get('superteam_employee_work')
  const roleChat = tools.get('superteam_employee_chat')
  assert.ok(work)
  const wakeOptions = []
  const disposeWakeTrigger = registerEmployeeWakeTrigger((options) => { wakeOptions.push(options) })
  t.after(() => disposeWakeTrigger())
  const modeEvents = []
  const exec = {
    agent: {
      session: {
        id: 'seat-tester',
        append(type, data) {
          if (type === 'sandbox/mode') {
            tools.state.mode = data.mode
            modeEvents.push(data.mode)
          }
        },
      },
    },
  }
  const unbound = { agent: { session: { id: 'ordinary-worker' } } }
  await assert.rejects(() => work.execute({ action: 'claim' }, unbound), /NOT_EMPLOYEE_CHAT/)
  const claim = await work.execute({ action: 'claim' }, exec)
  assert.equal(claim.role, 'tester')
  assert.ok(claim.token)
  assert.ok(claim.worktree_path)
  assert.equal(tools.state.cwd, claim.worktree_path)
  assert.equal(tools.state.mode, 'workspace-write')
  await store.addEmployeeChatMessage({ employee_uid: 'E0005', content: '这会后才处理。' })
  const autonomousRead = await roleChat.execute({ action: 'read', include_messages: false }, exec)
  assert.equal(autonomousRead.pending_messages.length, 0)
  assert.equal((await store.getEmployeeChat({ employee_uid: 'E0005' })).pending_message_count, 1)
  await assert.rejects(
    () => work.execute({
      action: 'complete',
      task_id: claim.task_id,
      token: claim.token,
      outcome: 'done',
      summary: 'Missing memory decision.',
      evidence: 'Tool output verified.',
      expected_revision: claim.revision,
    }, exec),
    /MEMORY_DECISION_REQUIRED/,
  )
  const result = await work.execute({
    action: 'complete',
    task_id: claim.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Tool path completed.',
    evidence: 'Tool output and state transition verified.',
    memory_note: 'none',
    expected_revision: claim.revision,
  }, exec)
  assert.equal(result.status, 'ready_delivery')
  assert.ok(wakeOptions.some(options => Array.isArray(options.waitForAgents) && options.waitForAgents.includes(exec.agent)))
  assert.equal(path.resolve(tools.state.cwd), path.resolve(root))
  assert.equal(tools.state.mode, 'read-only')
  assert.deepEqual(modeEvents, ['workspace-write', 'read-only'])
  const directRead = await roleChat.execute({ action: 'read' }, exec)
  assert.equal(directRead.unread_message_count, 1)
  assert.equal((await store.getEmployeeChat({ employee_uid: 'E0005' })).pending_message_count, 0)
})

test('worker preset applies the employee model when a bound direct-chat session is created or resumed', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-model-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-live' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
    model: { provider: 'doubao-local', model: 'kimi-k3.2-flash', reasoning_effort: 'high' },
  })
  const handlers = []
  const selected = []
  const agent = {
    id: 'seat-live',
    session: {
      id: 'seat-live',
      header: { agentPreset: 'superteam-worker' },
      append: () => {},
    },
    model: { select: (selection) => selected.push(selection) },
  }
  const tools = new Map()
  const ctx = {
    workingDirectory: {
      ensure: async () => root,
      get: () => root,
      set: async () => {},
    },
    get(name) {
      return name === 'sandboxPolicy' ? { overrideOf: () => null } : undefined
    },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: (event, handler) => {
      if (event === 'agent/created') handlers.push(handler)
    },
    effect: (effect) => effect(),
  }
  applyWorker(ctx)
  handlers[0]({ agent })
  for (let i = 0; i < 100 && selected.length === 0; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.deepEqual(selected.at(-1), {
    provider: 'doubao-local',
    model: 'kimi-k3.2-flash',
    reasoningEffort: 'high',
  })
})

test('direct-chat dispatch sends work to the employee seat without enabling autonomous wake', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-chat-dispatch-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  const configured = await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
    dispatch_via_chat: true,
  })
  assert.equal(configured.employee.dispatch_via_chat, true)
  assert.equal(configured.employee.wake.enabled, false)
  assert.equal((await store.ledger.readEmployee('E0005')).dispatch_via_chat, true)
  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0001', dispatch_via_chat: true }),
    (error) => error.code === 'EMPLOYEE_WAKE_PM',
  )
  await assert.rejects(
    () => store.configureEmployee({ sessionId: 'pm-session', action: 'set', employee_uid: 'E0004', dispatch_via_chat: true }),
    (error) => error.code === 'EMPLOYEE_CHAT_REQUIRED',
  )
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Chat-dispatched work',
    objective: 'Let the employee seat do this step.',
    acceptance: 'The employee claims and completes it in its own chat session.',
    steps: ['tester'],
  })
  const ready = (await store.status({ sessionId: 'pm-session' })).ready.find(item => item.task_id === created.task_id)
  assert.equal(ready.can_claim, false, 'the PM must not dispatch a subagent for a chat-dispatched employee')
  await assert.rejects(
    () => store.claim({ sessionId: 'pm-session', task_id: created.task_id }),
    (error) => error.code === 'EMPLOYEE_CHAT_DISPATCH',
  )
  const agent = {
    status: 'idle',
    followups: [],
    followup(message) {
      this.followups.push(message)
      this.status = 'running'
    },
  }
  const ctx = {
    agents: { get: (sessionId) => sessionId === 'seat-e5' ? agent : undefined },
    get: (name) => name === 'workspaceRegistry'
      ? {
          list: () => [{ id: 'ws-a', title: 'Team A', defaultEnvironmentId: 'env-a' }],
          environments: { mainDirectory: () => root },
        }
      : undefined,
  }
  const scan = await runEmployeeWakeScan(ctx, new Map(), 2000)
  assert.equal(scan.woke.length, 1)
  assert.equal(scan.woke[0].employee_uid, 'E0005')
  assert.match(agent.followups[0].content[0].text, /【员工会话派活】/)
  assert.match(agent.followups[0].content[0].text, /superteam_employee_work\(action="claim"\)/)
  const claim = await store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  assert.equal(claim.task_id, created.task_id)
  assert.equal(claim.claimed_by, 'employee-seat')
  const completed = await store.employeeComplete({
    employee_uid: 'E0005',
    sessionId: 'seat-e5',
    task_id: claim.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Done in the employee chat seat.',
    evidence: 'Claimed and completed through the direct-chat seat.',
    memory_note: 'none',
  })
  assert.equal(completed.status, 'ready_delivery')
})

test('direct-chat dispatch wakes for each new ready step without the autonomous wake cooldown', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-chat-dispatch-steps-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
    dispatch_via_chat: true,
    wake_every_minutes: 30,
  })
  const created = await store.taskCreate({
    title: 'Two-step chat work',
    objective: 'Dispatch both ready steps promptly.',
    acceptance: 'Both steps reach the employee seat.',
    steps: ['tester', 'tester'],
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
    agents: { get: (sessionId) => sessionId === 'seat-e5' ? agent : undefined },
    get: (name) => name === 'workspaceRegistry'
      ? {
          list: () => [{ id: 'ws-a', title: 'Team A', defaultEnvironmentId: 'env-a' }],
          environments: { mainDirectory: () => root },
        }
      : undefined,
  }
  const wakeState = new Map()
  const first = await runEmployeeWakeScan(ctx, wakeState, 2000)
  assert.equal(first.woke.length, 1)
  assert.equal(first.woke[0].taskId, created.task_id)
  agent.status = 'idle'
  const sameWork = await runEmployeeWakeScan(ctx, wakeState, 3000)
  assert.equal(sameWork.woke.length, 0, 'the same pending step must not be dispatched twice')
  const claim = await store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  assert.equal(claim.task_id, created.task_id)
  await store.employeeComplete({
    employee_uid: 'E0005',
    sessionId: 'seat-e5',
    task_id: claim.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'First tester step done.',
    evidence: 'First step verified.',
    memory_note: 'none',
  })
  const detail = await store.ticketDetail({ task_id: created.task_id })
  assert.equal(detail.ticket.current_index, 1)
  agent.status = 'idle'
  const second = await runEmployeeWakeScan(ctx, wakeState, 4000)
  assert.equal(second.woke.length, 1, 'a new ready step must not wait for the wake cooldown')
  assert.equal(second.woke[0].taskId, created.task_id)
  assert.equal(agent.followups.length, 2)
})

test('employee wake trigger registry calls the registered listener and can be disposed', () => {
  const seen = []
  const dispose = registerEmployeeWakeTrigger((options) => { seen.push(options) })
  try {
    assert.equal(triggerEmployeeWake({ waitForAgents: ['seat-a'] }), true)
    assert.deepEqual(seen, [{ waitForAgents: ['seat-a'] }])
  } finally {
    dispose()
  }
  assert.equal(triggerEmployeeWake(), false)
})

test('role wake scan is Host-gated, event-first and silent when no role step is ready', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-autonomy-wake-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-tester' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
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
  assert.equal((await runEmployeeWakeScan(ctx, wakeState, 1000)).woke.length, 0, 'no pending step means no model wake')
  await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Wake me',
    objective: 'Produce verified work.',
    acceptance: 'Work is ready.',
    steps: ['tester'],
  })
  agent.status = 'idle'
  const first = await runEmployeeWakeScan(ctx, wakeState, 2000)
  assert.equal(first.woke.length, 1)
  assert.equal(first.woke[0].employee_uid, 'E0005')
  assert.match(agent.followups[0].content[0].text, /【员工自主唤醒】/)
  assert.match(agent.followups[0].content[0].text, /superteam_employee_work\(action="claim"\)/)
  agent.status = 'idle'
  const cooldown = await runEmployeeWakeScan(ctx, wakeState, 3000)
  assert.equal(cooldown.woke.length, 0, 'the interval must cool down repeated idle wakes')
  agent.status = 'running'
  await runEmployeeWakeScan(ctx, wakeState, 4000)
  agent.status = 'idle'
  const immediate = await runEmployeeWakeScan(ctx, wakeState, 5000)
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
