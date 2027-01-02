import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { isInsideOrEqual, relativeInside } from './repo-access.mjs'

export const EMPLOYEE_GUARD_DENIAL = 'Employee sessions cannot access the team ledger or .super-team control files directly. Use the superteam_* tools instead.'
export const EMPLOYEE_TOOL_DENIAL = 'This tool is not available to employee sessions.'
export const EMPLOYEE_REPO_ACCESS_DENIED = 'REPO_ACCESS_DENIED: '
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
  'superteam_task_materials',
  'superteam_task_progress',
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
    // The target may not exist yet (for example a new file). Resolve the
    // nearest existing ancestor so a symlinked parent cannot escape policy checks.
    const tail = []
    let current = resolved
    for (;;) {
      if (existsSync(current)) {
        try {
          return path.join(realpathSync.native(current), ...tail)
        } catch {
          return resolved
        }
      }
      const parent = path.dirname(current)
      if (parent === current) return resolved
      tail.unshift(path.basename(current))
      current = parent
    }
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

function insideCwd(resolved, cwd) {
  const base = canonicalPath(cwd, cwd)
  return Boolean(base && resolved && relativeTo(base, resolved) !== null)
}

function repoDenial(message) {
  return `${EMPLOYEE_REPO_ACCESS_DENIED}${message}`
}

function repoForTarget(policy, target, teamDir) {
  if (teamDir) {
    const rel = teamRelative(target, teamDir)
    if (rel !== null && (rel === 'worktrees' || rel.startsWith('worktrees/'))) {
      const parts = rel.split('/')
      let repoId = null
      if (parts[1] && /^T\d+$/.test(parts[1])) repoId = 'main'
      else if (parts[2] && /^T\d+$/.test(parts[2])) repoId = parts[1]
      if (!repoId) return { repoId: null, level: 'none', worktree: true }
      const repo = (policy.repos ?? []).find(item => item.id === repoId)
      return { repoId, level: repo?.level ?? 'none', worktree: true }
    }
  }
  let best = null
  for (const repo of policy.repos ?? []) {
    if (isInsideOrEqual(repo.root, target) && (!best || repo.root.length > best.root.length)) best = repo
  }
  if (!best) return null
  return { repoId: best.id, level: best.level, worktree: false, root: best.root }
}

function checkPolicyRead(policy, target, teamDir) {
  if (!policy) return undefined
  if (policy.denied) return repoDenial('repository access policy is unavailable for this session')
  const own = repoForTarget(policy, target, teamDir)
  if (own && own.level === 'none') {
    return repoDenial(`read access to repository ${own.repoId ?? '(unknown)'} is not granted`)
  }
  for (const repo of policy.repos ?? []) {
    if (isInsideOrEqual(target, repo.root) && repo.level === 'none') {
      return repoDenial(`directory read would include repository ${repo.id} without read access`)
    }
  }
  return undefined
}

function checkPolicyWrite(policy, target, teamDir) {
  if (!policy) return undefined
  if (policy.denied) return repoDenial('repository access policy is unavailable for this session')
  const own = repoForTarget(policy, target, teamDir)
  if (!own) return undefined
  if (own.level !== 'write') {
    return repoDenial(`write access to repository ${own.repoId ?? '(unknown)'} is not granted (current level: ${own.level})`)
  }
  return undefined
}

function checkPolicyShell(policy, workdirResolved, command, teamDir) {
  if (!policy) return undefined
  if (policy.denied) return repoDenial('repository access policy is unavailable for this session')
  const own = repoForTarget(policy, workdirResolved, teamDir)
  if (own && own.level === 'none') {
    return repoDenial(`shell workdir in repository ${own.repoId ?? '(unknown)'} is not readable`)
  }
  const lower = String(command ?? '').toLowerCase().replaceAll('\\', '/')
  for (const repo of policy.repos ?? []) {
    if (repo.level !== 'none') continue
    const rootText = String(repo.root ?? '').replaceAll('\\', '/').toLowerCase()
    if (rootText && rootText !== '/' && lower.includes(rootText)) {
      return repoDenial(`command references repository ${repo.id} without read access`)
    }
    const relPath = String(repo.path ?? '').replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()
    if (relPath && relPath !== '.' && relPath.includes('/')) {
      const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (new RegExp(`(^|[\\s"'])${escaped}(?=$|[\\s/'"])`).test(lower)) {
        return repoDenial(`command references repository ${repo.id} without read access`)
      }
    }
  }
  return undefined
}

function checkReadPath(rawPath, cwd, protectTeamControl, policy, teamDir) {
  const resolved = canonicalPath(rawPath, cwd)
  if (!resolved) return undefined
  const resolvedTeamDir = teamDir ?? findTeamDir(cwd)
  const rel = teamRelative(resolved, resolvedTeamDir)
  if (rel !== null) {
    if (isLedgerFile(resolved)) return EMPLOYEE_GUARD_DENIAL
    const ownTask = ownWorktreeTaskId(cwd, resolvedTeamDir)
    if (ownTask && rel.startsWith('materials/')) {
      const materialTask = rel.split('/')[1] ?? null
      if (materialTask === ownTask) return undefined
    }
    if (protectTeamControl) {
      if (rel === 'handoffs' || rel.startsWith('handoffs/')) return undefined
      if (!(worktreeTaskIdOf(rel) && inTaskWorktrees(rel, ownTask))) return EMPLOYEE_GUARD_DENIAL
    } else if (!worktreeTaskIdOf(rel)) {
      return undefined
    }
  }
  return checkPolicyRead(policy, resolved, resolvedTeamDir)
}

function checkWritePath(rawPath, cwd, protectTeamControl, policy, teamDir) {
  const resolved = canonicalPath(rawPath, cwd)
  if (!resolved) return undefined
  const resolvedTeamDir = teamDir ?? findTeamDir(cwd)
  const rel = teamRelative(resolved, resolvedTeamDir)
  const inWorktree = worktreeTaskIdOf(rel) !== null
  if (rel !== null) {
    if (isLedgerFile(resolved)) return EMPLOYEE_GUARD_DENIAL
    const ownTask = ownWorktreeTaskId(cwd, resolvedTeamDir)
    if (ownTask && rel.startsWith('materials/')) {
      const materialTask = rel.split('/')[1] ?? null
      if (materialTask === ownTask) return undefined
    }
    if (protectTeamControl) {
      if (!inWorktree || !inTaskWorktrees(rel, ownTask)) return EMPLOYEE_GUARD_DENIAL
    } else if (!inWorktree) {
      return undefined
    }
  }
  if (protectTeamControl && !insideCwd(resolved, cwd)) {
    const ownTask = ownWorktreeTaskId(cwd, resolvedTeamDir)
    const relToTeam = resolvedTeamDir ? teamRelative(resolved, resolvedTeamDir) : null
    if (!inTaskWorktrees(relToTeam, ownTask)) return EMPLOYEE_GUARD_DENIAL
  }
  return checkPolicyWrite(policy, resolved, resolvedTeamDir)
}

function checkShell(args, cwd, protectTeamControl, policy) {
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
  return checkPolicyShell(policy, workdirResolved, command, teamDir)
}

export function createEmployeeGuard({
  getCwd = () => undefined,
  protectTeamControl = true,
  enforceAllowlist = protectTeamControl,
  allowedTools = EMPLOYEE_TOOL_ALLOWLIST,
  getRepoPolicy = null,
} = {}) {
  return execution => {
    const name = String(execution?.name ?? '')
    if (enforceAllowlist && !allowedTools.has(name)) return EMPLOYEE_TOOL_DENIAL
    const args = execution?.arguments && typeof execution.arguments === 'object' ? execution.arguments : {}
    const cwd = execution?.agent ? getCwd(execution.agent) : undefined
    const needsRepoPolicy = Boolean(getRepoPolicy)
      && (SHELL_TOOLS.has(name) || READ_PATH_TOOLS.has(name) || WRITE_PATH_TOOLS.has(name) || name === 'apply_patch')
    let policy = null
    if (needsRepoPolicy) {
      try {
        policy = getRepoPolicy(execution, { cwd })
      } catch {
        policy = null
      }
      if (!policy) policy = { denied: true, repos: [] }
    }
    if (SHELL_TOOLS.has(name)) return checkShell(args, cwd, protectTeamControl, policy)
    if (name === 'apply_patch') {
      const input = String(args.input ?? '')
      const teamDir = findTeamDir(cwd)
      const filePattern = /^\s*\*\*\* (?:Add|Update|Delete) File:\s*(.+?)\s*$/gm
      const movePattern = /^\s*\*\*\* Move to:\s*(.+?)\s*$/gm
      for (const pattern of [filePattern, movePattern]) {
        for (const match of input.matchAll(pattern)) {
          const denial = checkWritePath(match[1], cwd, protectTeamControl, policy, teamDir)
          if (denial) return denial
        }
      }
      return undefined
    }
    const readField = READ_PATH_TOOLS.get(name)
    if (readField) {
      const raw = args[readField]
      if (raw === undefined || raw === null || raw === '') {
        if ((name === 'glob' || name === 'grep') && needsRepoPolicy) {
          const resolvedCwd = canonicalPath(cwd, cwd)
          if (resolvedCwd) return checkPolicyRead(policy, resolvedCwd, findTeamDir(cwd))
        }
        return undefined
      }
      return checkReadPath(raw, cwd, protectTeamControl, policy, findTeamDir(cwd))
    }
    const writeField = WRITE_PATH_TOOLS.get(name)
    if (writeField) return checkWritePath(args[writeField], cwd, protectTeamControl, policy, findTeamDir(cwd))
    return undefined
  }
}
