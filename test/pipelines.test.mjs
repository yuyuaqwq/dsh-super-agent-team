import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from './versioned-store.mjs'
import { EXAMPLE_TOOLS } from '../src/example-tools.mjs'
import { resolvePipelineTemplate } from '../src/tool-library.mjs'
import { initGitRepo } from './git-fixture.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-pipelines-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  initGitRepo(root)
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

async function publishTools(store) {
  for (const example of EXAMPLE_TOOLS) {
    if (example.kind !== 'script') continue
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
  }
}

async function publishPipeline(store, example, grants = []) {
  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: example.tool_id,
    kind: 'pipeline',
    name: example.name,
    description: example.description,
    input_schema: example.input_schema,
    steps: example.steps,
  })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: example.tool_id })
  if (grants.length > 0) {
    await store.setToolGrants({ sessionId: 'pm-session', tool_id: example.tool_id, employee_uids: grants })
  }
}

async function bindChat(store, uid, sessionId) {
  await store.ledger.saveEmployeeChat({ uid, sessionId, title: `chat ${uid}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
}

test('a pipeline is a tool with kind=pipeline, runs ordered steps and records step audit', async (t) => {
  const { root, store } = await makeStore(t)
  await publishTools(store)
  const example = EXAMPLE_TOOLS.find(item => item.tool_id === 'text_note')
  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: example.tool_id,
    kind: 'pipeline',
    name: example.name,
    description: example.description,
    input_schema: example.input_schema,
    steps: example.steps,
  })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_note', input: { text: 'hello pipeline' } }),
    error => error.code === 'TOOL_NOT_PUBLISHED',
  )
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'text_note' })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_note', input: { text: 'hello pipeline' } }),
    error => error.code === 'TOOL_NOT_GRANTED',
  )
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'text_note', employee_uids: ['E0001'] })
  const listed = await store.teamTools({ sessionId: 'pm-session', action: 'list' })
  const listedPipeline = listed.tools.find(item => item.tool_id === 'text_note')
  assert.equal(listedPipeline.kind, 'pipeline')
  assert.deepEqual(listedPipeline.steps, ['text_stats', 'note_append'])
  assert.equal(listedPipeline.risk, 'write')
  const described = await store.teamTools({ sessionId: 'pm-session', action: 'describe', tool_id: 'text_note' })
  assert.equal(described.kind, 'pipeline')
  assert.deepEqual(described.steps.map(step => step.tool_id), ['text_stats', 'note_append'])
  assert.equal(described.steps[1].input_template.note, '文本统计：{{steps.0.summary}}')
  assert.match(described.contract.mapping, /\{\{steps\.0\.data\.field\}\}/)
  const result = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_note', input: { text: 'hello pipeline' } })
  assert.equal(result.status, 'succeeded')
  assert.equal(result.tool_id, 'text_note')
  assert.equal(result.kind, 'pipeline')
  assert.equal(result.version, 1)
  assert.equal(result.employee_uid, 'E0001')
  assert.equal(result.steps.length, 2)
  assert.ok(result.steps.every(step => step.status === 'succeeded' && Number.isInteger(step.run_id)))
  assert.equal(result.steps[0].tool_id, 'text_stats')
  assert.equal(result.steps[1].tool_id, 'note_append')
  const note = await fs.readFile(path.join(root, '.super-team', 'tool-notes.md'), 'utf8')
  assert.match(note, /E0001: 文本统计：/)
  const library = await store.listToolLibrary({ sessionId: 'pm-session' })
  assert.equal(library.tools.filter(tool => tool.kind === 'pipeline').length, 1)
  const succeededRun = library.runs.find(run => run.tool_id === 'text_note' && run.status === 'succeeded')
  assert.equal(succeededRun.kind, 'pipeline')
  assert.equal(succeededRun.steps.length, 2)
  assert.equal(JSON.stringify(library.runs).includes('"text":"hello pipeline"'), false)
  assert.ok(library.runs.some(run => run.tool_id === 'text_stats' && run.caller_kind === 'pipeline' && run.kind === 'script'))
  await store.setToolEnabled({ sessionId: 'pm-session', tool_id: 'text_note', enabled: false })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_note', input: { text: 'hello' } }),
    error => error.code === 'TOOL_DISABLED',
  )
  await store.setToolEnabled({ sessionId: 'pm-session', tool_id: 'text_note', enabled: true })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'text_note', employee_uids: [] })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_note', input: { text: 'hello' } }),
    error => error.code === 'TOOL_NOT_GRANTED',
  )
})

test('pipeline steps may call scripts or other pipelines, pass data and stop on mapping errors', async (t) => {
  const { store } = await makeStore(t)
  await publishTools(store)
  const example = EXAMPLE_TOOLS.find(item => item.tool_id === 'text_stats_json')
  await publishPipeline(store, example, ['E0001'])
  const result = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'text_stats_json', input: { text: '你好 pipeline example' } })
  assert.equal(result.status, 'succeeded')
  assert.equal(result.kind, 'pipeline')
  assert.equal(result.steps.length, 2)
  assert.equal(result.data.type, 'object')
  assert.deepEqual(result.data.keys, ['stats'])
  assert.equal(result.data_truncated, false)

  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: 'parent_pipeline',
    kind: 'pipeline',
    name: 'Parent pipeline',
    description: 'Calls another pipeline.',
    input_schema: example.input_schema,
    steps: [{ tool_id: 'text_stats_json', input: { text: '{{input.text}}' } }],
  })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'parent_pipeline' })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'parent_pipeline', employee_uids: ['E0001'] })
  const nested = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'parent_pipeline', input: { text: 'nested pipeline' } })
  assert.equal(nested.status, 'succeeded')
  assert.equal(nested.steps.length, 1)
  assert.equal(nested.steps[0].tool_id, 'text_stats_json')
  assert.equal(nested.steps[0].kind, 'pipeline')
  assert.ok(Number.isInteger(nested.steps[0].run_id))
  const described = await store.teamTools({ sessionId: 'pm-session', action: 'describe', tool_id: 'parent_pipeline' })
  assert.equal(described.depth, 3)
  const run = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs.find(item => item.id === nested.run_id)
  assert.equal(run.steps[0].kind, 'pipeline')

  await store.saveToolDraft({
    sessionId: 'pm-session',
    tool_id: 'broken_mapping',
    kind: 'pipeline',
    name: 'Broken mapping',
    description: 'Missing input path.',
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    steps: [{ tool_id: 'text_stats', input: { text: '{{input.missing}}' } }],
  })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'broken_mapping' })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'broken_mapping', employee_uids: ['E0001'] })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'broken_mapping', input: { text: 'x' } }),
    error => error.code === 'PIPELINE_MAPPING_INVALID',
  )
  const brokenRun = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs.find(item => item.tool_id === 'broken_mapping' && item.status === 'failed')
  assert.equal(brokenRun.steps[0].status, 'failed')
  assert.equal(brokenRun.steps[0].run_id, null)
  assert.match(brokenRun.error, /PIPELINE_MAPPING_INVALID/)

  assert.equal(resolvePipelineTemplate('{{input.text}}', { input: { text: 'abc' } }), 'abc')
  assert.deepEqual(resolvePipelineTemplate('{{steps.0.data}}', { steps: [{ data: { chars: 2 } }] }), { chars: 2 })
  assert.equal(resolvePipelineTemplate('{"stats": {{steps.0.data}}}', { steps: [{ data: { chars: 2 } }] }), '{"stats": {"chars":2}}')
  assert.equal(resolvePipelineTemplate('{{steps[0].data.x}}', { steps: [{ data: { x: 7 } }] }), 7)
  assert.throws(() => resolvePipelineTemplate('{{__proto__}}', {}), error => error.code === 'PIPELINE_MAPPING_INVALID')
  assert.throws(() => resolvePipelineTemplate('{{steps.0.nope}}', { steps: [{}] }), error => error.code === 'PIPELINE_MAPPING_INVALID')
})

test('tool grants authorize pipeline steps, workers use claim tokens and work packets surface mailbox notices', async (t) => {
  const { store } = await makeStore(t)
  await publishTools(store)
  const example = EXAMPLE_TOOLS.find(item => item.tool_id === 'text_stats_json')
  await publishPipeline(store, example, ['E0004'])
  await bindChat(store, 'E0002', 'chat-e2')
  await assert.rejects(
    () => store.teamTools({ sessionId: 'chat-e2', action: 'call', tool_id: 'text_stats_json', input: { text: 'x' } }),
    error => error.code === 'TOOL_NOT_GRANTED',
  )
  const created = await store.taskCreate({
    sessionId: 'pm-session',
    title: 'Pipeline task',
    objective: 'Use the granted pipeline.',
    acceptance: 'The pipeline run is attributed to the developer.',
    steps: ['developer'],
  })
  const claimed = await store.claim({ sessionId: 'pm-session', task_id: created.task_id })
  assert.equal(claimed.employee_uid, 'E0004')
  assert.match(claimed.instruction, /## Mailbox and shared tools/)
  assert.match(claimed.instruction, /\[tool_granted\] 新工具已授权：文本统计 JSON/)
  assert.match(claimed.instruction, /kind=pipeline；步骤：text_stats → json_summary/)
  assert.match(claimed.instruction, /mail_id=/)
  assert.match(claimed.instruction, /superteam_tools\(action="list", claim_token="<Task token>"\)/)
  assert.doesNotMatch(claimed.instruction, /## Available shared tools/)
  const called = await store.teamTools({
    sessionId: 'worker-session',
    claim_token: claimed.token,
    action: 'call',
    tool_id: 'text_stats_json',
    input: { text: 'worker pipeline' },
  })
  assert.equal(called.employee_uid, 'E0004')
  const run = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs.find(item => item.id === called.run_id)
  assert.equal(run.caller_kind, 'task-worker')
  assert.equal(run.task_id, created.task_id)
  const toolGrants = await store.ledger.readToolGrants()
  assert.equal(toolGrants.some(item => item.employee_uid === 'E0004' && item.tool_id === 'text_stats'), false)
  const toolRuns = await store.listToolLibrary({ sessionId: 'pm-session' })
  assert.ok(toolRuns.runs.some(item => item.id === called.steps[0].run_id && item.employee_uid === 'E0004' && item.caller_kind === 'pipeline'))
})

test('pipeline drafts are owned, pinned to published tool versions, and disabled tools fail a step', async (t) => {
  const { store } = await makeStore(t)
  await bindChat(store, 'E0002', 'chat-e2')
  await bindChat(store, 'E0003', 'chat-e3')
  const simpleSource = (label) => `import { readFileSync } from 'node:fs'\nconst p = JSON.parse(readFileSync(0, 'utf8'))\nconsole.log(JSON.stringify({ summary: '${label}:' + p.input.value }))\n`
  await store.saveToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo', kind: 'script', name: 'Pinned echo', description: 'Echo value.', risk: 'read', input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }, source: simpleSource('v1') })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo' })
  const proposed = await store.teamTools({
    sessionId: 'chat-e2',
    action: 'propose',
    tool_id: 'echo_pipe',
    kind: 'pipeline',
    name: 'Echo pipeline',
    description: 'One pinned echo step.',
    input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
    steps: [{ tool_id: 'pinned_echo', input: { value: '{{input.value}}' } }],
  })
  assert.equal(proposed.version, 1)
  assert.equal(proposed.proposed_by_uid, 'E0002')
  assert.equal(proposed.kind, 'pipeline')
  await assert.rejects(
    () => store.teamTools({ sessionId: 'chat-e3', action: 'propose', tool_id: 'echo_pipe', kind: 'pipeline', name: 'Bad', description: 'Should not be allowed.', input_schema: { type: 'object' }, steps: [{ tool_id: 'pinned_echo', input: {} }] }),
    error => error.code === 'TOOL_DRAFT_NOT_OWNED',
  )
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'echo_pipe' })
  await store.setToolGrants({ sessionId: 'pm-session', tool_id: 'echo_pipe', employee_uids: ['E0001'] })
  await store.saveToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo', kind: 'script', name: 'Pinned echo', description: 'Echo value v2.', risk: 'read', input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }, source: simpleSource('v2') })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo' })
  const pinned = await store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'echo_pipe', input: { value: 'x' } })
  assert.equal(pinned.summary, 'v1:x')
  await store.setToolEnabled({ sessionId: 'pm-session', tool_id: 'pinned_echo', enabled: false })
  await assert.rejects(
    () => store.teamTools({ sessionId: 'pm-session', action: 'call', tool_id: 'echo_pipe', input: { value: 'x' } }),
    error => error.code === 'TOOL_DISABLED',
  )
  const failedRun = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs.find(item => item.tool_id === 'echo_pipe' && item.status === 'failed')
  assert.equal(failedRun.steps[0].error.includes('TOOL_DISABLED') || failedRun.error.includes('TOOL_DISABLED'), true)
})
