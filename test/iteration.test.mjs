import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from '../src/team-store.mjs'
import { apply as applyPreset } from '../preset.js'
import { manageTick } from '../src/tick.mjs'
import { registerEmployeeWakeTrigger } from '../src/employee-wake-trigger.mjs'
import {
  computeNextAction,
  independentReviewValid,
  normalizeIterationPolicy,
  resolveIterationPolicy,
} from '../src/iteration.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-iteration-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

async function finishTask(store, taskId) {
  for (let guard = 0; guard < 60; guard += 1) {
    const status = await store.status()
    const ready = status.ready.find(item => item.task_id === taskId)
    if (!ready) {
      const active = status.active.find(item => item.task_id === taskId)
      if (active) throw new Error(`task ${taskId} unexpectedly active`)
      const needs = status.needs_human.find(item => item.task_id === taskId)
      throw new Error(`task ${taskId} is not ready${needs ? ` (needs_human: ${needs.question})` : ''}`)
    }
    if (ready.kind === 'delivery') {
      const claim = await store.claim({ task_id: taskId })
      await store.deliver({ task_id: taskId, token: claim.token, report: `Delivered ${taskId}` })
      return
    }
    if (ready.can_claim) {
      const claim = await store.claim({ task_id: taskId })
      await store.complete({
        task_id: taskId,
        token: claim.token,
        outcome: 'done',
        summary: `Completed ${taskId}`,
        evidence: 'iteration test evidence',
        memory_note: 'none',
      })
      continue
    }
    throw new Error(`task ${taskId} is not claimable`)
  }
  throw new Error(`task ${taskId} did not finish`)
}

async function createSimpleVersion(store, overrides = {}) {
  const { items, ticket_ids, ...rest } = overrides
  let resolvedTicketIds = ticket_ids
  if (!Array.isArray(resolvedTicketIds)) {
    const specs = Array.isArray(items) && items.length > 0
      ? items
      : [{ title: 'First item', objective: 'Deliver the first item.', acceptance: 'The item works.', steps: ['developer'] }]
    resolvedTicketIds = []
    for (const spec of specs) {
      const created = await store.taskCreate({
        title: spec.title,
        objective: spec.objective,
        acceptance: spec.acceptance,
        priority: spec.priority ?? 'normal',
        steps: spec.steps ?? ['developer'],
        ...(spec.type ? { type: spec.type } : {}),
      })
      resolvedTicketIds.push(created.task_id)
    }
  }
  return store.versionCreate({
    title: 'Version one',
    objective: 'Deliver version one.',
    release_criteria: 'The item is delivered and the release gate passes.',
    ticket_ids: resolvedTicketIds,
    ...rest,
  })
}

async function completeGateAndRelease(store, versionId, report = 'Release report') {
  const gate = await store.versionGet({ version_id: versionId })
  const gateTaskId = gate.version.progress.gate_task_id
  assert.ok(gateTaskId, 'gate task should be auto-created after tickets are delivered')
  await finishTask(store, gateTaskId)
  const afterGate = await store.versionGet({ version_id: versionId })
  assert.equal(afterGate.version.status, 'release_ready')
  const released = await store.versionRelease({
    version_id: versionId,
    expected_revision: afterGate.version.revision,
    report,
  })
  return { gateTaskId, released }
}

test('iteration policy presets resolve against the team and degrade safely', () => {
  const weakTeam = {
    developer: { assignable: true },
    researcher: { assignable: true },
  }
  const resolved = resolveIterationPolicy({ roles: weakTeam, preset: 'on_ready', fallbackSteps: ['developer'] })
  assert.equal(resolved.policy.release.approval, 'human')
  assert.equal(resolved.policy.release.gate_steps.includes('tester'), false)
  assert.ok(resolved.warnings.length >= 1)
  const normalTeam = {
    developer: { assignable: true },
    tester: { assignable: true },
    auditor: { assignable: true },
  }
  const ok = resolveIterationPolicy({ roles: normalTeam, preset: 'weekly_7d', fallbackSteps: ['developer', 'tester', 'auditor'] })
  assert.equal(ok.policy.release.approval, 'auto')
  assert.equal(independentReviewValid(ok.policy), true)
  assert.equal(normalizeIterationPolicy({ preset: 'weekly_7d' }).cadence.min_interval_days, 7)
  assert.throws(
    () => resolveIterationPolicy({ roles: weakTeam, preset: 'on_ready', overrides: { release: { approval: 'auto' } }, fallbackSteps: ['developer'] }),
    (error) => error instanceof TeamError && error.code === 'INDEPENDENT_REVIEW_REQUIRED',
  )
})

test('autonomy enables a version from real tickets, runs the gate, releases and starts the next version', async (t) => {
  const { store } = await makeStore(t)
  const enabled = await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  assert.equal(enabled.state, 'active')
  assert.equal(enabled.policy.release.approval, 'auto')
  assert.equal(enabled.iteration.next_action, 'waiting_for_plan')

  const created = await createSimpleVersion(store, {
    items: [
      {
        id: 'I1',
        title: 'First item',
        objective: 'Deliver the first item.',
        acceptance: 'The item works.',
        steps: ['developer'],
      },
      {
        id: 'I2',
        title: 'Second item',
        objective: 'Deliver the second item.',
        acceptance: 'The second item works.',
        steps: ['developer'],
      },
    ],
  })
  assert.equal(created.version_id, 'V0001')
  assert.equal(created.version.status, 'planned')
  const activated = await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  assert.equal(activated.activated, true)
  assert.equal(activated.version.status, 'active')
  assert.deepEqual(activated.ticket_ids, ['T0001', 'T0002'])
  assert.equal(activated.iteration.next_action, 'drive_tasks')

  const before = await store.versionGet({ version_id: 'V0001' })
  const ticketStates = before.version.progress.ticket_states.map(item => item.ticket_id)
  assert.deepEqual(ticketStates, ['T0001', 'T0002'])

  await finishTask(store, 'T0001')
  await finishTask(store, 'T0002')
  const withGate = await store.versionGet({ version_id: 'V0001' })
  assert.equal(withGate.version.status, 'verifying')
  assert.ok(withGate.version.progress.gate_task_id)
  assert.equal(withGate.version.progress.tickets_delivered, 2)

  const second = await createSimpleVersion(store, {
    title: 'Version two',
    items: [{ id: 'I1', title: 'Third item', objective: 'Deliver the third item.', acceptance: 'It works.', steps: ['developer'] }],
  })
  assert.equal(second.version_id, 'V0002')
  assert.equal((await store.status()).iteration.queue.length, 1)

  const gateResult = await completeGateAndRelease(store, 'V0001', 'V0001 shipped with evidence.')
  assert.equal(gateResult.released.released, true)
  assert.equal(gateResult.released.release_path, 'versions/V0001/release.md')
  assert.equal(gateResult.released.iteration.next_action, 'activate_next')
  assert.equal(gateResult.released.iteration.next_action_version_id, 'V0002')
  const releasedFile = await fs.readFile(path.join(store.root, 'versions', 'V0001', 'release.md'), 'utf8')
  assert.match(releasedFile, /V0001 shipped with evidence/)

  const next = await store.versionGet({ version_id: 'V0002' })
  const activatedSecond = await store.versionActivate({ version_id: 'V0002', expected_revision: next.version.revision })
  assert.equal(activatedSecond.activated, true)
  assert.equal(activatedSecond.iteration.active.id, 'V0002')
})

test('pause blocks version ticket claims, active work can finish, and cancel detaches tickets without cancelling them', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 3 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  const second = await createSimpleVersion(store, {
    title: 'Paused next version',
    items: [{ id: 'I1', title: 'Next item', objective: 'Do not start while paused.', acceptance: 'Not started.', steps: ['developer'] }],
  })

  let status = await store.status()
  const versionTask = status.ready.find(item => item.task_id === 'T0001')
  assert.equal(versionTask.can_claim, true)
  const paused = await store.autonomyPause({})
  assert.equal(paused.paused, true)
  status = await store.status()
  assert.equal(status.iteration.state, 'paused')
  assert.equal(status.ready.find(item => item.task_id === 'T0001').can_claim, false)
  await assert.rejects(
    () => store.claim({ task_id: 'T0001' }),
    (error) => error instanceof TeamError && error.code === 'ITERATION_PAUSED',
  )
  await assert.rejects(
    () => store.versionActivate({ version_id: 'V0002', expected_revision: second.revision }),
    (error) => error instanceof TeamError && error.code === 'ITERATION_PAUSED',
  )

  const resumed = await store.autonomyResume({})
  assert.equal(resumed.state, 'active')
  assert.equal((await store.status()).ready.find(item => item.task_id === 'T0001').can_claim, true)

  // Cancel a version that still has pending tasks (it is not active work).
  const beforeCancel = await store.versionGet({ version_id: 'V0001' })
  const cancel = await store.versionCancel({ version_id: 'V0001', expected_revision: beforeCancel.version.revision, reason: 'test stop' })
  assert.equal(cancel.cancelled, true)
  assert.deepEqual(cancel.detached_ticket_ids, ['T0001'])
  assert.equal(cancel.ticket_ids.includes('T0001'), true)
  const final = await store.status()
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  const detached = panel.tasks.find(task => task.id === 'T0001')
  assert.equal(detached.status, 'pending')
  assert.equal(detached.version_id, null)
  assert.equal(final.iteration.state, 'paused')
  assert.equal(final.iteration.backlog.tickets_total, 1)
  assert.equal(final.iteration.backlog.ticket_ids.includes('T0001'), true)
  await assert.rejects(
    () => store.claim({ task_id: 'T0001' }),
    (error) => error instanceof TeamError && error.code === 'TICKET_NOT_VERSIONED',
  )
})

test('milestone_gate requires a human approval before release', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'milestone_gate', max_versions: 2 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  await finishTask(store, 'T0001')
  let view = await store.versionGet({ version_id: 'V0001' })
  await finishTask(store, view.version.progress.gate_task_id)
  view = await store.versionGet({ version_id: 'V0001' })
  assert.equal(view.version.status, 'release_ready')
  assert.equal(view.iteration.next_action, 'request_approval')
  const requested = await store.versionRelease({ version_id: 'V0001', expected_revision: view.version.revision })
  assert.equal(requested.approval_required, true)
  assert.equal(requested.iteration.next_action, 'wait_approval')
  const approved = await store.versionApproveRelease({ version_id: 'V0001', expected_revision: requested.revision })
  assert.equal(approved.approved, true)
  assert.equal(approved.iteration.next_action, 'release')
  const released = await store.versionRelease({ version_id: 'V0001', expected_revision: approved.revision, report: 'Approved and shipped.' })
  assert.equal(released.released, true)
  assert.equal(released.version.status, 'released')
})

test('watchdog pauses a stalled active version and resume starts a fresh window', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 3 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  const now = Date.now() + 121 * 60000
  const scan = await store.iterationWatchdogScan({ now })
  assert.equal(scan.state, 'paused')
  assert.equal(scan.pause_reason, 'stalled')
  assert.equal(scan.notify_pending?.version_id, 'V0001')
  const ack = await store.autonomyAcknowledge({})
  assert.equal(ack.acknowledged, true)
  const resumed = await store.autonomyResume({})
  assert.equal(resumed.state, 'active')
  const immediate = await store.iterationWatchdogScan({ now: Date.now() })
  assert.equal(immediate.state, 'active')
  assert.equal(immediate.pause_reason, null)
})

test('watchdog stays quiet while waiting for the weekly release window, then pauses a release_ready version that is not released', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'weekly_7d', max_versions: 2 })
  const first = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: first.revision })
  await finishTask(store, 'T0001')
  await completeGateAndRelease(store, 'V0001')
  const second = await createSimpleVersion(store, {
    title: 'Second weekly version',
    items: [{ id: 'I1', title: 'Second item', objective: 'Do the second item.', acceptance: 'It works.', steps: ['developer'] }],
  })
  const activatedSecond = await store.versionActivate({ version_id: 'V0002', expected_revision: second.revision })
  assert.deepEqual(activatedSecond.ticket_ids, second.ticket_ids)
  await finishTask(store, second.ticket_ids[0])
  const secondView = await store.versionGet({ version_id: 'V0002' })
  await finishTask(store, secondView.version.progress.gate_task_id)
  const ready = await store.versionGet({ version_id: 'V0002' })
  assert.equal(ready.version.status, 'release_ready')
  assert.equal(ready.iteration.next_action, 'wait_window')
  const waitingScan = await store.iterationWatchdogScan({ now: Date.now() + 2 * 60 * 60 * 1000 })
  assert.equal(waitingScan.state, 'active')
  assert.equal(waitingScan.pause_reason, null)
  const openScan = await store.iterationWatchdogScan({ now: Date.now() + 8 * 24 * 60 * 60 * 1000 })
  assert.equal(openScan.state, 'active')
  const lateScan = await store.iterationWatchdogScan({ now: Date.now() + 8 * 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000 })
  assert.equal(lateScan.state, 'paused')
  assert.ok(['stalled', 'version_timeout'].includes(lateScan.pause_reason))
})

test('version-referenced tickets stay ordinary tickets, allow dependencies, and detach on cancel', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 3 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  const dependent = await store.taskCreate({
    title: 'Ordinary dependent',
    objective: 'May depend on a version-referenced ticket.',
    acceptance: 'Created.',
    depends_on: ['T0001'],
  })
  assert.ok(dependent.task_id)
  const ticket = await store.ticketGet({ task_id: 'T0001' })
  const closed = await store.ticketClose({ task_id: 'T0001', expected_revision: ticket.ticket.revision, resolution: 'obsolete' })
  assert.equal(closed.closed, true)
  const view = await store.versionGet({ version_id: 'V0001' })
  assert.equal(view.version.progress.tickets_cancelled, 1)
  const reopened = await store.ticketReopen({ task_id: 'T0001', expected_revision: closed.revision })
  assert.equal(reopened.reopened, true)
  const beforeCancel = await store.versionGet({ version_id: 'V0001' })
  const cancelled = await store.versionCancel({
    version_id: 'V0001',
    expected_revision: beforeCancel.version.revision,
    reason: 'detach tickets',
  })
  assert.equal(cancelled.cancelled, true)
  assert.deepEqual(cancelled.detached_ticket_ids, ['T0001'])
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  const detached = panel.tasks.find(task => task.id === 'T0001')
  assert.equal(detached.status, 'pending')
  assert.equal(detached.version_id, null)
})

test('editing a planned version only changes ticket references and leaves ticket content untouched', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  await createSimpleVersion(store)
  const replacement = await store.taskCreate({
    title: 'Replacement ticket',
    objective: 'Do the replacement.',
    acceptance: 'It works.',
    steps: ['developer'],
  })
  const before = await store.versionGet({ version_id: 'V0001' })
  const original = await store.ticketDetail({ task_id: 'T0001' })
  const updated = await store.versionUpdatePlan({
    version_id: 'V0001',
    expected_revision: before.version.revision,
    ticket_ids: [replacement.task_id],
  })
  assert.deepEqual(updated.version.ticket_ids, [replacement.task_id])
  const panelBeforeActivation = await store.panelSnapshot({ sessionId: 'pm-session' })
  const oldTicket = panelBeforeActivation.tasks.find(task => task.id === 'T0001')
  assert.equal(oldTicket.status, 'pending')
  assert.equal(oldTicket.version_id, null)
  assert.deepEqual(oldTicket.steps, original.ticket.steps)
  assert.equal(oldTicket.title, original.ticket.title)
  const replacementTicket = panelBeforeActivation.tasks.find(task => task.id === replacement.task_id)
  assert.equal(replacementTicket.version_id, 'V0001')
  const activated = await store.versionActivate({ version_id: 'V0001', expected_revision: updated.revision })
  assert.deepEqual(activated.ticket_ids, [replacement.task_id])
})

test('an active version plan remains editable and updates ticket links without cancelling the version', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 3 })
  const created = await createSimpleVersion(store)
  const activated = await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  assert.equal(activated.version.status, 'active')

  const added = await store.taskCreate({
    title: 'Late scope addition',
    objective: 'Join the already active version.',
    acceptance: 'Delivered under the same version.',
    steps: ['developer'],
  })
  const before = await store.versionGet({ version_id: 'V0001' })
  const updated = await store.versionUpdatePlan({
    version_id: 'V0001',
    expected_revision: before.version.revision,
    title: 'Version one edited while active',
    target_at: '2027-03-01',
    ticket_ids: ['T0001', added.task_id],
  })
  assert.equal(updated.updated, true)
  assert.equal(updated.version.status, 'active')
  assert.equal(updated.version.title, 'Version one edited while active')
  assert.deepEqual(updated.version.ticket_ids, ['T0001', added.task_id])
  assert.deepEqual(updated.attached_ticket_ids, [added.task_id])
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.tasks.find(task => task.id === added.task_id).version_id, 'V0001')
  assert.equal(panel.tasks.find(task => task.id === 'T0001').version_id, 'V0001')
  await assert.rejects(
    () => store.versionUpdatePlan({ version_id: 'V0001', expected_revision: updated.revision, ticket_ids: [] }),
    (error) => error instanceof TeamError && error.code === 'VERSION_EMPTY',
  )
})

test('editing a verifying or release_ready version retires its gate and re-reconciles the edited plan', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 3 })
  const created = await createSimpleVersion(store)
  const activated = await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  assert.equal(activated.version.status, 'active')
  await finishTask(store, 'T0001')
  let view = await store.versionGet({ version_id: 'V0001' })
  assert.equal(view.version.status, 'verifying')
  const firstGate = view.version.progress.gate_task_id
  assert.ok(firstGate)

  const targetOnly = await store.versionUpdatePlan({
    version_id: 'V0001',
    expected_revision: view.version.revision,
    target_at: '2027-03-01',
  })
  assert.equal(targetOnly.updated, true)
  assert.equal(targetOnly.version.status, 'verifying')
  assert.equal(targetOnly.version.progress.gate_task_id, firstGate)
  assert.equal(targetOnly.retired_gate_task_id, null)

  const extra = await store.taskCreate({
    title: 'Added during verification',
    objective: 'Extend the version before release.',
    acceptance: 'Delivered before the rebuilt gate.',
    steps: ['developer'],
  })
  const scopeEdit = await store.versionUpdatePlan({
    version_id: 'V0001',
    expected_revision: targetOnly.revision,
    ticket_ids: [...targetOnly.version.ticket_ids, extra.task_id],
  })
  assert.equal(scopeEdit.version.status, 'active')
  assert.equal(scopeEdit.retired_gate_task_id, firstGate)
  assert.deepEqual(scopeEdit.version.ticket_ids, ['T0001', extra.task_id])
  const retired = await store.ticketGet({ task_id: firstGate })
  assert.equal(retired.ticket.status, 'cancelled')
  assert.equal(retired.ticket.version_id, null)
  assert.equal(retired.ticket.version_gate, true)

  await finishTask(store, extra.task_id)
  view = await store.versionGet({ version_id: 'V0001' })
  assert.equal(view.version.status, 'verifying')
  const secondGate = view.version.progress.gate_task_id
  assert.ok(secondGate)
  assert.notEqual(secondGate, firstGate)
  await finishTask(store, secondGate)
  view = await store.versionGet({ version_id: 'V0001' })
  assert.equal(view.version.status, 'release_ready')
  assert.equal(view.version.release_approval.state, 'not_required')

  const late = await store.taskCreate({
    title: 'Added after gate delivery',
    objective: 'Change the plan while release is pending.',
    acceptance: 'Delivered before release.',
    steps: ['developer'],
  })
  const readyEdit = await store.versionUpdatePlan({
    version_id: 'V0001',
    expected_revision: view.version.revision,
    ticket_ids: [...view.version.ticket_ids, late.task_id],
  })
  assert.equal(readyEdit.version.status, 'active')
  assert.equal(readyEdit.retired_gate_task_id, secondGate)
  assert.equal(readyEdit.version.release_approval.state, 'not_required')
  const deliveredGate = await store.ticketGet({ task_id: secondGate })
  assert.equal(deliveredGate.ticket.status, 'delivered')
  assert.equal(deliveredGate.ticket.version_id, null)

  await finishTask(store, late.task_id)
  view = await store.versionGet({ version_id: 'V0001' })
  assert.equal(view.version.status, 'verifying')
  const thirdGate = view.version.progress.gate_task_id
  assert.ok(thirdGate)
  assert.notEqual(thirdGate, secondGate)
  await finishTask(store, thirdGate)
  view = await store.versionGet({ version_id: 'V0001' })
  const released = await store.versionRelease({
    version_id: 'V0001',
    expected_revision: view.version.revision,
    report: 'The rebuilt gate passed.',
  })
  assert.equal(released.released, true)
  await assert.rejects(
    () => store.versionUpdatePlan({
      version_id: 'V0001',
      expected_revision: released.revision,
      title: 'After release',
    }),
    (error) => error instanceof TeamError && error.code === 'VERSION_PLAN_LOCKED',
  )
})

test('editing goal or release criteria while verifying rebuilds the gate with the new wording', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  await finishTask(store, 'T0001')
  const before = await store.versionGet({ version_id: 'V0001' })
  const firstGate = before.version.progress.gate_task_id
  assert.ok(firstGate)
  const edited = await store.versionUpdatePlan({
    version_id: 'V0001',
    expected_revision: before.version.revision,
    objective: 'Revised version goal',
    release_criteria: 'Revised release criteria',
  })
  assert.equal(edited.version.status, 'verifying')
  assert.equal(edited.retired_gate_task_id, firstGate)
  const secondGate = edited.version.progress.gate_task_id
  assert.ok(secondGate)
  assert.notEqual(secondGate, firstGate)
  const gate = await store.ticketDetail({ task_id: secondGate })
  assert.match(gate.ticket.objective, /Revised version goal/)
  assert.equal(gate.ticket.acceptance, 'Revised release criteria')
})

test('cleaning a cancelled version keeps an audit snapshot, grant accounting and version id monotonicity', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  await finishTask(store, 'T0001')
  const withGate = await store.versionGet({ version_id: 'V0001' })
  const gateTaskId = withGate.version.progress.gate_task_id
  assert.ok(gateTaskId)
  const cancelled = await store.versionCancel({
    version_id: 'V0001',
    expected_revision: withGate.version.revision,
    reason: 'cleanup test',
  })
  assert.equal(cancelled.cancelled_gate_task_id, gateTaskId)
  const before = await store.versionGet({ version_id: 'V0001' })
  await assert.rejects(
    () => store.versionCleanup({ version_id: 'V0001', expected_revision: before.version.revision }),
    (error) => error instanceof TeamError && error.code === 'CONFIRMATION_REQUIRED',
  )
  await assert.rejects(
    () => store.versionCleanup({ version_id: 'V0001', expected_revision: before.version.revision - 1, confirm: true }),
    (error) => error instanceof TeamError && error.code === 'VERSION_STALE_REVISION',
  )
  const cleaned = await store.versionCleanup({
    version_id: 'V0001',
    expected_revision: before.version.revision,
    confirm: true,
    reason: 'old cancelled attempt',
  })
  assert.equal(cleaned.cleaned, true)
  assert.deepEqual(cleaned.detached_gate_task_ids, [gateTaskId])
  assert.equal(cleaned.audit_event, 'version_cleaned')
  await assert.rejects(
    () => store.versionGet({ version_id: 'V0001' }),
    (error) => error instanceof TeamError && error.code === 'VERSION_NOT_FOUND',
  )
  const listed = await store.versionList()
  assert.equal(listed.versions.some(version => version.id === 'V0001'), false)
  assert.equal(listed.iteration.grant.versions_started, 1)
  assert.equal(listed.iteration.grant.remaining, 1)
  const gate = await store.ticketDetail({ task_id: gateTaskId })
  assert.equal(gate.ticket.status, 'cancelled')
  assert.equal(gate.ticket.version_id, null)
  assert.equal(gate.ticket.version_gate, true)
  const events = await store.ledger.readEvents()
  const cleanedEvent = events.find(event => event.event === 'version_cleaned' && event.versionId === 'V0001')
  assert.ok(cleanedEvent)
  assert.equal(cleanedEvent.snapshot.id, 'V0001')
  assert.equal(cleanedEvent.snapshot.status, 'cancelled')
  assert.equal(cleanedEvent.reason, 'old cancelled attempt')
  assert.deepEqual(cleanedEvent.snapshot.ticket_ids, ['T0001'])
  assert.ok(events.some(event => event.event === 'version_cancelled' && event.versionId === 'V0001'))
  const next = await createSimpleVersion(store, { title: 'Next version' })
  assert.equal(next.version_id, 'V0002')
})

test('version cleanup refuses non-cancelled versions and live task references', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const created = await createSimpleVersion(store)
  await assert.rejects(
    () => store.versionCleanup({ version_id: 'V0001', expected_revision: created.revision, confirm: true }),
    (error) => error instanceof TeamError && error.code === 'VERSION_NOT_CANCELLED',
  )
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  const active = await store.versionGet({ version_id: 'V0001' })
  await store.versionCancel({ version_id: 'V0001', expected_revision: active.version.revision })
  const cancelled = await store.versionGet({ version_id: 'V0001' })
  await store._lock(async () => {
    const { config, state } = await store._initUnsafe()
    const task = state.tasks.find(item => item.id === 'T0001')
    task.version_id = 'V0001'
    await store._saveState(config, state)
  })
  await assert.rejects(
    () => store.versionCleanup({ version_id: 'V0001', expected_revision: cancelled.version.revision, confirm: true }),
    (error) => error instanceof TeamError && error.code === 'VERSION_IN_USE',
  )
  const still = await store.versionGet({ version_id: 'V0001' })
  assert.equal(still.version.status, 'cancelled')
})

test('active version gate roles are protected from deletion or disabling', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const created = await createSimpleVersion(store)
  await assert.rejects(
    () => store.configureRole({ action: 'set', role: 'developer', assignable: false }),
    (error) => error instanceof TeamError && error.code === 'ROLE_IN_USE',
  )
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  await assert.rejects(
    () => store.configureRole({ action: 'set', role: 'auditor', assignable: false }),
    (error) => error instanceof TeamError && error.code === 'ROLE_IN_USE',
  )
  await assert.rejects(
    () => store.configureRole({ role: 'auditor', action: 'delete' }),
    (error) => error instanceof TeamError && error.code === 'ROLE_IN_USE',
  )
})

test('a structural activation failure auto-pauses autonomy for repair instead of retrying every tick', async (t) => {
  const { root, store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const created = await createSimpleVersion(store)
  const configFile = path.join(root, '.super-team', 'config.json')
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'))
  delete config.roles.auditor
  for (const type of config.ticket_types ?? []) {
    type.steps = type.steps.filter(roleId => roleId !== 'auditor')
    if (type.steps.length === 0) type.steps = ['developer']
  }
  await fs.writeFile(configFile, JSON.stringify(config, null, 2))
  await assert.rejects(
    () => store.versionActivate({ version_id: 'V0001', expected_revision: created.revision }),
    (error) => error instanceof TeamError,
  )
  const status = await store.status()
  assert.equal(status.iteration.state, 'paused')
  assert.equal(status.iteration.pause_reason, 'repair_required')
  assert.equal(status.iteration.notify.version_id, 'V0001')
  const paused = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(paused.iteration.state, 'paused')
})

test('pausing autonomy also hides version work from autonomous employee wake scans', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0004', sessionId: 'seat-developer' })
  await store.configureEmployee({ action: 'set', employee_uid: 'E0004', wake_enabled: true })
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const created = await createSimpleVersion(store)
  await store.versionActivate({ version_id: 'V0001', expected_revision: created.revision })
  let scan = await store.employeeWakeScan()
  let developer = scan.employees.find(employee => employee.employee_uid === 'E0004')
  assert.equal(developer.actionable, true)
  await store.autonomyPause({})
  scan = await store.employeeWakeScan()
  developer = scan.employees.find(employee => employee.employee_uid === 'E0004')
  assert.equal(developer.actionable, false)
  await store.autonomyResume({})
  scan = await store.employeeWakeScan()
  developer = scan.employees.find(employee => employee.employee_uid === 'E0004')
  assert.equal(developer.actionable, true)
})

test('goal mode proposes a next version only when no active/planned version exists', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'goal_autonomous', preset: 'on_ready', max_versions: 2 })
  const proposalTicket = await store.taskCreate({
    title: 'Proposal ticket',
    objective: 'Do one thing.',
    acceptance: 'It works.',
    steps: ['developer'],
  })
  const first = await store.versionCreate({
    origin: 'pm',
    title: 'Proposed version',
    objective: 'Continue toward the goal.',
    release_criteria: 'Proposed work is verified.',
    ticket_ids: [proposalTicket.task_id],
  })
  assert.equal(first.version.origin, 'pm')
  await assert.rejects(
    () => store.versionCreate({
      origin: 'pm',
      title: 'Second proposal',
      objective: 'Should be rejected while first is planned.',
      release_criteria: 'n/a',
      ticket_ids: [proposalTicket.task_id],
    }),
    (error) => error instanceof TeamError && error.code === 'VERSION_QUEUE_NOT_EMPTY',
  )
  const other = await store.autonomyDisable({})
  assert.equal(other.state, 'off')
  await assert.rejects(
    () => store.versionCreate({
      origin: 'pm',
      title: 'No grant',
      objective: 'n/a',
      release_criteria: 'n/a',
      ticket_ids: [proposalTicket.task_id],
    }),
    (error) => error instanceof TeamError && error.code === 'VERSION_QUEUE_NOT_EMPTY',
  )
})

test('PM tools register autonomy and version controls, and enable refreshes the tick prompt', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-iteration-tools-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const tools = new Map()
  const scheduleTasks = new Map()
  let scheduleSeq = 0
  const schedule = {
    async create(request) {
      const id = `s-${++scheduleSeq}`
      const entry = {
        id,
        kind: request.timing.kind,
        title: request.title,
        prompt: request.prompt,
        everySeconds: request.timing.every_seconds,
        scheduledAt: '2026-12-31T00:00:00.000Z',
        target: request.target,
        status: 'active',
        updatedAt: '2026-12-31T00:00:00.000Z',
      }
      scheduleTasks.set(id, entry)
      return { ...entry }
    },
    async view({ id }) {
      return scheduleTasks.has(id) ? { ...scheduleTasks.get(id) } : { id, code: 'schedule_not_found' }
    },
    async list() {
      const items = [...scheduleTasks.values()].map(item => ({ ...item }))
      return { items, shown: items.length, total: items.length, limit: 500, offset: 0 }
    },
    async edit(request) {
      const task = scheduleTasks.get(request.id)
      if (!task) return { id: request.id, code: 'schedule_not_found' }
      if (request.action === 'update') {
        if (request.patch.prompt !== undefined) task.prompt = request.patch.prompt
        if (request.patch.timing !== undefined) task.everySeconds = request.patch.timing.every_seconds
        if (request.patch.active !== undefined) task.status = request.patch.active ? 'active' : 'paused'
        return { ...task }
      }
      if (request.action === 'delete') {
        scheduleTasks.delete(request.id)
        return { id: request.id, deleted: true }
      }
      return { id: request.id }
    },
  }
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
    inject: (services, callback) => {
      if (services.includes('schedule')) callback({ tools: ctx.tools, effect: ctx.effect, schedule })
    },
  }
  applyPreset(ctx, { templateFile: path.join(root, 'templates.json') })
  const wakeTriggers = []
  const disposeWakeTrigger = registerEmployeeWakeTrigger((options) => { wakeTriggers.push(options) })
  t.after(() => disposeWakeTrigger())
  assert.ok(tools.get('superteam_autonomy'))
  assert.ok(tools.get('superteam_version'))
  assert.ok(tools.get('superteam_tick'))
  const exec = { agent: { session: { id: 'pm-session' } } }
  const enable = await tools.get('superteam_autonomy').execute({
    action: 'enable',
    mode: 'queue_only',
    preset: 'on_ready',
    every_minutes: 15,
  }, exec)
  assert.equal(enable.enabled, true)
  assert.equal(enable.tick_every_minutes, 15)
  assert.equal(scheduleTasks.size, 1)
  const tick = [...scheduleTasks.values()][0]
  assert.equal(tick.everySeconds, 900)
  assert.match(tick.prompt, /Autonomous iteration branch/)
  const taskTool = tools.get('superteam_task_create')
  const toolTicket = await taskTool.execute({
    title: 'Tool ticket',
    objective: 'Verify tool plumbing.',
    acceptance: 'Done.',
  }, exec)
  assert.equal(toolTicket.type, 'task')
  const versionTool = tools.get('superteam_version')
  const created = await versionTool.execute({
    action: 'create',
    title: 'Tool-created version',
    objective: 'Verify tool plumbing.',
    release_criteria: 'Tickets are delivered.',
    ticket_ids: [toolTicket.task_id],
  }, exec)
  assert.equal(created.version_id, 'V0001')
  const activated = await versionTool.execute({
    action: 'activate',
    version_id: 'V0001',
    expected_revision: created.revision,
  }, exec)
  assert.equal(activated.activated, true)
  assert.deepEqual(activated.ticket_ids, [toolTicket.task_id])
  assert.ok(wakeTriggers.length > 0, 'PM work-producing tools should request an immediate wake scan')
  scheduleTasks.clear()
  const lostTick = await tools.get('superteam_autonomy').execute({ action: 'status' }, exec)
  assert.equal(lostTick.state, 'paused')
  assert.equal(lostTick.iteration.pause_reason, 'tick_missing')
})

test('the standalone tick cannot be paused or disabled while autonomy is active', async (t) => {
  const { store } = await makeStore(t)
  await store.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const schedule = {
    async create() { throw new Error('should not be called') },
    async list() { return { items: [] } },
  }
  await assert.rejects(
    () => manageTick({ schedule, store, sessionId: 'pm-session', args: { action: 'pause' } }),
    /AUTONOMY_TICK_REQUIRED/,
  )
  await assert.rejects(
    () => manageTick({ schedule, store, sessionId: 'pm-session', args: { action: 'disable' } }),
    /AUTONOMY_TICK_REQUIRED/,
  )
})

test('unversioned tickets stay in the backlog and cannot be claimed until a version is active', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    title: 'Backlog idea',
    objective: 'Keep it unplanned for now.',
    acceptance: 'It can be planned and delivered later.',
    steps: ['developer'],
  })
  const ticketId = created.task_id
  let status = await store.status()
  assert.equal(status.iteration.backlog.tickets_total, 1)
  assert.deepEqual(status.iteration.backlog.ticket_ids, [ticketId])
  assert.equal(status.ready.find(item => item.task_id === ticketId)?.can_claim, false)
  assert.equal(status.ready.filter(item => item.can_claim).length, 0)
  await assert.rejects(
    () => store.claim({ task_id: ticketId }),
    (error) => error instanceof TeamError && error.code === 'TICKET_NOT_VERSIONED',
  )
  assert.equal(
    (await store.employeeWorkStatus({ employee_uid: 'E0004' })).actionable,
    false,
    'an unversioned ticket must not wake or be offered to an employee',
  )

  const version = await store.versionCreate({
    title: 'Plan the backlog ticket',
    objective: 'Deliver it.',
    release_criteria: 'Ticket delivered.',
    ticket_ids: [ticketId],
  })
  await assert.rejects(
    () => store.claim({ task_id: ticketId }),
    (error) => error instanceof TeamError && error.code === 'VERSION_NOT_ACTIVE',
  )
  await store.versionActivate({ version_id: version.version_id, expected_revision: version.revision })
  status = await store.status()
  assert.equal(status.iteration.backlog.tickets_total, 0)
  const claim = await store.claim({ task_id: ticketId })
  assert.equal(claim.kind, 'work')
  assert.equal(claim.task_id, ticketId)
})
