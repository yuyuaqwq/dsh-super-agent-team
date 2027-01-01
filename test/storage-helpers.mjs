import { promises as fs } from 'node:fs'
import path from 'node:path'
import { SqliteLedger } from '../src/sqlite-ledger.mjs'

export const TEAM_DIR = '.super-team'
export const DEFAULT_EMPLOYEE_UIDS = {
  pm: 'E0001',
  planner: 'E0002',
  balance: 'E0003',
  developer: 'E0004',
  tester: 'E0005',
  auditor: 'E0006',
}

function ledgerFor(root) {
  return new SqliteLedger(root)
}

export async function listTaskIds(root) {
  return (await ledgerFor(root).readAllTasks()).map(task => task.id)
}

export async function readTaskMeta(root, taskId) {
  const task = await ledgerFor(root).readTask(taskId)
  if (!task) throw new Error(`task ${taskId} is missing from the SQLite ledger`)
  const { history, ...meta } = task
  return meta
}

export async function readTaskHistory(root, taskId) {
  return (await ledgerFor(root).readTask(taskId))?.history ?? []
}

export async function writeTaskHistory(root, taskId, history) {
  const ledger = ledgerFor(root)
  const task = await ledger.readTask(taskId)
  if (!task) throw new Error(`task ${taskId} is missing from the SQLite ledger`)
  await ledger.saveTasks([{ ...task, history }], { schemaVersion: 3 })
}

export async function readTask(root, taskId) {
  return ledgerFor(root).readTask(taskId)
}

export async function readEmployees(root) {
  return ledgerFor(root).readAllEmployees()
}

export async function employeeUidForRole(root, roleId, { enabled = true } = {}) {
  const employees = await readEmployees(root)
  const employee = employees.find(item => item.roles.includes(roleId) && (!enabled || item.enabled))
  if (!employee) throw new Error(`no employee holds role ${roleId}`)
  return employee.uid
}

export async function readEvents(root) {
  return ledgerFor(root).readEvents()
}

export async function readEventsText(root) {
  return (await readEvents(root)).map(event => JSON.stringify(event)).join('\n')
}

export async function readTaskLedgerText(root) {
  const tasks = await ledgerFor(root).readAllTasks()
  return JSON.stringify(tasks)
}

export async function snapshotLedger(root, { exclude = ['worktrees'] } = {}) {
  const base = path.join(root, TEAM_DIR)
  const entries = []
  async function walk(dir) {
    let children = []
    try {
      children = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const child of children) {
      const full = path.join(dir, child.name)
      const relative = path.relative(base, full).split(path.sep).join('/')
      if (exclude.some(prefix => relative === prefix || relative.startsWith(`${prefix}/`))) continue
      if (relative === 'ledger.sqlite' || relative === 'ledger.sqlite-wal' || relative === 'ledger.sqlite-shm') continue
      if (child.isDirectory()) await walk(full)
      else if (child.isFile()) entries.push([relative, await fs.readFile(full, 'utf8')])
    }
  }
  await walk(base)
  const ledger = ledgerFor(root)
  const employees = await ledger.readAllEmployees()
  entries.push(['ledger.sqlite.logical', JSON.stringify({
    tasks: await ledger.readAllTasks(),
    versions: await ledger.readAllVersions(),
    events: await ledger.readEvents(),
    employees,
    employee_memory: await Promise.all(employees.map(async employee => [employee.uid, await ledger.readEmployeeMemory(employee.uid)])),
    employee_chats: await ledger.readAllEmployeeChats(),
  })])
  entries.sort(([left], [right]) => left.localeCompare(right))
  return entries
}
