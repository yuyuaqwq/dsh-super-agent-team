import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { EXAMPLE_TOOLS } from '../src/example-tools.mjs'
import { EXAMPLE_PIPELINES } from '../src/example-pipelines.mjs'
import { resolvePipelineTemplate } from '../src/pipeline-library.mjs'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-pipelines-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

async function publishTools(store) {
  for (const example of EXAMPLE_TOOLS) {
    await store.saveToolDraft({
      sessionId: 'pm-session',
      tool_id: example.tool_id,
      name: example.name,
      description: example.description,
      risk: example.risk,
      timeout_ms: example.timeout_ms,
      input_schema: example.input_schema,
      source: example.source,
    })
    await store.publishToolDraft({ sessionId: 'pm-session', tool_id: example.tool_id })
  }
}

async function publishPipeline(store, example, grants = []) {
  await store.savePipelineDraft({
    sessionId: 'pm-session',
    pipeline_id: example.pipeline_id,
    name: example.name,
    description: example.description,
    input_schema: example.input_schema,
    steps: example.steps,
  })
  await store.publishPipelineDraft({ sessionId: 'pm-session', pipeline_id: example.pipeline_id })
  if (grants.length > 0) {
    await store.setPipelineGrants({ sessionId: 'pm-session', pipeline_id: example.pipeline_id, employee_uids: grants })
  }
}

async function bindChat(store, uid, sessionId) {
  await store.ledger.saveEmployeeChat({ uid, sessionId, title: `chat ${uid}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
}

test('a pipeline runs ordered tools, passes step outputs and records pipeline and tool audit', async (t) => {
  const { root, store } = await makeStore(t)
  await publishTools(store)
  const example = EXAMPLE_PIPELINES.find(item => item.pipeline_id === 'text_note')
  await store.savePipelineDraft({
    sessionId: 'pm-session',
    pipeline_id: example.pipeline_id,
    name: example.name,
    description: example.description,
    input_schema: example.input_schema,
    steps: example.steps,
  })
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'text_note', input: { text: 'hello pipeline' } }),
    error => error.code === 'PIPELINE_NOT_PUBLISHED',
  )
  await store.publishPipelineDraft({ sessionId: 'pm-session', pipeline_id: 'text_note' })
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'text_note', input: { text: 'hello pipeline' } }),
    error => error.code === 'PIPELINE_NOT_GRANTED',
  )
  await store.setPipelineGrants({ sessionId: 'pm-session', pipeline_id: 'text_note', employee_uids: ['E0001'] })
  const listed = await store.teamPipelines({ sessionId: 'pm-session', action: 'list' })
  assert.deepEqual(listed.pipelines.map(item => item.pipeline_id), ['text_note'])
  assert.deepEqual(listed.pipelines[0].steps, ['text_stats', 'note_append'])
  assert.equal(listed.pipelines[0].risk, 'write')
  const described = await store.teamPipelines({ sessionId: 'pm-session', action: 'describe', pipeline_id: 'text_note' })
  assert.deepEqual(described.steps.map(step => step.tool_id), ['text_stats', 'note_append'])
  assert.equal(described.steps[1].input_template.note, '文本统计：{{steps.0.summary}}')
  assert.match(described.contract.mapping, /\{\{steps\.0\.data\.field\}\}/)
  const result = await store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'text_note', input: { text: 'hello pipeline' } })
  assert.equal(result.status, 'succeeded')
  assert.equal(result.pipeline_id, 'text_note')
  assert.equal(result.version, 1)
  assert.equal(result.employee_uid, 'E0001')
  assert.equal(result.steps.length, 2)
  assert.ok(result.steps.every(step => step.status === 'succeeded' && Number.isInteger(step.run_id)))
  assert.equal(result.steps[0].tool_id, 'text_stats')
  assert.equal(result.steps[1].tool_id, 'note_append')
  const note = await fs.readFile(path.join(root, '.super-team', 'tool-notes.md'), 'utf8')
  assert.match(note, /E0001: 文本统计：/)
  const library = await store.listPipelineLibrary({ sessionId: 'pm-session' })
  assert.equal(library.pipelines.length, 1)
  assert.equal(library.runs.filter(run => run.status === 'succeeded').length, 1)
  assert.ok(library.runs.some(run => run.status === 'denied'))
  const succeededRun = library.runs.find(run => run.status === 'succeeded')
  assert.equal(succeededRun.steps.length, 2)
  assert.equal(JSON.stringify(library.runs).includes('"text":"hello pipeline"'), false)
  const toolRuns = (await store.listToolLibrary({ sessionId: 'pm-session' })).runs
  assert.ok(toolRuns.some(run => run.tool_id === 'text_stats' && run.caller_kind === 'pipeline' && run.status === 'succeeded'))

  await store.setPipelineEnabled({ sessionId: 'pm-session', pipeline_id: 'text_note', enabled: false })
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'text_note', input: { text: 'hello' } }),
    error => error.code === 'PIPELINE_DISABLED',
  )
  await store.setPipelineEnabled({ sessionId: 'pm-session', pipeline_id: 'text_note', enabled: true })
  await store.setPipelineGrants({ sessionId: 'pm-session', pipeline_id: 'text_note', employee_uids: [] })
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'text_note', input: { text: 'hello' } }),
    error => error.code === 'PIPELINE_NOT_GRANTED',
  )
})

test('bundled readonly pipeline passes step data through JSON templates and template errors fail the run', async (t) => {
  const { store } = await makeStore(t)
  await publishTools(store)
  const example = EXAMPLE_PIPELINES.find(item => item.pipeline_id === 'text_stats_json')
  await publishPipeline(store, example, ['E0001'])
  const result = await store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'text_stats_json', input: { text: '你好 pipeline example' } })
  assert.equal(result.status, 'succeeded')
  assert.equal(result.risk, undefined)
  assert.equal(result.steps.length, 2)
  assert.equal(result.data.type, 'object')
  assert.deepEqual(result.data.keys, ['stats'])
  assert.equal(result.data_truncated, false)

  await store.savePipelineDraft({
    sessionId: 'pm-session',
    pipeline_id: 'broken_mapping',
    name: 'Broken mapping',
    description: 'Missing input path.',
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    steps: [{ tool_id: 'text_stats', input: { text: '{{input.missing}}' } }],
  })
  await store.publishPipelineDraft({ sessionId: 'pm-session', pipeline_id: 'broken_mapping' })
  await store.setPipelineGrants({ sessionId: 'pm-session', pipeline_id: 'broken_mapping', employee_uids: ['E0001'] })
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'broken_mapping', input: { text: 'x' } }),
    error => error.code === 'PIPELINE_MAPPING_INVALID',
  )
  const run = (await store.listPipelineLibrary({ sessionId: 'pm-session' })).runs.find(item => item.pipeline_id === 'broken_mapping')
  assert.equal(run.status, 'failed')
  assert.equal(run.steps[0].status, 'failed')
  assert.equal(run.steps[0].run_id, null)
  assert.match(run.error, /PIPELINE_MAPPING_INVALID/)

  assert.equal(resolvePipelineTemplate('{{input.text}}', { input: { text: 'abc' } }), 'abc')
  assert.deepEqual(resolvePipelineTemplate('{{steps.0.data}}', { steps: [{ data: { chars: 2 } }] }), { chars: 2 })
  assert.equal(resolvePipelineTemplate('{"stats": {{steps.0.data}}}', { steps: [{ data: { chars: 2 } }] }), '{"stats": {"chars":2}}')
  assert.equal(resolvePipelineTemplate('{{steps[0].data.x}}', { steps: [{ data: { x: 7 } }] }), 7)
  assert.throws(() => resolvePipelineTemplate('{{__proto__}}', {}), error => error.code === 'PIPELINE_MAPPING_INVALID')
  assert.throws(() => resolvePipelineTemplate('{{steps.0.nope}}', { steps: [{}] }), error => error.code === 'PIPELINE_MAPPING_INVALID')
})

test('pipeline grants authorize steps, workers use claim tokens and work packets list granted pipelines', async (t) => {
  const { store } = await makeStore(t)
  await publishTools(store)
  const example = EXAMPLE_PIPELINES.find(item => item.pipeline_id === 'text_stats_json')
  await publishPipeline(store, example, ['E0004'])
  await bindChat(store, 'E0002', 'chat-e2')
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'chat-e2', action: 'call', pipeline_id: 'text_stats_json', input: { text: 'x' } }),
    error => error.code === 'PIPELINE_NOT_GRANTED',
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
  assert.match(claimed.instruction, /## Available shared pipelines \(granted to this employee\)/)
  assert.match(claimed.instruction, /- text_stats_json \(文本统计 JSON; risk=read; v1; steps: text_stats → json_summary\)/)
  assert.match(claimed.instruction, /superteam_pipelines\(action="list"\)/)
  const called = await store.teamPipelines({
    sessionId: 'worker-session',
    claim_token: claimed.token,
    action: 'call',
    pipeline_id: 'text_stats_json',
    input: { text: 'worker pipeline' },
  })
  assert.equal(called.employee_uid, 'E0004')
  const run = (await store.listPipelineLibrary({ sessionId: 'pm-session' })).runs.find(item => item.id === called.run_id)
  assert.equal(run.caller_kind, 'task-worker')
  assert.equal(run.task_id, created.task_id)
  const toolGrants = await store.ledger.readToolGrants()
  assert.equal(toolGrants.some(item => item.employee_uid === 'E0004' && item.tool_id === 'text_stats'), false)
  const toolRuns = await store.listToolLibrary({ sessionId: 'pm-session' })
  assert.ok(toolRuns.runs.some(item => item.id === called.steps[0].run_id && item.employee_uid === 'E0004' && item.caller_kind === 'pipeline'))
})

test('employee pipeline drafts are owned, pinned to published tool versions, and disabled tools fail a step', async (t) => {
  const { store } = await makeStore(t)
  await bindChat(store, 'E0002', 'chat-e2')
  await bindChat(store, 'E0003', 'chat-e3')
  const simpleSource = (label) => `import { readFileSync } from 'node:fs'\nconst p = JSON.parse(readFileSync(0, 'utf8'))\nconsole.log(JSON.stringify({ summary: '${label}:' + p.input.value }))\n`
  await store.saveToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo', name: 'Pinned echo', description: 'Echo value.', risk: 'read', input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }, source: simpleSource('v1') })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo' })
  const proposed = await store.teamPipelines({
    sessionId: 'chat-e2',
    action: 'propose',
    pipeline_id: 'echo_pipe',
    name: 'Echo pipeline',
    description: 'One pinned echo step.',
    input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
    steps: [{ tool_id: 'pinned_echo', input: { value: '{{input.value}}' } }],
  })
  assert.equal(proposed.version, 1)
  assert.equal(proposed.proposed_by_uid, 'E0002')
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'chat-e3', action: 'propose', pipeline_id: 'echo_pipe', name: 'Bad', description: 'Should not be allowed.', input_schema: { type: 'object' }, steps: [{ tool_id: 'pinned_echo', input: {} }] }),
    error => error.code === 'PIPELINE_DRAFT_NOT_OWNED',
  )
  await store.publishPipelineDraft({ sessionId: 'pm-session', pipeline_id: 'echo_pipe' })
  await store.setPipelineGrants({ sessionId: 'pm-session', pipeline_id: 'echo_pipe', employee_uids: ['E0001'] })
  await store.saveToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo', name: 'Pinned echo', description: 'Echo value v2.', risk: 'read', input_schema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false }, source: simpleSource('v2') })
  await store.publishToolDraft({ sessionId: 'pm-session', tool_id: 'pinned_echo' })
  const pinned = await store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'echo_pipe', input: { value: 'x' } })
  assert.equal(pinned.summary, 'v1:x')
  await store.setToolEnabled({ sessionId: 'pm-session', tool_id: 'pinned_echo', enabled: false })
  await assert.rejects(
    () => store.teamPipelines({ sessionId: 'pm-session', action: 'call', pipeline_id: 'echo_pipe', input: { value: 'x' } }),
    error => error.code === 'TOOL_DISABLED',
  )
  const failedRun = (await store.listPipelineLibrary({ sessionId: 'pm-session' })).runs.find(item => item.pipeline_id === 'echo_pipe' && item.status === 'failed')
  assert.equal(failedRun.steps[0].error.includes('TOOL_DISABLED'), true)
})
