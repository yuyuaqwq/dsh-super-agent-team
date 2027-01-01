import { promises as fs } from 'node:fs'
import path from 'node:path'
import { TeamError } from './team-errors.mjs'
import { SqliteLedger } from './sqlite-ledger.mjs'
import { employeeMemoryHeader, generateEmployeeName } from './team-store.mjs'

function nowStamp() {
  return new Date().toISOString().replace(/[^0-9A-Za-z._-]/g, '-')
}

function nameKey(name) {
  return String(name ?? '').trim().normalize('NFKC').toLowerCase()
}

async function fileExists(file) {
  try {
    await fs.access(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function readJsonFile(file, { missing = undefined, label = file } = {}) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return missing
    if (error instanceof SyntaxError) throw new TeamError('LEDGER_MIGRATION_INVALID', `${label} contains invalid JSON: ${error.message}`)
    throw error
  }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

function convertMemory(content, employee) {
  const text = String(content ?? '')
  if (!text) return employeeMemoryHeader(employee)
  if (text.startsWith('# Employee memory')) return text
  let body = text.replace(/^# Role memory[^\n]*\n+/, '')
  body = body.replace(/^Private long-term memory for this role\.[^\n]*\n+/, '')
  return `${employeeMemoryHeader(employee)}${body}`
}

function normalizeOldRoleWake(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const every = source.every_minutes ?? source.everyMinutes
  return {
    enabled: source.enabled === true,
    every_minutes: Number.isInteger(every) && every >= 5 && every <= 1440 ? every : 30,
  }
}

function normalizeOldRoleModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (typeof raw.provider !== 'string' || !raw.provider.trim() || typeof raw.model !== 'string' || !raw.model.trim()) return null
  return {
    provider: raw.provider.trim(),
    model: raw.model.trim(),
    ...(typeof raw.reasoning_effort === 'string' && raw.reasoning_effort.trim() ? { reasoning_effort: raw.reasoning_effort.trim() } : {}),
  }
}

function titleForEmployee(employee, roleName, projectName) {
  return `${employee.name}${roleName ? ` · ${roleName}` : ''} · ${projectName}`.slice(0, 80)
}

function uniqueEmployeeName(base, used) {
  const wanted = String(base ?? '').trim() || generateEmployeeName(used)
  if (!used.has(nameKey(wanted))) return wanted
  for (let suffix = 2; suffix < 10000; suffix += 1) {
    const candidate = `${wanted}${suffix}`
    if (!used.has(nameKey(candidate))) return candidate
  }
  throw new TeamError('CODENAME_POOL_EXHAUSTED', 'no unique employee name is available during migration')
}

async function readRoleMetadata(teamDir, roleId) {
  const dir = path.join(teamDir, 'roles', roleId)
  const memoryFile = path.join(dir, 'memory.md')
  const memory = await fileExists(memoryFile) ? await fs.readFile(memoryFile, 'utf8') : ''
  const historyDir = path.join(dir, 'memory-history')
  const history = []
  if (await fileExists(historyDir)) {
    for (const name of (await fs.readdir(historyDir)).filter(name => name.endsWith('.md')).sort()) {
      const file = path.join(historyDir, name)
      const stat = await fs.stat(file)
      history.push({
        at: stat.mtime.toISOString(),
        content: await fs.readFile(file, 'utf8'),
      })
    }
  }
  const chat = await readJsonFile(path.join(dir, 'chat.json'), { missing: null })
  const inbox = await readJsonFile(path.join(dir, 'inbox.json'), { missing: null })
  return { memory, history, chat, inbox }
}

async function importRolePrivateData(ledger, employee, meta, { projectName, roleName, existingChats }) {
  const imported = { chat: 0, inbox: 0, history: 0, sessions: 0 }
  if (meta.chat) {
    if (!meta.chat || typeof meta.chat !== 'object' || Array.isArray(meta.chat)
      || typeof meta.chat.sessionId !== 'string' || !meta.chat.sessionId.trim()) {
      throw new TeamError('LEDGER_MIGRATION_INVALID', `employee ${employee.uid} legacy chat.json is malformed`)
    }
    const conflict = existingChats.find(chat => chat.sessionId === meta.chat.sessionId && chat.uid !== employee.uid)
    if (conflict) {
      throw new TeamError('EMPLOYEE_CHAT_CONFLICT', `session ${meta.chat.sessionId} is bound to another employee; fix the legacy chat.json before migrating`)
    }
    await ledger.saveEmployeeChat({
      uid: employee.uid,
      sessionId: meta.chat.sessionId.trim(),
      title: typeof meta.chat.title === 'string' && meta.chat.title.trim()
        ? meta.chat.title.trim()
        : titleForEmployee(employee, roleName, projectName),
      createdAt: typeof meta.chat.createdAt === 'string' ? meta.chat.createdAt : null,
      updatedAt: typeof meta.chat.updatedAt === 'string' ? meta.chat.updatedAt : new Date().toISOString(),
    })
    existingChats.push(await ledger.readEmployeeChat(employee.uid))
    imported.chat += 1
  }
  if (meta.inbox) {
    if (!Array.isArray(meta.inbox.messages)) {
      throw new TeamError('LEDGER_MIGRATION_INVALID', `employee ${employee.uid} legacy inbox.json is malformed`)
    }
    const existing = new Set((await ledger.readEmployeeMail(employee.uid)).map(message => message.id))
    for (const message of meta.inbox.messages) {
      if (!message || typeof message.id !== 'string' || !message.id.trim()
        || typeof message.content !== 'string' || !message.content.trim()) continue
      if (existing.has(message.id)) continue
      await ledger.addEmployeeMail(employee.uid, {
        id: message.id,
        source: 'user',
        type: 'user_message',
        title: '用户留言',
        summary: message.content,
        payload: null,
        wakePolicy: 'immediate',
        requiresAck: true,
        dedupeKey: null,
        createdAt: message.createdAt ?? null,
        readAt: message.readAt ?? null,
        ackedAt: message.readAt ?? null,
      })
      imported.inbox += 1
    }
  }
  if (meta.history.length > 0) {
    imported.history += await ledger.importEmployeeMemoryHistory(employee.uid, meta.history.map(entry => ({
      at: entry.at,
      content: convertMemory(entry.content, employee),
    })))
  }
  return imported
}

function roleEmployeeMapping(employees, roleIds, legacyRoles) {
  const mapping = {}
  for (const roleId of roleIds) {
    const legacyName = legacyRoles[roleId]?.codename
    const holders = employees.filter(employee => employee.roles.includes(roleId))
    const chosen = (legacyName && holders.find(employee => nameKey(employee.name) === nameKey(legacyName)))
      ?? holders[0]
      ?? null
    mapping[roleId] = chosen?.uid ?? null
  }
  return mapping
}

function chooseTaskAssignee(task, mapping, pmUid) {
  const history = Array.isArray(task.history) ? task.history : []
  const currentRole = task.steps?.[task.currentIndex] ?? task.assignee_role ?? null
  if (task.status === 'active' || task.status === 'delivering') {
    return task.active?.employeeUid ?? mapping[task.active?.role ?? currentRole] ?? pmUid ?? null
  }
  if (task.status === 'ready_delivery') return pmUid ?? null
  if (task.status === 'delivered') {
    return [...history].reverse().find(entry => typeof entry.employee_uid === 'string' && entry.employee_uid)?.employee_uid
      ?? mapping[task.assignee_role ?? currentRole]
      ?? pmUid
      ?? null
  }
  return mapping[task.assignee_role ?? currentRole] ?? (currentRole === 'pm' ? pmUid : null) ?? null
}

async function migrateTasks(ledger, employees, mapping, pmUid) {
  const employeeByUid = new Map(employees.map(employee => [employee.uid, employee]))
  let updated = 0
  const tasks = await ledger.readAllTasks()
  const changed = []
  for (const task of tasks) {
    const before = JSON.stringify(task)
    const steps = Array.isArray(task.steps) ? task.steps : []
    const rawAssignees = Array.isArray(task.step_assignees) ? task.step_assignees : []
    task.step_assignees = Array.from({ length: steps.length }, (_, index) => {
      const value = rawAssignees[index]
      return typeof value === 'string' && employeeByUid.has(value) ? value : null
    })
    task.history = (Array.isArray(task.history) ? task.history : []).map(entry => {
      const mappedUid = typeof entry.employee_uid === 'string' && employeeByUid.has(entry.employee_uid)
        ? entry.employee_uid
        : mapping[entry.role] ?? (entry.role === 'pm' ? pmUid : null)
      return {
        ...entry,
        employee_uid: mappedUid,
        employee_name: mappedUid ? employeeByUid.get(mappedUid)?.name ?? entry.employee_name ?? null : entry.employee_name ?? null,
      }
    })
    const reporterUid = typeof task.reporter_employee_uid === 'string' && employeeByUid.has(task.reporter_employee_uid)
      ? task.reporter_employee_uid
      : mapping[task.reporter_role] ?? pmUid ?? null
    task.reporter_employee_uid = reporterUid
    const createdByUid = typeof task.createdByEmployeeUid === 'string' && employeeByUid.has(task.createdByEmployeeUid)
      ? task.createdByEmployeeUid
      : mapping[task.createdBy] ?? pmUid ?? null
    task.createdByEmployeeUid = createdByUid
    if (createdByUid) task.createdBy = createdByUid
    let assigneeUid = typeof task.assignee_employee_uid === 'string' && employeeByUid.has(task.assignee_employee_uid)
      ? task.assignee_employee_uid
      : null
    if (!assigneeUid) assigneeUid = chooseTaskAssignee(task, mapping, pmUid)
    task.assignee_employee_uid = assigneeUid
    if (task.status === 'active' || task.status === 'delivering') {
      const activeUid = typeof task.active?.employeeUid === 'string' && employeeByUid.has(task.active.employeeUid)
        ? task.active.employeeUid
        : task.active?.role
          ? mapping[task.active.role] ?? (task.active.role === 'pm' ? pmUid : null)
          : task.status === 'delivering'
            ? pmUid
            : assigneeUid
      if (task.active) {
        task.active.employeeUid = activeUid ?? null
        task.active.employeeName = activeUid ? employeeByUid.get(activeUid)?.name ?? task.active.employeeName ?? null : null
      }
    }
    if (JSON.stringify(task) !== before) {
      task.revision = (Number.isInteger(task.revision) ? task.revision : 1) + 1
      task.updatedAt = new Date().toISOString()
      changed.push(task)
      updated += 1
    }
  }
  if (changed.length > 0) await ledger.saveTasks(changed, { schemaVersion: 3 })
  return updated
}

export async function migrateEmployeesToLedger(projectRoot, { dryRun = false } = {}) {
  const root = path.resolve(projectRoot)
  const teamDir = path.join(root, '.super-team')
  const configFile = path.join(teamDir, 'config.json')
  const rawConfig = await readJsonFile(configFile)
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    throw new TeamError('LEDGER_MIGRATION_INVALID', '.super-team/config.json must contain an object')
  }
  const oldSchema = rawConfig.schemaVersion !== 2
  const legacyRoles = rawConfig.roles && typeof rawConfig.roles === 'object' ? rawConfig.roles : {}
  const roleIds = Object.keys(legacyRoles)
  const ledger = new SqliteLedger(root)
  const ledgerExists = await ledger.exists()
  let employees = ledgerExists ? await ledger.readAllEmployees() : []
  const hadNoEmployees = employees.length === 0
  const usedNames = new Set(employees.map(employee => nameKey(employee.name)))
  const roleName = roleId => legacyRoles[roleId]?.name ?? roleId
  const newEmployeePlan = []
  if (oldSchema || hadNoEmployees) {
    for (const roleId of roleIds) {
      if (employees.some(employee => employee.roles.includes(roleId))) continue
      const def = legacyRoles[roleId] ?? {}
      const baseName = typeof def.codename === 'string' && def.codename.trim()
        ? def.codename.trim()
        : generateEmployeeName(usedNames)
      const name = uniqueEmployeeName(baseName, usedNames)
      const meta = await readRoleMetadata(teamDir, roleId)
      newEmployeePlan.push({
        roleId,
        name,
        charter: typeof def.charter === 'string' && def.charter.trim()
          ? def.charter.trim()
          : `承担「${roleName(roleId)}」岗位职责，对交付结果负责。`,
        model: normalizeOldRoleModel(def.model),
        wake: normalizeOldRoleWake(def.wake),
        memory: meta.memory,
      })
      usedNames.add(nameKey(name))
    }
  }
  const existingChats = ledgerExists ? await ledger.readAllEmployeeChats() : []
  const roleSessionsFile = path.join(teamDir, 'index', 'role-sessions.json')
  const memoryOrganizedFile = path.join(teamDir, 'index', 'memory-organized.json')
  const roleSessions = await readJsonFile(roleSessionsFile, { missing: null })
  const memoryOrganized = await readJsonFile(memoryOrganizedFile, { missing: null })
  const plan = {
    dryRun,
    already_migrated: false,
    employees_created: newEmployeePlan.length,
    roles_migrated: roleIds.length,
    memory_files: 0,
    memory_history_files: 0,
    chats: 0,
    inbox_messages: 0,
    sessions: 0,
    tasks_updated: 0,
  }
  const countRoleFiles = async () => {
    let memory = 0
    let history = 0
    let chats = 0
    let inbox = 0
    let sessions = 0
    for (const roleId of roleIds) {
      const meta = await readRoleMetadata(teamDir, roleId)
      if (meta.memory) memory += 1
      history += meta.history.length
      if (meta.chat && roleId !== 'pm') chats += 1
      inbox += Array.isArray(meta.inbox?.messages) ? meta.inbox.messages.length : 0
      const list = roleSessions?.roles?.[roleId]
      if (Array.isArray(list)) sessions += list.length
    }
    return { memory, history, chats, inbox, sessions }
  }
  if (dryRun) {
    const counts = await countRoleFiles()
    plan.memory_files = counts.memory
    plan.memory_history_files = counts.history
    plan.chats = counts.chats
    plan.inbox_messages = counts.inbox
    plan.sessions = counts.sessions
    plan.migrated = false
    return plan
  }
  let backup = null
  const needsWork = oldSchema || hadNoEmployees || await fileExists(path.join(teamDir, 'roles'))
    || await fileExists(roleSessionsFile) || await fileExists(memoryOrganizedFile)
  if (needsWork) {
    backup = path.join(teamDir, 'archive', `employee-model-${nowStamp()}`)
    await fs.mkdir(backup, { recursive: true })
    await fs.copyFile(configFile, path.join(backup, 'config.json'))
  }
  if (oldSchema || hadNoEmployees) {
    for (const planned of newEmployeePlan) {
      const meta = await readRoleMetadata(teamDir, planned.roleId)
      const employee = await ledger.createEmployee({
        name: planned.name,
        roles: [planned.roleId],
        charter: planned.charter,
        model: planned.model,
        wake: planned.wake,
        enabled: true,
      }, {
        memoryContent: (uid) => convertMemory(planned.memory, { uid, name: planned.name, roles: [planned.roleId] }),
      })
      employees.push(employee)
    }
  }
  employees = await ledger.readAllEmployees()
  let mapping = roleEmployeeMapping(employees, roleIds, legacyRoles)
  const pmUid = mapping.pm ?? employees.find(employee => employee.roles.includes('pm'))?.uid ?? null
  const roleCounts = await countRoleFiles()
  plan.memory_files = roleCounts.memory
  plan.memory_history_files = roleCounts.history
  plan.sessions = roleCounts.sessions
  for (const roleId of roleIds) {
    const uid = mapping[roleId]
    if (!uid) continue
    const employee = employees.find(item => item.uid === uid)
    const meta = await readRoleMetadata(teamDir, roleId)
    const imported = await importRolePrivateData(ledger, employee, {
      ...meta,
      chat: roleId === 'pm' ? null : meta.chat,
    }, {
      projectName: rawConfig.project?.name ?? path.basename(root),
      roleName: roleName(roleId),
      existingChats,
    })
    plan.chats += imported.chat
    plan.inbox_messages += imported.inbox
    plan.chats += 0
    const sessionList = roleSessions?.roles?.[roleId]
    if (Array.isArray(sessionList)) {
      for (const sessionId of sessionList) {
        if (typeof sessionId === 'string' && sessionId.trim()) await ledger.rememberEmployeeSession(uid, sessionId.trim())
      }
    }
    const organized = memoryOrganized?.roles?.[roleId]
    if (organized?.at) await ledger.markEmployeeMemoryOrganized(uid, organized.at, organized.chars)
  }
  plan.tasks_updated = await migrateTasks(ledger, employees, mapping, pmUid)
  const roles = Object.fromEntries(Object.entries(legacyRoles).map(([roleId, def]) => [roleId, {
    name: typeof def?.name === 'string' && def.name.trim() ? def.name.trim() : roleId,
    assignable: def?.assignable === undefined ? roleId !== 'pm' : Boolean(def.assignable),
  }]))
  const nextConfig = { ...rawConfig, schemaVersion: 2, roles }
  const officeFile = path.join(teamDir, 'office.json')
  const office = await readJsonFile(officeFile, { missing: null })
  if (office && typeof office === 'object' && pmUid) {
    office.pmEmployeeUid = pmUid
    office.updatedAt = new Date().toISOString()
    await writeJsonAtomic(officeFile, office)
  }
  await writeJsonAtomic(configFile, nextConfig)
  if (backup) {
    if (await fileExists(path.join(teamDir, 'roles'))) {
      await fs.rename(path.join(teamDir, 'roles'), path.join(backup, 'roles'))
    }
    if (await fileExists(roleSessionsFile)) {
      await fs.mkdir(path.join(backup, 'index'), { recursive: true })
      await fs.rename(roleSessionsFile, path.join(backup, 'index', 'role-sessions.json'))
    }
    if (await fileExists(memoryOrganizedFile)) {
      await fs.mkdir(path.join(backup, 'index'), { recursive: true })
      await fs.rename(memoryOrganizedFile, path.join(backup, 'index', 'memory-organized.json'))
    }
  }
  plan.backup = backup ? path.relative(root, backup).split(path.sep).join('/') : null
  plan.task_assignee_employee_uid = mapping
  plan.primary_pm_uid = pmUid
  plan.migrated = plan.employees_created > 0 || plan.tasks_updated > 0 || oldSchema || Boolean(backup)
  plan.already_migrated = !plan.migrated
  plan.memory_history_files = plan.memory_history_files
  return plan
}
