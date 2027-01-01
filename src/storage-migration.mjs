import { promises as fs } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  TEAM_DIR,
  TASK_SCHEMA_VERSION,
  TeamStore,
  fileStamp,
  historyText,
  rebuildTaskResults,
  reworkTargetForChanges,
  reworkTargetForIntegration,
  taskForStorage,
} from './team-store.mjs'

async function exists(file) {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

async function dirHasEntries(dir) {
  try {
    return (await fs.readdir(dir)).length > 0
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

function migrationStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function artifactName(prefix, at, suffix = '') {
  return `${prefix}-${fileStamp(at)}${suffix}.log`
}

function parseLegacyEvents(text) {
  const byMonth = new Map()
  const invalid = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      invalid.push(line)
      continue
    }
    const month = /^\d{4}-\d{2}/.test(String(entry?.at ?? '')) ? String(entry.at).slice(0, 7) : 'unknown'
    const list = byMonth.get(month) ?? []
    list.push(entry)
    byMonth.set(month, list)
  }
  return { byMonth, invalid }
}

function taskResultSnapshot(task) {
  return task.results && typeof task.results === 'object' && !Array.isArray(task.results) ? task.results : {}
}

export async function migrateLegacyStorage(rootArg, { dryRun = false } = {}) {
  const root = path.resolve(rootArg)
  const teamDir = path.join(root, TEAM_DIR)
  const legacyStateFile = path.join(teamDir, 'state.json')
  const legacyEventsFile = path.join(teamDir, 'events.jsonl')
  const tasksDir = path.join(teamDir, 'tasks')
  const eventsDir = path.join(teamDir, 'events')
  const indexDir = path.join(teamDir, 'index')

  if (!(await exists(legacyStateFile))) {
    if (await exists(tasksDir)) {
      return {
        migrated: false,
        already_migrated: true,
        root,
        message: 'the project already uses the task-directory storage layout',
      }
    }
    throw new Error(`no legacy ${path.join(TEAM_DIR, 'state.json')} found under ${root}`)
  }
  if (await dirHasEntries(tasksDir) || await dirHasEntries(eventsDir) || await dirHasEntries(indexDir)) {
    throw new Error('new storage directories already contain files; refusing to overwrite them')
  }

  const rawState = JSON.parse(await fs.readFile(legacyStateFile, 'utf8'))
  if (!rawState || typeof rawState !== 'object' || rawState.schemaVersion !== 1 || !Array.isArray(rawState.tasks)) {
    throw new Error('legacy state.json is not a supported v1 ledger')
  }
  const legacyEventsText = await exists(legacyEventsFile) ? await fs.readFile(legacyEventsFile, 'utf8') : ''
  const parsedEvents = parseLegacyEvents(legacyEventsText)

  const backupDir = path.join(teamDir, 'archive', `legacy-v1-${migrationStamp()}`)
  const files = []
  const tasks = []
  const warnings = []
  let historyEntries = 0
  let artifacts = 0

  for (const rawTask of rawState.tasks) {
    if (!rawTask || typeof rawTask.id !== 'string' || !/^T\d+$/.test(rawTask.id)) {
      throw new Error('legacy state contains a task with an invalid id')
    }
    const task = JSON.parse(JSON.stringify(rawTask))
    task.revision = 1
    const oldResults = taskResultSnapshot(task)
    const taskFiles = []

    if (task.integration && typeof task.integration === 'object' && Object.hasOwn(task.integration, 'output')) {
      const output = task.integration.output
      delete task.integration.output
      if (typeof output === 'string') {
        const name = artifactName('integration-success', task.integration.at ?? task.deliveredAt ?? new Date().toISOString())
        task.integration.output_path = `${TEAM_DIR}/tasks/${task.id}/artifacts/${name}`
        task.integration.output_bytes = Buffer.byteLength(output, 'utf8')
        taskFiles.push({ relative: task.integration.output_path, content: output })
        artifacts += 1
      }
    }

    if (Array.isArray(task.integrationFailures)) {
      const marked = new Set()
      task.integrationFailures = task.integrationFailures.map((rawFailure, failureIndex) => {
        const failure = rawFailure && typeof rawFailure === 'object' ? { ...rawFailure } : rawFailure
        if (!failure || typeof failure !== 'object') return failure
        const historyEntry = [...(task.history ?? [])].reverse().find(entry => entry
          && entry.outcome === 'done'
          && entry.index !== null
          && entry.index !== undefined
          && entry.at === failure.at
          && !marked.has(entry))
        if (historyEntry) {
          marked.add(historyEntry)
          historyEntry.integration_failed = true
          historyEntry.rework_target = reworkTargetForIntegration(task.steps, Number(historyEntry.index))
        } else {
          warnings.push(`${task.id}: integration failure ${failure.code ?? failureIndex} has no matching done history entry`)
        }
        if (Object.hasOwn(failure, 'output')) {
          const output = failure.output
          delete failure.output
          if (typeof output === 'string') {
            const name = artifactName('integration-failure', failure.at ?? new Date().toISOString(), `-${failureIndex + 1}`)
            failure.output_path = `${TEAM_DIR}/tasks/${task.id}/artifacts/${name}`
            failure.output_bytes = Buffer.byteLength(output, 'utf8')
            taskFiles.push({ relative: failure.output_path, content: output })
            artifacts += 1
          }
        }
        return failure
      })
    }

    for (const entry of task.history ?? []) {
      if (!entry || entry.outcome !== 'changes') continue
      const index = Number(entry.index)
      if (Number.isInteger(index)) entry.rework_target = reworkTargetForChanges(task.steps, index)
    }

    const rebuilt = rebuildTaskResults(task)
    const resultFields = (results) => Object.fromEntries(Object.entries(results ?? {}).map(([index, result]) => [index, {
      outcome: result?.outcome,
      role: result?.role,
      summary: result?.summary,
      evidence: result?.evidence,
      risks: result?.risks,
      at: result?.at,
    }]))
    if (!isDeepStrictEqual(resultFields(rebuilt), resultFields(oldResults))) {
      throw new Error(`task ${task.id}: derived step results do not match the legacy results; refusing to migrate because rework history would change the current result set`)
    }
    task.history = task.history ?? []
    historyEntries += task.history.length
    tasks.push({
      id: task.id,
      task,
      files: taskFiles,
    })
  }

  const eventFiles = []
  for (const [month, entries] of [...parsedEvents.byMonth.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    eventFiles.push({
      relative: `${TEAM_DIR}/events/${month}.jsonl`,
      content: `${entries.map(entry => JSON.stringify(entry)).join('\n')}\n`,
    })
  }
  if (parsedEvents.invalid.length > 0) {
    eventFiles.push({
      relative: `${TEAM_DIR}/events/legacy-invalid.jsonl`,
      content: `${parsedEvents.invalid.join('\n')}\n`,
    })
    warnings.push(`${parsedEvents.invalid.length} legacy event line(s) were not valid JSON and were preserved in events/legacy-invalid.jsonl`)
  }

  const roleSessions = {}
  const addSession = (roleId, sessionId) => {
    if (typeof roleId !== 'string' || !roleId || roleId === 'pm') return
    if (typeof sessionId !== 'string' || !sessionId.trim()) return
    const list = roleSessions[roleId] ?? (roleSessions[roleId] = [])
    const id = sessionId.trim()
    if (!list.includes(id)) list.push(id)
  }
  for (const { task } of tasks) {
    for (const entry of task.history ?? []) {
      if (typeof entry?.role !== 'string' || entry.role === 'pm') continue
      addSession(entry.role, entry.workerSessionId)
      addSession(entry.role, entry.seatSessionId)
    }
    if (task.active?.role) {
      addSession(task.active.role, task.active.workerSessionId)
      addSession(task.active.role, task.active.seatSessionId)
    }
  }
  for (const entries of parsedEvents.byMonth.values()) {
    for (const entry of entries) {
      if (entry?.event === 'role_chat_bound') addSession(entry.role, entry.sessionId)
    }
  }
  const rolesDir = path.join(teamDir, 'roles')
  let roleIds = []
  try {
    roleIds = await fs.readdir(rolesDir, { withFileTypes: true }).then(entries => entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  for (const roleId of roleIds) {
    try {
      const chat = JSON.parse(await fs.readFile(path.join(rolesDir, roleId, 'chat.json'), 'utf8'))
      if (chat?.role === roleId) addSession(roleId, chat.sessionId)
    } catch (error) {
      if (error?.code !== 'ENOENT') warnings.push(`role ${roleId}: chat.json could not be parsed while building the session index`)
    }
  }
  const memoryOrganized = {}
  for (const entries of parsedEvents.byMonth.values()) {
    for (const entry of entries) {
      if (!['role_memory_organized', 'role_chat_memory_organized'].includes(entry?.event)) continue
      if (typeof entry.role !== 'string') continue
      const previous = memoryOrganized[entry.role]
      if (previous && String(previous.at ?? '') > String(entry.at ?? '')) continue
      memoryOrganized[entry.role] = {
        at: String(entry.at ?? ''),
        ...(Number.isInteger(entry.chars) ? { chars: entry.chars } : {}),
      }
    }
  }

  const indexFiles = [
    {
      relative: `${TEAM_DIR}/index/role-sessions.json`,
      content: `${JSON.stringify({ schemaVersion: 1, roles: roleSessions, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    },
    {
      relative: `${TEAM_DIR}/index/memory-organized.json`,
      content: `${JSON.stringify({ schemaVersion: 1, roles: memoryOrganized, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    },
  ]

  const summary = {
    migrated: !dryRun,
    dryRun,
    root,
    backup: path.relative(root, backupDir).split(path.sep).join('/'),
    tasks: tasks.length,
    historyEntries,
    artifacts,
    events: [...parsedEvents.byMonth.values()].reduce((count, entries) => count + entries.length, 0),
    eventFiles: eventFiles.length,
    invalidEvents: parsedEvents.invalid.length,
    roleSessionRoles: Object.keys(roleSessions).length,
    memoryOrganizedRoles: Object.keys(memoryOrganized).length,
    warnings,
  }
  if (dryRun) return summary

  const createdDirs = []
  try {
    for (const dir of [tasksDir, eventsDir, indexDir]) {
      if (!(await exists(dir))) {
        await fs.mkdir(dir, { recursive: true })
        createdDirs.push(dir)
      }
    }
    await fs.mkdir(backupDir, { recursive: true })
    for (const { id, task, files: taskFiles } of tasks) {
      const taskDir = path.join(tasksDir, id)
      await fs.mkdir(taskDir, { recursive: true })
      const meta = taskForStorage(task)
      if (meta.schemaVersion !== TASK_SCHEMA_VERSION) throw new Error(`task ${id}: internal schema version mismatch`)
      await fs.writeFile(path.join(taskDir, 'task.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
      const history = historyText(task.history)
      if (history) await fs.writeFile(path.join(taskDir, 'history.jsonl'), history, 'utf8')
      for (const file of taskFiles) {
        const target = path.join(taskDir, 'artifacts', path.basename(file.relative))
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.writeFile(target, file.content, 'utf8')
      }
    }
    for (const file of [...eventFiles, ...indexFiles]) {
      const target = path.join(root, file.relative)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, file.content, 'utf8')
    }
    await fs.rename(legacyStateFile, path.join(backupDir, 'state.json'))
    if (await exists(legacyEventsFile)) await fs.rename(legacyEventsFile, path.join(backupDir, 'events.jsonl'))
    const store = new TeamStore(root)
    await store.rebuildBoard()
    return { ...summary, migrated: true, board: `${TEAM_DIR}/BOARD.md` }
  } catch (error) {
    for (const dir of createdDirs.reverse()) {
      try {
        await fs.rm(dir, { recursive: true, force: true })
      } catch {
        // Preserve the original failure; cleanup is best-effort.
      }
    }
    throw error
  }
}

export async function upgradeTaskStorage(rootArg, { dryRun = false } = {}) {
  const root = path.resolve(rootArg)
  const teamDir = path.join(root, TEAM_DIR)
  const legacyStateFile = path.join(teamDir, 'state.json')
  const tasksDir = path.join(teamDir, 'tasks')
  if (await exists(legacyStateFile)) {
    throw new Error('legacy .super-team/state.json is present; run the legacy v1 migration before upgrading task files')
  }
  if (!(await exists(tasksDir))) {
    throw new Error(`no ${path.join(TEAM_DIR, 'tasks')} directory found under ${root}`)
  }
  const taskIds = (await fs.readdir(tasksDir, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^T\d+$/.test(entry.name))
    .map(entry => entry.name)
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
  if (taskIds.length === 0) {
    return { upgraded: false, already_migrated: true, root, tasks: 0, message: 'no task files to upgrade' }
  }
  const updates = []
  for (const taskId of taskIds) {
    const file = path.join(tasksDir, taskId, 'task.json')
    const raw = JSON.parse(await fs.readFile(file, 'utf8'))
    if (raw.schemaVersion === TASK_SCHEMA_VERSION && Number.isInteger(raw.revision) && raw.revision >= 1) continue
    if (raw.schemaVersion !== 2 && raw.schemaVersion !== TASK_SCHEMA_VERSION) {
      throw new Error(`task ${taskId} has unsupported task schemaVersion ${JSON.stringify(raw.schemaVersion)}`)
    }
    updates.push({
      taskId,
      file,
      meta: {
        ...raw,
        schemaVersion: TASK_SCHEMA_VERSION,
        revision: Number.isInteger(raw.revision) && raw.revision >= 1 ? raw.revision : 1,
      },
    })
  }
  if (updates.length === 0) {
    return {
      upgraded: false,
      already_migrated: true,
      root,
      tasks: taskIds.length,
      message: `all ${taskIds.length} task files already use task schema v${TASK_SCHEMA_VERSION}`,
    }
  }
  const summary = {
    upgraded: !dryRun,
    dryRun,
    root,
    tasks: taskIds.length,
    upgradedTasks: updates.length,
    message: `upgrade ${updates.length} of ${taskIds.length} task files to task schema v${TASK_SCHEMA_VERSION}`,
  }
  if (dryRun) return summary
  const backupDir = path.join(teamDir, 'archive', `tasks-v2-${migrationStamp()}`)
  await fs.mkdir(path.dirname(backupDir), { recursive: true })
  await fs.cp(tasksDir, backupDir, { recursive: true })
  for (const update of updates) {
    await fs.writeFile(update.file, `${JSON.stringify(update.meta, null, 2)}\n`, 'utf8')
  }
  const store = new TeamStore(root)
  await store.rebuildBoard()
  return {
    ...summary,
    backup: path.relative(root, backupDir).split(path.sep).join('/'),
    board: `${TEAM_DIR}/BOARD.md`,
  }
}

export async function migrateProjectStorage(rootArg, options = {}) {
  const root = path.resolve(rootArg)
  if (await exists(path.join(root, TEAM_DIR, 'state.json'))) {
    return migrateLegacyStorage(root, options)
  }
  return upgradeTaskStorage(root, options)
}
