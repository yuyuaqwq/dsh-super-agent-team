import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-onboarding-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { store }
}

test('new employees receive one onboarding mail and must ack it before autonomous work', async (t) => {
  const { store } = await makeStore(t)
  const initial = await store.ledger.readAllEmployees()
  assert.equal(initial.length, 6)
  for (const employee of initial) {
    assert.equal((await store.ledger.readEmployeeMail(employee.uid)).length, 0, 'initial team bootstrap must not send onboarding mail')
  }

  const created = await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    name: '入职新同事',
    roles: ['tester'],
    charter: '独立验收。',
  })
  const employeeUid = created.employee.uid
  assert.equal(employeeUid, 'E0007')
  let mail = await store.ledger.readEmployeeMail(employeeUid)
  assert.equal(mail.length, 1)
  const onboarding = mail[0]
  assert.equal(onboarding.type, 'employee_joined')
  assert.equal(onboarding.source, 'system')
  assert.equal(onboarding.resourceType, 'employee')
  assert.equal(onboarding.resourceId, employeeUid)
  assert.equal(onboarding.wakePolicy, 'digest')
  assert.equal(onboarding.requiresAck, true)
  assert.equal(onboarding.dedupeKey, `employee_joined:${employeeUid}`)
  assert.equal(onboarding.payload.primary_pm_uid, 'E0001')
  assert.match(onboarding.summary, /入职新同事/)
  assert.match(onboarding.summary, /superteam_employee_chat\(action="read"\)/)
  assert.match(onboarding.summary, /superteam_tools\(action="list"\)/)
  assert.match(onboarding.summary, /superteam_documents\(action="list", scope="shared"\)/)
  assert.match(onboarding.summary, /记忆文件或记忆目录/)

  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: employeeUid,
    name: '入职新同事改名',
  })
  assert.equal((await store.ledger.readEmployeeMail(employeeUid)).length, 1, 'updating an employee must not resend onboarding')

  await store.configureRole({ sessionId: 'pm-session', action: 'set', role: 'writer', name: '文案' })
  const writer = (await store.ledger.readAllEmployees()).find(employee => employee.roles.includes('writer'))
  assert.ok(writer)
  const writerMail = await store.ledger.readEmployeeMail(writer.uid)
  assert.equal(writerMail.length, 1, 'a newly added role default employee is a new employee')
  assert.equal(writerMail[0].type, 'employee_joined')

  await store.bindEmployeeChat({ employee_uid: employeeUid, sessionId: 'seat-new' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: employeeUid,
    wake_enabled: true,
  })
  const gateTask = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Onboarding gate',
    objective: 'Verify the onboarding mail blocks the first claim.',
    acceptance: 'The employee claims after acking onboarding.',
    steps: ['tester'],
    step_assignees: [employeeUid],
  })
  const gateVersion = await store.versionCreate({
    sessionId: 'pm-session',
    title: 'Onboarding gate version',
    objective: 'Run the onboarding gate ticket.',
    release_criteria: 'Ticket delivered.',
    ticket_ids: [gateTask.task_id],
  })
  await store.versionActivate({
    sessionId: 'pm-session',
    version_id: gateVersion.version_id,
    expected_revision: gateVersion.revision,
  })
  await assert.rejects(
    () => store.employeeClaim({ employee_uid: employeeUid, sessionId: 'seat-new' }),
    error => error.code === 'MAILBOX_PENDING',
  )
  await store.mailbox({ sessionId: 'seat-new', action: 'ack', mail_id: onboarding.id })
  const claim = await store.employeeClaim({ employee_uid: employeeUid, sessionId: 'seat-new' })
  assert.ok(claim.token)
  assert.match(claim.instruction, /Long-term memory is one ledger record per employee, not a file/)
  assert.match(claim.instruction, /Never create or edit memory files or directories/)
})
