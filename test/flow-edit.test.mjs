import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from './versioned-store.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-flow-edit-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

async function revisionOf(store, taskId) {
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  const task = panel.tasks.find(item => item.id === taskId)
  assert.ok(task, `task ${taskId} should be listed`)
  return task.revision
}

test('PM can edit the current step and later steps after work has started, while the completed prefix stays locked', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Tail edit',
    objective: 'Allow adapting the remaining workflow.',
    acceptance: 'The unexecuted tail can change and the prefix cannot.',
    steps: ['planner', 'developer', 'tester', 'auditor'],
    step_assignees: ['E0002', 'E0004', null, null],
  })
  const taskId = created.task_id
  const claim = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  assert.equal(claim.role, 'planner')
  await store.complete({
    sessionId: 'pm-session',
    task_id: taskId,
    token: claim.token,
    outcome: 'done',
    summary: 'Plan ready.',
    evidence: 'worktree plan check',
    memory_note: 'none',
  })
  const revision = await revisionOf(store, taskId)
  const updated = await store.taskUpdate({
    sessionId: 'pm-session',
    task_id: taskId,
    expected_revision: revision,
    steps: ['planner', 'developer', 'tester', 'auditor', 'auditor'],
    step_assignees: ['E0002', 'E0004', 'E0005', 'E0006', null],
  })
  assert.equal(updated.updated, true)
  assert.deepEqual(updated.steps, ['planner', 'developer', 'tester', 'auditor', 'auditor'])
  assert.deepEqual(updated.step_assignees, ['E0002', 'E0004', 'E0005', 'E0006', null])
  assert.equal(updated.assignee_role, 'developer')
  assert.ok(updated.fields.includes('steps'))
  assert.ok(updated.fields.includes('step_assignees'))
  const events = await store.ledger.readEvents()
  const flowEvent = events.find(event => event.event === 'ticket_flow_updated' && event.taskId === taskId)
  assert.ok(flowEvent, 'changing the tail flow must emit ticket_flow_updated')
  assert.deepEqual(flowEvent.from_steps, ['planner', 'developer', 'tester', 'auditor'])
  assert.deepEqual(flowEvent.to_steps, ['planner', 'developer', 'tester', 'auditor', 'auditor'])
  assert.equal(flowEvent.revision, updated.revision)

  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: taskId,
      expected_revision: updated.revision,
      steps: ['developer', 'developer', 'tester', 'auditor', 'auditor'],
    }),
    (error) => error instanceof TeamError && error.code === 'TASK_STEPS_PREFIX_LOCKED',
  )
  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: taskId,
      expected_revision: updated.revision,
      step_assignees: [null, 'E0004', 'E0005', 'E0006', null],
    }),
    (error) => error instanceof TeamError && error.code === 'TASK_STEPS_PREFIX_LOCKED',
  )
  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: taskId,
      expected_revision: updated.revision,
      steps: ['planner'],
    }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: taskId,
      expected_revision: revision,
      steps: ['planner', 'developer'],
    }),
    (error) => error instanceof TeamError && error.code === 'TASK_STALE_REVISION',
  )
})

test('needs_human tickets can adapt the remaining flow, then resume and run the new flow', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Flow blocked',
    objective: 'Adapt after a blocked step.',
    acceptance: 'The flow can change before resume.',
    steps: ['planner', 'developer', 'tester', 'auditor'],
  })
  const taskId = created.task_id
  const planner = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  await store.complete({
    sessionId: 'pm-session',
    task_id: taskId,
    token: planner.token,
    outcome: 'done',
    summary: 'Plan ready.',
    evidence: 'planned',
    memory_note: 'none',
  })
  const developer = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  assert.equal(developer.role, 'developer')
  await store.complete({
    sessionId: 'pm-session',
    task_id: taskId,
    token: developer.token,
    outcome: 'blocked',
    summary: 'Need a different review flow.',
    evidence: 'blocked at developer',
    memory_note: 'none',
  })
  const detail = await store.ticketDetail({ task_id: taskId })
  assert.equal(detail.ticket.status, 'needs_human')
  const revision = await revisionOf(store, taskId)
  const updated = await store.taskUpdate({
    sessionId: 'pm-session',
    task_id: taskId,
    expected_revision: revision,
    steps: ['planner', 'developer', 'auditor'],
  })
  assert.deepEqual(updated.steps, ['planner', 'developer', 'auditor'])
  assert.equal(updated.status, 'needs_human')
  const afterEdit = await store.ticketDetail({ task_id: taskId })
  assert.ok(afterEdit.ticket.gate, 'editing the flow must not clear the pending gate')
  const resumed = await store.resume({
    sessionId: 'pm-session',
    task_id: taskId,
    expected_revision: updated.revision,
    answer: 'Continue with the shorter flow.',
  })
  assert.equal(resumed.status, 'pending')
  assert.equal(resumed.current_role, 'developer')
  const next = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  assert.equal(next.role, 'developer')
  assert.equal(next.step_total, 3)
})

test('an active worker blocks flow edits', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Active flow',
    objective: 'Keep the active claim safe.',
    acceptance: 'Flow edits are rejected while active.',
    steps: ['planner', 'developer'],
  })
  const taskId = created.task_id
  const claim = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  const revision = await revisionOf(store, taskId)
  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: taskId,
      expected_revision: revision,
      steps: ['planner', 'developer', 'tester'],
    }),
    (error) => error instanceof TeamError && error.code === 'TASK_BUSY',
  )
  await store.complete({
    sessionId: 'pm-session',
    task_id: taskId,
    token: claim.token,
    outcome: 'done',
    summary: 'Plan done.',
    evidence: 'ok',
    memory_note: 'none',
  })
})

test('a workflow with no remaining editable tail is rejected even when status is needs_human', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Finished workflow',
    objective: 'No editable tail remains after the only step completes.',
    acceptance: 'Flow edits are rejected.',
    steps: ['planner'],
  })
  const taskId = created.task_id
  const claim = await store.claim({ sessionId: 'pm-session', task_id: taskId })
  await store.complete({
    sessionId: 'pm-session',
    task_id: taskId,
    token: claim.token,
    outcome: 'done',
    summary: 'Only step done.',
    evidence: 'done',
    memory_note: 'none',
  })
  const revision = await revisionOf(store, taskId)
  const escalated = await store.escalate({
    sessionId: 'pm-session',
    task_id: taskId,
    expected_revision: revision,
    question: 'Deliver now?',
    options: ['Yes', 'No'],
  })
  assert.equal(escalated.gate.resumeStatus, 'ready_delivery')
  await assert.rejects(
    () => store.taskUpdate({
      sessionId: 'pm-session',
      task_id: taskId,
      expected_revision: escalated.revision,
      steps: ['planner', 'developer'],
    }),
    (error) => error instanceof TeamError && error.code === 'TASK_NOT_EDITABLE',
  )
})
