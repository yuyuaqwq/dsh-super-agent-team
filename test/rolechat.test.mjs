import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TeamStore } from '../src/team-store.mjs'
import { apply as applyWorker } from '../worker.js'
import { readTaskLedgerText } from './storage-helpers.mjs'

function makeWorkerTool(root) {
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool) },
    effect: (effect) => effect(),
  }
  applyWorker(ctx)
  const tool = tools.get('superteam_role_chat')
  assert.ok(tool, 'the worker preset plugin should register the role-chat tool')
  return tool
}

test('role chat binding is persistent per role and protects the PM role and shared sessions', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-rolechat-binding-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })

  const bound = await store.bindRoleChat({ role: 'tester', sessionId: 'chat-1' })
  assert.equal(bound.created, true)
  assert.equal(bound.chat.role, 'tester')
  assert.equal(bound.chat.role_name, '测试 / 验收')
  assert.equal(bound.chat.session_id, 'chat-1')
  assert.match(bound.chat.title, /（测试 \/ 验收） · /)
  const chatFile = path.join(root, '.super-team', 'roles', 'tester', 'chat.json')
  const stored = JSON.parse(await fs.readFile(chatFile, 'utf8'))
  assert.equal(stored.schemaVersion, 1)
  assert.equal(stored.sessionId, 'chat-1')
  assert.deepEqual((await store.roleSessionIndex()).tester, ['chat-1'])
  assert.equal((await store.getRoleChat({ role: 'tester' })).chat.session_id, 'chat-1')
  assert.equal((await store.getRoleChatBySession({ sessionId: 'chat-1' })).role, 'tester')
  assert.equal(await store.getRoleChatBySession({ sessionId: 'not-bound' }), null)

  await assert.rejects(() => store.bindRoleChat({ role: 'tester', sessionId: 'chat-2' }), (error) => error.code === 'ROLE_CHAT_EXISTS')
  await assert.rejects(() => store.bindRoleChat({ role: 'developer', sessionId: 'chat-1' }), (error) => error.code === 'SESSION_ALREADY_BOUND')
  await assert.rejects(() => store.bindRoleChat({ role: 'pm', sessionId: 'chat-2' }), (error) => error.code === 'ROLE_CHAT_PM')
  await assert.rejects(() => store.getRoleChat({ role: 'missing' }), (error) => error.code === 'UNKNOWN_ROLE')
  await assert.rejects(() => store.appendRoleChatMemory({ role: 'tester', sessionId: 'wrong-session', content: 'lesson' }), (error) => error.code === 'NOT_ROLE_CHAT')
  await assert.rejects(() => store.replaceRoleChatMemory({ role: 'tester', sessionId: 'wrong-session', content: 'tidied' }), (error) => error.code === 'NOT_ROLE_CHAT')

  const replaced = await store.bindRoleChat({ role: 'tester', sessionId: 'chat-2', replace: true })
  assert.equal(replaced.created, false)
  assert.equal(replaced.replaced, true)
  assert.equal(replaced.chat.session_id, 'chat-2')
  const same = await store.bindRoleChat({ role: 'tester', sessionId: 'chat-2' })
  assert.equal(same.created, false)
  assert.equal(same.replaced, false)
  assert.equal((await store.getRoleChat({ role: 'tester' })).chat.session_id, 'chat-2')
  assert.deepEqual(new Set((await store.roleSessionIndex()).tester), new Set(['chat-1', 'chat-2']))
})

test('worker role-chat tool reads shared role records/memory, sees active work and writes only its own memory', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-rolechat-tool-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Fix online buttons',
    objective: 'Make online buttons work.',
    acceptance: 'Buttons work in the real online flow.',
    steps: ['tester'],
  })
  await store.bindRoleChat({ role: 'tester', sessionId: 'chat-tester' })
  const claim = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  const tool = makeWorkerTool(root)
  const exec = { agent: { session: { id: 'chat-tester' } } }

  const activeRead = await tool.execute({ action: 'read' }, exec)
  assert.equal(activeRead.chat.role, 'tester')
  assert.equal(activeRead.role.role, 'tester')
  assert.match(activeRead.role.charter, /独立验证验收标准/)
  assert.ok(activeRead.activity.current_tasks.some((task) => task.id === created.task_id))
  assert.ok(activeRead.activity.current_tasks.some((task) => task.id === created.task_id && task.active_worker?.name))
  assert.equal(JSON.stringify(activeRead).includes(claim.token), false, 'the direct chat must not expose claim tokens')

  await store.complete({
    sessionId: 'pm-session',
    task_id: created.task_id,
    token: claim.token,
    outcome: 'done',
    summary: '按钮在本地桩中通过。',
    evidence: '本地测试 7/7 通过。',
    risks: '尚未实测真实线上按钮。',
    memory_note: '首次测试漏掉了真实线上按钮验证。',
  })
  const stateBeforeRemember = await readTaskLedgerText(root)

  const readAfter = await tool.execute({ action: 'read' }, exec)
  assert.ok(readAfter.records.items.some((record) => record.task_id === created.task_id && /按钮/.test(record.summary) && /本地测试/.test(record.evidence)))
  assert.match(readAfter.memory.content, /首次测试漏掉了真实线上按钮验证/)

  const remembered = await tool.execute({
    action: 'remember',
    content: '用户线上体验发现明显 bug；以后测试必须走真实线上流程复验，不能只信本地桩。',
  }, exec)
  assert.equal(remembered.appended, true)
  assert.equal(remembered.role, 'tester')
  const memoryFile = path.join(root, '.super-team', 'roles', 'tester', 'memory.md')
  assert.match(await fs.readFile(memoryFile, 'utf8'), /必须走真实线上流程复验/)
  assert.equal(await readTaskLedgerText(root), stateBeforeRemember, 'remembering a lesson must not mutate task state')
  await assert.rejects(() => tool.execute({ action: 'remember' }, exec), /content is required/)

  const fullRead = await tool.execute({ action: 'read', full_memory: true }, exec)
  assert.equal(fullRead.memory.limit, 60000)
  assert.equal(fullRead.memory.has_more, false)
  const replacedMemory = await tool.execute({
    action: 'replace_memory',
    content: '## 整理后的记忆\n- 只保留关键约定：测试必须走真实线上流程。',
  }, exec)
  assert.equal(replacedMemory.replaced, true)
  assert.equal(replacedMemory.action, 'replace_memory')
  const rewrittenMemory = await fs.readFile(memoryFile, 'utf8')
  assert.match(rewrittenMemory, /整理后的记忆/)
  assert.match(rewrittenMemory, /测试必须走真实线上流程/)
  assert.doesNotMatch(rewrittenMemory, /首次测试漏掉了真实线上按钮验证/)
  assert.equal(await readTaskLedgerText(root), stateBeforeRemember, 'organizing memory must not mutate task state')
  await assert.rejects(() => tool.execute({ action: 'replace_memory', content: '   ' }, exec), /content is required/)

  const unboundExec = { agent: { session: { id: 'task-worker-session' } } }
  await assert.rejects(() => tool.execute({ action: 'read' }, unboundExec), /NOT_ROLE_CHAT/)
  await assert.rejects(() => tool.execute({ action: 'remember', content: 'x' }, unboundExec), /NOT_ROLE_CHAT/)
  await assert.rejects(() => tool.execute({ action: 'replace_memory', content: 'x' }, unboundExec), /NOT_ROLE_CHAT/)
})

test('direct role chat keeps the same two DSH presets and mounts the role-chat plugin only in the worker preset', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const patch = readFileSync(path.resolve(here, '..', 'cordis.patch.yml'), 'utf8')
  const presetIds = [...patch.matchAll(/\bid: (preset-[a-z0-9-]+)/g)].map((match) => match[1])
  assert.deepEqual(presetIds, ['preset-superteam', 'preset-superteam-worker'])
  const workerSection = patch.slice(patch.indexOf('id: preset-superteam-worker'))
  assert.match(workerSection, /id: superteam-role-chat\s+name: 'dsh-super-agent-team\/worker'/s)
  assert.match(workerSection, /岗位直聊模式/)
  assert.match(workerSection, /正在工作.*只能留言/s)
  assert.match(workerSection, /superteam_role_work/)
  const packageJson = JSON.parse(readFileSync(path.resolve(here, '..', 'package.json'), 'utf8'))
  assert.equal(packageJson.exports['./worker'], './worker.js')
  assert.ok(packageJson.files.includes('worker.js'))
})

test('cordis patch keeps embedded prompt text indented inside YAML block scalars', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const patch = readFileSync(path.resolve(here, '..', 'cordis.patch.yml'), 'utf8')
  const lines = patch.split(/\r?\n/)
  assert.equal(lines[4], '- insert:')
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.trim()) continue
    if (line.startsWith('#') || line === '- insert:') continue
    assert.match(line, /^\s/, `cordis.patch.yml line ${index + 1} escaped its YAML indentation: ${line.slice(0, 80)}`)
  }
  assert.match(patch, /^ {16}- 如果用户要求你以本岗位身份提交需求单或 Bug 单.*superteam_ticket_submit/m)
  assert.match(patch, /^ {16}- superteam_role_chat\(action="read"\) 的 activity\.assigned_tickets/m)
})
