import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError, TeamStore } from './versioned-store.mjs'
import { builtinTemplate } from '../src/team-templates.mjs'
import { apply as applyWorker } from '../worker.js'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-unified-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function makeWorkerTools(root) {
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
  }
  applyWorker(ctx)
  return tools
}

test('ticket type registry controls default workflows and protects in-use types', async (t) => {
  const { store } = await makeStore(t)
  const initial = await store.panelSnapshot({ sessionId: 'pm-session' })
  const feature = initial.ticket_types.find(type => type.key === 'feature')
  const bug = initial.ticket_types.find(type => type.key === 'bug')
  assert.deepEqual(feature.steps, ['planner', 'developer', 'tester', 'auditor'])
  assert.deepEqual(bug.steps, ['developer', 'tester', 'auditor'])
  assert.equal(feature.color, 'success')
  assert.equal(bug.color, 'error')
  assert.equal(initial.ticket_types.find(type => type.key === 'task').color, 'accent')
  assert.equal(initial.ticket_types.find(type => type.key === 'research').color, 'violet')
  assert.equal(initial.ticket_types.find(type => type.key === 'chore').color, 'idle')
  assert.equal(initial.ticket_types.find(type => type.key === 'epic').color, 'warn')

  const bugTicket = await store.taskCreate({
    title: 'Button does nothing',
    objective: 'Fix the broken button.',
    acceptance: 'Button works and has a regression test.',
    type: 'bug',
    reporter_role: 'tester',
  })
  assert.equal(bugTicket.type, 'bug')
  assert.equal(bugTicket.reporter_role, 'tester')
  assert.equal(bugTicket.assignee_role, 'developer')
  assert.deepEqual(bugTicket.steps, ['developer', 'tester', 'auditor'])

  const custom = await store.saveTicketType({
    key: 'incident',
    label: '事故',
    description: 'Production incident',
    color: 'warn',
    steps: ['developer', 'tester', 'auditor'],
  })
  assert.equal(custom.created, true)
  assert.equal(custom.type.key, 'incident')
  assert.equal(custom.type.color, 'warn')
  const incidentTicket = await store.taskCreate({
    title: 'Service outage',
    objective: 'Restore the service.',
    acceptance: 'Service is healthy.',
    type: 'incident',
  })
  assert.deepEqual(incidentTicket.steps, ['developer', 'tester', 'auditor'])

  await assert.rejects(
    () => store.deleteTicketType({ key: 'bug' }),
    (error) => error instanceof TeamError && error.code === 'TICKET_TYPE_IN_USE',
  )
  await assert.rejects(
    () => store.saveTicketType({ key: 'broken', label: '坏类型', steps: ['ghost'] }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.saveTicketType({ key: 'neon', label: '荧光', color: 'neon', steps: ['developer'] }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate({ title: 'Unknown', objective: 'x', acceptance: 'y', type: 'not-a-type' }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  const template = builtinTemplate('software-dev')
  assert.ok(template.ticket_types.some(type => type.key === 'feature'))
  const softwareBug = template.ticket_types.find(type => type.key === 'bug')
  assert.deepEqual(softwareBug.steps, ['developer', 'tester', 'reviewer'])
  assert.equal(softwareBug.color, 'error')
})

test('ticket assignee follows the workflow while reporter stays fixed and role inboxes expose my tickets', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    title: 'Broken checkout',
    objective: 'Checkout must complete.',
    acceptance: 'Order is created.',
    type: 'bug',
    reporter_role: 'tester',
  })
  const ticketId = created.task_id
  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.tasks[0].assignee_role, 'developer')
  assert.equal(panel.tasks[0].reporter_role, 'tester')
  const developerDetail = await store.employeeDetail({ employee_uid: 'E0004' })
  assert.ok(developerDetail.activity.assigned_tickets.some(ticket => ticket.id === ticketId))
  const testerDetail = await store.employeeDetail({ employee_uid: 'E0005' })
  assert.ok(testerDetail.activity.reported_tickets.some(ticket => ticket.id === ticketId))
  assert.equal((await store.ticketList({ assignee_role: 'developer' })).total, 1)
  assert.equal((await store.ticketList({ assignee_role: 'tester' })).total, 0)
  assert.equal((await store.ticketList({ reporter_role: 'tester' })).total, 1)

  const claim = await store.claim({ task_id: ticketId })
  await store.complete({
    task_id: ticketId,
    token: claim.token,
    outcome: 'done',
    summary: 'Fixed checkout.',
    evidence: 'Test passed.',
    memory_note: 'none',
  })
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.tasks[0].status, 'pending')
  assert.equal(panel.tasks[0].assignee_role, 'tester')
  assert.equal(panel.tasks[0].reporter_role, 'tester')
  const testerAfter = await store.employeeDetail({ employee_uid: 'E0005' })
  assert.ok(testerAfter.activity.assigned_tickets.some(ticket => ticket.id === ticketId))

  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'chat-tester' })
  const tools = makeWorkerTools(store.root)
  const read = await tools.get('superteam_employee_chat').execute({ action: 'read', include_messages: false }, {
    agent: { session: { id: 'chat-tester' } },
  })
  assert.ok(read.activity.assigned_tickets.some(ticket => ticket.id === ticketId))
})

test('worker role ticket submit forces reporter to the bound role and uses type workflow', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'chat-tester' })
  await store.bindEmployeeChat({ employee_uid: 'E0002', sessionId: 'chat-planner' })
  const tools = makeWorkerTools(store.root)
  const submit = tools.get('superteam_ticket_submit')
  assert.ok(submit)
  const bug = await submit.execute({
    type: 'bug',
    title: 'Broken invite link',
    objective: 'Invite link should open the project.',
    acceptance: 'Invite link resolves.',
    priority: 'high',
    reporter_role: 'pm',
  }, { agent: { session: { id: 'chat-tester' } } })
  assert.equal(bug.type, 'bug')
  assert.equal(bug.reporter_role, 'tester')
  assert.equal(bug.assignee_role, 'developer')
  assert.deepEqual(bug.steps, ['developer', 'tester', 'auditor'])
  assert.equal(bug.priority, 'high')

  const feature = await submit.execute({
    type: 'feature',
    title: 'Add keyboard shortcuts',
    objective: 'Faster navigation.',
    acceptance: 'Shortcuts documented and tested.',
  }, { agent: { session: { id: 'chat-planner' } } })
  assert.equal(feature.reporter_role, 'planner')
  assert.equal(feature.assignee_role, 'planner')
  assert.deepEqual(feature.steps, ['planner', 'developer', 'tester', 'auditor'])

  await assert.rejects(
    () => submit.execute({
      type: 'bug',
      title: 'Spoofed',
      objective: 'Not bound.',
      acceptance: 'Rejected.',
    }, { agent: { session: { id: 'chat-other' } } }),
    /not bound as a direct employee chat/i,
  )
})

test('tickets can attach multiple co-assignees without changing workflow ownership', async (t) => {
  const { store } = await makeStore(t)
  const created = await store.taskCreate({
    title: 'Cross-role checkout ticket',
    objective: 'Developer and tester both follow the checkout fix.',
    acceptance: 'The fix ships with regression coverage.',
    type: 'bug',
    reporter_role: 'tester',
    assignee_roles: ['tester', 'developer', 'auditor'],
  })
  assert.equal(created.assignee_role, 'developer')
  assert.deepEqual(created.assignee_roles, ['developer', 'tester', 'auditor'])
  assert.deepEqual(created.co_assignee_roles, ['tester', 'auditor'])

  let panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.deepEqual(panel.tasks[0].assignee_roles, ['developer', 'tester', 'auditor'])
  assert.equal((await store.ticketList({ assignee_role: 'developer' })).total, 1)
  assert.equal((await store.ticketList({ assignee_role: 'tester' })).total, 1)
  assert.equal((await store.ticketList({ assignee_role: 'auditor' })).total, 1)
  assert.equal((await store.ticketList({ assignee_role: 'planner' })).total, 0)
  const testerDetail = await store.employeeDetail({ employee_uid: 'E0005' })
  assert.ok(testerDetail.activity.assigned_tickets.some(ticket => ticket.id === created.task_id))
  assert.ok(!testerDetail.activity.reported_tickets.some(ticket => ticket.id === created.task_id))

  const updated = await store.taskUpdate({
    task_id: created.task_id,
    expected_revision: created.revision,
    assignee_roles: ['auditor', 'developer'],
  })
  assert.equal(updated.updated, true)
  assert.deepEqual(updated.assignee_roles, ['developer', 'auditor'])
  assert.deepEqual(updated.co_assignee_roles, ['auditor'])

  const claim = await store.claim({ task_id: created.task_id })
  await store.complete({
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: 'Implemented the checkout fix.',
    evidence: 'Focused regression tests passed.',
    memory_note: 'none',
  })
  panel = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.equal(panel.tasks[0].assignee_role, 'tester')
  assert.deepEqual(panel.tasks[0].assignee_roles, ['tester', 'auditor'])

  await assert.rejects(
    () => store.taskCreate({
      title: 'Bad co-assignee',
      objective: 'Reject unknown roles.',
      acceptance: 'Rejected.',
      assignee_roles: ['ghost'],
    }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
  await assert.rejects(
    () => store.taskCreate({
      title: 'PM as co-assignee',
      objective: 'Reject non-assignable roles.',
      acceptance: 'Rejected.',
      assignee_roles: ['pm'],
    }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
})

test('ticket type tool exposes project types and saves custom workflows for the primary PM', async (t) => {
  const { store } = await makeStore(t)
  const { apply: applyPreset } = await import('../preset.js')
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => store.root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
    inject: () => {},
  }
  applyPreset(ctx, { templateFile: path.join(store.root, 'templates.json') })
  const exec = { agent: { session: { id: 'pm-session' } } }
  const list = await tools.get('superteam_ticket_types').execute({ action: 'list' }, exec)
  assert.ok(list.ticket_types.some(type => type.key === 'bug'))
  const saved = await tools.get('superteam_ticket_types').execute({
    action: 'save',
    key: 'research-task',
    label: '专题研究',
    steps: ['planner', 'auditor'],
  }, exec)
  assert.equal(saved.created, true)
  assert.deepEqual(saved.type.steps, ['planner', 'auditor'])
})

test('ticket types and select field options store theme color tones', async (t) => {
  const { store } = await makeStore(t)
  const type = await store.saveTicketType({
    key: 'incident',
    label: '事故',
    color: 'error',
    steps: ['developer', 'tester'],
  })
  assert.equal(type.type.color, 'error')
  const defaultColored = await store.saveTicketType({
    key: 'ops',
    label: '运维',
    steps: ['developer'],
  })
  assert.equal(defaultColored.type.color, 'teal')
  const field = await store.saveTicketField({
    key: 'severity_tier',
    label: '影响层级',
    type: 'select',
    options: ['核心', '普通', '观察'],
    option_colors: { 核心: 'error', 普通: 'warn', 观察: 'idle' },
  })
  assert.deepEqual(field.field.option_colors, { 核心: 'error', 普通: 'warn', 观察: 'idle' })
  assert.deepEqual((await store.listTicketFields()).fields[0].option_colors, { 核心: 'error', 普通: 'warn', 观察: 'idle' })
  const ticket = await store.taskCreate({
    title: 'Colored field ticket',
    objective: 'Persist a colored select value.',
    acceptance: 'Detail exposes the option color.',
    custom_fields: { severity_tier: '核心' },
  })
  const detail = await store.ticketDetail({ task_id: ticket.task_id })
  assert.equal(detail.ticket_fields[0].option_colors['核心'], 'error')
  assert.equal(detail.ticket.custom_fields.severity_tier, '核心')
  await assert.rejects(
    () => store.saveTicketField({
      key: 'severity_tier',
      label: '影响层级',
      type: 'select',
      options: ['核心', '普通'],
      option_colors: { 核心: 'neon' },
    }),
    (error) => error instanceof TeamError && error.code === 'INVALID_ARGS',
  )
})

test('missing default ticket type colors are persisted on config load', async (t) => {
  const { root, store } = await makeStore(t)
  const configFile = path.join(root, '.super-team', 'config.json')
  const raw = JSON.parse(await fs.readFile(configFile, 'utf8'))
  for (const type of raw.ticket_types) delete type.color
  await fs.writeFile(configFile, `${JSON.stringify(raw, null, 2)}\n`, 'utf8')
  await store.status({ sessionId: 'pm-session' })
  const saved = JSON.parse(await fs.readFile(configFile, 'utf8'))
  const colors = Object.fromEntries(saved.ticket_types.map(type => [type.key, type.color]))
  assert.deepEqual(colors, {
    feature: 'success',
    bug: 'error',
    task: 'accent',
    research: 'violet',
    chore: 'idle',
    epic: 'warn',
  })
})
