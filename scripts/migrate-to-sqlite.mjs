#!/usr/bin/env node
import path from 'node:path'
import { migrateProjectToSqlite } from '../src/sqlite-migration.mjs'

function usage() {
  console.log('Usage: node scripts/migrate-to-sqlite.mjs [project-root] [--dry-run] [--json]')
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
  } else if (root === null) root = arg
  else {
    console.error('Only one project root may be supplied.')
    usage()
    process.exit(2)
  }
}

const projectRoot = path.resolve(root ?? process.cwd())
try {
  const result = await migrateProjectToSqlite(projectRoot, { dryRun })
  if (json) console.log(JSON.stringify(result, null, 2))
  else if (result.already_migrated) console.log(result.message ?? 'SQLite ledger already exists; nothing to migrate.')
  else {
    const employees = result.employees ?? 0
    const created = result.employees_created ?? result.employee_migration?.employees_created ?? 0
    console.log(`${dryRun ? 'Dry run' : 'Migrated'} to SQLite: ${result.root}\n- tasks: ${result.tasks}\n- history entries: ${result.historyEntries ?? 0}\n- comments: ${result.comments ?? 0}\n- versions: ${result.versions ?? 0}\n- events: ${result.events ?? 0}\n- employees: ${employees}${dryRun ? ` (would create ${created})` : ` (created ${created})`}${result.backup ? `\n- backup: ${result.backup}` : ''}${result.employee_backup ? `\n- employee backup: ${result.employee_backup}` : ''}${result.message ? `\n- note: ${result.message}` : ''}`)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
