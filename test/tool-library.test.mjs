import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from './versioned-store.mjs'
import { validateToolInput, normalizeToolMetadata, parseToolOutput } from '../src/tool-library.mjs'
import { EXAMPLE_TOOLS } from '../src/example-tools.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-tools-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function echoSource(label = 'echo') {
  return [
    "import { readFileSync } from 'node:fs'",
    "const payload = JSON.parse(readFileSync(0, 'utf8'))",
    `console.log(JSON.stringify({ summary: '${label} ' + payload.input.name, data: { count: payload.input.count * 2, root: payload.context.project_root, uid: payload.context.employee_uid, tool: payload.context.tool_id }, artifacts: ['artifacts/sample.txt'] }))`,
    '',
  ].join('\n')
}

const echoSchema = {
  type: 'object',
  properties: { name: { type: 'string' }, count: { type: 'number' } },
  required: ['name', 'count'],
  additionalProperties: false,
}

async function publishEcho(store, { toolId = 'demo_echo', source = echoSource() } = {}) {
  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: toolId,
    name: 'Demo echo',
    description: 'Echo input and double count.',
    risk: 'read',
    input_schema: echoSchema,
    source,
  })
  return store.publishToolDraft({ sessionId: 'pm-session', tool_id: toolId })
}

async function bindChat(store, uid, sessionId) {
  await store.ledger.saveEmployeeChat({ uid, sessionId, title: `chat ${uid}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
}

test('a tool draft is not callable until the user publishes it and grants the employee', async (t) => {
  const { root, store } = await makeStore(t)
  const proposed = await store.teamTools({
    sessionId: 'pm-session',
    action: 'propose',
    tool_id: 'demo_echo',
    name: 'Demo echo',
    description: 'Echo input and double count.',
    risk: 'read',
    input_schema: echoSchema,
    source: echoSource(),
  })
  assert.equal(proposed.version, 1)
  assert.equal(proposed.status, 'draft')
  assert.equal((await store.listTeamTools({ sessionId: 'pm-session' })).tools.length, 0)
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 1 } }),
    error => error.code === 'TOOL_NOT_PUBLISHED',
  )
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'demo_echo' })
  assert.equal((await store.teamTools({ sessionId: 'pm-session', action: 'list' })).tools.length, 0)
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 1 } }),
    error => error.code === 'TOOL_NOT_GRANTED',
  )
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'demo_echo', employee_uids: ['E0001'] })
  const viewFromOtherSession = await store.getToolLibraryView({ sessionId: 'other-session' })
  assert.equal(viewFromOtherSession.tools.length, 1)
  assert.equal(viewFromOtherSession.tools[0].source.includes('readFileSync'), true)
  const listed = await store.teamTools({ sessionId: 'pm-session', action: 'list' })
  assert.deepEqual(listed.tools.map(tool => tool.tool_id), ['demo_echo'])
  const described = await store.teamTools({ sessionId: 'pm-session', action: 'describe', tool_id: 'demo_echo' })
  assert.deepEqual(described.input_schema.properties.count, { type: 'number' })
  assert.match(described.contract.stdout, /summary/)
  const called = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'fish', count: 21 } })
  assert.equal(called.status, 'succeeded')
  assert.equal(called.summary, 'echo fish')
  assert.equal(called.data.count, 42)
  assert.equal(called.data.root, root)
  assert.equal(called.data.uid, 'E0001')
  assert.equal(called.data.tool, 'demo_echo')
  assert.deepEqual(called.artifacts, ['artifacts/sample.txt'])
  assert.ok(Number.isInteger(called.run_id))
  assert.equal(called.data_truncated, false)

  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 'nope' } }),
    error => error.code === 'TOOL_INPUT_INVALID',
  )
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 1, extra: true } }),
    error => error.code === 'TOOL_INPUT_INVALID',
  )
  const library = await store.listToolLibrary({ sessionId: 'pm-session' })
  assert.equal(library.tools.length, 1)
  assert.deepEqual(library.tools[0].granted_employee_uids, ['E0001'])
  assert.ok(library.runs.some(run => run.status === 'succeeded' && run.summary === 'echo fish'))
  assert.ok(library.runs.some(run => run.status === 'denied' && /TOOL_INPUT_INVALID/.test(run.error)))
  assert.equal(JSON.stringify(library.runs).includes('"name":"fish"'), false)

  await store.setToolEnabled({ sessionId: 'pm-session', tool_id: 'demo_echo', enabled: false })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 1 } }),
    error => error.code === 'TOOL_DISABLED',
  )
  assert.equal((await store.listToolLibrary({ sessionId: 'pm-session' })).tools[0].status, 'disabled')
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'demo_echo', employee_uids: [] })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 1 } }),
    error => error.code === 'TOOL_DISABLED',
  )
  await store.setToolEnabled({ sessionId: 'pm-session', tool_id: 'demo_echo', enabled: true })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'demo_echo', input: { name: 'x', count: 1 } }),
    error => error.code === 'TOOL_NOT_GRANTED',
  )
})

test('task workers use the claim token for identity; direct chats use the employee chat binding', async (t) => {
  const { store } = await makeStore(t)
  await publishEcho(store)
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'demo_echo', employee_uids: ['E0001', 'E0004', 'E0005'] })
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Tool identity task',
    objective: 'Use the shared tool as the assigned developer.',
    acceptance: 'The run is attributed to E0004.',
    steps: ['developer'],
  })
  const claimed = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(claimed.employee_uid, 'E0004')
  assert.ok(claimed.token)
  assert.match(claimed.instruction, /## Mailbox and shared tools/)
  assert.match(claimed.instruction, /\[tool_granted\] 新工具已授权：Demo echo/)
  assert.match(claimed.instruction, /kind=script/)
  assert.match(claimed.instruction, /mail_id=/)
  assert.match(claimed.instruction, /superteam_tools\(action="list", claim_token="<Task token>"\)/)
  assert.match(claimed.instruction, /claim_token equal to the Task token/)
  assert.match(claimed.instruction, /superteam_mailbox\(action="list", claim_token="<Task token>"\)/)
  assert.ok(claimed.instruction.includes(`- Task token (pass as claim_token to superteam_mailbox / superteam_tools / superteam_documents): ${claimed.token}`))
  assert.ok(claimed.instruction.trim().endsWith(`Task token: ${claimed.token}`))
  await assert.rejects(
    () => store.teamTools({ sessionId: 'worker-session', action: 'call', tool_id: 'demo_echo', input: { name: 'worker', count: 2 } }),
    error => error.code === 'TOOL_CALLER_UNKNOWN' && /pass claim_token equal to the Task token/.test(error.message),
  )
  await assert.rejects(
    () => store.teamTools({ sessionId: 'worker-session', claim_token: 'not-a-token', action: 'call', tool_id: 'demo_echo', input: { name: 'worker', count: 2 } }),
    error => error.code === 'TOOL_CALLER_UNKNOWN',
  )
  const viaWorker = await store.teamTools({
    sessionId: 'worker-session',
    claim_token: claimed.token,
    action: 'call',
    tool_id: 'demo_echo',
    input: { name: 'worker', count: 2 },
  })
  assert.equal(viaWorker.employee_uid, 'E0004')
  assert.equal(viaWorker.data.uid, 'E0004')
  const workerRuns = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs
  const workerRun = workerRuns.find(run => run.id === viaWorker.run_id)
  assert.equal(workerRun.caller_kind, 'task-worker')
  assert.equal(workerRun.task_id, created.task_id)
  assert.equal(workerRun.employee_uid, 'E0004')

  await bindChat(store, 'E0005', 'chat-e5')
  const viaChat = await store.teamTools({ sessionId: 'chat-e5', action: 'call', tool_id: 'demo_echo', input: { name: 'chat', count: 3 } })
  assert.equal(viaChat.employee_uid, 'E0005')
  assert.equal(viaChat.data.uid, 'E0005')
  const chatRun = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs.find(run => run.id === viaChat.run_id)
  assert.equal(chatRun.caller_kind, 'direct-chat')
  assert.equal(chatRun.task_id, null)

  await bindChat(store, 'E0002', 'chat-e2')
  await assert.rejects(
    () => store.teamTools({ sessionId: 'chat-e2', action: 'call', tool_id: 'demo_echo', input: { name: 'uninvited', count: 1 } }),
    error => error.code === 'TOOL_NOT_GRANTED',
  )
})

test('employees can only edit their own draft and publishing a new version supersedes the old one', async (t) => {
  const { store } = await makeStore(t)
  await bindChat(store, 'E0002', 'chat-e2')
  await bindChat(store, 'E0003', 'chat-e3')
  await publishEcho(store)
  const second = await store.teamTools({
    sessionId: 'chat-e2',
    action: 'propose',
    tool_id: 'demo_echo',
    name: 'Demo echo v2',
    description: 'Return version two.',
    risk: 'read',
    input_schema: echoSchema,
    source: echoSource('v2'),
  })
  assert.equal(second.version, 2)
  assert.equal(second.proposed_by_uid, 'E0002')
  await assert.rejects(
    () => store.teamTools({
      sessionId: 'chat-e3',
      action: 'propose',
      tool_id: 'demo_echo',
      name: 'Hijack',
      description: 'Should not be allowed.',
      risk: 'read',
      input_schema: echoSchema,
      source: echoSource('bad'),
    }),
    error => error.code === 'TOOL_DRAFT_NOT_OWNED',
  )
  const updated = await store.teamTools({
    sessionId: 'chat-e2',
    action: 'propose',
    tool_id: 'demo_echo',
    name: 'Demo echo v2',
    description: 'Return version two.',
    risk: 'read',
    input_schema: echoSchema,
    source: echoSource('v2b'),
  })
  assert.equal(updated.version, 2)
  assert.equal(updated.proposed_by_uid, 'E0002')
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'demo_echo', employee_uids: ['E0002'] })
  const beforePublish = await store.teamTools({ sessionId: 'chat-e2', action: 'call', tool_id: 'demo_echo', input: { name: 'a', count: 1 } })
  assert.equal(beforePublish.summary, 'echo a')
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'demo_echo' })
  const afterPublish = await store.teamTools({ sessionId: 'chat-e2', action: 'call', tool_id: 'demo_echo', input: { name: 'b', count: 1 } })
  assert.equal(afterPublish.version, 2)
  assert.equal(afterPublish.summary, 'v2b b')
  const versions = (await store.ledger.listToolVersions()).filter(item => item.tool_id === 'demo_echo')
  assert.deepEqual(versions.map(item => [item.version, item.status]), [[2, 'published'], [1, 'superseded']])
  assert.equal(versions.find(item => item.version === 1).source.includes("'echo '"), true)
})

test('executor contract bounds output and reports invalid output and failures', async (t) => {
  const { store } = await makeStore(t)
  await publishEcho(store)
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'demo_echo', employee_uids: ['E0001'] })
  const big = 'x'.repeat(8000)
  const bigSource = [
    "import { readFileSync } from 'node:fs'",
    "JSON.parse(readFileSync(0, 'utf8'))",
    `console.log(JSON.stringify({ summary: 'large', data: { text: '${big}' } }))`,
    '',
  ].join('\n')
  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: 'big_tool',
    name: 'Big tool',
    description: 'Returns more data than the model should see.',
    risk: 'read',
    input_schema: { type: 'object', properties: {} },
    source: bigSource,
  })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'big_tool' })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'big_tool', employee_uids: ['E0001'] })
  const bounded = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'big_tool', input: {} })
  assert.equal(bounded.data_truncated, true)
  assert.equal(bounded.data, null)
  assert.ok(bounded.data_json_excerpt.length > 0)

  const badSource = [
    "import { readFileSync } from 'node:fs'",
    "JSON.parse(readFileSync(0, 'utf8'))",
    "console.log('not json')",
    '',
  ].join('\n')
  await store.saveToolDraft({ sessionId: 'pm-session', tool_id: 'bad_tool', name: 'Bad tool', description: 'Prints bad output.', risk: 'read', input_schema: { type: 'object' }, source: badSource })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'bad_tool' })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'bad_tool', employee_uids: ['E0001'] })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'bad_tool', input: {} }),
    error => error.code === 'TOOL_OUTPUT_INVALID',
  )

  const failSource = [
    "import { readFileSync } from 'node:fs'",
    "JSON.parse(readFileSync(0, 'utf8'))",
    "console.error('boom'); process.exit(3)",
    '',
  ].join('\n')
  await store.saveToolDraft({ sessionId: 'pm-session', tool_id: 'fail_tool', name: 'Fail tool', description: 'Exits with an error.', risk: 'read', input_schema: { type: 'object' }, source: failSource })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'fail_tool' })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'fail_tool', employee_uids: ['E0001'] })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'fail_tool', input: {} }),
    error => error.code === 'TOOL_EXECUTION_FAILED',
  )
  const library = await store.listToolLibrary({ sessionId: 'pm-session' })
  assert.ok(library.runs.some(run => run.tool_id === 'bad_tool' && run.status === 'failed' && /TOOL_OUTPUT_INVALID/.test(run.error)))
  assert.ok(library.runs.some(run => run.tool_id === 'fail_tool' && run.status === 'failed' && /exited with code 3/.test(run.error)))
})

test('tool schema helpers reject malformed schema and input; agent-facing source exposes no publish or grant path', async () => {
  assert.equal(normalizeToolMetadata({ tool_id: 'demo', name: 'Demo', description: 'Demo tool.', risk: 'read', input_schema: { type: 'object' } }).timeout_ms, 30000)
  assert.throws(() => normalizeToolMetadata({ tool_id: 'Bad Id', name: 'Demo', description: 'Demo tool.', risk: 'read', input_schema: { type: 'object' } }), error => error.code === 'TOOL_INVALID')
  assert.throws(() => normalizeToolMetadata({ tool_id: 'demo', name: 'Demo', description: 'Demo tool.', risk: 'admin', input_schema: { type: 'object' } }), error => error.code === 'TOOL_INVALID')
  assert.throws(() => validateToolInput({ type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }, { n: 1.5 }), error => error.code === 'TOOL_INPUT_INVALID')
  assert.equal(validateToolInput({ type: 'object', properties: { flag: { type: 'boolean' } } }, { flag: true }).flag, true)
  assert.throws(() => parseToolOutput('[]'), error => error.code === 'TOOL_OUTPUT_INVALID')
  const preset = await fs.readFile(new URL('../preset.js', import.meta.url), 'utf8')
  const worker = await fs.readFile(new URL('../worker.js', import.meta.url), 'utf8')
  for (const source of [preset, worker]) {
    assert.match(source, /name: 'superteam_tools'/)
    assert.match(source, /name: 'superteam_mailbox'/)
    assert.match(source, /name: 'superteam_documents'/)
    assert.match(source, /store\.teamTools\(/)
    assert.match(source, /store\.mailbox\(/)
    assert.match(source, /store\.documents\(/)
    assert.doesNotMatch(source, /store\.(publishToolDraft|setToolGrants|setToolEnabled|deleteToolDraft|saveToolDraft)\(/)
    assert.doesNotMatch(source, /action: '[^']*publish/)
  }
})

test('bundled example tools run in a clean project and cover read, write, grant and isolation scenarios', async (t) => {
  const { root, store } = await makeStore(t)
  await fs.writeFile(path.join(root, 'notes.txt'), 'hello', 'utf8')
  for (const example of EXAMPLE_TOOLS) {
    await store.saveToolDraft({
      sessionId: 'pm-session',
      tool_id: example.tool_id,
      kind: example.kind,
      name: example.name,
      description: example.description,
      input_schema: example.input_schema,
      ...(example.kind === 'pipeline' ? { steps: example.steps } : { risk: example.risk, timeout_ms: example.timeout_ms, source: example.source }),
    })
    await store.publishToolDraft({ sessionId: 'pm-session', tool_id: example.tool_id })
    await store.setToolGrants({ sessionId: 'pm-session', tool_id: example.tool_id, employee_uids: ['E0001'] })
  }
  const stats = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_stats', input: { text: '你好 world\nsecond line' } })
  assert.equal(stats.status, 'succeeded')
  assert.equal(stats.data.chars, 20)
  assert.equal(stats.data.lines, 2)
  assert.equal(stats.data.cjk_chars, 2)
  const summary = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'json_summary', input: { json: '{"a":1,"b":[1,2]}' } })
  assert.equal(summary.data.type, 'object')
  assert.deepEqual(summary.data.keys, ['a', 'b'])
  const files = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'workspace_files', input: { extensions: ['txt'] } })
  assert.ok(files.data.files.some(file => file.path === 'notes.txt'))
  assert.equal(files.data.files.some(file => file.path.startsWith('.super-team/')), false)
  const note = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'note_append', input: { note: 'example test note' } })
  assert.equal(note.status, 'succeeded')
  const written = await fs.readFile(path.join(root, '.super-team', 'tool-notes.md'), 'utf8')
  assert.match(written, /E0001: example test note/)
  const library = await store.listToolLibrary({ sessionId: 'pm-session' })
  assert.equal(library.tools.length, EXAMPLE_TOOLS.length)
  assert.ok(library.tools.some(tool => tool.tool_id === 'note_append' && tool.risk === 'write'))
  await bindChat(store, 'E0002', 'chat-e2')
  const visible = await store.teamTools({ sessionId: 'chat-e2', action: 'list' })
  assert.equal(visible.tools.some(tool => tool.tool_id === 'note_append'), false)
})
