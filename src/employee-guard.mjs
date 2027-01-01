import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

export const EMPLOYEE_GUARD_DENIAL = 'Employee sessions cannot access the team ledger or .super-team control files directly. Use the superteam_* tools instead.'
export const EMPLOYEE_TOOL_DENIAL = 'This tool is not available to employee sessions.'
export const EMPLOYEE_TOOL_ALLOWLIST = new Set([
  'read',
  'read_image',
  'write',
  'edit',
  'apply_patch',
  'glob',
  'grep',
  'pwsh',
  'bash',
  'job_output',
  'job_list',
  'job_kill',
  'todo_write',
  'web_fetch',
  'web_search',
  'superteam_employee_chat',
  'superteam_employee_work',
  'superteam_ticket_submit',
  'superteam_tools',
  'superteam_mailbox',
  'superteam_documents',
])

const TEAM_DIR_NAME = '.super-team'
const SHELL_TOOLS = new Set(['pwsh', 'bash'])
const READ_PATH_TOOLS = new Map([
  ['read', 'file_path'],
  ['read_image', 'file_path'],
  ['glob', 'path'],
  ['grep', 'path'],
])
const WRITE_PATH_TOOLS = new Map([
  ['write', 'file_path'],
  ['edit', 'file_path'],
])

function canonicalPath(rawPath, cwd) {
  const text = String(rawPath ?? '').trim()
  if (!text) return null
  const base = cwd && String(cwd).trim() ? path.resolve(cwd) : process.cwd()
  const resolved = path.isAbsolute(text) ? path.normalize(text) : path.resolve(base, text)
  try {
    return realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

function relativeTo(base, target) {
  const rel = path.relative(base, target)
  if (!rel) return ''
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

function findTeamDir(cwd) {
  if (!cwd) return null
  let dir = canonicalPath(cwd, cwd)
  while (dir) {
    const candidate = path.join(dir, TEAM_DIR_NAME)
    if (existsSync(candidate)) {
      try {
        return realpathSync.native(candidate)
      } catch {
        return candidate
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
  return null
}

function teamRelative(resolved, teamDir) {
  if (teamDir) {
    const rel = relativeTo(teamDir, resolved)
    if (rel !== null) return rel
  }
  const normalized = resolved.replaceAll('\\', '/')
  const lower = normalized.toLowerCase()
  const marker = `/${TEAM_DIR_NAME}/`
  const index = lower.lastIndexOf(marker)
  if (index !== -1) return normalized.slice(index + marker.length)
  if (lower.endsWith(`/${TEAM_DIR_NAME}`)) return ''
  return null
}

function isLedgerFile(resolved) {
  const base = path.basename(resolved).toLowerCase()
  return base === 'ledger.sqlite' || base.startsWith('ledger.sqlite-')
}

function worktreeTaskIdOf(rel) {
  if (!rel || !rel.startsWith('worktrees/')) return null
  const parts = rel.split('/')
  if (parts.length >= 2 && /^T\d+$/.test(parts[1] ?? '')) return parts[1]
  if (parts.length >= 3 && /^T\d+$/.test(parts[2] ?? '')) return parts[2]
  return null
}

function ownWorktreeTaskId(cwd, teamDir) {
  if (!cwd || !teamDir) return null
  const resolved = canonicalPath(cwd, cwd)
  return worktreeTaskIdOf(teamRelative(resolved, teamDir))
}

function inTaskWorktrees(rel, taskId) {
  return Boolean(taskId && worktreeTaskIdOf(rel) === taskId)
}

function stripTaskWorktreePaths(text, taskId) {
  if (!taskId) return text
  const pattern = new RegExp(`[^\\s"']*worktrees[\\\\/](?:[^\\\\/\\s"']+[\\\\/])?${taskId}(?![0-9A-Za-z])`, 'gi')
  return text.replace(pattern, '')
}

function checkReadPath(rawPath, cwd, protectTeamControl) {
  const resolved = canonicalPath(rawPath, cwd)
  if (!resolved) return undefined
  const teamDir = findTeamDir(cwd)
  const rel = teamRelative(resolved, teamDir)
  if (rel === null) return undefined
  if (isLedgerFile(resolved)) return EMPLOYEE_GUARD_DENIAL
  if (!protectTeamControl) return undefined
  const ownTask = ownWorktreeTaskId(cwd, teamDir)
  if (rel === 'handoffs' || rel.startsWith('handoffs/')) return undefined
  if (inTaskWorktrees(rel, ownTask)) return undefined
  return EMPLOYEE_GUARD_DENIAL
}

function checkWritePath(rawPath, cwd, protectTeamControl) {
  const resolved = canonicalPath(rawPath, cwd)
  if (!resolved) return undefined
  const teamDir = findTeamDir(cwd)
  const rel = teamRelative(resolved, teamDir)
  if (rel !== null) {
    if (isLedgerFile(resolved)) return EMPLOYEE_GUARD_DENIAL
    if (!protectTeamControl) return undefined
    const ownTask = ownWorktreeTaskId(cwd, teamDir)
    if (!inTaskWorktrees(rel, ownTask)) return EMPLOYEE_GUARD_DENIAL
  }
  if (protectTeamControl && !insideCwd(resolved, cwd)) {
    const teamDir = findTeamDir(cwd)
    const rel = teamDir ? teamRelative(resolved, teamDir) : null
    if (!inTaskWorktrees(rel, ownWorktreeTaskId(cwd, teamDir))) return EMPLOYEE_GUARD_DENIAL
  }
  return undefined
}

function insideCwd(resolved, cwd) {
  const base = canonicalPath(cwd, cwd)
  return Boolean(base && resolved && relativeTo(base, resolved) !== null)
}

function checkShell(args, cwd, protectTeamControl) {
  const command = String(args.command ?? '')
  const teamDir = findTeamDir(cwd)
  const ownTask = ownWorktreeTaskId(cwd, teamDir)
  const workdir = typeof args.workdir === 'string' && args.workdir.trim() ? args.workdir : cwd
  const workdirResolved = workdir ? canonicalPath(workdir, cwd) : null
  const workdirRel = workdirResolved && teamDir ? teamRelative(workdirResolved, teamDir) : null
  if (protectTeamControl && workdirResolved && !insideCwd(workdirResolved, cwd) && !inTaskWorktrees(workdirRel, ownTask)) return EMPLOYEE_GUARD_DENIAL
  if (workdirRel !== null && !inTaskWorktrees(workdirRel, ownTask)) return EMPLOYEE_GUARD_DENIAL
  let text = command.toLowerCase()
  if (ownTask) text = stripTaskWorktreePaths(text, ownTask)
  if (/ledger\.sqlite/i.test(text)) return EMPLOYEE_GUARD_DENIAL
  if (protectTeamControl && text.includes(TEAM_DIR_NAME)) return EMPLOYEE_GUARD_DENIAL
  return undefined
}

export function createEmployeeGuard({
  getCwd = () => undefined,
  protectTeamControl = true,
  enforceAllowlist = protectTeamControl,
  allowedTools = EMPLOYEE_TOOL_ALLOWLIST,
} = {}) {
  return execution => {
    const name = String(execution?.name ?? '')
    if (enforceAllowlist && !allowedTools.has(name)) return EMPLOYEE_TOOL_DENIAL
    const args = execution?.arguments && typeof execution.arguments === 'object' ? execution.arguments : {}
    const cwd = execution?.agent ? getCwd(execution.agent) : undefined
    if (SHELL_TOOLS.has(name)) return checkShell(args, cwd, protectTeamControl)
    if (name === 'apply_patch') {
      const input = String(args.input ?? '')
      const filePattern = /^\s*\*\*\* (?:Add|Update|Delete) File:\s*(.+?)\s*$/gm
      const movePattern = /^\s*\*\*\* Move to:\s*(.+?)\s*$/gm
      for (const pattern of [filePattern, movePattern]) {
        for (const match of input.matchAll(pattern)) {
          const denial = checkWritePath(match[1], cwd, protectTeamControl)
          if (denial) return denial
        }
      }
      return undefined
    }
    const readField = READ_PATH_TOOLS.get(name)
    if (readField) {
      const raw = args[readField]
      if (raw === undefined || raw === null || raw === '') return undefined
      return checkReadPath(raw, cwd, protectTeamControl)
    }
    const writeField = WRITE_PATH_TOOLS.get(name)
    if (writeField) return checkWritePath(args[writeField], cwd, protectTeamControl)
    return undefined
  }
}
