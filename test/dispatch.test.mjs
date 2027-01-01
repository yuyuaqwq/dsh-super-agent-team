import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../preset.js'
import { TeamStore } from './versioned-store.mjs'
import { git, initGitRepo } from './git-fixture.mjs'

test('normal subagent entry dispatches the saved complete claim packet', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-dispatch-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const objective = `${'需求'.repeat(3000)}最后要求必须保留`
  await store.taskCreate({ sessionId: 'pm-session', title: 'Complete handoff', objective, acceptance: 'All requirements reach the worker.', steps: ['developer'] })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: 'T0001' })
  const tools = new Map()
  const activations = []
  const sent = []
  const interrupted = []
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
          startActivation: async (input) => { activations.push(input); return { name: input.name, childId: 'child-1' } },
          sendMessage: async (sender, targetId, content) => { sent.push({ sender, targetId, content }); return 'message-1' },
          interruptByUser: async (targetId) => { interrupted.push(targetId); return { accepted: true } },
        },
      })
    },
  }
  apply(ctx)
  const dispatch = tools.get('subagent')
  assert.equal('prompt' in dispatch.parameters.properties, false)
  const args = { name: claim.worker_name, description: 'Implement task' }
  const exec = { agent: { session: { id: 'pm-session' } } }
  await dispatch.execute(args, exec)
  assert.equal(activations.length, 1)
  assert.equal(activations[0].agentPreset, 'superteam-worker')
  assert.equal(activations[0].prompt[0].text, claim.instruction)
  assert.ok(activations[0].prompt[0].text.includes(objective))
  const handoff = await fs.readFile(path.join(root, claim.handoff_path), 'utf8')
  assert.ok(handoff.includes(objective))
  await assert.rejects(() => dispatch.execute(args, exec), /WORKER_ALREADY_DISPATCHED/)
  assert.equal(activations.length, 1)
  const control = tools.get('superteam_worker_control')
  assert.ok(control)
  const status = await control.execute({ action: 'status', task_id: 'T0001' }, exec)
  assert.equal(status.role, 'developer')
  assert.equal(status.worker_session_id, 'child-1')
  const steered = await control.execute({ action: 'steer', task_id: 'T0001', message: '收束扫描，用现有证据交付。' }, exec)
  assert.equal(steered.steered, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].targetId, 'child-1')
  assert.match(sent[0].content[0].text, /收束扫描/)
  const retried = await control.execute({ action: 'retry', task_id: 'T0001', reason: '卡住了', expected_revision: status.revision }, exec)
  assert.equal(retried.status, 'pending')
  assert.equal(retried.cancellation.cancelled, true)
  assert.deepEqual(interrupted, ['child-1'])
})

test('handoff snapshots preserve every decision and only the assigned role memory', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-handoff-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status()
  await store.memory({ employee_uid: 'E0004', action: 'append', content: 'Developer private lesson.' })
  await store.memory({ employee_uid: 'E0005', action: 'append', content: 'Tester private lesson.' })
  await store.taskCreate({ title: 'Decisions', objective: 'Retain decisions.', acceptance: 'All answers available.', steps: ['developer'] })
  for (let index = 0; index < 5; index++) {
    await store.escalate({ task_id: 'T0001', question: `Question ${index}` })
    await store.resume({ task_id: 'T0001', answer: `Answer ${index} ${'完整决定'.repeat(1000)}` })
  }
  const first = await store.claim({ task_id: 'T0001' })
  const handoff = await fs.readFile(path.join(root, first.handoff_path), 'utf8')
  for (let index = 0; index < 5; index++) assert.ok(handoff.includes(`Answer ${index} ${'完整决定'.repeat(1000)}`))
  assert.match(handoff, /Developer private lesson/)
  assert.doesNotMatch(handoff, /Tester private lesson/)
  await store.complete({ task_id: 'T0001', token: first.token, outcome: 'blocked', summary: 'Need another decision.', evidence: 'Blocked evidence must survive.', risks: 'Blocked risk must survive.', memory_note: 'none' })
  await store.resume({ task_id: 'T0001', answer: 'Continue with this new decision.' })
  const next = await store.claim({ task_id: 'T0001' })
  assert.notEqual(first.handoff_path, next.handoff_path)
  assert.equal(await fs.readFile(path.join(root, first.handoff_path), 'utf8'), handoff)
  const nextHandoff = await fs.readFile(path.join(root, next.handoff_path), 'utf8')
  assert.match(nextHandoff, /Continue with this new decision/)
  assert.match(nextHandoff, /Blocked evidence must survive/)
  assert.match(nextHandoff, /Blocked risk must survive/)
})

test('a failed handoff write leaves the task claimable', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-handoff-failure-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.taskCreate({ title: 'Retry preparation', objective: 'Prepare safely.', acceptance: 'Failure can be retried.', steps: ['developer'] })
  const originalWrite = store._writeFileAtomic.bind(store)
  store._writeFileAtomic = async (file, content) => {
    if (file.endsWith('.prompt.md')) throw new Error('Simulated packet write failure')
    return originalWrite(file, content)
  }
  await assert.rejects(() => store.claim({ task_id: 'T0001' }), /Simulated packet write failure/)
  assert.equal((await store.panelSnapshot()).tasks[0].status, 'pending')
  assert.equal(await fs.access(path.join(root, '.super-team', 'worktrees', 'T0001')).then(() => true, () => false), false)
  assert.equal(git(root, ['branch', '--list', 'superteam-t0001-*']), '')
  store._writeFileAtomic = originalWrite
  assert.equal((await store.claim({ task_id: 'T0001' })).kind, 'work')
})

test('PM task-mutation tools require expected_revision and expose task_update', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-tool-revision-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: tool => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: effect => effect(),
    inject: (services, callback) => {
      if (!services.includes('subagents')) return
      callback({
        tools: ctx.tools,
        effect: ctx.effect,
        subagents: {
          startActivation: async () => ({}),
          sendMessage: async () => 'message-1',
          interruptByUser: async () => ({ accepted: true }),
        },
      })
    },
  }
  apply(ctx)
  const update = tools.get('superteam_task_update')
  assert.ok(update)
  assert.deepEqual(update.parameters.required, ['task_id', 'expected_revision'])
  for (const name of ['superteam_claim', 'superteam_complete', 'superteam_deliver', 'superteam_escalate', 'superteam_resume']) {
    const tool = tools.get(name)
    assert.ok(tool, name)
    assert.ok(tool.parameters.required.includes('expected_revision'), `${name} must require expected_revision`)
  }
  const control = tools.get('superteam_worker_control')
  assert.ok(control.parameters.properties.expected_revision)
})
