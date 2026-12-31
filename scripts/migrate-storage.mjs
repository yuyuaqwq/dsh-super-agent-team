#!/usr/bin/env node
import path from 'node:path'
import { migrateProjectStorage } from '../src/storage-migration.mjs'

function usage() {
  console.log([
    'Usage: node scripts/migrate-storage.mjs [project-root] [--dry-run] [--json]',
    '',
    'Migrates a v1 .super-team/state.json + events.jsonl ledger to the task-directory layout,',
    'or upgrades existing task files to the current task schema (adding the required revision field).',
    'The old state.json and events.jsonl are moved into .super-team/archive/legacy-v1-<timestamp>/.',
    'The project root defaults to the current working directory.',
  ].join('\n'))
}

const args = process.argv.slice(2)
let root = null
let dryRun = false
let json = false
for (const arg of args) {
  if (arg === '--dry-run') dryRun = true
  else if (arg === '--json') json = true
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
try {
  const result = await migrateProjectStorage(projectRoot, { dryRun })
  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else if (result.already_migrated) {
    console.log(result.message)
  } else if (result.upgradedTasks !== undefined) {
    console.log(`${dryRun ? 'Dry run' : 'Upgraded'}: ${result.root}`)
    console.log(`- tasks: ${result.tasks}`)
    console.log(`- task files to upgrade: ${result.upgradedTasks}`)
    if (result.backup) console.log(`- backup: ${result.backup}`)
    if (result.board) console.log(`- board: ${result.board}`)
  } else {
    console.log(`${dryRun ? 'Dry run' : 'Migrated'}: ${result.root}`)
    console.log(`- tasks: ${result.tasks}`)
    console.log(`- history entries: ${result.historyEntries}`)
    console.log(`- integration artifacts: ${result.artifacts}`)
    console.log(`- events: ${result.events} in ${result.eventFiles} file(s)`)
    console.log(`- role session index: ${result.roleSessionRoles} role(s)`)
    console.log(`- memory-organized index: ${result.memoryOrganizedRoles} role(s)`)
    console.log(`- backup: ${result.backup}`)
    for (const warning of result.warnings) console.log(`- warning: ${warning}`)
    if (!dryRun) console.log('The project is ready for the new task-directory storage layout.')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
