import { promises as fs } from 'node:fs'
import path from 'node:path'
import { SqliteLedger } from './sqlite-ledger.mjs'
import { migrateLegacyStorage, upgradeTaskStorage } from './storage-migration.mjs'
import { TeamError } from './team-errors.mjs'
import { migrateEmployeesToLedger } from './employee-migration.mjs'

async function fileExists(file) {
  try {
    await fs.access(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

function parseJsonLines(text, label) {
  const entries = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      entries.push(JSON.parse(line))
    } catch (error) {
      throw new TeamError('LEDGER_MIGRATION_INVALID', `${label} contains invalid JSON: ${error.message}`)
    }
  }
  return entries
}

async function readJson(file, label) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) throw new TeamError('LEDGER_MIGRATION_INVALID', `${label} contains invalid JSON: ${error.message}`)
    throw error
  }
}

async function collectJsonLedger(root) {
  const teamDir = path.join(root, '.super-team')
  const tasks = []
  const versions = []
  const events = []
  const comments = []
  let historyEntries = 0

  const tasksDir = path.join(teamDir, 'tasks')
  if (await fileExists(tasksDir)) {
    const entries = await fs.readdir(tasksDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^T\d+$/.test(entry.name)) continue
      const taskDir = path.join(tasksDir, entry.name)
      const raw = await readJson(path.join(taskDir, 'task.json'), `${entry.name} task.json`)
      if (!raw || typeof raw !== 'object' || raw.schemaVersion !== 3 || raw.id !== entry.name) {
        throw new TeamError('LEDGER_MIGRATION_INVALID', `${entry.name} must be task schemaVersion 3 before SQLite migration`)
      }
      const task = raw
      const historyFile = path.join(taskDir, 'history.jsonl')
      task.history = await fileExists(historyFile) ? parseJsonLines(await fs.readFile(historyFile, 'utf8'), `${entry.name} history.jsonl`) : []
      historyEntries += task.history.length
      tasks.push(task)
      const commentsFile = path.join(taskDir, 'comments.jsonl')
      if (await fileExists(commentsFile)) {
        for (const comment of parseJsonLines(await fs.readFile(commentsFile, 'utf8'), `${entry.name} comments.jsonl`)) {
          comments.push({ taskId: entry.name, comment })
        }
      }
    }
  }

  const versionsDir = path.join(teamDir, 'versions')
  if (await fileExists(versionsDir)) {
    for (const entry of await fs.readdir(versionsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^V\d+$/.test(entry.name)) continue
      const version = await readJson(path.join(versionsDir, entry.name, 'version.json'), `${entry.name} version.json`)
      versions.push(version)
    }
  }

  const eventsDir = path.join(teamDir, 'events')
  if (await fileExists(eventsDir)) {
    for (const name of (await fs.readdir(eventsDir)).filter(name => name.endsWith('.jsonl')).sort()) {
      events.push(...parseJsonLines(await fs.readFile(path.join(eventsDir, name), 'utf8'), `events/${name}`))
    }
  }

  return { teamDir, tasks, versions, events, comments, historyEntries }
}

export async function migrateProjectToSqlite(root, { dryRun = false } = {}) {
  const projectRoot = path.resolve(root)
  const teamDir = path.join(projectRoot, '.super-team')
  if (!(await fileExists(path.join(teamDir, 'config.json')))) {
    throw new TeamError('NOT_INITIALIZED', `no team ledger in ${projectRoot}`)
  }

  const ledger = new SqliteLedger(projectRoot)
  if (await ledger.exists()) {
    const existingTasks = await ledger.readAllTasks()
    const existingVersions = await ledger.readAllVersions()
    const existingEvents = await ledger.readEvents()
    if (existingTasks.length > 0 || existingVersions.length > 0 || existingEvents.length > 0) {
      if (dryRun) {
        const employeePlan = await migrateEmployeesToLedger(projectRoot, { dryRun: true })
        return {
          migrated: false,
          already_migrated: employeePlan.already_migrated,
          dryRun: true,
          root: projectRoot,
          tasks: existingTasks.length,
          versions: existingVersions.length,
          events: existingEvents.length,
          employees: (await ledger.readAllEmployees()).length,
          employees_created: employeePlan.employees_created,
          employee_migration: employeePlan,
          message: employeePlan.already_migrated
            ? 'the SQLite ledger already contains task and employee data'
            : 'the SQLite ledger already contains task data; employee migration would run',
        }
      }
      const employeePlan = await migrateEmployeesToLedger(projectRoot)
      const employees = await ledger.readAllEmployees()
      return {
        migrated: employeePlan.migrated,
        already_migrated: employeePlan.already_migrated,
        dryRun,
        root: projectRoot,
        tasks: existingTasks.length,
        versions: existingVersions.length,
        events: existingEvents.length,
        employees: employees.length,
        employees_created: employeePlan.employees_created,
        employee_migration: employeePlan,
        backup: employeePlan.backup ?? null,
        message: employeePlan.already_migrated ? 'the SQLite ledger already contains employee and task data' : 'employee identities migrated in the existing SQLite ledger',
      }
    }
  }

  const stateFile = path.join(teamDir, 'state.json')
  if (await fileExists(stateFile)) {
    const legacy = await migrateLegacyStorage(projectRoot, { dryRun })
    if (dryRun) return { ...legacy, dryRun: true, migrated: false }
  }

  const tasksDir = path.join(teamDir, 'tasks')
  let v2Count = 0
  if (await fileExists(tasksDir)) {
    for (const entry of await fs.readdir(tasksDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^T\d+$/.test(entry.name)) continue
      const raw = await readJson(path.join(tasksDir, entry.name, 'task.json'), `${entry.name} task.json`)
      if (raw?.schemaVersion === 2) v2Count += 1
    }
  }
  if (v2Count > 0) {
    const upgraded = await upgradeTaskStorage(projectRoot, { dryRun })
    if (dryRun) return { ...upgraded, dryRun: true, migrated: false }
  }

  const collected = await collectJsonLedger(projectRoot)
  if (dryRun) {
    const employeePlan = await migrateEmployeesToLedger(projectRoot, { dryRun: true })
    return {
      migrated: false,
      dryRun: true,
      root: projectRoot,
      tasks: collected.tasks.length,
      historyEntries: collected.historyEntries,
      comments: collected.comments.length,
      versions: collected.versions.length,
      events: collected.events.length,
      employee_migration: employeePlan,
    }
  }

  await ledger.saveTasks(collected.tasks, { schemaVersion: 3 })
  for (const version of collected.versions) await ledger.writeVersion(version)
  for (const { taskId, comment } of collected.comments) await ledger.appendTaskComment(taskId, comment)
  for (const event of collected.events) await ledger.appendEvent(event)

  const backupDir = path.join(teamDir, 'archive', `json-ledger-${new Date().toISOString().replace(/[^0-9A-Za-z._-]/g, '-')}`)
  const archived = []
  const tasksDirToArchive = path.join(teamDir, 'tasks')
  if (await fileExists(tasksDirToArchive)) {
    for (const entry of await fs.readdir(tasksDirToArchive, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^T\d+$/.test(entry.name)) continue
      const sourceDir = path.join(tasksDirToArchive, entry.name)
      const targetDir = path.join(backupDir, 'tasks', entry.name)
      for (const file of ['task.json', 'history.jsonl', 'comments.jsonl']) {
        const source = path.join(sourceDir, file)
        if (!(await fileExists(source))) continue
        await fs.mkdir(targetDir, { recursive: true })
        await fs.rename(source, path.join(targetDir, file))
        if (!archived.includes('tasks')) archived.push('tasks')
      }
    }
  }
  const versionsDirToArchive = path.join(teamDir, 'versions')
  if (await fileExists(versionsDirToArchive)) {
    for (const entry of await fs.readdir(versionsDirToArchive, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^V\d+$/.test(entry.name)) continue
      const source = path.join(versionsDirToArchive, entry.name, 'version.json')
      if (!(await fileExists(source))) continue
      const targetDir = path.join(backupDir, 'versions', entry.name)
      await fs.mkdir(targetDir, { recursive: true })
      await fs.rename(source, path.join(targetDir, 'version.json'))
      if (!archived.includes('versions')) archived.push('versions')
    }
  }
  const eventsDirToArchive = path.join(teamDir, 'events')
  if (await fileExists(eventsDirToArchive)) {
    await fs.mkdir(backupDir, { recursive: true })
    await fs.rename(eventsDirToArchive, path.join(backupDir, 'events'))
    archived.push('events')
  }

  const employeePlan = await migrateEmployeesToLedger(projectRoot)
  return {
    migrated: true,
    already_migrated: false,
    dryRun: false,
    root: projectRoot,
    tasks: collected.tasks.length,
    historyEntries: collected.historyEntries,
    comments: collected.comments.length,
    versions: collected.versions.length,
    events: collected.events.length,
    backup: path.relative(projectRoot, backupDir).split(path.sep).join('/'),
    archived,
    upgraded: v2Count > 0,
    upgradedTasks: v2Count,
    employees_created: employeePlan.employees_created,
    employees: (await ledger.readAllEmployees()).length,
    employee_backup: employeePlan.backup ?? null,
    employee_migration: employeePlan,
  }
}
