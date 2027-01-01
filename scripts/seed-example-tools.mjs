#!/usr/bin/env node
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { EXAMPLE_TOOLS } from '../src/example-tools.mjs'
import { EXAMPLE_PIPELINES } from '../src/example-pipelines.mjs'

function usage() {
  console.log('Usage: node scripts/seed-example-tools.mjs [project-root] [--no-grants]')
}

const args = process.argv.slice(2)
let root = null
let noGrants = false
for (const arg of args) {
  if (arg === '--no-grants') noGrants = true
  else if (arg === '--help' || arg === '-h') {
    usage()
    process.exit(0)
  } else if (arg.startsWith('-')) {
    console.error(`Unknown option: ${arg}`)
    usage()
    process.exit(2)
  } else if (root === null) {
    root = arg
  } else {
    console.error('Only one project root may be supplied.')
    usage()
    process.exit(2)
  }
}

const projectRoot = path.resolve(root ?? process.cwd())
const officeFile = path.join(projectRoot, '.super-team', 'office.json')

try {
  const office = JSON.parse(await fs.readFile(officeFile, 'utf8'))
  const sessionId = office.pmSessionId
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new Error('this project has no primary PM session yet; open the primary PM panel once before seeding examples')
  }
  const store = new TeamStore(projectRoot)
  const library = await store.listToolLibrary({ sessionId })
  const existing = new Set([
    ...(library.tools ?? []).map(tool => tool.tool_id),
    ...(library.drafts ?? []).map(tool => tool.tool_id),
  ])
  const seeded = []
  for (const example of EXAMPLE_TOOLS) {
    if (existing.has(example.tool_id)) {
      console.log(`skip ${example.tool_id}: already present in the library`)
      continue
    }
    await store.saveToolDraft({
      sessionId,
      tool_id: example.tool_id,
      name: example.name,
      description: example.description,
      risk: example.risk,
      timeout_ms: example.timeout_ms,
      input_schema: example.input_schema,
      source: example.source,
    })
    await store.publishToolDraft({ sessionId, tool_id: example.tool_id })
    let employeeUids = []
    if (!noGrants) {
      if (example.demo_grants === 'all') employeeUids = (library.employees ?? []).map(employee => employee.uid)
      else if (example.demo_grants === 'primary' && library.primary_pm_uid) employeeUids = [library.primary_pm_uid]
    }
    if (employeeUids.length > 0) {
      await store.setToolGrants({ sessionId, tool_id: example.tool_id, employee_uids: employeeUids })
    }
    seeded.push(`${example.tool_id}${employeeUids.length > 0 ? ` (${employeeUids.join(', ')})` : ' (not granted)'}`)
  }
  const pipelineLibrary = await store.listPipelineLibrary({ sessionId })
  const existingPipelines = new Set([
    ...(pipelineLibrary.pipelines ?? []).map(pipeline => pipeline.pipeline_id),
    ...(pipelineLibrary.drafts ?? []).map(pipeline => pipeline.pipeline_id),
  ])
  const seededPipelines = []
  for (const example of EXAMPLE_PIPELINES) {
    if (existingPipelines.has(example.pipeline_id)) {
      console.log(`skip pipeline ${example.pipeline_id}: already present in the library`)
      continue
    }
    await store.savePipelineDraft({
      sessionId,
      pipeline_id: example.pipeline_id,
      name: example.name,
      description: example.description,
      input_schema: example.input_schema,
      steps: example.steps,
    })
    await store.publishPipelineDraft({ sessionId, pipeline_id: example.pipeline_id })
    let employeeUids = []
    if (!noGrants) {
      if (example.demo_grants === 'all') employeeUids = (library.employees ?? []).map(employee => employee.uid)
      else if (example.demo_grants === 'primary' && library.primary_pm_uid) employeeUids = [library.primary_pm_uid]
    }
    if (employeeUids.length > 0) {
      await store.setPipelineGrants({ sessionId, pipeline_id: example.pipeline_id, employee_uids: employeeUids })
    }
    seededPipelines.push(`${example.pipeline_id}${employeeUids.length > 0 ? ` (${employeeUids.join(', ')})` : ' (not granted)'}`)
  }
  console.log(`Seeded ${seeded.length} example tool(s) and ${seededPipelines.length} pipeline(s) in ${projectRoot}`)
  for (const item of seeded) console.log(`- ${item}`)
  for (const item of seededPipelines) console.log(`- pipeline ${item}`)
  if (seeded.length === 0 && seededPipelines.length === 0) console.log('Nothing changed. Remove a draft or published item first if you want to re-seed it.')
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
