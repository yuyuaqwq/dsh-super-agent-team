import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { extractMemoryNoteFromEvents, stageInterruptedWorkerMemory } from '../src/memory-candidate.mjs'
import { runEmployeeWakeScan } from '../index.js'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-memory-candidate-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function assistantEvent(text) {
  return {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text }] } },
  }
}

async function startVersionedTask(store) {
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Lease task',
    objective: 'Run a worker that can be interrupted.',
    acceptance: 'The worker result is recorded or reclaimed.',
    steps: ['tester'],
  })
  const version = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Lease version',
    objective: 'Run the lease task.',
    release_criteria: 'Ticket delivered.',
    ticket_ids: [created.task_id],
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: version.version_id,
    expected_revision: version.revision,
  })
  return created
}

test('worker memory extraction reads the last MEMORY line and ignores none', () => {
  assert.equal(extractMemoryNoteFromEvents([
    assistantEvent('earlier draft\nMEMORY: old lesson'),
    assistantEvent('SUMMARY: final\nMEMORY: final lesson'),
  ]), 'final lesson')
  assert.equal(extractMemoryNoteFromEvents([assistantEvent('MEMORY: none')]), null)
  assert.equal(extractMemoryNoteFromEvents([]), null)
  assert.equal(extractMemoryNoteFromEvents([
    { type: 'assistant/message', data: { message: { content: [{ type: 'tool-call' }] } } },
  ]), null)
})

test('interrupted worker memory is staged as a memory_candidate mail and only lands after ack', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  const before = (await store.ledger.readEmployeeMemory('E0005')).content
  const staged = await store.stageMemoryCandidate({
    employee_uid: 'E0005',
    task_id: 'T0009',
    role: 'tester',
    step_index: 1,
    worker_session_id: 'worker-1',
    reason: 'interrupted in test',
    memory_note: 'Reusable lesson from interrupted worker.',
  })
  assert.equal(staged.staged, true)
  const mail = (await store.ledger.readEmployeeMail('E0005')).find(item => item.type === 'memory_candidate')
  assert.ok(mail)
  assert.equal(mail.source, 'system')
  assert.equal(mail.resourceType, 'task')
  assert.equal(mail.resourceId, 'T0009')
  assert.equal(mail.wakePolicy, 'digest')
  assert.equal(mail.requiresAck, true)
  assert.equal(mail.payload.memory_note, 'Reusable lesson from interrupted worker.')
  assert.equal(mail.payload.worker_session_id, 'worker-1')
  assert.equal(mail.payload.step_index, 1)

  const duplicate = await store.stageMemoryCandidate({
    employee_uid: 'E0005',
    task_id: 'T0009',
    role: 'tester',
    step_index: 1,
    worker_session_id: 'worker-1',
    reason: 'interrupted in test',
    memory_note: 'Reusable lesson from interrupted worker.',
  })
  assert.equal(duplicate.staged, false)
  assert.equal(duplicate.mail_id, staged.mail_id)
  assert.equal(
    (await store.ledger.readEmployeeMail('E0005')).filter(item => item.type === 'memory_candidate').length,
    1,
    'the same worker session must stage only once',
  )
  assert.equal((await store.ledger.readEmployeeMemory('E0005')).content, before, 'staging must not write memory')

  await store.mailbox({ sessionId: 'seat-e5', action: 'read', mail_id: mail.id })
  await store.mailbox({ sessionId: 'seat-e5', action: 'ack', mail_id: mail.id })
  assert.equal(
    (await store.ledger.readEmployeeMemory('E0005')).content,
    before,
    'an ack without memory_note must not write memory',
  )

  const second = await store.stageMemoryCandidate({
    employee_uid: 'E0005',
    task_id: 'T0009',
    role: 'tester',
    step_index: 2,
    worker_session_id: 'worker-2',
    reason: 'interrupted again in test',
    memory_note: 'Second candidate.',
  })
  assert.equal(second.staged, true)
  const acked = await store.mailbox({
    sessionId: 'seat-e5',
    action: 'ack',
    mail_id: second.mail_id,
    memory_note: 'Confirmed lesson from interruption.',
  })
  assert.equal(acked.remembered, true)
  const after = (await store.ledger.readEmployeeMemory('E0005')).content
  assert.match(after, /Confirmed lesson from interruption\./)
  assert.match(after, /\[T0009\]/)
})

test('stageInterruptedWorkerMemory reads worker session events and stages only a real MEMORY line', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  const events = [assistantEvent('SUMMARY: partial work\nMEMORY: Learned while running.')]
  const ctx = {
    get: (name) => name === 'agents'
      ? {
          get: (id) => id === 'worker-events'
            ? { session: { readEvents: async () => events } }
            : undefined,
        }
      : undefined,
  }
  const staged = await stageInterruptedWorkerMemory(ctx, store, {
    taskId: 'T0010',
    employeeUid: 'E0005',
    role: 'tester',
    stepIndex: 1,
    workerSessionId: 'worker-events',
    reason: 'lease expired',
  })
  assert.equal(staged.staged, true)
  const mail = (await store.ledger.readEmployeeMail('E0005')).find(item => item.type === 'memory_candidate')
  assert.equal(mail.payload.memory_note, 'Learned while running.')
  assert.equal(mail.payload.step_index, 1)
  assert.equal(mail.payload.reason, 'lease expired')

  const none = await stageInterruptedWorkerMemory(ctx, store, {
    taskId: 'T0011',
    employeeUid: 'E0005',
    workerSessionId: 'unknown-worker',
  })
  assert.equal(none.staged, false)

  const explicitNone = await stageInterruptedWorkerMemory({
    get: (name) => name === 'agents'
      ? { get: (id) => id === 'worker-none' ? { session: { readEvents: async () => [assistantEvent('MEMORY: none')] } } : undefined }
      : undefined,
  }, store, {
    taskId: 'T0012',
    employeeUid: 'E0005',
    workerSessionId: 'worker-none',
  })
  assert.equal(explicitNone.staged, false)
})

test('an expired worker lease stages its MEMORY line into the employee mailbox', async (t) => {
  const { root, store } = await makeStore(t)
  const created = await startVersionedTask(store)
  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(claim.role, 'tester')
  await store.markWorkerDispatched({
    sessionId: 'pm-session',
    workerName: claim.worker_name,
    workerSessionId: 'worker-lease',
  })

  const worker = {
    status: 'running',
    cancel: () => {},
    session: {
      readEvents: async () => [assistantEvent('OUTCOME: blocked\nMEMORY: Renew leases before they expire.')],
    },
  }
  const ctx = {
    agents: { get: (id) => id === 'worker-lease' ? worker : undefined },
    get: (name) => name === 'workspaceRegistry'
      ? {
          list: () => [{ id: 'ws-a', title: 'Team A', defaultEnvironmentId: 'env-a' }],
          environments: { mainDirectory: () => root },
        }
      : undefined,
  }
  const result = await runEmployeeWakeScan(ctx, new Map(), Date.now() + 3 * 60 * 60 * 1000)
  assert.equal(result.expiredLeases.length, 1)
  const expired = result.expiredLeases[0]
  assert.ok(expired.memory_candidate_mail_id)
  const task = await store.ticketGet({ task_id: created.task_id })
  assert.equal(task.ticket.status, 'needs_human')

  const mail = (await store.ledger.readEmployeeMail(claim.employee_uid))
    .find(item => item.type === 'memory_candidate')
  assert.ok(mail)
  assert.equal(mail.payload.memory_note, 'Renew leases before they expire.')
  assert.equal(mail.payload.task_id, created.task_id)
  assert.equal(mail.payload.worker_session_id, 'worker-lease')
  assert.equal(mail.requiresAck, true)
})
