import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from './versioned-store.mjs'
import { apply as applyPreset } from '../preset.js'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-ticket-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function taskInput(overrides = {}) {
  return {
    title: 'Ticket title',
    objective: 'Ticket objective.',
    acceptance: 'Ticket acceptance.',
    steps: ['developer'],
    ...overrides,
  }
}

test('task metadata keeps type, severity, labels, parent and relations through create/update', async (t) => {
  const { store } = await makeStore(t)
  const parent = await store.taskCreate(taskInput({ title: 'Epic parent', type: 'epic' }))
  const created = await store.taskCreate(taskInput({
    title: 'Crash on save',
    type: 'bug',
    severity: 'critical',
    labels: ['crash', ' ui ', 'crash'],
    parent_id: parent.task_id,
    relations: [
      { type: 'relates_to', task_id: parent.task_id },
      { type: 'duplicates', task_id: parent.task_id },
    ],
  }))
  assert.equal(created.type, 'bug')
  assert.equal(created.severity, 'critical')
  assert.deepEqual(created.labels, ['crash', 'ui'])
  assert.equal(created.parent_id, parent.task_id)
  assert.equal(created.relations.length, 2)

  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  let ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.type, 'bug')
  assert.equal(ticket.severity, 'critical')
  assert.deepEqual(ticket.labels, ['crash', 'ui'])
  assert.equal(ticket.parent_id, parent.task_id)
  assert.deepEqual(ticket.relations, created.relations)

  const updated = await store.taskUpdate({
    task_id: created.task_id,
    expected_revision: ticket.revision,
    type: 'feature',
    severity: null,
    labels: ['auth'],
    parent_id: null,
    relations: [],
  })
  assert.deepEqual(updated.fields.sort(), ['labels', 'parent_id', 'relations', 'severity', 'type'])
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.type, 'feature')
  assert.equal(ticket.severity, null)
  assert.deepEqual(ticket.labels, ['auth'])
  assert.equal(ticket.parent_id, null)
  assert.deepEqual(ticket.relations, [])
})

test('ticket metadata rejects bad values, unknown targets and hierarchy cycles', async (t) => {
  const { store } = await makeStore(t)
  const first = await store.taskCreate(taskInput({ title: 'First' }))
  const second = await store.taskCreate(taskInput({ title: 'Second', parent_id: first.task_id }))
  await assert.rejects(
    () => store.taskCreate(taskInput({ type: 'incident' })),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate(taskInput({ severity: 'urgent' })),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate(taskInput({ labels: Array.from({ length: 21 }, (_, index) => `l${index}`) })),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate(taskInput({ parent_id: 'T9999' })),
    (error) => error instanceof TeamError && error.code === 'TICKET_PARENT_NOT_FOUND',
  )
  await assert.rejects(
    () => store.taskCreate(taskInput({ relations: [{ type: 'blocks', task_id: first.task_id }] })),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate(taskInput({ relations: [{ type: 'relates_to', task_id: 'T9999' }] })),
    (error) => error instanceof TeamError && error.code === 'TICKET_RELATION_INVALID',
  )
  await assert.rejects(
    () => store.taskUpdate({ task_id: first.task_id, expected_revision: first.revision, parent_id: second.task_id }),
    (error) => error instanceof TeamError && error.code === 'TICKET_HIERARCHY_CYCLE',
  )
  await assert.rejects(
    () => store.taskUpdate({ task_id: first.task_id, expected_revision: first.revision, parent_id: first.task_id }),
    (error) => error instanceof TeamError && error.code === 'TICKET_HIERARCHY_CYCLE',
  )
  await assert.rejects(
    () => store.taskUpdate({ task_id: first.task_id, expected_revision: first.revision, relations: [{ type: 'relates_to', task_id: first.task_id }] }),
    (error) => error instanceof TeamError && error.code === 'TICKET_RELATION_INVALID',
  )
})

test('ticket comments are append-only, and close/reopen preserve history and metadata', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate(taskInput({ title: 'Close me', type: 'bug', labels: ['backend'] }))
  const firstComment = await store.ticketComment({ task_id: created.task_id, content: 'Reproduced with sample data.' })
  assert.equal(firstComment.comment.id, 'C0001')
  assert.equal(firstComment.comments_count, 1)
  await store.ticketComment({ task_id: created.task_id, content: 'Root cause found.' })
  let comments = await store.ticketComments({ task_id: created.task_id })
  assert.equal(comments.total, 2)
  assert.deepEqual(comments.comments.map(comment => comment.content), ['Reproduced with sample data.', 'Root cause found.'])
  const page = await store.ticketComments({ task_id: created.task_id, limit: 1, offset: 1 })
  assert.equal(page.comments[0].id, 'C0002')
  assert.equal(page.has_more, false)

  await assert.rejects(
    () => store.ticketClose({ task_id: created.task_id, expected_revision: created.revision, resolution: 'completed' }),
    (error) => error instanceof TeamError && error.code === 'TICKET_RESOLUTION_INVALID',
  )
  await assert.rejects(
    () => store.ticketClose({ task_id: created.task_id, resolution: 'duplicate' }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  const closed = await store.ticketClose({
    task_id: created.task_id,
    expected_revision: created.revision,
    resolution: 'duplicate',
  })
  assert.equal(closed.status, 'cancelled')
  assert.equal(closed.resolution, 'duplicate')
  assert.equal(closed.closed_by, 'ticket')
  const fetched = await store.ticketGet({ task_id: created.task_id })
  assert.equal(fetched.ticket.status, 'cancelled')
  assert.equal(fetched.ticket.resolution, 'duplicate')
  assert.equal(fetched.ticket.closed_by, 'ticket')
  assert.equal(fetched.comments_count, 2)
  const closedList = await store.ticketList({ status: 'closed', type: 'bug', label: 'backend' })
  assert.equal(closedList.total, 1)
  assert.equal(closedList.items[0].task_id, created.task_id)
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  let ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.resolution, 'duplicate')
  assert.equal(ticket.closed_by, 'ticket')
  assert.equal(ticket.labels[0], 'backend')

  // Comments remain available after close and do not change the task revision.
  await store.ticketComment({ task_id: created.task_id, content: 'Duplicate noted in tracker.' })
  comments = await store.ticketComments({ task_id: created.task_id })
  assert.equal(comments.total, 3)
  await assert.rejects(
    () => store.ticketReopen({ task_id: created.task_id }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  const reopened = await store.ticketReopen({
    task_id: created.task_id,
    expected_revision: closed.revision,
  })
  assert.equal(reopened.status, 'pending')
  assert.equal(reopened.current_role, 'developer')
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.status, 'pending')
  assert.equal(ticket.resolution, null)
  assert.equal(ticket.closed_by, null)
  await assert.rejects(
    () => store.ticketReopen({ task_id: created.task_id, expected_revision: reopened.revision }),
    (error) => error instanceof TeamError && error.code === 'TASK_NOT_REOPENABLE',
  )
})

test('ticket close never unblocks dependencies until the blocker is actually delivered', async (t) => {
  const { store } = await makeStore(t)
  const blocker = await store.taskCreate(taskInput({ title: 'Prerequisite ticket' }))
  const dependent = await store.taskCreate(taskInput({
    title: 'Dependent ticket',
    depends_on: [blocker.task_id],
  }))
  await store.ticketClose({
    task_id: blocker.task_id,
    expected_revision: blocker.revision,
    resolution: 'wontfix',
  })
  await assert.rejects(
    () => store.claim({ task_id: dependent.task_id }),
    (error) => error instanceof TeamError && error.code === 'DEPENDENCIES_PENDING',
  )
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.tasks.find(task => task.id === dependent.task_id).dependencies_ready, false)
})

test('ticket detail exposes objective, links, dependencies and activity', async (t) => {
  const { store } = await makeStore(t)
  const parent = await store.taskCreate(taskInput({ title: 'Parent epic', type: 'epic' }))
  const blocker = await store.taskCreate(taskInput({ title: 'Blocker ticket' }))
  const created = await store.taskCreate(taskInput({
    title: 'Detailed ticket',
    type: 'bug',
    severity: 'major',
    labels: ['ui', 'crash'],
    parent_id: parent.task_id,
    depends_on: [blocker.task_id],
    relations: [{ type: 'relates_to', task_id: parent.task_id }],
  }))
  await store.ticketComment({ task_id: created.task_id, content: 'First note' })
  const detail = await store.ticketDetail({ task_id: created.task_id })
  assert.equal(detail.ticket.task_id, created.task_id)
  assert.equal(detail.ticket.type, 'bug')
  assert.equal(detail.ticket.severity, 'major')
  assert.deepEqual(detail.ticket.labels, ['ui', 'crash'])
  assert.equal(detail.ticket.objective, 'Ticket objective.')
  assert.equal(detail.ticket.acceptance, 'Ticket acceptance.')
  assert.deepEqual(detail.ticket.steps, ['developer'])
  assert.equal(detail.ticket.parent.task_id, parent.task_id)
  assert.equal(detail.ticket.parent.title, 'Parent epic')
  assert.deepEqual(detail.ticket.dependency_details, [
    { task_id: blocker.task_id, title: 'Blocker ticket', status: 'pending' },
  ])
  assert.equal(detail.ticket.relation_details[0].task_id, parent.task_id)
  assert.equal(detail.ticket.relation_details[0].title, 'Parent epic')
  assert.equal(detail.ticket.version, null)
  assert.equal(detail.comments_count, 1)
  assert.equal(detail.comments[0].content, 'First note')
  assert.ok(Array.isArray(detail.history))
  assert.equal(detail.history.length, 0)
  assert.equal(typeof detail.project, 'string')
  await store.ticketClose({
    task_id: created.task_id,
    expected_revision: detail.ticket.revision,
    resolution: 'wontfix',
  })
  const afterClose = await store.ticketDetail({ task_id: created.task_id })
  assert.equal(afterClose.ticket.status, 'cancelled')
  assert.equal(afterClose.ticket.closed_by, 'ticket')
  assert.equal(afterClose.ticket.resolution, 'wontfix')
  assert.equal(afterClose.history.at(-1).outcome, 'closed')
  assert.equal(afterClose.history.at(-1).role, 'pm')
  await assert.rejects(
    () => store.ticketDetail({ task_id: 'T9999' }),
    (error) => error instanceof TeamError && error.code === 'TASK_NOT_FOUND',
  )
})

test('closing and reopening a partially executed ticket resumes at its current step', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate(taskInput({ title: 'Partially done', steps: ['developer', 'tester'] }))
  const claim = await store.claim({ task_id: created.task_id })
  await store.complete({ task_id: created.task_id, token: claim.token, outcome: 'done', summary: 'dev done', evidence: 'done', memory_note: 'none' })
  const panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  const ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.status, 'pending')
  assert.equal(ticket.current_index, 1)
  const closed = await store.ticketClose({
    task_id: created.task_id,
    expected_revision: ticket.revision,
    resolution: 'duplicate',
  })
  const reopened = await store.ticketReopen({ task_id: created.task_id, expected_revision: closed.revision })
  assert.equal(reopened.status, 'pending')
  assert.equal(reopened.current_role, 'tester')
})

test('closing a needs_human ticket preserves its question and reopening restores the gate', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate(taskInput({ title: 'Waiting decision', type: 'bug', labels: ['decision'] }))
  await store.escalate({
    task_id: created.task_id,
    expected_revision: created.revision,
    question: 'Choose a save format.',
    options: ['JSON', 'Binary'],
  })
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  let ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.status, 'needs_human')
  assert.equal(ticket.gate_resume_status, 'pending')
  assert.deepEqual(ticket.gate_options, ['JSON', 'Binary'])
  assert.equal(ticket.reopen_status, 'pending')
  const waiting = await store.status()
  const needsHuman = waiting.needs_human.find(task => task.task_id === created.task_id)
  assert.equal(needsHuman.type, 'bug')
  assert.deepEqual(needsHuman.labels, ['decision'])
  assert.ok(Array.isArray(needsHuman.relations))
  assert.ok('closed_by' in needsHuman)
  const closed = await store.ticketClose({
    task_id: created.task_id,
    expected_revision: ticket.revision,
    resolution: 'cancelled',
  })
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.question, null)
  assert.equal(ticket.status, 'cancelled')
  assert.equal(ticket.reopen_status, 'needs_human')
  const reopened = await store.ticketReopen({
    task_id: created.task_id,
    expected_revision: closed.revision,
  })
  assert.equal(reopened.status, 'needs_human')
  assert.equal(reopened.gate_question, 'Choose a save format.')
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  ticket = panel.tasks.find(task => task.id === created.task_id)
  assert.equal(ticket.status, 'needs_human')
  assert.equal(ticket.question, 'Choose a save format.')
  assert.equal(ticket.gate_resume_status, 'pending')
  assert.deepEqual(ticket.gate_options, ['JSON', 'Binary'])
  assert.equal(ticket.reopen_status, 'pending')
})

test('active tickets cannot be closed; version-referenced tickets can close and reopen and cancel only detaches them', async (t) => {
  const { store } = await makeStore(t)
  const active = await store.taskCreate(taskInput({ title: 'Active work' }))
  const claim = await store.claim({ task_id: active.task_id })
  await assert.rejects(
    () => store.ticketClose({ task_id: active.task_id, expected_revision: claim.revision, resolution: 'cancelled' }),
    (error) => error instanceof TeamError && error.code === 'TASK_BUSY',
  )
  await store.complete({ task_id: active.task_id, token: claim.token, outcome: 'done', summary: 'done', evidence: 'done', memory_note: 'none' })

  const versionStore = new TeamStore(store.root)
  await versionStore.autonomyEnable({ mode: 'queue_only', preset: 'on_ready', max_versions: 2 })
  const versionTicket = await versionStore.taskCreate({ title: 'Version ticket', objective: 'Do it.', acceptance: 'Done.', type: 'bug' })
  const version = await versionStore.versionCreate({
    title: 'Version with ticket',
    objective: 'Test version ownership.',
    release_criteria: 'One ticket delivered.',
    ticket_ids: [versionTicket.task_id],
  })
  const activated = await versionStore.versionActivate({ version_id: version.version_id, expected_revision: version.revision })
  const versionTaskId = versionTicket.task_id
  let panel = await versionStore.panelSnapshot({ sessionId: 'pm-session' })
  const versionTask = panel.tasks.find(task => task.id === versionTaskId)
  assert.equal(versionTask.type, 'bug')
  assert.equal(versionTask.reporter_role, 'pm')
  assert.equal(versionTask.assignee_role, 'developer')
  assert.equal(versionTask.severity, null)
  assert.deepEqual(versionTask.labels, [])
  assert.equal(versionTask.parent_id, null)
  assert.deepEqual(versionTask.relations, [])
  assert.equal(versionTask.resolution, null)
  assert.equal(versionTask.closed_by, null)
  const closed = await versionStore.ticketClose({ task_id: versionTaskId, expected_revision: versionTask.revision, resolution: 'wontfix' })
  assert.equal(closed.closed, true)
  const reopened = await versionStore.ticketReopen({ task_id: versionTaskId, expected_revision: closed.revision })
  assert.equal(reopened.reopened, true)
  const view = await versionStore.versionGet({ version_id: version.version_id })
  await versionStore.versionCancel({ version_id: version.version_id, expected_revision: view.version.revision, reason: 'test cancel' })
  panel = await versionStore.panelSnapshot({ sessionId: 'pm-session' })
  const detached = panel.tasks.find(task => task.id === versionTaskId)
  assert.equal(detached.status, 'pending')
  assert.equal(detached.version_id, null)
  assert.equal(detached.closed_by, null)
})

test('PM task and ticket tools expose ticket metadata, comments and close/reopen', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-ticket-tools-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
    inject: () => {},
  }
  applyPreset(ctx, { templateFile: path.join(root, 'templates.json') })
  assert.ok(tools.get('superteam_ticket'))
  const exec = { agent: { session: { id: 'pm-session' } } }
  const created = await tools.get('superteam_task_create').execute(taskInput({
    title: 'Tool ticket',
    type: 'bug',
    severity: 'major',
    labels: ['tooling'],
  }), exec)
  assert.equal(created.type, 'bug')
  const commented = await tools.get('superteam_ticket').execute({
    action: 'comment',
    task_id: created.task_id,
    content: 'Tool-created comment.',
  }, exec)
  assert.equal(commented.comment.id, 'C0001')
  const comments = await tools.get('superteam_ticket').execute({ action: 'comments', task_id: created.task_id }, exec)
  assert.equal(comments.total, 1)
  const closed = await tools.get('superteam_ticket').execute({
    action: 'close',
    task_id: created.task_id,
    resolution: 'wontfix',
    expected_revision: created.revision,
  }, exec)
  assert.equal(closed.closed, true)
  assert.equal(closed.resolution, 'wontfix')
  const got = await tools.get('superteam_ticket').execute({ action: 'get', task_id: created.task_id }, exec)
  assert.equal(got.ticket.status, 'cancelled')
  assert.equal(got.ticket.resolution, 'wontfix')
  const listed = await tools.get('superteam_ticket').execute({ action: 'list', status: 'closed', type: 'bug' }, exec)
  assert.equal(listed.total, 1)
  const reopened = await tools.get('superteam_ticket').execute({
    action: 'reopen',
    task_id: created.task_id,
    expected_revision: closed.revision,
  }, exec)
  assert.equal(reopened.reopened, true)
})

test('PM ticket field tools define fields and task tools read/write custom values', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-ticket-field-tools-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
    inject: () => {},
  }
  applyPreset(ctx, { templateFile: path.join(root, 'templates.json') })
  const fieldTool = tools.get('superteam_ticket_fields')
  assert.ok(fieldTool)
  const createTool = tools.get('superteam_task_create')
  const updateTool = tools.get('superteam_task_update')
  assert.ok(createTool.parameters.properties.custom_fields)
  assert.ok(updateTool.parameters.properties.custom_fields)
  const exec = { agent: { session: { id: 'pm-session' } } }

  const saved = await fieldTool.execute({
    action: 'save',
    key: 'tier',
    label: '客户层级',
    type: 'select',
    options: ['A', 'B'],
    description: '续约等级',
  }, exec)
  assert.equal(saved.created, true)
  assert.deepEqual(saved.field.options, ['A', 'B'])
  const listed = await fieldTool.execute({ action: 'list' }, exec)
  assert.deepEqual(listed.fields.map(field => field.key), ['tier'])

  const created = await createTool.execute(taskInput({
    title: 'Tool custom fields',
    custom_fields: { tier: 'A' },
  }), exec)
  assert.deepEqual(created.custom_fields, { tier: 'A' })
  const updated = await updateTool.execute({
    task_id: created.task_id,
    expected_revision: created.revision,
    custom_fields: { tier: 'B' },
  }, exec)
  assert.deepEqual(updated.fields, ['custom_fields'])
  assert.deepEqual(updated.custom_fields, { tier: 'B' })
  const cleared = await updateTool.execute({
    task_id: created.task_id,
    expected_revision: updated.revision,
    custom_fields: { tier: null },
  }, exec)
  assert.deepEqual(cleared.custom_fields, {})
  const removed = await fieldTool.execute({ action: 'delete', key: 'tier' }, exec)
  assert.deepEqual(removed.fields, [])
  await assert.rejects(
    () => fieldTool.execute({ action: 'save', key: 'Bad', label: 'Bad', type: 'text' }, exec),
    /field key must start with a lowercase letter/,
  )
})
