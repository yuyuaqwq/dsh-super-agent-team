import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TeamError } from './team-errors.mjs'

export const REPO_ACCESS_RANK = Object.freeze({ none: 0, read: 1, write: 2 })
export const DEFAULT_REPO_ID = 'main'
const TASK_ID_RE = /^T\d+$/

export function defaultAssignableRoleIds(roles) {
  return Object.entries(roles ?? {})
    .filter(([, definition]) => definition?.assignable)
    .map(([roleId]) => roleId)
}

/**
 * Normalize a repository access policy.
 * Missing access means "old open behavior" only when defaultOpen is true;
 * new repositories must pass an explicit policy.
 */
export function normalizeRepoAccess(raw, roles, options = {}) {
  const {
    field = 'access',
    errorCode = 'CONFIG_INVALID',
    defaultOpen = false,
  } = options
  if (raw === undefined || raw === null) {
    const ids = defaultOpen ? defaultAssignableRoleIds(roles) : []
    return { read: [...ids], write: [...ids] }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError(errorCode, `${field} must be an object with read and write arrays of role ids`)
  }
  const normalizeList = (value, label) => {
    if (value === undefined) return []
    if (!Array.isArray(value)) {
      throw new TeamError(errorCode, `${field}.${label} must be an array of role ids`)
    }
    const result = []
    for (const item of value) {
      if (typeof item !== 'string' || !item.trim()) {
        throw new TeamError(errorCode, `${field}.${label} must contain non-empty role ids`)
      }
      const roleId = item.trim()
      if (!roles || !Object.hasOwn(roles, roleId)) {
        throw new TeamError(errorCode, `${field}.${label} references unknown role ${JSON.stringify(roleId)}`)
      }
      if (!result.includes(roleId)) result.push(roleId)
    }
    return result
  }
  const read = normalizeList(raw.read, 'read')
  const write = normalizeList(raw.write, 'write')
  return { read, write }
}

export function accessExplicitlyConfigured(raw) {
  return raw !== undefined && raw !== null
}

/**
 * Effective level for an employee's held roles.
 * `pm` is implicitly read-only on every repository; explicit write is required.
 */
export function repoLevelForRoles(access, roles, roleIds) {
  const write = new Set(access?.write ?? [])
  const read = new Set(access?.read ?? [])
  let level = 'none'
  for (const roleId of roleIds ?? []) {
    if (!roles || !roles[roleId]) continue
    if (write.has(roleId)) return 'write'
    if (roleId === 'pm' || read.has(roleId)) level = 'read'
  }
  return level
}

export function repoRequirementSatisfied(level, required) {
  return (REPO_ACCESS_RANK[level] ?? 0) >= (REPO_ACCESS_RANK[required] ?? 0)
}

export function canonicalPathOf(target) {
  const absolute = path.resolve(target)
  try {
    return realpathSync.native(absolute)
  } catch {
    return absolute
  }
}

export function relativeInside(base, target) {
  let from = String(base ?? '')
  let to = String(target ?? '')
  if (process.platform === 'win32') {
    from = from.toLowerCase()
    to = to.toLowerCase()
  }
  const rel = path.relative(from, to)
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))
}

export function isInsideOrEqual(base, target) {
  if (!base || !target) return false
  return relativeInside(base, target)
}

export function parseTaskWorktreePath(cwd, projectRoot) {
  if (!cwd || !projectRoot) return null
  const base = path.join(projectRoot, '.super-team', 'worktrees')
  const rel = path.relative(base, path.resolve(cwd))
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null
  const parts = rel.split(path.sep).filter(Boolean)
  if (parts.length === 0) return null
  if (TASK_ID_RE.test(parts[0])) return { repoId: DEFAULT_REPO_ID, taskId: parts[0] }
  if (parts.length >= 2 && TASK_ID_RE.test(parts[1])) return { repoId: parts[0], taskId: parts[1] }
  return null
}

function findTeamDir(cwd) {
  if (!cwd) return null
  let dir = canonicalPathOf(cwd)
  try {
    if (!statSync(dir).isDirectory()) dir = path.dirname(dir)
  } catch {
    return null
  }
  for (;;) {
    const candidate = path.join(dir, '.super-team')
    if (existsSync(candidate)) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function readLedgerEmployees(ledgerFile, sessionId, cwd, projectRoot, mode, office) {
  if (!existsSync(ledgerFile)) return null
  let db = null
  try {
    db = new DatabaseSync(ledgerFile, { readOnly: true })
    const rolesFor = uid => db.prepare('SELECT role_id FROM employee_roles WHERE uid = ?').all(uid).map(row => row.role_id)
    if (mode === 'pm') {
      let uid = typeof office?.pmEmployeeUid === 'string' && office.pmEmployeeUid.trim() ? office.pmEmployeeUid.trim() : null
      if (!uid) {
        const row = db.prepare("SELECT e.uid AS uid FROM employees e WHERE e.enabled = 1 AND EXISTS (SELECT 1 FROM employee_roles r WHERE r.uid = e.uid AND r.role_id = 'pm') ORDER BY e.uid LIMIT 1").get()
        uid = row?.uid ?? null
      }
      if (!uid) return { uid: null, roles: ['pm'] }
      const roles = rolesFor(uid)
      return { uid, roles: roles.length > 0 ? roles : ['pm'] }
    }
    let uid = null
    if (sessionId) {
      const binding = db.prepare('SELECT uid FROM employee_chats WHERE session_id = ? LIMIT 1').get(sessionId)
      uid = binding?.uid ?? null
    }
    if (!uid) {
      const worktree = parseTaskWorktreePath(cwd, projectRoot)
      if (worktree) {
        const row = db.prepare('SELECT data FROM tasks WHERE id = ?').get(worktree.taskId)
        if (row?.data) {
          try {
            const data = JSON.parse(row.data)
            uid = data?.active?.employeeUid ?? data?.active?.employee_uid ?? null
          } catch {
            uid = null
          }
        }
      }
    }
    if (!uid) return null
    const employee = db.prepare('SELECT enabled FROM employees WHERE uid = ?').get(uid)
    if (!employee || Number(employee.enabled) !== 1) return null
    const roles = rolesFor(uid)
    if (roles.length === 0) return null
    return { uid, roles }
  } catch {
    return null
  } finally {
    try { db?.close() } catch {}
  }
}

/**
 * Synchronous policy resolver for the tool guard.
 * PM sessions: primary PM employee roles (pm is implicitly read-only on all repos).
 * Employee sessions: direct-chat binding first, then the task worktree path's active claim.
 */
export function resolveGuardRepoPolicySync({ cwd, sessionId, mode = 'employee' }) {
  const teamDir = findTeamDir(cwd)
  const denied = { denied: true, repos: [], root: null, roles: [] }
  if (!teamDir) return denied
  const projectRoot = path.dirname(teamDir)
  const rawConfig = readJsonFile(path.join(teamDir, 'config.json'))
  const office = readJsonFile(path.join(teamDir, 'office.json'))
  if (!rawConfig || typeof rawConfig !== 'object' || !rawConfig.roles || typeof rawConfig.roles !== 'object') {
    if (mode === 'pm') {
      return { denied: false, repos: [], root: canonicalPathOf(projectRoot), roles: ['pm'], unconfigured: true }
    }
    return denied
  }
  const identity = readLedgerEmployees(path.join(teamDir, 'ledger.sqlite'), sessionId, cwd, projectRoot, mode, office)
  if (!identity) return denied
  const rawRepos = Array.isArray(rawConfig.repos) && rawConfig.repos.length > 0
    ? rawConfig.repos
    : [{ id: DEFAULT_REPO_ID, name: '主仓库', path: '.', enabled: true }]
  const repos = []
  for (const raw of rawRepos) {
    if (!raw || typeof raw !== 'object') continue
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!id) continue
    const rawPath = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : (id === DEFAULT_REPO_ID ? '.' : '')
    if (!rawPath) continue
    const repoRootRaw = path.resolve(projectRoot, rawPath)
    if (!relativeInside(projectRoot, repoRootRaw)) continue
    const repoRoot = canonicalPathOf(repoRootRaw)
    const explicit = raw.accessExplicit !== undefined
      ? Boolean(raw.accessExplicit)
      : raw.access !== undefined && raw.access !== null
    let access
    try {
      access = normalizeRepoAccess(explicit ? raw.access : undefined, rawConfig.roles, {
        field: `repos.${id}.access`,
        errorCode: 'CONFIG_INVALID',
        defaultOpen: !explicit,
      })
    } catch {
      return denied
    }
    repos.push({
      id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
      root: repoRoot,
      path: rawPath,
      access,
      level: repoLevelForRoles(access, rawConfig.roles, identity.roles),
    })
  }
  return {
    denied: false,
    root: canonicalPathOf(projectRoot),
    roles: identity.roles,
    employeeUid: identity.uid,
    repos,
  }
}

export function repoLevelsForEmployee(repos, roles, employeeRoles) {
  return (repos ?? []).map(repo => ({
    id: repo.id,
    name: repo.name,
    path: repo.path,
    level: repoLevelForRoles(repo.access, roles, employeeRoles),
    explicit: repo.accessExplicit === true,
  }))
}
