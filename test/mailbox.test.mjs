import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { runEmployeeWakeScan } from '../index.js'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-mailbox-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function echoSource(label) {
  return [
    "import { readFileSync } from 'node:fs'",
    'const payload = JSON.parse(readFileSync(0, \'utf8\'))',
    `console.log(JSON.stringify({ summary: 'mail:${label}:' + payload.input.value }))`,
    '',
  ].join('\n')
}

const echoSchema = {
  type: 'object',
  properties: { value: { type: 'string' } },
  required: ['value'],
  additionalProperties: false,
}

async function publishEcho(store, toolId, label) {
  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: toolId,
    kind: 'script',
    name: 'Mail echo',
    description: 'Echo a value for mailbox tests.',
    risk: 'read',
    input_schema: echoSchema,
    source: echoSource(label),
  })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: toolId })
}

function idleAgent() {
  return {
    status: 'idle',
    followups: [],
    followup(message) {
      this.followups.push(message)
      this.status = 'running'
    },
  }
}

function wakeContext(root, sessionId, agent) {
  return {
    agents: { get: (id) => id === sessionId ? agent : undefined },
    get: (name) => name === 'workspaceRegistry'
      ? {
          list: () => [{ id: 'ws-a', title: 'Team A', defaultEnvironmentId: 'env-a' }],
          environments: { mainDirectory: () => root },
        }
      : undefined,
  }
}

test('tool lifecycle sends deduplicated mailbox notices and ack only remembers when asked', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  await publishEcho(store, 'mail_echo', 'v1')
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'mail_echo', employee_uids: ['E0005'] })

  let mail = await store.ledger.readEmployeeMail('E0005')
  assert.equal(mail.length, 1)
  const granted = mail[0]
  assert.equal(granted.source, 'system')
  assert.equal(granted.type, 'tool_granted')
  assert.equal(granted.resourceType, 'tool')
  assert.equal(granted.resourceId, 'mail_echo')
  assert.equal(granted.resourceVersion, '1')
  assert.equal(granted.wakePolicy, 'digest')
  assert.equal(granted.requiresAck, true)
  assert.equal(granted.readAt, null)
  assert.equal(granted.ackedAt, null)

  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'mail_echo', employee_uids: ['E0005'] })
  assert.equal((await store.ledger.readEmployeeMail('E0005')).length, 1, 'unchanged grants must not send another notice')

  await publishEcho(store, 'mail_echo', 'v2')
  mail = await store.ledger.readEmployeeMail('E0005')
  assert.equal(mail.length, 2)
  const updated = mail.find(item => item.type === 'tool_updated')
  assert.ok(updated)
  assert.equal(updated.resourceVersion, '2')
  assert.equal(updated.wakePolicy, 'digest')
  assert.equal(updated.requiresAck, false)
  assert.ok(updated.dedupeKey)

  const latest = await store.ledger.getToolVersion('mail_echo', 2)
  await store._notifyToolMailUnsafe(latest, ['E0005'], 'tool_updated')
  await store._notifyToolMailUnsafe(latest, ['E0005'], 'tool_updated')
  assert.equal((await store.ledger.readEmployeeMail('E0005')).length, 2, 'the update dedupe key must suppress repeats')

  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'mail_echo', employee_uids: [] })
  mail = await store.ledger.readEmployeeMail('E0005')
  assert.equal(mail.length, 3)
  const revoked = mail.find(item => item.type === 'tool_revoked')
  assert.ok(revoked)
  assert.equal(revoked.wakePolicy, 'digest')
  assert.equal(revoked.requiresAck, true)

  const listed = await store.mailbox({ sessionId: 'seat-e5', action: 'list' })
  assert.equal(listed.caller.caller_kind, 'direct-chat')
  assert.equal(listed.unread_count, 3)
  assert.equal(listed.requires_ack_count, 2)
  assert.equal(listed.mail.filter(item => item.type === 'tool_granted').length, 1)
  assert.equal(listed.mail.filter(item => item.type === 'tool_updated').length, 1)
  assert.equal(listed.mail.filter(item => item.type === 'tool_revoked').length, 1)
  const beforeOverview = await store.getMailboxView({ sessionId: 'pm-session' })
  assert.equal(beforeOverview.totals.total, 3)
  assert.equal(beforeOverview.totals.unread, 3)
  assert.equal(beforeOverview.totals.read, 0)
  assert.equal(beforeOverview.totals.pending_ack, 2)
  assert.equal(beforeOverview.totals.acked, 0)
  const beforeEmployee = beforeOverview.employees.find(employee => employee.employee_uid === 'E0005')
  assert.equal(beforeEmployee.total, 3)
  assert.equal(beforeEmployee.unread, 3)
  assert.equal(beforeEmployee.pending_ack, 2)
  assert.equal(beforeOverview.mail.find(message => message.id === granted.id).employee_uid, 'E0005')

  const opened = await store.mailbox({ sessionId: 'seat-e5', action: 'read', mail_id: granted.id })
  assert.ok(opened.mail.read_at)
  assert.equal(opened.mail.acked_at, null)
  const memoryBefore = (await store.ledger.readEmployeeMemory('E0005')).content
  const remembered = await store.mailbox({
    sessionId: 'seat-e5',
    action: 'ack',
    mail_id: granted.id,
    memory_note: 'mail_echo 适合处理回显验证。',
  })
  assert.equal(remembered.remembered, true)
  assert.ok(remembered.acked_at)
  const memoryAfter = (await store.ledger.readEmployeeMemory('E0005')).content
  assert.notEqual(memoryAfter, memoryBefore)
  assert.match(memoryAfter, /mail_echo 适合处理回显验证。/)

  const ignored = await store.mailbox({ sessionId: 'seat-e5', action: 'ack', mail_id: updated.id })
  assert.equal(ignored.remembered, false)
  assert.equal((await store.ledger.readEmployeeMemory('E0005')).content, memoryAfter)
  await store.mailbox({ sessionId: 'seat-e5', action: 'ack', mail_id: revoked.id })
  assert.equal((await store.ledger.readEmployeeMemory('E0005')).content, memoryAfter)
  const afterOverview = await store.getMailboxView({ sessionId: 'pm-session' })
  assert.equal(afterOverview.totals.unread, 0)
  assert.equal(afterOverview.totals.read, 3)
  assert.equal(afterOverview.totals.pending_ack, 0)
  assert.equal(afterOverview.totals.acked, 3)
})

test('Host wake scan gates work on acked mail and digest updates become work-packet context', async (t) => {
  const { root, store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  const agent = idleAgent()
  const ctx = wakeContext(root, 'seat-e5', agent)
  const wakeState = new Map()

  await publishEcho(store, 'mail_echo', 'v1')
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'mail_echo', employee_uids: ['E0005'] })
  const noWork = await runEmployeeWakeScan(ctx, wakeState, 1000)
  assert.equal(noWork.woke.length, 0, 'digest mail alone must not spend a model wake')

  const gatedTask = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Mail-gated task',
    objective: 'Run after the employee clears mail.',
    acceptance: 'Work is claimed after ack.',
    steps: ['tester'],
  })
  const gatedVersion = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Mail-gated version',
    objective: 'Run the mail-gated task.',
    release_criteria: 'Ticket delivered.',
    ticket_ids: [gatedTask.task_id],
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: gatedVersion.version_id,
    expected_revision: gatedVersion.revision,
  })
  const first = await runEmployeeWakeScan(ctx, wakeState, 2000)
  assert.equal(first.woke.length, 1)
  assert.equal(first.woke[0].employee_uid, 'E0005')
  assert.equal(first.woke[0].reason, 'mail')
  const wakeText = agent.followups[0].content[0].text
  assert.match(wakeText, /superteam_mailbox\(action="list"\)/)
  assert.match(wakeText, /新工具已授权/)
  assert.match(wakeText, /需要 ack/)

  const mail = await store.ledger.readEmployeeMail('E0005')
  const granted = mail.find(item => item.type === 'tool_granted')
  const blocked = (error) => error.code === 'MAILBOX_PENDING'
  await assert.rejects(
    () => store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-e5' }),
    blocked,
  )
  await store.mailbox({ sessionId: 'seat-e5', action: 'read', mail_id: granted.id })
  await assert.rejects(
    () => store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-e5' }),
    blocked,
    'reading without ack must keep the gate closed',
  )
  await store.mailbox({ sessionId: 'seat-e5', action: 'ack', mail_id: granted.id })

  await publishEcho(store, 'mail_echo', 'v2')
  const claimed = await store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  assert.equal(claimed.role, 'tester')
  assert.match(claimed.instruction, /## Mailbox and shared tools/)
  assert.match(claimed.instruction, /\[tool_updated\] 工具已更新：Mail echo v2/)
  assert.doesNotMatch(claimed.instruction, /## Available shared tools/)
})

test('immediate user mail wakes an idle employee without work and ack opens the claim path', async (t) => {
  const { root, store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0005', sessionId: 'seat-e5' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0005',
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  const agent = idleAgent()
  const ctx = wakeContext(root, 'seat-e5', agent)
  const wakeState = new Map()

  const left = await store.addEmployeeChatMessage({ employee_uid: 'E0005', content: '请上线后先看这封直聊。' })
  assert.equal(left.mail.type, 'user_message')
  assert.equal(left.mail.wake_policy, 'immediate')
  assert.equal(left.mail.requires_ack, true)
  assert.equal((await store.getEmployeeChat({ employee_uid: 'E0005' })).pending_message_count, 1)
  const mail = (await store.ledger.readEmployeeMail('E0005'))[0]
  assert.equal(mail.source, 'user')

  const wake = await runEmployeeWakeScan(ctx, wakeState, 1000)
  assert.equal(wake.woke.length, 1, 'immediate mail must wake even when no work is ready')
  assert.equal(wake.woke[0].reason, 'mail')
  const wakeText = agent.followups[0].content[0].text
  assert.match(wakeText, /请上线后先看这封直聊。/)
  assert.match(wakeText, /user_message/)

  const memoryBefore = (await store.ledger.readEmployeeMemory('E0005')).content
  const acked = await store.mailbox({ sessionId: 'seat-e5', action: 'ack', mail_id: mail.id })
  assert.equal(acked.remembered, false)
  assert.equal((await store.ledger.readEmployeeMemory('E0005')).content, memoryBefore)
  assert.equal((await store.getEmployeeChat({ employee_uid: 'E0005' })).pending_message_count, 0)
  await assert.rejects(
    () => store.employeeClaim({ employee_uid: 'E0005', sessionId: 'seat-e5' }),
    error => error.code === 'NO_EMPLOYEE_WORK',
    'an acked mail must no longer block the claim path',
  )
})
